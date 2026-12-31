/**
 * Pure decision engine. Given a confirmed plate, the list being worked and the
 * current state, decide what happens. No I/O — fully unit tested.
 *
 * Timed list workflow: see decideTimed(). Permits, known-vehicle tags and earlier dismissals are
 * shown to the officer, who decides; nothing here issues or waives an offence on its own.
 * Hot lists are always checked (officer safety), whichever list is selected.
 */
import { comparePlates, plateKey, type MatchStrength } from './plate';
import { isPermitZoneCode, periodInForce, permitZoneInForce, restrictionInForce, nextRestrictionStart, type RestrictionInstance } from './restriction';
import { permitStreet } from './streetName';
import { visitorTagEnds } from './visitorTag';
import { allowanceEnd } from './offence';
import { localDateString, timingWindowEnd } from './time';
import type { AllowEntry, AllowList, DismissReason, HotEntry, HotList, Observation, PermitZoneList, PermitType, PlateFlag, PlateFlagKind, PlateList, ScanRecord, StreetSegment, TimedList, TimingLocation } from './types';
import { parseArea, parseAreas, permitDatesInvalid, permitTypesOf, permitValidity, validPermitDate } from './permit';
import { kerbView, type KerbView, type ScanPosition, type SectionAsk } from './kerbSection';
import { fieldPermitList, isFieldPermit } from './fieldPermit';

export interface HotHit {
  list: HotList;
  entry: HotEntry;
  strength: Exclude<MatchStrength, 'none'>;
}

export interface AllowHit {
  list: AllowList;
  entry: AllowEntry;
}

/**
 * A permit held for the plate (CIVICMAPS-PARK-ARCH-001 §5, owner direction 23/11/2026). The officer
 * sees only valid / expired — valid from 00:00 on valid-from until midnight at the end of valid-to —
 * with the same details either way, and where the permit applies here:
 *   applies       RPA: the area matches · RSP / RP: the registered address's street is this segment
 *                 (RP: the officer checks it is directly in front of the street number) · or, for a
 *                 permit with no area or street held, its list is linked to this segment
 *   payment_only  FS: a paid foreshore space in the permit's council — no payment, time limits apply
 *   other_area    held for another area / street / council
 *   unknown       no area or street held and the list is not linked here — the officer checks
 * The officer decides; nothing here exempts on its own.
 */
export type PermitScope = 'applies' | 'payment_only' | 'other_area' | 'unknown';

export interface PermitHit extends AllowHit {
  validity: 'valid' | 'expired' | 'unverified';
  /** Expired because valid-from is still to come. */
  notYetValid: boolean;
  /** Past valid-to but within the two-business-day grace period: still valid. */
  inGrace?: true;
  scope: PermitScope;
  /** The permit type the scope came from (absent for permits held without types). */
  basis?: PermitType;
  /** Linked to this segment through the timed list's allow lists. */
  linked: boolean;
  /**
   * Also holds a foreshore (FS) right in this paid foreshore space: when the officer declines the
   * address exemption of a combined permit (PKCB: RP + FS), payment-only timing is still offered.
   */
  foreshore?: true;
}

export type Decision =
  | { kind: 'timed_exempt'; hit: AllowHit }
  /** Permit(s) held for the plate: show the details; the officer accepts (exempt) or continues with `then`. */
  | { kind: 'timed_permit'; hits: PermitHit[]; then: Decision }
  /**
   * Tagged vehicle on a new day. Confirmed applies `confirmed` (emergency: recorded, no timer;
   * disability: timed against twice the allowance); Dismiss removes the tag and applies `then`.
   */
  | { kind: 'timed_flag_check'; flag: PlateFlag; then: Decision; confirmed: Decision }
  /** Tagged emergency vehicle already confirmed today: recorded without a timer. */
  | { kind: 'timed_flag_exempt'; flag: PlateFlag }
  /** An overstay alert for this plate was dismissed earlier in this restriction period. */
  | { kind: 'timed_dismissed'; observation: Observation; reason: DismissReason }
  | { kind: 'timed_not_in_force'; next: RestrictionInstance | null }
  /** Clearway or No Stopping in force on the whole kerb (owner 27/12/2026): the sign is shown and the sighting recorded; no timer. */
  | { kind: 'red_sign'; instance: RestrictionInstance }
  /** Too close to the end of a sign's section to tell which side the vehicle is on: the officer is asked. Nothing starts. */
  | { kind: 'section_ask'; ask: SectionAsk }
  /** In a bus, taxi or works zone: named and recorded; no timer. */
  | { kind: 'section_zone'; zone: NonNullable<KerbView['zone']> }
  /** `concession`: a confirmed disability permit — the allowance is twice the signed time. */
  | { kind: 'timed_new'; instance: RestrictionInstance; concession?: 'disability' }
  | {
      kind: 'timed_resighting';
      observation: Observation;
      elapsedMs: number;
      remainingMs: number;
      overstay: boolean;
    }
  | { kind: 'timed_possible'; candidates: Observation[]; instance: RestrictionInstance; concession?: 'disability' }
  /**
   * A first sighting not timed yet (scan view, owner direction 30/11/2026): in Single mode or with
   * the camera, where no payment is required, the officer chooses Proceed (timing starts) or
   * Dismiss (a reason). Multi patrol captures start timing straight away.
   */
  | { kind: 'timed_proceed'; then: Extract<Decision, { kind: 'timed_new' }> }
  | { kind: 'zone_permits'; hits: PermitHit[]; tag?: PlateFlag }
  /** `tag`: the plate was seen here with a visitor permit, or is a known emergency vehicle: check it. */
  | { kind: 'permit_unconfirmed'; tag?: PlateFlag }
  | { kind: 'hot_match' }
  | { kind: 'hot_none' }
  | { kind: 'allow_member'; hit: AllowHit; validNow: boolean }
  | { kind: 'allow_none'; possible: AllowEntry[] };

