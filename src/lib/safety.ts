/**
 * Officer-safety state machine on the handset (owner direction 25/11/2026; see hotlist.ts).
 *
 * pending hit ──(officer)──▶ SAFE & CLEAR │ CODE 1
 *     └─ deadline passes ──▶ soft Code 1 raised by the handset (retried); the pop-up stays until answered
 * own Code 1 ──▶ sent (retried) ──▶ location shared every 10 s ──▶ cleared / cancelled (from the live feed)
 * branch Code 1 (another officer) ──▶ alarm (sound + vibration) until RECEIVED, banner until cleared
 *
 * The pending hit and an own Code 1 are kept in IndexedDB, so a reload or a restart shows the
 * pop-up again: the officer cannot get past it without answering.
 */
import { FROM_DURESS_ALARM } from './code1Bar';
import { confirmDeviceUnlock, deviceHasNoLock, deviceUnlockAvailable } from './deviceUnlock';
import { getKv, putHotEvent, putKv, uid } from './db';
import { logDiagAlways } from './diagnostics';
import { feedback } from './feedback';
import { geo } from './geo';
import { hitEvent, hitPayload, responseEvent } from './hotlist';
import { host, officerNumber, type HotHitAnswer, type HotProfile, type LiveAlert } from './host';
import type { GeoFix, HotEntry, HotHitPayload, HotHitResponse, HotList, HotListEvent, Settings } from './types';

export interface PendingHit {
  hit: HotHitPayload;
  hotListId: string;
  key: string;
  listName: string;
  notes: string;
}

type SendState = { status: 'sending' | 'sent' | 'failed' | 'unavailable'; at: number; id?: string | null; error?: string; /** The server knows no council for this handset: nobody was alerted. */ unknownHandset?: boolean };

/** A hit or an answer waiting for the host (EnforcementMAPS or the backend), retried every 10 s. */
export interface Delivery {
  key: string;
  /**
   * The host this was meant for when it was queued (`hostDestination()`), or null when no host could
   * take it then (local only, never sent). Kept while that host is gone, and only ever sent to it
   * (review R02). Absent on deliveries saved before 1.6.7: sent to whichever host is there.
   */
  dest?: string | null;
  kind: 'hit' | 'response';
  hit: HotHitPayload;
  answer?: HotHitAnswer;
  attempts: number;
  nextAt: number;
  /** When it was queued (absent before 1.6.7): a report parked for a gone host lapses a day later. */
  queuedAt?: number;
}

/**
 * The hits of one scan, answered together. Each group keeps its own deadline and soft Code 1, so an
 * answer or a host result for one group never lands on another (review R01, R05).
 */
export interface PendingGroup { id: string; hits: PendingHit[]; openedAt: number; deadline: number; softCode1?: SendState }

export interface SafetyState {
  deliveries: Delivery[];
  /** The group on screen. */
  pending: PendingGroup | null;
  /** Groups opened while another was on screen, oldest first; shown in turn, their deadlines running. */
  waiting: PendingGroup[];
  /** Hits delivered, newest last (at most 200): the host each went to, so that its answer follows it. */
  sentHits?: { id: string; dest: string | null | undefined }[];
  /** `cancelRequested`: the officer cancelled before the raise was confirmed; reconciled with the host. */
  code1: ({ id: string; cause: string; hit?: HotHitPayload; officerNumber?: string; raisedAt: number; cancelRequested?: string; cancelUnlocked?: boolean; /** The server wants it cancelled in Duress Alarm. */ cancelRefused?: boolean } & SendState) | null;
  /**
   * Code 1s this handset raised before the current one, which the host may still hold open: a press
   * with no live proof that the last one is open raises a new one (duress is never silenced on a
   * guess), and the one before stays here so that a cancel reaches both. `cancelRequested`: cancelled,
   * not yet confirmed by the host. `at`: when its last raise attempt ended. Dropped once the host
   * cancels it, or a live poll asked after `at` shows it closed or does not list it (every open alert is listed).
   */
  code1Earlier?: { id: string; officerNumber?: string; cancelRequested?: string; cancelUnlocked?: boolean; at: number }[];
  own: LiveAlert[];
  branch: LiveAlert[];
  lastLiveAt?: number;
}

const KV = 'safety';
/** Seconds the officer has to answer the pop-up (owner: "a set time frame"; backend can override). */
export const DEFAULT_ACK_SECONDS = 60;

let state: SafetyState = { deliveries: [], pending: null, waiting: [], code1: null, own: [], branch: [] };
let ackSeconds = DEFAULT_ACK_SECONDS;
let settingsRef: () => Pick<Settings, 'officerNumber' | 'vibrate' | 'sound'> = () => ({ officerNumber: '', vibrate: true, sound: true });
/** Per group: the caller waiting for the officer's answer (not kept over a reload). */
const resolvers = new Map<string, (events: HotListEvent[]) => void>();
const listeners = new Set<() => void>();
let started = false;

