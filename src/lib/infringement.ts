/**
 * Issue Infringement hand-off (WF-S31, `PlateWatch - Issue Infringement Requirements`). PlateWatch
 * is the entry point: it builds a pre-fill payload from the sighting
 * (`schemas/platewatch-infringement-handoff.v1.schema.json` 1.0 and `…v1.1.schema.json` 1.1,
 * docs/INFRINGEMENT-CONTRACT.md) and hands it to the EnforcementMAPS
 * wizard, which allocates the infringement number on the handset, takes the officer through the
 * four steps and issues. PlateWatch stores the result back. Nothing is issued from an OCR read
 * alone (IR-1); the development build has no wizard and hides Issue (IR-3).
 */
import { spaceTypeOf } from './restriction';
import { host } from './host';
import { sameVehicleLink } from './lookalike';
import { isOffenceCode, OFFENCE_LABEL, PAID_TO_GRACE_MINUTES, shortfallMinutes, type InternalVariant, type OffenceCode, type OffenceOffer } from './offence';
import { formatClock, formatDuration, formatMinutes, toLocalIso } from './time';
import type { InfringementRecord, LookalikeLink, Observation, PaymentCheck, PermitZoneList, ScanRecord, TimedList, VehicleDetails } from './types';
import { plateReentry } from './vehicle';
import { offenceAtFor, timeFromFor, variantFor } from './issuance';
import { normalisePlate } from './plate';
import { expiredSessionEvidence, missingExpiredTicketPhoto, type PaymentEvidence } from './paymentLookup';
import { minimumHandoffVersion, type HandoffVersion } from './handoffContract';

/** The hand-off without its version label (the label is derived from the content). */
type HandoffBody = Record<string, unknown> & {
  handoffId: string;
  source: 'platewatch';
  officerNumber: string;
  offence: { suggestedCode: OffenceCode; basis: OffenceOffer['basis']; internalVariant?: InternalVariant } & Record<string, unknown>;
  times: { timeFrom: string; timeTo: string } & Record<string, unknown>;
};

export type InfringementHandoff = HandoffBody & {
  /** The lowest contract version that describes the payload (src/lib/handoffContract.ts). */
  schemaVersion: HandoffVersion;
};

/** What the wizard returns (requirements §11). */
export interface InfringementResult {
  status: 'issued' | 'cancelled';
  number?: string;
  offenceCode?: string;
  timeFrom?: number;
  offenceAt?: number;
  timeTo?: number;
  issuedAt?: number;
  sync?: 'pending' | 'synced' | 'rejected';
}

/** Issue infringement is offered only inside EnforcementMAPS (IR-3: hidden in the development build). */
export function canIssueInfringement(): boolean {
  return !!host()?.startInfringement;
}

const SOURCE_TEXT: Record<PaymentCheck['source'], string> = { easypark: 'EasyPark', paystay: 'PayStay', meter: 'Meter', ticket: 'Ticket', other: 'Other' };
const iso = (ms: number) => toLocalIso(ms);
const hms = (ms: number) => formatClock(ms);
const paidWith = (p: PaymentCheck) => `${SOURCE_TEXT[p.source]}${p.sourceRef ? ` ${p.sourceRef}` : ''}`;

/** The look-alike the officer acted on, if any (OQ28-6: the wizard then asks for the plate check). */
function actedLookalike(links: readonly LookalikeLink[] | undefined): LookalikeLink | undefined {
  return sameVehicleLink(links) ?? links?.find((l) => l.choice === 'hot_confirmed' || l.choice === 'permit_plate');
}

