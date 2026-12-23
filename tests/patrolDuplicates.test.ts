/**
 * Field test 2026-12-07 item 2 (owner): patrol at 11:29, 2 cars gave 3 records plus 1
 * within_allowance.
 *  - Grey Ford: YWD000 (raw YWD-000) and 1YND000 (raw LYND-000), 1.6 s apart, both with the badge
 *    CHADSTONE FORD, same GPS. Not linked: recorded twice.
 *  - Black Ford: ZX8A9NI and 1NG8XZ, 0.15 s apart. The officer typed 1NG8XZ into the ZX8A9NI item
 *    (a record); the real 1NG8XZ item was then within_allowance against that 6-second-old record.
 */
import { describe, expect, it } from 'vitest';
import { evaluate, newObservation } from '../src/lib/engine';
import { editDistance, isPlateVariant, isSameCarPlate } from '../src/lib/plate';
import {
  carLink, dedupSighting, DismissedNearby, isDuplicate, nearInTimeAndPlace, sameBadge, sameCarRecord, typedMerge,
  type DedupCandidate, type PatrolRecord,
} from '../src/lib/sightingDedup';
import type { GeoFix } from '../src/lib/types';
import { at, r2P, timed } from './fixtures';

const fix = (latitude: number, longitude: number): GeoFix => ({ latitude, longitude, accuracy: 5, altitude: null, altitudeAccuracy: null, heading: null, speed: null, timestamp: 0 });
const here = fix(-37.8136, 144.9631);
const T = at(2026, 12, 7, 11, 29, 10);

const grey1: DedupCandidate = { plate: 'YWD000', at: T, manual: false, location: here, badge: 'CHADSTONE FORD' };
const grey2: DedupCandidate = { plate: '1YND000', at: T + 1_600, manual: false, location: here, badge: 'CHADSTONE FORD' };
const black1: DedupCandidate = { plate: 'ZX8A9NI', at: T + 20_000, manual: false, location: here };
const black2: DedupCandidate = { plate: '1NG8XZ', at: T + 20_150, manual: false, location: here };

/** As scan.ts ingests sightings: add, drop the new one, or replace with the manual one. */
function ingest(queue: DedupCandidate[], s: DedupCandidate, isProtected?: (p: string) => boolean) {
  const r = dedupSighting(queue, s, undefined, isProtected);
  if (r.action === 'add') queue.push(s);
  else if (r.action === 'replace') queue[r.index] = s;
  return r;
}

describe('field test 2026-12-07 2.1: one car, one queue item', () => {
  it('replaying the 11:29 sequence gives 2 queue items (the second car merges when 1NG8XZ is typed, 2.2)', () => {
    const queue: DedupCandidate[] = [];
    expect([grey1, grey2, black1, black2].map((s) => ingest(queue, s).action)).toEqual(['add', 'drop', 'add', 'add']);
    expect(queue.map((q) => q.plate)).toEqual(['YWD000', 'ZX8A9NI', '1NG8XZ']);
    // Review: the grey Ford, then ZX8A9NI corrected to 1NG8XZ, which takes the queued 1NG8XZ with it.
    const [, reviewed, ...rest] = queue;
    const merged = typedMerge(rest, reviewed!, '1NG8XZ');
    expect(merged).toEqual([0]);
    const left = [queue[0]!, reviewed!, ...rest.filter((_, i) => !merged.includes(i))];
    expect(left.map((q) => q.plate)).toEqual(['YWD000', 'ZX8A9NI']);
  });

  it('YWD000 and 1YND000 link under rule (b) alone: a leading-glyph fix plus one substitution', () => {
    const plainA = { ...grey1, badge: undefined };
    const plainB = { ...grey2, badge: undefined };
    expect(isPlateVariant('YWD000', '1YND000')).toBe(false); // the 2026-12-06 rule did not link them
    expect(isSameCarPlate('YWD000', '1YND000')).toBe(true);
    expect(isSameCarPlate('YWD-000', 'LYND-000')).toBe(true); // as read
    expect(carLink(plainA, plainB)).toBe('plate2');
    expect(isDuplicate(plainA, plainB)).toBe(true);
  });

  it('YWD000 and 1YND000 link under rule (a) alone: the same badge within the window and radius', () => {
    expect(sameBadge(grey1.badge, ' chadstone  Ford ')).toBe(true);
    expect(nearInTimeAndPlace(grey1, grey2)).toBe(true);
    // Rule (a) does not need the plates to agree at all.
    const other = { ...grey2, plate: 'QQQ999' };
    expect(isSameCarPlate(grey1.plate, other.plate)).toBe(false);
    expect(carLink(grey1, other)).toBe('badge');
    expect(isDuplicate(grey1, other)).toBe(true);
    expect(isDuplicate(grey1, { ...other, badge: 'FORD' })).toBe(false);
    expect(isDuplicate(grey1, { ...other, badge: undefined })).toBe(false);
  });

  it('both rules still need the window and the radius (and a GPS fix)', () => {
    expect(isDuplicate(grey1, { ...grey2, at: T + 10_001 })).toBe(false);
    expect(isDuplicate(grey1, { ...grey2, location: fix(-37.8126, 144.9631) })).toBe(false);
    expect(isDuplicate(grey1, { ...grey2, location: null })).toBe(false);
    // The window rolls from the latest repeat (unchanged).
    expect(isDuplicate({ ...grey1, lastAt: T + 9_000 }, { ...grey2, at: T + 18_000 })).toBe(true);
  });

  it('plates 3 edits apart, or shorter than 5 characters, are not linked by rule (b)', () => {
    expect(editDistance('YWD000', '1YND000')).toBe(2);
    expect(editDistance('ABC123', 'XYZ123', 2)).toBe(3);
    expect(isSameCarPlate('ABC123', 'AXY12Z')).toBe(false);
    expect(isSameCarPlate('AB12', 'XB13')).toBe(false);
    expect(isSameCarPlate('ZX8A9NI', '1NG8XZ')).toBe(false);
  });

  it('officer safety: a hot-list plate is never merged into another car by a badge or a 2-edit link', () => {
    const hot = (p: string) => p === '1YND000';
    const queue: DedupCandidate[] = [];
    expect([grey1, grey2].map((s) => ingest(queue, s, hot).action)).toEqual(['add', 'add']);
    // The same listed plate again is one car.
    expect(isDuplicate({ ...grey1, plate: '1YND000' }, grey2, undefined, hot)).toBe(true);
  });

  it('officer safety: a listed plate one character from a queued one gets its own entry and check (review PW01)', () => {
    const hot = (p: string) => p === 'ABC124';
    const plain = (plate: string, at: number): DedupCandidate => ({ plate, at, manual: false, location: here });
    expect(isDuplicate(plain('ABC123', T), plain('ABC124', T + 1_000))).toBe(true);
    expect(isDuplicate(plain('ABC123', T), plain('ABC124', T + 1_000), undefined, hot)).toBe(false);
    // Once queued, its repeats and misreads fold into it.
    expect(dedupSighting([plain('ABC123', T), plain('ABC124', T + 1_000)], plain('ABC124', T + 2_000), undefined, hot)).toEqual({ action: 'drop', index: 1 });
    expect(isDuplicate(plain('ABC124', T), plain('ABC12A', T + 1_000), undefined, hot)).toBe(true);
  });

  it('unchanged: a dismissed plate is suppressed within the radius by the earlier rule only', () => {
    const d = new DismissedNearby();
    d.add('YWD000', here);
    expect(d.suppresses('YWD000', here)).toBe(true);
    expect(d.suppresses('1YND000', here)).toBe(false);
  });
});

