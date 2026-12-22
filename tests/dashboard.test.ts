/**
 * WS4: the console dashboard's own data, against a real PostgreSQL database: officers on duty with
 * the last position in their records since they signed on, today's counts and sightings in council
 * time, and nothing from another branch. Made-up data only; schemas have random names.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import type { Db } from '../server/db';
import type { SafetyConfig } from '../server/safety';
import { openContext } from '../server/tenancy';

const URL_ = process.env.PLATEWATCH_TEST_DATABASE_URL;
const DEVICE = 'device-token-for-tests-0123456789';
const CONSOLE = 'console-token-for-tests-0123456789';
const SAFETY: SafetyConfig = { timeZone: 'Australia/Melbourne', defaultBranch: 'parking', hotAckSeconds: 60, watchdogGraceSeconds: 20, radioEscalateSeconds: 0 };
const NOW = Date.parse('2026-12-20T10:00:00+11:00');
const at = (t: string) => `2026-12-20T${t}:00+11:00`;
const ms = (t: string) => Date.parse(at(t));

describe.runIf(!!URL_)('console dashboard (PostgreSQL)', () => {
  const admin = URL_ ? new pg.Pool({ connectionString: URL_, max: 1 }) : (undefined as unknown as pg.Pool);
  const schema = `platewatch_dash_${randomBytes(5).toString('hex')}`;
  const other = `platewatch_dash_${randomBytes(5).toString('hex')}`;
  let db: Db;
  let otherDb: Db;
  let server: Server;
  let base = '';

  const get = async (path: string, staff: string | null = 'S1') => {
    const res = await fetch(base + path, { headers: staff ? { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': staff } : {} });
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
  const staff = (q: Db, id: string, officer: string | null, role = 'officer', area: unknown = null) =>
    q.query('insert into staff (id, name, role, officer_number, patrol_area) values ($1, $2, $3, $4, $5)', [id, `Name of ${id}`, role, officer, area]);
  const duty = (q: Db, id: string, on: string, o: { off?: string; code26?: boolean } = {}) =>
    q.query(`insert into duty_sessions (staff_id, status, signed_on_at, signed_on_by, signed_off_at, availability) values ($1, $2, $3, 'test', $4, $5)`,
      [id, o.off ? 'off' : 'on', on, o.off ?? null, o.code26 ? 'unavailable' : 'available']);
  const scan = (q: Db, id: string, when: string, officer: string, pos: [number, number] | null, data: unknown = {}) =>
    q.query(`insert into scans (id, plate, plate_key, outcome, captured_at, sha256, data, officer_number, lat, lng, accuracy_m) values ($1, $2, $2, 'recorded', $3, 'x', $4, $5, $6, $7, 5)`,
      [id, `T${id.toUpperCase()}`, when, data, officer, pos?.[0] ?? null, pos?.[1] ?? null]);
  const notice = (number: string, issued: string, o: { status?: string; cls?: string; service?: unknown; posted?: string } = {}) =>
    db.query(`insert into infringements (number, key_id, scan_id, officer_number, status, offence_code, allocated_at, issued_at, case_class, service, posted_at) values ($1, 'k1', 'a1', '4471', $2, '701', $3, $3, $4, $5, $6)`,
      [number, o.status ?? 'issued', issued, o.cls ?? 'operational', o.service ?? null, o.posted ?? null]);

  beforeAll(async () => {
    db = (await openContext({ url: URL_! }, schema)).db;
    otherDb = (await openContext({ url: URL_! }, other)).db;
    const app = createApp(db, { council: 'com', deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', now: () => NOW, safety: SAFETY });
    server = createServer((req, res) => void app(req, res));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await db.query("insert into devices (key_id, public_jwk) values ('k1', '{}')");

    await staff(db, 'S1', null, 'team_supervisor');
    await staff(db, 'D1', null, 'dispatch');
    await staff(db, 'O1', '4471', 'officer', { type: 'patrol_zone', value: '9' });
    await staff(db, 'O2', '5123');
    await staff(db, 'O3', '6020');
    await staff(db, 'O4', '6644');
    await staff(db, 'O5', '7318');
    await duty(db, 'D1', at('07:00'));
    await duty(db, 'O1', at('07:00'));
    await duty(db, 'O2', at('08:00'), { code26: true });
    await duty(db, 'O3', at('06:00'), { off: at('09:00') });
    await duty(db, 'O4', at('09:30'));
    await duty(db, 'O5', at('07:00'));

    // 4471: scans, then a later hot-list hit; a scan with no position is later still.
    await scan(db, 'a1', at('08:00'), '4471', [-37.81, 144.91]);
    await scan(db, 'a2', at('09:00'), '4471', [-37.82, 144.92], { warning: { offenceCode: '702', at: ms('09:00') } });
    await db.query(`insert into hot_hits (id, plate, plate_key, hot_list_entry_id, officer_number, lat, lng, at, ack_deadline) values ('h1', 'HOT1', 'HOT1', 'e1', '4471', -37.83, 144.93, $1, $1)`, [at('09:10')]);
    await scan(db, 'a3', at('09:20'), '4471', null);
    // 5123: a Code 1 fix after the last scan.
    await scan(db, 'b1', at('08:30'), '5123', [-37.84, 144.94]);
    await db.query(`insert into alerts (id, kind, cause, raised_by, officer_number, branch, raised_at, recipients, status) values ('c1', 'code1', 'officer_duress', 'handset', '5123', 'parking', $1, '{"roles":[],"staffIds":[]}', 'active')`, [at('09:40')]);
    await db.query(`insert into alert_locations (alert_id, at, lat, lng, accuracy_m) values ('c1', $1, -37.85, 144.95, 8)`, [at('09:41')]);
    // 6020 is off duty; 6644 was last seen before signing on; 7318's clock is a day ahead.
    await scan(db, 'c1', at('08:45'), '6020', [-37.86, 144.96]);
    await scan(db, 'd1', at('08:50'), '6644', [-37.87, 144.97]);
    await scan(db, 'e1', '2026-12-21T09:00:00+11:00', '7318', [-37.88, 144.98]);
    // Either side of the council's midnight.
    await scan(db, 'm1', '2026-12-19T23:59:00+11:00', '9999', [-37.8, 144.9], { warning: { offenceCode: '701', at: Date.parse('2026-12-19T23:59:00+11:00') } });
    await scan(db, 'm2', '2026-12-20T00:01:00+11:00', '9999', [-37.8, 144.9]);

    await notice('IN1', at('09:00'));
    await notice('IN2', at('00:01'), { service: { method: 'post' } });
    await notice('IN3', '2026-12-19T23:59:00+11:00', { service: { method: 'post' } });
    await notice('IN4', at('09:05'), { service: { method: 'post' }, posted: at('09:30') });
    await notice('IN5', at('09:06'), { cls: 'test', service: { method: 'post' } });
    for (const [i, status] of ['submitted', 'submitted', 'closed'].entries())
      await db.query(`insert into review_requests (id, reference, number, grounds, explanation, name, email, status) values (gen_random_uuid(), $1, $3, 'not_an_offence', 'Made up', 'Test Person', 'test@example.com', $2)`, [`R${i}`, status, `IN${i + 1}`]);

    // Another branch: nobody and nothing of it may show.
    await staff(otherDb, 'X1', '8888');
    await duty(otherDb, 'X1', at('07:00'));
    await scan(otherDb, 'x1', at('09:00'), '8888', [-37.7, 144.7]);
  });

  afterAll(async () => {
    await new Promise((r) => server?.close(r));
    await db?.end();
    await otherDb?.end();
    await admin.query(`drop schema if exists "${schema}" cascade`);
    await admin.query(`drop schema if exists "${other}" cascade`);
    await admin.end();
  });

  it('lists officers on duty by number, with the last position in their records since they signed on', async () => {
    const r = await get('/api/console/dashboard');
    expect(r.status).toBe(200);
    expect(r.json.officers).toEqual([
      { officerNumber: '4471', code: 'code2', patrolArea: { type: 'patrol_zone', value: '9' }, position: { lat: -37.83, lng: 144.93, accuracyM: null, at: ms('09:10') } },
      { officerNumber: '5123', code: 'code26', patrolArea: null, position: { lat: -37.85, lng: 144.95, accuracyM: 8, at: ms('09:41') } },
      { officerNumber: '6644', code: 'code2', patrolArea: null, position: null },
      { officerNumber: '7318', code: 'code2', patrolArea: null, position: null },
    ]);
  });

  it('gives the latest located scan of any day, to centre a map with nobody on it', async () => {
    expect((await get('/api/console/dashboard')).json.centre).toEqual({ lat: -37.82, lng: 144.92 });
  });

  it('never sends a name, an off-duty officer or another branch', async () => {
    const text = JSON.stringify((await get('/api/console/dashboard')).json);
    expect(text).not.toContain('Name of');
    expect(text).not.toContain('6020');
    expect(text).not.toContain('8888');
  });

  it('counts today in council time, this server\'s notices only, warnings apart', async () => {
    expect((await get('/api/console/dashboard')).json.counts).toEqual({ onDuty: 4, sightings: 7, infringements: 3, warnings: 1, toPost: 2, openReviews: 2 });
  });

  it('gives every hot-list hit of the council day, however many (Codex P2 on PR #115)', async () => {
    const hits = (day: string, n: number, id: string) => db.query(`insert into hot_hits (id, plate, plate_key, hot_list_entry_id, officer_number, at, ack_deadline, entry)
      select $2 || g, 'MANY1', 'MANY1', 'e1', '9999', $1::timestamptz + g * interval '1 second', $1, '{"listName":"HOT-TEST","ownerDescription":"not sent"}' from generate_series(1, ${n}) g`, [day, id]);
    await hits('2026-12-20T00:00:00+11:00', 250, 'day-');
    await hits('2026-12-19T23:00:00+11:00', 3, 'before-');
    const { hits: got } = (await get('/api/console/dashboard')).json;
    expect(got).toHaveLength(251);
    expect(got[0]).toEqual({ id: 'h1', plate: 'HOT1', officerNumber: '4471', at: ms('09:10'), location: { lat: -37.83, lng: 144.93 }, response: null, listName: '' });
    expect(got[250]).toMatchObject({ id: 'day-1', location: null, listName: 'HOT-TEST' });
    expect(JSON.stringify(got)).not.toContain('not sent');
  });

  it('gives today\'s located sightings for the map, newest first', async () => {
    const r = await get('/api/console/dashboard/sightings');
    expect(r.status).toBe(200);
    expect(r.json.sightings.map((s: { id: string }) => s.id)).toEqual(['a2', 'd1', 'c1', 'b1', 'a1', 'm2']);
    expect(r.json.sightings[0]).toEqual({ id: 'a2', plate: 'TA2', at: ms('09:00'), lat: -37.82, lng: 144.92 });
    expect(r.json.total).toBe(6);
  });

  it('lists only today\'s notices of this server when asked, with the warnings beside them', async () => {
    const r = await get('/api/console/infringements?today=1');
    expect(r.json.infringements.map((x: { number: string }) => x.number)).toEqual(['IN4', 'IN1', 'IN2']);
    expect(r.json.warnings).toBe(1);
    expect((await get('/api/console/infringements')).json.infringements).toHaveLength(5);
  });

  it('needs a console sign-in', async () => {
    for (const p of ['/api/console/dashboard', '/api/console/dashboard/sightings']) {
      expect((await get(p, null)).status).toBe(401);
      expect((await get(p, 'O1')).status).toBe(403);
    }
  });
});
