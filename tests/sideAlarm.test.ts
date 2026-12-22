/** Field reliability workplan 17/12/2026, package 4: one return per street side and pass. */
import { describe, expect, it } from 'vitest';
import { newObservation } from '../src/lib/engine';
import { anchorOf, closePass, dueMembers, freezePass, planSides, sideOf, type PassBook } from '../src/lib/sideAlarm';
import type { Observation, StreetSide, TimedList } from '../src/lib/types';
import { at, r2P, timed } from './fixtures';

const T = (h: number, m = 0) => at(2026, 12, 17, h, m);
const r1P = r2P({ id: 'r-1p', code: '1P', limitMinutes: 60, days: [0, 1, 2, 3, 4, 5, 6], startTime: '08:00', endTime: '18:00' });
const r2 = r2P({ id: 'r-2p', code: '2P', limitMinutes: 120, days: [0, 1, 2, 3, 4, 5, 6], startTime: '08:00', endTime: '18:00' });
const seg = (side: StreetSide, from = 'Kings St', to = 'York St') => ({ street: 'Armstrong Street', fromStreet: from, toStreet: to, side, suburb: '' });
const list = (id: string, side: StreetSide, patch: Partial<TimedList> = {}) =>
  timed({ id, displayId: 'com-100', roadSegmentId: 'A', restrictions: [r1P, r2], segment: seg(side), ...patch });
const northA = list('nA', 'north');
const northA2 = list('nA2', 'north', { name: 'imported part' });
const southA = list('sA', 'south');
const northB = list('nB', 'north', { roadSegmentId: 'B' });
const otherCouncil = list('nX', 'north', { displayId: 'copp-100' });
const lists = [northA, northA2, southA, northB, otherCouncil];

const obs = (l: TimedList, id: string, t: number, r = r1P, end = T(18)): Observation =>
  newObservation({ id, list: l, plate: id.toUpperCase(), scanId: `s-${id}`, at: t, instance: { restriction: r, start: T(8), end } });
const plan = (active: Observation[], book: PassBook = {}, now = T(9, 30), lead = 0) => planSides(book, lists, active, lead, now);

describe('package 4: side identity', () => {
  it('same council, segment and side merge; opposite side, adjoining segment and another council do not', () => {
    expect(sideOf(northA).key).toBe(sideOf(northA2).key);
    expect(new Set([northA, southA, northB, otherCouncil].map((l) => sideOf(l).key)).size).toBe(4);
  });

  it('a list with no segment identity is its own local side and is never merged', () => {
    const bare = (id: string) => timed({ id, roadSegmentId: undefined, segment: { street: '', fromStreet: '', toStreet: '', side: 'north', suburb: '' } });
    expect(sideOf(bare('x'))).toMatchObject({ key: 'local:x', local: true });
    expect(sideOf(bare('y')).key).not.toBe(sideOf(bare('x')).key);
  });

  it('without a council road segment ID, the described segment (street and both cross streets) identifies it', () => {
    const a = timed({ id: 'a', roadSegmentId: undefined, segment: seg('east', 'Kings St', 'York St') });
    const b = timed({ id: 'b', roadSegmentId: undefined, segment: seg('east', 'York Street', 'Kings Street') });
    const c = timed({ id: 'c', roadSegmentId: undefined, segment: seg('east', 'York St', 'Queen St') });
    expect(sideOf(a).key).toBe(sideOf(b).key);
    expect(sideOf(c).key).not.toBe(sideOf(a).key);
  });
});

describe('package 4: the workplan example', () => {
  const a = obs(northA, 'a', T(9)), b = obs(northA2, 'b', T(9, 4)), c = obs(northA, 'c', T(9, 8));
  const south = obs(southA, 's', T(9, 5));

  it('north 1P first scans at 09:00, 09:04, 09:08 (two lists) → one return at 10:08; south 09:05 → its own 10:05', () => {
    const { plans } = plan([a, b, c, south]);
    expect(plans).toHaveLength(2);
    const north = plans.find((p) => p.sideKey === sideOf(northA).key)!;
    expect(north).toMatchObject({ expiresAt: T(10, 8), scanCount: 3, anchorId: 'c', listIds: ['nA', 'nA2'], dueBeforeReturn: 2, earliestExpiresAt: T(10) });
    expect(plans.find((p) => p.sideKey === sideOf(southA).key)!.expiresAt).toBe(T(10, 5));
  });

  it('a repeat at 09:12 (a rescan: the same observation) changes nothing; the first car is individually due at 10:00', () => {
    const before = plan([a, b, c]).plans[0]!;
    const after = plan([a, b, { ...c, lastScanId: 'resight', scanCount: 2 }]).plans[0]!;
    expect(after.expiresAt).toBe(before.expiresAt);
    expect(after.revision).toBe(before.revision);
    expect(dueMembers([a, b, c], T(10))).toBe(1);
  });

  it('removing the 09:08 observation before delivery moves the return to 10:04', () => {
    const { book } = plan([a, b, c]);
    const p = plan([a, b, { ...c, status: 'dismissed' }], book).plans[0]!;
    expect(p.expiresAt).toBe(T(10, 4));
    expect(p.passId).toBe(plan([a, b, c]).plans[0]!.passId);
  });

  it('a 2P vehicle at 09:00 neither moves the 10:08 return nor makes it due early', () => {
    const a2 = obs(northA, 'a', T(9), r2);
    const p = plan([a2, b, c]).plans[0]!;
    expect(p).toMatchObject({ expiresAt: T(10, 8), laterThanReturn: 1, latestExpiresAt: T(11), restriction: '1P' });
  });
});

