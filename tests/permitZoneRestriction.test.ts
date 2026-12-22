/**
 * Field report 22/12/2026 (owner): residential permit zones were starting timers on vehicles with no
 * permit. A restriction coded PZ is a permit zone, not a time limit: with no permit applying it
 * raises the 728 flag straight away (a prompt, never an infringement on its own), with no timer.
 * The flag can be dismissed for a displayed visitor permit or a physical RPA (details entered), and
 * a permit can be added to a plate already scanned.
 */
import { describe, expect, it } from 'vitest';
import { evaluate, newObservation } from '../src/lib/engine';
import { dismissReasonsFor } from '../src/lib/dismissal';
import { fieldPermitFlag, fieldPermitList, replacesPermitTag, type FieldPermitInput } from '../src/lib/fieldPermit';
import { openPermitSighting } from '../src/lib/infringement';
import { rowLimit } from '../src/lib/kerbForm';
import { addPermitToScan, permitZoneDismissal, scanPermitZone } from '../src/lib/permitZoneCheck';
import { allOtherTimes, isPermitZoneCode, permitZoneInForce, restrictionInForce } from '../src/lib/restriction';
import { eligibleMember } from '../src/lib/sideAlarm';
import type { AllowList, Observation, ScanRecord, TimedList, TimedRestriction } from '../src/lib/types';
import { allow, at, r2P, timed } from './fixtures';

const MON_1000 = at(2026, 12, 21, 10, 0);
const TODAY = '2026-12-21';

const pzRow = (patch: Partial<TimedRestriction> = {}): TimedRestriction =>
  r2P({ id: 'r-pz', code: 'PZ', limitMinutes: 1440, days: [0, 1, 2, 3, 4, 5, 6], allDay: true, startTime: '00:00', endTime: '24:00', ...patch });

/** A residential permit zone entered as a restriction row coded PZ (copp, area 25). */
const pzKerb = (patch: Partial<TimedList> = {}): TimedList =>
  timed({ id: 'copp-pz', displayId: 'copp-20567', rpa: '25', restrictions: [pzRow()], allowListIds: [], ...patch });

/** A council permit list holding an area 25 RPA for RES025. */
const rpa25 = (): AllowList => {
  const a = allow(['RES025'], { id: 'copp-permits', name: 'CoPP permits' });
  Object.assign(a.entries[0]!, { permitNo: 'PKRP/04701/2026', rpa: '25', permitTypes: ['RPA'], council: { code: 'copp' }, validTo: '2027-06-30' });
  return a;
};

const decide = (list: TimedList, plate: string, extra: { allowLists?: AllowList[]; observations?: Observation[]; at?: number } = {}) =>
  evaluate({ at: extra.at ?? MON_1000, plate, list, hotLists: [], allowLists: extra.allowLists ?? [], observations: extra.observations ?? [] });

const zoneScan = (patch: Partial<ScanRecord> = {}): ScanRecord => ({
  id: 's-1', listId: 'copp-pz', observationId: null, plate: 'ABC123', key: 'ABC123', ocrText: 'ABC123', ocrConfidence: 92, corrected: false,
  outcome: 'permit_unconfirmed',
  meta: {
    capturedAt: MON_1000, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test',
    permitZone: { councilCode: 'copp', rpa: '25', segment: timed().segment },
  },
  image: new Blob(['jpeg'], { type: 'image/jpeg' }), thumb: new Blob(['jpeg'], { type: 'image/jpeg' }), sha256: 'x', createdAt: MON_1000,
  ...patch,
});

const rpaInput = (patch: Partial<FieldPermitInput> = {}): FieldPermitInput => ({
  plate: 'ABC123', permitNo: 'R25-7781', types: ['RPA'], council: 'copp', area: '25', street: '', validFrom: '', validTo: '2027-06-30', ...patch,
});

