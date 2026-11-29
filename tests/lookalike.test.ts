import { describe, expect, it } from 'vitest';
import { newObservation } from '../src/lib/engine';
import { firstLookalike, hotLookalikes, logChoice, permitLookalikes, sameVehicleLink, timedLookalikes } from '../src/lib/lookalike';
import { allow, at, hot, r2P, timed } from './fixtures';

const list = timed();
const inst = { restriction: r2P(), start: at(2026, 11, 21, 8), end: at(2026, 11, 21, 18) };
const obs = (plate: string, h: number, id = `o-${plate}`) => newObservation({ id, list, plate, scanId: `s-${plate}`, at: at(2026, 11, 21, h), instance: inst });

describe('look-alike candidates by source (WF-S28)', () => {
  it('finds a running timing on this segment by look-alike class (R·P: the 1QP6QX / 1QR6QX field misread)', () => {
    const got = timedLookalikes('1QP6QX', list.id, [obs('1QR6QX', 9), obs('1QD6QX', 10), obs('1QP6QX', 11)]);
    expect(got.map((x) => x.observation.plate)).toEqual(['1QR6QX']); // D is not in the R·P class; exact is not a look-alike
  });

  it('orders several timed candidates oldest first', () => {
    const got = timedLookalikes('QF8B77', list.id, [obs('QFBB77', 10), obs('QF8877', 9)]);
    expect(got.map((x) => x.observation.plate)).toEqual(['QF8877', 'QFBB77']);
  });

  it('finds hot-list look-alikes on every hot list', () => {
    expect(hotLookalikes('2QF907', [hot(['ZQF907'])]).map((x) => x.entry.plate)).toEqual(['ZQF907']);
    expect(hotLookalikes('ZQF907', [hot(['ZQF907'])])).toEqual([]); // exact: a hit, not a look-alike
  });

  it('finds permit look-alikes on allow lists linked to the segment only', () => {
    expect(permitLookalikes('3QF907', list, [allow(['3QF90T'])]).map((x) => x.entry.plate)).toEqual(['3QF90T']);
    expect(permitLookalikes('3QF907', timed({ allowListIds: [] }), [allow(['3QF90T'])])).toEqual([]);
  });

  it('hints in the routing order hot → permit → timed', () => {
    const sources = { hotLists: [hot(['QF8877'])], allowLists: [allow(['QF8877'])], observations: [obs('QF8877', 9)], list };
    expect(firstLookalike('QF8B77', sources)?.source).toBe('hot');
    expect(firstLookalike('QF8B77', { ...sources, hotLists: [] })?.source).toBe('allow');
    expect(firstLookalike('QF8B77', { ...sources, hotLists: [], allowLists: [] })?.source).toBe('timed');
    expect(firstLookalike('XYZ999', sources)).toBeNull();
  });

  it('logs each choice with the plate as read and the candidate', () => {
    const o = obs('1QR6QX', 9, 'obs-1');
    const link = logChoice('1QP6QX', { source: 'timed', observation: o }, 'same', 1234);
    expect(link).toEqual({ readAs: '1QP6QX', candidatePlate: '1QR6QX', source: 'timed', candidateId: 'obs-1', choice: 'same', decidedAt: 1234 });
    expect(sameVehicleLink([logChoice('1QP6QX', { source: 'timed', observation: o }, 'different'), link])).toBe(link);
    expect(sameVehicleLink([logChoice('1QP6QX', { source: 'timed', observation: o }, 'different')])).toBeUndefined();
  });
});
