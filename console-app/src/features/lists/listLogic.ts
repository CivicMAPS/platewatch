/**
 * Lists page logic, ported from the old console (server/console/console.js, removed at the switchover), which
 * searched, filtered and found duplicates the same way. Kept free of React so tests/consoleListLogic.test.ts
 * can check it directly.
 */

import { partsIn } from '../../lib/councilTime';

export type ListType = 'timed' | 'permit_zone' | 'allow' | 'hot';
export type Segment = { street: string; fromStreet: string; toStreet: string; side: string; suburb: string; subFrom: string; subTo: string; placed: boolean };
/** A list as GET /api/console/lists summarises it. */
export type ListSummary = {
  id: string; type: ListType | string; source: 'system' | 'officer' | string; ownerOfficer?: string | null; name: string | null;
  entries: number | null; updatedAt: number; updatedBy?: string | null; segment?: Segment;
  externalId?: string; displayId?: string; roadSegmentId?: string; patrolZone?: string; patrolZoneName?: string; rpa?: string; acceptedAreas?: string[]; councilCode?: string;
  payStay: string[]; meters: string[]; codes: string[]; plates?: string[]; permitNos?: string[];
};
export type NameGroup = { type: string; key?: string; ids: string[] };
export type ListsResponse = { mode: 'enforcementmaps' | 'development' | string; council: string | null; nameDuplicates: NameGroup[]; lists: ListSummary[];
  /** Review F5: every list on the server; a page that stops short says `truncated` and names the `next` one. */
  total?: number; truncated?: boolean; next?: string };

/** Review F5: at most this many pages (5,000 lists each) are fetched; past it the page says the summary is incomplete. */
export const MAX_LIST_PAGES = 40;

/**
 * Review F5: every list, page by page (GET /api/console/lists?after=), in the order the page shows them
 * (source, type, name, id). Name duplicates come with the first page. Kept free of React for tests.
 */
export async function fetchAllLists(get: (path: string) => Promise<ListsResponse>): Promise<ListsResponse> {
  const first = await get('/api/console/lists');
  const lists = [...first.lists];
  let page = first;
  for (let n = 1; page.next && n < MAX_LIST_PAGES; n++) {
    page = await get(`/api/console/lists?after=${encodeURIComponent(page.next)}`);
    lists.push(...page.lists);
  }
  const seen = new Set<string>();
  const unique = lists.filter((l) => (seen.has(l.id) ? false : (seen.add(l.id), true)));
  const key = (l: ListSummary) => [l.source, l.type, l.name ?? '\uffff', l.id];
  unique.sort((x, y) => { const a = key(x), b = key(y); for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1; return 0; });
  const { next: _next, ...rest } = first;
  return { ...rest, lists: unique, total: first.total ?? unique.length, truncated: !!page.next };
}

export type Show = '' | 'names' | 'duplicates' | 'unsigned' | 'unplaced' | 'selected';
export type ListFilters = { q: string; type: string; source: string; pea: string; rpa: string; show: Show };
export const NO_FILTERS: ListFilters = { q: '', type: '', source: '', pea: '', rpa: '', show: '' };

export const LIST_TYPE: Record<string, string> = { timed: 'Timed kerb', permit_zone: 'Permit zone', allow: 'Allow (permits)', hot: 'Hot list' };
const CONTROL_LABEL: Record<string, string> = { permit_zone: 'Permit zone', no_stopping: 'No stopping', no_parking: 'No parking', loading_zone: 'Loading zone', clearway: 'Clearway', bus_zone: 'Bus zone', taxi_zone: 'Taxi zone', accessible: 'Disabled only', works_zone: 'Works zone', time_limit: 'Time limit', metered: 'Metered', ticket: 'Ticket', other: 'Other control' };
/** A sign code as on the handset ("2P") or an untimed control's name ("Permit zone"). */
export const controlLabel = (c: string) => CONTROL_LABEL[c] || c;

