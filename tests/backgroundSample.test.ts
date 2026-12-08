/** Field test 2026-12-08 item 5: a background sample every 5 min while any timing is open. */
import { beforeEach, describe, expect, it } from 'vitest';
import { nativeSampleEvent, resetBackgroundSamplesForTests, runBackgroundSamples, sampleDue, SAMPLE_MS, samplingUntil } from '../src/lib/backgroundSample';
import { closeDb, saveScan } from '../src/lib/db';
import { clearDiagnostics, configureDiagnostics, diagnosticsExport } from '../src/lib/diagnostics';
import { newObservation, timingLocation } from '../src/lib/engine';
import type { ScanRecord } from '../src/lib/types';
import { at, r2P, timed } from './fixtures';

const MIN = 60_000;
const FIRST = at(2026, 12, 8, 9, 0);
const list = timed({ id: 'seg', restrictions: [r2P({ days: [0, 1, 2, 3, 4, 5, 6] })] });
const instance = { restriction: list.restrictions[0]!, start: at(2026, 12, 8, 8), end: at(2026, 12, 8, 18) };
const timing = newObservation({ id: 't1', list, plate: '1PJ5OD', scanId: 's1', at: FIRST, instance });
const scan: ScanRecord = {
  id: 's1', listId: list.id, observationId: 't1', plate: '1PJ5OD', key: '1PJ5OD', ocrText: '', ocrConfidence: 90, corrected: false, outcome: 'recorded',
  meta: { capturedAt: FIRST, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test', timingLocation: timingLocation(list) },
  image: new Blob(['x']), thumb: new Blob(['x']), sha256: 'x', createdAt: FIRST,
};

const samples = async () =>
  (JSON.parse(await (await diagnosticsExport('test')).text()).events as { kind: string; t: number; surface?: string }[]).filter((e) => e.kind === 'sample');

beforeEach(async () => {
  await closeDb();
  await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
  resetBackgroundSamplesForTests();
  configureDiagnostics(true);
  await clearDiagnostics();
});

describe('8 Dec item 5: background samples', () => {
  it('sample until the last open timing ends; none when none is open', () => {
    const now = at(2026, 12, 8, 10);
    expect(samplingUntil([{ status: 'active', windowEndsAt: now + 10 * MIN }, { status: 'active', windowEndsAt: now + 90 * MIN }], now)).toBe(now + 90 * MIN);
    expect(samplingUntil([{ status: 'reset', windowEndsAt: now + 90 * MIN }, { status: 'active', windowEndsAt: now - 1 }], now)).toBe(0);
    expect(samplingUntil([], now)).toBe(0);
    expect(sampleDue(null, now + MIN, now)).toBe(true);
    expect(sampleDue(now - SAMPLE_MS + 1, now + MIN, now)).toBe(false);
    expect(sampleDue(now - SAMPLE_MS, now + MIN, now)).toBe(true);
    expect(sampleDue(null, 0, now)).toBe(false);
  });

  it('a 30-minute idle period with a timing open has a sample every 5 minutes, at its own time', async () => {
    await saveScan(scan, timing);
    const t0 = at(2026, 12, 8, 10);
    // The pass runs every minute (and on resume): 31 passes over the 30 minutes.
    for (let m = 0; m <= 30; m++) await runBackgroundSamples(t0 + m * MIN);
    const got = await samples();
    expect(got.map((e) => (e.t - t0) / MIN)).toEqual([0, 5, 10, 15, 20, 25, 30]);
    expect(got.every((e) => e.surface === 'background')).toBe(true);
    expect(got[0]).toMatchObject({ gps: false, camera: false, wakeLocks: [] });
  });

  it('no timing open: no samples', async () => {
    for (let m = 0; m <= 10; m++) await runBackgroundSamples(at(2026, 12, 8, 10) + m * MIN);
    expect(await samples()).toEqual([]);
  });

  it('a native sample is logged at the time it was taken', () => {
    const s = { at: 123, battery: 61, charging: false, screenOn: false, idle: true, gps: true, gpsProvider: true, camera: false, wakeLocks: ['alarm_screen'] };
    expect(nativeSampleEvent(s)).toEqual({ at: 123, data: { surface: 'background', battery: 61, charging: false, screenOn: false, idle: true, gps: true, gpsProvider: true, camera: false, wakeLocks: ['alarm_screen'] } });
  });
});
