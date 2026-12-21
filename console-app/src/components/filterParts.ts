/**
 * The pure parts of the WS1 filter controls (FilterBar, Combo, DateRange, Pager), kept out of the
 * .tsx files so logic tests can import them.
 */

/** One choice: what it filters by, what it shows, a note beside it, and its group heading. */
export type ComboOption = { value: string; label: string; note?: string; group?: string };

/** A date filter: Today only, or From and To (YYYY-MM-DD, either may be open). */
export type DateValue = { today: boolean; from?: string; to?: string };

const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** How a set date filter reads on its control; null when none is set. */
export function dateLabel(v: DateValue): string | null {
  if (v.today) return 'Today';
  if (v.from && v.to) return v.from === v.to ? dmy(v.from) : `${dmy(v.from)} – ${dmy(v.to)}`;
  if (v.from) return `From ${dmy(v.from)}`;
  if (v.to) return `To ${dmy(v.to)}`;
  return null;
}

/** The page numbers to show: the first, the last, and two either side of this one, with gaps. */
export function pageList(page: number, pages: number): (number | null)[] {
  const keep = new Set([1, pages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pages));
  if (page <= 3) [2, 3].forEach((p) => p <= pages && keep.add(p));
  if (page >= pages - 2) [pages - 1, pages - 2].forEach((p) => p >= 1 && keep.add(p));
  const out: (number | null)[] = [];
  [...keep].sort((a, b) => a - b).forEach((p, i, all) => { if (i && p - all[i - 1]! > 1) out.push(null); out.push(p); });
  return out;
}