describe('PZ restriction codes', () => {
  it('reads PZ, P/Z and Permit zone as permit zones, never 2P, P15 or a description', () => {
    for (const c of ['PZ', 'pz', ' PZ ', 'PZ25', 'P/Z', 'Permit zone', 'PERMITZONE']) expect(isPermitZoneCode(c)).toBe(true);
    for (const c of ['2P', 'P15', '1/2P', 'LZ30', 'PZONE', '', undefined]) expect(isPermitZoneCode(c)).toBe(false);
  });

  it('a PZ row is no time limit: not "in force" as a restriction, but the kerb is a permit zone', () => {
    const l = pzKerb();
    expect(restrictionInForce(l, MON_1000)).toBeNull();
    expect(permitZoneInForce(l, MON_1000)).toBe(true);
  });

  it('kerb forms need no allowance for a PZ row', () => {
    expect(rowLimit({ code: 'PZ', limit: '' })).toBe(1440);
    expect(rowLimit({ code: '2P', limit: '' })).toBe(120);
    expect(rowLimit({ code: 'NS', limit: '' })).toBeNull();
  });

  it('"All other times" beside a PZ row is worked out from the timed rows only', () => {
    const withPz = allOtherTimes([r2P(), pzRow({ days: [1], allDay: false, startTime: '18:00', endTime: '20:00' })]);
    expect(withPz).toEqual(allOtherTimes([r2P()]));
  });
});

describe('PZ with no permit: the 728 flag straight away, no timer', () => {
  it('no permit held: "Permit unconfirmed" (the 728 check), not a timing', () => {
    const r = decide(pzKerb(), 'ABC123');
    expect(r.decision).toEqual({ kind: 'permit_unconfirmed' });
  });

  it('PZ with a permit for the area: the permit is shown as applying, no flag', () => {
    const r = decide(pzKerb(), 'RES025', { allowLists: [rpa25()] });
    expect(r.decision).toMatchObject({ kind: 'zone_permits', hits: [{ validity: 'valid', scope: 'applies', basis: 'RPA' }] });
  });

  it('a permit for another area does not clear the flag', () => {
    const r = decide(pzKerb({ rpa: '12' }), 'RES025', { allowLists: [rpa25()] });
    expect(r.decision).toMatchObject({ kind: 'zone_permits', hits: [{ scope: 'other_area' }] });
  });

  it('a timer started under a PZ row before this fix is closed and never becomes an overstay', () => {
    const l = pzKerb();
    const instance = { restriction: pzRow({ limitMinutes: 60 }), start: at(2026, 12, 21), end: at(2026, 12, 22) };
    const stale = newObservation({ id: 'o-1', list: l, plate: 'ABC123', scanId: 's-0', at: MON_1000 - 3 * 3_600_000, instance });
    expect(eligibleMember(stale, MON_1000)).toBe(false);
    const r = decide(l, 'ABC123', { observations: [stale] });
    expect(r.expireObservationIds).toEqual(['o-1']);
    expect(r.decision).toEqual({ kind: 'permit_unconfirmed' });
  });

  it('PZ outside its signed hours: no restriction, no flag (default)', () => {
    const l = pzKerb({ restrictions: [pzRow({ days: [1, 2, 3, 4, 5], allDay: false, startTime: '18:00', endTime: '23:00' })] });
    expect(decide(l, 'ABC123').decision).toMatchObject({ kind: 'timed_not_in_force' });
  });

  it('a time limit in force beside a PZ row still times (as "2P, PZ at all other times")', () => {
    const l = pzKerb({ restrictions: [r2P(), pzRow({ days: [1, 2, 3, 4, 5], allDay: false, startTime: '18:00', endTime: '08:00' })] });
    expect(decide(l, 'ABC123').decision).toMatchObject({ kind: 'timed_new', instance: { restriction: { code: '2P' } } });
    expect(decide(l, 'ABC123', { at: at(2026, 12, 21, 19, 0) }).decision).toEqual({ kind: 'permit_unconfirmed' });
  });

  it('non-PZ restrictions are unchanged', () => {
    const l = timed();
    expect(decide(l, 'ABC123').decision).toMatchObject({ kind: 'timed_new', instance: { restriction: { code: '2P', limitMinutes: 120 } } });
    expect(restrictionInForce(l, MON_1000)?.restriction.code).toBe('2P');
    expect(permitZoneInForce(l, MON_1000)).toBe(false);
    const ns = timed({ restrictions: [r2P({ code: 'P15', limitMinutes: 15 })] });
    expect(decide(ns, 'ABC123').decision).toMatchObject({ kind: 'timed_new', instance: { restriction: { limitMinutes: 15 } } });
  });
});

