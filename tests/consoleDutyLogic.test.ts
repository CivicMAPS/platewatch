import { describe, expect, it } from 'vitest';
import { actionsOf, actorOf, confirmOf, dayWord, requestOf, setByOf, statusOf, titleOf, type DutyRow } from '../console-app/src/features/duty/dutyLogic';

const at = (h: number, m: number, daysAgo = 0) => { const d = new Date(2026, 11, 19 - daysAgo, h, m); return d.toISOString(); };
const NOW = new Date(2026, 11, 19, 13, 0).getTime();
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
    // Roster-only staff have a duty like anyone else (no "Roster only"); an old-console tick still shows.
    expect(statusOf(row({ hasAccount: false }), NOW)).toMatchObject({ code: 'off', text: 'OFF' });
    expect(statusOf(row({ hasAccount: false, shiftTick: true }), NOW)).toMatchObject({ code: 'shift', text: 'ON SHIFT (old console)' });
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
