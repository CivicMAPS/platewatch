/**
 * Where a kerb list is on the ground, and how far it is from the officer (owner 11/12/2026: Home
 * lists every kerb nearest first). A list's position comes from, in order:
 *   1. its bay positions (imported with the kerbside release);
 *   2. the segment's own end points, published with the list (owner 18/12/2026);
 *   3. the council road reference: the road segment's principal axis (City of Melbourne, from the
 *      CivicMAPS Rebuild road reference), by road segment ID, or for a list with no ID by street and
 *      cross streets (an ID the reference lacks is another segment, whatever its names);
 *   4. a geocoded position cached on the device (both intersections, looked up once online), unless
 *      it only finds the road the reference has under those names and the list's ID is another road.
 * A list with none of these has no distance and goes after those that do.
 */
import type { PermitZoneList, StreetSegment, TimedList } from './types';

export interface LatLng { lat: number; lng: number }

/** One road segment's axis from the council road reference. */
export interface RoadAxis { id: string; street: string; from: string; to: string; start: LatLng; end: LatLng }

export interface RoadReference {
  byId: Map<string, RoadAxis>;
  byName: Map<string, RoadAxis>;
}

export type KerbList = TimedList | PermitZoneList;

/** Cached geocode for a segment: its end points, or a miss (not found; not retried for a week). */
export type GeocodeEntry = { points: LatLng[]; at: number } | { miss: true; at: number };

/** A street name in one form (St → street, case and punctuation ignored), for comparing names. */
export const normStreet = (s: string | undefined) => (s ?? '').toLowerCase()
  .replace(/\bst\b\.?/g, 'street').replace(/\brd\b\.?/g, 'road').replace(/\bave?\b\.?/g, 'avenue').replace(/\bpde\b\.?/g, 'parade')
  .replace(/\bpl\b\.?/g, 'place').replace(/\bln\b\.?/g, 'lane').replace(/\bcres\b\.?/g, 'crescent').replace(/\bdr\b\.?/g, 'drive')
  .replace(/[^a-z0-9]+/g, ' ').trim();

/** Street + cross streets, in either order, as one key. */
export function segmentNameKey(street: string, a: string, b: string): string {
  const [x, y] = [normStreet(a), normStreet(b)].sort();
  return `${normStreet(street)}|${x}|${y}`;
}

/** The key a geocode is cached under: the segment's street, cross streets and suburb. */
export function geocodeKey(seg: Pick<StreetSegment, 'street' | 'fromStreet' | 'toStreet' | 'suburb'>): string {
  return `${segmentNameKey(seg.street, seg.fromStreet, seg.toStreet)}|${normStreet(seg.suburb)}`;
}

/** Rows of public/geo/com-road-axes.json: [id, street, from, to, startLat, startLng, endLat, endLng]. */
export type RoadAxisRow = [string, string, string, string, number, number, number, number];

export function roadReference(rows: readonly RoadAxisRow[]): RoadReference {
  const byId = new Map<string, RoadAxis>();
  const byName = new Map<string, RoadAxis>();
  const ambiguous = new Set<string>();
  for (const [id, street, from, to, sLat, sLng, eLat, eLng] of rows) {
    const axis: RoadAxis = { id, street, from, to, start: { lat: sLat, lng: sLng }, end: { lat: eLat, lng: eLng } };
    byId.set(id, axis);
    const key = segmentNameKey(street, from, to);
    // A name shared by two segments is ambiguous: keep neither.
    if (ambiguous.has(key)) continue;
    if (byName.has(key) && byName.get(key)!.id !== id) { byName.delete(key); ambiguous.add(key); }
    else byName.set(key, axis);
  }
  return { byId, byName };
}

/** The road segment ID a list names: its own field, else a council display ID (com-20567). */
export function roadSegmentIdOf(l: { type?: string; roadSegmentId?: string; displayId?: string; externalId?: string }): string | undefined {
  if (l.type !== 'timed') return /^com-(\d+):/i.exec(l.externalId ?? '')?.[1];
  if (l.roadSegmentId?.trim()) return l.roadSegmentId.trim();
  return /^com-(\d+)$/i.exec(l.displayId ?? '')?.[1] ?? /^com-(\d+):/i.exec(l.externalId ?? '')?.[1];
}

const isPoint = (p: unknown): p is LatLng => {
  const q = p as Partial<LatLng> | null;
  return !!q && Number.isFinite(q.lat) && Number.isFinite(q.lng) && Math.abs(q.lat!) <= 90 && Math.abs(q.lng!) <= 180 && !(q.lat === 0 && q.lng === 0);
};

/** A segment's own published end points, well formed (at most two), or null. */
export function segmentPoints(seg: { points?: unknown } | undefined): LatLng[] | null {
  const pts = Array.isArray(seg?.points) ? seg.points.filter(isPoint).slice(0, 2).map((p) => ({ lat: p.lat, lng: p.lng })) : [];
  return pts.length ? pts : null;
}

