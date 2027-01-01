/**
 * Field test 2026-12-07 item 1.1: plate 839QI6, first sighting 09:28:37 on the officer list
 * "w-MARLBOROUGH-woodstock-dead_end" (2P), rescanned 12:24:42 on what looked like the same list.
 * The rescan closed the 09:28 timing as "seen elsewhere" and showed "Not timed yet" instead of a
 * 56-minute overstay. Each hypothesis for how a same-place rescan looked like "elsewhere":
 *
 *   A. a second list with the same name (another list ID, same segment)
 *   B. the list edited between the scans (a part's bounds, a road segment ID)
 *   C. the parking area set on the list between the scans (null → non-null)
 *   D. a timing saved without an extent (undefined) rescanned where the extent is null
 *
 * On build 1.1.0 (86b360f) A, B and C each closed the timing and gave "Not timed yet"; D did not.
 * The export has no list ID on its events, so it cannot say which of A–C happened on the phone;
 * A fits the banner (it named the same list) and "what looks like the same list" best.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getLaterSightings, getObservations, getScansSince, saveScan } from '../src/lib/db';
import { todaySummary } from '../src/lib/history';
import { evaluate, newObservation, timingLocation } from '../src/lib/engine';
import type { Observation, ScanRecord, TimedList } from '../src/lib/types';
import { at, r2P, timed } from './fixtures';

const FIRST = at(2026, 12, 7, 9, 28, 37);
const RESCAN = at(2026, 12, 7, 12, 24, 42);
const PLATE = '839QI6';

const officerList = (patch: Partial<TimedList> = {}): TimedList => timed({
  id: 'marlborough-1',
  name: 'w-MARLBOROUGH-woodstock-dead_end',
  segment: { street: 'Marlborough Street', fromStreet: 'Woodstock Street', toStreet: 'Dead end', side: 'west', suburb: '' },
  restrictions: [r2P({ days: [0, 1, 2, 3, 4, 5, 6] })],
  allowListIds: [],
  source: { origin: 'officer', serviceDay: '2026-12-07' },
  ...patch,
});

const record = (id: string, list: TimedList, capturedAt: number, observationId: string | null, outcome: ScanRecord['outcome']): ScanRecord => ({
  id, listId: list.id, observationId, plate: PLATE, key: PLATE, ocrText: PLATE, ocrConfidence: 90, corrected: false, outcome,
  meta: { capturedAt, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test',
    timingLocation: timingLocation(list), segment: structuredClone(list.segment) },
  image: new Blob(['jpeg']), thumb: new Blob(['jpeg']), sha256: 'x', createdAt: capturedAt,
});

beforeEach(async () => {
  await closeDb();
  await new Promise<void>((res, rej) => {
    const req = indexedDB.deleteDatabase('platewatch');
    req.onsuccess = () => res();
    req.onerror = () => rej(req.error);
  });
});

/** First sighting on `before`, rescan on `after`: the decision and the first timing's status. */
async function rescan(before: TimedList, after: TimedList, firstTiming: (o: Observation) => Observation = (o) => o) {
  const first = record('first', before, FIRST, 'timing-1', 'recorded');
  const instance = { restriction: before.restrictions[0]!, start: at(2026, 12, 7, 8), end: at(2026, 12, 7, 18) };
  await saveScan(first, firstTiming(newObservation({ id: 'timing-1', list: before, plate: PLATE, scanId: first.id, at: FIRST, instance })));
  const observations = [...await getObservations(before.id)];
  const decision = evaluate({ at: RESCAN, plate: PLATE, list: after, observations, hotLists: [], allowLists: [] }).decision;
  // What the scan view saves when no timing continues: a held first sighting ("Not timed yet").
  if (decision.kind === 'timed_new') await saveScan({ ...record('rescan', after, RESCAN, null, 'reviewed'), timingHeld: true });
  return { decision, timing: (await getObservations(before.id))[0]! };
}

