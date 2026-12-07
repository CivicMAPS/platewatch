/**
 * Field test 2026-12-07 item 5 (owner): the 5 most recent home searches, on this device, kept
 * across restarts, newest first, with Clear.
 */
const KEY = 'platewatch.recentSearches.v1';
export const RECENT_MAX = 5;

function read(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

function write(v: readonly string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    /* storage unavailable: recent searches are a convenience */
  }
}

export function recentSearches(): string[] {
  return read();
}

/** Keep a search (the one a result was opened from): newest first, no repeats, at most 5. */
export function addRecentSearch(query: string): string[] {
  const q = query.trim().replace(/\s+/g, ' ');
  if (!q) return read();
  const next = [q, ...read().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, RECENT_MAX);
  write(next);
  return next;
}

export function clearRecentSearches(): void {
  write([]);
}
