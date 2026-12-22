/**
 * Runs the mark-up return alarm (sideAlarm.ts plans, segmentAlarm.ts state) against the database.
 * On the Android app the native alarm (SegmentAlarms.java) rings with the app closed and the screen
 * locked: it is the one delivery owner there, and this hands it the planned returns and takes back
 * what happened. In the browser the app delivers itself while it is open (segmentAlarmOverlay.ts).
 *
 * State (v3, workplan 17/12/2026 package 5): the entries and the book of side passes. The first
 * start after the upgrade migrates the per-list v2 state with a journal (snapshot → outcomes →
 * done), so an interrupted upgrade resumes; the v2 key is left for a rollback and kept in step
 * with answered returns (legacyMirror) so a reverted app does not replay them.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { getAllActiveObservations, getAllObservations, getTimedLists } from './db';
import { logDiag } from './diagnostics';
import {
  acknowledge, alarmQueue, deferredNotices, finish, fired, lapsed, leadMinutes, legacyMirror, MINUTE, nativeSchedule, noticeShown,
  passOutcome, reconcile, tick,
  type AlarmEntries, type AlarmEntry, type AlarmEvent, type SegmentAlarmPlan,
} from './segmentAlarm';
import { closePass, freezePass, planSides, type PassBook } from './sideAlarm';
import { timingsAtShutter } from './timingLife';

interface NativeEvent { id: string; kind: 'fired' | 'confirm' | 'snooze' | 'missed'; at: number }
/** A background sample taken by the native alarm (BackgroundSamples.java). */
export interface NativeSample {
  at: number;
  battery?: number;
  charging?: boolean;
  screenOn?: boolean;
  idle?: boolean;
  gps: boolean;
  gpsProvider?: boolean;
  camera: boolean;
  wakeLocks: string[];
}
interface SegmentAlarmPlugin {
  schedule(o: { alarms: ReturnType<typeof nativeSchedule> }): Promise<void>;
  takeEvents(): Promise<{ events: NativeEvent[] }>;
  status(): Promise<{ exact: boolean; fullScreen: boolean }>;
  openSettings(o: { kind: 'exact' | 'fullScreen' }): Promise<void>;
  /** 8 Dec item 5 (backgroundSample.ts): sample every 5 min until `until`; what the WebView uses. */
  sampling(o: { until: number; gps: boolean; camera: boolean; screenWakeLock: boolean }): Promise<void>;
  takeSamples(): Promise<{ samples: NativeSample[] }>;
  addListener(event: 'changed', fn: () => void): Promise<PluginListenerHandle>;
}

const plugin = registerPlugin<SegmentAlarmPlugin>('SegmentAlarm');
export const hasNativeAlarm = (): boolean => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('SegmentAlarm');

/** The per-list state before 1.7 (field tests 7–9 Dec). Read by a rolled-back app. */
export const LEGACY_KEY = 'platewatch.segmentAlarms.v2';
const KEY = 'platewatch.segmentAlarms.v3';
const JOURNAL = 'platewatch.segmentAlarms.migration';
const SNAPSHOT = 'platewatch.segmentAlarms.v2.snapshot';

interface Stored { entries: AlarmEntries; book: PassBook }
/** A v2 outcome carried over: matched to the side return set from the same list and expiry. */
interface LegacyOutcome { listId: string; expiresAt: number; status: 'confirmed' | 'snoozed'; nextRingAt: number | null }
interface Journal { step: 'snapshot' | 'outcomes' | 'done'; outcomes?: LegacyOutcome[]; quarantined?: number }

const read = <T>(key: string): T | null => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? null : (JSON.parse(v) as T);
  } catch {
    return null;
  }
};
const write = (key: string, v: unknown): void => {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage full: this session still runs */ }
};

let state: Stored = load();
const subscribers = new Set<() => void>();

function load(): Stored {
  const s = read<Stored>(KEY);
  return { entries: s?.entries ?? {}, book: s?.book ?? {} };
}

function save(leadMs: number): void {
  write(KEY, state);
  // Rollback safety: answered returns, as the old per-list planner would key them.
  const mirror = legacyMirror(state.entries, leadMs);
  if (Object.keys(mirror).length) write(LEGACY_KEY, { ...(read<Record<string, unknown>>(LEGACY_KEY) ?? {}), ...mirror });
}

