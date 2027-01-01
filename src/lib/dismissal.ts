/**
 * Officer decisions after a vehicle check: dismissing an overstay alert with a reason, and the
 * plate tags (known disability / emergency vehicles) a dismissal leaves behind.
 *
 * A disability permit and an emergency services vehicle are not tied to a plate, so the
 * officer confirms them by looking at the vehicle. The tag only prompts that check on later days:
 *   Confirmed → tag kept, scan recorded; emergency: no timer; disability: timed against twice the
 *               allowance (the prescribed time in disability-only spaces).
 *   Dismiss   → not confirmed at the vehicle check, tag removed, scan recorded, timer applied.
 *
 * A disability permit doubles the allowance in timed and paid + timed spaces. Dismissing an
 * overstay for one therefore re-times the vehicle against 2 × the allowance rather than closing
 * the timing; if it is over even that, the overstay stands.
 */
import { disabilityDoubles, isDisabilityOnlyRestriction, withDisabilityConcession, type PermitScope } from './engine';
import { formatCountdown, formatIsoDate, localDateString } from './time';
import { tagSeenDay } from './visitorTag';
import { issueLockedMs, type OffenceOffer } from './offence';
import type { DismissReason, Observation, OfficialWarning, PlateFlag, PlateFlagKind, ScanRecord } from './types';
import { plateKey } from './plate';

/**
 * Dismissal reasons (owner direction 30/11/2026), offered on an overstay, on a no-payment result
 * and before a timing starts. `paidOnly`: only where payment is required.
 */
export const DISMISS_REASONS: readonly { reason: DismissReason; label: string; hint: string; flag?: PlateFlagKind; paidOnly?: boolean; offenceOnly?: boolean; permitZoneOnly?: boolean; redSignOnly?: boolean }[] = [
  // Owner 27/12/2026: a red sign (Clearway, No Stopping, No Parking) in force.
  { reason: 'allowed_to_stop', label: 'Allowed to stop', hint: 'This vehicle may stop here, for example a taxi or bus setting down or picking up. The sighting is kept. No tag.', redSignOnly: true },
  { reason: 'ticket_displayed', label: 'Ticket displayed', hint: 'A paid ticket on the vehicle: no payment offence; the timed sighting continues. No tag.', paidOnly: true },
  { reason: 'disability_permit', label: 'Disability permit displayed', hint: 'Allowance doubled; timing continues. Plate is tagged: from tomorrow each scan asks you to check for a displayed permit.', flag: 'disability' },
  { reason: 'permit_displayed', label: 'Permit displayed', hint: 'A resident permit displayed on the vehicle (not every permit is digital yet). No timer. Plate is tagged: from tomorrow each scan asks you to check for the permit.', flag: 'permit' },
  { reason: 'emergency_vehicle', label: 'Police / emergency vehicle', hint: 'No timer. Plate is tagged: from tomorrow each scan asks you to check the vehicle.', flag: 'emergency' },
  // Owner 15/12/2026: on an offence alert (701, 702 or 728) only.
  { reason: 'driver_returned', label: 'DRTV · driver returned to vehicle', hint: 'The driver returned before the infringement was issued. No infringement; the timing closes. No tag.', offenceOnly: true },
  { reason: 'warning', label: 'Official warning', hint: 'An official warning for this offence, no infringement issued. Saved to the vehicle\'s record history; the timing closes.', offenceOnly: true },
  // Field report 22/12/2026: a permit-zone (728) flag, dismissed at the vehicle. No timer either way.
  { reason: 'visitor_permit', label: 'Visitor permit displayed', hint: 'A visitor permit for this area displayed on the vehicle. No 728; the read is kept. Plate is tagged: its next alert in this area asks you to check for the permit.', permitZoneOnly: true },
  { reason: 'rpa_displayed', label: 'Physical RPA displayed (not yet digital)', hint: 'Enter the permit details. No 728 when the permit covers this area; the permit is kept for later scans.', permitZoneOnly: true },
];

/**
 * A dismissal that ends the alert, so no offence is offered on that scan any more. A disability
 * permit (2 × allowance) and a displayed ticket (payment only) keep the timing: a 701 can stand.
 */
