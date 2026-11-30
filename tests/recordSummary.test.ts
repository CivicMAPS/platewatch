import { describe, expect, it } from 'vitest';
import { canActOnSighting, describeOcr, recordedPaymentOffer, timingState } from '../src/lib/recordSummary';
import type { Observation, ScanRecord } from '../src/lib/types';

describe('describeOcr', () => {
  it('names the engine for ML Kit and patrol readings instead of "Manual entry" (field test 3QF90T)', () => {
    expect(describeOcr({ ocrEngine: 'patrol', ocrText: '3QF90T', ocrConfidence: null })).toBe('ML Kit patrol · “3QF90T”');
    expect(describeOcr({ ocrEngine: 'mlkit', ocrText: '1AB 2CD', ocrConfidence: null })).toBe('ML Kit · “1AB 2CD”');
  });
  it('keeps the Tesseract confidence', () => {
    expect(describeOcr({ ocrEngine: 'tesseract', ocrText: 'ABC123', ocrConfidence: 87 })).toBe('Tesseract 87% · “ABC123”');
  });
  it('labels older records with OCR text but no engine as OCR, not manual', () => {
    expect(describeOcr({ ocrText: '3QF90T', ocrConfidence: null })).toBe('OCR · “3QF90T”');
  });
  it('says manual entry only when nothing was read', () => {
    expect(describeOcr({ ocrEngine: null, ocrText: '', ocrConfidence: null })).toBe('Manual entry');
    expect(describeOcr({ ocrText: '', ocrConfidence: null })).toBe('Manual entry');
  });
});

describe('recorded payment offers', () => {
  const start = Date.parse('2026-11-30T05:00:00Z');
  const minute = 60_000;
  const timing = { status: 'active', startedAt: start, limitMinutes: 120, graceMinutes: 0,
    windowEndsAt: start + 360 * minute, firstScanId: 'first', lastScanId: 'latest' } as Observation;
  const capture = (id: string, offset: number, status: 'paid' | 'not_found', paidTo?: number): ScanRecord => ({
    id, outcome: id === 'first' ? 'recorded' : 'within_allowance',
    meta: { capturedAt: start + offset * minute }, payment: { status, paidTo },
  }) as ScanRecord;

  it('distinguishes no payment and an expired session while keeping both as 702', () => {
    const first = capture('first', 0, 'not_found');
    expect(recordedPaymentOffer(first, timing, [])).toMatchObject({ code: '702', internalVariant: 'no_payment' });
    const paid = capture('first', 0, 'paid', start + 60 * minute);
    const latest = capture('latest', 71, 'not_found');
    expect(recordedPaymentOffer(latest, timing, [paid])).toMatchObject({ code: '702', internalVariant: 'expired_session' });
    expect(recordedPaymentOffer(capture('latest', 64, 'paid', paid.payment?.paidTo), timing, [paid])).toBeNull();
    expect(recordedPaymentOffer(capture('latest', 120, 'not_found'), timing, [paid])).toBeNull();
  });

  it('withholds an offer after a dispute or dismissal, or for an expired restriction window', () => {
    const latest = capture('latest', 15, 'not_found');
    expect(recordedPaymentOffer({ ...latest, paymentConflict: true }, timing, [])).toBeNull();
    expect(recordedPaymentOffer({ ...latest, paymentAlertDismissedAt: start + 16 * minute }, timing, [])).toBeNull();
    expect(recordedPaymentOffer(latest, { ...timing, windowEndsAt: start + 10 * minute }, [])).toBeNull();
    expect(canActOnSighting(latest, timing, start + 20 * minute)).toBe(true);
    expect(canActOnSighting(latest, { ...timing, status: 'issued' }, start + 20 * minute)).toBe(false);
    expect(canActOnSighting(latest, timing, timing.windowEndsAt)).toBe(false);
    expect(canActOnSighting({ ...latest, id: 'first' }, timing, start + 20 * minute)).toBe(false);
  });
});

describe('timingState', () => {
  const start = Date.parse('2026-11-20T21:52:08Z'); // 08:52:08 Melbourne
  const obs = { status: 'active', startedAt: start, allowanceEndsAt: start + 3_600_000, graceMinutes: 0, limitMinutes: 60 } as Observation;

  it('is running inside the allowance', () => {
    expect(timingState(obs, start + 30 * 60_000)).toBe('running');
  });
  it('is overdue once allowance + grace has passed, while timing is still active (field test 13:22)', () => {
    expect(timingState(obs, start + 4.5 * 3_600_000)).toBe('overdue');
    expect(timingState({ ...obs, graceMinutes: 10 }, start + 65 * 60_000)).toBe('running');
  });
  it('reports closed observations as they are', () => {
    expect(timingState({ ...obs, status: 'expired' }, start + 4.5 * 3_600_000)).toBe('expired');
    expect(timingState({ ...obs, status: 'reset' }, start)).toBe('reset');
  });
});