/** Requirements §5: officer notes template per offence. */
export function notesTemplate(args: { offer: OffenceOffer; observation: Observation; scanAt: number; code: string; payment?: PaymentCheck; lookalike?: LookalikeLink }): string {
  const { offer, observation: o, scanAt, payment: p } = args;
  const lines: string[] = [];
  if (offer.code === '701') {
    const allowanceEnds = o.startedAt + (o.limitMinutes + o.graceMinutes) * 60_000;
    lines.push(`First sighted ${hms(o.startedAt)}, re-sighted ${hms(scanAt)}, ${args.code} allowance exceeded by ${formatDuration(scanAt - allowanceEnds)}.`);
    if (p?.status === 'paid' && p.paidTo !== undefined) lines.push(`Paid to ${hms(p.paidTo)} (${paidWith(p)}).`);
  } else if (offer.code === '621') {
    lines.push(`First sighted ${hms(o.startedAt)}, re-sighted ${hms(scanAt)}: stopped ${formatDuration(scanAt - o.startedAt)} in a No Parking area (${formatMinutes(o.limitMinutes)} allowed).`);
  } else if (offer.basis === 'no_payment_found') {
    lines.push(
      p?.status === 'paid' && p.paidTo !== undefined
        ? `No valid payment at ${hms(o.startedAt)}: paid session (${paidWith(p)}) ended ${hms(p.paidTo)}.`
        : `No paid session found at ${hms(o.startedAt)}${p ? ` (${paidWith(p)} checked)` : ''}.`,
    );
  } else if (p?.paidTo !== undefined) {
    lines.push(`Paid to ${hms(p.paidTo)} (${paidWith(p)}); vehicle still parked at ${hms(scanAt)}, ${formatDuration(scanAt - p.paidTo)} after paid to.`);
  }
  const l = args.lookalike;
  if (l) lines.push(`Plate read as ${l.readAs}; linked to timing for ${l.candidatePlate} by officer at ${hms(l.decidedAt)}.`);
  return lines.join(' ');
}


/** Requirements §4 / §10: the pre-fill payload for the wizard. */
/**
 * Field test 2026-12-07 1.4 (owner): an infringement from an overstay needs the officer's Yes to
 * "Same position? (tyre/valve)" on the overstay record first.
 */
export function needsPositionCheck(scan: Pick<ScanRecord, 'outcome' | 'positionCheck'>): boolean {
  return scan.outcome === 'overstay' && scan.positionCheck?.answer !== 'same';
}

function isTicket(r?: { spaceType?: string; code: string }): boolean {
  if (r?.spaceType) return r.spaceType === 'ticket';
  // Older payment-only snapshots carried the original untimed control.
  if (r && 'control' in r && (r.control === 'ticket' || r.control === 'metered')) return r.control === 'ticket';
  return /tick/i.test(r?.code ?? '');
}

