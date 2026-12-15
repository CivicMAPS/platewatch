/**
 * WS4 S1b against a real PostgreSQL database (WS4-S1-plan.md §8): the DTS command, sign-in and the
 * 24-hour badge rule, temporary passwords, grants and context refusal, duty and the soft Code 1
 * recipients (D35), a Code 1 after the session ended (D32), legacy-use counts (D36).
 * Schemas have random names, so this runs beside the other database tests.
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
import { createIdentity, principalFor, routeLabel, type Identity } from '../server/identity';
import { councilDay, softCode1Recipients, type SafetyConfig } from '../server/safety';
import { insertContext, listContexts, openContext, openControl } from '../server/tenancy';
import { generateSigningKey } from '../src/lib/inNumber';

const URL_ = process.env.PLATEWATCH_TEST_DATABASE_URL;
const DEVICE = 'device-token-for-tests-0123456789';
const CONSOLE = 'console-token-for-tests-0123456789';
const SAFETY: SafetyConfig = { timeZone: 'Australia/Melbourne', defaultBranch: 'parking', hotAckSeconds: 60, watchdogGraceSeconds: 20, radioEscalateSeconds: 0 };
const hex = () => randomBytes(5).toString('hex');

describe('route labels for legacy-use counts', () => {
  it('replaces IDs, keeps route words', () => {
    expect(routeLabel('POST', '/api/console/alerts/c1-sc1-h2/acknowledge')).toBe('POST /api/console/alerts/:id/acknowledge');
    expect(routeLabel('POST', '/api/code1/3f2a9b1c-0000-4000-8000-000000000000/location')).toBe('POST /api/code1/:id/location');
    expect(routeLabel('GET', '/api/alerts/live')).toBe('GET /api/alerts/live');
    expect(routeLabel('POST', '/api/alerts/soft-code1')).toBe('POST /api/alerts/soft-code1');
  });
});

describe.runIf(!!URL_)('identity, sessions and duty (PostgreSQL)', () => {
  const admin = URL_ ? new pg.Pool({ connectionString: URL_, max: 2 }) : (undefined as unknown as pg.Pool);
  const controlSchema = `platewatch_ctl_${hex()}`;
  const codeA = `a${hex()}`;
  const codeB = `b${hex()}`;
  const schemas: string[] = [controlSchema];
  let ctl: Db;
  let dbA: Db;
  let dbB: Db;
  let ctxA = '';
  let ctxB = '';
  let identity: Identity;
  let server: Server;
  let base = '';
  let key: Awaited<ReturnType<typeof generateSigningKey>>;
  const temps = { lead: '', officer: '', sup: '', supId: '', officerId: '', officerPassword: '' };

  const call = async (method: string, path: string, o: { body?: unknown; session?: string; context?: string; device?: boolean; token?: string; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.token ?? (o.device ? DEVICE : undefined)) headers.Authorization = `Bearer ${o.token ?? DEVICE}`;
    if (o.device && key) headers['X-Device-Key'] = key.keyId;
    if (o.session) headers['X-PlateWatch-Session'] = o.session;
    if (o.context) headers['X-CivicMAPS-Context'] = o.context;
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : null) as Record<string, any> };
  };
  const login = (identifier: string, password: string, device = false) => call('POST', '/api/auth/login', { body: { identifier, password }, device });
  /** Sign in with a temporary password, change it, sign in again. */
  const firstSignIn = async (email: string, temp: string, password: string) => {
    const s = (await login(email, temp)).json.token as string;
    expect((await call('POST', '/api/auth/change-password', { session: s, body: { currentPassword: temp, newPassword: password } })).json).toMatchObject({ ok: true });
    return (await login(email, password)).json.token as string;
  };

  beforeAll(async () => {
    ctl = await openControl({ url: URL_ }, controlSchema);
    const c = await ctl.connect();
    [ctxA, ctxB] = [randomUUID(), randomUUID()];
    try {
      await c.query('begin');
      await insertContext(c, controlSchema, { council: { code: codeA, name: 'Council A', timeZone: 'Australia/Melbourne' }, branch: { key: 'parking', name: 'Parking' }, legacy: true, contextId: ctxA });
      await insertContext(c, controlSchema, { council: { code: codeB, name: 'Council B', timeZone: 'Australia/Melbourne' }, branch: { key: 'parking', name: 'Parking' }, contextId: ctxB });
      await c.query('commit');
    } finally {
      c.release();
    }
    const contexts = await listContexts(ctl);
    schemas.push(...contexts.map((x) => x.schema));
    dbA = (await openContext({ url: URL_ }, contexts.find((x) => x.id === ctxA)!.schema)).db;
    dbB = (await openContext({ url: URL_ }, contexts.find((x) => x.id === ctxB)!.schema)).db;
    identity = createIdentity({ ctl, flushEveryMs: 0, contexts: contexts.map((x) => ({ id: x.id, db: x.id === ctxA ? dbA : dbB, councilId: x.councilId, branchKey: x.branchKey, legacy: x.legacy })) });
    const app = (db: Db, council: string) => createApp(db, {
      council, deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], consoleDir: 'server/console', version: 'test', safety: SAFETY,
      locationAccess: identity.locationAccess,
      onDutySignOff: async ({ accountId, tokenHash }) => void (await identity.endSessions(tokenHash ? { tokenHash } : { accountId }, 'duty_sign_off')),
    });
    const front = createFront([
      { id: ctxA, legacy: true, db: dbA, handler: app(dbA, codeA) },
      { id: ctxB, legacy: false, db: dbB, handler: app(dbB, codeB) },
    ], identity, { corsOrigins: ['https://console.example.test'] });
    server = createServer((req, res) => void front(req, res));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    key = await generateSigningKey();
  });

  afterAll(async () => {
    await new Promise((r) => server?.close(r));
    await identity?.close();
    await Promise.all([ctl, dbA, dbB].map((p) => p?.end().catch(() => undefined)));
    for (const s of schemas) await admin.query(`drop schema if exists "${s}" cascade`);
    await admin.end();
  });

  it('DTS creates the first compliance lead; the temporary password must be changed before anything else', async () => {
    let out = '';
    const env = { DATABASE_URL: URL_, PLATEWATCH_CONTROL_SCHEMA: controlSchema };
    expect(await createAccountCli(['--council', codeA, '--email', 'Lead@Example.test', '--name', 'Lead Rao'], env, (s) => (out = s))).toBe(0);
    const made = JSON.parse(out);
    expect(made).toMatchObject({ email: 'lead@example.test', role: 'SUPERVISOR', roleTier: 'COMPLIANCE_LEAD', contexts: [`${codeA}/parking`] });
    expect(await createAccountCli(['--council', codeA, '--email', 'lead@example.test', '--name', 'Again'], env, () => undefined)).toBe(1);
    expect(await createAccountCli(['--council', codeA], env, () => undefined)).toBe(2);
    const s = (await login('lead@example.test', made.temporaryPassword)).json;
    expect(s.account).toMatchObject({ mustChangePassword: true, staffRole: 'compliance_lead' });
    expect((await call('GET', '/api/console/alerts', { session: s.token })).json.error).toBe('password_change_required');
    expect((await call('POST', '/api/auth/change-password', { session: s.token, body: { currentPassword: made.temporaryPassword, newPassword: 'short' } })).status).toBe(422);
    temps.lead = await firstSignIn('lead@example.test', made.temporaryPassword, 'lead-password-0001');
    expect((await call('GET', '/api/auth/contexts', { session: temps.lead })).json.contexts).toEqual([expect.objectContaining({ id: ctxA, council: codeA, branch: 'parking' })]);
    // The console works with the session alone: no console token, no roster pick.
    expect((await call('GET', '/api/console/alerts', { session: temps.lead })).status).toBe(200);
    expect((await dbA.query("select role from staff where account_id = $1", [made.accountId])).rows).toEqual([{ role: 'compliance_lead' }]);
  });

  it('identity routes follow the CORS policy, preflights included', async () => {
    const pre = await fetch(`${base}/api/auth/login`, { method: 'OPTIONS', headers: { Origin: 'https://console.example.test', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type, x-platewatch-session' } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('https://console.example.test');
    expect(pre.headers.get('access-control-allow-headers')).toContain('X-PlateWatch-Session');
    const res = await fetch(`${base}/api/auth/accounts`, { headers: { Origin: 'https://console.example.test' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://console.example.test');
    const other = await fetch(`${base}/api/auth/accounts`, { headers: { Origin: 'https://elsewhere.example.test' } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
    const ctxPre = await fetch(`${base}/api/alerts/live`, { method: 'OPTIONS', headers: { Origin: 'https://console.example.test', 'Access-Control-Request-Method': 'GET' } });
    expect([ctxPre.status, ctxPre.headers.get('access-control-allow-origin')]).toEqual([204, 'https://console.example.test']);
  });

  it('wrong passwords and unknown accounts look the same', async () => {
    const a = await login('lead@example.test', 'wrong-password-123');
    const b = await login('nobody@example.test', 'wrong-password-123');
    expect([a.status, b.status]).toEqual([401, 401]);
    expect(a.json).toEqual(b.json);
  });

  it('compliance leads create accounts in their own council; badge sign-in needs an email sign-in within 24 hours (D23)', async () => {
    const mk = async (body: Record<string, unknown>) => (await call('POST', '/api/accounts', { session: temps.lead, body: { contextIds: [ctxA], ...body } })).json;
    expect((await call('POST', '/api/accounts', { session: temps.lead, body: { email: 'x@example.test', name: 'X', role: 'OFFICER', badgeNumber: '1', contextIds: [ctxB] } })).status).toBe(422);
    expect((await call('POST', '/api/accounts', { session: temps.lead, body: { email: 'x@example.test', name: 'X', role: 'DISPATCHER', contextIds: [] } })).json.error).toBe('context');
    const officer = await mk({ email: 'officer@example.test', name: 'Officer 4471', role: 'OFFICER', badgeNumber: '4471', team: 'A' });
    const sup = await mk({ email: 'sup@example.test', name: 'Sgt Lee', role: 'SUPERVISOR', roleTier: 'TEAM_SUPERVISOR', team: 'A' });
    expect(officer.temporaryPassword).toMatch(/^[A-Za-z2-9]{16}$/);
    expect((await mk({ email: 'officer@example.test', name: 'Dup', role: 'DISPATCHER' }))).toMatchObject({ error: 'conflict' });
    // A badge before any email sign-in is refused once the password is right.
    expect((await login('4471', officer.temporaryPassword, true)).json.error).toBe('email_login_required');
    temps.officerPassword = 'officer-password-01';
    await firstSignIn('officer@example.test', officer.temporaryPassword, temps.officerPassword);
    temps.sup = await firstSignIn('sup@example.test', sup.temporaryPassword, 'sup-password-00001');
    temps.supId = sup.account.id;
    temps.officerId = officer.account.id;
    const badge = await login('4471', temps.officerPassword, true);
    expect(badge.status).toBe(200);
    temps.officer = badge.json.token;
    await ctl.query("update accounts set last_email_sign_in_at = now() - interval '25 hours' where id = $1", [officer.account.id]);
    expect((await login('4471', temps.officerPassword, true)).json.error).toBe('email_login_required');
    expect((await ctl.query("select action from audit_log where account_id = $1 order by id", [officer.account.id])).rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['login.badge_refused', 'login.email', 'password.changed', 'login.badge']),
    );
  });

  it('a handset session is tied to its device key, its officer comes from the session, and other councils are refused and audited', async () => {
    const reg = await call('POST', '/api/devices/register', { device: true, session: temps.officer, body: { publicJwk: key.publicJwk, label: 'handset', officerNumber: '4471' } });
    expect(reg.json).toMatchObject({ council: codeA });
    expect((await call('POST', `/api/console/devices/${key.keyId}/decision`, { session: temps.sup, body: { approve: true } })).json).toEqual({ status: 'approved' });
    expect((await call('GET', '/api/devices/me', { device: true, session: temps.officer })).status).toBe(200);
    expect((await dbA.query('select account_id from devices where key_id = $1', [key.keyId])).rows[0].account_id).toBe(temps.officerId);
    // Another key with this session: refused.
    expect((await call('GET', '/api/devices/me', { token: DEVICE, session: temps.officer, headers: { 'X-Device-Key': 'f'.repeat(16) } })).status).toBe(401);
    // The identity routes hold to the same binding: another key, or none, is refused before anything else.
    expect((await call('GET', '/api/auth/session', { device: true, session: temps.officer })).status).toBe(200);
    expect((await call('GET', '/api/auth/session', { session: temps.officer })).json).toMatchObject({ error: 'sign_in' });
    expect((await call('GET', '/api/auth/contexts', { session: temps.officer, headers: { 'X-Device-Key': 'f'.repeat(16) } })).status).toBe(401);
    expect((await call('POST', '/api/auth/change-password', { session: temps.officer, body: { currentPassword: temps.officerPassword, newPassword: 'not-from-here-0001' } })).status).toBe(401);
    expect((await call('POST', '/api/auth/logout', { session: temps.officer })).status).toBe(401);
    expect((await call('GET', '/api/devices/me', { device: true, session: temps.officer })).status).toBe(200);
    // Council B: not granted.
    expect((await call('GET', '/api/alerts/live', { device: true, session: temps.officer, context: ctxB })).status).toBe(403);
    expect((await ctl.query("select count(*)::int as n from audit_log where action = 'context.refused' and account_id = $1", [temps.officerId])).rows[0].n).toBe(1);
    // A header cannot name the officer once signed in (D13).
    const c1 = await call('POST', '/api/code1', { device: true, session: temps.officer, headers: { 'X-Officer-Number': '9999' }, body: { id: 'c1-session', at: Date.now() } });
    expect(c1.status, JSON.stringify(c1.json)).toBe(200);
    expect((await dbA.query("select officer_number from alerts where id = 'c1-session'")).rows[0].officer_number).toBe('4471');
  });

  it('duty: sign-on and sign-off; soft Code 1 recipients follow duty for account holders and the roster for the rest (D35)', async () => {
    const day = councilDay(Date.now(), SAFETY.timeZone);
    const recipients = () => softCode1Recipients(dbA, '4471', day, 'parking');
    // The team supervisor has an account but is not on duty: the fallback (no one on shift yet).
    expect(await recipients()).toMatchObject({ fallback: true });
    // A roster-only supervisor of team A on today's shifts counts as before (legacy, D35).
    await dbA.query("insert into staff (id, name, role, team) values ('S-legacy', 'Sgt Roster', 'team_supervisor', 'A')");
    await dbA.query('insert into shifts (staff_id, day) values ($1, $2)', ['S-legacy', day]);
    expect(await recipients()).toMatchObject({ fallback: false, staffIds: ['S-legacy'] });
    // A shift row does not put an account holder on duty.
    await dbA.query('insert into shifts (staff_id, day) values ($1, $2)', [temps.supId, day]);
    expect((await recipients()).staffIds).toEqual(['S-legacy']);
    expect((await call('POST', '/api/duty/me/sign-on', { session: temps.sup, body: {} })).json).toMatchObject({ status: 'on' });
    expect((await recipients()).staffIds.sort()).toEqual(["S-legacy", temps.supId].sort());
    // The officer signs on from the handset; the console sees it.
    expect((await call('GET', '/api/duty/me', { device: true, session: temps.officer })).json.status).toBe('off');
    expect((await call('POST', '/api/duty/me/sign-on', { device: true, session: temps.officer, body: {} })).json).toMatchObject({ status: 'on', session: { signedOnAt: expect.any(Number) } });
    expect((await call('POST', '/api/duty/me/sign-on', { device: true, session: temps.officer, body: {} })).json.status).toBe('on'); // idempotent
    const duty = (await call('GET', '/api/console/duty', { session: temps.sup })).json.staff;
    expect(duty.find((x: { id: string }) => x.id === temps.officerId)).toMatchObject({ hasAccount: true, dutyId: expect.any(String) });
    // Supervisors cannot put roster-only staff on duty.
    expect((await call('POST', '/api/duty/officers/S-legacy/sign-on', { session: temps.sup })).status).toBe(422);
  });

  it('limits the peer directory to current grants, branch, duty and approved handsets', async () => {
    const principal = principalFor((await identity.resolve(temps.officer))!, ctxA);
    const { self } = await identity.locationAccess(principal);
    expect(self).toMatchObject({ account: temps.officerId, context: ctxA, duty: expect.any(String) });
    await expect(identity.locationAccess({ ...principal, userId: temps.supId })).rejects.toThrow();
    await expect(identity.locationAccess({ ...principal, contextId: ctxB })).rejects.toThrow();
    const path = '/api/duty/peers';
    const peers = () => call('GET', path, { session: temps.sup });
    const handset = () => call('GET', path, { device: true, session: temps.officer });
    expect((await call('GET', path, { device: true, headers: { 'X-Officer-Number': '4471' } })).status).toBe(401);
    expect((await call('GET', path, { session: temps.sup, context: ctxB })).status).toBe(403);
    expect((await call('GET', path, { session: temps.lead })).status).toBe(403);
    expect((await handset()).json).toEqual({ peers: [] });
    const visible = { peers: [{ id: temps.officerId, name: 'Officer 4471', officerNumber: '4471' }] };
    expect((await peers()).json).toEqual(visible);
    try {
      await dbA.query("update devices set status = 'revoked' where key_id = $1", [key.keyId]);
      expect((await handset()).status).toBe(403);
      await dbA.query("update staff set branch = 'other' where account_id = $1", [temps.officerId]);
      expect((await peers()).json).toEqual({ peers: [] });
      await dbA.query("update staff set branch = 'parking' where account_id = $1", [temps.officerId]);
      await ctl.query('update context_grants set ends_at = now() where account_id = $1', [temps.officerId]);
      expect((await peers()).json).toEqual({ peers: [] });
    } finally {
      await dbA.query("update devices set status = 'approved' where key_id = $1", [key.keyId]);
      await dbA.query("update staff set branch = 'parking' where account_id = $1", [temps.officerId]);
      await ctl.query('update context_grants set ends_at = null where account_id = $1', [temps.officerId]);
    }
    expect((await peers()).json).toEqual(visible);
  });

  it('binds live reads to audited approval, current grants and the correct context', async () => {
    const officer = principalFor((await identity.resolve(temps.officer))!, ctxA);
    const supervisor = principalFor((await identity.resolve(temps.sup))!, ctxA);
    const feed = identity.locationsFor(ctxA)!;
    const point = { lat: -37.9, lng: 144.95, at: Date.now() };
    await expect(identity.locationsFor(ctxB)!.publish(officer, point)).rejects.toThrow();
    await expect(feed.publish(supervisor, point)).rejects.toThrow();
    await expect(feed.share(officer, [temps.supId])).rejects.toThrow();
    await feed.publish(officer, point);
    expect(await feed.read(supervisor, temps.officerId)).toBeNull();
    const pulse = await feed.request(supervisor, temps.officerId);
    await feed.answer(officer, temps.supId, pulse, 'approve');
    expect(await feed.read(supervisor, temps.officerId, pulse)).toEqual(point);
    const audit = await ctl.query("select action, data from audit_log where entity = 'location' and account_id = $1", [temps.supId]);
    expect(audit.rows.map(row => row.action).sort()).toEqual(['position.read', 'position.read', 'pulse.request']);
    for (const row of audit.rows) expect(row.data).toEqual({ contextId: ctxA });
    try {
      await ctl.query('update context_grants set ends_at = now() where account_id = $1', [temps.officerId]);
      await expect(feed.read(supervisor, temps.officerId, pulse)).rejects.toThrow();
    } finally {
      await ctl.query('update context_grants set ends_at = null where account_id = $1', [temps.officerId]);
    }
    expect(await feed.read(supervisor, temps.officerId, pulse)).toBeNull();
  });

  it('signing off ends the handset session (D32), and a Code 1 still gets through on the device path', async () => {
    const prior = principalFor((await identity.resolve(temps.officer))!, ctxA);
    expect((await call('POST', '/api/duty/me/sign-off', { device: true, session: temps.officer })).json.status).toBe('off');
    await expect(identity.locationAccess(prior)).rejects.toThrow();
    expect((await call('GET', '/api/alerts/live', { device: true, session: temps.officer })).status).toBe(401);
    expect((await call('GET', '/api/duty/peers', { session: temps.sup })).json).toEqual({ peers: [] });
    const c1 = await call('POST', '/api/code1', { device: true, session: temps.officer, context: ctxA, body: { id: 'c1-after-sign-off', at: Date.now() } });
    expect(c1.status, JSON.stringify(c1.json)).toBe(200);
    // Device path: the number the key registered with.
    expect((await dbA.query("select officer_number from alerts where id = 'c1-after-sign-off'")).rows[0].officer_number).toBe('4471');
    // The same on the /api/safety name (D27): never refused; the officer's oldest open Code 1 answers (D40).
    const alias = await call('POST', '/api/safety/code1', { device: true, session: temps.officer, context: ctxA, body: {} });
    expect([alias.status, alias.json.alert?.id, alias.json.created]).toEqual([200, 'c1-session', false]);
    expect((await call('GET', '/api/safety/alerts', { device: true, session: temps.officer })).status).toBe(401);
  });

  it('legacy requests reach the legacy context only and are counted (D25, D36)', async () => {
    const legacy = { token: DEVICE, headers: { 'X-Device-Key': key.keyId, 'X-Officer-Number': '4471' } };
    expect((await call('GET', '/api/alerts/live', legacy)).status).toBe(200);
    expect((await call('GET', '/api/alerts/live', legacy)).status).toBe(200);
    expect((await call('GET', '/api/alerts/live', { ...legacy, context: ctxB })).status).toBe(403);
    await identity.flush();
    const rows = await ctl.query('select kind, subject, route, officer_number, uses::int from legacy_uses where context_id = $1', [ctxA]);
    expect(rows.rows).toContainEqual({ kind: 'device', subject: key.keyId, route: 'GET /api/alerts/live', officer_number: '4471', uses: 2 });
  });

  it('disabling an account ends its sessions and takes it off the roster; revoking a grant does the same for that context', async () => {
    expect((await call('POST', `/api/accounts/${temps.supId}/active`, { session: temps.sup, body: { active: false } })).status).toBe(403); // not a compliance lead
    expect((await call('POST', `/api/accounts/${temps.supId}/active`, { session: temps.lead, body: { active: false } })).json).toEqual({ active: false });
    expect((await call('GET', '/api/console/alerts', { session: temps.sup })).status).toBe(401);
    expect((await dbA.query('select active from staff where account_id = $1', [temps.supId])).rows[0].active).toBe(false);
    const list = (await call('GET', '/api/accounts', { session: temps.lead })).json.accounts;
    const officer = list.find((a: { id: string }) => a.id === temps.officerId);
    expect((await call('POST', `/api/accounts/${temps.officerId}/grants/${officer.grants[0].id}/revoke`, { session: temps.lead })).json).toEqual({ ok: true });
    expect((await dbA.query('select active from staff where account_id = $1', [temps.officerId])).rows[0].active).toBe(false);
    const again = await login('officer@example.test', temps.officerPassword);
    expect(again.json.contexts).toEqual([]);
    expect((await call('GET', '/api/alerts/live', { session: again.json.token, token: DEVICE })).status).toBe(400); // no context to choose
  });
});
