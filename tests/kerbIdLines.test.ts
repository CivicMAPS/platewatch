import { describe, expect, it } from 'vitest';
import { kerbIdLines } from '../src/lib/payment';

describe('kerb card identifiers, one per line (owner 11/12/2026)', () => {
  it('PayStay with its meter, then the RPA', () => {
    expect(kerbIdLines({ easyPark: [], payStay: [{ zone: '338851200001' }], meters: [{ id: 'GLP1', easyPark: [], payStay: ['338851200001'] }] }, '25'))
      .toEqual([{ label: 'PayStay', value: '338851200001' }, { label: 'Meter ID', value: 'GLP1' }, { label: 'RPA', value: '25' }]);
  });
  it('EasyPark, then the parking area and the RPA', () => {
    expect(kerbIdLines({ parkingArea: '517', easyPark: ['7636'], payStay: [] }, '12'))
      .toEqual([{ label: 'EasyPark', value: '7636' }, { label: 'ParkingArea', value: '517' }, { label: 'RPA', value: '12' }]);
  });
  it('a meter serving two numbers is shown once; nothing paid, just the RPA', () => {
    const lines = kerbIdLines({ easyPark: ['7514'], payStay: [{ zone: '33883296' }], meters: [{ id: 'M1', easyPark: ['7514'], payStay: ['33883296'] }] });
    expect(lines.filter((l) => l.label === 'Meter ID')).toHaveLength(1);
    expect(kerbIdLines(undefined, '15')).toEqual([{ label: 'RPA', value: '15' }]);
  });
});
