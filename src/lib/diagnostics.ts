/**
 * Field diagnostics: an on-device event log for development field tests.
 *
 * Records camera, recognition, location and power measurements so a field test produces numbers
 * (read rate, OCR accuracy, fix accuracy and age, battery drain, thermal status) instead of
 * impressions. Kept in its own IndexedDB database so the evidence database schema is untouched.
 * Nothing leaves the device unless the officer exports the file from Settings.
 */
import { openDB, type IDBPDatabase } from 'idb';

export const MAX_EVENTS = 20_000;
const PRUNE_EVERY = 250;

export interface DiagEvent {
  id?: number;
  /** Epoch ms. */
  t: number;
  kind: string;
  [field: string]: unknown;
}

let enabled = false;
let writes = 0;
let dbPromise: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
  dbPromise ??= openDB('platewatch-diagnostics', 1, {
    upgrade(d) {
      d.createObjectStore('events', { keyPath: 'id', autoIncrement: true });
    },
  });
  return dbPromise;
}

export function configureDiagnostics(on: boolean): void {
  enabled = on;
  void pruneDiagnostics().catch(error => console.warn('[diagnostics]', error));
}

export function diagnosticsEnabled(): boolean {
  return enabled;
}

/** Record an event. Never throws: diagnostics must not break a capture. */
/**
 * Log an event at now, or at `at` when it happened earlier (8 Dec item 5: an expiry noticed late,
 * a background sample taken while the app was away); `loggedAt` then says when it was written.
 */
export async function logDiag(kind: string, data: Record<string, unknown> = {}, at?: number): Promise<void> {
  if (!enabled) return;
  try {
    const now = Date.now();
    await (await db()).add('events', at === undefined ? { ...data, t: now, kind } : { ...data, t: at, loggedAt: now, kind });
    if (++writes % PRUNE_EVERY === 0) await pruneDiagnostics();
  } catch (e) {
    console.warn('[diagnostics]', e);
  }
}

/**
 * Owner 12/12/2026: app update steps are always recorded, even with field diagnostics off, so a
 * stalled live update can be read from one export.
 */
export async function logDiagAlways(kind: string, data: Record<string, unknown> = {}): Promise<void> {
  try {
    await (await db()).add('events', { ...data, t: Date.now(), kind });
    if (++writes % PRUNE_EVERY === 0) await pruneDiagnostics();
  } catch (e) {
    console.warn('[diagnostics]', e);
  }
}

export async function countDiagnostics(): Promise<number> {
  return (await db()).count('events');
}

/** Delete the oldest events beyond `max`. */
export async function pruneDiagnostics(max = MAX_EVENTS): Promise<void> {
  const d = await db();
  const tx = d.transaction('events', 'readwrite');
  const excess = (await tx.store.count()) - max;
  if (excess <= 0) return;
  let cursor = await tx.store.openCursor();
  for (let i = 0; i < excess && cursor; i++) {
    await cursor.delete();
    cursor = await cursor.continue();
  }
  await tx.done;
}

export async function clearDiagnostics(): Promise<void> {
  await (await db()).clear('events');
}

export async function diagnosticsExport(appVersion: string, build?: { commit: string; branch: string; number: number | null }): Promise<Blob> {
  const events = (await (await db()).getAll('events')) as DiagEvent[];
  const body = {
    schema: 'platewatch-diagnostics',
    version: 1,
    appVersion,
    // Commit, branch and CI run of the build that wrote this export (versionCode on Android).
    ...(build ? { build } : {}),
    exportedAt: new Date().toISOString(),
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    events: events.map(({ id: _id, ...e }) => e),
  };
  return new Blob([JSON.stringify(body, null, 1)], { type: 'application/json' });
}

/** Field test 2026-12-04, item 9 (owner decision): a `sample` every 30 s while the camera is live. */
export const SAMPLE_INTERVAL_MS = 30_000;

/**
 * Rate gate for the periodic `sample`: `tick(now)` runs `fn` when at least `intervalMs` has passed
 * since the last run. The scan view ticks it from a timer and from every native patrol stats event,
 * so a sample is still written when the WebView's timers are throttled behind the native patrol
 * screen (the field log had a 505 s gap with a 60 s timer running).
 */
export function heartbeat(fn: () => unknown, intervalMs = SAMPLE_INTERVAL_MS) {
  let last = -Infinity;
  return {
    tick(now: number): boolean {
      if (now - last < intervalMs) return false;
      last = now;
      void fn();
      return true;
    },
  };
}

/** The counts of a patrol_stats window (PatrolStats in patrol.ts). */
export interface StatsCounts {
  seconds: number;
  frames?: number;
  reads?: number;
  dropped?: number;
  paced?: number;
  ocrDone?: number;
  framesPerMinute: number | null;
  readsPerMinute: number | null;
}

/**
 * Field test 2026-12-07 6.3: what is wrong with a patrol_stats window, if anything. Every frame is
 * a read, a drop or paced; completions are of reads started in the window; no rates under 5 s.
 * Logged with the window, so an export shows a native counting fault without a device.
 */
export function statsProblems(s: StatsCounts): string[] {
  const out: string[] = [];
  const { frames = 0, reads = 0, dropped = 0, paced = 0, ocrDone } = s;
  if (frames !== reads + dropped + paced) out.push(`frames ${frames} != reads ${reads} + dropped ${dropped} + paced ${paced}`);
  if (ocrDone !== undefined && ocrDone > reads) out.push(`ocrDone ${ocrDone} > reads ${reads}`);
  if (s.seconds < 5 && (s.framesPerMinute !== null || s.readsPerMinute !== null)) out.push('rate under 5 s');
  return out;
}
