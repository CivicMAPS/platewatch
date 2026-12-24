/** Owner 24/12/2026: a scan with no list checks hot lists and open timings, and starts no timer. */
import { beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getAllObservations, getLists, getScan, putList, saveScan } from '../src/lib/db';
import { correctRecord } from '../src/lib/corrections';
import { evaluate, newObservation } from '../src/lib/engine';
import { isNoList, NO_LIST, NO_LIST_ID, openTimings } from '../src/lib/noList';
import type { ScanRecord } from '../src/lib/types';
import { allow, at, hot, r2P, timed } from './fixtures';

const t = at(2026, 11, 16, 10);
const input = { at: t, list: NO_LIST, hotLists: [hot(['BAD001'])], allowLists: [allow(['RES001'])], observations: [], flags: [] };
const running = (id: string, plate: string, startedAt: number, end: number) =>
  newObservation({ id, list: timed(), plate, scanId: 's', at: startedAt, instance: { restriction: r2P(), start: startedAt, end } });

beforeEach(async () => {
  await closeDb();
  await new Promise<void>((res, rej) => {
    const req = indexedDB.deleteDatabase('platewatch');
    req.onsuccess = () => res();
    req.onerror = () => rej(req.error);
  });
});

describe('no-list scan', () => {
  it('still finds a hot-list plate, and decides nothing about time or permits', () => {
    const r = evaluate({ ...input, plate: 'BAD001' });
    expect(r.hotHits.map((h) => h.list.id)).toEqual(['hot-1']);
    expect(r.decision.kind).toBe('hot_none');
    expect(evaluate({ ...input, plate: 'RES001' })).toMatchObject({ hotHits: [], decision: { kind: 'hot_none' } });
  });

  it('shows only this plate’s timings that are still running', () => {
    const end = t + 3600_000;
    const all = [
      running('open', 'ABC123', t - 60_000, end),
      running('other-plate', 'XYZ789', t - 60_000, end),
      running('ended', 'ABC123', t - 60_000, t),
      running('later', 'ABC123', t + 1, end),
      { ...running('closed', 'ABC123', t - 60_000, end), status: 'expired' as const },
    ];
    expect(openTimings(all, 'ABC123', t).map((o) => o.id)).toEqual(['open']);
  });

  it('a corrected plate is checked again with no list: no timing starts and no list is stored', async () => {
    await putList(timed());
    const record = {
      id: 's1', listId: NO_LIST_ID, observationId: null, plate: 'ABC123', key: 'ABC123', ocrText: 'ABC123', ocrConfidence: 90, corrected: false, outcome: 'reviewed',
      meta: { capturedAt: t, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test' },
      image: new Blob(['x']), thumb: new Blob(['x']), sha256: 'x', createdAt: t,
    } as ScanRecord;
    await saveScan(record);
    await correctRecord('s1', 'ABC124', 'ABC123');
    expect(await getScan('s1')).toMatchObject({ plate: 'ABC124', listId: NO_LIST_ID, observationId: null, outcome: 'reviewed' });
    expect(await getAllObservations()).toEqual([]);
    expect((await getLists()).map((l) => l.id)).toEqual(['timed-1']);
  });

  it('is known by its id only', () => {
    expect([isNoList(NO_LIST_ID), isNoList('hot-1'), isNoList(undefined)]).toEqual([true, false, false]);
  });
});
