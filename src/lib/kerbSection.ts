/**
 * Signs that cover part of a kerb (design approved by the owner 27/12/2026,
 * docs/superpowers/specs/2026-12-27-kerb-sections-design.md). A section runs from A to B along the
 * kerb. Both the scan and each recorded end can be out, so the margin at an end is the two accuracies
 * added. Within the margin the officer is asked, and nothing starts until they answer.
 */
import { gradeFix } from './fixQuality';
import { formatClock, formatDate } from './time';
import { isPermitZoneCode, permitZoneInForce, periodInForce, redSignOf, restrictionInForce, sectionKey } from './restriction';
import { distanceToPoints, segmentPoints, type LatLng } from './segmentPosition';
import type { CaptureMeta, GeoFix, KerbSection, SectionPoint, TimedList, TimedRestriction, UntimedControl } from './types';

/** Furthest accuracy (m) taken for "Starts here" and "Ends here". */
export const SITE_ACCURACY_M = 10;

/** An end's accuracy in metres: as measured, else ±5 m placed on a map and ±10 m from a file. */
export const sectionAccuracy = (p: SectionPoint): number =>
  p.accuracy !== undefined && Number.isFinite(p.accuracy) && p.accuracy >= 0 ? p.accuracy : p.source === 'map' ? 5 : 10;

const M_PER_DEG = 111_320;
const metresFrom = (o: LatLng) => {
  const kx = M_PER_DEG * Math.cos((o.lat * Math.PI) / 180);
  return (p: LatLng) => ({ x: (p.lng - o.lng) * kx, y: (p.lat - o.lat) * M_PER_DEG });
};

/**
 * Metres along the kerb from A, B positive. The direction is the kerb's own line when it has one that
 * the section runs along: pins on a short section are too close together to give it.
 */
function along(a: LatLng, b: LatLng, line: readonly LatLng[] | null | undefined): (p: LatLng) => number {
  const xy = metresFrom(a);
  const chord = xy(b);
  const length = Math.hypot(chord.x, chord.y);
  let dir = length ? { x: chord.x / length, y: chord.y / length } : { x: 1, y: 0 };
  if (line && line.length >= 2) {
    const s = xy(line[0]!), e = xy(line[line.length - 1]!);
    const n = Math.hypot(e.x - s.x, e.y - s.y);
    if (n) {
      const k = { x: (e.x - s.x) / n, y: (e.y - s.y) / n };
      const t = chord.x * k.x + chord.y * k.y;
      if (Math.abs(t) >= length / 2) dir = t < 0 ? { x: -k.x, y: -k.y } : k;
    }
  }
  return (p) => { const q = xy(p); return q.x * dir.x + q.y * dir.y; };
}

export const sectionLength = (s: KerbSection, line?: readonly LatLng[] | null): number | null =>
  s.a && s.b ? Math.abs(along(s.a, s.b, line)(s.b)) : null;

/**
 * Whether two recorded sections are the same stretch of kerb: `same` when they share at least half of
 * the shorter one, `part` when they share less. One end alone is the same place when it is in or, within
 * the two accuracies, at an end of the other.
 */
export function compareSections(a: KerbSection, b: KerbSection, line?: readonly LatLng[] | null): 'same' | 'part' | 'apart' {
  const [whole, other] = a.a && a.b ? [a, b] : [b, a];
  const p = other.a ?? other.b;
  if (!p) return 'apart';
  if (!whole.a || !whole.b) {
    const q = whole.a ?? whole.b;
    return q && distanceToPoints(p, [q]) <= sectionAccuracy(p) + sectionAccuracy(q) ? 'same' : 'apart';
  }
  const at = along(whole.a, whole.b, line);
  const end = at(whole.b);
  const [lo, hi] = [Math.min(0, end), Math.max(0, end)];
  if (!other.a || !other.b) {
    const t = at(p);
    const nearest = Math.abs(t) <= Math.abs(t - end) ? whole.a : whole.b;
    return Math.max(lo - t, t - hi) <= sectionAccuracy(p) + sectionAccuracy(nearest) ? 'same' : 'apart';
  }
  const [t, u] = [at(other.a), at(other.b)].sort((x, y) => x - y) as [number, number];
  const shared = Math.min(hi, u) - Math.max(lo, t);
  return shared <= 0 ? 'apart' : shared >= Math.min(hi - lo, u - t) / 2 ? 'same' : 'part';
}

