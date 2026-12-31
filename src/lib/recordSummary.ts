/** Wording for the record screen, kept out of the view so it can be tested. */
import type { AllowList, Observation, PlateFlag, ScanRecord, TimedList } from './types';
import { dismissalEndsAlert } from './dismissal';
import { disabilityDoubles, doublesAllowance, findPermits, flagApplies, isStatutoryRestriction, withDisabilityConcession, type PermitHit } from './engine';
import { openPermitSighting } from './infringement';
import { allowanceEnd, offenceFor, type OffenceOffer } from './offence';
import { expiredSessionEvidence, missingExpiredTicketPhoto, timingPaymentFromScans, type PaymentEvidence } from './paymentLookup';
import { periodsEnd } from './restriction';
import { localDateString, timingWindowEnd } from './time';

const ENGINE_LABEL = { tesseract: 'Tesseract', mlkit: 'ML Kit', patrol: 'ML Kit patrol' } as const;

/** How the plate was read: engine, confidence (Tesseract only) and the raw text. */
export function describeOcr(r: Pick<ScanRecord, 'ocrEngine' | 'ocrText' | 'ocrConfidence'>): string {
  const raw = `“${r.ocrText || '—'}”`;
  if (r.ocrConfidence !== null) return `Tesseract ${r.ocrConfidence}% · ${raw}`;
  if (r.ocrEngine) return `${ENGINE_LABEL[r.ocrEngine]} · ${raw}`;
  // Records saved before the engine was stored: OCR text means it was read, not typed.
  if (r.ocrText) return `OCR · ${raw}`;
  return 'Manual entry';
}

/**
 * State of a timing observation at `now`. `overdue` means timing is still active but the
 * allowance (+ grace) has run out, matching OVERDUE on the list screen: a re-scan now records
 * an overstay.
 */
export function timingState(
  o: Pick<Observation, 'status' | 'startedAt' | 'limitMinutes' | 'graceMinutes' | 'redSign'>,
  now: number,
): 'running' | 'overdue' | 'expired' | 'reset' | 'dismissed' | 'issued' {
  if (o.status !== 'active') return o.status;
  return now >= allowanceEnd(o) ? 'overdue' : 'running';
}

export type RecordedPaymentOffer = OffenceOffer & { paymentEvidence?: PaymentEvidence };

/** A record's payment offer uses the evidence at its shutter time. */
export function recordedPaymentOffer(scan: ScanRecord, timing: Observation, sightings: readonly ScanRecord[]): RecordedPaymentOffer | null {
  if (!scan.payment || scan.paymentConflict || scan.paymentAlertDismissedAt || scan.alertDismissal
    || (scan.outcome !== 'recorded' && scan.outcome !== 'within_allowance')) return null;
  const at = scan.meta.capturedAt;
  if (at < timing.startedAt || at >= timing.windowEndsAt) return null;
  const earlier = sightings.filter((s) => s.id !== scan.id && s.meta.capturedAt <= at);
  const payment = timingPaymentFromScans([...earlier, scan], timing.firstScanId);
  const offer = offenceFor({ ...timing, payment }, at);
  if (offer?.code !== '702') return null;
  if (offer.internalVariant !== 'expired_session') return offer;
  return { ...offer, paymentEvidence: expiredSessionEvidence(scan, earlier, payment?.paidTo) };
}

/**
 * The infringement a record can still be issued for (owner 29/12/2026): the overstay the second scan
 * already proved (701, or 621 at a No Parking sign), or its payment offence (702). It uses that scan's own time, so leaving the
 * alert screen loses nothing and no third scan is needed. Whether it may be acted on now is
 * `canActOnSighting`; a 621 also waits for its `issueFrom`.
 */
export function recordedOffer(scan: ScanRecord, timing: Observation, sightings: readonly ScanRecord[]): RecordedPaymentOffer | null {
  if (scan.outcome !== 'overstay') return recordedPaymentOffer(scan, timing, sightings);
  const at = scan.meta.capturedAt;
  if (dismissalEndsAlert(scan.alertDismissal?.reason) || scan.paymentConflict || at < timing.startedAt || at >= timing.windowEndsAt) return null;
  const offer = offenceFor(timing, at);
  return offer?.code === '701' || offer?.code === '621' ? offer : null;
}

