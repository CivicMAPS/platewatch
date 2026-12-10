import { describe, expect, it } from 'vitest';
import { NOTICE_TERMS_PENDING, noticeTime, noticeZpl, wrap, zplText } from '../src/lib/zpl';
import type { IssuedRecord } from '../src/lib/types';

const record = {
  number: '20260120912345000017',
  handoffId: 'h',
  handoff: { location: { street: 'Collins St', fromStreet: 'Swanston St', toStreet: 'Elizabeth St', side: 'north' }, vehicle: { registration: 'ABC123' } },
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
    expect(z).toContain('^BCN,90,Y,N,N^FD20260120912345000017^FS');
    expect(z).toContain('20260 120912 345 0000 17');
    expect(z).toContain('City of Melbourne');
    expect(z).toContain('701 - ');
    // Long lines wrap onto the next field line.
    const lines = [...z.matchAll(/\^FD([^^]*)\^FS/g)].map((m) => m[1]).join(' ');
    expect(lines).toContain('Collins St between Swanston St and Elizabeth St (north side)');
    expect(z).toContain('ABC123 / VIC / Toyota / sedan / White');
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
