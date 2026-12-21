import { beforeEach, describe, expect, it } from 'vitest';
import { BACKUP_SCHEMA, createBackup, parseBackup, restoreBackup, sanitisePayment } from '../src/lib/backup';
import { clearDismissed, closeDb, getDismissed, getOutbox, getScan, removeOutbox, saveDismissed, saveScan } from '../src/lib/db';
import { findPermits, flagApplies } from '../src/lib/engine';
import { GeoTracker } from '../src/lib/geo';
import { buildMissingListReport, buildReport, getRestrictionReport, reportJson, saveRestrictionReport } from '../src/lib/restrictionReport';
import type { AllowList, DismissedCapture, GeoFix, PaymentCheck, ScanRecord } from '../src/lib/types';
import { timed } from './fixtures';

const file = (lists: unknown[]) => JSON.stringify({ schema: BACKUP_SCHEMA, version: 1, lists, observations: [], scans: [] });

describe('backup import', () => {
  it('keeps a well-formed list source and drops a malformed one', () => {
    const src = { origin: 'system', importedFrom: 'zone-3.csv', importedAt: 1_800_000_000_000, junk: 1 };
    const [ok] = parseBackup(file([{ ...timed(), source: src }])).lists;
    expect(ok!.source).toEqual({ origin: 'system', importedFrom: 'zone-3.csv', importedAt: 1_800_000_000_000 });
    const [officer] = parseBackup(file([{ ...timed(), source: { origin: 'officer', serviceDay: '2026-11-22', importedAt: 'x' } }])).lists;
    expect(officer!.source).toEqual({ origin: 'officer', serviceDay: '2026-11-22' });
    const [bad] = parseBackup(file([{ ...timed(), source: { origin: 'admin' } }])).lists;
    expect(bad!.source).toBeUndefined();
  });

  it('drops malformed paid-parking data instead of crashing the views', () => {
    const bad = { ...timed(), payment: { easyPark: 'x', payStay: [{ zone: 42 }, null, { zone: '00042', meter: 7 }] } };
    const [list] = parseBackup(file([bad])).lists;
    expect(list?.type === 'timed' && list.payment).toEqual({ easyPark: [], payStay: [{ zone: '00042' }] });
  });

  it('keeps sub-segment bounds, road segment ID and bays, and drops malformed ones', () => {
    const seg = { street: 'Little Bourke Street', fromStreet: 'Swanston Street', toStreet: 'Elizabeth Street', side: 'south', suburb: '', subFrom: 'Bay 58', subTo: 'Bay 72' };
    const [ok] = parseBackup(file([{ ...timed(), segment: seg, roadSegmentId: '20055', bays: [58, 59] }])).lists;
    expect(ok?.type === 'timed' && [ok.segment.subFrom, ok.segment.subTo, ok.roadSegmentId, ok.bays]).toEqual(['Bay 58', 'Bay 72', '20055', [58, 59]]);
    const [bad] = parseBackup(file([{ ...timed(), segment: { ...seg, subFrom: 5, subTo: null }, roadSegmentId: 20055, bays: ['x', 3] }])).lists;
    expect(bad?.type === 'timed' && [bad.segment.subFrom, bad.segment.subTo, bad.roadSegmentId, bad.bays]).toEqual([undefined, undefined, undefined, [3]]);
  });

  it("keeps a segment's published points and drops malformed ones (owner 18/12/2026)", () => {
    const seg = { street: 'Ashley Street', fromStreet: 'Clarendon Street', toStreet: 'Halstead Street', side: 'north', suburb: 'South Melbourne' };
    const pts = [{ lat: -37.8312, lng: 144.9581 }, { lat: -37.8318, lng: 144.9562 }];
    const [ok] = parseBackup(file([{ ...timed(), segment: { ...seg, points: pts } }])).lists;
    expect(ok?.type === 'timed' && ok.segment.points).toEqual(pts);
    const [bad] = parseBackup(file([{ ...timed(), segment: { ...seg, points: [{ lat: 'x', lng: 1 }, { lat: 0, lng: 0 }, { lat: 95, lng: 144 }] } }])).lists;
    expect(bad?.type === 'timed' && 'points' in bad.segment).toBe(false);
  });

  it('keeps a parking area number and drops a malformed one', () => {
    const [ok] = parseBackup(file([{ ...timed(), payment: { parkingArea: '637', easyPark: [], payStay: [] } }])).lists;
    expect(ok?.type === 'timed' && ok.payment?.parkingArea).toBe('637');
    const [bad] = parseBackup(file([{ ...timed(), payment: { parkingArea: 637, easyPark: [], payStay: [] } }])).lists;
    expect(bad?.type === 'timed' && bad.payment).toEqual({ easyPark: [], payStay: [] });
  });

  it('keeps valid paid-parking data, moving a meter stored with its zone (older backups) into meters', () => {
    const payment = { easyPark: ['010'], payStay: [{ zone: '020', meter: '03' }, { zone: '020', meter: '04' }] };
    const [list] = parseBackup(file([{ ...timed(), payment }])).lists;
    expect(list?.type === 'timed' && list.payment).toEqual({
      easyPark: ['010'],
      payStay: [{ zone: '020' }],
      meters: [{ id: '03', easyPark: [], payStay: ['020'] }, { id: '04', easyPark: [], payStay: ['020'] }],
    });
  });

  it('keeps meters and restriction payment links, dropping links to numbers the list does not have', () => {
    const payment = { easyPark: [], payStay: [{ zone: '33883296' }, { zone: '33883294' }], meters: [{ id: 'GLP1', easyPark: [], payStay: ['33883296'] }, { id: 'SEG', easyPark: 5, payStay: null }, { id: 3 }] };
    const restrictions = [
      { ...timed().restrictions[0]!, id: 'a', paidBy: { easyPark: ['999'], payStay: ['33883296', 7] } },
      { ...timed().restrictions[0]!, id: 'b', paidBy: { easyPark: ['999'], payStay: [] } },
    ];
    const [list] = parseBackup(file([{ ...timed(), payment, restrictions }])).lists;
    if (list?.type !== 'timed') throw new Error('timed list expected');
    expect(list.payment?.meters).toEqual([{ id: 'GLP1', easyPark: [], payStay: ['33883296'] }, { id: 'SEG', easyPark: [], payStay: [] }]);
    expect(list.restrictions.map((r) => r.paidBy)).toEqual([{ easyPark: [], payStay: ['33883296'] }, undefined]);
  });

  it('treats a missing payment as none and a non-array allowListIds as empty', () => {
    expect(sanitisePayment(undefined)).toBeUndefined();
    const [list] = parseBackup(file([{ ...timed(), allowListIds: 'allow-1' }])).lists;
    expect(list?.type === 'timed' && list.allowListIds).toEqual([]);
  });
});

