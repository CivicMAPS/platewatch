/**
 * Field test 2026-12-07 item 4, review of the same: on the Android app a saved timing or sighting
 * reaches the native alarm at once (not at the next 15 s poll), and leaving the app hands it over too.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ schedules: [] as { id: string; at: number }[][] }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, isPluginAvailable: () => true },
  registerPlugin: () => ({
    schedule: async (o: { alarms: { id: string; at: number }[] }) => { native.schedules.push(o.alarms); },
    takeEvents: async () => ({ events: [] }),
    status: async () => ({ exact: true, fullScreen: true }),
    openSettings: async () => undefined,
    addListener: async () => ({ remove: async () => undefined }),
  }),
}));

import { closeDb, putList, saveScan, setOutboxHook } from '../src/lib/db';
import { newObservation, timingLocation } from '../src/lib/engine';
import { alarmsChanged, installSegmentAlarms, resetSegmentAlarmsForTests, runAlarms } from '../src/lib/segmentAlarmRuntime';
import type { Observation, ScanRecord, TimedList } from '../src/lib/types';
import { at, r2P, timed } from './fixtures';

const DAY = (h: number, m = 0) => at(2026, 12, 7, h, m);
const r1P = r2P({ id: 'r-1p', code: '1P', limitMinutes: 60, days: [0, 1, 2, 3, 4, 5, 6], startTime: '08:00', endTime: '18:00' });
const marl = timed({ id: 'marl', name: 'w-MARLBOROUGH-woodstock-dead_end', restrictions: [r1P],
  segment: { street: 'Marlborough Street', fromStreet: 'Woodstock Street', toStreet: 'Dead end', side: 'west', suburb: '' } });
const timing = (l: TimedList, id: string, t: number): Observation =>
  newObservation({ id, list: l, plate: 'ABC123', scanId: `s-${id}`, at: t, instance: { restriction: l.restrictions[0]!, start: DAY(8), end: DAY(18) } });
const scanOf = (l: TimedList, o: Observation, t: number, id = o.firstScanId): ScanRecord => ({
  id, listId: l.id, observationId: o.id, plate: o.plate, key: o.key, ocrText: '', ocrConfidence: null, corrected: false, outcome: id === o.firstScanId ? 'recorded' : 'within_allowance',
  meta: { capturedAt: t, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test', timingLocation: timingLocation(l) },
  image: new Blob(['x']), thumb: new Blob(['x']), sha256: 'x', createdAt: t,
});
const marlRing = () => native.schedules.at(-1)?.find((a) => a.id === 'marl')?.at;
/** Real time passes (the poll is faked and never runs) until the native ring is `want`. */
const ringBecomes = async (want: number) => {
  for (let i = 0; i < 100 && marlRing() !== want; i++) await new Promise((r) => setTimeout(r, 10));
  return marlRing();
};

describe('field test 2026-12-07 4: the native alarm learns of a save at once', () => {
  let onVisibility: (() => void) | undefined;

  beforeEach(async () => {
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
    resetSegmentAlarmsForTests();
    native.schedules.length = 0;
    // Only the clock and the 15 s poll are faked: the poll never runs, so only a save or leaving
    // the app can hand the rings over.
    vi.useFakeTimers({ toFake: ['Date', 'setInterval'] });
    vi.setSystemTime(DAY(10, 5));
    vi.stubGlobal('document', { hidden: false, addEventListener: (type: string, fn: () => void) => { if (type === 'visibilitychange') onVisibility = fn; } });
    vi.stubGlobal('window', { addEventListener: () => undefined });
    installSegmentAlarms(() => 15);
    await runAlarms(15);
    setOutboxHook(() => void alarmsChanged());
  });

  afterEach(() => {
    setOutboxHook(null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('a first sighting saved reaches the native ring before the next poll; a re-sighting leaves it (8 Dec)', async () => {
    expect(marlRing()).toBeUndefined();
    await putList(marl);
    const a = timing(marl, 'a', DAY(10));
    // The save alone (through the outbox hook, as main.ts wires it) hands the ring over.
    await saveScan(scanOf(marl, a, DAY(10)), a);
    expect(await ringBecomes(DAY(10, 45))).toBe(DAY(10, 45));
    expect(native.schedules.at(-1)?.find((x) => x.id === 'marl#2')?.at).toBe(DAY(11));
    // A re-sighting at 10:20 does not move the ring; a second first sighting at 10:20 does.
    const n = native.schedules.length;
    await saveScan(scanOf(marl, a, DAY(10, 20), 'resight'), { ...a, lastScanId: 'resight', scanCount: 2 });
    for (let i = 0; i < 100 && native.schedules.length === n; i++) await new Promise((r) => setTimeout(r, 10));
    expect(marlRing()).toBe(DAY(10, 45));
    const b = { ...timing(marl, 'b', DAY(10, 20)), plate: 'XYZ789' };
    await saveScan({ ...scanOf(marl, b, DAY(10, 20)), plate: 'XYZ789' }, b);
    expect(await ringBecomes(DAY(11, 5))).toBe(DAY(11, 5));
  });

  it('a save while a pass is running gets a pass of its own', async () => {
    await putList(marl);
    const a = timing(marl, 'a', DAY(10));
    const first = runAlarms(15);
    await saveScan(scanOf(marl, a, DAY(10)), a);
    await first;
    await alarmsChanged();
    expect(marlRing()).toBe(DAY(10, 45));
  });

  it('leaving the app hands the latest rings to the native alarm', async () => {
    setOutboxHook(null);
    await putList(marl);
    const a = timing(marl, 'a', DAY(10));
    await saveScan(scanOf(marl, a, DAY(10)), a);
    expect(marlRing()).toBeUndefined();
    vi.stubGlobal('document', { hidden: true, addEventListener: () => undefined });
    onVisibility?.();
    expect(await ringBecomes(DAY(10, 45))).toBe(DAY(10, 45));
  });
});
