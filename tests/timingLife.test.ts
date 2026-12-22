/** Field test 2026-12-07 item 1.3: timing lifetime, EXPIRED display and the background sweep. */
import { beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getObservations, saveScan } from '../src/lib/db';
import { clearDiagnostics, configureDiagnostics, diagnosticsExport } from '../src/lib/diagnostics';
import { evaluate, newObservation, timingLocation } from '../src/lib/engine';
import { resetTimingSweepForTests, sightingExpired, sweepTimings, timingDisplay, timingsAtShutter } from '../src/lib/timingLife';
import type { ScanRecord } from '../src/lib/types';
import { at, r2P, timed } from './fixtures';

const FIRST = at(2026, 12, 7, 9, 28, 37);
const list = timed({ id: 'marlborough', restrictions: [r2P({ days: [0, 1, 2, 3, 4, 5, 6] })] });
const instance = { restriction: list.restrictions[0]!, start: at(2026, 12, 7, 8), end: at(2026, 12, 7, 18) };
const timing = newObservation({ id: 't1', list, plate: '839QI6', scanId: 's1', at: FIRST, instance });
const scan: ScanRecord = {
  id: 's1', listId: list.id, observationId: 't1', plate: '839QI6', key: '839QI6', ocrText: '', ocrConfidence: 90, corrected: false, outcome: 'recorded',
  meta: { capturedAt: FIRST, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test', timingLocation: timingLocation(list) },
  image: new Blob(['x']), thumb: new Blob(['x']), sha256: 'x', createdAt: FIRST,
};

beforeEach(async () => {
  await closeDb();
  await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
  resetTimingSweepForTests();
  configureDiagnostics(true);
  await clearDiagnostics();
});

describe('field test 2026-12-07 1.3: timing lifetime', () => {
  it('2P from 09:28:37: at 11:29 the first sighting shows EXPIRED and the timing is still active', async () => {
    await saveScan(scan, timing);
    const now = at(2026, 12, 7, 11, 29);
    expect(timingDisplay(timing, at(2026, 12, 7, 11, 28))).toBe('running');
    expect(timingDisplay(timing, now)).toBe('expired');
    expect(sightingExpired(scan, [timing], now)).toBe(true);
    expect(sightingExpired(scan, [timing], at(2026, 12, 7, 11, 0))).toBe(false);
    // An overstay record keeps its own outcome.
    expect(sightingExpired({ ...scan, outcome: 'overstay' }, [timing], now)).toBe(false);
    expect(await sweepTimings(now)).toEqual([]);
    expect(await getObservations(list.id)).toMatchObject([{ id: 't1', status: 'active' }]);
  });

  it('at windowEndsAt the sweep closes it as expired, without any view being opened', async () => {
    await saveScan(scan, timing);
    expect(await sweepTimings(instance.end - 1)).toEqual([]);
    const closed = await sweepTimings(instance.end + 30_000);
    expect(closed.map((o) => o.id)).toEqual(['t1']);
    expect(await getObservations(list.id)).toMatchObject([{ id: 't1', status: 'expired', closedAt: instance.end }]);
    expect(sightingExpired(scan, (await getObservations(list.id)), instance.end + 60_000)).toBe(true);
    await new Promise((r) => setTimeout(r, 10));
    const events = JSON.parse(await (await diagnosticsExport('test')).text()).events as { kind: string; reason?: string; listId?: string }[];
    expect(events.filter((e) => e.kind === 'timing_expired')).toHaveLength(1);
    expect(events.filter((e) => e.kind === 'timing_close')).toMatchObject([{ reason: 'window_ended', listId: list.id }]);
  });

  it('two overlapping sweeps close and log a timing once (field diagnostics 09/12/2026)', async () => {
    await saveScan(scan, timing);
    const after = instance.end + 30_000;
    const [a, b] = await Promise.all([sweepTimings(after), sweepTimings(after)]);
    expect([...a, ...b].map((o) => o.id)).toEqual(['t1']);
    await new Promise((r) => setTimeout(r, 10));
    const events = JSON.parse(await (await diagnosticsExport('test')).text()).events as { kind: string }[];
    expect(events.filter((e) => e.kind === 'timing_close')).toHaveLength(1);
  });

  it('8 Dec item 5: an expiry noticed late is logged at the true expiry time, with when it was logged', async () => {
    await saveScan(scan, timing);
    const late = timing.allowanceEndsAt + 47 * 60_000; // the app was away: the sweep runs 47 min late
    await sweepTimings(late);
    await new Promise((r) => setTimeout(r, 10));
    const events = JSON.parse(await (await diagnosticsExport('test')).text()).events as { kind: string; t: number; loggedAt?: number }[];
    const expired = events.filter((e) => e.kind === 'timing_expired');
    expect(expired).toHaveLength(1);
    expect(expired[0]!.t).toBe(timing.allowanceEndsAt);
    expect(expired[0]!.loggedAt).toBeGreaterThan(timing.allowanceEndsAt);
  });

  it('a payment-only timing is not EXPIRED by an allowance; a closed timing is closed', () => {
    expect(timingDisplay({ ...timing, paymentOnly: true }, at(2026, 12, 7, 12))).toBe('running');
    expect(timingDisplay({ ...timing, status: 'reset' }, at(2026, 12, 7, 12))).toBe('closed');
  });
});

describe('PR #21 review: a capture reviewed after the sweep is judged at its shutter time', () => {
  it('a 17:55 rescan reviewed at 18:05, after the sweep closed the timing at 18:00, is still an overstay', async () => {
    await saveScan(scan, timing);
    await sweepTimings(instance.end + 5 * 60_000);
    const all = await getObservations(list.id);
    expect(all).toMatchObject([{ id: 't1', status: 'expired', closedAt: instance.end }]);
    const shutter = at(2026, 12, 7, 17, 55);
    const input = { at: shutter, plate: '839QI6', list, hotLists: [], allowLists: [] };
    // Only running timings (as before the fix): the rescan would start a new timing.
    expect(evaluate({ ...input, observations: all.filter((o) => o.status === 'active') }).decision.kind).toBe('timed_new');
    const { observations, stored } = timingsAtShutter(all, shutter);
    expect(evaluate({ ...input, observations }).decision).toMatchObject({ kind: 'timed_resighting', overstay: true });
    // Saved back, the timing keeps its closed state.
    expect(stored.get('t1')).toEqual({ status: 'expired', closedAt: instance.end });
  });

  it('a capture after the period ended does not find the closed timing', async () => {
    await saveScan(scan, timing);
    await sweepTimings(instance.end + 5 * 60_000);
    const { observations, stored } = timingsAtShutter(await getObservations(list.id), instance.end + 60_000);
    expect(observations).toEqual([]);
    expect(stored.size).toBe(0);
  });

  it('timings closed for other reasons, or before the shutter, are not given back', () => {
    const shutter = at(2026, 12, 7, 12);
    const { observations } = timingsAtShutter([
      { ...timing, id: 'reset', status: 'reset', closedAt: shutter + 1 },
      { ...timing, id: 'early', status: 'expired', closedAt: shutter - 1 },
      { ...timing, id: 'dismissed', status: 'dismissed', closedAt: shutter - 1 },
      { ...timing, id: 'running' },
    ], shutter);
    expect(observations.map((o) => o.id).sort()).toEqual(['dismissed', 'running']);
  });
});

describe('owner decision 11/12/2026: a timing closes at midnight of the day it started', () => {
  // As in the field diagnostics of 11/12/2026: 2P all times Mon–Fri, chalked Wednesday 20:22.
  const allTimes = timed({ id: 'brighton', restrictions: [r2P({ allDay: true, days: [1, 2, 3, 4, 5] })] });
  const WED = at(2026, 12, 9, 20, 22);

  it('a new timing on consecutive "all times" days ends at midnight, not when the signed days stop', () => {
    const d = evaluate({ list: allTimes, hotLists: [], allowLists: [], observations: [], plate: '2AR1RT', at: WED }).decision;
    if (d.kind !== 'timed_new') throw new Error(d.kind);
    // The restriction period itself still runs to Saturday 00:00.
    expect(d.instance.end).toBe(at(2026, 12, 12, 0, 0));
    const o = newObservation({ id: 'w1', list: allTimes, plate: '2AR1RT', scanId: 'sw', at: WED, instance: d.instance });
    expect(o.windowEndsAt).toBe(at(2026, 12, 10, 0, 0));
    // Thursday morning: a fresh first sighting, not an overstay.
    const next = evaluate({ list: allTimes, hotLists: [], allowLists: [], observations: [o], plate: '2AR1RT', at: at(2026, 12, 10, 9, 0) }).decision;
    expect(next.kind).toBe('timed_new');
  });

  it('a period ending before midnight still ends the timing first', () => {
    expect(timing.windowEndsAt).toBe(at(2026, 12, 7, 18, 0));
  });

  it('a timing stored before the decision is read back ending at midnight, and the sweep closes it there', async () => {
    const legacy = { ...newObservation({ id: 'w2', list: allTimes, plate: '2AR1RT', scanId: 's1', at: WED, instance: { restriction: allTimes.restrictions[0]!, start: at(2026, 12, 7), end: at(2026, 12, 12) } }), windowEndsAt: at(2026, 12, 12, 0, 0) };
    await saveScan({ ...scan, listId: allTimes.id, observationId: 'w2', plate: '2AR1RT', key: '2AR1RT', meta: { ...scan.meta, capturedAt: WED, timingLocation: timingLocation(allTimes) }, createdAt: WED }, legacy);
    expect((await getObservations(allTimes.id))[0]?.windowEndsAt).toBe(at(2026, 12, 10, 0, 0));
    const closed = await sweepTimings(at(2026, 12, 11, 12, 21));
    expect(closed.map((o) => o.id)).toEqual(['w2']);
    expect((await getObservations(allTimes.id))[0]).toMatchObject({ status: 'expired', closedAt: at(2026, 12, 10, 0, 0) });
  });
});

it('distinguishes a confirmed doubling at minute 57 from a replay of minute 30', async () => {
  const { resighting, withDisabilityConcession } = await import('../src/lib/engine');
  const original = { ...timing, limitMinutes: 30, allowanceEndsAt: FIRST + 30 * 60000 };
  await saveScan(scan, original);
  const at57 = FIRST + 57 * 60000;
  await sweepTimings(at57);
  expect(resighting(original, at57).observation.allowanceEndsAt).toBe(original.allowanceEndsAt);
  const revised = withDisabilityConcession(original);
  expect(revised).toMatchObject({ startedAt: FIRST, allowanceEndsAt: FIRST + 60 * 60000, concession: { baseLimitMinutes: 30 } });
  await saveScan(scan, revised);
  await sweepTimings(revised.allowanceEndsAt);
  await sweepTimings(revised.allowanceEndsAt);
  await new Promise(r => setTimeout(r, 10));
  const { events } = JSON.parse(await (await diagnosticsExport('test')).text());
  expect(events.filter((e: {kind:string}) => e.kind === 'timing_expired')).toMatchObject([
    { t: original.allowanceEndsAt }, { t: revised.allowanceEndsAt, concession: 'disability', startedAt: FIRST },
  ]);
});
