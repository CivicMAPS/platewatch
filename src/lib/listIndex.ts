/**
 * Finding timed lists in the field: fuzzy search over the identifiers an officer has to hand
 * (patrol zone number or name, RPA, road segment, parking area, bay sign, EasyPark area, PayStay
 * zone, meter ID), and grouping by patrol zone, then road segment name.
 */
import type { PermitZoneList, PlateList, TimedList } from './types';
import { compareSegments } from './displayText';
import { periodInForce, permitZoneInForce } from './restriction';

/** Group key for timed lists without a patrol zone. */
export const NO_ZONE = '';

export interface FieldMatch {
  label: string;
  value: string;
}

export interface SearchResult {
  list: TimedList;
  score: number;
  /** The field each query word matched, best first. */
  matches: FieldMatch[];
}

type Field = FieldMatch & { kind: FieldKind };
export type FieldKind = 'zone' | 'rpa' | 'street' | 'cross' | 'suburb' | 'name' | 'segmentid' | 'parkingarea' | 'easypark' | 'paystay' | 'meter' | 'bayplate' | 'sourcezone';

/** Fields whose numbers start a bay's kerb sign: parking area 637 + bay 58 = sign 63758. */
const BAY_SIGN_KINDS = new Set<FieldKind>(['parkingarea', 'easypark']);

/** Words that say which field the following words refer to ("rpa 12", "meter 4521"). */
const FIELD_WORDS: Record<string, FieldKind[]> = {
  zone: ['zone', 'paystay', 'sourcezone'],
  patrol: ['zone'],
  pez: ['zone'],
  rpa: ['rpa'],
  permit: ['rpa'],
  area: ['parkingarea', 'easypark'],
  parking: ['parkingarea'],
  bay: ['parkingarea', 'easypark', 'bayplate'],
  segment: ['segmentid'],
  meter: ['meter'],
  easypark: ['easypark'],
  paystay: ['paystay', 'meter'],
  street: ['street', 'cross'],
  road: ['street', 'cross'],
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

function fields(l: TimedList): Field[] {
  const f: Field[] = [];
  const add = (kind: FieldKind, label: string, value: string | undefined) => {
    if (value?.trim()) f.push({ kind, label, value: value.trim() });
  };
  add('zone', 'Patrol zone', l.patrolZone);
  add('zone', 'Zone name', l.patrolZoneName);
  add('rpa', 'RPA', l.rpa);
  for (const a of l.acceptedAreas ?? []) add('rpa', 'RPA', a);
  add('street', 'Road segment', l.segment.street);
  add('cross', 'Between', l.segment.fromStreet);
  add('cross', 'And', l.segment.toStreet);
  add('cross', 'Part from', l.segment.subFrom);
  add('cross', 'Part to', l.segment.subTo);
  add('segmentid', 'Segment ID', l.roadSegmentId);
  add('segmentid', 'Segment', l.displayId);
  // Kerb plates that do not follow parking area + bay carry their own number.
  for (const p of l.bayPoints ?? []) if (p.sign) add('parkingarea', 'Bay sign', p.sign);
  for (const plate of l.roadReference?.bayPlates ?? []) add('bayplate', 'Source bay plate', plate);
  for (const zone of l.roadReference?.parkingZones ?? []) add('sourcezone', 'Source parking zone', zone);
  add('suburb', 'Suburb', l.segment.suburb);
  add('name', 'List', l.name);
  add('parkingarea', 'Parking area', l.payment?.parkingArea);
  for (const a of l.payment?.easyPark ?? []) add('easypark', 'EasyPark area', a);
  for (const p of l.payment?.payStay ?? []) {
    add('paystay', 'PayStay zone', p.zone);
    add('meter', 'Meter ID', p.meter);
  }
  for (const m of l.payment?.meters ?? []) add('meter', 'Meter ID', m.id);
  return f;
}

/** At most one insertion, deletion, substitution or adjacent swap. */
function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    const diff = [...a].map((c, i) => (c === b[i] ? -1 : i)).filter((i) => i >= 0);
    if (diff.length <= 1) return true;
    return diff.length === 2 && diff[1] === diff[0]! + 1 && a[diff[0]!] === b[diff[1]!] && a[diff[1]!] === b[diff[0]!];
  }
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  for (let i = 0; i < long.length; i++) if (long.slice(0, i) + long.slice(i + 1) === short) return true;
  return false;
}

