/**
 * The mark-up return alarm: state machine, pure. Field reliability workplan 17/12/2026, package 5
 * (docs/field-reliability-2026-12-17/WORKPLAN.md), replacing the per-list alarm of field tests
 * 7–9 December.
 *
 * - One return per street side and patrol pass (sideAlarm.ts): due at the allowance end of the last
 *   qualifying first scan on the side, across lists. Each vehicle keeps its own allowance.
 * - Stage 2, the return ("Rescan now"): one audible delivery. No automatic repeats: unanswered it
 *   stays on screen, silent, until STAGE2_MS after the return (or the restriction end), then
 *   `unanswered`. Snooze (explicit) rings once more 5 minutes later, inside the window only.
 * - Stage 1, the heads-up ("Expires HH:MM"): optional and silent (a notice, never a sound), at the
 *   return − the lead (5–30 min). None when the lead is as long as the allowance.
 * - Restriction boundary: no sound at or after the restriction ends. A return that falls at or
 *   after the end is `deferred`: one silent explanation with the vehicles, no ring. A snooze that
 *   would cross the end is `suppressed`.
 * - Keys carry the pass and the revision (`<passId>@<anchor>@<expiresAt>#2`): a replan replaces the
 *   entry atomically, and a stale native callback for an old revision finds nothing to change.
 * - Several due: queued, soonest return first, one at a time.
 *
 * Diagnostics (each with side, pass, revision, stage): alarm_planned, alarm_replaced,
 * alarm_cancelled, alarm_displayed (silent heads-up), alarm_fired (target and actual time),
 * alarm_ack (confirm | snooze), alarm_unanswered, alarm_missed (never delivered), alarm_suppressed,
 * alarm_deferred_notice, alarm_finished.
 */
import type { SidePlan } from './sideAlarm';

export const MINUTE = 60_000;
export const RING_MS = MINUTE;
export const SNOOZE_MS = 5 * MINUTE;
/** How long an unanswered return stays on screen after it is due (capped at the restriction end). */
export const STAGE2_MS = 30 * MINUTE;
export const LEAD_DEFAULT_MIN = 15;
export const LEAD_MIN_MIN = 5;
export const LEAD_MAX_MIN = 30;

/** The lead time in minutes, kept within 5–30. */
export function leadMinutes(value: number | undefined): number {
  const v = Math.round(Number.isFinite(value) ? (value as number) : LEAD_DEFAULT_MIN);
  return Math.min(LEAD_MAX_MIN, Math.max(LEAD_MIN_MIN, v));
}

/** A side's return plan (sideAlarm.ts). */
export type SegmentAlarmPlan = SidePlan;

export type AlarmStatus =
  | 'scheduled' | 'shown' | 'ringing' | 'snoozed' // open
  | 'confirmed' | 'finished' | 'unanswered' | 'missed' | 'suppressed' | 'superseded' // closed
  | 'deferred' | 'noticed'; // the silent explanation
export type AlarmStage = 1 | 2;

export interface AlarmEntry extends SegmentAlarmPlan {
  /** `<passId>@<revision>` (Stage 1) or the same with `#2` (Stage 2). */
  key: string;
  stage: AlarmStage;
  /** Stage 1 `alarmAt`; Stage 2 `expiresAt`; a deferred explanation: when it is shown. */
  ringAt: number;
  /** Stage 1 `expiresAt`; Stage 2 up to STAGE2_MS later, not past the restriction end. */
  endsAt: number;
  status: AlarmStatus;
  /** When it next sounds (Stage 2 scheduled or snoozed). Null otherwise: no automatic repeat. */
  nextRingAt: number | null;
  /** When the current ring started (it sounds for RING_MS). */
  ringingSince?: number;
}

