/**
 * WS4 S1a tenancy against a real PostgreSQL database (docs/plans/WS4-S1-plan.md §8): the control
 * schema and first context, the data move and its rollback, hosted mode (as the CivicMAPS host
 * embeds PlateWatch) and isolation between two councils' contexts.
 *
 * Every schema here has a random name, so this file runs beside tests/server.test.ts (which resets
 * public) without either seeing the other.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import { createPool, migrate, MIGRATIONS, type Db } from '../server/db';
import { createFront } from '../server/front';
import { createContextCli, listContextsCli } from '../server/contextCli';
import { moveDataCli } from '../server/moveCli';
import { checks, inventory, moveData, rollbackMove } from '../server/moveData';
import { runWatchdog, type SafetyConfig } from '../server/safety';
import { insertContext, listContexts, openContext, openControl, resolveTenancy, schemaFor, schemaHasObjects } from '../server/tenancy';
import { generateSigningKey } from '../src/lib/inNumber';

const URL_ = process.env.PLATEWATCH_TEST_DATABASE_URL;
const DEVICE = 'device-token-for-tests-0123456789';
const CONSOLE = 'console-token-for-tests-0123456789';
const SAFETY: SafetyConfig = { timeZone: 'Australia/Melbourne', defaultBranch: 'parking', hotAckSeconds: 60, watchdogGraceSeconds: 20, radioEscalateSeconds: 0 };
const hex = () => randomBytes(5).toString('hex');
const PARKING = { key: 'parking', name: 'Parking' };
const council = (code: string) => ({ code, name: code.toUpperCase(), timeZone: 'Australia/Melbourne' });

/** One PlateWatch app on a pool, served over HTTP, with a roster and one approved handset. */
async function field(db: Db, councilCode: string, opts: { roster?: boolean } = {}) {
  const handler = createApp(db, { council: councilCode, deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', safety: SAFETY });
  const server: Server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const key = await generateSigningKey();
  const call = async (method: string, path: string, o: { body?: unknown; staff?: string; console?: boolean; headers?: Record<string, string> } = {}) => {
    const console_ = o.console || !!o.staff;
    const headers: Record<string, string> = { Authorization: `Bearer ${console_ ? CONSOLE : DEVICE}`, ...(o.headers ?? {}) };
    if (o.staff) headers['X-Staff-Id'] = o.staff;
    if (!console_) Object.assign(headers, { 'X-Device-Key': key.keyId, 'X-Officer-Number': '4471' });
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : null) as Record<string, any> };
  };
  const roster = [
    { id: 'S1', name: 'Sgt Lee', role: 'team_supervisor', team: 'A' },
    { id: 'D1', name: 'Dispatcher Kim', role: 'dispatch' },
    { id: 'O4471', name: 'Officer 4471', role: 'officer', officerNumber: '4471', team: 'A' },
  ];
  if (opts.roster !== false) for (const [i, st] of roster.entries()) expect((await call('POST', '/api/console/staff', { body: st, console: true, ...(i ? { staff: 'S1' } : {}) })).status).toBe(200);
  expect((await call('POST', '/api/devices/register', { body: { publicJwk: key.publicJwk, label: 'test handset', officerNumber: '4471' } })).json).toMatchObject({ council: councilCode });
  expect((await call('POST', `/api/console/devices/${key.keyId}/decision`, { staff: 'S1', body: { approve: true } })).json).toEqual({ status: 'approved' });
  const code1 = async (id: string) => {
    const hit = { id: `hit-${id}`, plate: 'ZQF907', hotListEntryId: 'e1', scanId: `scan-${id}`, at: Date.now(), officerNumber: '4471', location: { lat: -37.81277, lng: 144.96443, accuracyM: 4 } };
    const out = await call('POST', '/api/code1', { body: { id, hit, at: Date.now(), location: { lat: -37.8128, lng: 144.9644, accuracyM: 5 } } });
    expect(out.status, JSON.stringify(out.json)).toBe(200);
    return out.json;
  };
  return { base, call, code1, close: () => new Promise<void>((r) => server.close(() => r())) };
}