/** How well one query word matches one field value (0 = no match). */
function tokenScore(t: string, value: string): number {
  const v = norm(value);
  if (v === t) return 100;
  if (v.startsWith(t)) return 80;
  const ws = words(value);
  if (ws.some((w) => w.startsWith(t))) return 70;
  if (t.length >= 2 && v.includes(t)) return 50;
  // Typos only for words of letters: numbers (meters, zones, areas) must be typed as shown.
  // A typo in a whole word ("fitzroi") or in the start of one ("fitzr0y" typed as "fizro").
  if (t.length >= 4 && /^[a-z]+$/.test(t) && ws.some((w) => withinOneEdit(t, w) || (w.length > t.length && withinOneEdit(t, w.slice(0, t.length)))))
    return 30;
  return 0;
}

/**
 * A bay's kerb sign is its parking area (or EasyPark area) number followed by a bay number of one
 * to three digits. Longer area numbers score higher, so area 637 beats area 63 for sign 63758.
 */
function baySign(t: string, f: Field, bays: readonly number[] | undefined): (FieldMatch & { s: number }) | null {
  const area = norm(f.value);
  if (!BAY_SIGN_KINDS.has(f.kind) || !/^\d+$/.test(t) || !/^\d+$/.test(area)) return null;
  const bay = t.slice(area.length);
  if (!t.startsWith(area) || bay.length < 1 || bay.length > 3) return null;
  // A list that records its bays only takes signs for those bays, and ranks above one that does not record them.
  const listed = bays?.length ? bays.includes(Number(bay)) : null;
  if (listed === false) return null;
  return { label: 'Bay sign', value: `${t} = area ${area} · bay ${Number(bay)}`, s: Math.min(95, 85 + area.length) + (listed ? 4 : 0) };
}

type Scored = FieldMatch & { s: number };

/** Every token must match one of the fields; returns the summed score, or null. */
function matchList(list: TimedList, tokens: readonly string[], allowed: Set<FieldKind> | null, bayLookup: boolean): { score: number; matches: FieldMatch[] } | null {
  const fs = fields(list).filter((f) => !allowed || allowed.has(f.kind));
  let score = 0;
  const matches: Scored[] = [];
  for (const t of tokens) {
    let best: Scored | null = null;
    for (const f of fs) {
      const s = f.kind === 'bayplate' || f.kind === 'sourcezone' ? (t === norm(f.value) ? 100 : 0) : tokenScore(t, f.value);
      if (s > (best?.s ?? 0)) best = { label: f.label, value: f.value, s };
      const sign = bayLookup && s < 100 ? baySign(t, f, list.bays) : null;
      if (sign && sign.s > (best?.s ?? 0)) best = sign;
    }
    if (!best) return null;
    score += best.s;
    matches.push(best);
  }
  return { score, matches: matches.sort((a, b) => b.s - a.s).map(({ label, value }) => ({ label, value })) };
}

/**
 * Lists matching every word of the query, best first. Field words at the start of the query
 * narrow the search ("rpa 12" looks at RPAs only, "bay 63758" at kerb signs). The same words
 * inside an address are ordinary words: a list that does not match the narrowed search is tried
 * again with every word against every field, so "Bay Street South Melbourne" still finds Bay
 * Street. Narrowed matches rank first.
 */
export function searchTimedLists(lists: readonly TimedList[], query: string, within: ReadonlySet<FieldKind> | null = null): SearchResult[] {
  const raw = query.trim().split(/\s+/).map(norm).filter(Boolean);
  if (!raw.length) return lists.map((list) => ({ list, score: 0, matches: [] }));
  let lead = 0;
  while (lead < raw.length && FIELD_WORDS[raw[lead]!]) lead++;
  const hinted = raw.slice(0, lead);
  const terms = raw.slice(lead);
  // Only field words ("zone"), or none: no narrowing.
  const hintedKinds = terms.length && hinted.length ? new Set(hinted.flatMap((t) => FIELD_WORDS[t]!)) : null;
  // Field words narrow within the ticked categories (home search, field test 2026-12-07 item 5).
  const allowed = hintedKinds && within ? new Set([...hintedKinds].filter((k) => within.has(k))) : hintedKinds;
  // "area 637" means the parking area itself; a plain number or "bay …" may be a kerb sign.
  const bayLookup = !allowed || hinted.includes('bay');

  const out: (SearchResult & { narrowed: boolean })[] = [];
  for (const list of lists) {
    const narrowed = allowed ? matchList(list, terms, allowed, bayLookup) : null;
    const plain = narrowed ? null : matchList(list, raw, within ? new Set(within) : null, !within || within.has('parkingarea') || within.has('easypark'));
    const m = narrowed ?? plain;
    if (m) out.push({ list, ...m, narrowed: !!narrowed });
  }
  return out
    .sort((a, b) => Number(b.narrowed) - Number(a.narrowed) || b.score - a.score || compareText(a.list.segment.street, b.list.segment.street))
    .map(({ narrowed: _n, ...r }) => r);
}