export function safetyState(): SafetyState {
  return state;
}
export function onSafetyChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function set(patch: Partial<SafetyState>, persist = true): void {
  state = { ...state, ...patch };
  if (persist) void putKv(KV, { pending: state.pending, waiting: state.waiting, code1: state.code1, code1Earlier: state.code1Earlier, deliveries: state.deliveries, sentHits: state.sentHits }).catch(() => undefined);
  for (const fn of listeners) fn();
}

/** The officer: the EnforcementMAPS sign-in first, else the development build's Settings number. */
export function currentOfficer(): string {
  return officerNumber(settingsRef().officerNumber ?? '');
}

export function setAckSeconds(s: number): void {
  if (Number.isFinite(s) && s >= 10) ackSeconds = Math.round(s);
}
export function ackSecondsNow(): number {
  return ackSeconds;
}

const fixToLoc = (f: GeoFix | null): HotHitPayload['location'] => (f ? { lat: f.latitude, lng: f.longitude, accuracyM: f.accuracy } : null);
const freshLocation = (fallback: HotHitPayload['location']) => fixToLoc(geo.bestRecent(Date.now())) ?? fallback;

/**
 * The settings safety reads (the officer at the shutter, alarms). Set as soon as the app has them,
 * before startSafety: a capture made while the app is still starting is the officer's (review R06).
 */
export function useSafetySettings(getSettings: typeof settingsRef): void {
  settingsRef = getSettings;
}

/** Load what was open before a reload and start the timers. */
export async function startSafety(getSettings: typeof settingsRef): Promise<void> {
  settingsRef = getSettings;
  const saved = await getKv<Partial<Pick<SafetyState, 'pending' | 'waiting' | 'code1' | 'code1Earlier' | 'deliveries' | 'sentHits'>>>(KV).catch(() => undefined);
  if (saved) {
    // A send in flight when the app closed has no live request any more: make it retryable. A group
    // saved before 1.6.7 has no id: give it one.
    const restore = (g: PendingGroup): PendingGroup => ({
      ...g, id: g.id || uid(),
      ...(g.softCode1?.status === 'sending' ? { softCode1: { ...g.softCode1, status: 'failed' as const, at: 0 } } : {}),
    });
    set({ pending: saved.pending ? restore(saved.pending) : null, waiting: (saved.waiting ?? []).map(restore), code1: saved.code1 ?? null, code1Earlier: (saved.code1Earlier ?? []).map((x) => (x.at === RAISING ? { ...x, at: Date.now() } : x)), deliveries: saved.deliveries ?? [], sentHits: saved.sentHits ?? [] }, false);
  }
  if (started || typeof window === 'undefined') return;
  started = true;
  setInterval(tick, 1000);
  setInterval(() => void pollLive(), 5000);
  setInterval(() => void shareCode1Location(), 10_000);
  void pollLive();
}

/**
 * Open the pop-up for the exact hot-list hits of one scan. Resolves with the acknowledgement events
 * once the officer answers (not if the app is reloaded first: the pop-up is restored, unresolved).
 */
export async function openHotAlert(args: {
  hits: { list: HotList; entry: HotEntry; scanId: string | null }[];
  /** Capture time of the sighting (kept as evidence on the hit). */
  at: number;
  /** When the pop-up opens (default now): the officer's answer window starts here, not at capture. */
  openedAt?: number;
  location: HotHitPayload['location'];
  where?: HotHitPayload['where'];
}): Promise<HotListEvent[]> {
  const officer = currentOfficer();
  const openedAt = args.openedAt ?? Date.now();
  const pending: PendingHit[] = args.hits.map((h) => ({
    hit: hitPayload({ id: uid(), list: h.list, entry: h.entry, scanId: h.scanId, at: args.at, openedAt, ackSeconds, officerNumber: officer, location: args.location, where: args.where }),
    hotListId: h.list.id, key: h.entry.key, listName: h.list.name, notes: h.entry.notes,
  }));
  // The pop-up first (synchronously), then the log and the report. Another group already on screen
  // stays there; this one waits its turn with its own deadline running (review R05).
  const group: PendingGroup = { id: uid(), hits: pending, openedAt, deadline: openedAt + ackSeconds * 1000 };
  const answered = new Promise<HotListEvent[]>((resolve) => resolvers.set(group.id, resolve));
  if (state.pending) set({ waiting: [...state.waiting, group] });
  else set({ pending: group });
  args.hits.forEach((h, i) => {
    const hit = pending[i]!.hit;
    void putHotEvent(hitEvent({ id: uid(), list: h.list, entry: h.entry, hit, device: navigator.userAgent })).catch(() => undefined);
  });
  queueDeliveries(pending.map((h) => ({ key: `hit:${h.hit.id}`, kind: 'hit' as const, hit: h.hit })));
  return answered;
}