type Ids = { side: string; pass: string; revision: string; stage: AlarmStage; listId: string };
export type AlarmEvent = Ids & (
  | { kind: 'alarm_planned'; target: number; expiresAt: number; deferred: boolean; members: number }
  | { kind: 'alarm_replaced'; from: string; target: number; expiresAt: number; deferred: boolean; members: number }
  | { kind: 'alarm_cancelled'; reason: 'removed' | 'emptied' | 'closed'; at: number }
  | { kind: 'alarm_displayed'; at: number; expiresAt: number }
  | { kind: 'alarm_fired'; target: number; at: number; expiresAt: number; collectedAt?: number }
  | { kind: 'alarm_ack'; action: 'confirm' | 'snooze'; at: number }
  | { kind: 'alarm_unanswered'; at: number; expiresAt: number }
  | { kind: 'alarm_missed'; at: number; expiresAt: number }
  | { kind: 'alarm_suppressed'; reason: 'window_closed' | 'snooze_crosses_close'; at: number; restrictionEndsAt: number }
  | { kind: 'alarm_deferred_notice'; at: number; expiresAt: number; restrictionEndsAt: number; members: number }
  | { kind: 'alarm_finished'; at: number }
);

export type AlarmEntries = Record<string, AlarmEntry>;

const OPEN: ReadonlySet<AlarmStatus> = new Set(['scheduled', 'shown', 'ringing', 'snoozed']);
export const isOpen = (e: Pick<AlarmEntry, 'status'>): boolean => OPEN.has(e.status);

export const stageKey = (p: Pick<SidePlan, 'passId' | 'revision'>, stage: AlarmStage): string => `${p.passId}@${p.revision}${stage === 2 ? '#2' : ''}`;
const ids = (e: AlarmEntry | (SidePlan & { stage: AlarmStage })): Ids => ({ side: e.sideKey, pass: e.passId, revision: e.revision, stage: e.stage, listId: e.listId });

/** The entries a plan needs: the silent heads-up (when wanted and it fits), and the return or its deferred explanation. */
export function stagesOf(p: SegmentAlarmPlan, opts: { headsUp: boolean; leadMs: number }): Pick<AlarmEntry, 'key' | 'stage' | 'ringAt' | 'endsAt'>[] {
  const out: Pick<AlarmEntry, 'key' | 'stage' | 'ringAt' | 'endsAt'>[] = [];
  if (p.deferred) {
    // Unreachable before the restriction ends: one silent explanation, a lead before the earlier of the two.
    const at = Math.max(p.latestSightingAt, Math.min(p.expiresAt, p.restrictionEndsAt) - opts.leadMs);
    out.push({ key: stageKey(p, 2), stage: 2, ringAt: at, endsAt: Math.max(p.expiresAt, p.restrictionEndsAt) });
    return out;
  }
  // A lead as long as the allowance or longer would show the heads-up at the scan itself (09/12/2026).
  if (opts.headsUp && p.alarmAt > p.latestSightingAt) out.push({ key: stageKey(p, 1), stage: 1, ringAt: p.alarmAt, endsAt: p.expiresAt });
  const end2 = Math.min(p.expiresAt + STAGE2_MS, p.restrictionEndsAt);
  if (end2 > p.expiresAt) out.push({ key: stageKey(p, 2), stage: 2, ringAt: p.expiresAt, endsAt: end2 });
  return out;
}

/**
 * Bring the stored entries in line with the plans, atomically. An entry whose pass and stage are
 * unchanged keeps its state. A new revision of the same pass and stage replaces the old entry and
 * carries over what already happened (a ring, a snooze, a shown heads-up), so a replan never makes
 * a delivered return ring again. Entries with no plan left are cancelled (or, past their end,
 * logged unanswered or missed); a deferred explanation not yet shown is kept.
 */