const collator = new Intl.Collator('en-AU', { numeric: true, sensitivity: 'base' });
const compareText = (a: string, b: string) => collator.compare(a, b);

export interface StreetGroup {
  street: string;
  lists: TimedList[];
}
export interface ZoneGroup {
  zone: string;
  /** Operational name of the zone (e.g. "Flagstaff"), from the first list in it that has one. */
  name?: string;
  streets: StreetGroup[];
}

/** Grouping key: the zone number, or the zone name when a list has only a name. */
/**
 * A kerb that is a permit zone at `at` (owner 11/12/2026, Home's "PZ in force now"): a permit zone
 * at all times, a scheduled permit zone within its hours, or a timed kerb whose permit zone period
 * is in force (e.g. "2P Mon-Fri 0800-1800, permit zone at all other times" at 22:00 on a Tuesday).
 */
export function permitZoneNow(l: PlateList, at: number): boolean {
  if (l.type === 'permit_zone') return !l.schedule?.length || periodInForce(l.schedule, at);
  return l.type === 'timed' && permitZoneInForce(l, at);
}

/** A permit zone in force at all times (no signed schedule): area permit holders only, always. */
export function isAllTimesPermitZone(l: PlateList): boolean {
  return l.type === 'permit_zone' && !l.schedule?.length;
}

/** A kerb with a loading zone: an LZ sign (LZ30, "Loading Zone 15 min") or a loading zone control. */
export function hasLoadingZone(l: PlateList): boolean {
  if (l.type !== 'timed') return false;
  return l.restrictions.some((r) => /^lz\s*\d|loading/i.test(`${r.code} ${r.description}`)) || (l.untimedControls ?? []).some((c) => c.control === 'loading_zone');
}

/** A kerb list with a patrol zone: a timed list, or an imported permit zone. */
type Zoned = Pick<TimedList, 'patrolZone' | 'patrolZoneName'>;

export function zoneKey(l: Zoned): string {
  return l.patrolZone?.trim() || l.patrolZoneName?.trim() || NO_ZONE;
}

/** Patrol zones in natural order (1, 2, 10), for the zone filter. */
export function patrolZones(lists: readonly Zoned[]): string[] {
  return [...new Set(lists.map(zoneKey).filter(Boolean))].sort(compareText);
}

/** Operational name for each zone key, from the first list that has one. */
export function zoneNames(lists: readonly Zoned[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const l of lists) {
    const name = l.patrolZoneName?.trim();
    if (name && !names.has(zoneKey(l))) names.set(zoneKey(l), name);
  }
  return names;
}

/** "Patrol Zone 1", "Zone 1", "PEA 1" and "1" all name zone 1. */
const bareZone = (s: string) => s.trim().toLowerCase().replace(/^(?:(?:patrol\s+)?zone|pea)\s+/, '');

/**
 * "9" → "Patrol zone 9", "9" + "South Melbourne Market" → "Patrol zone 9 · South Melbourne Market".
 * A name that only repeats the zone is left out: "1" + "Patrol Zone 1" → "Patrol zone 1".
 */
export function zoneLabel(zone: string, name?: string): string {
  if (zone === NO_ZONE) return 'No patrol zone';
  const base = /^\d+[a-z]?$/i.test(zone) ? `Patrol zone ${zone}` : zone;
  return name?.trim() && bareZone(name) !== bareZone(zone) ? `${base} · ${name}` : base;
}

/**
 * Group by patrol zone (natural order, lists without a zone last), then by road segment name;
 * segments of one road are ordered by side of street, then between streets (owner 09/12/2026).
 */