/**
 * A Code 1 on its way, or shown open at dispatch by a live poll in the last minute: another press is
 * the same alert. Otherwise (closed, failed, or not known to be open) a press raises a new one: duress
 * is never silenced on a guess, and dispatch can merge two alerts for one officer.
 */
function code1Active(now = Date.now()): boolean {
  const c = state.code1;
  if (!c || c.cancelRequested) return false;
  if (c.status === 'sending') return true;
  if (c.status !== 'sent' || state.lastLiveAt === undefined || now - state.lastLiveAt >= 60_000) return false;
  const live = state.own.find((a) => a.id === c.id);
  return !!live && OPEN.has(live.status);
}

/** The officer answered the pop-up. */
export async function respond(response: HotHitResponse, note: string, officerOverride?: string, forScans?: readonly string[], groupId?: string): Promise<HotListEvent[]> {
  // An answer for given captures (a patrol banner) answers their own groups, on screen or waiting
  // (merged captures of one plate can have several); a group already answered is not answered again,
  // and captures with no group answer none. Otherwise the group on screen.
  // The pop-up names the group it showed: an answer for one already answered answers no other.
  const groups = groupId !== undefined
    ? [state.pending, ...state.waiting].filter((g): g is PendingGroup => !!g && g.id === groupId)
    : forScans
    ? [state.pending, ...state.waiting].filter((g): g is PendingGroup => !!g && g.hits.some((h) => h.hit.scanId !== null && forScans.includes(h.hit.scanId)))
    : state.pending ? [state.pending] : [];
  const officer = officerOverride?.trim() || currentOfficer() || 'unknown';
  if (!groups.length) {
    // CODE 1 is duress: raised even when the hit's own group was answered already, unless a Code 1
    // is on its way or at dispatch (one alert, tracked and cancelled as one). A failed one is raised again.
    if (response === 'code1' && !code1Active()) await raiseCode1({ cause: 'hot_list_code1', officerNumber: officer });
    return [];
  }
  // Every group is taken off the screen and the waiting list before anything is awaited; one Code 1.
  const answers = groups.map((p, i) => answerGroup(p, response, note, officer, i === 0));
  const results = await Promise.all(answers);
  return results.length === 1 ? results[0]! : results.flat();
}

async function answerGroup(p: PendingGroup, response: HotHitResponse, note: string, officer: string, raise: boolean): Promise<HotListEvent[]> {
  const at = Date.now();
  const location = freshLocation(p.hits[0]?.hit.location ?? null);
  // CODE 1 first: duress must never wait on, or fail with, the local log (e.g. storage full).
  const first = p.hits[0]?.hit;
  // One Code 1: a second press on another hit answers that hit, and dispatch keeps the first alert.
  const raising = response === 'code1' && raise && !code1Active() ? raiseCode1({ cause: 'hot_list_code1', officerNumber: officer, ...(first ? { hit: { ...first, officerNumber: officer } } : {}) }) : Promise.resolve();
  // This group's caller, taken before anything is awaited: a group opened meanwhile has its own (R05).
  const resolve = resolvers.get(p.id);
  resolvers.delete(p.id);
  if (p.id === state.pending?.id) {
    const [next, ...rest] = state.waiting;
    set({ pending: next ?? null, waiting: rest });
  } else set({ waiting: state.waiting.filter((g) => g.id !== p.id) });
  queueDeliveries(p.hits.map((h) => ({
    key: `response:${h.hit.id}`, kind: 'response' as const, hit: { ...h.hit, officerNumber: officer },
    answer: { response, ...(note.trim() ? { note: note.trim().slice(0, 1000) } : {}), at, officerNumber: officer, location },
  })));
  const events = p.hits.map((h) => responseEvent({ id: uid(), hit: { ...h.hit, officerNumber: officer || h.hit.officerNumber }, hotListId: h.hotListId, key: h.key, response, note, at, officerNumber: officer, location, device: navigator.userAgent }));
  // Best-effort local log: a failed write never undoes the answer or the alert.
  for (const e of events) await putHotEvent(e).catch((err: unknown) => console.warn('[safety] answer not logged on the device', err));
  await raising;
  resolve?.(events);
  return events;
}

/** The host safety reports go to now (a backend is told apart by its server), or null when none. */
export function hostDestination(): string | null {
  const h = host();
  if (!h || h.destination === null) return null;
  return h.destination ?? 'enforcementmaps';
}