export interface EngineInput {
  at: number;
  plate: string;
  list: PlateList;
  hotLists: readonly HotList[];
  allowLists: readonly AllowList[];
  /** Observations for `list` (timed lists only); any status. */
  observations: readonly Observation[];
  timingLocation?: TimingLocation;
  /**
   * Plate record tags (disability / emergency vehicles), and permits added at the vehicle: pass
   * them for permit zones too, where only the permits count.
   */
  flags?: readonly PlateFlag[];
  /** Where the scan was taken, for signs that cover part of the kerb. Absent: those signs do not act. */
  position?: ScanPosition;
  /** The section a saved scan was in, when it is checked again without its position. */
  sectionId?: string;
}

export interface EngineResult {
  decision: Decision;
  hotHits: HotHit[];
  /** Active observations whose restriction window has closed — persist as expired. */
  expireObservationIds: string[];
}

/** Valid at `at`, including the grace period after the end date (see permitValidity). */
export function isAllowEntryValid(entry: AllowEntry, at: number): boolean {
  return permitValidity(entry, at).status === 'valid';
}

export function findHotHits(plate: string, hotLists: readonly HotList[]): HotHit[] {
  const hits: HotHit[] = [];
  for (const list of hotLists) {
    for (const entry of list.entries) {
      const strength = comparePlates(plate, entry.plate);
      if (strength !== 'none') hits.push({ list, entry, strength });
    }
  }
  const rank = { extreme: 0, high: 1, caution: 2 } as const;
  return hits.sort(
    (a, b) =>
      (a.strength === 'exact' ? 0 : 1) - (b.strength === 'exact' ? 0 : 1) ||
      rank[a.entry.riskLevel] - rank[b.entry.riskLevel],
  );
}

/** Exact-key allow match only — a fuzzy match must never silently exempt a vehicle. */
export function findAllowHit(plate: string, lists: readonly AllowList[], at: number): AllowHit | null {
  const key = plateKey(plate);
  for (const list of lists) {
    for (const entry of list.entries) {
      if (plateKey(entry.plate) === key && isAllowEntryValid(entry, at)) return { list, entry };
    }
  }
  return null;
}

export function resighting(observation: Observation, at: number): Extract<Decision, { kind: 'timed_resighting' }> {
  const elapsedMs = Math.max(0, at - observation.startedAt);
  return {
    kind: 'timed_resighting',
    observation,
    elapsedMs,
    remainingMs: observation.allowanceEndsAt - at,
    overstay: !observation.paymentOnly && at >= allowanceEnd(observation),
  };
}

/**
 * Statutory (red) restrictions — loading, bus and taxi zones, no stopping / parking, clearways,
 * works zones, police vehicles only, except authorised vehicles, NSEGCV (no stopping except goods
 * carrying vehicles). A disability permit, a displayed resident permit or a known-vehicle tag
 * never exempts here, so those options are not offered.
 */
export function isStatutoryRestriction(code: string): boolean {
  return (
    /^\s*(LZ|L\/Z|LOADING|BZ|BUS|TZ|TAXI|NSEGCV|NS\b|NP\b|NO\s*(STOP|PARK)|CW\b|CLEARWAY|WORKS|MC\b)/i.test(code) ||
    // Red signs reserved for particular vehicles: police only, authorised vehicles, goods vehicles.
    /POLICE|AUTHORI[SZ]ED\s+VEHICLES?|EXCEPT\s+GOODS|GOODS\s+(CARRYING\s+)?VEHICLES?/i.test(code)
  );
}

