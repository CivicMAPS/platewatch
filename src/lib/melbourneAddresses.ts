import { ADDRESS_MATCH, addressMatch, type AddressMatch } from './addressMatch';
import { distanceM } from './sightingDedup';
import { permitStreet } from './streetName';
import type { AllowEntry, GeoFix, PlateList } from './types';

// WGS84 coordinates in millionths of a degree. Grid cells are 0.001 degrees wide.
type AddressRow = readonly [street: number, number: string, lat: number, lng: number, segment: number | null];
export interface MelbourneAddressIndex {
  streets: string[];
  cells: Record<string, AddressRow[]>;
}

let loading: Promise<MelbourneAddressIndex | null> | undefined;
export function loadMelbourneAddresses(): Promise<MelbourneAddressIndex | null> {
  loading ??= fetch(`${import.meta.env.BASE_URL}melbourne/address-index.json`)
    .then(async (response) => {
      if (!response.ok) throw new Error('Melbourne address directory unavailable');
      const index = await response.json() as MelbourneAddressIndex;
      if (!Array.isArray(index.streets) || !index.cells) throw new Error('Invalid Melbourne address directory');
      return index;
    })
    .catch(() => { loading = undefined; return null; });
  return loading;
}

export function melbourneRoadSegment(list: PlateList | null): string | undefined {
  if (list?.type !== 'timed') return undefined;
  const id = /^(?:\d+-)?com-(\d+)(?=$|:)/i.exec(list.displayId ?? list.externalId ?? '')?.[1];
  return id && (!list.roadSegmentId || id === list.roadSegmentId) ? id : undefined;
}

/** Find an exact street number without treating a nearby house or cross street as the permit address. */
export function matchMelbourneAddress(
  index: MelbourneAddressIndex,
  address: Pick<NonNullable<AllowEntry['address']>, 'street' | 'streetNumber'>,
  roadSegmentId: string,
  fix: Pick<GeoFix, 'latitude' | 'longitude' | 'accuracy'> | null | undefined,
  ageMs: number | null | undefined,
): AddressMatch {
  if (!fix || !Number.isFinite(fix.latitude) || !Number.isFinite(fix.longitude)) return { status: 'confirm', reason: 'no_fix' };
  if (ageMs == null || !Number.isFinite(ageMs) || ageMs < 0 || ageMs > ADDRESS_MATCH.maxFixAgeMs) return { status: 'confirm', reason: 'stale_fix' };
  if (!Number.isFinite(fix.accuracy) || fix.accuracy < 0 || fix.accuracy > ADDRESS_MATCH.maxAccuracyM) return { status: 'confirm', reason: 'poor_accuracy' };
  const street = permitStreet(address.street);
  const number = address.streetNumber.trim().toUpperCase();
  if (!street || !number) return { status: 'confirm', reason: 'no_address_point' };

  const latCell = Math.floor(fix.latitude * 1000);
  const lngCell = Math.floor(fix.longitude * 1000);
  const nearby = new Map<string, { street: string; number: string; segment: number | null; lat: number; lng: number; distance: number }>();
  for (let y = latCell - 1; y <= latCell + 1; y++) {
    for (let x = lngCell - 1; x <= lngCell + 1; x++) {
      for (const [streetIndex, label, latE6, lngE6, segment] of index.cells[`${y}:${x}`] ?? []) {
        const streetName = index.streets[streetIndex];
        if (!streetName) continue;
        const lat = latE6 / 1e6;
        const lng = lngE6 / 1e6;
        const distance = distanceM(fix, { latitude: lat, longitude: lng });
        if (distance > ADDRESS_MATCH.maxDistanceM + 2 * fix.accuracy) continue;
        const candidate = { street: permitStreet(streetName), number: label.toUpperCase(), segment, lat, lng, distance };
        const key = JSON.stringify([candidate.street, candidate.number, candidate.segment]);
        if (distance < (nearby.get(key)?.distance ?? Infinity)) nearby.set(key, candidate);
      }
    }
  }
  const [first, second] = [...nearby.values()].sort((a, b) => a.distance - b.distance);
  if (!first || first.distance > ADDRESS_MATCH.maxDistanceM) return { status: 'confirm', reason: 'too_far' };
  if (second && second.distance - first.distance <= 2 * fix.accuracy) return { status: 'confirm', reason: 'ambiguous_address' };
  if (first.street !== street || first.number !== number || String(first.segment) !== roadSegmentId) {
    return { status: 'confirm', reason: 'different_address' };
  }
  const match = addressMatch(first, fix, ageMs);
  return match.status === 'at_address' ? { ...match, source: 'melbourne_directory' } : match;
}

/**
 * The resident permit's address check, with the reason no point could be used kept apart
 * (workplan 17/12/2026 package 9; field export 16–17 Dec: seven checks all `no_address_point`):
 * - the permit's own address point, when it has one;
 * - else, for a City of Melbourne permit on a kerb with a council road segment, the street address
 *   directory (`directory_unavailable` when it did not load: a lookup failure, not a missing point);
 * - `no_address`: the permit has no registered address; `no_segment`: a Melbourne permit on a kerb
 *   with no council road segment; `no_address_point`: an address with no point and no directory.
 * Every outcome but `at_address` asks the officer to confirm by eye: missing location data never
 * decides against the vehicle.
 */
export function resolvePermitAddress(args: {
  address: AllowEntry['address'] | undefined;
  council: string | undefined;
  list: PlateList | null | undefined;
  directory: MelbourneAddressIndex | null | undefined;
  fix: GeoFix | null | undefined;
  ageMs: number | null | undefined;
}): AddressMatch & { path: 'point' | 'directory' | 'none' } {
  const { address, fix, ageMs } = args;
  if (!address) return { status: 'confirm', reason: 'no_address', path: 'none' };
  if (address.location) return { ...addressMatch(address.location, fix, ageMs), path: 'point' };
  const council = args.council?.toLowerCase();
  if (!council || council === 'com') {
    const segmentId = melbourneRoadSegment(args.list ?? null);
    if (!segmentId) return { status: 'confirm', reason: council === 'com' ? 'no_segment' : 'no_address_point', path: 'none' };
    if (!args.directory) return { status: 'confirm', reason: 'directory_unavailable', path: 'directory' };
    return { ...matchMelbourneAddress(args.directory, address, segmentId, fix, ageMs), path: 'directory' };
  }
  return { status: 'confirm', reason: 'no_address_point', path: 'none' };
}
