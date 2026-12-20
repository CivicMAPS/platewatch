/**
 * WS4 S1a: tenancy (docs/plans/WS4-S1-plan.md §2–3; D19, D20, D26, D34).
 *
 * A shared control schema (`platewatch_control`) lists councils, branches and contexts. Each context
 * (one council branch) keeps its data in its own schema, `platewatch_<context id without hyphens>`,
 * reached through its own pool whose search_path is fixed to that schema: the same shape the
 * CivicMAPS host gives PlateWatch (apps/platewatch/server/host.ts), so standalone and hosted run the
 * same code against the same tables.
 */
import controlC001 from './migrations/control/C001_tenancy.sql?raw';
import controlC002 from './migrations/control/C002_identity.sql?raw';
import controlC003 from './migrations/control/C003_handset_sign_in.sql?raw';
import controlC004 from './migrations/control/C004_governance.sql?raw';
import { createPool, migrate, type Db, type Migration } from './db';

export const CONTROL_SCHEMA = 'platewatch_control';
export const CONTROL_MIGRATIONS: Migration[] = [{ id: 'C001_tenancy', sql: controlC001 }, { id: 'C002_identity', sql: controlC002 }, { id: 'C003_handset_sign_in', sql: controlC003 }, { id: 'C004_governance', sql: controlC004 }];
/** Advisory lock held while the first context is created or the data moves (migrations use 727101). */
export const TENANCY_LOCK = 727103;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The schema of a context: platewatch_<id without hyphens>. */
export function schemaFor(contextId: string): string {
  const id = contextId.toLowerCase();
  if (!UUID.test(id)) throw new Error('Invalid context id.');
  return `platewatch_${id.replace(/-/g, '')}`;
}

/** A schema name quoted for SQL; only plain lower-case names are accepted. */
export function ident(name: string): string {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(name)) throw new Error(`Invalid schema name: ${name}`);
  return `"${name}"`;
}

export interface Connection { url?: string; ca?: string }

export interface ContextRow {
  id: string;
  schema: string;
  councilId: string;
  councilCode: string;
  councilName: string;
  timeZone: string;
  branchKey: string;
  branchName: string;
  legacy: boolean;
}

/** `create schema if not exists`, tolerating another task creating it at the same moment. */
export async function ensureSchema(db: Pick<Db, 'query'>, schema: string): Promise<void> {
  try {
    await db.query(`create schema if not exists ${ident(schema)}`);
  } catch (e) {
    if (!['42P06', '23505'].includes((e as { code?: string }).code ?? '')) throw e;
  }
}

/** Open the control schema (created and migrated if needed). The pool's search_path is fixed there. */
export async function openControl(conn: Connection, controlSchema = CONTROL_SCHEMA): Promise<Db> {
  const admin = createPool(conn.url, { ca: conn.ca, max: 1 });
  try {
    await ensureSchema(admin, controlSchema);
  } finally {
    await admin.end();
  }
  const ctl = createPool(conn.url, { ca: conn.ca, searchPath: controlSchema, max: 2 });
  await migrate(ctl, CONTROL_MIGRATIONS);
  return ctl;
}

/** Active contexts, the legacy one first. */
export async function listContexts(ctl: Pick<Db, 'query'>): Promise<ContextRow[]> {
  const rows = await ctl.query<ContextRow>(
    `select x.id, x.schema_name as "schema", c.id as "councilId", c.code as "councilCode", c.name as "councilName",
            c.time_zone as "timeZone", b.key as "branchKey", b.name as "branchName", x.legacy
       from contexts x join councils c on c.id = x.council_id join branches b on b.id = x.branch_id
      where x.status = 'active'
      order by x.legacy desc, c.code, b.key`,
  );
  return rows.rows;
}

/** Whether a schema holds any table, view, sequence or function (PlateWatch data not yet moved). */
export async function schemaHasObjects(db: Pick<Db, 'query'>, schema: string): Promise<boolean> {
  const r = await db.query<{ n: number }>(
    `select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = $1 and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f'))
          + (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = $1) as n`,
    [schema],
  );
  return Number(r.rows[0]!.n) > 0;
}

