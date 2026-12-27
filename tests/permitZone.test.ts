import { describe, expect, it } from 'vitest';
import { BACKUP_SCHEMA, BACKUP_VERSION, parseBackup } from '../src/lib/backup';
import { evaluate } from '../src/lib/engine';
import type { AllowEntry, PermitZoneList, PlateList } from '../src/lib/types';
import { officerConfirmable } from '../src/lib/permitZoneCheck';
import { allow, at, hot, r2P, timed } from './fixtures';

const zone: PermitZoneList = {
  type: 'permit_zone', id: 'zone-1', name: 'Smith Street residents', notes: '', createdAt: 0, updatedAt: 0,
  councilCode: 'copp', rpa: '4B', segment: timed().segment,
};
const base = allow(['RES001']);
const permit: AllowEntry = {
  ...base.entries[0]!, permitNo: 'RPA-2026-0001', validFrom: '2026-01-01', validTo: '2026-11-25',
  council: { code: 'copp' }, rpa: '4B', address: { street: 'Smith St.', streetNumber: '12' },
};
const scan = (entry: Partial<AllowEntry>, plate = 'RES001') => evaluate({
  plate, list: zone, allowLists: [{ ...base, entries: [{ ...permit, ...entry }] }],
  at: at(2026, 11, 25, 23, 59), hotLists: [hot(['RES001'])], observations: [],
});
const hit = (entry: Partial<AllowEntry>) => {
  const { decision } = scan(entry);
  if (decision.kind !== 'zone_permits') throw new Error('Expected permit details for officer review');
  return decision.hits[0];
};

describe('non-timed residential permit zone', () => {
  it('accepts a current council area permit through the end of its last day, independently of address', () => {
    expect(hit({ rpa: '123-copp-rpa4B', address: undefined })).toMatchObject({ validity: 'valid', scope: 'applies', basis: 'RPA' });
  });
  it('accepts a resident permit in a permit zone of its own area (owner direction 9/12/2026)', () => {
    expect(hit({ permitNo: 'RP-2026-0001' })).toMatchObject({ scope: 'applies', basis: 'RP' });
  });
  it('accepts a street permit on the signed street regardless of its parking area', () => {
    expect(hit({ permitNo: 'RSP-2026-0001', rpa: '9' })).toMatchObject({ scope: 'applies', basis: 'RSP' });
    expect(hit({ permitNo: 'RPA/COMB/RSP-2026-0001', rpa: '9' })).toMatchObject({ scope: 'applies', basis: 'RSP' });
  });
  it.each<Partial<AllowEntry>>([
    { rpa: '5' }, { rpa: 'com-rpa4B' }, { council: { code: 'com' } }, { council: undefined },
    { permitNo: 'RSP-2026-0001', address: { streetNumber: '12', street: 'Smith Road' } },
    { permitNo: 'FS-2026-0001' }, { permitNo: 'RP-2026-0001', rpa: '5' }, { permitNo: 'legacy' },
  ])('withholds confirmation for incompatible or unknown entitlement %j', (entry) => {
    expect(hit(entry)?.scope).not.toBe('applies');
  });
  it.each([
    ['2026-01-01', '2026-11-20', 'expired'], ['2026-11-26', '2027-02-01', 'expired'],
    ['2026-01-01', '2026-11-23', 'valid'], // Mon: in grace until Wed 25th
    ['', '2026-12-01', 'valid'], ['2026-01-01', '2026-11-31', 'unverified'],
  ])('checks the validity window %s to %s', (validFrom, validTo, validity) => {
    expect(hit({ validFrom, validTo })?.validity).toBe(validity);
  });
  it('requires the exact plate and still checks hot lists on a permit-zone scan', () => {
    expect(scan({}, 'RESOO1').decision).toEqual({ kind: 'permit_unconfirmed' });
    expect(scan({}).hotHits[0]?.strength).toBe('exact');
  });
  it('restores the segment and authority from backup and rejects a zone missing its authority', () => {
    const backup = JSON.stringify({ schema: BACKUP_SCHEMA, version: BACKUP_VERSION, lists: [zone, { ...zone, councilCode: '' }] });
    expect(parseBackup(backup).lists).toEqual([zone]);
  });
});