/** The officer has answered this sighting's alert: issued, warned, dismissed, or the vehicle had moved. */
export function alertDealtWith(scan: ScanRecord): boolean {
  return (!!scan.infringement && scan.infringement.status !== 'cancelled') || !!scan.warning || !!scan.paymentAlertDismissedAt
    || !!scan.alertDismissal?.offenceCode || dismissalEndsAlert(scan.alertDismissal?.reason) || scan.positionCheck?.answer === 'moved';
}

export function hasRecordedPaymentEvidence(scan: ScanRecord, offer: RecordedPaymentOffer, first?: ScanRecord): boolean {
  if (!scan.image.size && !first?.image.size) return false;
  return !missingExpiredTicketPhoto(offer.paymentEvidence?.check, scan.meta.capturedAt);
}

/*
 * How long a sighting can still be issued from its record (owner 31/12/2026: a limited time after
 * leaving the alert screen). Every offence follows the same rule: the latest sighting only, and only
 * until its restriction period ends or midnight, whichever is first. A set number of minutes, if the
 * council wants one, belongs in these two functions.
 */

/** 701, 702 and 621: the timing carries that end as `windowEndsAt`. */
export function canActOnSighting(scan: ScanRecord, timing: Observation, now: number): boolean {
  return timing.status === 'active' && timing.lastScanId === scan.id && now < timing.windowEndsAt
    && (!scan.infringement || scan.infringement.status === 'cancelled');
}

/**
 * 728: the end of the permit check the scan was taken in, from the capture alone: signs changed since
 * never extend it (Codex review on #207). A timed kerb's scan from before that end was kept has no
 * known hours, so it is already over.
 */
export function permitSightingEndsAt(scan: Pick<ScanRecord, 'meta'>): number {
  const at = scan.meta.capturedAt;
  const zone = scan.meta.permitZone;
  if (zone?.endsAt !== undefined) return timingWindowEnd(at, zone.endsAt);
  if (scan.meta.timingLocation) return at;
  return timingWindowEnd(at, zone?.schedule?.length ? periodsEnd(zone.schedule, at) ?? at : Infinity);
}

/** The sign a recorded timing is under, or null where it takes no permit: red signs and other statutory restrictions. */
function permitSign(scan: ScanRecord, timing: Observation, list: TimedList, first?: ScanRecord): { description: string } | null {
  const restriction = scan.meta.restriction ?? first?.meta.restriction ?? list.restrictions.find((r) => r.id === timing.restrictionId);
  const description = restriction?.description ?? '';
  return timing.redSign || isStatutoryRestriction(timing.restrictionCode) || isStatutoryRestriction(description) ? null : { description };
}

/**
 * The plate's tag now, against a recorded 701 or 702, by the scanner's rules (review on #207: a tag
 * can reach the handset after the scan). Confirmed that day, an emergency vehicle or displayed
 * resident permit stops the issue, and a disability or PX2 permit doubles the allowance: `stop` when
 * the offence no longer stands, else `timing` and `offer` carry the longer time. Not yet confirmed
 * that day it is the officer's to `ask` at the vehicle; `stands` says the offence holds either way, and
 * `longer` that the permit would still move its time, so which it was has to be answered. A permit the
 * officer saw displayed (kept on the scan as `flagCheck`) holds for the sighting whatever tag is stored
 * since; that tag is still checked.
 */
