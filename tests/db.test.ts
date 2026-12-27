import { openDB } from 'idb';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearDismissed,
  closeDb,
  deleteDismissed,
  deleteList,
  getDismissed,
  getActiveObservations,
  getList,
  getScansForList,
  purgeScansOlderThan,
  putList,
  putLists,
  getLists,
  saveDismissed,
  saveScan,
  dismissOverstay,
  getFlag,
  getFlags,
  deleteFlag,
  putFlag,
  getFlagRemoval,
  acknowledgeFlagRemoval,
  getObservations,
  getAllObservations,
  getScan,
  getOutbox,
  removeOutbox,
  setOutboxHook,
  enqueueAll,
  confirmSeenElsewhere,
  updateTimingSightings,
} from '../src/lib/db';
import { applyDismissal } from '../src/lib/dismissal';
import { newObservation } from '../src/lib/engine';
import type { DismissedCapture, PermitZoneList, ScanRecord, TimedList, Weekday } from '../src/lib/types';
import { allow, at, r2P, timed } from './fixtures';

const scan = (id: string, listId: string, createdAt: number, observationId: string | null = null): ScanRecord => ({
  id,
  listId,
  observationId,
  plate: 'ABC123',
  key: 'ABC123',
  ocrText: 'ABC123',
  ocrConfidence: 90,
  corrected: false,
  outcome: 'recorded',
  meta: { capturedAt: createdAt, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test' },
  image: new Blob(['jpeg'], { type: 'image/jpeg' }),
  thumb: new Blob(['jpeg'], { type: 'image/jpeg' }),
  sha256: 'x',
  createdAt,
});

beforeEach(async () => {
  await closeDb();
  await new Promise<void>((res, rej) => {
    const req = indexedDB.deleteDatabase('platewatch');
    req.onsuccess = () => res();
    req.onerror = () => rej(req.error);
  });
});

describe('db', () => {
  it('retention purge keeps scans with an issued infringement and their timing (WF-S31 IR-23)', async () => {
    const list = timed();
    await putList(list);
    const old = at(2026, 1, 1, 9);
    const obs = { ...newObservation({ id: 'o1', list, plate: 'ABC123', scanId: 's1', at: old, instance: { restriction: r2P(), start: old, end: old + 3600_000 } }), status: 'issued' as const, closedAt: old };
    await saveScan({ ...scan('s1', list.id, old, 'o1'), infringement: { status: 'issued', sync: 'synced', pinSource: 'device', handoffId: 'h', number: '04471261121001836393', offenceCode: '701', offenceOverridden: false, timeFrom: old, timeTo: old, officerNumber: '4471' } }, obs);
    await saveScan(scan('s2', list.id, old));
    expect(await purgeScansOlderThan(30, at(2026, 11, 1))).toBe(1);
    expect(await getScan('s1')).toBeDefined();
    expect(await getScan('s2')).toBeUndefined();
    expect((await getObservations(list.id)).map((o) => o.id)).toEqual(['o1']);
  });

  it('a disability dismissal keeps the timing running against twice the allowance', async () => {
    const list = timed();
    await putList(list);
    const t = at(2026, 11, 16, 9);
    const obs = newObservation({ id: 'o1', list, plate: 'ABC123', scanId: 's1', at: t, instance: { restriction: r2P(), start: t, end: t + 9 * 3600_000 } });
    const s2 = { ...scan('s2', list.id, t + 7_500_000, 'o1'), outcome: 'overstay' as const };
    await saveScan(scan('s1', list.id, t, 'o1'), obs);
    await dismissOverstay(applyDismissal({ scan: s2, observation: obs, reason: 'disability_permit', at: t + 7_600_000 }));
    expect(await getActiveObservations(list.id)).toEqual([expect.objectContaining({ limitMinutes: 240, concession: { kind: 'disability', baseLimitMinutes: 120 } })]);
    expect(await getFlag('ABC123')).toMatchObject({ kind: 'disability' });
  });

  it('dismissing an overstay keeps the scan with its reason, closes the timing and tags the plate in one go', async () => {
    const list = timed();
    await putList(list);
    const t = at(2026, 11, 16, 9);
    const obs = newObservation({ id: 'o1', list, plate: 'ABC123', scanId: 's1', at: t, instance: { restriction: r2P(), start: t, end: t + 9 * 3600_000 } });
    const s2 = scan('s2', list.id, t + 7_500_000, 'o1');
    await saveScan(scan('s1', list.id, t, 'o1'), obs);
    await saveScan({ ...s2, outcome: 'overstay' }, obs);
    await dismissOverstay(applyDismissal({ scan: { ...s2, outcome: 'overstay' }, observation: obs, reason: 'emergency_vehicle', at: t + 7_600_000 }));
    expect((await getScan('s2'))?.alertDismissal?.reason).toBe('emergency_vehicle');
    expect((await getObservations(list.id))[0]).toMatchObject({ status: 'dismissed', dismissReason: 'emergency_vehicle' });
    expect(await getActiveObservations(list.id)).toHaveLength(0);
    expect(await getFlag('ABC123')).toMatchObject({ kind: 'emergency', confirmedDay: '2026-11-16' });
    await deleteFlag('ABC123');
    expect(await getFlags()).toEqual([]);
  });

  it('persists a scan and its observation atomically', async () => {
    const list = timed();
    await putList(list);
    const t = at(2026, 11, 16, 9);
    const obs = newObservation({ id: 'o1', list, plate: 'ABC123', scanId: 's1', at: t, instance: { restriction: r2P(), start: t, end: t + 3600_000 } });
    await saveScan(scan('s1', list.id, t, 'o1'), obs);
    expect(await getActiveObservations(list.id)).toHaveLength(1);
    expect(await getScansForList(list.id)).toHaveLength(1);
  });

  it('deleting an allow list unlinks it from timed lists', async () => {
    await putList(allow(['RES001']));
    await putList(timed());
    await deleteList('allow-1');
    const t = await getList('timed-1');
    expect(t?.type === 'timed' && t.allowListIds).toEqual([]);
  });

  it('deleting a timed list cascades to scans and observations', async () => {
    const list = timed();
    await putList(list);
    const t = at(2026, 11, 16, 9);
    const obs = newObservation({ id: 'o1', list, plate: 'ABC123', scanId: 's1', at: t, instance: { restriction: r2P(), start: t, end: t + 3600_000 } });
    await saveScan(scan('s1', list.id, t, 'o1'), obs);
    await deleteList(list.id);
    expect(await getScansForList(list.id)).toHaveLength(0);
    expect(await getActiveObservations(list.id)).toHaveLength(0);
  });

  it('purges records older than the retention period', async () => {
    const now = at(2026, 11, 20, 12);
    await saveScan(scan('old', 'l', now - 40 * 86_400_000));
    await saveScan(scan('new', 'l', now - 1 * 86_400_000));
    expect(await purgeScansOlderThan(30, now)).toBe(1);
    expect((await getScansForList('l')).map((s) => s.id)).toEqual(['new']);
  });
});

it('rechecks a corrected first sighting and preserves capture time, original image and payment snapshot', async () => {
  const { correctRecord } = await import('../src/lib/corrections');
  const payment = {easyPark:['010'],payStay:[{zone:'020',meter:'03'}]};
  const list = timed({payment});
  await putList(list);
  const t = at(2026,11,16,10);
  const obs = newObservation({id:'o',list,plate:'ABC123',scanId:'s',at:t,instance:{restriction:r2P(),start:t,end:t+3600000}});
  const original = scan('s',list.id,t,'o');
  original.meta.payment = payment;
  await saveScan(original,obs);
  await putList({...list,payment:{easyPark:[],payStay:[]}});
  await putList(allow(['ABQ123']));
  await correctRecord('s','ABQ123','ABC123');
  const [edited] = await getScansForList(list.id);
  expect(edited).toMatchObject({plate:'ABQ123',sha256:original.sha256,meta:{payment,capturedAt:t},
    observationId:null,amendmentResult:'timed_exempt',revisions:[{plate:'ABC123'}]});
  expect(await getActiveObservations(list.id)).toHaveLength(0);
});

it('replaces expired-permit metadata using the corrected plate', async () => {
  const { correctRecord } = await import('../src/lib/corrections');
  const list = timed();
  const permits = allow(['ABQ123']);
  const validTo = '2026-11-01';
  await putList(list);
  await putList({ ...permits, entries: permits.entries.map((entry) => ({ ...entry, validTo })) });
  const t = at(2026, 11, 16, 10);
  await saveScan({ ...scan('s', list.id, t), expiredPermit: { permitNo: 'OLD', listName: 'Earlier list' } });
  await correctRecord('s', 'ZZZ321', 'ABC123');
  expect((await getScan('s'))?.expiredPermit).toBeUndefined();
  await correctRecord('s', 'ABQ123', 'ZZZ321');
  expect((await getScan('s'))?.expiredPermit).toEqual({ permitNo: 'P0', listName: permits.name, validTo });
});

describe('void request with its local status (one transaction)', () => {
  it('saveScan queues extra jobs with the scan, and requestVoid leaves both the status and the request queued', async () => {
    const list = timed();
    const issued = { ...scan('sV', list.id, at(2026, 11, 25, 9)), infringement: { status: 'issued' as const, sync: 'synced' as const, pinSource: 'device' as const, handoffId: 'h', number: '04471261125001000000', offenceCode: '702' as const, offenceOverridden: false, timeFrom: 0, timeTo: 0, officerNumber: '4471' } };
    await saveScan(issued, undefined, [{ kind: 'evidence', id: 'sV' }]);
    expect((await getOutbox()).map((x) => x.key)).toEqual(expect.arrayContaining(['scan:sV', 'evidence:sV']));
    const { requestVoid } = await import('../src/lib/backend');
    const next = await requestVoid(issued, 'officer_error', 'wrong plate');
    expect(next.infringement).toMatchObject({ status: 'void_requested', voidRequest: { reason: 'officer_error' } });
    expect((await getScan('sV'))?.infringement?.status).toBe('void_requested');
    expect((await getOutbox()).map((x) => x.key)).toContain('voidRequest:04471261125001000000');
  });
});

describe('dismissed patrol captures (global list)', () => {
  const dismissed = (id: string, createdAt: number, intendedListId = 'L1'): DismissedCapture => ({
    id,
    plate: 'CITYOFP',
    ocrText: 'CITYOFP',
    ocrEngine: 'patrol',
    intendedListId,
    intendedListName: 'york_784',
    meta: { capturedAt: createdAt, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test' },
    image: new Blob(['jpeg'], { type: 'image/jpeg' }),
    thumb: new Blob(['jpeg'], { type: 'image/jpeg' }),
    sha256: 'x',
    createdAt,
  });

  it('keeps dismissed captures out of the intended list and its timing', async () => {
    const list = timed();
    await putList(list);
    await saveDismissed(dismissed('d1', at(2026, 11, 20, 9), list.id));
    expect(await getScansForList(list.id)).toEqual([]);
    expect(await getActiveObservations(list.id)).toEqual([]);
    expect((await getDismissed()).map((d) => d.id)).toEqual(['d1']);
  });

  it('lists newest first, survives deleting the intended list, and deletes one or all', async () => {
    const list = timed();
    await putList(list);
    await saveDismissed(dismissed('old', at(2026, 11, 20, 9), list.id));
    await saveDismissed(dismissed('new', at(2026, 11, 20, 10), list.id));
    await deleteList(list.id);
    expect((await getDismissed()).map((d) => d.id)).toEqual(['new', 'old']);
    await deleteDismissed('new');
    expect((await getDismissed()).map((d) => d.id)).toEqual(['old']);
    await clearDismissed();
    expect(await getDismissed()).toEqual([]);
  });

  it('applies the retention period to dismissed captures too', async () => {
    const now = at(2026, 11, 30, 9);
    await saveDismissed(dismissed('stale', now - 10 * 86_400_000));
    await saveDismissed(dismissed('fresh', now - 86_400_000));
    expect(await purgeScansOlderThan(7, now)).toBe(1);
    expect((await getDismissed()).map((d) => d.id)).toEqual(['fresh']);
  });

  it('upgrades a version 1 database without losing lists or scans', async () => {
    const v1 = await openDB('platewatch', 1, {
      upgrade(d) {
        d.createObjectStore('lists', { keyPath: 'id' }).createIndex('by-type', 'type');
        const s = d.createObjectStore('scans', { keyPath: 'id' });
        s.createIndex('by-list', 'listId');
        s.createIndex('by-observation', 'observationId');
        s.createIndex('by-created', 'createdAt');
        const o = d.createObjectStore('observations', { keyPath: 'id' });
        o.createIndex('by-list', 'listId');
        o.createIndex('by-list-status', ['listId', 'status']);
        d.createObjectStore('kv');
      },
    });
    const list = timed();
    await v1.put('lists', list);
    await v1.put('scans', scan('s1', list.id, at(2026, 11, 20, 9)));
    v1.close();
    expect((await getList(list.id))?.id).toBe(list.id);
    expect((await getScansForList(list.id)).map((s) => s.id)).toEqual(['s1']);
    await saveDismissed(dismissed('d1', at(2026, 11, 20, 9)));
    expect(await getDismissed()).toHaveLength(1);
  });
});

describe('putLists (bulk import)', () => {
  it('saves many lists in one go', async () => {
    const many = Array.from({ length: 500 }, (_, i) => timed({ id: `t${i}`, name: `Segment ${i}` }));
    await putLists(many);
    expect(await getLists()).toHaveLength(500);
  });
});

describe('backend outbox (DB v7)', () => {
  it('queues a scan and its timing in the same transaction, once per record, and signals a sync', async () => {
    let signals = 0;
    setOutboxHook(() => (signals += 1));
    const list = timed();
    const t = at(2026, 11, 21, 9);
    const obs = newObservation({ id: 'o1', list, plate: 'ABC123', scanId: 's1', at: t, instance: { restriction: r2P(), start: t, end: t + 3600_000 } });
    await saveScan(scan('s1', list.id, t, 'o1'), obs);
    await saveScan(scan('s1', list.id, t, 'o1'), obs);
    expect((await getOutbox()).map((o) => o.key).sort()).toEqual(['observation:o1', 'scan:s1']);
    expect(signals).toBe(2);
    setOutboxHook(null);
  });

  it('a change made while a send is in flight is not dropped by the stale removal', async () => {
    const list = timed();
    const t = at(2026, 11, 21, 9);
    await saveScan(scan('s1', list.id, t));
    const [sent] = await getOutbox();
    await saveScan({ ...scan('s1', list.id, t), plate: 'ABC124' });
    await removeOutbox(sent!.key, sent!.queuedAt);
    expect((await getOutbox()).map((o) => o.key)).toEqual(['scan:s1']);
    const [newer] = await getOutbox();
    await removeOutbox(newer!.key, newer!.queuedAt);
    expect(await getOutbox()).toEqual([]);
  });

  it('preserves a newer tag removal when an earlier removal is acknowledged', async () => {
    const tag = { key: 'ABC123', plate: 'ABC123', kind: 'disability' as const, createdAt: 100, sourceScanId: 's1', confirmedDay: '2026-11-16' };
    await putFlag(tag);
    await deleteFlag(tag.key);
    const [sent] = await getOutbox();

    await putFlag({ ...tag, createdAt: 200, sourceScanId: 's2' });
    await deleteFlag(tag.key, 'not_confirmed');
    const newerRemoval = await getFlagRemoval(tag.key);
    const [newer] = await getOutbox();

    await acknowledgeFlagRemoval(sent!);
    expect(newerRemoval?.reason).toBe('not_confirmed');
    expect(await getFlagRemoval(tag.key)).toEqual(newerRemoval);
    expect(await getOutbox()).toEqual([newer]);

    await acknowledgeFlagRemoval(newer!);
    expect(await getFlagRemoval(tag.key)).toBeUndefined();
    expect(await getOutbox()).toEqual([]);
  });

  it('send everything queues every record on the device', async () => {
    const list = timed();
    await saveScan(scan('s1', list.id, at(2026, 11, 21, 9)));
    await saveScan(scan('s2', list.id, at(2026, 11, 21, 10)));
    for (const o of await getOutbox()) await removeOutbox(o.key, o.queuedAt);
    expect(await enqueueAll()).toBe(2);
    expect((await getOutbox()).length).toBe(2);
  });
});

describe('timing location and correction history', () => {
  it('continues a pre-upgrade timing with no location snapshot on its original extent list', async () => {
    const { timingLocation, evaluate } = await import('../src/lib/engine');
    const base = timed({ id: 'original-extent', roadSegmentId: '20055', payment: { parkingArea: '645', easyPark: [], payStay: [] } });
    const list = { ...base, segment: { ...base.segment, subFrom: 'Bay 58', subTo: 'Bay 70' } };
    const start = at(2026, 11, 23, 9);
    const first = scan('legacy-first', list.id, start, 'legacy-timing');
    const instance = { restriction: r2P(), start, end: start + 5 * 3600_000 };
    const original = { ...newObservation({ id: 'legacy-timing', list, plate: first.plate, scanId: first.id, at: start, instance }), timingLocation: undefined };
    await saveScan(first, original);
    const atResighting = start + 3 * 3600_000;
    const input = { at: atResighting, plate: first.plate, observations: await getAllObservations(), hotLists: [], allowLists: [] };
    expect(evaluate({ ...input, list }).decision).toMatchObject({ kind: 'timed_resighting', overstay: true });
    expect(evaluate({ ...input, list: { ...list, id: 'other-list' } }).decision).toMatchObject({ kind: 'timed_new' });
    const next = scan('legacy-next', list.id, atResighting, original.id);
    next.meta.timingLocation = timingLocation(list);
    await saveScan(next);
    expect(await getObservations(list.id)).toMatchObject([{ id: original.id, status: 'active' }]);
  });

  it('continues a timing on another part of the same council road segment and side (field test 2026-12-07 1.1)', async () => {
    const { timingLocation, evaluate } = await import('../src/lib/engine');
    const base = timed({ id: 'extent-a', roadSegmentId: '20055', payment: { parkingArea: '645', easyPark: [], payStay: [] } });
    const firstList = { ...base, segment: { ...base.segment, subFrom: 'Bay 58', subTo: 'Bay 70' } };
    const nextList = { ...base, id: 'extent-b', segment: { ...base.segment, subFrom: 'Bay 72', subTo: 'Bay 80' } };
    const otherSegment = { ...nextList, id: 'segment-b', roadSegmentId: '20056' };
    const start = at(2026, 11, 23, 9);
    const first = scan('extent-first', firstList.id, start, 'extent-timing');
    const legacyLocation = { ...timingLocation(firstList), extentId: undefined };
    first.meta = { ...first.meta, segment: firstList.segment, timingLocation: legacyLocation };
    const instance = { restriction: r2P(), start, end: start + 5 * 3600_000 };
    const observation = newObservation({ id: 'extent-timing', list: firstList, plate: first.plate, scanId: first.id, at: start, instance, timingLocation: legacyLocation });
    await saveScan(first, observation);
    const decide = async (list: typeof firstList) => evaluate({ at: start + 3 * 3600_000, plate: first.plate, list, observations: await getAllObservations(), hotLists: [], allowLists: [] }).decision;
    expect(await decide(firstList)).toMatchObject({ kind: 'timed_resighting', overstay: true });
    expect(await decide(nextList)).toMatchObject({ kind: 'timed_resighting', overstay: true });
    expect(await decide(otherSegment)).toMatchObject({ kind: 'timed_new' });
    const second = scan('extent-second', nextList.id, start + 3 * 3600_000, 'extent-timing');
    second.meta.timingLocation = timingLocation(nextList);
    await saveScan(second, { ...observation, lastScanId: second.id, scanCount: 2 });
    expect(await getObservations(firstList.id)).toMatchObject([{ id: observation.id, status: 'active', scanCount: 2 }]);
    expect(await getScan(first.id)).toBeDefined();
  });

  it('reassigns a shared timing and retains its first evidence when the owning list is deleted', async () => {
    const { timingLocation } = await import('../src/lib/engine');
    const owner = timed({ id: 'owner', roadSegmentId: 'synthetic', payment: { parkingArea: '1', easyPark: [], payStay: [] } });
    const other = { ...owner, id: 'other' };
    await putLists([owner, other]);
    const atCapture = at(2026, 11, 23, 9);
    const first = scan('first', owner.id, atCapture, 'shared');
    first.meta.timingLocation = timingLocation(owner);
    const timing = newObservation({ id: 'shared', list: owner, plate: first.plate, scanId: first.id, at: atCapture,
      instance: { restriction: r2P(), start: atCapture, end: atCapture + 3 * 3600_000 } });
    await saveScan(first, timing);
    const second = scan('second', other.id, atCapture + 60_000, timing.id);
    await saveScan(second, { ...timing, scanCount: 2, lastScanId: second.id });
    await deleteList(owner.id);
    expect(await getObservations(other.id)).toMatchObject([{ id: timing.id, firstScanId: first.id, scanCount: 2 }]);
    expect(await getScan(first.id)).toMatchObject({ observationId: timing.id, listId: owner.id });
    expect(await getScan(second.id)).toMatchObject({ observationId: timing.id });
    await deleteList(other.id);
    expect(await getScan(first.id)).toBeUndefined();
  });

  it('moves a corrected cross-list scan between timings for its captured location', async () => {
    const { correctRecord } = await import('../src/lib/corrections');
    const { timingLocation } = await import('../src/lib/engine');
    const owner = timed({ id: 'owner', roadSegmentId: 'test-segment', payment: { parkingArea: '1', easyPark: [], payStay: [] } });
    const captureList = { ...owner, id: 'capture-list' };
    const start = at(2026, 11, 23, 9);
    const instance = { restriction: r2P(), start, end: start + 4 * 3600_000 };
    await putLists([owner, captureList]);
    for (const [id, plate] of [['original', 'ABC123'], ['destination', 'ZXQ101']] as const) {
      await saveScan({ ...scan(id, owner.id, start, id), plate, key: plate },
        newObservation({ id, list: owner, plate, scanId: id, at: start, instance }));
    }
    const sighting = scan('cross-list', captureList.id, start + 3 * 3600_000, 'original');
    sighting.meta.timingLocation = timingLocation(captureList);
    const original = (await getObservations(owner.id)).find((item) => item.id === 'original')!;
    await saveScan(sighting, { ...original, lastScanId: sighting.id, scanCount: 2, overstayFlaggedAt: sighting.createdAt });
    await putList({ ...captureList, roadSegmentId: 'edited-segment' });

    await correctRecord(sighting.id, 'ZXQ101', sighting.plate);

    expect(await getScan(sighting.id)).toMatchObject({ listId: captureList.id, observationId: 'destination', plate: 'ZXQ101', outcome: 'overstay' });
    expect(await getObservations(owner.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'original', lastScanId: 'original', scanCount: 1, overstayFlaggedAt: null }),
      expect.objectContaining({ id: 'destination', lastScanId: sighting.id, scanCount: 2, overstayFlaggedAt: sighting.createdAt }),
    ]));
  });

  it('correcting a plate read in a bus zone leaves a timing on the rest of the kerb alone (review of PR #197)', async () => {
    const { correctRecord } = await import('../src/lib/corrections');
    const list = timed();
    await putList(list);
    const start = at(2026, 11, 16, 9, 50);
    const instance = { restriction: r2P(), start, end: start + 4 * 3600_000 };
    await saveScan({ ...scan('outside', list.id, start, 'o1'), plate: 'ABC123', key: 'ABC123' }, newObservation({ id: 'o1', list, plate: 'ABC123', scanId: 'outside', at: start, instance }));
    const inZone = { ...scan('zone', list.id, start + 600_000), plate: 'ABC128', key: 'ABC128' };
    Object.assign(inZone.meta, { restriction: null, section: { id: 'z', name: 'Bus zone', inside: true, by: 'gps' } });
    await saveScan(inZone);

    await correctRecord('zone', 'ABC123', 'ABC128');

    expect(await getScan('zone')).toMatchObject({ plate: 'ABC123', observationId: null, outcome: 'reviewed' });
    expect((await getObservations(list.id)).find((o) => o.id === 'o1')).toMatchObject({ lastScanId: 'outside', scanCount: 1, status: 'active' });
  });

  it('a scan on another segment leaves the earlier timing open until the officer confirms (field test 2026-12-07 1.2)', async () => {
    const { timingLocation, evaluate, seenElsewhere } = await import('../src/lib/engine');
    const start = at(2026, 11, 23, 9);
    const a = timed({ id: 'area-a', roadSegmentId: 'synthetic-segment', payment: { parkingArea: 'A', easyPark: [], payStay: [] } });
    const same = { ...a, id: 'same-location-list' };
    const b = { ...a, id: 'area-b', payment: { ...a.payment!, parkingArea: 'B' } };
    const other = { ...a, id: 'other-segment', roadSegmentId: 'synthetic-other' };
    const instance = { restriction: r2P(), start, end: start + 3 * 3600_000 };
    const first = scan('a1', a.id, start, 'timing-a');
    first.meta.timingLocation = timingLocation(a);
    const oa = newObservation({ id: 'timing-a', list: a, plate: first.plate, scanId: first.id, at: start, instance });
    await saveScan(first, oa);
    const check = (list: typeof a) => evaluate({ list, plate: first.plate, at: start + 60_000, observations: [oa], hotLists: [], allowLists: [] }).decision.kind;
    expect(check(same)).toBe('timed_resighting');
    // Field test 2026-12-07 1.1: the same council segment and side, whatever the parking area.
    expect(check(b)).toBe('timed_resighting');
    expect(check(other)).toBe('timed_new');
    // Scanned on the other segment: held, not timed; the timing in A stays active.
    const second = { ...scan('b1', other.id, start + 60_000), outcome: 'reviewed' as const, timingHeld: true as const };
    second.meta.timingLocation = timingLocation(other);
    await saveScan(second);
    await saveScan(second);
    expect(await getObservations(a.id)).toMatchObject([{ id: 'timing-a', status: 'active' }]);
    const open = seenElsewhere(await getAllObservations(), first.key, { listId: other.id, location: second.meta.timingLocation }, second.createdAt);
    expect(open.map((o) => o.id)).toEqual(['timing-a']);
    expect(seenElsewhere(await getAllObservations(), first.key, { listId: b.id, location: timingLocation(b) }, second.createdAt)).toEqual([]);
    // Confirm: A closes and B starts, in one transaction.
    const ob = newObservation({ id: 'timing-b', list: other, plate: second.plate, scanId: second.id, at: second.createdAt, instance });
    const recorded = { ...second, outcome: 'recorded' as const, observationId: ob.id, timingHeld: undefined };
    await confirmSeenElsewhere({ closeIds: open.map((o) => o.id), at: second.createdAt, scanId: second.id, start: { scan: recorded, observation: ob } });
    await confirmSeenElsewhere({ closeIds: open.map((o) => o.id), at: second.createdAt + 5, scanId: second.id });
    expect(await getObservations(a.id)).toMatchObject([{ id: 'timing-a', status: 'reset', closedAt: second.createdAt, closedReason: 'seen_elsewhere', closedByScanId: 'b1' }]);
    expect(await getObservations(other.id)).toMatchObject([{ id: 'timing-b', status: 'active', scanCount: 1 }]);
    expect(await getScan('b1')).toMatchObject({ outcome: 'recorded', observationId: 'timing-b' });
    expect(await getScan('a1')).toMatchObject({ plate: first.plate, observationId: 'timing-a' });
    expect((await getOutbox()).map(({ key }) => key).sort()).toEqual(['observation:timing-a', 'observation:timing-b', 'scan:a1', 'scan:b1']);
  });

  it('keeps the raw read, image, scan ID and each amendment, and queues the amended record', async () => {
    const { correctRecord } = await import('../src/lib/corrections');
    const list = timed();
    const start = at(2026, 11, 23, 9);
    await putList(list);
    const initial = { ...scan('amend-1', list.id, start), ocrText: 'A8C 123', ocrPlate: 'A8C123' };
    await saveScan(initial);
    await correctRecord(initial.id, 'ZXQ100', initial.plate);
    await correctRecord(initial.id, 'ZXQ101', 'ZXQ100');
    const amended = await getScan(initial.id);
    expect(amended).toMatchObject({
      id: initial.id, ocrText: initial.ocrText, ocrPlate: initial.ocrPlate, sha256: initial.sha256,
      plate: 'ZXQ101', plateCorrections: [{ from: initial.plate, to: 'ZXQ100' }, { from: 'ZXQ100', to: 'ZXQ101' }],
    });
    expect(await amended?.image.text()).toBe(await initial.image.text());
    expect((await getOutbox()).filter(({ kind }) => kind === 'scan')).toMatchObject([{ id: initial.id }]);
  });
});

