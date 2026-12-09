import { describe, expect, it } from 'vitest';
import { FLAG_CONFIRM_HINT, FLAG_LABEL, FLAG_MESSAGE } from '../src/lib/dismissal';
import { doublesAllowance, evaluate, flagApplies, newObservation } from '../src/lib/engine';
import { flagPermit, manualPermitError, manualPermitFlag, permitExpired, permitListEntries } from '../src/lib/permitList';
import type { PlateFlag } from '../src/lib/types';
import { backendFailure, backendUrlProblem } from '../src/ui/views/settings';
import { BackendError } from '../src/lib/backend';
import { at, r2P, timed } from './fixtures';

const TODAY = '2026-12-09';
const MON_0900 = at(2026, 12, 14, 9, 0);

describe('adding a disability or PX2 permit by hand (owner direction 09/12/2026)', () => {
  it('needs a plate and a disability or PX2 kind; state, number and expiry are optional but checked', () => {
    expect(manualPermitError({ plate: '', kind: 'px2' }, TODAY)).toMatch(/number plate/);
    expect(manualPermitError({ plate: ' - ', kind: 'px2' }, TODAY)).toMatch(/number plate/);
    expect(manualPermitError({ plate: 'ABC123', kind: 'emergency' as never }, TODAY)).toMatch(/Disability or PX2/);
    expect(manualPermitError({ plate: 'ABC123', kind: 'px2', state: 'XX' }, TODAY)).toMatch(/state/);
    expect(manualPermitError({ plate: 'ABC123', kind: 'px2', expires: '2026-12-08' }, TODAY)).toMatch(/already expired/);
    expect(manualPermitError({ plate: 'ABC123', kind: 'px2', expires: 'soon' }, TODAY)).toMatch(/date/);
    expect(manualPermitError({ plate: 'abc 123', kind: 'disability', state: 'NSW', number: 'MPS-1', expires: TODAY }, TODAY)).toBeNull();
  });

  it('becomes a manual tag the first scan checks (no confirmed day), with the permit details', () => {
    const f = manualPermitFlag({ plate: 'nsw px2 1', kind: 'px2', state: 'NSW', number: ' mps-778812 ', expires: '2027-06-30' }, 1000);
    expect(f).toEqual({ key: 'NSWPX21', plate: 'NSWPX21', kind: 'px2', createdAt: 1000, sourceScanId: '', confirmedDay: '', source: 'manual', permit: { number: 'MPS-778812', state: 'NSW', expires: '2027-06-30' } });
    expect(manualPermitFlag({ plate: 'ABC123', kind: 'disability', state: '', number: '', expires: '' }, 1).permit).toBeUndefined();
  });

  it('the permit list holds disability and PX2 tags only, newest first; expiry is day-based', () => {
    const flags: PlateFlag[] = [
      { key: 'A', plate: 'A', kind: 'disability', createdAt: 1, sourceScanId: 's', confirmedDay: '' },
      { key: 'B', plate: 'B', kind: 'emergency', createdAt: 3, sourceScanId: 's', confirmedDay: '' },
      { key: 'C', plate: 'C', kind: 'px2', createdAt: 2, sourceScanId: '', confirmedDay: '', permit: { expires: '2026-12-13' } },
    ];
    expect(permitListEntries(flags).map((f) => f.key)).toEqual(['C', 'A']);
    expect(permitExpired(flags[2]!, at(2026, 12, 13, 23, 59))).toBe(false);
    expect(permitExpired(flags[2]!, at(2026, 12, 14, 0, 1))).toBe(true);
  });

  it('reads permit details from a backup or the backend, dropping bad values', () => {
    expect(flagPermit({ number: 'X1', state: 'qld', expires: '2027-01-01', extra: 1 })).toEqual({ permit: { number: 'X1', state: 'QLD', expires: '2027-01-01' } });
    expect(flagPermit({ state: 'ZZ', expires: 'tomorrow' })).toEqual({});
    expect(flagPermit(null)).toEqual({});
  });

  it('labels a PX2 tag for the officer', () => {
    expect(FLAG_LABEL.px2).toBe('PX2 permit vehicle');
    expect(FLAG_MESSAGE.px2).toMatch(/PX2 permit vehicle — check vehicle/);
    expect(FLAG_CONFIRM_HINT.px2).toMatch(/double allowance/);
    expect(doublesAllowance('px2')).toBe(true);
    expect(doublesAllowance('disability')).toBe(true);
    expect(doublesAllowance('emergency')).toBe(false);
  });
});