const STREET_TYPES = /\b(street|st|road|rd|avenue|ave|place|pl|lane|ln|parade|pde|drive|dr|crescent|cres|terrace|tce|boulevard|blvd|highway|hwy|way|close|cl|court|ct)\b\.?/g;
const streetKey = (v: string) => v.toLowerCase().replace(STREET_TYPES, '').replace(/[^a-z0-9]/g, '');

/** A foreshore space (FS permits): "Foreshore" in the restriction's sign code or description. */
export const isForeshoreRestriction = (code: string, description = '') => /foreshore/i.test(`${code} ${description}`);

/** The council a timed list belongs to, from its owner-prefixed ID (com-20055 → com), if known. */
function listCouncil(l: TimedList): string | undefined {
  const m = /^(?:\d+-)?([a-z]{2,8})-/.exec(l.displayId ?? l.externalId ?? '');
  return m?.[1];
}

/**
 * Every permit area a kerb accepts: its own (`rpa`, first) and the others it is signed for
 * (`acceptedAreas`, WS7). An area without a council takes the kerb's own area's council.
 */
export function kerbAreas(list: { rpa?: string; acceptedAreas?: readonly string[] }): { area: string; council?: string }[] {
  const own = list.rpa?.trim() ? parseArea(list.rpa) : null;
  const out = own ? [own] : [];
  for (const v of list.acceptedAreas ?? []) {
    if (typeof v !== 'string' || !v.trim()) continue;
    const a = parseArea(v);
    const withCouncil = own?.council && !a.council ? { ...a, council: own.council } : a;
    if (!out.some((x) => x.area === withCouncil.area && x.council === withCouncil.council)) out.push(withCouncil);
  }
  return out;
}

function zoneScope(entry: AllowEntry, zone: PermitZoneList): Pick<PermitHit, 'scope' | 'basis'> {
  const types = permitTypesOf(entry);
  const council = entry.council?.code.toLowerCase();
  if (!types.length || !council) return { scope: 'unknown' };
  if (council !== zone.councilCode) return { scope: 'other_area' };
  const areas = parseAreas(entry.rpa ?? '');
  // An area permit, or a community service / club permit, applies in its own parking area. A
  // resident permit (RP) also applies in a permit zone of its own area: on timed kerbs it applies
  // outside its address only (owner direction 9/12/2026; permit zones unchanged pending decision).
  const areaType = types.includes('RPA') ? 'RPA' : types.includes('CS') ? 'CS' : types.includes('RP') ? 'RP' : null;
  // A border permit covers each of its areas (package 9); the zone accepts its own and its other areas (WS7).
  const zoneAreas = kerbAreas(zone).map((a) => a.area);
  if (areaType && areas.some((area) => zoneAreas.includes(area.area) && (!area.council || area.council === council)))
    return { scope: 'applies', basis: areaType };
  const streets = entry.address?.street ? [entry.address.street] : entry.streets ?? [];
  if (types.includes('RSP') && streets.some((street) => permitStreet(street) === permitStreet(zone.segment.street)))
    return { scope: 'applies', basis: 'RSP' };
  return { scope: 'other_area' };
}

/**
 * Every permit held for the plate on any allow list (exact plate only), with its validity and where
 * it applies here. `restriction` is the one in force (FS needs a foreshore space).
 */
