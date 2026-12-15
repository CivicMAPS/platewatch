import { describe, expect, it } from 'vitest';
import { getObservation, getScan, putList, saveScan } from '../src/lib/db';
import { needsRetry, onPaymentRetrySaved, retryUncheckedLookups } from '../src/lib/paymentRetry';
import type { InfringementRecord, Observation, ScanRecord } from '../src/lib/types';
import { timed } from './fixtures';

// WS3 2.5 (OQ30-12): a lookup that found the payment API offline is retried when online again.
const now = Date.now();
const list = timed({ id: 'retry-list', roadSegmentId: 'com-20055', segment: { street: 'Little Bourke Street', fromStreet: 'Swanston St', toStreet: 'Elizabeth St', side: 'south', suburb: 'Melbourne' } });
const scan = (id: string, patch: Partial<ScanRecord> = {}): ScanRecord =>
  ({
    id, listId: list.id, observationId: 'retry-obs', plate: 'RTY123', key: 'RTY123', ocrText: '', ocrEngine: null, ocrConfidence: null, corrected: false, outcome: 'recorded',
    meta: { capturedAt: now - 600_000, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 't', payment: { easyPark: ['7514'], payStay: [] } },
    image: new Blob(), thumb: new Blob(), sha256: 'a'.repeat(64), createdAt: now - 600_000,
    paymentLookup: { state: 'unchecked', reason: 'offline', at: now - 600_000 },
    ...patch,
  }) as ScanRecord;
const obs: Observation = {
  id: 'retry-obs', listId: list.id, plate: 'RTY123', key: 'RTY123', firstScanId: 'r1', lastScanId: 'r1', startedAt: now - 600_000, restrictionId: 'r-2p', restrictionCode: '2P',
  limitMinutes: 120, graceMinutes: 0, allowanceEndsAt: now + 6_600_000, windowEndsAt: now + 36_000_000, status: 'active', overstayFlaggedAt: null, closedAt: null, scanCount: 1,
};
const deps = (sessions: () => Promise<{ source: 'easypark'; sourceRef: string; paidFrom: number; paidTo: number }[]>, online = true) => ({ sessions, officer: () => '4471', online: () => online });

describe('payment lookup retry (OQ30-12)', () => {
  it('only offline / provider-unavailable lookups are retried; never "no provider", issued or approved', () => {
    expect(needsRetry(scan('a'))).toBe(true);
    expect(needsRetry(scan('a', { paymentLookup: { state: 'unchecked', reason: 'provider_unavailable', at: 0 } }))).toBe(true);
    expect(needsRetry(scan('a', { paymentLookup: { state: 'unchecked', reason: 'not_configured', at: 0 } }))).toBe(false);
    expect(needsRetry(scan('a', { paymentLookup: { state: 'paid', at: 0 } }))).toBe(false);
  });

  it('nothing happens while offline; a failed retry stays unchecked', async () => {
    await putList(list);
    await saveScan(scan('r1'), obs);
    expect(await retryUncheckedLookups(deps(async () => [], false))).toBe(0);
    expect(await retryUncheckedLookups(deps(async () => { throw new Error('down'); }))).toBe(0);
    expect((await getScan('r1'))?.paymentLookup?.state).toBe('unchecked');
  });

  it('accepts a late provider answer after a cancelled wizard and leaves issued evidence locked', async () => {
    const infringement = { status: 'cancelled', sync: 'pending', pinSource: 'device', handoffId: 'cancelled',
      number: '04471261121001836393', offenceCode: '702', offenceOverridden: false,
      timeFrom: now - 600_000, timeTo: now - 600_000, officerNumber: '4471' } satisfies InfringementRecord;
    const cancelled = scan('cancelled', { createdAt: now, infringement, payment: { status: 'not_found', source: 'easypark', method: 'manual', checkedAt: now, checkedBy: '4471' } });
    const issued = scan('issued', { createdAt: now, infringement: { ...infringement, status: 'issued' } });
    await putList(list);
    await saveScan(cancelled, obs);
    await saveScan(issued);
    const online = deps(async () => [{
      source: 'easypark', sourceRef: '7514', paidFrom: now - 900_000, paidTo: now + 600_000,
    }]);
    expect(await retryUncheckedLookups({ ...online, now: () => now + 24 * 3600_000 - 1 })).toBe(1);
    expect(await getScan(cancelled.id)).toMatchObject({ infringement, paymentConflict: true, paymentLookup: { state: 'paid' } });
    expect(await getScan(issued.id)).toMatchObject({ infringement: { status: 'issued' }, paymentLookup: { state: 'unchecked' } });
  });

  it('a late answer is written to the scan with its shutter time and rebuilds the timing (no payment → 702 basis)', async () => {
    await putList(list);
    await saveScan(scan('r1'), obs);
    let askedAt = 0;
    expect(await retryUncheckedLookups(deps(async () => { askedAt = (await getScan('r1'))!.meta.capturedAt; return []; }))).toBe(1);
    expect(askedAt).toBe(now - 600_000);
    const s = await getScan('r1');
    expect(s?.paymentLookup?.state).toBe('not_found');
    expect(s?.payment).toMatchObject({ status: 'not_found', method: 'lookup' });
    expect((await getObservation('retry-obs'))?.payment).toEqual({ status: 'not_found', checkedAt: expect.any(Number) });
    // Answered once: not retried again.
    expect(await retryUncheckedLookups(deps(async () => []))).toBe(0);
  });

  it('notifies the active result of a stored conflict with a previously recorded manual check', async () => {
    await putList(list);
    await saveScan(scan('r1', { payment: { status: 'not_found', source: 'easypark', method: 'manual', checkedAt: now, checkedBy: '4471' } }), obs);
    const seen: { record: ScanRecord; timing?: Observation }[] = [];
    const unsubscribe = onPaymentRetrySaved((record, timing) => seen.push({ record, timing }));
    try {
      expect(await retryUncheckedLookups(deps(async () => [{
        source: 'easypark', sourceRef: '7514', paidFrom: now - 900_000, paidTo: now + 600_000,
      }]))).toBe(1);
      expect((await getScan('r1'))?.paymentConflict).toBe(true);
      expect(seen).toHaveLength(1);
      expect(seen[0]?.record).toMatchObject({ id: 'r1', paymentConflict: true });
      expect(seen[0]?.timing?.payment).toBeUndefined();
    } finally {
      unsubscribe();
    }
  });
});