const near = (p: SectionPoint, q: SectionPoint) => distanceToPoints(p, [q]) <= sectionAccuracy(p) + sectionAccuracy(q);

/** Both sections have both ends, and each end is, within the two accuracies, an end of the other. */
export const sameEnds = (x: KerbSection, y: KerbSection): boolean =>
  !!(x.a && x.b && y.a && y.b) && ((near(x.a, y.a) && near(x.b, y.b)) || (near(x.a, y.b) && near(x.b, y.a)));

/**
 * One recorded end with the other taken from a pair of pins, in whichever order they were recorded.
 * Null when the pair does not tell which of its pins the recorded end is.
 */
export function fillEnd(had: KerbSection, pair: { a: SectionPoint; b: SectionPoint }): KerbSection | null {
  const own = had.a ?? had.b!;
  const [here, there] = distanceToPoints(own, [pair.a]) <= distanceToPoints(own, [pair.b]) ? [pair.a, pair.b] : [pair.b, pair.a];
  if (!near(own, here) || distanceToPoints(own, [there]) <= 2 * distanceToPoints(own, [here])) return null;
  return had.a ? { ...had, b: there } : { ...had, a: there };
}

export interface SectionPlace {
  where: 'inside' | 'outside' | 'near';
  /** Metres to the nearer end, and that end's accuracy; null without a usable fix. */
  toEnd: number | null;
  endAccuracy: number | null;
}

/** Where a scan is against a section. `fix` null: no usable position. */
export function placeInSection(s: { a: SectionPoint; b: SectionPoint }, fix: Pick<GeoFix, 'latitude' | 'longitude' | 'accuracy'> | null, line?: readonly LatLng[] | null): SectionPlace {
  if (!fix) return { where: 'near', toEnd: null, endAccuracy: null };
  const at = along(s.a, s.b, line);
  const p = at({ lat: fix.latitude, lng: fix.longitude });
  const ends = [{ t: 0, acc: sectionAccuracy(s.a) }, { t: at(s.b), acc: sectionAccuracy(s.b) }]
    .map((e) => ({ ...e, d: Math.abs(p - e.t) }));
  // To the centimetre, so a scan exactly on the margin asks.
  const cm = (m: number) => Math.round(m * 100);
  const clear = ends.every((e) => cm(e.d) > cm(e.acc + fix.accuracy));
  const [lo, hi] = [Math.min(ends[0]!.t, ends[1]!.t), Math.max(ends[0]!.t, ends[1]!.t)];
  const nearer = ends[0]!.d <= ends[1]!.d ? ends[0]! : ends[1]!;
  return { where: !clear ? 'near' : p > lo && p < hi ? 'inside' : 'outside', toEnd: nearer.d, endAccuracy: nearer.acc };
}

/** The scan's position and what the officer has answered, by section. */
export interface ScanPosition {
  fix: GeoFix | null | undefined;
  answers?: Readonly<Record<string, boolean>>;
}

export interface SectionAsk extends SectionPlace {
  id: string;
  sign: UntimedControl;
  /** The scan's accuracy (m), when it has a usable fix. */
  accuracy: number | null;
  /** What applies outside it, e.g. "2P"; empty when nothing does. */
  outside: string;
}

export interface KerbView {
  /** The kerb as it applies where the scan was taken. */
  list: TimedList;
  /** The section the scan is in. */
  sectionId?: string;
  /** A bus, taxi or works zone (or another sign with no timer) in force where the scan was taken. */
  zone?: { sign: UntimedControl; id: string; place: SectionPlace; outside: string };
  /** Too close to an end to tell: the officer is asked. */
  ask?: SectionAsk;
  /** Kept on the scan: the section it is in, or the one the officer said it is outside. */
  decided?: NonNullable<CaptureMeta['section']>;
}

/** Signs that act inside a section. Paid signs and permit zones without a time stay with the whole kerb. */
const actsInSection = (c: UntimedControl) => c.extent === 'part' && c.control !== 'permit_zone' && c.control !== 'metered' && c.control !== 'ticket';

/** A loading zone or time limit with its own time. */
const isTimed = (c: UntimedControl) => (c.control === 'loading_zone' || c.control === 'time_limit') && (c.signMinutes ?? 0) > 0;