export function reconcile(
  entries: AlarmEntries,
  plans: readonly SegmentAlarmPlan[],
  now: number,
  opts: { headsUp: boolean; leadMs: number },
): { entries: AlarmEntries; events: AlarmEvent[] } {
  const out: AlarmEntries = {};
  const events: AlarmEvent[] = [];
  const byPassStage = new Map<string, AlarmEntry>();
  for (const e of Object.values(entries)) if (isOpen(e) || e.status === 'deferred') byPassStage.set(`${e.passId}#${e.stage}`, e);
  const replaced = new Set<string>();
  for (const p of plans) {
    for (const st of stagesOf(p, opts)) {
      const e = entries[st.key];
      if (e && e.ringAt === st.ringAt && e.endsAt === st.endsAt) {
        out[st.key] = { ...e, ...p, ...st };
        continue;
      }
      const prev = byPassStage.get(`${p.passId}#${st.stage}`);
      if (st.endsAt <= now && !prev) continue; // it could only be logged as unanswered
      const status: AlarmStatus = p.deferred ? 'deferred' : 'scheduled';
      let next: AlarmEntry = { ...p, ...st, status, nextRingAt: p.deferred || st.stage === 1 ? null : st.ringAt };
      if (prev && prev.key !== st.key && !p.deferred && prev.status !== 'scheduled' && prev.status !== 'deferred') {
        // Already delivered or snoozed: keep that, under the new revision.
        next = { ...next, status: prev.status, nextRingAt: prev.nextRingAt, ringingSince: prev.ringingSince };
      }
      out[st.key] = next;
      if (prev && prev.key !== st.key) {
        replaced.add(prev.key);
        events.push({ kind: 'alarm_replaced', ...ids(next), from: prev.revision, target: st.ringAt, expiresAt: p.expiresAt, deferred: p.deferred, members: p.scanCount });
      } else {
        events.push({ kind: 'alarm_planned', ...ids(next), target: st.ringAt, expiresAt: p.expiresAt, deferred: p.deferred, members: p.scanCount });
      }
    }
  }
  for (const [key, e] of Object.entries(entries)) {
    if (out[key] || replaced.has(key)) continue;
    if (e.status === 'deferred') { out[key] = e; continue; }
    if (!isOpen(e)) continue; // closed: the pass book keeps the outcome
    if (e.stage === 2 && e.endsAt <= now) {
      events.push(e.status === 'ringing' || e.status === 'snoozed'
        ? { kind: 'alarm_unanswered', ...ids(e), at: now, expiresAt: e.expiresAt }
        : { kind: 'alarm_missed', ...ids(e), at: now, expiresAt: e.expiresAt });
    } else {
      events.push({ kind: 'alarm_cancelled', ...ids(e), reason: 'removed', at: now });
    }
  }
  return { entries: out, events };
}

/**
 * Time passes (the browser delivers itself; on Android the native alarm does and this is not run).
 * The heads-up shows silently; the return sounds once; unanswered it closes at its end.
 */
export function tick(entries: AlarmEntries, now: number): { entries: AlarmEntries; events: AlarmEvent[] } {
  const out: AlarmEntries = {};
  const events: AlarmEvent[] = [];
  const all = Object.entries(entries).sort(([, a], [, b]) => a.stage - b.stage);
  for (const [key, e0] of all) {
    let e = e0;
    if (e.stage === 1 && isOpen(e)) {
      if (now >= e.endsAt) e = { ...e, status: 'superseded' };
      else if (e.status === 'scheduled' && now >= e.ringAt) {
        e = { ...e, status: 'shown' };
        events.push({ kind: 'alarm_displayed', ...ids(e), at: now, expiresAt: e.expiresAt });
      }
    } else if (e.stage === 2 && isOpen(e)) {
      if (now >= e.endsAt) {
        const delivered = e.status === 'ringing' || e.status === 'snoozed';
        e = { ...e, status: delivered ? 'unanswered' : 'missed', nextRingAt: null, ringingSince: undefined };
        events.push({ kind: delivered ? 'alarm_unanswered' : 'alarm_missed', ...ids(e), at: now, expiresAt: e.expiresAt });
      } else if (e.nextRingAt !== null && now >= e.nextRingAt) {
        if (now >= e.restrictionEndsAt) {
          e = { ...e, status: 'suppressed', nextRingAt: null, ringingSince: undefined };
          events.push({ kind: 'alarm_suppressed', ...ids(e), reason: 'window_closed', at: now, restrictionEndsAt: e.restrictionEndsAt });
        } else {
          const target = e.nextRingAt;
          e = { ...e, status: 'ringing', ringingSince: now, nextRingAt: null };
          events.push({ kind: 'alarm_fired', ...ids(e), target, at: now, expiresAt: e.expiresAt });
        }
      }
    }
    out[key] = e;
  }
  return { entries: out, events };
}

