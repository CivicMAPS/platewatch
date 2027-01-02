import { describe, expect, it } from 'vitest';
import { buildKerbList, emptyKerbDraft, emptyRestriction, kerbProblems, type KerbDraft } from '../src/lib/kerbForm';
import { allOtherTimes, redSignOfCode, restrictionInForce, validateRestriction } from '../src/lib/restriction';
import { moveRedSignRows, signOfRedRow, signProblems } from '../src/lib/untimedSigns';
import type { TimedRestriction, UntimedControl, Weekday } from '../src/lib/types';

// Field report 03/01/2027: a new timed list whose only sign is an untimed No Stopping could not be
// saved, as its restriction row asked for a 1 to 1440 minute allowance.
const EVERY_DAY: Weekday[] = [0, 1, 2, 3, 4, 5, 6];
const row = (over: Partial<TimedRestriction> = {}): TimedRestriction => ({
  id: 'r1', code: 'NS', limitMinutes: Number.NaN, graceMinutes: 0, days: EVERY_DAY, allDay: true, startTime: '08:00', endTime: '18:00', description: '', ...over,
});
const nsSign: UntimedControl = { control: 'no_stopping', label: 'No Stopping', days: EVERY_DAY, allDay: true, startTime: '00:00', endTime: '24:00', description: '', extent: 'whole' };

describe('red sign codes typed as a restriction row', () => {
  it.each([
    ['NS', 'no_stopping'], ['ns', 'no_stopping'], ['N/S', 'no_stopping'], [' n.s. ', 'no_stopping'], ['No Stopping', 'no_stopping'],
    ['CW', 'clearway'], ['Clearway', 'clearway'], ['NP', 'no_parking'], ['No parking', 'no_parking'],
  ])('%s is a %s sign', (code, sign) => {
    expect(redSignOfCode(code)?.sign).toBe(sign);
  });

  it.each(['2P', 'P10', '1/2P', 'PZ', 'LZ', 'NSP', '', undefined])('%s is not a red sign', (code) => {
    expect(redSignOfCode(code)).toBeUndefined();
  });

  it('a time limit row still needs 1 to 1440 minutes', () => {
    expect(validateRestriction(row({ code: '2P', limitMinutes: Number.NaN }))).toContain('Time allowance must be between 1 and 1440 minutes.');
    expect(validateRestriction(row({ code: '2P', limitMinutes: 0 }))).toContain('Time allowance must be between 1 and 1440 minutes.');
    expect(validateRestriction(row({ code: '2P', limitMinutes: 1441 }))).toContain('Time allowance must be between 1 and 1440 minutes.');
    expect(validateRestriction(row({ code: '2P', limitMinutes: 120 }))).toEqual([]);
  });

  it('an NS row is checked as the whole-kerb sign it becomes, with no allowance', () => {
    const sign = signOfRedRow(row());
    expect(sign).toEqual(nsSign);
    expect(signProblems(sign!)).toEqual([]);
    // Its days and hours are still checked.
    expect(signProblems(signOfRedRow(row({ days: [] }))!)).toContain('Select at least one day.');
    expect(signOfRedRow(row({ code: 'CW', allDay: false, startTime: '07:00', endTime: '09:30', description: 'Morning' }))).toMatchObject({
      control: 'clearway', label: 'Clearway', allDay: false, startTime: '07:00', endTime: '09:30', description: 'Morning', extent: 'whole',
    });
    // No Parking takes the road rule's time, not the row's leftover allowance.
    expect(signOfRedRow(row({ code: 'NP', limitMinutes: 120 }))).not.toHaveProperty('signMinutes');
    expect(signOfRedRow(row({ code: '2P' }))).toBeUndefined();
  });

  it('moves red sign rows to the signs, once, and keeps time limits as rows', () => {
    const twoP = row({ id: 'r2', code: '2P', limitMinutes: 120, allDay: false, days: [1, 2, 3, 4, 5] });
    // The screenshot: NS as restriction 1 and NS under Signs without a time limit.
    expect(moveRedSignRows([row()], [nsSign])).toEqual({ restrictions: [], untimedControls: [nsSign] });
    // NS as a row only.
    expect(moveRedSignRows([row(), twoP], undefined)).toEqual({ restrictions: [twoP], untimedControls: [nsSign] });
    // Other hours, or a sign on part of the kerb only, are another sign.
    const part: UntimedControl = { ...nsSign, extent: 'part' };
    expect(moveRedSignRows([row()], [part]).untimedControls).toEqual([part, nsSign]);
    const cw = row({ code: 'CW', allDay: false, startTime: '07:00', endTime: '09:30' });
    expect(moveRedSignRows([cw], [nsSign]).untimedControls).toHaveLength(2);
    // Nothing to move: the list is left as it was.
    expect(moveRedSignRows([twoP], undefined)).toEqual({ restrictions: [twoP], untimedControls: undefined });
  });

  it('once saved, the No Stopping acts as the red sign it is', () => {
    const { restrictions, untimedControls } = moveRedSignRows([row()], undefined);
    const monday = new Date(2026, 10, 16, 12, 0).getTime();
    expect(restrictionInForce({ restrictions, untimedControls }, monday)?.restriction).toMatchObject({ code: 'NS', redSign: 'no_stopping' });
  });

  it('a red sign row takes no time from "permit zone at all other times"', () => {
    const ns = row({ allDay: false, days: [1, 2, 3, 4, 5], startTime: '07:00', endTime: '09:00' });
    expect(allOtherTimes([ns])).toEqual(allOtherTimes([]));
  });
});

describe('console kerb form with a red sign row', () => {
  const filled = (over: Partial<KerbDraft> = {}): KerbDraft => ({
    ...emptyKerbDraft(), street: 'Sample Street', fromStreet: 'Demo Rd', toStreet: 'Example Pde', side: 'north', suburb: 'Testville', ...over,
  });
  const nsRow = { ...emptyRestriction('r1'), code: 'NS', days: EVERY_DAY, allDay: true };

  it('asks for no allowance on an NS row, and still does on a time limit', () => {
    expect(kerbProblems(filled({ restrictions: [nsRow] }))).toEqual({});
    expect(kerbProblems(filled({ restrictions: [{ ...nsRow, days: [] }] }))['r-r1']).toContain('Select at least one day.');
    expect(kerbProblems(filled({ restrictions: [{ ...emptyRestriction('r2'), code: '2P', limit: '0' }] }))['r-r2']).toContain('Time allowance must be between 1 and 1440 minutes.');
  });

  it('publishes the NS row as a whole-kerb sign', () => {
    const l = buildKerbList(filled({ restrictions: [nsRow, { ...emptyRestriction('r2'), code: '2P' }] }), { id: 'k1', now: 1, from: 'c' });
    expect(l.restrictions.map((r) => r.code)).toEqual(['2P']);
    expect(l.untimedControls).toEqual([nsSign]);
  });
});
