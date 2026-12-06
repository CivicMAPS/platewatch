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
 */
import { isPlateVariant, plateKey } from './plate';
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

/** `a` is the queued entry (its latest repeat counts), `b` the incoming sighting. */
export function isDuplicate(a: DedupCandidate, b: DedupCandidate, config: DedupConfig = DEFAULT_DEDUP): boolean {
  if (!samePlate(a.plate, b.plate)) return false;
  if (Math.abs((a.lastAt ?? a.at) - b.at) > config.windowMs) return false;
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
export function dedupSighting(queued: readonly DedupCandidate[], incoming: DedupCandidate, config: DedupConfig = DEFAULT_DEDUP): DedupResult {
  const index = queued.findIndex((q) => isDuplicate(q, incoming, config));
  if (index < 0) return { action: 'add' };
  return incoming.manual && !queued[index]!.manual ? { action: 'replace', index } : { action: 'drop', index };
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