/** The native alarm (or the app) delivered a return at `at`. Idempotent. */
export function fired(entries: AlarmEntries, key: string, at: number, collectedAt?: number): { entries: AlarmEntries; events: AlarmEvent[] } {
  const e = entries[key];
  if (!e || e.stage !== 2 || (e.status !== 'scheduled' && e.status !== 'snoozed')) return { entries, events: [] };
  const target = e.nextRingAt ?? e.ringAt;
  const next: AlarmEntry = { ...e, status: 'ringing', ringingSince: at, nextRingAt: null };
  return { entries: { ...entries, [key]: next }, events: [{ kind: 'alarm_fired', ...ids(e), target, at, expiresAt: e.expiresAt, ...(collectedAt !== undefined ? { collectedAt } : {}) }] };
}

/** The return closed without an answer (native `missed` at its end). Idempotent. */
export function lapsed(entries: AlarmEntries, key: string, at: number): { entries: AlarmEntries; events: AlarmEvent[] } {
  const e = entries[key];
  if (!e || !isOpen(e)) return { entries, events: [] };
  const delivered = e.status === 'ringing' || e.status === 'snoozed';
  const next: AlarmEntry = { ...e, status: delivered ? 'unanswered' : 'missed', nextRingAt: null, ringingSince: undefined };
  return { entries: { ...entries, [key]: next }, events: [{ kind: delivered ? 'alarm_unanswered' : 'alarm_missed', ...ids(e), at, expiresAt: e.expiresAt }] };
}

/**
 * Confirm, or snooze for 5 minutes, a return. Confirm closes only the reminder (never a vehicle).
 * A snooze that would ring at or after the restriction end (or the alarm's end) is suppressed:
 * no late sound. A second answer to an answered alarm does nothing (idempotent).
 */
export function acknowledge(entries: AlarmEntries, key: string, action: 'confirm' | 'snooze', now: number): { entries: AlarmEntries; events: AlarmEvent[] } {
  const e = entries[key];
  if (!e || !isOpen(e)) return { entries, events: [] };
  const events: AlarmEvent[] = [{ kind: 'alarm_ack', ...ids(e), action, at: now }];
  let next: AlarmEntry;
  if (action === 'confirm') next = { ...e, status: 'confirmed', nextRingAt: null, ringingSince: undefined };
  else if (now + SNOOZE_MS >= Math.min(e.endsAt, e.restrictionEndsAt)) {
    next = { ...e, status: 'suppressed', nextRingAt: null, ringingSince: undefined };
    events.push({ kind: 'alarm_suppressed', ...ids(e), reason: 'snooze_crosses_close', at: now, restrictionEndsAt: e.restrictionEndsAt });
  } else next = { ...e, status: 'snoozed', nextRingAt: now + SNOOZE_MS, ringingSince: undefined };
  return { entries: { ...entries, [key]: next }, events };
}

/** Finish side: the officer closes this pass; its later mark-ups start a new one. */
export function finish(entries: AlarmEntries, passId: string, now: number): { entries: AlarmEntries; events: AlarmEvent[] } {
  const out: AlarmEntries = { ...entries };
  const events: AlarmEvent[] = [];
  for (const [key, e] of Object.entries(entries)) {
    if (e.passId !== passId || (!isOpen(e) && e.status !== 'deferred')) continue;
    out[key] = { ...e, status: 'finished', nextRingAt: null, ringingSince: undefined };
    if (e.stage === 2) events.push({ kind: 'alarm_finished', ...ids(e), at: now });
  }
  return { entries: out, events };
}

/** How a closed entry closes its pass in the book. */
export function passOutcome(e: AlarmEntry): 'confirmed' | 'finished' | 'unanswered' | 'suppressed' | null {
  if (e.stage !== 2) return null;
  if (e.status === 'confirmed' || e.status === 'finished' || e.status === 'unanswered' || e.status === 'suppressed') return e.status;
  if (e.status === 'missed') return 'unanswered';
  return null;
}

