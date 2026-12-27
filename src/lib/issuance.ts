/**
 * Issuing from the hand-off (WF-S31 step 3–4 rules), shared by the development host on the device
 * and the backend, which re-derives everything here instead of trusting the client.
 *
 * - Four different times, never interchangeable (owner, 15/12/2026; docs/INFRINGEMENT-TIMES.md):
 *   - time from: when the vehicle was first seen, observed or marked (the first sighting);
 *   - offence time: 701, the minute the time allowance expired (time from + limit, no grace);
 *     702, the minute the paid session expired, or the minute non-payment was observed;
 *     621, the minute the time allowed to stop ended (time from + limit);
 *   - time to: the time the notice was finalised and printed, for overstay (701) only;
 *   - issued: the time the notice was finalised and printed.
 *   All are locked: the officer enters none of them. Records issued before this rule (no
 *   `offenceAt`) keep their own time from / time to (`legacyTimeFromFor`).
 * - The internal 702 classification is derived from the payment check, never chosen (25/11/2026):
 *   paid session found with a paid to → `expired_session` (702e); none found → `no_payment`; no
 *   payment check on record (e.g. the officer changed 701 to 702 in an unpaid space) → `unknown`.
 * - Fewer than 3 evidence images needs an override reason (8d-ii.1 / 8d-ii.2).
 */
import { toLocalIso } from './time';
import { dueDate, penaltyFor } from './offenceCatalogue';
import type { InfringementHandoff } from './infringement';
import { NO_PARKING_ISSUE_MINUTES, type OffenceCode } from './offence';
import type { EvidencePhoto, IssuedRecord, ServiceMethod, VoidReason } from './types';

export const MIN_EVIDENCE_IMAGES = 3;

export const VOID_REASON_LABEL: Record<VoidReason, string> = {
  officer_error: 'Officer error',
  permit_displayed: 'Permit displayed',
  incorrect_offence: 'Incorrect offence',
  incorrect_vehicle_details: 'Incorrect vehicle details',
  non_conforming_signage: 'Non-conforming signage',
  other: 'Other',
};

type HandoffLike = Pick<InfringementHandoff, 'offence' | 'times'> & { payment?: unknown; evidence?: unknown };

interface PaymentJson {
  status?: string;
  paidTo?: string;
}

const payment = (h: HandoffLike) => (h.payment && typeof h.payment === 'object' ? (h.payment as PaymentJson) : undefined);

/** Time from before 15/12/2026, kept only to verify records issued under it (no `offenceAt`). */
export function legacyTimeFromFor(h: HandoffLike, code: OffenceCode): string {
  if (code === '701') return String(h.times.firstSightingAt ?? h.times.timeFrom);
  if (h.offence.suggestedCode === '702' && h.offence.basis === 'paid_to_passed') return h.times.timeFrom;
  const p = payment(h);
  if (h.offence.suggestedCode === '701' && p?.status === 'paid' && p.paidTo && Date.parse(p.paidTo) < Date.parse(String(h.times.scanAt ?? h.times.timeTo))) return p.paidTo;
  return String(h.times.firstSightingAt ?? h.times.timeFrom);
}

// A moved time (first sighting + limit) in local time with the offset that applies at that
// moment, so a daylight-saving change between the two is shown correctly (as issuedAt is).
const isoAt = (ms: number): string => toLocalIso(ms);
const later = (a: string, b: string): string => (Date.parse(b) > Date.parse(a) ? b : a);

/** Time from (ISO): the first sighting. Hand-offs without one fall back to the basis time. */
export function timeFromFor(h: HandoffLike): string {
  return String(h.times.firstSightingAt ?? h.times.timeFrom);
}

/** Offence time (ISO) for the chosen code: never before time from. */
export function offenceAtFor(h: HandoffLike, code: OffenceCode): string {
  const from = timeFromFor(h);
  const seenAt = String(h.times.scanAt ?? h.times.timeTo);
  if (code === '728') return seenAt;
  if (code === '701' || code === '621') {
    const limit = Number((h.offence as Record<string, unknown>).limitMinutes);
    // Without a limit on the hand-off there is no allowance to expire: use when it was observed.
    return Number.isFinite(limit) && limit > 0 ? isoAt(Date.parse(from) + limit * 60_000) : later(from, seenAt);
  }
  const p = payment(h);
  if (p?.paidTo && Date.parse(p.paidTo) <= Date.parse(seenAt)) return later(from, p.paidTo);
  if (p?.status === 'not_found' && (p as { checkedAt?: string }).checkedAt) return later(from, String((p as { checkedAt?: string }).checkedAt));
  return later(from, seenAt);
}

/**
 * No Parking (621, owner 27/12/2026): the earliest the notice can be finalised (epoch ms), 5 minutes
 * after the first sighting or the sign's own time when that is longer. Null for any other offence.
 * Worked out here, not read from the hand-off, so the server's check does not rest on the handset.
 */
export function issueOpensFor(h: HandoffLike, code: OffenceCode): number | null {
  if (code !== '621') return null;
  const limit = Number((h.offence as Record<string, unknown>).limitMinutes);
  return Date.parse(timeFromFor(h)) + Math.max(NO_PARKING_ISSUE_MINUTES, Number.isFinite(limit) ? limit : 0) * 60_000;
}

export interface NoticeTimes {
  timeFrom: string;
  offenceAt: string;
  /** Overstay (701) only: the same as `issuedAt`. */
  timeTo?: string;
}

/** The notice's locked times for the chosen code, given the time it was finalised. */
export function noticeTimesFor(h: HandoffLike, code: OffenceCode, issuedAt: string): NoticeTimes {
  return { timeFrom: timeFromFor(h), offenceAt: offenceAtFor(h, code), ...(code === '701' ? { timeTo: issuedAt } : {}) };
}