function queueDeliveries(items: Omit<Delivery, 'attempts' | 'nextAt' | 'dest' | 'queuedAt'>[]): void {
  const keys = new Set(items.map((d) => d.key));
  const here = hostDestination();
  // An answer goes where its hit went: to the host that has it, or with the hit while it waits for
  // its host, even after a disconnect or a change of server (an answer dropped there, or sent to a
  // host that never had the hit, would leave the hit to time out unanswered).
  const destOf = (d: (typeof items)[number]) => {
    if (d.kind !== 'response') return here;
    const queuedHit = state.deliveries.find((x) => x.key === `hit:${d.hit.id}`);
    const went = queuedHit ? queuedHit.dest : state.sentHits?.find((x) => x.id === d.hit.id)?.dest;
    // A hit kept on the device only (no host when it was made): so is its answer.
    return went !== undefined ? went : here;
  };
  set({ deliveries: [...state.deliveries.filter((d) => !keys.has(d.key)), ...items.map((d) => ({ ...d, dest: destOf(d), attempts: 0, nextAt: 0, queuedAt: Date.now() }))] });
  void deliver(Date.now());
}

/** How long a hit or answer waits for a host that is gone (real-time reports only). */
const PARKED_FOR_MS = 24 * 3600_000;
let delivering = false;
/** Send due hits and answers to the host, hits before their answers; keep failures for 10 s later. */
async function deliver(now: number): Promise<void> {
  if (delivering) return;
  delivering = true;
  try {
    for (const d of [...state.deliveries].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'hit' ? -1 : 1))) {
      if (d.nextAt > now) continue;
      // Read for each one: the host or its server can change while an earlier one is being sent.
      const h = host();
      const here = hostDestination();
      const send = d.kind === 'hit' ? h?.reportHotHit : h?.reportHotHitResponse;
      // Made with no host to take it: local only, the log stays on the device.
      if (d.dest === null || (d.dest === undefined && here === null)) {
        set({
          deliveries: state.deliveries.filter((x) => x.key !== d.key),
          ...(d.kind === 'hit' ? { sentHits: [...(state.sentHits ?? []).filter((x) => x.id !== d.hit.id), { id: d.hit.id, dest: null }].slice(-200) } : {}),
        });
        continue;
      }
      // Meant for a host that is gone or replaced: kept, unsent, until that host is back (R02). Its
      // hit goes first, so an answer is never sent ahead of it. Real time only: after a day it is
      // dropped; the hot-list event log on the device goes to that server with the queue (R03).
      if (!h || here === null || (d.dest !== undefined && d.dest !== here)) {
        if (d.queuedAt !== undefined && now - d.queuedAt > PARKED_FOR_MS) set({ deliveries: state.deliveries.filter((x) => x.key !== d.key) });
        continue;
      }
      // A host without this capability cannot take it at all.
      const done = !send ? true : await (d.kind === 'hit' ? h.reportHotHit!(d.hit) : h.reportHotHitResponse!(d.hit, d.answer!)).then(() => true, () => false);
      set({
        deliveries: done ? state.deliveries.filter((x) => x.key !== d.key) : state.deliveries.map((x) => (x.key === d.key ? { ...x, attempts: x.attempts + 1, nextAt: now + 10_000 } : x)),
        ...(done && d.kind === 'hit' ? { sentHits: [...(state.sentHits ?? []).filter((x) => x.id !== d.hit.id), { id: d.hit.id, dest: d.dest ?? here }].slice(-200) } : {}),
      });
    }
  } finally {
    delivering = false;
  }
}

function tick(now = Date.now()): void {
  if (state.deliveries.some((d) => d.nextAt <= now)) void deliver(now);
  for (const g of [state.pending, ...state.waiting]) {
    if (!g || now < g.deadline) continue;
    const s = g.softCode1;
    if (!s || (s.status === 'failed' && now - s.at >= 10_000)) void pushSoftCode1(g.id);
  }
}

/** Update one group wherever it is (on screen or waiting); nothing when it has been answered. */
function patchGroup(id: string, softCode1: SendState): void {
  if (state.pending?.id === id) set({ pending: { ...state.pending, softCode1 } });
  else if (state.waiting.some((g) => g.id === id)) set({ waiting: state.waiting.map((g) => (g.id === id ? { ...g, softCode1 } : g)) });
}
const findGroup = (id: string) => (state.pending?.id === id ? state.pending : state.waiting.find((g) => g.id === id));

