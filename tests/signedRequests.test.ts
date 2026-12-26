/**
 * Signed handset requests, and what a handset may do (owner 26/12/2026; Codex review of the same day).
 * Every route that identifies a handset needs that handset's own signature; nothing unsigned is taken.
 */
import 'fake-indexeddb/auto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import { createPool, migrate, type Db } from '../server/db';
import { attachPrincipal } from '../server/principal';
import type { SafetyConfig } from '../server/safety';
import { SIGNATURE_WINDOW_MS } from '../server/signedRequest';
import { signedHeaders } from '../src/lib/requestSignature';
import { newHandset } from './handset';

const URL_ = process.env.PLATEWATCH_TEST_DATABASE_URL;
const DEVICE = 'device-token-for-tests-0123456789';
const CONSOLE = 'console-token-for-tests-0123456789';
const SAFETY: SafetyConfig = { timeZone: 'Australia/Melbourne', defaultBranch: 'parking', hotAckSeconds: 60, watchdogGraceSeconds: 20, radioEscalateSeconds: 0 };
type Key = Awaited<ReturnType<typeof newHandset>>;
const uuid = () => crypto.randomUUID();

describe.runIf(!!URL_)('signed handset requests (PostgreSQL)', () => {
  const admin = URL_ ? new pg.Pool({ connectionString: URL_, max: 1 }) : (undefined as unknown as pg.Pool);
  const schema = `platewatch_sig_${randomBytes(5).toString('hex')}`;
  let db: Db;
  let server: Server;
  let base = '';
  /** Handset sign-in on: `signedIn` says whether someone is. */
  let accounts: Server;
  let accountsBase = '';
  let signedIn = false;
  let own: Key;
  let colleague: Key;

  const serve = async (listsLocal: boolean, attach?: (req: import('node:http').IncomingMessage) => void) => {
    const app = createApp(db, { council: 'com', deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', safety: SAFETY, listsLocal });
    const s = createServer((req, res) => { attach?.(req); void app(req, res); });
    await new Promise<void>((r) => s.listen(0, r));
    return s;
  };
  const urlOf = (s: Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  const add = async (status: string, officer: string) => {
    const k = await newHandset();
    await db.query('insert into devices (key_id, public_jwk, officer_number, status) values ($1,$2,$3,$4)', [k.keyId, JSON.stringify(k.publicJwk), officer, status]);
    return k;
  };
  const headersOf = (officer: string) => ({ Authorization: `Bearer ${DEVICE}`, 'X-Officer-Number': officer, 'Content-Type': 'application/json' });
  const raw = async (method: string, path: string, headers: Record<string, string>, body?: string, at = base) => {
    const res = await fetch(at + path, { method, headers, body });
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : null) as Record<string, any> };
  };
  const sign = (k: Key, method: string, path: string, o: { officer?: string; body?: string; time?: number } = {}) =>
    signedHeaders(k, { method, target: path, headers: headersOf(o.officer ?? '4471'), body: o.body, time: o.time });
  const as = async (k: Key, method: string, path: string, o: { officer?: string; body?: unknown; time?: number; at?: string } = {}) => {
    const body = o.body === undefined ? undefined : JSON.stringify(o.body);
    return raw(method, path, await sign(k, method, path, { officer: o.officer, body, time: o.time }), body, o.at ?? base);
  };

  beforeAll(async () => {
    await admin.query(`create schema "${schema}"`);
    db = createPool(URL_!, { searchPath: schema });
    await migrate(db);
    server = await serve(false);
    base = urlOf(server);
    accounts = await serve(true, (req) => { if (signedIn) attachPrincipal(req, { userId: '00000000-0000-4000-8000-000000004471', contextId: 'c', name: 'Officer 4471', officerNumber: '4471', role: 'OFFICER' }); });
    accountsBase = urlOf(accounts);
    own = await add('approved', '4471');
    colleague = await add('approved', '5123');
  });
  afterAll(async () => {
    for (const s of [server, accounts]) await new Promise((r) => s?.close(r));
    await db?.end();
    await admin?.query(`drop schema if exists "${schema}" cascade`);
    await admin?.end();
  });

  it('the access token and a known key id are not enough: every handset route needs the signature', async () => {
    const unsigned = { ...headersOf('4471'), 'X-Device-Key': own.keyId };
    const id = uuid();
    const routes: [string, string, unknown?][] = [
      ['GET', '/api/offences'], ['GET', '/api/devices/me'], ['GET', '/api/alerts/live'], ['GET', '/api/safety/alerts'], ['GET', '/api/hot-profile?plate=ZQF907'],
      ['GET', '/api/lists?after=0'], ['GET', '/api/tags?after=0'], ['GET', '/api/tags/removals'], ['GET', '/api/updates?cursor=0'], ['GET', '/api/plate-history?plate=ZQF907'],
      ['GET', '/api/payments/lookup?area=1'], ['GET', '/api/lists/mode'],
      ['POST', '/api/devices/register', { publicJwk: own.publicJwk }], ['POST', '/api/sync', { scans: [] }], ['POST', '/api/infringements/statements', {}],
      ['PUT', '/api/evidence/s1', {}], ['PUT', '/api/tags/ZQF907', {}], ['PUT', '/api/lists/l1', {}],
      ['POST', '/api/hot-hits', {}], ['POST', `/api/hot-hits/${id}/response`, {}], ['POST', '/api/alerts/soft-code1', {}], ['POST', '/api/code1', { id }],
      ['POST', `/api/code1/${id}/location`, {}], ['POST', `/api/code1/${id}/cancel`, {}], ['POST', `/api/alerts/${id}/receipt`, {}],
      ['POST', '/api/safety/hot-list-hits', {}], ['POST', '/api/safety/code1', {}], ['POST', `/api/safety/code1/${id}/location`, {}], ['POST', `/api/safety/code1/${id}/cancel`, {}],
    ];
    for (const [method, path, body] of routes) {
      const out = await raw(method, path, unsigned, body === undefined ? undefined : JSON.stringify(body));
      expect([method, path, out.status, out.json.error]).toEqual([method, path, 401, 'signature_required']);
      expect(out.json.message).toMatch(/Update PlateWatch.*radio/);
    }
    expect((await db.query('select 1 from alerts')).rowCount).toBe(0);
  });

  it('a signature covers the method, address, query, officer, session, council branch, key and body: changing any is refused', async () => {
    const path = '/api/tags/SIG001';
    const body = JSON.stringify({ plate: 'SIG001', kind: 'emergency', createdAt: Date.now() });
    const refused = async (change: (h: Record<string, string>) => void, method = 'PUT', to = path, sent = body) => {
      const h = await sign(own, 'PUT', path, { body });
      change(h);
      const out = await raw(method, to, h, sent);
      expect([out.status, out.json.error]).toEqual([401, 'signature']);
    };
    await refused(() => undefined, 'PUT', '/api/tags/SIG002');
    await refused(() => undefined, 'PUT', `${path}?x=1`);
    await refused(() => undefined, 'POST', `${path}/remove`);
    await refused((h) => { h['X-Officer-Number'] = '5123'; });
    await refused((h) => { h['X-PlateWatch-Session'] = 'a'.repeat(64); });
    await refused((h) => { h['X-CivicMAPS-Context'] = uuid(); });
    await refused((h) => { h['Idempotency-Key'] = uuid(); });
    await refused((h) => { h['X-Signature-Time'] = String(Date.now() + 5); });
    await refused((h) => { h['X-Signature-Nonce'] = 'A'.repeat(22); });
    await refused((h) => { h['X-Signature'] = h['X-Signature']!.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')); });
    await refused((h) => { h['X-Signature'] = 'not base64 !'; });
    await refused((h) => { h['X-Device-Public-Key'] = 'x.y'; });
    // Another body, with or without its own hash.
    await refused(() => undefined, 'PUT', path, body.replace('emergency', 'disability'));
    await refused((h) => { h['X-Signature-Body'] = '0'.repeat(64); });
    // Signed by a colleague's handset, or by a new key, but naming this one.
    for (const other of [colleague, await newHandset()]) {
      const h = await sign(other, 'PUT', path, { body });
      const out = await raw('PUT', path, { ...h, 'X-Device-Key': own.keyId }, body);
      expect([out.status, out.json.error]).toEqual([401, 'signature']);
    }
    expect((await db.query("select 1 from plate_tags where key like 'SIG%'")).rowCount).toBe(0);
    expect((await raw('PUT', path, await sign(own, 'PUT', path, { body }), body)).status).toBe(200);
  });

  it('a correct signature does not replace the access token', async () => {
    const h = await sign(own, 'GET', '/api/devices/me');
    expect((await raw('GET', '/api/devices/me', { ...h, Authorization: 'Bearer wrong' })).json.error).toBe('unauthorised');
  });

  it('a request is taken once, and only within five minutes; a clock refusal gives the server time', async () => {
    const h = await sign(own, 'GET', '/api/devices/me');
    expect((await raw('GET', '/api/devices/me', h)).status).toBe(200);
    expect((await raw('GET', '/api/devices/me', h)).json.error).toBe('replayed');
    for (const off of [-SIGNATURE_WINDOW_MS - 5000, SIGNATURE_WINDOW_MS + 5000]) {
      const out = await as(own, 'GET', '/api/devices/me', { time: Date.now() + off });
      expect([out.status, out.json.error]).toEqual([401, 'clock']);
      expect(Math.abs(out.json.details.serverTime - Date.now())).toBeLessThan(5000);
    }
    expect((await as(own, 'GET', '/api/devices/me', { time: Date.now() - SIGNATURE_WINDOW_MS + 20_000 })).status).toBe(200);
  });

  it('a wrong clock or a repeat never stops a Code 1, and a repeat raises nothing new; a bad signature still does', async () => {
    const body = JSON.stringify({ id: 'sig-clock', at: Date.now() });
    const h = await sign(own, 'POST', '/api/code1', { body, time: Date.now() - 400 * 86_400_000 });
    expect((await raw('POST', '/api/code1', h, body)).json).toEqual({ id: 'sig-clock', status: 'raised' });
    expect((await raw('POST', '/api/code1', h, body)).json).toEqual({ id: 'sig-clock', status: 'raised' });
    expect((await db.query("select 1 from alerts where kind = 'code1'")).rowCount).toBe(1);
    const other = JSON.stringify({ id: 'sig-forged', at: Date.now() });
    expect((await raw('POST', '/api/code1', h, other)).json.error).toBe('signature');
    expect((await db.query("select 1 from alerts where id = 'sig-forged'")).rowCount).toBe(0);
  });

  it('a handset registers only the key it signs with, and the registered key is the one that must sign', async () => {
    const k = await newHandset();
    expect((await as(k, 'POST', '/api/devices/register', { body: { publicJwk: own.publicJwk, officerNumber: '6666' } })).json.error).toBe('device_key');
    expect((await db.query('select officer_number from devices where key_id = $1', [own.keyId])).rows[0].officer_number).toBe('4471');
    expect((await as(k, 'POST', '/api/devices/register', { body: { publicJwk: k.publicJwk, officerNumber: '6666' } })).json).toMatchObject({ keyId: k.keyId, status: 'pending' });
    // Two keys with one short id: the one registered wins.
    await db.query('update devices set public_jwk = $2 where key_id = $1', [k.keyId, JSON.stringify(colleague.publicJwk)]);
    expect((await as(k, 'GET', '/api/devices/me')).json.error).toBe('signature');
  });

  it('only an approved handset reads or sends; waiting and revoked ones see their own status', async () => {
    for (const status of ['pending', 'revoked']) {
      const k = await add(status, '4471');
      expect((await as(k, 'GET', '/api/devices/me')).json.status).toBe(status);
      for (const [method, path, body] of [
        ['GET', '/api/lists?after=0'], ['GET', '/api/tags?after=0'], ['GET', '/api/updates?cursor=0'], ['GET', '/api/hot-profile?plate=ZQF907'], ['GET', '/api/plate-history?plate=ZQF907'],
        ['GET', '/api/payments/lookup?area=1'], ['POST', '/api/sync', { scans: [] }], ['PUT', '/api/tags/NOPE1', { plate: 'NOPE1' }], ['POST', '/api/alerts/sig-clock/receipt', {}],
      ] as [string, string, unknown?][]) {
        const out = await as(k, method, path, { body });
        expect([status, path, out.status, out.json.error]).toEqual([status, path, 403, 'device_not_approved']);
      }
    }
    expect((await as(await newHandset(), 'GET', '/api/lists?after=0')).json.error).toBe('unknown_device');
  });

  it("a handset that is not approved raises, follows and cancels its own Code 1, and sees no colleague's", async () => {
    await as(colleague, 'POST', '/api/code1', { officer: '5123', body: { id: 'sig-colleague', at: Date.now(), location: { lat: -37.81, lng: 144.96 } } });
    for (const status of ['pending', 'revoked']) {
      const k = await add(status, '4471');
      const id = `sig-${status}`;
      expect((await as(k, 'POST', '/api/code1', { body: { id, at: Date.now() } })).status).toBe(200);
      expect((await as(k, 'POST', `/api/code1/${id}/location`, { body: { lat: -37.8, lng: 144.9 } })).json).toEqual({ status: 'active' });
      const live = (await as(k, 'GET', '/api/alerts/live')).json;
      expect([live.own.map((a: { id: string }) => a.id), live.branch_code1]).toEqual([[id], []]);
      expect((await as(k, 'GET', '/api/safety/alerts')).json.alerts.map((a: { id: string }) => a.id)).toEqual([id]);
      // Typing a colleague's number shows nothing more.
      expect(JSON.stringify((await as(k, 'GET', '/api/alerts/live', { officer: '5123' })).json)).not.toContain('sig-colleague');
      expect((await as(k, 'POST', `/api/code1/${id}/cancel`, { body: { reason: 'test' } })).json).toEqual({ status: 'cancelled' });
    }
    expect((await as(own, 'GET', '/api/alerts/live')).json.branch_code1.map((a: { id: string }) => a.id)).toContain('sig-colleague');
  });

  it('with handset sign-in on, a signed-out handset can raise a Code 1 but sees only its own', async () => {
    const at = accountsBase;
    signedIn = false;
    expect((await as(own, 'POST', '/api/code1', { at, body: { id: 'sig-out', at: Date.now() } })).status).toBe(200);
    const out = (await as(own, 'GET', '/api/alerts/live', { at })).json;
    expect(out.own.map((a: { id: string }) => a.id)).toContain('sig-out');
    expect(out.branch_code1).toEqual([]);
    expect(JSON.stringify((await as(own, 'GET', '/api/safety/alerts', { at })).json)).not.toContain('sig-colleague');
    expect((await as(own, 'GET', '/api/lists?after=0', { at })).json.error).toBe('sign_in');
    signedIn = true;
    expect((await as(own, 'GET', '/api/alerts/live', { at })).json.branch_code1.map((a: { id: string }) => a.id)).toContain('sig-colleague');
    expect((await as(own, 'GET', '/api/lists?after=0', { at })).status).toBe(200);
    signedIn = false;
  });

  it("only the handset that raised a Code 1 moves or cancels it, and a closed one takes no more positions", async () => {
    const id = uuid();
    await as(own, 'POST', '/api/code1', { body: { id, at: Date.now() } });
    const positions = async () => (await db.query('select count(*)::int as n from alert_locations where alert_id = $1', [id])).rows[0].n as number;
    const before = await positions();
    const at = { lat: -10, lng: 100 };
    const alias = { location: { latitude: -10, longitude: 100, accuracyMeters: 5 } };
    // A colleague, as themselves and typing this officer's number, on both sets of addresses.
    for (const officer of ['5123', '4471']) {
      expect((await as(colleague, 'POST', `/api/code1/${id}/location`, { officer, body: at })).status).toBe(404);
      expect((await as(colleague, 'POST', `/api/code1/${id}/cancel`, { officer, body: { reason: 'x' } })).status).toBe(403);
      expect((await as(colleague, 'POST', `/api/safety/code1/${id}/location`, { officer, body: alias })).status).toBe(404);
      expect((await as(colleague, 'POST', `/api/safety/code1/${id}/cancel`, { officer, body: { reason: 'x' } })).status).toBe(404);
    }
    expect(await positions()).toBe(before);
    expect((await as(own, 'POST', `/api/code1/${id}/location`, { body: at })).json).toEqual({ status: 'active' });
    expect(await positions()).toBe(before + 1);
    expect((await as(own, 'POST', `/api/code1/${id}/cancel`, { body: { reason: 'in error' } })).json).toEqual({ status: 'cancelled' });
    expect((await as(own, 'POST', `/api/code1/${id}/location`, { body: at })).json).toEqual({ status: 'cancelled' });
    expect(await positions()).toBe(before + 1);
    // Their own signed-in number, on a replacement handset: the officer is proven there.
    const second = uuid();
    await as(own, 'POST', '/api/code1', { body: { id: second, at: Date.now() } });
    signedIn = true;
    expect((await as(await add('approved', '4471'), 'POST', `/api/code1/${second}/cancel`, { at: accountsBase, body: { reason: 'in error' } })).json).toEqual({ status: 'cancelled' });
    signedIn = false;
  });

  it("another handset cannot answer an officer's hot-list hit and so silence their soft Code 1", async () => {
    const id = uuid();
    const hit = { id, plate: 'ZQF907', hotListEntryId: 'e1', scanId: 's', at: Date.now(), officerNumber: '4471' };
    expect((await as(own, 'POST', '/api/hot-hits', { body: { hit } })).status).toBe(200);
    for (const officer of ['5123', '4471']) {
      expect((await as(colleague, 'POST', `/api/hot-hits/${id}/response`, { officer, body: { response: 'safe_clear', hit } })).status).toBe(404);
      expect((await as(colleague, 'POST', `/api/safety/hot-list-hits/${id}/response`, { officer, body: { response: 'safe_clear' } })).status).toBe(404);
    }
    // Nor through the ordinary sync, which carries answers too.
    const answer = { id: uuid(), kind: 'acknowledged', hitId: id, response: 'safe_clear', at: Date.now(), plate: 'ZQF907', hotListEntryId: 'e1', officerNumber: '4471' };
    expect((await as(colleague, 'POST', '/api/sync', { body: { hotEvents: [answer] } })).status).toBe(200);
    expect((await db.query('select response from hot_hits where id = $1', [id])).rows[0].response).toBeNull();
    expect((await as(own, 'POST', `/api/hot-hits/${id}/response`, { body: { response: 'safe_clear' } })).status).toBe(200);
  });

  it('an officer verified by OIDC moves, cancels and answers their own from a second handset (Codex, PR 179)', async () => {
    let officer = '7100';
    const oidc = createApp(db, { council: 'com', corsOrigins: ['*'], version: 'test', safety: SAFETY, listsLocal: true,
      auth: { mode: 'oidc', authenticate: async () => ({ subject: `sub-${officer}`, officerNumber: officer }) as never } });
    const s = createServer((req, res) => void oidc(req, res));
    await new Promise<void>((r) => s.listen(0, r));
    const at = urlOf(s);
    const enrolled = async (n: string) => { const k = await add('approved', n); await db.query('update devices set auth_subject = $2 where key_id = $1', [k.keyId, `sub-${n}`]); return k; };
    try {
      const [one, two, other] = [await enrolled('7100'), await enrolled('7100'), await enrolled('7200')];
      const [id, hitId] = [uuid(), uuid()];
      const hit = { id: hitId, plate: 'ZQF907', hotListEntryId: 'e1', scanId: 's', at: Date.now(), officerNumber: '7100' };
      await as(one, 'POST', '/api/code1', { at, body: { id, at: Date.now() } });
      await as(one, 'POST', '/api/hot-hits', { at, body: { hit } });
      officer = '7200';
      expect((await as(other, 'POST', `/api/code1/${id}/cancel`, { at, officer: '7100', body: { reason: 'x' } })).status).toBe(403);
      expect((await as(other, 'POST', `/api/hot-hits/${hitId}/response`, { at, officer: '7100', body: { response: 'safe_clear', hit } })).status).toBe(404);
      officer = '7100';
      expect((await as(two, 'POST', `/api/hot-hits/${hitId}/response`, { at, body: { response: 'safe_clear', hit } })).status).toBe(200);
      expect((await as(two, 'POST', `/api/code1/${id}/location`, { at, body: { lat: -37.8, lng: 144.9 } })).json).toEqual({ status: 'active' });
      expect((await as(two, 'POST', `/api/code1/${id}/cancel`, { at, body: { reason: 'in error' } })).json).toEqual({ status: 'cancelled' });
    } finally {
      await new Promise((r) => s.close(r));
    }
  });

  it('the app signs what it sends: encoded addresses, a server address with a path, and a wrong handset clock', async () => {
    const backend = await import('../src/lib/backend');
    const signer = await import('../src/lib/signer');
    const { closeDb } = await import('../src/lib/db');
    await closeDb();
    // A proxy that serves the backend under /plate, as a shared host would.
    const proxy = createServer((req, res) => { req.url = req.url!.replace(/^\/plate/, ''); void app(req, res); });
    const app = createApp(db, { council: 'com', deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', safety: SAFETY });
    await new Promise<void>((r) => proxy.listen(0, r));
    const real = Date.now;
    try {
      backend.installBackend(() => ({ backendUrl: `${urlOf(proxy)}/plate/`, backendToken: DEVICE, officerNumber: '4471' }) as never);
      const dev = await backend.registerDevice();
      expect(dev).toMatchObject({ keyId: (await signer.deviceKey()).keyId, status: 'pending' });
      // Waiting: a sync is quiet, and nothing is lost or reported as an error.
      await backend.syncNow();
      expect(backend.backendState().lastError).toBeUndefined();
      await db.query("update devices set status = 'approved' where key_id = $1", [dev.keyId]);
      await backend.syncNow();
      expect(backend.backendState().lastError).toBeUndefined();
      expect(backend.backendState().device?.status).toBe('approved');
      expect(backend.backendState().lastSyncAt).toBeGreaterThan(0);
      // Revoked on the server: the handset learns it at the next sync, even though it was approved.
      await db.query("update devices set status = 'revoked' where key_id = $1", [dev.keyId]);
      await backend.syncNow();
      expect(backend.backendState().device?.status).toBe('revoked');
      await db.query("update devices set status = 'approved' where key_id = $1", [dev.keyId]);
      // The handset's clock is an hour behind the server's: it corrects itself.
      const requests = vi.spyOn(globalThis, 'fetch');
      const sent = async () => { await backend.registerDevice(); const n = requests.mock.calls.length; requests.mockClear(); return n; };
      const serverNow = () => new Error().stack!.includes('server/signedRequest.ts');
      vi.spyOn(Date, 'now').mockImplementation(() => real() - (serverNow() ? 0 : 3_600_000));
      expect(await sent()).toBe(2);
      expect(await sent()).toBe(1);
    } finally {
      vi.restoreAllMocks();
      await new Promise((r) => proxy.close(r));
    }
  });
});
