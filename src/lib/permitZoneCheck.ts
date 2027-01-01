/**
 * Permit-zone flags after the read (field report 22/12/2026, owner):
 *
 * - A kerb coded PZ (a permit zone list, PZ hours, or a restriction row coded PZ) is checked by
 *   permit, never timed. A vehicle with no permit applying here is "Permit unconfirmed": the 728
 *   flag. It is a prompt for the officer; nothing here issues an infringement. A 728 still needs
 *   the officer's plate re-entry and the wizard (buildPermitZoneHandoff), so a read alone never
 *   drives one.
 * - The officer can dismiss the flag at the vehicle for a displayed visitor permit, or for a
 *   physical RPA not yet on the digital permit list. An RPA dismissal takes the permit's details
 *   (number, area, valid to; valid from optional) and is accepted only when they cover this zone.
 *   Who dismissed it, when and why are kept; the scan's outcome stays as read.
 * - A permit can be added to a plate already scanned (from its record). The plate's zone status is
 *   checked again with the permit held, at the scan's own time.
 *
 * Pure: no storage, no UI.
 */
import { findPermits, kerbAreas, type PermitHit } from './engine';
import { FLAG_LABEL } from './dismissal';
import { fieldPermitBlockedBy, fieldPermitError, fieldPermitFlag, fieldPermitList, replacesPermitTag, type FieldPermitInput } from './fieldPermit';
import { openPermitSighting } from './infringement';
import { parseAreas, permitTypesOf, permitValidity, validPermitDate } from './permit';
import type { DisplayedPermit, PermitZoneList, PlateFlag, PlateList, ScanRecord } from './types';

/** `emergency_vehicle`: a tagged police / emergency vehicle, confirmed at the vehicle. */
export type PermitZoneDismissReason = 'visitor_permit' | 'rpa_displayed' | 'emergency_vehicle';

/**
 * The permit zone a scan was checked against, entirely from its capture: signs and accepted areas
 * can change later, and a permit added afterwards is checked against the zone as it was (Codex
 * review on #144). Scans captured before accepted areas were recorded check the primary area only.
 * `list` gives only the name. Null when the scan was not a permit-zone check.
 */
export function scanPermitZone(scan: Pick<ScanRecord, 'listId' | 'meta'>, list?: PlateList | null): PermitZoneList | null {
  const z = scan.meta.permitZone;
  if (!z) return null;
  const same = list && list.id === scan.listId && (list.type === 'permit_zone' || list.type === 'timed') ? list : null;
  const accepted = z.acceptedAreas?.length ? { acceptedAreas: [...z.acceptedAreas] } : {};
  return {
    type: 'permit_zone', id: scan.listId, name: same?.name ?? 'Permit zone', notes: '', createdAt: 0, updatedAt: 0,
    segment: z.segment, councilCode: z.councilCode, rpa: z.rpa, ...accepted, ...(z.schedule?.length ? { schedule: z.schedule } : {}),
  };
}

/** A permit held for the plate that is valid at the scan time and applies in this zone. */
export function applyingPermit(hits: readonly PermitHit[]): PermitHit | undefined {
  return hits.find((h) => h.validity === 'valid' && !h.notYetValid && h.scope === 'applies');
}

/** The exemption kept on a scan for a permit that applies here. */
export function zoneExemption(hit: PermitHit): NonNullable<ScanRecord['exemption']> {
  return { by: 'permit', permitNo: hit.entry.permitNo, listName: hit.list.name, status: `${hit.validity} · ${hit.scope}${hit.basis ? ` · ${hit.basis}` : ''}` };
}

/**
 * A permit on record that the lists alone cannot settle, which the officer can confirm at the
 * vehicle (owner 27/12/2026: the sheet offered only "Record unconfirmed"): its dates are not held,
 * its council or type is not held, or it is a border permit of this zone's area (`border`, 12B in
 * area 12). Whatever is held must agree: never an expired permit, one not started, or one for
 * another area or council (Codex review on #191). Null when it cannot be confirmed.
 */