async function pushSoftCode1(groupId: string): Promise<void> {
  const first = findGroup(groupId)?.hits[0];
  if (!first) return;
  const raise = host()?.raiseSoftCode1;
  if (!raise) return patchGroup(groupId, { status: 'unavailable', at: Date.now() });
  patchGroup(groupId, { status: 'sending', at: Date.now() });
  feedback('alarm', settingsRef());
  // The result belongs to this group only: a group answered meanwhile is gone, and another group
  // on screen now keeps its own deadline (review R01).
  try {
    const out = await raise({ hit: first.hit, at: Date.now(), location: freshLocation(first.hit.location) });
    patchGroup(groupId, { status: 'sent', at: Date.now(), id: out.id });
  } catch (e) {
    patchGroup(groupId, { status: 'failed', at: Date.now(), error: (e as Error).message });
  }
}

/**
 * Field diagnostics for a Code 1 (owner's field test, 26/12/2026: the export held no trace of it).
 * Always recorded, like app updates. Only the step, the start of the alert's id (to match the two
 * handsets) and how it went: never a name, an officer number, a plate, a reason typed or a position.
 */
function logCode1(step: string, id: string, data: Record<string, unknown> = {}): void {
  void logDiagAlways('code1', { step, alert: id.slice(0, 8), ...data });
}
const why = (e: unknown) => { const x = e as { status?: unknown; code?: unknown }; return { ...(typeof x?.status === 'number' ? { status: x.status } : {}), ...(typeof x?.code === 'string' ? { code: x.code } : {}) }; };
/** Sends tried for the current Code 1, and the alerts whose acknowledgement or alarm is recorded. */
let code1Attempts = { id: '', n: 0 };
const code1Logged = new Set<string>();
function logOnce(step: string, id: string): void {
  const key = `${step}:${id}`;
  if (code1Logged.has(key)) return;
  code1Logged.add(key);
  logCode1(step, id);
}

/** Code 1 (duress). Kept and retried until the host accepts it. */
export async function raiseCode1(args: { cause: string; hit?: HotHitPayload; officerNumber?: string }): Promise<void> {
  const raisedAt = Date.now();
  // The officer as known at the moment of the Code 1 (typed on the pop-up if Settings had none),
  // carried on every call about it so the host never falls back to "unknown".
  const officer = args.officerNumber?.trim() || args.hit?.officerNumber?.trim() || currentOfficer();
  // The Code 1 this one replaces may be open at the host (sent, or failed after a timeout the host
  // may have accepted): keep it, so that a cancel, a pending cancel included, still reaches it.
  const prev = state.code1;
  const earlier = [...(state.code1Earlier ?? []), ...(prev && prev.status !== 'unavailable' ? [{ id: prev.id, ...(prev.officerNumber ? { officerNumber: prev.officerNumber } : {}), ...(prev.cancelRequested ? { cancelRequested: prev.cancelRequested, cancelUnlocked: prev.cancelUnlocked === true } : {}), at: inFlight.has(prev.id) ? RAISING : prev.at }] : [])];
  set({ code1Earlier: earlier, code1: { id: uid(), cause: args.cause, ...(args.hit ? { hit: args.hit } : {}), ...(officer ? { officerNumber: officer } : {}), raisedAt, status: 'sending', at: raisedAt } });
  logCode1('pressed', state.code1!.id, { cause: args.cause, hasOfficer: !!officer, hasLocation: !!freshLocation(args.hit?.location ?? null) });
  geo.start();
  await sendCode1();
}

/** Raise requests still waiting for the host's answer (never two at once for one Code 1). */
const inFlight = new Set<string>();
/** An earlier Code 1's `at` while its raise is in flight: no live poll may drop it until it settles. */
const RAISING = Number.MAX_SAFE_INTEGER;

