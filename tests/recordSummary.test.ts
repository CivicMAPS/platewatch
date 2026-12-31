import { describe, expect, it } from 'vitest';
import { canActOnPermitSighting, canActOnSighting, describeOcr, hasRecordedPaymentEvidence, permitSightingEndsAt, recordedOffer, recordedPaymentOffer, timingState } from '../src/lib/recordSummary';
import { issueLockedMs } from '../src/lib/offence';
import type { Observation, PaymentCheck, PermitZoneList, PlateList, ScanRecord, TimedList } from '../src/lib/types';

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

  it('requires a photo for the expired physical ticket that supports the offer', () => {
    const ticket = { source: 'ticket', status: 'paid', paidTo: start + 60 * minute, checkedAt: start, checkedBy: '4471' } satisfies PaymentCheck;
    const first = { ...capture('first', 0, 'paid'), payment: ticket };
    const latest = { ...capture('latest', 71, 'not_found'), image: new Blob(['sighting']) };
    const expiredTicket = recordedPaymentOffer(latest, timing, [first]);
    expect(expiredTicket?.paymentEvidence).toEqual({ scanId: 'first', check: ticket });
    expect(hasRecordedPaymentEvidence(latest, expiredTicket!)).toBe(false);

    const ticketPhoto = { image: new Blob(['ticket']), sha256: 'abc', capturedAt: start };
    const photographed = recordedPaymentOffer(latest, timing, [{ ...first, payment: { ...ticket, ticketPhoto } }]);
    expect(hasRecordedPaymentEvidence(latest, photographed!)).toBe(true);

    const electronic = { ...latest, payment: { ...ticket, source: 'easypark' as const } };
    const expiredElectronic = recordedPaymentOffer(electronic, timing, [first]);
    expect(expiredElectronic?.paymentEvidence).toEqual({ scanId: 'latest', check: electronic.payment });
    expect(hasRecordedPaymentEvidence(electronic, expiredElectronic!)).toBe(true);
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

describe('a recorded overstay (owner 29/12/2026: the 701 is not lost when the alert screen is left)', () => {
  const start = Date.parse('2026-11-30T01:00:00Z');
  const minute = 60_000;
  const timing = { status: 'active', startedAt: start, limitMinutes: 60, graceMinutes: 5,
    windowEndsAt: start + 360 * minute, firstScanId: 'first', lastScanId: 'second' } as Observation;
  const second = { id: 'second', outcome: 'overstay', meta: { capturedAt: start + 70 * minute }, image: new Blob(['photo']) } as ScanRecord;

  it('offers the 701 the second scan supports, however late the record is opened', () => {
    const offer = recordedOffer(second, timing, []);
    expect(offer).toMatchObject({ code: '701', basis: 'allowance_exceeded', timeFrom: start, offenceAt: start + 60 * minute });
    expect(hasRecordedPaymentEvidence(second, offer!)).toBe(true);
    expect(canActOnSighting(second, timing, start + 300 * minute)).toBe(true);
  });

  it('is a 701 whatever the payment on the scan says: time first', () => {
    expect(recordedOffer({ ...second, payment: { status: 'not_found' } as PaymentCheck }, timing, [])?.code).toBe('701');
    expect(recordedOffer({ ...second, payment: { status: 'paid', paidTo: start + 200 * minute } as PaymentCheck }, timing, [])?.code).toBe('701');
  });

  it('is not offered from a scan that found no overstay, only because time has passed since', () => {
    expect(recordedOffer({ ...second, outcome: 'within_allowance', meta: { ...second.meta, capturedAt: start + 30 * minute } }, timing, [])).toBeNull();
    expect(recordedOffer({ ...second, outcome: 'recorded', meta: { ...second.meta, capturedAt: start } }, timing, [])).toBeNull();
  });

  it('is not offered after a dismissal, while payment results disagree, or once a concession covers the time', () => {
    expect(recordedOffer({ ...second, alertDismissal: { reason: 'permit_displayed', at: start + 71 * minute } }, timing, [])).toBeNull();
    // As on the scan screen: over even the doubled allowance of a disability permit, the overstay stands.
    expect(recordedOffer({ ...second, alertDismissal: { reason: 'disability_permit', at: start + 71 * minute } }, timing, [])?.code).toBe('701');
    expect(recordedOffer({ ...second, paymentConflict: true }, timing, [])).toBeNull();
    expect(recordedOffer(second, { ...timing, limitMinutes: 120 }, [])).toBeNull();
    expect(recordedOffer(second, { ...timing, windowEndsAt: start + 65 * minute }, [])).toBeNull();
  });

  it('cannot be acted on once issued, closed, over or replaced by a later sighting', () => {
    const now = start + 80 * minute;
    expect(canActOnSighting({ ...second, infringement: { status: 'issued' } } as ScanRecord, timing, now)).toBe(false);
    expect(canActOnSighting(second, { ...timing, status: 'reset' }, now)).toBe(false);
    expect(canActOnSighting(second, timing, timing.windowEndsAt)).toBe(false);
    expect(canActOnSighting(second, { ...timing, lastScanId: 'third' }, now)).toBe(false);
  });

  it('needs a photo of the vehicle', () => {
    const typed = { ...second, image: new Blob([]) };
    expect(hasRecordedPaymentEvidence(typed, recordedOffer(typed, timing, [])!)).toBe(false);
  });

  it('offers No Parking (621) too, still held until 5 minutes from the first sighting (owner 31/12/2026)', () => {
    const noParking = { ...timing, redSign: 'no_parking', limitMinutes: 2, graceMinutes: 3 } as Observation;
    const scan = { ...second, meta: { ...second.meta, capturedAt: start + 3 * minute } };
    const offer = recordedOffer(scan, noParking, [])!;
    expect(offer).toMatchObject({ code: '621', basis: 'no_parking', issueFrom: start + 5 * minute });
    expect(issueLockedMs(offer, start + 4 * minute)).toBe(minute);
    expect(issueLockedMs(offer, start + 5 * minute)).toBe(0);
    expect(recordedOffer({ ...scan, alertDismissal: { reason: 'warning', at: start + 6 * minute } }, noParking, [])).toBeNull();
    expect(recordedOffer({ ...scan, meta: { ...scan.meta, capturedAt: start + minute } }, noParking, [])).toBeNull();
  });
});

describe('a recorded permit-zone flag (owner 31/12/2026: the 728 is not lost when the alert screen is left)', () => {
  // Monday 30 November 2026, local time.
  const at = (h: number, m = 0) => new Date(2026, 10, 30, h, m).getTime();
  const midnight = new Date(2026, 11, 1).getTime();
  const everyDay = [0, 1, 2, 3, 4, 5, 6];
  const segment = { street: 'Smith Street', fromStreet: 'A St', toStreet: 'B St', side: 'north' };
  const seen = (h: number, schedule?: PermitZoneList['schedule']) => ({
    id: 'pz', key: 'QXS987', plate: 'QXS987', listId: 'zone', observationId: null, outcome: 'permit_unconfirmed', createdAt: at(h),
    meta: { capturedAt: at(h), permitZone: { councilCode: 'com', rpa: '7', segment, ...(schedule ? { schedule } : {}) } },
  }) as unknown as ScanRecord;

  it('ends with the permit hours the scan was taken in, and never after that day', () => {
    const hours = [{ days: everyDay, allDay: false, startTime: '08:00', endTime: '18:00' }] as NonNullable<PermitZoneList['schedule']>;
    expect(permitSightingEndsAt(seen(10, hours))).toBe(at(18));
    expect(permitSightingEndsAt(seen(10))).toBe(midnight);
    expect(permitSightingEndsAt(seen(10, [{ days: everyDay, allDay: true, startTime: '', endTime: '' }] as NonNullable<PermitZoneList['schedule']>))).toBe(midnight);
  });

  it('on a timed kerb, ends when its permit hours do or its next time limit starts', () => {
    const kerb = {
      type: 'timed', id: 'zone', segment,
      restrictions: [{ id: 'r', code: '2P', days: everyDay, allDay: false, startTime: '14:00', endTime: '17:00', limitMinutes: 120, graceMinutes: 0, description: '' }],
      untimedControls: [{ control: 'permit_zone', label: 'PZ', extent: 'whole', days: everyDay, allDay: false, startTime: '08:00', endTime: '20:00' }],
    } as unknown as TimedList;
    expect(permitSightingEndsAt(seen(10), kerb)).toBe(at(14));
    expect(permitSightingEndsAt(seen(18), kerb)).toBe(at(20));
    // Another list's signs say nothing about this scan.
    expect(permitSightingEndsAt(seen(10), { ...kerb, id: 'other' } as PlateList)).toBe(midnight);
  });

  it('can be acted on until then, from the latest sighting of the plate only', () => {
    const scan = seen(10);
    expect(canActOnPermitSighting(scan, [scan], null, at(23))).toBe(true);
    expect(canActOnPermitSighting(scan, [scan], null, midnight)).toBe(false);
    const later = { ...seen(11), id: 'later' };
    expect(canActOnPermitSighting(scan, [scan, later], null, at(12))).toBe(false);
    expect(canActOnPermitSighting(later, [scan, later], null, at(12))).toBe(true);
    expect(canActOnPermitSighting(scan, [scan, { ...later, key: 'OTHER1' }], null, at(12))).toBe(true);
  });

  it('is closed by a dismissal, a warning, an issued notice or a permit found since', () => {
    const scan = seen(10);
    const open = (patch: Partial<ScanRecord>) => canActOnPermitSighting({ ...scan, ...patch }, [scan], null, at(11));
    expect(open({ alertDismissal: { reason: 'visitor_permit', at: at(10, 5) } })).toBe(false);
    expect(open({ infringement: { status: 'issued' } as ScanRecord['infringement'] })).toBe(false);
    expect(open({ infringement: { status: 'cancelled' } as ScanRecord['infringement'] })).toBe(true);
    expect(open({ outcome: 'permit_valid' })).toBe(false);
    expect(open({ meta: { ...scan.meta, permitZone: undefined } })).toBe(false);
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
