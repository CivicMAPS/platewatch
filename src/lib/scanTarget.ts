/**
 * Owner 24/12/2026: what the overview's Scan button scans. The segment the handset is on is applied
 * by itself; the officer can change it, and is asked whenever GPS alone cannot tell which list it is.
 * Pure: the overview only draws the answer.
 */
import { extentId } from './engine';
import { FRESH_MS } from './geo';
import { differentPlace, nearbyAccuracyFloor, nearbySegments, type SideReading } from './patrolProximity';
import { isPlaceholderList } from './restrictionReport';
import { segmentNameKey, type KerbList, type LatLng } from './segmentPosition';
import type { GeoFix, PlateList } from './types';

/**
 * The officer's choice: `list` and `none` stand until "Use my location"; `here` answers the card's
 * question (which side, which list) for the segment the handset is on, and ends on the next one.
 */
export type ScanPick = { kind: 'list'; id: string } | { kind: 'here'; id: string } | { kind: 'none' };

export type ScanTarget =
  | { kind: 'ready'; list: PlateList; by: 'gps' | 'officer' }
  /** That list has no restrictions entered: scanning is off for it. */
  | { kind: 'blocked'; list: PlateList; by: 'gps' | 'officer' }
  | { kind: 'choose'; lists: KerbList[]; side: SideReading | null }
  | { kind: 'no_list' }
  | { kind: 'no_gps' }
  | { kind: 'no_segment' };

/** The segment is applied within this far of its line, plus the fix's accuracy (at most the second). */
const REACH_M = 30;
const REACH_ACCURACY_M = 20;

/** Held in memory only: a restart goes back to GPS. */
let current: ScanPick | null = null;
export const getScanPick = (): ScanPick | null => current;
export const setScanPick = (pick: ScanPick | null): void => { current = pick; };

const isKerb = (l: PlateList): l is KerbList => l.type === 'timed' || l.type === 'permit_zone';
const keyOf = (l: KerbList) => segmentNameKey(l.segment.street, l.segment.fromStreet, l.segment.toStreet);

const chosen = (list: PlateList, by: 'gps' | 'officer'): ScanTarget => ({ kind: isPlaceholderList(list) ? 'blocked' : 'ready', list, by });

/** The council's parking area and the EasyPark areas: two numbering schemes, compared only like with like. */
const SCHEMES = ['parking', 'easyPark'] as const;
type Areas = Record<(typeof SCHEMES)[number], string[]>;
function areasOf(l: KerbList): Areas {
  const clean = (xs: readonly (string | undefined)[]) => xs.map((x) => x?.trim() ?? '').filter(Boolean);
  const p = l.type === 'timed' ? l.payment : undefined;
  return { parking: clean([p?.parkingArea]), easyPark: clean(p?.easyPark ?? []) };
}
const overlap = (a: readonly string[], b: readonly string[]) => a.some((x) => b.includes(x));
/** Both give a number of one scheme (the council's first) and share none. */
function otherArea(a: Areas, b: Areas): boolean {
  const both = SCHEMES.find((s) => a[s].length && b[s].length);
  return !!both && !overlap(a[both], b[both]);
}
/** The bays a list names, with the kerb sign where the council numbers signs its own way. */
function baysOf(l: KerbList): Map<number, string> {
  if (l.type !== 'timed') return new Map();
  return new Map([...(l.bays ?? []).map((b) => [b, ''] as const), ...(l.bayPoints ?? []).map((p) => [p.bay, p.sign?.trim() ?? ''] as const)]);
}
/** The sign is this bay's in one of those areas: area number, then bay number (leading zeros allowed). */
const signOfArea = (sign: string, bay: number, areas: readonly string[]) =>
  areas.some((a) => sign.startsWith(a) && /^\d{1,3}$/.test(sign.slice(a.length)) && Number(sign.slice(a.length)) === bay);

/**
 * A bay's sign on list `l` can be that bay on `other`, which gives no sign for it, only its areas.
 * A sign made of the list's own area says nothing to a list with no area of that scheme; one the
 * council numbers its own way fits where the lists share an area.
 */
function signFits(sign: string, bay: number, l: KerbList, other: KerbList): boolean {
  const [own, its] = [areasOf(l), areasOf(other)];
  const given = SCHEMES.filter((s) => its[s].length);
  if (!given.length || given.some((s) => signOfArea(sign, bay, its[s]))) return true;
  const madeOf = SCHEMES.filter((s) => signOfArea(sign, bay, own[s]));
  return madeOf.length ? madeOf.some((s) => !its[s].length) : SCHEMES.some((s) => overlap(own[s], its[s]));
}

