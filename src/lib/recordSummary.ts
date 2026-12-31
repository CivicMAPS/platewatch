/** Wording for the record screen, kept out of the view so it can be tested. */
import type { Observation, ScanRecord } from './types';
import { dismissalEndsAlert } from './dismissal';
import { allowanceEnd, offenceFor, type OffenceOffer } from './offence';
import { expiredSessionEvidence, missingExpiredTicketPhoto, timingPaymentFromScans, type PaymentEvidence } from './paymentLookup';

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
 * already proved (701), or its payment offence (702). It uses that scan's own time, so leaving the
 * alert screen loses nothing and no third scan is needed. Whether it may be acted on now is
 * `canActOnSighting`. A No Parking timing (621) is issued from the scan result only.
 */
export function recordedOffer(scan: ScanRecord, timing: Observation, sightings: readonly ScanRecord[]): RecordedPaymentOffer | null {
  if (scan.outcome !== 'overstay') return recordedPaymentOffer(scan, timing, sightings);
  const at = scan.meta.capturedAt;
  if (dismissalEndsAlert(scan.alertDismissal?.reason) || scan.paymentConflict || at < timing.startedAt || at >= timing.windowEndsAt) return null;
  const offer = offenceFor(timing, at);
  return offer?.code === '701' ? offer : null;
}

export function hasRecordedPaymentEvidence(scan: ScanRecord, offer: RecordedPaymentOffer, first?: ScanRecord): boolean {
  if (!scan.image.size && !first?.image.size) return false;
  return !missingExpiredTicketPhoto(offer.paymentEvidence?.check, scan.meta.capturedAt);
}

/** Issuance from an open record requires the latest sighting and time still within the limit. */
export function canActOnSighting(scan: ScanRecord, timing: Observation, now: number): boolean {
  return timing.status === 'active' && timing.lastScanId === scan.id && now < timing.windowEndsAt
    && (!scan.infringement || scan.infringement.status === 'cancelled');
}