export function groupByZone(lists: readonly TimedList[]): ZoneGroup[] {
  const zones = new Map<string, Map<string, TimedList[]>>();
  const names = zoneNames(lists);
  for (const l of lists) {
    const zone = zoneKey(l);
    const streetKey = l.segment.street.trim();
    const streets = zones.get(zone) ?? new Map<string, TimedList[]>();
    zones.set(zone, streets);
    // Group case-insensitively under the first spelling seen.
    const existing = [...streets.keys()].find((k) => compareText(k, streetKey) === 0) ?? streetKey;
    streets.set(existing, [...(streets.get(existing) ?? []), l]);
  }
  return [...zones.entries()]
    .sort(([a], [b]) => (a === NO_ZONE ? 1 : b === NO_ZONE ? -1 : compareText(a, b)))
    .map(([zone, streets]) => ({
      zone,
      ...(names.has(zone) ? { name: names.get(zone) } : {}),
      streets: [...streets.entries()]
        .sort(([a], [b]) => compareText(a, b))
        .map(([street, ls]) => ({
          street,
          lists: ls.sort((a, b) => compareSegments(a.segment, b.segment)),
        })),
    }));
}

/* ───────────── Home search (field test 2026-12-07 item 5, owner) ───────────── */

/**
 * Fields the home search can be narrowed to; none = a global search. Patrol zone (PEA) and RPA are
 * separate since 11/12/2026: each has its own picker on Home (owner), so they are not tick boxes.
 */
export type SearchCategory = 'street' | 'zone' | 'rpa' | 'meter' | 'parking_area';
/** The tick boxes in Home's Filter menu (owner 11/12/2026); `name` is read aloud. */
export const SEARCH_CATEGORIES: readonly { id: SearchCategory; label: string; name: string }[] = [
  { id: 'street', label: 'St', name: 'Street' },
  { id: 'parking_area', label: 'PA', name: 'Parking area' },
  { id: 'meter', label: 'MID', name: 'Meter ID' },
];
/** Every category, in display order, including the PEA and RPA pickers. */
const ALL_CATEGORIES: readonly SearchCategory[] = ['street', 'parking_area', 'zone', 'rpa', 'meter'];

/** How the council in use takes payment: EasyPark areas (and parking areas) or PayStay zones. */
export type PaymentProvider = 'easypark' | 'paystay';

/**
 * Meter ID format (owner): 4 letters or digits including a P (BTP3, GLP1). Only such a query is
 * read as a meter in a global search; ticket machine IDs, whose format is unknown, would be plain text.
 */
export function isMeterQuery(query: string): boolean {
  const q = query.trim();
  return /^[a-z0-9]{4}$/i.test(q) && /p/i.test(q);
}

/** The fields each tick box searches. PA (parking area) follows the council in use's provider. */
export function categoryKinds(categories: ReadonlySet<SearchCategory>, provider: PaymentProvider | null): Set<FieldKind> {
  const kinds = new Set<FieldKind>();
  for (const c of categories) {
    if (c === 'street') ['street', 'cross', 'suburb', 'name', 'segmentid'].forEach((k) => kinds.add(k as FieldKind));
    if (c === 'zone') kinds.add('zone');
    if (c === 'rpa') kinds.add('rpa');
    if (c === 'meter') kinds.add('meter');
    if (c === 'parking_area') {
      if (provider !== 'paystay') ['parkingarea', 'easypark'].forEach((k) => kinds.add(k as FieldKind));
      if (provider !== 'easypark') kinds.add('paystay');
    }
  }
  return kinds;
}

const ALL_KINDS: readonly FieldKind[] = ['zone', 'rpa', 'street', 'cross', 'suburb', 'name', 'segmentid', 'parkingarea', 'easypark', 'paystay', 'meter', 'bayplate', 'sourcezone'];
const STREET_LABELS = new Set(['Road segment', 'Between', 'And', 'Part from', 'Part to', 'Suburb', 'List', 'Segment ID', 'Segment']);

export interface HomeResult extends SearchResult {
  /** A direct match, or a segment near one (same street and cross streets, then the block's ring). */
  kind: 'match' | 'similar';
}

const same = (a: string | undefined, b: string | undefined) => !!a?.trim() && !!b?.trim() && compareText(a.trim(), b.trim()) === 0;

