/**
 * Field test 2026-12-07 item 4, review of the same: on the Android app a saved timing or sighting
 * reaches the native alarm at once (not at the next 15 s poll), and leaving the app hands it over too.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ schedules: [] as { id: string; at: number; repeat?: boolean }[][], events: [] as { id: string; kind: string; at: number }[] }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, isPluginAvailable: () => true },
  registerPlugin: () => ({
    schedule: async (o: { alarms: { id: string; at: number }[] }) => { native.schedules.push(o.alarms); },
    takeEvents: async () => ({ events: native.events.splice(0) }),
    status: async () => ({ exact: true, fullScreen: true }),
    openSettings: async () => undefined,
    addListener: async () => ({ remove: async () => undefined }),
  }),
}));

import { closeDb, putList, saveScan, setOutboxHook } from '../src/lib/db';
import { newObservation, timingLocation } from '../src/lib/engine';
import { clearDiagnostics, configureDiagnostics, diagnosticsExport } from '../src/lib/diagnostics';
import { alarmsChanged, alarmState, installSegmentAlarms, LEGACY_KEY, reloadSegmentAlarmsForTests, resetSegmentAlarmsForTests, runAlarms, sideReturns } from '../src/lib/segmentAlarmRuntime';
import { sweepTimings } from '../src/lib/timingLife';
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
/** The side's single native return (heads-ups are silent and never handed over). */
const marlRing = () => native.schedules.at(-1)?.[0]?.at;
/** Real time passes (the poll is faked and never runs) until the native ring is `want`. */
const ringBecomes = async (want: number) => {
  for (let i = 0; i < 100 && marlRing() !== want; i++) await new Promise((r) => setTimeout(r, 10));
  return marlRing();
};

