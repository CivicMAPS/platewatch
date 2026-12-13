/**
 * WS4 S1a: move the live data into its context's schema, and back (D26; WS4-S1-plan.md §7).
 *
 * Everything PlateWatch owns in the source schema (tables with their indexes, constraints, owned
 * sequences and triggers; views; functions; types) moves with `ALTER … SET SCHEMA` in one
 * transaction: rows are not copied, so nothing can be lost in transit, and any failure leaves the
 * database as it was. Row counts and checksums are taken before and after, inside the same
 * transaction, and any difference aborts it. The move is recorded on the context
 * (`contexts.move_record`) so the rollback reverses exactly what was moved.
 *
 * Reports hold names, counts and checksums only: never row data.
 */
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { CONTROL_SCHEMA, TENANCY_LOCK, ident, insertContext, schemaFor, type NewContext } from './tenancy';

type Q = Pick<pg.PoolClient, 'query'>;

export interface MoveObject {
  /** The ALTER statement's object type: TABLE, VIEW, MATERIALIZED VIEW, SEQUENCE, FOREIGN TABLE, FUNCTION, PROCEDURE, AGGREGATE, TYPE, DOMAIN. */
  kind: string;
  name: string;
  /** Identity arguments for functions, e.g. "integer, text". */
  args?: string;
}

export interface Checks {
  tables: Record<string, { rows: number; md5: string }>;
  sequences: Record<string, { lastValue: string; isCalled: boolean }>;
}

export interface MoveRecord {
  at: string;
  source: string;
  target: string;
  objects: MoveObject[];
  checks: Checks;
  createdCouncil: boolean;
  createdBranch: boolean;
}

const REL_KIND: Record<string, string> = { r: 'TABLE', p: 'TABLE', v: 'VIEW', m: 'MATERIALIZED VIEW', S: 'SEQUENCE', f: 'FOREIGN TABLE' };
const PROC_KIND: Record<string, string> = { f: 'FUNCTION', w: 'FUNCTION', p: 'PROCEDURE', a: 'AGGREGATE' };

/**
 * The objects to move. Indexes, constraints, triggers, owned sequences, a table's row type and
 * array types travel with their owner and are not listed; extension members are left alone.
 */
export async function inventory(q: Q, schema: string): Promise<MoveObject[]> {
  const rels = await q.query<{ name: string; kind: string }>(
    `select c.relname as name, c.relkind as kind from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1 and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
        and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype in ('e', 'a', 'i'))
      order by c.relkind, c.relname`,
    [schema],
  );
  const procs = await q.query<{ name: string; kind: string; args: string }>(
    `select p.proname as name, p.prokind as kind, pg_get_function_identity_arguments(p.oid) as args
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = $1 and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
      order by p.proname, 3`,
    [schema],
  );
  const types = await q.query<{ name: string; kind: string }>(
    `select t.typname as name, t.typtype as kind from pg_type t join pg_namespace n on n.oid = t.typnamespace
      where n.nspname = $1
        and (t.typtype in ('e', 'd', 'r') or (t.typtype = 'c' and (select relkind from pg_class where oid = t.typrelid) = 'c'))
        and not exists (select 1 from pg_depend d where d.classid = 'pg_type'::regclass and d.objid = t.oid and d.deptype in ('e', 'i'))
      order by t.typname`,
    [schema],
  );
  return [
    ...types.rows.map((t) => ({ kind: t.kind === 'd' ? 'DOMAIN' : 'TYPE', name: t.name })),
    ...rels.rows.map((r) => ({ kind: REL_KIND[r.kind]!, name: r.name })),
    ...procs.rows.map((p) => ({ kind: PROC_KIND[p.kind]!, name: p.name, args: p.args })),
  ];
}

/** Kinds of object this script does not move; any in the source stops it before it starts. */
async function unsupported(q: Q, schema: string): Promise<string[]> {
  const r = await q.query<{ kind: string; n: string }>(
    `select 'operator' as kind, count(*) as n from pg_operator o join pg_namespace s on s.oid = o.oprnamespace where s.nspname = $1
     union all select 'collation', count(*) from pg_collation c join pg_namespace s on s.oid = c.collnamespace where s.nspname = $1
     union all select 'text search configuration', count(*) from pg_ts_config c join pg_namespace s on s.oid = c.cfgnamespace where s.nspname = $1
     union all select 'conversion', count(*) from pg_conversion c join pg_namespace s on s.oid = c.connamespace where s.nspname = $1
     union all select 'statistics object', count(*) from pg_statistic_ext c join pg_namespace s on s.oid = c.stxnamespace where s.nspname = $1`,
    [schema],
  );
  return r.rows.filter((x) => Number(x.n) > 0).map((x) => x.kind);
}

