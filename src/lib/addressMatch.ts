import { FRESH_MS } from './geo';
import { distanceM } from './sightingDedup';
import type { GeoFix } from './types';

/**
 * Live match of a resident permit's registered address against where the vehicle was scanned
 * (owner direction 9/12/2026). A resident permit applies outside its address only: when the
 * capture fix is close enough to the address point, with a good enough fix, the officer gets a
 * cue to dismiss; otherwise the permit is still shown as valid, and the officer confirms the
 * vehicle's position by eye.
 *
 * The address point is usually a property point, set back from the kerb, and GPS can't tell
 * one house from the next: "at the address" means "at this address or a close neighbour".
 */
export const ADDRESS_MATCH = {
  /** The capture fix within this distance of the address point. */
  maxDistanceM: 25,
  /** GPS accuracy radius (95%) no worse than this. */
  maxAccuracyM: 15,
  /** A fix older than this at capture isn't used. */
  maxFixAgeMs: FRESH_MS,
} as const;

export type AddressMatchReason =
  | 'no_address_point' | 'no_fix' | 'stale_fix' | 'poor_accuracy' | 'too_far' | 'ambiguous_address' | 'different_address'
  // Workplan 17/12/2026 package 9: why no address point could be used, told apart.
  | 'no_address' | 'directory_unavailable' | 'no_segment';

export type AddressMatch =
  | { status: 'at_address'; distanceM: number; accuracyM: number; source?: 'melbourne_directory' }
  | { status: 'confirm'; reason: AddressMatchReason; distanceM?: number; accuracyM?: number };

export function addressMatch(
  point: { lat: number; lng: number } | undefined,
  fix: Pick<GeoFix, 'latitude' | 'longitude' | 'accuracy'> | null | undefined,
  fixAgeMs: number | null | undefined,
  cfg: { maxDistanceM: number; maxAccuracyM: number; maxFixAgeMs: number } = ADDRESS_MATCH,
): AddressMatch {
  if (!point) return { status: 'confirm', reason: 'no_address_point' };
  if (!fix) return { status: 'confirm', reason: 'no_fix' };
  // Thresholds compare the measured values; only the reported values are rounded.
  const distance = distanceM(fix, { latitude: point.lat, longitude: point.lng });
  const measured = { distanceM: Math.round(distance), accuracyM: Math.round(fix.accuracy) };
  if (fixAgeMs !== null && fixAgeMs !== undefined && fixAgeMs > cfg.maxFixAgeMs) return { status: 'confirm', reason: 'stale_fix', ...measured };
  if (!Number.isFinite(fix.accuracy) || fix.accuracy > cfg.maxAccuracyM) return { status: 'confirm', reason: 'poor_accuracy', ...measured };
  if (distance > cfg.maxDistanceM) return { status: 'confirm', reason: 'too_far', ...measured };
  return { status: 'at_address', ...measured };
}

/** Why the officer is asked to confirm, in a few words. */
export const ADDRESS_MATCH_REASON: Record<AddressMatchReason, string> = {
  no_address_point: 'no location held for this address',
  no_fix: 'no GPS fix at the scan',
  stale_fix: 'GPS fix too old',
  poor_accuracy: 'GPS accuracy too low',
  too_far: 'scan not at the address',
  ambiguous_address: 'GPS also matches a nearby address',
  different_address: 'the closest mapped address differs from the registered address or segment',
  no_address: 'no registered address on the permit',
  directory_unavailable: 'street address directory not loaded',
  no_segment: 'kerb has no council road segment for the address directory',
};
