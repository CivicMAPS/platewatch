/**
 * Patrol sighting dedup (field test 2026-12-04, item 1, LOCKED): one vehicle gives one queue entry.
 *
 * Two sightings are the same vehicle when they have the same normalised plate, fall within a time
 * window and lie within a GPS radius, whatever their capture source. When one of the pair is a
 * manual (shutter) capture, the manual capture is kept. Sightings without a GPS fix are never
 * merged: the radius cannot be checked, so the officer reviews both.
 */
import { plateKey } from './plate';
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
}

/** Great-circle distance in metres. */
export function distanceM(a: Pick<GeoFix, 'latitude' | 'longitude'>, b: Pick<GeoFix, 'latitude' | 'longitude'>): number {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLng = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function isDuplicate(a: DedupCandidate, b: DedupCandidate, config: DedupConfig = DEFAULT_DEDUP): boolean {
  const key = plateKey(a.plate);
  if (!key || key !== plateKey(b.plate)) return false;
  if (Math.abs(a.at - b.at) > config.windowMs) return false;
  if (!a.location || !b.location) return false;
  return distanceM(a.location, b.location) <= config.radiusM;
}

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