/** "2P", "1/4P", "P10": the sign code for a number of minutes. */
export function codeForMinutes(m: number): string {
  if (m % 60 === 0) return `${m / 60}P`;
  return m === 15 ? '1/4P' : m === 30 ? '1/2P' : `P${m}`;
}

/** "Loading zone 15 min", "2P": a section's sign in a few words. */
export const sectionSignName = (c: Pick<UntimedControl, 'control' | 'label' | 'signMinutes'>): string =>
  c.control === 'time_limit' && c.signMinutes ? codeForMinutes(c.signMinutes) : c.control === 'loading_zone' && c.signMinutes ? `${c.label} ${c.signMinutes} min` : c.label;

/** "the bus zone", "the 2P section": the section named in a sentence. */
export const sectionPlaceName = (c: Pick<UntimedControl, 'control' | 'label' | 'signMinutes'>): string =>
  /\bzone$/i.test(c.label) ? c.label.toLowerCase() : redSignOf(c.control) ? `${c.label} section` : c.control === 'time_limit' ? `${sectionSignName(c)} section` : `${c.label.toLowerCase()} section`;

function limitOf(c: UntimedControl, i: number, id: string): TimedRestriction {
  return {
    id: `section-${i}`, code: c.control === 'loading_zone' ? `LZ${c.signMinutes}` : codeForMinutes(c.signMinutes!), limitMinutes: c.signMinutes!, graceMinutes: 0,
    days: c.days, allDay: c.allDay, startTime: c.startTime, endTime: c.endTime, description: c.description ?? '', spaceType: c.spaceType ?? 'timed',
    ...(c.paidBy ? { paidBy: c.paidBy } : {}), sectionId: id,
  };
}

/** "P TICKET" kept as a limit of a whole day: paid parking with no time limit. */
const isPaidOnlyRow = (r: TimedRestriction) => r.limitMinutes === 1440 && /^P\s+(?:TICK(?:ET)?|METER|MTR)$/i.test(r.code);

interface Group { id: string; signs: { c: UntimedControl; i: number }[]; section: { a: SectionPoint; b: SectionPoint } }

function groupsOf(list: TimedList): Group[] {
  const out = new Map<string, Group>();
  (list.untimedControls ?? []).forEach((c, i) => {
    const id = actsInSection(c) ? sectionKey(c.section) : undefined;
    if (!id) return;
    const g = out.get(id) ?? { id, signs: [], section: { a: c.section!.a!, b: c.section!.b! } };
    g.signs.push({ c, i });
    out.set(id, g);
  });
  return [...out.values()];
}

/**
 * The kerb inside these sections: their signs, and red signs on the whole kerb. The rest of the kerb's
 * limits do not apply. Its permit zone and its paid parking with no time limit do whenever no sign of
 * the section is in force ("PZ at all other times").
 */
function inside(list: TimedList, groups: readonly Group[], at: number): TimedList {
  if (!groups.length) return list;
  const signs = groups.flatMap((g) => g.signs.map((s) => ({ ...s, id: g.id })));
  const open = !signs.some(({ c }) => periodInForce([c], at));
  const restrictions = signs.filter(({ c }) => isTimed(c)).map(({ c, i, id }) => limitOf(c, i, id));
  // Signs on the whole kerb, not another section's.
  const isPaid = (c: UntimedControl) => c.control === 'metered' || c.control === 'ticket';
  const kerbs = (list.untimedControls ?? []).filter((c) => (open && c.extent !== 'part' && (isPaid(c) || c.control === 'permit_zone')) || (c.extent === 'whole' && !isPaid(c)));
  const paid = restrictions.some((r) => r.spaceType !== 'timed' || r.paidBy)
    || (open && (list.restrictions.some(isPaidOnlyRow) || kerbs.some(isPaid)));
  const { noTimedRestrictions: _n, payment, ...rest } = list;
  return {
    ...rest, restrictions: [...restrictions, ...(open ? list.restrictions.filter((r) => isPermitZoneCode(r.code) || isPaidOnlyRow(r)) : [])],
    untimedControls: [...kerbs, ...signs.filter(({ c }) => redSignOf(c.control)).map(({ c }) => ({ ...c, extent: 'whole' as const }))],
    // The kerb's payment numbers are not this sign's unless it is a paid one.
    payment: paid && payment ? payment : { ...(payment?.parkingArea ? { parkingArea: payment.parkingArea } : {}), easyPark: [], payStay: [] },
  };
}

