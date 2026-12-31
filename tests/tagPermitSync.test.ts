/**
 * PR #25 review: a handset updated before its server. A server from before PX2 keeps a disability
 * tag but drops its permit details while answering success, and refuses PX2: such tags stay queued
 * on the handset, unsent, until the server says it keeps them (/api/health features: tag-permits).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyRemoteFlag, closeDb, getFlag, getOutbox, putFlag, putKv } from '../src/lib/db';
import { holdSync, installBackend, syncNow } from '../src/lib/backend';
import { DEFAULT_SETTINGS, type PlateFlag } from '../src/lib/types';

const URL_ = 'https://old-server.example';
const settings = { ...DEFAULT_SETTINGS, backendUrl: URL_, backendToken: 'dev-token', officerNumber: '4471' };

type Call = { method: string; path: string; body?: unknown };

/** A stub backend: `updated` says whether it is the PX2-aware server. */
function server(state: { updated: boolean; calls: Call[] }) {
  return vi.fn(async (input: string, init: RequestInit = {}) => {
    const path = input.slice(URL_.length);
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    state.calls.push({ method, path, body });
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
    if (path === '/api/health') return json({ ok: true, council: 'test', version: '1', ...(state.updated ? { features: ['tag-permits'] } : {}) });
    if (path === '/api/devices/register') return json({ keyId: 'k1', status: 'approved', council: 'test' });
    if (path === '/api/devices/me') return json({});
    if (path.startsWith('/api/updates')) return json({ cursor: 0, infringements: [] });
    if (path.startsWith('/api/tags/removals')) return json({ removals: [], receiptCursor: 0 });
    if (path.startsWith('/api/tags?')) return json({ tags: [], cursor: 0, more: false });
    if (path.startsWith('/api/lists?')) return json({ lists: [], cursor: 0, more: false });
    if (path.startsWith('/api/tags/') && method === 'PUT') {
      if (!state.updated && body?.kind === 'px2') return json({ error: 'tag', message: 'Plate and kind required.' }, 400);
      return json({ key: path.split('/')[3], removed: false, ...(state.updated ? { permits: true } : {}) });
    }
    if (path === '/api/sync') return json({ rejected: [] });
    return json({});
  });
}

const tag = (key: string, patch: Partial<PlateFlag>): PlateFlag => ({ key, plate: key, kind: 'disability', createdAt: 10, sourceScanId: '', confirmedDay: '', ...patch });
const queuedFlags = async () => (await getOutbox()).filter((o) => o.kind === 'flag').map((o) => o.id).sort();
const tagPuts = (calls: Call[]) => calls.filter((c) => c.method === 'PUT' && c.path.startsWith('/api/tags/')).map((c) => c.path.split('/')[3]).sort();

beforeEach(async () => {
  await closeDb();
  await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
  installBackend(() => settings);
  holdSync(false);
});
afterEach(() => vi.unstubAllGlobals());

describe('permit tags and a server from before PX2', () => {
  it('waits, unsent, for the server update; then sends them with their details', async () => {
    const state = { updated: false, calls: [] as Call[] };
    vi.stubGlobal('fetch', server(state));
    await putFlag(tag('DIS001', { permit: { state: 'NSW', expires: '2027-06-30' }, source: 'manual' }));
    await putFlag(tag('PX2001', { kind: 'px2', source: 'manual' }));
    await putFlag(tag('SCAN01', { sourceScanId: 'scan-1' }));
    await syncNow();
    // The plain tag from a scan goes up; the permit tags are not sent to the old server at all.
    expect(tagPuts(state.calls)).toEqual(['SCAN01']);
    expect(await queuedFlags()).toEqual(['DIS001', 'PX2001']);
    const waiting = (await getOutbox()).find((o) => o.id === 'DIS001');
    expect(waiting?.rejected).toBeFalsy();
    expect(waiting?.lastError).toMatch(/server must be updated/);

    // The server is updated (the handset asks again once its 5-minute answer is stale).
    state.updated = true;
    state.calls = [];
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301_000);
    await syncNow();
    expect(tagPuts(state.calls)).toEqual(['DIS001', 'PX2001']);
    expect(state.calls.find((c) => c.path === '/api/tags/DIS001')?.body).toMatchObject({ permit: { state: 'NSW', expires: '2027-06-30' }, source: 'manual' });
    expect(await queuedFlags()).toEqual([]);
  });

  it('a tag the server took without acknowledging its details stays queued', async () => {
    const state = { updated: true, calls: [] as Call[] };
    const ok = server(state);
    // Health says yes, but the PUT answers like an older server (no permits acknowledgement).
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith('/api/tags/DIS002') && init?.method === 'PUT') return new Response(JSON.stringify({ key: 'DIS002', removed: false }), { status: 200 });
      return ok(input, init);
    }));
    await putFlag(tag('DIS002', { permit: { expires: '2027-01-31' } }));
    await syncNow();
    expect(await queuedFlags()).toEqual(['DIS002']);
  });
});