describe('geo fix selection', () => {
  const fix = (timestamp: number, accuracy: number): GeoFix => ({
    latitude: 0, longitude: 0, accuracy, altitude: null, altitudeAccuracy: null, heading: null, speed: null, timestamp,
  });

  it('ignores fixes produced after the frame when a cutoff is given', () => {
    const g = new GeoTracker();
    (g as unknown as { recent: GeoFix[] }).recent = [fix(1_000, 12), fix(2_500, 3)];
    expect(g.bestRecent(2_000)?.accuracy).toBe(3);
    expect(g.bestRecent(2_000, 2_000)?.accuracy).toBe(12);
  });
});

describe('backup: patrol zone, RPA and dismissed captures', () => {
  const dismissed = (id: string): DismissedCapture => ({
    id,
    plate: 'LAWS',
    ocrText: 'LAWS',
    ocrEngine: 'patrol',
    intendedListId: 'L1',
    intendedListName: 'york_784',
    meta: { capturedAt: 1_795_211_529_148, capturedAtLocal: '2026-11-21T08:52:09.148+11:00', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test' },
    image: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }),
    thumb: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }),
    sha256: 'abc',
    createdAt: 1_795_211_600_000,
  });

  beforeEach(async () => {
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
  });

  it('keeps patrol zone and RPA text, drops anything else', () => {
    const [ok] = parseBackup(file([{ ...timed(), patrolZone: '14', patrolZoneName: 'Flagstaff', rpa: '12' }])).lists;
    expect(ok?.type === 'timed' && [ok.patrolZone, ok.patrolZoneName, ok.rpa]).toEqual(['14', 'Flagstaff', '12']);
    const [bad] = parseBackup(file([{ ...timed(), patrolZone: 7, rpa: { x: 1 } }])).lists;
    expect(bad?.type === 'timed' && [bad.patrolZone, bad.rpa]).toEqual([undefined, undefined]);
  });

  it('leaves dismissed captures out unless asked, and round-trips them when included', async () => {
    await saveDismissed(dismissed('d1'));
    const without = JSON.parse(await (await createBackup(false, 'test')).text());
    expect(without.includesDismissed).toBe(false);
    expect(without.dismissed).toEqual([]);

    const withText = await (await createBackup(false, 'test', { includeDismissed: true })).text();
    const parsed = JSON.parse(withText);
    expect(parsed.includesDismissed).toBe(true);
    expect(parsed.dismissed[0].image).toMatch(/^data:image\/jpeg;base64,/);

    await clearDismissed();
    const r = await restoreBackup(withText, true);
    expect(r.dismissed).toBe(1);
    const [back] = await getDismissed();
    expect(back?.plate).toBe('LAWS');
    expect(new Uint8Array(await back!.image.arrayBuffer())).toEqual(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
  });

  it('round-trips both ticket photos and drops legacy missing bytes without losing the checks', async () => {
    const evidence = dismissed('ticket');
    const makePayment = (byte: number): PaymentCheck => ({
      status: 'paid', source: 'ticket', paidTo: 19, checkedAt: 42, checkedBy: '04471',
      ticketPhoto: { image: new Blob([new Uint8Array([byte])], { type: 'image/jpeg' }), sha256: String(byte).repeat(64), capturedAt: 42 },
    });
    const scan: ScanRecord = {
      id: evidence.id, listId: 'L1', observationId: null, plate: evidence.plate, key: evidence.plate,
      ocrText: evidence.ocrText, ocrConfidence: null, corrected: false, outcome: 'recorded', meta: evidence.meta,
      image: evidence.image, thumb: evidence.thumb, sha256: evidence.sha256, createdAt: evidence.createdAt,
      payment: makePayment(1), paymentAlt: makePayment(2),
    };
    await saveScan(scan);
    const text = await (await createBackup(true, 'test')).text();
    await restoreBackup(text, false);
    const restored = await getScan(scan.id);
    const checks = [restored?.payment, restored?.paymentAlt];
    for (const [i, p] of checks.entries()) {
      expect(p?.ticketPhoto).toMatchObject({ capturedAt: 42, sha256: String(i + 1).repeat(64) });
      expect([...new Uint8Array(await p!.ticketPhoto!.image.arrayBuffer())]).toEqual([i + 1]);
    }
    const legacy = JSON.parse(text);
    legacy.scans[0].payment.ticketPhoto.image = {};
    legacy.scans[0].paymentAlt.ticketPhoto.image = 'data:image/jpeg;base64,bad!';
    const imported = parseBackup(JSON.stringify(legacy)).scans[0];
    expect(imported?.payment?.status).toBe('paid');
    expect(imported?.payment?.ticketPhoto).toBeUndefined();
    expect(imported?.paymentAlt?.ticketPhoto).toBeUndefined();
  });

  it('restores a restriction report and its photo without requeueing reports already delivered', async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const pending = buildReport({ list: timed(), side: 'south', note: 'Sign photo', officerNumber: '4471',
      photo: { image: new Blob([bytes], { type: 'image/jpeg' }), sha256: 'a'.repeat(64), capturedAt: 123 }, location: null });
    if ('error' in pending) throw new Error(pending.error);
    const delivered = { ...pending, id: 'already-sent' };
    await saveRestrictionReport(pending);
    await saveRestrictionReport(delivered);
    const sent = (await getOutbox()).find((row) => row.id === delivered.id)!;
    await removeOutbox(sent.key, sent.queuedAt);

    const listsOnly = await (await createBackup(false, 'test')).text();
    expect(parseBackup(listsOnly).restrictionReports).toBeUndefined();
    await restoreBackup(listsOnly, false);
    expect(await getRestrictionReport(pending.id)).toBeDefined();

    const full = await (await createBackup(true, 'test')).text();
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    await restoreBackup(full, false);
    const restored = (await getRestrictionReport(pending.id))!;
    expect(await reportJson(restored)).toEqual(await reportJson(pending));
    expect(await getRestrictionReport(delivered.id)).toBeDefined();
    expect(await getOutbox()).toEqual([expect.objectContaining({ kind: 'restrictionReport', id: pending.id })]);
  });

  it('restores a missing-list report (decision 3c), which names no list', async () => {
    const r = buildMissingListReport({ street: 'Acland Street', fromStreet: 'Barkly St', toStreet: 'Carlisle St', suburb: 'St Kilda', side: 'east', note: '', officerNumber: '4471',
      photo: { image: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }), sha256: 'b'.repeat(64), capturedAt: 9 }, location: null });
    if ('error' in r) throw new Error(r.error);
    await saveRestrictionReport(r);
    const full = await (await createBackup(true, 'test')).text();
    await closeDb();
    await new Promise<void>((res) => { const d = indexedDB.deleteDatabase('platewatch'); d.onsuccess = () => res(); d.onerror = () => res(); });
    await restoreBackup(full, false);
    const restored = (await getRestrictionReport(r.id))!;
    expect(restored.kind).toBe('missing_list');
    expect(await reportJson(restored)).toEqual(await reportJson(r));
  });

  it('drops malformed dismissed entries', () => {
    const text = JSON.stringify({ schema: BACKUP_SCHEMA, version: 1, lists: [], observations: [], scans: [],
      includesDismissed: true, dismissed: [{ id: 'x', image: 'nope', thumb: 'nope', meta: {} }, null] });
    expect(parseBackup(text).dismissed).toEqual([]);
  });

  it('replacing from a backup without dismissed captures keeps the ones on the device', async () => {
    await saveDismissed(dismissed('d1'));
    await restoreBackup(await (await createBackup(false, 'test')).text(), false);
    expect(await getDismissed()).toHaveLength(1);
  });
});

