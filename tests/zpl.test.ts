import { readFileSync } from 'node:fs';
import { sampleLabel } from '../src/lib/printFixture';
import { developmentStock } from '../src/lib/stationery';
import { describe, expect, it } from 'vitest';
import { zplCopy } from '../src/lib/noticeCopy';
import { NOTICE_LEAD_IN_DEFAULT, NOTICE_TERMS_PENDING, NOTICE_TEST_MARK, locationLines, noticeClock, noticeDate, noticeTime, noticeZpl, wrap, zplText } from '../src/lib/zpl';
import type { IssuedRecord } from '../src/lib/types';

/** The notice as read back line by line (label and value at one height read as one line). */
const lines = (z: string) => zplCopy(z).flatMap((l) => (l.kind === 'text' ? [l.text] : []));
const VEHICLE_ROWS = ['Rego: TEST01', 'Make: FORD', 'Type: Ute', 'State: VIC'];
const vehicleRows = (z: string) => lines(z).filter((r) => /^(Rego|Make|Type|State|Colour|Reg type|Model):/.test(r));

/** The owner's populated example (PlateWatch_Infringement_Populated_Example_58mm, 15/12/2026). */
const record = {
  number: '20260120912345000017',
  handoffId: 'h',
  handoff: { location: { street: 'Rosamond Street', suburb: 'Prahran', fromStreet: 'Chapel St', toStreet: 'Izett St', side: 'north', parkingArea: '442', easyPark: ['7514'], payStay: ['20055'] }, vehicle: { registration: 'TEST01' } },
  offenceCode: '701',
  offenceOverridden: false,
  timeFrom: '2026-12-15T08:59:05.000+11:00',
  offenceAt: '2026-12-15T11:28:00.000+11:00',
  timeTo: '2026-12-15T11:31:20.000+11:00',
  issuedAt: '2026-12-15T11:31:20.000+11:00',
  notes: '',
  vehicle: { registration: 'TEST01', registrationState: 'VIC', make: 'FORD', type: 'ute', colour: 'White', registrationType: 'Passenger', model: 'Ranger' },
  officerNumber: '629',
  service: { method: 'affix' },
  penalty: { cents: 10500, units: 0.5, register: 'VIC-2026-27', council: 'copp' },
  dueDate: '2027-01-12',
} as unknown as IssuedRecord;