export interface NewContext {
  council: { code: string; name: string; timeZone: string };
  branch: { key: string; name: string };
  legacy?: boolean;
  contextId?: string;
}

/**
 * Register a context in the control tables (council and branch created when missing), inside the
 * caller's transaction on a connection that names the control schema. Returns what it created, so
 * a rollback can undo exactly that.
 */
export async function insertContext(
  q: Pick<Db, 'query'>, controlSchema: string, n: NewContext & { contextId: string; moveRecord?: unknown },
): Promise<{ contextId: string; schema: string; createdCouncil: boolean; createdBranch: boolean }> {
  const cs = ident(controlSchema);
  const council = await q.query<{ id: string; created: boolean }>(
    `with ins as (insert into ${cs}.councils (code, name, time_zone) values ($1, $2, $3) on conflict (code) do nothing returning id)
     select id, true as created from ins union all select id, false from ${cs}.councils where code = $1 limit 1`,
    [n.council.code, n.council.name, n.council.timeZone],
  );
  const councilId = council.rows[0]!.id;
  const branch = await q.query<{ id: string; created: boolean }>(
    `with ins as (insert into ${cs}.branches (council_id, key, name) values ($1, $2, $3) on conflict (council_id, key) do nothing returning id)
     select id, true as created from ins union all select id, false from ${cs}.branches where council_id = $1 and key = $2 limit 1`,
    [councilId, n.branch.key, n.branch.name],
  );
  const schema = schemaFor(n.contextId);
  await q.query(
    `insert into ${cs}.contexts (id, council_id, branch_id, schema_name, legacy, move_record) values ($1, $2, $3, $4, $5, $6)`,
    [n.contextId, councilId, branch.rows[0]!.id, schema, n.legacy ?? false, n.moveRecord === undefined ? null : JSON.stringify(n.moveRecord)],
  );
  return { contextId: n.contextId, schema, createdCouncil: council.rows[0]!.created, createdBranch: branch.rows[0]!.created };
}

export type Tenancy =
  | { mode: 'contexts'; contexts: ContextRow[] }
  /** PlateWatch data still in the source schema (before the D26 move): serve it there, as before S1a. */
  | { mode: 'unmoved'; source: string };

/**
 * Decide what the server serves. With contexts registered: those. With none and the source schema
 * empty (a new database: development, tests): create the first council, its branch and the legacy
 * context, so a fresh standalone server needs no setup. With none and data in the source schema:
 * the move has not run yet; keep serving it in place until it does (deploy first, move later in a
 * quiet window: D26).
 */
export async function resolveTenancy(
  ctl: Db, bootstrap: NewContext, opts: { source?: string; controlSchema?: string; newId: () => string },
): Promise<Tenancy> {
  const source = opts.source ?? 'public';
  const existing = await listContexts(ctl);
  if (existing.length) return { mode: 'contexts', contexts: existing };
  if (await schemaHasObjects(ctl, source)) return { mode: 'unmoved', source };
  const c = await ctl.connect();
  try {
    await c.query('begin');
    await c.query('select pg_advisory_xact_lock($1)', [TENANCY_LOCK]);
    if (!(await listContexts(c)).length) {
      await insertContext(c, opts.controlSchema ?? CONTROL_SCHEMA, { ...bootstrap, legacy: bootstrap.legacy ?? true, contextId: opts.newId() });
    }
    await c.query('commit');
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
  return { mode: 'contexts', contexts: await listContexts(ctl) };
}

/** A context's pool: schema created if missing, search_path fixed to it, migrations applied. */
export async function openContext(conn: Connection, schema: string, opts: { max?: number } = {}): Promise<{ db: Db; applied: string[] }> {
  const admin = createPool(conn.url, { ca: conn.ca, max: 1 });
  try {
    await ensureSchema(admin, schema);
  } finally {
    await admin.end();
  }
  const db = createPool(conn.url, { ca: conn.ca, searchPath: schema, max: opts.max });
  return { db, applied: await migrate(db) };
}