describe('vehicle details from older backups', () => {
  it('moves a hot-list model into notes and a permit free-text vehicle into make', () => {
    const hotList = { id: 'h', type: 'hot', name: 'H', notes: '', createdAt: 0, updatedAt: 0, entries: [{ id: 'x', plate: 'ABC123', risks: [], riskLevel: 'high', make: 'Toyota', model: 'Hilux', bodyType: 'Ute', colour: 'White', notes: 'Seen', addedAt: 0 }] };
    const allowList = { id: 'a', type: 'allow', name: 'A', notes: '', createdAt: 0, updatedAt: 0, entries: [{ id: 'y', plate: 'RES1', vehicle: 'White Corolla' }] };
    const [h, a] = parseBackup(file([hotList, allowList])).lists as unknown as [{ entries: Record<string, unknown>[] }, { entries: Record<string, unknown>[] }];
    expect(h.entries[0]).toMatchObject({ registrationType: '', make: 'Toyota', notes: 'Seen · Model: Hilux' });
    expect(h.entries[0]).not.toHaveProperty('model');
    expect(a.entries[0]).toMatchObject({ make: 'White Corolla' });
    expect(a.entries[0]).not.toHaveProperty('vehicle');
  });
});

describe('plate tags in backups', () => {
  it('restores well-formed tags and drops malformed ones', () => {
    const raw = JSON.parse(file([]));
    raw.flags = [
      { key: 'x', plate: 'abc 123', kind: 'disability', createdAt: 5, sourceScanId: 's1', confirmedDay: '2026-11-16' },
      { plate: 'BAD1', kind: 'vip' },
      { plate: 'EMR1', kind: 'emergency', confirmedDay: 'yesterday' },
    ];
    const { flags } = parseBackup(JSON.stringify(raw));
    expect(flags).toEqual([
      { key: 'ABC123', plate: 'abc 123', kind: 'disability', createdAt: 5, sourceScanId: 's1', confirmedDay: '2026-11-16' },
      { key: 'EMR1', plate: 'EMR1', kind: 'emergency', createdAt: 0, sourceScanId: '', confirmedDay: '' },
    ]);
  });

  it('keeps a permit tag\'s place, so it still applies in its own area after a restore (Codex review)', () => {
    const raw = JSON.parse(file([]));
    raw.flags = [
      { plate: 'PMT1', kind: 'permit', where: { council: 'copp', rpa: '25', junk: 7 } },
      { plate: 'PMT2', kind: 'permit', where: { street: 'Smith St' } },
      { plate: 'PMT3', kind: 'permit', where: 'rpa 25' },
    ];
    const { flags } = parseBackup(JSON.stringify(raw));
    expect(flags?.map((f) => f.where)).toEqual([{ council: 'copp', rpa: '25' }, { street: 'Smith St' }, undefined]);
    expect(flagApplies(flags![0]!, timed({ rpa: 'copp-rpa25' }))).toBe(true);
  });

  it('leaves tags alone when the backup has none', () => {
    expect(parseBackup(file([])).flags).toBeUndefined();
  });

  it('keeps permit vehicle details, area and streets on allow entries and drops malformed ones', () => {
    const entries = [
      { id: 'e1', plate: 'RES1', registrationType: 'private', registrationState: 'NSW', make: 'Toyota', bodyType: 'sedan', colour: 'White', rpa: '7', streets: ['Smith St', 3, ''], permitTypes: ['RSP', 'XX'], council: { code: 'copp' }, address: { streetNumber: '12', street: 'Smith Street' } },
      { id: 'e2', plate: 'RES2', make: 9, rpa: '', streets: 'Smith St' },
    ];
    const [l] = parseBackup(file([{ id: 'a', type: 'allow', name: 'P', notes: '', createdAt: 0, updatedAt: 0, entries }])).lists;
    const [a, b] = (l as unknown as { entries: Record<string, unknown>[] }).entries;
    expect(a).toMatchObject({ registrationType: 'private', registrationState: 'NSW', make: 'Toyota', bodyType: 'sedan', colour: 'White', rpa: '7', streets: ['Smith St'], permitTypes: ['RSP'], council: { code: 'copp' }, address: { streetNumber: '12', street: 'Smith Street' } });
    expect(b).not.toHaveProperty('make');
    expect(b).not.toHaveProperty('rpa');
    expect(b).not.toHaveProperty('streets');
  });

  it('a PKCC permit keeps its community service type after a restore, so it still applies in its area (Codex review)', () => {
    const entries = [{ id: 'e1', plate: 'CLUB01', permitNo: 'PKCC/00077/2026', permitTypes: ['CS', 'FS', 'toString'], rpa: '25', council: { code: 'copp' } }];
    const [l] = parseBackup(file([{ id: 'a', type: 'allow', name: 'P', notes: '', createdAt: 0, updatedAt: 0, entries }])).lists;
    const allowList = l as AllowList;
    expect(allowList.entries[0]!.permitTypes).toEqual(['CS', 'FS']);
    expect(findPermits('CLUB01', timed({ allowListIds: [], rpa: 'copp-rpa25' }), [allowList], Date.UTC(2026, 11, 1))[0]).toMatchObject({ scope: 'applies', basis: 'CS' });
  });
});

