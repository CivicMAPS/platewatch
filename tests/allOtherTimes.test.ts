import { describe, expect, it } from 'vitest';
import { allOtherTimes, allOtherTimesText, isAllOtherTimes, permitZoneInForce, restrictionInForce } from '../src/lib/restriction';
import type { TimedRestriction } from '../src/lib/types';

const r = (extra: Partial<TimedRestriction>): TimedRestriction => ({
  id: 'r', code: '2P', description: '', limitMinutes: 120, graceMinutes: 0, days: [1, 2, 3, 4, 5], allDay: false, startTime: '08:00', endTime: '18:00', ...extra,
});

/** Every 15 minutes of the week from Sunday 13/12/2026: PZ exactly when no restriction is in force. */
function expectComplement(restrictions: TimedRestriction[]) {
  const untimedControls = allOtherTimes(restrictions);
  const start = new Date(2026, 11, 13, 0, 0).getTime();
  for (let m = 0; m < 7 * 1440; m += 15) {
    const at = start + m * 60_000;
    const timed = !!restrictionInForce({ restrictions, untimedControls: [] }, at);
    expect(permitZoneInForce({ untimedControls }, at), new Date(at).toString()).toBe(!timed);
  }
  return untimedControls;
}

describe('Permit zone at all other times (owner 11/12/2026)', () => {
  it('2P Mon–Fri 08:00–18:00: weeknights and the weekend', () => {
    const pz = expectComplement([r({})]);
    expect(pz.every(isAllOtherTimes)).toBe(true);
    expect(pz).toContainEqual(expect.objectContaining({ days: [1, 2, 3, 4], startTime: '18:00', endTime: '08:00', allDay: false }));
    expect(pz).toContainEqual(expect.objectContaining({ days: [0, 6], allDay: true }));
    // 22:00 Tuesday is PZ; 11:00 Friday is the 2P.
    expect(permitZoneInForce({ untimedControls: pz }, new Date(2026, 11, 15, 22, 0).getTime())).toBe(true);
    expect(permitZoneInForce({ untimedControls: pz }, new Date(2026, 11, 11, 11, 0).getTime())).toBe(false);
  });
  it('two restrictions, one overnight and one all day', () => {
    expectComplement([r({ days: [1, 2, 3, 4, 5], startTime: '07:30', endTime: '19:00' }), r({ id: 'r2', days: [6], allDay: true }), r({ id: 'r3', days: [0], startTime: '22:00', endTime: '02:00' })]);
  });
  it('a restriction at all times every day leaves no permit zone', () => {
    expect(allOtherTimes([r({ days: [0, 1, 2, 3, 4, 5, 6], allDay: true })])).toEqual([]);
  });
  it('no restrictions: permit zone at all times', () => {
    expect(allOtherTimes([])).toEqual([expect.objectContaining({ days: [0, 1, 2, 3, 4, 5, 6], allDay: true })]);
  });
});

describe('All other times, in a few words', () => {
  it('2P Mon–Fri 08:00–18:00', () => {
    expect(allOtherTimesText([r({})])).toBe('Mon–Thu 18:00–08:00 · Fri 18:00–Mon 08:00');
  });
  it('every day 08:00–18:00', () => {
    expect(allOtherTimesText([r({ days: [0, 1, 2, 3, 4, 5, 6] })])).toBe('Every day 18:00–08:00');
  });
  it('the whole week taken, or nothing taken', () => {
    expect(allOtherTimesText([r({ days: [0, 1, 2, 3, 4, 5, 6], allDay: true })])).toBe('');
    expect(allOtherTimesText([])).toBe('All times');
  });
});

it('whole free days read as "all day"', () => {
  expect(allOtherTimesText([r({ allDay: true })])).toBe('Sat–Sun all day');
});
