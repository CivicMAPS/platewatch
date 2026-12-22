import { describe, expect, it } from 'vitest';
import { evaluate, findPermits, flagApplies, kerbPermitZone } from '../src/lib/engine';
import { graceEnd, parsePermitNumber, permitValidity } from '../src/lib/permit';
import type { PlateFlag } from '../src/lib/types';
import { allow, at, r2P, timed } from './fixtures';

describe('COPP permit prefixes (owner table 21/12/2026)', () => {
  it.each([
    ['PKRP/04701/2026', ['RPA'], false],
    ['PKRC/00012/2026', ['RPA', 'FS'], true],
    ['PKCB/00345/2025', ['RPA', 'FS'], true],
    ['PKCC/00077/2026', ['CS', 'FS'], true],
    ['PKFS/01200/2026', ['FS'], false],
  ] as const)('%s → %j', (no, types, combination) => {
    expect(parsePermitNumber(no)).toMatchObject({ types, combination, issueYear: Number(no.slice(-4)) });
  });
  it('rejects an unknown PK prefix', () => {
    expect(parsePermitNumber('PKZZ/00001/2026')).toBeNull();
  });
});

describe('expiry with two business days grace', () => {
  it.each([
    ['2026-11-16', '2026-11-18'], // Mon → Wed
    ['2026-11-19', '2026-11-23'], // Thu → Mon
    ['2026-11-20', '2026-11-24'], // Fri → Tue
    ['2026-11-21', '2026-11-24'], // Sat → Tue
  ])('valid to %s: grace to the end of %s', (to, end) => {
    expect(graceEnd(to)).toBe(end);
  });
  it('valid → in grace → expired', () => {
    const e = { validFrom: '', validTo: '2026-11-20' };
    expect(permitValidity(e, at(2026, 11, 20, 23, 0))).toEqual({ status: 'valid', notYetValid: false });
    expect(permitValidity(e, at(2026, 11, 24, 23, 59))).toMatchObject({ status: 'valid', inGrace: true });
    expect(permitValidity(e, at(2026, 11, 25, 0, 0))).toEqual({ status: 'expired', notYetValid: false });
  });
});

describe('community service / club permit (PKCC)', () => {
  const permit = (rpa: string) => { const a = allow(['CLUB01']); Object.assign(a.entries[0]!, { permitNo: 'PKCC/00077/2026', rpa, council: { code: 'copp' } }); return [a]; };
  it('applies in its own parking area only', () => {
    const list = timed({ allowListIds: [], rpa: 'copp-rpa25' });
    expect(findPermits('CLUB01', list, permit('25'), at(2026, 11, 30, 9, 0))[0]).toMatchObject({ scope: 'applies', basis: 'CS' });
    expect(findPermits('CLUB01', list, permit('7'), at(2026, 11, 30, 9, 0))[0]?.scope).toBe('other_area');
  });
  it('free in a foreshore space, still time-limited (owner direction 30/11/2026)', () => {
    const fore = timed({ allowListIds: [], rpa: 'copp-rpa7', restrictions: [r2P({ description: 'Meter · Foreshore' })] });
    const hit = findPermits('CLUB01', fore, permit('25'), at(2026, 11, 30, 9, 0), fore.restrictions[0])[0];
    expect(hit).toMatchObject({ scope: 'payment_only', basis: 'FS' });
    const d = evaluate({ list: fore, hotLists: [], allowLists: permit('25'), observations: [], plate: 'CLUB01', at: at(2026, 11, 30, 9, 0) }).decision;
    expect(d).toMatchObject({ kind: 'timed_permit', then: { kind: 'timed_new' } });
  });
});

