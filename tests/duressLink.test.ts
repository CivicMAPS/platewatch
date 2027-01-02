/**
 * The Duress Alarm link (owner 1/1/2027): one Code 1 in both apps. The Duress Alarm server sends what
 * is active and what ended there, and reads which Code 1s are open here. Against a real PostgreSQL.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import { tx, type Db } from '../server/db';
import { duressLink, duressLinkCli, setLinkKey } from '../server/duressLink';
import { createFront } from '../server/front';
import { attachPrincipal } from '../server/principal';
import { lockOfficerCode1, type SafetyConfig } from '../server/safety';
import { insertContext, listContexts, openContext, openControl } from '../server/tenancy';
import { handsetFetch, newHandset } from './handset';

const URL_ = process.env.PLATEWATCH_TEST_DATABASE_URL;
const DEVICE = 'device-token-for-tests-0123456789';
const CONSOLE = 'console-token-for-tests-0123456789';
const SAFETY: SafetyConfig = { timeZone: 'Australia/Melbourne', defaultBranch: 'parking', hotAckSeconds: 60, watchdogGraceSeconds: 20, radioEscalateSeconds: 0 };
const KEY = 'k'.repeat(43);
const OTHER_KEY = 'o'.repeat(43);
const SETUP_KEY = 's'.repeat(43);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

describe.runIf(!!URL_)('Duress Alarm link (PostgreSQL)', () => {
  const admin = URL_ ? new pg.Pool({ connectionString: URL_, max: 1 }) : (undefined as unknown as pg.Pool);
  const names = ['parking', 'local-laws'] as const;
  const schemas = names.map(() => `platewatch_link_${randomBytes(5).toString('hex')}`);
  const dbs: Db[] = [];
  let db: Db;
  let server: Server;
  let base = '';
  let keyId = '';

  const call = async (method: string, path: string, o: { body?: unknown; staff?: string; console?: boolean; key?: string } = {}) => {
    const headers: Record<string, string> = o.staff || o.console
      ? { Authorization: `Bearer ${CONSOLE}`, ...(o.staff ? { 'X-Staff-Id': o.staff } : {}) }
      : { Authorization: `Bearer ${DEVICE}`, 'X-Device-Key': keyId, 'X-Officer-Number': '4471' };
    if (o.key) headers['Idempotency-Key'] = o.key;
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await handsetFetch(base + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
  let front0 = '';
  const post = async (body: unknown, key = KEY, branch = 'parking') => {
    const res = await fetch(`${front0}/api/duress-link/com/${branch}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
  const alarm = (patch: Record<string, unknown> = {}) => ({ id: randomUUID(), officerNumber: '4471', officerName: 'TEST ONE', raisedAt: Date.now(), alerts: [], position: null, ...patch });
  const ended = (a: { id: string; officerNumber: string }, patch: Record<string, unknown> = {}) => ({ id: a.id, officerNumber: a.officerNumber, alerts: [], status: 'cleared', outcome: 'Threat resolved', by: 'TEST ONE', ...patch });
  const sync = async (b: { alarms?: unknown[]; ended?: unknown[]; received?: unknown[] } = {}) => {
    const r = await post({ alarms: [], ended: [], received: [], ...b });
    expect(r.status).toBe(200);
    return r.json;
  };
  const row = async (id: string) => (await db.query('select * from alerts where id = $1', [id])).rows[0]!;
  const places = async (id: string) => (await db.query('select lat, lng from alert_locations where alert_id = $1 order by id', [id])).rows;
  const raiseHere = async () => (await call('POST', '/api/code1', { body: { id: randomUUID(), cause: 'officer_duress', at: Date.now() } })).json.id as string;

  beforeAll(async () => {
    for (const s of schemas) dbs.push((await openContext({ url: URL_! }, s)).db);
    db = dbs[0]!;
    await setLinkKey(dbs[0]!, sha(KEY));
    await setLinkKey(dbs[1]!, sha(OTHER_KEY));
    const front = createFront(names.map((branchKey, i) => ({
      id: `c${i}`, legacy: i === 0, db: dbs[i]!, councilCode: 'com', branchKey,
      handler: createApp(dbs[i]!, { council: 'com', deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', safety: SAFETY }),
      duressLink: duressLink(dbs[i]!, SAFETY, i === 0 ? sha(SETUP_KEY) : undefined),
    })));
    server = createServer((req, res) => void front(req, res));
    await new Promise<void>((r) => server.listen(0, r));
    base = front0 = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    for (const body of [{ id: 'S1', name: 'Sgt Test', role: 'team_supervisor' }, { id: 'D1', name: 'Dispatch Test', role: 'dispatch' }, { id: 'O1', name: 'Officer Test', role: 'officer', officerNumber: '4471' }]) {
      await db.query('insert into staff (id, name, role, officer_number) values ($1,$2,$3,$4)', [body.id, body.name, body.role, body.officerNumber ?? null]);
    }
    const key = await newHandset();
    keyId = key.keyId;
    expect((await call('POST', '/api/devices/register', { body: { publicJwk: key.publicJwk, label: 'test', officerNumber: '4471' } })).status).toBe(200);
    expect((await call('POST', `/api/console/devices/${keyId}/decision`, { staff: 'S1', body: { approve: true } })).json).toEqual({ status: 'approved' });
  });
  beforeEach(async () => { await db.query("update alerts set status = 'cleared', closed_at = now() where status in ('active', 'acknowledged')"); });
  afterAll(async () => {
    await new Promise((r) => server?.close(r));
    for (const d of dbs) await d.end();
    for (const s of schemas) await admin.query(`drop schema if exists "${s}" cascade`);
    await admin.end();
  });

  it('refuses a missing key, a wrong key and the key of another branch, and is off without a key', async () => {
    expect((await post({}, '')).status).toBe(401);
    expect((await post({}, 'x'.repeat(43))).status).toBe(401);
    expect((await post({}, OTHER_KEY)).status).toBe(401);
    expect((await post({}, KEY, 'nowhere')).status).toBe(404);
    await setLinkKey(dbs[1]!, null);
    expect((await post({}, OTHER_KEY, 'local-laws')).status).toBe(401);
  });

  /** Contract: docs/contracts/platewatch-link-control.md in the Duress Alarm repository, part 2. */
  describe('making and removing the link', () => {
    const control = async (method: string, key: string, body?: unknown, branch = 'parking') => {
      const res = await fetch(`${front0}/api/duress-link/com/${branch}/key`, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: (await res.json()) as Record<string, any> };
    };
    const put = (hash: unknown, key = SETUP_KEY, branch?: string) => control('PUT', key, { keySha256: hash }, branch);
    const remove = (key = KEY, branch?: string) => control('DELETE', key, undefined, branch);
    const records = async () => (await db.query("select actor, role, action, data from audit_log where entity = 'duress_link' order by id")).rows;
    beforeEach(async () => {
      await db.query("delete from audit_log where entity = 'duress_link'");
      await setLinkKey(db, null);
    });
    afterAll(async () => {
      await setLinkKey(dbs[0]!, sha(KEY));
      await setLinkKey(dbs[1]!, sha(OTHER_KEY));
    });

    it('links a branch once: the same key again is fine, a different one is refused and changes nothing', async () => {
      expect(await put(sha(KEY))).toEqual({ status: 200, json: { linked: true } });
      const since = (await db.query('select set_at from duress_link')).rows[0]!.set_at;
      expect(await put(sha(KEY))).toEqual({ status: 200, json: { linked: true } });
      expect(await put(sha(OTHER_KEY))).toMatchObject({ status: 409, json: { error: 'already_linked' } });
      expect((await db.query('select set_at from duress_link')).rows[0]!.set_at).toEqual(since);
      expect((await post({}, KEY)).status).toBe(200);
      expect((await post({}, OTHER_KEY)).status).toBe(401);
      expect(await records()).toEqual([{ actor: 'Duress Alarm', role: 'system', action: 'duress_link_made', data: null }]);
    });

    it('two links asked for at once: one wins', async () => {
      const both = await Promise.all([put(sha(KEY)), put(sha(OTHER_KEY))]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((await post({}, both[0]!.status === 200 ? KEY : OTHER_KEY)).status).toBe(200);
    });

    it('takes each key for its own work only, and no sign-in of either product', async () => {
      for (const key of [KEY, CONSOLE, DEVICE, '']) expect(await put(sha(KEY), key)).toMatchObject({ status: 401, json: { error: 'setup_key' } });
      await put(sha(KEY));
      expect((await post({}, SETUP_KEY)).status).toBe(401);
      for (const key of [SETUP_KEY, OTHER_KEY, CONSOLE, DEVICE, '']) expect(await remove(key)).toMatchObject({ status: 401, json: { error: 'link_key' } });
      expect((await post({}, KEY)).status).toBe(200);
    });

    it('refuses what is not a hash, another branch and another method', async () => {
      for (const bad of [undefined, 'x', sha(KEY).toUpperCase(), 7]) expect(await put(bad)).toMatchObject({ status: 422, json: { error: 'invalid' } });
      expect(await put(sha(KEY), SETUP_KEY, 'nowhere')).toMatchObject({ status: 404, json: { error: 'not_found' } });
      for (const method of ['GET', 'POST']) expect((await fetch(`${front0}/api/duress-link/com/parking/key`, { method, headers: { Authorization: `Bearer ${SETUP_KEY}` } })).status).toBe(404);
    });

    it('without a set-up key no link can be made, and one made by command can still be removed', async () => {
      await setLinkKey(dbs[1]!, sha(OTHER_KEY));
      expect(await put(sha(KEY), SETUP_KEY, 'local-laws')).toMatchObject({ status: 404, json: { error: 'not_found' } });
      expect(await remove(OTHER_KEY, 'local-laws')).toEqual({ status: 200, json: { linked: false } });
      expect((await post({}, OTHER_KEY, 'local-laws')).status).toBe(401);
    });

    it('removes the link, and a repeat or a link made since is told apart', async () => {
      await put(sha(KEY));
      expect(await remove()).toEqual({ status: 200, json: { linked: false } });
      expect((await post({}, KEY)).status).toBe(401);
      expect(await remove()).toMatchObject({ status: 401, json: { error: 'link_key' } });
      await put(sha(OTHER_KEY));
      expect(await remove()).toMatchObject({ status: 401, json: { error: 'link_key' } });
      expect((await post({}, OTHER_KEY)).status).toBe(200);
      expect((await records()).map((r) => r.action)).toEqual(['duress_link_made', 'duress_link_removed', 'duress_link_made']);
    });

    it('stays while a joined Code 1 is open, and goes once it has closed', async () => {
      await put(sha(KEY));
      const a = alarm();
      const id = (await sync({ alarms: [a] })).linked[0].alert;
      expect(await remove()).toMatchObject({ status: 409, json: { error: 'alarm_open' } });
      await sync({ ended: [ended(a, { alerts: [id] })] });
      expect((await row(id)).status).toBe('cleared');
      expect((await remove()).status).toBe(200);
      expect((await row(id)).data.duressAlarm).toBe(a.id);
    });

    it('a Code 1 that is not joined does not hold it up, and works the same afterwards', async () => {
      await put(sha(KEY));
      const mine = await raiseHere();
      expect((await remove()).status).toBe(200);
      expect((await row(mine)).status).toBe('active');
      await db.query("update alerts set status = 'cleared', closed_at = now() where id = $1", [mine]);
      expect((await row(await raiseHere())).status).toBe('active');
    });

    it('an exchange under way finishes first, and the removal then sees its Code 1', async () => {
      await put(sha(KEY));
      const a = alarm();
      let removal!: Promise<{ status: number }>;
      let sent!: Promise<Record<string, any>>;
      await tx(db, async (q) => {
        // The exchange waits here for the officer, with the link already in its hands.
        await lockOfficerCode1(q, '4471');
        sent = sync({ alarms: [a] });
        await expect.poll(async () => (await db.query("select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted")).rows[0]!.n).toBeGreaterThan(0);
        removal = remove();
        await new Promise((r) => setTimeout(r, 200));
      });
      expect((await sent).linked).toHaveLength(1);
      expect((await removal).status).toBe(409);
    });

    it('an item that comes after the removal raises nothing', async () => {
      await put(sha(KEY));
      const a = alarm();
      let sent!: Promise<{ status: number }>;
      await tx(db, async (q) => {
        await q.query('select 1 from duress_link for update');
        sent = post({ alarms: [a], ended: [], received: [] });
        await expect.poll(async () => (await db.query("select count(*)::int as n from pg_locks where locktype in ('tuple', 'transactionid') and not granted")).rows[0]!.n).toBeGreaterThan(0);
        await q.query('delete from duress_link');
      });
      expect((await sent).status).toBe(401);
      expect((await db.query("select 1 from alerts where data->>'duressAlarm' = $1", [a.id])).rowCount).toBe(0);
    });

    it('an officer raising a Code 1 never waits for the link', async () => {
      await put(sha(KEY));
      await tx(db, async (q) => {
        await q.query('select 1 from duress_link for update');
        expect((await row(await raiseHere())).status).toBe('active');
      });
    });
  });

  /** Live 2/1/2027: no branch is registered before the data move (D26), and the command found nothing. */
  describe('the duress-link command', () => {
    const run = async (args: string, control: string, source?: string) => {
      const said: string[] = [];
      const code = await duressLinkCli(args.split(' '), { DATABASE_URL: URL_!, PLATEWATCH_CONTROL_SCHEMA: control }, (s) => said.push(s), source);
      return { code, said: said.map((s) => JSON.parse(s)) };
    };
    const inControl = async (f: (control: string, ctl: Db) => Promise<void>) => {
      const control = `platewatch_link_ctl_${randomBytes(5).toString('hex')}`;
      const ctl = await openControl({ url: URL_! }, control);
      try { await f(control, ctl); } finally {
        await ctl.end();
        await admin.query(`drop schema if exists "${control}" cascade`);
        await setLinkKey(dbs[0]!, sha(KEY));
        await setLinkKey(dbs[1]!, sha(OTHER_KEY));
      }
    };

    it('turns the link on and off while the data has not moved, for that council and branch only', () => inControl(async (control, ctl) => {
      const next = 'n'.repeat(43);
      expect(await run(`--council com --branch parking --key-sha256 ${sha(next)}`, control, schemas[0])).toMatchObject({ code: 0, said: [{ context: 'com/parking', duressLink: 'on' }] });
      expect((await post({}, next)).status).toBe(200);
      for (const other of ['--council com --branch local-laws', '--council other --branch parking']) expect(await run(`${other} --off`, control, schemas[0])).toEqual({ code: 1, said: [] });
      expect((await post({}, next)).status).toBe(200);
      expect(await run('--council com --branch parking --off', control, schemas[0])).toMatchObject({ code: 0, said: [{ duressLink: 'off' }] });
      expect((await post({}, next)).status).toBe(401);
      // It only looks: nothing is registered, and an empty database is not taken for an unmoved one.
      expect(await run('--council com --branch parking', control, `${schemas[0]}_none`)).toEqual({ code: 1, said: [] });
      expect(await listContexts(ctl)).toEqual([]);
    }));

    it('--off waits for a joined Code 1 to close, unless --now is given', () => inControl(async (control) => {
      const a = alarm();
      const id = (await sync({ alarms: [a] })).linked[0].alert;
      expect(await run('--council com --branch parking --off', control, schemas[0])).toEqual({ code: 1, said: [] });
      expect((await post({}, KEY)).status).toBe(200);
      expect(await run('--council com --branch parking --off --now', control, schemas[0])).toMatchObject({ code: 0, said: [{ duressLink: 'off' }] });
      expect((await row(id)).status).toBe('active');
      expect((await run('--council com --branch parking --now', control, schemas[0])).code).toBe(2);
    }));

    it('--off on a branch that is not linked leaves a link made at that moment', () => inControl(async (control) => {
      for (const now of ['', ' --now']) {
        await setLinkKey(dbs[0]!, null);
        const setup = new pg.Client({ connectionString: URL_! });
        await setup.connect();
        try {
          // This lock lets the command look for a link, and stops it where it would delete one.
          await setup.query('begin');
          await setup.query(`lock table "${schemas[0]}".duress_link in share mode`);
          const pid = (await setup.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]!.pid;
          let done = false;
          const off = run(`--council com --branch parking --off${now}`, control, schemas[0]).finally(() => { done = true; });
          await vi.waitFor(async () => {
            const waits = (await admin.query('select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))', [pid])).rowCount;
            expect(done || waits).toBeTruthy();
          }, { timeout: 10_000 });
          await setup.query(`insert into "${schemas[0]}".duress_link (key_sha256) values ($1)`, [sha(KEY)]);
          await setup.query('commit');
          expect((await off).code).toBe(0);
        } finally {
          await setup.end();
        }
        // The new link works, and an alarm joined over it can still end.
        const a = alarm();
        const id = (await sync({ alarms: [a] })).linked[0].alert;
        await sync({ ended: [{ ...a, alerts: [id], status: 'cleared' }] });
        expect((await row(id)).status).toBe('cleared');
      }
    }));

    it('records a link made or removed once, however often the command is repeated', () => inControl(async (control) => {
      const events = async () => (await dbs[0]!.query<{ action: string }>("select action from audit_log where entity = 'duress_link' order by id")).rows.map((r) => r.action);
      const twice = async (args: string) => [await run(`--council com --branch parking ${args}`, control, schemas[0]), await run(`--council com --branch parking ${args}`, control, schemas[0])];
      await setLinkKey(dbs[0]!, null);
      const before = (await events()).length;
      const [made, again] = await twice(`--key-sha256 ${sha(KEY)}`);
      expect(again).toEqual(made);
      await run(`--council com --branch parking --key-sha256 ${sha('r')}`, control, schemas[0]);
      const [removed, still] = await twice('--off');
      expect(still).toEqual(removed);
      expect(removed).toMatchObject({ code: 0, said: [{ duressLink: 'off' }] });
      expect((await events()).slice(before)).toEqual(['duress_link_made', 'duress_link_made', 'duress_link_removed']);
    }));

    it('links a registered branch, and then no longer takes the old place', () => inControl(async (control, ctl) => {
      const { schema } = await insertContext(ctl, control, { council: { code: 'com', name: 'Test', timeZone: 'Australia/Melbourne' }, branch: { key: 'local-laws', name: 'Local laws' }, contextId: randomUUID() });
      try {
        expect(await run(`--council com --branch local-laws --key-sha256 ${sha('m')}`, control, schemas[0])).toMatchObject({ code: 0, said: [{ context: 'com/local-laws', duressLink: 'on' }] });
        expect((await admin.query(`select key_sha256 from "${schema}".duress_link`)).rows).toEqual([{ key_sha256: sha('m') }]);
        expect(await run('--council com --branch parking --off', control, schemas[0])).toEqual({ code: 1, said: [] });
        expect((await post({})).status).toBe(200);
      } finally {
        await admin.query(`drop schema if exists "${schema}" cascade`);
      }
    }));
  });

  it('raises the Code 1 once, for dispatch, however often it is sent', async () => {
    const a = alarm();
    const [one, two] = await Promise.all([sync({ alarms: [a] }), sync({ alarms: [a] })]);
    expect(one.linked).toEqual([{ alarm: a.id, alert: a.id }]);
    expect(two.linked).toEqual(one.linked);
    expect(one.open).toMatchObject([{ id: a.id, officerNumber: '4471', alarm: a.id }]);
    const feed = (await call('GET', '/api/console/alerts', { staff: 'D1' })).json.alerts;
    expect(feed).toMatchObject([{ id: a.id, kind: 'code1', status: 'active', cause: 'duress_alarm', officerNumber: '4471', officerName: 'Officer Test' }]);
  });

  it('raises it for an officer who is not on the roster, with the name sent', async () => {
    const a = alarm({ officerNumber: '7001', officerName: 'TEST SEVEN' });
    await sync({ alarms: [a] });
    expect(await row(a.id)).toMatchObject({ status: 'active', officer_number: '7001', officer_name: 'TEST SEVEN' });
  });

  it('joins a Code 1 the officer already raised here, and knows it again if the answer was lost', async () => {
    const mine = await raiseHere();
    const a = alarm();
    expect((await sync({ alarms: [a] })).linked).toEqual([{ alarm: a.id, alert: mine }]);
    await call('POST', `/api/console/alerts/${mine}/clear`, { staff: 'D1', body: { outcome: 'Officer safe' } });
    const again = await sync({ alarms: [a] });
    expect(again.linked).toEqual([{ alarm: a.id, alert: mine }]);
    expect(again.closed).toMatchObject([{ id: mine, status: 'cleared', outcome: 'Officer safe' }]);
    expect(again.open).toEqual([]);
  });

  it('reports a Code 1 raised here, and never a soft Code 1', async () => {
    const mine = await raiseHere();
    await db.query(`insert into alerts (id, kind, cause, raised_by, officer_number, branch, raised_at, recipients, status) values ($1, 'soft_code1', 'hot_list_timeout', 'handset', '5123', 'parking', now(), '{}', 'active')`, [randomUUID()]);
    expect((await sync()).open).toMatchObject([{ id: mine, officerNumber: '4471', alarm: null }]);
  });

  it('keeps only the newest position, and none once the Code 1 closes', async () => {
    const at = Date.now();
    const a = alarm({ position: { lat: 0.001, lng: 0.001, accuracyM: 5, at } });
    await sync({ alarms: [a] });
    await sync({ alarms: [{ ...a, alerts: [a.id], position: { lat: 0.002, lng: 0.002, accuracyM: 5, at: at + 1000 } }] });
    await sync({ alarms: [{ ...a, alerts: [a.id], position: { lat: 0.001, lng: 0.001, accuracyM: 5, at } }] });
    expect(await places(a.id)).toEqual([{ lat: 0.002, lng: 0.002 }]);
    const shown = (await call('GET', '/api/console/alerts', { staff: 'D1' })).json.alerts[0];
    expect(shown.location).toMatchObject({ lat: 0.002, lng: 0.002 });
    await call('POST', `/api/console/alerts/${a.id}/clear`, { staff: 'D1', body: { outcome: 'Officer safe' } });
    expect(await places(a.id)).toEqual([]);
    expect(await row(a.id)).toMatchObject({ lat: null, lng: null });
    await sync({ alarms: [{ ...a, alerts: [a.id], position: { lat: 0.003, lng: 0.003, accuracyM: 5, at: at + 2000 } }] });
    expect(await places(a.id)).toEqual([]);
  });

  it('adds no position to a Code 1 raised here', async () => {
    const mine = await raiseHere();
    await sync({ alarms: [alarm({ position: { lat: 0.001, lng: 0.001, accuracyM: 5, at: Date.now() } })] });
    expect(await places(mine)).toEqual([]);
  });

  it('closes the Code 1 when the alarm ends, before raising the officer\'s next one', async () => {
    const mine = await raiseHere();
    const a = alarm();
    await sync({ alarms: [a] });
    const next = alarm();
    const out = await sync({ ended: [ended(a)], alarms: [next] });
    expect(await row(mine)).toMatchObject({ status: 'cleared', outcome: 'Threat resolved', closed_by: 'TEST ONE (Duress Alarm)' });
    expect(out.linked).toEqual([{ alarm: next.id, alert: next.id }]);
    await sync({ ended: [ended(next, { alerts: [next.id], status: 'cancelled', outcome: 'False alarm' })] });
    expect(await row(next.id)).toMatchObject({ status: 'cancelled', outcome: 'False alarm' });
  });

  it('never closes another officer\'s Code 1, nor changes one dispatch closed', async () => {
    const mine = await raiseHere();
    await sync({ ended: [ended({ id: randomUUID(), officerNumber: '5123' }, { alerts: [mine] })] });
    expect((await row(mine)).status).toBe('active');
    await call('POST', `/api/console/alerts/${mine}/clear`, { staff: 'D1', body: { outcome: 'Officer safe' } });
    await sync({ ended: [ended({ id: randomUUID(), officerNumber: '4471' }, { alerts: [mine] })] });
    expect((await row(mine)).outcome).toBe('Officer safe');
  });

  it('one bad item never stops the others', async () => {
    const good = alarm();
    const out = await sync({ alarms: [{ ...alarm(), raisedAt: 'never' }, null, good], received: [{ alert: 'nothing', officerNumber: '5123' }] });
    expect(out.linked).toEqual([{ alarm: good.id, alert: good.id }]);
    expect(out.failed).toBe(2);
  });

  it('silences the Code 1 for an officer who acknowledged it in Duress Alarm', async () => {
    const mine = await raiseHere();
    await sync({ received: [{ alert: mine, officerNumber: '5123' }] });
    await sync({ received: [{ alert: mine, officerNumber: '5123' }] });
    expect((await db.query('select officer_number from alert_receipts where alert_id = $1', [mine])).rows).toEqual([{ officer_number: '5123' }]);
    expect((await db.query("select count(*)::int n from alert_events where alert_id = $1 and action = 'alarm_received'", [mine])).rows[0]).toEqual({ n: 1 });
  });

  for (const path of ['/api/code1', '/api/safety/code1']) {
    it(`a linked Code 1 is cancelled from a handset only after its unlock (${path})`, async () => {
      const mine = await raiseHere();
      expect((await sync({ alarms: [alarm()] })).linked).toMatchObject([{ alert: mine }]);
      const no = await call('POST', `${path}/${mine}/cancel`, { body: { reason: 'raised in error' } });
      expect(no).toMatchObject({ status: 409, json: { error: 'unlock_required' } });
      expect((await row(mine)).status).toBe('active');
      expect((await call('POST', `${path}/${mine}/cancel`, { body: { reason: 'raised in error', unlocked: true } })).status).toBe(200);
      expect((await row(mine)).status).toBe('cancelled');
    });
  }

  it('a Code 1 that is not linked is cancelled as before', async () => {
    const mine = await raiseHere();
    expect((await call('POST', `/api/code1/${mine}/cancel`, { body: { reason: 'raised in error' } })).json).toEqual({ status: 'cancelled' });
  });

  /** The same requests from a handset whose officer has signed in. */
  const asSignedIn = async (work: () => Promise<void>) => {
    const app = createApp(db, { council: 'com', deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', safety: SAFETY });
    const signedIn = createServer((req, res) => {
      attachPrincipal(req, { userId: randomUUID(), contextId: 'c0', name: 'Officer Test', officerNumber: '4471', role: 'OFFICER' });
      void app(req, res);
    });
    await new Promise<void>((r) => signedIn.listen(0, r));
    const was = base;
    base = `http://127.0.0.1:${(signedIn.address() as AddressInfo).port}`;
    try {
      await work();
    } finally {
      base = was;
      await new Promise((r) => signedIn.close(r));
    }
  };

  it('an SOS pressed in PlateWatch by the signed-in officer joins the one from Duress Alarm', () => asSignedIn(async () => {
    const a = alarm();
    await sync({ alarms: [a] });
    expect(await raiseHere()).toBe(a.id);
    expect((await call('POST', `/api/code1/${a.id}/location`, { body: { lat: 0.001, lng: 0.001 } })).json).toEqual({ status: 'active' });
    expect(await places(a.id)).toEqual([]);
    expect((await call('POST', `/api/code1/${a.id}/cancel`, { body: { reason: 'x' } })).status).toBe(409);
    expect((await call('POST', `/api/code1/${a.id}/cancel`, { body: { reason: 'x', unlocked: true } })).json).toEqual({ status: 'cancelled' });
  }));

  const hit = (plate: string) => ({ id: randomUUID(), plate, hotListId: 'l1', hotListEntryId: 'e1', listName: 'Test list', riskLevel: 'extreme', entry: {}, at: Date.now(), deadline: Date.now() + 60_000, officerNumber: '4471', location: null });
  it('CODE 1 on a hot-list pop-up joins it too: dispatch sees one Code 1, with the plate', async () => {
    const a = alarm();
    await sync({ alarms: [a] });
    const first = hit('TST 001'), second = hit('TST 002');
    await asSignedIn(async () => {
      await call('POST', '/api/alerts/soft-code1', { body: { hit: first, at: Date.now(), location: null } });
      for (const h of [first, second, first]) {
        expect((await call('POST', '/api/code1', { body: { id: randomUUID(), hit: h, cause: 'hot_list_code1', at: Date.now(), location: null } })).json).toEqual({ id: a.id, status: 'raised' });
      }
    });
    expect((await db.query(`select id, hit_id from alerts where officer_number = '4471' and status in ('active', 'radio_requested', 'acknowledged')`)).rows).toEqual([{ id: a.id, hit_id: first.id }]);
    expect((await db.query('select response from hot_hits where id = any($1)', [[first.id, second.id]])).rows).toEqual([{ response: 'code1' }, { response: 'code1' }]);
    expect((await db.query("select status, escalated_to from alerts where hit_id = $1 and kind = 'soft_code1'", [first.id])).rows).toEqual([{ status: 'escalated', escalated_to: a.id }]);
    expect((await db.query("select note from alert_events where alert_id = $1 and action = 'hot_list_code1' order by id", [a.id])).rows).toEqual([{ note: 'TST001' }, { note: 'TST002' }]);
    await sync({ ended: [ended(a, { alerts: [a.id] })] });
    expect((await sync()).open).toEqual([]);
  });

  it('an SOS from PlateWatch that Duress Alarm joined takes a later CODE 1 as well', async () => {
    const mine = await raiseHere();
    const a = alarm();
    expect((await sync({ alarms: [a] })).linked).toEqual([{ alarm: a.id, alert: mine }]);
    await asSignedIn(async () => {
      expect((await call('POST', '/api/code1', { body: { id: randomUUID(), hit: hit('TST 003'), cause: 'hot_list_code1', at: Date.now(), location: null } })).json.id).toBe(mine);
      expect(await raiseHere()).toBe(mine);
    });
    await sync({ ended: [ended(a, { alerts: [mine] })] });
    expect((await sync()).open).toEqual([]);
  });

  it('a request sent again after its alarm ended is still that alarm, not a new one', async () => {
    const a = alarm();
    await sync({ alarms: [a] });
    const sos = { id: randomUUID(), cause: 'officer_duress', at: Date.now() };
    const answered = { id: randomUUID(), hit: hit('TST 005'), cause: 'hot_list_code1', at: Date.now(), location: null };
    await asSignedIn(async () => {
      for (const body of [sos, answered]) expect((await call('POST', '/api/code1', { body })).json.id).toBe(a.id);
      await sync({ ended: [ended(a, { alerts: [a.id] })] });
      const was = await row(a.id);
      for (const body of [sos, answered]) expect((await call('POST', '/api/code1', { body })).json.id).toBe(a.id);
      expect(await row(a.id)).toEqual(was);
      expect((await sync()).open).toEqual([]);
      // A new press is a new alarm.
      expect(await raiseHere()).not.toBe(a.id);
    });
  });

  it('the same holds for an SOS on the other route', async () => {
    const a = alarm();
    await sync({ alarms: [a] });
    const key = randomUUID();
    const press = (k: string) => call('POST', '/api/safety/code1', { body: {}, key: k });
    await asSignedIn(async () => {
      expect(await press(key)).toMatchObject({ status: 200, json: { alert: { id: a.id }, created: false } });
      await sync({ ended: [ended(a, { alerts: [a.id] })] });
      expect(await press(key)).toMatchObject({ status: 200, json: { alert: { id: a.id }, created: false } });
      expect(await press(randomUUID())).toMatchObject({ status: 201, json: { created: true } });
    });
  });

  it('a late retry finds its own ended alarm, not the officer\'s newer one', async () => {
    const press = (k: string) => call('POST', '/api/safety/code1', { body: {}, key: k });
    const sos = { id: randomUUID(), cause: 'officer_duress', at: Date.now() };
    const key = randomUUID();
    await asSignedIn(async () => {
      const close = (id: string) => call('POST', `/api/code1/${id}/cancel`, { body: { reason: 'x', unlocked: true } });
      expect((await call('POST', '/api/code1', { body: sos })).json.id).toBe(sos.id);
      await close(sos.id);
      expect((await press(key)).json.alert.id).toBe(key);
      await close(key);
      const newer = alarm();
      await sync({ alarms: [newer] });
      expect((await call('POST', '/api/code1', { body: sos })).json.id).toBe(sos.id);
      expect((await press(key)).json.alert.id).toBe(key);
      expect((await sync()).open.map((x: { id: string }) => x.id)).toEqual([newer.id]);
    });
  });

  it.each(['/api/code1', '/api/safety/code1'])('a phone that never got the answer cancels the joined alarm by its own request ID (%s)', async (route) => {
    const a = alarm();
    await sync({ alarms: [a] });
    const sent = randomUUID();
    await asSignedIn(async () => {
      await call('POST', route, { body: { id: sent, cause: 'officer_duress', at: Date.now() }, key: sent });
      const at = (what: string, body: object) => call('POST', `${route}/${sent}/${what}`, { body, key: randomUUID() });
      expect((await at('location', { lat: 0.001, lng: 0.001, location: { latitude: 0.001, longitude: 0.001 } })).status).toBe(200);
      expect(await places(a.id)).toEqual([]);
      expect((await at('cancel', { reason: 'x' })).status).toBe(409);
      expect((await at('cancel', { reason: 'x', unlocked: true })).status).toBe(200);
    });
    expect((await row(a.id)).status).toBe('cancelled');
    expect((await sync()).open).toEqual([]);
  });

  it('a delayed message from before the end raises nothing', async () => {
    const a = alarm();
    await sync({ ended: [ended(a)] });
    expect(await sync({ alarms: [a] })).toMatchObject({ linked: [], open: [], failed: 0 });
    const next = alarm();
    expect((await sync({ alarms: [next] })).open).toMatchObject([{ id: next.id }]);
  });

  it('the answer route waits for the officer before it holds the hit, as the CODE 1 route does', async () => {
    const h = hit('TST 004');
    await asSignedIn(async () => {
      await call('POST', '/api/alerts/soft-code1', { body: { hit: h, at: Date.now(), location: null } });
      let answer!: ReturnType<typeof call>;
      await tx(db, async (q) => {
        await lockOfficerCode1(q, '4471');
        answer = call('POST', `/api/safety/hot-list-hits/${h.id}/response`, { body: { response: 'code1' } });
        await expect.poll(async () => (await db.query("select 1 from pg_locks where locktype = 'advisory' and not granted")).rowCount).toBe(1);
        expect((await q.query('select 1 from hot_hits where id = $1 for no key update skip locked', [h.id])).rowCount).toBe(1);
      });
      expect(await answer).toMatchObject({ status: 200, json: { response: 'code1', recorded: true } });
    });
  });

  it('a handset with only a typed officer number cannot cancel or move an alarm from Duress Alarm', async () => {
    const a = alarm();
    await sync({ alarms: [a] });
    expect((await call('POST', `/api/code1/${a.id}/cancel`, { body: { reason: 'x', unlocked: true } })).status).toBe(403);
    expect((await call('POST', `/api/code1/${a.id}/location`, { body: { lat: 0.001, lng: 0.001 } })).status).toBe(404);
    expect(await places(a.id)).toEqual([]);
  });
});
