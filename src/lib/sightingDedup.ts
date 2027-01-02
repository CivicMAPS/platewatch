/**
 * Patrol sighting dedup (field test 2026-12-04, item 1, LOCKED): one vehicle gives one queue entry.
 *
 * Two sightings are the same vehicle when they have the same normalised plate, fall within a time
 * window and lie within a GPS radius, whatever their capture source. When one of the pair is a
 * manual (shutter) capture, the manual capture is kept. Sightings without a GPS fix are never
 * merged: the radius cannot be checked, so the officer reviews both.
 *
 * Owner decisions 2026-12-06 (field test 5 Dec: a parked phantom read queued 4 times):
 *  - the window rolls: each merged repeat restarts it (`lastAt`, `lastLocation` on the queued entry);
 *  - linked variants (isPlateVariant: 8OL1EO / 8AL1EO) count as the same plate;
 *  - a plate dismissed at review is suppressed within the radius for the rest of the app session.
 *
 * Owner decisions, field test 2026-12-07 item 2 (patrol at 11:29: 2 cars, 3 records):
 *  - 2.1 two sightings within the window and radius are the same car when their plates are within
 *    2 edits, the fixes composing (isSameCarPlate). The same badge text no longer links them (owner
 *    23/12/2026, review PW02): two cars of one make parked together are each checked;
 *  - 2.2 a plate typed at review that matches another queued sighting merges it into the one
 *    record (`typedMerge`), and a record is never within_allowance against one from the same merge.
 * Field test 2/1/2027 (owner): two readings 3 edits apart were twice the same car, queued twice.
 * They are one car within 2 s when at least one is doubtful (not a plate format, or corrected to fit
 * one); two clean plates never are, as they can be two cars in one frame. The officer still reviews it.
 * The suppression of dismissed plates keeps the earlier rule (samePlate), unchanged.
 */
import { editDistance, isPlateVariant, isSameCarPlate, plateKey } from './plate';
import type { GeoFix } from './types';

export interface DedupConfig {
  /** Sightings further apart than this (ms) are different visits. */
  windowMs: number;
  /** Sightings further apart than this (metres) are different vehicles. */
  radiusM: number;
}

/** Owner decision 2026-12-04 (handoff item 6): 10 s / 10 m. Both are configurable per call. */
export const DEFAULT_DEDUP: DedupConfig = { windowMs: 10_000, radiusM: 10 };

export interface DedupCandidate {
  plate: string;
  at: number;
  manual: boolean;
  location: GeoFix | null;
  /** Queued entries: time and fix of the latest repeat merged into it (rolling window). */
  lastAt?: number;
  lastLocation?: GeoFix | null;
  /** The reading itself is doubtful: not a plate format, or corrected to fit one. */
  doubtful?: boolean;
}

/** The longest two readings 3 edits apart can be separated and still be one car. */
export const DOUBTFUL_WINDOW_MS = 2_000;

/** How two sightings are linked as one car, if they are: by plate (earlier rule), within 2 edits, or within 3 when one is doubtful. */
export type CarLink = 'plate' | 'plate2' | 'plate3';
/** Closest first. */
const LINKS: readonly CarLink[] = ['plate', 'plate2', 'plate3'];

export function carLink(a: Pick<DedupCandidate, 'plate' | 'doubtful'>, b: Pick<DedupCandidate, 'plate' | 'doubtful'>): CarLink | null {
  if (samePlate(a.plate, b.plate)) return 'plate';
  const x = plateKey(a.plate), y = plateKey(b.plate);
  if (!x || !y) return null;
  if (isSameCarPlate(x, y)) return 'plate2';
  return (a.doubtful || b.doubtful) && Math.min(x.length, y.length) >= 5 && editDistance(x, y, 3) <= 3 ? 'plate3' : null;
}

/** Within the window (from either's latest repeat) and the radius. Without both GPS fixes, never. */
export function nearInTimeAndPlace(a: DedupCandidate, b: DedupCandidate, config: DedupConfig = DEFAULT_DEDUP): boolean {
  const dt = Math.min(Math.abs((a.lastAt ?? a.at) - b.at), Math.abs((b.lastAt ?? b.at) - a.at));
  if (dt > config.windowMs) return false;
  const p = a.lastLocation ?? a.location, q = b.lastLocation ?? b.location;
  if (!p || !q) return false;
  return distanceM(p, q) <= config.radiusM;
}

/** Same plate, or a linked variant of it (one-character misread, look-alike glyphs). */
export function samePlate(a: string, b: string): boolean {
  const x = plateKey(a), y = plateKey(b);
  if (!x || !y) return false;
  return x === y || isPlateVariant(x, y);
}