describe('front router', () => {
  const answer = (label: string) => (_req: IncomingMessage, res: ServerResponse) => void res.end(label);
  const a = randomUUID();
  const b = randomUUID();
  const front = createFront([{ id: a, legacy: true, handler: answer('A') }, { id: b, legacy: false, handler: answer('B') }]);
  let server: Server;
  let base = '';
  afterAll(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

  it('sends every request to the legacy context and refuses any other context until grants exist (S1b)', async () => {
    server = createServer((req, res) => void front(req, res));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const get = (h: Record<string, string> = {}) => fetch(`${base}/api/health`, { headers: h }).then(async (r) => [r.status, await r.text()]);
    expect(await get()).toEqual([200, 'A']);
    expect(await get({ 'X-CivicMAPS-Context': a.toUpperCase() })).toEqual([200, 'A']);
    expect(await get({ 'X-CivicMAPS-Context': b })).toEqual([403, JSON.stringify({ error: 'context', message: 'This context is not available to you.' })]);
    expect((await get({ 'X-CivicMAPS-Context': 'nonsense' }))[0]).toBe(403);
  });

  it('move-data needs exactly one mode', async () => {
    expect(await moveDataCli([], {})).toBe(2);
    expect(await moveDataCli(['--apply', '--rollback'], {})).toBe(2);
  });

  it('create-context checks its options before connecting', async () => {
    for (const argv of [[], ['--council', 'X'], ['--council', 'copp', '--branch', 'Bad Key'], ['--council', 'copp', '--time-zone', 'Mars/Olympus']]) {
      expect(await createContextCli(argv, {}, () => undefined)).toBe(2);
    }
  });

  it('names a context schema from its id', () => {
    expect(schemaFor('0F8B2C6E-1A2B-4C3D-8E9F-0A1B2C3D4E5F')).toBe('platewatch_0f8b2c6e1a2b4c3d8e9f0a1b2c3d4e5f');
    expect(() => schemaFor('public')).toThrow();
  });
});

describe.runIf(!!URL_)('tenancy (PostgreSQL)', () => {
  const admin = URL_ ? new pg.Pool({ connectionString: URL_, max: 2 }) : (undefined as unknown as pg.Pool);
  const dropLater: string[] = [];
  const pools: Db[] = [];
  const keep = <T extends Db>(p: T) => (pools.push(p), p);
  const control = async () => {
    const name = `platewatch_ctl_${hex()}`;
    dropLater.push(name);
    return { name, ctl: keep(await openControl({ url: URL_ }, name)) };
  };
  afterAll(async () => {
    await Promise.all(pools.map((p) => p.end().catch(() => undefined)));
    for (const s of dropLater) await admin.query(`drop schema if exists "${s}" cascade`);
    await admin.end();
  });

  it('a new database gets its first council, branch and legacy context, once, however many servers start', async () => {
    const { name, ctl } = await control();
    const source = `pw_src_${hex()}`;
    dropLater.push(source);
    await admin.query(`create schema "${source}"`);
    const boot = { council: council(`c${hex()}`), branch: PARKING };
    const [x, y] = await Promise.all([1, 2].map(() => resolveTenancy(ctl, boot, { source, controlSchema: name, newId: randomUUID })));
    expect(x).toEqual(y);
    expect(x).toMatchObject({ mode: 'contexts', contexts: [{ councilCode: boot.council.code, branchKey: 'parking', legacy: true }] });
    const ctx = (await listContexts(ctl))[0]!;
    expect(ctx.schema).toBe(schemaFor(ctx.id));
    dropLater.push(ctx.schema);
    const { db, applied } = await openContext({ url: URL_ }, ctx.schema);
    keep(db);
    expect(applied).toEqual(MIGRATIONS.map((m) => m.id));
    expect((await db.query('select current_schema() as s')).rows[0].s).toBe(ctx.schema);
    expect(await schemaHasObjects(admin, source)).toBe(false);
  });

  it('moves the data into its context schema with matching counts and checksums, and rolls it back', async () => {
    const { name, ctl } = await control();
    const source = `pw_src_${hex()}`;
    dropLater.push(source);
    await admin.query(`create schema "${source}"`);
    const old = keep(createPool(URL_, { searchPath: source }));
    await migrate(old);
    const before = await field(old, 'com');
    await before.code1('c1-before-move');
    await old.query(`select nextval('plate_tag_change_no')`);
    await before.close();
    await old.end();
    const code = `m${hex()}`;
    const opts = { source, controlSchema: name, council: council(code), branch: PARKING, legacy: true };

    // Before the move the server keeps serving the data where it is.
    expect(await resolveTenancy(ctl, { council: council(code), branch: PARKING }, { source, controlSchema: name, newId: randomUUID })).toEqual({ mode: 'unmoved', source });

    const client = await admin.connect();
    try {
      const sourceChecks = await (async () => { await client.query('begin'); await client.query(`set local timezone to 'UTC'; set local datestyle to 'ISO, YMD'; set local intervalstyle to 'postgres'; set local extra_float_digits to 3; set local bytea_output to 'hex'`); const c = await checks(client, source); await client.query('rollback'); return c; })();
      expect(sourceChecks.tables.alerts!.rows).toBe(1);
      expect(sourceChecks.tables.schema_migrations!.rows).toBe(MIGRATIONS.length);

      const dry = await moveData(client, opts, false);
      expect(dry.mode).toBe('dry-run');
      expect(dry.checks).toEqual(sourceChecks);
      expect(dry.objects).toEqual(expect.arrayContaining([
        { kind: 'TABLE', name: 'alerts' }, { kind: 'TABLE', name: 'schema_migrations' },
        { kind: 'SEQUENCE', name: 'plate_tag_change_no' }, { kind: 'FUNCTION', name: 'plate_tags_change_no', args: '' },
      ]));
      expect(dry.statements[0]).toBe(`create schema "${dry.target}"`);
      expect(await schemaHasObjects(admin, dry.target)).toBe(false);
      expect(await listContexts(ctl)).toEqual([]);

      const moved = await moveData(client, opts, true);
      dropLater.push(moved.target);
      expect(moved).toMatchObject({ mode: 'apply', checks: sourceChecks, revokedCreate: true });
      expect(await inventory(client, source)).toEqual([]);
      expect(await listContexts(ctl)).toEqual([expect.objectContaining({ id: moved.contextId, schema: moved.target, councilCode: code, branchKey: 'parking', legacy: true })]);
      expect(await resolveTenancy(ctl, { council: council(code), branch: PARKING }, { source, controlSchema: name, newId: randomUUID })).toMatchObject({ mode: 'contexts' });
      await expect(moveData(client, opts, true)).rejects.toThrow(/Nothing to move/);

      // The moved data is served from its context: the Code 1 raised before the move is there.
      const { db, applied } = await openContext({ url: URL_ }, moved.target);
      expect(applied).toEqual([]);
      const after = await field(db, code, { roster: false });
      const alerts = await after.call('GET', '/api/console/alerts', { staff: 'D1' });
      expect(alerts.json.alerts.map((a: { id: string }) => a.id)).toContain('c1-before-move');
      expect(Number((await db.query(`select nextval('plate_tag_change_no') as n`)).rows[0].n)).toBe(2);
      await after.close();
      await db.end();

      // A table made after the move would be stranded: the rollback refuses and changes nothing.
      await admin.query(`create table "${moved.target}".later (id int)`);
      await expect(rollbackMove(client, { controlSchema: name })).rejects.toThrow(/later/);
      expect(await listContexts(ctl)).toHaveLength(1);
      await admin.query(`drop table "${moved.target}".later`);

      const back = await rollbackMove(client, { controlSchema: name });
      expect(back).toMatchObject({ mode: 'rollback', contextId: moved.contextId, target: source });
      expect(await inventory(client, moved.target)).toEqual([]);
      expect((await admin.query('select 1 from pg_namespace where nspname = $1', [moved.target])).rowCount).toBe(0);
      expect(await listContexts(ctl)).toEqual([]);
      expect((await ctl.query('select count(*)::int as n from councils')).rows[0].n).toBe(0);
      await client.query('begin');
      await client.query(`set local timezone to 'UTC'; set local datestyle to 'ISO, YMD'; set local intervalstyle to 'postgres'; set local extra_float_digits to 3; set local bytea_output to 'hex'`);
      const restored = await checks(client, source);
      await client.query('rollback');
      // Everything comes back exactly as it was in the context, including what was written there after the move.
      expect(restored).toEqual(back.checks);
      expect(restored.tables.devices!.rows).toBe(sourceChecks.tables.devices!.rows + 1);
      expect(restored.sequences.plate_tag_change_no).toEqual({ lastValue: '2', isCalled: true });
    } finally {
      client.release();
    }
  });

  it('hosted mode: the CivicMAPS host embeds PlateWatch in its context schema, beside its own tables', async () => {
    // As apps/platewatch/server/host.ts (CivicMAPS rebuild) opens a binding.
    const schema = schemaFor(randomUUID());
    dropLater.push(schema);
    const db = keep(new pg.Pool({ connectionString: URL_, max: 5, options: `-c search_path=${schema} -c statement_timeout=15000` }));
    await db.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    await migrate(db);
    const ours = (await db.query<{ t: string }>('select table_name as t from information_schema.tables where table_schema = $1', [schema])).rows.map((r) => r.t);
    for (const hostTable of ['managed_lists', 'managed_issue_keys', 'hosted_objects']) expect(ours).not.toContain(hostTable);
    await db.query(`CREATE TABLE IF NOT EXISTS managed_lists(id text PRIMARY KEY, version integer NOT NULL, body jsonb);
      CREATE TABLE IF NOT EXISTS managed_issue_keys(number text PRIMARY KEY,key_id text NOT NULL);
      CREATE TABLE IF NOT EXISTS hosted_objects(kind text NOT NULL,id text NOT NULL,owner_id text NOT NULL,PRIMARY KEY(kind,id))`);
    expect(await migrate(db)).toEqual([]);
    const app = await field(db, 'com');
    expect((await app.call('GET', '/api/health')).json).toMatchObject({ ok: true, council: 'com' });
    await app.code1('c1-hosted');
    await app.close();
    expect((await admin.query(`select count(*)::int as n from "${schema}".alerts`)).rows[0].n).toBe(1);
    expect((await admin.query(`select count(*)::int as n from "${schema}".devices`)).rows[0].n).toBe(1);
  });

  it('create-context adds a council branch beside the legacy context, once; list-contexts shows both (CoPP setup)', async () => {
    const { name, ctl } = await control();
    const env = { DATABASE_URL: URL_, PLATEWATCH_CONTROL_SCHEMA: name };
    const out: string[] = [];
    const log = (x: string) => void out.push(x);
    // Nothing registered yet: refused, nothing created.
    expect(await createContextCli(['--council', 'copp'], env, log)).toBe(1);
    expect(await listContexts(ctl)).toEqual([]);
    const legacyCode = `c${hex()}`;
    const source = `pw_src_${hex()}`;
    dropLater.push(source);
    await admin.query(`create schema "${source}"`);
    await resolveTenancy(ctl, { council: council(legacyCode), branch: PARKING }, { source, controlSchema: name, newId: randomUUID });
    const [legacy] = await listContexts(ctl);
    dropLater.push(legacy!.schema);
    // Dry run: says what it would make, makes nothing.
    expect(await createContextCli(['--council', 'copp', '--dry-run'], env, log)).toBe(0);
    expect(JSON.parse(out.pop()!)).toMatchObject({ dryRun: true, wouldCreate: { council: { code: 'copp', name: 'City of Port Phillip', timeZone: 'Australia/Melbourne' }, branch: { key: 'parking' } } });
    expect(await listContexts(ctl)).toHaveLength(1);
    // Two runs at once: one context, the other run reports it.
    const codes = await Promise.all([1, 2].map(() => createContextCli(['--council', 'COPP'], env, log)));
    expect(codes).toEqual([0, 0]);
    const reports = out.splice(0).map((x) => JSON.parse(x));
    expect(reports.filter((r) => r.created)).toHaveLength(1);
    const made = reports.find((r) => r.created);
    expect(made).toMatchObject({ council: 'copp', councilName: 'City of Port Phillip', branch: 'parking', legacy: false, createdCouncil: true, createdBranch: true, migrationsApplied: MIGRATIONS.map((m) => m.id) });
    expect(made.next[1]).toContain('create-account --council copp');
    dropLater.push(made.schema);
    expect(made.schema).toBe(schemaFor(made.contextId));
    // Again later: nothing changes.
    expect(await createContextCli(['--council', 'copp'], env, log)).toBe(0);
    expect(JSON.parse(out.pop()!)).toMatchObject({ created: false, contextId: made.contextId });
    const all = await listContexts(ctl);
    expect(all.map((c) => [c.councilCode, c.legacy])).toEqual([[legacyCode, true], ['copp', false]]);
    // The new schema serves PlateWatch on its own; the legacy context is untouched.
    const db = keep((await openContext({ url: URL_ }, made.schema)).db);
    expect((await db.query('select count(*)::int as n from lists')).rows[0].n).toBe(0);
    expect((await ctl.query(`select action, data->>'council' as council from audit_log where entity_id = $1`, [made.contextId])).rows).toEqual([{ action: 'context.created', council: 'copp' }]);
    expect(await listContextsCli(env, log)).toBe(0);
    expect(JSON.parse(out.pop()!).map((c: { council: string }) => c.council)).toEqual([legacyCode, 'copp']);
    // Runs every migration twice at once plus four CLI runs against PostgreSQL: ~1–2 s locally, but
    // past the 5 s default on a slow CI runner (PR #148, 23 Dec 2026).
  }, 30_000);

  it("isolation: a Code 1 in one council's context never reaches another council's branch", async () => {
    const { name, ctl } = await control();
    const c = await ctl.connect();
    const [a, b] = [randomUUID(), randomUUID()];
    try {
      await c.query('begin');
      await insertContext(c, name, { council: council(`a${hex()}`), branch: PARKING, legacy: true, contextId: a });
      await insertContext(c, name, { council: council(`b${hex()}`), branch: PARKING, contextId: b });
      await c.query('commit');
    } finally {
      c.release();
    }
    const [ctxA, ctxB] = await listContexts(ctl);
    expect([ctxA!.id, ctxB!.id]).toEqual([a, b]);
    dropLater.push(ctxA!.schema, ctxB!.schema);
    const dbA = keep((await openContext({ url: URL_ }, ctxA!.schema)).db);
    const dbB = keep((await openContext({ url: URL_ }, ctxB!.schema)).db);
    const A = await field(dbA, ctxA!.councilCode);
    const B = await field(dbB, ctxB!.councilCode);
    try {
      await A.code1('c1-isolation');
      expect((await A.call('GET', '/api/console/alerts', { staff: 'D1' })).json.alerts.map((x: { id: string }) => x.id)).toContain('c1-isolation');
      for (const staff of ['D1', 'S1']) expect(JSON.stringify((await B.call('GET', '/api/console/alerts', { staff })).json)).not.toContain('c1-isolation');
      expect(JSON.stringify((await B.call('GET', '/api/alerts/live')).json)).not.toContain('c1-isolation');
      expect((await B.call('GET', '/api/console/alerts/c1-isolation', { staff: 'D1' })).status).toBe(404);
      // WS3: a sighting's detail is only this council's: another council's scan id is not found.
      await dbA.query("insert into scans (id, plate, plate_key, outcome, captured_at, sha256, data) values ('scan-isolation', 'WSD320', 'WSD320', 'recorded', now(), $1, '{}')", ['e'.repeat(64)]);
      expect((await A.call('GET', '/api/console/scans/scan-isolation/detail', { staff: 'D1' })).status).toBe(200);
      expect((await B.call('GET', '/api/console/scans/scan-isolation/detail', { staff: 'D1' })).status).toBe(404);
      expect(await runWatchdog(dbB, SAFETY, Date.now() + 3_600_000)).toMatchObject({ softCode1: [], escalated: [], errors: [] });
      // Review R2: a pass running in one council's context does not make another's skip (one database).
      const holder = await dbA.connect();
      try {
        await holder.query('select pg_advisory_lock(7101513, hashtext(current_schema()))');
        // The time any task last completed a pass: it stands still while the lock is held, then moves on.
        const held = await runWatchdog(dbA, SAFETY, Date.now());
        expect(held).toMatchObject({ skipped: true, completedAt: null });
        expect((await runWatchdog(dbB, SAFETY, Date.now())).skipped).toBeUndefined();
      } finally {
        await holder.query('select pg_advisory_unlock(7101513, hashtext(current_schema()))');
        holder.release();
      }
      const passAt = Date.now();
      // A slow pass counts from when it ended, for the task that ran it and the one that skipped.
      const ended = passAt + 65_000;
      expect(await runWatchdog(dbA, SAFETY, passAt, () => ended)).toMatchObject({ at: ended });
      const again = await dbA.connect();
      try {
        await again.query('select pg_advisory_lock(7101513, hashtext(current_schema()))');
        for (const later of [5_000, 120_000]) expect(await runWatchdog(dbA, SAFETY, passAt + later)).toMatchObject({ skipped: true, completedAt: ended });
      } finally {
        await again.query('select pg_advisory_unlock(7101513, hashtext(current_schema()))');
        again.release();
      }
      expect((await dbB.query('select count(*)::int as n from alerts')).rows[0].n).toBe(0);
    } finally {
      await A.close();
      await B.close();
    }
  });
});
