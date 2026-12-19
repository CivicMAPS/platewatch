/**
 * WS5 (owner, 2026-12-07): lists shared through the backend. The device-side rules: every change is
 * queued with the change; a change from elsewhere is applied without being sent back; this device's
 * later unsent edit wins; a deletion from elsewhere waits until this device's sightings are sent.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyRemoteFlag, applyRemoteList, applyRemoteListDeletion, closeDb, deleteFlag, deleteList, enqueue, enqueueLists, getFlag, getList,
  getFlagRemoval, getFlags, getKv, getLists, getOutbox, getQueuedList, getScan, putFlag, putKv, putList, putLists, putPermitFlags, removeOutbox, replaceAll, saveScan,
} from '../src/lib/db';
import { listGoesUp } from '../src/lib/backend';
import type { HotList, ScanRecord } from '../src/lib/types';
import { timed } from './fixtures';

const hot = (patch: Partial<HotList> = {}): HotList => ({ id: 'h1', type: 'hot', name: 'Wanted', notes: '', createdAt: 1, updatedAt: 1, entries: [], ...patch });
const sighting = (id: string, listId: string): ScanRecord => ({
  id, listId, observationId: null, plate: 'ABC123', key: 'ABC123', ocrText: 'ABC123', ocrConfidence: 90, corrected: false, outcome: 'recorded',
  meta: { capturedAt: 1, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test' },
  image: new Blob(['x']), thumb: new Blob(['x']), sha256: 'x', createdAt: 1,
});
const keys = async () => (await getOutbox()).map((o) => o.key).sort();
const clearOutbox = async () => { for (const o of await getOutbox()) await removeOutbox(o.key, o.queuedAt); };

beforeEach(async () => {
  await closeDb();
  await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
});

describe('WS5: lists on the backend, device side', () => {
  it('saving, importing and deleting a list queues it; a deletion is stamped after the version it removes', async () => {
    await putList(hot());
    await putLists([timed({ id: 't1' }), timed({ id: 't2' })]);
    expect(await keys()).toEqual(['list:h1', 'list:t1', 'list:t2']);
    await clearOutbox();
    // Another handset's clock ran ahead: the version here is stamped in the future.
    await applyRemoteList(hot({ updatedAt: Date.now() + 60_000 }));
    await deleteList('h1');
    const [item] = await getOutbox();
    const change = await getQueuedList(item!);
    expect(change?.list).toBeUndefined();
    expect(change?.deletedAt).toBeGreaterThan(Date.now() + 59_000);
  });

  it('an edit here is stamped after the version it replaces, even from a handset whose clock is ahead', async () => {
    const ahead = Date.now() + 60_000;
    await applyRemoteList(hot({ updatedAt: ahead }));
    await putList({ ...(await getList('h1'))!, name: 'Wanted (edited)' });
    expect((await getList('h1'))!.updatedAt).toBeGreaterThan(ahead);
  });

  it('a list from elsewhere is applied and not sent back; an unsent later edit here is kept', async () => {
    expect(await applyRemoteList(hot({ name: 'From console', updatedAt: 5 }))).toBe(true);
    expect(await getOutbox()).toEqual([]);
    await putList({ ...(await getList('h1'))!, name: 'Mine' });
    expect(await applyRemoteList(hot({ name: 'Older elsewhere', updatedAt: 6 }))).toBe(false);
    expect((await getList('h1'))!.name).toBe('Mine');
    expect(await keys()).toEqual(['list:h1']);
    // A newer version elsewhere wins over the unsent edit, and the queued edit is dropped.
    expect(await applyRemoteList(hot({ name: 'Newer elsewhere', updatedAt: Date.now() + 10_000 }))).toBe(true);
    expect((await getList('h1'))!.name).toBe('Newer elsewhere');
    expect(await getOutbox()).toEqual([]);
  });

  it('a deletion from elsewhere waits for unsent sightings, then applies; a later edit here keeps the list', async () => {
    await applyRemoteList(hot({ updatedAt: 5 }));
    await saveScan(sighting('s1', 'h1'));
    expect(await applyRemoteListDeletion('h1', 10)).toBe('waiting');
    expect(await getList('h1')).toBeDefined();
    await clearOutbox();
    expect(await applyRemoteListDeletion('h1', 10)).toBe('applied');
    expect(await getList('h1')).toBeUndefined();
    expect(await getOutbox()).toEqual([]);
    // Edited here after the deletion elsewhere: kept (the edit goes up and restores it).
    await putList(hot({ id: 'h2' }));
    expect(await applyRemoteListDeletion('h2', 10)).toBe('kept');
    expect(await getList('h2')).toBeDefined();
    expect(await applyRemoteListDeletion('missing', 10)).toBe('kept');
  });

  it('a deletion from elsewhere waits while a sent sighting still has its photo to upload', async () => {
    await applyRemoteList(hot({ updatedAt: 5 }));
    await saveScan(sighting('s1', 'h1'));
    await clearOutbox();
    await enqueue('evidence', 'https://backend.example|s1');
    expect(await applyRemoteListDeletion('h1', 10)).toBe('waiting');
    expect(await getList('h1')).toBeDefined();
    expect(await getScan('s1')).toBeDefined();
    await clearOutbox();
    expect(await applyRemoteListDeletion('h1', 10)).toBe('applied');
    expect(await getScan('s1')).toBeUndefined();
  });

  it('restoring a backup makes the next sync fetch every list again, so server-managed lists are refreshed', async () => {
    const sys = hot({ id: 'sys', name: 'Old version from the backup', source: { origin: 'system', importedFrom: 'x.csv', importedAt: 1 } });
    for (const merge of [false, true]) {
      await putKv('backendListCursor:https://backend.example:4471', 42);
      await putKv('backendListCursor:https://backend.example:5123', 42);
      await putKv('backendTagCursor:https://backend.example', 7);
      await replaceAll({ lists: [sys], observations: [], scans: [], merge });
      expect(await getKv('backendListCursor:https://backend.example:4471')).toBeUndefined();
      expect(await getKv('backendListCursor:https://backend.example:5123')).toBeUndefined();
      expect(await getKv('backendTagCursor:https://backend.example')).toBe(7);
    }
  });

  it('restoring a backup with tags makes the next sync fetch every tag and tag removal again', async () => {
    for (const merge of [false, true]) {
      for (const name of ['backendTagCursor', 'backendTagReceiptCursor', 'backendTagChangeCursor', 'backendTagChangeCursorPx2']) await putKv(`${name}:https://backend.example`, 9);
      await putKv('backendListCursor:https://backend.example:4471', 42);
      await replaceAll({ lists: [], observations: [], scans: [], flags: [], merge });
      for (const name of ['backendTagCursor', 'backendTagReceiptCursor', 'backendTagChangeCursor', 'backendTagChangeCursorPx2']) expect(await getKv(`${name}:https://backend.example`)).toBeUndefined();
      // A merge without lists leaves the lists as they are, so their cursor stays.
      expect(await getKv('backendListCursor:https://backend.example:4471')).toBe(merge ? 42 : undefined);
    }
  });

  it('first sync queues every list once; in EnforcementMAPS mode only officer lists go up', async () => {
    await applyRemoteList(hot({ id: 'sys', source: { origin: 'system', importedFrom: 'x.csv', importedAt: 1 } }));
    await applyRemoteList(hot({ id: 'mine', source: { origin: 'officer', serviceDay: '2026-12-07' } }));
    await applyRemoteList(hot({ id: 'old' }));
    const sys = (await getList('sys'))!;
    expect(listGoesUp(sys, 'development')).toBe(true);
    expect(listGoesUp(sys, 'enforcementmaps')).toBe(false);
    expect(listGoesUp((await getList('old'))!, 'enforcementmaps')).toBe(true);
    expect(await enqueueLists((l) => listGoesUp(l, 'enforcementmaps'))).toBe(2);
    expect(await keys()).toEqual(['list:mine', 'list:old']);
    expect(await enqueueLists()).toBe(1);
  });

  it('decision 3c: once the server keeps lists local, no list goes up, not even the officer\'s own', async () => {
    await applyRemoteList(hot({ id: 'mine', source: { origin: 'officer', serviceDay: '2026-12-19' } }));
    const mine = (await getList('mine'))!;
    expect(listGoesUp(mine, 'enforcementmaps')).toBe(true);
    expect(listGoesUp(mine, 'enforcementmaps', true)).toBe(false);
    expect(listGoesUp(mine, 'development', true)).toBe(false);
  });

  it('a tag from another handset is applied unless this device has a newer tag or removal', async () => {
    const tag = { key: 'TAG1', plate: 'TAG1', kind: 'disability' as const, createdAt: 100, sourceScanId: 's', confirmedDay: '2026-12-07' };
    expect(await applyRemoteFlag(tag)).toBe(true);
    expect(await getFlag('TAG1')).toMatchObject({ kind: 'disability' });
    expect(await getOutbox()).toEqual([]);
    expect(await applyRemoteFlag({ ...tag, kind: 'emergency', createdAt: 50 })).toBe(false);
    await putFlag({ ...tag, createdAt: 200 });
    await deleteFlag('TAG1', 'not_confirmed');
    expect(await applyRemoteFlag({ ...tag, createdAt: 150 })).toBe(false);
    expect(await getFlag('TAG1')).toBeUndefined();
  });
});

describe('PR #25 review: permit tags on the device', () => {
  const tag = (patch: Record<string, unknown> = {}) => ({ key: 'PX2001', plate: 'PX2001', kind: 'px2' as const, createdAt: 10, sourceScanId: '', confirmedDay: '', ...patch });

  it('a newer tag from another handset replaces the record whole: a renewal without an expiry clears the old one', async () => {
    await putFlag(tag({ permit: { state: 'NSW', expires: '2026-12-31' }, source: 'manual' }));
    expect(await applyRemoteFlag(tag({ createdAt: 20 }))).toBe(true);
    const f = await getFlag('PX2001');
    expect(f?.permit).toBeUndefined();
    expect(f?.source).toBeUndefined();
    // The same tag re-confirmed keeps its details.
    await applyRemoteFlag(tag({ createdAt: 30, permit: { expires: '2027-06-30' } }));
    await applyRemoteFlag(tag({ createdAt: 30, confirmedDay: '2026-12-09' }));
    expect(await getFlag('PX2001')).toMatchObject({ confirmedDay: '2026-12-09', permit: { expires: '2027-06-30' } });
  });

  it('in EnforcementMAPS an officer permit never replaces an emergency or resident-permit tag', async () => {
    await putFlag(tag({ key: 'EMR001', plate: 'EMR001', kind: 'emergency' }));
    await putFlag(tag({ key: 'RES001', plate: 'RES001', kind: 'permit' }));
    await putFlag(tag({ key: 'DIS001', plate: 'DIS001', kind: 'disability' }));
    await clearOutbox();
    const kept = await putPermitFlags(
      ['EMR001', 'RES001', 'DIS001', 'NEW001'].map((k) => tag({ key: k, plate: k, createdAt: 50, source: 'manual' })),
      { keepProtected: true },
    );
    expect(kept.map((f) => f.key)).toEqual(['EMR001', 'RES001']);
    const kinds = Object.fromEntries((await getFlags()).map((f) => [f.key, f.kind]));
    expect(kinds).toEqual({ EMR001: 'emergency', RES001: 'permit', DIS001: 'px2', NEW001: 'px2' });
    expect(await keys()).toEqual(['flag:DIS001', 'flag:NEW001']);
    // The development build may replace any tag.
    expect(await putPermitFlags([tag({ key: 'EMR001', plate: 'EMR001', createdAt: 60 })], { keepProtected: false })).toEqual([]);
    expect((await getFlag('EMR001'))?.kind).toBe('px2');
  });

  it('an observed permit removed on this device at or after the observation is not added again', async () => {
    await putFlag(tag({ key: 'RM0001', plate: 'RM0001', createdAt: 5 }));
    await deleteFlag('RM0001');
    const removedAt = (await getFlagRemoval('RM0001'))!.at;
    await clearOutbox();
    const removed: string[] = [];
    const observedBefore = tag({ key: 'RM0001', plate: 'RM0001', createdAt: removedAt - 1000 });
    const fresh = tag({ key: 'NEW002', plate: 'NEW002', createdAt: 7 });
    const kept = await putPermitFlags([observedBefore, fresh], {
      keepProtected: false, observed: new Set(['RM0001', 'NEW002']), onRemoved: (f) => removed.push(f.key),
    });
    expect(kept).toEqual([]);
    expect(removed).toEqual(['RM0001']);
    expect(await getFlag('RM0001')).toBeUndefined();
    expect(await keys()).toEqual(['flag:NEW002']);
    // Seen again after the removal: added back, dated from the observation.
    await putPermitFlags([{ ...observedBefore, createdAt: removedAt + 1000 }], { keepProtected: false, observed: new Set(['RM0001']), onRemoved: (f) => removed.push(f.key) });
    expect((await getFlag('RM0001'))?.createdAt).toBe(removedAt + 1000);
    // Without an observation (added now), the import re-adds the tag after the removal, as before.
    await deleteFlag('RM0001');
    await putPermitFlags([observedBefore], { keepProtected: false });
    expect((await getFlag('RM0001'))!.createdAt).toBeGreaterThan((await getFlagRemoval('RM0001'))!.at);
    expect(removed).toEqual(['RM0001']);
  });

  it('lists and permits from one import are saved together or not at all', async () => {
    const broken = { ...timed({ id: 'ok-list' }) } as unknown as Parameters<typeof putLists>[0][number];
    const noKey = { ...timed(), id: undefined } as unknown as Parameters<typeof putLists>[0][number];
    await expect(putPermitFlags([tag()], { keepProtected: false, lists: [broken, noKey] })).rejects.toThrow();
    expect(await getLists()).toEqual([]);
    expect(await getFlags()).toEqual([]);
    expect(await getOutbox()).toEqual([]);
  });
});