/** A storage the runtime can keep its state in (the test environment has none). */
const store = new Map<string, string>();
const memoryStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
vi.stubGlobal('localStorage', memoryStorage);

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
    vi.stubGlobal("localStorage", memoryStorage);
    installSegmentAlarms(() => 15);
    await runAlarms(15);
    setOutboxHook(() => void alarmsChanged());
  });

  afterEach(() => {
    setOutboxHook(null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", memoryStorage);
  });

  it('a first sighting saved reaches the native ring before the next poll; a re-sighting leaves it (8 Dec)', async () => {
    expect(marlRing()).toBeUndefined();
    await putList(marl);
    const a = timing(marl, 'a', DAY(10));
    // The save alone (through the outbox hook, as main.ts wires it) hands the return over, once.
    await saveScan(scanOf(marl, a, DAY(10)), a);
    expect(await ringBecomes(DAY(11))).toBe(DAY(11));
    expect(native.schedules.at(-1)).toHaveLength(1);
    expect(native.schedules.at(-1)![0]!.repeat).toBe(false);
    // A re-sighting at 10:20 does not move the ring; a second first sighting at 10:20 does.
    const n = native.schedules.length;
    await saveScan(scanOf(marl, a, DAY(10, 20), 'resight'), { ...a, lastScanId: 'resight', scanCount: 2 });
    for (let i = 0; i < 100 && native.schedules.length === n; i++) await new Promise((r) => setTimeout(r, 10));
    expect(marlRing()).toBe(DAY(11));
    const b = { ...timing(marl, 'b', DAY(10, 20)), plate: 'XYZ789' };
    await saveScan({ ...scanOf(marl, b, DAY(10, 20)), plate: 'XYZ789' }, b);
    expect(await ringBecomes(DAY(11, 20))).toBe(DAY(11, 20));
    // The replan replaced the job: one return on the side, under a new revision.
    expect(native.schedules.at(-1)).toHaveLength(1);
  });

  it('a save while a pass is running gets a pass of its own', async () => {
    await putList(marl);
    const a = timing(marl, 'a', DAY(10));
    const first = runAlarms(15);
    await saveScan(scanOf(marl, a, DAY(10)), a);
    await first;
    await alarmsChanged();
    expect(marlRing()).toBe(DAY(11));
  });

  it('leaving the app hands the latest rings to the native alarm', async () => {
    setOutboxHook(null);
    await putList(marl);
    const a = timing(marl, 'a', DAY(10));
    await saveScan(scanOf(marl, a, DAY(10)), a);
    expect(marlRing()).toBeUndefined();
    vi.stubGlobal('document', { hidden: true, addEventListener: () => undefined });
    onVisibility?.();
    expect(await ringBecomes(DAY(11))).toBe(DAY(11));
  });

  it('native callbacks: a stale revision is ignored and logged; fired keeps target, native and collection times apart', async () => {
    configureDiagnostics(true);
    await clearDiagnostics();
    await putList(marl);
    const a = timing(marl, 'a', DAY(10));
    await saveScan(scanOf(marl, a, DAY(10)), a);
    await runAlarms(15, DAY(10, 6));
    const key = sideReturns()[0]!.key;
    native.events.push({ id: 'old-pass@old@1#2', kind: 'fired', at: DAY(10, 50) }, { id: key, kind: 'fired', at: DAY(11) + 3_000 });
    await runAlarms(15, DAY(11, 14));
    expect(alarmState(DAY(11, 14)).head?.key).toBe(key);
    // Delivered: the native job is left on screen until its end, with nothing more to ring.
    expect(native.schedules.at(-1)![0]!.at).toBe(DAY(11, 30));
    await new Promise((r) => setTimeout(r, 20));
    const ev = (JSON.parse(await (await diagnosticsExport('t')).text()).events as { kind: string; target?: number; at?: number; collectedAt?: number }[]);
    expect(ev.find((e) => e.kind === 'alarm_stale_callback')).toBeTruthy();
    expect(ev.find((e) => e.kind === 'alarm_fired')).toMatchObject({ target: DAY(11), at: DAY(11) + 3_000, collectedAt: DAY(11, 14) });
  });

  it('rejects a queued confirmation for an anchor voided while offline', async () => {
    setOutboxHook(null);
    await putList(marl);
    const a = timing(marl, 'a', DAY(10));
    const b = timing(marl, 'b', DAY(10, 2));
    await saveScan(scanOf(marl, a, a.startedAt), a);
    await saveScan(scanOf(marl, b, b.startedAt), b);
    await runAlarms(15, DAY(10, 5));
    const key = sideReturns()[0]!.key;
    await saveScan(scanOf(marl, b, b.startedAt), { ...b, status: 'reset' });
    native.events.push({ id: key, kind: 'confirm', at: DAY(11, 2) });
    await runAlarms(15, DAY(11, 3));
    expect(sideReturns().map(e => e.anchorId)).toEqual(['a']);
  });

  it('freezes the delivered pass before later mark-ups on delayed collection', async () => {
    setOutboxHook(null);
    await putList(marl);
    const a = timing(marl, 'a', DAY(10));
    const b = timing(marl, 'b', DAY(11, 2));
    await saveScan(scanOf(marl, a, a.startedAt), a);
    await runAlarms(15, DAY(10, 5));
    const key = sideReturns()[0]!.key;
    native.events.push({ id: key, kind: 'fired', at: DAY(11) });
    await saveScan(scanOf(marl, b, b.startedAt), b);
    await runAlarms(15, DAY(11, 3));
    expect(sideReturns().map(e => [e.anchorId, e.status])).toEqual([['a', 'ringing'], ['b', 'scheduled']]);
  });

  /** An 11:00 return whose anchor's restriction ends at 12:00, shared with an earlier car due at 13:00. */
  const sharedReturn = async () => {
    setOutboxHook(null);
    await putList(marl);
    const early = { ...timing(marl, 'early', DAY(9, 50)), allowanceEndsAt: DAY(13) };
    const anchor = { ...timing(marl, 'anchor', DAY(10)), windowEndsAt: DAY(12) };
    await saveScan(scanOf(marl, early, early.startedAt), early);
    await saveScan(scanOf(marl, anchor, anchor.startedAt), anchor);
    await runAlarms(15, DAY(10, 5));
    expect(sideReturns()).toMatchObject([{ anchorId: 'anchor', expiresAt: DAY(11) }]);
    return { key: sideReturns()[0]!.key, anchor };
  };

  it.each([['before', false], ['after', true]])('keeps a confirmation collected after the restriction ended, %s the sweep', async (_when, swept) => {
    const { key } = await sharedReturn();
    if (swept) expect((await sweepTimings(DAY(12, 1))).map((o) => o.id)).toEqual(['anchor']);
    native.events.push({ id: key, kind: 'fired', at: DAY(11) }, { id: key, kind: 'confirm', at: DAY(11, 2) });
    await runAlarms(15, DAY(12, 6));
    expect(sideReturns()).toEqual([]);
    expect(native.schedules.at(-1)).toEqual([]);
  });

  it('keeps an unanswered return whose native end was reported late', async () => {
    const { key } = await sharedReturn();
    await sweepTimings(DAY(12, 1));
    native.events.push({ id: key, kind: 'fired', at: DAY(11) }, { id: key, kind: 'missed', at: DAY(12, 5) });
    await runAlarms(15, DAY(12, 6));
    expect(sideReturns()).toEqual([]);
  });

  it('still rejects a confirmation for an anchor voided before a late collection', async () => {
    const { key, anchor } = await sharedReturn();
    await saveScan(scanOf(marl, anchor, anchor.startedAt), { ...anchor, status: 'reset', closedAt: DAY(11, 30) });
    native.events.push({ id: key, kind: 'confirm', at: DAY(11, 2) });
    await runAlarms(15, DAY(12, 6));
    expect(sideReturns().map((e) => e.anchorId)).toEqual(['early']);
  });

  it('a restart (process recreated) keeps passes and returns: no second delivery', async () => {
    await putList(marl);
    const a = timing(marl, 'a', DAY(10));
    await saveScan(scanOf(marl, a, DAY(10)), a);
    await runAlarms(15, DAY(10, 6));
    const key = sideReturns()[0]!.key;
    native.events.push({ id: key, kind: 'confirm', at: DAY(11, 1) });
    await runAlarms(15, DAY(11, 2));
    reloadSegmentAlarmsForTests();
    await runAlarms(15, DAY(11, 3));
    expect(sideReturns()).toEqual([]);
    expect(native.schedules.at(-1)).toEqual([]);
  });
});

