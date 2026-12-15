import { describe, expect, it } from 'vitest';
import { allowanceEnd, deriveInternalVariant, effectivePayment, offenceChipText, offenceFor, paidBeyondAllowance, shortfallMinutes, timeOnDay } from '../src/lib/offence';
import { at, r2P, timed } from './fixtures';
import { newObservation } from '../src/lib/engine';

const t = (h: number, m = 0, s = 0) => at(2026, 11, 21, h, m, s);
// 2P from 08:20:05, no grace.
const base = { startedAt: t(8, 20, 5), limitMinutes: 120, graceMinutes: 0 };

describe('701 / 702 decision table (WF-S30, owner 25/11/2026: time first, then payment)', () => {
  it('timed, not paid: 701 after the allowance, nothing before', () => {
    expect(offenceFor(base, t(10, 0))).toBeNull();
    expect(offenceFor(base, t(10, 41, 7))).toMatchObject({ code: '701', basis: 'allowance_exceeded', timeFrom: t(8, 20, 5), offenceAt: t(8, 20, 5) + base.limitMinutes * 60_000 });
    expect(offenceFor(base, t(10, 41, 7))?.internalVariant).toBeUndefined();
  });

  it('nP Meter, paid session current, within allowance → no offence', () => {
    expect(offenceFor({ ...base, payment: { status: 'paid', paidTo: t(12, 15) } }, t(10, 0))).toBeNull();
  });

  it('allowance exceeded → 701 whatever the payment state (current, expired or never paid)', () => {
    for (const payment of [{ status: 'paid' as const, paidTo: t(12, 45) }, { status: 'paid' as const, paidTo: t(9, 0) }, { status: 'not_found' as const }, { status: 'not_found' as const, paidTo: t(8, 0) }]) {
      const offer = offenceFor({ ...base, payment }, t(10, 41, 7));
      expect(offer).toMatchObject({ code: '701', basis: 'allowance_exceeded', timeFrom: t(8, 20, 5) });
      expect(offer).not.toHaveProperty('secondary');
    }
  });

  it('within allowance, paid to + 5 min grace passed → 702, derived internal expired_session (702e); offence time = paid to', () => {
    const o = { ...base, limitMinutes: 300, payment: { status: 'paid' as const, paidTo: t(12, 15) } };
    expect(offenceFor(o, t(12, 19, 59))).toBeNull();
    expect(offenceFor(o, t(12, 20, 30))).toEqual({ code: '702', basis: 'paid_to_passed', timeFrom: t(12, 15), offenceAt: t(12, 15), reachedAt: t(12, 20), internalVariant: 'expired_session', variantSource: 'derived' });
  });

  it('within allowance, no payment found → 702 at the first scan, derived internal no_payment; later past the allowance → 701', () => {
    const o = { ...base, payment: { status: 'not_found' as const } };
    expect(offenceFor(o, t(8, 20, 5))).toMatchObject({ code: '702', basis: 'no_payment_found', timeFrom: t(8, 20, 5), internalVariant: 'no_payment', variantSource: 'derived' });
    expect(offenceFor(o, t(10, 41))).toMatchObject({ code: '701' });
  });

  it('paid session found at the first scan but already ended (OQ30-2): 702 at once, derived expired_session', () => {
    const o = { ...base, payment: { status: 'not_found' as const, paidTo: t(8, 0) } };
    expect(offenceFor(o, t(8, 20, 5))).toMatchObject({ code: '702', basis: 'no_payment_found', timeFrom: t(8, 20, 5), internalVariant: 'expired_session' });
  });

  it('disability permit displayed: never 702; 701 after twice the allowance', () => {
    const o = { ...base, limitMinutes: 240, concession: { kind: 'disability' as const, baseLimitMinutes: 120 }, payment: { status: 'not_found' as const } };
    expect(offenceFor(o, t(10, 41))).toBeNull();
    expect(offenceFor(o, t(12, 30))).toMatchObject({ code: '701' });
  });

  it('foreshore permit (payment waived): never 702', () => {
    expect(offenceFor({ ...base, paymentWaived: 'foreshore', payment: { status: 'not_found' } }, t(9, 0))).toBeNull();
    // Ticket displayed (dismissal reason, owner direction 30/11/2026): no 702 on this timing; 701 still applies.
    expect(offenceFor({ ...base, paymentWaived: 'ticket', payment: { status: 'not_found' } }, t(9, 0))).toBeNull();
  });

  it('the officer is only ever shown 702 — never 702e', () => {
    expect(offenceChipText({ code: '702', internalVariant: 'expired_session' })).toBe('702 · Paid session expired');
    expect(offenceChipText({ code: '702', internalVariant: 'no_payment' })).toBe('702 · No valid payment');
    expect(offenceChipText({ code: '701' })).toBe('701 · Parked longer than indicated');
    for (const v of ['no_payment', 'expired_session'] as const) expect(offenceChipText({ code: '702', internalVariant: v })).not.toMatch(/702e/i);
  });

  it('derives the variant and shortfall from the payment state', () => {
    expect(deriveInternalVariant(undefined)).toBe('no_payment');
    expect(deriveInternalVariant({ paidTo: t(9, 0) })).toBe('expired_session');
    expect(shortfallMinutes(t(9, 0), t(9, 41, 30))).toBe(41);
    expect(shortfallMinutes(undefined, t(9, 41))).toBeNull();
  });
});