export function findPermits(plate: string, list: TimedList | PermitZoneList, allowLists: readonly AllowList[], at: number, restriction?: { code: string; description: string }): PermitHit[] {
  const key = plateKey(plate);
  const council = list.type === 'timed' ? listCouncil(list) : list.councilCode;
  // The kerb's own area and the other areas it accepts (WS7).
  const listAreas = list.type === 'timed' ? kerbAreas(list) : [];
  const segStreet = streetKey(list.segment.street);
  const hits: PermitHit[] = [];
  for (const a of allowLists) {
    const linked = list.type === 'timed' && list.allowListIds.includes(a.id);
    for (const entry of a.entries) {
      if (plateKey(entry.plate) !== key) continue;
      const { status: validity, notYetValid, inGrace } = permitValidity(entry, at);
      const grace = inGrace ? { inGrace: true as const } : {};
      if (list.type === 'permit_zone') {
        // The end date decides (expired after it and the grace period); a start date is optional.
        const dated = validPermitDate(entry.validTo) && (!entry.validFrom || validPermitDate(entry.validFrom));
        hits.push({ list: a, entry, validity: dated ? validity : 'unverified', notYetValid, ...(dated ? grace : {}), linked, ...zoneScope(entry, list) });
        continue;
      }
      // Areas and foreshore rights are council-scoped: com 7 is not copp 7 (§13).
      const sameCouncil = !entry.council || !council || entry.council.code === council;
      // A border permit covers each of its areas (workplan 17/12/2026, package 9).
      const permitAreas = parseAreas(entry.rpa ?? '');
      const permitArea = permitAreas.length > 0;
      const inArea = permitArea && sameCouncil && listAreas.some((la) => (!la.council || !entry.council || la.council === entry.council.code)
        && permitAreas.some((pa) => pa.area === la.area && (!pa.council || !council || pa.council === council)));
      const rawStreets = [...(entry.streets ?? []), ...(entry.address ? [entry.address.street] : [])].filter((x) => x.trim());
      const streets = rawStreets.map(streetKey).filter(Boolean);
      const onStreet = streets.includes(segStreet) && sameCouncil;
      // Typed street permits (RSP, RP) keep the street type: Smith Street is not Smith Road.
      const onTypedStreet = sameCouncil && rawStreets.some((x) => permitStreet(x) === permitStreet(list.segment.street));
      const types = permitTypesOf(entry);
      const foreshore = types.includes('FS') && sameCouncil && !!restriction && isForeshoreRestriction(restriction.code, restriction.description);
      let scope: PermitScope;
      let basis: PermitType | undefined;
      if (list.noPermitRestrictions) {
        // No residential permit scheme on this segment: only a foreshore right still counts.
        [scope, basis] = foreshore ? ['payment_only', 'FS'] : ['other_area', undefined];
      } else if (types.length) {
        if (types.includes('RPA') && inArea) [scope, basis] = ['applies', 'RPA'];
        else if (types.includes('CS') && inArea) [scope, basis] = ['applies', 'CS'];
        else if (types.includes('RSP') && onTypedStreet) [scope, basis] = ['applies', 'RSP'];
        else if (types.includes('RP') && onTypedStreet) [scope, basis] = ['applies', 'RP'];
        else if (foreshore) [scope, basis] = ['payment_only', 'FS'];
        else scope = 'other_area';
      } else {
        // Held without types (older lists): an area, a street or both; either matching applies.
        const hasScope = !!permitArea || streets.length > 0;
        scope = inArea || onStreet ? 'applies' : hasScope ? 'other_area' : linked ? 'applies' : 'unknown';
      }
      hits.push({ list: a, entry, validity, notYetValid, ...grace, scope, ...(basis ? { basis } : {}), linked, ...(foreshore && basis !== 'FS' ? { foreshore: true as const } : {}) });
    }
  }
  const rank: Record<PermitScope, number> = { applies: 0, payment_only: 1, unknown: 2, other_area: 3 };
  const order = { valid: 0, expired: 1, unverified: 2 };
  return hits.sort((x, y) => (order[x.validity] - order[y.validity]) || rank[x.scope] - rank[y.scope]);
}

/** Restriction code a timing decision is about (for the statutory check). */
function decisionCode(d: Decision): string | null {
  if (d.kind === 'timed_new' || d.kind === 'timed_possible') return d.instance.restriction.code;
  if (d.kind === 'timed_resighting') return d.observation.restrictionCode;
  return null;
}

/** Disability-permit-only spaces: the prescribed time applies, a permit does not double it. */
export function isDisabilityOnlyRestriction(code: string, description = ''): boolean {
  return /DISAB|ACCESSIBLE|\bDIS\b|\bDPP\b/i.test(`${code} ${description}`);
}

/**
 * Whether a disability permit doubles the allowance for this restriction: yes in timed and paid +
 * timed spaces; no in disability-only spaces (prescribed time) and statutory spaces (no exemption).
 */
export function disabilityDoubles(code: string, description = ''): boolean {
  return !isStatutoryRestriction(code) && !isStatutoryRestriction(description) && !isDisabilityOnlyRestriction(code, description);
}

/** Tag kinds whose confirmed permit doubles the allowance: disability and PX2 (owner direction 09/12/2026). */
export function doublesAllowance(kind: PlateFlagKind): boolean {
  return kind === 'disability' || kind === 'px2';
}

/** The observation timed against twice the signed allowance (idempotent). */
export function withDisabilityConcession(o: Observation): Observation {
  if (o.concession) return o;
  const limit = o.limitMinutes * 2;
  return { ...o, limitMinutes: limit, allowanceEndsAt: o.startedAt + limit * 60_000, overstayFlaggedAt: null, concession: { kind: 'disability', baseLimitMinutes: o.limitMinutes } };
}