const zoneOf = (groups: readonly Group[], at: number) => {
  for (const g of groups) for (const { c } of g.signs) if (!redSignOf(c.control) && !isTimed(c) && periodInForce([c], at)) return { sign: c, id: g.id };
  return undefined;
};

/** What applies on a kerb now, in a few words; empty when nothing does. */
function appliesText(list: TimedList, groups: readonly Group[], at: number): string {
  return restrictionInForce(list, at)?.restriction.code ?? zoneOf(groups, at)?.sign.label ?? (permitZoneInForce(list, at) ? 'Permit zone' : '');
}

/**
 * The kerb as it applies where the scan was taken. Without sections it is the list itself. A sign with
 * one end, or none, stays on the kerb card only. When both answers come to the same thing (nothing in
 * force either way), the officer is not asked.
 */
export function kerbView(list: TimedList, at: number, position: ScanPosition | undefined): KerbView {
  const groups = position ? groupsOf(list) : [];
  if (!position || !groups.length) return { list };
  const fix = position.fix && gradeFix(position.fix, at).grade !== 'refresh' ? position.fix : null;
  const line = segmentPoints(list.segment);
  const placed = groups.map((g) => {
    const place = placeInSection(g.section, fix, line);
    const answer = position.answers?.[g.id];
    return { g, place, where: answer === undefined ? place.where : answer ? 'inside' as const : 'outside' as const };
  });
  const within = placed.filter((p) => p.where === 'inside');
  const sure = within.map((p) => p.g);
  for (const p of placed) {
    if (p.where !== 'near') continue;
    const out = appliesText(inside(list, sure, at), sure, at);
    const into = [...sure, p.g];
    if (out === appliesText(inside(list, into, at), into, at) && !out) continue;
    const inForce = p.g.signs.find(({ c }) => periodInForce([c], at)) ?? p.g.signs[0]!;
    return { list, ask: { ...p.place, id: p.g.id, sign: inForce.c, accuracy: fix ? fix.accuracy : null, outside: out } };
  }
  const said = within[0] ?? placed.find((p) => position.answers?.[p.g.id] === false);
  const decided = said && {
    id: said.g.id, name: sectionSignName((said.g.signs.find(({ c }) => periodInForce([c], at)) ?? said.g.signs[0]!).c), inside: said.where === 'inside',
    by: position.answers?.[said.g.id] === undefined ? 'gps' as const : 'officer' as const,
    ...(said.place.toEnd === null ? {} : { toEndM: Math.round(said.place.toEnd * 10) / 10 }),
  };
  if (!sure.length) return { list, ...(decided ? { decided } : {}) };
  const view = inside(list, sure, at);
  const zone = restrictionInForce(view, at) ? undefined : zoneOf(sure, at);
  const own = zone && within.find((p) => p.g.id === zone.id)!;
  const others = sure.filter((g) => g.id !== zone?.id);
  return { list: view, sectionId: sure[0]!.id, decided: decided!, ...(zone ? { zone: { ...zone, place: own!.place, outside: appliesText(inside(list, others, at), others, at) } } : {}) };
}

/* ───────────── Entering a section ───────────── */

const validPoint = (lat: unknown, lng: unknown): boolean =>
  typeof lat === 'number' && typeof lng === 'number' && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

/** "-37.870000, 144.980000". */
export const pointText = (p: LatLng): string => `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`;
export function parsePoint(text: string): LatLng | null {
  const m = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
  const [lat, lng] = m ? [Number(m[1]), Number(m[2])] : [NaN, NaN];
  return validPoint(lat, lng) ? { lat, lng } : null;
}

const endsInWords = (s: KerbSection | undefined) => (s?.a && s.b ? `: ${pointText(s.a)} to ${pointText(s.b)}` : s?.a ?? s?.b ? `, one end at ${pointText((s.a ?? s.b)!)}` : '');
/** A release has no field for part of an extent, so it says in words that a sign is not on all of it. */
export const sectionInWords = (u: UntimedControl): string | undefined => (u.extent !== 'part' ? undefined
  : `${u.signMinutes ? `${u.signMinutes} min, ` : ''}part of the kerb only${endsInWords(u.section)}${u.section?.label ? ` (${u.section.label})` : ''}`);