describe('visitor permit tags (owner 29/12/2026)', () => {
  const visitor = tag('VST001', { kind: 'visitor', createdAt: 20, sourceScanId: 's', where: { council: 'copp', rpa: '25' } });

  it('wait, unsent, for a server that knows them', async () => {
    const state = { updated: true, calls: [] as Call[] };
    vi.stubGlobal('fetch', server(state));
    await putFlag(visitor);
    await syncNow();
    expect(tagPuts(state.calls)).toEqual([]);
    expect((await getOutbox()).find((o) => o.id === 'VST001')?.lastError).toMatch(/server must be updated/);
  });

  it('are asked for from the start after the update, whatever the old cursor had passed', async () => {
    const state = { updated: true, calls: [] as Call[] };
    vi.stubGlobal('fetch', server(state));
    await putKv(`backendTagChangeCursorPx2:${URL_}`, 40);
    await syncNow();
    expect(state.calls.find((c) => c.path.startsWith('/api/tags?'))?.path).toBe('/api/tags?after=0&kinds=px2,visitor');
  });

  it('give way to the tag the server kept', async () => {
    const state = { updated: true, calls: [] as Call[] };
    const inner = server(state);
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith('/api/health')) return new Response(JSON.stringify({ ok: true, features: ['tag-permits', 'visitor-tags'] }), { status: 200 });
      if (input.endsWith('/api/tags/VST001') && init?.method === 'PUT') return new Response(JSON.stringify({ key: 'VST001', removed: false, permits: true, visitors: true, kept: { key: 'VST001', plate: 'VST001', kind: 'emergency', createdAt: 10, confirmedDay: '', sourceScanId: '' } }), { status: 200 });
      return inner(input, init);
    }));
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 700_000);
    await putFlag(visitor);
    await syncNow();
    expect(await getFlag('VST001')).toMatchObject({ kind: 'emergency' });
    expect(await queuedFlags()).toEqual([]);
  });

  it('from another handset never replace a tag of another kind held here', async () => {
    await putFlag(tag('VST001', { kind: 'emergency' }));
    expect(await applyRemoteFlag(visitor)).toBe(false);
    expect(await getFlag('VST001')).toMatchObject({ kind: 'emergency' });
  });
});

describe('a sync requested while one is running (CI 11/12/2026)', () => {
  it('resolves only once the caller\'s change has been sent', async () => {
    const state = { updated: true, calls: [] as Call[] };
    const inner = server(state);
    let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    // The first sync has already read the outbox and is mid-send when the second change arrives.
    vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
      if (input.endsWith('/api/tags/FIRST1') && init.method === 'PUT') await gate;
      return inner(input, init);
    }));
    await putFlag(tag('FIRST1', { sourceScanId: 'scan-1' }));
    const first = syncNow();
    await vi.waitFor(() => expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.some(([u]) => String(u).endsWith('/api/tags/FIRST1'))).toBe(true));
    await putFlag(tag('SECOND', { sourceScanId: 'scan-2' }));
    const second = syncNow();
    release();
    await second;
    expect(tagPuts(state.calls)).toEqual(['FIRST1', 'SECOND']);
    await first;
  });
});
