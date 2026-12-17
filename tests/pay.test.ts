/**
 * The pay-your-fine portal (owner 17/12/2026; server/pay). The provider switch and the front
 * router's per-branch links run without a database; the payment flow runs against PostgreSQL when
 * PLATEWATCH_TEST_DATABASE_URL is set (docs/BACKEND.md §Testing).
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import { createPool, type Db } from '../server/db';
import { createFront } from '../server/front';
import { HttpError } from '../server/http';
import { normaliseNumber } from '../server/pay/portal';
import { defaultPayId, enabledProviders, updateSettings, type PayEnv } from '../server/pay/providers';
import type { SafetyConfig } from '../server/safety';
import { openContext, schemaFor } from '../server/tenancy';
import { scanPhotoId } from '../src/lib/evidenceAmend';

const URL_ = process.env.PLATEWATCH_TEST_DATABASE_URL;
const CONSOLE = 'console-token-for-tests-0123456789';
const SAFETY: SafetyConfig = { timeZone: 'Australia/Melbourne', defaultBranch: 'parking', hotAckSeconds: 60, watchdogGraceSeconds: 20, radioEscalateSeconds: 0 };
const ENV: PayEnv = { council: 'copp', payIdDomain: 'pay.example.com.au' };

const refused = (fn: () => unknown, status: number, code: string) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError);
    expect([(e as HttpError).status, (e as HttpError).code]).toEqual([status, code]);
    return (e as HttpError).message;
  }
  throw new Error('not refused');
};

describe('payment route switch', () => {
  it('gives each council its own default PayID from the CivicMAPS domain', () => {
    expect(defaultPayId(ENV)).toBe('copp@pay.example.com.au');
    expect(defaultPayId({ council: 'com', payIdDomain: 'Pay.Example.com.au' })).toBe('com@pay.example.com.au');
    expect(defaultPayId({ council: 'com' })).toBeUndefined();
    expect(defaultPayId({ council: 'com', payIdDomain: 'not a domain' })).toBeUndefined();
  });

  it('switches PayID on only with a PayID and the payee name the bank shows', () => {
    expect(refused(() => updateSettings({}, { payid: { enabled: true } }, ENV), 422, 'unavailable')).toMatch(/payee name/);
    expect(refused(() => updateSettings({}, { payid: { enabled: true, payeeName: 'City of Port Phillip' } }, { council: 'copp' }), 422, 'unavailable')).toMatch(/PayID/);
    refused(() => updateSettings({}, { payid: { enabled: true, payId: 'not-an-email', payeeName: 'X' } }, ENV), 422, 'invalid');
    const on = updateSettings({}, { payid: { enabled: true, payeeName: '  City  of Port Phillip ' } }, ENV);
    expect(on.payid).toEqual({ enabled: true, payeeName: 'City of Port Phillip' });
    expect(enabledProviders(on, ENV).map((p) => p.kind)).toEqual(['payid']);
    // The council's own PayID replaces the default; the default is not stored.
    expect(updateSettings({}, { payid: { enabled: true, payId: 'Parking@PortPhillip.example', payeeName: 'X' } }, ENV).payid?.payId).toBe('parking@portphillip.example');
    expect(updateSettings({}, { payid: { enabled: true, payId: 'copp@pay.example.com.au', payeeName: 'X' } }, ENV).payid?.payId).toBeUndefined();
  });

  it('cannot switch PayTo on until a provider is connected, and the test route only in development', () => {
    expect(refused(() => updateSettings({}, { payto: { enabled: true } }, ENV), 422, 'unavailable')).toMatch(/PayTo provider/);
    refused(() => updateSettings({}, { test: { enabled: true } }, ENV), 422, 'unavailable');
    expect(updateSettings({}, { test: { enabled: true } }, { ...ENV, testProvider: true }).test).toEqual({ enabled: true });
    // Switching off always works; other routes are kept.
    const both = updateSettings(updateSettings({}, { test: { enabled: true } }, { ...ENV, testProvider: true }), { payto: { enabled: false } }, ENV);
    expect(both).toEqual({ test: { enabled: true }, payto: { enabled: false } });
    // A route switched on in development is not offered on a server without the test provider.
    expect(enabledProviders(both, ENV)).toEqual([]);
    refused(() => updateSettings({}, { card: { enabled: true } }, ENV), 422, 'invalid');
    refused(() => updateSettings({}, { payid: { enabled: 'yes' } }, ENV), 422, 'invalid');
  });

  it('reads the infringement number as printed', () => {
    expect(normaliseNumber('00012 345678 901 2345 67')).toBe('00012345678901234567');
    expect(normaliseNumber('00012-345678-901-2345-67')).toBe('00012345678901234567');
    expect(normaliseNumber(42)).toBe('');
  });
});

describe('front router: each branch has its own pay link', () => {
  const answer = (label: string) => (_req: IncomingMessage, res: ServerResponse) => void res.end(label);
  const front = createFront([
    { id: randomUUID(), legacy: true, councilCode: 'com', branchKey: 'parking', handler: answer('com/parking') },
    { id: randomUUID(), legacy: false, councilCode: 'copp', councilName: 'City of Port Phillip', branchKey: 'parking', branchName: 'Parking', handler: answer('copp/parking') },
    { id: randomUUID(), legacy: false, councilCode: 'copp', councilName: 'City of Port Phillip', branchKey: 'local-laws', handler: answer('copp/local-laws') },
  ]);
  let server: Server;
  let base = '';
  beforeAll(async () => {
    server = createServer((req, res) => void front(req, res));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  const get = (path: string, init?: RequestInit) => fetch(base + path, { redirect: 'manual', ...init }).then(async (r) => [r.status, await r.text()]);

  it('sends the page and its API to the branch the link names, with no session', async () => {
    expect(await get('/pay/copp/local-laws/')).toEqual([200, 'copp/local-laws']);
    expect(await get('/pay/copp/parking')).toEqual([200, 'copp/parking']);
    expect(await get('/api/public/pay/com/parking/info')).toEqual([200, 'com/parking']);
    expect(await get('/api/public/pay/copp/parking/notice', { method: 'POST', body: '{}' })).toEqual([200, 'copp/parking']);
  });

  it('serves the council\'s Pay / Apply / Request page from one of its own contexts', async () => {
    expect(await get('/pay/copp/')).toEqual([200, 'copp/parking']);
    expect(await get('/pay/copp')).toEqual([200, 'copp/parking']);
    expect(await get('/pay/copp/hub.js')).toEqual([200, 'copp/parking']);
    expect(await get('/pay/com/pay.css')).toEqual([200, 'com/parking']);
  });

  it('lists the council\'s services and their pay links, and no other council\'s', async () => {
    const [status, body] = await get('/api/public/pay/copp');
    expect(status).toBe(200);
    expect(JSON.parse(body as string)).toEqual({
      council: 'copp', councilName: 'City of Port Phillip',
      services: [
        { branch: 'parking', branchName: 'Parking', link: '/pay/copp/parking/' },
        { branch: 'local-laws', branchName: 'Local laws', link: '/pay/copp/local-laws/' },
      ],
    });
    expect((await get('/api/public/pay/nope'))[0]).toBe(404);
    expect((await get('/api/public/pay/copp', { method: 'POST', body: '{}' }))[0]).toBe(404);
  });

  it('refuses a link that names no branch, and never falls back to the legacy context', async () => {
    for (const path of ['/pay/copp/animals/', '/pay/', '/pay', '/api/public/pay/COPP/parking/info', '/pay/x/parking/', '/pay/nope/', '/pay/copp/a/b.js', '/pay/copp/x.html']) {
      expect((await get(path))[0]).toBe(404);
    }
  });
});

describe.runIf(!!URL_)('pay-your-fine portal (PostgreSQL)', () => {
  const schema = schemaFor(randomUUID());
  let db: Db;
  let server: Server;
  let base = '';
  const NUMBER = '00012345678901234567';
  const OTHER = '00012345678901234568';
  const council = 'copp';
  const API = `/api/public/pay/${council}/parking`;

  const call = async (method: string, path: string, body?: unknown, staff?: string) => {
    const headers: Record<string, string> = body === undefined ? {} : { 'Content-Type': 'application/json' };
    if (staff) Object.assign(headers, { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': staff });
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, type, json: type.includes('json') ? ((await res.json()) as Record<string, any>) : null, bytes: type.includes('json') ? null : Buffer.from(await res.arrayBuffer()) };
  };

  const record = (number: string, extra: Record<string, unknown> = {}) => ({
    number, handoffId: 'h', offenceCode: '701', offenceOverridden: false, notes: 'For prosecutions only',
    handoff: {
      location: { street: 'Fitzroy Street', fromStreet: 'Grey Street', toStreet: 'Park Street', side: 'east', suburb: 'St Kilda' },
      evidence: [{ scanId: 'scan-1', role: 'scan', sha256: 'a'.repeat(64), capturedAt: '2026-12-15T10:00:00+11:00' }, { scanId: 'scan-1', role: 'payment_ticket', sha256: 'b'.repeat(64), capturedAt: '2026-12-15T10:00:00+11:00' }],
    },
    photos: [
      { id: 'p-vehicle', role: 'vehicle', capturedAt: '2026-12-15T10:01:00+11:00', sha256: 'c'.repeat(64), source: 'camera', mime: 'image/jpeg' },
      { id: 'p-affixed', role: 'notice_affixed', capturedAt: '2026-12-15T11:02:00+11:00', sha256: 'd'.repeat(64), source: 'camera', mime: 'image/jpeg' },
    ],
    timeFrom: '2026-12-15T08:00:00+11:00', offenceAt: '2026-12-15T10:00:00+11:00', timeTo: '2026-12-15T11:01:00+11:00', issuedAt: '2026-12-15T11:01:00+11:00',
    officerNumber: '4471', vehicle: { registration: 'ABC123', registrationState: 'VIC', make: 'Holden', type: 'Sedan', colour: 'Blue' },
    service: { method: 'affix' }, penalty: { cents: 10500, units: 0.5, register: 'VIC-2026-27', council }, dueDate: '2027-01-12',
    ...extra,
  });

  beforeAll(async () => {
    db = (await openContext({ url: URL_ }, schema)).db;
    await db.query("insert into devices (key_id, public_jwk, officer_number, status) values ('k1', '{}', '4471', 'approved')");
    await db.query("insert into staff (id, name, role, team) values ('CL', 'Casey Lead', 'compliance_lead', null), ('TS', 'Tash Super', 'team_supervisor', 'A'), ('DS', 'Dee Spatch', 'dispatch', null)");
    for (const [number, status] of [[NUMBER, 'issued'], [OTHER, 'voided']] as const) {
      await db.query(
        `insert into infringements (number, key_id, scan_id, officer_number, status, plate, offence_code, issued_at, record, allocated_at)
         values ($1, 'k1', 'scan-1', '4471', $2, 'ABC123', '701', '2026-12-15T00:01:00Z', $3, now())`,
        [number, status, JSON.stringify(record(number))],
      );
    }
    await db.query("insert into evidence (scan_id, sha256, mime, bytes) values ('scan-1', $1, 'image/jpeg', $2)", ['a'.repeat(64), Buffer.from('scan-jpeg')]);
    await db.query("insert into infringement_photos (number, photo_id, sha256, mime, bytes) values ($1, 'p-vehicle', $2, 'image/jpeg', $3), ($1, 'p-affixed', $4, 'image/jpeg', $5)",
      [NUMBER, 'c'.repeat(64), Buffer.from('vehicle-jpeg'), 'd'.repeat(64), Buffer.from('affixed-jpeg')]);
    const handler = createApp(db, {
      council, consoleToken: CONSOLE, deviceToken: 'device-token-for-tests-0123456789', corsOrigins: ['*'], consoleDir: 'server/console', version: 'test', safety: SAFETY,
      pay: { branchKey: 'parking', branchName: 'Parking', councilName: 'City of Port Phillip', payIdDomain: 'pay.example.com.au', testProvider: true, trustProxy: true, lookupFailures: 4 },
      payDir: 'server/pay/public',
    });
    server = createServer((req, res) => void handler(req, res));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    await db?.end();
    const admin = createPool(URL_);
    await admin.query(`drop schema if exists "${schema}" cascade`);
    await admin.end();
  });

  it('serves the one page at this branch\'s link only', async () => {
    const page = await fetch(`${base}/pay/${council}/parking/`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Pay an infringement notice');
    expect((await fetch(`${base}/pay/${council}/parking`, { redirect: 'manual' })).headers.get('location')).toBe(`/pay/${council}/parking/`);
    expect((await fetch(`${base}/pay/${council}/local-laws/`)).status).toBe(404);
    const hub = await fetch(`${base}/pay/${council}/`);
    expect(hub.status).toBe(200);
    expect(await hub.text()).toContain('Pay, apply or request');
    expect(hub.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect((await fetch(`${base}/pay/${council}/hub.js`)).status).toBe(200);
    expect((await fetch(`${base}/pay/${council}`, { redirect: 'manual' })).headers.get('location')).toBe(`/pay/${council}/`);
    expect((await fetch(`${base}/pay/${council}/index.html`)).status).toBe(404);
    expect((await call('GET', `/api/public/pay/com/parking/info`)).status).toBe(404);
    const info = await call('GET', `${API}/info`);
    expect(info.json).toEqual({ council, councilName: 'City of Port Phillip', branch: 'parking', branchName: 'Parking', timeZone: 'Australia/Melbourne', reviewPath: null, providers: [] });
  });

  it('shows the notice, its copy and the photos taken at issue for the right number and plate only', async () => {
    const n = await call('POST', `${API}/notice`, { number: '00012 345678 901 2345 67', plate: 'abc 123' });
    expect(n.status).toBe(200);
    expect(n.json).toMatchObject({ number: NUMBER, state: 'unpaid', amountCents: 10500, dueDate: '2027-01-12', providers: [], payments: [], test: false });
    expect(n.json!.location).toEqual({ street: 'Fitzroy Street', fromStreet: 'Grey Street', toStreet: 'Park Street', suburb: 'St Kilda' });
    // The scan and the wizard photo; never the payment ticket or the affixed-notice photo.
    expect(n.json!.photos.map((p: { id: string }) => p.id)).toEqual([scanPhotoId('scan-1', 'scan'), 'p-vehicle']);
    expect(n.json!.copy.join('\n')).toContain('City of Port Phillip');
    expect(n.json!.copy.join('\n')).not.toMatch(/prosecutions/);
    const photo = await call('POST', `${API}/photo`, { number: NUMBER, plate: 'ABC123', photoId: 'p-vehicle' });
    expect([photo.status, photo.bytes?.toString()]).toEqual([200, 'vehicle-jpeg']);
    expect((await call('POST', `${API}/photo`, { number: NUMBER, plate: 'ABC123', photoId: scanPhotoId('scan-1', 'scan') })).bytes?.toString()).toBe('scan-jpeg');
    expect((await call('POST', `${API}/photo`, { number: NUMBER, plate: 'ABC123', photoId: 'p-affixed' })).status).toBe(404);
    // A withdrawn notice is shown as withdrawn, with nothing to pay.
    expect((await call('POST', `${API}/notice`, { number: OTHER, plate: 'ABC123' })).json).toMatchObject({ state: 'withdrawn', providers: [] });
  });

  it('answers a wrong plate as not found, and limits failed look-ups per address', async () => {
    const wrong = await call('POST', `${API}/notice`, { number: NUMBER, plate: 'XYZ999' });
    expect([wrong.status, wrong.json!.error]).toEqual([404, 'not_found']);
    const missing = await call('POST', `${API}/notice`, { number: '99999999999999999999', plate: 'ABC123' });
    expect(missing.json!.message).toBe(wrong.json!.message);
    await call('POST', `${API}/notice`, { number: 'nope', plate: 'ABC123' });
    await call('POST', `${API}/photo`, { number: NUMBER, plate: 'XYZ999', photoId: 'p-vehicle' });
    // Four failures: even the right number and plate are refused for a while.
    expect((await call('POST', `${API}/notice`, { number: NUMBER, plate: 'ABC123' })).status).toBe(429);
  });

  it('lets the compliance lead switch PayID on; other roles cannot', async () => {
    const pay = await call('GET', '/api/console/pay', undefined, 'DS');
    expect(pay.json).toMatchObject({ portalPath: `/pay/${council}/parking/` });
    expect(pay.json!.providers.find((p: { kind: string }) => p.kind === 'payid')).toMatchObject({ live: false, defaultPayId: 'copp@pay.example.com.au' });
    expect(pay.json!.providers.find((p: { kind: string }) => p.kind === 'payto').unavailable).toMatch(/PayTo provider/);
    expect((await call('PUT', '/api/console/pay/settings', { providers: { payid: { enabled: true, payeeName: 'City of Port Phillip' } } }, 'TS')).status).toBe(403);
    const saved = await call('PUT', '/api/console/pay/settings', { providers: { payid: { enabled: true, payeeName: 'City of Port Phillip' }, test: { enabled: true } } }, 'CL');
    expect(saved.status).toBe(200);
    expect((await call('PUT', '/api/console/pay/settings', { providers: { payto: { enabled: true } } }, 'CL')).status).toBe(422);
    const audit = await db.query("select actor, action from audit_log where action = 'pay_settings_saved'");
    expect(audit.rows).toEqual([{ actor: 'Casey Lead (CL)', action: 'pay_settings_saved' }]);
  });

  it('PayID: the payer is told where and what to pay; staff confirm it from the bank statement', async () => {
    // A new address (the failure limit above is per address).
    const headers = { 'X-Forwarded-For': '203.0.113.7' };
    const post = async (path: string, body: unknown) => {
      const res = await fetch(base + API + path, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: res.status, json: (await res.json()) as Record<string, any> };
    };
    const who = { number: NUMBER, plate: 'ABC123' };
    const n = await post('/notice', who);
    expect(n.json.providers.map((p: { kind: string }) => p.kind)).toEqual(['payid', 'test']);
    const started = await post('/payments', { ...who, provider: 'payid' });
    expect(started.status).toBe(200);
    const p = started.json.payment;
    expect(p).toMatchObject({ provider: 'payid', status: 'awaiting_payment', amountCents: 10500, reference: NUMBER });
    expect(p.instructions).toEqual({ kind: 'payid', amountCents: 10500, reference: NUMBER, payId: 'copp@pay.example.com.au', payeeName: 'City of Port Phillip' });
    // Starting again returns the same payment.
    expect((await post('/payments', { ...who, provider: 'payid' })).json.payment.id).toBe(p.id);
    expect((await post('/payments', { ...who, provider: 'payto' })).status).toBe(409);
    // "I have paid" is recorded and never marks the notice paid.
    expect((await post(`/payments/${p.id}/reported`, who)).json.payment.status).toBe('reported');
    expect((await post('/notice', who)).json).toMatchObject({ state: 'unpaid', payments: [{ id: p.id, status: 'reported' }] });
    // Staff only: dispatch cannot confirm; the amount must match; PayID needs the bank reference.
    expect((await call('POST', `/api/console/pay/payments/${p.id}/confirm`, { bankReference: 'NPP123', amountCents: 10500 }, 'DS')).status).toBe(403);
    expect((await call('POST', `/api/console/pay/payments/${p.id}/confirm`, { bankReference: 'NPP123', amountCents: 10000 }, 'TS')).status).toBe(422);
    expect((await call('POST', `/api/console/pay/payments/${p.id}/confirm`, { amountCents: 10500 }, 'TS')).status).toBe(422);
    const ok = await call('POST', `/api/console/pay/payments/${p.id}/confirm`, { bankReference: 'NPP123', amountCents: 10500 }, 'TS');
    expect(ok.json).toEqual({ status: 'confirmed', number: NUMBER });
    expect((await post('/notice', who)).json).toMatchObject({ state: 'paid', providers: [], payments: [] });
    const inf = (await db.query('select status, paid_at from infringements where number = $1', [NUMBER])).rows[0];
    expect(inf.status).toBe('paid');
    const events = (await db.query('select actor, action, from_status, to_status from infringement_events where number = $1 order by id', [NUMBER])).rows;
    expect(events).toEqual([
      { actor: 'payer', action: 'payment_started', from_status: null, to_status: null },
      { actor: 'Tash Super', action: 'payment_confirmed', from_status: 'issued', to_status: 'paid' },
    ]);
    // Paid once: no second confirmation, no new payment.
    expect((await call('POST', `/api/console/pay/payments/${p.id}/confirm`, { bankReference: 'NPP123', amountCents: 10500 }, 'TS')).status).toBe(409);
    expect((await post('/payments', { ...who, provider: 'payid' })).status).toBe(409);
    const list = await call('GET', '/api/console/pay/payments?status=confirmed', undefined, 'DS');
    expect(list.json!.payments).toMatchObject([{ id: p.id, status: 'confirmed', providerRef: 'NPP123', confirmedBy: 'Tash Super' }]);
  });

  it('test route: the simulated provider event marks the notice paid, and cancels the other open payment', async () => {
    const number = '00012345678901234569';
    await db.query(
      `insert into infringements (number, key_id, scan_id, officer_number, status, plate, offence_code, issued_at, record, allocated_at)
       values ($1, 'k1', 'scan-1', '4471', 'issued', 'TST001', '701', now(), $2, now())`,
      [number, JSON.stringify(record(number, { vehicle: { registration: 'TST001' }, test: true }))],
    );
    const headers = { 'X-Forwarded-For': '203.0.113.8', 'Content-Type': 'application/json' };
    const post = async (path: string, body: unknown) => {
      const res = await fetch(base + API + path, { method: 'POST', headers, body: JSON.stringify(body) });
      return { status: res.status, json: (await res.json()) as Record<string, any> };
    };
    const who = { number, plate: 'TST001' };
    expect((await post('/notice', who)).json.test).toBe(true);
    const payid = (await post('/payments', { ...who, provider: 'payid' })).json.payment;
    const test = (await post('/payments', { ...who, provider: 'test' })).json.payment;
    // Staff cannot confirm a provider-confirmed payment by hand.
    expect((await call('POST', `/api/console/pay/payments/${test.id}/confirm`, { bankReference: 'X', amountCents: 10500 }, 'TS')).status).toBe(409);
    expect((await post(`/payments/${payid.id}/simulate`, who)).status).toBe(404);
    expect((await post(`/payments/${test.id}/simulate`, who)).json).toEqual({ state: 'paid' });
    const rows = (await db.query('select provider, status from payments where number = $1 order by provider', [number])).rows;
    expect(rows).toEqual([{ provider: 'payid', status: 'cancelled' }, { provider: 'test', status: 'confirmed' }]);
  });
});
