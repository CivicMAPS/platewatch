/**
 * Shared hot lists (owner 26/12/2026): every council's hot lists reach every council's handsets, with
 * nothing but the plate, vehicle, risk level, risk tags, alert message and council code. Made-up data only.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import { createPool, migrate, type Db } from '../server/db';
import { sharedEntry, type HotListSource } from '../server/sharedHotLists';
import { closeDb, enqueueAll, enqueueLists, getHotLists, getLists, getOutbox, getSharedHotLists } from '../src/lib/db';
import { holdSync, installBackend, syncNow } from '../src/lib/backend';
import { createBackup } from '../src/lib/backup';
import { findHotHits } from '../src/lib/engine';
import { hitPayload } from '../src/lib/hotlist';
import { toSharedHotLists } from '../src/lib/sharedHotLists';
import { DEFAULT_SETTINGS, type Settings } from '../src/lib/types';
import { signedHeaders } from '../src/lib/requestSignature';
import { newHandset } from './handset';

const URL_ = process.env.PLATEWATCH_TEST_DATABASE_URL;
const DEVICE = 'device-token-for-tests-0123456789';
const CONSOLE = 'console-token-for-tests-0123456789';
const SAFETY = { timeZone: 'Australia/Melbourne', defaultBranch: 'parking', hotAckSeconds: 60, watchdogGraceSeconds: 20, radioEscalateSeconds: 0 };

/** An entry holding every private field. */
const entry = (plate: string, o: Record<string, unknown> = {}) => ({
  id: `e-${plate}`, plate, key: plate, risks: ['weapon_sighted'], riskLevel: 'high', registrationType: 'private', make: 'Toyota', bodyType: 'wagon', colour: 'Blue', model: 'PRIVATE model',
  notes: 'PRIVATE notes', alertMessage: 'Do not approach', ownerDescription: 'PRIVATE owner', addedBy: 'PRIVATE 5123', addedAt: 1700000000000, ...o,
});

describe('what of an entry is shared', () => {
  it('only the plate, vehicle, risk level, risk tags and alert message', () => {
    const e = sharedEntry('ctx', 'l1', entry('ABC123', { risks: ['weapon_sighted', 'PRIVATE tag'] }))!;
    expect(e).toEqual({
      id: expect.stringMatching(/^sh-[0-9a-f]{32}$/), plate: 'ABC123', key: 'ABC123', risks: ['weapon_sighted'], riskLevel: 'high',
      registrationType: 'private', make: 'Toyota', bodyType: 'wagon', colour: 'Blue', notes: '', alertMessage: 'Do not approach', addedAt: 0,
    });
    expect(JSON.stringify(e)).not.toContain('PRIVATE');
  });

  it('an unreadable entry is left out, and the same entry in two councils keeps two ids', () => {
    for (const bad of [null, 'x', {}, { plate: '' }, { plate: 42 }]) expect(sharedEntry('ctx', 'l1', bad)).toBeNull();
    expect(sharedEntry('ctx', 'l1', { plate: 'abc 123', riskLevel: 'bogus' })).toMatchObject({ plate: 'ABC123', riskLevel: 'caution' });
    expect(sharedEntry('one', 'l1', entry('ABC123'))!.id).not.toBe(sharedEntry('two', 'l1', entry('ABC123'))!.id);
  });
});

