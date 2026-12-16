import { FRESH_MS } from './geo';
import { distanceToPoints, normStreet, segmentNameKey, type LatLng } from './segmentPosition';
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

/** Ends of two segments this close are taken to meet (an intersection), when the names don't say so. */
const MEET_METRES = 20;
/** Worst GPS accuracy the segment filter accepts; the officer's own warning level, if higher. */
export const nearbyAccuracyFloor = 50;

type Named = { id: string; segment: { street: string; fromStreet: string; toStreet: string } };

/** Cross-street names that end a segment without meeting another street. */
const blank = (s: string) => !s || /^(dead end|end|cul de sac|no through road|none)$/.test(s);

export interface NearbySegments<T> {
  /** The list the officer is nearest, standing for the segment they are on. */
  on: T;
  /** Lists on that segment (either side). */
  onIds: Set<string>;
  /** Lists on the from and to cross streets where they meet it, and on segments adjoining it. */
  relatedIds: Set<string>;
  ids: Set<string>;
  /** Every listed id in order: the segment first, then the others nearest first. */
  order: string[];
  metres: Map<string, number>;
}

/**
 * Owner 16/12/2026: Nearby shows the lists of the segment the handset is on, at the top, then the
 * segments of its from and to streets and those adjoining it, and nothing else. It follows the handset
 * from segment to segment. Null while there is no fresh, usable position or no kerb within reach.
 */
export function nearbySegments<T extends Named>(
  items: readonly T[], points: (item: T) => readonly LatLng[] | null, fix: GeoFix | null, now: number, accuracyLimit: number,
): NearbySegments<T> | null {
  if (!fix || !(fix.accuracy > 0 && fix.accuracy <= Math.max(accuracyLimit, nearbyAccuracyFloor)) ||
      !(now >= fix.timestamp && now - fix.timestamp <= FRESH_MS)) return null;
  const p = { lat: fix.latitude, lng: fix.longitude };
  const metres = new Map<string, number>();
  const lines = new Map<string, readonly LatLng[]>();
  let on: T | undefined;
  for (const item of items) {
    const line = points(item);
    if (!line?.length) continue;
    lines.set(item.id, line);
    const m = distanceToPoints(p, line);
    metres.set(item.id, m);
    if (m <= nearbyRadius && (!on || m < metres.get(on.id)!)) on = item;
  }
  if (!on) return null;
  const street = normStreet(on.segment.street);
  const ends = [normStreet(on.segment.fromStreet), normStreet(on.segment.toStreet)].filter((e) => !blank(e));
  const key = segmentNameKey(on.segment.street, on.segment.fromStreet, on.segment.toStreet);
  const onLine = lines.get(on.id)!;
  const onEnds = [onLine[0]!, onLine[onLine.length - 1]!];
  const meets = (line: readonly LatLng[] | undefined) => !!line &&
    [line[0]!, line[line.length - 1]!].some((a) => onEnds.some((b) => distanceToPoints(a, [b]) <= MEET_METRES));
  const onIds = new Set<string>();
  const relatedIds = new Set<string>();
  for (const item of items) {
    const s = item.segment;
    if (item.id === on.id || segmentNameKey(s.street, s.fromStreet, s.toStreet) === key) { onIds.add(item.id); continue; }
    const its = normStreet(s.street);
    const itsEnds = [normStreet(s.fromStreet), normStreet(s.toStreet)];
    // The same street beyond either end, or a cross street (from or to) at the end it meets this one.
    const adjoining = its === street && itsEnds.some((e) => ends.includes(e));
    const crossing = ends.includes(its) && itsEnds.includes(street);
    if (adjoining || crossing || meets(lines.get(item.id))) relatedIds.add(item.id);
  }
  const far = (id: string) => metres.get(id) ?? Infinity;
  const order = [...[...onIds].sort((a, b) => far(a) - far(b)), ...[...relatedIds].sort((a, b) => far(a) - far(b))];
  return { on, onIds, relatedIds, ids: new Set(order), order, metres };
}