/** Derived internal classification for a 702 (undefined for a 701). */
export function variantFor(h: HandoffLike, code: OffenceCode): IssuedRecord['internalVariant'] {
  if (code !== '702') return undefined;
  const p = payment(h);
  if (!p) return 'unknown';
  // 702e only when the paid session had actually ended by the scan (an officer can change a 701 to
  // 702 while the session is still valid: no payment basis, so "unknown", never "expired").
  if (p.paidTo) return Date.parse(p.paidTo) <= Date.parse(String(h.times.scanAt ?? h.times.timeTo)) ? 'expired_session' : 'unknown';
  return p.status === 'not_found' ? 'no_payment' : 'unknown';
}

/** Scan photos in the hand-off plus photos added in the wizard (a photo of the affixed notice is proof of service, not evidence). */
export function evidenceCount(h: HandoffLike, photos: readonly EvidencePhoto[] = []): number {
  return (Array.isArray(h.evidence) ? h.evidence.length : 0) + photos.filter((p) => p.role !== 'notice_affixed').length;
}

export interface WizardValues {
  offenceCode: OffenceCode;
  notes: string;
  vehicle: Record<string, unknown>;
  evidenceOverride?: string;
  /** Photos taken or uploaded in the wizard. */
  photos?: EvidencePhoto[];
  /** How the notice will be served; the wizard asks for it before Issue. */
  service?: { method: ServiceMethod; driverDescription?: string };
}

export const SERVICE_LABEL: Record<ServiceMethod, string> = { hand: 'Hand to the driver', affix: 'Affix to the vehicle', post: 'Post' };

/** Problems that block Issue (empty = can issue). */
export function issueProblems(h: HandoffLike, v: WizardValues): string[] {
  const out: string[] = [];
  if (offenceLocked(h, v.offenceCode) && v.offenceCode !== h.offence.suggestedCode) out.push('The offence must match the sighting decision.');
  if (evidenceCount(h, v.photos) < MIN_EVIDENCE_IMAGES && !v.evidenceOverride?.trim()) out.push(`Fewer than ${MIN_EVIDENCE_IMAGES} photos: give the override reason.`);
  for (const k of ['make', 'type', 'colour', 'registrationType'] as const) if (!String(v.vehicle[k] ?? '').trim()) out.push(`Vehicle ${k === 'registrationType' ? 'registration type' : k} is required.`);
  return out;
}

export function buildIssuedRecord(args: {
  number: string;
  handoff: InfringementHandoff;
  values: WizardValues;
  issuedAt: string;
  reissueOf?: string;
  reissueReason?: VoidReason;
  /** The issuing council (e.g. com): its penalty is resolved now and signed with the record. */
  council?: string;
  /** Issued against a test server: the notice is marked as not valid (owner 15/12/2026). */
  test?: boolean;
}): IssuedRecord {
  const { handoff: h, values: v } = args;
  const variant = variantFor(h, v.offenceCode);
  const penalty = args.council ? penaltyFor(v.offenceCode, args.council, args.issuedAt) : undefined;
  return {
    number: args.number,
    handoffId: h.handoffId,
    handoff: h,
    offenceCode: v.offenceCode,
    offenceOverridden: v.offenceCode !== h.offence.suggestedCode,
    ...(variant ? { internalVariant: variant } : {}),
    ...noticeTimesFor(h, v.offenceCode, args.issuedAt),
    issuedAt: args.issuedAt,
    notes: v.notes.trim(),
    ...(v.evidenceOverride?.trim() ? { evidenceOverride: { reason: v.evidenceOverride.trim() } } : {}),
    ...(v.photos?.length ? { photos: v.photos.map((p) => ({ ...p })) } : {}),
    ...(v.service ? { service: { method: v.service.method, ...(v.service.method === 'hand' && v.service.driverDescription?.trim() ? { driverDescription: v.service.driverDescription.trim() } : {}) } } : {}),
    vehicle: { ...(h.vehicle as Record<string, unknown>), ...v.vehicle },
    officerNumber: h.officerNumber,
    ...(args.reissueOf ? { reissueOf: args.reissueOf } : {}),
    ...(args.reissueReason ? { reissueReason: args.reissueReason } : {}),
    ...(penalty ? { penalty: { ...penalty, council: args.council! } } : {}),
    ...(args.council ? { dueDate: dueDate(args.issuedAt) } : {}),
    ...(args.test ? { test: true as const } : {}),
  };
}

/**
 * The offence is the sighting's decision and cannot be changed in the wizard: a timed-list decision
 * (time first, 701 before 702), and a permit-zone 728 (owner 15/12/2026) or a No Parking 621 (owner
 * 27/12/2026), which are never interchangeable with another offence either way.
 */
export function offenceLocked(h: Pick<HandoffLike, 'offence'>, chosen: OffenceCode): boolean {
  const own = (code: string) => code === '728' || code === '621';
  return h.offence.decisionRule === 'time_first' || own(h.offence.suggestedCode) || own(chosen);
}

/** The codes the wizard offers for a hand-off: the decision alone when it is locked. */
export function offenceChoices(h: Pick<HandoffLike, 'offence'>): OffenceCode[] {
  return offenceLocked(h, h.offence.suggestedCode) ? [h.offence.suggestedCode] : ['701', '702'];
}

/** What the customer-facing notice may carry: the offence code only (702, never 702e). */
export function noticeOffenceCode(r: Pick<IssuedRecord, 'offenceCode'>): OffenceCode {
  return r.offenceCode;
}
