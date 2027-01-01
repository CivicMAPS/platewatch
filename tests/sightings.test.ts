/**
 * WS2 part A (owner 18/12/2026 and 20/12/2026): Sightings paged and filtered on the server, against
 * a real PostgreSQL database. Each filter alone and all together, paging edges, the council day in
 * Melbourne time across a daylight saving change, bad input refused, the filter choices, and
 * another council's data never offered or returned. Made-up data only; schemas have random names.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import type { Db } from '../server/db';
import type { SafetyConfig } from '../server/safety';
import { parseSightingsQuery, sightingsWhere, validDay } from '../server/sightings';
import { openContext } from '../server/tenancy';

const URL_ = process.env.PLATEWATCH_TEST_DATABASE_URL;
const DEVICE = 'device-token-for-tests-0123456789';
const CONSOLE = 'console-token-for-tests-0123456789';
const SAFETY: SafetyConfig = { timeZone: 'Australia/Melbourne', defaultBranch: 'parking', hotAckSeconds: 60, watchdogGraceSeconds: 20, radioEscalateSeconds: 0 };
const NOW = Date.parse('2026-12-20T10:00:00+11:00');

describe('sightings query parsing', () => {
  const parse = (s: string) => parseSightingsQuery(new URLSearchParams(s), '2026-12-20');
  it('defaults to page 1 of 50 with no filters', () => {
    expect(parse('')).toEqual({ page: 1, size: 50 });
    expect(sightingsWhere(parse(''), 'Australia/Melbourne')).toEqual({ sql: '', params: [] });
  });
  it('reads every filter, and today sets both days to the council day', () => {
    expect(parse('page=3&size=150&today=1&area=rp:12&type=728&officer=4471')).toEqual({ page: 3, size: 150, from: '2026-12-20', to: '2026-12-20', area: { kind: 'rp', value: '12' }, type: '728', officer: '4471' });
    expect(parse('from=2026-12-01&type=within_allowance&area=pe:9')).toEqual({ page: 1, size: 50, from: '2026-12-01', area: { kind: 'pe', value: '9' }, type: 'within_allowance' });
  });
  it('reads a plate however it is typed', () => {
    expect(parse('plate=abc%20123')).toEqual({ page: 1, size: 50, plate: 'ABC123' });
  });
  it.each([
    'plate=--', 'plate=ABCDEFGHIJKLMNOPQ', 'page=0', 'page=1.5', 'page=-1', 'page=100001', 'size=60', 'size=250', 'size=0', 'from=2026-02-30', 'to=20261220', 'from=2026-12-21&to=2026-12-20',
    'today=1&from=2026-12-01', 'today=yes', 'area=zz:1', 'area=pe:', 'area=rp', 'type=999', 'type=hot_sighting', 'officer=a%20b', 'page=1&page=2',
  ])('refuses %s', (s) => {
    expect(() => parse(s)).toThrow(expect.objectContaining({ status: 400 }));
  });
  it('knows real days', () => {
    expect(validDay('2028-02-29')).toBe(true);
    expect(validDay('2026-02-29')).toBe(false);
    expect(validDay('2026-13-01')).toBe(false);
  });
});

describe.runIf(!!URL_)('sightings paging and filters (PostgreSQL)', () => {
  const admin = URL_ ? new pg.Pool({ connectionString: URL_, max: 1 }) : (undefined as unknown as pg.Pool);
  const schema = `platewatch_sight_${randomBytes(5).toString('hex')}`;
  const other = `platewatch_sight_${randomBytes(5).toString('hex')}`;
  let db: Db;
  let otherDb: Db;
  let server: Server;
  let base = '';

  const get = async (path: string) => {
    const res = await fetch(base + path, { headers: { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1' } });
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
  const ids = async (q: string) => {
    const r = await get(`/api/console/scans?${q}`);
    expect(r.status).toBe(200);
    return { ids: (r.json.scans as { id: string }[]).map((s) => s.id), total: r.json.total as number };
  };
  const list = (q: Db, id: string, body: Record<string, unknown> | null) =>
    q.query(`insert into lists (id, type, source, body, updated_at, change_no, deleted_at) values ($1, 'timed', 'system', $2, now(), nextval('list_change_no'), $3)`, [id, body, body ? null : new Date()]);
  const scan = (q: Db, id: string, at: string, o: { officer?: string | null; list?: string | null; outcome?: string; warning?: string } = {}) =>
    q.query(
      `insert into scans (id, plate, plate_key, outcome, captured_at, sha256, data, officer_number, list_id) values ($1, $2, $2, $3, $4, 'x', $5, $6, $7)`,
      [id, `T${id.toUpperCase()}`, o.outcome ?? 'recorded', at, o.warning ? { warning: { offenceCode: o.warning, at: Date.parse(at) } } : {}, o.officer === undefined ? '4471' : o.officer, o.list === undefined ? 'L1' : o.list],
    );
  const infringement = (number: string, scanId: string, code: string, status: string) =>
    db.query(`insert into infringements (number, key_id, scan_id, officer_number, status, offence_code, allocated_at) values ($1, 'k1', $2, '4471', $3, $4, now())`, [number, scanId, status, code]);

  beforeAll(async () => {
    db = (await openContext({ url: URL_! }, schema)).db;
    otherDb = (await openContext({ url: URL_! }, other)).db;
    const app = createApp(db, { council: 'com', deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', now: () => NOW, safety: SAFETY });
    server = createServer((req, res) => void app(req, res));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const staff = async (body: Record<string, unknown>, first = false) => {
      const res = await fetch(`${base}/api/console/staff`, { method: 'POST', headers: { Authorization: `Bearer ${CONSOLE}`, 'Content-Type': 'application/json', ...(first ? {} : { 'X-Staff-Id': 'S1' }) }, body: JSON.stringify(body) });
      expect(res.status).toBe(200);
    };
    await staff({ id: 'S1', name: 'Demo Supervisor', role: 'team_supervisor' }, true);
    await staff({ id: 'O4471', name: 'Demo Officer', role: 'officer', officerNumber: '4471' });
    await staff({ id: 'O5123', name: 'Test Officer', role: 'officer', officerNumber: '5123' });
    await staff({ id: 'O4402', name: 'Trial Officer', role: 'officer', officerNumber: '4402' });
    await db.query("update staff set active = false where id = 'O4402'");

    await list(db, 'L1', { type: 'timed', name: 'Sample St', patrolZone: '9', patrolZoneName: 'Sample Central', segment: { street: 'Sample St', suburb: 'Testville', side: 'N' } });
    await list(db, 'L2', { type: 'permit_zone', name: 'Demo Rd', patrolZone: '3', rpa: '12' });
    await list(db, 'L3', null);
    await db.query("insert into devices (key_id, public_jwk) values ('k1', '{}')");
    // Today, 20/12/2026, in Melbourne (AEDT, UTC+11).
    await scan(db, 'a1', '2026-12-20T09:00:00+11:00', { outcome: 'overstay' });
    await scan(db, 'a2', '2026-12-20T09:10:00+11:00', { warning: '702' });
    await scan(db, 'a3', '2026-12-20T09:20:00+11:00', { officer: '5123', list: 'L2', outcome: 'permit_valid' });
    await scan(db, 'a4', '2026-12-20T09:30:00+11:00', { officer: '4402', list: 'L2', outcome: 'within_allowance' });
    await scan(db, 'a5', '2026-12-20T09:40:00+11:00', { outcome: 'overstay' });
    await scan(db, 'a6', '2026-12-19T23:59:00+11:00');
    await scan(db, 'a7', '2026-12-20T00:01:00+11:00');
    await infringement('IN1', 'a4', '728', 'issued');
    await infringement('IN2', 'a5', '701', 'cancelled');
    await infringement('IN3', 'a1', '701', 'paid');
    // Sunday 4/10/2026: daylight saving starts at 2 am, so the day is 23 hours long.
    await scan(db, 'd1', '2026-10-04T00:30:00+10:00', { officer: '9999', list: null });
    await scan(db, 'd2', '2026-10-04T23:30:00+11:00', { officer: '9999', list: null });
    await scan(db, 'd3', '2026-10-05T00:10:00+11:00', { officer: '9999', list: null });
    // 120 scans for paging, one a minute on 1/11/2026, credited to an officer no longer on the roster.
    await db.query(`insert into scans (id, plate, plate_key, outcome, captured_at, sha256, data, officer_number, list_id)
      select 'p' || lpad(g::text, 3, '0'), 'PG' || g, 'PG' || g, 'recorded', timestamptz '2026-11-01 08:00:00+11' + g * interval '1 minute', 'x', '{}', '7000', 'L3' from generate_series(1, 120) g`);
    // Another council's branch: its lists, officers and scans must never show here.
    await list(otherDb, 'X1', { type: 'permit_zone', name: 'Elsewhere', patrolZone: '77', rpa: '99' });
    await scan(otherDb, 'x1', '2026-12-20T09:05:00+11:00', { officer: '8888', list: 'X1' });
  });

  afterAll(async () => {
    await new Promise((r) => server?.close(r));
    await db?.end();
    await otherDb?.end();
    await admin.query(`drop schema if exists "${schema}" cascade`);
    await admin.query(`drop schema if exists "${other}" cascade`);
    await admin.end();
  });

  it('pages newest first, 50 at a time, with the total', async () => {
    const r = await get('/api/console/scans');
    expect(r.status).toBe(200);
    expect(r.json.total).toBe(130);
    expect(r.json.page).toBe(1);
    expect(r.json.size).toBe(50);
    expect(r.json.scans).toHaveLength(50);
    expect(r.json.scans.slice(0, 3).map((s: { id: string }) => s.id)).toEqual(['a5', 'a4', 'a3']);
    expect(r.json.scans[0]).toMatchObject({ plate: 'TA5', outcome: 'overstay', officerNumber: '4471', listId: 'L1', hasThumb: false, hasEvidence: false });
  });

  it('pages at the edges: the last part page, past the end, and larger page sizes', async () => {
    expect(await ids('officer=7000&page=3')).toEqual({ ids: ['p020', 'p019', 'p018', 'p017', 'p016', 'p015', 'p014', 'p013', 'p012', 'p011', 'p010', 'p009', 'p008', 'p007', 'p006', 'p005', 'p004', 'p003', 'p002', 'p001'], total: 120 });
    expect(await ids('officer=7000&page=4')).toEqual({ ids: [], total: 120 });
    const big = await ids('officer=7000&size=100&page=2');
    expect(big.ids).toHaveLength(20);
    expect(big.ids[0]).toBe('p020');
    const all = await ids('size=200');
    expect(all.ids).toHaveLength(130);
    expect(new Set(all.ids).size).toBe(130);
  });

  it('filters by date in council time, and Today only uses the council day', async () => {
    expect(await ids('today=1')).toEqual({ ids: ['a5', 'a4', 'a3', 'a2', 'a1', 'a7'], total: 6 });
    expect(await ids('from=2026-12-19&to=2026-12-19')).toEqual({ ids: ['a6'], total: 1 });
    expect((await ids('from=2026-12-19')).total).toBe(7);
    expect((await ids('to=2026-12-19')).ids.slice(0, 1)).toEqual(['a6']);
  });

  it('keeps the council day whole across the daylight saving change', async () => {
    expect(await ids('from=2026-10-04&to=2026-10-04')).toEqual({ ids: ['d2', 'd1'], total: 2 });
    expect(await ids('from=2026-10-05&to=2026-10-05')).toEqual({ ids: ['d3'], total: 1 });
  });

  it('filters by PE area and RP area from the lists', async () => {
    expect((await ids('today=1&area=pe:9')).ids).toEqual(['a5', 'a2', 'a1', 'a7']);
    expect((await ids('area=pe:3')).ids).toEqual(['a4', 'a3']);
    expect((await ids('area=rp:12')).ids).toEqual(['a4', 'a3']);
    expect(await ids('area=rp:99')).toEqual({ ids: [], total: 0 });
  });

  it('filters by offence (issued infringement or warning) and by outcome', async () => {
    expect((await ids('type=728')).ids).toEqual(['a4']);
    expect((await ids('type=702')).ids).toEqual(['a2']);
    // A cancelled allocation is not an infringement issued from the sighting.
    expect((await ids('type=701')).ids).toEqual(['a1']);
    expect((await ids('type=overstay')).ids).toEqual(['a5', 'a1']);
    expect((await ids('type=permit_valid')).ids).toEqual(['a3']);
    expect((await ids('type=within_allowance')).ids).toEqual(['a4']);
    expect((await ids('today=1&type=recorded')).ids).toEqual(['a2', 'a7']);
  });

  it('gives each row its infringement in force and its street, for the one-line row', async () => {
    const rows = (await get('/api/console/scans?today=1')).json.scans as Record<string, any>[];
    const by = (id: string) => rows.find((x) => x.id === id)!;
    expect(by('a1')).toMatchObject({ infringement: { offenceCode: '701', status: 'paid' }, place: { street: 'Sample St', suburb: 'Testville' } });
    expect(by('a4').infringement).toEqual({ offenceCode: '728', status: 'issued' });
    // A cancelled allocation is not in force; a list with no segment has no street.
    expect(by('a5').infringement).toBeUndefined();
    expect(by('a3').place).toBeUndefined();
  });

  it('filters by officer, one who has left included', async () => {
    expect((await ids('officer=4402')).ids).toEqual(['a4']);
    expect((await ids('officer=5123')).ids).toEqual(['a3']);
    expect(await ids('officer=8888')).toEqual({ ids: [], total: 0 });
  });

  it('meets every filter at once when several are set', async () => {
    expect(await ids('today=1&area=pe:9&type=overstay&officer=4471')).toEqual({ ids: ['a5', 'a1'], total: 2 });
    expect(await ids('today=1&area=rp:12&type=728&officer=4402')).toEqual({ ids: ['a4'], total: 1 });
    expect(await ids('today=1&area=rp:12&type=728&officer=4471')).toEqual({ ids: [], total: 0 });
  });

  it('refuses bad input with 400', async () => {
    for (const q of ['size=60', 'page=0', 'from=2026-02-30', 'area=zz:9', 'type=hot_sighting', 'officer=a%20b', 'today=1&to=2026-12-20']) {
      const r = await get(`/api/console/scans?${q}`);
      expect(r.status, q).toBe(400);
      expect(r.json.error, q).toBe('invalid');
    }
  });

  it('still answers the old limit callers', async () => {
    const r = await get('/api/console/scans?limit=3');
    expect(r.status).toBe(200);
    expect(r.json.scans.map((s: { id: string }) => s.id)).toEqual(['a5', 'a4', 'a3']);
    expect(r.json.total).toBeUndefined();
  });

  it('offers this branch\'s areas, the types, and its officers, never another council\'s', async () => {
    const r = await get('/api/console/sightings/filters');
    expect(r.status).toBe(200);
    expect(r.json.peAreas).toEqual([{ value: '3' }, { value: '9', name: 'Sample Central' }]);
    expect(r.json.rpAreas).toEqual([{ value: '12' }]);
    expect(r.json.types.map((t: { value: string }) => t.value)).toEqual(['701', '702', '728', '621', 'overstay', 'permit_valid', 'within_allowance', 'recorded']);
    expect(r.json.types[0]).toEqual({ value: '701', label: 'Parked longer than indicated', group: 'offence' });
    expect(r.json.officers).toEqual([
      { number: '4402', left: true },
      { number: '4471', left: false },
      { number: '5123', left: false },
      { number: '7000', left: true },
      { number: '9999', left: true },
    ]);
    // Owner 21/12/2026: an operational view shows officers by number only, never by name.
    expect(JSON.stringify(r.json)).not.toMatch(/Demo Officer|Test Officer|Trial Officer/);
  });

  it('needs a console sign-in', async () => {
    expect((await fetch(`${base}/api/console/scans`)).status).toBe(401);
    expect((await fetch(`${base}/api/console/sightings/filters`)).status).toBe(401);
  });
});
