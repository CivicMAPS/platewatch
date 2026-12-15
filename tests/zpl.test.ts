import { readFileSync } from 'node:fs';
import { SERVICE_LABEL } from '../src/lib/issuance';
import { sampleLabel } from '../src/lib/printFixture';
import { developmentStock } from '../src/lib/stationery';
import { describe, expect, it } from 'vitest';
import { NOTICE_TERMS_PENDING, locationLines, noticeTime, noticeZpl, wrap, zplText } from '../src/lib/zpl';
import type { IssuedRecord } from '../src/lib/types';

/** Label/value rows: fields that share a ^FO y, joined left to right ("Rego: ABC123"). */
const rows = (z: string) => {
  const byY = new Map<number, { x: number; t: string }[]>();
  for (const m of z.matchAll(/\^FO(\d+),(\d+)[^\n]*?\^FD([^^]*)\^FS/g)) {
    const y = Number(m[2]);
    byY.set(y, [...(byY.get(y) ?? []), { x: Number(m[1]), t: m[3] ?? '' }]);
  }
  return [...byY.entries()].sort((a, b) => a[0] - b[0]).map(([, fs]) => fs.sort((a, b) => a.x - b.x).map((f) => f.t).join(' '));
};
const VEHICLE_ROWS = ['Rego: ABC123', 'Make: Toyota', 'Type: sedan', 'State: VIC', 'Colour: White'];
const vehicleRows = (z: string) => rows(z).filter((r) => /^(Rego|Make|Type|State|Colour|Reg type|Model):/.test(r));

const record = {
  number: '20260120912345000017',
  handoffId: 'h',
  handoff: { location: { street: 'Collins St', fromStreet: 'Swanston St', toStreet: 'Elizabeth St', side: 'north', parkingArea: '442', easyPark: ['7514'], payStay: ['20055'] }, vehicle: { registration: 'ABC123' } },
  offenceCode: '701',
  offenceOverridden: false,
  timeFrom: '2026-12-09T08:20:05.000+11:00',
  timeTo: '2026-12-09T10:41:07.000+11:00',
  issuedAt: '2026-12-09T10:42:30.000+11:00',
  notes: '',
  vehicle: { registration: 'ABC123', registrationState: 'VIC', make: 'Toyota', type: 'sedan', colour: 'White' },
  officerNumber: '4471',
  service: { method: 'affix' },
} as unknown as IssuedRecord;

describe('the street notice for Zebra ZQ printers (owner 09/12/2026)', () => {
  it('one label: the number as text and as a Code 128 barcode, the offence, place, vehicle and times', () => {
    const z = noticeZpl(record, { councilName: 'City of Melbourne' });
    expect(z.startsWith('^XA')).toBe(true);
    expect(z.trimEnd().endsWith('^XZ')).toBe(true);
    expect(z.match(/\^XA/g)).toHaveLength(1);
    expect(z).toContain('^BCN,90,Y,N,N,N^FD>;20260120912345000017^FS');
    expect(z).toContain('20260 120912 345 0000 17');
    expect(z).toContain('City of Melbourne');
    expect(z).toContain('701 - ');
    const lines = [...z.matchAll(/\^FD([^^]*)\^FS/g)].map((m) => m[1]);
    for (const l of ['Street: Collins St', 'Side: North', 'Between: Swanston St and Elizabeth St', 'Parking no.: EP 7514 / PS 20055 / PA 442'])
      expect(lines).toContain(l);
    // Owner's test print (15/12/2026): rego and state, like every vehicle detail, on separate lines.
    expect(vehicleRows(z)).toEqual(VEHICLE_ROWS);
    expect(z).not.toContain(' / VIC');
    expect(z).toContain('from 09/12/2026 08:20 to 09/12/2026 10:41');
    expect(z).toContain('09/12/2026 10:42');
    expect(z).toContain('Affix to the vehicle');
  });

  it('never invents a penalty: the council wording, or plainly "to be confirmed"', () => {
    expect(noticeZpl(record, { councilName: 'C' })).toContain('TO BE CONFIRMED by the council');
    const z = noticeZpl(record, { councilName: 'C', terms: 'Penalty $99.00. Pay online within 21 days.' });
    expect(z).toContain('Penalty $99.00.');
    expect(z).not.toContain('TO BE CONFIRMED');
    expect(NOTICE_TERMS_PENDING).toMatch(/court/);
  });

  it('the label length follows the content and the served method can differ from the signed one', () => {
    const z = noticeZpl(record, { councilName: 'C', method: 'hand' });
    expect(z).toContain('Hand to the driver');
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
    expect(noticeTime('2026-12-09T10:42:30.000+11:00')).toBe('09/12/2026 10:42');
  });
});