describe('correcting a scan after its kerb changed list type (review 30/11/2026)', () => {
  const zoneOf = (id: string, segment: TimedList['segment']): PermitZoneList => ({
    type: 'permit_zone', id, name: 'Ashworth St PZ', notes: '', createdAt: 0, updatedAt: 0, segment, councilCode: 'copp', rpa: '25', externalId: 'copp-x:south:all',
  });

  it('a timed scan is re-checked as timed after its kerb became a permit zone', async () => {
    const { correctRecord } = await import('../src/lib/corrections');
    const list = timed({ id: 'kerb' });
    await putList(list);
    const t = at(2026, 11, 16, 10);
    const obs = newObservation({ id: 'o', list, plate: 'ABC123', scanId: 's', at: t, instance: { restriction: r2P(), start: t, end: t + 3600000 } });
    const original = scan('s', list.id, t, 'o');
    original.meta.restriction = r2P();
    original.meta.segment = list.segment;
    await saveScan(original, obs);
    await putList(zoneOf(list.id, list.segment));
    await correctRecord('s', 'ABQ123', 'ABC123');
    const edited = await getScan('s');
    expect(edited?.outcome).not.toBe('permit_unconfirmed');
    expect(edited?.amendmentResult).toMatch(/^timed_/);
  });

  it('a permit zone scan is re-checked as a permit zone after its kerb became timed', async () => {
    const { correctRecord } = await import('../src/lib/corrections');
    const list = timed({ id: 'kerb2' });
    const t = at(2026, 11, 16, 10);
    const original = { ...scan('z', list.id, t), outcome: 'permit_unconfirmed' as const };
    original.meta.permitZone = { councilCode: 'copp', rpa: '25', segment: list.segment };
    await putList(zoneOf(list.id, list.segment));
    await saveScan(original);
    await putList(list);
    await correctRecord('z', 'ABQ123', 'ABC123');
    const edited = await getScan('z');
    expect(edited).toMatchObject({ plate: 'ABQ123', outcome: 'permit_unconfirmed', observationId: null });
    expect(await getActiveObservations(list.id)).toHaveLength(0);
  });
});