describe('the notice layout (owner populated example, 15/12/2026)', () => {
  it('prints the decided fields in the example order at 58 mm', () => {
    const z = noticeZpl(record, { councilName: 'City of Port Phillip', widthDots: 384 });
    expect(lines(z)).toEqual([
      'City of Port Phillip',
      'INFRINGEMENT NOTICE', 'ROAD SAFETY', 'ROAD RULES 2017',
      // The full number is too long for the value column on 58 mm: it goes whole on the next line.
      'Infringement No:', '20260 120912 345 0000 17',
      'Issue Date: 15/12/26', 'Issue Time: 11:31 am', 'Officer ID: 629',
      'NOTICE to the owner:', 'It is alleged that you', 'committed the following', 'offence:',
      '701 Parking for longer', 'than indicated',
      'Section: RR-205(1)',
      'Offence Date: 15/12/26', 'Offence Time: 11:28 am', 'Time From: 08:59 am', 'Time To: 11:31 am',
      'Location:', 'ROSAMOND STREET', 'PRAHRAN',
      ...VEHICLE_ROWS,
      'Penalty: $105.00', 'Due Date: 12/01/27',
      'For payment, review or court', 'election, refer to the', 'approved council', 'instructions.',
    ]);
  });

  it('the barcode comes after the due date and before the council wording', () => {
    const z = noticeZpl(record, { councilName: 'C', widthDots: 384 });
    const at = (needle: string) => z.indexOf(needle);
    expect(at('^BCN')).toBeGreaterThan(at('Due Date:'));
    expect(at('^BCN')).toBeLessThan(at('For payment'));
    expect(z).toContain('^BY2^BCN,70,N,N,N,N^FD>;20260120912345000017^FS');
  });

  it('drops what the owner removed: service method, colour, registration type, model, side, between streets, parking numbers', () => {
    const all = lines(noticeZpl(record, { councilName: 'C', widthDots: 576 })).join('\n');
    for (const gone of ['Affix', 'Service', 'White', 'Colour', 'Passenger', 'Ranger', 'Side', 'Between', 'Chapel', 'EP 7514', 'PS 20055', 'Keep this notice'])
      expect(all).not.toContain(gone);
  });

  it('the offence prints its code without a leading zero, the official wording and the section', () => {
    const z702 = lines(noticeZpl({ ...record, offenceCode: '702', timeTo: undefined }, { councilName: 'C', widthDots: 832 }));
    expect(z702.join(' ')).toContain('702 Parked-fail to pay fee and obey instructions on sign, meter, ticket or ticket-vending machine');
    expect(z702).toContain('Section: RR-207(2)');
    expect(z702.some((l) => l.startsWith('Time To'))).toBe(false);
    const z728 = lines(noticeZpl({ ...record, offenceCode: '728', timeTo: undefined }, { councilName: 'C', widthDots: 832 }));
    expect(z728).toContain('728 Stopped in a permit zone');
    expect(z728).toContain('Section: RR-185(1)');
  });

  it('prints the penalty and due date signed with the record, and none when the record has none', () => {
    const z = lines(noticeZpl({ ...record, penalty: { ...record.penalty!, cents: 12500 }, dueDate: '2027-02-01' }, { councilName: 'C', widthDots: 384 }));
    expect(z).toContain('Penalty: $125.00');
    expect(z).toContain('Due Date: 01/02/27');
    const { penalty: _p, dueDate: _d, ...before } = record;
    const old = lines(noticeZpl(before as IssuedRecord, { councilName: 'C', widthDots: 384 }));
    expect(old.some((l) => /^(Penalty|Due Date):/.test(l))).toBe(false);
  });

  it('a time on another day than the offence carries its date; a record from before 15/12/2026 prints from and to', () => {
    const z = lines(noticeZpl({ ...record, timeFrom: '2026-12-14T17:40:00+11:00' }, { councilName: 'C', widthDots: 576 }));
    expect(z).toContain('Time From: 14/12/26 05:40 pm');
    const { offenceAt: _o, ...legacy } = record;
    const l = lines(noticeZpl(legacy as IssuedRecord, { councilName: 'C', widthDots: 576 }));
    expect(l).toContain('Offence Date: 15/12/26');
    expect(l.some((x) => x.startsWith('Offence Time'))).toBe(false);
    expect(l).toContain('Time From: 08:59 am');
    expect(l).toContain('Time To: 11:31 am');
  });

  it('the lead-in and the payment, review and court wording are the council\'s', () => {
    const z = lines(noticeZpl(record, { councilName: 'C', widthDots: 832, leadIn: 'To the owner:\nYou are alleged to have committed:', terms: 'Pay online within 28 days.' }));
    expect(z).toContain('To the owner:');
    expect(z).toContain('You are alleged to have committed:');
    expect(z).toContain('Pay online within 28 days.');
    expect(z.join(' ')).not.toContain('NOTICE to the owner');
    expect(z.join(' ')).not.toContain('approved council instructions');
    expect(NOTICE_LEAD_IN_DEFAULT).toMatch(/^NOTICE to the owner:\n/);
    expect(NOTICE_TERMS_PENDING).toMatch(/court/);
  });

  it('dates and times as the example: dd/mm/yy and a two-digit 12-hour clock', () => {
    expect(noticeDate('2026-12-15T11:31:00+11:00')).toBe('15/12/26');
    expect(noticeClock('2026-12-15T08:59:00+11:00')).toBe('08:59 am');
    expect(noticeClock('2026-12-15T00:05:00+11:00')).toBe('12:05 am');
    expect(noticeClock('2026-12-15T12:30:00+11:00')).toBe('12:30 pm');
    expect(noticeClock('2026-12-15T23:59:00+11:00')).toBe('11:59 pm');
    expect(noticeTime('2026-12-09T10:42:30.000+11:00')).toBe('09/12/2026 10:42');
  });

  it('the label length follows the content', () => {
    const z = noticeZpl(record, { councilName: 'C' });
    const ll = Number(/\^LL(\d+)/.exec(z)![1]);
    const lastY = Math.max(...[...z.matchAll(/\^FO\d+,(\d+)/g)].map((m) => Number(m[1])));
    expect(ll).toBeGreaterThan(lastY);
  });

  it('field text is printable ASCII with ZPL control characters escaped', () => {
    expect(zplText('a^b~c_d')).toBe('a_5Eb_7Ec_5Fd');
    expect(zplText('Café – “x”')).toBe('Cafe - "x"');
    expect(zplText('车')).toBe('?');
    expect(wrap('one two three four', 9)).toEqual(['one two', 'three', 'four']);
    expect(wrap('abcdefghijkl', 5)).toEqual(['abcde', 'fghij', 'kl']);
  });
});

