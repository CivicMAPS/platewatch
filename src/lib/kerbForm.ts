/**
 * Decisions 3e and 3f (owner 19/12/2026): one kerb list form in the console. It edits a published
 * kerb list and, prefilled from an officer's report, publishes a new one. The fields follow the
 * handset's list form (`src/ui/views/listForm.ts`). This module is shared by the console (the form)
 * and the server (which builds and checks the list again), so both apply the same rules.
 */
import { autoSegmentName } from './displayText';
import { normalisePayment, paymentConfigurationError, prunePaidBy, withPrunedPaidBy } from './payment';
import { allOtherTimes, isAllOtherTimes, isPermitZoneCode, minutesFromCode, spaceTypeOf, validateRestriction } from './restriction';
import { segmentNameKey } from './segmentPosition';
import { cleanSign, moveRedSignRows, newSign, signOfRedRow, signProblems, withControl } from './untimedSigns';
import { readSection } from './kerbSection';
import type { KerbSection, PaymentAreas, SectionPoint, SegmentPoint, SpaceType, StreetSide, TimedList, TimedRestriction, UntimedControl, Weekday } from './types';

export const KERB_SIDES: readonly StreetSide[] = ['north', 'south', 'east', 'west', 'both', 'odd', 'even', 'centre'];
export const SPACE_TYPES: Record<SpaceType, string> = { timed: 'Time limit', meter: 'Meter', ticket: 'Ticket machine' };

/** One restriction row of the form. Numbers are typed text until the list is built. */
export interface RestrictionDraft {
  id: string;
  code: string;
  /** Allowance in minutes as typed; blank takes it from the sign code. */
  limit: string;
  days: Weekday[];
  allDay: boolean;
  startTime: string;
  endTime: string;
  grace: string;
  spaceType: SpaceType;
  description: string;
}

/** One sign without a time limit (design approved 27/12/2026). */
export interface SignDraft {
  /** `u-<n>`: the published list's sign at that place. */
  id: string;
  control: UntimedControl['control'];
  /** Part of the kerb acts on a scan only with both ends of its section. */
  extent: 'whole' | 'part';
  /** Where a part of the kerb starts and ends; absent from an older console page, whose save keeps the published one. */
  section?: KerbSection;
  days: Weekday[];
  allDay: boolean;
  startTime: string;
  endTime: string;
  /** The sign's own time in minutes (`hasSignMinutes`). No Parking: blank is the 2 minutes of the road rule. */
  minutes: string;
  description: string;
}

export interface KerbDraft {
  street: string;
  fromStreet: string;
  toStreet: string;
  side: StreetSide;
  suburb: string;
  subFrom: string;
  subTo: string;
  /** Bays as typed, e.g. "58-72;80". */
  bays: string;
  roadSegmentId: string;
  patrolZone: string;
  patrolZoneName: string;
  rpa: string;
  /** Other permit areas the kerb accepts (WS7), as typed: "24, 23B, 24B". */
  acceptedAreas: string;
  noTimedRestrictions: boolean;
  noPermitRestrictions: boolean;
  restrictions: RestrictionDraft[];
  /** Signs without a time limit; absent from an older console page, whose save leaves them as they are. */
  signs?: SignDraft[];
  /** Paid parking. Numbers separated by commas. */
  parkingArea: string;
  easyPark: string;
  payStay: string;
  meters: string;
  allowListIds: string[];
  /** Publish from a report (decision 3f): start on the map at the report's location. */
  startAtReport: boolean;
}

/** What a report brings to the form (the console's report row). */
export interface ReportPrefill {
  street?: string | null;
  fromStreet?: string | null;
  toStreet?: string | null;
  suburb?: string | null;
  side?: string | null;
  roadSegmentId?: string | null;
  location?: { lat: number; lng: number; accuracyM?: number | null } | null;
}

/** The form's fields that a report filled in (shown with a gold outline). */
export const PREFILL_FIELDS = ['street', 'fromStreet', 'toStreet', 'side', 'suburb', 'roadSegmentId'] as const;

const SIGN_CONTROLS: readonly UntimedControl['control'][] = [
  'clearway', 'no_stopping', 'no_parking', 'loading_zone', 'bus_zone', 'taxi_zone', 'works_zone', 'accessible', 'other', 'time_limit', 'metered', 'ticket',
];