describe('correcting a scan taken while a timed kerb was a permit zone (review 30/11/2026)', () => {
  it('clears the original permit exemption and records the corrected plate as permit-unconfirmed', async () => {
    const { correctRecord } = await import('../src/lib/corrections');
    const sat10 = at(2026, 12, 5, 10);
    const kerb = timed({
      id: 'mixed', rpa: '25', externalId: 'copp-x:north:all',
      restrictions: [r2P({ days: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '18:00' })],
      untimedControls: [{ control: 'permit_zone', label: 'Permit zone', days: [0, 1, 2, 3, 4, 5, 6], allDay: true, startTime: '00:00', endTime: '24:00', description: '' }],
    });
    await putList(kerb);
    const original = { ...scan('pzs', kerb.id, sat10), outcome: 'permit_valid' as const,
      exemption: { by: 'permit' as const, permitNo: 'PKRP/00001/2026', listName: 'COPP-RPA-25', status: 'valid · applies · RPA' } };
    original.meta.restriction = null;
    original.meta.segment = kerb.segment;
    // As the scan view records it: no time limit in force, the kerb was a permit zone then.
    original.meta.permitZone = { councilCode: 'copp', rpa: '25', segment: kerb.segment };
    await saveScan(original);
    // The PZ is later taken off the signs: the sighting is still re-checked as the permit zone it was.
    await putList({ ...kerb, untimedControls: [] });
    await correctRecord('pzs', 'NOPE11', 'ABC123');
    const edited = await getScan('pzs');
    expect(edited).toMatchObject({ plate: 'NOPE11', outcome: 'permit_unconfirmed', amendmentResult: 'permit_unconfirmed', observationId: null });
    expect(edited?.exemption).toBeUndefined();
  });
});