/** Great-circle distance in metres. */
export function distanceM(a: Pick<GeoFix, 'latitude' | 'longitude'>, b: Pick<GeoFix, 'latitude' | 'longitude'>): number {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLng = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Plates that are never merged into another car by the 2.1 link (2 edits): hot-list plates
 * (officer safety, PR #19 review). Nor is one taken as a misread of a queued look-alike, which would
 * skip its check and alert (review of 99c904f, PW01); only the same plate again is the same car.
 */
export type Protected = (plate: string) => boolean;

/** `a` is the queued entry (its latest repeat counts), `b` the incoming sighting. */
export function isDuplicate(a: DedupCandidate, b: DedupCandidate, config: DedupConfig = DEFAULT_DEDUP, isProtected?: Protected): boolean {
  const link = carLink(a, b);
  if (!link) return false;
  if (link !== 'plate' && isProtected && (isProtected(a.plate) || isProtected(b.plate))) return false;
  if (isProtected?.(b.plate) && plateKey(a.plate) !== plateKey(b.plate)) return false;
  const windowMs = link === 'plate3' ? Math.min(config.windowMs, DOUBTFUL_WINDOW_MS) : config.windowMs;
  if (Math.abs((a.lastAt ?? a.at) - b.at) > windowMs) return false;
  const near = a.lastLocation ?? a.location;
  if (!near || !b.location) return false;
  return distanceM(near, b.location) <= config.radiusM;
}

/** Plates dismissed at review this app session, and where (owner decision 2026-12-06). */
export class DismissedNearby {
  private readonly entries: { plate: string; location: GeoFix }[] = [];
  constructor(private readonly radiusM: number = DEFAULT_DEDUP.radiusM) {}
  /** Without a GPS fix the radius cannot be checked, so nothing is suppressed. */
  add(plate: string, location: GeoFix | null | undefined): void {
    if (!plateKey(plate) || !location) return;
    this.entries.push({ plate, location });
  }
  suppresses(plate: string, location: GeoFix | null | undefined): boolean {
    if (!location) return false;
    return this.entries.some((e) => samePlate(e.plate, plate) && distanceM(e.location, location) <= this.radiusM);
  }
  clear(): void { this.entries.length = 0; }
}

/** One per app session: survives leaving and reopening the scan screen. */
export const sessionDismissed = new DismissedNearby();

export type DedupResult =
  /** No duplicate in the queue: add the sighting. */
  | { action: 'add' }
  /** Duplicate of queue[index], which is kept: drop the new sighting. */
  | { action: 'drop'; index: number }
  /** Duplicate of queue[index], a non-manual capture: the new manual sighting replaces it. */
  | { action: 'replace'; index: number };

/** What to do with `incoming` given the sightings already queued. */
export function dedupSighting(queued: readonly DedupCandidate[], incoming: DedupCandidate, config: DedupConfig = DEFAULT_DEDUP, isProtected?: Protected): DedupResult {
  // Review of #212: the closest plate wins, not the first in the queue: the same plate, a variant of it,
  // within 2 edits. Within 3 only when no queued car is closer, whenever that one was seen.
  const ranks = queued.map((q) => (plateKey(q.plate) === plateKey(incoming.plate) ? 0 : LINKS.indexOf(carLink(q, incoming)!) + 1 || Infinity));
  const closer = ranks.some((r) => r < 3);
  let index = -1;
  queued.forEach((q, i) => {
    if ((closer && ranks[i] === 3) || !isDuplicate(q, incoming, config, isProtected)) return;
    if (index < 0 || ranks[i]! < ranks[index]!) index = i;
  });
  if (index < 0) return { action: 'add' };
  return incoming.manual && !queued[index]!.manual ? { action: 'replace', index } : { action: 'drop', index };
}

/**
 * 2.2: the officer typed `typed` for the sighting under review (`reviewed`). Queued sightings of that
 * plate (or within 2 edits of it) within the window and radius of the reviewed one are the same car:
 * their indexes, to merge into the one record and drop from the queue. Hot-list plates other than
 * the typed one are never merged away.
 */
export function typedMerge(queued: readonly DedupCandidate[], reviewed: DedupCandidate, typed: string, config: DedupConfig = DEFAULT_DEDUP, isProtected?: Protected): number[] {
  const key = plateKey(typed);
  if (!key) return [];
  const out: number[] = [];
  queued.forEach((q, i) => {
    const k = plateKey(q.plate);
    if (!k || !(k === key || isSameCarPlate(k, key))) return;
    if (k !== key && isProtected?.(q.plate)) return;
    if (nearInTimeAndPlace(reviewed, q, config)) out.push(i);
  });
  return out;
}

/** A record made from a patrol capture, and that capture (with the plate recorded). */
export interface PatrolRecord {
  scanId: string;
  candidate: DedupCandidate;
}

/**
 * 2.2 backstop: the record among `records` that is one of `scanIds` (the timing a re-sighting matched)
 * and was made from a capture of the same car as `here` (window and radius). A re-sighting against
 * it is the same car, never within_allowance.
 */
export function sameCarRecord(records: readonly PatrolRecord[], here: DedupCandidate, scanIds: readonly string[], config: DedupConfig = DEFAULT_DEDUP): PatrolRecord | undefined {
  return records.find((r) => scanIds.includes(r.scanId) && nearInTimeAndPlace(r.candidate, here, config));
}

interface StateFields {
  state?: string;
  stateSource?: 'ocr' | 'inferred' | 'officer';
}

/**
 * When duplicates merge, a state read from the plate in the dropped sighting replaces an inferred or
 * missing state in the kept one (a manual capture can win the dedup with only the area's state).
 */
export function mergeReadState(kept: StateFields, dropped: StateFields): void {
  if (kept.stateSource === 'ocr' || kept.stateSource === 'officer') return;
  if (dropped.stateSource !== 'ocr' || !dropped.state) return;
  kept.state = dropped.state;
  kept.stateSource = 'ocr';
}