describe('permit tags apply only where the permit does', () => {
  const tag = (where?: PlateFlag['where']): PlateFlag => ({ key: 'ABC123', plate: 'ABC123', kind: 'permit', createdAt: 0, sourceScanId: 's', confirmedDay: '', ...(where ? { where } : {}) });
  const list25 = timed({ rpa: 'copp-rpa25' });
  it('same parking area: applies', () => expect(flagApplies(tag({ council: 'copp', rpa: '25' }), list25)).toBe(true));
  it('another parking area: does not apply', () => expect(flagApplies(tag({ council: 'copp', rpa: '7' }), list25)).toBe(false));
  it('same area number, other council: does not apply', () => expect(flagApplies(tag({ council: 'com', rpa: '25' }), list25)).toBe(false));
  it('area tag on a segment with no parking area: does not apply', () => expect(flagApplies(tag({ council: 'copp', rpa: '25' }), timed())).toBe(false));
  it('street tag: the same street only', () => {
    expect(flagApplies(tag({ street: 'Smith St' }), timed())).toBe(true);
    expect(flagApplies(tag({ street: 'Brunswick St' }), timed())).toBe(false);
  });
  it('a tag with no place never applies; disability and emergency tags apply everywhere', () => {
    expect(flagApplies(tag(), list25)).toBe(false);
    expect(flagApplies({ ...tag(), kind: 'disability' }, list25)).toBe(true);
    expect(flagApplies({ ...tag(), kind: 'emergency' }, list25)).toBe(true);
  });
  it('scanned in another area: no check pop-up, timing as normal', () => {
    const d = evaluate({ list: timed({ rpa: 'copp-rpa7' }), hotLists: [], allowLists: [], observations: [], plate: 'ABC123', flags: [tag({ council: 'copp', rpa: '25' })], at: at(2026, 11, 30, 9, 0) }).decision;
    expect(d.kind).not.toBe('timed_flag_check');
  });
});

describe('review of 11b8826 (Codex)', () => {
  it('a street tag keeps its street type: Smith Road is not Smith Street', () => {
    const tag: PlateFlag = { key: 'ABC123', plate: 'ABC123', kind: 'permit', createdAt: 0, sourceScanId: 's', confirmedDay: '', where: { street: 'Smith Road' } };
    expect(flagApplies(tag, timed())).toBe(false);
    expect(flagApplies({ ...tag, where: { street: 'Smith Rd.' } }, timed({ segment: { ...timed().segment, street: 'Smith Road' } }))).toBe(true);
  });
  it('a mixed timed / PZ kerb spelled copp-rpa25 accepts an area-25 permit in the PZ period', () => {
    expect(kerbPermitZone(timed({ rpa: 'copp-rpa25' }))).toMatchObject({ rpa: '25', councilCode: 'copp' });
    const a = allow(['RES025']);
    Object.assign(a.entries[0]!, { permitNo: 'PKRP/04701/2026', rpa: '25', council: { code: 'copp' }, validFrom: '2026-01-01', validTo: '2026-12-31' });
    expect(findPermits('RES025', kerbPermitZone(timed({ rpa: 'copp-rpa25' })), [a], at(2026, 11, 30, 20, 0))[0]).toMatchObject({ scope: 'applies', basis: 'RPA' });
  });
  it('a street tag is council-scoped: copp Smith Street is not com Smith Street', () => {
    const tag: PlateFlag = { key: 'ABC123', plate: 'ABC123', kind: 'permit', createdAt: 0, sourceScanId: 's', confirmedDay: '', where: { council: 'copp', street: 'Smith Street' } };
    expect(flagApplies(tag, timed({ externalId: 'copp-seg-1' }))).toBe(true);
    expect(flagApplies(tag, timed({ externalId: 'com-seg-1' }))).toBe(false);
  });
});