/** Apply a confirmed disability permit to a timing decision (where the restriction allows it). */
function applyDisability(d: Decision, list: TimedList, at: number): Decision {
  if (d.kind === 'timed_new' || d.kind === 'timed_possible') {
    const r = d.instance.restriction;
    return disabilityDoubles(r.code, r.description) ? { ...d, concession: 'disability' } : d;
  }
  if (d.kind === 'timed_resighting') {
    const r = list.restrictions.find((x) => x.id === d.observation.restrictionId);
    return !d.observation.concession && disabilityDoubles(d.observation.restrictionCode, r?.description) ? resighting(withDisabilityConcession(d.observation), at) : d;
  }
  return d;
}

/**
 * Timed lists, in order:
 *   1. No running clock and no restriction in force          → not in force (nothing to check)
 *   2. Overstay alert dismissed earlier this restriction period → exempt, recorded
 *   3. Tagged vehicle (not in a statutory restriction)          → confirmed today: exempt; else check
 *   4. Permit(s) held for the plate                             → show details; officer decides
 *   5. Running clock → re-sighting; otherwise new sighting
 */
function decideTimed(input: EngineInput, view: KerbView, expireIds: Set<string>): Decision {
  if (view.ask) return { kind: 'section_ask', ask: view.ask };
  const { list } = view;
  const { at, plate } = input;
  const key = plateKey(plate);
  const rest = decideTiming(input, list, expireIds, view.sectionId ?? input.sectionId);
  if (rest.kind === 'timed_not_in_force' && view.zone) return { kind: 'section_zone', zone: view.zone };
  if (rest.kind === 'timed_not_in_force') {
    // No time limit in force, but the kerb is a permit zone now ("PZ at all other times", or a
    // restriction row coded PZ): a permit check for the kerb's area, as on a permit zone list. No
    // timer; with no permit applying it is "Permit unconfirmed", the 728 check.
    if (permitZoneInForce(list, at)) {
      const hits = findPermits(plate, kerbPermitZone(list), input.allowLists, at);
      return zoneDecision(hits, zoneTag(input.flags, key, kerbPermitZone(list), at));
    }
    return rest;
  }

  // A red sign: permits, tags and earlier dismissals neither exempt nor stop the check.
  if (rest.kind === 'red_sign' || isNoParking(rest)) return rest;

  const dismissed = input.observations
    .filter((o) => timingMatches(o, list) && o.status === 'dismissed' && !o.redSign && o.sectionId === sectionOf(rest) && o.key === key && o.windowEndsAt > at && o.startedAt <= at)
    .sort((a, b) => b.startedAt - a.startedAt)[0];
  if (dismissed) return { kind: 'timed_dismissed', observation: dismissed, reason: dismissed.dismissReason ?? 'permit_displayed' };

  const code = decisionCode(rest) ?? '';
  const restrictionId = rest.kind === 'timed_resighting' ? rest.observation.restrictionId : rest.kind === 'timed_new' || rest.kind === 'timed_possible' ? rest.instance.restriction.id : '';
  const description = list.restrictions.find((r) => r.id === restrictionId)?.description ?? '';
  // The sign may be in the code ("NSEGCV 15") or the description ("Except authorised vehicles").
  const statutory = isStatutoryRestriction(code) || isStatutoryRestriction(description);
  const permits = statutory ? [] : findPermits(plate, list, input.allowLists, at, { code, description });
  const afterFlag: Decision = permits.length ? { kind: 'timed_permit', hits: permits, then: rest } : rest;

  const flag = statutory ? undefined : input.flags?.find((f) => f.key === key && flagApplies(f, list, at));
  if (!flag) return afterFlag;
  // Emergency: recorded without a timer. Disability / PX2: timed against twice the allowance in timed
  // spaces (disability-only spaces: the prescribed time; a PX2 permit gives no access to them); a
  // permit pop-up still follows if the plate holds one.
  const check = flagCheck(flag, afterFlag, list, at);
  return flag.confirmedDay === localDateString(at) ? check.confirmed : check;
}

/** The vehicle check a tag asks for; `then` is the decision without the tag. */
export function flagCheck(flag: PlateFlag, then: Decision, list: TimedList, at: number): Extract<Decision, { kind: 'timed_flag_check' }> {
  const permit = then.kind === 'timed_permit' ? then : null;
  const disabled = applyDisability(permit ? permit.then : then, list, at);
  const confirmed: Decision =
    // Emergency vehicle or displayed resident permit confirmed: recorded, no timer.
    !doublesAllowance(flag.kind) ? { kind: 'timed_flag_exempt', flag } : permit ? { ...permit, then: disabled } : disabled;
  return { kind: 'timed_flag_check', flag, then, confirmed };
}

/**
 * A plate tag applies on this kerb: disability, PX2 and emergency tags everywhere (until a listed
 * permit's expiry date); a permit-displayed tag
 * only where that permit applies (owner direction 30/11/2026) — the same parking area (and council),
 * or, for a tag recorded without an area, the same street.
 */