describe('PX2 permit at the kerb: double time in green signed spaces, no disability-space access', () => {
  const px2: PlateFlag = { key: 'PX2001', plate: 'PX2001', kind: 'px2', createdAt: at(2026, 12, 9, 10), sourceScanId: '', confirmedDay: '', source: 'manual', permit: { state: 'NSW' } };
  const base = { hotLists: [], allowLists: [], observations: [], plate: 'PX2001' };

  it('timed space (paid or not): the check, then Confirmed times against 2 × the allowance', () => {
    for (const r of [r2P(), r2P({ code: '2P Meter', description: 'Pay by meter' })]) {
      const list = timed({ restrictions: [r], allowListIds: [] });
      const d = evaluate({ ...base, list, flags: [px2], at: MON_0900 }).decision;
      expect(d).toMatchObject({ kind: 'timed_flag_check', flag: { kind: 'px2' }, then: { kind: 'timed_new' }, confirmed: { kind: 'timed_new', concession: 'disability' } });
      if (d.kind !== 'timed_flag_check' || d.confirmed.kind !== 'timed_new') return;
      const o = newObservation({ id: 'o', list, plate: 'PX2001', scanId: 's', at: MON_0900, instance: d.confirmed.instance, concession: 'disability' });
      expect(o.limitMinutes).toBe(240);
    }
  });

  it('disability-only space: no doubling (the signed time applies)', () => {
    const list = timed({ restrictions: [r2P({ code: '2P DIS', description: 'Disabled permit holders only' })], allowListIds: [] });
    const d = evaluate({ ...base, list, flags: [px2], at: MON_0900 }).decision;
    expect(d).toMatchObject({ kind: 'timed_flag_check', confirmed: { kind: 'timed_new' } });
    if (d.kind === 'timed_flag_check' && d.confirmed.kind === 'timed_new') expect(d.confirmed.concession).toBeUndefined();
  });

  it('statutory space: never exempt, no check', () => {
    const list = timed({ restrictions: [r2P({ code: 'NSEGCV 15', limitMinutes: 15 })], allowListIds: [] });
    expect(evaluate({ ...base, list, flags: [px2], at: MON_0900 }).decision.kind).toBe('timed_new');
  });

  it('an expired listed permit no longer applies', () => {
    const list = timed({ allowListIds: [] });
    const expired = { ...px2, permit: { expires: '2026-12-13' } };
    expect(flagApplies(expired, list, MON_0900)).toBe(false);
    expect(flagApplies(expired, list, at(2026, 12, 13, 9))).toBe(true);
    expect(evaluate({ ...base, list, flags: [expired], at: MON_0900 }).decision.kind).toBe('timed_new');
  });
});

describe('Settings: Save and verify the backend', () => {
  it('accepts https addresses, and plain http only for local test servers', () => {
    expect(backendUrlProblem('')).toMatch(/Enter the server URL/);
    expect(backendUrlProblem('platewatch.civicmaps.com.au')).toMatch(/not a web address/);
    expect(backendUrlProblem('http://platewatch.civicmaps.com.au')).toMatch(/https/);
    expect(backendUrlProblem('https://platewatch.civicmaps.com.au')).toBeNull();
    expect(backendUrlProblem('http://127.0.0.1:8787')).toBeNull();
    expect(backendUrlProblem('http://localhost:8787')).toBeNull();
  });

  it('explains a refused token and a wrong address', () => {
    expect(backendFailure(new BackendError(401, 'auth', 'Unauthorised'))).toMatch(/did not accept this token/);
    expect(backendFailure(new BackendError(404, 'http', 'HTTP 404'))).toMatch(/not a PlateWatch server/);
    expect(backendFailure(new BackendError(0, 'network', 'Cannot reach the backend (offline).'))).toMatch(/Cannot reach/);
  });
});