describe('correcting a scan taken outside a permit zone\'s signed hours (review 30/11/2026)', () => {
  it('keeps the outcome: there was no restriction then', async () => {
    const { correctRecord } = await import('../src/lib/corrections');
    const sat10 = at(2026, 12, 5, 10);
    const segment = timed().segment;
    const schedule = [{ days: [1, 2, 3, 4, 5] as Weekday[], allDay: false, startTime: '09:00', endTime: '18:00' }];
    await putList({ type: 'permit_zone', id: 'pz-hours', name: 'Weekday PZ', notes: '', createdAt: 0, updatedAt: 0, segment, councilCode: 'copp', rpa: '25', schedule });
    const original = { ...scan('oh', 'pz-hours', sat10), outcome: 'reviewed' as const };
    original.meta.permitZone = { councilCode: 'copp', rpa: '25', segment, schedule };
    await saveScan(original);
    // Even if the zone later becomes all-times, the weekend sighting had no restriction.
    await putList({ type: 'permit_zone', id: 'pz-hours', name: 'Weekday PZ', notes: '', createdAt: 0, updatedAt: 0, segment, councilCode: 'copp', rpa: '25' });
    await correctRecord('oh', 'NOPE11', 'ABC123');
    expect(await getScan('oh')).toMatchObject({ plate: 'NOPE11', outcome: 'reviewed', amendmentResult: 'timed_not_in_force' });
  });
});