export function flagApplies(flag: PlateFlag, list: TimedList, at?: number): boolean {
  // A tag that came with an impossible date is quarantined until re-entered (review R04).
  if (permitDatesInvalid(flag.permit)) return false;
  // A permit added at the vehicle is a permit held for the plate (fieldPermitList), not a vehicle check.
  if (isFieldPermit(flag)) return false;
  // A permit past its expiry date (entered on the permit list) no longer applies.
  if (at !== undefined && flag.permit?.expires && flag.permit.expires < localDateString(at)) return false;
  // A visitor permit is for the area's permit zones (zoneTag).
  if (flag.kind === 'visitor') return false;
  if (flag.kind !== 'permit') return true;
  if (list.noPermitRestrictions) return false;
  return tagPlaceCovers(flag.where, list, listCouncil(list));
}

/** Whether a tag's place takes in this kerb: the same council and parking area or, without one, street. */
function tagPlaceCovers(w: PlateFlag['where'], list: Pick<TimedList | PermitZoneList, 'rpa' | 'acceptedAreas' | 'segment'>, owner: string | undefined): boolean {
  if (!w) return false;
  const here = list.rpa?.trim() ? parseArea(list.rpa) : null;
  const areasHere = kerbAreas(list).map((a) => a.area);
  const council = here?.council ?? owner;
  // Council-scoped like the permit itself: copp Smith St is not com Smith St, copp 25 not com 25.
  if (w.council && council && w.council !== council) return false;
  if (w.rpa) return !!here && parseAreas(w.rpa).some((a) => areasHere.includes(a.area));
  // Street type kept: a tag for Smith Rd is not one for Smith St.
  return !!w.street && permitStreet(w.street) === permitStreet(list.segment.street);
}

/**
 * The tag to check for in a permit zone (owner 29/12/2026): a visitor permit seen in this area, or a
 * known emergency vehicle. It goes with the 728 alert and never clears it. A disability or PX2 permit
 * counts only in green signed parking (owner 31/12/2026), so those tags say nothing here.
 */
export function zoneTag(flags: readonly PlateFlag[] | undefined, key: string, zone: PermitZoneList, at: number): PlateFlag | undefined {
  return flags?.find((f) => f.key === key && !permitDatesInvalid(f.permit) && (f.kind === 'emergency'
    || (f.kind === 'visitor' && visitorTagEnds(f) >= localDateString(at) && tagPlaceCovers(f.where, zone, zone.councilCode.toLowerCase() || undefined))));
}

const zoneDecision = (hits: PermitHit[], tag: PlateFlag | undefined): Decision =>
  ({ ...(hits.length ? { kind: 'zone_permits' as const, hits } : { kind: 'permit_unconfirmed' as const }), ...(tag ? { tag } : {}) });

/** A timed kerb seen as the permit zone it is at other times: its council and area. */
export function kerbPermitZone(list: TimedList): PermitZoneList {
  // The area code alone (copp-rpa25 → 25), as zoneScope compares it with the permit's area.
  const area = list.rpa?.trim() ? parseArea(list.rpa) : null;
  return {
    type: 'permit_zone', id: list.id, name: list.name, notes: list.notes, createdAt: list.createdAt, updatedAt: list.updatedAt,
    segment: list.segment, councilCode: listCouncil(list) ?? area?.council ?? '', rpa: area?.area ?? '',
    ...(area && list.acceptedAreas?.length ? { acceptedAreas: kerbAreas(list).slice(1).map((a) => a.area) } : {}),
  };
}

/** The part of a side a list covers, or null for the whole side. */
export function extentId(segment: StreetSegment, externalId?: string): string | null {
  const bounds = [segment.subFrom, segment.subTo].map((bound) => bound?.trim().toLowerCase().replace(/\s+/g, ' ') ?? '');
  if (bounds.some(Boolean)) return JSON.stringify(bounds.every(Boolean) ? bounds.sort() : bounds);
  const part = externalId?.trim();
  return part && !part.endsWith(':all') ? part : null;
}

/**
 * The described segment without its side: street and the unordered pair of cross streets, street
 * types and punctuation ignored ("Marlborough St, Woodstock St – dead end"). Identifies a segment
 * on lists that carry no council road segment ID (officer lists, placeholders).
 */
export function describedSegmentKey(segment: Pick<StreetSegment, 'street' | 'fromStreet' | 'toStreet'>): string {
  const a = streetKey(segment.fromStreet ?? '');
  const b = streetKey(segment.toStreet ?? '');
  const street = streetKey(segment.street ?? '');
  return street ? [street, a < b ? `${a}|${b}` : `${b}|${a}`].join('::') : '';
}