describe('dismissing the 728 flag at the vehicle', () => {
  it('offers visitor permit and physical RPA on a permit-zone flag, with or without a 728 to start', () => {
    const reasons = (offence: boolean) => dismissReasonsFor({ paid: false, overstay: false, statutory: false, permitZone: true, offence }).map((x) => x.reason);
    expect(reasons(false)).toEqual(['visitor_permit', 'rpa_displayed']);
    expect(reasons(true)).toEqual(['driver_returned', 'warning', 'visitor_permit', 'rpa_displayed']);
    // Not offered on a timed overstay.
    expect(dismissReasonsFor({ paid: false, overstay: true, statutory: false }).map((x) => x.reason)).not.toContain('visitor_permit');
  });

  it('visitor permit: dismissed with who and when; the read is kept as recorded; no 728 afterwards', () => {
    const s = zoneScan();
    const out = permitZoneDismissal({ scan: s, reason: 'visitor_permit', at: MON_1000 + 60_000, officerNumber: '4471' });
    expect(out.outcome).toBe('permit_unconfirmed');
    expect(out.alertDismissal).toEqual({ reason: 'visitor_permit', at: MON_1000 + 60_000, offenceCode: '728', officerNumber: '4471' });
    expect(openPermitSighting(out)).toBe(false);
    expect({ ...out, alertDismissal: undefined }).toEqual({ ...s, alertDismissal: undefined });
    expect(() => permitZoneDismissal({ scan: out, reason: 'visitor_permit', at: MON_1000, officerNumber: '4471' })).toThrow(/already closed/);
  });

  it('physical RPA: the details are required and saved with the dismissal', () => {
    expect(() => permitZoneDismissal({ scan: zoneScan(), reason: 'rpa_displayed', at: MON_1000, officerNumber: '4471' })).toThrow(/RPA number, area/);
    const zone = scanPermitZone(zoneScan())!;
    const { scan, hit, flag } = addPermitToScan({ scan: zoneScan(), zone, input: rpaInput(), at: MON_1000 + 120_000, today: TODAY, officerNumber: '4471', dismissAs: 'rpa_displayed' });
    expect(hit?.scope).toBe('applies');
    expect(scan.outcome).toBe('permit_unconfirmed');
    expect(scan.alertDismissal).toEqual({
      reason: 'rpa_displayed', at: MON_1000 + 120_000, offenceCode: '728', officerNumber: '4471',
      permit: { permitNo: 'R25-7781', area: '25', validTo: '2027-06-30' },
    });
    expect(scan.fieldPermit).toMatchObject({ permitNo: 'R25-7781', officerNumber: '4471', addedAt: MON_1000 + 120_000 });
    expect(openPermitSighting(scan)).toBe(false);
    // The permit is kept for the plate: the next scan in this zone finds it.
    expect(decide(pzKerb(), 'ABC123', { allowLists: fieldPermitList([flag]), at: MON_1000 + 3_600_000 }).decision)
      .toMatchObject({ kind: 'zone_permits', hits: [{ scope: 'applies' }] });
  });

  it('physical RPA for another area: not dismissed, the 728 flag stands', () => {
    const zone = scanPermitZone(zoneScan())!;
    const { scan, hit } = addPermitToScan({ scan: zoneScan(), zone, input: rpaInput({ area: '12' }), at: MON_1000, today: TODAY, officerNumber: '4471', dismissAs: 'rpa_displayed' });
    expect(hit).toBeUndefined();
    expect(scan.alertDismissal).toBeUndefined();
    expect(openPermitSighting(scan)).toBe(true);
  });
});