/**
 * A segment as saved after an edit: its published points are kept only while the street and cross
 * streets are those they were placed for (`placedFor`, a segmentNameKey); otherwise they are dropped.
 */
export function keepPointsIfSameSegment<S extends Pick<StreetSegment, 'street' | 'fromStreet' | 'toStreet' | 'points'>>(seg: S, placedFor: string | null): S {
  if (!seg.points || segmentNameKey(seg.street, seg.fromStreet, seg.toStreet) === placedFor) return seg;
  const { points: _p, ...rest } = seg;
  return rest as S;
}

/** The points that stand for a list on the ground, or null when its position is unknown. */
export function kerbPoints(l: KerbList, ref: RoadReference | null, geocodes: ReadonlyMap<string, GeocodeEntry>): LatLng[] | null {
  if (l.type === 'timed' && l.bayPoints?.length) return l.bayPoints.map((p) => ({ lat: p.lat, lng: p.lng }));
  return centrePoints(l, ref, geocodes);
}

/** The segment's centre line (its own points, the road reference or a geocode), never bay positions. */
export function centrePoints(l: KerbList, ref: RoadReference | null, geocodes: ReadonlyMap<string, GeocodeEntry>): LatLng[] | null {
  const own = segmentPoints(l.segment);
  if (own) return own;
  if (ref) {
    const id = roadSegmentIdOf(l);
    const axis = id ? ref.byId.get(id) : ref.byName.get(segmentNameKey(l.segment.street, l.segment.fromStreet, l.segment.toStreet));
    if (axis) return [axis.start, axis.end];
  }
  const g = geocodes.get(geocodeKey(l.segment));
  if (!g || !('points' in g) || !g.points.length) return null;
  // The geocode is by name: on the reference's road of those names it is no position for another ID.
  const named = roadSegmentIdOf(l) ? ref?.byName.get(segmentNameKey(l.segment.street, l.segment.fromStreet, l.segment.toStreet)) : undefined;
  return named && linesNear(g.points, [named.start, named.end]) ? null : g.points;
}

/**
 * The list's position is only a guess from its street names: the road reference has a segment with
 * those names, but nothing (own points, bays, road segment ID) says it is this list's. Names repeat
 * between suburbs, so the position may be another suburb's (PR 158 review).
 */
export function placedByName(l: KerbList, ref: RoadReference | null): string | undefined {
  if (!ref || (l.type === 'timed' && l.bayPoints?.length) || segmentPoints(l.segment) || roadSegmentIdOf(l)) return undefined;
  return ref.byName.get(segmentNameKey(l.segment.street, l.segment.fromStreet, l.segment.toStreet))?.id;
}

const M_PER_DEG = 111_320;

/** Metres from `p` to the nearest point of the polyline through `pts` (a single point is a point). */
export function distanceToPoints(p: LatLng, pts: readonly LatLng[]): number {
  const kx = M_PER_DEG * Math.cos((p.lat * Math.PI) / 180);
  const xy = (q: LatLng) => [(q.lng - p.lng) * kx, (q.lat - p.lat) * M_PER_DEG] as const;
  if (pts.length === 1) return Math.hypot(...xy(pts[0]!));
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = xy(pts[i]!), [bx, by] = xy(pts[i + 1]!);
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** Lists of one block lie within this of each other's lines (bays on one kerb, the centre line on another list). */
export const SAME_BLOCK_M = 60;
export const linesNear = (a: readonly LatLng[], b: readonly LatLng[]): boolean =>
  b.some((p) => distanceToPoints(p, a) <= SAME_BLOCK_M) || a.some((p) => distanceToPoints(p, b) <= SAME_BLOCK_M);

export interface Ranked<T> { item: T; distanceM: number | null }

/**
 * Nearest first. Lists without a position keep their incoming order after those with one; with no
 * fix nothing is reordered and no distance is given.
 */
export function nearestFirst<T>(items: readonly T[], here: LatLng | null, pointsOf: (item: T) => LatLng[] | null): Ranked<T>[] {
  const ranked = items.map((item, i) => {
    const pts = here ? pointsOf(item) : null;
    return { item, i, distanceM: pts && here ? distanceToPoints(here, pts) : null };
  });
  if (!here) return ranked.map(({ item }) => ({ item, distanceM: null }));
  return ranked
    .sort((a, b) => (a.distanceM === null ? (b.distanceM === null ? a.i - b.i : 1) : b.distanceM === null ? -1 : a.distanceM - b.distanceM || a.i - b.i))
    .map(({ item, distanceM }) => ({ item, distanceM }));
}

/** "40 m", "850 m", "1.2 km", "12 km". */
export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return m < 10_000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000)} km`;
}