/**
 * Similar results for the top match: lists with the same street, from street and to street (either
 * side), then the rest of the block's ring (the cross streets' segments that meet this one, and
 * segments of other streets that run between the same cross streets), with the meters on the
 * same segment.
 */
export function similarLists(all: readonly TimedList[], top: TimedList, exclude: ReadonlySet<string>): HomeResult[] {
  const s = top.segment;
  const meters = (l: TimedList) => [...(l.payment?.meters ?? []).map((m) => m.id), ...(l.payment?.payStay ?? []).map((p) => p.meter ?? '')].filter(Boolean);
  const sameSegment = all.filter((l) => !exclude.has(l.id) && l.id !== top.id && same(l.segment.street, s.street)
    && ((same(l.segment.fromStreet, s.fromStreet) && same(l.segment.toStreet, s.toStreet)) || (same(l.segment.fromStreet, s.toStreet) && same(l.segment.toStreet, s.fromStreet))));
  const taken = new Set([...exclude, top.id, ...sameSegment.map((l) => l.id)]);
  const ring = all.filter((l) => !taken.has(l.id) && (
    ((same(l.segment.street, s.fromStreet) || same(l.segment.street, s.toStreet)) && (same(l.segment.fromStreet, s.street) || same(l.segment.toStreet, s.street)))
    || (!same(l.segment.street, s.street) && ((same(l.segment.fromStreet, s.fromStreet) && same(l.segment.toStreet, s.toStreet)) || (same(l.segment.fromStreet, s.toStreet) && same(l.segment.toStreet, s.fromStreet))))));
  const entry = (l: TimedList, why: string): HomeResult => {
    const m = meters(l);
    return { list: l, score: 0, kind: 'similar', matches: [{ label: 'Similar', value: why }, ...(m.length ? [{ label: 'Meters', value: m.join(', ') }] : [])] };
  };
  return [...sameSegment.map((l) => entry(l, 'same segment')), ...ring.sort((a, b) => compareText(a.segment.street, b.segment.street)).map((l) => entry(l, 'same block'))];
}

/**
 * The home search: tick boxes choose the fields (none = all four). In a global search a query is
 * read as a meter only when it fits the meter ID format; when such a query also matches streets
 * it is ambiguous, and street results come first. Direct matches, then similar results.
 */
export function searchHome(lists: readonly TimedList[], query: string, opts: { categories?: ReadonlySet<SearchCategory>; provider?: PaymentProvider | null } = {}): HomeResult[] {
  const categories = opts.categories ?? new Set<SearchCategory>();
  const meterQuery = isMeterQuery(query);
  const within = categories.size
    ? categoryKinds(categories, opts.provider ?? null)
    : new Set(ALL_KINDS.filter((k) => k !== 'meter' || meterQuery || /^\s*(meter|paystay)\b/i.test(query)));
  const hits = searchTimedLists(lists, query, within);
  if (!query.trim()) return hits.map((h) => ({ ...h, kind: 'match' }));
  const isMeter = (h: SearchResult) => h.matches.some((m) => m.label === 'Meter ID');
  const isStreet = (h: SearchResult) => !isMeter(h) && STREET_LABELS.has(h.matches[0]?.label ?? '');
  const group = (h: SearchResult) => (!meterQuery ? 0 : isStreet(h) ? 0 : isMeter(h) ? 1 : 2);
  // Owner 09/12/2026: results list by side of street, then segment name, then between streets, for a fast pick.
  const ordered = hits.map((h, i) => ({ h, i })).sort((a, b) => group(a.h) - group(b.h) || compareSegments(a.h.list.segment, b.h.list.segment) || a.i - b.i).map(({ h }) => ({ ...h, kind: 'match' as const }));
  const top = ordered[0]?.list;
  return top ? [...ordered, ...similarLists(lists, top, new Set(ordered.map((r) => r.list.id)))] : ordered;
}

/* ───────────── Council in use ───────────── */

const COUNCIL_NAMES: Record<string, string> = { com: 'City of Melbourne', copp: 'City of Port Phillip' };

export function councilName(code: string): string {
  return COUNCIL_NAMES[code.toLowerCase()] ?? code.toUpperCase();
}

/** The council a list belongs to: the code its display ID starts with (com-20567 → com). */
export function councilOf(l: Pick<TimedList, 'displayId'>): string | undefined {
  const m = /^([a-z]+)-/i.exec(l.displayId ?? '');
  return m ? m[1]!.toLowerCase() : undefined;
}