describe('a hot-list record from a permit zone capture (review 30/11/2026)', () => {
  it('is corrected as a hot-list record, not rebuilt as a permit zone', async () => {
    const { correctRecord } = await import('../src/lib/corrections');
    const { hot } = await import('./fixtures');
    const list = hot(['ABQ123']);
    await putList(list);
    const t = at(2026, 12, 5, 10);
    const rec = { ...scan('hz', list.id, t), outcome: 'hot_sighting' as const };
    rec.meta.permitZone = { councilCode: 'copp', rpa: '25', segment: timed().segment };
    await saveScan(rec);
    await correctRecord('hz', 'ABQ123', 'ABC123');
    expect(await getScan('hz')).toMatchObject({ plate: 'ABQ123', amendmentResult: 'hot_match', outcome: 'hot_sighting' });
  });
});

describe('a held first sighting (Proceed never chosen; review 30/11/2026)', () => {
  it('a plate correction does not start a timing for it', async () => {
    const { correctRecord } = await import('../src/lib/corrections');
    const list = timed({ id: 'held-kerb' });
    await putList(list);
    const t = at(2026, 11, 16, 10);
    const held = { ...scan('held', list.id, t), outcome: 'reviewed' as const, timingHeld: true as const };
    held.meta.restriction = r2P();
    held.meta.segment = list.segment;
    await saveScan(held);
    await correctRecord('held', 'ABQ123', 'ABC123');
    expect(await getScan('held')).toMatchObject({ plate: 'ABQ123', observationId: null, timingHeld: true });
    expect(await getActiveObservations(list.id)).toHaveLength(0);
  });
});