describe('compact Zebra notice', () => {
  it.each([384, 576])('keeps fields, rules and numeric barcode within %i dots', (width) => {
    const z = noticeZpl(record, { councilName: 'City of Port Phillip', widthDots: width,
      terms: 'Example only. Long location and terms with wide characters WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW.' });
    expect(z).toContain('^PW' + width);
    expect(z).toContain('20260 120912 345 0000 17');
    expect(z).toContain('^BY2^BCN,70,N,N,N,N^FD>;20260120912345000017^FS');
    const length = Number(/\^LL(\d+)/.exec(z)![1]);
    const fields: string[] = [];
    for (const line of z.split('\n')) {
      const origin = /\^FO(\d+),(\d+)/.exec(line);
      if (!origin) continue;
      const x = Number(origin[1]), y = Number(origin[2]);
      expect(x).toBeGreaterThanOrEqual(16);
      const font = /\^A([ADF])N,(\d+),\d+\^FH\^FD(.*?)\^FS/.exec(line);
      if (font) {
        const value = font[3]!.replace(/_[0-9A-F]{2}/g, 'X');
        fields.push(font[3]!);
        expect(x + value.length * ({ A: 6, D: 12, F: 16 } as const)[font[1] as 'A' | 'D' | 'F']).toBeLessThanOrEqual(width - 16);
        expect(y + Number(font[2])).toBeLessThanOrEqual(length);
      }
      const rule = /\^GB(\d+),3,3/.exec(line);
      if (rule) expect(x + Number(rule[1])).toBeLessThanOrEqual(width - 16);
      if (line.includes('^BCN')) {
        expect(x - 20).toBeGreaterThanOrEqual(0);
        expect(x + 145 * 2 + 20).toBeLessThanOrEqual(width);
        expect(y + 70).toBeLessThanOrEqual(length);
      }
    }
    for (const l of ['Street: Collins St', 'Side: North', 'Between: Swanston St and Elizabeth St', 'Parking no.: EP 7514 / PS 20055 / PA 442'])
      expect(fields).toContain(l);
    const all = fields.join(' ');
    expect(vehicleRows(z)).toEqual(VEHICLE_ROWS);
    expect(all).toContain('from 09/12/2026 08:20 to 09/12/2026 10:41');
  });

  it('reserves measured stationery space without repeating the preprinted heading', () => {
    const z = noticeZpl(record, { councilName: 'City of Port Phillip', widthDots: 384,
      preprintedHeaderDots: 160, preprintedFooterDots: 120 });
    expect(z).toContain('^FO16,160^GB352,3,3');
    expect(z).not.toContain('City of Port Phillip');
    expect(z).not.toContain('PARKING INFRINGEMENT NOTICE');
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
  it.each([384,576,832])('packs ten complete pairs at %i dots with 10X quiet zones', widthDots => {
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
  it.each(['hand','affix','post'] as const)('includes %s', method => {
    expect(noticeZpl(record, { councilName: 'C', method, widthDots: 384 })).toContain(SERVICE_LABEL[method]);
  });
  it.each(['calibration','representative','stress'] as const)('marks %s as synthetic', test => {
    const z = sampleLabel(test, stock, 384);
    expect(z).toBe(readFileSync(new URL(`../docs/zq310/${test}.zpl`, import.meta.url), 'utf8'));
    expect(z).toContain('TEST PRINT');
    expect(z).toContain('NOT A VALID INFRINGEMENT');
    if (test === 'calibration') expect(z).toContain('^GB80,80,2');
  });
});

describe('the vehicle on the notice (owner test print 15/12/2026)', () => {
  it('one label/value row each, the value column clear of the longest label', () => {
    const z = noticeZpl({ ...record, vehicle: { ...record.vehicle, registrationType: 'Passenger', model: 'Corolla' } }, { councilName: 'C', widthDots: 384 });
    expect(vehicleRows(z)).toEqual([...VEHICLE_ROWS, 'Reg type: Passenger', 'Model: Corolla']);
    const valueX = Number(/\^FO(\d+),\d+\^AFN,26,13\^FH\^FDABC123\^FS/.exec(z)![1]);
    expect(valueX).toBeGreaterThanOrEqual(16 + 'Reg type:'.length * 16);
  });
});

describe('the location on the notice (owner 15/12/2026)', () => {
  it('street, side, between streets and parking numbers are each one whole line', () => {
    expect(locationLines({ street: 'Little Bourke Street', side: 'south', fromStreet: 'Swanston Street', toStreet: 'Elizabeth Street',
      parkingArea: '442', easyPark: ['7514', '7515'], payStay: ['20055'] })).toEqual([
      'Street: Little Bourke Street', 'Side: South', 'Between: Swanston Street and Elizabeth Street',
      'Parking no.: EP 7514 / EP 7515 / PS 20055 / PA 442']);
    expect(locationLines({ street: 'Collins St', side: 'both', fromStreet: '', toStreet: '' })).toEqual(['Street: Collins St', 'Side: Both sides']);
    expect(locationLines({ street: 'Collins St' })).toEqual(['Street: Collins St']);
  });

  it.each([384, 576, 832])('never splits a location line at %i dots: a long line takes a smaller font', (width) => {
    const long = { ...record, handoff: { ...record.handoff, location: { street: 'Sir Rupert Hamer Memorial Boulevard West',
      fromStreet: 'Little Lonsdale Street', toStreet: 'Queen Victoria Street', side: 'east', easyPark: ['7514'], payStay: ['20055'], parkingArea: '442' } } } as IssuedRecord;
    const z = noticeZpl(long, { councilName: 'C', widthDots: width });
    const fields = [...z.matchAll(/\^FD([^^]*)\^FS/g)].map((m) => m[1]);
    for (const l of locationLines(long.handoff.location as Record<string, unknown>)) expect(fields).toContain(l);
  });

  it('shortens street types only when a line would not otherwise fit', () => {
    const wide = { ...record, handoff: { ...record.handoff, location: { street: 'Collins Street', side: 'east',
      fromStreet: 'Little Lonsdale Street', toStreet: 'Wellington Parade South' } } } as IssuedRecord;
    const fields = (w: number) => [...noticeZpl(wide, { councilName: 'C', widthDots: w }).matchAll(/\^FD([^^]*)\^FS/g)].map((m) => m[1]);
    expect(fields(576)).toContain('Between: Little Lonsdale Street and Wellington Parade South');
    expect(fields(576)).toContain('Street: Collins Street');
    expect(fields(384)).toContain('Between: Little Lonsdale St and Wellington Pde South');
    expect(fields(384)).toContain('Street: Collins St');
  });

  it('a line too long for any fixed font is condensed, never split or refused (the notice is signed)', () => {
    const huge = { ...record, handoff: { ...record.handoff, location: { street: 'W'.repeat(70), side: 'both',
      easyPark: ['7514', '7515', '7516'], payStay: ['20055'], parkingArea: '442' } } } as IssuedRecord;
    const z = noticeZpl(huge, { councilName: 'C', widthDots: 384 });
    const street = z.split('\n').find((l) => l.includes(`Street: ${'W'.repeat(70)}`))!;
    expect(street).toMatch(/\^A0N,18,4\^FB352,1,0,L/);
    expect(z).toContain('Side: Both sides');
    expect(z).toContain('Parking no.: EP 7514 / EP 7515 / EP 7516 / PS 20055 / PA 442');
  });
});