describe('resident permits apply anywhere in their parking area (owner table 21/12/2026, replaces 9/12/2026)', () => {
  const resident = (street: string, no = 'PKRP/04701/2026') => {
    const a = allow(['RES025']);
    Object.assign(a.entries[0]!, { permitNo: no, rpa: '25', council: { code: 'copp' }, validFrom: '2026-01-01', validTo: '2026-12-31', address: { streetNumber: '41', street } });
    return [a];
  };
  const kerb = (street: string, rpa = '25') => timed({ rpa, externalId: 'copp-seg-1', segment: { ...timed().segment, street } });
  it.each(['PKRP/04701/2026', 'PKRC/00012/2026', 'PKCB/01234/2026'])('%s applies on any timed kerb of its area, not only its address street', (no) => {
    expect(findPermits('RES025', kerb('Cardigan Place'), resident('Cardigan Place', no), at(2026, 12, 9, 10, 0))[0]).toMatchObject({ validity: 'valid', scope: 'applies', basis: 'RPA' });
    expect(findPermits('RES025', kerb('Danks Street'), resident('Cardigan Place', no), at(2026, 12, 9, 10, 0))[0]).toMatchObject({ validity: 'valid', scope: 'applies', basis: 'RPA' });
  });
  it('does not apply in another parking area, even on its address street', () => {
    expect(findPermits('RES025', kerb('Cardigan Place', '7'), resident('Cardigan Place'), at(2026, 12, 9, 10, 0))[0]).toMatchObject({ scope: 'other_area' });
  });
  it('a permit stored with the old RP type follows the table (types read from its number)', () => {
    const lists = resident('Cardigan Place');
    lists[0]!.entries[0]!.permitTypes = ['RP'];
    expect(findPermits('RES025', kerb('Danks Street'), lists, at(2026, 12, 9, 10, 0))[0]).toMatchObject({ scope: 'applies', basis: 'RPA' });
  });
  it('a street-only permit (RP, other councils) still keeps the street type: Street matches St, but not Road', () => {
    const lists = resident('Smith Street', '');
    Object.assign(lists[0]!.entries[0]!, { permitTypes: ['RP'], streets: ['Smith Street'] });
    expect(findPermits('RES025', kerb('Smith St'), lists, at(2026, 12, 9, 10, 0))[0]).toMatchObject({ scope: 'applies', basis: 'RP' });
    expect(findPermits('RES025', kerb('Smith Road'), lists, at(2026, 12, 9, 10, 0))[0]).toMatchObject({ scope: 'other_area' });
  });
  it.each(['PKCB/01234/2026', 'PKRC/00012/2026'])('%s on a foreshore kerb of its area applies and keeps its FS right', (no) => {
    const fore = timed({ rpa: '25', externalId: 'copp-seg-2', segment: { ...timed().segment, street: 'Beaconsfield Parade' }, restrictions: [r2P({ description: 'Meter · Foreshore' })] });
    expect(findPermits('RES025', fore, resident('Cardigan Place', no), at(2026, 12, 9, 10, 0), fore.restrictions[0])[0]).toMatchObject({ scope: 'applies', basis: 'RPA', foreshore: true });
    expect(findPermits('RES025', kerb('Beaconsfield Parade'), resident('Cardigan Place', no), at(2026, 12, 9, 10, 0))[0]?.foreshore).toBeUndefined();
  });
  it('PKRP has no foreshore right: payment still due in a foreshore space of another area', () => {
    const fore = timed({ rpa: '7', externalId: 'copp-seg-3', restrictions: [r2P({ description: 'Meter · Foreshore' })] });
    expect(findPermits('RES025', fore, resident('Cardigan Place'), at(2026, 12, 9, 10, 0), fore.restrictions[0])[0]).toMatchObject({ scope: 'other_area' });
    expect(findPermits('RES025', fore, resident('Cardigan Place', 'PKRC/00012/2026'), at(2026, 12, 9, 10, 0), fore.restrictions[0])[0]).toMatchObject({ scope: 'payment_only', basis: 'FS' });
  });
});

describe('no residential permit restrictions on the segment (owner 11/12/2026)', () => {
  const rpaPermit = () => { const a = allow(['RES001']); Object.assign(a.entries[0]!, { permitNo: 'RPA-2026-0789', rpa: '25', council: { code: 'copp' } }); return [a]; };
  const tag: PlateFlag = { key: 'RES001', plate: 'RES001', kind: 'permit', createdAt: 0, sourceScanId: 's', confirmedDay: '', where: { council: 'copp', rpa: '25' } };
  it('a residential permit does not exempt, and the timed check goes ahead', () => {
    const list = timed({ allowListIds: [], rpa: 'copp-rpa25', noPermitRestrictions: true });
    expect(findPermits('RES001', list, rpaPermit(), at(2026, 11, 30, 9, 0))[0]?.scope).toBe('other_area');
    expect(flagApplies(tag, list)).toBe(false);
    const d = evaluate({ list, hotLists: [], allowLists: rpaPermit(), observations: [], plate: 'RES001', at: at(2026, 11, 30, 9, 0) }).decision;
    expect(d.kind).not.toBe('timed_exempt');
  });
  it('without the tick, the same permit applies', () => {
    const list = timed({ allowListIds: [], rpa: 'copp-rpa25' });
    expect(findPermits('RES001', list, rpaPermit(), at(2026, 11, 30, 9, 0))[0]).toMatchObject({ scope: 'applies', basis: 'RPA' });
    expect(flagApplies(tag, list)).toBe(true);
  });
});