/** Fixed output settings, so a checksum taken in one session matches one taken in another. */
async function stableOutput(q: Q): Promise<void> {
  await q.query(`set local timezone to 'UTC'; set local datestyle to 'ISO, YMD'; set local intervalstyle to 'postgres';
                 set local extra_float_digits to 3; set local bytea_output to 'hex'`);
}

/** Row count and an order-independent checksum of every table, and every sequence's position. */
export async function checks(q: Q, schema: string): Promise<Checks> {
  const s = ident(schema);
  const out: Checks = { tables: {}, sequences: {} };
  const rels = await q.query<{ name: string; kind: string }>(
    `select c.relname as name, c.relkind as kind from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1 and c.relkind in ('r', 'p', 'S') order by c.relname`,
    [schema],
  );
  for (const r of rels.rows) {
    const t = `${s}.${ident(r.name)}`;
    if (r.kind === 'S') {
      const v = await q.query<{ last_value: string; is_called: boolean }>(`select last_value::text, is_called from ${t}`);
      out.sequences[r.name] = { lastValue: v.rows[0]!.last_value, isCalled: v.rows[0]!.is_called };
    } else {
      const v = await q.query<{ rows: string; md5: string }>(
        `select count(*)::text as rows, md5(coalesce(string_agg(h, '' order by h), '')) as md5 from (select md5(x::text) as h from ${t} x) y`,
      );
      out.tables[r.name] = { rows: Number(v.rows[0]!.rows), md5: v.rows[0]!.md5 };
    }
  }
  return out;
}

/** Differences between two sets of checks; empty when they match. */
export function compareChecks(before: Checks, after: Checks): string[] {
  const diffs: string[] = [];
  const cmp = (kind: string, a: Record<string, unknown>, b: Record<string, unknown>) => {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) diffs.push(`${kind} ${k}: ${JSON.stringify(a[k] ?? null)} → ${JSON.stringify(b[k] ?? null)}`);
    }
  };
  cmp('table', before.tables, after.tables);
  cmp('sequence', before.sequences, after.sequences);
  return diffs;
}

const objectSql = (o: MoveObject, schema: string) =>
  `${ident(schema)}.${ident(o.name)}${o.args !== undefined ? `(${o.args})` : ''}`;

async function moveAll(q: Q, objects: readonly MoveObject[], from: string, to: string): Promise<void> {
  for (const o of objects) await q.query(`alter ${o.kind} ${objectSql(o, from)} set schema ${ident(to)}`);
}

async function lockTables(q: Q, schema: string, objects: readonly MoveObject[]): Promise<void> {
  const tables = objects.filter((o) => o.kind === 'TABLE').map((o) => objectSql(o, schema));
  if (tables.length) await q.query(`lock table ${tables.join(', ')} in access exclusive mode`);
}

export interface MoveOptions extends NewContext {
  source?: string;
  controlSchema?: string;
}

export interface MoveReport {
  mode: 'dry-run' | 'apply' | 'rollback';
  source: string;
  target: string;
  contextId: string;
  objects: MoveObject[];
  checks: Checks;
  statements: string[];
  /** Apply only: whether CREATE on the source schema was revoked from PUBLIC. */
  revokedCreate?: boolean;
}

/** One transaction on one connection; rolled back on any error, or always for a dry run. */
async function inTx<T>(client: pg.PoolClient, readOnly: boolean, fn: () => Promise<T>, commit: boolean): Promise<T> {
  await client.query(readOnly ? 'begin isolation level repeatable read read only' : 'begin');
  try {
    await client.query(`set local lock_timeout to '15s'`);
    await stableOutput(client);
    const out = await fn();
    await client.query(commit ? 'commit' : 'rollback');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    throw e;
  }
}

/**
 * Move the source schema's objects into a new context's schema and register the context.
 * `apply: false` is the dry run: it inventories and checks, reports what it would do, changes nothing.
 */