describe('workplan package 5: upgrade from the per-list alarm', () => {
  beforeEach(async () => {
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
    resetSegmentAlarmsForTests();
    native.schedules.length = 0;
    configureDiagnostics(true);
    await clearDiagnostics();
  });

  const legacy = {
    marl: { key: 'marl', listId: 'marl', stage: 1, expiresAt: DAY(11), status: 'confirmed', nextRingAt: null },
    'marl#2': { key: 'marl#2', listId: 'marl', stage: 2, expiresAt: DAY(11), status: 'confirmed', nextRingAt: null },
    'gone#2': { key: 'gone#2', listId: 'gone', stage: 2, expiresAt: DAY(12), status: 'snoozed', nextRingAt: DAY(12, 5) },
  };

  for (const interruptedAt of ['none', 'snapshot', 'outcomes'] as const) {
    it(`carries an answered return over; quarantines one it cannot map (interrupted after: ${interruptedAt})`, async () => {
      store.set(LEGACY_KEY, JSON.stringify(legacy));
      if (interruptedAt !== 'none') {
        store.set('platewatch.segmentAlarms.v2.snapshot', JSON.stringify(legacy));
        store.set('platewatch.segmentAlarms.migration', JSON.stringify(interruptedAt === 'snapshot'
          ? { step: 'snapshot' }
          : { step: 'outcomes', outcomes: [{ listId: 'marl', expiresAt: DAY(11), status: 'confirmed', nextRingAt: null }, { listId: 'gone', expiresAt: DAY(12), status: 'snoozed', nextRingAt: DAY(12, 5) }] }));
      }
      reloadSegmentAlarmsForTests();
      await putList(marl);
      const a = timing(marl, 'a', DAY(10));
      await saveScan(scanOf(marl, a, DAY(10)), a);
      await runAlarms(15, DAY(10, 30));
      // The confirmed v2 return does not ring again; the old list jobs are replaced by the new (empty) set.
      expect(sideReturns()).toEqual([]);
      expect(native.schedules.at(-1)).toEqual([]);
      expect(JSON.parse(store.get('platewatch.segmentAlarms.migration')!)).toMatchObject({ step: 'done', quarantined: 1 });
      // Resuming again does nothing more.
      await runAlarms(15, DAY(10, 31));
      await new Promise((r) => setTimeout(r, 20));
      const ev = (JSON.parse(await (await diagnosticsExport('t')).text()).events as { kind: string; carried?: number; quarantined?: number }[]);
      expect(ev.filter((e) => e.kind === 'alarm_migration')).toEqual([expect.objectContaining({ carried: 1, quarantined: 1 })]);
      // Rollback: the old key still holds the confirmed entries (a reverted app replays nothing).
      expect(JSON.parse(store.get(LEGACY_KEY)!)['marl#2'].status).toBe('confirmed');
    });
  }

  it('no v2 state: nothing to migrate', async () => {
    reloadSegmentAlarmsForTests();
    await runAlarms(15, DAY(10));
    expect(JSON.parse(store.get('platewatch.segmentAlarms.migration')!)).toEqual({ step: 'done' });
  });
});