const STREET_TYPES: Record<string, string> = { street: 'st', road: 'rd', avenue: 'ave', parade: 'pde', place: 'pl', lane: 'ln', esplanade: 'esp', crescent: 'cres', grove: 'gr', terrace: 'tce', drive: 'dr', boulevard: 'bvd', court: 'ct', close: 'cl', highway: 'hwy', stret: 'st' };
/** A street name for comparing: lower case, no punctuation, street types abbreviated (Street = St). */
export function streetKey(v: unknown) {
  return String(v || '').toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
    .split(' ').map((w) => STREET_TYPES[w] || w).join(' ');
}
const isKerb = (l: ListSummary) => l.type === 'timed' || l.type === 'permit_zone';
/** One kerb: street, the two cross streets in either order, side, and part (extent or sub-extent). */
export function kerbKey(l: ListSummary) {
  const g = l.segment;
  if (!g || !isKerb(l)) return null;
  const a = streetKey(g.fromStreet); const b = streetKey(g.toStreet);
  const part = (l.externalId && l.externalId.split(':')[2]) || [streetKey(g.subFrom), streetKey(g.subTo)].filter(Boolean).join('>') || 'all';
  return [streetKey(g.street), a < b ? `${a}|${b}` : `${b}|${a}`, String(g.side || '').toLowerCase(), part === 'all' ? '' : part].join('::');
}
/** Lists that share a kerb with another list: id → how many lists are on that kerb. */
export function duplicateGroups(lists: ListSummary[]) {
  const by = new Map<string, string[]>();
  for (const l of lists) { const k = kerbKey(l); if (k) by.set(k, [...(by.get(k) || []), l.id]); }
  const out = new Map<string, number>();
  for (const ids of by.values()) if (ids.length > 1) ids.forEach((id) => out.set(id, ids.length));
  return out;
}
/** The server's same-name groups as list id → the ids in its group. */
export function nameGroupsById(groups: NameGroup[]) {
  const out = new Map<string, string[]>();
  for (const g of groups) for (const id of g.ids) out.set(id, g.ids);
  return out;
}
/** Mirrors src/lib/listDuplicates.ts listNameKey: case, punctuation and leading zeros ignored (COPP-RPA-9 = COPP-RPA-09). */
export function listNameKey(name: unknown) {
  const parts = String(name || '').replace(/İ/g, 'I').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z]+|[0-9]+/g) || [];
  return parts.map((p) => (/^[0-9]+$/.test(p) ? p.replace(/^0+(?=[0-9])/, '') : p)).join(' ');
}
/** A kerb list with no published map position (owner 18/12/2026): it cannot be ordered nearest first on a handset. */
export const isUnplaced = (l: ListSummary) => isKerb(l) && !(l.segment && l.segment.placed);

/** Every word of the search must appear in the list's name, street, cross streets, suburb, IDs, zones, payment numbers, signs or permits. */
function haystack(l: ListSummary) {
  const g: Partial<Segment> = l.segment || {};
  return [l.name, g.street, g.fromStreet, g.toStreet, g.suburb, g.subFrom, g.subTo, l.externalId, l.displayId, l.patrolZoneName, l.patrolZone && `pea ${l.patrolZone}`, l.rpa && `rpa ${l.rpa}`, ...(l.acceptedAreas || []).map((a) => `rpa ${a}`),
    ...(l.payStay || []), ...(l.meters || []), ...(l.codes || []).map(controlLabel), ...(l.codes || []), ...(l.plates || []), ...(l.permitNos || []), l.ownerOfficer, l.updatedBy]
    .filter(Boolean).join(' ').toLowerCase();
}
export function filterLists(all: ListSummary[], f: ListFilters, dup: Map<string, number>, named: Map<string, string[]>, selected: Set<string>) {
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  const out = all.filter((l) =>
    (!f.type || l.type === f.type) &&
    (!f.source || l.source === f.source) &&
    (!f.pea || (f.pea === '-' ? !l.patrolZone : l.patrolZone === f.pea)) &&
    (!f.rpa || (f.rpa === '-' ? !l.rpa : kerbAreasOf(l).includes(f.rpa))) &&
    (f.show !== 'duplicates' || dup.has(l.id)) &&
    (f.show !== 'names' || named.has(l.id)) &&
    (f.show !== 'unsigned' || (l.type === 'timed' && !(l.codes || []).length)) &&
    (f.show !== 'unplaced' || isUnplaced(l)) &&
    (f.show !== 'selected' || selected.has(l.id)) &&
    (!words.length || (() => { const hay = haystack(l); return words.every((w) => hay.includes(w)); })()));
  if (f.show === 'duplicates') out.sort((x, y) => (kerbKey(x) || '').localeCompare(kerbKey(y) || '') || (x.source === y.source ? 0 : x.source === 'system' ? -1 : 1));
  if (f.show === 'names') out.sort((x, y) => `${x.type} ${listNameKey(x.name)}`.localeCompare(`${y.type} ${listNameKey(y.name)}`, 'en', { numeric: true }) || (y.entries || 0) - (x.entries || 0));
  return out;
}

