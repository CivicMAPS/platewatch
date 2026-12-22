/**
 * Permits added at the vehicle (owner direction 15/12/2026): read from a photo of the displayed
 * permit, kept as a manual permit tag, and checked by the engine like the council's permits.
 */
import { describe, expect, it } from 'vitest';
import { evaluate, flagApplies } from '../src/lib/engine';
import {
  FIELD_PERMIT_LIST_ID,
  fieldPermitBlockedBy,
  fieldPermitEntry,
  fieldPermitError,
  fieldPermitFlag,
  fieldPermitList,
  isFieldPermit,
  readPermitText,
  type FieldPermitInput,
} from '../src/lib/fieldPermit';
import { flagPermit } from '../src/lib/permitList';
import { outrightPermit } from '../src/lib/patrolAlert';
import type { PermitZoneList, PlateFlag } from '../src/lib/types';
import { applyPermitRead, editFieldPermit, emptyFieldPermitForm } from '../src/ui/fieldPermitSheet';
import { at, r2P, timed } from './fixtures';

const zone: PermitZoneList = {
  type: 'permit_zone', id: 'pz-7', name: 'Smith St permit zone', notes: '', createdAt: 0, updatedAt: 0,
  segment: { street: 'Smith Street', fromStreet: 'A St', toStreet: 'B St', side: 'both', suburb: 'Fitzroy' },
  councilCode: 'com', rpa: '7',
};
const now = at(2026, 12, 15, 10, 30);
const input = (patch: Partial<FieldPermitInput> = {}): FieldPermitInput => ({
  plate: '1AB2CD', permitNo: 'RPA-2026-0789', types: [], council: 'com', area: '7', street: '', validFrom: '', validTo: '2027-03-31', ...patch,
});

describe('reading the photographed permit', () => {
  it('City of Melbourne permit: number, types, area and labelled dates; the plate on it', () => {
    const r = readPermitText('CITY OF MELBOURNE\nRESIDENT PARKING PERMIT\nPermit No: RPA-2026-0789\nArea 7\nVehicle: 1AB 2CD\nValid from 01/04/2026 to 31/03/2027', '1AB2CD');
    expect(r).toEqual({ permitNo: 'RPA-2026-0789', types: ['RPA'], area: '7', validFrom: '2026-04-01', validTo: '2027-03-31', plate: 'match', otherPlates: [] });
  });

  it('City of Port Phillip number with recognition slips (spaces, O for 0) and a month-name expiry', () => {
    const r = readPermitText('PORT PHILLIP\nPKRP / O47O1 / 2026\nExpires 30 Sep 2027', 'XYZ123');
    expect(r.permitNo).toBe('PKRP/04701/2026');
    expect(r.types).toEqual(['RPA']);
    expect(r.validTo).toBe('2027-09-30');
    expect(r.validFrom).toBeUndefined();
  });

  it('combination permit and an unlabelled pair of dates: the earlier is the start, the later the end', () => {
    const r = readPermitText('RPA/COMB/FS-2026-0791\n01-07-2026    30-06-2027', 'ABC123');
    expect(r.permitNo).toBe('RPA/COMB/FS-2026-0791');
    expect(r.types).toEqual(['RPA', 'FS']);
    expect(r).toMatchObject({ validFrom: '2026-07-01', validTo: '2027-06-30' });
  });

  it('a single unlabelled date is the expiry; impossible dates are ignored', () => {
    expect(readPermitText('VISITOR PERMIT 31/03/2027', 'A').validTo).toBe('2027-03-31');
    expect(readPermitText('VALID TO 31/02/2027', 'A').validTo).toBeUndefined();
  });

  it('another council format: the value after "Permit no."', () => {
    expect(readPermitText('PERMIT NUMBER: VP-88213', 'A').permitNo).toBe('VP-88213');
  });

  it('the scanned plate on the permit: exact, a look-alike, another plate, or not read', () => {
    expect(readPermitText('REGO 1AB2CD', '1AB2CD').plate).toBe('match');
    expect(readPermitText('REGO IAB2CD', '1AB2CD').plate).toBe('similar');
    expect(readPermitText('REGO: 9ZZ9ZZ', '1AB2CD')).toMatchObject({ plate: 'other', otherPlates: ['9ZZ9ZZ'] });
    expect(readPermitText('RESIDENT PERMIT', '1AB2CD').plate).toBe('not_found');
  });
});