export function officerConfirmable(hit: PermitHit, zone: Pick<PermitZoneList, 'councilCode' | 'rpa' | 'acceptedAreas'>, at: number): 'details' | 'border' | null {
  const { entry } = hit;
  if (hit.validity === 'expired' || hit.notYetValid) return null;
  // Each usable date counts by itself: a bad start date does not hide a known expiry, nor the reverse.
  if (validPermitDate(entry.validTo) && permitValidity({ ...entry, validFrom: '' }, at).status === 'expired') return null;
  if (validPermitDate(entry.validFrom) && permitValidity({ ...entry, validTo: '' }, at).notYetValid) return null;
  if (hit.scope === 'applies') return hit.validity === 'unverified' ? 'details' : null;
  const here = zone.councilCode.toLowerCase();
  const otherCouncil = (c: string | undefined) => !!c && !!here && c.toLowerCase() !== here;
  if (otherCouncil(entry.council?.code)) return null;
  // Foreshore and street permits do not go by area.
  const types = permitTypesOf(entry);
  if (types.length && !types.some((t) => t === 'RPA' || t === 'CS' || t === 'RP')) return null;
  const areas = parseAreas(entry.rpa ?? '');
  if (!areas.length) return hit.scope === 'unknown' ? 'details' : null;
  const zoneAreas = kerbAreas(zone).map((a) => a.area);
  const held = areas.filter((a) => !otherCouncil(a.council)).map((a) => a.area);
  if (held.some((a) => zoneAreas.includes(a))) return 'details';
  return held.some((a) => /B$/.test(a) && zoneAreas.some((z) => z.replace(/B$/, '') === a.slice(0, -1))) ? 'border' : null;
}

/** Why a permit-zone flag cannot be dismissed (or a permit added) on this scan, or null. */
export function permitZoneFlagClosed(scan: ScanRecord): string | null {
  if (!scan.meta.permitZone && scan.outcome !== 'permit_unconfirmed') return 'This scan was not a permit-zone check.';
  if (scan.infringement && scan.infringement.status !== 'cancelled') return 'This scan has an issued notice. Review the record.';
  if (!openPermitSighting(scan)) return 'This permit-zone flag is already closed.';
  return null;
}

/**
 * Dismiss a permit-zone flag for a displayed visitor permit (details optional) or a physical RPA
 * (number, area and valid to required). The outcome stays as read; the dismissal says why no 728
 * followed, who decided and when. Throws when the flag is closed or the RPA details are missing.
 */
export function permitZoneDismissal(args: { scan: ScanRecord; reason: PermitZoneDismissReason; at: number; officerNumber: string; permit?: DisplayedPermit }): ScanRecord {
  const closed = permitZoneFlagClosed(args.scan);
  if (closed) throw new Error(closed);
  const p = cleanPermit(args.permit);
  if (args.reason === 'rpa_displayed' && (!p?.permitNo || !p.area || !p.validTo)) throw new Error('Enter the RPA number, area and valid-to date.');
  return {
    ...args.scan,
    alertDismissal: { reason: args.reason, at: args.at, offenceCode: '728', ...(args.officerNumber ? { officerNumber: args.officerNumber } : {}), ...(p ? { permit: p } : {}) },
  };
}

function cleanPermit(p: DisplayedPermit | undefined): DisplayedPermit | undefined {
  if (!p) return undefined;
  const out: DisplayedPermit = {};
  for (const k of ['permitNo', 'area', 'validFrom', 'validTo'] as const) {
    const v = p[k]?.trim();
    if (v) out[k] = k === 'permitNo' || k === 'area' ? v.toUpperCase().replace(/\s+/g, '') : v;
  }
  return Object.keys(out).length ? out : undefined;
}

export interface AddedPermit {
  /** The permit as kept for the plate (sent to CommandMAPS; later scans count it). */
  flag: PlateFlag;
  /** The scan, checked again with the permit held. */
  scan: ScanRecord;
  /** The permit, when it applies in this zone at the scan time. */
  hit?: PermitHit;
}

/**
 * Add a displayed permit to a permit-zone scan, at the read or later from its record, and check the
 * plate's zone status again with it held (at the scan's time):
 *   applies, added      → outcome `permit_valid` with the exemption: the 728 flag is cleared
 *   applies, dismissing → outcome kept as read, dismissed `rpa_displayed` with the permit's details
 *   does not apply      → the permit is kept for later scans; the flag stands
 * Throws when the input is incomplete or the scan has an issued notice.
 */
