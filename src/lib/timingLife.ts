/**
 * Field test 2026-12-07 item 1.3 (owner): a timing stays open until (a) the officer confirms the
 * plate was seen elsewhere (1.2) or (b) the end of the restriction period it started in, or
 * midnight of the day it started if that comes first (owner decision 11/12/2026) (`windowEndsAt`). Once its allowance has passed (`allowanceEndsAt`) the first sighting shows
 * EXPIRED; the timing is still open, so a rescan on the same segment is an overstay.
 *
 * The display state is derived when a screen renders, never stored; timings are closed at
 * `windowEndsAt` by a sweep on app start, on resume and on a timer, whichever view is open.
 */
import { expireObservations, getAllActiveObservations } from './db';
import { logDiag } from './diagnostics';
import type { Observation, ScanRecord } from './types';

export type TimingDisplay = 'running' | 'expired' | 'closed';

/** How a timing reads at `now`: running, EXPIRED (allowance or period over) or closed. */
export function timingDisplay(o: Pick<Observation, 'status' | 'allowanceEndsAt' | 'windowEndsAt' | 'paymentOnly'>, now: number): TimingDisplay {
  if (o.status === 'expired') return 'expired';
  if (o.status !== 'active') return 'closed';
  if (now >= o.windowEndsAt) return 'expired';
  return !o.paymentOnly && now >= o.allowanceEndsAt ? 'expired' : 'running';
}

/**
 * A first sighting or a within-allowance re-sighting whose timing has expired shows EXPIRED in
 * place of its outcome (history, list detail, record).
 */
export function sightingExpired(scan: Pick<ScanRecord, 'outcome' | 'observationId'>, observations: readonly Observation[] | Observation | undefined, now: number): boolean {
  if (scan.outcome !== 'recorded' && scan.outcome !== 'within_allowance') return false;
  const o = Array.isArray(observations) ? observations.find((x) => x.id === scan.observationId) : (observations as Observation | undefined);
  return !!o && o.id === scan.observationId && timingDisplay(o, now) === 'expired';
}

/** Allowance passed (EXPIRED shown) — logged once per timing per app session. */
const loggedExpired = new Set<string>();

/**
 * Close the timings whose restriction period has ended (status expired, closed at `windowEndsAt`)
 * and log the timings whose allowance has passed. Returns the timings closed.
 */
export async function sweepTimings(now = Date.now()): Promise<Observation[]> {
  const active = await getAllActiveObservations();
  const ended = active.filter((o) => o.windowEndsAt <= now);
  for (const o of active) {
    const revision = `${o.id}@${o.allowanceEndsAt}`;
    if (loggedExpired.has(revision) || o.paymentOnly || now < o.allowanceEndsAt) continue;
    loggedExpired.add(revision);
    // 8 Dec item 5: at the true expiry time, however late the sweep noticed it (`loggedAt`).
    void logDiag('timing_expired', { revision, startedAt: o.startedAt, concession: o.concession?.kind, baseLimitMinutes: o.concession?.baseLimitMinutes, observationId: o.id, plate: o.plate, listId: o.listId, allowanceEndsAt: o.allowanceEndsAt, windowEndsAt: o.windowEndsAt }, o.allowanceEndsAt);
  }
  // Each closes at the end of its own period, not at the moment the sweep ran. Two sweeps can
  // overlap (resume and the interval): only the one that closed a timing logs and returns it
  // (field diagnostics 09/12/2026: every window_ended close was logged twice, 3 ms apart).
  const closed: Observation[] = [];
  for (const o of ended) if ((await expireObservations([o.id], o.windowEndsAt)).length) closed.push(o);
  for (const o of closed) void logDiag('timing_close', { reason: 'window_ended', observationId: o.id, plate: o.plate, listId: o.listId, windowEndsAt: o.windowEndsAt });
  return closed;
}

/**
 * The timings to judge a capture against, as they stood at its shutter time (PR #21 review): a
 * patrol capture reviewed after the sweep closed a timing at `windowEndsAt` was still taken while
 * it ran, so it must still find it (an overstay, not a new first sighting). Such a timing is given
 * back as running for the decision only; `stored` holds its closed state, to keep when it is saved.
 * Dismissed timings are included as before (a dismissed alert exempts for the rest of its period).
 */
export function timingsAtShutter(all: readonly Observation[], at: number): { observations: Observation[]; stored: Map<string, Pick<Observation, 'status' | 'closedAt'>> } {
  const stored = new Map<string, Pick<Observation, 'status' | 'closedAt'>>();
  const observations: Observation[] = [];
  for (const o of all) {
    if (o.status === 'active' || o.status === 'dismissed') observations.push(o);
    else if (o.status === 'expired' && o.closedAt !== null && o.closedAt > at && o.startedAt <= at) {
      stored.set(o.id, { status: o.status, closedAt: o.closedAt });
      observations.push({ ...o, status: 'active', closedAt: null });
    }
  }
  return { observations, stored };
}

let installed = false;

/** Sweep now, when the app comes back to the foreground, and every minute. */
export function installTimingSweep(onChange: () => void, intervalMs = 60_000): void {
  if (installed) return;
  installed = true;
  const run = () => void sweepTimings().then((closed) => { if (closed.length) onChange(); }).catch(() => undefined);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
  window.addEventListener('focus', run);
  setInterval(run, intervalMs);
  run();
}

/** Tests only. */
export function resetTimingSweepForTests(): void {
  loggedExpired.clear();
}