export interface CouncilInUse {
  code: string;
  source: 'settings' | 'list' | 'gps';
}

/**
 * The council in use (owner 26/12/2026): the settings choice, then the council GPS is in
 * (`councilHere`), then, without a position, the one most loaded lists belong to.
 */
export function councilInUse(setting: string | undefined, lists: readonly TimedList[], here: string): CouncilInUse | null {
  if (setting?.trim()) return { code: setting.trim().toLowerCase(), source: 'settings' };
  if (here) return { code: here, source: 'gps' };
  const counts = new Map<string, number>();
  for (const l of lists) { const c = councilOf(l); if (c) counts.set(c, (counts.get(c) ?? 0) + 1); }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  return ranked.length && (ranked.length === 1 || ranked[0]![1] > ranked[1]![1]) ? { code: ranked[0]![0], source: 'list' } : null;
}

/** How the council takes payment, from its lists: PayStay zones, or EasyPark / parking areas. */
export function councilProvider(code: string | undefined, lists: readonly TimedList[]): PaymentProvider | null {
  if (!code) return null;
  let paystay = 0, easypark = 0;
  for (const l of lists) {
    if (councilOf(l) !== code) continue;
    if (l.payment?.payStay?.length) paystay++;
    if (l.payment?.easyPark?.length || l.payment?.parkingArea) easypark++;
  }
  if (!paystay && !easypark) return code === 'copp' ? 'paystay' : code === 'com' ? 'easypark' : null;
  return paystay > easypark ? 'paystay' : 'easypark';
}

/* ───────────── Category browser (owner, 09/12/2026) ───────────── */

/**
 * One value an officer can pick under the home search once a tick box is on: a patrol zone (with
 * its name), an RPA, a street, a parking area, EasyPark area or PayStay zone, or a meter ID. New
 * officers do not know the naming yet, so the values are listed (scrollable) and narrowed as they type.
 */
export interface CategoryOption {
  category: SearchCategory;
  /** The fields an exact pick matches (zone, rpa, street, …). */
  kinds: readonly FieldKind[];
  /** Field label shown beside the value (Patrol zone, RPA, Street, Parking area, …). */
  label: string;
  value: string;
  /** Operational name (a patrol zone's), when there is one. */
  name?: string;
  /** Timed lists that carry the value. */
  count: number;
  /** Put in the search box when picked: a field word, then the value ("zone 9", "meter BTP3"). */
  query: string;
}

/** A kerb the category browser lists values from: a timed kerb or a permit zone (no payment data). */
export type BrowsableList = TimedList | PermitZoneList;

type OptionSource = { category: SearchCategory; kinds: FieldKind[]; label: string; word: string; values: (l: BrowsableList) => (string | undefined)[] };

const paymentOf = (l: BrowsableList) => (l.type === 'timed' ? l.payment : undefined);

function optionSources(categories: ReadonlySet<SearchCategory>, provider: PaymentProvider | null): OptionSource[] {
  const out: OptionSource[] = [];
  if (categories.has('zone')) out.push({ category: 'zone', kinds: ['zone'], label: 'Patrol zone', word: 'zone', values: (l) => [zoneKey(l) === NO_ZONE ? undefined : zoneKey(l)] });
  if (categories.has('rpa')) out.push({ category: 'rpa', kinds: ['rpa'], label: 'RPA', word: 'rpa', values: (l) => [l.rpa, ...(l.acceptedAreas ?? [])] });
  if (categories.has('street')) out.push({ category: 'street', kinds: ['street'], label: 'Street', word: '', values: (l) => [l.segment.street] });
  if (categories.has('parking_area')) {
    if (provider !== 'paystay') {
      out.push({ category: 'parking_area', kinds: ['parkingarea'], label: 'Parking area', word: 'parking', values: (l) => [paymentOf(l)?.parkingArea] });
      out.push({ category: 'parking_area', kinds: ['easypark'], label: 'EasyPark area', word: 'easypark', values: (l) => [...(paymentOf(l)?.easyPark ?? [])] });
    }
    if (provider !== 'easypark') out.push({ category: 'parking_area', kinds: ['paystay'], label: 'PayStay zone', word: 'paystay', values: (l) => (paymentOf(l)?.payStay ?? []).map((p) => p.zone) });
  }
  if (categories.has('meter')) out.push({ category: 'meter', kinds: ['meter'], label: 'Meter ID', word: 'meter', values: (l) => [...(paymentOf(l)?.payStay ?? []).map((p) => p.meter), ...(paymentOf(l)?.meters ?? []).map((m) => m.id)] });
  return out;
}

