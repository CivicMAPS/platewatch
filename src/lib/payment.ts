import type { Meter, PaidBy, PaymentAreas, PaymentCheck, PaymentLookup, PaymentSession, CaptureMeta, TimedRestriction, TimingLocation } from './types';
import { timeOnDay } from './offence';

const uniq = (xs: readonly string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];

/**
 * One shape for paid-parking details: PayStay zones listed once, and meters in `meters`. Lists
 * saved before meters were separate stored one meter with each PayStay zone entry (the same zone
 * repeated for each meter); each such meter becomes a meter tied to that zone.
 */
export function normalisePayment(p: PaymentAreas): PaymentAreas {
  const meters = new Map<string, Meter>();
  const addMeter = (m: Meter) => {
    const id = m.id.trim();
    if (!id) return;
    const prev = meters.get(id) ?? { id, easyPark: [], payStay: [] };
    meters.set(id, { id, easyPark: uniq([...prev.easyPark, ...m.easyPark]), payStay: uniq([...prev.payStay, ...m.payStay]) });
  };
  for (const m of p.meters ?? []) addMeter(m);
  for (const z of p.payStay) if (z.meter?.trim()) addMeter({ id: z.meter, easyPark: [], payStay: [z.zone] });
  const out: PaymentAreas = {
    ...(p.parkingArea?.trim() ? { parkingArea: p.parkingArea.trim() } : {}),
    easyPark: uniq(p.easyPark),
    payStay: uniq(p.payStay.map((z) => z.zone)).map((zone) => ({ zone })),
  };
  if (meters.size) out.meters = [...meters.values()];
  return out;
}

/** True when the restriction is tied to at least one payment number. */
export const isPaidBy = <T extends Pick<TimedRestriction, 'paidBy'>>(r?: T): r is T & { paidBy: PaidBy } => !!(r?.paidBy && (r.paidBy.easyPark.length || r.paidBy.payStay.length));

/**
 * The payment details that apply to one restriction: its tied EasyPark areas and PayStay zones,
 * the meters for those numbers, plus the parking area and whole-segment meters. A restriction tied
 * to no number gets the segment's full payment details.
 */
export function paymentFor(payment: PaymentAreas | undefined, restriction?: Pick<TimedRestriction, 'paidBy'>): PaymentAreas | undefined {
  if (!payment) return undefined;
  const p = normalisePayment(payment);
  if (!isPaidBy(restriction)) return p;
  const { easyPark, payStay } = restriction.paidBy;
  const meters = (p.meters ?? []).filter(
    (m) => (!m.easyPark.length && !m.payStay.length) || m.easyPark.some((a) => easyPark.includes(a)) || m.payStay.some((z) => payStay.includes(z)),
  );
  const out: PaymentAreas = {
    ...(p.parkingArea ? { parkingArea: p.parkingArea } : {}),
    easyPark: p.easyPark.filter((a) => easyPark.includes(a)),
    payStay: p.payStay.filter((z) => payStay.includes(z.zone)),
  };
  if (meters.length) out.meters = meters;
  return out;
}

/** Restrictions with no remaining payment number keep nothing stale after numbers are removed or renamed. */
export function prunePaidBy(paidBy: PaidBy | undefined, payment: PaymentAreas | undefined): PaidBy | undefined {
  if (!paidBy) return undefined;
  const easyPark = paidBy.easyPark.filter((a) => payment?.easyPark.includes(a));
  const payStay = paidBy.payStay.filter((z) => payment?.payStay.some((p) => p.zone === z));
  return easyPark.length || payStay.length ? { easyPark: uniq(easyPark), payStay: uniq(payStay) } : undefined;
}

const meterList = (ms: readonly Meter[]) => ms.map((m) => m.id).join(', ');

/**
 * Paid-parking identifiers as shown on the list, the evidence record and "Check payment before
 * enforcing": each payment number with the meters that serve it, then whole-segment meters.
 */