describe('compact Zebra notice', () => {
  it.each([380, 384, 576, 832])('keeps every field and the numeric barcode within %i dots', (width) => {
    const z = noticeZpl(record, { councilName: 'City of Port Phillip', widthDots: width,
      terms: 'Example only. Long terms with wide characters WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW.' });
    expect(z).toContain('^PW' + width);
    const margin = width <= 576 ? 16 : 24;
    const length = Number(/\^LL(\d+)/.exec(z)![1]);
    for (const line of z.split('\n')) {
      const origin = /\^FO(\d+),(\d+)/.exec(line);
      if (!origin) continue;
      const x = Number(origin[1]), y = Number(origin[2]);
      expect(x).toBeGreaterThanOrEqual(margin);
      const font = /\^A([ADF])N,(\d+),(\d+)(?:\^FB\d+,1,0,[LC])?\^FH\^FD(.*?)\^FS/.exec(line);
      if (font) {
        const value = font[4]!.replace(/_[0-9A-F]{2}/g, 'X');
        const per = ({ A: 6, D: 12, F: 16 } as const)[font[1] as 'A' | 'D' | 'F'] * (Number(font[2]) / ({ A: 18, D: 18, F: 26 } as const)[font[1] as 'A' | 'D' | 'F']);
        expect(x + value.length * per).toBeLessThanOrEqual(width - margin);
        expect(y + Number(font[2])).toBeLessThanOrEqual(length);
      }
      if (line.includes('^BCN')) {
        const unit = width <= 576 ? 2 : 3;
        expect(x - 10 * unit).toBeGreaterThanOrEqual(0);
        expect(x + 145 * unit + 10 * unit).toBeLessThanOrEqual(width);
      }
    }
    expect(vehicleRows(z)).toEqual(VEHICLE_ROWS);
    expect(lines(z)).toContain('ROSAMOND STREET');
  });

  it('on 104 mm the full infringement number fits beside its label', () => {
    expect(lines(noticeZpl(record, { councilName: 'C', widthDots: 832 }))).toContain('Infringement No: 20260 120912 345 0000 17');
  });

  it('a long make goes whole on the next line rather than splitting', () => {
    const z = lines(noticeZpl({ ...record, vehicle: { ...record.vehicle, make: 'MERCEDES-BENZ' } }, { councilName: 'C', widthDots: 384 }));
    expect(z).toContain('Make:');
    expect(z[z.indexOf('Make:') + 1]).toBe('MERCEDES-BENZ');
  });

  it('reserves measured stationery space without repeating the preprinted letterhead', () => {
    const z = noticeZpl(record, { councilName: 'City of Port Phillip', widthDots: 384,
      preprintedHeaderDots: 160, preprintedFooterDots: 120 });
    expect(Math.min(...[...z.matchAll(/\^FO\d+,(\d+)/g)].map((m) => Number(m[1])))).toBeGreaterThanOrEqual(160);
    expect(z).not.toContain('City of Port Phillip');
    expect(z).toContain('INFRINGEMENT NOTICE');
    const withoutFooter = noticeZpl(record, { councilName: 'City of Port Phillip', widthDots: 384, preprintedHeaderDots: 160 });
    expect(Number(/\^LL(\d+)/.exec(z)![1]) - Number(/\^LL(\d+)/.exec(withoutFooter)![1])).toBe(120);
  });

  it('rejects invalid widths, stationery offsets and compact barcode numbers', () => {
    expect(() => noticeZpl(record, { councilName: 'C', widthDots: 383 })).toThrow();
    expect(() => noticeZpl(record, { councilName: 'C', preprintedHeaderDots: -1 })).toThrow();
    expect(() => noticeZpl({ ...record, number: '123' }, { councilName: 'C', widthDots: 384 })).toThrow();
  });
});

