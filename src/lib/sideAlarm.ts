/**
 * Field reliability workplan 17/12/2026, package 4: one return reminder per street side and patrol
 * pass (docs/field-reliability-2026-12-17/WORKPLAN.md).
 *
 * - Side: council + stable road segment (council road segment ID, else the described segment:
 *   street and both cross streets) + kerb side. Lists on the same physical side merge (imported
 *   parts, equivalent lists); opposite sides, adjoining segments and councils stay apart. A list
 *   with no segment identity is its own officer-defined local side and is never merged.
 * - Member: an active first mark-up in force (automatic or manual). Payment-only checks, closed,
 *   voided, dismissed or issued timings and those whose restriction period has ended are not.
 *   Rescans never create members, so they cannot postpone a side.
 * - Anchor: the member with the latest original `startedAt` (observation ID breaks a tie); the
 *   return is due at its own `allowanceEndsAt` (extensions included). Never review time, sync time
 *   or the latest expiry across vehicles.
 * - Pass: opens at the first mark-up. Its membership freezes at its first due alert or at Finish
 *   side; mark-ups not in a frozen pass start the next pass. A confirmed or finished pass is never
 *   planned again. Removing members recomputes the anchor (the preceding eligible scan), and an
 *   emptied pass is cancelled.
 *
 * Pure: the book of passes is stored by segmentAlarmRuntime.ts. A return reminder never decides
 * whether an offence occurred: each vehicle keeps its own allowance and evidence.
 */
import { describedSegmentKey } from './engine';
import { listCouncils } from './listCouncil';
import { isPermitZoneCode } from './restriction';
import type { Observation, StreetSide, TimedList } from './types';

export interface SideOf {
  /** council|segment|side, or `local:<listId>` for a list with no segment identity. */
  key: string;
  /** The list is its own local side (no council road segment ID and no described segment). */
  local: boolean;
  side: StreetSide;
}

/** The physical kerb side a timed list belongs to. */
export function sideOf(list: Pick<TimedList, 'id' | 'segment' | 'roadSegmentId' | 'displayId' | 'externalId'>): SideOf {
  const side = list.segment.side;
  const road = list.roadSegmentId?.trim();
  const described = describedSegmentKey(list.segment);
  if (!road && !described) return { key: `local:${list.id}`, local: true, side };
  const council = listCouncils(list)[0] ?? '';
  return { key: `${council}|${road ? `rs:${road}` : `ds:${described}`}|${side}`, local: false, side };
}

/** A first mark-up that counts towards its side's return (see the header). */
export function eligibleMember(o: Observation, now: number): boolean {
  // A timer started under a PZ row is no time limit (field report 22/12/2026): it never alarms.
  return o.status === 'active' && !o.paymentOnly && o.windowEndsAt > now && !isPermitZoneCode(o.restrictionCode);
}

/** Latest original start, observation ID as the tie-breaker. */
export function anchorOf<T extends Pick<Observation, 'id' | 'startedAt'>>(members: readonly T[]): T | undefined {
  let best: T | undefined;
  for (const m of members) if (!best || m.startedAt > best.startedAt || (m.startedAt === best.startedAt && m.id > best.id)) best = m;
  return best;
}

export type PassOutcome = 'open' | 'confirmed' | 'finished' | 'unanswered' | 'suppressed' | 'cancelled';

export interface SidePass {
  /** `<side key>~<seq>`: durable across restarts. */
  id: string;
  side: string;
  seq: number;
  openedAt: number;
  /** Membership frozen (first due alert, or Finish side). */
  frozenAt: number | null;
  /** The frozen membership; empty while the pass is open (its members are then computed). */
  members: string[];
  outcome: PassOutcome;
}

/** Passes per side, oldest first. */
export type PassBook = Record<string, SidePass[]>;

