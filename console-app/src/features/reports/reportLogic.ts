/**
 * Lists › Reports (decision 3c, designs approved 19/12/2026 as decision 3d): what officers report
 * from the handset, a missing list or a kerb list's missing restrictions, for a manager to link to
 * the list published for it or to close with a reason.
 */
import { kerbKey, type ListSummary } from '../lists/listLogic';
import { kerbLines, listDifference, listHasSign, readingLine, rowsFromSigns, type KerbBody, type SignForForm } from '../../../../src/lib/signForm';
import type { SignReading } from '../../../../src/lib/signText';

export type ReportStatus = 'open' | 'published' | 'closed';
export type ReportShow = ReportStatus | 'all';
export type Report = {
  id: string; kind: 'restrictions' | 'missing_list'; officerNumber: string | null;
  listId: string | null; displayId: string | null; street: string; fromStreet: string; toStreet: string; suburb: string | null;
  listedSide: string | null; side: string; sideCorrected: boolean; note: string | null;
  roadSegmentId: string | null;
  location: { lat: number; lng: number; accuracyM: number | null } | null;
  reportedAt: number; receivedAt: number; status: ReportStatus;
  resolvedAt: number | null; resolvedBy: string | null; publishedListId: string | null; publishedListName: string | null;
  /** What kind of list it is linked to (null: none, or deleted since), and what a kerb list holds now. */
  publishedListType: string | null; publishedSigns: string[];
  closeReason: string | null; closeNote: string | null;
};
export type ReportsResponse = { reports: Report[]; closeReasons: Record<string, string> };

export const SHOWS: [ReportShow, string][] = [['open', 'Open'], ['published', 'Published'], ['closed', 'Closed'], ['all', 'All']];

export function reportCounts(rs: Report[]): Record<ReportShow, number> {
  const c: Record<ReportShow, number> = { open: 0, published: 0, closed: 0, all: rs.length };
  for (const r of rs) c[r.status] += 1;
  return c;
}

export const filterReports = (rs: Report[], show: ReportShow): Report[] => (show === 'all' ? rs : rs.filter((r) => r.status === show));

export const kindLabel = (r: Pick<Report, 'kind'>) => (r.kind === 'missing_list' ? 'Missing list' : 'Missing restrictions');

const SIDE: Record<string, string> = { both: 'Both', north: 'North', south: 'South', east: 'East', west: 'West', centre: 'Centre', odd: 'Odd numbers', even: 'Even numbers' };
export const sideLabel = (s: string | null | undefined) => (s ? SIDE[s] ?? s : '—');
/** "East (listed West)" when the officer corrected the side of a listed segment. */
export const sideText = (r: Pick<Report, 'side' | 'listedSide' | 'sideCorrected'>) =>
  r.sideCorrected ? `${sideLabel(r.side)} (listed ${sideLabel(r.listedSide)})` : sideLabel(r.side);

export const betweenText = (r: Pick<Report, 'fromStreet' | 'toStreet'>) => `${r.fromStreet} – ${r.toStreet}`;

const SUFFIX: Record<string, string> = {
  street: 'st', road: 'rd', parade: 'pde', avenue: 'ave', av: 'ave', drive: 'dr', place: 'pl', lane: 'ln', crescent: 'cres', court: 'ct',
  terrace: 'tce', highway: 'hwy', boulevard: 'blvd', esplanade: 'esp', grove: 'gr', close: 'cl', square: 'sq', way: 'wy',
};
/** A street name compared loosely: case, punctuation and "Road" / "Rd" do not matter. */
export const streetKey = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean).map((w) => SUFFIX[w] ?? w).join(' ');

/** The same street segment, either way round. */
export const segmentKey = (r: Pick<Report, 'street' | 'fromStreet' | 'toStreet'>) =>
  `${streetKey(r.street)}|${[streetKey(r.fromStreet), streetKey(r.toStreet)].sort().join('|')}`;

/** Other reports of the same segment, newest first. */
export const alsoReported = (r: Report, all: Report[]): Report[] => {
  const k = segmentKey(r);
  return all.filter((x) => x.id !== r.id && segmentKey(x) === k).sort((a, b) => b.receivedAt - a.receivedAt);
};

/** "Published · Trial Street" or "Closed · Duplicate report · note". */
export function outcomeLine(r: Report, reasons: Record<string, string>): string {
  if (r.status === 'published') return `Published · ${r.publishedListName ?? r.publishedListId ?? ''}`;
  if (r.status === 'closed') return ['Closed', r.closeReason ? reasons[r.closeReason] ?? r.closeReason : '', r.closeNote ?? ''].filter(Boolean).join(' · ');
  return 'Open';
}

export function closeProblem(reason: string, note: string): string | null {
  if (!reason) return 'Choose a reason.';
  if (reason === 'other' && !note.trim()) return 'A note is required for "Other".';
  return null;
}

