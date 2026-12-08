/**
 * Field test 2026-12-08 item 5: while any timing is open, a background `sample` every 5 minutes
 * (battery, screen on/off, GPS active, camera active, wake locks held), to see what drains the
 * battery while the officer waits out an allowance. On the Android app the native alarm takes them
 * with the app in the background or closed (BackgroundSamples.java) and they are logged here at
 * their own time; in the browser the app takes them itself while it runs.
 */
import { cameraUse } from './camera';
import { getAllActiveObservations } from './db';
import { diagnosticsEnabled, logDiag } from './diagnostics';
import { geo } from './geo';
import { hasNativeAlarm, nativeSamples, type NativeSample } from './segmentAlarmRuntime';
import type { Observation } from './types';

export const SAMPLE_MS = 5 * 60_000;

/** Sample until the last open timing ends (its restriction period); 0 when none is open. */
export function samplingUntil(active: readonly Pick<Observation, 'status' | 'windowEndsAt'>[], now: number): number {
  const ends = active.filter((o) => o.status === 'active' && o.windowEndsAt > now).map((o) => o.windowEndsAt);
  return ends.length ? Math.max(...ends) : 0;
}

/** A browser sample is due: a timing is open and 5 minutes have passed since the last one. */
export function sampleDue(lastAt: number | null, until: number, now: number): boolean {
  return until > now && (lastAt === null || now - lastAt >= SAMPLE_MS);
}

/** The `sample` event for a native background sample (logged at `at`). */
export function nativeSampleEvent(s: NativeSample): { data: Record<string, unknown>; at: number } {
  const { at, ...rest } = s;
  return { data: { surface: 'background', ...rest }, at };
}

let lastAt: number | null = null;

async function browserSample(now: number): Promise<void> {
  const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean }> };
  const b = await nav.getBattery?.().catch(() => undefined);
  const cam = cameraUse();
  await logDiag('sample', {
    surface: 'background',
    ...(b ? { battery: Math.round(b.level * 100), charging: b.charging } : {}),
    screenOn: typeof document !== 'undefined' && document.visibilityState === 'visible',
    gps: geo.watching,
    camera: cam.active,
    wakeLocks: cam.screenWakeLock ? ['camera_screen'] : [],
  }, now);
}

/** One pass: hand the native sampler its end time and log what it took, or sample in the browser. */
export async function runBackgroundSamples(now = Date.now()): Promise<void> {
  // Diagnostics off: nothing would be logged, so the alarm is not woken either.
  const until = diagnosticsEnabled() ? samplingUntil(await getAllActiveObservations(), now) : 0;
  if (hasNativeAlarm()) {
    const cam = cameraUse();
    await nativeSamples.sampling({ until, gps: geo.watching, camera: cam.active, screenWakeLock: cam.screenWakeLock });
    for (const s of await nativeSamples.take()) {
      const e = nativeSampleEvent(s);
      await logDiag('sample', e.data, e.at);
    }
    return;
  }
  if (!sampleDue(lastAt, until, now)) return;
  lastAt = now;
  await browserSample(now);
}

let installed = false;

/** Every minute and on resume (where the native samples taken while away are logged). */
export function installBackgroundSamples(): void {
  if (installed) return;
  installed = true;
  const run = () => void runBackgroundSamples().catch(() => undefined);
  document.addEventListener('visibilitychange', run);
  setInterval(run, 60_000);
  run();
}

/** Tests only. */
export function resetBackgroundSamplesForTests(): void {
  lastAt = null;
  installed = false;
}
