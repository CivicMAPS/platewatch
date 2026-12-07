/**
 * Field test 2026-12-07 item 4: runs the pre-expiry segment alarm (plan and state in
 * segmentAlarm.ts) against the database. On the Android app the native alarm (SegmentAlarm.java)
 * rings with the app closed and the screen locked; this hands it the planned rings and takes back
 * what happened. In the browser the app rings itself while it is open (segmentAlarmOverlay.ts).
 * The state lives in this device's storage, so a deferred notice survives a restart.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { getAllActiveObservations, getScansSince, getTimedLists } from './db';
import { logDiag } from './diagnostics';
import {
  acknowledge, alarmQueue, deferredNotices, nativeSchedule, noticeShown, planSegment, reconcile, REPEAT_MS, tick,
  type AlarmEntries, type AlarmEntry, type AlarmEvent, type SegmentAlarmPlan,
} from './segmentAlarm';

interface NativeEvent { id: string; kind: 'fired' | 'confirm' | 'snooze' | 'missed'; at: number }
interface SegmentAlarmPlugin {
  schedule(o: { alarms: ReturnType<typeof nativeSchedule> }): Promise<void>;
  takeEvents(): Promise<{ events: NativeEvent[] }>;
  status(): Promise<{ exact: boolean; fullScreen: boolean }>;
  openSettings(o: { kind: 'exact' | 'fullScreen' }): Promise<void>;
  addListener(event: 'changed', fn: () => void): Promise<PluginListenerHandle>;
}

const plugin = registerPlugin<SegmentAlarmPlugin>('SegmentAlarm');
export const hasNativeAlarm = (): boolean => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('SegmentAlarm');

const KEY = 'platewatch.segmentAlarms.v1';
let entries: AlarmEntries = load();
const subscribers = new Set<() => void>();

function load(): AlarmEntries {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as AlarmEntries;
  } catch {
    return {};
  }
}

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(entries));
  } catch {
    /* storage full: the alarms still run this session */
  }
}

export function onAlarmChange(fn: () => void): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

/** The alarm to show (soonest expiry), how many more wait, and the deferred notices due. */
export function alarmState(now = Date.now()): { head?: AlarmEntry; waiting: number; notices: AlarmEntry[]; native: boolean } {
  const q = alarmQueue(entries);
  return { head: q[0], waiting: Math.max(0, q.length - 1), notices: deferredNotices(entries, now), native: hasNativeAlarm() };
}

function emit(events: readonly AlarmEvent[]): void {
  for (const e of events) {
    const { kind, ...data } = e;
    void logDiag(kind, data);
  }
}

function apply(r: { entries: AlarmEntries; events: AlarmEvent[] }): AlarmEvent[] {
  entries = r.entries;
  return r.events;
}

/** What the native alarm did while the app was away. */
function applyNative(events: readonly NativeEvent[]): AlarmEvent[] {
  const out: AlarmEvent[] = [];
  for (const n of events) {
    const e = entries[n.id];
    if (!e) continue;
    if (n.kind === 'fired') {
      entries = { ...entries, [n.id]: { ...e, status: 'ringing', ringingSince: n.at, nextRingAt: n.at + REPEAT_MS } };
      out.push({ kind: 'alarm_fired', listId: n.id, at: n.at, expiresAt: e.expiresAt });
    } else if (n.kind === 'missed') {
      entries = { ...entries, [n.id]: { ...e, status: 'missed', nextRingAt: null, ringingSince: undefined } };
      out.push({ kind: 'alarm_missed', listId: n.id, at: n.at, expiresAt: e.expiresAt });
    } else {
      out.push(...apply(acknowledge(entries, n.id, n.kind, n.at)));
    }
  }
  return out;
}