describe('field test 2026-12-07 2.2: a typed plate merges the queued capture of the same car', () => {
  it('typing 1NG8XZ into the ZX8A9NI item while 1NG8XZ is queued: 1 record and no within_allowance', () => {
    const queue = [black2];
    const merged = typedMerge(queue, black1, '1NG8XZ');
    expect(merged).toEqual([0]);
    queue.splice(0, 1);
    expect(queue).toHaveLength(0);
  });

  it('only within the window and radius of the capture under review; hot plates other than the typed one stay', () => {
    expect(typedMerge([{ ...black2, at: T + 40_000 }], black1, '1NG8XZ')).toEqual([]);
    expect(typedMerge([{ ...black2, location: null }], black1, '1NG8XZ')).toEqual([]);
    expect(typedMerge([black2], black1, 'ABC123')).toEqual([]);
    expect(typedMerge([{ ...black2, plate: '1NG8XS' }], black1, '1NG8XZ', undefined, (p) => p === '1NG8XS')).toEqual([]);
    expect(typedMerge([{ ...black2, plate: '1NG8XS' }], black1, '1NG8XZ')).toEqual([0]);
  });

  it('backstop: reviewed the other way round, the re-sighting is matched to the record of the same car, never within_allowance', () => {
    // 1NG8XZ reviewed first and recorded (a timing started); then ZX8A9NI is corrected to 1NG8XZ.
    const list = timed({ id: 'w', restrictions: [r2P({ days: [0, 1, 2, 3, 4, 5, 6] })] });
    const instance = { restriction: list.restrictions[0]!, start: at(2026, 12, 7, 8), end: at(2026, 12, 7, 18) };
    const timing = newObservation({ id: 'o1', list, plate: '1NG8XZ', scanId: 'rec-1', at: black2.at, instance });
    const d = evaluate({ at: black1.at + 6_000, plate: '1NG8XZ', list, observations: [timing], hotLists: [], allowLists: [] }).decision;
    expect(d).toMatchObject({ kind: 'timed_resighting', overstay: false });
    const records: PatrolRecord[] = [{ scanId: 'rec-1', candidate: black2 }];
    expect(sameCarRecord(records, black1, [timing.firstScanId, timing.lastScanId])?.scanId).toBe('rec-1');
    // A real re-sighting later, or elsewhere, is not the same capture.
    expect(sameCarRecord(records, { ...black1, at: black1.at + 120_000 }, ['rec-1'])).toBeUndefined();
    expect(sameCarRecord(records, black1, ['other'])).toBeUndefined();
  });
});