export function recordedTagCheck(args: {
  scan: ScanRecord; timing: Observation; first?: ScanRecord; list: TimedList; flags: readonly PlateFlag[];
  offer: RecordedPaymentOffer; sightings: readonly ScanRecord[];
}): { timing: Observation; offer: RecordedPaymentOffer; stop?: PlateFlag; ask?: { flag: PlateFlag; stands: boolean; longer: boolean } } {
  const { scan } = args;
  const check = scan.flagCheck;
  if (check?.result !== 'confirmed' || !doublesAllowance(check.kind)) return tagOnRecord(args);
  const displayed: PlateFlag = { key: scan.key, plate: scan.plate, kind: check.kind, createdAt: scan.meta.capturedAt, sourceScanId: scan.id, confirmedDay: localDateString(scan.meta.capturedAt) };
  const seen = tagOnRecord({ ...args, flags: [displayed] });
  return seen.stop ? seen : tagOnRecord({ ...args, timing: seen.timing, offer: seen.offer });
}

function tagOnRecord(args: Parameters<typeof recordedTagCheck>[0]): ReturnType<typeof recordedTagCheck> {
  const { scan, timing, offer } = args;
  const at = scan.meta.capturedAt;
  const asIs = { timing, offer };
  const sign = permitSign(scan, timing, args.list, args.first);
  const list = { ...args.list, segment: scan.meta.segment ?? args.list.segment };
  const flag = sign ? args.flags.find((f) => f.key === scan.key && flagApplies(f, list, at)) : undefined;
  if (!sign || !flag) return asIs;
  const doubles = doublesAllowance(flag.kind);
  // The permit was already seen on this timing.
  if (doubles && timing.concession) return asIs;
  const longer = doubles && disabilityDoubles(timing.restrictionCode, sign.description) ? withDisabilityConcession(timing) : timing;
  const after = doubles ? recordedOffer(scan, longer, args.sightings) : null;
  const stands = after?.code === offer.code;
  if (flag.confirmedDay !== localDateString(at)) return { ...asIs, ask: { flag, stands, longer: longer !== timing } };
  return after && stands ? { timing: longer, offer: after } : { ...asIs, stop: flag };
}

/** The stored timing as it was issued: a concession applied for the hand-off stays on the record. */
export function timingAsIssued(stored: Observation, issued: Observation): Observation {
  if (!issued.concession || stored.concession) return stored;
  return { ...stored, limitMinutes: issued.limitMinutes, allowanceEndsAt: issued.allowanceEndsAt, concession: issued.concession };
}

/**
 * Permits held for the plate now, against the kerb and time of a recorded 701 or 702 (Codex review on
 * #207: a permit can reach the handset after the scan). As on the scan screen: `exempt` applies here
 * outright and stops the issue; `ask` is for the officer to settle at the vehicle (a resident permit
 * not matched to its address, days of grace, unverified dates or area, or a foreshore payment right,
 * which only answers a 702). Red signs and other statutory restrictions take no permit.
 */
export function recordedPermitCheck(args: {
  scan: ScanRecord; timing: Observation; first?: ScanRecord; list: TimedList; allowLists: readonly AllowList[];
  offence: string; atAddress?: (hit: PermitHit) => boolean;
}): { exempt?: PermitHit; ask: PermitHit[] } {
  const { scan, timing, list } = args;
  const sign = permitSign(scan, timing, list, args.first);
  if (!sign) return { ask: [] };
  const hits = findPermits(scan.plate, { ...list, segment: scan.meta.segment ?? list.segment }, args.allowLists, scan.meta.capturedAt, { code: timing.restrictionCode, description: sign.description })
    .filter((h) => h.validity !== 'expired' && !h.notYetValid);
  const outright = hits.find((h) => h.validity === 'valid' && !h.inGrace && h.scope === 'applies' && (h.basis !== 'RP' || !!args.atAddress?.(h)));
  if (outright) return { exempt: outright, ask: [] };
  return { ask: hits.filter((h) => h.scope === 'applies' || h.scope === 'unknown' || (h.scope === 'payment_only' && args.offence === '702')) };
}

/** 728: there is no timing, so a later scan of the plate anywhere replaces this one. */
export function canActOnPermitSighting(scan: ScanRecord, sightings: readonly ScanRecord[], now: number): boolean {
  return !!scan.meta.permitZone && openPermitSighting(scan) && now < permitSightingEndsAt(scan)
    && !sightings.some((s) => s.id !== scan.id && s.key === scan.key && s.meta.capturedAt > scan.meta.capturedAt);
}