/** Returns waiting for the officer, soonest first: the first is shown, one at a time. */
export function alarmQueue(entries: AlarmEntries): AlarmEntry[] {
  return Object.values(entries).filter((e) => e.status === 'ringing').sort((a, b) => a.expiresAt - b.expiresAt || a.key.localeCompare(b.key));
}

/** Sounding now (within the minute of its single ring). */
export function sounding(e: AlarmEntry, now: number): boolean {
  return e.status === 'ringing' && e.ringingSince !== undefined && now - e.ringingSince < RING_MS;
}

/** Silent notices due: shown heads-ups and deferred explanations whose time has come. */
export function deferredNotices(entries: AlarmEntries, now: number): AlarmEntry[] {
  return Object.values(entries)
    .filter((e) => (e.status === 'deferred' && now >= e.ringAt) || (e.stage === 1 && e.status === 'shown'))
    .sort((a, b) => a.expiresAt - b.expiresAt);
}

/** The officer has seen a silent notice (a deferred explanation or a heads-up). */
export function noticeShown(entries: AlarmEntries, key: string, now: number): { entries: AlarmEntries; events: AlarmEvent[] } {
  const e = entries[key];
  if (!e || (e.status !== 'deferred' && !(e.stage === 1 && e.status === 'shown'))) return { entries, events: [] };
  const events: AlarmEvent[] = e.status === 'deferred'
    ? [{ kind: 'alarm_deferred_notice', ...ids(e), at: now, expiresAt: e.expiresAt, restrictionEndsAt: e.restrictionEndsAt, members: e.scanCount }]
    : [];
  return { entries: { ...entries, [key]: { ...e, status: 'noticed' } }, events };
}

/**
 * Rings to hand the native alarm: each undelivered or snoozed return, once (`repeat: false`), and
 * a ringing one (kept on screen) until its end. Heads-ups and explanations are silent and stay in
 * the app. `expiresAt` is the alarm's end, when the native alarm reports it missed.
 */
export function nativeSchedule(entries: AlarmEntries): { id: string; at: number; expiresAt: number; repeat: false; title: string; body: string; screen: AlarmScreen }[] {
  return Object.values(entries)
    .filter((e) => e.stage === 2 && (e.status === 'scheduled' || e.status === 'snoozed' || e.status === 'ringing'))
    .map((e) => ({ id: e.key, at: Math.min(e.nextRingAt ?? e.endsAt, e.endsAt), expiresAt: e.endsAt, repeat: false as const, title: alarmTitle(e), body: alarmBody(e), screen: alarmScreen(e) }));
}

/**
 * Rollback safety (workplan package 5): the per-list entries the planner before this release would
 * match for each answered return, marked confirmed, so reverting does not replay them.
 */
export function legacyMirror(entries: AlarmEntries, leadMs: number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const e of Object.values(entries)) {
    if (e.stage !== 2 || passOutcome(e) === null) continue;
    for (const [listId, x] of Object.entries(e.listExpiries ?? {})) {
      const deferred = x.expiresAt > x.windowEndsAt;
      const base = { listId, expiresAt: x.expiresAt, deferred, status: 'confirmed', nextRingAt: null };
      out[listId] = { ...base, key: listId, stage: 1, ringAt: x.expiresAt - leadMs, endsAt: x.expiresAt };
      out[`${listId}#2`] = { ...base, key: `${listId}#2`, stage: 2, ringAt: x.expiresAt, endsAt: Math.min(x.expiresAt + STAGE2_MS, x.windowEndsAt) };
    }
  }
  return out;
}

/* ───────────── Full-screen layout (owner, 09/12/2026: no trailing runt lines) ───────────── */

const NBSP = '\u00a0';

