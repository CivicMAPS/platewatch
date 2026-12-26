/**
 * WS4 S1b against a real PostgreSQL database (WS4-S1-plan.md §8): the DTS command, sign-in and the
 * 24-hour badge rule, temporary passwords, grants and context refusal, duty and the soft Code 1
 * recipients (D35), a Code 1 after the session ended (D32), legacy-use counts (D36).
 * Schemas have random names, so this runs beside the other database tests.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccountCli } from '../server/accountCli';
import { createApp } from '../server/app';
import type { Db } from '../server/db';
import { createFront } from '../server/front';
import { createIdentity, digest, principalFor, routeLabel, type Identity } from '../server/identity';
import { ALERT_COLS, alertJson, councilDay, softCode1Recipients, type SafetyConfig } from '../server/safety';
import { insertContext, listContexts, openContext, openControl } from '../server/tenancy';
import { asHandset, handsetFetch, newHandset } from './handset';
import { pinProblem } from '../server/passwords';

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

describe('handset PIN rules (D51)', () => {
  it('takes 6 digits and refuses easy guesses and the officer number', () => {
    expect(pinProblem('582039', '4471')).toBeNull();
    for (const bad of ['12345', '1234567', 'abcdef', 582039, '58 039']) expect(pinProblem(bad)).toBe('A PIN is 6 digits.');
    for (const easy of ['000000', '777777']) expect(pinProblem(easy)).toMatch(/repeated/);
    for (const run of ['123456', '345678', '987654', '890123']) expect(pinProblem(run)).toMatch(/run/);
    for (const pattern of ['121212', '582582']) expect(pinProblem(pattern)).toMatch(/pattern/);
    expect(pinProblem('944719', '4471')).toMatch(/officer number/);
    expect(pinProblem('944719', '71')).toBeNull(); // too short to matter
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
  const councilIds = { a: '', b: '' };
  let server: Server;
  let base = '';
  // From a second loopback address: sign-in is limited to 20 a minute per address.
  const on = (keyId: string, identifier: string, password: string, localAddress = '127.0.0.2') => asHandset('POST', `${base}/api/auth/login`, { Authorization: `Bearer ${DEVICE}`, 'X-Device-Key': keyId, 'Content-Type': 'application/json' }, JSON.stringify({ identifier, password })).then((headers) => new Promise<{ status: number; json: Record<string, any> }>((ok, fail) => {
    const body = JSON.stringify({ identifier, password });
    const req = request(`${base}/api/auth/login`, {
      method: 'POST', localAddress,
      headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let text = '';
      res.on('data', (d) => (text += d)).on('end', () => ok({ status: res.statusCode ?? 0, json: JSON.parse(text) }));
    });
    req.on('error', fail).end(body);
  }));
  let key: Awaited<ReturnType<typeof newHandset>>;
  const temps = { lead: '', officer: '', sup: '', supId: '', officerId: '', officerPassword: '', second: '', secondId: '', secondPassword: 'second-password-01', secondKey: '' };

  const call = async (method: string, path: string, o: { body?: unknown; session?: string; context?: string; device?: boolean; token?: string; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.token ?? (o.device ? DEVICE : undefined)) headers.Authorization = `Bearer ${o.token ?? DEVICE}`;
    if (o.device && key) headers['X-Device-Key'] = key.keyId;
    if (o.session) headers['X-PlateWatch-Session'] = o.session;
    if (o.context) headers['X-CivicMAPS-Context'] = o.context;
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await handsetFetch(base + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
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
    councilIds.a = contexts.find((x) => x.id === ctxA)!.councilId;
    councilIds.b = contexts.find((x) => x.id === ctxB)!.councilId;
    identity = createIdentity({ ctl, flushEveryMs: 0, contexts: contexts.map((x) => ({ id: x.id, db: x.id === ctxA ? dbA : dbB, councilId: x.councilId, branchKey: x.branchKey, legacy: x.legacy })) });
    const app = (db: Db, council: string) => createApp(db, {
      council, deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', safety: SAFETY,
      locationAccess: identity.locationAccess,
      councilAudit: (limit) => identity.councilAudit(council === codeA ? councilIds.a : councilIds.b, limit),
      accountAudit: (accountId, limit) => identity.accountAudit(council === codeA ? councilIds.a : councilIds.b, accountId, limit),
      onDutySignOff: async ({ accountId, tokenHash }) => void (await identity.endSessions(tokenHash ? { tokenHash } : { accountId }, 'duty_sign_off')),
    });
    const front = createFront([
      { id: ctxA, legacy: true, db: dbA, councilId: councilIds.a, handler: app(dbA, codeA) },
      { id: ctxB, legacy: false, db: dbB, councilId: councilIds.b, handler: app(dbB, codeB) },
    ], identity, { corsOrigins: ['https://console.example.test'] });
    server = createServer((req, res) => void front(req, res));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    key = await newHandset();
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
    expect(await res.json()).toEqual({ enabled: true, handsetSignIn: false }); // D51 roll-out switch, off by default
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

  it("the compliance lead's console audit adds the council's sign-in and account events; a team supervisor's does not", async () => {
    const councilB = (await ctl.query<{ council_id: string }>('select council_id from contexts where id = $1', [ctxB])).rows[0]!.council_id;
    await identity.audit({ councilId: councilB, actor: 'someone in B', action: 'login.failed' });
    const lead = (await call('GET', '/api/console/audit', { session: temps.lead })).json.audit as { at: string; action: string; actor: string }[];
    const actions = lead.map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['account.created', 'password.changed', 'login.badge_refused']));
    expect(lead.some((a) => a.actor === 'someone in B')).toBe(false);
    expect(lead.map((a) => a.at)).toEqual([...lead.map((a) => a.at)].sort().reverse());
    const sup = (await call('GET', '/api/console/audit', { session: temps.sup })).json.audit as { action: string }[];
    expect(sup.some((a) => a.action.includes('.'))).toBe(false);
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

  it('a copied session or a known key id is no use without the handset itself (owner 26/12/2026)', async () => {
    const good = await on(key.keyId, 'officer@example.test', temps.officerPassword, '127.0.0.9');
    expect(good.status).toBe(200);
    const session = good.json.token as string;
    const raw = async (method: string, path: string, headers: Record<string, string>) => {
      const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${DEVICE}`, 'Content-Type': 'application/json', ...headers } });
      return [r.status, ((await r.json()) as { error?: string }).error];
    };
    const claims = async () => (await ctl.query<{ n: number }>('select count(*)::int as n from device_assignments')).rows[0]!.n;
    const before = await claims();
    const unused = await newHandset();
    // Signing in with a key it cannot sign for claims nothing, whatever the password.
    expect(await on('e'.repeat(16), 'officer@example.test', temps.officerPassword, '127.0.0.9')).toMatchObject({ status: 401, json: { error: 'signature_required' } });
    expect(await claims()).toBe(before);
    // The session alone, with the key's id, or signed by another handset: nothing, on either kind of route.
    for (const path of ['/api/auth/session', '/api/lists?after=0', '/api/alerts/live']) {
      expect([path, ...(await raw('GET', path, { 'X-PlateWatch-Session': session, 'X-Device-Key': key.keyId }))]).toEqual([path, 401, 'signature_required']);
      const other = await asHandset('GET', base + path, { Authorization: `Bearer ${DEVICE}`, 'X-PlateWatch-Session': session, 'X-Device-Key': unused.keyId });
      expect((await raw('GET', path, other))[0]).toBe(401);
      expect((await raw('GET', path, { ...other, 'X-Device-Key': key.keyId }))[0]).toBe(401);
    }
    expect((await call('GET', '/api/auth/session', { session, device: true })).status).toBe(200);
    // An expired session is no session, however well it is signed.
    await ctl.query("update sessions set expires_at = now() - interval '1 minute' where token_hash = $1", [digest(session)]);
    expect((await call('GET', '/api/auth/session', { session, device: true })).status).toBe(401);
    expect((await call('GET', '/api/lists?after=0', { session, device: true })).status).toBe(401);
  });

  it('a handset belongs to one officer: another account is refused and audited; a compliance lead reassigns or releases it (D51)', async () => {
    const made = (await call('POST', '/api/accounts', { session: temps.lead, body: { email: 'second@example.test', name: 'Officer 4472', role: 'OFFICER', badgeNumber: '4472', team: 'A', contextIds: [ctxA] } })).json;
    temps.secondId = made.account.id;
    await firstSignIn('second@example.test', made.temporaryPassword, temps.secondPassword);
    // Officer 4471's handset (claimed at their badge sign-in): refused, by email or by badge, and audited.
    for (const id of ['second@example.test', '4472']) {
      const refused = await on(key.keyId, id, temps.secondPassword);
      expect([refused.status, refused.json.error]).toEqual([403, 'device_assigned']);
    }
    // Refusals at the same time do not hold the (two-connection) control pool while they audit.
    // With one of its two connections taken elsewhere, a refusal still finishes (its audit waits for none).
    const held = await ctl.connect();
    try {
      const late = new Promise<'stuck'>((ok) => setTimeout(() => ok('stuck'), 3000));
      const refused = await Promise.race([on(key.keyId, '4472', temps.secondPassword), late]);
      expect(refused === 'stuck' ? refused : refused.json.error).toBe('device_assigned');
    } finally {
      held.release();
    }
    expect((await ctl.query("select count(*)::int as n from audit_log where action = 'login.device_refused' and account_id = $1 and entity_id = $2", [temps.secondId, key.keyId])).rows[0].n).toBe(3);
    // A wrong password learns nothing about the handset.
    expect((await on(key.keyId, '4472', 'wrong-password-123')).json.error).toBe('sign_in');
    // A new handset is claimed by its first sign-in.
    temps.secondKey = (await newHandset()).keyId;
    const first = await on(temps.secondKey, 'second@example.test', temps.secondPassword);
    expect(first.status).toBe(200);
    const assignments = async () => (await call('GET', '/api/accounts/handsets', { session: temps.lead })).json.assignments as { keyId: string; accountId: string }[];
    expect(await assignments()).toEqual(expect.arrayContaining([
      expect.objectContaining({ keyId: key.keyId, accountId: temps.officerId, badgeNumber: '4471' }),
      expect.objectContaining({ keyId: temps.secondKey, accountId: temps.secondId, assignedBy: expect.stringContaining('sign-in') }),
    ]));
    expect((await call('POST', `/api/accounts/handsets/${temps.secondKey}/assign`, { session: temps.lead, body: {} })).status).toBe(422);
    // Only a compliance lead reassigns.
    expect((await call('POST', `/api/accounts/handsets/${temps.secondKey}/assign`, { session: temps.sup, body: { accountId: temps.supId } })).status).toBe(403);
    // Reassigned to officer 4471: the session on that handset ends and 4472 is refused there.
    expect((await call('POST', `/api/accounts/handsets/${temps.secondKey}/assign`, { session: temps.lead, body: { accountId: temps.officerId } })).json).toEqual({ keyId: temps.secondKey, accountId: temps.officerId });
    expect((await call('GET', '/api/auth/session', { session: first.json.token, token: DEVICE, headers: { 'X-Device-Key': temps.secondKey } })).status).toBe(401);
    expect((await on(temps.secondKey, 'second@example.test', temps.secondPassword)).json.error).toBe('device_assigned');
    // A sign-in that raced the reassignment keeps no session on a handset that is no longer its account's.
    const raced = randomBytes(32).toString('hex');
    await ctl.query("insert into sessions (token_hash, account_id, device_key_id, method, expires_at) values ($1,$2,$3,'email', now() + interval '1 hour')", [digest(raced), temps.secondId, temps.secondKey]);
    expect((await call('GET', '/api/auth/session', { session: raced, token: DEVICE, headers: { 'X-Device-Key': temps.secondKey } })).status).toBe(401);
    // Another council's sign-in claims a handset while a lead here assigns it: the claim stands.
    const elsewhere = (await ctl.query<{ council_id: string }>('select council_id from contexts where id = $1', [ctxB])).rows[0]!.council_id;
    const otherId = (await ctl.query<{ id: string }>("insert into accounts (council_id, email, name, role, password_hash, created_by) values ($1, 'elsewhere@example.test', 'Officer Elsewhere', 'OFFICER', 'x', 'test') returning id", [elsewhere])).rows[0]!.id;
    const racedKey = (await newHandset()).keyId;
    const claim = await ctl.connect();
    try {
      await claim.query('begin');
      await claim.query("insert into device_assignments (device_key_id, account_id, council_id, assigned_by) values ($1,$2,$3,'sign-in: elsewhere')", [racedKey, otherId, elsewhere]);
      const assigning = call('POST', `/api/accounts/handsets/${racedKey}/assign`, { session: temps.lead, body: { accountId: temps.officerId } });
      await new Promise((ok) => setTimeout(ok, 300));
      await claim.query('commit');
      expect((await assigning).status).toBe(404);
    } finally {
      claim.release();
    }
    expect((await ctl.query('select account_id, council_id from device_assignments where device_key_id = $1', [racedKey])).rows[0]).toEqual({ account_id: otherId, council_id: elsewhere });
    expect((await call('POST', `/api/accounts/handsets/${racedKey}/assign`, { session: temps.lead, body: { accountId: null } })).status).toBe(404);
    expect((await ctl.query('select count(*)::int as n from device_assignments where device_key_id = $1', [racedKey])).rows[0].n).toBe(1);
    // Released: the next sign-in claims it again.
    expect((await call('POST', `/api/accounts/handsets/${temps.secondKey}/assign`, { session: temps.lead, body: { accountId: null } })).json).toEqual({ keyId: temps.secondKey, accountId: null });
    expect((await call('POST', `/api/accounts/handsets/${temps.secondKey}/assign`, { session: temps.lead, body: { accountId: null } })).status).toBe(404);
    const again = await on(temps.secondKey, 'second@example.test', temps.secondPassword);
    expect(again.status).toBe(200);
    temps.second = again.json.token;
    expect((await ctl.query("select action from audit_log where entity = 'device' and entity_id = $1 order by id", [temps.secondKey])).rows.map((r) => r.action))
      .toEqual(['device.claimed', 'device.reassigned', 'login.device_refused', 'device.released', 'device.claimed']);
    // Officer 4471's own session on their handset is untouched.
    expect((await call('GET', '/api/auth/session', { device: true, session: temps.officer })).status).toBe(200);
  });

  it('a sign-in that waits on a reassignment keeps its session: the old sessions end before the assignment commits (D51)', async () => {
    const racedKey = (await newHandset()).keyId;
    const old = await on(racedKey, 'second@example.test', temps.secondPassword, '127.0.0.3');
    expect(old.status).toBe(200);
    // Hold the old session's row (outside the server's two-connection pool) so the reassignment's
    // session update waits; meanwhile the new owner signs in on that handset and keeps its session.
    const hold = await admin.connect();
    try {
      await hold.query('begin');
      await hold.query(`select 1 from ${controlSchema}.sessions where token_hash = $1 for update`, [digest(old.json.token)]);
      const assigning = call('POST', `/api/accounts/handsets/${racedKey}/assign`, { session: temps.lead, body: { accountId: temps.officerId } });
      const waiting = async () => (await admin.query("select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()")).rows[0].n as number;
      for (let i = 0; i < 50 && (await waiting()) < 1; i++) await new Promise((ok) => setTimeout(ok, 50));
      await new Promise((ok) => setTimeout(ok, 300));
      // Ending the old sessions is part of the reassignment: until they end, it is not committed,
      // so no sign-in can claim the handset in between and have its new session ended afterwards.
      expect((await admin.query(`select account_id from ${controlSchema}.device_assignments where device_key_id = $1`, [racedKey])).rows[0]?.account_id).toBe(temps.secondId);
      const signingIn = on(racedKey, 'officer@example.test', temps.officerPassword, '127.0.0.3');
      await new Promise((ok) => setTimeout(ok, 300));
      await hold.query('commit');
      expect((await assigning).status).toBe(200);
      const fresh = await signingIn;
      expect(fresh.status).toBe(200);
      expect((await call('GET', '/api/auth/session', { session: fresh.json.token, token: DEVICE, headers: { 'X-Device-Key': racedKey } })).status).toBe(200);
      expect((await call('GET', '/api/auth/session', { session: old.json.token, token: DEVICE, headers: { 'X-Device-Key': racedKey } })).status).toBe(401);
    } finally {
      hold.release();
    }
  });

  it('the officer sets a 6-digit PIN with their password; officer number and PIN unlock the handset; five wrong tries end the session (D51)', async () => {
    const officer = (path: string, body?: unknown) => call('POST', path, { device: true, session: temps.officer, body });
    expect((await call('GET', '/api/auth/session', { device: true, session: temps.officer })).json.account.pinSet).toBe(false);
    expect((await officer('/api/auth/unlock', { badge: '4471', pin: '582039' })).status).toBe(409);
    expect((await officer('/api/auth/pin', { pin: '123456', password: temps.officerPassword })).status).toBe(422);
    expect((await officer('/api/auth/pin', { pin: '944719', password: temps.officerPassword })).json.message).toMatch(/officer number/);
    expect((await officer('/api/auth/pin', { pin: '582039', password: 'wrong-password-123' })).status).toBe(400);
    expect((await officer('/api/auth/pin', { pin: '582039', password: temps.officerPassword })).json).toEqual({ ok: true, pinSet: true });
    expect((await call('GET', '/api/auth/session', { device: true, session: temps.officer })).json.account.pinSet).toBe(true);
    // Only on the handset the session was made on.
    expect((await call('POST', '/api/auth/unlock', { session: temps.officer, body: { badge: '4471', pin: '582039' } })).status).toBe(401);
    const wrong = await officer('/api/auth/unlock', { badge: '4471', pin: '582030' });
    expect([wrong.status, wrong.json.error, wrong.json.message]).toEqual([403, 'pin', 'Officer number or PIN is incorrect. 4 tries left.']);
    expect((await officer('/api/auth/unlock', { badge: '4472', pin: '582039' })).json.message).toMatch(/3 tries left/); // someone else's number
    expect((await officer('/api/auth/unlock', { badge: '4471', pin: '582039' })).json).toEqual({ ok: true });
    expect((await ctl.query('select pin_failures, pin_hash like $2 as hashed from accounts where id = $1', [temps.officerId, '%:%'])).rows[0]).toEqual({ pin_failures: 0, hashed: true });

    // Officer 4472 on their own handset: five wrong tries end that session; email sign-in again.
    const second = (path: string, body?: unknown) => call('POST', path, { token: DEVICE, headers: { 'X-Device-Key': temps.secondKey }, session: temps.second, body });
    expect((await second('/api/auth/pin', { pin: '730415', password: temps.secondPassword })).json.pinSet).toBe(true);
    for (const left of [4, 3, 2, 1]) expect((await second('/api/auth/unlock', { badge: '4472', pin: '000001' })).json.message).toContain(`${left} tr`);
    // The right PIN before the fifth wrong one resets the count.
    expect((await second('/api/auth/unlock', { badge: '4472', pin: '730415' })).json).toEqual({ ok: true });
    for (let i = 0; i < 4; i++) await second('/api/auth/unlock', { badge: '4472', pin: '000001' });
    const fifth = await second('/api/auth/unlock', { badge: '4472', pin: '000001' });
    expect([fifth.status, fifth.json.error]).toEqual([401, 'email_login_required']);
    expect((await second('/api/auth/unlock', { badge: '4472', pin: '730415' })).status).toBe(401);
    expect((await ctl.query("select action from audit_log where account_id = $1 and action like 'unlock.%' order by id", [temps.secondId])).rows.map((r) => r.action))
      .toEqual([...Array(4).fill('unlock.failed'), 'unlock.pin', ...Array(4).fill('unlock.failed'), 'unlock.locked']);
    // The lockout closes the badge sign-in window: email and password first, then the badge works again.
    const badge = await on(temps.secondKey, '4472', temps.secondPassword);
    expect([badge.status, badge.json.error]).toEqual([403, 'email_login_required']);
    expect((await on(temps.secondKey, 'second@example.test', temps.secondPassword)).status).toBe(200);
    expect((await on(temps.secondKey, '4472', temps.secondPassword)).status).toBe(200);
    // A compliance lead resets the PIN: sessions end, the officer sets a new one after email sign-in.
    expect((await call('POST', `/api/accounts/${temps.secondId}/reset-pin`, { session: temps.sup })).status).toBe(403);
    expect((await call('POST', `/api/accounts/${temps.secondId}/reset-pin`, { session: temps.lead })).json).toEqual({ ok: true });
    const list = (await call('GET', '/api/accounts', { session: temps.lead })).json.accounts as { id: string; pinSet: boolean }[];
    expect(list.find((a) => a.id === temps.secondId)?.pinSet).toBe(false);
    expect(JSON.stringify(list)).not.toContain('pin_hash');
  });

  it('duty: sign-on and sign-off; soft Code 1 recipients follow duty sessions only (D52, no Roster tick)', async () => {
    const day = councilDay(Date.now(), SAFETY.timeZone);
    const recipients = () => softCode1Recipients(dbA, '4471', 'parking');
    // The team supervisor has an account but is not on duty: the fallback (no one on duty yet).
    expect(await recipients()).toMatchObject({ fallback: true });
    // Console switchover: the old console's Roster tick is gone. A roster-only supervisor with a
    // shifts row for today is not on duty and gets no soft Code 1 until signed on by radio.
    await dbA.query("insert into staff (id, name, role, team) values ('S-legacy', 'Sgt Roster', 'team_supervisor', 'A')");
    await dbA.query('insert into shifts (staff_id, day) values ($1, $2)', ['S-legacy', day]);
    expect((await recipients()).staffIds).not.toContain('S-legacy');
    expect((await call('POST', '/api/console/staff/S-legacy/shift', { session: temps.sup, body: { day, on: true } })).status).toBe(404);
    const legacy = (await call('GET', '/api/console/duty', { session: temps.sup })).json.staff.find((x: { id: string }) => x.id === 'S-legacy');
    expect(legacy).toMatchObject({ code: 'off' });
    expect(legacy).not.toHaveProperty('shiftTick');
    expect((await call('GET', '/api/console/staff', { session: temps.sup })).json.staff.find((x: { id: string }) => x.id === 'S-legacy')).toMatchObject({ onShift: false });
    // A shift row does not put an account holder on duty either.
    await dbA.query('insert into shifts (staff_id, day) values ($1, $2)', [temps.supId, day]);
    expect((await recipients()).staffIds).not.toContain(temps.supId);
    expect((await call('POST', '/api/duty/me/sign-on', { session: temps.sup, body: {} })).json).toMatchObject({ status: 'on' });
    expect((await recipients()).staffIds).toContain(temps.supId);
    // The officer signs on from the handset; the console sees it.
    expect((await call('GET', '/api/duty/me', { device: true, session: temps.officer })).json.status).toBe('off');
    expect((await call('POST', '/api/duty/me/sign-on', { device: true, session: temps.officer, body: {} })).json).toMatchObject({ status: 'on', session: { signedOnAt: expect.any(Number) } });
    expect((await call('POST', '/api/duty/me/sign-on', { device: true, session: temps.officer, body: {} })).json.status).toBe('on'); // idempotent
    const duty = (await call('GET', '/api/console/duty', { session: temps.sup })).json.staff;
    expect(duty.find((x: { id: string }) => x.id === temps.officerId)).toMatchObject({ hasAccount: true, dutyId: expect.any(String) });
    // D52: roster-only staff go on duty by radio like anyone else.
    await dbA.query("insert into staff (id, name, role, team) values ('S-radio', 'Sgt Radio', 'team_supervisor', 'A')");
    expect((await recipients()).staffIds).not.toContain('S-radio');
    expect((await call('POST', '/api/duty/officers/S-radio/sign-on', { session: temps.sup, body: { note: 'no handset' } })).json).toMatchObject({ status: 'on', code: 'code2', session: { source: 'radio' } });
    expect((await recipients()).staffIds).toContain('S-radio');
    expect((await call('GET', '/api/console/duty', { session: temps.sup })).json.staff.find((x: { id: string }) => x.id === 'S-radio')).toMatchObject({ hasAccount: false, code: 'code2' });
    expect((await call('GET', '/api/console/staff', { session: temps.sup })).json.staff.find((x: { id: string }) => x.id === 'S-radio')).toMatchObject({ onShift: true });
    expect((await call('POST', '/api/duty/officers/S-radio/sign-off', { session: temps.sup, body: {} })).json).toMatchObject({ status: 'off' });
    expect((await recipients()).staffIds).not.toContain('S-radio');
    // The sign-off leaves the shifts table alone: it is history, no longer read.
    expect((await call('POST', '/api/duty/officers/S-legacy/sign-off', { session: temps.sup, body: { note: 'end of shift' } })).json).toMatchObject({ status: 'off' });
    expect((await dbA.query('select 1 from shifts where staff_id = $1 and day = $2', ['S-legacy', day])).rowCount).toBe(1);
  });

  it('Code 2 and Code 26 from the handset; dispatch and supervisors log them by radio, with notes, audited (D52)', async () => {
    const officer = (path: string, body?: unknown) => call('POST', path, { device: true, session: temps.officer, body });
    const me = (await call('GET', '/api/duty/me', { device: true, session: temps.officer })).json;
    expect(me).toMatchObject({ status: 'on', code: 'code2', session: { source: 'handset', availability: 'available' } });
    expect((await officer('/api/duty/me/code26', { on: 'yes' })).status).toBe(422);
    expect((await officer('/api/duty/me/code26', { on: true, note: '  Meal break  ' })).json).toMatchObject({ code: 'code26', session: { availability: 'unavailable', availabilityNote: 'Meal break' } });
    const duty = async (id: string) => ((await call('GET', '/api/console/duty', { session: temps.sup })).json.staff as Record<string, unknown>[]).find((x) => x.id === id)!;
    expect(await duty(temps.officerId)).toMatchObject({ code: 'code26', source: 'handset', availabilityNote: 'Meal break', availabilityBy: expect.stringContaining('Officer 4471') });
    expect((await officer('/api/duty/me/code26', { on: false, note: 'ignored' })).json).toMatchObject({ code: 'code2', session: { availabilityNote: null } });
    // The officer's own handset actions are audited as the officer, not "system".
    const own = (await dbA.query("select action, actor, role from audit_log where entity = 'staff' and entity_id = $1 order by id", [temps.officerId])).rows;
    expect(own.map((r) => r.action)).toEqual(expect.arrayContaining(['duty_sign_on', 'duty_code26', 'duty_code2']));
    for (const r of own) expect(r).toMatchObject({ actor: expect.stringContaining('Officer 4471'), role: 'officer' });
    // An officer cannot log duty for others.
    expect((await officer(`/api/duty/officers/${temps.secondId}/sign-on`, {})).status).toBe(403);
    // Officer 4472 has no handset to hand: the supervisor logs Code 2, Code 26 and the sign-off by radio.
    const radio = (path: string, body?: unknown) => call('POST', `/api/duty/officers/${temps.secondId}/${path}`, { session: temps.sup, body });
    expect((await radio('code26', { on: true })).status).toBe(409); // not on duty yet
    expect((await radio('sign-on', { note: 'Handset flat' })).json).toMatchObject({ code: 'code2', session: { source: 'radio', note: 'Handset flat', signedOnBy: expect.stringContaining('Sgt Lee') } });
    expect((await radio('code26', { on: true, note: 'Court' })).json.code).toBe('code26');
    expect(await duty(temps.secondId)).toMatchObject({ code: 'code26', source: 'radio', note: 'Handset flat', availabilityNote: 'Court' });
    expect((await radio('sign-off', { note: 'End of shift' })).json).toMatchObject({ status: 'off', code: 'off' });
    expect(await duty(temps.secondId)).toMatchObject({ code: 'off', lastSignedOffAt: expect.anything() });
    expect((await dbA.query("select sign_off_source, sign_off_note from duty_sessions where staff_id = $1", [temps.secondId])).rows).toEqual([{ sign_off_source: 'radio', sign_off_note: 'End of shift' }]);
    const audit = await dbA.query("select action, data from audit_log where entity = 'staff' and entity_id = $1 order by id", [temps.secondId]);
    expect(audit.rows.map((r) => [r.action, r.data.source, r.data.note])).toEqual([
      ['duty_sign_on', 'radio', 'Handset flat'], ['duty_code26', 'radio', 'Court'], ['duty_sign_off', 'radio', 'End of shift'],
    ]);
  });

  it("one person's audit trail follows the CommandMAPS tiers: console roles in their branch, not officers; the lead by account", async () => {
    type Row = { at: string; action: string; entity: string; entity_id: string; actor: string };
    const trail = async (session: string, path = `/api/console/staff/${temps.officerId}/audit`) => call('GET', path, { session });
    // Dispatch reads it too (CommandMAPS: read-only roles, within their own branch).
    await dbA.query("insert into staff (id, name, role, team) values ('S-disp', 'Disp One', 'dispatch', 'A') on conflict do nothing");
    const asDispatch = await call('GET', `/api/console/staff/${temps.officerId}/audit`, { token: CONSOLE, headers: { 'X-Staff-Id': 'S-disp' } });
    expect(asDispatch.status).toBe(200);
    const seen = asDispatch.json.audit as Row[];
    // Their duty, what was done to their account, and their own sign-ins; newest first.
    expect(seen.map((r) => r.action)).toEqual(expect.arrayContaining(['duty_sign_on', 'duty_code26', 'account.created', 'password.changed', 'login.email']));
    expect(seen.map((r) => r.at)).toEqual([...seen.map((r) => r.at)].sort().reverse());
    expect(seen.filter((r) => r.entity === 'account').every((r) => r.entity_id === temps.officerId)).toBe(true);
    expect((await trail(temps.sup)).status).toBe(200);
    // Officers may not read anyone's trail (CommandMAPS security fix: officers off the directory).
    expect((await call('GET', `/api/console/staff/${temps.secondId}/audit`, { device: true, session: temps.officer })).status).toBeGreaterThanOrEqual(401);
    // Only within the branch signed in to: someone on another council's roster is not found.
    await dbB.query("insert into staff (id, name, role) values ('S-B1', 'Someone in B', 'officer') on conflict do nothing");
    expect((await trail(temps.sup, '/api/console/staff/S-B1/audit')).status).toBe(404);
    // The lead's trail for the account itself, with this branch's duty for it. Not for a supervisor.
    const lead = (await trail(temps.lead, `/api/console/accounts/${temps.officerId}/audit`)).json.audit as Row[];
    expect(lead.map((r) => r.action)).toEqual(expect.arrayContaining(['duty_sign_on', 'account.created', 'login.email']));
    expect((await trail(temps.sup, `/api/console/accounts/${temps.officerId}/audit`)).status).toBe(403);
    // A lead's own trail holds what was done to them, not the accounts they created.
    const leadId = (await ctl.query<{ id: string }>("select id from accounts where email = 'lead@example.test'")).rows[0]!.id;
    const own = (await trail(temps.lead, `/api/console/accounts/${leadId}/audit`)).json.audit as Row[];
    expect(own.some((r) => r.action === 'account.created' && r.entity_id !== leadId)).toBe(false);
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

  it("a handset signed out, waiting or revoked reaches only the council it is registered with (owner 26/12/2026)", async () => {
    const reg = async (db: Db, officer: string, status: string) => {
      const k = await newHandset();
      await db.query('insert into devices (key_id, public_jwk, officer_number, status, last_seen_at) values ($1,$2,$3,$4,now())', [k.keyId, JSON.stringify(k.publicJwk), officer, status]);
      return k.keyId;
    };
    const from = (keyId: string, officer = '7001') => ({ token: DEVICE, headers: { 'X-Device-Key': keyId, 'X-Officer-Number': officer } });
    const holds = async (db: Db, id: string) => (await db.query('select 1 from alerts where id = $1', [id])).rowCount === 1;
    for (const status of ['approved', 'pending', 'revoked']) {
      const k = await reg(dbB, '7001', status);
      const id = `c1-home-${status}`;
      expect((await call('POST', '/api/code1', { ...from(k), body: { id, at: Date.now() } })).status).toBe(200);
      expect([await holds(dbA, id), await holds(dbB, id)]).toEqual([false, true]);
      // The console is told when the handset is not approved.
      const shown = alertJson((await dbB.query(`select ${ALERT_COLS} from alerts a where a.id = $1`, [id])).rows[0]!);
      expect(shown.handsetStatus).toBe(status === 'approved' ? undefined : status);
      // Its position follows it to the same council.
      expect((await call('POST', `/api/code1/${id}/location`, { ...from(k), body: { lat: -37.8, lng: 144.9, accuracyM: 5 } })).status).toBe(200);
      // Naming another council, or an ended session, changes nothing.
      expect((await call('POST', '/api/code1', { ...from(k), context: ctxA, body: { id: `${id}-named`, at: Date.now() } })).status).toBe(200);
      expect((await call('POST', '/api/code1', { ...from(k), session: 'ended', body: { id: `${id}-ended`, at: Date.now() } })).status).toBe(200);
      for (const x of ['named', 'ended']) expect([await holds(dbA, `${id}-${x}`), await holds(dbB, `${id}-${x}`)]).toEqual([false, true]);
      // Signed out it follows its own alerts there (Codex, PR 179), and reads nobody else's, of either council.
      const seen = async (path: string, session?: string) => {
        const r = await call('GET', path, { ...from(k), session });
        return r.status === 200 ? [...(r.json.own ?? r.json.alerts), ...(r.json.branch_code1 ?? [])].map((a: { id: string }) => a.id).sort() : [r.status, r.json.error];
      };
      await dbB.query("insert into alerts (id, kind, status, officer_number, branch, raised_at, cause, raised_by, recipients) values ('c1-b-colleague','code1','active','7999','parking',now(),'officer_duress','officer','{}') on conflict do nothing");
      const ownIds = [id, `${id}-ended`, `${id}-named`].sort();
      for (const path of ['/api/alerts/live', '/api/safety/alerts']) {
        expect([path, await seen(path)]).toEqual([path, ownIds]);
        // An ended session is still refused, so the handset signs out.
        expect(await seen(path, 'ended')).toEqual([401, 'sign_in']);
      }
      expect((await call('GET', '/api/lists?after=0', from(k))).status).toBe(401);
      // It cancels its own there, by either name, with an ended session too; another handset cannot.
      const other = await reg(dbB, '7001', 'approved');
      expect((await call('POST', `/api/code1/${id}/cancel`, { ...from(other), body: { reason: 'x' } })).status).toBe(403);
      expect((await call('POST', `/api/code1/${id}/cancel`, { ...from(k), body: { reason: 'in error' } })).json).toEqual({ status: 'cancelled' });
      const second = randomUUID();
      expect((await call('POST', '/api/code1', { ...from(k), body: { id: second, at: Date.now() } })).status).toBe(200);
      expect((await call('POST', `/api/safety/code1/${second}/cancel`, { ...from(k), session: 'ended', body: { reason: 'in error' } })).status).toBe(200);
      // Its hot-list hit and answer reach its council, so an answered hit raises nothing.
      const hit = { id: `hit-${status}`, plate: 'ZQF907', hotListEntryId: 'e1', scanId: 's', at: Date.now(), officerNumber: '7001' };
      expect((await call('POST', '/api/hot-hits', { ...from(k), body: { hit } })).status).toBe(200);
      expect((await call('POST', `/api/hot-hits/${hit.id}/response`, { ...from(k), body: { response: 'safe_clear', hit } })).status).toBe(200);
      expect((await dbB.query('select response from hot_hits where id = $1', [hit.id])).rows[0].response).toBe('safe_clear');
      expect((await dbA.query('select 1 from hot_hits where id = $1', [hit.id])).rowCount).toBe(0);
    }
    // Registered with both (moved between councils): the one it was last used with.
    const moved = await reg(dbA, '7002', 'approved');
    await dbA.query("update devices set last_seen_at = now() - interval '30 days' where key_id = $1", [moved]);
    await dbB.query("insert into devices (key_id, public_jwk, officer_number, status, last_seen_at) select key_id, $2, officer_number, 'pending', now() from (values ($1, '7002')) v(key_id, officer_number)", [moved, JSON.stringify((await dbA.query('select public_jwk from devices where key_id = $1', [moved])).rows[0].public_jwk)]);
    expect((await call('POST', '/api/code1', { ...from(moved, '7002'), body: { id: 'c1-moved', at: Date.now() } })).status).toBe(200);
    expect([await holds(dbA, 'c1-moved'), await holds(dbB, 'c1-moved')]).toEqual([false, true]);
  });

  it('the council a handset is assigned to decides, even before it is registered or while an older registration stands', async () => {
    const k = await newHandset();
    const o = { token: DEVICE, headers: { 'X-Device-Key': k.keyId, 'X-Officer-Number': '7004' } };
    // Assigned to B by its first sign-in, and not registered anywhere yet.
    await ctl.query("insert into device_assignments (device_key_id, account_id, council_id, assigned_by) values ($1,$2,$3,'test')", [k.keyId, temps.officerId, councilIds.b]);
    try {
      expect((await call('POST', '/api/code1', { ...o, body: { id: 'c1-assigned', at: Date.now() } })).status).toBe(200);
      // An old registration with A, even a more recent one, never draws it away from B.
      await dbA.query("insert into devices (key_id, public_jwk, officer_number, status, last_seen_at) values ($1,$2,'7004','approved',now())", [k.keyId, JSON.stringify(k.publicJwk)]);
      expect((await call('POST', '/api/code1', { ...o, context: ctxA, body: { id: 'c1-assigned-2', at: Date.now() } })).status).toBe(200);
      for (const id of ['c1-assigned', 'c1-assigned-2']) {
        expect((await dbA.query('select 1 from alerts where id = $1', [id])).rowCount).toBe(0);
        expect((await dbB.query('select 1 from alerts where id = $1', [id])).rowCount).toBe(1);
      }
      const live = await call('GET', '/api/alerts/live', o);
      expect([live.status, live.json.own.length, live.json.branch_code1]).toEqual([200, 2, []]);
    } finally {
      await ctl.query('delete from device_assignments where device_key_id = $1', [k.keyId]);
    }
  });

  it('a key no council knows is refused at once: no council is guessed for its Code 1, reads or registration', async () => {
    const k = await newHandset();
    const o = { token: DEVICE, headers: { 'X-Device-Key': k.keyId, 'X-Officer-Number': '7003' } };
    for (const context of [undefined, ctxA, ctxB]) {
      const c1 = await call('POST', '/api/code1', { ...o, context, body: { id: 'c1-unknown', at: Date.now() } });
      expect([c1.status, c1.json.error]).toEqual([403, 'unknown_device']);
      expect(c1.json.message).toContain('radio');
    }
    for (const db of [dbA, dbB]) expect((await db.query("select 1 from alerts where id = 'c1-unknown'")).rowCount).toBe(0);
    expect((await call('GET', '/api/alerts/live', o)).status).toBe(401);
    // Checking the connection and for an update is public: it comes before registering or signing in (Codex, PR 179).
    const elsewhere = await newHandset();
    await dbB.query("insert into devices (key_id, public_jwk, officer_number, status) values ($1,$2,'7005','approved')", [elsewhere.keyId, JSON.stringify(elsewhere.publicJwk)]);
    for (const key of [k.keyId, elsewhere.keyId]) for (const path of ['/api/health', '/api/app/release']) {
      expect([path, (await call('GET', path, { ...o, headers: { ...o.headers, 'X-Device-Key': key } })).status]).toEqual([path, 200]);
    }
    expect((await call('POST', '/api/devices/register', { ...o, body: { publicJwk: k.publicJwk, officerNumber: '7003' } })).status).toBe(401);
    expect((await dbA.query('select 1 from devices where key_id = $1', [k.keyId])).rowCount).toBe(0);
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