describe('measured stationery', () => {
  const stock = developmentStock('test');
  it("keeps saved stock intact and rejects invalid 380-dot geometry", () => {
    const saved = { ...stock, revision: 3 };
    expect(sampleLabel("representative", saved, 380)).toContain("^FB348,");
    expect(saved.content).toBe(352);
    expect(sampleLabel("representative", { ...saved, content: 340 }, 380)).toContain("^FB340,");
    for (const content of [365, 348.5, NaN])
      expect(() => sampleLabel("representative", { ...saved, content }, 380)).toThrow(/dimensions/);
  });
  it.each([380, 384, 576, 832])('packs ten complete pairs at %i dots with 10X quiet zones', (widthDots) => {
    const z = noticeZpl({ ...record, number: '00001234567890123456' }, { councilName: 'Test', widthDots });
    const m = /\^FO(\d+),\d+\^BY(\d)\^BCN,\d+,[YN],N,N,N\^FD>;(\d+)\^FS/.exec(z)!;
    expect(m[3]).toBe('00001234567890123456');
    const x = Number(m[1]), unit = Number(m[2]);
    expect(x).toBeGreaterThanOrEqual(10 * unit);
    expect(x + (11 * 12 + 13 + 10) * unit).toBeLessThanOrEqual(widthDots);
  });

  it('rejects overflow, invalid characters, and encroachment on quiet zones', () => {
    expect(() => sampleLabel('stress', { ...stock, length: 900 }, 384)).toThrow(/footer/);
    expect(() => sampleLabel('representative', { ...stock, quiet: 32 }, 384)).toThrow(/quiet/);
    expect(() => sampleLabel('representative', { ...stock, x: 17 }, 384)).toThrow(/dimensions/);
    expect(() => noticeZpl(record, { councilName: '车' })).toThrow(/character/);
    expect(() => noticeZpl({ ...record, number: 'X' + record.number }, { councilName: 'A' })).toThrow(/20-digit/);
  });

  it('reserves fixed regions and preserves material text and control escapes', () => {
    const z = noticeZpl(record, { councilName: 'C', widthDots: 384,
      stock: { ...stock, header: 120, footer: 100, length: 2400, branding: true }, terms: '^XZ~JA_' + 'W'.repeat(121) });
    expect(z).toContain('^LL2400');
    expect(z).toContain('_5EXZ_7EJA_5F');
    expect(z.match(/\^XZ/g)).toHaveLength(1);
    expect(z.match(/W{2,}/g)?.join('')).toEqual('W'.repeat(121));
    for (const m of z.matchAll(/\^FO\d+,(\d+)/g)) {
      expect(Number(m[1])).toBeGreaterThanOrEqual(120);
      expect(Number(m[1]) + 70).toBeLessThanOrEqual(2300);
    }
  });

  it('a statutory stock prints no council wording (its footer is preprinted)', () => {
    const z = noticeZpl(record, { councilName: 'C', widthDots: 384, stock: { ...stock, statutory: true } });
    expect(z).not.toContain('For payment');
  });

  it.each(['calibration', 'representative', 'stress'] as const)('marks %s as synthetic', (test) => {
    const z = sampleLabel(test, stock, 384);
    expect(z).toBe(readFileSync(new URL(`../docs/zq310/${test}.zpl`, import.meta.url), 'utf8'));
    expect(z).toContain('TEST PRINT');
    expect(z).toContain('NOT A VALID INFRINGEMENT');
    if (test === 'calibration') expect(z).toContain('^GB80,80,2');
  });
});