const t = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const list = (v: string) => [...new Set(v.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean))];
const sideOf = (v: unknown): StreetSide => (KERB_SIDES.includes(v as StreetSide) ? (v as StreetSide) : 'both');

let seq = 0;
export const newRestrictionId = () => `r-${Date.now().toString(36)}-${(seq++).toString(36)}`;

export function emptyRestriction(id = newRestrictionId()): RestrictionDraft {
  return { id, code: '', limit: '', days: [1, 2, 3, 4, 5, 6], allDay: false, startTime: '08:00', endTime: '18:00', grace: '0', spaceType: 'timed', description: '' };
}

const signDraft = (c: UntimedControl, id: string): SignDraft => ({
  id, control: c.control, extent: c.extent === 'whole' ? 'whole' : 'part', days: [...(c.days ?? [])], allDay: c.allDay === true,
  startTime: c.startTime ?? '', endTime: c.endTime ?? '', minutes: c.signMinutes ? String(c.signMinutes) : '', description: c.description ?? '',
  ...(c.section ? { section: readSection(c.section)! } : {}),
});
export const emptySign = (id = newRestrictionId()): SignDraft => signDraft(newSign(), id);

/** The sign as stored. What the form does not show (its wording, its payment numbers) is kept from the published one. */
function signOf(s: SignDraft, was?: UntimedControl): UntimedControl {
  if (was && JSON.stringify(signDraft(was, s.id)) === JSON.stringify(s)) return was;
  const { signMinutes: _m, extent: _e, ...base } = withControl(was ?? { ...newSign(), control: 'other', label: '' }, s.control);
  return cleanSign({
    ...base, days: s.days, allDay: s.allDay, startTime: s.startTime, endTime: s.endTime, description: s.description,
    // A sign stored before this setting stays without one until it is marked "Whole kerb" or given an end.
    ...(s.extent === 'whole' || !was || was.extent || s.section?.a || s.section?.b ? { extent: s.extent } : {}),
    ...(s.minutes.trim() ? { signMinutes: Number(s.minutes) } : {}),
    ...(s.section ? { section: s.section } : {}),
  });
}

/** The published signs with the form's changes, in their order; permit zones are not on this section. */
function signsOf(d: KerbDraft, was: readonly UntimedControl[] | undefined): UntimedControl[] | undefined {
  if (!d.signs) return was ? [...was] : undefined;
  const byId = new Map(d.signs.map((s) => [s.id, s]));
  const kept = (was ?? []).flatMap((c, i) => {
    if (c.control === 'permit_zone') return [c];
    const s = byId.get(`u-${i}`);
    byId.delete(`u-${i}`);
    return s ? [signOf(s, c)] : [];
  });
  const out = [...kept, ...[...byId.values()].map((s) => signOf(s))];
  return out.length || was ? out : undefined;
}

export function emptyKerbDraft(): KerbDraft {
  return {
    street: '', fromStreet: '', toStreet: '', side: 'both', suburb: '', subFrom: '', subTo: '', bays: '', roadSegmentId: '',
    patrolZone: '', patrolZoneName: '', rpa: '', acceptedAreas: '', noTimedRestrictions: false, noPermitRestrictions: false, restrictions: [emptyRestriction()], signs: [],
    parkingArea: '', easyPark: '', payStay: '', meters: '', allowListIds: [], startAtReport: false,
  };
}

/** Decision 3f: a new list prefilled from a report, starting at the report's location when it has one. */
export function draftFromReport(r: ReportPrefill): KerbDraft {
  return {
    ...emptyKerbDraft(),
    street: t(r.street), fromStreet: t(r.fromStreet), toStreet: t(r.toStreet), suburb: t(r.suburb), side: sideOf(r.side),
    roadSegmentId: t(r.roadSegmentId), startAtReport: !!r.location,
  };
}

/** Bays as typed: "58-72;80" → [58…72, 80]; null when it cannot be read. */
export function parseBayText(input: string): number[] | null {
  const out = new Set<number>();
  for (const part of input.split(/[;,\s]+/).filter(Boolean)) {
    const m = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]), b = m[2] ? Number(m[2]) : a;
    if (b < a || b - a > 500) return null;
    for (let n = a; n <= b; n++) out.add(n);
  }
  return [...out].sort((x, y) => x - y);
}

