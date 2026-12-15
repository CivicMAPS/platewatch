import { describe, expect, it } from 'vitest';
import { zplCopy } from '../src/lib/noticeCopy';
import { noticeZpl, zplText } from '../src/lib/zpl';
import { formatInfringementNumber } from '../src/lib/infringement';
import type { IssuedRecord } from '../src/lib/types';

const record: IssuedRecord = {
  number: '00001234567890123456', handoffId: 'h',
  handoff: { location: { street: 'Fitzroy Street', fromStreet: 'Grey Street', toStreet: 'Park Street', side: 'east', parkingArea: '442' } },
  offenceCode: '701', offenceOverridden: false, notes: 'Never printed: for prosecutions only',
  timeFrom: '2026-12-15T08:00:00+11:00', offenceAt: '2026-12-15T10:00:00+11:00', timeTo: '2026-12-15T11:01:00+11:00', issuedAt: '2026-12-15T11:01:00+11:00',
  officerNumber: '4471', vehicle: { registration: 'ABC123', registrationState: 'VIC', make: 'Holden', type: 'Sedan', colour: 'Blue' },
  service: { method: 'affix' },
} as IssuedRecord;

describe('printed notice copy', () => {
  it('reads back every printed line in order, without the barcode or the notes', () => {
    const lines = zplCopy(noticeZpl(record, { councilName: 'City of Port Phillip' }));
    const text = lines.flatMap((l) => (l.kind === 'text' ? [l.text] : []));
    expect(text[0]).toBe('City of Port Phillip');
    expect(text[1]).toBe('INFRINGEMENT NOTICE');
    expect(text).toContain(`Infringement No: ${formatInfringementNumber(record.number)}`);
    expect(text).toContain('FITZROY STREET');
    expect(text).toContain('Rego: ABC123');
    expect(text.join('\n')).not.toMatch(/prosecutions/);
    expect(text.some((t) => t.includes('>;'))).toBe(false); // barcode data
    expect(lines.filter((l) => l.kind === 'rule')).toHaveLength(0); // the notice has no rules
  });

  it('reads a label and its value printed side by side as one line', () => {
    const z = '^FO16,782^AFN,26,13^FH^FDRego:^FS\n^FO144,782^AFN,26,13^FH^FDTX0449^FS\n^FO16,814^AFN,26,13^FH^FDState:^FS\n^FO144,814^AFN,26,13^FH^FDVIC^FS';
    expect(zplCopy(z)).toEqual([{ kind: 'text', text: 'Rego: TX0449' }, { kind: 'text', text: 'State: VIC' }]);
  });

  it('undoes the printer escapes', () => {
    expect(zplCopy(`^FO1,1^ADN,18,10^FH^FD${zplText('A_B^C~D')}^FS`)).toEqual([{ kind: 'text', text: 'A_B^C~D' }]);
  });
});
