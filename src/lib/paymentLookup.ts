/**
 * Automatic payment lookup (WF-S30 rev B, owner direction 29/11/2026). Pure: the provider call is
 * made by the caller (`backend.paymentSessions`); this module turns what the provider returned into
 * the result shown on the scan card and the payment that drives 701 / 702.
 *
 * - Runs on every scan in a paid space (first and later scans).
 * - The provider returns the vehicle's payments for the 24 hours before the scan, each with its
 *   parking area and, where known, the road segment and side it is linked to (OQ30-11).
 * - A payment for another area, segment or side is **no valid payment here** (702 within the
 *   allowance); the latest such payment is kept as evidence (30i).
 * - No authoritative answer (offline, provider down, no provider set up) = `unchecked`: the card
 *   says PAYMENT API OFFLINE, no 702 is offered and Next scan stays enabled (OQ30-9, OQ30-14).
 * - A manual check that disagrees with the lookup for the same scan needs the officer to approve
 *   one result before a 702 or an infringement (30j, OQ30-13 / OQ30-15).
 */
import { effectivePayment, PAID_TO_GRACE_MINUTES } from './offence';
import type { Observation, PaymentAreas, PaymentCheck, PaymentElsewhere, PaymentLookup, PaymentSource, PaymentSession, CaptureMeta, TimingPayment } from './types';

export type { PaymentSession } from './types';

/** Where the vehicle was scanned: the payment numbers of the restriction in force, the segment and side. */
export interface LookupPlace {
  payment?: PaymentAreas;
  segmentId?: string;
  side?: string;
}

const GRACE_MS = PAID_TO_GRACE_MINUTES * 60_000;

/** Every number that pays for this space: EasyPark areas, PayStay zones, meters, parking area. */
export function paymentRefs(p?: PaymentAreas): string[] {
  if (!p) return [];
  return [...new Set([...(p.easyPark ?? []), ...(p.payStay ?? []).map((z) => z.zone), ...(p.meters ?? []).map((m) => m.id), ...(p.parkingArea ? [p.parkingArea] : [])].map((x) => x.trim()).filter(Boolean))];
}

/**
 * The numbers a payment from `source` can name here: EasyPark → EasyPark areas and the parking area
 * (paid in EasyPark by parking area number); PayStay → PayStay zones; meter → meter IDs and the parking
 * area. Ticket / other carry no provider namespace, so any of the space's numbers.
 */
export function refsForSource(source: PaymentSource, p?: PaymentAreas): string[] {
  if (!p) return [];
  const area = p.parkingArea ? [p.parkingArea] : [];
  const pick =
    source === 'easypark' ? [...(p.easyPark ?? []), ...area]
    : source === 'paystay' ? (p.payStay ?? []).map((z) => z.zone)
    : source === 'meter' ? [...(p.meters ?? []).map((m) => m.id), ...area]
    : paymentRefs(p);
  return [...new Set(pick.map((x) => x.trim()).filter(Boolean))];
}

/** The source to record when nothing was found: the kind of the first number checked. */
export function primarySource(p?: PaymentAreas): { source: PaymentSource; sourceRef?: string } {
  if (p?.easyPark?.[0]) return { source: 'easypark', sourceRef: p.easyPark[0] };
  if (p?.payStay?.[0]?.zone) return { source: 'paystay', sourceRef: p.payStay[0].zone };
  if (p?.meters?.[0]?.id) return { source: 'meter', sourceRef: p.meters[0].id };
  return { source: 'other', ...(p?.parkingArea ? { sourceRef: p.parkingArea } : {}) };
}

/** "north" / "N" / "North side" all compare as the same side; unknown sides never conflict. */
const sideKey = (s?: string | null): string => {
  const t = (s ?? '').trim().toLowerCase();
  if (!t || t === 'both') return '';
  if (['odd', 'even', 'centre'].includes(t)) return t;
  return t[0]!;
};

