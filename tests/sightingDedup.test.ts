import { describe, expect, it } from 'vitest';
import { dedupSighting, distanceM, isDuplicate, type DedupCandidate } from '../src/lib/sightingDedup';
import type { GeoFix } from '../src/lib/types';

const fix = (latitude: number, longitude: number): GeoFix => ({ latitude, longitude, accuracy: 5, altitude: null, altitudeAccuracy: null, heading: null, speed: null, timestamp: 0 });
const here = fix(-37.8136, 144.9631);
/** About 3.3 m north of `here`. */
const near = fix(-37.81357, 144.9631);
/** About 111 m north. */
const far = fix(-37.8126, 144.9631);

/** Mirrors the ingest in scan.ts: add, drop the new sighting, or replace with the manual one. */
function ingest(queue: DedupCandidate[], s: DedupCandidate): { action: string } {
  const r = dedupSighting(queue, s);
  if (r.action === 'add') queue.push(s);
  else if (r.action === 'replace') queue[r.index] = s;
  return r;
}

describe('patrol sighting dedup (field test item 1)', () => {
  it('measures metres between fixes', () => {
    expect(distanceM(here, near)).toBeGreaterThan(3);
    expect(distanceM(here, near)).toBeLessThan(5);
    expect(distanceM(here, far)).toBeGreaterThan(100);
  });

  it('manual then auto, 1 s apart and under 5 m: one queue entry, the manual one', () => {
    const queue: DedupCandidate[] = [];
    const events = [
      ingest(queue, { plate: '2CT6LM', at: 1_000, manual: true, location: here }),
      ingest(queue, { plate: '2ct-6lm', at: 2_040, manual: false, location: near }),
    ];
    expect(queue).toHaveLength(1);
    expect(queue[0]!.manual).toBe(true);
    expect(events.map((e) => e.action)).toEqual(['add', 'drop']);
  });

  it('auto then manual: the manual capture replaces the auto one', () => {
    const queue: DedupCandidate[] = [];
    ingest(queue, { plate: '2CT6LM', at: 1_000, manual: false, location: here });
    expect(ingest(queue, { plate: '2CT6LM', at: 2_000, manual: true, location: near }).action).toBe('replace');
    expect(queue).toHaveLength(1);
    expect(queue[0]!.manual).toBe(true);
  });

  it('keeps separate entries outside the window, outside the radius, for another plate, or without a fix', () => {
    const a: DedupCandidate = { plate: '2CT6LM', at: 0, manual: true, location: here };
    expect(isDuplicate(a, { ...a, manual: false, at: 10_000 })).toBe(true);
    expect(isDuplicate(a, { ...a, manual: false, at: 10_001 })).toBe(false);
    expect(isDuplicate(a, { ...a, manual: false, location: fix(-37.81351, 144.9631) })).toBe(false); // ~10.0+ m
    expect(isDuplicate(a, { ...a, manual: false, location: far })).toBe(false);
    expect(isDuplicate(a, { ...a, manual: false, plate: '2CT6LN' })).toBe(false);
    expect(isDuplicate(a, { ...a, manual: false, location: null })).toBe(false);
    expect(isDuplicate({ ...a, plate: '' }, { ...a, plate: '' })).toBe(false);
  });

  it('honours a configured window and radius', () => {
    const a: DedupCandidate = { plate: 'ABC123', at: 0, manual: false, location: here };
    const b: DedupCandidate = { ...a, at: 10_000, location: near };
    expect(isDuplicate(a, b, { windowMs: 5_000, radiusM: 25 })).toBe(false);
    expect(isDuplicate(a, b, { windowMs: 60_000, radiusM: 2 })).toBe(false);
    expect(isDuplicate(a, b, { windowMs: 60_000, radiusM: 25 })).toBe(true);
  });
});