export function buildHandoff(args: {
  handoffId: string;
  list: TimedList;
  observation: Observation;
  scan: ScanRecord;
  firstScan?: ScanRecord;
  sightings?: readonly ScanRecord[];
  offer: OffenceOffer;
  paymentEvidence?: PaymentEvidence;
  officerNumber: string;
  device: string;
  /** Vehicle details entered (or confirmed) by the officer at hand-off. */
  vehicle: VehicleDetails;
  /** Second entry of the licence plate; must match the first (plateReentry). */
  plateSecondEntry: { plate: string; at: number };
}): InfringementHandoff {
  if (plateReentry(args.scan.plate, args.plateSecondEntry.plate) !== 'match') throw new Error('The licence plate entries do not match.');
  if (needsPositionCheck(args.scan)) throw new Error('Check the vehicle is in the same position (tyre/valve) first.');
  const { list: l, observation: o, scan, offer } = args;
  const first = args.firstScan && args.firstScan.id !== scan.id ? args.firstScan : undefined;
  const r = scan.meta.restriction ?? l.restrictions.find((x) => x.id === o.restrictionId);
  const segment = scan.meta.segment ?? l.segment;
  // The timing can keep an earlier paid session over a later "nothing found" result.
  const current = !scan.paymentConflict ? scan.payment : undefined;
  const expiredPaidTo = offer.basis === 'paid_to_passed' ? offer.timeFrom : o.payment?.paidTo;
  const expiredEvidence = offer.internalVariant === 'expired_session'
    ? args.paymentEvidence ?? expiredSessionEvidence(scan, args.sightings ?? (first ? [first] : []), expiredPaidTo)
    : undefined;
  if (missingExpiredTicketPhoto(expiredEvidence?.check, scan.meta.capturedAt)) {
    throw new Error('Photo of the expired ticket required. Record the ticket check with a photo.');
  }
  const sessionCheck: PaymentCheck | undefined = offer.basis === 'paid_to_passed' && o.payment?.paidTo === offer.timeFrom
    ? { status: 'paid', source: 'other', paidTo: offer.timeFrom, checkedAt: scan.meta.capturedAt, checkedBy: '' }
    : undefined;
  const payment = expiredEvidence?.check ?? sessionCheck ?? current ?? first?.payment ?? scan.payment;
  const loc = scan.meta.location;
  const pay = scan.meta.payment;
  const lookalike = actedLookalike(scan.lookalikes);
  const evidence = [...(first ? [{ s: first, role: 'first_sighting' as const }] : []), { s: scan, role: 'current_scan' as const }].filter(({ s }) => s.captureMethod !== 'typed').map(({ s, role }) => ({
    scanId: s.id,
    role,
    capturedAt: iso(s.meta.capturedAt),
    sha256: s.sha256,
    mime: 'image/jpeg' as const,
    ...(s.meta.location ? { lat: s.meta.location.latitude, lng: s.meta.location.longitude, accuracyM: s.meta.location.accuracy } : {}),
  }));
  // OQ30-3: a photo of an expired dashboard ticket travels as evidence with the scan that holds it.
  const ticketOwner = [scan, first].find((x) => x && x.payment === payment);
  const ticket = payment?.ticketPhoto;
  const allEvidence = ticket
    ? [...evidence, { scanId: expiredEvidence?.scanId ?? ticketOwner?.id ?? scan.id, role: 'payment_ticket' as const, capturedAt: iso(ticket.capturedAt), sha256: ticket.sha256, mime: 'image/jpeg' as const }]
    : evidence;
  const body: HandoffBody = {
    handoffId: args.handoffId,
    source: 'platewatch',
    officerNumber: args.officerNumber,
    device: args.device,
    location: {
      listId: l.id,
      ...(l.displayId ? { displayId: l.displayId } : {}),
      ...(l.externalId ? { externalId: l.externalId } : {}),
      street: segment.street,
      fromStreet: segment.fromStreet,
      toStreet: segment.toStreet,
      side: segment.side,
      ...(segment.suburb ? { suburb: segment.suburb } : {}),
      ...(pay?.parkingArea ? { parkingArea: pay.parkingArea } : l.payment?.parkingArea ? { parkingArea: l.payment.parkingArea } : {}),
      easyPark: (pay?.easyPark ?? []).filter(Boolean),
      payStay: [...new Set((pay?.payStay ?? []).map((z) => z.zone).filter(Boolean))],
      ...(l.patrolZone ? { patrolZone: l.patrolZone } : {}),
      ...(loc ? { lat: loc.latitude, lng: loc.longitude, accuracyM: loc.accuracy } : {}),
    },
    vehicle: {
      registration: scan.plate,
      registrationState: args.vehicle.registrationState || 'VIC',
      registrationType: args.vehicle.registrationType.trim(),
      make: args.vehicle.make.trim(),
      type: args.vehicle.bodyType.trim(),
      colour: args.vehicle.colour.trim(),
      plateReentry: { second: normalisePlate(args.plateSecondEntry.plate), matched: true, at: iso(args.plateSecondEntry.at) },
      ocrText: scan.ocrText,
      corrected: scan.corrected,
      plateCheckedOnVehicle: false,
      ...(lookalike ? { lookalike: { readAs: lookalike.readAs, candidatePlate: lookalike.candidatePlate, source: lookalike.source, choice: lookalike.choice, decidedAt: iso(lookalike.decidedAt) } } : {}),
    },
    offence: {
      suggestedCode: offer.code,
      ...(scan.meta.timingLocation ? { decisionRule: 'time_first' as const } : {}),
      paidToGraceMinutes: PAID_TO_GRACE_MINUTES,
      basis: offer.basis,
      // Internal 702 classification (702 / 702e): derived from the payment check, locked, never on the notice.
      ...(offer.code === '702'
        ? {
            internalVariant: offer.internalVariant ?? 'unknown',
            variantSource: 'derived',
            variantBasis: {
              ...(payment?.paidFrom !== undefined ? { paidFrom: iso(payment.paidFrom) } : {}),
              ...(payment?.paidTo !== undefined ? { paidTo: iso(payment.paidTo) } : {}),
              ...(payment ? { checkedAt: iso(payment.checkedAt) } : {}),
              ...(shortfallMinutes(payment?.paidTo, scan.meta.capturedAt) !== null ? { shortfallMinutes: shortfallMinutes(payment?.paidTo, scan.meta.capturedAt) } : {}),
            },
          }
        : {}),
      restrictionCode: o.restrictionCode,
      spaceType: o.redSign ? 'no_parking' : o.paymentOnly ? (isTicket(r) ? 'ticket_all_day' : 'meter_all_day') : r ? spaceTypeOf(r) : 'timed',
      limitMinutes: o.limitMinutes,
      graceMinutes: o.graceMinutes,
      ...(o.concession ? { concession: o.concession.kind } : {}),
    },
    times: { timeFrom: iso(offer.timeFrom), timeTo: iso(scan.meta.capturedAt), firstSightingAt: iso(o.startedAt), scanAt: iso(scan.meta.capturedAt) },
    ...(payment
      ? {
          payment: {
            status: payment.status,
            source: payment.source,
            ...(payment.sourceRef ? { sourceRef: payment.sourceRef } : {}),
            ...(payment.paidFrom !== undefined ? { paidFrom: iso(payment.paidFrom) } : {}),
            ...(payment.paidTo !== undefined ? { paidTo: iso(payment.paidTo) } : {}),
            checkedAt: iso(payment.checkedAt),
            checkedBy: payment.checkedBy,
            ...(payment.method ? { method: payment.method } : {}),
            ...(payment.lastValidPayment
              ? { lastValidPayment: { source: payment.lastValidPayment.source, sourceRef: payment.lastValidPayment.sourceRef, ...(payment.lastValidPayment.segmentId ? { segmentId: payment.lastValidPayment.segmentId } : {}), ...(payment.lastValidPayment.side ? { side: payment.lastValidPayment.side } : {}), paidFrom: iso(payment.lastValidPayment.paidFrom), paidTo: iso(payment.lastValidPayment.paidTo) } }
              : {}),
          },
        }
      : {}),
    evidence: allEvidence,
    notesTemplate: notesTemplate({ offer, observation: o, scanAt: scan.meta.capturedAt, code: o.restrictionCode, payment, lookalike }),
    sighting: {
      observationId: o.id,
      scanId: scan.id,
      scanCount: o.scanCount,
      ...(scan.alertDismissal ? { alertDismissal: { reason: scan.alertDismissal.reason, at: iso(scan.alertDismissal.at) } } : {}),
      ...(scan.positionCheck ? { positionCheck: { samePosition: scan.positionCheck.answer === 'same', at: iso(scan.positionCheck.at) } } : {}),
    },
  };
  // Labelled with the lowest version that describes it, so a hand-off with no 1.1 fields still
  // validates against a host that only knows 1.0 (docs/INFRINGEMENT-CONTRACT.md).
  return { schemaVersion: minimumHandoffVersion(body), ...body };
}