/** A name an import left all in lower case ("kings place south") in title case; others as given. */
export function displayName(s: string): string {
  const t = s.trim();
  return /[A-Z]/.test(t) ? t : t.replace(/(^|[\s\-/(])([a-z])/g, (_m, sep: string, c: string) => sep + c.toUpperCase());
}

/** Longest name kept on one line: wider runs would overflow a 360 px alarm (PR 26 review). */
export const WHOLE_NAME_MAX = 20;

/**
 * A street name kept on one line ("Millers Ln"). A combined name ("Bridport Street / Cardigan
 * Place") may break after the slash, and a single name longer than WHOLE_NAME_MAX only keeps its
 * last two words together, so no unbreakable run is wider than the screen.
 */
const together = (s: string) =>
  s.trim().split(/\s*\/\s*/).map((part) => (part.length <= WHOLE_NAME_MAX ? part.replace(/\s+/g, NBSP) : noRunt(part))).join(`${NBSP}/ `);

/** "between kings st and york st" → "Between Kings St and York St" (the joining words stay lower case). */
export function betweenText(between: string): string {
  const m = /^between (.+?) and (.+)$/i.exec(between.trim());
  return m ? `Between ${displayName(m[1]!)} and ${displayName(m[2]!)}` : displayName(between);
}

/** No runt: the last two words stay on one line, so a line never ends with one short word left over. */
export function noRunt(s: string): string {
  return s.trim().replace(/\s+(\S+)$/, `${NBSP}$1`);
}

/**
 * The alarm screen in parts: headline (RESCAN NOW / EXPIRES 14:27), street, side, the cross
 * streets (each name kept whole; a break only falls before "and"), restriction and scans, and the
 * time. Shown by the Android alarm (AlarmActivity) and the in-app alarm.
 */
export interface AlarmScreen { headline: string; street: string; side: string; between: string; detail: string; time: string }

export function alarmScreen(e: SegmentAlarmPlan & { stage?: AlarmStage }): AlarmScreen {
  const stage = e.stage ?? 1;
  const m = /^between (.+?) and (.+)$/i.exec(e.between.trim());
  const between = m ? `Between${NBSP}${together(displayName(m[1]!))} and${NBSP}${together(displayName(m[2]!))}` : noRunt(displayName(e.between));
  return {
    headline: (stage === 2 ? 'Rescan now' : `Expires ${hhmm(e.expiresAt)}`).toUpperCase(),
    street: noRunt(displayName(e.street)),
    side: !e.side ? '' : /^both$/i.test(e.side.trim()) ? `Both${NBSP}sides` : `${displayName(e.side)}${NBSP}side`,
    between,
    detail: detailText(e, NBSP),
    // The last mark-up the return is set from (Stage 1's headline already gives the return time).
    time: `Last mark-up${NBSP}${hhmm(e.latestSightingAt)}`,
  };
}

const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** Stage 1 "Expires HH:MM"; Stage 2 "Rescan now". */
export function alarmHeadline(e: Pick<AlarmEntry, 'stage' | 'expiresAt'>): string {
  return e.stage === 2 ? 'Rescan now' : `Expires ${hhmm(e.expiresAt)}`;
}

export function alarmTitle(e: SegmentAlarmPlan & { stage?: AlarmStage }): string {
  return `${alarmHeadline({ stage: e.stage ?? 1, expiresAt: e.expiresAt })}: ${displayName(e.street)}${e.side ? ` (${e.side})` : ''}`;
}

export function alarmBody(e: SegmentAlarmPlan & { stage?: AlarmStage }): string {
  return [betweenText(e.between), detailText(e, ' '), `Last mark-up ${hhmm(e.latestSightingAt)}`].filter(Boolean).join('\n');
}

/**
 * "1P · 3 due · 1 later": the vehicles due by the return (their own allowance has ended) and those
 * whose longer allowance runs past it. A single vehicle: "1P · 1 vehicle".
 */
export function detailText(e: Pick<SegmentAlarmPlan, 'restriction' | 'scanCount'> & Partial<Pick<SegmentAlarmPlan, 'laterThanReturn'>>, sp: string): string {
  const later = e.laterThanReturn ?? 0;
  const due = e.scanCount - later;
  if (e.scanCount === 1) return `${e.restriction}${sp}·${sp}1${sp}vehicle`;
  return `${e.restriction}${sp}·${sp}${due}${sp}due${later ? `${sp}·${sp}${later}${sp}later` : ''}`;
}