describe('package 4: members and anchor', () => {
  it('excludes payment-only, closed, voided and ended-period timings', () => {
    const base = obs(northA, 'a', T(9));
    const later = obs(northA, 'b', T(9, 20));
    for (const x of [{ ...later, paymentOnly: true }, { ...later, status: 'expired' as const }, { ...later, status: 'reset' as const }, { ...later, windowEndsAt: T(9, 25) }]) {
      expect(plan([base, x]).plans[0]!.expiresAt).toBe(T(10));
    }
  });

  it('anchor: latest original start, observation ID breaking a tie; never the latest expiry', () => {
    expect(anchorOf([{ id: 'b', startedAt: 5 }, { id: 'c', startedAt: 5 }, { id: 'a', startedAt: 4 }])!.id).toBe('c');
    // An earlier offline scan saved late does not become the anchor.
    const late = { ...obs(northA, 'z', T(8, 50)) };
    expect(plan([obs(northA, 'a', T(9)), late]).plans[0]!.anchorId).toBe('a');
  });

  it('50 eligible scans across two lists on one side → one plan', () => {
    const many = Array.from({ length: 50 }, (_, i) => obs(i % 2 ? northA : northA2, `v${String(i).padStart(2, '0')}`, T(9) + i * 30_000));
    const { plans } = plan(many);
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ scanCount: 50, anchorId: 'v49', expiresAt: T(10) + 49 * 30_000 });
  });

  it('deferred when the return falls at or after the restriction end', () => {
    const o = obs(northA, 'a', T(17, 30), r1P, T(18));
    expect(plan([o], {}, T(17, 31)).plans[0]).toMatchObject({ deferred: true, restrictionEndsAt: T(18) });
  });
});

describe('package 4: pass lifecycle', () => {
  const a = obs(northA, 'a', T(9)), b = obs(northA, 'b', T(9, 4));

  it('membership freezes at the first due alert; later mark-ups start a new pass', () => {
    let r = plan([a, b]);
    const p1 = r.plans[0]!;
    const book = freezePass(r.book, p1, T(10, 4));
    const c = obs(northA2, 'c', T(10, 6));
    r = plan([a, b, c], book, T(10, 7));
    expect(r.plans).toHaveLength(2);
    expect(r.plans.map((p) => [p.passId === p1.passId, p.expiresAt])).toEqual([[true, T(10, 4)], [false, T(11, 6)]]);
  });

  it('a confirmed pass is never planned again, even when its anchor changes', () => {
    let r = plan([a, b]);
    const book = closePass(r.book, r.plans[0]!, 'confirmed', T(10, 5));
    r = plan([a, { ...b, status: 'dismissed' }], book, T(10, 6));
    expect(r.plans).toEqual([]);
    expect(r.book[sideOf(northA).key]![0]!.outcome).toBe('confirmed');
  });

  it('an emptied frozen pass is cancelled; an emptied side is pruned', () => {
    let r = plan([a]);
    const book = freezePass(r.book, r.plans[0]!, T(10));
    r = plan([{ ...a, status: 'dismissed' }], book, T(10, 1));
    expect(r.plans).toEqual([]);
    expect(r.book).toEqual({});
  });

  it('a durable pass id: the same id across replans and a restart (the book is stored)', () => {
    const r1 = plan([a]);
    const r2 = plan([a, b], JSON.parse(JSON.stringify(r1.book)) as PassBook);
    expect(r2.plans[0]!.passId).toBe(r1.plans[0]!.passId);
  });

  it('freeze and close are idempotent', () => {
    const r = plan([a, b]);
    const f = freezePass(r.book, r.plans[0]!, T(10));
    expect(freezePass(f, r.plans[0]!, T(10, 2))).toBe(f);
    const c = closePass(f, r.plans[0]!, 'confirmed', T(10, 3));
    expect(closePass(c, r.plans[0]!, 'unanswered', T(10, 4))[sideOf(northA).key]![0]!.outcome).toBe('confirmed');
  });
});

it('reanchors 19 readings without moving the opposite side or the next pass', () => {
  const cars = Array.from({ length: 19 }, (_, i) => obs(northA, 'car' + i, T(9, i)));
  const opposite = obs(southA, 'other', T(9));
  const first = plan([...cars, opposite]);
  expect(first.plans).toHaveLength(2);
  const north = first.plans.find(p => p.anchorId === 'car18')!;
  const frozen = freezePass(first.book, north, T(10, 18));
  const next = plan([...cars.slice(0, -1), opposite, obs(northA, 'next', T(10, 20))], frozen, T(10, 21));
  expect(next.plans.map(p => p.anchorId).sort()).toEqual(['car17', 'next', 'other']);
  expect(next.plans.find(p => p.passId === north.passId)?.expiresAt).toBe(T(10, 17));
});