describe('the location on the notice (owner 15/12/2026)', () => {
  it('street and suburb only, each a whole line in capitals', () => {
    expect(locationLines({ street: 'Little Bourke Street', suburb: 'Melbourne', side: 'south', fromStreet: 'Swanston Street', easyPark: ['7514'] }))
      .toEqual(['LITTLE BOURKE STREET', 'MELBOURNE']);
    expect(locationLines({ street: 'Collins St' })).toEqual(['COLLINS ST']);
    expect(locationLines({})).toEqual(['-']);
  });

  it.each([380, 384, 576, 832])('never splits a location line at %i dots: a long street takes a smaller font', (width) => {
    const long = { ...record, handoff: { ...record.handoff, location: { street: 'Sir Rupert Hamer Memorial Boulevard West', suburb: 'Melbourne' } } } as IssuedRecord;
    const z = lines(noticeZpl(long, { councilName: 'C', widthDots: width }));
    for (const l of locationLines(long.handoff.location as Record<string, unknown>)) expect(z).toContain(l);
  });

  it('shortens street types only when a line would not otherwise fit', () => {
    const wide = { ...record, handoff: { ...record.handoff, location: { street: 'Little Wellington Parade South Service Road East Melbourne Street', suburb: 'East Melbourne' } } } as IssuedRecord;
    expect(lines(noticeZpl(wide, { councilName: 'C', widthDots: 832 }))).toContain('LITTLE WELLINGTON PARADE SOUTH SERVICE ROAD EAST MELBOURNE STREET');
    const [short] = locationLines(wide.handoff.location as Record<string, unknown>, true);
    expect(short).toMatch(/ ST$/);
    expect(lines(noticeZpl(wide, { councilName: 'C', widthDots: 384 }))).toContain(short);
  });

  it('a line too long for any fixed font is condensed, never split or refused (the notice is signed)', () => {
    const huge = { ...record, handoff: { ...record.handoff, location: { street: 'W'.repeat(70), suburb: 'Prahran' } } } as IssuedRecord;
    const z = noticeZpl(huge, { councilName: 'C', widthDots: 384 });
    const street = z.split('\n').find((l) => l.includes('W'.repeat(70)))!;
    expect(street).toMatch(/\^A0N,18,5\^FB352,1,0,L/);
    expect(lines(z)).toContain('PRAHRAN');
  });
});

describe('test notices (owner 15/12/2026)', () => {
  it('a test record is marked TEST - NOT A VALID NOTICE at the top and the bottom, on both widths', () => {
    for (const widthDots of [384, 576, 832]) {
      const l = lines(noticeZpl({ ...record, test: true }, { councilName: 'C', widthDots }));
      expect(l.slice(0, 2)).toEqual(['TEST', NOTICE_TEST_MARK]);
      expect(l.slice(-2)).toEqual(['TEST', NOTICE_TEST_MARK]);
      expect(l.filter((t) => t === NOTICE_TEST_MARK)).toHaveLength(2);
    }
  });

  it('a live record carries no test marking', () => {
    const l = lines(noticeZpl(record, { councilName: 'C', widthDots: 384 }));
    expect(l).not.toContain(NOTICE_TEST_MARK);
    expect(l).not.toContain('TEST');
  });
});
