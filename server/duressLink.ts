/**
 * The Duress Alarm link (owner 1/1/2027): a client licensed for both has one Code 1 in both apps.
 * The Duress Alarm server does all the talking. Every 2 seconds, and at once when something changes,
 * it sends the whole state of its active alarms and of those that ended, and reads what is open here.
 * Sending it again changes nothing, so a lost answer or a restart on either side loses nothing.
 *
 *   POST /api/duress-link/<council>/<branch>    Authorization: Bearer <the branch's link key>
 *
 * A soft Code 1 never crosses. An officer's Code 1 already open here is joined, not doubled. Only the
 * newest position is kept, while the Code 1 is open (migration 035 deletes it when it closes).
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createPool, tx, type Db, type Tx } from './db';
import { HttpError, need, num, readBody, send, str } from './http';
import { event, LINK_DEVICE, lockOfficerCode1, loc, OPEN, raiseAlert, type SafetyConfig } from './safety';
import { CONTROL_SCHEMA, listContexts, openContext, openControl, schemaHasObjects } from './tenancy';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** More than a branch could ever have at once. */
const MOST = 500;
const sha256 = (s: string) => createHash('sha256').update(s).digest();

type Item = Record<string, unknown>;
const list = (v: unknown): Item[] => (Array.isArray(v) ? v.slice(0, MOST).map((x) => (x ?? {}) as Item) : []);
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.slice(0, 50).map((x) => str(x, 64)).filter(Boolean) : []);

/** Turns the link of a branch on with the SHA-256 of its key, or off with null. */
export async function setLinkKey(db: Pick<Db, 'query'>, keySha256: string | null): Promise<void> {
  if (!keySha256) await db.query('delete from duress_link');
  else await db.query('insert into duress_link (key_sha256) values ($1) on conflict (id) do update set key_sha256 = excluded.key_sha256, set_at = now()', [keySha256]);
}

async function checkKey(db: Db, req: IncomingMessage): Promise<void> {
  const key = /^Bearer (\S{20,200})$/.exec(req.headers.authorization ?? '')?.[1];
  const row = key ? (await db.query<{ key_sha256: string }>('select key_sha256 from duress_link')).rows[0] : undefined;
  if (!key || !row || !timingSafeEqual(sha256(key), Buffer.from(row.key_sha256, 'hex'))) throw new HttpError(401, 'link_key', 'This link key is not accepted.');
}

interface Alarm { id: string; officer: string; alerts: string[] }
function alarmOf(a: Item): Alarm {
  const id = str(a.id, 64);
  if (!UUID.test(id)) throw new HttpError(422, 'invalid', 'id must be a UUID.');
  return { id, officer: need(str(a.officerNumber, 12).trim(), 'officerNumber'), alerts: ids(a.alerts) };
}

/** The Code 1 an alarm is already known as here, if its first answer was lost. */
const knownAs = async (q: Tx, a: Alarm): Promise<string | undefined> =>
  (await q.query<{ id: string }>("select id from alerts where kind = 'code1' and officer_number = $2 and data->>'duressAlarm' = $1 limit 1", [a.id, a.officer])).rows[0]?.id;