/** True when the session pays for the place the vehicle was scanned. */
export function sessionApplies(s: PaymentSession, place: LookupPlace): boolean {
  if (s.parkingAreaId && s.parkingAreaId !== place.payment?.parkingArea) return false;
  const ref = s.sourceRef.trim();
  const seg = s.segmentId?.trim();
  if (seg && place.segmentId && seg !== place.segmentId) return false;
  const a = sideKey(s.side);
  const b = sideKey(place.side);
  // A known side that differs is another side of the street, with or without a segment on the payment.
  if (a && b && a !== b) return false;
  // An explicit number decides: another number on the same segment pays for another restriction (paymentFor).
  if (ref) return refsForSource(s.source, place.payment).includes(ref);
  // No number on the payment: only its segment can place it; with neither it is not placed at all
  // (a test session entered without a number), which the test provider treats as paying anywhere.
  return seg ? seg === place.segmentId : true;
}

const toElsewhere = (s: PaymentSession): PaymentElsewhere => ({
  source: s.source,
  sourceRef: s.sourceRef,
  ...(s.segmentId ? { segmentId: s.segmentId } : {}),
  ...(s.side ? { side: s.side } : {}),
  paidFrom: s.paidFrom,
  paidTo: s.paidTo,
});

/**
 * The lookup result for a scan at `at`. Sessions that start after the scan or end before the scan's
 * local day are ignored (an earlier day's session says nothing about today).
 */
export function classifySessions(sessions: readonly PaymentSession[], at: number, place: LookupPlace, answeredAt = at): PaymentLookup {
  const dayStart = new Date(at).setHours(0, 0, 0, 0);
  const relevant = sessions.filter((s) => s.paidFrom <= at && s.paidTo >= dayStart && s.paidTo > s.paidFrom);
  const here = relevant.filter((s) => sessionApplies(s, place));
  const elsewhere = relevant.filter((s) => !here.includes(s));
  const session = (s: PaymentSession) => ({ source: s.source, sourceRef: s.sourceRef, paidFrom: s.paidFrom, paidTo: s.paidTo });
  if (here.length) {
    // The session with the latest paid to: a top-up or a second session replaces an earlier one.
    const best = here.reduce((a, b) => (b.paidTo > a.paidTo ? b : a));
    return { state: at < best.paidTo + GRACE_MS ? 'paid' : 'expired', at: answeredAt, sessions: [...sessions], session: session(best) };
  }
  if (elsewhere.length) {
    const last = elsewhere.reduce((a, b) => (b.paidTo > a.paidTo ? b : a));
    return { state: 'no_valid_here', at: answeredAt, sessions: [...sessions], lastValidPayment: toElsewhere(last) };
  }
  return { state: 'not_found', at: answeredAt, sessions: [...sessions] };
}

/** Why no lookup result: distinct states (project instructions), never shown to the officer. */
export function uncheckedReason(opts: { configured: boolean; online: boolean }): NonNullable<PaymentLookup['reason']> {
  if (!opts.configured) return 'not_configured';
  return opts.online ? 'provider_unavailable' : 'offline';
}

/** True when the lookup answered (anything but `unchecked`). */
export const isAuthoritative = (l?: PaymentLookup): l is PaymentLookup & { state: Exclude<PaymentLookup['state'], 'unchecked'> } => !!l && l.state !== 'unchecked';

/** The payment check a lookup result stands for; null when the lookup gave no answer. */
export function lookupCheck(l: PaymentLookup | undefined, place: LookupPlace, officer: string): PaymentCheck | null {
  if (!isAuthoritative(l)) return null;
  if (l.session) {
    return { status: 'paid', method: 'lookup', source: l.session.source, ...(l.session.sourceRef ? { sourceRef: l.session.sourceRef } : {}), paidFrom: l.session.paidFrom, paidTo: l.session.paidTo, checkedAt: l.at, checkedBy: officer };
  }
  return { status: 'not_found', method: 'lookup', ...primarySource(place.payment), checkedAt: l.at, checkedBy: officer, ...(l.lastValidPayment ? { lastValidPayment: l.lastValidPayment } : {}) };
}

/**
 * Do two results for the same scan disagree (paid vs not paid, or a different paid to)? Manual
 * times are entered to the minute, so paid-to values within a minute of each other agree.
 */