export function timingLocation(list: TimedList): TimingLocation {
  // Without a council segment ID, the officer's own list is the only reliable segment identity.
  return { segmentId: list.roadSegmentId?.trim() || list.id, side: list.segment.side,
    parkingAreaId: list.payment?.parkingArea?.trim() || null, extentId: extentId(list.segment, list.externalId),
    segmentKey: describedSegmentKey(list.segment) };
}

/** Older captures can recover a part, and the described segment, from the saved segment. */
export function capturedTimingLocation(scan: ScanRecord | undefined, saved = scan?.meta.timingLocation): TimingLocation | undefined {
  let out = saved;
  if (out && out.extentId === undefined && scan?.meta.segment) {
    const extent = extentId(scan.meta.segment);
    // Old captures without bounds could still belong to an imported part.
    if (extent !== null) out = { ...out, extentId: extent };
  }
  if (out && out.segmentKey === undefined && scan?.meta.segment) out = { ...out, segmentKey: describedSegmentKey(scan.meta.segment) };
  return out;
}

/** Where a timing or a scan was taken: its list and the location captured then. */
export interface Placed {
  listId: string;
  location?: TimingLocation;
}

/**
 * Field test 2026-12-07 item 1.1 (owner): the same segment is the same list, or any list with the
 * same council road segment and side. Lists without a council segment ID (officer lists) are the
 * same segment when the street, the cross streets and the side are the same. Editing a list, a
 * second list under the same name, a parking area or part recorded on one copy and not the other
 * never makes a rescan "elsewhere".
 */
export function sameSegment(a: Placed, b: Placed): boolean {
  if (a.listId === b.listId) return true;
  const la = a.location;
  const lb = b.location;
  // A timing saved before locations were recorded continues on its own list only.
  if (!la || !lb || la.side !== lb.side) return false;
  const councilA = !!la.segmentId && la.segmentId !== a.listId;
  const councilB = !!lb.segmentId && lb.segmentId !== b.listId;
  if (councilA && councilB) return la.segmentId === lb.segmentId;
  return !!la.segmentKey && la.segmentKey === lb.segmentKey;
}

/** The timing continues on this list: it was started on the same segment (see sameSegment). */
export function timingMatches(observation: Observation, list: TimedList, current = timingLocation(list)): boolean {
  return sameSegment({ listId: observation.listId, location: observation.timingLocation }, { listId: list.id, location: current });
}

/** A decision about a No Parking timing. */
export function isNoParking(d: Decision): boolean {
  if (d.kind === 'timed_new' || d.kind === 'timed_possible') return d.instance.restriction.redSign === 'no_parking';
  return d.kind === 'timed_resighting' && d.observation.redSign === 'no_parking';
}

/** The section a timing decision is for; undefined on the rest of the kerb. */
const sectionOf = (d: Decision): string | undefined =>
  d.kind === 'timed_resighting' ? d.observation.sectionId : d.kind === 'timed_new' || d.kind === 'timed_possible' ? d.instance.restriction.sectionId : undefined;

function decideTiming(input: EngineInput, list: TimedList, expireIds: Set<string>, sectionId?: string): Decision {
  const { at, plate } = input;
  const key = plateKey(plate);
  const instance = restrictionInForce(list, at);
  const sign = instance?.restriction.redSign;
  if (instance && sign && sign !== 'no_parking') return { kind: 'red_sign', instance };

  // A No Parking timing and a time-limit timing are apart: each continues only under its own sign.
  // So are timings in a section and on the rest of the kerb.
  const section = instance ? instance.restriction.sectionId : sectionId;
  const active = input.observations.filter(
    (o) => timingMatches(o, list, input.timingLocation) && o.status === 'active' && o.startedAt <= at && !expireIds.has(o.id) && o.redSign === sign && o.sectionId === section,
  );

  const exact = active
    .filter((o) => plateKey(o.plate) === key)
    .sort((a, b) => b.startedAt - a.startedAt)[0];
  if (exact) return resighting(exact, at);

  if (!instance) return { kind: 'timed_not_in_force', next: nextRestrictionStart(list, at) };

  const possible = active.filter((o) => comparePlates(plate, o.plate) === 'possible');
  if (possible.length) return { kind: 'timed_possible', candidates: possible, instance };

  return { kind: 'timed_new', instance };
}