describe('no timed restrictions on the segment (owner 11/12/2026)', () => {
  it('a sighting is saved with no timing and no overstay', () => {
    const list = timed({ restrictions: [], noTimedRestrictions: true });
    const d = evaluate({ list, hotLists: [], allowLists: [], observations: [], plate: 'ABC123', at: at(2026, 11, 30, 9, 0) }).decision;
    expect(d).toMatchObject({ kind: 'timed_not_in_force', next: null });
  });
});

it('checks calendar dates before treating a permit as current', async () => {
  const { validatePermitRecord, validPermitDate } = await import('../src/lib/permit');
  expect(validPermitDate('2028-02-29')).toBe(true);
  for (const validTo of ['2026-02-29', '2026-02-30', '2026-13-01']) {
    expect(validatePermitRecord({ validTo })).toContain('validTo must be YYYY-MM-DD');
    expect(permitValidity({ validFrom: '', validTo }, at(2026, 1, 1)).status).toBe('expired');
  }
});

describe('WS7: a boundary kerb accepts the areas it is signed for (owner 21/12/2026)', () => {
  // Made-up permits; Armstrong St: east side RPA 23, west side RPA 24, both accept 23, 23B, 24, 24B.
  const kerb = (rpa: string, street: string, acceptedAreas?: string[]) =>
    timed({ rpa, externalId: 'copp-seg-7', segment: { ...timed().segment, street }, ...(acceptedAreas ? { acceptedAreas } : {}) });
  const east = kerb('23', 'Armstrong Street', ['24', '23B', '24B']);
  const west = kerb('24', 'Armstrong Street', ['23', '23B', '24B']);
  const nimmo = kerb('24', 'Nimmo Street');
  const permit = (no: string, rpa: string, council = 'copp') => {
    const a = allow(['BRD001']);
    Object.assign(a.entries[0]!, { permitNo: no, rpa, council: { code: council }, validFrom: '2026-01-01', validTo: '2026-12-31', address: { streetNumber: '9', street: 'Pickles Street' } });
    return [a];
  };
  const t = at(2026, 12, 21, 10, 0);
  const scope = (l: Parameters<typeof findPermits>[1], p: ReturnType<typeof permit>) => findPermits('BRD001', l, p, t)[0]?.scope;

  it('a border permit (23B) applies on both sides of Armstrong St, not on another street of either area', () => {
    const border = permit('PKCB/09999/2026', '23B');
    expect(scope(east, border)).toBe('applies');
    expect(scope(west, border)).toBe('applies');
    expect(scope(nimmo, border)).toBe('other_area');
    expect(scope(kerb('23', 'Pickles Street'), border)).toBe('other_area');
  });
  it('an RPA 24 permit applies on the east side (RPA 23); an RPA 23 permit on the west side (RPA 24)', () => {
    expect(scope(east, permit('PKRP/09998/2026', '24'))).toBe('applies');
    expect(scope(west, permit('PKRP/09997/2026', '23'))).toBe('applies');
  });
  it('unchanged elsewhere: an RPA 23 permit on Nimmo St (RPA 24); a single-area kerb accepts only its own area', () => {
    expect(scope(nimmo, permit('PKRP/09997/2026', '23'))).toBe('other_area');
    expect(scope(kerb('23', 'Armstrong Street'), permit('PKRP/09998/2026', '24'))).toBe('other_area');
  });
  it('council-scoped: another council\'s area 24 does not apply', () => {
    expect(scope(east, permit('', '24', 'com'))).toBe('other_area');
  });
  it('the kerb as a permit zone accepts the same areas', () => {
    expect(scope(kerbPermitZone(east), permit('PKRP/09998/2026', '24'))).toBe('applies');
    expect(scope(kerbPermitZone(east), permit('PKCB/09999/2026', '24B'))).toBe('applies');
    expect(scope(kerbPermitZone(nimmo), permit('PKCB/09999/2026', '23B'))).toBe('other_area');
  });
  it('an area permit tag applies on a kerb that accepts its area', () => {
    const tag: PlateFlag = { key: 'BRD001', plate: 'BRD001', kind: 'permit', createdAt: 0, sourceScanId: 's', confirmedDay: '', where: { council: 'copp', rpa: '24' } };
    expect(flagApplies(tag, east)).toBe(true);
    expect(flagApplies(tag, kerb('23', 'Pickles Street'))).toBe(false);
  });
});