/** Bays as the form shows them: runs joined ("58-72;80"). */
export function bayText(bays: readonly number[] | undefined): string {
  const xs = [...new Set(bays ?? [])].sort((a, b) => a - b);
  const runs: string[] = [];
  for (let i = 0; i < xs.length;) {
    let j = i;
    while (j + 1 < xs.length && xs[j + 1] === xs[j]! + 1) j++;
    runs.push(j > i ? `${xs[i]}-${xs[j]}` : `${xs[i]}`);
    i = j + 1;
  }
  return runs.join(';');
}

const paymentText = (p: PaymentAreas | undefined) => ({
  parkingArea: p?.parkingArea ?? '',
  easyPark: (p?.easyPark ?? []).join(', '),
  payStay: (p?.payStay ?? []).map((z) => z.zone).join(', '),
  meters: [...new Set([...(p?.meters ?? []).map((m) => m.id), ...(p?.payStay ?? []).map((z) => z.meter ?? '')].filter(Boolean))].join(', '),
});

/** Edit (decision 3e): the form as the published list holds it. */
export function draftFromList(l: Partial<TimedList>): KerbDraft {
  const g = l.segment;
  return {
    street: g?.street ?? '', fromStreet: g?.fromStreet ?? '', toStreet: g?.toStreet ?? '', side: sideOf(g?.side), suburb: g?.suburb ?? '',
    subFrom: g?.subFrom ?? '', subTo: g?.subTo ?? '', bays: bayText(l.bays), roadSegmentId: l.roadSegmentId ?? '',
    patrolZone: l.patrolZone ?? '', patrolZoneName: l.patrolZoneName ?? '', rpa: l.rpa ?? '', acceptedAreas: (l.acceptedAreas ?? []).join(', '),
    noTimedRestrictions: l.noTimedRestrictions === true, noPermitRestrictions: l.noPermitRestrictions === true,
    // Read defensively: lists published from files may leave restriction fields out.
    restrictions: (l.restrictions ?? []).map((r, i) => ({
      id: r.id || `r-${i + 1}`, code: r.code ?? '', limit: Number.isFinite(r.limitMinutes) ? String(r.limitMinutes) : '', days: [...(r.days ?? [])], allDay: r.allDay === true,
      startTime: r.startTime ?? '', endTime: r.endTime ?? '', grace: String(r.graceMinutes ?? 0), spaceType: spaceTypeOf({ spaceType: r.spaceType, description: r.description ?? '' }), description: r.description ?? '',
    })),
    signs: (l.untimedControls ?? []).flatMap((c, i) => (c.control === 'permit_zone' ? [] : [signDraft(c, `u-${i}`)])),
    ...paymentText(l.payment),
    allowListIds: [...(l.allowListIds ?? [])],
    startAtReport: false,
  };
}

/**
 * The allowance a row gives: typed, else from the sign code (2P → 120). A PZ row is a permit zone,
 * not a time limit (field report 22/12/2026): it needs no allowance and is never timed.
 */
export function rowLimit(r: Pick<RestrictionDraft, 'code' | 'limit'>): number | null {
  if (isPermitZoneCode(r.code)) return 1440;
  if (r.limit.trim()) { const n = Number(r.limit); return Number.isFinite(n) ? Math.round(n) : NaN; }
  return minutesFromCode(r.code);
}

/**
 * A row coded NS, CW or NP as the whole-kerb sign it is published as (field report 03/01/2027). On a
 * No Parking row the minutes typed are the time on the sign, checked as typed (1 to 60); blank is the
 * road rule's 2 minutes. Undefined for a time limit row.
 */
export function redSignOfDraft(r: RestrictionDraft): UntimedControl | undefined {
  const sign = signOfRedRow(restrictionOf(r, undefined, undefined));
  if (sign?.control !== 'no_parking') return sign;
  const { signMinutes: _m, ...rest } = sign;
  return r.limit.trim() ? { ...rest, signMinutes: Number(r.limit.trim()) } : rest;
}

