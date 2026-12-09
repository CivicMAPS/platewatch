/**
 * Field test 2026-12-07 item 4 (owner): pre-expiry segment alarm; field test 2026-12-08 item 1
 * (owner, 8 Dec): two stages, and rescans don't move it.
 *
 * - Segment: a timed list (street, between X and Y, side, restriction).
 * - Expiry: the latest open timing's allowance end. Only a first sighting (a new timing) sets or
 *   moves it; a within-allowance rescan leaves it where it is (8 Dec: rescans at 11:33 had moved
 *   the alarm to 12:17:45, and the heads-up brought the officer back before any allowance ended).
 * - Stage 1 (heads-up): at expiry − the lead time (15 min by default, 5–30 in settings), "Expires
 *   HH:MM". No response: ring 1 min, repeat every 5 min until expiry, then `missed`. None when the
 *   lead is as long as the allowance or longer (P5–P15 with the default lead): Stage 2 only.
 * - Stage 2 ("Rescan now"): at expiry, the same full screen, sound and Do Not Disturb behaviour,
 *   with Confirm or Snooze 5 min. No response: it repeats every 5 min for up to STAGE2_MS (and not
 *   past the restriction end), then `missed`.
 * - Alert: full screen over the lock screen, alarm-class sound through Do Not Disturb (native,
 *   SegmentAlarm.java); street, "between X and Y", restriction, scan count, expiry time.
 * - Several due: queued, soonest expiry first, one at a time.
 * - Expiry after the restriction hours end (owner, 7 Dec): no sound; a silent notice at the next
 *   app open (no Stage 2).
 *
 * Each stage is its own alarm, keyed `listId` (Stage 1) and `listId#2` (Stage 2), so the native
 * alarm rings them without knowing of stages. The plan and the state machine here are pure;
 * `installSegmentAlarms` runs them against the database, hands the ring times to the native alarm
 * (Android) or rings in the app (browser), and logs alarm_scheduled / alarm_fired / alarm_ack /
 * alarm_missed (each with `stage`) and alarm_deferred_notice.
 */
import type { Observation, TimedList } from './types';

export const MINUTE = 60_000;
export const RING_MS = MINUTE;
export const REPEAT_MS = 5 * MINUTE;
export const SNOOZE_MS = 5 * MINUTE;
/** How long an unanswered Stage 2 keeps repeating after expiry (capped at the restriction end). */
export const STAGE2_MS = 30 * MINUTE;
export const LEAD_DEFAULT_MIN = 15;
export const LEAD_MIN_MIN = 5;
export const LEAD_MAX_MIN = 30;

/** The lead time in minutes, kept within 5–30. */
export function leadMinutes(value: number | undefined): number {
  const v = Math.round(Number.isFinite(value) ? (value as number) : LEAD_DEFAULT_MIN);
  return Math.min(LEAD_MAX_MIN, Math.max(LEAD_MIN_MIN, v));
}

export interface SegmentAlarmPlan {
  listId: string;
  street: string;
  /** "between X and Y" */
  between: string;
  side: string;
  /** Restriction code of the segment's latest timing (2P, 1P). */
  restriction: string;
  /** Running timings in the segment. */
  scanCount: number;
  /** First sighting of the latest open timing. */
  latestSightingAt: number;
  /** The latest open timing's allowance end (Stage 2). */
  expiresAt: number;
  /** Stage 1: expiry − lead. */
  alarmAt: number;
  /** End of the restriction period the latest timing started in. */
  restrictionEndsAt: number;
  /** Expiry after the restriction hours end: no sound, a silent notice later. */
  deferred: boolean;
}

/**
 * The alarm for one segment from its running timings. Null when nothing in the segment has an
 * allowance running. Rescans are not an input: only first sightings set the expiry (8 Dec).
 * A timing whose restriction period ended before `now` is over, even before the sweep closes it
 * (field diagnostics 09/12/2026: timings left open since 6 Dec planned alarms at app start).
 */
export function planSegment(
  list: Pick<TimedList, 'id' | 'name' | 'segment'>,
  active: readonly Observation[],
  lead: number,
  now = -Infinity,
): SegmentAlarmPlan | null {
  const timings = active.filter((o) => o.listId === list.id && o.status === 'active' && !o.paymentOnly && o.windowEndsAt > now);
  if (!timings.length) return null;
  // The latest open timing: its allowance end, restriction and restriction period.
  const last = timings.reduce((a, b) => (b.allowanceEndsAt > a.allowanceEndsAt || (b.allowanceEndsAt === a.allowanceEndsAt && b.startedAt > a.startedAt) ? b : a));
  const expiresAt = last.allowanceEndsAt;
  const seg = list.segment;
  return {
    listId: list.id,
    street: seg?.street || list.name,
    between: seg?.fromStreet || seg?.toStreet ? `between ${seg.fromStreet || '?'} and ${seg.toStreet || '?'}` : '',
    side: seg?.side ?? '',
    restriction: last.restrictionCode,
    scanCount: timings.length,
    latestSightingAt: last.startedAt,
    expiresAt,
    alarmAt: expiresAt - leadMinutes(lead) * MINUTE,
    restrictionEndsAt: last.windowEndsAt,
    deferred: expiresAt > last.windowEndsAt,
  };
}