export const dismissalEndsAlert = (reason: DismissReason | undefined): boolean => !!reason && reason !== 'disability_permit' && reason !== 'ticket_displayed';

/** Reasons that need an offence on the scan (DRTV, official warning). */
export const OFFENCE_DISMISS_REASONS: readonly DismissReason[] = DISMISS_REASONS.filter((r) => r.offenceOnly).map((r) => r.reason);

/**
 * The reasons offered: in a statutory restriction only an emergency vehicle; "Ticket displayed" only
 * where payment is required and never for an overstay (a ticket does not lift the time limit).
 * Owner 15/12/2026: DRTV and an official warning wherever an offence is offered (`offence`),
 * statutory restrictions included (officer discretion, not an exemption). A permit-zone flag
 * (728, `permitZone`) offers those two (with an offence) and, field report 22/12/2026, a displayed
 * visitor permit or physical RPA. A red sign (`redSign`, owner 27/12/2026) also offers "Allowed to stop".
 */
export function dismissReasonsFor(ctx: { paid: boolean; overstay: boolean; statutory: boolean; offence?: boolean; permitZone?: boolean; redSign?: boolean }) {
  return DISMISS_REASONS.filter((x) => x.redSignOnly
    ? !!ctx.redSign
    : x.offenceOnly
    ? !!ctx.offence
    // Field report 22/12/2026: a permit-zone flag offers visitor permit and physical RPA, whether or
    // not a 728 can be started on this handset.
    : x.permitZoneOnly
      ? !!ctx.permitZone
      : !ctx.permitZone && (!ctx.statutory || x.reason === 'emergency_vehicle') && (!x.paidOnly || (ctx.paid && !ctx.overstay)));
}

export const DISMISS_LABEL: Record<DismissReason, string> = Object.fromEntries(DISMISS_REASONS.map((r) => [r.reason, r.label])) as Record<DismissReason, string>;

/** The on-screen message when a tagged plate is scanned on a later day. */
export const FLAG_MESSAGE: Record<PlateFlagKind, string> = {
  emergency: 'Known police / emergency vehicle — check vehicle',
  disability: 'Previous disability permit vehicle — check vehicle for displayed permit',
  px2: 'PX2 permit vehicle — check vehicle for displayed permit',
  permit: 'Previous resident permit vehicle — check vehicle for displayed permit',
  visitor: 'Previous visitor permit vehicle — check vehicle for displayed permit',
};

/** The check a tag asks for in a permit zone, with the 728 alert. */
export const zoneTagText = (f: PlateFlag): string =>
  f.kind === 'visitor' ? `Visitor permit seen here ${formatIsoDate(tagSeenDay(f))} · check for one today` : FLAG_MESSAGE[f.kind];

export const FLAG_LABEL: Record<PlateFlagKind, string> = {
  emergency: 'Police / emergency vehicle',
  disability: 'Disability permit vehicle',
  px2: 'PX2 permit vehicle',
  permit: 'Resident permit displayed',
  visitor: 'Visitor permit displayed',
};

/** What "Confirmed" does at a known-vehicle check, by tag kind. */
export const FLAG_CONFIRM_HINT: Record<PlateFlagKind, string> = {
  disability: 'Permit displayed · double allowance',
  px2: 'PX2 permit displayed · double allowance',
  permit: 'Resident permit displayed · no timer',
  visitor: 'Visitor permit displayed · no 728',
  emergency: 'Authorised vehicle · no timer',
};

/** A PX2 permit gives no access to a disability-only space (owner direction 09/12/2026). */
export const PX2_DISABILITY_SPACE_TEXT = 'Disability-only space: a PX2 permit gives no access here. The signed time applies.';

/** Where a permit applies here, for the permit pop-up. */
export const PERMIT_SCOPE_TEXT: Record<PermitScope, string> = {
  applies: 'Applies here',
  payment_only: 'Payment exempt · time limit applies',
  other_area: 'Other area',
  unknown: 'Area unconfirmed',
};

