import { FRESH_MS } from './geo';
import { distanceToPoints, normStreet, segmentNameKey, type LatLng, roadSegmentIdOf } from './segmentPosition';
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

type Named = {
  id: string; type?: string; roadSegmentId?: string; displayId?: string; externalId?: string;
  segment: { street: string; fromStreet: string; toStreet: string; side?: string; suburb?: string };
};

export type CompassSide = 'north' | 'south' | 'east' | 'west';
const COMPASS: readonly string[] = ['north', 'south', 'east', 'west'];
export const SIDE_LABEL: Record<CompassSide, string> = { north: 'North side', south: 'South side', east: 'East side', west: 'West side' };
/** The side of the street the handset is on, or that it cannot be told (with the fix's accuracy, for the officer). */
export type SideReading = { side: CompassSide; metres: number } | { side: null; accuracy: number };
/** A fix this close to the centre line names no side, however precise. */
const MIN_SIDE_M = 3;
/** Within this far of either end of the block (a corner) no side is named: the handset may be on the cross street. */
const CORNER_M = 8;

/**
 * Owner 18/12/2026, as in EnforcementMAPS (civicmaps-preview `deriveSideOfStreet`): which side of the
 * block the handset is on, from the fix against the block's centre line (its two cross-street junctions).
 * Named only when the fix is further from the centre line than its own accuracy, and not at a corner;
 * otherwise `{ side: null }`. Null when the line or the lists' sides cannot say (one point, or no list
 * on a compass side). The side is a hint for ordering and display, never written into a record.
 */
export function streetSide(fix: GeoFix, line: readonly LatLng[], sides: readonly (string | undefined)[]): SideReading | null {
  const listed = sides.filter((s): s is CompassSide => !!s && COMPASS.includes(s));
  if (line.length < 2 || !listed.length) return null;
  const kx = 111_320 * Math.cos((fix.latitude * Math.PI) / 180);
  const xy = (q: LatLng) => [(q.lng - fix.longitude) * kx, (q.lat - fix.latitude) * 111_320] as const;
  let best = { d: Infinity, at: 0, x: 0, y: 0 };
  let along = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = xy(line[i]!), [bx, by] = xy(line[i + 1]!);
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (len * len))) : 0;
    const x = ax + t * dx, y = ay + t * dy, d = Math.hypot(x, y);
    if (d < best.d) best = { d, at: along + t * len, x, y };
    along += len;
  }
  const unclear: SideReading = { side: null, accuracy: Math.ceil(fix.accuracy) };
  if (best.at < CORNER_M || along - best.at < CORNER_M || best.d < Math.max(MIN_SIDE_M, fix.accuracy)) return unclear;
  // The handset is at (0, 0): the way from the line to it is minus the nearest point.
  const vx = -best.x, vy = -best.y;
  const ns = listed.some((s) => s === 'north' || s === 'south'), ew = listed.some((s) => s === 'east' || s === 'west');
  const [sx, sy] = xy(line[0]!), [ex, ey] = xy(line[line.length - 1]!);
  // The pair of sides the block's lists use (council labels); else the one the street's direction gives.
  const northSouth = ns !== ew ? ns : Math.abs(ex - sx) >= Math.abs(ey - sy);
  return { side: northSouth ? (vy > 0 ? 'north' : 'south') : (vx > 0 ? 'east' : 'west'), metres: Math.round(best.d) };
}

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
  /** Which side of the segment the handset is on (null: the lists or the line cannot say). */
  side: SideReading | null;
  /** Lists on that side, first in `order`. Empty unless a side is named. */
  mine: Set<string>;
}

/** Lists of one block lie within this of each other's lines (bays on one kerb, the centre line on another list). */
const SAME_BLOCK_M = 60;

/** Two lists say themselves that they are on different blocks: road segment IDs, else suburbs. */
export function differentPlace(a: Named, b: Named): boolean {
  const [idA, idB] = [roadSegmentIdOf(a), roadSegmentIdOf(b)];
  if (idA && idB) return idA !== idB;
  const [subA, subB] = [normStreet(a.segment.suburb), normStreet(b.segment.suburb)];
  return !!subA && !!subB && subA !== subB;
}

/**
 * Street names repeat between suburbs (PR 158 review): two lists with the same street and cross
 * streets are the same block only when nothing says otherwise: their road segment IDs, then where
 * their lines are, then (with no line to compare) their suburbs.
 */
function sameBlock(a: Named, b: Named, lineA: readonly LatLng[], lineB: readonly LatLng[] | undefined, guessed: boolean): boolean {
  const [idA, idB] = [roadSegmentIdOf(a), roadSegmentIdOf(b)];
  if (idA && idB) return idA === idB;
  // A line guessed from the street names is no evidence that two suburbs are one place.
  if (lineB && !(guessed && differentPlace(a, b))) return lineB.some((p) => distanceToPoints(p, lineA) <= SAME_BLOCK_M) || lineA.some((p) => distanceToPoints(p, lineB) <= SAME_BLOCK_M);
  return !differentPlace(a, b);
}

/**
 * Owner 16/12/2026: Nearby shows the lists of the segment the handset is on, at the top, then the
 * segments of its from and to streets and those adjoining it, and nothing else. It follows the handset
 * from segment to segment. Null while there is no fresh, usable position or no kerb within reach.
 */
