/**
 * Review 95a76e4, R03: a record queued while connected to one server is sent only to that server.
 * Pointing the handset at another server, before or during a sync, leaves the backlog queued for the
 * first; a record queued with no server connected goes to the next one.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeDb, enqueueAll, getOutbox, putFlag, putHotEvent } from '../src/lib/db';
import { holdSync, installBackend, syncNow } from '../src/lib/backend';
import { DEFAULT_SETTINGS, type HotListEvent, type PlateFlag, type Settings } from '../src/lib/types';

const A = 'https://a.example';
const B = 'https://b.example';
let settings: Settings;
type Call = { server: string; method: string; path: string; body?: { hotEvents?: { id: string }[] } };
let calls: Call[];
let onSync: ((server: string) => void) | undefined;

function stub() {
  return vi.fn(async (input: string, init: RequestInit = {}) => {
    const server = input.startsWith(A) ? A : B;
    const path = input.slice(server.length);
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ server, method, path, body });
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (path === '/api/health') return json({ ok: true, council: 'test', version: '1', features: ['tag-permits'] });
    if (path === '/api/devices/register') return json({ keyId: 'k1', status: 'approved', council: 'test' });
    if (path.startsWith('/api/updates')) return json({ cursor: 0, infringements: [] });
    if (path.startsWith('/api/tags/removals')) return json({ removals: [], receiptCursor: 0 });
    if (path.startsWith('/api/tags?')) return json({ tags: [], cursor: 0, more: false });
    if (path.startsWith('/api/lists?')) return json({ lists: [], cursor: 0, more: false });
    if (path.startsWith('/api/tags/') && method === 'PUT') return json({ key: path.split('/')[3], removed: false, permits: true });
    if (path === '/api/sync') {
      onSync?.(server);
      return json({ rejected: [] });
    }
    return json({});
  });
}

const event = (id: string): HotListEvent => ({ id, kind: 'hit', plate: 'ABC123', key: 'ABC123', hotListId: 'h', hotListEntryId: 'e', at: 1, atLocal: '', officerNumber: '4471', location: null, device: 'test' }) as unknown as HotListEvent;
const tag = (key: string): PlateFlag => ({ key, plate: key, kind: 'disability', createdAt: 10, sourceScanId: 'scan', confirmedDay: '' });
const connect = (url: string) => { settings = { ...DEFAULT_SETTINGS, backendUrl: url, backendToken: url ? 'token' : '', officerNumber: '4471' }; };
const sentEvents = (server: string) => calls.filter((c) => c.server === server && c.path === '/api/sync').flatMap((c) => c.body?.hotEvents?.map((e) => e.id) ?? []);
const tagPuts = (server: string) => calls.filter((c) => c.server === server && c.method === 'PUT' && c.path.startsWith('/api/tags/')).length;

beforeEach(async () => {
  await closeDb();
  await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
  calls = [];
  onSync = undefined;
  connect(A);
  installBackend(() => settings);
  holdSync(false);
  vi.stubGlobal('fetch', stub());
});
afterEach(() => vi.unstubAllGlobals());

it('keeps records queued under one server off another, and sends them when it is back', async () => {
  await syncNow(); // registered with A: records queued now are A's
  await putHotEvent(event('e1'));
  await putFlag(tag('TAG1'));
  connect(B);
  await syncNow();
  expect(sentEvents(B)).toEqual([]);
  expect(tagPuts(B)).toBe(0);
  expect((await getOutbox()).map((o) => [o.key, o.dest]).sort()).toEqual([['flag:TAG1', A], ['hotEvent:e1', A]].sort());
  connect(A);
  await syncNow();
  expect(sentEvents(A)).toEqual(['e1']);
  expect(tagPuts(A)).toBe(1);
  expect(await getOutbox()).toEqual([]);
});

it('stops sending when the server changes halfway through a sync', async () => {
  for (let i = 0; i < 60; i++) await putHotEvent(event(`m${String(i).padStart(2, '0')}`));
  // The first batch of 50 reaches A; the handset is then pointed at B before the rest is sent.
  onSync = (server) => { if (server === A) connect(B); };
  await syncNow();
  expect(sentEvents(A)).toHaveLength(50);
  expect(sentEvents(B)).toEqual([]);
  const left = await getOutbox();
  expect(left).toHaveLength(10);
  expect(left.every((o) => o.dest === A && !o.rejected)).toBe(true);
  onSync = undefined;
  connect(A);
  await syncNow();
  expect(sentEvents(A)).toHaveLength(60);
  expect(await getOutbox()).toEqual([]);
});

it('sends a record queued with no server connected to the next server', async () => {
  connect('');
  await putHotEvent(event('offline'));
  expect((await getOutbox())[0]?.dest).toBe('');
  connect(B);
  await syncNow();
  expect(sentEvents(B)).toEqual(['offline']);
});

it('Send everything sends every record to the server connected now', async () => {
  await putHotEvent(event('e2'));
  connect(B);
  await enqueueAll();
  await syncNow();
  expect(sentEvents(B)).toContain('e2');
  expect(sentEvents(A)).toEqual([]);
});

it('a record delivered to one server and changed later goes to that server, not the one connected now', async () => {
  await putHotEvent(event('d1'));
  await syncNow();
  expect(sentEvents(A)).toEqual(['d1']);
  connect(B);
  await putHotEvent({ ...event('d1'), note: 'changed' } as HotListEvent);
  await syncNow();
  expect(sentEvents(B)).toEqual([]);
  expect((await getOutbox()).map((o) => [o.key, o.dest])).toEqual([['hotEvent:d1', A]]);
  connect(A);
  await syncNow();
  expect(sentEvents(A)).toEqual(['d1', 'd1']);
});

it('rows from before 1.6.7 bind once settings are loaded; with no server connected they are held', async () => {
  const { db, OUTBOX_HELD } = await import('../src/lib/db');
  const { bindLegacyQueue } = await import('../src/lib/backend');
  const legacy = (id: string) => ({ key: `hotEvent:${id}`, kind: 'hotEvent' as const, id, queuedAt: 5, attempts: 0 });
  await putHotEvent(event('l1'));
  await (await db()).put('outbox', legacy('l1'));
  // Not yet bound: a sync leaves it alone.
  await syncNow();
  expect(sentEvents(A)).toEqual([]);
  await bindLegacyQueue();
  await syncNow();
  expect(sentEvents(A)).toEqual(['l1']);
  // Started with no server connected: held, not sent to the next server; Send everything releases it.
  await putHotEvent(event('l2'));
  await (await db()).put('outbox', legacy('l2'));
  connect('');
  await bindLegacyQueue();
  expect((await getOutbox()).map((o) => o.dest)).toEqual([OUTBOX_HELD]);
  connect(B);
  await syncNow();
  expect(sentEvents(B)).toEqual([]);
  await enqueueAll();
  await syncNow();
  expect(sentEvents(B)).toContain('l2');
});

it('Send everything also releases held rows of every kind; held records can be sent here or stop being held', async () => {
  const { db, OUTBOX_HELD, OUTBOX_OWN } = await import('../src/lib/db');
  const { releaseHeldRecords } = await import('../src/lib/backend');
  await (await db()).put('outbox', { key: 'service:N1', kind: 'service', id: 'N1', queuedAt: 5, attempts: 0, dest: OUTBOX_HELD });
  await enqueueAll();
  // A notice job keeps its own server (the scope in its id).
  expect((await getOutbox()).find((o) => o.key === 'service:N1')?.dest).toBe(OUTBOX_OWN);
  // Queued for B while connected to A: held. "Send them here" moves only those to A; "stop holding" drops them.
  await (await db()).put('outbox', { key: 'hotEvent:h1', kind: 'hotEvent', id: 'h1', queuedAt: 6, attempts: 0, dest: B });
  await (await db()).put('outbox', { key: 'hotEvent:h2', kind: 'hotEvent', id: 'h2', queuedAt: 7, attempts: 0, dest: OUTBOX_HELD });
  holdSync(true);
  expect(await releaseHeldRecords('here')).toBe(2);
  expect((await getOutbox()).filter((o) => o.key.startsWith('hotEvent:h')).map((o) => o.dest)).toEqual([A, A]);
  await (await db()).put('outbox', { key: 'hotEvent:h3', kind: 'hotEvent', id: 'h3', queuedAt: 8, attempts: 0, dest: B });
  expect(await releaseHeldRecords('discard')).toBe(1);
  expect((await getOutbox()).some((o) => o.key === 'hotEvent:h3')).toBe(false);
});

it('lists seeded for a new server go to it, though they went to another server before', async () => {
  const { db, enqueueLists, removeOutbox, closeDb: close } = await import('../src/lib/db');
  await (await db()).put('outbox', { key: 'list:L1', kind: 'list', id: 'L1', queuedAt: 5, attempts: 0, dest: A });
  await removeOutbox('list:L1', 5);
  await (await db()).put('lists', { id: 'L1', type: 'hot', name: 'L1', entries: [], createdAt: 1, updatedAt: 1, notes: '' } as never);
  // Reopened: where it went is read back from the database.
  await close();
  connect(B);
  await enqueueLists();
  expect((await getOutbox()).map((o) => [o.key, o.dest])).toEqual([['list:L1', B]]);
});

it('a tag delivered to one server goes to the server connected when it changes again (keyed by plate, not by record)', async () => {
  await putFlag(tag('TAG1'));
  await syncNow();
  expect(tagPuts(A)).toBe(1);
  connect(B);
  await putFlag({ ...tag('TAG1'), createdAt: 11 });
  expect((await getOutbox()).map((o) => [o.key, o.dest])).toEqual([['flag:TAG1', B]]);
});

it('notice jobs keep the server they were signed or queued for, whichever server is bound or connected', async () => {
  const { db, enqueue, bindLegacyOutbox, outboxSummary, putKvsAndQueue, OUTBOX_OWN } = await import('../src/lib/db');
  const { evidenceJob } = await import('../src/lib/signer');
  // Queued with no server connected: not claimed by the next server.
  connect('');
  await enqueue('evidence', evidenceJob(A, 'sX'));
  connect(B);
  await syncNow();
  expect((await getOutbox()).map((o) => [o.kind, o.dest])).toEqual([['evidence', OUTBOX_OWN]]);
  // Waiting for its own server: not held (the held buttons never move or drop a notice job).
  expect(await outboxSummary(B)).toMatchObject({ waiting: 0, elsewhere: 0, notices: 1 });
  expect(await outboxSummary(A)).toMatchObject({ waiting: 1, elsewhere: 0, notices: 0 });
  const { releaseHeldRecords } = await import('../src/lib/backend');
  expect(await releaseHeldRecords('discard')).toBe(0);
  expect((await getOutbox()).length).toBe(1);
  // A void or issue names its server when queued: it waits for A while the handset is on B.
  await putKvsAndQueue([], [{ kind: 'voidRequest', id: 'N9', owner: A }]);
  expect(await outboxSummary(B)).toMatchObject({ waiting: 0, notices: 2 });
  await (await db()).delete('outbox', 'voidRequest:N9');
  // From before 1.6.7: bound to its own scope; a service refused then (voided notice) is moot.
  await (await db()).put('outbox', { key: 'service:N2', kind: 'service', id: `${A}|N2`, queuedAt: 5, attempts: 1, rejected: true, lastError: 'voided' });
  await (await db()).put('outbox', { key: 'infringement:N3', kind: 'infringement', id: 'N3', queuedAt: 6, attempts: 0 });
  await bindLegacyOutbox(B);
  const rows = Object.fromEntries((await getOutbox()).map((o) => [o.key, o]));
  expect(rows['service:N2']).toMatchObject({ dest: OUTBOX_OWN, superseded: true });
  expect(rows['infringement:N3']?.dest).toBe(OUTBOX_OWN);
});

it('an issue or void from before 1.6.7 waits for the server whose key signed it; one signed with a key no longer held is listed as refused', async () => {
  const { db, putKv, outboxSummary } = await import('../src/lib/db');
  const { bindLegacyQueue } = await import('../src/lib/backend');
  await putKv(`signingKey:${A}`, { keyId: 'kA' });
  await putKv('inBundle:N1', { number: 'N1', keyId: 'kA', scanId: 's1' });
  await putKv('inBundle:N2', { number: 'N2', keyId: 'kGone', scanId: 's2' });
  await (await db()).put('outbox', { key: 'voidRequest:N1', kind: 'voidRequest', id: 'N1', queuedAt: 5, attempts: 0 });
  await (await db()).put('outbox', { key: 'infringement:N2', kind: 'infringement', id: 'N2', queuedAt: 6, attempts: 0 });
  connect(B);
  await bindLegacyQueue();
  const rows = Object.fromEntries((await getOutbox()).map((o) => [o.key, o]));
  expect(rows['voidRequest:N1']).toMatchObject({ owner: A });
  expect(rows['infringement:N2']).toMatchObject({ rejected: true });
  expect(await outboxSummary(B)).toMatchObject({ waiting: 0, notices: 1, refused: [expect.objectContaining({ key: 'infringement:N2' })] });
});

it('a list change still waiting for the previous server is sent to the new one when it is seeded', async () => {
  const { db, enqueueLists } = await import('../src/lib/db');
  await (await db()).put('lists', { id: 'L2', type: 'hot', name: 'L2', entries: [], createdAt: 1, updatedAt: 1, notes: '' } as never);
  await (await db()).put('outbox', { key: 'list:L2', kind: 'list', id: 'L2', queuedAt: 5, attempts: 2, dest: A, lastError: 'offline' });
  connect(B);
  expect(await enqueueLists()).toBe(1);
  expect((await getOutbox()).find((o) => o.key === 'list:L2')).toMatchObject({ dest: B, attempts: 0 });
  // Already on its way to this server: left as it is.
  expect(await enqueueLists()).toBe(0);
});

it('a notice signed with no backend set waits for none: listed apart, never as waiting for this server', async () => {
  const { putKvsAndQueue, outboxSummary } = await import('../src/lib/db');
  await putKvsAndQueue([], [{ kind: 'infringement', id: 'N7', owner: '' }, { kind: 'service', id: '|N7' }]);
  expect((await getOutbox()).map((o) => o.owner)).toEqual(['', '']);
  expect(await outboxSummary(A)).toMatchObject({ waiting: 0, notices: 2 });
});

it('Review round 15: records made while the saved server is unverified or held wait for the next verified server', async () => {
  // A typo server: it does not answer as PlateWatch, so this device never registers with it.
  const typo = 'https://typo.example';
  connect(typo);
  await putHotEvent(event('t1'));
  expect((await getOutbox()).map((o) => o.dest)).toEqual(['']);
  // Save and verify holds sync: still not bound, even to a server registered with before.
  connect(A);
  await syncNow();
  holdSync(true);
  await putHotEvent(event('t2'));
  expect((await getOutbox()).find((o) => o.key === 'hotEvent:t2')?.dest).toBe('');
  holdSync(false);
  await syncNow();
  expect(sentEvents(A)).toEqual(expect.arrayContaining(['t1', 't2']));
  expect(await getOutbox()).toEqual([]);
});

it('Review round 16: rows from before 1.6.7 go to the server then saved, though this device has not registered with it yet', async () => {
  const { db } = await import('../src/lib/db');
  const { bindLegacyQueue } = await import('../src/lib/backend');
  const fresh = 'https://fresh.example';
  connect(fresh);
  await putHotEvent(event('f1'));
  await (await db()).put('outbox', { key: 'hotEvent:f1', kind: 'hotEvent' as const, id: 'f1', queuedAt: 5, attempts: 0 });
  await bindLegacyQueue();
  expect((await getOutbox()).find((o) => o.key === 'hotEvent:f1')?.dest).toBe(fresh);
});

it('Review round 18: Send everything binds to the server Settings shows, though it is not verified yet', async () => {
  const fresh = 'https://new.example';
  connect(fresh);
  await putHotEvent(event('s1'));
  expect((await getOutbox()).find((o) => o.key === 'hotEvent:s1')?.dest).toBe('');
  await enqueueAll();
  expect((await getOutbox()).find((o) => o.key === 'hotEvent:s1')?.dest).toBe(fresh);
  // Switching to a verified server does not take them.
  connect(A);
  await syncNow();
  expect(sentEvents(A)).not.toContain('s1');
});