/** No bay both lists can hold has signs that differ, each given outright or made of area and bay. */
function sameSigns(a: KerbList, b: KerbList): boolean {
  const [as, bs] = [baysOf(a), baysOf(b)];
  const fits = (l: KerbList, mine: Map<number, string>, other: KerbList, its: Map<number, string>) => [...mine].every(([bay, sign]) => {
    if (!sign || (its.size && !its.has(bay))) return true;
    const that = its.get(bay);
    return that ? that === sign : signFits(sign, bay, l, other);
  });
  return fits(a, as, b, bs) && fits(b, bs, a, as);
}

/**
 * `entered` covers the same length of kerb as `blank`: the same part of the side and parking area
 * (bay numbers repeat between areas), and all its bays, by number and sign, where both list them.
 */
function sameExtent(entered: KerbList, blank: KerbList): boolean {
  if (extentId(entered.segment, entered.externalId) !== extentId(blank.segment, blank.externalId)) return false;
  if (otherArea(areasOf(entered), areasOf(blank))) return false;
  const has = baysOf(entered);
  return (!has.size || [...baysOf(blank).keys()].every((bay) => has.has(bay))) && sameSigns(entered, blank);
}

/**
 * Lists without restrictions give way to entered ones for the same kerb, never to a neighbouring
 * part of it: the signs there are not known (PR 158 review).
 */
function withoutCovered(lists: readonly KerbList[]): KerbList[] {
  return lists.filter((l) => !isPlaceholderList(l) || !lists.some((o) => !isPlaceholderList(o) && keyOf(o) === keyOf(l) && !differentPlace(o, l) && sameExtent(o, l)
    && (o.segment.side === l.segment.side || o.segment.side === 'both' || l.segment.side === 'both')));
}

export function scanTarget(input: {
  lists: readonly PlateList[];
  points: (l: KerbList) => readonly LatLng[] | null;
  centre: (l: KerbList) => readonly LatLng[] | null;
  /** The list's position is only a guess from its street names. */
  guessed?: (l: KerbList) => string | undefined;
  fix: GeoFix | null;
  now: number;
  accuracyLimit: number;
  pick: ScanPick | null;
}): ScanTarget {
  const { lists, points, centre, guessed, fix, now, accuracyLimit, pick } = input;
  if (pick?.kind === 'none') return { kind: 'no_list' };
  if (pick?.kind === 'list') {
    const list = lists.find((l) => l.id === pick.id);
    if (list) return chosen(list, 'officer');
  }
  const age = fix ? now - fix.timestamp : Infinity;
  if (!fix || !(fix.accuracy > 0 && fix.accuracy <= Math.max(accuracyLimit, nearbyAccuracyFloor)) || age < 0 || age > FRESH_MS) return { kind: 'no_gps' };
  const kerbs = lists.filter(isKerb);
  const near = nearbySegments(kerbs, points, fix, now, accuracyLimit, centre, guessed);
  const closest = near?.metres.get(near.on.id) ?? Infinity;
  const reach = REACH_M + Math.min(fix.accuracy, REACH_ACCURACY_M);
  if (!near || closest > reach) return { kind: 'no_segment' };

  // Another segment the fix cannot tell from the nearest one (a corner, or a parallel lane).
  const tied = kerbs.filter((l) => {
    const m = near.metres.get(l.id);
    return !near.onIds.has(l.id) && m !== undefined && m <= reach && m - closest < fix.accuracy;
  });
  // A list placed further along the block than the handset can be (other bays) is not under it.
  const on = near.order.filter((id) => near.onIds.has(id) && (near.metres.get(id) ?? 0) <= reach).map((id) => kerbs.find((l) => l.id === id)!);
  const all = [...on, ...tied];
  if (pick?.kind === 'here') {
    const list = all.find((l) => l.id === pick.id);
    if (list) return chosen(list, 'officer');
  }

  const choose = (from: KerbList[]): ScanTarget => ({ kind: 'choose', lists: withoutCovered(from), side: near.side });
  if (tied.length) return choose(all);
  const side = near.side?.side ?? null;
  // Odd, even and centre kerbs cannot be told from a compass side: the officer says.
  const unsure = on.some((l) => ['odd', 'even', 'centre'].includes(l.segment.side));
  const covering = withoutCovered(on.filter((l) => l.segment.side === 'both' || l.segment.side === side));
  if (unsure || !covering.length) return choose(on);
  // Without a side, a both-sides list is certain only when it is the segment's one list.
  if (!side && withoutCovered(on).length > 1) return choose(on);
  return covering.length === 1 ? chosen(covering[0]!, 'gps') : choose(covering);
}

/** The officer's choice no longer applies (list deleted, or the handset is on another segment): forget it. */
export function pickEnded(target: ScanTarget, pick: ScanPick | null): boolean {
  if (!pick || target.kind === 'no_list') return false;
  if ((target.kind === 'ready' || target.kind === 'blocked') && target.by === 'officer') return false;
  return pick.kind === 'list' || target.kind !== 'no_gps';
}
