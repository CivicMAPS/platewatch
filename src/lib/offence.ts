/**
 * Offences 701 / 702 offered by digital chalking (WF-S30). Pure: the officer decides; nothing is
 * issued from here (OQ9-6). Codes as published by the City of Melbourne:
 *   701 — Road Safety Road Rules 2017 r 205, parked for period longer than indicated
 *   702 — r 207, failed to pay / obey signed payment instructions (meter expired / no valid ticket)
 * Labels and penalties come from the council's offence table in EnforcementMAPS (OQ30-8); the
 * labels below are the defaults shown on the device. No dollar figure is shown on the device.
 *
 * Decision rule (owner, 25/11/2026) — **time first, then payment**:
 * 1. Elapsed time past the signed allowance (+ grace) → **701**, whatever the payment state (paid,
 *    expired or never paid). Payment is context only.
 * 2. Only within the allowance: no valid payment found → **702**; a paid session whose paid to
 *    (+ 5 min grace, OQ30-11) has passed → **702**.
 * 701 and 702 are never offered together. Timing always starts at the first scan, so a 702 at one
 * scan can be followed by a 701 at a later scan once the allowance is exceeded.
 *
 * 702e: City of Melbourne's internal analytics split of 702 ("paid session expired"). Legally, on
 * the notice and for the customer it **is 702**. The officer is never offered or shown a 702e
 * option: PlateWatch derives `internalVariant` from the payment check (`expired_session` when a
 * paid session was found and its paid to has passed; `no_payment` when none was found), locked,
 * recomputed whenever the plate or payment changes before issue. It travels in internal data only.
 *
 * Disability permit displayed (concession) → no payment required: 701 after 2 × allowance, never 702.
 */
import type { Observation, PaymentCheck, TimingPayment } from './types';

export const PAID_TO_GRACE_MINUTES = 5;

/**
 * 728 (owner 15/12/2026): parked in a permit zone without a valid permit (Road Safety Road Rules
 * 2017 r 185(1)). Offered on a permit-zone check with no permit counting here, once the officer has
 * checked the vehicle for a displayed permit. Issued under hand-off contract 1.2 only.
 */
export type OffenceCode = '701' | '702' | '728' | '621';
export type OffenceBasis = 'allowance_exceeded' | 'paid_to_passed' | 'no_payment_found' | 'no_valid_permit' | 'no_parking';

/**
 * No Parking (owner 27/12/2026; Road Safety Road Rules 2017 r 168): 621, hand-off contract 1.3. A
 * vehicle may stop for 2 minutes, or the time on the sign. The infringement can be prepared from
 * then, but neither it nor an official warning can be issued until councils' allowance has passed:
 * 5 minutes from the first sighting, or the sign's own time when that is longer.
 */
export const NO_PARKING_MINUTES = 2;
export const NO_PARKING_ISSUE_MINUTES = 5;
/** Internal 702 classification (702 / 702e). `unknown` only for infringements issued without a payment check. */
export type InternalVariant = 'no_payment' | 'expired_session' | 'unknown';

export const OFFENCE_LABEL: Record<OffenceCode, string> = {
  '701': 'Parked longer than indicated',
  '702': 'Failed to pay / obey payment instructions',
  '728': 'Parked in a permit zone without a valid permit',
  '621': 'Stopped contrary to a no parking sign',
};

export const isOffenceCode = (v: unknown): v is OffenceCode => v === '701' || v === '702' || v === '728' || v === '621';

/**
 * OQ30-8 (owner 29/11/2026): offence labels come from the council's offence table in EnforcementMAPS
 * (or the field-test backend); the built-in labels above are the fallback. No dollar figure is shown.
 */
let councilLabels: Partial<Record<OffenceCode, string>> = {};
export function setCouncilOffenceLabels(rows: readonly { code: string; label: string }[]): void {
  const next: Partial<Record<OffenceCode, string>> = {};
  for (const r of rows) if (isOffenceCode(r.code) && typeof r.label === 'string' && r.label.trim()) next[r.code] = r.label.trim().slice(0, 120);
  councilLabels = next;
}
export const offenceLabel = (code: OffenceCode): string => councilLabels[code] ?? OFFENCE_LABEL[code];

/** What the officer sees on the offence chip: the code and a plain description, never "702e". */
export function offenceChipText(o: Pick<OffenceOffer, 'code' | 'internalVariant'>): string {
  if (o.code === '701') return `701 · ${offenceLabel('701')}`;
  if (o.code === '728' || o.code === '621') return `${o.code} · ${offenceLabel(o.code)}`;
  return o.internalVariant === 'expired_session' ? '702 · Paid session expired' : '702 · No valid payment';
}

export interface OffenceOffer {
  code: OffenceCode;
  basis: OffenceBasis;
  /**
   * Epoch ms: the hand-off's basis time (contract 1.0/1.1 `times.timeFrom`): the first sighting, or
   * the paid to for a paid session that ran out. Not the notice's time from: see `noticeTimesFor`.
   */
  timeFrom: number;
  /**
   * Epoch ms: the offence time (owner, 15/12/2026). 701: the minute the time allowance expired
   * (first sighting + limit, without grace). 702: the minute the paid session expired, or the
   * minute non-payment was observed. Never before the first sighting.
   */
  offenceAt: number;
  /** When the offence became available (after any grace). */
  reachedAt: number;
  /** 621 only: epoch ms before which neither the infringement nor an official warning can be issued. */
  issueFrom?: number;
  /** 702 only: derived internal classification (702 vs 702e). Never chosen by the officer. */
  internalVariant?: Exclude<InternalVariant, 'unknown'>;
  variantSource?: 'derived';
}

