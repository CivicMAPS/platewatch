import { describe, expect, it } from 'vitest';
import { FLAG_CONFIRM_HINT, FLAG_LABEL, FLAG_MESSAGE } from '../src/lib/dismissal';
import { doublesAllowance, evaluate, flagApplies, newObservation } from '../src/lib/engine';
import { flagPermit, manualPermitError, manualPermitFlag, observedPermitKeys, permitExpired, permitListEntries } from '../src/lib/permitList';
import type { PlateFlag } from '../src/lib/types';
import { backendFailure, backendUrlProblem } from '../src/ui/views/settings';
import { BackendError } from '../src/lib/backend';
import { at, r2P, timed } from './fixtures';
import { CSV_TEMPLATES, parseImportFile } from '../src/lib/importer';
import { BACKUP_SCHEMA, restoreSummary } from '../src/lib/backup';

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
    // Review R04: a supplied date that is not a real one marks the tag (never applied), unlike no date.
    expect(flagPermit({ state: 'ZZ', expires: 'tomorrow' })).toEqual({ permit: { invalidDate: true } });
    expect(flagPermit({ state: 'ZZ' })).toEqual({});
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

describe('disability & PX2 permits CSV', () => {
  const NOW = Date.parse('2026-12-09T10:00:00+11:00');

  it('reads plates, kind, issuing state, number and expiry; blank kind is disability', () => {
    const csv = ['plate,kind,state,permit_number,expires', 'dps 123,,nsw,mps-1,30/06/2027', 'PX2456,PX2,QLD,,', 'ABC789,Disability,SA,,'].join('\n');
    const r = parseImportFile(csv, 'interstate.csv', NOW);
    expect(r.kind).toBe('permits-csv');
    expect(r.issues).toEqual([]);
    expect(r.drafts).toEqual([]);
    expect(r.permits).toEqual([
      { plate: 'dps 123', kind: 'disability', state: 'NSW', number: 'mps-1', expires: '2027-06-30' },
      { plate: 'PX2456', kind: 'px2', state: 'QLD' },
      { plate: 'ABC789', kind: 'disability', state: 'SA' },
    ]);
    expect(manualPermitFlag(r.permits![0]!, NOW)).toMatchObject({ key: 'DPS123', plate: 'DPS123', kind: 'disability', source: 'manual', permit: { number: 'MPS-1', state: 'NSW', expires: '2027-06-30' } });
  });

  it('reports bad rows by row number and keeps the good ones; the same plate twice keeps the later row', () => {
    const csv = ['plate,kind,state,permit_number,expires', 'AAA111,resident,,,', ',px2,,,', 'BBB222,px2,XX,,', 'CCC333,,VIC,,2026-01-01', 'DDD444,,,,not a date', 'EEE555,disability,,,', 'EEE555,px2,,,'].join('\n');
    const r = parseImportFile(csv, 'p.csv', NOW);
    expect(r.issues.map((i) => i.row)).toEqual([2, 3, 4, 5, 6]);
    expect(r.issues[0]!.message).toMatch(/disability or PX2/);
    expect(r.issues[3]!.message).toMatch(/already expired/);
    expect(r.permits).toEqual([{ plate: 'EEE555', kind: 'px2' }]);
  });

  it('accepts the older column names (permit_type, permit_no, issuing_state, expiry)', () => {
    const r = parseImportFile('Plate,Permit_Type,Issuing_State,Permit_No,Expiry\nXYZ1,dps,ACT,77,2027-01-31', 'old.csv', NOW);
    expect(r.kind).toBe('permits-csv');
    expect(r.permits).toEqual([{ plate: 'XYZ1', kind: 'disability', state: 'ACT', number: '77', expires: '2027-01-31' }]);
  });

  it('leaves allow and hot list CSVs alone', () => {
    expect(parseImportFile(CSV_TEMPLATES.allow.header + '\n' + CSV_TEMPLATES.allow.example, 'a.csv', NOW).kind).toBe('allow-csv');
    expect(parseImportFile(CSV_TEMPLATES.hot.header + '\n' + CSV_TEMPLATES.hot.example, 'h.csv', NOW).kind).toBe('hot-csv');
  });
});

describe('restore summary', () => {
  it('counts tagged vehicles, so a tags-only restore does not read as nothing', () => {
    expect(restoreSummary({ lists: 0, scans: 0, dismissed: 0, tags: 3 })).toBe('Imported 0 lists, 0 scan records and 3 tagged vehicles.');
    expect(restoreSummary({ lists: 1, scans: 1, dismissed: 2, tags: 1 })).toBe('Imported 1 list, 1 scan record, 1 tagged vehicle and 2 dismissed captures.');
    expect(restoreSummary({ lists: 2, scans: 0, dismissed: 0, tags: 0 })).toBe('Imported 2 lists and 0 scan records.');
  });
});