describe('full export without one huge string (WebView crash on export with scans)', () => {
  const dismissed = (id: string): DismissedCapture => ({
    id,
    plate: 'LAWS',
    ocrText: 'LAWS',
    ocrEngine: 'patrol',
    intendedListId: 'L1',
    intendedListName: 'york_784',
    meta: { capturedAt: 1_795_211_529_148, capturedAtLocal: '2026-11-21T08:52:09.148+11:00', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test' },
    image: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }),
    thumb: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }),
    sha256: 'abc',
    createdAt: 1_795_211_600_000,
  });
  it('writes scans and dismissed captures as separate parts that still make one valid backup', async () => {
    const base = dismissed('s0');
    for (let i = 0; i < 3; i++) {
      await saveScan({
        id: `export-${i}`, listId: 'L1', observationId: null, plate: `EXP00${i}`, key: `EXP00${i}`,
        ocrText: '', ocrConfidence: null, corrected: false, outcome: 'recorded', meta: base.meta,
        image: base.image, thumb: base.thumb, sha256: base.sha256, createdAt: base.createdAt,
      });
    }
    await saveDismissed(dismissed('d-export-1'));
    await saveDismissed(dismissed('d-export-2'));
    const text = await (await createBackup(true, 'test', { includeDismissed: true })).text();
    const parsed = JSON.parse(text);
    expect(parsed.scans.filter((s: { id: string }) => s.id.startsWith('export-')).map((s: { id: string }) => s.id).sort()).toEqual(['export-0', 'export-1', 'export-2']);
    expect(parsed.scans.every((s: { image: string }) => s.image.startsWith('data:image/jpeg;base64,'))).toBe(true);
    expect(parsed.dismissed.length).toBeGreaterThanOrEqual(2);
    expect(parsed).toMatchObject({ schema: BACKUP_SCHEMA, includesScans: true, includesDismissed: true });
    expect(parseBackup(text).scans.length).toBe(parsed.scans.length);
  });

  it('an empty export is still a valid backup', async () => {
    const parsed = JSON.parse(await (await createBackup(false, 'test')).text());
    expect(parsed).toMatchObject({ schema: BACKUP_SCHEMA, includesScans: false, scans: [], dismissed: [] });
  });
});