/**
 * Upgrade from the per-list v2 state, resumable at each step: snapshot the old entries, take the
 * answered and snoozed returns as outcomes to carry over, then (in the first pass) match them to
 * the new side returns. The native alarm's next schedule replaces every old list and list#2 job,
 * so the two schedulers never both ring.
 */
function migrationStep(): Journal {
  let j = read<Journal>(JOURNAL);
  if (j?.step === 'done') return j;
  const legacy = read<Record<string, { listId?: string; stage?: number; expiresAt?: number; status?: string; nextRingAt?: number | null }>>(LEGACY_KEY);
  if (!legacy || !Object.keys(legacy).length) {
    j = { step: 'done' };
    write(JOURNAL, j);
    return j;
  }
  if (!j) {
    write(SNAPSHOT, legacy);
    j = { step: 'snapshot' };
    write(JOURNAL, j);
  }
  if (j.step === 'snapshot') {
    const src = read<typeof legacy>(SNAPSHOT) ?? legacy;
    const outcomes: LegacyOutcome[] = [];
    for (const e of Object.values(src)) {
      if (e?.stage !== 2 || typeof e.listId !== 'string' || typeof e.expiresAt !== 'number') continue;
      if (e.status === 'confirmed' || e.status === 'snoozed') outcomes.push({ listId: e.listId, expiresAt: e.expiresAt, status: e.status, nextRingAt: e.nextRingAt ?? null });
    }
    j = { step: 'outcomes', outcomes };
    write(JOURNAL, j);
  }
  return j;
}

/**
 * Carry v2 outcomes over to the plans of the first pass. An outcome that matches exactly one side
 * return (same list, same expiry) is applied; one that matches none or several is quarantined
 * (logged, never applied), so nothing is silenced by guesswork.
 */
function applyMigration(j: Journal, plans: readonly SegmentAlarmPlan[], now: number): AlarmEvent[] {
  if (j.step !== 'outcomes') return [];
  let quarantined = 0;
  for (const o of j.outcomes ?? []) {
    const hits = plans.filter((p) => p.listExpiries[o.listId]?.expiresAt === o.expiresAt && p.expiresAt === o.expiresAt);
    if (hits.length !== 1) { quarantined++; continue; }
    const p = hits[0]!;
    const key = Object.keys(state.entries).find((k) => state.entries[k]!.passId === p.passId && state.entries[k]!.stage === 2);
    if (!key) { quarantined++; continue; }
    const e = state.entries[key]!;
    state.entries = { ...state.entries, [key]: o.status === 'confirmed'
      ? { ...e, status: 'confirmed', nextRingAt: null }
      : { ...e, status: 'snoozed', nextRingAt: o.nextRingAt !== null && o.nextRingAt > now ? o.nextRingAt : e.nextRingAt } };
    if (o.status === 'confirmed') state = { ...state, book: closePass(state.book, e, 'confirmed', now) };
  }
  write(JOURNAL, { step: 'done', quarantined } satisfies Journal);
  void logDiag('alarm_migration', { from: 'v2', carried: (j.outcomes?.length ?? 0) - quarantined, quarantined });
  return [];
}

export function onAlarmChange(fn: () => void): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

/** The return to show (soonest), how many more wait, and the silent notices due. */
export function alarmState(now = Date.now()): { head?: AlarmEntry; waiting: number; notices: AlarmEntry[]; native: boolean } {
  const q = alarmQueue(state.entries).filter(e => now < e.endsAt);
  return { head: q[0], waiting: Math.max(0, q.length - 1), notices: deferredNotices(state.entries, now), native: hasNativeAlarm() };
}

/**
 * Every side's current return (open or deferred), soonest first: the same grouped return time the
 * map, the queue and the alarm show.
 */
export function sideReturns(): AlarmEntry[] {
  return Object.values(state.entries)
    .filter((e) => e.stage === 2 && (e.status === 'scheduled' || e.status === 'ringing' || e.status === 'snoozed' || e.status === 'deferred'))
    .sort((a, b) => a.expiresAt - b.expiresAt);
}

function emit(events: readonly AlarmEvent[]): void {
  for (const e of events) {
    const { kind, ...data } = e;
    void logDiag(kind, data);
  }
}

function apply(r: { entries: AlarmEntries; events: AlarmEvent[] }): AlarmEvent[] {
  state = { ...state, entries: r.entries };
  return r.events;
}