export function openPermitSighting(scan: ScanRecord): boolean {
  return scan.outcome === 'permit_unconfirmed' && !scan.alertDismissal && !scan.warning &&
    (!scan.infringement || scan.infringement.status === 'cancelled');
}

/**
 * 728 at a permit-zone check (owner 15/12/2026; hand-off contract 1.2): the pre-fill for the wizard.
 * The offence is at the scan, so time from and time to are the scan time; there is no timing
 * (`sighting.observationId` null) and no payment. `permitsOnRecord`: permits held for the plate,
 * none counting here. `checkedAt`: when the officer checked the vehicle for a displayed permit.
 */
export function buildPermitZoneHandoff(args: {
  handoffId: string;
  /** The permit zone list, or the timed kerb that is a permit zone at this time. */
  list: PermitZoneList | TimedList;
  zone: { councilCode: string; rpa: string };
  scan: ScanRecord;
  permitsOnRecord: number;
  checkedAt: number;
  officerNumber: string;
  device: string;
  vehicle: VehicleDetails;
  plateSecondEntry: { plate: string; at: number };
}): InfringementHandoff {
  if (plateReentry(args.scan.plate, args.plateSecondEntry.plate) !== 'match') throw new Error('The licence plate entries do not match.');
  if (!openPermitSighting(args.scan)) throw new Error('Only a permit-zone check with no valid permit can become a 728.');
  if (args.scan.captureMethod === 'typed') throw new Error('Capture a photo before issuing an infringement.');
  const { list: l, scan } = args;
  const segment = scan.meta.segment ?? l.segment;
  const loc = scan.meta.location;
  const at = scan.meta.capturedAt;
  const pay = scan.meta.payment;
  const lookalike = actedLookalike(scan.lookalikes);
  const zoneText = args.zone.rpa ? `permit zone (area ${args.zone.rpa})` : 'permit zone';
  const body: HandoffBody = {
    handoffId: args.handoffId,
    source: 'platewatch',
    officerNumber: args.officerNumber,
    device: args.device,
    location: {
      listId: l.id,
      ...(l.type === 'timed' && l.displayId ? { displayId: l.displayId } : {}),
      ...(l.externalId ? { externalId: l.externalId } : {}),
      street: segment.street,
      fromStreet: segment.fromStreet,
      toStreet: segment.toStreet,
      side: segment.side,
      ...(segment.suburb ? { suburb: segment.suburb } : {}),
      ...(pay?.parkingArea ? { parkingArea: pay.parkingArea } : l.type === 'timed' && l.payment?.parkingArea ? { parkingArea: l.payment.parkingArea } : {}),
      easyPark: (pay?.easyPark ?? []).filter(Boolean),
      payStay: [...new Set((pay?.payStay ?? []).map((z) => z.zone).filter(Boolean))],
      ...(l.patrolZone ? { patrolZone: l.patrolZone } : {}),
      ...(loc ? { lat: loc.latitude, lng: loc.longitude, accuracyM: loc.accuracy } : {}),
    },
    vehicle: {
      registration: scan.plate,
      registrationState: args.vehicle.registrationState || 'VIC',
      registrationType: args.vehicle.registrationType.trim(),
      make: args.vehicle.make.trim(),
      type: args.vehicle.bodyType.trim(),
      colour: args.vehicle.colour.trim(),
      plateReentry: { second: normalisePlate(args.plateSecondEntry.plate), matched: true, at: iso(args.plateSecondEntry.at) },
      ocrText: scan.ocrText,
      corrected: scan.corrected,
      plateCheckedOnVehicle: false,
      ...(lookalike ? { lookalike: { readAs: lookalike.readAs, candidatePlate: lookalike.candidatePlate, source: lookalike.source, choice: lookalike.choice, decidedAt: iso(lookalike.decidedAt) } } : {}),
    },
    offence: {
      suggestedCode: '728',
      basis: 'no_valid_permit',
      restrictionCode: scan.meta.restriction?.code ?? 'PZ',
      spaceType: 'permit_zone',
      permitCheck: {
        permitsOnRecord: Math.max(0, Math.floor(args.permitsOnRecord)),
        checkedAt: iso(args.checkedAt),
        zone: { councilCode: args.zone.councilCode, rpa: args.zone.rpa },
      },
    },
    times: { timeFrom: iso(at), timeTo: iso(at), scanAt: iso(at) },
    evidence: [{
      scanId: scan.id,
      role: 'current_scan' as const,
      capturedAt: iso(at),
      sha256: scan.sha256,
      mime: 'image/jpeg' as const,
      ...(loc ? { lat: loc.latitude, lng: loc.longitude, accuracyM: loc.accuracy } : {}),
    }],
    notesTemplate: [
      `Parked in ${zoneText} at ${hms(at)}.`,
      args.permitsOnRecord ? `${args.permitsOnRecord} permit${args.permitsOnRecord === 1 ? '' : 's'} on record for ${scan.plate}, none valid here.` : `No permit on record for ${scan.plate}.`,
      `Vehicle checked for a displayed permit at ${hms(args.checkedAt)}: none valid.`,
      ...(lookalike ? [`Plate read as ${lookalike.readAs}; linked to ${lookalike.candidatePlate} by officer at ${hms(lookalike.decidedAt)}.`] : []),
    ].join(' '),
    sighting: { observationId: null, scanId: scan.id, scanCount: 1 },
  };
  return { schemaVersion: minimumHandoffVersion(body), ...body };
}