const naturally = (x: string, y: string) => x.localeCompare(y, 'en', { numeric: true });
/** The PEA and RPA values the filters offer, in natural order. */
export const zonesOf = (all: ListSummary[]) => [...new Set(all.map((l) => l.patrolZone).filter((z): z is string => !!z))].sort(naturally);
/** A kerb's own RPA and the other areas it accepts (WS7), upper case. */
export const kerbAreasOf = (l: ListSummary) => [...(l.rpa ? [String(l.rpa).toUpperCase()] : []), ...(l.acceptedAreas || []).map((a) => a.toUpperCase())];
export const areasOf = (all: ListSummary[]) => [...new Set(all.flatMap(kerbAreasOf))].sort(naturally);

/** The second line of a list's row: suburb, PEA, RPA, payment numbers and signs. */
export function whereLine(l: ListSummary) {
  return [l.segment?.suburb, l.patrolZone && `PEA ${l.patrolZone}`, l.rpa && `RPA ${l.rpa}${l.acceptedAreas?.length ? ` (+${l.acceptedAreas.join(', ')})` : ''}`, l.payStay?.length && `PayStay ${l.payStay.join(', ')}`,
    l.meters?.length && `Meter ${l.meters.join(', ')}`, l.codes?.length && l.codes.map(controlLabel).join(' · ')].filter(Boolean).join(' · ');
}

/** hh:mm in the council's time zone (review F8). */
const hhmm = (v: number) => { const d = partsIn(v); return `${String(d.h).padStart(2, '0')}:${String(d.mi).padStart(2, '0')}`; };
/** A delete check's warning when lists were scanned today: officers may have timings running on them (16/12/2026). */
export function scannedWarning(lists: number, last?: number) {
  if (!lists) return '';
  return `\n\n⚠ ${lists === 1 ? '1 list was' : `${lists} lists were`} scanned today${last ? ` (last ${hhmm(last)})` : ''}. Deleting ends any timings running on ${lists === 1 ? 'it' : 'them'}: wait until the patrol ends.`;
}

/** The lists in a publish file: a PlateWatch backup ({ lists }) or a JSON array of lists. */
export function listsInFile(data: unknown): Record<string, unknown>[] {
  const xs = Array.isArray(data) ? data : Array.isArray((data as { lists?: unknown })?.lists) ? (data as { lists: unknown[] }).lists : [];
  return xs.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
}
/** The Melbourne system lists file adds only lists not already held (it never replaces one). */
export const isAddOnlyFile = (data: unknown) => (data as { schema?: unknown })?.schema === 'platewatch.melbourne_system_lists.v1';
/**
 * Permit and hot lists in one file whose names match each other ("A = B"), which the server's check
 * cannot see because it checks one batch at a time.
 */
export function sameNamesInFile(lists: Record<string, unknown>[]) {
  const by = new Map<string, Record<string, unknown>[]>();
  for (const l of lists) {
    if (l.type !== 'allow' && l.type !== 'hot') continue;
    const key = listNameKey(l.name);
    if (key) by.set(`${String(l.type)} ${key}`, [...(by.get(`${String(l.type)} ${key}`) || []), l]);
  }
  return [...by.values()].filter((g) => new Set(g.map((l) => l.id)).size > 1).map((g) => g.map((l) => String(l.name)).join(' = '));
}

/* ───────────── The list editor (owner 18/12/2026), ported from console.js ───────────── */

export type Entry = { id: string; plate?: string; key?: string; addedAt?: number; risks?: string[]; [k: string]: unknown };
export type FieldKind = 'text' | 'date' | 'risk' | 'textarea';
export const ENTRY_FIELDS: Record<'allow' | 'hot', [string, string, FieldKind][]> = {
  allow: [['plate', 'Plate', 'text'], ['permitNo', 'Permit number', 'text'], ['label', 'Label (resident, address)', 'text'], ['validFrom', 'Valid from', 'date'], ['validTo', 'Valid to', 'date'],
    ['rpa', 'RPA', 'text'], ['registrationState', 'State', 'text'], ['make', 'Make', 'text'], ['colour', 'Colour', 'text']],
  hot: [['plate', 'Plate', 'text'], ['riskLevel', 'Risk level', 'risk'], ['alertMessage', 'Alert message (shown first on the pop-up)', 'text'], ['make', 'Make', 'text'], ['colour', 'Colour', 'text'], ['notes', 'Notes', 'textarea']],
};
export const RISK_LEVEL: Record<string, string> = { caution: 'Caution', high: 'High risk', extreme: 'Extreme risk' };
export const RISK_TAG: Record<string, string> = { aggressive: 'Aggressive', previous_assault: 'Previous assault', spitting: 'Spitting', verbal_abuse: 'Verbal abuse', threats: 'Threats / intimidation', weapon_sighted: 'Weapon sighted', flees_evades: 'Flees / evades', other: 'Other' };