/**
 * Record in the book what the entries' events mean for their passes: a delivered return freezes
 * its pass's membership; an answer, a lapse or a suppression closes it.
 */
function settlePasses(events: readonly AlarmEvent[], now: number): void {
  for (const ev of events) {
    const e = Object.values(state.entries).find((x) => x.passId === ev.pass && x.revision === ev.revision && x.stage === 2);
    if (!e) continue;
    if (ev.kind === 'alarm_fired') state = { ...state, book: freezePass(state.book, e, now) };
    const outcome = passOutcome(e);
    if (outcome) state = { ...state, book: closePass(state.book, e, outcome, now) };
  }
}

/**
 * What the native alarm did while the app was away (ids are the entry keys). A callback for a key
 * no longer held (an older revision, replaced by a replan) is stale: logged and ignored.
 */
async function applyNative(events: readonly NativeEvent[], now: number, leadMs: number): Promise<AlarmEvent[]> {
  const [lists, observations] = await Promise.all([getTimedLists(), getAllObservations()]);
  const out: AlarmEvent[] = [];
  for (const n of events) {
    const entry = state.entries[n.id];
    // Judge the callback by the timings as they stood when it happened, not when it is collected: a
    // restriction that has ended since (swept or not) does not undo a delivery, while a voided or
    // corrected anchor does. Android stamps `missed` when it notices, at or after the entry's end.
    const at = entry && n.kind === 'missed' ? Math.min(n.at, entry.endsAt - 1) : n.at;
    // Later mark-ups belong to the next pass. Freeze each delivery before
    // considering a subsequent answer in the same native batch.
    const then = timingsAtShutter(observations, at).observations.filter((o) => o.startedAt <= at);
    const { plans } = planSides(state.book, lists, then, leadMs, at);
    const current = entry && plans.find(p => p.passId === entry.passId);
    if (!entry || !current || current.deferred || current.revision !== entry.revision ||
        (n.kind !== 'missed' && (n.at < entry.ringAt || n.at >= Math.min(entry.endsAt, current.restrictionEndsAt)))) {
      void logDiag('alarm_stale_callback', { id: n.id, kind: n.kind, at: n.at, collectedAt: now });
      continue;
    }
    const changes = apply(n.kind === 'fired' ? fired(state.entries, n.id, n.at, now)
      : n.kind === 'missed' ? lapsed(state.entries, n.id, n.at)
      : acknowledge(state.entries, n.id, n.kind, n.at));
    settlePasses(changes, now);
    out.push(...changes);
  }
  return out;
}

export interface AlarmOptions { lead: number; headsUp: boolean }
const optionsOf = (o: number | AlarmOptions): AlarmOptions => (typeof o === 'number' ? { lead: o, headsUp: true } : o);

/** Plans for every side with first mark-ups running (the book is updated with new and closed passes). */
export async function currentPlans(lead: number, now = Date.now()): Promise<SegmentAlarmPlan[]> {
  const [lists, active] = await Promise.all([getTimedLists(), getAllActiveObservations()]);
  const r = planSides(state.book, lists, active, leadMinutes(lead) * MINUTE, now);
  state = { ...state, book: r.book };
  return r.plans;
}

let running: Promise<void> | null = null;
let again = false;

async function pass(o: AlarmOptions, now: number): Promise<void> {
  const native = hasNativeAlarm();
  const leadMs = leadMinutes(o.lead) * MINUTE;
  const journal = migrationStep();
  const events: AlarmEvent[] = [];
  // Validate against persisted observations before an old confirmation can close
  // the replacement pass. Replan after settlement to reflect frozen membership.
  const callbacks = native ? (await plugin.takeEvents()).events ?? [] : [];
  if (callbacks.length) events.push(...await applyNative(callbacks, now, leadMs));
  const plans = await currentPlans(o.lead, now);
  const planned = apply(reconcile(state.entries, plans, now, { headsUp: o.headsUp, leadMs }));
  events.push(...planned, ...applyMigration(journal, plans, now));
  if (!native) {
    const ticked = apply(tick(state.entries, now));
    settlePasses(ticked, now);
    events.push(...ticked);
  }
  save(leadMs);
  emit(events);
  if (native) await plugin.schedule({ alarms: nativeSchedule(state.entries) });
  for (const fn of subscribers) fn();
}