describe('time-limited permit zones (owner direction 30/11/2026)', () => {
  const mon10 = at(2026, 11, 30, 10); // Monday
  const sat10 = at(2026, 12, 5, 10); // Saturday
  const evaluateAt = (list: PlateList, when: number, plate = 'RES001') =>
    evaluate({ plate, list, allowLists: [{ ...base, entries: [{ ...permit, validTo: '2027-11-25' }] }], at: when, hotLists: [], observations: [] }).decision;

  it('a PZ signed Mon–Fri 9–6 checks permits then, and has no restriction outside it', () => {
    const weekdays: PermitZoneList = { ...zone, schedule: [{ days: [1, 2, 3, 4, 5], allDay: false, startTime: '09:00', endTime: '18:00' }] };
    expect(evaluateAt(weekdays, mon10).kind).toBe('zone_permits');
    expect(evaluateAt(weekdays, mon10, 'NOPE11').kind).toBe('permit_unconfirmed');
    expect(evaluateAt(weekdays, sat10).kind).toBe('timed_not_in_force');
  });

  it('a timed kerb with "PZ at all other times" checks permits when no time limit is in force', () => {
    const kerb = timed({
      rpa: '4B', externalId: 'copp-x:north:all',
      restrictions: [r2P({ days: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '18:00' })],
      untimedControls: [{ control: 'permit_zone', label: 'Permit zone', days: [0, 1, 2, 3, 4, 5, 6], allDay: true, startTime: '00:00', endTime: '24:00', description: '' }],
    });
    expect(evaluateAt(kerb, mon10, 'NOPE11').kind).toBe('timed_new');
    expect(evaluateAt(kerb, sat10, 'NOPE11').kind).toBe('permit_unconfirmed');
    const d = evaluateAt(kerb, sat10);
    expect(d.kind).toBe('zone_permits');
    if (d.kind === 'zone_permits') expect(d.hits[0]).toMatchObject({ scope: 'applies', basis: 'RPA' });
    // Without PZ rules the kerb is simply not restricted at the weekend.
    expect(evaluateAt({ ...kerb, untimedControls: [] }, sat10, 'NOPE11').kind).toBe('timed_not_in_force');
  });
});

describe('a permit the lists cannot settle, confirmed by the officer (owner 27/12/2026)', () => {
  const z12: PermitZoneList = { ...zone, rpa: '12' };
  const can = (entry: Partial<AllowEntry>, list: PermitZoneList = z12) => {
    const { decision } = evaluate({ plate: 'RES001', list, allowLists: [{ ...base, entries: [{ ...permit, ...entry }] }], at: at(2026, 11, 25, 12), hotLists: [], observations: [] });
    if (decision.kind !== 'zone_permits') throw new Error('Expected permit details for officer review');
    return officerConfirmable(decision.hits[0]!, list, at(2026, 11, 25, 12));
  };
  it('offers it for a border permit of this area with no dates held (field report: 12B in area 12)', () => {
    expect(can({ permitNo: 'PKRP/00001/2026', rpa: 'copp-rpa12B', validFrom: '', validTo: '' })).toBe('border');
    expect(can({ rpa: '12B' })).toBe('border');
  });
  it('offers it when the area applies and only the dates are missing, or no council is held', () => {
    expect(can({ rpa: '12', validFrom: '', validTo: '' })).toBe('details');
    expect(can({ rpa: '12', council: undefined })).toBe('details');
  });
  it('never offers it for an expired permit, one not started, or another area, council or kind', () => {
    expect(can({ rpa: '12B', validTo: '2026-01-31' })).toBeNull();
    expect(can({ rpa: '12B', validFrom: '2026-12-01', validTo: '2027-02-01' })).toBeNull();
    expect(can({ rpa: '9B' })).toBeNull();
    expect(can({ rpa: '9', validFrom: '', validTo: '' })).toBeNull();
    expect(can({ rpa: '12B', council: { code: 'com' } })).toBeNull();
    expect(can({ permitNo: 'FS-2026-0001', rpa: '12B' })).toBeNull();
  });
  it('checks the area and council held when the type or council is not (Codex review on #191)', () => {
    expect(can({ permitNo: 'legacy', rpa: '9' })).toBeNull();
    expect(can({ council: undefined, rpa: '9' })).toBeNull();
    expect(can({ council: undefined, rpa: 'com-rpa12' })).toBeNull();
    expect(can({ permitNo: 'legacy', rpa: '12' })).toBe('details');
    expect(can({ council: undefined, rpa: undefined })).toBe('details');
  });
  it('keeps a known expiry or start when the other date is unusable (Codex review on #191)', () => {
    expect(can({ rpa: '12', validFrom: '2025-02-31', validTo: '2026-01-31' })).toBeNull();
    expect(can({ rpa: '12B', validFrom: '2025-02-31', validTo: '2026-01-31' })).toBeNull();
    expect(can({ rpa: '12', validFrom: '2026-12-01', validTo: '2026-11-31' })).toBeNull();
    expect(can({ rpa: '12', validFrom: '2025-02-31', validTo: '2027-01-31' })).toBe('details');
  });
  it('needs no confirming when the permit already applies', () => expect(can({ rpa: '12' })).toBeNull());
});
