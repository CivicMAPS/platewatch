/** Owner 24/12/2026: a scan with no list checks hot lists and open timings, and starts no timer. */
import { beforeEach, describe, expect, it } from 'vitest';
import { BACKUP_SCHEMA, restoreBackup } from '../src/lib/backup';
import { applyRemoteList, closeDb, getAllObservations, getList, getLists, getScan, putList, putLists, saveScan } from '../src/lib/db';
import { correctRecord } from '../src/lib/corrections';
import { evaluate, newObservation } from '../src/lib/engine';
import { isNoList, NO_LIST, NO_LIST_ID, openTimings } from '../src/lib/noList';
import type { ScanRecord, TimedList } from '../src/lib/types';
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

describe('the reserved ID (PR 158 review)', () => {
  const stored = (id: string) => ({ id, type: 'timed', name: 'Real', notes: '', createdAt: 1, updatedAt: 1, allowListIds: [], restrictions: [], payment: { easyPark: [], payStay: [] }, segment: { street: 'Main St', fromStreet: 'A St', toStreet: 'B St', side: 'both', suburb: '' } });
  const file = (id: string) => JSON.stringify({ schema: BACKUP_SCHEMA, version: 1, lists: [stored(id)], observations: [], scans: [] });

  it('leaves a restored list called "no-list" an ordinary list', async () => {
    await restoreBackup(file('no-list'), true);
    expect((await getList('no-list'))?.type).toBe('timed');
    expect(isNoList('no-list')).toBe(false);
  });

  it('is refused for a stored list, from a backup, an import, an edit or a sync', async () => {
    const bad = stored(NO_LIST_ID) as unknown as TimedList;
    await expect(restoreBackup(file(NO_LIST_ID), true)).rejects.toThrow('reserved');
    await expect(putList(bad)).rejects.toThrow('reserved');
    await expect(putLists([bad])).rejects.toThrow('reserved');
    expect(await applyRemoteList(bad)).toBe(false);
    expect(await getList(NO_LIST_ID)).toBeUndefined();
  });
});