export function paymentLines(payment?: PaymentAreas): string[] {
  if (!payment) return [];
  const p = normalisePayment(payment);
  const meters = p.meters ?? [];
  const forArea = (a: string) => meters.filter((m) => m.easyPark.includes(a));
  const forZone = (z: string) => meters.filter((m) => m.payStay.includes(z));
  const segmentMeters = meters.filter((m) => !m.easyPark.length && !m.payStay.length);
  return [
    ...(p.parkingArea ? [`Parking area ${p.parkingArea}`] : []),
    ...p.easyPark.map((a) => `EasyPark AreaNumber ${a}${forArea(a).length ? ` · Meter ID ${meterList(forArea(a))}` : ''}`),
    ...p.payStay.map(({ zone }) => `PayStay ParkingZone ${zone}${forZone(zone).length ? ` · Meter ID ${meterList(forZone(zone))}` : ''}`),
    ...(segmentMeters.length ? [`Meter ID ${meterList(segmentMeters)} · whole segment`] : []),
  ];
}

/** Short form for a restriction line: "PayStay 33883296, EasyPark 7514". */
export function paidByLabel(paidBy?: PaidBy): string {
  if (!paidBy) return '';
  return [...paidBy.easyPark.map((a) => `EasyPark ${a}`), ...paidBy.payStay.map((z) => `PayStay ${z}`)].join(', ');
}

/**
 * A restriction's own payment numbers with their meters, for the restriction line:
 * "PayStay 33883296 (meters GLP1, GLP4)". Empty when the restriction is tied to no number.
 */
export function restrictionPaymentLabel(payment: PaymentAreas | undefined, r: Pick<TimedRestriction, 'paidBy'>): string {
  if (!isPaidBy(r) || !payment) return '';
  const meters = normalisePayment(payment).meters ?? [];
  const withMeters = (label: string, ms: Meter[]) => (ms.length ? `${label} (meter${ms.length > 1 ? 's' : ''} ${meterList(ms)})` : label);
  return [
    ...r.paidBy.easyPark.map((a) => withMeters(`EasyPark ${a}`, meters.filter((m) => m.easyPark.includes(a)))),
    ...r.paidBy.payStay.map((z) => withMeters(`PayStay ${z}`, meters.filter((m) => m.payStay.includes(z)))),
  ].join(', ');
}

/**
 * A paid session from the provider lookup, or null when it ended before the scan's local day (an
 * earlier day's session says nothing about today; HH:MM on the form would move it onto the scan day).
 */
export function paidSessionForScan<T extends { paidFrom: number; paidTo: number }>(found: T | null, scanAt: number): T | null {
  if (!found) return null;
  const dayStart = new Date(scanAt).setHours(0, 0, 0, 0);
  return found.paidTo >= dayStart ? found : null;
}