/**
 * Plan, ring what is due (browser) or hand the rings to the native alarm, and log what happened.
 * A call while a pass runs gets one more pass after it (that pass may have read the database before
 * the change that prompted the call); both resolve when the last pass is done.
 */
export function runAlarms(opts: number | AlarmOptions, now?: number): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await pass(optionsOf(opts), now ?? Date.now());
      } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

let leadOf: (() => number | AlarmOptions) | null = null;
let soon: ReturnType<typeof setTimeout> | undefined;
let waiting: (() => void)[] = [];

/**
 * A timing or sighting was saved (review of 2026-12-07): plan again and hand the native alarm the
 * new rings now, so a first sighting saved just before the app is closed still rings. (A
 * re-sighting no longer moves the ring, 8 Dec, but a save is a cheap moment to re-plan.) Saves in
 * quick succession share one pass.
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

const currentLeadMs = (): number => leadMinutes(leadOf ? optionsOf(leadOf()).lead : undefined) * MINUTE;

async function handOver(): Promise<void> {
  if (hasNativeAlarm()) await plugin.schedule({ alarms: nativeSchedule(state.entries) }).catch(() => undefined);
  for (const fn of subscribers) fn();
}

/** Confirm, or snooze for 5 minutes (the in-app alert), the return with this key. Idempotent. */
export async function answerAlarm(key: string, action: 'confirm' | 'snooze', now = Date.now()): Promise<void> {
  const events = apply(acknowledge(state.entries, key, action, now));
  settlePasses(events, now);
  save(currentLeadMs());
  emit(events);
  await handOver();
}

/** Finish side: close the pass the return belongs to; later mark-ups on the side start a new pass. */
export async function finishSide(key: string, now = Date.now()): Promise<void> {
  const e = state.entries[key];
  if (!e) return;
  const events = apply(finish(state.entries, e.passId, now));
  state = { ...state, book: closePass(state.book, e, 'finished', now) };
  save(currentLeadMs());
  emit(events);
  await handOver();
}

/** The officer has seen a silent notice (heads-up, or a return the restriction end makes unreachable). */
export function dismissNotice(key: string, now = Date.now()): void {
  emit(apply(noticeShown(state.entries, key, now)));
  save(currentLeadMs());
  for (const fn of subscribers) fn();
}

export async function alarmPermissions(): Promise<{ exact: boolean; fullScreen: boolean } | null> {
  if (!hasNativeAlarm()) return null;
  return plugin.status().catch(() => null);
}

export async function openAlarmSettings(kind: 'exact' | 'fullScreen'): Promise<void> {
  if (hasNativeAlarm()) await plugin.openSettings({ kind });
}

/** The background sampler's native side (the SegmentAlarm plugin carries it). */
export const nativeSamples = {
  sampling: (o: Parameters<SegmentAlarmPlugin['sampling']>[0]): Promise<void> => plugin.sampling(o),
  take: async (): Promise<NativeSample[]> => (await plugin.takeSamples()).samples ?? [],
};

let installed = false;

/**
 * Check every 15 s, on resume, focus, a clock or time-zone change and when the native alarm
 * reports, so the schedule is reconciled after a restart, a reboot or a permission change.
 */
export function installSegmentAlarms(lead: () => number | AlarmOptions): void {
  if (installed) return;
  installed = true;
  leadOf = lead;
  const run = () => void runAlarms(lead()).catch(() => undefined);
  // Leaving the app too: the native alarm then holds the latest rings even if the process is killed.
  document.addEventListener('visibilitychange', run);
  window.addEventListener('focus', run);
  window.addEventListener('pageshow', run);
  setInterval(run, 15_000);
  if (hasNativeAlarm()) void plugin.addListener('changed', run).catch(() => undefined);
  run();
}

/** Tests only: reload the stored state (a process restart). */
export function reloadSegmentAlarmsForTests(): void {
  state = load();
}

/** Tests only. */
export function resetSegmentAlarmsForTests(): void {
  state = { entries: {}, book: {} };
  installed = false;
  leadOf = null;
  clearTimeout(soon);
  waiting = [];
  try { for (const k of [KEY, LEGACY_KEY, JOURNAL, SNAPSHOT]) localStorage.removeItem(k); } catch { /* none */ }
}