/** An active alarm: its Code 1 here is found, joined or raised, and shows the officer's newest position. */
async function take(q: Tx, cfg: SafetyConfig, sent: Item): Promise<{ alarm: string; alert: string }[]> {
  const a = alarmOf(sent);
  let alerts = a.alerts;
  const added: { alarm: string; alert: string }[] = [];
  if (!alerts.length) {
    await lockOfficerCode1(q, a.officer);
    if ((await q.query('select 1 from duress_ended where alarm_id = $1', [a.id])).rowCount) return added;
    const id = await knownAs(q, a)
      ?? (await q.query<{ id: string }>(`select a.id from alerts a where a.kind = 'code1' and a.officer_number = $1 and ${OPEN} order by a.raised_at limit 1`, [a.officer])).rows[0]?.id
      ?? (await raiseAlert(q, cfg, { id: a.id, kind: 'code1', cause: 'duress_alarm', raisedBy: 'officer', officerNumber: a.officer, keyId: LINK_DEVICE, at: need(num(sent.raisedAt), 'raisedAt'), location: null, now: Date.now() })).id;
    alerts = [id];
    added.push({ alarm: a.id, alert: id });
  }
  const marked = await q.query<{ id: string }>(
    `update alerts set data = data || jsonb_build_object('duressAlarm', $2::text), officer_name = coalesce(officer_name, $3), version = version + 1, updated_at = now(), change_no = nextval('change_seq')
      where id = any($1) and kind = 'code1' and officer_number = $4 and data->>'duressAlarm' is distinct from $2 returning id`,
    [alerts, a.id, str(sent.officerName, 120).trim() || null, a.officer],
  );
  for (const m of marked.rows) await event(q, m.id, 'Duress Alarm', 'system', 'duress_alarm_linked');
  const at = num((sent.position as Item | null)?.at);
  const p = loc(sent.position);
  if (!p || at === null) return added;
  // Locked, so a position can never follow the close that deletes it.
  const mine = await q.query<{ id: string }>(`select a.id from alerts a where a.id = any($1) and a.officer_number = $3 and a.device_key_id = $2 and ${OPEN} for update`, [alerts, LINK_DEVICE, a.officer]);
  for (const { id } of mine.rows) {
    if ((await q.query('select 1 from alert_locations where alert_id = $1 and at >= $2', [id, new Date(at)])).rowCount) continue;
    await q.query('delete from alert_locations where alert_id = $1', [id]);
    await q.query('insert into alert_locations (alert_id, at, lat, lng, accuracy_m) values ($1,$2,$3,$4,$5)', [id, new Date(at), p.lat, p.lng, p.accuracyM ?? null]);
    await q.query("update alerts set version = version + 1, updated_at = now(), change_no = nextval('change_seq') where id = $1", [id]);
  }
  return added;
}

/** An alarm that ended in Duress Alarm ends here too. One that never arrived here is not raised. */
async function end(q: Tx, sent: Item): Promise<void> {
  const a = alarmOf(sent);
  const status = sent.status === 'cancelled' ? 'cancelled' : 'cleared';
  const by = `${str(sent.by, 120).trim() || 'An administrator'} (Duress Alarm)`;
  const outcome = str(sent.outcome, 500).trim() || 'Ended in Duress Alarm';
  await lockOfficerCode1(q, a.officer);
  const known = await knownAs(q, a);
  if (!known && !a.alerts.length) {
    await q.query("delete from duress_ended where ended_at < now() - interval '1 day'");
    await q.query('insert into duress_ended (alarm_id) values ($1) on conflict do nothing', [a.id]);
  }
  const closed = await q.query<{ id: string }>(
    `update alerts a set version = version + 1, status = $3, outcome = $4, closed_by = $5, closed_at = now(), updated_at = now(), change_no = nextval('change_seq')
      where a.id = any($1) and a.kind = 'code1' and a.officer_number = $2 and ${OPEN} returning a.id`,
    [known ? [...a.alerts, known] : a.alerts, a.officer, status, outcome, by],
  );
  for (const c of closed.rows) await event(q, c.id, by, 'system', `code1_${status}`, outcome);
}

/** The officer acknowledged it in Duress Alarm: their PlateWatch handset goes quiet too. */
async function receive(q: Tx, sent: Item): Promise<void> {
  await q.query(
    `with r as (insert into alert_receipts (alert_id, officer_number) select id, $2 from alerts where id = $1 and kind = 'code1' on conflict do nothing returning alert_id)
     insert into alert_events (alert_id, actor, role, action) select alert_id, $2, 'officer', 'alarm_received' from r`,
    [str(sent.alert, 64), need(str(sent.officerNumber, 12).trim(), 'officerNumber')],
  );
}