/** Why "Disability permit displayed" cannot clear this overstay, or null when it can. */
export function disabilityBlocked(observation: Observation, capturedAt: number, description = ''): 'disability_only' | 'not_eligible' | 'over_double' | null {
  if (observation.concession) return 'over_double';
  if (!disabilityDoubles(observation.restrictionCode, description)) return isDisabilityOnlyRestriction(observation.restrictionCode, description) ? 'disability_only' : 'not_eligible';
  const doubled = withDisabilityConcession(observation);
  return capturedAt - doubled.startedAt >= (doubled.limitMinutes + doubled.graceMinutes) * 60_000 ? 'over_double' : null;
}

export const DISABILITY_BLOCKED_TEXT: Record<NonNullable<ReturnType<typeof disabilityBlocked>>, string> = {
  disability_only: 'Disability-only space: the prescribed time applies, the permit does not extend it.',
  not_eligible: 'A disability permit does not apply in this restriction.',
  over_double: 'Over twice the allowance: the overstay stands even with a disability permit.',
};

/**
 * Dismiss an alert (overstay or no payment). The scan keeps the reason; a disability, permit or
 * emergency reason tags the plate, confirmed for today.
 * - Ticket displayed: no payment offence on this timing; the timing continues.
 * - Disability permit displayed: the timing continues against twice the allowance.
 * - Emergency vehicle / permit displayed: the timing closes as dismissed, so the plate is not
 *   re-alerted this restriction period.
 */
export function applyDismissal(args: { scan: ScanRecord; observation: Observation; reason: DismissReason; at: number; where?: PlateFlag['where']; offence?: OffenceDismissal }): {
  scan: ScanRecord;
  observation: Observation;
  flag?: PlateFlag;
} {
  const { scan, observation, reason, at } = args;
  const kind = DISMISS_REASONS.find((r) => r.reason === reason)?.flag;
  return {
    scan: args.offence ? offenceDismissedScan(scan, reason, at, args.offence) : { ...scan, alertDismissal: { reason, at } },
    observation:
      reason === 'disability_permit'
        ? withDisabilityConcession(observation)
        : reason === 'ticket_displayed'
          ? { ...observation, paymentWaived: 'ticket' }
          : { ...observation, status: 'dismissed', dismissReason: reason, closedAt: at },
    ...(kind
      ? { flag: { key: plateKey(scan.plate), plate: scan.plate, kind, createdAt: at, sourceScanId: scan.id, confirmedDay: localDateString(scan.meta.capturedAt),
          // A displayed resident permit is only checked again where it applies.
          ...(kind === 'permit' && args.where ? { where: args.where } : {}) } }
      : {}),
  };
}

/** The offence dismissed with DRTV or a warning: its code, time from, and who dismissed it. */
export interface OffenceDismissal {
  code: OfficialWarning['offenceCode'];
  timeFrom: number;
  officerNumber: string;
}

/**
 * The scan after an offence alert was dismissed with DRTV or an official warning (owner 15/12/2026):
 * the reason with the offence code, and for a warning the warning itself.
 */
export function offenceDismissedScan(scan: ScanRecord, reason: DismissReason, at: number, offence: OffenceDismissal): ScanRecord {
  return {
    ...scan,
    alertDismissal: { reason, at, offenceCode: offence.code },
    ...(reason === 'warning' ? { warning: { offenceCode: offence.code, timeFrom: offence.timeFrom, at, officerNumber: offence.officerNumber } } : {}),
  };
}

/**
 * Why a warning cannot be recorded, or null: it is logged against the officer, and in No Parking it
 * opens when the infringement does (owner 27/12/2026).
 */
export function warningBlocked(officerNumber: string, offer?: Pick<OffenceOffer, 'issueFrom'>, now = Date.now()): string | null {
  const locked = issueLockedMs(offer, now);
  if (locked) return `Official warning opens in ${formatCountdown(locked)}.`;
  return officerNumber.trim() ? null : 'Set your officer number in Settings to record a warning.';
}

/** "Official warning · 701 · 12/12/2026", for the vehicle's later scans. */
export function warningText(w: Pick<OfficialWarning, 'offenceCode' | 'at'>, date: (ms: number) => string): string {
  return `Official warning · ${w.offenceCode} · ${date(w.at)}`;
}

/** Tag after the officer confirmed the vehicle on a later day. */
export function confirmFlag(flag: PlateFlag, capturedAt: number): PlateFlag {
  return { ...flag, confirmedDay: localDateString(capturedAt) };
}