/** Mirrors src/lib/plate.ts plateKey: the plate for comparing (upper case, letters and digits only). */
export const plateKeyOf = (p: unknown) => String(p || '').replace(/İ/g, 'I').normalize('NFKD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * An entry from an older import may have no ID, or share one with another entry (two imports numbered
 * the same way): give it its own (the server keeps it on save), so the editor can follow each entry by ID.
 */
export function withEntryIds(entries: unknown, random = () => Math.random().toString(36).slice(2, 8)): Entry[] {
  if (!Array.isArray(entries)) return [];
  const seen = new Set<string>();
  return entries.filter((e): e is Record<string, unknown> => !!e && typeof e === 'object').map((e, i) => {
    const own = typeof e.id === 'string' && e.id && !seen.has(e.id) ? e.id : `e-loaded-${i}-${random()}`;
    seen.add(own);
    return { ...e, id: own } as Entry;
  });
}

/** Plates entered more than once: plate → the entries' indexes. */
export function repeatedIn(entries: Entry[]) {
  const by = new Map<string, number[]>();
  entries.forEach((e, i) => { const k = plateKeyOf(e.plate); if (k) by.set(k, [...(by.get(k) || []), i]); });
  return new Map([...by].filter(([, ix]) => ix.length > 1));
}

const isBlank = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
/**
 * Mirrors the server's dedupeEntries (latest added kept, blanks filled from the others), for "Keep one entry
 * per plate". The kept entry of each plate keeps its ID, so an open edit of a plate that was not repeated stays
 * open with its unsaved changes (Codex review, PR #108).
 */
export function combineRepeats(entries: Entry[]): Entry[] {
  const groups = new Map<string, { e: Entry; i: number }[]>(); const order: string[] = [];
  entries.forEach((e, i) => {
    const k = plateKeyOf(e.plate) || `#${i}`;
    if (!groups.has(k)) { groups.set(k, []); order.push(k); }
    groups.get(k)!.push({ e, i });
  });
  return order.map((k) => {
    const ranked = groups.get(k)!.sort((a, b) => ((b.e.addedAt || 0) - (a.e.addedAt || 0)) || (b.i - a.i));
    const top = ranked[0]!.e; const p = plateKeyOf(top.plate);
    const kept: Entry = { ...top, ...(p ? { plate: p, key: p } : {}) };
    for (const { e } of ranked.slice(1)) for (const [f, v] of Object.entries(e)) if (!['id', 'key', 'plate', 'addedAt'].includes(f) && isBlank(kept[f]) && !isBlank(v)) kept[f] = v;
    return kept;
  });
}

export type Draft = { name: string; notes: string; entries: Entry[] };
/** What changed against the opened version: entries added, changed and deleted; name or notes. */
export function listChanges(opened: { name?: unknown; notes?: unknown; entries?: Entry[] }, draft: Draft) {
  const base = new Map((opened.entries || []).map((e) => [e.id, JSON.stringify(e)]));
  const ids = new Set(draft.entries.map((e) => e.id));
  const added = draft.entries.filter((e) => !base.has(e.id)).length;
  const changed = draft.entries.filter((e) => base.has(e.id) && base.get(e.id) !== JSON.stringify(e)).length;
  const removed = [...base.keys()].filter((id) => !ids.has(id)).length;
  const meta = draft.name !== String(opened.name || '') || draft.notes !== String(opened.notes || '');
  return { added, changed, removed, meta, any: added + changed + removed > 0 || meta };
}

/**
 * After lists change on the server (published from a file, merged, deleted): the table and every
 * opened list. An opened list is cached without expiry while it is edited, so it must be marked stale
 * here or reopening it shows the version before the change.
 */
export function refreshLists(qc: { invalidateQueries: (f: { queryKey: readonly unknown[] }) => Promise<void> }): Promise<void> {
  return Promise.all([qc.invalidateQueries({ queryKey: ['lists'] }), qc.invalidateQueries({ queryKey: ['list'] })]).then(() => undefined);
}

/* ───────────── Other councils' hot lists (owner 26/12/2026) ───────────── */

export type SharedHotEntry = Entry & { ours?: { id: string; name: string } };
export type SharedHot = { groups: { council: string; entries: SharedHotEntry[] }[] };