/** The same local clock time `days` calendar days later (not ±24 h: a day can be 23 or 25 h long). */
export function shiftDays(ms: number, days: number): number {
  const d = new Date(ms);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

/**
 * Paid from / paid to as entered by hand (HH:MM on the scan day). Clock times alone cannot tell an
 * expired session from one that runs past midnight, so paid to moves to the next day only when the
 * officer says so (`endsTomorrow`); otherwise it stays on the scan day and never grants extra time.
 * A paid from later than paid to then started the day before; the untouched default (the scan
 * time) is dropped instead of being read as an entered start.
 */
export function manualPaidWindow(args: { scanAt: number; paidFrom: string; paidTo: string; endsTomorrow: boolean; fromIsDefault: boolean }): { paidFrom?: number; paidTo: number } | { error: string } {
  const to = timeOnDay(args.scanAt, args.paidTo);
  if (to === null) return { error: 'Enter paid to (HH:MM).' };
  const paidTo = args.endsTomorrow ? shiftDays(to, 1) : to;
  if (!args.paidFrom.trim()) return { paidTo };
  const from = timeOnDay(args.scanAt, args.paidFrom);
  if (from === null) return { error: 'Paid from is not a time (HH:MM).' };
  if (from < paidTo) return { paidFrom: from, paidTo };
  if (args.fromIsDefault) return { paidTo };
  if (args.endsTomorrow) return { error: 'Paid from is after paid to.' };
  return { paidFrom: shiftDays(from, -1), paidTo };
}

/** A top-up's new paid to: later than the current one, on the next day only when the officer says so. */
export function topUpPaidTo(args: { scanAt: number; paidTo: string; currentPaidTo?: number; endsTomorrow: boolean }): { paidTo: number } | { error: string } {
  const to = timeOnDay(args.scanAt, args.paidTo);
  if (to === null) return { error: 'Enter paid to (HH:MM).' };
  const paidTo = args.endsTomorrow ? shiftDays(to, 1) : to;
  if (args.currentPaidTo !== undefined && paidTo <= args.currentPaidTo) return { error: 'The new paid to must be later than the current one. Tick "Ends tomorrow" if it runs past midnight.' };
  return { paidTo };
}

export function paymentConfigurationError(payment?: PaymentAreas): string | undefined {
  if (!payment) return undefined;
  if (payment.easyPark.some((area) => !area.trim())) return 'EasyPark AreaNumber is required.';
  if (payment.payStay.some(({ zone }) => !zone.trim())) return 'PayStay ParkingZone is required.';
  const normalised = normalisePayment(payment);
  if (normalised.payStay.some(({ zone }) => !normalised.meters?.some((meter) =>
    meter.payStay.includes(zone) || (!meter.payStay.length && !meter.easyPark.length)))) {
    return 'Meter ID is required when a PayStay ParkingZone is set.';
  }
  if (payment.meters?.some((meter) => !meter.id.trim())) return 'Meter ID is required.';
}

/** Pick a session for the captured parking area and side. Preserve other-area history for review. */
export function selectPaymentSession(sessions: readonly PaymentSession[], location: TimingLocation, payment: PaymentAreas, at: number): PaymentSession | undefined {
  return sessions.filter((session) => {
    if (session.paidFrom > at || session.paidTo < at - 86_400_000) return false;
    if (session.parkingAreaId && session.parkingAreaId !== location.parkingAreaId) return false;
    if (session.segmentId && session.segmentId !== location.segmentId) return false;
    if (session.side && session.side !== location.side) return false;
    if (session.source === 'easypark') return payment.easyPark.includes(session.sourceRef);
    if (session.source === 'paystay') return payment.payStay.some(({ zone }) => zone === session.sourceRef);
    if (session.source === 'meter') return !!payment.meters?.some(({ id }) => id === session.sourceRef);
    return !!location.parkingAreaId && session.parkingAreaId === location.parkingAreaId
      && session.segmentId === location.segmentId && session.side === location.side;
  }).sort((a, b) => b.paidTo - a.paidTo || b.paidFrom - a.paidFrom)[0];
}

export function checkFromLookup(lookup: PaymentLookup, payment: PaymentAreas): PaymentCheck | undefined {
  if (lookup.status !== 'available') return undefined;
  const session = lookup.applicable;
  return {
    status: session ? 'paid' : 'not_found',
    source: session?.source ?? (payment.easyPark.length ? 'easypark' : payment.payStay.length ? 'paystay' : 'meter'),
    sourceRef: session?.sourceRef || payment.easyPark[0] || payment.payStay[0]?.zone || payment.meters?.[0]?.id,
    paidFrom: session?.paidFrom,
    paidTo: session?.paidTo,
    checkedAt: lookup.checkedAt,
    checkedBy: 'Automatic lookup',
  };
}

export function paymentDisagrees(lookup: PaymentCheck, manual: PaymentCheck): boolean {
  const minute = (value?: number) => value === undefined ? undefined : Math.floor(value / 60_000);
  return lookup.status !== manual.status || (lookup.status === 'paid' &&
    (minute(lookup.paidTo) !== minute(manual.paidTo) ||
      (manual.paidFrom !== undefined && minute(lookup.paidFrom) !== minute(manual.paidFrom))));
}

/** Look up the plate as of capture, returning the same field state for every unavailable provider. */
export async function lookupCapturedPayment(
  meta: CaptureMeta, plate: string, history: (plate: string, at: number) => Promise<PaymentSession[]>,
): Promise<{ lookup: PaymentLookup; check?: PaymentCheck } | undefined> {
  if (!meta.payment || !meta.timingLocation || !paymentLines(meta.payment).length) return undefined;
  const { payment, timingLocation, capturedAt } = meta;
  let lookup: PaymentLookup;
  try {
    const sessions = await history(plate, capturedAt);
    lookup = { status: 'available', checkedAt: Date.now(), sessions, applicable: selectPaymentSession(sessions, timingLocation, payment, capturedAt) };
  } catch {
    lookup = { status: 'offline', checkedAt: Date.now() };
  }
  return { lookup, check: checkFromLookup(lookup, payment) };
}