function restrictionOf(r: RestrictionDraft, kept: TimedRestriction | undefined, payment: PaymentAreas | undefined): TimedRestriction {
  // Which EasyPark areas or PayStay zones pay this sign is not on the form: kept, but only those the
  // list's payment still has (as the handset list form does), or payments to new numbers go unseen.
  const { paidBy: was, ...rest } = kept ?? ({} as Partial<TimedRestriction>);
  const paidBy = prunePaidBy(was, payment);
  return {
    ...rest,
    ...(paidBy ? { paidBy } : {}),
    id: r.id, code: r.code.trim().toUpperCase(), limitMinutes: rowLimit(r) ?? NaN, graceMinutes: r.grace.trim() ? Number(r.grace) : 0,
    days: [...new Set(r.days)].sort((a, b) => a - b), allDay: r.allDay, startTime: r.allDay ? '00:00' : r.startTime, endTime: r.allDay ? '24:00' : r.endTime,
    description: r.description.trim(), spaceType: r.spaceType,
  };
}

function paymentOf(d: KerbDraft, base?: PaymentAreas): PaymentAreas | undefined {
  // A published list's payment keeps what this form does not show (which meter pays which zone)
  // unless its numbers are changed here.
  const typed = { parkingArea: d.parkingArea.trim(), easyPark: list(d.easyPark).join(', '), payStay: list(d.payStay).join(', '), meters: list(d.meters).join(', ') };
  const was = paymentText(base);
  if (base && typed.parkingArea === was.parkingArea.trim() && typed.easyPark === list(was.easyPark).join(', ')
    && typed.payStay === list(was.payStay).join(', ') && typed.meters === list(was.meters).join(', ')) return base;
  if (!typed.parkingArea && !typed.easyPark && !typed.payStay && !typed.meters) return undefined;
  const next: PaymentAreas = {
    ...(typed.parkingArea ? { parkingArea: typed.parkingArea } : {}),
    easyPark: list(d.easyPark), payStay: list(d.payStay).map((zone) => ({ zone })),
  };
  // A meter that was already there keeps the numbers it pays for that the list still has (as the
  // handset list form prunes them); a new meter pays for the whole segment.
  const wasMeters = new Map((base ? normalisePayment(base).meters ?? [] : []).map((m) => [m.id, m]));
  next.meters = list(d.meters).map((id) => ({ id, ...(prunePaidBy(wasMeters.get(id), next) ?? { easyPark: [], payStay: [] }) }));
  return next;
}

const sameName = (a: string, b: string) => segmentNameKey(a, '', '') === segmentNameKey(b, '', '');

/**
 * The end points kept for the list. Published points belong to the street and cross streets they were
 * found for: kept when those are unchanged, reversed when From and To were swapped, dropped otherwise.
 */
function pointsOf(d: KerbDraft, base: Partial<TimedList> | undefined, report: ReportPrefill | undefined): SegmentPoint[] | undefined {
  if (report && d.startAtReport && report.location) return [{ lat: report.location.lat, lng: report.location.lng }];
  const g = base?.segment;
  const pts = g?.points;
  if (!g || !pts?.length || !sameName(g.street, d.street)) return undefined;
  if (sameName(g.fromStreet, d.fromStreet) && sameName(g.toStreet, d.toStreet)) return pts;
  if (sameName(g.fromStreet, d.toStreet) && sameName(g.toStreet, d.fromStreet)) return [...pts].reverse();
  return undefined;
}

/**
 * Bay positions belong to the kerb and the bays they were found for. They come first when the
 * handset places a kerb (`kerbPoints`), so they are dropped when the street, cross streets or side
 * change, and kept only for bays the list still has.
 */
function bayPointsOf(d: KerbDraft, base: Partial<TimedList> | undefined, bays: readonly number[]): TimedList['bayPoints'] {
  const g = base?.segment;
  const was = base?.bayPoints;
  if (!g || !was?.length || g.side !== d.side || !sameName(g.street, d.street)) return undefined;
  const sameEnds = (sameName(g.fromStreet, d.fromStreet) && sameName(g.toStreet, d.toStreet))
    || (sameName(g.fromStreet, d.toStreet) && sameName(g.toStreet, d.fromStreet));
  if (!sameEnds) return undefined;
  // A list with no bay range keeps its positions while it still has none.
  if (!bays.length && !(base?.bays?.length)) return was;
  const kept = was.filter((p) => bays.includes(p.bay));
  return kept.length ? kept : undefined;
}

/**
 * Council direction (handset report, decision 3c): a segment runs east to west or south to north, so
 * "From" is its east or south end. Checked where both end points are known (points[0] is From).
 */
