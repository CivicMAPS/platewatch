/**
 * Duplicate lists and duplicate entries (owner 18/12/2026, after the CoPP RPA permit lists were
 * imported twice: "COPP-RPA-9" and "COPP-RPA-09" held the same permits under two names).
 *
 * - Two entry lists (permits or hot list) of the same type are the same list when their names match
 *   once case, punctuation and leading zeros are ignored: "COPP-RPA-9" = "COPP RPA 09" = "copp_rpa_009",
 *   "RPA 9.1" = "RPA 09.01". Kerb lists keep their kerb check (street, cross streets, side and part).
 * - Within a list, two entries are the same entry when their plates match (`plateKey`). Merging keeps
 *   one entry per plate: the preferred one, with any field it lacks taken from the others; a field the
 *   entries disagree on is reported as a conflict.
 *
 * Pure functions: used by the server (console list editing, merge and publish). The console mirrors
 * `listNameKey` and the entry check in console.js for its live warnings; the server decides.
 */
import { foldAccents, plateKey } from './plate';

/** Lists that hold plate entries (the console edits these; kerb lists have none). */
export const ENTRY_LIST_TYPES = ['allow', 'hot'] as const;
export type EntryListType = (typeof ENTRY_LIST_TYPES)[number];
export const isEntryListType = (t: unknown): t is EntryListType => t === 'allow' || t === 'hot';

/**
 * A list name for comparing: lower case, accents folded, split into words and numbers (a letter next
 * to a digit splits too: "RPA9" = "RPA 9"), every number without its leading zeros ("09" = "9").
 */
export function listNameKey(name: string): string {
  const parts = foldAccents(String(name ?? '')).toLowerCase().match(/[a-z]+|[0-9]+/g) ?? [];
  return parts.map((p) => (/^[0-9]+$/.test(p) ? p.replace(/^0+(?=[0-9])/, '') : p)).join(' ');
}

export interface NamedList {
  id: string;
  type: string;
  name?: string | null;
}

export interface NameGroup {
  type: string;
  key: string;
  ids: string[];
}

/** Entry lists of one type whose names match (`listNameKey`): every group of two or more. */
export function nameDuplicateGroups(lists: readonly NamedList[]): NameGroup[] {
  const by = new Map<string, NameGroup>();
  for (const l of lists) {
    if (!isEntryListType(l.type)) continue;
    const key = listNameKey(l.name ?? '');
    if (!key) continue;
    const k = `${l.type}\u0000${key}`;
    const g = by.get(k) ?? { type: l.type, key, ids: [] };
    if (!g.ids.includes(l.id)) g.ids.push(l.id);
    by.set(k, g);
  }
  return [...by.values()].filter((g) => g.ids.length > 1);
}

export interface Entry {
  id: string;
  plate: string;
  key?: string;
  addedAt?: number;
  [field: string]: unknown;
}

export interface EntryConflict {
  plate: string;
  field: string;
  kept: unknown;
  dropped: unknown;
}

export interface DedupeResult<E extends Entry> {
  entries: E[];
  /** Entries dropped because another entry for the same plate was kept. */
  removed: number;
  /** Plates entered more than once, and how many times. */
  repeated: { plate: string; count: number }[];
  conflicts: EntryConflict[];
}

/** Fields that identify or date an entry: never compared or filled. */
const OWN_FIELDS = new Set(['id', 'key', 'plate', 'addedAt']);
const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)
  || (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === 0);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** An entry's plate for comparing. */
export const entryKey = (e: Pick<Entry, 'plate'>): string => plateKey(String(e.plate ?? ''));

/** Plates that appear more than once in `entries`. */
export function repeatedPlates(entries: readonly Pick<Entry, 'plate'>[]): { plate: string; count: number }[] {
  const n = new Map<string, number>();
  for (const e of entries) { const k = entryKey(e); if (k) n.set(k, (n.get(k) ?? 0) + 1); }
  return [...n].filter(([, c]) => c > 1).map(([plate, count]) => ({ plate, count }));
}

/**
 * One entry per plate. `prefer`: `latest` keeps the entry added last (`addedAt`; on a tie, the later
 * one in the array); `last` keeps the later one in the array (a file being published wins). The kept
 * entry takes any field it lacks from the others, the most preferred first. Order: first appearance.
 */
export function dedupeEntries<E extends Entry>(entries: readonly E[], prefer: 'latest' | 'last' = 'latest'): DedupeResult<E> {
  const groups = new Map<string, { first: number; items: { e: E; i: number }[] }>();
  const loose: { e: E; i: number }[] = [];
  entries.forEach((e, i) => {
    const k = entryKey(e);
    if (!k) { loose.push({ e, i }); return; }
    const g = groups.get(k) ?? { first: i, items: [] };
    g.items.push({ e, i });
    groups.set(k, g);
  });
  const out: { e: E; i: number }[] = [...loose];
  const conflicts: EntryConflict[] = [];
  const repeated: { plate: string; count: number }[] = [];
  let removed = 0;
  for (const [k, g] of groups) {
    if (g.items.length === 1) { out.push({ e: g.items[0]!.e, i: g.first }); continue; }
    repeated.push({ plate: k, count: g.items.length });
    removed += g.items.length - 1;
    const ranked = [...g.items].sort((a, b) =>
      prefer === 'latest' ? ((b.e.addedAt ?? 0) - (a.e.addedAt ?? 0)) || (b.i - a.i) : b.i - a.i);
    const kept = { ...ranked[0]!.e } as Record<string, unknown>;
    for (const { e } of ranked.slice(1)) {
      for (const [field, v] of Object.entries(e)) {
        if (OWN_FIELDS.has(field) || isEmpty(v)) continue;
        if (isEmpty(kept[field])) kept[field] = v;
        else if (!same(kept[field], v) && !conflicts.some((c) => c.plate === k && c.field === field && same(c.dropped, v))) {
          conflicts.push({ plate: k, field, kept: kept[field], dropped: v });
        }
      }
    }
    out.push({ e: kept as E, i: g.first });
  }
  out.sort((a, b) => a.i - b.i);
  // Two lists can number their entries the same way: every kept entry gets its own ID (the first
  // keeps it; a later one with the same ID is renamed), so handsets and the console tell them apart.
  // Every original ID is reserved first, so a renamed entry never takes the ID of a later one.
  const taken = new Set(out.map(({ e }) => String(e.id ?? '')).filter(Boolean));
  const used = new Set<string>();
  const unique = out.map(({ e }) => {
    let id = String(e.id ?? '');
    if (id && !used.has(id)) { used.add(id); return e; }
    const stem = id || 'e';
    let n = 2;
    while (taken.has(`${stem}~${n}`) || used.has(`${stem}~${n}`)) n++;
    id = `${stem}~${n}`;
    used.add(id);
    return { ...e, id };
  });
  return { entries: unique, removed, repeated, conflicts };
}

/** Distinct non-empty notes, in order, one per line. */
export function mergeNotes(notes: readonly unknown[]): string {
  const seen: string[] = [];
  for (const n of notes) {
    const t = typeof n === 'string' ? n.trim() : '';
    if (t && !seen.includes(t)) seen.push(t);
  }
  return seen.join('\n');
}