export function addPermitToScan(args: {
  scan: ScanRecord;
  zone: PermitZoneList;
  input: FieldPermitInput;
  at: number;
  /** YYYY-MM-DD on the device. With `afterScan`, the scan's own day is used instead. */
  today: string;
  officerNumber: string;
  /** From the dismiss sheet: "Physical RPA displayed (not yet digital)". */
  dismissAs?: 'rpa_displayed';
  /** From the record after the scan, not at the read. */
  afterScan?: boolean;
  extra?: Pick<NonNullable<ScanRecord['fieldPermit']>, 'photo' | 'read' | 'plateOnPermit'>;
}): AddedPermit {
  const { scan } = args;
  // After the scan, the permit is checked as it stood at the scan, by the engine with its expiry
  // grace (findPermits below): one that has expired since can still clear that scan's flag (Codex
  // review on #144). At the read, an expired permit is refused here.
  const err = fieldPermitError(args.input, args.today, { checkExpiry: !args.afterScan });
  if (err) throw new Error(err);
  if (scan.infringement && scan.infringement.status !== 'cancelled') throw new Error('This scan has an issued notice. Review the record.');
  if (args.dismissAs || args.afterScan) {
    const closed = permitZoneFlagClosed(scan);
    if (closed) throw new Error(closed);
  }
  const flag = fieldPermitFlag(args.input, args.at, scan.id);
  const hit = applyingPermit(findPermits(scan.plate, args.zone, fieldPermitList([flag]), scan.meta.capturedAt));
  const fieldPermit: NonNullable<ScanRecord['fieldPermit']> = {
    permitNo: flag.permit!.number!, addedAt: args.at,
    ...(args.officerNumber ? { officerNumber: args.officerNumber } : {}),
    ...(args.afterScan ? { afterScan: true as const } : {}),
    // The permit as entered, kept on the scan even when it does not become the plate's tag.
    details: {
      council: flag.where?.council ?? '', types: [...(flag.permit?.types ?? [])],
      ...(flag.where?.rpa ? { area: flag.where.rpa } : {}), ...(flag.where?.street ? { street: flag.where.street } : {}),
      ...(flag.permit?.validFrom ? { validFrom: flag.permit.validFrom } : {}), validTo: flag.permit!.expires!,
    },
    ...(args.extra?.photo ? { photo: args.extra.photo } : {}),
    read: args.extra?.read ?? { filled: [], changed: [] },
    plateOnPermit: args.extra?.plateOnPermit ?? 'not_read',
  };
  if (!hit) return { flag, scan: { ...scan, fieldPermit } };
  if (args.dismissAs) {
    const dismissed = permitZoneDismissal({
      scan, reason: args.dismissAs, at: args.at, officerNumber: args.officerNumber,
      permit: { permitNo: flag.permit!.number!, area: flag.where?.rpa ?? args.input.area, validFrom: args.input.validFrom, validTo: args.input.validTo },
    });
    return { flag, hit, scan: { ...dismissed, fieldPermit, exemption: zoneExemption(hit) } };
  }
  return { flag, hit, scan: { ...scan, outcome: 'permit_valid', exemption: zoneExemption(hit), fieldPermit } };
}

/**
 * addPermitToScan as saved (savePermitOnScan in db.ts), with the plate's tag as it is now. `flag` is the
 * tag to keep, or null: a permit running to an earlier date never replaces the plate's current permit
 * tag, and an expired one stays on its scan only (Codex review on #144). `added`: the permit itself.
 */
export function permitToSave(tag: PlateFlag | undefined, today: string, args: Parameters<typeof addPermitToScan>[0]): { scan: ScanRecord; flag: PlateFlag | null; added: PlateFlag; hit?: AddedPermit['hit'] } {
  const blocked = fieldPermitBlockedBy(tag);
  if (blocked) throw new Error(`${args.scan.plate} is now tagged as ${FLAG_LABEL[blocked].toLowerCase()}. That tag is changed in CommandMAPS.`);
  const { flag, ...rest } = addPermitToScan(args);
  return { ...rest, added: flag, flag: replacesPermitTag(tag, flag, today) ? flag : null };
}
