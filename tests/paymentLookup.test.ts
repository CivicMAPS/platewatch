import { describe, expect, it } from 'vitest';
import { approve, checksDisagree, classifySessions, lookupCheck, sessionApplies, ticketPhotoRequired, timingPaymentAfter, timingPaymentFromScans, withLookup, withManual, type LookupPlace, type PaymentSession } from '../src/lib/paymentLookup';
import { offenceFor } from '../src/lib/offence';
import type { PaymentCheck } from '../src/lib/types';

// Saturday 21/11/2026, Little Bourke St (com-20055) S side, EasyPark 7514 (WF-S30 rev B example data).
const t = (h: number, m = 0, s = 0) => new Date(2026, 10, 21, h, m, s).getTime();
const place: LookupPlace = { payment: { easyPark: ['7514'], payStay: [] }, segmentId: 'com-20055', side: 'south' };
const here = (from: number, to: number, extra: Partial<PaymentSession> = {}): PaymentSession => ({ source: 'easypark', sourceRef: '7514', segmentId: 'com-20055', side: 'S', paidFrom: from, paidTo: to, ...extra });

describe('automatic payment lookup (WF-S30 rev B)', () => {
  it('30a: a current session for this area is PAID', () => {
    const l = classifySessions([here(t(8, 18), t(12, 15))], t(8, 20, 5), place);
    expect(l.state).toBe('paid');
    expect(l.session).toMatchObject({ sourceRef: '7514', paidTo: t(12, 15) });
  });

  it('30e: an ended session (paid to + 5 min passed) is PAID SESSION EXPIRED with from / to; within grace still paid', () => {
    expect(classifySessions([here(t(8, 18), t(12, 15))], t(12, 20, 30), place).state).toBe('expired');
    expect(classifySessions([here(t(8, 18), t(12, 15))], t(12, 19), place).state).toBe('paid');
  });

  it('30c: nothing for the plate is NO PAYMENT FOUND; a session starting after the scan or on an earlier day is ignored', () => {
    expect(classifySessions([], t(9), place).state).toBe('not_found');
    expect(classifySessions([here(t(10), t(12))], t(9), place).state).toBe('not_found');
    const yesterday = new Date(2026, 10, 20, 20).getTime();
    expect(classifySessions([here(yesterday - 3600_000, yesterday)], t(9), place).state).toBe('not_found');
  });

  it('30i: a payment for another area, segment or side is NO VALID PAYMENT here and kept as the last valid payment', () => {
    const other = here(t(8), t(13), { sourceRef: '7520', segmentId: 'com-20056' });
    const l = classifySessions([other], t(9), place);
    expect(l.state).toBe('no_valid_here');
    expect(l.lastValidPayment).toMatchObject({ sourceRef: '7520', segmentId: 'com-20056' });
    expect(classifySessions([here(t(8), t(13), { side: 'N' })], t(9), place).state).toBe('no_valid_here');
    const chk = lookupCheck(l, place, '4471')!;
    expect(chk).toMatchObject({ status: 'not_found', method: 'lookup', source: 'easypark', sourceRef: '7514' });
    expect(chk.lastValidPayment?.sourceRef).toBe('7520');
  });

  it('matches by number or segment; a test session with neither still applies', () => {
    expect(sessionApplies({ source: 'easypark', sourceRef: '7514', paidFrom: 0, paidTo: 1 }, place)).toBe(true);
    expect(sessionApplies({ source: 'meter', sourceRef: '', segmentId: 'com-20055', paidFrom: 0, paidTo: 1 }, place)).toBe(true);
    expect(sessionApplies({ source: 'other', sourceRef: '', paidFrom: 0, paidTo: 1 }, place)).toBe(true);
    expect(sessionApplies({ source: 'easypark', sourceRef: '9999', paidFrom: 0, paidTo: 1 }, place)).toBe(false);
    // A number is matched within its provider: PayStay 7514 is not EasyPark 7514 (review finding).
    expect(sessionApplies({ source: 'paystay', sourceRef: '7514', paidFrom: 0, paidTo: 1 }, place)).toBe(false);
    // Another payment number on the same segment pays for another restriction (review finding).
    expect(sessionApplies({ source: 'easypark', sourceRef: '9999', segmentId: 'com-20055', paidFrom: 0, paidTo: 1 }, place)).toBe(false);
    // A side on the payment is checked even without a segment (review finding).
    expect(sessionApplies({ source: 'easypark', sourceRef: '7514', side: 'north', paidFrom: 0, paidTo: 1 }, place)).toBe(false);
    expect(sessionApplies({ source: 'easypark', sourceRef: '7514', side: 'S', paidFrom: 0, paidTo: 1 }, place)).toBe(true);
    expect(sessionApplies({ source: 'easypark', sourceRef: '7514', side: 'north', paidFrom: 0, paidTo: 1 }, { ...place, side: 'both' })).toBe(true);
  });

  it('the latest paid to wins (top-up found by the lookup)', () => {
    const l = classifySessions([here(t(8), t(10)), here(t(9, 50), t(12))], t(10, 30), place);
    expect(l).toMatchObject({ state: 'paid', session: { paidTo: t(12) } });
  });

  it('30b: unchecked gives no payment, so no 702 — only 701 once the allowance is exceeded', () => {
    const l = { state: 'unchecked' as const, reason: 'offline' as const, at: t(8, 21) };
    expect(lookupCheck(l, place, '4471')).toBeNull();
    const patch = withLookup({}, l, place, '4471');
    expect(patch.payment).toBeUndefined();
    const timing = { startedAt: t(8, 20, 5), limitMinutes: 120, graceMinutes: 0, payment: timingPaymentAfter(undefined, patch, t(8, 20, 5), true) };
    expect(offenceFor(timing, t(9))).toBeNull();
    expect(offenceFor(timing, t(10, 41))?.code).toBe('701');
  });

  it('first scan with nothing found → 702 at once; later scan with an expired session → 702 paid_to_passed', () => {
    const nf = withLookup({}, classifySessions([], t(8, 20), place), place, '4471');
    expect(offenceFor({ startedAt: t(8, 20), limitMinutes: 120, graceMinutes: 0, payment: timingPaymentAfter(undefined, nf, t(8, 20), true) }, t(8, 20))?.code).toBe('702');
    const first = timingPaymentAfter(undefined, withLookup({}, classifySessions([here(t(8, 18), t(12, 15))], t(10, 41), place), place, '4471'), t(10, 41), true);
    const second = withLookup({}, classifySessions([here(t(8, 18), t(12, 15))], t(12, 20, 30), place), place, '4471');
    const o = offenceFor({ startedAt: t(10, 41), limitMinutes: 120, graceMinutes: 0, payment: timingPaymentAfter(first, second, t(12, 20, 30), false) }, t(12, 20, 30));
    expect(o).toMatchObject({ code: '702', basis: 'paid_to_passed', timeFrom: t(12, 15), internalVariant: 'expired_session' });
  });

  it('a later scan finding nothing never erases a session found earlier', () => {
    const prev = { status: 'paid' as const, paidTo: t(12) };
    expect(timingPaymentAfter(prev, withLookup({}, classifySessions([], t(11), place), place, '4471'), t(11), false)).toEqual(prev);
  });

  describe('30j: manual check and lookup disagree', () => {
    const manual: PaymentCheck = { status: 'paid', source: 'easypark', sourceRef: '7514', paidFrom: t(8), paidTo: t(12), checkedAt: t(8, 25), checkedBy: '4471' };
    const lookup = classifySessions([], t(8, 20), place);

    it('needs approval; no 702 is offered from a first scan until then', () => {
      const s1 = withLookup({}, lookup, place, '4471');
      const s2 = { ...s1, ...withManual(s1, manual, place) };
      expect(s2.paymentConflict).toBe(true);
      expect(s2.payment?.method).toBe('lookup');
      expect(s2.paymentAlt?.method).toBe('manual');
      expect(timingPaymentAfter(undefined, s2, t(8, 20), true)).toBeUndefined();
      const ok = { ...s2, ...approve(s2, 'manual', '4471', t(8, 30)) };
      expect(ok).toMatchObject({ paymentConflict: false, payment: { method: 'manual', approved: { method: 'manual', by: '4471' } }, paymentAlt: { method: 'lookup' } });
      expect(timingPaymentAfter(undefined, ok, t(8, 20), true)).toEqual({ status: 'paid', paidTo: t(12) });
    });

    it('agreeing results need no approval; the officer’s check leads and the lookup stays beside it', () => {
      const s1 = withLookup({}, classifySessions([here(t(8), t(12, 0, 20))], t(8, 20), place), place, '4471');
      const s2 = withManual(s1, manual, place);
      expect(s2.paymentConflict).toBe(false);
      expect(s2.payment?.method).toBe('manual');
      expect(s2.paymentAlt?.method).toBe('lookup');
    });

    it('a late lookup after a manual check is compared the same way; an approved result is never replaced', () => {
      const m = withManual({}, manual, place);
      const late = withLookup(m, lookup, place, '4471');
      expect(late.paymentConflict).toBe(true);
      const ok = { ...m, ...late, ...approve({ ...m, ...late }, 'lookup', '4471', t(9)) };
      expect(withLookup(ok, classifySessions([here(t(8), t(13))], t(8, 20), place), place, '4471').payment?.approved?.method).toBe('lookup');
    });

    it('compares status and paid to to the minute', () => {
      expect(checksDisagree({ status: 'paid', paidTo: t(12) }, { status: 'paid', paidTo: t(12, 0, 40) })).toBe(false);
      expect(checksDisagree({ status: 'paid', paidTo: t(12) }, { status: 'paid', paidTo: t(12, 5) })).toBe(true);
      expect(checksDisagree({ status: 'not_found' }, { status: 'paid', paidTo: t(12) })).toBe(true);
    });
  });

  it('an approval rebuilds the timing from every scan, dropping the rejected result (review finding)', () => {
    const meta = (at: number) => ({ capturedAt: at });
    const s1 = { id: 's1', meta: meta(t(8)), ...withLookup({}, classifySessions([], t(8), place), place, '4471') };
    // Scan 2: the lookup found a session to 12:00 (merged), then the officer's check says none.
    const lk = withLookup({}, classifySessions([here(t(9), t(12))], t(10), place), place, '4471');
    const manual: PaymentCheck = { status: 'not_found', source: 'easypark', sourceRef: '7514', checkedAt: t(10, 5), checkedBy: '4471' };
    const s2 = { id: 's2', meta: meta(t(10)), ...lk, ...withManual(lk, manual, place) };
    expect(s2.paymentConflict).toBe(true);
    const ok = { ...s2, ...approve(s2, 'manual', '4471', t(10, 6)) };
    expect(timingPaymentFromScans([ok, s1], 's1')).toEqual({ status: 'not_found', checkedAt: expect.any(Number) });
    const timing = { startedAt: t(8), limitMinutes: 240, graceMinutes: 0, payment: timingPaymentFromScans([s1, ok], 's1') };
    expect(offenceFor(timing, t(10))?.code).toBe('702');
  });

  it('a top-up saved as the later scan\'s result survives a rebuild (review finding)', () => {
    const s1 = { id: 's1', meta: { capturedAt: t(8) }, ...withLookup({}, classifySessions([], t(8), place), place, '4471') };
    const lk = withLookup({}, classifySessions([here(t(9), t(11))], t(10), place), place, '4471');
    const topUp: PaymentCheck = { ...lk.payment!, method: 'manual', paidTo: t(12), history: [{ paidTo: t(11), checkedAt: t(10), checkedBy: '4471' }] };
    const s2 = { id: 's2', meta: { capturedAt: t(10) }, ...lk, payment: topUp, paymentAlt: lk.payment, paymentConflict: false };
    expect(timingPaymentFromScans([s1, s2], 's1')).toEqual({ status: 'paid', paidTo: t(12) });
  });
});

describe('OQ30-3 (owner 29/11/2026): expired dashboard ticket needs a photo', () => {
  it('only a paid ticket past paid to + grace requires the photo', () => {
    const base = { source: 'ticket' as const, status: 'paid' as const, paidTo: t(10) };
    expect(ticketPhotoRequired(base, t(10, 6))).toBe(true);
    expect(ticketPhotoRequired(base, t(10, 4))).toBe(false);
    expect(ticketPhotoRequired({ ...base, source: 'meter' }, t(11))).toBe(false);
    expect(ticketPhotoRequired({ ...base, status: 'not_found', paidTo: undefined }, t(11))).toBe(false);
  });
});