async function sync(db: Db, cfg: SafetyConfig, b: Item) {
  let failed = 0;
  // Each on its own, so that one bad item never holds up another officer's alarm.
  const each = async <T>(items: Item[], work: (q: Tx, item: Item) => Promise<T>): Promise<T[]> => {
    const out: T[] = [];
    for (const item of items) {
      try {
        out.push(await tx(db, (q) => work(q, item)));
      } catch (e) {
        failed++;
        console.error('[duress-link] error', e instanceof HttpError ? e.message : e);
      }
    }
    return out;
  };
  const alarms = list(b.alarms);
  // What ended goes first: an officer's next alarm must not join the one they just ended.
  await each(list(b.ended), end);
  const linked = (await each(alarms, (q, a) => take(q, cfg, a))).flat();
  await each(list(b.received), receive);
  const open = await db.query<{ id: string; officer_number: string; officer_name: string | null; raised_at: Date; alarm: string | null }>(
    `select a.id, a.officer_number, a.officer_name, a.raised_at, a.data->>'duressAlarm' as alarm from alerts a where a.kind = 'code1' and ${OPEN} order by a.raised_at, a.id`);
  const closed = await db.query<{ id: string; status: string; outcome: string | null; closed_by: string | null }>(
    `select a.id, a.status, a.outcome, a.closed_by from alerts a where a.id = any($1) and a.kind = 'code1' and not ${OPEN}`,
    [[...alarms.flatMap((a) => ids(a.alerts)), ...linked.map((l) => l.alert)]]);
  return {
    linked, failed,
    open: open.rows.map((a) => ({ id: a.id, officerNumber: a.officer_number, officerName: a.officer_name, raisedAt: a.raised_at.getTime(), alarm: a.alarm })),
    closed: closed.rows.map((a) => ({ id: a.id, status: a.status, outcome: a.outcome, closedBy: a.closed_by })),
  };
}

export function duressLink(db: Db, cfg: SafetyConfig): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    try {
      await checkKey(db, req);
      let body: unknown;
      try {
        body = JSON.parse((await readBody(req, 1024 * 1024)).toString('utf8'));
      } catch (e) {
        if (e instanceof HttpError) throw e;
        throw new HttpError(400, 'invalid', 'The body is not JSON.');
      }
      send(res, 200, await sync(db, cfg, (body ?? {}) as Item));
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      send(res, e.status, { error: e.code, message: e.message });
    }
  };
}

/**
 * `node dist-server/server.mjs duress-link --council com --branch parking --key-sha256 <hex> | --off`
 * Run by CivicMAPS. The Duress Alarm server makes the key and shows only this SHA-256, so the key
 * itself never passes through anyone's hands. With neither option it says whether the link is on.
 * Before the data move (D26) no branch is registered: the server's own council and branch are then the
 * data in `source`, as server/main.ts serves it. Exit 0 done, 1 refused, 2 usage.
 */
export async function duressLinkCli(argv: readonly string[], env: NodeJS.ProcessEnv, log: (s: string) => void = console.log, source = 'public'): Promise<number> {
  const opt = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1]?.trim() : undefined;
  };
  const council = opt('--council')?.toLowerCase();
  const branch = opt('--branch')?.toLowerCase();
  const key = opt('--key-sha256')?.toLowerCase();
  const off = argv.includes('--off');
  if (!council || !branch || (argv.includes('--key-sha256') && (off || !/^[0-9a-f]{64}$/.test(key ?? '')))) {
    console.error('Usage: duress-link --council <code> --branch <key> [--key-sha256 <64 hex digits> | --off]');
    return 2;
  }
  const conn = { url: env.DATABASE_URL?.trim() || undefined, ca: env.PLATEWATCH_DB_CA_FILE ? readFileSync(env.PLATEWATCH_DB_CA_FILE, 'utf8') : undefined };
  const ctl = await openControl(conn, env.PLATEWATCH_CONTROL_SCHEMA?.trim() || CONTROL_SCHEMA);
  try {
    const contexts = await listContexts(ctl);
    const context = contexts.find((c) => c.councilCode === council && c.branchKey === branch);
    const unmoved = !contexts.length && council === (env.PLATEWATCH_COUNCIL ?? 'com').trim() && branch === (env.PLATEWATCH_DEFAULT_BRANCH ?? 'parking')
      && await schemaHasObjects(ctl, source);
    if (!context && !unmoved) {
      console.error(`[duress-link] No context for ${council}/${branch}.`);
      return 1;
    }
    const db = context ? (await openContext(conn, context.schema, { max: 1 })).db : createPool(conn.url, { ca: conn.ca, searchPath: source, max: 1 });
    try {
      if (key || off) await setLinkKey(db, key ?? null);
      const on = (await db.query<{ set_at: Date }>('select set_at from duress_link')).rows[0];
      log(JSON.stringify({ context: `${council}/${branch}`, duressLink: on ? 'on' : 'off', keySetAt: on?.set_at ?? null }));
    } finally {
      await db.end();
    }
    return 0;
  } catch (e) {
    console.error(`[duress-link] ${(e as Error).message}`);
    return 1;
  } finally {
    await ctl.end();
  }
}
