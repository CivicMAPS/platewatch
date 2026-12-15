import { describe, expect, it } from 'vitest';
import { issuedByOfficer, issuedSince } from '../src/lib/issuedList';
import type { InfringementRecord, ScanRecord } from '../src/lib/types';

const inf = (number: string, patch: Partial<InfringementRecord> = {}): InfringementRecord => ({
  status: 'issued', sync: 'synced', pinSource: 'device', handoffId: 'h', number, offenceCode: '701', offenceOverridden: false, timeFrom: 1, issuedAt: 100, officerNumber: '4471', ...patch,
});
const scan = (id: string, infringement?: InfringementRecord, infringementHistory?: InfringementRecord[]) => ({ id, plate: `P${id}`, infringement, infringementHistory }) as ScanRecord;

describe("the officer's issued list", () => {
  it('lists only this officer, newest first, voided originals linked to their reissue, never cancelled numbers', () => {
    const scans = [
      scan('a', inf('2', { issuedAt: 300, reissueOf: '1' }), [inf('1', { status: 'voided', issuedAt: 200 }), inf('0', { status: 'cancelled' })]),
      scan('b', inf('3', { issuedAt: 400, officerNumber: '5123' })),
      scan('c', inf('4', { issuedAt: 250, paidAt: 260 })),
      scan('d'),
    ];
    const list = issuedByOfficer(scans, '04471');
    expect(list.map((e) => [e.number, e.state, e.replacedBy ?? e.reissueOf ?? ''])).toEqual([['2', 'issued', '1'], ['4', 'paid', ''], ['1', 'voided', '2']]);
    expect(issuedSince(list, 250)).toBe(2);
    expect(issuedByOfficer(scans, '')).toEqual([]);
  });
});