describe('on the handset', () => {
  const A = 'https://a.example';
  const B = 'https://b.example';
  let settings: Settings;
  let shared: Record<string, unknown>;
  let asked: string[];
  const groups = [{ council: 'copp', entries: [sharedEntry('ctx', 'l1', entry('ABC123'))!] }];
  const connect = (url: string) => { settings = { ...DEFAULT_SETTINGS, backendUrl: url, backendToken: 'token', officerNumber: '4471' }; };

  beforeEach(async () => {
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
    asked = [];
    shared = { rev: 'r1', groups };
    connect(A);
    installBackend(() => settings);
    holdSync(false);
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const path = input.slice(A.length);
      const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
      if (path === '/api/health') return json({ ok: true, council: 'com', version: '1', features: ['tag-permits'] });
      if (path === '/api/devices/register') return json({ keyId: 'k1', status: 'approved', council: 'com' });
      if (path.startsWith('/api/updates')) return json({ cursor: 0, infringements: [] });
      if (path.startsWith('/api/tags/removals')) return json({ removals: [], receiptCursor: 0 });
      if (path.startsWith('/api/tags?')) return json({ tags: [], cursor: 0, more: false });
      if (path.startsWith('/api/lists?')) return json({ lists: [], cursor: 0, more: false });
      if (path.startsWith('/api/hot-lists/shared')) {
        asked.push(path.split('rev=')[1]!);
        return input.startsWith(B) ? json({ error: 'not_found', message: 'Not found' }, 404) : json(shared);
      }
      return json({});
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('checks plates against them, and never lists, exports or sends them', async () => {
    await syncNow();
    const hits = findHotHits('ABC123', await getHotLists());
    expect(hits).toMatchObject([{ strength: 'exact', list: { name: 'COPP hot list', sharedBy: 'copp' } }]);
    expect(await getLists()).toEqual([]);
    await enqueueAll();
    await enqueueLists(() => true);
    expect(await getOutbox()).toEqual([]);
    expect(await (await createBackup(true, 'test')).text()).not.toContain('ABC123');
  });

  it("one alert for a plate on several councils' lists: highest risk first, own entry first on a tie", async () => {
    await syncNow();
    const own = (riskLevel: string) => ({ id: 'own', type: 'hot', name: 'Ours', notes: '', createdAt: 0, updatedAt: 0, source: { origin: 'system' }, entries: [{ ...entry('ABC123'), riskLevel }] }) as never;
    const shared = await getSharedHotLists();
    const first = (riskLevel: string) => findHotHits('ABC123', [own(riskLevel), ...shared])[0]!.list.name;
    expect([first('high'), first('extreme'), first('caution')]).toEqual(['Ours', 'Ours', 'COPP hot list']);
  });

  it('asks with the version held; a removal at the other council clears the entry here', async () => {
    await syncNow();
    shared = { rev: 'r1' };
    await syncNow();
    expect(asked).toEqual(['', 'r1']);
    expect(await getSharedHotLists()).toHaveLength(1);
    shared = { rev: 'r2', groups: [] };
    await syncNow();
    expect(findHotHits('ABC123', await getHotLists())).toEqual([]);
  });

  it("never checks plates against another server's shared lists, even before the new server answers (Codex, PR 184)", async () => {
    await syncNow();
    connect(B);
    expect(findHotHits('ABC123', await getHotLists())).toEqual([]);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    await syncNow();
    expect(await getSharedHotLists()).toEqual([]);
    // Back on the first server, still offline: its lists protect the officer again.
    connect(A);
    await syncNow();
    expect(findHotHits('ABC123', await getHotLists())).toHaveLength(1);
  });

  it("does not keep one server's shared lists under another", async () => {
    await syncNow();
    connect(B);
    await syncNow();
    expect(asked).toEqual(['', '']);
    expect(await getSharedHotLists()).toEqual([]);
  });

  it('the hit names the council that listed the vehicle; an own hit names none', () => {
    const [list] = toSharedHotLists(groups);
    const args = { id: 'h1', entry: list!.entries[0]!, scanId: null, at: 1, ackSeconds: 60, officerNumber: '4471', location: null };
    expect(hitPayload({ ...args, list: list! }).entry).toMatchObject({ reportedBy: 'copp', alertMessage: 'Do not approach' });
    expect(hitPayload({ ...args, list: { ...list!, sharedBy: undefined } }).entry).not.toHaveProperty('reportedBy');
  });
});

describe.runIf(!!URL_)('on the server (PostgreSQL)', () => {
  const admin = URL_ ? new pg.Pool({ connectionString: URL_, max: 1 }) : (undefined as unknown as pg.Pool);
  const councils = ['com', 'copp', 'cos'] as const;
  type Council = (typeof councils)[number];
  const schemas = Object.fromEntries(councils.map((c) => [c, `platewatch_shared_${c}_${randomBytes(5).toString('hex')}`])) as Record<Council, string>;
  const dbs = {} as Record<Council, Db>;
  const servers = {} as Record<Council, Server>;
  let mode: HotListSource['mode'] = 'development';
  let key: Awaited<ReturnType<typeof newHandset>>;

  const put = (c: Council, id: string, entries: unknown[], o: { type?: string; source?: string; deleted?: boolean } = {}) => dbs[c].query(
    `insert into lists (id, type, source, body, updated_at, deleted_at, change_no) values ($1,$2,$3,$4,now(),case when $5 then now() end,nextval('list_change_no'))
     on conflict (id) do update set body = excluded.body, deleted_at = excluded.deleted_at, change_no = excluded.change_no`,
    [id, o.type ?? 'hot', o.source ?? 'system', o.deleted ? null : JSON.stringify({ id, name: 'PRIVATE list name', notes: 'PRIVATE', entries }), !!o.deleted]);
  const get = async (c: Council, rev = '', signed = true) => {
    const path = `/api/hot-lists/shared?rev=${rev}`;
    const headers = { Authorization: `Bearer ${DEVICE}`, 'X-Officer-Number': '4471' };
    const res = await fetch(`http://127.0.0.1:${(servers[c].address() as AddressInfo).port}${path}`, { headers: signed ? await signedHeaders(key, { method: 'GET', target: path, headers }) : headers });
    const text = await res.text();
    return { status: res.status, text, json: JSON.parse(text) as { rev: string; groups?: { council: string; entries: { plate: string }[] }[] } };
  };
  const plates = (r: Awaited<ReturnType<typeof get>>) => Object.fromEntries((r.json.groups ?? []).map((g) => [g.council, g.entries.map((e) => e.plate).sort()]));

  beforeAll(async () => {
    key = await newHandset();
    for (const c of councils) {
      await admin.query(`create schema "${schemas[c]}"`);
      dbs[c] = createPool(URL_!, { searchPath: schemas[c] });
      await migrate(dbs[c]);
      const app = createApp(dbs[c], {
        council: c, deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', safety: SAFETY,
        sharedHotLists: () => councils.filter((x) => x !== c).map((x) => ({ contextId: x, council: x, db: dbs[x], mode })),
      });
      servers[c] = createServer((req, res) => void app(req, res));
      await new Promise<void>((r) => servers[c].listen(0, r));
    }
    await dbs.com.query("insert into devices (key_id, public_jwk, officer_number, status) values ($1,$2,'4471','approved')", [key.keyId, JSON.stringify(key.publicJwk)]);
    await put('com', 'own', [entry('OWN111')]);
    await put('copp', 'h1', [entry('COPP11')]);
    await put('copp', 'mine', [entry('OFF111')], { source: 'officer' });
    await put('copp', 'permits', [entry('PRM111')], { type: 'allow' });
    await put('cos', 'h1', [entry('COS111')]);
  });
  afterAll(async () => {
    for (const c of councils) {
      await new Promise((r) => servers[c]?.close(r));
      await dbs[c]?.end();
      await admin.query(`drop schema if exists "${schemas[c]}" cascade`);
    }
    await admin.end();
  });

  it("gives other councils' hot lists only, without a private field", async () => {
    const r = await get('com');
    expect(plates(r)).toEqual({ copp: ['COPP11', 'OFF111'], cos: ['COS111'] });
    expect(r.text).not.toContain('PRIVATE');
    expect(r.text).toContain('weapon_sighted');
  });

  it("leaves officers' own lists out in EnforcementMAPS mode", async () => {
    mode = 'enforcementmaps';
    try { expect(plates(await get('com'))).toEqual({ copp: ['COPP11'], cos: ['COS111'] }); } finally { mode = 'development'; }
  });

  it('sends nothing again until a hot list changes, then an edit or deletion at once', async () => {
    const first = (await get('com')).json.rev;
    expect((await get('com', first)).json).toEqual({ rev: first });
    // A permit list is not shared, so its change is no change here.
    await put('copp', 'permits', [entry('PRM222')], { type: 'allow' });
    expect((await get('com', first)).json).toEqual({ rev: first });
    await put('cos', 'h1', [entry('COS222')]);
    const second = await get('com', first);
    expect(plates(second).cos).toEqual(['COS222']);
    await put('cos', 'h1', [], { deleted: true });
    expect(plates(await get('com', second.json.rev))).toEqual({ copp: ['COPP11', 'OFF111'] });
  });

  describe('authorship (owner 26/12/2026): only the author edits or deletes an entry', () => {
    const staff = async (c: Council, method: string, path: string, body?: unknown, id = 'S1') => {
      const res = await fetch(`http://127.0.0.1:${(servers[c].address() as AddressInfo).port}${path}`, { method, headers: { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': id, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, json: await res.json() as any };
    };
    const from = async (plate: string) => (await staff('com', 'GET', '/api/console/hot-lists/shared')).json.groups.flatMap((g: any) => g.entries).find((e: any) => e.plate === plate);
    const held = async (c: Council, id: string) => (await dbs[c].query('select body, change_no from lists where id = $1', [id])).rows[0];
    beforeAll(async () => {
      for (const [id, role] of [['S1', 'team_supervisor'], ['D1', 'dispatch']]) await dbs.com.query('insert into staff (id, name, role) values ($1,$2,$3)', [id, `Demo ${id}`, role]);
    });

    it("another council's edit becomes its own version; the original is untouched and outlives it", async () => {
      const original = await held('copp', 'h1');
      const seen = await from('COPP11');
      expect(JSON.stringify(seen)).not.toContain('PRIVATE');
      const made = await staff('com', 'POST', '/api/console/hot-lists/branch', { from: seen.id, listId: 'own', entry: { plate: 'ZZZ999', riskLevel: 'extreme', alertMessage: 'Our message', id: 'x' } });
      expect(made).toMatchObject({ status: 200, json: { id: 'own' } });
      const ours = (await held('com', 'own')).body.entries.find((e: any) => e.id === made.json.entryId);
      // The plate stays the original's.
      expect(ours).toMatchObject({ plate: 'COPP11', riskLevel: 'extreme', risks: ['weapon_sighted'], alertMessage: 'Our message', branchOf: 'copp' });
      expect(await held('copp', 'h1')).toEqual(original);
      // One version per plate, and the console is told where it is.
      expect((await from('COPP11')).ours).toEqual({ id: 'own', name: 'PRIVATE list name' });
      expect(await staff('com', 'POST', '/api/console/hot-lists/branch', { from: seen.id, entry: {} })).toMatchObject({ status: 409, json: { error: 'already_ours' } });
      expect((await dbs.com.query("select data from audit_log where action = 'hot_entry_branched'")).rows).toEqual([{ data: { plate: 'COPP11', from: 'copp' } }]);

      // Deleting it removes this council's version only.
      const own = await staff('com', 'GET', '/api/console/lists/own');
      const put = await staff('com', 'PUT', '/api/console/lists/own', { baseUpdatedAt: own.json.updatedAt, list: { name: 'Ours', notes: '', entries: own.json.list.entries.filter((e: any) => e.plate !== 'COPP11') } });
      expect(put.json.removed).toBe(1);
      expect(await held('copp', 'h1')).toEqual(original);
      expect((await from('COPP11')).ours).toBeUndefined();
    });

    it("cannot open, edit or delete the other council's list", async () => {
      const original = await held('copp', 'h1');
      expect((await staff('com', 'GET', '/api/console/lists/h1')).status).toBe(404);
      expect((await staff('com', 'PUT', '/api/console/lists/h1', { baseUpdatedAt: 1, list: { name: 'x', notes: '', entries: [] } })).status).toBe(404);
      await staff('com', 'POST', '/api/console/lists/h1/delete');
      expect((await staff('com', 'POST', '/api/console/lists/delete', { ids: ['h1'] })).json.deleted).toBe(0);
      expect(await held('copp', 'h1')).toEqual(original);
    });

    it('makes a hot list when the council has none; managers only; a gone original is refused', async () => {
      const seen = await from('OFF111');
      expect((await staff('com', 'POST', '/api/console/hot-lists/branch', { from: seen.id, entry: {} }, 'D1')).status).toBe(403);
      expect((await staff('com', 'POST', '/api/console/hot-lists/branch', { from: 'sh-gone', entry: {} })).status).toBe(404);
      const made = await staff('com', 'POST', '/api/console/hot-lists/branch', { from: seen.id, entry: {} });
      expect(made.json.name).toBe('Hot list');
      expect((await held('com', made.json.id)).body).toMatchObject({ type: 'hot', source: { origin: 'system' }, entries: [{ plate: 'OFF111', branchOf: 'copp' }] });
    });
  });

  it('refuses an unsigned request and a handset that is not approved here', async () => {
    const unsigned = await get('com', '', false);
    expect([unsigned.status, unsigned.json.groups]).toEqual([400, undefined]);
    const elsewhere = await get('copp');
    expect(elsewhere.status).toBeGreaterThanOrEqual(400);
    expect(elsewhere.text).not.toContain('OWN111');
  });
});