export type AlarmStatus = 'scheduled' | 'ringing' | 'snoozed' | 'confirmed' | 'missed' | 'deferred' | 'noticed';
export type AlarmStage = 1 | 2;

export interface AlarmEntry extends SegmentAlarmPlan {
  /** `listId` for Stage 1, `listId#2` for Stage 2. */
  key: string;
  stage: AlarmStage;
  /** When this stage first rings: Stage 1 `alarmAt`, Stage 2 `expiresAt`. */
  ringAt: number;
  /** Not answered by then: missed. Stage 1 `expiresAt`; Stage 2 up to STAGE2_MS later. */
  endsAt: number;
  status: AlarmStatus;
  /** When it next rings (scheduled, snoozed, or the repeat of a ringing alarm). */
  nextRingAt: number | null;
  /** When the current ring started (it sounds for RING_MS). */
  ringingSince?: number;
}

export type AlarmEvent =
  | { kind: 'alarm_scheduled'; listId: string; stage: AlarmStage; alarmAt: number; expiresAt: number; deferred: boolean }
  | { kind: 'alarm_fired'; listId: string; stage: AlarmStage; at: number; expiresAt: number }
  | { kind: 'alarm_ack'; listId: string; stage: AlarmStage; action: 'confirm' | 'snooze'; at: number }
  | { kind: 'alarm_missed'; listId: string; stage: AlarmStage; at: number; expiresAt: number }
  | { kind: 'alarm_deferred_notice'; listId: string; at: number; expiresAt: number; restrictionEndsAt: number };

export type AlarmEntries = Record<string, AlarmEntry>;

const OPEN: ReadonlySet<AlarmStatus> = new Set(['scheduled', 'ringing', 'snoozed']);

export const stageKey = (listId: string, stage: AlarmStage): string => (stage === 1 ? listId : `${listId}#2`);

/** The stages a plan rings: Stage 1 (or the deferred notice), and Stage 2 unless deferred. */
export function stagesOf(p: SegmentAlarmPlan): Pick<AlarmEntry, 'key' | 'stage' | 'ringAt' | 'endsAt'>[] {
  const out: Pick<AlarmEntry, 'key' | 'stage' | 'ringAt' | 'endsAt'>[] = [];
  // A lead as long as the allowance or longer (P15 with a 15 min lead, P5, P10) would ring the
  // heads-up at the sighting itself: no Stage 1, only Stage 2 at expiry (owner, 09/12/2026; field
  // diagnostics: a P15 heads-up rang 9 s after the car was recorded). A deferred notice stays.
  if (p.deferred || p.alarmAt > p.latestSightingAt) out.push({ key: stageKey(p.listId, 1), stage: 1, ringAt: p.alarmAt, endsAt: p.expiresAt });
  const end2 = Math.min(p.expiresAt + STAGE2_MS, p.restrictionEndsAt);
  if (!p.deferred && end2 > p.expiresAt) out.push({ key: stageKey(p.listId, 2), stage: 2, ringAt: p.expiresAt, endsAt: end2 });
  return out;
}

/**
 * Bring the stored alarms in line with the plans. An alarm whose time moved (a new first sighting,
 * or the latest timing closed) starts again; one whose segment has no running timing is dropped,
 * except a deferred notice not yet shown (an unanswered one whose end has passed is logged missed).
 * A stage that would end by `now` is not scheduled: it could only be logged as missed (field
 * diagnostics 09/12/2026).
 */
export function reconcile(entries: AlarmEntries, plans: readonly SegmentAlarmPlan[], now = -Infinity): { entries: AlarmEntries; events: AlarmEvent[] } {
  const out: AlarmEntries = {};
  const events: AlarmEvent[] = [];
  for (const p of plans) {
    for (const st of stagesOf(p)) {
      const e = entries[st.key];
      if (e && e.stage === st.stage && e.ringAt === st.ringAt && e.endsAt === st.endsAt && e.expiresAt === p.expiresAt && e.deferred === p.deferred) {
        out[st.key] = { ...e, ...p, ...st };
        continue;
      }
      if (st.endsAt <= now) continue;
      const deferred = st.stage === 1 && p.deferred;
      out[st.key] = { ...p, ...st, status: deferred ? 'deferred' : 'scheduled', nextRingAt: deferred ? null : st.ringAt };
      events.push({ kind: 'alarm_scheduled', listId: p.listId, stage: st.stage, alarmAt: st.ringAt, expiresAt: p.expiresAt, deferred: p.deferred });
    }
  }
  for (const [key, e] of Object.entries(entries)) {
    if (out[key]) continue;
    if (e.status === 'deferred') out[key] = e;
    // Its timing is over and it was never answered in time: logged as missed, then dropped.
    else if (OPEN.has(e.status) && e.endsAt <= now) events.push({ kind: 'alarm_missed', listId: e.listId, stage: e.stage, at: now, expiresAt: e.expiresAt });
  }
  return { entries: out, events };
}