async function sendCode1(): Promise<void> {
  const c = state.code1;
  if (!c || c.status === 'sent' || inFlight.has(c.id)) return;
  if (c.cancelRequested) return reconcileCancel();
  const raise = host()?.raiseCode1;
  if (!raise) {
    if (c.status !== 'unavailable') logCode1('unavailable', c.id);
    return set({ code1: { ...c, status: 'unavailable', at: Date.now() } });
  }
  const attempt = code1Attempts.id === c.id ? code1Attempts.n + 1 : 1;
  code1Attempts = { id: c.id, n: attempt };
  inFlight.add(c.id);
  // The host's id is the one that counts: it may merge this Code 1 into one already raised for the
  // same hit (another tab answered first), and every later cancel and location goes to that id.
  let id = c.id;
  try {
    const out = await raise({ id: c.id, ...(c.hit ? { hit: c.hit } : {}), cause: c.cause, at: c.raisedAt, location: freshLocation(c.hit?.location ?? null), ...(c.officerNumber ? { officerNumber: c.officerNumber } : {}) });
    logCode1('sent', out?.id || c.id, { attempt, sinceMs: Date.now() - c.raisedAt, ...(out?.id && out.id !== c.id ? { raisedAs: c.id.slice(0, 8) } : {}) });
    if (state.code1?.id === c.id) {
      id = out?.id || c.id;
      set({ code1: { ...state.code1, id, status: 'sent', at: Date.now() } });
      // Ask dispatch at once: whether it is open decides if a second press is the same alert.
      void pollLive();
    } else settledEarlier(c.id, out?.id || c.id);
  } catch (e) {
    // Retried every 10 s: the first three failures, then one a minute.
    if (attempt <= 3 || attempt % 6 === 0) logCode1('failed', c.id, { attempt, sinceMs: Date.now() - c.raisedAt, ...why(e) });
    if (state.code1?.id === c.id) set({ code1: { ...state.code1, status: 'failed', at: Date.now(), error: (e as Error).message, unknownHandset: (e as { code?: string }).code === 'unknown_device' } });
    else settledEarlier(c.id, c.id);
  } finally {
    inFlight.delete(c.id);
  }
  if (state.code1Earlier?.some((x) => x.cancelRequested)) void reconcileEarlier();
  // Cancelled while the raise was in flight: the host may now hold it, so cancel it there.
  if (state.code1?.id === id && state.code1.cancelRequested) await reconcileCancel();
}

/**
 * The officer cancelled a Code 1 raised in error. When the raise was confirmed, cancel at the host.
 * When it was not (sending, or failed after a timeout the host may still have accepted), keep the
 * Code 1 with `cancelRequested`, stop raising it, and cancel at the host once no raise is in flight;
 * "not found" there means it never arrived. Without a host there is nothing to cancel remotely.
 */
export async function cancelCode1(reason: string, unlocked = false): Promise<void> {
  const c = state.code1;
  const because = reason || 'raised in error';
  if (c) logCode1('cancel_pressed', c.id, { sendStatus: c.status });
  // Every Code 1 this handset raised and the host may hold is cancelled with this one.
  const earlier = (state.code1Earlier ?? []).map((e) => (e.cancelRequested ? e : { ...e, cancelRequested: because, cancelUnlocked: unlocked }));
  if (!host()?.cancelCode1) return set({ code1: null, code1Earlier: [] });
  set({ code1Earlier: earlier });
  void reconcileEarlier();
  if (!c) return;
  if (c.status === 'unavailable') return set({ code1: null });
  set({ code1: { ...c, cancelRequested: because, cancelUnlocked: unlocked, cancelRefused: false } });
  await reconcileCancel();
}

/**
 * The officer pressed cancel (owner 1/1/2027, as in Duress Alarm): first the phone's own unlock, so that
 * someone else holding it cannot silence the alarm. A phone with no screen lock has none to ask
 * for, and its officer must never be stuck with an alarm: that counts as unlocked, as in Duress Alarm.
 * False: not unlocked, and the Code 1 goes on.
 */
export async function cancelCode1Unlocked(reason: string): Promise<boolean> {
  const asks = await deviceUnlockAvailable();
  if (asks && !(await confirmDeviceUnlock('Raised in error', 'Cancel Code 1'))) return false;
  await cancelCode1(reason, asks || (await deviceHasNoLock()));
  return true;
}

/** A raise that settled after another Code 1 replaced it: from now on a live poll can tell if it is open. */
function settledEarlier(sentId: string, hostId: string): void {
  const earlier = state.code1Earlier ?? [];
  if (!earlier.some((x) => x.id === sentId)) return;
  set({ code1Earlier: earlier.map((x) => (x.id === sentId ? { ...x, id: hostId, at: Date.now() } : x)) });
}

/** Cancels at the host the earlier Code 1s the officer cancelled; "not found" means it never arrived. */
const cancelling = new Set<string>();
async function reconcileEarlier(): Promise<void> {
  const cancel = host()?.cancelCode1;
  if (!cancel) return;
  for (const e of state.code1Earlier ?? []) {
    // Not while its raise is in flight: the host may not hold it yet ("not found" would drop it).
    if (!e.cancelRequested || cancelling.has(e.id) || inFlight.has(e.id)) continue;
    cancelling.add(e.id);
    try {
      await cancel(e.id, e.cancelRequested, e.officerNumber, e.cancelUnlocked === true);
    } catch (err) {
      if ((err as { code?: string }).code === 'unlock_required') {
        // Still open, and shown again with its cancel.
        set({ code1Earlier: (state.code1Earlier ?? []).map((x) => (x.id === e.id ? { ...x, cancelRequested: undefined, cancelUnlocked: undefined } : x)) });
        continue;
      }
      if ((err as { status?: number }).status !== 404) continue; // kept; retried with the 10 s loop
    } finally {
      cancelling.delete(e.id);
    }
    set({ code1Earlier: (state.code1Earlier ?? []).filter((x) => x.id !== e.id) });
  }
}