export const photoPath = (r: Pick<Report, 'id'>) => `/api/console/restriction-reports/${encodeURIComponent(r.id)}/photo`;

/** Lists of a kerb; the others hold vehicles and never answer a report. */
export const isKerbType = (type: string | null | undefined) => type === 'timed' || type === 'permit_zone';

/**
 * The published list of the reported kerb, for its sign to be added to. Where the officer corrected the
 * side, a list of that side comes first; else the list they had open, whose side is then wrong.
 *
 * Streets share names across suburbs: a list in another suburb, or of another road segment, is never
 * chosen. Where neither says which list it is, or several fit, the manager chooses (`choose`).
 */
export function kerbListFor<L extends Pick<ListSummary, 'id' | 'type' | 'source' | 'segment' | 'externalId' | 'roadSegmentId'>>(
  r: Pick<Report, 'street' | 'fromStreet' | 'toStreet' | 'side' | 'suburb' | 'roadSegmentId' | 'listId' | 'sideCorrected'>, lists: readonly L[],
): { list: L; sideWrong: boolean } | { choose: L[] } | null {
  const kerbs = lists.filter((l) => l.source === 'system' && l.type === 'timed');
  const named = r.listId ? kerbs.find((l) => l.id === r.listId) : undefined;
  if (named && !r.sideCorrected) return { list: named, sideWrong: false };
  const at = { type: 'timed', segment: { street: r.street, fromStreet: r.fromStreet, toStreet: r.toStreet, side: r.side } } as ListSummary;
  const alike = (x: string | null | undefined, y: string | null | undefined) => (x?.trim() && y?.trim() ? streetKey(x) === streetKey(y) : null);
  const same = kerbs.filter((l) => l.id !== named?.id && kerbKey(l as unknown as ListSummary) === kerbKey(at))
    .map((l) => ({ l, suburb: alike(l.segment?.suburb, r.suburb), road: alike(l.roadSegmentId, r.roadSegmentId) }))
    .filter((x) => x.suburb !== false && x.road !== false);
  const sure = same.filter((x) => x.suburb || x.road);
  if (sure.length === 1) return { list: sure[0]!.l, sideWrong: false };
  if (same.length) return { choose: (sure.length ? sure : same).map((x) => x.l) };
  return named ? { list: named, sideWrong: true } : null;
}

/** The sign as read, for the kerb form: rows for what the list does not have yet. */
export function signForForm(q: { data?: SignReading[]; isError: boolean }, list?: KerbBody): SignForForm {
  if (q.isError) return { state: 'failed' };
  if (!q.data) return { state: 'reading' };
  const on = q.data.filter((s) => s.kind && list && listHasSign(list, s));
  const other = new Map(q.data.flatMap((s) => { const x = s.kind && list ? listDifference(list, s) : null; return x ? [[s, x] as const] : []; }));
  return { state: 'read', rows: rowsFromSigns(q.data.filter((s) => !on.includes(s) && !other.has(s))), already: on.map(readingLine), differs: [...other.values()] };
}

/** What a manager is told before linking a report to a list; null when the list has every sign that was read. */
export function linkWarning(list: KerbBody, signs: readonly SignReading[]): string | null {
  if (!kerbLines(list).length) return 'This list has no restrictions on it. Linking it leaves the kerb without them.';
  const lacking = signs.filter((s) => s.kind && !listHasSign(list, s));
  const differs = lacking.flatMap((s) => listDifference(list, s) ?? []);
  const missing = lacking.filter((s) => !listDifference(list, s)).map(readingLine);
  return [
    ...(missing.length ? [`This list does not have: ${missing.join('; ')}.`] : []),
    ...differs.map((x) => `This list has ${x.was}, but the sign shows ${x.sign}.`),
  ].join(' ') || null;
}

/** Published lists that could be the one for this report: the street's lists first, then by name. */
export function linkCandidates<L extends { id: string; type: string; source: string; name: string | null; deleted?: boolean; segment?: { street?: string } }>(
  lists: L[], r: Pick<Report, 'street'>, search: string,
): L[] {
  const want = streetKey(r.street);
  const words = streetKey(search);
  return lists
    .filter((l) => l.source === 'system' && isKerbType(l.type) && !l.deleted && (!words || streetKey(`${l.name ?? ''} ${l.segment?.street ?? ''}`).includes(words)))
    .map((l) => ({ l, same: streetKey(l.segment?.street ?? '') === want || streetKey(l.name ?? '').includes(want) }))
    .sort((a, b) => Number(b.same) - Number(a.same) || (a.l.name ?? '').localeCompare(b.l.name ?? ''))
    .slice(0, 50)
    .map((x) => x.l);
}
