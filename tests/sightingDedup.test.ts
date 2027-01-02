import { describe, expect, it } from 'vitest';
import { carLink, dedupSighting, DismissedNearby, distanceM, isDuplicate, mergeReadState, type DedupCandidate } from '../src/lib/sightingDedup';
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
    expect(isDuplicate(a, { ...a, manual: false, plate: 'XYZ987' })).toBe(false);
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

describe('dedup follow-up (owner decisions 2026-12-06)', () => {
  /** Mirrors scan.ts: a dropped repeat restarts the kept entry's window. */
  function ingestRolling(queue: DedupCandidate[], s: DedupCandidate): string {
    const r = dedupSighting(queue, s);
    if (r.action === 'add') queue.push(s);
    else {
      const kept = r.action === 'replace' ? { ...s } : queue[r.index]!;
      kept.lastAt = s.at;
      kept.lastLocation = s.location;
      if (r.action === 'replace') queue[r.index] = kept;
    }
    return r.action;
  }

  it('rolls the window: repeats 7 s apart merge for as long as they keep coming', () => {
    const queue: DedupCandidate[] = [];
    const reads = [0, 7_000, 14_000, 21_000, 28_000].map((at) => ingestRolling(queue, { plate: 'VIC70R', at, manual: false, location: here }));
    expect(reads).toEqual(['add', 'drop', 'drop', 'drop', 'drop']);
    expect(queue).toHaveLength(1);
  });

  it('a gap over the window after the last repeat starts a new entry', () => {
    const queue: DedupCandidate[] = [];
    ingestRolling(queue, { plate: 'VIC70R', at: 0, manual: false, location: here });
    ingestRolling(queue, { plate: 'VIC70R', at: 9_000, manual: false, location: here });
    expect(ingestRolling(queue, { plate: 'VIC70R', at: 19_500, manual: false, location: here })).toBe('add');
  });

  it('linked variants count as the same plate (8OL1EO / 8AL1EO, 2CT6LM / 2CT6LN)', () => {
    const a: DedupCandidate = { plate: '8OL1EO', at: 0, manual: false, location: here };
    expect(isDuplicate(a, { ...a, plate: '8AL1EO', at: 5_000 })).toBe(true);
    expect(isDuplicate({ ...a, plate: '2CT6LM' }, { ...a, plate: '2CT6LN' })).toBe(true);
  });

  it('a dismissed plate is suppressed within the radius, with its variants, and only there', () => {
    const d = new DismissedNearby();
    d.add('8OL1EO', here);
    expect(d.suppresses('8OL1EO', near)).toBe(true);
    expect(d.suppresses('8AL1EO', here)).toBe(true);
    expect(d.suppresses('8OL1EO', far)).toBe(false);
    expect(d.suppresses('8OL1EO', null)).toBe(false);
    expect(d.suppresses('XYZ987', here)).toBe(false);
    d.add('ABC123', null);
    expect(d.suppresses('ABC123', here)).toBe(false);
  });
});

describe('mergeReadState (PR #18 review)', () => {
  it('keeps a plate-read state from the dropped duplicate over an inferred one', () => {
    const kept = { state: 'VIC', stateSource: 'inferred' as const };
    mergeReadState(kept, { state: 'NSW', stateSource: 'ocr' });
    expect(kept).toEqual({ state: 'NSW', stateSource: 'ocr' });
  });

  it('fills a missing state from the dropped duplicate', () => {
    const kept: { state?: string; stateSource?: 'ocr' | 'inferred' | 'officer' } = {};
    mergeReadState(kept, { state: 'QLD', stateSource: 'ocr' });
    expect(kept).toEqual({ state: 'QLD', stateSource: 'ocr' });
  });

  it('never replaces a read or officer state, or takes an inferred one', () => {
    const read = { state: 'VIC', stateSource: 'ocr' as const };
    mergeReadState(read, { state: 'NSW', stateSource: 'ocr' });
    expect(read.state).toBe('VIC');
    const inferred = { state: 'VIC', stateSource: 'inferred' as const };
    mergeReadState(inferred, { state: 'NSW', stateSource: 'inferred' });
    expect(inferred.state).toBe('VIC');
  });
});

describe('a doubtful reading 3 characters from the same car (field test 2/1/2027)', () => {
  const first: DedupCandidate = { plate: 'ABC123', at: 1_000, manual: false, location: here };
  const second = (over: Partial<DedupCandidate> = {}): DedupCandidate => ({ plate: 'A8G12B', at: 1_500, manual: false, location: near, doubtful: true, ...over });

  it('is one queue entry, whichever of the two is doubtful', () => {
    expect(carLink(first, second())).toBe('plate3');
    expect(dedupSighting([first], second())).toEqual({ action: 'drop', index: 0 });
    expect(dedupSighting([{ ...first, doubtful: true }], second({ doubtful: false }))).toEqual({ action: 'drop', index: 0 });
  });
  it('stays two entries when both are clean plates, over 2 s apart, too far apart, or 4 characters apart', () => {
    expect(dedupSighting([first], second({ doubtful: false })).action).toBe('add');
    expect(dedupSighting([first], second({ at: 3_001 })).action).toBe('add');
    expect(dedupSighting([first], second({ location: far })).action).toBe('add');
    expect(dedupSighting([first], second({ plate: 'X8G12B' })).action).toBe('add');
  });
  // Review of #212: LKT306 and LKT879 parked together; the shutter took LKT879 again, its raw text with an extra character.
  it('goes to the closest queued plate, and is no match at all while a closer one is queued', () => {
    const one: DedupCandidate = { plate: 'LKT306', at: 1_000, manual: false, location: here };
    const two: DedupCandidate = { plate: 'LKT879', at: 1_200, manual: false, location: near };
    const again: DedupCandidate = { plate: 'LKT879', at: 2_000, manual: true, location: near, doubtful: true };
    expect(dedupSighting([one, two], again)).toEqual({ action: 'replace', index: 1 });
    expect(dedupSighting([two, one], again)).toEqual({ action: 'replace', index: 0 });
    // Two edits from the first, the same plate as the second.
    expect(dedupSighting([{ ...one, plate: 'LKT8B6' }, two], again)).toEqual({ action: 'replace', index: 1 });
    // Its own car was last seen too long ago to merge: a new entry, never the other car.
    expect(dedupSighting([one, { ...two, at: -20_000 }], again)).toEqual({ action: 'add' });
  });
  it('never merges a hot-list plate', () => {
    expect(dedupSighting([first], second(), undefined, (p) => p === 'ABC123').action).toBe('add');
    expect(dedupSighting([first], second(), undefined, (p) => p === second().plate).action).toBe('add');
  });
});