/** The wizard's result as the record kept on the scan (shared by timed offences and 728). */
export function infringementRecordOf(handoff: InfringementHandoff, result: InfringementResult & { number: string }): InfringementRecord {
  const suggested = handoff.offence.suggestedCode;
  const code = isOffenceCode(result.offenceCode) ? result.offenceCode : suggested;
  return {
    status: result.status === 'issued' ? 'issued' : 'cancelled',
    sync: result.sync ?? 'pending',
    pinSource: 'device',
    handoffId: handoff.handoffId,
    number: result.number,
    offenceCode: code,
    offenceOverridden: code !== suggested,
    // A host that returns no times: derive them from the hand-off by the same rule as the wizard.
    // A result with times is kept as signed: one issued before 15/12/2026 has no offence time.
    ...(result.timeFrom !== undefined
      ? { timeFrom: result.timeFrom, ...(result.offenceAt !== undefined ? { offenceAt: result.offenceAt } : {}), ...(result.timeTo !== undefined ? { timeTo: result.timeTo } : {}) }
      : {
          timeFrom: Date.parse(timeFromFor(handoff)),
          offenceAt: Date.parse(offenceAtFor(handoff, code)),
          ...(result.timeTo !== undefined ? { timeTo: result.timeTo } : code === '701' && result.issuedAt !== undefined ? { timeTo: result.issuedAt } : {}),
        }),
    ...(result.issuedAt !== undefined ? { issuedAt: result.issuedAt } : {}),
    officerNumber: handoff.officerNumber,
    ...(code === '702' ? { internalVariant: variantFor(handoff, '702') } : {}),
  };
}