export interface SidePlan {
  /** The side's key (sideOf). */
  sideKey: string;
  local: boolean;
  passId: string;
  /** Changes whenever the anchor or its deadline changes: `<anchor id>@<expiresAt>`. */
  revision: string;
  /** The anchor's list (map focus); every list on the side is in `listIds`. */
  listId: string;
  listIds: string[];
  street: string;
  /** "between X and Y" */
  between: string;
  /** Kerb side as signed (north, south, both…). */
  side: string;
  /** The anchor's restriction code. */
  restriction: string;
  /** Members (vehicles) the return covers. */
  scanCount: number;
  memberIds: string[];
  anchorId: string;
  /** The anchor's original first scan. */
  latestSightingAt: number;
  /** The return: the anchor's allowance end. */
  expiresAt: number;
  /** Optional silent heads-up: expiresAt − lead. */
  alarmAt: number;
  /** End of the anchor's restriction period. */
  restrictionEndsAt: number;
  /** The return falls at or after the restriction ends: silent explanation, no sound. */
  deferred: boolean;
  /** Earliest and latest individual allowance ends among the members. */
  earliestExpiresAt: number;
  latestExpiresAt: number;
  /** Members whose own allowance ends before the shared return (shorter limits, earlier scans). */
  dueBeforeReturn: number;
  /** Members whose own allowance ends after the shared return (longer limits). */
  laterThanReturn: number;
  /** Members whose restriction period closes before the shared return. */
  closesBeforeReturn: number;
  /**
   * Per list, its latest allowance end and that timing's period end: what the per-list planner
   * before 1.7 rang at. Kept so a rollback does not replay a return already answered here.
   */
  listExpiries: Record<string, { expiresAt: number; windowEndsAt: number; startedAt: number }>;
}

const label = (list: TimedList) => {
  const seg = list.segment;
  return {
    street: seg?.street || list.name,
    between: seg?.fromStreet || seg?.toStreet ? `between ${seg.fromStreet || '?'} and ${seg.toStreet || '?'}` : '',
    side: seg?.side ?? '',
  };
};

function listExpiries(members: readonly Observation[]): SidePlan['listExpiries'] {
  const out: SidePlan['listExpiries'] = {};
  for (const m of members) {
    const e = out[m.listId];
    if (!e || m.allowanceEndsAt > e.expiresAt || (m.allowanceEndsAt === e.expiresAt && m.startedAt > e.startedAt)) {
      out[m.listId] = { expiresAt: m.allowanceEndsAt, windowEndsAt: m.windowEndsAt, startedAt: m.startedAt };
    }
  }
  return out;
}

function planOf(side: SideOf, pass: SidePass, members: readonly Observation[], lists: ReadonlyMap<string, TimedList>, leadMs: number): SidePlan | null {
  const anchor = anchorOf(members);
  if (!anchor) return null;
  const list = lists.get(anchor.listId)!;
  const expiresAt = anchor.allowanceEndsAt;
  const ends = members.map((m) => m.allowanceEndsAt);
  return {
    sideKey: side.key,
    local: side.local,
    passId: pass.id,
    revision: `${anchor.id}@${expiresAt}`,
    listId: anchor.listId,
    listIds: [...new Set(members.map((m) => m.listId))].sort(),
    ...label(list),
    restriction: anchor.restrictionCode,
    scanCount: members.length,
    memberIds: members.map((m) => m.id).sort(),
    anchorId: anchor.id,
    latestSightingAt: anchor.startedAt,
    expiresAt,
    alarmAt: expiresAt - leadMs,
    restrictionEndsAt: anchor.windowEndsAt,
    deferred: expiresAt >= anchor.windowEndsAt,
    earliestExpiresAt: Math.min(...ends),
    latestExpiresAt: Math.max(...ends),
    dueBeforeReturn: ends.filter((e) => e < expiresAt).length,
    laterThanReturn: ends.filter((e) => e > expiresAt).length,
    closesBeforeReturn: members.filter((m) => m.windowEndsAt < expiresAt).length,
    listExpiries: listExpiries(members),
  };
}