describe('state correction across a timing (PR 26 review)', () => {
  const issued = { status: 'issued' as const, sync: 'synced' as const, pinSource: 'device' as const, handoffId: 'h', number: '04471261121001836393', offenceCode: '701', offenceOverridden: false, timeFrom: 0, timeTo: 0, officerNumber: '4471' };
  const setup = async () => {
    await saveScan(scan('t1', 'l1', 1, 'o9'));
    await saveScan(scan('t2', 'l1', 2, 'o9'));
    await saveScan({ ...scan('t3', 'l1', 3, 'o9'), infringement: issued });
    for (const o of await getOutbox()) await removeOutbox(o.key, o.queuedAt);
  };
  const nsw = (s: ScanRecord): ScanRecord => ({ ...s, vehicleRead: { registrationState: 'NSW', stateSource: 'officer' } });

  it('rewrites and queues every unissued sighting of the timing together', async () => {
    await setup();
    expect(await updateTimingSightings('t1', 'ABC123', nsw)).toBe(2);
    expect((await getScan('t2'))?.vehicleRead?.registrationState).toBe('NSW');
    expect((await getScan('t3'))?.vehicleRead).toBeUndefined();
    expect((await getOutbox()).map((o) => o.id).sort()).toEqual(['t1', 't2']);
  });

  it('a failure on the second sighting leaves every sighting and the queue as they were', async () => {
    await setup();
    let n = 0;
    await expect(updateTimingSightings('t1', 'ABC123', (s) => { if (++n === 2) throw new Error('disk full'); return nsw(s); })).rejects.toThrow('disk full');
    expect((await getScan('t1'))?.vehicleRead).toBeUndefined();
    expect((await getScan('t2'))?.vehicleRead).toBeUndefined();
    expect(await getOutbox()).toEqual([]);
  });

  it('refuses a changed or issued record', async () => {
    await setup();
    await expect(updateTimingSightings('t1', 'XYZ999', nsw)).rejects.toThrow('Record changed');
    await expect(updateTimingSightings('t3', 'ABC123', nsw)).rejects.toThrow('locked');
  });
});