/** Whether those words are of this section, and a description without them. */
export const saysSection = (description: string, s: KerbSection | undefined): boolean => !!endsInWords(s) && description.includes(`part of the kerb only${endsInWords(s)}`);
export const withoutSectionWords = (description: string): string => description.split(' · ').filter((x) => !/^(?:\d+ min, )?part of the kerb only\b/.test(x)).join(' · ');

/** Where an end came from: "Recorded on site, 27/12/2026 10:02", "Avenza, 27/12/2026 10:02 · accuracy not recorded". */
export function pointOrigin(p: SectionPoint): string {
  const when = p.at ? `, ${formatDate(p.at)} ${formatClock(p.at)}` : '';
  if (p.source === 'map') return `Placed on the map${p.officer ? ` by Officer ${p.officer}` : ''}`;
  return `${p.source === 'site' ? 'Recorded on site' : p.source === 'avenza' ? 'Avenza' : 'GeoCapture'}${when}${p.accuracy === undefined ? ' · accuracy not recorded' : ''}`;
}

/** The position where the officer stands, when it is good enough to be an end. */
export const siteFix = (fix: GeoFix | null | undefined, now: number): GeoFix | null =>
  fix && fix.accuracy <= SITE_ACCURACY_M && gradeFix(fix, now).grade !== 'refresh' ? fix : null;

/** Both ends for the map to start from: what is set stays; the rest go on the kerb line, or 12 m apart. Null: nowhere to start. */
export function endsToPlace(s: KerbSection, line: readonly LatLng[] | null, here: LatLng | null, by: { at: number; officer?: string }): KerbSection | null {
  const pin = (p: LatLng): SectionPoint => ({ lat: p.lat, lng: p.lng, source: 'map', ...by });
  const two = line && line.length > 1 ? line : null;
  if (!s.a && !s.b && two) {
    const on = (t: number) => ({ lat: two[0]!.lat + (two[1]!.lat - two[0]!.lat) * t, lng: two[0]!.lng + (two[1]!.lng - two[0]!.lng) * t });
    return { ...s, a: pin(on(1 / 3)), b: pin(on(2 / 3)) };
  }
  const from = s.a ?? s.b ?? here ?? line?.[0];
  if (!from) return null;
  const kx = Math.cos((from.lat * Math.PI) / 180);
  let [dx, dy] = two ? [(two[1]!.lng - two[0]!.lng) * kx, two[1]!.lat - two[0]!.lat] : [1, 0];
  const n = Math.hypot(dx, dy) || 1;
  [dx, dy] = [dx / n, dy / n];
  const step = (m: number): LatLng => ({ lat: from.lat + (dy * m) / M_PER_DEG, lng: from.lng + (dx * m) / (M_PER_DEG * kx) });
  if (s.a) return { ...s, b: s.b ?? pin(step(12)) };
  if (s.b) return { ...s, a: pin(step(-12)) };
  return { ...s, a: pin(step(-6)), b: pin(step(6)) };
}

/** A section from a file, a backup or the console, read defensively. */
export function readSection(v: unknown): KerbSection | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const end = (x: unknown): SectionPoint | undefined => {
    const p = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    if (!validPoint(p.lat, p.lng)) return undefined;
    const source = (['site', 'map', 'avenza', 'geocapture'] as const).find((s) => s === p.source) ?? 'map';
    return {
      lat: p.lat as number, lng: p.lng as number, source,
      ...(typeof p.accuracy === 'number' && p.accuracy >= 0 && p.accuracy <= 1000 ? { accuracy: p.accuracy } : {}),
      ...(typeof p.at === 'number' && Number.isFinite(p.at) ? { at: p.at } : {}),
      ...(typeof p.officer === 'string' && p.officer.trim() ? { officer: p.officer.trim().slice(0, 32) } : {}),
    };
  };
  const a = end(o.a), b = end(o.b);
  const label = typeof o.label === 'string' ? o.label.slice(0, 80) : '';
  return { ...(a ? { a } : {}), ...(b ? { b } : {}), ...(label ? { label } : {}) };
}