/**
 * The passes and their plans from the timed lists and the running timings. Pure: the book is
 * returned updated (new passes opened, emptied passes cancelled, finished ones pruned).
 */
export function planSides(
  book: PassBook,
  lists: readonly TimedList[],
  active: readonly Observation[],
  leadMs: number,
  now: number,
): { book: PassBook; plans: SidePlan[] } {
  const byId = new Map(lists.map((l) => [l.id, l]));
  const sides = new Map<string, { side: SideOf; members: Observation[] }>();
  for (const l of lists) {
    const s = sideOf(l);
    if (!sides.has(s.key)) sides.set(s.key, { side: s, members: [] });
  }
  for (const o of active) {
    const l = byId.get(o.listId);
    if (!l || !eligibleMember(o, now)) continue;
    sides.get(sideOf(l).key)!.members.push(o);
  }
  const out: PassBook = {};
  const plans: SidePlan[] = [];
  for (const [key, { side, members }] of sides) {
    const eligible = new Map(members.map((m) => [m.id, m]));
    const passes = (book[key] ?? []).map((p) => ({ ...p }));
    const claimed = new Set(passes.flatMap((p) => p.members));
    const kept: SidePass[] = [];
    for (const p of passes) {
      if (p.frozenAt === null) continue; // the open pass is rebuilt below
      const left = p.members.filter((id) => eligible.has(id));
      if (p.outcome === 'open') {
        const plan = planOf(side, p, left.map((id) => eligible.get(id)!), byId, leadMs);
        if (plan) plans.push(plan);
        else p.outcome = 'cancelled';
      }
      // A closed pass is kept while any of its vehicles still runs, so they are not re-claimed.
      if (left.length) kept.push(p);
    }
    const free = members.filter((m) => !claimed.has(m.id));
    const prev = passes.find((p) => p.frozenAt === null);
    if (free.length) {
      const seq = Math.max(0, ...passes.map((p) => p.seq)) + (prev ? 0 : 1);
      const openedAt = Math.min(...free.map((m) => m.startedAt));
      const pass: SidePass = prev ?? { id: `${key}~${seq}~${openedAt}`, side: key, seq, openedAt, frozenAt: null, members: [], outcome: 'open' };
      kept.push(pass);
      const plan = planOf(side, pass, free, byId, leadMs);
      if (plan) plans.push(plan);
    }
    if (kept.length) out[key] = kept.sort((a, b) => a.seq - b.seq);
  }
  return { book: out, plans };
}

/** Freeze a pass's membership (first due alert, or Finish side). Idempotent. */
export function freezePass(book: PassBook, plan: Pick<SidePlan, 'sideKey' | 'passId' | 'memberIds'>, now: number): PassBook {
  const passes = book[plan.sideKey];
  if (!passes) return book;
  let changed = false;
  const next = passes.map((p) => {
    if (p.id !== plan.passId || p.frozenAt !== null) return p;
    changed = true;
    return { ...p, frozenAt: now, members: [...plan.memberIds] };
  });
  return changed ? { ...book, [plan.sideKey]: next } : book;
}

/** Record a pass's outcome (confirm, Finish side, unanswered, suppressed). A closed pass stays closed. */
export function closePass(book: PassBook, plan: Pick<SidePlan, 'sideKey' | 'passId' | 'memberIds'>, outcome: Exclude<PassOutcome, 'open'>, now: number): PassBook {
  const frozen = freezePass(book, plan, now);
  const passes = frozen[plan.sideKey];
  if (!passes) return frozen;
  return { ...frozen, [plan.sideKey]: passes.map((p) => (p.id === plan.passId && p.outcome === 'open' ? { ...p, outcome } : p)) };
}

/** Members whose own allowance has ended (each vehicle's due state stays visible, without sound). */
export function dueMembers(members: readonly Pick<Observation, 'allowanceEndsAt'>[], now: number): number {
  return members.filter((m) => m.allowanceEndsAt <= now).length;
}