type Timing = Pick<Observation, 'startedAt' | 'limitMinutes' | 'graceMinutes' | 'concession' | 'payment' | 'paymentWaived' | 'paymentOnly' | 'redSign'>;

/** Derived internal 702 classification from the payment state carried on the timing. */
export function deriveInternalVariant(payment: Pick<NonNullable<Observation['payment']>, 'paidTo'> | undefined): Exclude<InternalVariant, 'unknown'> {
  return payment?.paidTo !== undefined ? 'expired_session' : 'no_payment';
}

type Allowance = Pick<Observation, 'startedAt' | 'limitMinutes' | 'graceMinutes' | 'redSign'>;

/**
 * When a timing is over: the signed time allowance (+ grace). A No Parking timing is over at the
 * time allowed to stop; its grace only holds back issuing (`issueOpensAt`).
 */
export const allowanceEnd = (o: Allowance): number => o.startedAt + (o.limitMinutes + (o.redSign ? 0 : o.graceMinutes)) * 60_000;

/** No Parking: when the infringement or an official warning can be issued. Undefined for any other timing. */
export const issueOpensAt = (o: Allowance): number | undefined =>
  o.redSign ? o.startedAt + (o.limitMinutes + o.graceMinutes) * 60_000 : undefined;

/** Milliseconds until an offer can be issued: 0 when it can be now. */
export const issueLockedMs = (o: Pick<OffenceOffer, 'issueFrom'> | null | undefined, now: number): number => Math.max(0, (o?.issueFrom ?? 0) - now);

/**
 * Owner rule OQ30-1 (29/11/2026): a newer paid to only counts within the time allowance. Paying (or
 * feeding the meter) past it does not extend the time: once the allowance is exceeded it is 701.
 * True when a paid to runs past the allowance end, so screens can say the time limit still applies.
 */
export const paidBeyondAllowance = (o: Allowance, paidTo: number | undefined): boolean =>
  paidTo !== undefined && paidTo > allowanceEnd(o);

/** The offence the scan at `at` supports for a timing, or null. Time first, then payment. */
export function offenceFor(o: Timing, at: number): OffenceOffer | null {
  const allowanceAt = allowanceEnd(o);
  // No Parking is its own offence: never 701 or 702.
  if (o.redSign) return at >= allowanceAt ? { code: '621', basis: 'no_parking', timeFrom: o.startedAt, offenceAt: allowanceAt, reachedAt: allowanceAt, issueFrom: issueOpensAt(o)! } : null;
  if (!o.paymentOnly && at >= allowanceAt) return { code: '701', basis: 'allowance_exceeded', timeFrom: o.startedAt, offenceAt: o.startedAt + o.limitMinutes * 60_000, reachedAt: allowanceAt };
  // Disability permit (2 × allowance) or FS permit in a foreshore space: no payment required.
  if (o.concession || o.paymentWaived || !o.payment) return null;
  const variant = deriveInternalVariant(o.payment);
  if (o.payment.status === 'not_found') {
    // Offence time, as the hand-off and notice derive it: a session that had already expired, its
    // paid to (never before the first sighting); otherwise when non-payment was observed (the check).
    const offenceAt = Math.max(o.startedAt, o.payment.paidTo ?? o.payment.checkedAt ?? at);
    return { code: '702', basis: 'no_payment_found', timeFrom: o.startedAt, offenceAt, reachedAt: o.startedAt, internalVariant: variant, variantSource: 'derived' };
  }
  if (o.payment.paidTo !== undefined) {
    const graceEnds = o.payment.paidTo + PAID_TO_GRACE_MINUTES * 60_000;
    if (at >= graceEnds) return { code: '702', basis: 'paid_to_passed', timeFrom: o.payment.paidTo, offenceAt: Math.max(o.startedAt, o.payment.paidTo), reachedAt: graceEnds, internalVariant: 'expired_session', variantSource: 'derived' };
  }
  return null;
}

/**
 * 728 at a permit-zone check (owner 15/12/2026): no permit counting here, the vehicle checked. The
 * offence is at the scan: time from and time to are both the scan time. No timing, no payment.
 */
export function permitZoneOffer(scanAt: number): OffenceOffer {
  return { code: '728', basis: 'no_valid_permit', timeFrom: scanAt, offenceAt: scanAt, reachedAt: scanAt };
}

/** Shortfall for 702e analytics: scan time − paid to, in whole minutes (null without a paid to). */
export function shortfallMinutes(paidTo: number | undefined, scanAt: number): number | null {
  return paidTo === undefined ? null : Math.max(0, Math.floor((scanAt - paidTo) / 60_000));
}

/**
 * A payment check as entered at the first scan (OQ30-2, proposed): a paid session whose paid to is
 * already past the scan time counts as paid within the 5-minute grace; beyond it, as no valid
 * payment (702 at the first scan). The expired paid to is kept, so the derived internal
 * classification is `expired_session` (702e) — a valid session existed (handoff 25/11/2026).
 */
export function effectivePayment(check: Pick<PaymentCheck, 'status' | 'paidTo'> & { checkedAt?: number }, scanAt: number): TimingPayment {
  if (check.status === 'not_found') return { status: 'not_found', ...(check.checkedAt !== undefined ? { checkedAt: check.checkedAt } : {}) };
  if (check.paidTo !== undefined && scanAt >= check.paidTo + PAID_TO_GRACE_MINUTES * 60_000) return { status: 'not_found', paidTo: check.paidTo };
  return { status: 'paid', paidTo: check.paidTo };
}

/** Local epoch ms for "HH:MM" on the day of `ref`. */
export function timeOnDay(ref: number, hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const d = new Date(ref);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return Number(m[1]) < 24 && Number(m[2]) < 60 ? d.getTime() : null;
}