/** The value as a list holds it for `kinds` (the same fields as `optionSources`). */
function optionValues(l: BrowsableList, kinds: readonly FieldKind[]): string[] {
  return optionSources(new Set(ALL_CATEGORIES), null)
    .filter((s) => s.kinds.some((k) => kinds.includes(k)))
    .flatMap((s) => s.values(l))
    .map((v) => v?.trim() ?? '')
    .filter(Boolean);
}

/**
 * The values under the ticked categories, narrowed by what is typed (a field word may lead, as in
 * the search: "zone 9"). Values that start with the typed text come first, then those containing
 * it; each group in natural order (1, 2, 10). Zone names are searched with their zones.
 */
export function categoryOptions(lists: readonly BrowsableList[], categories: ReadonlySet<SearchCategory>, query: string, provider: PaymentProvider | null = null): CategoryOption[] {
  const names = zoneNames(lists);
  const byKey = new Map<string, CategoryOption>();
  for (const src of optionSources(categories, provider)) {
    for (const l of lists) {
      for (const raw of new Set(src.values(l).map((v) => v?.trim() ?? '').filter(Boolean))) {
        const key = `${src.label}\u0000${raw.toLowerCase()}`;
        const o = byKey.get(key);
        if (o) { o.count++; continue; }
        const name = src.kinds.includes('zone') ? names.get(raw) : undefined;
        byKey.set(key, { category: src.category, kinds: src.kinds, label: src.label, value: raw, ...(name && name !== raw ? { name } : {}), count: 1,
          query: src.word ? `${src.word} ${raw}` : raw });
      }
    }
  }
  const raw = query.trim().split(/\s+/).map(norm).filter(Boolean);
  let lead = 0;
  while (lead < raw.length - 1 && FIELD_WORDS[raw[lead]!]) lead++;
  const typed = raw.slice(lead).join('');
  const rank = (o: CategoryOption): number => {
    if (!typed) return 0;
    const v = norm(o.value), n = norm(o.name ?? '');
    if (v === typed) return 0;
    if (v.startsWith(typed) || n.startsWith(typed) || words(`${o.value} ${o.name ?? ''}`).some((w) => w.startsWith(typed))) return 1;
    if (v.includes(typed) || n.includes(typed)) return 2;
    return -1;
  };
  return [...byKey.values()]
    .map((o) => ({ o, r: rank(o) }))
    .filter(({ r }) => r >= 0)
    .sort((a, b) => a.r - b.r || ALL_CATEGORIES.indexOf(a.o.category) - ALL_CATEGORIES.indexOf(b.o.category)
      || compareText(a.o.label, b.o.label) || compareText(a.o.value, b.o.value))
    .map(({ o }) => o);
}

/** How many streets are offered while typing: more would push the results down. */
const STREETS_OFFERED = 6;

/**
 * Owner 31/12/2026: the streets that fit what is being typed, for one tap, without opening Filter.
 * Only streets with a word that starts with it; none once the search names a field ("zone 9") or
 * is a number.
 */
export function streetsTyped(lists: readonly BrowsableList[], query: string): CategoryOption[] {
  const typed = norm(query);
  if (typed.length < 2 || !/^[a-z]/i.test(query.trim())) return [];
  return categoryOptions(lists, new Set(['street']), query)
    .filter((o) => norm(o.value).startsWith(typed) || words(o.value).some((w) => w.startsWith(typed)))
    .slice(0, STREETS_OFFERED);
}

/** An exact pick shows only the rows whose list carries the value, whatever the row kind (match, similar, name). */
export function pickedRows<T extends { list: BrowsableList }>(rows: readonly T[], pick: Pick<CategoryOption, 'kinds' | 'value'> | null): T[] {
  return pick ? rows.filter((r) => listHasOption(r.list, pick)) : [...rows];
}

export function listHasOption(l: BrowsableList, o: Pick<CategoryOption, 'kinds' | 'value'>): boolean {
  return optionValues(l, o.kinds).some((v) => compareText(v, o.value) === 0);
}