export async function moveData(client: pg.PoolClient, o: MoveOptions, apply: boolean): Promise<MoveReport> {
  const source = o.source ?? 'public';
  const cs = o.controlSchema ?? CONTROL_SCHEMA;
  const contextId = (o.contextId ?? randomUUID()).toLowerCase();
  const target = schemaFor(contextId);
  let revoked = false;
  return inTx(client, !apply, async () => {
    if (apply) await client.query('select pg_advisory_xact_lock($1)', [TENANCY_LOCK]);
    const other = await unsupported(client, source);
    if (other.length) throw new Error(`The source schema holds objects this script does not move: ${other.join(', ')}.`);
    const objects = await inventory(client, source);
    if (!objects.length) throw new Error(`Nothing to move: ${source} holds no PlateWatch objects.`);
    if (!objects.some((x) => x.kind === 'TABLE' && x.name === 'schema_migrations')) throw new Error(`${source} does not hold a PlateWatch database (no schema_migrations).`);
    const legacy = await client.query(`select 1 from ${ident(cs)}.contexts where legacy`);
    if ((o.legacy ?? true) && legacy.rowCount) throw new Error('A legacy context already exists; the data has been moved before.');
    if (apply) await lockTables(client, source, objects);
    const before = await checks(client, source);
    const statements = [`create schema ${ident(target)}`, ...objects.map((x) => `alter ${x.kind} ${objectSql(x, source)} set schema ${ident(target)}`)];
    if (apply) {
      await client.query(statements[0]!);
      await moveAll(client, objects, source, target);
      const left = await inventory(client, source);
      if (left.length) throw new Error(`Objects left in ${source}: ${left.map((x) => x.name).join(', ')}.`);
      const diffs = compareChecks(before, await checks(client, target));
      if (diffs.length) throw new Error(`Checks differ after the move:\n${diffs.join('\n')}`);
      const record: Omit<MoveRecord, 'createdCouncil' | 'createdBranch'> = { at: new Date().toISOString(), source, target, objects, checks: before };
      const made = await insertContext(client, cs, { ...o, legacy: o.legacy ?? true, contextId, moveRecord: record });
      await client.query(`update ${ident(cs)}.contexts set move_record = move_record || $2::jsonb where id = $1`, [
        contextId, JSON.stringify({ createdCouncil: made.createdCouncil, createdBranch: made.createdBranch }),
      ]);
      // Nothing may be created in the old schema again; every pool names its own (D26 (4)). PG15+
      // already denies it to PUBLIC; a role that does not own the schema cannot revoke, and that
      // alone must not undo the move, so it is reported rather than fatal.
      await client.query('savepoint revoke_create');
      try {
        await client.query(`revoke create on schema ${ident(source)} from public`);
        revoked = true;
      } catch {
        await client.query('rollback to savepoint revoke_create');
      }
    }
    return { mode: apply ? 'apply' : 'dry-run', source, target, contextId, objects, checks: before, statements, ...(apply ? { revokedCreate: revoked } : {}) };
  }, apply);
}

/** Reverse a recorded move: the objects go back, the context (and what the move created) is removed. */
export async function rollbackMove(client: pg.PoolClient, o: { contextId?: string; controlSchema?: string }): Promise<MoveReport> {
  const cs = ident(o.controlSchema ?? CONTROL_SCHEMA);
  return inTx(client, false, async () => {
    await client.query('select pg_advisory_xact_lock($1)', [TENANCY_LOCK]);
    const row = await client.query<{ id: string; branch_id: string; council_id: string; move_record: MoveRecord | null }>(
      o.contextId
        ? `select id, branch_id, council_id, move_record from ${cs}.contexts where id = $1`
        : `select id, branch_id, council_id, move_record from ${cs}.contexts where legacy and move_record is not null`,
      o.contextId ? [o.contextId] : [],
    );
    const ctx = row.rows[0];
    if (!ctx) throw new Error('No moved context to roll back.');
    const rec = ctx.move_record;
    if (!rec?.objects?.length) throw new Error('That context was not created by a move.');
    if ((await inventory(client, rec.source)).length) throw new Error(`${rec.source} is not empty; nothing was moved back.`);
    const now = await inventory(client, rec.target);
    const extra = now.filter((x) => !rec.objects.some((m) => m.kind === x.kind && m.name === x.name && m.args === x.args));
    if (extra.length) throw new Error(`Objects created after the move would be left behind: ${extra.map((x) => x.name).join(', ')}. Roll back by hand.`);
    await lockTables(client, rec.target, rec.objects);
    const before = await checks(client, rec.target);
    const statements = rec.objects.map((x) => `alter ${x.kind} ${objectSql(x, rec.target)} set schema ${ident(rec.source)}`);
    await moveAll(client, rec.objects, rec.target, rec.source);
    const diffs = compareChecks(before, await checks(client, rec.source));
    if (diffs.length) throw new Error(`Checks differ after the rollback:\n${diffs.join('\n')}`);
    await client.query(`delete from ${cs}.contexts where id = $1`, [ctx.id]);
    if (rec.createdBranch) await client.query(`delete from ${cs}.branches where id = $1`, [ctx.branch_id]);
    if (rec.createdCouncil) await client.query(`delete from ${cs}.councils where id = $1`, [ctx.council_id]);
    await client.query(`drop schema ${ident(rec.target)}`); // restrict: fails if anything is left
    return { mode: 'rollback', source: rec.target, target: rec.source, contextId: ctx.id, objects: rec.objects, checks: before, statements };
  }, true);
}
