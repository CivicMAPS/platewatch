/**
 * Field test 2026-12-07 item 4 (owner): pre-expiry segment alarm.
 *
 * - Segment: a timed list (street, between X and Y, side, restriction).
 * - Alarm time: the last scan in the segment + the allowed time − the lead time (15 min by
 *   default, 5–30 in settings). Each new scan in the segment pushes the alarm later; anchoring on
 *   the last scan deliberately gives earlier scans grace.
 * - Alert: full screen over the lock screen, alarm-class sound through Do Not Disturb (native,
 *   SegmentAlarm.java); street, "between X and Y", restriction, scan count, expiry time; Confirm or
 *   Snooze 5 min.
 * - Several segments due: queued, soonest expiry first, one at a time.
 * - No response: ring 1 min, repeat every 5 min until expiry, then `missed` against the segment.
 * - Expiry after the restriction hours end (owner, 7 Dec): no sound; a silent notice at the next
 *   app open.
 *
 * The plan and the state machine here are pure; `installSegmentAlarms` runs them against the
 * database, hands the ring times to the native alarm (Android) or rings in the app (browser), and
 * logs alarm_scheduled / alarm_fired / alarm_ack / alarm_missed / alarm_deferred_notice.
 */
import type { Observation, TimedList } from './types';

export const MINUTE = 60_000;
export const RING_MS = MINUTE;
export const REPEAT_MS = 5 * MINUTE;
export const SNOOZE_MS = 5 * MINUTE;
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
  lastScanAt: number;
  expiresAt: number;
  alarmAt: number;
  /** End of the restriction period the latest timing started in. */
  restrictionEndsAt: number;
  /** Expiry after the restriction hours end: no sound, a silent notice later. */
  deferred: boolean;
}

/**
 * The alarm for one segment from its running timings and the times of their scans (first sightings
 * and re-sightings). Null when nothing in the segment has an allowance running.
 */
export function planSegment(
  list: Pick<TimedList, 'id' | 'name' | 'segment'>,
  active: readonly Observation[],
  scans: readonly { observationId: string | null; capturedAt: number }[],
  lead: number,
): SegmentAlarmPlan | null {
  const timings = active.filter((o) => o.listId === list.id && o.status === 'active' && !o.paymentOnly);
  if (!timings.length) return null;
  const ids = new Map(timings.map((o) => [o.id, o]));
  // The last scan, and the timing it belongs to (its allowed time and restriction period).
  let last = timings.reduce((a, b) => (b.startedAt > a.startedAt ? b : a));
  let lastScanAt = last.startedAt;
  for (const s of scans) {
    const o = s.observationId ? ids.get(s.observationId) : undefined;
    if (o && s.capturedAt > lastScanAt) {
      lastScanAt = s.capturedAt;
      last = o;
    }
  }
  const expiresAt = lastScanAt + last.limitMinutes * MINUTE;
  const seg = list.segment;
  return {
    listId: list.id,
    street: seg?.street || list.name,
    between: seg?.fromStreet || seg?.toStreet ? `between ${seg.fromStreet || '?'} and ${seg.toStreet || '?'}` : '',
    side: seg?.side ?? '',
    restriction: last.restrictionCode,
    scanCount: timings.length,
    lastScanAt,
    expiresAt,
    alarmAt: expiresAt - leadMinutes(lead) * MINUTE,
    restrictionEndsAt: last.windowEndsAt,
    deferred: expiresAt > last.windowEndsAt,
  };
}

export type AlarmStatus = 'scheduled' | 'ringing' | 'snoozed' | 'confirmed' | 'missed' | 'deferred' | 'noticed';

export interface AlarmEntry extends SegmentAlarmPlan {
  status: AlarmStatus;
  /** When it next rings (scheduled, snoozed, or the repeat of a ringing alarm). */
  nextRingAt: number | null;
  /** When the current ring started (it sounds for RING_MS). */
  ringingSince?: number;
}

export type AlarmEvent =
  | { kind: 'alarm_scheduled'; listId: string; alarmAt: number; expiresAt: number; deferred: boolean }
  | { kind: 'alarm_fired'; listId: string; at: number; expiresAt: number }
  | { kind: 'alarm_ack'; listId: string; action: 'confirm' | 'snooze'; at: number }
  | { kind: 'alarm_missed'; listId: string; at: number; expiresAt: number }
  | { kind: 'alarm_deferred_notice'; listId: string; at: number; expiresAt: number; restrictionEndsAt: number };

export type AlarmEntries = Record<string, AlarmEntry>;

const OPEN: ReadonlySet<AlarmStatus> = new Set(['scheduled', 'ringing', 'snoozed']);

/**
 * Bring the stored alarms in line with the plans. An alarm whose time moved (a new scan) starts
 * again; one whose segment has no running timing is dropped, except a deferred notice not yet shown.
 */
