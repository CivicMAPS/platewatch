import { describe, expect, it } from 'vitest';
import { buildIssuedRecord } from '../src/lib/issuance';
import { catalogueOffence, dollars, dueDate, legislationLines, penaltyFor, sectionRef } from '../src/lib/offenceCatalogue';
import data from '../src/data/vic-offences.json';

describe('the offence catalogue (owner matrix, 15/12/2026)', () => {
  it('holds every prescribed code from the matrix, without leading zeros and without the 702E alias', () => {
    expect(data.offences).toHaveLength(110);
    expect(catalogueOffence('702E')).toBeUndefined();
    expect(catalogueOffence('0701')).toBe(catalogueOffence('701'));
    expect(data.offences.every((o) => /^[1-9]\d*$/.test(o.code))).toBe(true);
  });

  it('the official wording and the section for the three issued offences', () => {
    expect(catalogueOffence('701')).toMatchObject({ wording: 'Parking for longer than indicated', provision: 'r 205(1)' });
    expect(catalogueOffence('702')!.wording).toBe('Parked—fail to pay fee and obey instructions on sign, meter, ticket or ticket-vending machine');
    expect(catalogueOffence('728')!.wording).toBe('Stopped in a permit zone');
    expect(sectionRef(catalogueOffence('701')!)).toBe('RR-205(1)');
    expect(sectionRef(catalogueOffence('702')!)).toBe('RR-207(2)');
    expect(sectionRef(catalogueOffence('728')!)).toBe('RR-185(1)');
    // Other instruments print their provision as given.
    expect(sectionRef(catalogueOffence('618')!)).toBe('s 90E');
  });

  it('the instrument as the heading lines', () => {
    expect(legislationLines('Road Safety Road Rules 2017 (Vic)')).toEqual(['ROAD SAFETY', 'ROAD RULES 2017']);
    expect(legislationLines('Road Safety Act 1986 (Vic)')).toEqual(['ROAD SAFETY ACT 1986']);
  });
});

describe('penalties (owner penalty workbook, 15/12/2026)', () => {
  const at = '2026-12-15T11:31:00+11:00';
  it('council units: City of Melbourne and City of Port Phillip 701/702 at 0.5 units, $105 to the nearest dollar', () => {
    for (const council of ['com', 'copp']) for (const code of ['701', '702'])
      expect(penaltyFor(code, council, at)).toEqual({ cents: 10500, units: 0.5, register: 'VIC-2026-27' });
  });

  it('statutory units otherwise: 728 at 0.6 units is $125', () => {
    expect(penaltyFor('728', 'copp', at)).toEqual({ cents: 12500, units: 0.6, register: 'VIC-2026-27' });
    expect(penaltyFor('728', 'com', at)!.cents).toBe(12500);
    expect(penaltyFor('701', 'test', at)).toEqual({ cents: 4200, units: 0.2, register: 'VIC-2026-27' });
  });

  it('the register is chosen by the local issue date; none outside it', () => {
    expect(penaltyFor('701', 'com', '2027-06-30T23:59:00+10:00')!.register).toBe('VIC-2026-27');
    expect(penaltyFor('701', 'com', '2027-07-01T00:01:00+10:00')).toBeUndefined();
    expect(penaltyFor('701', 'com', '2026-06-30T12:00:00+10:00')).toBeUndefined();
    expect(penaltyFor('999', 'com', at)).toBeUndefined();
  });

  it('due date: the issue date plus 28 days (owner example: 15/12/26 → 12/01/27)', () => {
    expect(dueDate(at)).toBe('2027-01-12');
    expect(dueDate('2027-02-10T23:30:00+11:00')).toBe('2027-03-10');
  });

  it('dollars', () => {
    expect(dollars(10500)).toBe('$105.00');
    expect(dollars(12546)).toBe('$125.46');
    expect(dollars(123456)).toBe('$1,234.56');
  });

  it('the penalty is resolved at issue and signed with the record', () => {
    const handoff = { handoffId: 'h', officerNumber: '629', offence: { suggestedCode: '701' }, times: {}, vehicle: {} } as never;
    const values = { offenceCode: '701', notes: '', vehicle: {}, photos: [] } as never;
    const r = buildIssuedRecord({ number: '1', handoff, values, issuedAt: at, council: 'copp' });
    expect(r.penalty).toEqual({ cents: 10500, units: 0.5, register: 'VIC-2026-27', council: 'copp' });
    expect(r.dueDate).toBe('2027-01-12');
    const none = buildIssuedRecord({ number: '1', handoff, values, issuedAt: at });
    expect(none.penalty).toBeUndefined();
  });
});