describe('evidence lifecycle', () => {
  it('protects the whole timing from purge, deletion and backup rollback', async () => {
    const { deleteScan, replaceAll } = await import('../src/lib/db');
    const list = timed();
    await putList(list);
    const t = at(2026, 1, 1, 9);
    const first = scan('first', list.id, t, 'case');
    const last = scan('last', list.id, t + 8000000, 'case');
    const obs = newObservation({ id: 'case', list, plate: first.plate, scanId: first.id, at: t,
      instance: { restriction: r2P(), start: t, end: t + 14400000 } });
    await saveScan(first, obs);
    await saveScan({ ...last, infringement: { status: 'issued', sync: 'pending', pinSource: 'device',
      handoffId: 'h', number: '04471261121001836393', offenceCode: '701', offenceOverridden: false,
      timeFrom: t, timeTo: last.createdAt, officerNumber: '4471' } },
      { ...obs, status: 'issued', lastScanId: last.id, closedAt: last.createdAt });
    await expect(deleteList(list.id)).rejects.toThrow(/Issued evidence/);
    await expect(deleteScan(first.id)).rejects.toThrow(/Issued evidence/);
    for (const merge of [true, false]) {
      await expect(replaceAll({ lists: [], scans: [last], observations: [obs], merge })).rejects.toThrow(/Issued evidence/);
    }
    expect(await purgeScansOlderThan(30, t + 40 * 86400000)).toBe(0);
    expect((await getScan(first.id))?.sha256).toBe(first.sha256);
    expect((await getScan(last.id))?.infringement?.status).toBe('issued');
    expect((await getObservations(list.id))[0]?.status).toBe('issued');
  });

  it('retains unsent records across disconnect until acknowledged', async () => {
    const { saveSettings, getSettings } = await import('../src/lib/db');
    const settings = await getSettings();
    await saveSettings({ ...settings, backendUrl: 'https://example.test' });
    await saveScan(scan('old', 'list', 1));
    await saveSettings(settings);
    expect(await purgeScansOlderThan(1)).toBe(0);
    for (const job of await getOutbox()) await removeOutbox(job.key, job.queuedAt);
    expect(await purgeScansOlderThan(1)).toBe(1);
  });
});

