import { describe, expect, it } from 'vitest';
import { findPermits, flagApplies, kerbPermitZone } from '../src/lib/engine';
import { fieldPermitError, fieldPermitFlag } from '../src/lib/fieldPermit';
import { resolvePermitAddress } from '../src/lib/melbourneAddresses';
import { parseAreas } from '../src/lib/permit';
import type { AllowList, PlateFlag } from '../src/lib/types';
import { allow, at, r2P, timed } from './fixtures';

// Workplan 17/12/2026, package 9: a border permit covers more than one parking area.
const MON_0900 = at(2026, 11, 16, 9, 0);
const kerb = (rpa: string, street = 'Armstrong Street') =>
  timed({ allowListIds: [], rpa, displayId: 'com-20055', segment: { street, fromStreet: 'Kings St', toStreet: 'York St', side: 'north', suburb: '' }, restrictions: [r2P()] });

const permit = (patch: Partial<AllowList['entries'][number]> = {}) => {
  const a = allow(['BRD023']);
  Object.assign(a.entries[0]!, {
    council: { code: 'com' }, permitTypes: ['RPA'], rpa: '23/24',
    address: { streetNumber: '41', street: 'Armstrong Street' }, validFrom: '2026-01-01', validTo: '2026-12-31', ...patch,
  });
  return [a];
};
const hit = (list = kerb('com-rpa23'), patch: Partial<AllowList['entries'][number]> = {}, t = MON_0900) =>
  findPermits('BRD023', list, permit(patch), t, list.restrictions[0])[0]!;

describe('border permits (package 9)', () => {
  it('reads every area a permit is held for', () => {
    expect(parseAreas('23/24')).toEqual([{ area: '23' }, { area: '24' }]);
    expect(parseAreas('RPA 23 & 24')).toEqual([{ area: '23' }, { area: '24' }]);
    expect(parseAreas('23, 24')).toEqual([{ area: '23' }, { area: '24' }]);
    expect(parseAreas('com-rpa23/24')).toEqual([{ area: '23', council: 'com' }, { area: '24', council: 'com' }]);
    expect(parseAreas('4B')).toEqual([{ area: '4B' }]);
    expect(parseAreas('')).toEqual([]);
  });

  it('an Armstrong Street permit for RPA 23 and 24 applies in both areas', () => {
    expect(hit(kerb('com-rpa23'))).toMatchObject({ scope: 'applies', basis: 'RPA', validity: 'valid' });
    expect(hit(kerb('com-rpa24'))).toMatchObject({ scope: 'applies', basis: 'RPA', validity: 'valid' });
    expect(hit(kerb('24', 'Gladstone Street'))).toMatchObject({ scope: 'applies' });
  });

  it('not on an unrelated street in another area, nor another council', () => {
    expect(hit(kerb('com-rpa25', 'Victoria Street'))).toMatchObject({ scope: 'other_area' });
    expect(hit({ ...kerb('copp-rpa23'), displayId: 'copp-20055' }, { council: { code: 'copp' } }).scope).toBe('applies');
    expect(hit(kerb('com-rpa23'), { council: { code: 'copp' } })).toMatchObject({ scope: 'other_area' });
    expect(hit(kerb('com-rpa23'), { rpa: 'copp-rpa23/24' })).toMatchObject({ scope: 'other_area' });
  });

  it('expiry still decides validity in both areas', () => {
    const after = at(2027, 1, 6, 9, 0); // past 31/12 and its business-day grace
    expect(hit(kerb('com-rpa23'), {}, after)).toMatchObject({ scope: 'applies', validity: 'expired' });
    expect(hit(kerb('com-rpa24'), {}, after)).toMatchObject({ scope: 'applies', validity: 'expired' });
  });

  it('in a permit zone of either area', () => {
    const zone = kerbPermitZone(kerb('com-rpa24'));
    expect(findPermits('BRD023', zone, permit(), MON_0900)[0]).toMatchObject({ scope: 'applies', basis: 'RPA' });
    expect(findPermits('BRD023', kerbPermitZone(kerb('com-rpa25')), permit(), MON_0900)[0]).toMatchObject({ scope: 'other_area' });
  });

  it('a border permit added at the vehicle keeps both areas and applies in each', () => {
    const input = { plate: 'BRD023', permitNo: 'RPA-2026-0789', types: ['RPA' as const], council: 'com', area: 'RPA 23/24', street: '', validFrom: '', validTo: '2026-12-31' };
    expect(fieldPermitError(input, '2026-11-16')).toBeNull();
    expect(fieldPermitError({ ...input, area: '23/XYZ' }, '2026-11-16')).toMatch(/area as printed/);
    const flag: PlateFlag = fieldPermitFlag(input, MON_0900, 's1');
    expect(flag.where).toMatchObject({ rpa: '23/24' });
    const tag: PlateFlag = { ...flag, source: undefined, sourceScanId: 's1' };
    expect(flagApplies(tag, kerb('com-rpa23'))).toBe(true);
    expect(flagApplies(tag, kerb('com-rpa24'))).toBe(true);
    expect(flagApplies(tag, kerb('com-rpa25'))).toBe(false);
  });

  it('with no address geometry the check asks the officer: never an adverse decision', () => {
    const r = resolvePermitAddress({ address: { streetNumber: '41', street: 'Armstrong Street' }, council: 'copp', list: kerb('copp-rpa23'), directory: null, fix: null, ageMs: null });
    expect(r).toMatchObject({ status: 'confirm', reason: 'no_address_point', path: 'none' });
  });
});