/** Plans for every timed segment with timings running. */
export async function currentPlans(lead: number, now = Date.now()): Promise<SegmentAlarmPlan[]> {
  const [lists, active, scans] = await Promise.all([getTimedLists(), getAllActiveObservations(), getScansSince(now - 26 * 3_600_000)]);
  const sightings = scans.map((s) => ({ observationId: s.observationId, capturedAt: s.meta.capturedAt }));
  return lists.map((l) => planSegment(l, active, sightings, lead)).filter((p): p is SegmentAlarmPlan => !!p);
}

let running: Promise<void> | null = null;
let again = false;

async function pass(lead: number, now: number): Promise<void> {
  const native = hasNativeAlarm();
  const events: AlarmEvent[] = [];
  if (native) events.push(...applyNative((await plugin.takeEvents()).events ?? []));
  events.push(...apply(reconcile(entries, await currentPlans(lead, now))));
  if (!native) events.push(...apply(tick(entries, now)));
  save();
  emit(events);
  if (native) await plugin.schedule({ alarms: nativeSchedule(entries) });
  for (const fn of subscribers) fn();
}

/**
 * Plan, ring what is due (browser) or hand the rings to the native alarm, and log what happened.
 * A call while a pass runs gets one more pass after it (that pass may have read the database before
 * the change that prompted the call); both resolve when the last pass is done.
 */
export function runAlarms(lead: number, now?: number): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await pass(lead, now ?? Date.now());
      } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

let leadOf: (() => number) | null = null;
let soon: ReturnType<typeof setTimeout> | undefined;
let waiting: (() => void)[] = [];

/**
 * A timing or sighting was saved (review of 2026-12-07): plan again and hand the native alarm the
 * new rings now, so a first sighting saved just before the app is closed still rings, and a
 * re-sighting moves the ring. Saves in quick succession share one pass.
 */
export function alarmsChanged(): Promise<void> {
  const lead = leadOf;
  if (!lead) return Promise.resolve();
  clearTimeout(soon);
  soon = setTimeout(() => {
    const done = waiting;
    waiting = [];
    void runAlarms(lead()).catch(() => undefined).finally(() => { for (const res of done) res(); });
  }, 200);
  return new Promise<void>((res) => { waiting.push(res); });
}

/** Confirm, or snooze for 5 minutes (the in-app alert). */
export async function answerAlarm(listId: string, action: 'confirm' | 'snooze', now = Date.now()): Promise<void> {
  emit(apply(acknowledge(entries, listId, action, now)));
  save();
  if (hasNativeAlarm()) await plugin.schedule({ alarms: nativeSchedule(entries) }).catch(() => undefined);
  for (const fn of subscribers) fn();
}

/** The officer has seen a deferred notice (no sound: the restriction ended before the expiry). */
export function dismissNotice(listId: string, now = Date.now()): void {
  emit(apply(noticeShown(entries, listId, now)));
  save();
  for (const fn of subscribers) fn();
}

export async function alarmPermissions(): Promise<{ exact: boolean; fullScreen: boolean } | null> {
  if (!hasNativeAlarm()) return null;
  return plugin.status().catch(() => null);
}

export async function openAlarmSettings(kind: 'exact' | 'fullScreen'): Promise<void> {
  if (hasNativeAlarm()) await plugin.openSettings({ kind });
}

let installed = false;

/** Check every 15 s, on resume and when the native alarm reports. */
export function installSegmentAlarms(lead: () => number): void {
  if (installed) return;
  installed = true;
  leadOf = lead;
  const run = () => void runAlarms(lead()).catch(() => undefined);
  // Leaving the app too: the native alarm then holds the latest rings even if the process is killed.
  document.addEventListener('visibilitychange', run);
  window.addEventListener('focus', run);
  setInterval(run, 15_000);
  if (hasNativeAlarm()) void plugin.addListener('changed', run).catch(() => undefined);
  run();
}

/** Tests only. */
export function resetSegmentAlarmsForTests(): void {
  entries = {};
  installed = false;
  leadOf = null;
  clearTimeout(soon);
  waiting = [];
  try { localStorage.removeItem(KEY); } catch { /* none */ }
}