describe('payment check as entered', () => {
  it('a paid to already past the scan counts as paid within the grace, else as not found', () => {
    expect(effectivePayment({ status: 'paid', paidTo: t(10, 38) }, t(10, 41))).toEqual({ status: 'paid', paidTo: t(10, 38) });
    expect(effectivePayment({ status: 'paid', paidTo: t(10, 30) }, t(10, 41))).toEqual({ status: 'not_found', paidTo: t(10, 30) });
    expect(effectivePayment({ status: 'not_found' }, t(10, 41))).toEqual({ status: 'not_found' });
  });

  it('reads HH:MM on the scan day', () => {
    expect(timeOnDay(t(10, 41), '12:15')).toBe(t(12, 15));
    expect(timeOnDay(t(10, 41), '25:00')).toBeNull();
    expect(timeOnDay(t(10, 41), 'noon')).toBeNull();
  });
});

describe('OQ30-1 (owner 29/11/2026): a paid to never extends the time allowance', () => {
  const t = (h: number, m = 0) => new Date(2026, 10, 21, h, m).getTime();
  const timing = { startedAt: t(9), limitMinutes: 120, graceMinutes: 0, payment: { status: 'paid' as const, paidTo: t(13) } };
  it('flags a paid to past the allowance end', () => {
    expect(allowanceEnd(timing)).toBe(t(11));
    expect(paidBeyondAllowance(timing, t(13))).toBe(true);
    expect(paidBeyondAllowance(timing, t(10, 30))).toBe(false);
  });
  it('feeding the meter past 2P is still 701 once the 2h are up; within them the newest paid to wins (no 702)', () => {
    expect(offenceFor(timing, t(11, 1))?.code).toBe('701');
    expect(offenceFor(timing, t(10, 59))).toBeNull();
  });
});

describe('council offence labels (OQ30-8)', () => {
  it('council label overrides the built-in one; blank or unknown codes fall back', async () => {
    const { offenceLabel, setCouncilOffenceLabels, OFFENCE_LABEL } = await import('../src/lib/offence');
    setCouncilOffenceLabels([{ code: '701', label: ' Overstay time limit ' }, { code: '702', label: '  ' }, { code: '999', label: 'x' }]);
    expect(offenceLabel('701')).toBe('Overstay time limit');
    expect(offenceLabel('702')).toBe(OFFENCE_LABEL['702']);
    setCouncilOffenceLabels([]);
    expect(offenceLabel('701')).toBe(OFFENCE_LABEL['701']);
  });
});

describe('review of 2026-12-07: a foreshore or ticket waiver accepted while the timing is held', () => {
  it.each(['foreshore', 'ticket'] as const)('%s: the timing started on Confirm carries the waiver, so no 702 is offered for missing payment', (waiver) => {
    const l = timed({ restrictions: [r2P()] });
    const t0 = at(2026, 12, 7, 10, 0);
    const instance = { restriction: l.restrictions[0]!, start: at(2026, 12, 7, 8, 0), end: at(2026, 12, 7, 18, 0) };
    const notFound = { status: 'not_found' as const, checkedAt: t0, source: 'easypark' as const };
    const started = newObservation({ id: 'h', list: l, plate: 'FS1', scanId: 's', at: t0, instance, paymentWaived: waiver });
    expect(started.paymentWaived).toBe(waiver);
    expect(offenceFor({ ...started, payment: notFound } as never, t0 + 60_000)).toBeNull();
    // Without the waiver the same timing is a 702.
    const plain = newObservation({ id: 'p', list: l, plate: 'FS1', scanId: 's', at: t0, instance });
    expect(offenceFor({ ...plain, payment: notFound } as never, t0 + 60_000)?.code).toBe('702');
  });
});

describe('702 offence time on the handset matches the notice (review, 15/12/2026)', () => {
  const t0 = Date.parse('2026-12-15T10:00:00+11:00');
  const timing = { startedAt: t0, limitMinutes: 120, graceMinutes: 0 };
  it('no payment found: when the check observed it, never before the first sighting', () => {
    expect(offenceFor({ ...timing, payment: { status: 'not_found', checkedAt: t0 + 7 * 60_000 } }, t0 + 8 * 60_000)?.offenceAt).toBe(t0 + 7 * 60_000);
    expect(offenceFor({ ...timing, payment: { status: 'not_found' } }, t0 + 8 * 60_000)?.offenceAt).toBe(t0 + 8 * 60_000);
  });
  it('a session that had expired before the first sighting: the first sighting', () => {
    expect(offenceFor({ ...timing, payment: { status: 'not_found', paidTo: t0 - 30 * 60_000 } }, t0 + 5 * 60_000)?.offenceAt).toBe(t0);
  });
});