it('aborts the patrol marker if the subsequent scan cannot be cloned', async () => {
  const { awaitingReview } = await import('../src/lib/patrolReview');
  const marker = { scanId: 'bad' } as import('../src/lib/patrolReview').PatrolReviewEntry;
  const bad = { ...scan('bad', 'list', 1), uncloneable: () => undefined };
  await expect(saveScan(bad, undefined, [], marker)).rejects.toThrow();
  expect(await awaitingReview()).toEqual([]);
  expect(await getScan('bad')).toBeUndefined();
  expect(await getOutbox()).toEqual([]);
});

it('holds provisional permit sync until the review marker is retired atomically', async () => {
  const { awaitingReview } = await import('../src/lib/patrolReview');
  const row = { ...scan('p1', 'l', 1), outcome: 'permit_valid', recordedAtRead: true } as const;
  await saveScan(row, undefined, [], { scanId: row.id, listId: row.listId, observationId: null, permit: true,
    plate: row.plate, raw: row.plate, at: 1, frameWidth: 100, frameHeight: 80, box: { x: 1, y: 1, width: 50, height: 40 } });
  await closeDb();
  expect(await awaitingReview()).toHaveLength(1);
  expect(await getOutbox()).toEqual([]);
  const { deleteScan } = await import('../src/lib/db');
  await expect(deleteScan(row.id)).rejects.toThrow(/pending uploads/);
  await expect(deleteList(row.listId)).rejects.toThrow(/pending uploads/);
  await saveScan({ ...row, reviewAuto: { confidence: 100, threshold: 90, at: 2, reasons: [] } });
  expect(await awaitingReview()).toEqual([]);
  expect(await getOutbox()).toMatchObject([{ key: 'scan:p1' }]);
});