async function reconcileCancel(): Promise<void> {
  const c = state.code1;
  if (!c?.cancelRequested || inFlight.has(c.id)) return;
  const cancel = host()?.cancelCode1;
  if (!cancel) return set({ code1: null });
  try {
    await cancel(c.id, c.cancelRequested, c.officerNumber, c.cancelUnlocked === true);
  } catch (e) {
    if ((e as { code?: string }).code === 'unlock_required') {
      logCode1('cancel_refused', c.id);
      if (state.code1?.id === c.id) set({ code1: { ...state.code1, cancelRequested: undefined, cancelUnlocked: undefined, cancelRefused: true } });
      return;
    }
    if ((e as { status?: number }).status !== 404) {
      logOnce('cancel_failed', c.id);
      return; // keep it and retry with the 10 s loop
    }
  }
  logCode1('cancelled', c.id);
  if (state.code1?.id === c.id) set({ code1: null });
}

/** Open Code 1s about this officer that the handset did not raise (dispatch escalated a soft Code 1). */
export function escalatedCode1(): LiveAlert[] {
  const mine = new Set((state.code1Earlier ?? []).map((e) => e.id));
  return state.own.filter((a) => a.kind === 'code1' && OPEN.has(a.status) && a.id !== state.code1?.id && !mine.has(a.id));
}

/** Earlier Code 1s this handset raised and has not cancelled: shown as the officer's own, with a cancel. */
export function earlierCode1(now = Date.now()): { id: string; officerNumber?: string }[] {
  // With no live feed the host can never show it closed: kept (and cancellable) for an hour, then let go,
  // so that it does not hold the screen for good (review round 18).
  const live = !!host()?.liveAlerts;
  return (state.code1Earlier ?? []).filter((e) => !e.cancelRequested && (live || e.at === RAISING || now - e.at < EARLIER_UNCONFIRMED_MS));
}
const EARLIER_UNCONFIRMED_MS = 60 * 60_000;

async function shareCode1Location(): Promise<void> {
  const c = state.code1;
  if (c?.cancelRequested) void reconcileCancel();
  else if (c && (c.status === 'failed' || c.status === 'sending')) void sendCode1();
  if (state.code1Earlier?.some((e) => e.cancelRequested)) void reconcileEarlier();
  const earlierOpen = (state.code1Earlier ?? []).filter((e) => !e.cancelRequested).map((e) => e.id);
  const ids = [...new Set([...(c?.status === 'sent' && !c.cancelRequested ? [c.id] : []), ...earlierOpen, ...escalatedCode1().filter((a) => a.cause !== FROM_DURESS_ALARM).map((a) => a.id)])];
  if (!ids.length) return;
  geo.start();
  const loc = fixToLoc(geo.bestRecent(Date.now()));
  if (!loc) return;
  for (const id of ids) await host()?.code1Location?.(id, { ...loc, at: Date.now() }, id === c?.id ? c.officerNumber : undefined).catch(() => undefined);
}

const OPEN = new Set(['active', 'radio_requested', 'acknowledged']);

export function ringingBranchCode1(): LiveAlert | undefined {
  return state.branch.find((alert) => OPEN.has(alert.status) && !alert.received);
}

/** Native modal dialogs sit above the safety overlay and must yield to these alerts. */
export function safetyInterruptsModal(): boolean {
  return !!(state.pending || state.waiting.length || state.code1 || earlierCode1().length || ringingBranchCode1() || escalatedCode1().length);
}

let alarmTimer: ReturnType<typeof setInterval> | null = null;

// Polls overlap on slow connections (one every 5 s, no cancellation). Responses can complete out of
// order, so only a response newer than the last one applied may replace the feed: an older, empty
// snapshot must never clear a newer Code 1 or stop its alarm (main review P1, 11/12/2026).
let liveRequestSeq = 0;
let liveAppliedSeq = 0;

