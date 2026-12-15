import type { IssuedRecord } from './types';
import type { Stationery } from './stationery';
import { noticeZpl } from './zpl';

export type Sample = 'calibration' | 'representative' | 'stress';
export function sampleLabel(test: Sample, stock: Stationery, widthDots: number) {
  const stress = test === 'stress';
  const record: IssuedRecord = {
    number: '00001234567890123456', handoffId: 'fixture',
    handoff: { location: {
      street: stress ? 'Synthetic very long demonstration boulevard ' + 'W'.repeat(80) : 'Example Street',
      fromStreet: 'First Test Road', toStreet: 'Second Test Road', side: 'east',
    } },
    offenceCode: '701', offenceOverridden: false, notes: '',
    timeFrom: '2026-01-01T08:00:00+11:00', offenceAt: '2026-01-01T10:00:00+11:00', timeTo: '2026-01-01T11:01:00+11:00',
    issuedAt: '2026-01-01T11:01:00+11:00', officerNumber: 'TEST',
    vehicle: { registration: 'TEST', registrationState: 'VIC', type: 'sedan', colour: 'Blue' },
    service: { method: 'affix' },
  };
  return noticeZpl(record, { test, stock, widthDots, councilName: 'Synthetic test council',
    terms: stress ? 'Synthetic wrapping and alignment sample only. '.repeat(12) : undefined });
}
