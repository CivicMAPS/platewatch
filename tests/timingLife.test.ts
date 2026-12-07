/** Field test 2026-12-07 item 1.3: timing lifetime, EXPIRED display and the background sweep. */
import { beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getObservations, saveScan } from '../src/lib/db';
import { clearDiagnostics, configureDiagnostics, diagnosticsExport } from '../src/lib/diagnostics';
import { newObservation, timingLocation } from '../src/lib/engine';
import { resetTimingSweepForTests, sightingExpired, sweepTimings, timingDisplay } from '../src/lib/timingLife';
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

  it('a payment-only timing is not EXPIRED by an allowance; a closed timing is closed', () => {
    expect(timingDisplay({ ...timing, paymentOnly: true }, at(2026, 12, 7, 12))).toBe('running');
    expect(timingDisplay({ ...timing, status: 'reset' }, at(2026, 12, 7, 12))).toBe('closed');
  });
});