describe('adding a permit to a plate already scanned', () => {
  it('a permit added after the scan clears the flag: the zone status is checked again at the scan time', () => {
    const s = zoneScan();
    const { scan, hit } = addPermitToScan({ scan: s, zone: scanPermitZone(s)!, input: rpaInput(), at: MON_1000 + 2 * 3_600_000, today: TODAY, officerNumber: '4471', afterScan: true });
    expect(hit).toBeDefined();
    expect(scan.outcome).toBe('permit_valid');
    expect(scan.exemption).toMatchObject({ by: 'permit', permitNo: 'R25-7781' });
    expect(scan.fieldPermit).toMatchObject({ afterScan: true, officerNumber: '4471' });
    expect(openPermitSighting(scan)).toBe(false);
  });

  it('a permit valid at the scan clears it later, even after the permit has expired (Codex review on #144)', () => {
    const s = zoneScan();
    const input = rpaInput({ validTo: '2026-12-21' });
    const next = addPermitToScan({ scan: s, zone: scanPermitZone(s)!, input, at: at(2026, 12, 23, 9, 0), today: '2026-12-23', officerNumber: '4471', afterScan: true });
    expect(next.hit).toBeDefined();
    // Kept on the scan in full, though an expired permit does not become the plate's tag.
    expect(next.scan.fieldPermit?.details).toEqual({ council: 'copp', types: ['RPA'], area: '25', validTo: '2026-12-21' });
    expect(replacesPermitTag(undefined, next.flag, '2026-12-23')).toBe(false);
    expect(openPermitSighting(next.scan)).toBe(false);
    // At the read the device day still decides: an expired permit is refused.
    expect(() => addPermitToScan({ scan: s, zone: scanPermitZone(s)!, input, at: at(2026, 12, 23, 9, 0), today: '2026-12-23', officerNumber: '4471' })).toThrow(/expired/);
  });

  it('expiry grace as the engine applies it: expired the day before the scan still clears it; long expired does not (Codex review on #144)', () => {
    // Scan Tue 22/12; permit to Mon 21/12: within the two-business-day grace at the scan.
    const s = zoneScan({ meta: { ...zoneScan().meta, capturedAt: at(2026, 12, 22, 10, 0) } });
    const add = (validTo: string) => addPermitToScan({ scan: s, zone: scanPermitZone(s)!, input: rpaInput({ validTo }), at: at(2026, 12, 29, 9, 0), today: '2026-12-29', officerNumber: '4471', afterScan: true });
    expect(add('2026-12-21').hit).toBeDefined();
    expect(add('2026-12-01').hit).toBeUndefined();
    expect(openPermitSighting(add('2026-12-01').scan)).toBe(true);
  });

  it('an old permit added to an earlier scan never replaces the plate\'s current permit tag (Codex review on #144)', () => {
    const current = fieldPermitFlag(rpaInput({ permitNo: 'R25-9000', validTo: '2027-12-31' }), MON_1000, 's-9');
    const old = fieldPermitFlag(rpaInput({ validTo: '2026-12-21' }), MON_1000, 's-1');
    const later = fieldPermitFlag(rpaInput({ validTo: '2028-06-30' }), MON_1000, 's-1');
    expect(replacesPermitTag(current, old, '2026-12-29')).toBe(false);
    expect(replacesPermitTag(undefined, old, '2026-12-29')).toBe(false);
    expect(replacesPermitTag(current, later, '2026-12-29')).toBe(true);
    expect(replacesPermitTag(undefined, current, '2026-12-29')).toBe(true);
  });

  it('a permit that starts after the scan time does not clear it', () => {
    const s = zoneScan();
    const { scan, hit } = addPermitToScan({ scan: s, zone: scanPermitZone(s)!, input: rpaInput({ validFrom: '2026-12-22' }), at: MON_1000, today: TODAY, officerNumber: '4471', afterScan: true });
    expect(hit).toBeUndefined();
    expect(scan.outcome).toBe('permit_unconfirmed');
    expect(openPermitSighting(scan)).toBe(true);
  });

  it('refused on an issued notice, a closed flag, or a scan that was not a permit-zone check', () => {
    const zone = scanPermitZone(zoneScan())!;
    const add = (scan: ScanRecord) => addPermitToScan({ scan, zone, input: rpaInput(), at: MON_1000, today: TODAY, officerNumber: '4471', afterScan: true });
    expect(() => add(zoneScan({ infringement: { status: 'issued' } as ScanRecord['infringement'] }))).toThrow(/issued notice/);
    expect(() => add(zoneScan({ alertDismissal: { reason: 'visitor_permit', at: MON_1000 } }))).toThrow(/already closed/);
    expect(scanPermitZone(zoneScan({ meta: { ...zoneScan().meta, permitZone: undefined } }))).toBeNull();
  });

  it('checks the accepted areas as they were at the scan, not as the kerb has them now (Codex review on #144)', () => {
    const area24 = rpaInput({ area: '24' });
    // Area 24 accepted only after the scan: it does not clear the earlier scan.
    const before = scanPermitZone(zoneScan(), pzKerb({ acceptedAreas: ['24'] }))!;
    expect(addPermitToScan({ scan: zoneScan(), zone: before, input: area24, at: MON_1000, today: TODAY, officerNumber: '4471', afterScan: true }).hit).toBeUndefined();
    // Accepted at the scan (recorded with it): it does.
    const snap = zoneScan({ meta: { ...zoneScan().meta, permitZone: { ...zoneScan().meta.permitZone!, acceptedAreas: ['24'] } } });
    const { hit } = addPermitToScan({ scan: snap, zone: scanPermitZone(snap, pzKerb())!, input: area24, at: MON_1000, today: TODAY, officerNumber: '4471', afterScan: true });
    expect(hit?.scope).toBe('applies');
    expect(fieldPermitFlag(rpaInput(), MON_1000, 's-1').where).toMatchObject({ council: 'copp', rpa: '25' });
  });
});