describe('restore read a piece at a time (large backup restore)', () => {
  /** A file whose text cannot be read whole: restore must stream it. */
  class StreamOnly extends Blob {
    override text(): Promise<string> { throw new Error('read whole'); }
    override arrayBuffer(): Promise<ArrayBuffer> { throw new Error('read whole'); }
  }
  const capture = (id: string): DismissedCapture => ({
    id, plate: 'STRM01', ocrText: 'STRM01', ocrEngine: 'patrol', intendedListId: 'L1', intendedListName: 'york_784',
    meta: { capturedAt: 1_795_211_529_148, capturedAtLocal: '2026-11-21T08:52:09.148+11:00', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test' },
    image: new Blob([new Uint8Array([0xff, 0xd8, 1, 0xff, 0xd9])], { type: 'image/jpeg' }),
    thumb: new Blob([new Uint8Array([0xff, 0xd8, 2, 0xff, 0xd9])], { type: 'image/jpeg' }),
    sha256: 'abc', createdAt: 1_795_211_600_000,
  });

  it('restores scans, their images and dismissed captures from a file streamed in pieces', async () => {
    const c = capture('stream-1');
    await saveScan({
      id: 'stream-scan', listId: 'L1', observationId: null, plate: c.plate, key: c.plate, ocrText: '', ocrConfidence: null, corrected: false,
      outcome: 'recorded', meta: c.meta, image: c.image, thumb: c.thumb, sha256: c.sha256, createdAt: c.createdAt,
    });
    await saveDismissed(c);
    const file = await createBackup(true, 'test', { includeDismissed: true });
    await clearDismissed();
    const r = await restoreBackup(new StreamOnly([file]), false);
    expect(r.scans).toBeGreaterThanOrEqual(1);
    expect(r.dismissed).toBeGreaterThanOrEqual(1);
    const scan = await getScan('stream-scan');
    expect([...new Uint8Array(await scan!.image.arrayBuffer())]).toEqual([0xff, 0xd8, 1, 0xff, 0xd9]);
    expect([...new Uint8Array(await scan!.thumb.arrayBuffer())]).toEqual([0xff, 0xd8, 2, 0xff, 0xd9]);
    expect((await getDismissed()).map((d) => d.id)).toContain('stream-1');
  });

  it('reads backups made before this build (scans before dismissed, tags after)', async () => {
    const old = JSON.stringify({
      schema: BACKUP_SCHEMA, version: 1, exportedAt: '2026-11-30T00:00:00Z', appVersion: '1.1.0', includesScans: true,
      lists: [timed({ id: 'old-list' })], observations: [],
      scans: [{ id: 'old-scan', listId: 'old-list', observationId: null, plate: 'OLD001', key: 'OLD001', meta: { capturedAt: 1 }, image: 'data:image/jpeg;base64,/9j/2Q==', thumb: 'data:image/jpeg;base64,/9j/2Q==' }],
      includesDismissed: false, dismissed: [],
      flags: [{ plate: 'OLD001', kind: 'disability', createdAt: 1, sourceScanId: 'old-scan', confirmedDay: '2026-11-30' }],
    });
    const r = await restoreBackup(new StreamOnly([old]), false);
    expect(r).toEqual({ lists: 1, scans: 1, dismissed: 0, tags: 1 });
    expect((await getScan('old-scan'))?.plate).toBe('OLD001');
  });

  it('stops on a file that is not a backup, and reports a broken one as not valid JSON', async () => {
    await expect(restoreBackup(new StreamOnly([JSON.stringify({ schema: 'other', scans: [] })]), true)).rejects.toThrow('Not a PlateWatch backup file.');
    await expect(restoreBackup(new StreamOnly(['{"schema":"platewatch.backup","scans":[{"id":']), true)).rejects.toThrow('File is not valid JSON.');
  });
});

describe('WS7: accepted permit areas in a backup', () => {
  it('keeps area codes (upper case, no repeats, not the own area) and drops anything else', () => {
    const [l] = parseBackup(file([{ ...timed(), rpa: '23', acceptedAreas: ['24', '23b', '24', '23', 'x', 7, '24B'] }])).lists;
    expect(l).toMatchObject({ rpa: '23', acceptedAreas: ['24', '23B', '24B'] });
    const [none] = parseBackup(file([{ ...timed(), rpa: '23', acceptedAreas: 'nope' }])).lists;
    expect(none).not.toHaveProperty('acceptedAreas');
  });
  it('a restored boundary kerb accepts its other areas', () => {
    const [l] = parseBackup(file([{ ...timed(), externalId: 'copp-seg-1', rpa: '23', acceptedAreas: ['24'], allowListIds: [] }])).lists;
    const a = { id: 'p', type: 'allow', name: 'P', notes: '', createdAt: 0, updatedAt: 0, entries: [{ id: 'e', plate: 'BRD001', key: 'BRD001', label: '', permitNo: 'PKRP/09998/2026', rpa: '24', council: { code: 'copp' }, validFrom: '2026-01-01', validTo: '2026-12-31', addedAt: 0 }] };
    expect(findPermits('BRD001', l as never, [a as never], Date.UTC(2026, 11, 21))[0]?.scope).toBe('applies');
  });
});