export function checksDisagree(a: Pick<PaymentCheck, 'status' | 'paidTo'>, b: Pick<PaymentCheck, 'status' | 'paidTo'>): boolean {
  if (a.status !== b.status) return true;
  if (a.status === 'paid') return Math.abs((a.paidTo ?? 0) - (b.paidTo ?? 0)) >= 60_000;
  return false;
}

/** The payment carried on the timing from a result, for `offenceFor` (time first, then payment). */
export function timingPayment(check: Pick<PaymentCheck, 'status' | 'paidTo'> & { checkedAt?: number }): TimingPayment {
  return check.status === 'paid' ? { status: 'paid', ...(check.paidTo !== undefined ? { paidTo: check.paidTo } : {}) } : { status: 'not_found', ...(check.checkedAt !== undefined ? { checkedAt: check.checkedAt } : {}) };
}

/**
 * The timing's payment after a later scan's result: a later paid to (top-up) replaces it; a result
 * with nothing found never erases a session an earlier scan found (the history stays on the records).
 */
export function mergeTimingPayment(prev: TimingPayment | undefined, next: TimingPayment): TimingPayment {
  if (!prev) return next;
  if (next.status === 'paid') return prev.status === 'paid' && (prev.paidTo ?? 0) >= (next.paidTo ?? 0) ? prev : next;
  // Nothing found again: keep the latest check time, the one an infringement from this scan carries.
  if (prev.status === 'not_found' && prev.paidTo === undefined && next.checkedAt !== undefined) return next;
  return prev;
}

type PaymentFields = { payment?: PaymentCheck; paymentAlt?: PaymentCheck; paymentConflict?: boolean; paymentLookup?: PaymentLookup };
type PaymentPatch = Required<Pick<PaymentFields, 'paymentConflict'>> & Pick<PaymentFields, 'payment' | 'paymentAlt'>;

/**
 * Put both results for one scan in place. While they disagree, the lookup's is `payment`, the
 * officer's is `paymentAlt` and `paymentConflict` is set (30j); once approved, the chosen one is
 * `payment` and the other stays as `paymentAlt` (history). Agreeing results: the officer's leads.
 */
function combine(lookup: PaymentCheck | null, manual: PaymentCheck | null): PaymentPatch {
  if (lookup && manual) return checksDisagree(lookup, manual) ? { payment: lookup, paymentAlt: manual, paymentConflict: true } : { payment: manual, paymentAlt: lookup, paymentConflict: false };
  return { payment: (manual ?? lookup) ?? undefined, paymentAlt: undefined, paymentConflict: false };
}

const manualOf = (s: PaymentFields): PaymentCheck | null => [s.payment, s.paymentAlt].find((p): p is PaymentCheck => !!p && p.method !== 'lookup') ?? null;

/** A lookup result arrived for a scan (first lookup, or a late one). */
export function withLookup(scan: PaymentFields, lookup: PaymentLookup, place: LookupPlace, officer: string): PaymentPatch & { paymentLookup: PaymentLookup } {
  if (scan.payment?.approved) return { paymentLookup: lookup, payment: scan.payment, paymentAlt: scan.paymentAlt, paymentConflict: false };
  return { paymentLookup: lookup, ...combine(lookupCheck(lookup, place, officer), manualOf(scan)) };
}

/** The officer saved a manual check for a scan (30g). */
export function withManual(scan: PaymentFields, manual: PaymentCheck, place: LookupPlace): PaymentPatch {
  const lookup = lookupCheck(scan.paymentLookup, place, manual.checkedBy);
  return combine(lookup, { ...manual, method: 'manual' });
}

/** 30j.4: the officer approves one of two disagreeing results; the other stays on the record. */
export function approve(scan: PaymentFields, method: 'lookup' | 'manual', by: string, at: number): PaymentPatch {
  const both = [scan.payment, scan.paymentAlt].filter((p): p is PaymentCheck => !!p);
  const chosen = both.find((p) => (p.method ?? 'manual') === method);
  if (!chosen) throw new Error('That result is not on this scan.');
  return { payment: { ...chosen, approved: { method, by, at } }, paymentAlt: both.find((p) => p !== chosen), paymentConflict: false };
}