export function directionProblem(points: readonly SegmentPoint[] | undefined): string | undefined {
  if (!points || points.length < 2) return undefined;
  const [a, b] = [points[0]!, points[points.length - 1]!];
  const dx = (b.lng - a.lng) * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
  const dy = b.lat - a.lat;
  if (!dx && !dy) return undefined;
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 'From must be the east end of the segment, and To the west end. Swap From and To.' : undefined;
  return dy < 0 ? 'From must be the south end of the segment, and To the north end. Swap From and To.' : undefined;
}

/** The form's problems, by field (`r-<id>` for a restriction row). Empty when it can be published. */
/** The payment check on the payment as it will be saved (a published list's meters keep their links). */
export function paymentProblem(pay: PaymentAreas | undefined): string | null {
  const e = paymentConfigurationError(pay);
  return !e ? null : e === 'Meter ID is required when a PayStay ParkingZone is set.' ? 'Add the meter for the PayStay zone.' : e;
}

export function kerbProblems(d: KerbDraft, basePayment?: PaymentAreas): Record<string, string> {
  const e: Record<string, string> = {};
  if (!d.street.trim()) e.street = 'Street is required.';
  if (!d.fromStreet.trim()) e.fromStreet = 'Required.';
  if (!d.toStreet.trim()) e.toStreet = 'Required.';
  if (d.fromStreet.trim() && sameName(d.fromStreet, d.toStreet)) e.toStreet = 'From and To must be different streets.';
  if (!KERB_SIDES.includes(d.side)) e.side = 'Choose the side.';
  if (d.bays.trim() && !parseBayText(d.bays)) e.bays = 'Bays as numbers and ranges, e.g. 58-72;80.';
  if (!d.noTimedRestrictions && !d.restrictions.length && !d.signs?.length) e.restrictions = 'Add at least one parking restriction or sign, or tick No timed restrictions.';
  if (!d.noTimedRestrictions) {
    for (const r of d.restrictions) {
      // A red sign typed as a row (NS, CW, NP) has no allowance: it is checked as the sign it is saved as (field report 03/01/2027).
      const sign = redSignOfDraft(r);
      if (sign) {
        const errs = signProblems(sign);
        if (errs.length) e[`r-${r.id}`] = errs.join(' ');
        continue;
      }
      const limit = rowLimit(r);
      const errs = limit === null ? ['Enter the allowance: the sign code does not give one.'] : validateRestriction(restrictionOf(r, undefined, undefined));
      if (r.grace.trim() && !/^\d+$/.test(r.grace.trim())) errs.push('Grace is a whole number of minutes.');
      if (errs.length) e[`r-${r.id}`] = [...new Set(errs)].join(' ');
    }
  }
  for (const s of d.signs ?? []) {
    const errs = signProblems(signOf(s));
    if (errs.length) e[`s-${s.id}`] = errs.join(' ');
  }
  const payError = paymentProblem(paymentOf(d, basePayment));
  if (payError) e.payment = payError;
  if (d.noPermitRestrictions && (d.rpa.trim() || d.allowListIds.length || acceptedAreasOf(d).length)) e.rpa = 'No residential permit restrictions: remove the RPA, other areas and linked permit lists, or untick it.';
  else {
    const typed = d.acceptedAreas.split(/[;,|\s]+/).map((x) => x.trim()).filter(Boolean);
    const bad = typed.filter((x) => !/^\d{1,2}[A-Z]?$/i.test(x));
    if (bad.length) e.acceptedAreas = `${bad.join(', ')}: enter area codes such as 24 or 23B.`;
    else if (typed.length && !d.rpa.trim()) e.acceptedAreas = 'Enter the kerb\'s own RPA first.';
  }
  return e;
}

/** The other areas a draft accepts: area codes, upper case, without repeats or the kerb's own area. */
export function acceptedAreasOf(d: Pick<KerbDraft, 'rpa' | 'acceptedAreas'>): string[] {
  const own = d.rpa.trim().toUpperCase();
  return [...new Set(d.acceptedAreas.split(/[;,|\s]+/).map((x) => x.trim().toUpperCase()).filter((x) => /^\d{1,2}[A-Z]?$/.test(x)))].filter((x) => x !== own);
}

/** The list's name, from the segment (owner 09/12/2026: kerb lists are named from what is entered). */
export const kerbName = (d: Pick<KerbDraft, 'street' | 'fromStreet' | 'toStreet' | 'side' | 'suburb' | 'subFrom' | 'subTo'>) =>
  autoSegmentName({ street: d.street.trim(), fromStreet: d.fromStreet.trim(), toStreet: d.toStreet.trim(), side: d.side, suburb: d.suburb.trim(), subFrom: d.subFrom.trim(), subTo: d.subTo.trim() });

