/**
 * Review 95a76e4, R10: a sync that reaches the server is contact, not delivery. Records the server
 * refused are counted apart, listed for reconciling, never sent again by themselves, and keep the
 * error showing; "all delivered" is recorded only when nothing is left for the server.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeDb, putHotEvent } from '../src/lib/db';
import { backendState, holdSync, installBackend, syncNow } from '../src/lib/backend';
import { DEFAULT_SETTINGS, type HotListEvent, type Settings } from '../src/lib/types';

const A = 'https://a.example';
let settings: Settings;
let sent: string[];
let refuse: Set<string>;
let features: string[];
let tagPuts: string[];

const event = (id: string): HotListEvent => ({ id, kind: 'hit', plate: 'ABC123', key: 'ABC123', hotListId: 'h', hotListEntryId: 'e', at: 1, atLocal: '', officerNumber: '4471', location: null, device: 'test' }) as unknown as HotListEvent;

beforeEach(async () => {
  await closeDb();
  await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
  settings = { ...DEFAULT_SETTINGS, backendUrl: A, backendToken: 'token', officerNumber: '4471' };
  sent = [];
  refuse = new Set();
  features = [];
  tagPuts = [];
  installBackend(() => settings);
  holdSync(false);
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const path = input.slice(A.length);
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (path === '/api/health') return json({ ok: true, council: 'test', version: '1', features });
    if (path.startsWith('/api/tags/') && init.method === 'PUT') { tagPuts.push(path.split('/')[3]!); return json({ key: path.split('/')[3], removed: false, permits: true, fieldPermits: true }); }
    if (path === '/api/devices/register') return json({ keyId: 'k1', status: 'approved', council: 'test' });
    if (path.startsWith('/api/updates')) return json({ cursor: 0, infringements: [] });
    if (path.startsWith('/api/tags/removals')) return json({ removals: [], receiptCursor: 0 });
    if (path.startsWith('/api/tags?')) return json({ tags: [], cursor: 0, more: false });
    if (path.startsWith('/api/lists?')) return json({ lists: [], cursor: 0, more: false });
    if (path === '/api/sync') {
      const ids = ((JSON.parse(String(init.body)) as { hotEvents?: { id: string }[] }).hotEvents ?? []).map((e) => e.id);
      sent.push(...ids);
      return json({ rejected: ids.filter((id) => refuse.has(id)).map((id) => ({ kind: 'hotEvent', id, error: 'Bad hit record.' })) });
    }
    return json({});
  }));
});
afterEach(() => vi.unstubAllGlobals());

it('counts a refused record apart, keeps the error up and does not send it again', async () => {
  refuse.add('bad');
  await putHotEvent(event('ok'));
  await putHotEvent(event('bad'));
  await syncNow();
  const s = backendState();
  expect(s.pending).toBe(0);
  expect(s.refused).toEqual([expect.objectContaining({ key: 'hotEvent:bad', error: 'Bad hit record.' })]);
  expect(s.lastSyncAt).toBeTypeOf('number');
  expect(s.lastDeliveredAt).toBeUndefined();
  expect(s.lastError).toMatch(/1 record\(s\) refused/);
  sent = [];
  await syncNow();
  expect(sent).toEqual([]);
  expect(backendState().lastError).toMatch(/refused/);
  expect(backendState().lastDeliveredAt).toBeUndefined();
});

it('records delivery when nothing is left for the server', async () => {
  await putHotEvent(event('ok'));
  await syncNow();
  const s = backendState();
  expect([s.pending, s.refused, s.lastError]).toEqual([0, [], undefined]);
  expect(s.lastDeliveredAt).toBe(s.lastSyncAt);
});

it('a record refused by another server counts for that server, not this one', async () => {
  refuse.add('bad');
  await putHotEvent(event('bad'));
  await syncNow();
  expect(backendState().refused).toHaveLength(1);
  settings = { ...settings, backendUrl: 'https://b.example' };
  await syncNow();
  expect([backendState().refused, backendState().elsewhere]).toEqual([[], 1]);
});

it('a refused record is sent again or dismissed only when the officer chooses, one at a time', async () => {
  const { resolveRefusedRecord } = await import('../src/lib/backend');
  refuse.add('r1');
  refuse.add('r2');
  await putHotEvent(event('r1'));
  await putHotEvent(event('r2'));
  await syncNow();
  expect(backendState().refused?.map((r) => r.key)).toEqual(['hotEvent:r1', 'hotEvent:r2']);
  refuse.delete('r1');
  sent = [];
  await resolveRefusedRecord('hotEvent:r1', 'retry');
  await syncNow();
  expect(sent).toEqual(['r1']);
  expect(backendState().refused?.map((r) => r.key)).toEqual(['hotEvent:r2']);
  expect(backendState().lastError).toMatch(/refused/);
  await resolveRefusedRecord('hotEvent:r2', 'dismiss');
  expect([backendState().refused, backendState().lastError]).toEqual([[], undefined]);
  sent = [];
  await syncNow();
  expect(sent).toEqual([]);
  expect(backendState().lastDeliveredAt).toBeTypeOf('number');
});

it('review R04: a permit with a date that is not valid waits for a server that keeps the mark', async () => {
  const { putFlag, getOutbox } = await import('../src/lib/db');
  features = ['tag-permits'];
  await putFlag({ key: 'BAD1', plate: 'BAD1', kind: 'px2', createdAt: 1, sourceScanId: '', confirmedDay: '', source: 'manual', permit: { number: 'P1', invalidDate: true } });
  await syncNow();
  expect(tagPuts).toEqual([]);
  expect((await getOutbox()).map((o) => o.key)).toEqual(['flag:BAD1']);
  expect((await getOutbox())[0]?.lastError).toMatch(/date that is not valid/);
  features = ['tag-permits', 'permit-dates'];
  // The server's features are asked again after five minutes.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 301_000 });
  try { await syncNow(); } finally { vi.useRealTimers(); }
  expect(tagPuts).toEqual(['BAD1']);
});
