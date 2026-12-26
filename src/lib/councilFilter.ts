/**
 * Council in use (owner 26/12/2026). Choosing one in Settings shows only that council's lists on
 * Lists, Choose list and the map, and the Scan button picks only its kerbs. Automatic follows GPS on
 * the list pages; the Scan button, Nearby and the map then keep both councils, so the far side of a
 * boundary street is never hidden. Only hot lists cross between councils; the officer's own open
 * timings also stay on the map. How a plate is checked, and the council a notice is issued for, do not depend on it.
 */
import { KNOWN_COUNCILS, listCouncils, normaliseCouncil } from './listCouncil';
import { distanceToPoints, type KerbList, type LatLng } from './segmentPosition';
import type { PlateList } from './types';

const known = new Set(KNOWN_COUNCILS);
const councilsOf = (l: PlateList) => listCouncils(l).filter((c) => known.has(c));

/**
 * Whether a list belongs under `council` ('' = every council). Only hot lists cross between councils
 * (owner 26/12/2026). A list that names no council belongs to `home`, the handset's registered one.
 */
export function inCouncil(l: PlateList, council: string, home: string): boolean {
  return !council || l.type === 'hot' || belongsTo(l, council, home);
}

function belongsTo(l: PlateList, council: string, home: string): boolean {
  const codes = councilsOf(l);
  return (codes.length ? codes : [normaliseCouncil(home)]).includes(normaliseCouncil(council));
}

/** The council's own lists, without the hot lists every council shares. */
export const councilCount = (lists: readonly PlateList[], council: string, home: string): number =>
  lists.filter((l) => l.type !== 'hot' && belongsTo(l, council, home)).length;

const metres = (a: LatLng, b: LatLng) => Math.hypot((a.lat - b.lat) * 111_320, (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180));

/** A council is "here" when one of its kerbs is within this far. */
const REACH_M = 2_000;
/** The other council's kerb must be this much nearer before Automatic switches: no flicker along a boundary. */
const SWITCH_M = 30;
const MOVED_M = 25;
const MAX_ACCURACY_M = 100;

/**
 * Automatic: the council of the nearest kerb, measured to its line as Home and Lists do. A kerb that
 * names no council counts as `home`'s. Keeps its last answer without a usable fix, and until the
 * handset moves or the lists, the registered council or the kerb positions (`revision`) change.
 */
export function councilTracker() {
  let current = '';
  let at: LatLng | null = null;
  let seen: { lists: readonly PlateList[]; home: string; revision: number } | null = null;
  return (lists: readonly PlateList[], points: (l: KerbList) => readonly LatLng[] | null, fix: { latitude: number; longitude: number; accuracy: number } | null, home: string, revision: number): string => {
    if (!fix || fix.accuracy > MAX_ACCURACY_M) return current;
    const here = { lat: fix.latitude, lng: fix.longitude };
    if (at && seen?.lists === lists && seen.home === home && seen.revision === revision && metres(at, here) < MOVED_M) return current;
    const nearest = new Map<string, number>();
    let placed = false;
    for (const l of lists) {
      if (l.type !== 'timed' && l.type !== 'permit_zone') continue;
      const pts = points(l);
      if (!pts?.length) continue;
      placed = true;
      const code = councilsOf(l)[0] ?? normaliseCouncil(home);
      const d = distanceToPoints(here, pts);
      if (d <= REACH_M && d < (nearest.get(code) ?? Infinity)) nearest.set(code, d);
    }
    if (!placed) return current; // the kerbs' positions are still loading: look again next time
    at = here;
    seen = { lists, home, revision };
    const best = [...nearest].sort((a, b) => a[1] - b[1])[0];
    if (!best) current = '';
    else if (best[1] + SWITCH_M <= (nearest.get(current) ?? Infinity)) current = best[0];
    return current;
  };
}

/** One answer for every page, so moving between them does not start again. */
export const councilHere = councilTracker();

/** The council the list pages narrow to ('' = every list). */
export const shownCouncil = (setting: string, here: string, all: boolean): string => (all ? '' : setting || here);

/** "All councils" on the list pages: held until the app restarts or the setting changes. */
let all = false;
export const showingAllCouncils = (): boolean => all;
export const setShowAllCouncils = (on: boolean): void => { all = on; };

/** Set when a council is chosen: the next map opened moves to it, once. */
let mapMove = false;
export function councilChosen(council: string): void {
  all = false;
  mapMove = !!council;
}
export function takeMapMove(): boolean {
  const was = mapMove;
  mapMove = false;
  return was;
}

/** A kerb in the middle of the council's mapped ones, or null when the handset is already among them. */
export function councilArea(segments: readonly { points: readonly LatLng[] }[], here: LatLng | null): LatLng | null {
  const mids = segments.flatMap((s) => s.points[Math.floor(s.points.length / 2)] ?? []);
  if (!mids.length || (here && mids.some((m) => metres(m, here) <= REACH_M))) return null;
  const median = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)]!;
  const middle = { lat: median(mids.map((m) => m.lat)), lng: median(mids.map((m) => m.lng)) };
  return mids.reduce((best, m) => (metres(m, middle) < metres(best, middle) ? m : best));
}

export interface CouncilWarning { issuing: string; inUse: string }

/** What a notice's hand-off records of its kerb (`location`, and a 728's permit zone). */
interface NoticeKerb { location?: unknown; offence?: unknown }

/** The council of the kerb a notice was started at: its display ID, permit zone, then extent ID. */
function noticeCouncils(n: NoticeKerb): string[] {
  const at = (n.location ?? {}) as { displayId?: unknown; externalId?: unknown };
  const zone = (n.offence as { permitCheck?: { zone?: { councilCode?: unknown } } } | undefined)?.permitCheck?.zone;
  const named = [
    { type: 'timed', displayId: at.displayId },
    { type: 'permit_zone', councilCode: zone?.councilCode },
    { type: 'timed', externalId: at.externalId },
  ].map((l) => listCouncils(l).filter((c) => known.has(c)));
  return named.find((c) => c.length) ?? [];
}

/**
 * The notice's council (the handset's registration) is not its kerb's, or the one chosen in Settings.
 * The notice's own record comes first: a reissue can outlive the kerb's list (PR 175 review).
 */
export function councilWarning(issuing: string, notice: NoticeKerb, list: PlateList | undefined, setting: string): CouncilWarning | null {
  const from = normaliseCouncil(issuing);
  const recorded = noticeCouncils(notice);
  const kerb = recorded.length ? recorded : list ? councilsOf(list) : [];
  const inUse = kerb.length ? (kerb.includes(from) ? from : kerb[0]!) : normaliseCouncil(setting);
  return inUse && inUse !== from ? { issuing: from, inUse } : null;
}