/** Same kerb: same street, cross streets (either order) and side, for the same-name refusal. */
export const kerbKey = (g: { street?: string; fromStreet?: string; toStreet?: string; side?: string; subFrom?: string; subTo?: string }) =>
  `${segmentNameKey(g.street ?? '', g.fromStreet ?? '', g.toStreet ?? '')}|${g.side ?? ''}|${(g.subFrom ?? '').trim().toLowerCase()}|${(g.subTo ?? '').trim().toLowerCase()}`;

/** Streets of the same names in two suburbs are two kerbs. Where either list gives no suburb, they may be one. */
export const otherSuburb = (a: { suburb?: string }, b: { suburb?: string }) => !!a.suburb?.trim() && !!b.suburb?.trim() && !sameName(a.suburb, b.suburb);

/**
 * The kerb list to publish: a new one (with `report`, decision 3f) or `base` as edited. Fields the
 * form does not show (bay positions, signs without an allowance, the release's IDs) are kept.
 */
export function buildKerbList(d: KerbDraft, a: { id: string; now: number; base?: Partial<TimedList>; report?: ReportPrefill; from: string; officer?: string }): TimedList {
  const base = a.base;
  const kept = new Map((base?.restrictions ?? []).map((r) => [r.id, r]));
  const bays = d.bays.trim() ? parseBayText(d.bays) ?? [] : [];
  const points = pointsOf(d, base, a.report);
  const segment = {
    street: d.street.trim(), fromStreet: d.fromStreet.trim(), toStreet: d.toStreet.trim(), side: d.side, suburb: d.suburb.trim(),
    ...(d.subFrom.trim() ? { subFrom: d.subFrom.trim() } : {}), ...(d.subTo.trim() ? { subTo: d.subTo.trim() } : {}),
    ...(points ? { points } : {}),
  };
  const payment = paymentOf(d, base?.payment);
  const bayPoints = bayPointsOf(d, base, bays);
  const rows = d.noTimedRestrictions ? [] : d.restrictions.map((r) => restrictionOf(r, kept.get(r.id), payment));
  // "PZ at all other times" is worked out from the restrictions: worked out again from the saved
  // ones, as the handset list form does. Permit zone hours entered on their own are kept as they are.
  const pz = (base?.untimedControls ?? []).filter((c) => c.control === 'permit_zone');
  // An end placed in the console is marked with who saved it, by number.
  // The database does not keep the order of an end's fields, so they are compared one by one.
  const known = (base?.untimedControls ?? []).flatMap((c) => [c.section?.a, c.section?.b]).flatMap((p) => (p ? [p] : []));
  const samePin = (p: SectionPoint, q: SectionPoint) => p.lat === q.lat && p.lng === q.lng && p.source === q.source;
  const placed = (p: SectionPoint | undefined) => {
    if (!p || p.source !== 'map') return p;
    const stored = known.find((q) => samePin(p, q) && p.at === q.at && p.officer === q.officer) ?? known.find((q) => samePin(p, q));
    if (stored) return stored;
    const { officer: _o, ...rest } = p;
    return { ...rest, at: a.now, ...(a.officer ? { officer: a.officer } : {}) };
  };
  const signs = signsOf(d, base?.untimedControls)?.map((c) => withPrunedPaidBy(c, payment))
    .map((c) => (c.section ? { ...c, section: { ...c.section, ...(c.section.a ? { a: placed(c.section.a)! } : {}), ...(c.section.b ? { b: placed(c.section.b)! } : {}) } } : c));
  // Rows coded NS, CW or NP are the kerb's signs, not time limits (field report 03/01/2027), as on the handset.
  const moved = moveRedSignRows(rows, signs);
  const restrictions = moved.restrictions;
  const untimedControls = pz.length && pz.every(isAllOtherTimes)
    ? [...(moved.untimedControls ?? []).filter((c) => c.control !== 'permit_zone'), ...allOtherTimes(restrictions)]
    : moved.untimedControls;
  const optional = (k: string, v: string) => (v.trim() ? { [k]: v.trim() } : {});
  const {
    segment: _s, restrictions: _r, payment: _p, bays: _b, patrolZone: _z, patrolZoneName: _zn, rpa: _rpa, acceptedAreas: _aa, roadSegmentId: _rs,
    noTimedRestrictions: _nt, noPermitRestrictions: _np, allowListIds: _al, untimedControls: _uc, bayPoints: _bp, ...rest
  } = base ?? {};
  return {
    ...rest,
    id: a.id, type: 'timed', name: kerbName(d), notes: base?.notes ?? '', createdAt: base?.createdAt ?? a.now, updatedAt: a.now,
    source: { origin: 'system', importedFrom: a.from, importedAt: a.now },
    segment,
    restrictions,
    ...(untimedControls ? { untimedControls } : {}),
    ...(payment ? { payment } : {}),
    ...(bays.length ? { bays } : {}),
    ...(bayPoints ? { bayPoints } : {}),
    ...optional('patrolZone', d.patrolZone), ...optional('patrolZoneName', d.patrolZoneName), ...optional('rpa', d.rpa), ...optional('roadSegmentId', d.roadSegmentId),
    ...(!d.noPermitRestrictions && d.rpa.trim() && acceptedAreasOf(d).length ? { acceptedAreas: acceptedAreasOf(d) } : {}),
    ...(d.noTimedRestrictions ? { noTimedRestrictions: true } : {}), ...(d.noPermitRestrictions ? { noPermitRestrictions: true } : {}),
    allowListIds: d.noPermitRestrictions ? [] : [...new Set(d.allowListIds)],
  };
}

