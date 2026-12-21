import { describe, expect, it } from 'vitest';
import { actionsOf, actorOf, confirmOf, dayWord, requestOf, setByOf, statusOf, titleOf, type DutyRow } from '../console-app/src/features/duty/dutyLogic';

/** A Melbourne wall-clock time (AEDT, UTC+11, in December): duty times are the council's (review F8). */
const at = (h: number, m: number, daysAgo = 0) => new Date(Date.UTC(2026, 11, 19 - daysAgo, h - 11, m)).toISOString();
const NOW = new Date(at(13, 0)).getTime();
const row = (o: Partial<DutyRow>): DutyRow => ({
  id: 'S1', name: 'Demo Officer', role: 'officer', team: 'A', officerNumber: '4471', hasAccount: true,
  dutyId: null, signedOnAt: null, declaredEndAt: null, code: 'off', source: null, signedOnBy: null, note: null,
  availabilitySince: null, availabilityNote: null, availabilityBy: null, lastSignedOffAt: null, ...o,
});
const code2 = (o: Partial<DutyRow> = {}) => row({ dutyId: 'd1', code: 'code2', signedOnAt: at(7, 2), availabilitySince: at(7, 2), source: 'handset', signedOnBy: 'Demo Officer (S1)', ...o });

describe('console duty (D52)', () => {
  it('shows Code 2, Code 26 with its note, off since when, or on shift by the old console', () => {
    expect(statusOf(code2({ note: 'from depot' }), NOW)).toEqual({ code: 'code2', text: 'CODE 2 · 07:02', note: 'from depot' });
    expect(statusOf(code2({ code: 'code26', availabilitySince: at(12, 30), availabilityNote: 'meal' }), NOW)).toEqual({ code: 'code26', text: 'CODE 26 · 12:30', note: 'meal' });
    expect(statusOf(row({ lastSignedOffAt: at(16, 0, 1) }), NOW).text).toBe('OFF since 16:00 yesterday');
    expect(statusOf(row({ lastSignedOffAt: at(9, 5) }), NOW).text).toBe('OFF since 09:05');
    expect(statusOf(row({ lastSignedOffAt: at(9, 5, 3) }), NOW).text).toBe('OFF since 09:05 16/12');
    expect(statusOf(row({}), NOW).text).toBe('OFF');
    // Roster-only staff have a duty like anyone else (no "Roster only", no old-console tick since the switchover).
    expect(statusOf(row({ hasAccount: false }), NOW)).toMatchObject({ code: 'off', text: 'OFF' });
    expect(statusOf(code2({ hasAccount: false }), NOW)).toMatchObject({ code: 'code2' });
    expect(dayWord(at(0, 0), NOW)).toBe('');
  });

  it('says who set it: the handset, the console, or a radio call by name', () => {
    expect(setByOf(row({}))).toBe('');
    expect(setByOf(code2())).toBe('Handset');
    expect(setByOf(code2({ source: 'radio', signedOnBy: 'Demo Dispatch (D7)' }))).toBe('Radio · Demo Dispatch');
    expect(setByOf(code2({ role: 'team_supervisor', source: 'console' }))).toBe('Console');
    // Code 26 set by the officer on the handset, or by radio, after a radio sign-on.
    expect(setByOf(code2({ code: 'code26', availabilitySince: at(12, 30), availabilityBy: 'Demo Officer (S1)', source: 'radio', signedOnBy: 'Demo Dispatch (D7)' }))).toBe('Handset');
    expect(setByOf(code2({ code: 'code26', availabilitySince: at(12, 30), availabilityBy: 'Sgt Demo (S9)' }))).toBe('Radio · Sgt Demo');
    // Back to Code 2 by radio after a Code 26.
    expect(setByOf(code2({ availabilitySince: at(13, 0), availabilityBy: 'Demo Dispatch (D7)' }))).toBe('Radio · Demo Dispatch');
    expect(actorOf('Name (with) brackets (S2)')).toEqual({ name: 'Name (with) brackets', id: 'S2' });
  });

  it('offers the radio actions for the status, roster-only staff included', () => {
    expect(actionsOf(row({}))).toEqual(['code2']);
    expect(actionsOf(code2())).toEqual(['code26', 'sign-off']);
    expect(actionsOf(code2({ code: 'code26' }))).toEqual(['code2', 'sign-off']);
    expect(actionsOf(row({ hasAccount: false }))).toEqual(['code2']);
    expect(actionsOf(code2({ hasAccount: false }))).toEqual(['code26', 'sign-off']);
    expect(confirmOf(row({ name: 'Demo Officer Four', officerNumber: '4474' }), 'code2')).toBe('Log Code 2 for Demo Officer Four (4474) by radio?');
  });

  it('calls the radio routes: sign on when off, Code 26 on or off while on duty, sign off', () => {
    expect(requestOf(row({ id: 'S 1' }), 'code2', ' called in ')).toEqual({ path: '/api/duty/officers/S%201/sign-on', body: { note: 'called in' } });
    expect(requestOf(code2(), 'code26', 'meal')).toEqual({ path: '/api/duty/officers/S1/code26', body: { on: true, note: 'meal' } });
    expect(requestOf(code2({ code: 'code26' }), 'code2', '')).toEqual({ path: '/api/duty/officers/S1/code26', body: { on: false } });
    expect(requestOf(code2(), 'sign-off', '')).toEqual({ path: '/api/duty/officers/S1/sign-off', body: { note: undefined } });
  });

  it('counts Code 2 and Code 26 for the title', () => {
    expect(titleOf([code2(), code2({ id: 'S2' }), code2({ id: 'S3', code: 'code26' }), row({ id: 'S4' })])).toBe('Duty · 2 Code 2 · 1 Code 26');
    expect(titleOf([row({})])).toBe('Duty · 0 Code 2');
  });
});

