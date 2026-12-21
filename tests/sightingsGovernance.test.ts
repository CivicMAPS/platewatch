/**
 * WS2 part A2 (owner 18/12/2026 and 20/12/2026): governance and audit staff search sightings in
 * every branch of their own council, never another council's, against a real PostgreSQL database.
 * A compliance lead gives and revokes the grant (audited); without it, or on a legacy sign-in, the
 * search is refused. Made-up data only; schemas have random names.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccountCli } from '../server/accountCli';
import { createApp } from '../server/app';
import type { Db } from '../server/db';
import { createFront } from '../server/front';
import { createIdentity, type Identity } from '../server/identity';
import type { PhotoStorage } from '../server/photoStorage';
import type { SafetyConfig } from '../server/safety';
import { insertContext, listContexts, openContext, openControl } from '../server/tenancy';

const URL_ = process.env.PLATEWATCH_TEST_DATABASE_URL;
const DEVICE = 'device-token-for-tests-0123456789';
const CONSOLE = 'console-token-for-tests-0123456789';
const SAFETY: SafetyConfig = { timeZone: 'Australia/Melbourne', defaultBranch: 'parking', hotAckSeconds: 60, watchdogGraceSeconds: 20, radioEscalateSeconds: 0 };
const NOW = Date.parse('2026-12-20T10:00:00+11:00');
const hex = () => randomBytes(5).toString('hex');

describe.runIf(!!URL_)('sightings across branches for governance (PostgreSQL)', () => {
  const admin = URL_ ? new pg.Pool({ connectionString: URL_, max: 1 }) : (undefined as unknown as pg.Pool);
  const controlSchema = `platewatch_ctl_${hex()}`;
  const codeA = `a${hex()}`;
  const codeB = `b${hex()}`;
  const ids = { parking: randomUUID(), traffic: randomUUID(), other: randomUUID() };
  const schemas: string[] = [controlSchema];
  const dbs: Record<keyof typeof ids, Db> = {} as never;
  let ctl: Db;
  let identity: Identity;
  let server: Server;
  let base = '';
  const sessions = { lead: '', auditor: '', auditorId: '' };
  // Each branch's photo store (in the server, one prefix of one bucket per context).
  const memoryPhotos = (): PhotoStorage & { files: Map<string, Buffer> } => {
    const files = new Map<string, Buffer>();
    return { files, put: async (k, b) => void files.set(k, b), get: async (k) => { const b = files.get(k); if (!b) throw new Error('missing'); return b; } };
  };
  const stores: Record<string, ReturnType<typeof memoryPhotos>> = { [ids.parking]: memoryPhotos(), [ids.traffic]: memoryPhotos(), [ids.other]: memoryPhotos() };

  const call = async (method: string, path: string, o: { body?: unknown; session?: string; context?: string; legacy?: boolean } = {}) => {
    const headers: Record<string, string> = {};
    if (o.session) headers['X-PlateWatch-Session'] = o.session;
    if (o.context) headers['X-CivicMAPS-Context'] = o.context;
    if (o.legacy) Object.assign(headers, { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1' });
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : null) as Record<string, any> };
  };
  const signIn = async (email: string, temp: string, password: string) => {
    const s = (await call('POST', '/api/auth/login', { body: { identifier: email, password: temp } })).json.token as string;
    expect((await call('POST', '/api/auth/change-password', { session: s, body: { currentPassword: temp, newPassword: password } })).status).toBe(200);
    return (await call('POST', '/api/auth/login', { body: { identifier: email, password } })).json.token as string;
  };
  const scans = (q: string, session = sessions.auditor) => call('GET', `/api/console/scans?${q}`, { session });
  const scan = (db: Db, id: string, at: string, officer: string, list: string | null, outcome = 'recorded') =>
    db.query(`insert into scans (id, plate, plate_key, outcome, captured_at, sha256, data, officer_number, list_id) values ($1, $2, $2, $3, $4, 'x', '{}', $5, $6)`, [id, `T${id.toUpperCase()}`, outcome, at, officer, list]);

  beforeAll(async () => {
    ctl = await openControl({ url: URL_ }, controlSchema);
    const c = await ctl.connect();
    try {
      await c.query('begin');
      await insertContext(c, controlSchema, { council: { code: codeA, name: 'Council A', timeZone: 'Australia/Melbourne' }, branch: { key: 'parking', name: 'Parking' }, legacy: true, contextId: ids.parking });
      await insertContext(c, controlSchema, { council: { code: codeA, name: 'Council A', timeZone: 'Australia/Melbourne' }, branch: { key: 'traffic', name: 'Traffic' }, contextId: ids.traffic });
      await insertContext(c, controlSchema, { council: { code: codeB, name: 'Council B', timeZone: 'Australia/Melbourne' }, branch: { key: 'parking', name: 'Parking' }, contextId: ids.other });
      await c.query('commit');
    } finally {
      c.release();
    }
    const contexts = await listContexts(ctl);
    for (const k of Object.keys(ids) as (keyof typeof ids)[]) {
      const x = contexts.find((y) => y.id === ids[k])!;
      schemas.push(x.schema);
      dbs[k] = (await openContext({ url: URL_ }, x.schema)).db;
    }
    identity = createIdentity({ ctl, flushEveryMs: 0, contexts: contexts.map((x) => ({ id: x.id, db: dbs[(Object.keys(ids) as (keyof typeof ids)[]).find((k) => ids[k] === x.id)!], councilId: x.councilId, branchKey: x.branchKey, legacy: x.legacy })) });
    const app = (k: keyof typeof ids) => createApp(dbs[k], {
      council: k === 'other' ? codeB : codeA, deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], consoleDir: 'server/console', version: 'test', safety: SAFETY, now: () => NOW,
      governance: { branches: identity.governanceBranches, db: ctl, photos: (contextId) => stores[contextId] },
      photos: stores[ids[k]],
    });
    const front = createFront((Object.keys(ids) as (keyof typeof ids)[]).map((k) => ({ id: ids[k], legacy: k === 'parking', db: dbs[k], handler: app(k) })), identity);
    server = createServer((req, res) => void front(req, res));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    // A compliance lead of council A (both branches), and a team supervisor of its parking branch.
    let out = '';
    const env = { DATABASE_URL: URL_, PLATEWATCH_CONTROL_SCHEMA: controlSchema };
    expect(await createAccountCli(['--council', codeA, '--email', 'lead@example.test', '--name', 'Lead Demo'], env, (s) => (out = s))).toBe(0);
    sessions.lead = await signIn('lead@example.test', JSON.parse(out).temporaryPassword, 'lead-password-0001');
    const made = await call('POST', '/api/accounts', { session: sessions.lead, body: { email: 'auditor@example.test', name: 'Demo Auditor', role: 'SUPERVISOR', roleTier: 'TEAM_SUPERVISOR', contextIds: [ids.parking] } });
    expect(made.status).toBe(200);
    sessions.auditorId = made.json.account.id;
    sessions.auditor = await signIn('auditor@example.test', made.json.temporaryPassword, 'auditor-password-01');
    // The legacy roster pick on the parking branch.
    await dbs.parking.query("insert into staff (id, name, role) values ('S1', 'Demo Supervisor', 'team_supervisor')");

    for (const [k, rows] of [
      ['parking', [['O4471', 'Demo Officer', '4471', true]]],
      ['traffic', [['O6020', 'Sample Officer', '6020', true], ['O6011', 'Trial Officer', '6011', false]]],
      ['other', [['O8888', 'Elsewhere Officer', '8888', true]]],
    ] as const) for (const [id, name, number, active] of rows) await dbs[k].query("insert into staff (id, name, role, officer_number, active) values ($1, $2, 'officer', $3, $4)", [id, name, number, active]);
    await dbs.parking.query(`insert into lists (id, type, source, body, updated_at, change_no) values ('LP', 'timed', 'system', '{"patrolZone":"9","patrolZoneName":"Sample Central","rpa":"12"}', now(), nextval('list_change_no'))`);
    await dbs.traffic.query(`insert into lists (id, type, source, body, updated_at, change_no) values ('LT', 'timed', 'system', '{"patrolZone":"4","rpa":"12"}', now(), nextval('list_change_no'))`);
    await dbs.other.query(`insert into lists (id, type, source, body, updated_at, change_no) values ('LX', 'timed', 'system', '{"patrolZone":"77","rpa":"99"}', now(), nextval('list_change_no'))`);
    // Interleaved in time, so the merged page must sort across branches.
    await scan(dbs.parking, 'p1', '2026-12-20T09:00:00+11:00', '4471', 'LP', 'overstay');
    await scan(dbs.traffic, 't1', '2026-12-20T09:05:00+11:00', '6020', 'LT');
    await scan(dbs.parking, 'p2', '2026-12-20T09:10:00+11:00', '4471', 'LP');
    await scan(dbs.traffic, 't2', '2026-12-20T09:15:00+11:00', '6011', 'LT', 'overstay');
    await scan(dbs.other, 'x1', '2026-12-20T09:12:00+11:00', '8888', 'LX', 'overstay');
    // The same scan ID in two branches is two sightings.
    await scan(dbs.traffic, 'p2', '2026-12-19T09:00:00+11:00', '6020', null);
  });

  afterAll(async () => {
    await new Promise((r) => server?.close(r));
    await identity?.close();
    await Promise.all([ctl, ...Object.values(dbs)].map((p) => p?.end().catch(() => undefined)));
    for (const s of schemas) await admin.query(`drop schema if exists "${s}" cascade`);
    await admin.end();
  });

  it('refuses another branch without a governance grant, and offers none', async () => {
    expect((await scans('branch=all')).json).toMatchObject({ error: 'forbidden' });
    expect((await scans('branch=all')).status).toBe(403);
    const f = await call('GET', '/api/console/sightings/filters', { session: sessions.auditor });
    expect(f.status).toBe(200);
    expect(f.json.governance).toBeUndefined();
    // Their own branch works as before.
    expect((await scans('')).json.scans.map((s: { id: string }) => s.id)).toEqual(['p2', 'p1']);
  });

  it('only a compliance lead gives the grant, and it is audited', async () => {
    expect((await call('POST', `/api/accounts/${sessions.auditorId}/governance`, { session: sessions.auditor, body: { on: true } })).status).toBe(403);
    expect((await call('POST', `/api/accounts/${sessions.auditorId}/governance`, { session: sessions.lead, body: { on: 'yes' } })).status).toBe(422);
    expect((await call('POST', `/api/accounts/${sessions.auditorId}/governance`, { session: sessions.lead, body: { on: true } })).json).toEqual({ governance: true });
    // Giving it twice changes nothing and writes no second entry.
    expect((await call('POST', `/api/accounts/${sessions.auditorId}/governance`, { session: sessions.lead, body: { on: true } })).json).toEqual({ governance: true });
    const audit = await ctl.query("select action, entity_id from audit_log where action like 'governance.%'");
    expect(audit.rows).toEqual([{ action: 'governance.given', entity_id: sessions.auditorId }]);
    const list = await call('GET', '/api/accounts', { session: sessions.lead });
    expect(list.json.accounts.find((a: { id: string }) => a.id === sessions.auditorId).governance).toBe(true);
  });

  it('searches every branch of the council, merged newest first, never another council', async () => {
    const r = await scans('branch=all');
    expect(r.status).toBe(200);
    expect(r.json.scans.map((s: { id: string; branch: string }) => `${s.branch}/${s.id}`)).toEqual(['traffic/t2', 'parking/p2', 'traffic/t1', 'parking/p1', 'traffic/p2']);
    expect(r.json.total).toBe(5);
    expect(r.json.branches).toEqual([{ key: 'parking', name: 'Parking' }, { key: 'traffic', name: 'Traffic' }]);
    expect(r.json.scans.some((s: { id: string }) => s.id === 'x1')).toBe(false);
  });

  it('applies the filters in each branch, with paging across them', async () => {
    expect((await scans('branch=all&today=1&type=overstay')).json.scans.map((s: { id: string }) => s.id)).toEqual(['t2', 'p1']);
    expect((await scans('branch=all&area=rp:12&officer=6020')).json.scans.map((s: { id: string }) => s.id)).toEqual(['t1']);
    expect((await scans('branch=all&area=pe:9')).json.total).toBe(2);
    expect((await scans('branch=all&officer=8888')).json).toMatchObject({ scans: [], total: 0 });
    expect((await scans('branch=traffic')).json.scans.map((s: { id: string }) => s.id)).toEqual(['t2', 't1', 'p2']);
    // 'other' is a branch key of council B only: not in this council.
    expect((await scans('branch=nope')).status).toBe(400);
    expect((await scans('branch=all&branch=traffic')).status).toBe(400);
  });

  it('WS3: the sighting drawer opens a row of another branch of the council, never another council\'s', async () => {
    const detail = (id: string, q = '', session = sessions.auditor) => call('GET', `/api/console/scans/${id}/detail${q}`, { session });
    const t2 = await detail('t2', '?branch=traffic');
    expect(t2.status, JSON.stringify(t2.json)).toBe(200);
    expect(t2.json).toMatchObject({ branch: { key: 'traffic', name: 'Traffic' }, scan: { id: 't2', outcome: 'overstay', officerNumber: '6011' }, set: [{ id: 't2', officerNumber: '6011' }], setTotal: 1 });
    // The same scan ID in two branches: each branch answers with its own sighting.
    expect((await detail('p2')).json.scan).toMatchObject({ officerNumber: '4471', capturedAt: Date.parse('2026-12-20T09:10:00+11:00') });
    expect((await detail('p2')).json.branch).toBeUndefined();
    expect((await detail('p2', '?branch=traffic')).json.scan).toMatchObject({ officerNumber: '6020', capturedAt: Date.parse('2026-12-19T09:00:00+11:00') });
    // Without a branch, only this branch: the traffic row is not here.
    expect((await detail('t2')).status).toBe(404);
    // Another council's scan is never found, whichever branch is named.
    for (const q of ['', '?branch=parking', '?branch=traffic']) expect((await detail('x1', q)).status).toBe(404);
    expect((await detail('t2', '?branch=nope')).status).toBe(400);
    expect((await detail('t2', '?branch=all')).status).toBe(400);
    // Officers by number only (owner 21/12/2026).
    expect(JSON.stringify(t2.json)).not.toMatch(/Sample Officer|Trial Officer/);
    // The legacy roster sign-in has no account, so no other branch.
    expect((await call('GET', '/api/console/scans/t2/detail?branch=traffic', { legacy: true })).status).toBe(403);
  });

  it('WS3: the drawer shows the crop and the original of another branch\'s scan, from that branch\'s store', async () => {
    const get = (path: string) => fetch(base + path, { headers: { 'X-PlateWatch-Session': sessions.auditor } });
    // Traffic keeps t2's crop and original in its own store; parking's p2 crop is in its database row.
    stores[ids.traffic]!.files.set('thumbs/t2.jpg', Buffer.from('traffic-crop'));
    stores[ids.traffic]!.files.set('evidence/t2.jpg', Buffer.from('traffic-original'));
    await dbs.traffic.query("update scans set thumb_key = 'thumbs/t2.jpg' where id = 't2'");
    await dbs.traffic.query("insert into evidence (scan_id, sha256, mime, storage_key) values ('t2', 'abc', 'image/jpeg', 'evidence/t2.jpg')");
    await dbs.parking.query("update scans set thumb_jpeg = 'parking-crop' where id = 'p2'");
    const crop = await get('/api/console/scans/t2/thumb?branch=traffic');
    expect(crop.status).toBe(200);
    expect(await crop.text()).toBe('traffic-crop');
    const original = await get('/api/console/evidence/t2?branch=traffic');
    expect(original.status).toBe(200);
    expect(original.headers.get('x-content-sha256')).toBe('abc');
    expect(await original.text()).toBe('traffic-original');
    // Without the branch, this branch only: t2 is not here; p2 is this branch's own row.
    expect((await get('/api/console/scans/t2/thumb')).status).toBe(404);
    expect((await get('/api/console/evidence/t2')).status).toBe(404);
    expect(await (await get('/api/console/scans/p2/thumb')).text()).toBe('parking-crop');
    // Never another council's, never every branch at once, and not on the legacy sign-in.
    expect((await get('/api/console/scans/x1/thumb?branch=parking')).status).toBe(404);
    expect((await get('/api/console/scans/t2/thumb?branch=all')).status).toBe(400);
    expect((await get('/api/console/evidence/t2?branch=nope')).status).toBe(400);
    const legacy = await fetch(`${base}/api/console/scans/t2/thumb?branch=traffic`, { headers: { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1' } });
    expect(legacy.status).toBe(403);
  });

  it('offers every branch\'s areas and officers, each officer with their branch', async () => {
    const f = await call('GET', '/api/console/sightings/filters', { session: sessions.auditor });
    expect(f.json.governance).toEqual({ branches: [{ key: 'parking', name: 'Parking' }, { key: 'traffic', name: 'Traffic' }] });
    const all = await call('GET', '/api/console/sightings/filters?branch=all', { session: sessions.auditor });
    expect(all.json.peAreas).toEqual([{ value: '4' }, { value: '9', name: 'Sample Central' }]);
    expect(all.json.rpAreas).toEqual([{ value: '12' }]);
    expect(all.json.officers).toEqual([
      { number: '4471', left: false, branch: 'parking' },
      { number: '6011', left: true, branch: 'traffic' },
      { number: '6020', left: false, branch: 'traffic' },
    ]);
  });

  it('refuses the legacy roster sign-in, which has no account', async () => {
    expect((await call('GET', '/api/console/scans', { legacy: true })).status).toBe(200);
    expect((await call('GET', '/api/console/scans?branch=all', { legacy: true })).status).toBe(403);
  });

  it('stops at once when the grant is revoked, and when the account is disabled', async () => {
    expect((await call('POST', `/api/accounts/${sessions.auditorId}/governance`, { session: sessions.lead, body: { on: false } })).json).toEqual({ governance: false });
    expect((await scans('branch=all')).status).toBe(403);
    expect((await ctl.query("select action from audit_log where action like 'governance.%' order by id")).rows.map((x) => x.action)).toEqual(['governance.given', 'governance.revoked']);
    await call('POST', `/api/accounts/${sessions.auditorId}/governance`, { session: sessions.lead, body: { on: true } });
    expect((await scans('branch=all')).status).toBe(200);
    expect(await identity.governanceBranches(sessions.auditorId)).toHaveLength(2);
    await ctl.query('update accounts set active = false where id = $1', [sessions.auditorId]);
    expect(await identity.governanceBranches(sessions.auditorId)).toBeNull();
  });
});