export function nearbySegments<T extends Named>(
  items: readonly T[], points: (item: T) => readonly LatLng[] | null, fix: GeoFix | null, now: number, accuracyLimit: number,
  /**
   * The street's centre line, for the side (Codex, PR 118): `points` may be bay positions on one kerb,
   * which put a handset in the middle of the road on the wrong side. Null: the side is not named.
   * Omitted: `points` is the centre line.
   */
  centre: (item: T) => readonly LatLng[] | null = points,
  /** The item's position is only a guess from its street names, which another suburb may share. */
  guessed: (item: T) => string | undefined = () => undefined,
): NearbySegments<T> | null {
  if (!fix || !(fix.accuracy > 0 && fix.accuracy <= Math.max(accuracyLimit, nearbyAccuracyFloor)) ||
      !(now >= fix.timestamp && now - fix.timestamp <= FRESH_MS)) return null;
  const p = { lat: fix.latitude, lng: fix.longitude };
  const metres = new Map<string, number>();
  const lines = new Map<string, readonly LatLng[]>();
  const nameKey = (s: Named['segment']) => segmentNameKey(s.street, s.fromStreet, s.toStreet);
  for (const item of items) {
    const line = points(item);
    if (!line?.length) continue;
    lines.set(item.id, line);
    const m = distanceToPoints(p, line);
    metres.set(item.id, m);
  }
  // A guessed position gives way to a list known to be there that is on a different block.
  const guesses = new Set(items.filter((item) => (metres.get(item.id) ?? Infinity) <= nearbyRadius && guessed(item)));
  const rejected = new Set<string>();
  for (const g of guesses) {
    const line = lines.get(g.id)!, key = nameKey(g.segment);
    if (!items.some((a) => !guesses.has(a) && lines.has(a.id) && nameKey(a.segment) === key && differentPlace(a, g)
      && !guessed(a) && lines.get(a.id)!.some((q) => distanceToPoints(q, line) <= SAME_BLOCK_M))) continue;
    rejected.add(g.id);
    metres.delete(g.id);
    lines.delete(g.id);
  }
  let on: T | undefined;
  for (const item of items) {
    const m = metres.get(item.id);
    if (m !== undefined && m <= nearbyRadius && (!on || m < metres.get(on.id)!)) on = item;
  }
  if (!on) return null;
  const street = normStreet(on.segment.street);
  const ends = [normStreet(on.segment.fromStreet), normStreet(on.segment.toStreet)].filter((e) => !blank(e));
  const key = nameKey(on.segment);
  const axisId = guessed(on);
  const onLine = lines.get(on.id)!;
  const onEnds = [onLine[0]!, onLine[onLine.length - 1]!];
  const meets = (line: readonly LatLng[] | undefined) => !!line &&
    [line[0]!, line[line.length - 1]!].some((a) => onEnds.some((b) => distanceToPoints(a, [b]) <= MEET_METRES));
  const onIds = new Set<string>();
  const relatedIds = new Set<string>();
  for (const item of items) {
    const s = item.segment;
    if (item.id === on.id) { onIds.add(item.id); continue; }
    if (rejected.has(item.id)) continue;
    if (nameKey(s) === key) {
      // A name match places the handset on a specific axis, even without an ID on the list.
      const explicitId = roadSegmentIdOf(item);
      if (axisId && explicitId && axisId !== explicitId && !lines.has(item.id)) continue;
      // The same names on another block: listed only if it really meets this one.
      if (sameBlock(on, item, onLine, lines.get(item.id), guesses.has(on) || guesses.has(item))) onIds.add(item.id);
      else if (meets(lines.get(item.id))) relatedIds.add(item.id);
      continue;
    }
    const its = normStreet(s.street);
    const itsEnds = [normStreet(s.fromStreet), normStreet(s.toStreet)];
    // The same street beyond either end, or a cross street (from or to) at the end it meets this one.
    const adjoining = its === street && itsEnds.some((e) => ends.includes(e));
    const crossing = ends.includes(its) && itsEnds.includes(street);
    if (adjoining || crossing || meets(lines.get(item.id))) relatedIds.add(item.id);
  }
  const byId = new Map(items.map((item) => [item.id, item]));
  // A list with no suburb or ID links any two others (PR 159 review): one here only by its names
  // leaves this segment when another list on it is of a different place. A guess stays a candidate.
  const unsure = (item: T) => guesses.has(item) || !lines.has(item.id);
  const grouped = [...onIds].map((id) => byId.get(id)!);
  for (const item of grouped) {
    if (item.id === on.id || !unsure(item) || !grouped.some((o) => differentPlace(o, item))) continue;
    onIds.delete(item.id);
    if (lines.has(item.id)) relatedIds.add(item.id);
  }
  // The segment's centre line from its first list that has one, the nearest list first.
  const axis = [on, ...[...onIds].map((id) => byId.get(id)!)].map(centre).find((l) => l && l.length >= 2) ?? null;
  const side = axis ? streetSide(fix, axis, [...onIds].map((id) => byId.get(id)?.segment.side)) : null;
  const mine = new Set(side?.side ? [...onIds].filter((id) => byId.get(id)?.segment.side === side.side) : []);
  const far = (id: string) => metres.get(id) ?? Infinity;
  const onOrder = [...onIds].sort((a, b) => Number(mine.has(b)) - Number(mine.has(a)) || far(a) - far(b));
  const order = [...onOrder, ...[...relatedIds].sort((a, b) => far(a) - far(b))];
  return { on, onIds, relatedIds, ids: new Set(order), order, metres, side, mine };
}
