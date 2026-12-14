import { FRESH_MS } from './geo';
import { distanceToPoints, type LatLng } from './segmentPosition';
import type { GeoFix } from './types';

export const nearbyMode = new WeakSet<object>();
export const nearbyRadius = 100;

/** A close reference line is a candidate, never evidence of which side the officer occupies. */
export function nearbyWork<T extends { id: string }>(
  items: readonly T[], points: (item: T) => readonly LatLng[] | null, fix: GeoFix | null, now: number, accuracyLimit: number,
) {
  if (!fix || !(fix.accuracy > 0 && fix.accuracy <= accuracyLimit) ||
      !(now >= fix.timestamp && now - fix.timestamp <= FRESH_MS)) return null;
  const p = { lat: fix.latitude, lng: fix.longitude };
  const ranked = items.flatMap(item => {
    const line = points(item);
    if (!line?.length) return [];
    const metres = distanceToPoints(p, line);
    return metres <= nearbyRadius ? [{ item, metres }] : [];
  }).sort((a, b) => a.metres - b.metres);
  const closest = ranked[0];
  const distinct = closest && closest.metres <= fix.accuracy &&
    (!ranked[1] || ranked[1].metres - closest.metres > 2 * fix.accuracy);
  return { ids: new Set(ranked.map(r => r.item.id)), nearest: closest, unique: distinct ? closest.item : null };
}