async function pollLive(): Promise<void> {
  const live = host()?.liveAlerts;
  if (!live) return;
  const seq = ++liveRequestSeq;
  const asked = Date.now();
  try {
    const out = await live();
    if (seq <= liveAppliedSeq) return; // superseded by a newer response already applied
    liveAppliedSeq = seq;
    const patch: Partial<SafetyState> = { own: out.own, branch: withPendingReceipts(out.branch_code1, seq), lastLiveAt: Date.now() };
    const mine = state.code1 && out.own.find((a) => a.id === state.code1!.id);
    if (mine?.acknowledgedBy) logOnce('acknowledged', mine.id);
    if (mine && !OPEN.has(mine.status)) {
      logCode1('closed', mine.id, { status: mine.status });
      patch.code1 = null;
    }
    const earlier = state.code1Earlier ?? [];
    const stillOpen = earlier.filter((e) => { const a = out.own.find((x) => x.id === e.id); return a ? OPEN.has(a.status) : asked <= e.at; });
    if (stillOpen.length !== earlier.length) patch.code1Earlier = stillOpen;
    set(patch, 'code1' in patch || 'code1Earlier' in patch);
    syncAlarm();
  } catch {
    /* offline: keep the last state */
  }
}

/** Branch Code 1 not yet received: repeat the alarm until the officer presses RECEIVED. */
function syncAlarm(): void {
  const ringing = ringingBranchCode1();
  if (ringing) logOnce('alarm_on', ringing.id);
  if (ringing && !alarmTimer) {
    feedback('alarm', { vibrate: true, sound: true });
    alarmTimer = setInterval(() => feedback('alarm', { vibrate: true, sound: true }), 2500);
  } else if (!ringing && alarmTimer) {
    clearInterval(alarmTimer);
    alarmTimer = null;
  }
}

/**
 * Review F6 (22/12/2026): receipts this handset has not yet got to dispatch. The officer's tap silences
 * the alarm at once and stays silenced; the receipt is sent again with each poll until the server
 * records it or the Code 1 closes, and the banner says it is not yet with dispatch meanwhile.
 */
const receiptsPending = new Set<string>();
const receiptsSending = new Set<string>();
/** Receipts dispatch has, with the last poll asked before that: its answer may not show them yet (review PW10). */
const receiptsSent = new Map<string, number>();

async function sendReceipt(id: string): Promise<void> {
  const send = host()?.receiveCode1;
  if (!send || receiptsSending.has(id)) return;
  receiptsSending.add(id);
  try {
    await send(id);
    logCode1('receipt_sent', id);
    receiptsPending.delete(id);
    receiptsSent.set(id, liveRequestSeq);
    set({ branch: state.branch.map((a) => (a.id === id ? { ...a, receiptPending: false } : a)) }, false);
  } catch {
    logOnce('receipt_failed', id);
    /* kept pending: sent again with the next poll */
  } finally {
    receiptsSending.delete(id);
  }
}

/** The server's branch Code 1s, with this handset's receipts still on their way kept silenced. */
function withPendingReceipts(branch: LiveAlert[], seq: number): LiveAlert[] {
  for (const [id, asked] of receiptsSent) if (seq > asked) receiptsSent.delete(id);
  for (const id of [...receiptsPending]) {
    const a = branch.find((x) => x.id === id);
    if (!a || !OPEN.has(a.status) || a.received) receiptsPending.delete(id);
  }
  return branch.map((a) => {
    if (receiptsSent.has(a.id)) return { ...a, received: true };
    if (!receiptsPending.has(a.id)) return a;
    void sendReceipt(a.id);
    return { ...a, received: true, receiptPending: true };
  });
}

export async function receiveCode1(id: string): Promise<void> {
  logCode1('received_pressed', id);
  receiptsPending.add(id);
  set({ branch: state.branch.map((a) => (a.id === id ? { ...a, received: true, receiptPending: true } : a)) }, false);
  syncAlarm();
  await sendReceipt(id);
}

export async function hotProfile(plate: string, entryId: string): Promise<HotProfile | null> {
  const get = host()?.hotProfile;
  if (!get) return null;
  try {
    return await get(plate, entryId);
  } catch {
    return null;
  }
}

/** Test hooks. */
export function retryCode1Now(): Promise<void> {
  return sendCode1();
}
export async function checkDeadline(now: number): Promise<void> {
  tick(now);
  await new Promise((r) => setTimeout(r, 0));
}
export async function flushDeliveries(now: number): Promise<void> {
  await deliver(now);
}
export function resetSafety(): void {
  state = { deliveries: [], pending: null, waiting: [], code1: null, code1Earlier: [], own: [], branch: [], sentHits: [] };
  resolvers.clear();
  code1Logged.clear();
  code1Attempts = { id: '', n: 0 };
  cancelling.clear();
  liveRequestSeq = 0;
  liveAppliedSeq = 0;
  receiptsPending.clear();
  receiptsSending.clear();
  receiptsSent.clear();
  if (alarmTimer) clearInterval(alarmTimer);
  alarmTimer = null;
}
export function pollLiveNow(): Promise<void> {
  return pollLive();
}
export function alarmRinging(): boolean {
  return alarmTimer !== null;
}