/**
 * The timing's payment after a scan's result. First scan: as checked (an already-expired session
 * counts as no valid payment, OQ30-2). Later scans: `mergeTimingPayment`. While two results
 * disagree (30j) a first scan carries none, so no 702 is offered until the officer approves one.
 */
export function timingPaymentAfter(
  prev: TimingPayment | undefined,
  scan: Pick<PaymentFields, 'payment' | 'paymentConflict'>,
  at: number,
  first: boolean,
): TimingPayment | undefined {
  if (scan.paymentConflict) return first ? undefined : prev;
  if (!scan.payment) return prev;
  return first ? effectivePayment(scan.payment, at) : mergeTimingPayment(prev, timingPayment(scan.payment));
}

type PaymentSighting = Pick<PaymentFields, 'payment' | 'paymentConflict'> & { id: string; meta: { capturedAt: number } };

/**
 * The timing's payment rebuilt from every scan of the timing, oldest first (`timingPaymentAfter` on
 * each). Used when a scan's result changes after it was merged (an approval or a new conflict), so a
 * rejected result never lingers on the timing.
 */
export function timingPaymentFromScans(scans: readonly PaymentSighting[], firstScanId: string): Observation['payment'] {
  let payment: Observation['payment'];
  for (const scan of [...scans].sort((a, b) => a.meta.capturedAt - b.meta.capturedAt)) {
    payment = timingPaymentAfter(payment, scan, scan.meta.capturedAt, scan.id === firstScanId);
  }
  return payment;
}

export type PaymentEvidence = { scanId: string; check: PaymentCheck };

/** Find the check that documents the paid-to time, preferring the current sighting. */
export function expiredSessionEvidence(scan: PaymentSighting, sightings: readonly PaymentSighting[], paidTo: number | undefined): PaymentEvidence | undefined {
  if (paidTo === undefined) return;
  const earlier = sightings.filter((s) => s.id !== scan.id && s.meta.capturedAt <= scan.meta.capturedAt)
    .sort((a, b) => b.meta.capturedAt - a.meta.capturedAt);
  for (const sighting of [scan, ...earlier]) {
    const check = sighting.payment;
    if (!sighting.paymentConflict && check?.status === 'paid' && check.paidTo === paidTo) return { scanId: sighting.id, check };
  }
}

/** Where a capture was made, as recorded with it, for matching the provider's payments. */
export const capturePlace = (meta: CaptureMeta): LookupPlace => ({ payment: meta.payment, segmentId: meta.timingLocation?.segmentId, side: meta.timingLocation?.side ?? meta.segment?.side });

/** Recheck payment at the location and time recorded by the original capture. */
export async function lookupCapturedPayment(
  meta: CaptureMeta, plate: string, history: (plate: string, at: number) => Promise<PaymentSession[]>,
  officer = 'Automatic lookup',
): Promise<{ lookup: PaymentLookup; check?: PaymentCheck } | undefined> {
  if (!paymentRefs(meta.payment).length) return undefined;
  const place = capturePlace(meta);
  let lookup: PaymentLookup;
  try {
    lookup = classifySessions(await history(plate, meta.capturedAt), meta.capturedAt, place, Date.now());
  } catch {
    lookup = { state: 'unchecked', reason: 'provider_unavailable', at: Date.now() };
  }
  return { lookup, check: lookupCheck(lookup, place, officer) ?? undefined };
}

/**
 * OQ30-3 (owner 29/11/2026): no ticket number is needed — the officer's sighting is enough — but when
 * a displayed ticket has expired (paid to + grace passed at the scan) a photo of it is mandatory.
 */
export function ticketPhotoRequired(check: Pick<PaymentCheck, 'source' | 'status' | 'paidTo'>, scanAt: number): boolean {
  return check.source === 'ticket' && check.status === 'paid' && check.paidTo !== undefined && scanAt >= check.paidTo + GRACE_MS;
}

export function missingExpiredTicketPhoto(check: PaymentCheck | undefined, scanAt: number): boolean {
  return !!check && ticketPhotoRequired(check, scanAt) && !check.ticketPhoto?.image?.size;
}