/** A draft sent to the server, read defensively (any field may be missing or of the wrong type). */
export function readKerbDraft(v: unknown): KerbDraft {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const s = (k: string, max = 200) => t(o[k]).slice(0, max);
  const days = (x: unknown) => (Array.isArray(x) ? [...new Set(x.filter((n): n is Weekday => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 6))] : []);
  const rows = Array.isArray(o.restrictions) ? o.restrictions.slice(0, 40) : [];
  const signs = Array.isArray(o.signs) ? o.signs.slice(0, 40) : null;
  return {
    street: s('street'), fromStreet: s('fromStreet'), toStreet: s('toStreet'), side: sideOf(o.side), suburb: s('suburb'), subFrom: s('subFrom'), subTo: s('subTo'),
    bays: s('bays', 400), roadSegmentId: s('roadSegmentId', 64), patrolZone: s('patrolZone', 32), patrolZoneName: s('patrolZoneName', 80), rpa: s('rpa', 32), acceptedAreas: s('acceptedAreas', 120),
    noTimedRestrictions: o.noTimedRestrictions === true, noPermitRestrictions: o.noPermitRestrictions === true,
    restrictions: rows.map((x) => {
      const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
      return {
        id: t(r.id).slice(0, 64) || newRestrictionId(), code: t(r.code).slice(0, 16), limit: t(r.limit).slice(0, 6), days: days(r.days), allDay: r.allDay === true,
        startTime: t(r.startTime).slice(0, 5), endTime: t(r.endTime).slice(0, 5), grace: t(r.grace).slice(0, 4),
        spaceType: (r.spaceType === 'meter' || r.spaceType === 'ticket' ? r.spaceType : 'timed') as SpaceType, description: t(r.description).slice(0, 300),
      };
    }),
    ...(signs ? {
      signs: signs.map((x): SignDraft => {
        const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
        const section = readSection(r.section);
        return {
          id: t(r.id).slice(0, 64) || newRestrictionId(), control: SIGN_CONTROLS.find((c) => c === r.control) ?? 'other', extent: r.extent === 'whole' ? 'whole' : 'part',
          days: days(r.days), allDay: r.allDay === true, startTime: t(r.startTime).slice(0, 5), endTime: t(r.endTime).slice(0, 5),
          minutes: t(r.minutes).slice(0, 4), description: t(r.description).slice(0, 300),
          ...(section ? { section } : {}),
        };
      }),
    } : {}),
    parkingArea: s('parkingArea', 32), easyPark: s('easyPark', 200), payStay: s('payStay', 200), meters: s('meters', 200),
    allowListIds: Array.isArray(o.allowListIds) ? [...new Set(o.allowListIds.map((x) => t(x).slice(0, 128)).filter(Boolean))].slice(0, 20) : [],
    startAtReport: o.startAtReport === true,
  };
}