/** 728: store the wizard's result on the permit-zone scan (there is no timing to close). */
export function applyPermitZoneResult(scan: ScanRecord, handoff: InfringementHandoff, result: InfringementResult): ScanRecord {
  return result.number ? { ...scan, infringement: infringementRecordOf(handoff, { ...result, number: result.number }) } : scan;
}

/** Requirements §11: store the wizard's result on the scan and close the timing as issued. */
/** The wizard issued a number but its sighting changed or was deleted meanwhile: the officer must note the number. */
export function notAttached(number: string): string {
  return `infringement ${number} was issued, but its sighting changed while the wizard was open, so it is not attached. Note the number and record it against the correct sighting.`;
}

export function applyInfringementResult(args: { scan: ScanRecord; observation: Observation; handoff: InfringementHandoff; result: InfringementResult; now?: number }): {
  scan: ScanRecord;
  observation: Observation;
} {
  const { scan, observation, handoff, result } = args;
  if (!result.number) return { scan, observation };
  const record = infringementRecordOf(handoff, { ...result, number: result.number });
  const issuedAt = result.issuedAt ?? args.now ?? Date.now();
  return {
    scan: { ...scan, infringement: record },
    observation: result.status === 'issued' ? { ...observation, status: 'issued', closedAt: issuedAt } : observation,
  };
}

/** I-N as printed: `OOOOO YYMMDD SSS TTTT CC`. */
export function formatInfringementNumber(n: string): string {
  return n.length === 20 ? `${n.slice(0, 5)} ${n.slice(5, 11)} ${n.slice(11, 14)} ${n.slice(14, 18)} ${n.slice(18)}` : n;
}

export { OFFENCE_LABEL };