export function reconcile(entries: AlarmEntries, plans: readonly SegmentAlarmPlan[]): { entries: AlarmEntries; events: AlarmEvent[] } {
  const out: AlarmEntries = {};
  const events: AlarmEvent[] = [];
  for (const p of plans) {
    const e = entries[p.listId];
    if (e && e.alarmAt === p.alarmAt && e.expiresAt === p.expiresAt && e.deferred === p.deferred) {
      out[p.listId] = { ...e, ...p };
      continue;
    }
    out[p.listId] = { ...p, status: p.deferred ? 'deferred' : 'scheduled', nextRingAt: p.deferred ? null : p.alarmAt };
    events.push({ kind: 'alarm_scheduled', listId: p.listId, alarmAt: p.alarmAt, expiresAt: p.expiresAt, deferred: p.deferred });
  }
  for (const [id, e] of Object.entries(entries)) if (!out[id] && e.status === 'deferred') out[id] = e;
  return { entries: out, events };
}

/** Ring what is due, end rings after a minute, and mark alarms not answered by expiry as missed. */
export function tick(entries: AlarmEntries, now: number): { entries: AlarmEntries; events: AlarmEvent[] } {
  const out: AlarmEntries = {};
  const events: AlarmEvent[] = [];
  for (const [id, e0] of Object.entries(entries)) {
    let e = e0;
    if (OPEN.has(e.status) && now >= e.expiresAt) {
      e = { ...e, status: 'missed', nextRingAt: null, ringingSince: undefined };
      events.push({ kind: 'alarm_missed', listId: id, at: now, expiresAt: e.expiresAt });
    } else if (OPEN.has(e.status) && e.nextRingAt !== null && now >= e.nextRingAt) {
      // Rings for a minute; if not answered, again 5 minutes after this ring started.
      e = { ...e, status: 'ringing', ringingSince: now, nextRingAt: now + REPEAT_MS };
      events.push({ kind: 'alarm_fired', listId: id, at: now, expiresAt: e.expiresAt });
    }
    out[id] = e;
  }
  return { entries: out, events };
}

/** Confirm, or snooze for 5 minutes. */
export function acknowledge(entries: AlarmEntries, listId: string, action: 'confirm' | 'snooze', now: number): { entries: AlarmEntries; events: AlarmEvent[] } {
  const e = entries[listId];
  if (!e || !OPEN.has(e.status)) return { entries, events: [] };
  const next: AlarmEntry = action === 'confirm'
    ? { ...e, status: 'confirmed', nextRingAt: null, ringingSince: undefined }
    : { ...e, status: 'snoozed', nextRingAt: now + SNOOZE_MS, ringingSince: undefined };
  return { entries: { ...entries, [listId]: next }, events: [{ kind: 'alarm_ack', listId, action, at: now }] };
}

/** Alarms waiting for the officer, soonest expiry first: the first is shown, one at a time. */
export function alarmQueue(entries: AlarmEntries): AlarmEntry[] {
  return Object.values(entries).filter((e) => e.status === 'ringing').sort((a, b) => a.expiresAt - b.expiresAt || a.listId.localeCompare(b.listId));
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
export function noticeShown(entries: AlarmEntries, listId: string, now: number): { entries: AlarmEntries; events: AlarmEvent[] } {
  const e = entries[listId];
  if (!e || e.status !== 'deferred') return { entries, events: [] };
  return {
    entries: { ...entries, [listId]: { ...e, status: 'noticed' } },
    events: [{ kind: 'alarm_deferred_notice', listId, at: now, expiresAt: e.expiresAt, restrictionEndsAt: e.restrictionEndsAt }],
  };
}

/** Rings to hand the native alarm: each open alarm's next ring (expiry when none is left), with its expiry. */
export function nativeSchedule(entries: AlarmEntries): { id: string; at: number; expiresAt: number; title: string; body: string }[] {
  return Object.values(entries)
    .filter((e) => OPEN.has(e.status))
    .map((e) => ({ id: e.listId, at: Math.min(e.nextRingAt ?? e.expiresAt, e.expiresAt), expiresAt: e.expiresAt, title: alarmTitle(e), body: alarmBody(e) }));
}

const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function alarmTitle(e: SegmentAlarmPlan): string {
  return `${e.street}${e.side ? ` (${e.side})` : ''}: timings expire ${hhmm(e.expiresAt)}`;
}

export function alarmBody(e: SegmentAlarmPlan): string {
  return [e.between, `${e.restriction} · ${e.scanCount} ${e.scanCount === 1 ? 'scan' : 'scans'}`, `Expires ${hhmm(e.expiresAt)}`].filter(Boolean).join('\n');
}