describe('the add-permit form', () => {
  it('a read fills empty fields only and marks them; an officer edit of one is recorded', () => {
    let f = emptyFieldPermitForm('1AB2CD', { councilCode: 'com', rpa: '7' });
    f = editFieldPermit(f, { validTo: '2027-01-01' });
    f = applyPermitRead(f, readPermitText('RPA-2026-0789 AREA 9 EXPIRES 31/03/2027', '1AB2CD'));
    expect(f.input).toMatchObject({ permitNo: 'RPA-2026-0789', types: ['RPA'], validTo: '2027-01-01' });
    // The area held for the kerb is pre-filled, so the read does not overwrite it.
    expect(f.input.area).toBe('7');
    expect(f.filled.sort()).toEqual(['permitNo', 'types']);
    f = editFieldPermit(f, { permitNo: 'RPA-2026-0780' });
    expect(f.changed).toEqual(['permitNo']);
  });

  it('refuses what a permit zone cannot count', () => {
    const today = '2026-12-15';
    expect(fieldPermitError(input(), today)).toBeNull();
    expect(fieldPermitError(input({ permitNo: '' }), today)).toMatch(/permit number/);
    expect(fieldPermitError(input({ validTo: '' }), today)).toMatch(/valid to/);
    expect(fieldPermitError(input({ validTo: '2026-12-14' }), today)).toMatch(/expired/);
    expect(fieldPermitError(input({ validTo: '2027-02-31' }), today)).toMatch(/real date/);
    expect(fieldPermitError(input({ validFrom: '2027-04-01' }), today)).toMatch(/starts after/);
    expect(fieldPermitError(input({ permitNo: 'VP-88213' }), today)).toMatch(/permit type/);
    expect(fieldPermitError(input({ permitNo: 'VP-88213', types: ['RPA'], area: '' }), today)).toMatch(/parking area/);
    expect(fieldPermitError(input({ permitNo: 'VP-88213', types: ['RSP'], area: '' }), today)).toMatch(/street/);
  });

  it('a disability, PX2 or emergency tag blocks it; a permit tag is replaced', () => {
    expect(fieldPermitBlockedBy(undefined)).toBeNull();
    expect(fieldPermitBlockedBy({ kind: 'permit' })).toBeNull();
    expect(fieldPermitBlockedBy({ kind: 'disability' })).toBe('disability');
    expect(fieldPermitBlockedBy({ kind: 'emergency' })).toBe('emergency');
  });
});

describe('kept as a permit tag (sent to CommandMAPS)', () => {
  const flag = fieldPermitFlag(input({ permitNo: 'rpa-2026-0789 ', validFrom: '2026-04-01' }), now, 'scan-1');

  it('is a manual permit tag with its details and where it applies', () => {
    expect(flag).toEqual({
      key: '1AB2CD', plate: '1AB2CD', kind: 'permit', createdAt: now, sourceScanId: 'scan-1', confirmedDay: '', source: 'manual',
      where: { council: 'com', rpa: '7' },
      permit: { number: 'RPA-2026-0789', expires: '2027-03-31', validFrom: '2026-04-01', types: ['RPA'] },
    });
    expect(isFieldPermit(flag)).toBe(true);
    // A permit-displayed tag from a dismissal is not one.
    expect(isFieldPermit({ kind: 'permit', where: { rpa: '7' } } as PlateFlag)).toBe(false);
  });

  it('its details survive a backup or a pull from the server', () => {
    expect(flagPermit(JSON.parse(JSON.stringify(flag.permit)))).toEqual({ permit: flag.permit });
    expect(flagPermit({ ...flag.permit, types: ['RPA', 'XX'] })).toEqual({ permit: flag.permit });
  });

  it('becomes a permit entry on one built list', () => {
    expect(fieldPermitEntry(flag)).toMatchObject({ plate: '1AB2CD', permitNo: 'RPA-2026-0789', validFrom: '2026-04-01', validTo: '2027-03-31', rpa: '7', council: { code: 'com' }, permitTypes: ['RPA'] });
    expect(fieldPermitList([flag]).map((l) => l.id)).toEqual([FIELD_PERMIT_LIST_ID]);
    expect(fieldPermitList([])).toEqual([]);
  });
});

describe('the engine checks it like the council permits', () => {
  const flag = fieldPermitFlag(input(), now, 'scan-1');
  const base = { at: now, plate: '1AB2CD', hotLists: [], allowLists: [], observations: [] };

  it('permit zone: no permit on record → unconfirmed; with the permit added → valid here, recorded outright', () => {
    expect(evaluate({ ...base, list: zone }).decision).toEqual({ kind: 'permit_unconfirmed' });
    const d = evaluate({ ...base, list: zone, flags: [flag] }).decision;
    expect(d.kind).toBe('zone_permits');
    if (d.kind !== 'zone_permits') return;
    expect(d.hits[0]).toMatchObject({ validity: 'valid', scope: 'applies', basis: 'RPA' });
    expect(outrightPermit(d)?.entry.permitNo).toBe('RPA-2026-0789');
  });

  it('another area or council does not count here', () => {
    const other = fieldPermitFlag(input({ area: '9' }), now, 's');
    const d = evaluate({ ...base, list: zone, flags: [other] }).decision;
    expect(d.kind === 'zone_permits' && d.hits[0]!.scope).toBe('other_area');
    expect(outrightPermit(d)).toBeNull();
    const copp = fieldPermitFlag(input({ council: 'copp' }), now, 's');
    const d2 = evaluate({ ...base, list: zone, flags: [copp] }).decision;
    expect(d2.kind === 'zone_permits' && d2.hits[0]!.scope).toBe('other_area');
  });

  it('expired after its end date and grace days', () => {
    const later = at(2027, 4, 9, 10);
    const d = evaluate({ ...base, at: later, list: zone, flags: [flag] }).decision;
    expect(d.kind === 'zone_permits' && d.hits[0]!.validity).toBe('expired');
  });

  it('timed kerb in its area: a permit pop-up recorded outright, never a known-vehicle check', () => {
    const kerb = timed({ rpa: '7', displayId: 'com-20055', restrictions: [r2P({ days: [0, 1, 2, 3, 4, 5, 6], startTime: '00:00', endTime: '23:59' })] });
    expect(flagApplies(flag, kerb, now)).toBe(false);
    const d = evaluate({ ...base, list: kerb, flags: [flag] }).decision;
    expect(d.kind).toBe('timed_permit');
    expect(outrightPermit(d)?.basis).toBe('RPA');
  });
});
