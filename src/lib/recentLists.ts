/**
 * Home (owner, 2026-12-07): the 4 lists most recently used on this device (opened or scanned),
 * newest first, kept across restarts. Home shows them as pills after Unassigned.
 */
const KEY = 'platewatch.recentLists.v1';
export const RECENT_LISTS_MAX = 4;

function read(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : [];
  } catch {
    return [];
  }
}

/** Newest first. Kept a little longer than shown, so a deleted list's place is filled from older ones. */
export function recentListIds(): string[] {
  return read();
}

/** A list was opened or scanned: newest first, no repeats. */
export function markListUsed(id: string): void {
  if (!id) return;
  try {
    localStorage.setItem(KEY, JSON.stringify([id, ...read().filter((x) => x !== id)].slice(0, RECENT_LISTS_MAX * 3)));
  } catch {
    /* storage unavailable: recent lists are a convenience */
  }
}

/** The recent lists that still exist (and are shown), newest first, at most 4. */
export function recentLists<T extends { id: string }>(lists: readonly T[], ids: readonly string[] = read()): T[] {
  const byId = new Map(lists.map((l) => [l.id, l]));
  return ids.map((id) => byId.get(id)).filter((l): l is T => !!l).slice(0, RECENT_LISTS_MAX);
}
