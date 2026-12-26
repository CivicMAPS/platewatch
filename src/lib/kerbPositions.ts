/**
 * Runtime for kerb positions (see segmentPosition.ts): loads the council road reference once, and
 * geocodes kerbs that have no position with Google (both intersections of the segment), caching
 * the result on the device. Online only; nothing is sent but the street names.
 */
import { googleMapsConfigured, loadGoogleMaps } from './googleMaps';
import { centrePoints, geocodeKey, kerbPoints, placedByName, roadReference, type GeocodeEntry, type KerbList, type LatLng, type RoadAxisRow, type RoadReference } from './segmentPosition';

const CACHE_KEY = 'platewatch.kerbGeocodes.v1';
const MISS_RETRY_MS = 7 * 24 * 60 * 60_000;
/** Lookups per Home visit, so a large import is placed over a few visits rather than at once. */
const PER_RUN = 25;
/** The two ends of one segment are never further apart than this; further means a wrong match. */
const MAX_SEGMENT_M = 2_500;

let reference: RoadReference | null = null;
/** Goes up whenever `pointsFor` may answer differently: the road reference loaded, or a kerb was geocoded. */
let revision = 0;
export const positionsRevision = (): number => revision;

let referenceLoading: Promise<RoadReference | null> | undefined;

export function loadRoadReference(): Promise<RoadReference | null> {
  referenceLoading ??= fetch(`${import.meta.env.BASE_URL}geo/com-road-axes.json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((j: { segments?: RoadAxisRow[] } | null) => {
      reference = j?.segments ? roadReference(j.segments) : null;
      revision++;
      return reference;
    })
    .catch(() => (referenceLoading = undefined, null));
  return referenceLoading;
}

function readCache(): Map<string, GeocodeEntry> {
  try {
    return new Map(Object.entries(JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}') as Record<string, GeocodeEntry>));
  } catch {
    return new Map();
  }
}
const geocodes = readCache();
const saveCache = () => {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(geocodes))); } catch { /* storage full: keep in memory */ }
};

/** A list's points from what is already known (no network). */
export function pointsFor(l: KerbList): LatLng[] | null {
  return kerbPoints(l, reference, geocodes);
}

/** A list's street centre line (no bay positions), for which side of the street the handset is on. */
export function centreFor(l: KerbList): LatLng[] | null {
  return centrePoints(l, reference, geocodes);
}

/** The list's position is only a guess from its street names (segmentPosition.ts). */
export function guessedPosition(l: KerbList): string | undefined {
  return placedByName(l, reference);
}

let running = false;

/**
 * Geocode up to PER_RUN kerbs that have no position yet; `onFound` runs after each batch that
 * placed at least one. Does nothing offline or without a Maps key.
 */
export async function placeUnknownKerbs(lists: readonly KerbList[], onFound: () => void): Promise<void> {
  if (running || !googleMapsConfigured || !navigator.onLine) return;
  running = true;
  try {
    await loadRoadReference();
    const now = Date.now();
    const todo = new Map<string, KerbList>();
    for (const l of lists) {
      if (pointsFor(l) || !l.segment.street.trim() || !l.segment.fromStreet.trim() || !l.segment.toStreet.trim()) continue;
      const key = geocodeKey(l.segment);
      const prev = geocodes.get(key);
      if (prev && ('points' in prev || now - prev.at < MISS_RETRY_MS)) continue;
      todo.set(key, l);
      if (todo.size >= PER_RUN) break;
    }
    if (!todo.size) return;
    await loadGoogleMaps();
    const { Geocoder } = (await google.maps.importLibrary('geocoding')) as google.maps.GeocodingLibrary;
    const geocoder = new Geocoder();
    const place = async (street: string, cross: string, suburb: string): Promise<LatLng | null> => {
      try {
        const { results } = await geocoder.geocode({ address: `${street} & ${cross}${suburb ? `, ${suburb}` : ''}, VIC, Australia`, region: 'au' });
        const hit = results.find((r) => r.types.includes('intersection')) ?? null;
        return hit ? { lat: hit.geometry.location.lat(), lng: hit.geometry.location.lng() } : null;
      } catch {
        return null;
      }
    };
    let found = 0;
    for (const [key, l] of todo) {
      const [a, b] = [await place(l.segment.street, l.segment.fromStreet, l.segment.suburb), await place(l.segment.street, l.segment.toStreet, l.segment.suburb)];
      const pts = [a, b].filter((p): p is LatLng => !!p);
      const span = a && b ? Math.hypot((a.lat - b.lat) * 111_320, (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180)) : 0;
      if (pts.length && span <= MAX_SEGMENT_M) { geocodes.set(key, { points: pts, at: Date.now() }); revision++; found++; }
      else geocodes.set(key, { miss: true, at: Date.now() });
    }
    saveCache();
    if (found) onFound();
  } catch {
    /* Maps unavailable: lists stay in their order without a distance */
  } finally {
    running = false;
  }
}