export function evaluate(raw: EngineInput): EngineResult {
  // Permits added at the vehicle (owner 15/12/2026) are checked like the council's permits.
  const field = fieldPermitList(raw.flags);
  const input: EngineInput = field.length ? { ...raw, allowLists: [...raw.allowLists, ...field] } : raw;
  const { at, list } = input;
  const view = list.type === 'timed' ? kerbView(list, at, input.position) : null;
  // Not while the officer is still to say which side of a section's end the vehicle is on.
  const current = view && !view.ask ? restrictionInForce(view.list, at) : null;
  const expireIds = new Set(
    input.observations.filter((o) => o.status === 'active' && (
      o.windowEndsAt <= at || (o.paymentOnly && current && !current.restriction.paymentOnly && o.sectionId === current.restriction.sectionId && list.type === 'timed' && timingMatches(o, list, input.timingLocation))
      // Field report 22/12/2026: a timer started under a restriction row coded PZ (before PZ rows
      // were read as permit zones) is not a time limit. It is closed, kept as recorded, and the
      // vehicle is checked by permit instead; it never becomes a 701.
      || isPermitZoneCode(o.restrictionCode)
    )).map((o) => o.id),
  );
  const hotHits = findHotHits(input.plate, input.hotLists);

  let decision: Decision;
  switch (list.type) {
    case 'permit_zone': {
      // A PZ signed for some days or hours only: outside them the kerb has no restriction.
      if (list.schedule?.length && !periodInForce(list.schedule, at)) {
        decision = { kind: 'timed_not_in_force', next: null };
        break;
      }
      const hits = findPermits(input.plate, list, input.allowLists, at);
      decision = zoneDecision(hits, zoneTag(input.flags, plateKey(input.plate), list, at));
      break;
    }
    case 'timed':
      decision = decideTimed(input, view!, expireIds);
      break;
    case 'hot':
      decision = hotHits.some((h) => h.list.id === list.id) ? { kind: 'hot_match' } : { kind: 'hot_none' };
      break;
    case 'allow': {
      const key = plateKey(input.plate);
      const entry = list.entries.find((e) => plateKey(e.plate) === key);
      decision = entry
        ? { kind: 'allow_member', hit: { list, entry }, validNow: isAllowEntryValid(entry, at) }
        : {
            kind: 'allow_none',
            possible: list.entries.filter((e) => comparePlates(input.plate, e.plate) === 'possible'),
          };
      break;
    }
  }
  return { decision, hotHits, expireObservationIds: [...expireIds] };
}

/** Build a new observation anchored on the first scan. */
export function newObservation(args: {
  id: string;
  list: TimedList;
  plate: string;
  scanId: string;
  at: number;
  instance: RestrictionInstance;
  timingLocation?: TimingLocation;
  /** Disability permit confirmed: allowance twice the signed time. */
  concession?: 'disability';
  /** No payment required (FS permit in a foreshore space): time limits still apply. */
  paymentWaived?: Observation['paymentWaived'];
}): Observation {
  const r = args.instance.restriction;
  const base: Observation = {
    id: args.id,
    listId: args.list.id,
    timingLocation: args.timingLocation ?? timingLocation(args.list),
    plate: args.plate,
    key: plateKey(args.plate),
    firstScanId: args.scanId,
    lastScanId: args.scanId,
    startedAt: args.at,
    restrictionId: r.id,
    ...(r.paymentOnly ? { paymentOnly: true } : {}),
    ...(r.redSign === 'no_parking' ? { redSign: 'no_parking' as const } : {}),
    ...(r.sectionId ? { sectionId: r.sectionId } : {}),
    restrictionCode: r.code,
    limitMinutes: r.limitMinutes,
    graceMinutes: r.graceMinutes,
    allowanceEndsAt: args.at + r.limitMinutes * 60_000,
    windowEndsAt: timingWindowEnd(args.at, args.instance.end),
    status: 'active',
    overstayFlaggedAt: null,
    closedAt: null,
    scanCount: 1,
    ...(args.paymentWaived ? { paymentWaived: args.paymentWaived } : {}),
  };
  return args.concession === 'disability' && disabilityDoubles(r.code, r.description) ? withDisabilityConcession(base) : base;
}

/** The timing decision behind a permit pop-up or known-vehicle check (what "continue" applies). */
export function timingDecision(d: Decision): Decision {
  let x = d;
  while (x.kind === 'timed_permit' || x.kind === 'timed_flag_check') x = x.then;
  return x;
}

/**
 * WF-S27 27h (owner 29/11/2026), as amended by the field test of 2026-12-07 (items 1.1 and 1.2):
 * the plate's running timings on another segment (see sameSegment). They are shown as "Seen
 * elsewhere"; only the officer's confirmation closes them. A timing on the same segment, on any
 * list, is never one of them. Only timings started before this scan's shutter time count.
 */
export function seenElsewhere(observations: readonly Observation[], key: string, here: Placed, at: number): Observation[] {
  return observations.filter((o) => o.status === 'active' && o.key === key && o.startedAt < at
    && !sameSegment({ listId: o.listId, location: o.timingLocation }, here));
}