describe('duty times are the council\'s, whatever the desk\'s clock (review F8)', () => {
  it('a 05:24 AEDT sign-on reads 05:24, not the browser zone\'s 18:24 the day before', () => {
    const t = '2026-12-21T18:24:00.000Z'; // 05:24 AEDT on 22/12
    expect(statusOf(row({ dutyId: 'd1', code: 'code2', signedOnAt: t }), Date.parse(t)).text).toBe('CODE 2 · 05:24');
    expect(statusOf(row({ dutyId: 'd1', code: 'code2', signedOnAt: t }), Date.parse(t), 'UTC').text).toBe('CODE 2 · 18:24');
  });
  it('days turn at the council\'s midnight, across a daylight-saving change', () => {
    // 23:30 AEDT on 21/12, read at 00:10 AEDT on 22/12: yesterday, though both are 21/12 in UTC.
    expect(dayWord('2026-12-21T12:30:00.000Z', Date.parse('2026-12-21T13:10:00.000Z'))).toBe('yesterday');
    expect(dayWord('2026-12-21T12:30:00.000Z', Date.parse('2026-12-21T13:10:00.000Z'), 'UTC')).toBe('');
    // Daylight saving starts 03/10/2027 at 02:00 AEST: 23:00 AEST on 02/10, read at 09:00 AEDT on 03/10.
    const off = row({ lastSignedOffAt: '2027-10-02T13:00:00.000Z' });
    expect(statusOf(off, Date.parse('2027-10-02T22:00:00.000Z')).text).toBe('OFF since 23:00 yesterday');
    // And it ends 02/04/2028 at 03:00 AEDT: 22:00 AEDT on 01/04, read at 10:00 AEST on 03/04.
    expect(statusOf(row({ lastSignedOffAt: '2028-04-01T11:00:00.000Z' }), Date.parse('2028-04-03T00:00:00.000Z')).text).toBe('OFF since 22:00 01/04');
  });
});
