/**
 * WS4 S1c: the /api/safety/* aliases in the rebuild's shape (D27), against a real PostgreSQL
 * database, beside the old routes: Code 1 and the soft Code 1 path on both names, a hit not yet
 * synced, a handset clock 30 s fast, versions on console actions, UUID alert IDs (D38), the
 * officer's CODE 1 closing the soft Code 1 (D39), one open Code 1 per officer (D40), the officer
 * as an account (D37), and no aliases when hosted (D34). Its schema has a random name.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import type { Db } from '../server/db';
import { alertActions, officerCode1ForHit, runWatchdog, type SafetyConfig } from '../server/safety';
import { tx } from '../server/db';
import { openContext } from '../server/tenancy';
import { generateSigningKey } from '../src/lib/inNumber';
import { at } from './fixtures';

const URL_ = process.env.PLATEWATCH_TEST_DATABASE_URL;
const DEVICE = 'device-token-for-tests-0123456789';
const CONSOLE = 'console-token-for-tests-0123456789';
const SAFETY: SafetyConfig = { timeZone: 'Australia/Melbourne', defaultBranch: 'parking', hotAckSeconds: 60, watchdogGraceSeconds: 20, radioEscalateSeconds: 0 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const T0 = at(2026, 11, 21, 9, 0, 0);

describe.runIf(!!URL_)('safety aliases (PostgreSQL)', () => {
  const admin = URL_ ? new pg.Pool({ connectionString: URL_, max: 1 }) : (undefined as unknown as pg.Pool);
  const schema = `platewatch_alias_${randomBytes(5).toString('hex')}`;
  let db: Db;
  let server: Server;
  let base = '';
  let clock = T0;
  const keys: Record<string, string> = {};
  const accountOf4471 = randomUUID();

  type Opts = { body?: unknown; officer?: string; staff?: string; consoleToken?: boolean; anonymous?: boolean; headers?: Record<string, string> };
  const call = async (method: string, path: string, o: Opts = {}) => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.consoleToken) headers.Authorization = `Bearer ${CONSOLE}`;
    else if (o.staff) Object.assign(headers, { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': o.staff });
    else Object.assign(headers, { Authorization: `Bearer ${DEVICE}`, 'X-Device-Key': keys[o.officer ?? '4471']! }, o.anonymous ? {} : { 'X-Officer-Number': o.officer ?? '4471' });
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : null) as Record<string, any> };
  };
  const where = { latitude: -37.81277, longitude: 144.96443, accuracyMeters: 4 };
  const newHit = (patch: Record<string, unknown> = {}) => ({
    id: randomUUID(), plate: 'ZQF 907', hotListEntryId: 'e1', listName: 'Little Bourke St S', riskLevel: 'extreme',
    alertMessage: 'Do not approach', vehicle: { make: 'Toyota', type: 'sedan', colour: 'Silver' }, seenAt: clock, location: where, ...patch,
  });
  const live = (officer = '4471') => call('GET', '/api/safety/alerts', { officer });
  const consoleFeed = (staff = 'D1') => call('GET', '/api/safety/alerts', { staff });
  const act = (id: string, staff: string, body: Record<string, unknown>) => call('POST', `/api/safety/alerts/${id}/actions`, { staff, body });
  const versionOf = async (id: string) => (await db.query<{ version: number }>('select version from alerts where id = $1', [id])).rows[0]!.version;

  beforeAll(async () => {
    db = (await openContext({ url: URL_! }, schema)).db;
    const app = createApp(db, { council: 'com', deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', now: () => clock, safety: SAFETY });
    server = createServer((req, res) => void app(req, res));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const roster = [
      { id: 'S1', name: 'Sgt Lee', role: 'team_supervisor', team: 'A' },
      { id: 'D1', name: 'Dispatcher Kim', role: 'dispatch' },
      { id: 'O4471', name: 'Officer 4471', role: 'officer', officerNumber: '4471', team: 'A' },
      { id: 'O5123', name: 'Officer 5123', role: 'officer', officerNumber: '5123', team: 'A' },
      // A supervisor on patrol: a console role and a handset of their own (BE-19).
      { id: 'S9', name: 'Sgt Patrol', role: 'team_supervisor', team: 'B', officerNumber: '9901' },
    ];
    for (const [i, st] of roster.entries()) expect((await call('POST', '/api/console/staff', i ? { staff: 'S1', body: st } : { consoleToken: true, body: st })).status).toBe(200);
    // On duty by radio (D52): the Roster tick is gone since the console switchover.
    for (const id of ['S1', 'S9']) expect((await call('POST', `/api/duty/officers/${id}/sign-on`, { staff: 'S1', body: {} })).json).toMatchObject({ status: 'on' });
    await db.query("update staff set account_id = $1 where id = 'O4471'", [accountOf4471]);
    // Two handsets with an officer number, and two registered without one ("unknown").
    for (const officer of ['4471', '5123', '9901', 'anonA', 'anonB']) {
      const key = await generateSigningKey();
      keys[officer] = key.keyId;
      const anonymous = officer.startsWith('anon');
      expect((await call('POST', '/api/devices/register', { officer, anonymous, body: { publicJwk: key.publicJwk, label: `handset ${officer}`, ...(anonymous ? {} : { officerNumber: officer }) } })).status).toBe(200);
      expect((await call('POST', `/api/console/devices/${key.keyId}/decision`, { staff: 'S1', body: { approve: true } })).json).toEqual({ status: 'approved' });
    }
  });

  afterAll(async () => {
    await new Promise((r) => server?.close(r));
    await db?.end();
    await admin.query(`drop schema if exists "${schema}" cascade`);
    await admin.end();
  });

  it('a hit, then the soft Code 1 at the deadline: not before (409), unknown hit 404, accepted at it; UUID alert in the rebuild shape', async () => {
    const h = newHit();
    // A soft Code 1 for a hit the server has not seen: 404 (resent after the hit, D27).
    expect((await call('POST', `/api/safety/hot-list-hits/${h.id}/soft-code1`, { body: {} })).status).toBe(404);
    const made = await call('POST', '/api/safety/hot-list-hits', { body: h });
    expect(made.status).toBe(201);
    expect(made.json).toEqual({ hitId: h.id, ackDeadline: new Date(clock + 60_000).toISOString(), ackSeconds: 60 });
    expect((await call('POST', '/api/safety/hot-list-hits', { body: h })).status).toBe(201); // a retry is the same hit
    expect((await call('POST', '/api/safety/hot-list-hits', { officer: '5123', body: h })).status).toBe(409); // another officer's ID
    clock += 50_000;
    expect((await call('POST', `/api/safety/hot-list-hits/${h.id}/soft-code1`, { body: {} })).status).toBe(409);
    clock += 5_000; // 5 s before the deadline: accepted (tolerance)
    const soft = await call('POST', `/api/safety/hot-list-hits/${h.id}/soft-code1`, { body: { location: { latitude: -37.8128, longitude: 144.9644 } } });
    expect(soft.status).toBe(200);
    expect(soft.json).toMatchObject({ status: 'raised', alert: { id: expect.stringMatching(UUID), kind: 'soft_code1', status: 'active', version: 1, cause: 'hot_list_timeout', officer: { id: accountOf4471, name: 'Officer 4471' }, officerNumber: '4471', location: { latitude: -37.8128, longitude: 144.9644 }, hit: { id: h.id, plate: 'ZQF907', riskLevel: 'extreme', listName: 'Little Bourke St S', vehicle: { make: 'Toyota' } }, actions: [] } });
    // The same soft Code 1 from every path: the alias again, the old route, the watchdog.
    expect((await call('POST', `/api/safety/hot-list-hits/${h.id}/soft-code1`, { body: {} })).json.alert.id).toBe(soft.json.alert.id);
    expect((await call('POST', '/api/alerts/soft-code1', { body: { hit: { id: h.id, plate: 'ZQF907', hotListEntryId: 'e1', at: h.seenAt } } })).json.id).toBe(soft.json.alert.id);
    expect((await runWatchdog(db, SAFETY, clock + 120_000)).softCode1).toEqual([]);
    // The console sees it with its version and the actions it may take.
    const feed = (await consoleFeed('D1')).json;
    expect(feed.alerts.find((a: { id: string }) => a.id === soft.json.alert.id)).toMatchObject({ version: 1, actions: ['acknowledge', 'radio_ok', 'escalate'], recipients: { fallback: false } });
  });

  it('a handset clock 30 s fast: 409 before the deadline, accepted at it', async () => {
    const h = newHit({ seenAt: clock + 30_000 }); // the handset's clock reads 30 s ahead
    await call('POST', '/api/safety/hot-list-hits', { body: h });
    clock += 60_000; // the handset's deadline has passed by its own clock; the server's has 30 s to go
    expect((await call('POST', `/api/safety/hot-list-hits/${h.id}/soft-code1`, { body: {} })).json).toMatchObject({ error: 'too_early' });
    clock += 25_000; // the server's deadline, less the 5 s tolerance
    expect((await call('POST', `/api/safety/hot-list-hits/${h.id}/soft-code1`, { body: {} })).json).toMatchObject({ status: 'raised' });
    // A clock more than a minute ahead or a sighting older than ten minutes is refused outright.
    expect((await call('POST', '/api/safety/hot-list-hits', { body: newHit({ seenAt: clock + 61_000 }) })).status).toBe(400);
    expect((await call('POST', '/api/safety/hot-list-hits', { body: newHit({ seenAt: clock - 601_000 }) })).status).toBe(400);
  });

  it('IDs: the alias refuses a non-UUID hit or alert ID; the old routes still take any text hit ID', async () => {
    expect((await call('POST', '/api/safety/hot-list-hits', { body: newHit({ id: 'h-text' }) })).status).toBe(400);
    expect((await call('POST', '/api/safety/hot-list-hits/h-text/soft-code1', { body: {} })).status).toBe(400);
    expect((await call('POST', '/api/safety/code1/c1-text/cancel', { body: { reason: 'x' } })).status).toBe(400);
    expect((await act('sc1-text', 'D1', { action: 'acknowledge', version: 1 })).status).toBe(400);
    expect((await call('POST', '/api/hot-hits', { body: { hit: { id: 'h-text', plate: 'ABC123', hotListEntryId: 'e1', at: clock } } })).status).toBe(200);
    expect((await call('POST', '/api/safety/hot-list-hits', { body: newHit({ riskLevel: 'severe' }) })).status).toBe(400);
    expect((await call('POST', '/api/safety/hot-list-hits', { body: newHit({ location: { lat: 1, lng: 2 } }) })).status).toBe(400);
  });

  it('console actions carry the version: a stale one is refused with 409; old routes move the version too', async () => {
    const h = newHit();
    await call('POST', '/api/safety/hot-list-hits', { body: h });
    clock += 60_000;
    const id = (await call('POST', `/api/safety/hot-list-hits/${h.id}/soft-code1`, { body: {} })).json.alert.id as string;
    expect((await act(id, 'D1', { action: 'acknowledge' })).status).toBe(400);
    const ack = await act(id, 'D1', { action: 'acknowledge', version: 1 });
    expect(ack.json.alert).toMatchObject({ status: 'radio_requested', version: 2, acknowledgedBy: 'Dispatcher Kim (D1)', actions: ['radio_ok', 'escalate'] });
    expect((await act(id, 'D1', { action: 'radio_ok', version: 1 })).json).toMatchObject({ error: 'version' });
    expect((await act(id, 'D1', { action: 'clear', version: 2 })).status).toBe(409); // not a soft Code 1 action
    // The console's current route moves the version as well, so an alias client holding 2 is refused.
    expect((await call('POST', `/api/console/alerts/${id}/radio-ok`, { staff: 'D1', body: { note: 'OK on channel 2' } })).json).toEqual({ status: 'resolved' });
    expect(await versionOf(id)).toBe(3);
    expect((await act(id, 'D1', { action: 'escalate', version: 2 })).status).toBe(409);
    expect((await consoleFeed()).json.recent.find((a: { id: string }) => a.id === id)).toMatchObject({ status: 'resolved', actions: [], outcome: 'Radio response received: officer OK — OK on channel 2' });
  });

  it('escalation: a UUID Code 1 that carries the hit; the officer answering CODE 1 afterwards joins it', async () => {
    const h = newHit();
    await call('POST', '/api/safety/hot-list-hits', { body: h });
    clock += 60_000;
    const soft = (await call('POST', `/api/safety/hot-list-hits/${h.id}/soft-code1`, { body: {} })).json.alert.id as string;
    const esc = await act(soft, 'S1', { action: 'escalate', version: 1, note: 'No answer on channel 2' });
    expect(esc.json).toMatchObject({ alert: { id: soft, status: 'escalated', escalatedTo: esc.json.escalatedTo.id }, escalatedTo: { id: expect.stringMatching(UUID), kind: 'code1', status: 'active', escalatedFrom: soft, hit: { id: h.id } } });
    const code1 = esc.json.escalatedTo.id as string;
    const answer = await call('POST', `/api/safety/hot-list-hits/${h.id}/response`, { body: { response: 'code1' } });
    expect(answer.json).toMatchObject({ response: 'code1', recorded: true, alert: { id: code1 } });
    // Every handset in the branch has it; the raising officer may cancel it, nobody else from a handset.
    const other = (await live('5123')).json.alerts.find((a: { id: string }) => a.id === code1);
    expect(other).toMatchObject({ kind: 'code1', received: false, actions: [] });
    expect((await live('4471')).json.alerts.find((a: { id: string }) => a.id === code1)).toMatchObject({ actions: ['cancel'] });
    expect((await call('POST', `/api/safety/code1/${code1}/cancel`, { officer: '5123', body: { reason: 'not mine' } })).status).toBe(404);
    await act(code1, 'D1', { action: 'clear', version: 1, outcome: 'Units attended, officer safe' });
    // A CODE 1 for the same hit after that one closed is a new alarm, still linked to the hit (migration 020).
    const again = await call('POST', '/api/code1', { body: { id: randomUUID(), hit: { id: h.id, plate: 'ZQF907', hotListEntryId: 'e1', at: h.seenAt }, at: clock } });
    expect(again.json.id).not.toBe(code1);
    expect((await db.query("select count(*)::int as n from alerts where hit_id = $1 and kind = 'code1'", [h.id])).rows[0].n).toBe(2);
    await act(again.json.id, 'D1', { action: 'clear', version: 1, outcome: 'Attended' });
  });

  it("the officer's CODE 1 closes the open soft Code 1 as escalated (D39), on the alias and on the old route", async () => {
    for (const route of ['alias', 'old'] as const) {
      const h = newHit();
      await call('POST', '/api/safety/hot-list-hits', { body: h });
      clock += 60_000;
      const soft = (await call('POST', `/api/safety/hot-list-hits/${h.id}/soft-code1`, { body: {} })).json.alert.id as string;
      let code1: string;
      if (route === 'alias') {
        const key = randomUUID();
        const out = await call('POST', `/api/safety/hot-list-hits/${h.id}/response`, { headers: { 'Idempotency-Key': key }, body: { response: 'code1', note: 'Driver aggressive' } });
        code1 = out.json.alert.id;
        expect(code1).toBe(key); // the retry key names the Code 1
        expect((await call('POST', `/api/safety/hot-list-hits/${h.id}/response`, { body: { response: 'safe_clear' } })).json).toEqual({ response: 'code1', recorded: false });
      } else {
        const id = randomUUID();
        code1 = (await call('POST', '/api/code1', { body: { id, hit: { id: h.id, plate: 'ZQF907', hotListEntryId: 'e1', at: h.seenAt }, at: clock } })).json.id;
        expect(code1).toBe(id);
      }
      const s = (await db.query('select status, escalated_to, outcome, version from alerts where id = $1', [soft])).rows[0];
      // Version 3: the officer's answer noted on it (2), then closed (3).
      expect(s).toEqual({ status: 'escalated', escalated_to: code1, outcome: 'Officer answered CODE 1', version: 3 });
      expect((await act(soft, 'D1', { action: 'escalate', version: 3 })).status).toBe(409); // no second Code 1
      await act(code1, 'D1', { action: 'cancel', version: await versionOf(code1), reason: 'test' });
    }
  });

  it('duress: one open Code 1 per officer (D40); location updates; the raising officer cancels it; then a new one', async () => {
    const key = randomUUID();
    const first = await call('POST', '/api/safety/code1', { headers: { 'Idempotency-Key': key }, body: { location: where, note: 'Pressed DURESS' } });
    expect(first.status).toBe(201);
    expect(first.json).toMatchObject({ created: true, alert: { id: key, kind: 'code1', cause: 'officer_duress', status: 'active', officer: { id: accountOf4471 } } });
    const again = await call('POST', '/api/safety/code1', { body: {} });
    expect([again.status, again.json.created, again.json.alert.id]).toEqual([200, false, key]);
    const events = (await db.query<{ action: string }>('select action from alert_events where alert_id = $1 order by id', [key])).rows.map((e) => e.action);
    expect(events).toEqual(['code1_raised', 'officer_note', 'officer_duress_repeat']);
    const moved = await call('POST', `/api/safety/code1/${key}/location`, { body: { location: { latitude: -37.8131, longitude: 144.965, accuracyMeters: 6 } } });
    expect(moved.json.alert).toMatchObject({ version: 2, location: { latitude: -37.8131, longitude: 144.965, accuracyMeters: 6 } });
    expect((await call('POST', `/api/safety/code1/${key}/location`, { body: {} })).status).toBe(400);
    expect((await call('POST', `/api/safety/code1/${key}/cancel`, { body: {} })).status).toBe(400);
    expect((await call('POST', `/api/safety/code1/${key}/cancel`, { body: { reason: 'Pocket press' } })).json.alert).toMatchObject({ status: 'cancelled', outcome: 'Raised in error: Pocket press', version: 3 });
    expect((await call('POST', `/api/safety/code1/${key}/cancel`, { body: { reason: 'again' } })).status).toBe(409);
    expect((await live()).json.recent.find((a: { id: string }) => a.id === key)).toMatchObject({ status: 'cancelled' });
    const next = await call('POST', '/api/safety/code1', { body: {} });
    expect([next.status, next.json.alert.id === key]).toEqual([201, false]);
    expect(next.json.alert.id).toMatch(UUID);
    // An officer without an account: officer.id is null, the number is still there (D37).
    const other = await call('POST', '/api/safety/code1', { officer: '5123', body: {} });
    expect(other.json.alert).toMatchObject({ officer: { id: null, name: 'Officer 5123' }, officerNumber: '5123' });
  });

  it('handsets without an officer number are told apart by device key: separate duress, no cancelling each other\'s', async () => {
    const a = await call('POST', '/api/safety/code1', { officer: 'anonA', anonymous: true, body: { location: where } });
    const b = await call('POST', '/api/safety/code1', { officer: 'anonB', anonymous: true, body: {} });
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.json.alert.officerNumber).toBe('unknown');
    expect(b.json.alert.id).not.toBe(a.json.alert.id); // a second emergency, not a repeat of the first
    expect((await call('POST', '/api/safety/code1', { officer: 'anonA', anonymous: true, body: {} })).json).toMatchObject({ created: false, alert: { id: a.json.alert.id } });
    expect((await call('POST', `/api/safety/code1/${a.json.alert.id}/cancel`, { officer: 'anonB', anonymous: true, body: { reason: 'not mine' } })).status).toBe(404);
    expect((await call('POST', `/api/safety/code1/${a.json.alert.id}/location`, { officer: 'anonB', anonymous: true, body: { location: where } })).status).toBe(404);
    const feedB = (await call('GET', '/api/safety/alerts', { officer: 'anonB', anonymous: true })).json.alerts;
    expect(feedB.find((x: { id: string }) => x.id === a.json.alert.id)).toMatchObject({ actions: [] }); // a branch Code 1, not its own
    expect(feedB.find((x: { id: string }) => x.id === b.json.alert.id)).toMatchObject({ actions: ['cancel'] });
    for (const [who, id] of [['anonA', a.json.alert.id], ['anonB', b.json.alert.id]]) {
      expect((await call('POST', `/api/safety/code1/${id}/cancel`, { officer: who, anonymous: true, body: { reason: 'test' } })).status).toBe(200);
    }
  });

  it("an Idempotency-Key naming someone else's alert neither returns it nor stops the caller's own Code 1", async () => {
    const theirs = await call('POST', '/api/safety/code1', { officer: '5123', body: { note: 'Not for 4471' } }); // 5123's open Code 1
    expect(theirs.json.alert.officerNumber).toBe('5123');
    for (const open of (await live()).json.alerts.filter((x: { officerNumber: string; kind: string }) => x.officerNumber === '4471' && x.kind === 'code1')) {
      expect((await call('POST', `/api/safety/code1/${open.id}/cancel`, { body: { reason: 'clear for test' } })).status).toBe(200);
    }
    const id = theirs.json.alert.id as string;
    const mine = await call('POST', '/api/safety/code1', { headers: { 'Idempotency-Key': id }, body: {} });
    expect([mine.status, mine.json.created, mine.json.alert.id === id]).toEqual([201, true, false]);
    expect(mine.json.alert).toMatchObject({ officerNumber: '4471', status: 'active' });
    // The same on the hit response path: a CODE 1 answer is raised, not replaced by the other alert.
    const h = newHit();
    await call('POST', '/api/safety/hot-list-hits', { body: h });
    const answer = await call('POST', `/api/safety/hot-list-hits/${h.id}/response`, { headers: { 'Idempotency-Key': id }, body: { response: 'code1' } });
    expect(answer.json.alert.id === id).toBe(false);
    expect(answer.json.alert).toMatchObject({ officerNumber: '4471', kind: 'code1' });
    for (const [who, a] of [['4471', mine.json.alert.id], ['4471', answer.json.alert.id], ['5123', id]]) {
      expect((await call('POST', `/api/safety/code1/${a}/cancel`, { officer: who, body: { reason: 'test' } })).status).toBe(200);
    }
  });

  it('BE-19: a supervisor on patrol cannot action an alert about themselves, only cancel their own Code 1 as raised in error', async () => {
    const h = newHit();
    await call('POST', '/api/safety/hot-list-hits', { officer: '9901', body: h });
    clock += 60_000;
    const soft = (await call('POST', `/api/safety/hot-list-hits/${h.id}/soft-code1`, { officer: '9901', body: {} })).json.alert;
    expect(soft.recipients).toMatchObject({ fallback: false }); // addressed to the team supervisors on duty, S9 among them (review F1)
    const seen = (await consoleFeed('S9')).json.alerts.find((a: { id: string }) => a.id === soft.id);
    expect(seen).toMatchObject({ kind: 'soft_code1', actions: [] });
    for (const action of ['acknowledge', 'radio_ok', 'escalate']) {
      expect((await act(soft.id, 'S9', { action, version: soft.version })).json).toMatchObject({ error: 'own_alert' });
    }
    expect((await call('POST', `/api/console/alerts/${soft.id}/acknowledge`, { staff: 'S9' })).status).toBe(403); // the old route too
    expect((await act(soft.id, 'D1', { action: 'radio_ok', version: soft.version })).status).toBe(200); // dispatch closes it
    // Their own duress Code 1: shown with cancel only; clearing it is for dispatch or another supervisor.
    const c1 = (await call('POST', '/api/safety/code1', { officer: '9901', body: {} })).json.alert;
    expect((await consoleFeed('S9')).json.alerts.find((a: { id: string }) => a.id === c1.id)).toMatchObject({ actions: ['cancel'] });
    expect((await consoleFeed('S1')).json.alerts.find((a: { id: string }) => a.id === c1.id).actions).toEqual(['acknowledge', 'clear', 'cancel']);
    for (const action of ['acknowledge', 'clear']) expect((await act(c1.id, 'S9', { action, version: 1, outcome: 'x' })).status).toBe(403);
    expect((await call('POST', `/api/console/alerts/${c1.id}/clear`, { staff: 'S9', body: { outcome: 'x' } })).status).toBe(403);
    expect((await act(c1.id, 'S9', { action: 'cancel', version: 1, reason: 'Pocket press' })).json.alert).toMatchObject({ status: 'cancelled' });
  });

  it('BE-19: a supervisor sees every Code 1, their own alerts and the soft Code 1s addressed to them; dispatch sees all', async () => {
    // Review F1: every team supervisor on duty is addressed, so S9 (team B) is off duty here.
    expect((await call('POST', '/api/duty/officers/S9/sign-off', { staff: 'S1', body: {} })).json).toMatchObject({ status: 'off' });
    const h = newHit();
    await call('POST', '/api/safety/hot-list-hits', { body: h }); // officer 4471, team A: addressed to S1
    clock += 60_000;
    const soft = (await call('POST', `/api/safety/hot-list-hits/${h.id}/soft-code1`, { body: {} })).json.alert.id as string;
    const c1 = (await call('POST', '/api/safety/code1', { officer: '5123', body: {} })).json.alert.id as string;
    const ids = async (staff: string) => (await consoleFeed(staff)).json.alerts.map((a: { id: string }) => a.id);
    expect(await ids('S1')).toEqual(expect.arrayContaining([soft, c1]));
    expect(await ids('D1')).toEqual(expect.arrayContaining([soft, c1]));
    expect(await ids('S9')).toContain(c1);
    expect(await ids('S9')).not.toContain(soft);
    expect((await act(soft, 'S9', { action: 'acknowledge', version: 1 })).status).toBe(403);
    // Closed: still only on the consoles that could see it.
    expect((await act(soft, 'S1', { action: 'radio_ok', version: 1 })).status).toBe(200);
    expect((await consoleFeed('S9')).json.recent.map((a: { id: string }) => a.id)).not.toContain(soft);
    expect((await consoleFeed('S1')).json.recent.map((a: { id: string }) => a.id)).toContain(soft);
    // The old console list follows the same rule.
    const old = async (staff: string) => (await call('GET', '/api/console/alerts?scope=all', { staff })).json.alerts.map((a: { id: string }) => a.id);
    expect(await old('S9')).not.toContain(soft);
    expect(await old('D1')).toContain(soft);
    expect((await call('POST', `/api/safety/code1/${c1}/cancel`, { officer: '5123', body: { reason: 'test' } })).status).toBe(200);
    expect((await call('POST', '/api/duty/officers/S9/sign-on', { staff: 'S1', body: {} })).json).toMatchObject({ status: 'on' });
  });

  it("an officer's CODE 1 and a console escalation of the same soft Code 1 at once: no deadlock, one Code 1", async () => {
    const h = newHit();
    await call('POST', '/api/safety/hot-list-hits', { body: h });
    clock += 60_000;
    const soft = (await call('POST', `/api/safety/hot-list-hits/${h.id}/soft-code1`, { body: {} })).json.alert.id as string;
    // The console holds the soft Code 1 (as an escalation does) ...
    const consoleSide = await db.connect();
    try {
      await consoleSide.query('begin');
      const row = (await consoleSide.query('select kind, status, recipients, officer_number from alerts where id = $1 for update', [soft])).rows[0];
      // ... while the officer's CODE 1 takes the hit and waits for the soft Code 1.
      const officerSide = tx(db, (q) => officerCode1ForHit(q, SAFETY, { hitId: h.id, officer: '4471', keyId: keys['4471']!, at: clock, now: clock, location: null }));
      for (let i = 0; i < 50 && !(await db.query("select 1 from pg_stat_activity where wait_event_type = 'Lock' and query like '%from alerts where hit_id%'")).rowCount; i++) await new Promise((r) => setTimeout(r, 20));
      // The escalation's Code 1 references the hit; it must not wait on the officer's hit lock.
      const staff = { id: 'D1', name: 'Dispatcher Kim', role: 'dispatch', team: null, branch: 'parking', officer_number: null } as never;
      const out = await alertActions(SAFETY, () => clock).escalate(consoleSide, row, staff, {}, soft);
      await consoleSide.query('commit');
      const officer = await officerSide;
      expect(officer.id).toBe(out.code1); // converged on the escalation's Code 1
    } finally {
      consoleSide.release();
    }
    expect((await db.query("select count(*)::int as n from alerts where hit_id = $1 and kind = 'code1'", [h.id])).rows[0].n).toBe(1);
  });

  it('hosted: the aliases are not served (CivicMAPS answers them, D34); CORS allows Idempotency-Key', async () => {
    const hosted = createApp(db, { council: 'com', corsOrigins: ['*'], version: 'test', safety: SAFETY, principal: { userId: accountOf4471, contextId: randomUUID(), name: 'Officer 4471', officerNumber: '4471', role: 'FIELD_OFFICER', roleTier: null, team: null } as never });
    const srv = createServer((req, res) => void hosted(req, res));
    await new Promise<void>((r) => srv.listen(0, r));
    try {
      const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
      expect((await fetch(`${url}/api/safety/alerts`)).status).toBe(404);
    } finally {
      await new Promise((r) => srv.close(r));
    }
    const pre = await fetch(`${base}/api/safety/code1`, { method: 'OPTIONS', headers: { Origin: 'https://x.example', 'Access-Control-Request-Method': 'POST' } });
    expect(pre.headers.get('access-control-allow-headers')).toContain('Idempotency-Key');
  });
});