describe('PR #25 review: permit dates and minimal CSV headers', () => {
  const NOW = Date.parse('2026-12-09T10:00:00+11:00');
  it('refuses dates that do not exist; a real leap day passes', () => {
    const at = (expires: string) => manualPermitError({ plate: 'ABC123', kind: 'disability', expires }, '2026-12-09');
    expect(at('2027-02-31')).toMatch(/real date/);
    expect(at('2027-02-29')).toMatch(/real date/);
    expect(at('2028-02-29')).toBeNull();
    const r = parseImportFile('plate,expires\nAAA111,31/02/2027\nBBB222,29/02/2028', 'p.csv', NOW);
    expect(r.issues).toEqual([{ file: 'p.csv', row: 2, message: 'Enter the expiry as a real date.' }]);
    expect(r.permits).toEqual([{ plate: 'BBB222', kind: 'disability', expires: '2028-02-29' }]);
  });

  it('reads the documented minimal headers as permit files; allow and hot lists keep precedence', () => {
    for (const header of ['plate', 'plate,state', 'plate,valid_to']) {
      const r = parseImportFile(`${header}\nMIN001${header.includes(',') ? ',' : ''}`, 'min.csv', NOW);
      expect(r.kind, header).toBe('permits-csv');
      expect(r.permits, header).toEqual([{ plate: 'MIN001', kind: 'disability' }]);
    }
    expect(parseImportFile('list_name,plate,valid_to\nResidents,ABC123,', 'a.csv', NOW).kind).toBe('allow-csv');
    expect(parseImportFile('plate,colour\nABC123,red', 'x.csv', NOW).kind).toBe('unknown');
  });
});


describe('PR #24 carried over: observed_at, the older tags template and backups', () => {
  const NOW = Date.parse('2026-12-09T10:00:00+11:00');

  it('reads an optional observed_at as the time the tag dates from; a bad or future one is refused by row', () => {
    const csv = [
      'plate,kind,state,observed_at',
      'OBS001,disability,VIC,2026-12-01T09:00:00+11:00',
      'OBS002,px2,,2026-12-01T09:00+11:00',
      'OBS003,,,2026-12-01T09:00:00',
      'OBS004,,,2026-02-30T09:00:00+11:00',
      'OBS005,,,2026-12-31T09:00:00+11:00',
      'OBS006,,,',
    ].join('\n');
    const r = parseImportFile(csv, 'o.csv', NOW);
    expect(r.kind).toBe('permits-csv');
    expect(r.issues.map((i) => i.row)).toEqual([4, 5, 6]);
    expect(r.issues[0]!.message).toMatch(/observed_at must be a past ISO date and time with a time zone/);
    const observed = Date.parse('2026-12-01T09:00:00+11:00');
    expect(r.permits).toEqual([
      { plate: 'OBS001', kind: 'disability', state: 'VIC', observedAt: observed },
      { plate: 'OBS002', kind: 'px2', observedAt: observed },
      { plate: 'OBS006', kind: 'disability' },
    ]);
    expect(manualPermitFlag(r.permits![0]!, NOW).createdAt).toBe(observed);
    expect(manualPermitFlag(r.permits![2]!, NOW).createdAt).toBe(NOW);
    expect([...observedPermitKeys(r.permits!)]).toEqual(['OBS001', 'OBS002']);
  });

  it('reads the PR #24 disability tags template as a permits file, with its observed_at', () => {
    const csv = 'plate,kind,registration_state,make,colour,body_type,observed_at,confirmed_day\nABC123,disability,VIC,Toyota,White,hatchback,2026-01-01T09:00:00+11:00,';
    const r = parseImportFile(csv, 'platewatch-disability-tags-template.csv', NOW);
    expect(r.kind).toBe('permits-csv');
    expect(r.issues).toEqual([]);
    expect(r.permits).toEqual([{ plate: 'ABC123', kind: 'disability', state: 'VIC', observedAt: Date.parse('2026-01-01T09:00:00+11:00') }]);
  });

  it('a PlateWatch backup given to Import lists says where to restore it', () => {
    const r = parseImportFile(JSON.stringify({ schema: BACKUP_SCHEMA, version: 1, lists: [], scans: [] }), 'backup.json', NOW);
    expect(r.kind).toBe('unknown');
    expect(r.issues).toEqual([{ file: 'backup.json', message: 'This is a PlateWatch backup: open Settings, choose Import backup, then Merge to restore it.' }]);
  });
});