describe('field test 2026-12-07 1.1: a rescan on the same segment continues the timing', () => {
  const overstay = { kind: 'timed_resighting', overstay: true, observation: { id: 'timing-1' } };

  it('the field case: 09:28:37 then 12:24:42 on the same list is a 56-minute overstay', async () => {
    const list = officerList();
    const { decision, timing } = await rescan(list, list);
    expect(decision).toMatchObject(overstay);
    expect(decision.kind === 'timed_resighting' && Math.round((decision.elapsedMs - 120 * 60_000) / 60_000)).toBe(56);
    expect(timing.status).toBe('active');
  });

  it('A. a second list with the same name and segment', async () => {
    const { decision, timing } = await rescan(officerList(), officerList({ id: 'marlborough-2' }));
    expect(decision).toMatchObject(overstay);
    expect(timing.status).toBe('active');
    expect(timing.closedReason).toBeUndefined();
  });

  it('B. the list edited between the scans: part bounds, then a road segment ID', async () => {
    const list = officerList();
    for (const edited of [officerList({ segment: { ...list.segment, subFrom: 'No. 2', subTo: 'No. 40' } }), officerList({ roadSegmentId: '231001' })]) {
      await closeDb();
      await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
      const { decision, timing } = await rescan(list, edited);
      expect(decision).toMatchObject(overstay);
      expect(timing.status).toBe('active');
    }
  });

  it('C. a parking area set on the list between the scans', async () => {
    const list = officerList();
    const { decision, timing } = await rescan(list, officerList({ payment: { parkingArea: '645', easyPark: [], payStay: [] } }));
    expect(decision).toMatchObject(overstay);
    expect(timing.status).toBe('active');
  });

  it('D. a timing saved without an extent (undefined), rescanned where it is null', async () => {
    const list = officerList();
    const { decision, timing } = await rescan(list, list, (o) => ({ ...o, timingLocation: { ...o.timingLocation!, extentId: undefined } }));
    expect(decision).toMatchObject(overstay);
    expect(timing.status).toBe('active');
  });

  it('the same council road segment and side on another list is the same segment, whatever its name', async () => {
    const a = officerList({ roadSegmentId: '231001' });
    const { decision } = await rescan(a, officerList({ id: 'imported', name: 'Marlborough St (W)', roadSegmentId: '231001', segment: { ...a.segment, toStreet: 'Court' } }));
    expect(decision).toMatchObject(overstay);
  });

  it('another side, or another council segment, is not the same segment', async () => {
    const a = officerList({ roadSegmentId: '231001' });
    expect((await rescan(a, officerList({ id: 'east', roadSegmentId: '231001', segment: { ...a.segment, side: 'east' } }))).decision.kind).toBe('timed_new');
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
    expect((await rescan(a, officerList({ id: 'next', roadSegmentId: '231002' }))).decision.kind).toBe('timed_new');
  });
});

describe('field test 2026-12-07 1.5: the overstay counts in today\'s alerts', () => {
  it('home at 12:34 counts the 12:24:42 overstay recorded on a second list for the same segment', async () => {
    const a = officerList();
    const b = officerList({ id: 'marlborough-2' });
    const { decision, timing } = await rescan(a, b);
    expect(decision.kind === 'timed_resighting' && decision.overstay).toBe(true);
    // What the scan view records for an overstay re-sighting (recordResighting).
    await saveScan(record('rescan', b, RESCAN, timing.id, 'overstay'), { ...timing, lastScanId: 'rescan', scanCount: 2, overstayFlaggedAt: RESCAN });
    // As the home screen loads it: today's scans by creation time, counted by capture day.
    const todays = await getScansSince(at(2026, 12, 7));
    expect(todaySummary(todays, at(2026, 12, 7, 12, 34))).toEqual({ scans: 2, alerts: 1 });
  });
});

it('finds a later sighting by its photo time, though the earlier photo was saved last (Codex on #207)', async () => {
  const list = officerList();
  const T = at(2026, 12, 7, 10);
  const queued = { ...record('queued', list, T, null, 'permit_unconfirmed'), createdAt: T + 125_000 };
  const later = { ...record('later', list, T + 60_000, null, 'permit_unconfirmed'), createdAt: T + 65_000 };
  await saveScan(later);
  await saveScan(queued);
  expect((await getLaterSightings(queued)).map((s) => s.id)).toEqual(['later']);
  expect(await getLaterSightings(later)).toEqual([]);
});