/** Ring what is due, end rings after a minute, and mark alarms not answered in time as missed. */
export function tick(entries: AlarmEntries, now: number): { entries: AlarmEntries; events: AlarmEvent[] } {
  const out: AlarmEntries = {};
  const events: AlarmEvent[] = [];
  // Stage 1 first, so its missed mark is logged before Stage 2 rings at the same moment.
  const all = Object.entries(entries).sort(([, a], [, b]) => (a.stage ?? 1) - (b.stage ?? 1));
  for (const [key, e0] of all) {
    let e = e0;
    if (OPEN.has(e.status) && now >= e.endsAt) {
      e = { ...e, status: 'missed', nextRingAt: null, ringingSince: undefined };
      events.push({ kind: 'alarm_missed', listId: e.listId, stage: e.stage, at: now, expiresAt: e.expiresAt });
    } else if (OPEN.has(e.status) && e.nextRingAt !== null && now >= e.nextRingAt) {
      // Rings for a minute; if not answered, again 5 minutes after this ring started.
      e = { ...e, status: 'ringing', ringingSince: now, nextRingAt: now + REPEAT_MS };
      events.push({ kind: 'alarm_fired', listId: e.listId, stage: e.stage, at: now, expiresAt: e.expiresAt });
    }
    out[key] = e;
  }
  return { entries: out, events };
}

/** Confirm, or snooze for 5 minutes, the alarm with this key (`listId` or `listId#2`). */
export function acknowledge(entries: AlarmEntries, key: string, action: 'confirm' | 'snooze', now: number): { entries: AlarmEntries; events: AlarmEvent[] } {
  const e = entries[key];
  if (!e || !OPEN.has(e.status)) return { entries, events: [] };
  const next: AlarmEntry = action === 'confirm'
    ? { ...e, status: 'confirmed', nextRingAt: null, ringingSince: undefined }
    : { ...e, status: 'snoozed', nextRingAt: now + SNOOZE_MS, ringingSince: undefined };
  return { entries: { ...entries, [key]: next }, events: [{ kind: 'alarm_ack', listId: e.listId, stage: e.stage, action, at: now }] };
}

/** Alarms waiting for the officer, soonest expiry first: the first is shown, one at a time. */
export function alarmQueue(entries: AlarmEntries): AlarmEntry[] {
  return Object.values(entries).filter((e) => e.status === 'ringing').sort((a, b) => a.expiresAt - b.expiresAt || b.stage - a.stage || a.listId.localeCompare(b.listId));
}

/** Sounding now (within the minute of its ring). */
export function sounding(e: AlarmEntry, now: number): boolean {
  return e.status === 'ringing' && e.ringingSince !== undefined && now - e.ringingSince < RING_MS;
}

/** Deferred alarms whose time has come: the silent notice, shown at the next app open. */
export function deferredNotices(entries: AlarmEntries, now: number): AlarmEntry[] {
  return Object.values(entries).filter((e) => e.status === 'deferred' && now >= e.alarmAt).sort((a, b) => a.expiresAt - b.expiresAt);
}

/** The officer has seen the deferred notice. */
export function noticeShown(entries: AlarmEntries, key: string, now: number): { entries: AlarmEntries; events: AlarmEvent[] } {
  const e = entries[key];
  if (!e || e.status !== 'deferred') return { entries, events: [] };
  return {
    entries: { ...entries, [key]: { ...e, status: 'noticed' } },
    events: [{ kind: 'alarm_deferred_notice', listId: e.listId, at: now, expiresAt: e.expiresAt, restrictionEndsAt: e.restrictionEndsAt }],
  };
}

/**
 * Rings to hand the native alarm: each open alarm (stage) under its key, its next ring (its end
 * when none is left), and its end as `expiresAt` (the native alarm marks it missed then). `title`
 * and `body` are the notification's; `screen` lays out the full-screen alarm (alarmScreen).
 */
export function nativeSchedule(entries: AlarmEntries): { id: string; at: number; expiresAt: number; title: string; body: string; screen: AlarmScreen }[] {
  return Object.values(entries)
    .filter((e) => OPEN.has(e.status))
    .map((e) => ({ id: e.key, at: Math.min(e.nextRingAt ?? e.endsAt, e.endsAt), expiresAt: e.endsAt, title: alarmTitle(e), body: alarmBody(e), screen: alarmScreen(e) }));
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
    detail: `${e.restriction}${NBSP}·${NBSP}${e.scanCount}${NBSP}${e.scanCount === 1 ? 'scan' : 'scans'}`,
    // Stage 1's headline already gives the time.
    time: stage === 2 ? `Expired${NBSP}${hhmm(e.expiresAt)}` : '',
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
  return [betweenText(e.between), `${e.restriction} · ${e.scanCount} ${e.scanCount === 1 ? 'scan' : 'scans'}`, `${e.stage === 2 ? 'Expired' : 'Expires'} ${hhmm(e.expiresAt)}`].filter(Boolean).join('\n');
}
