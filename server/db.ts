import pg from 'pg';
import migration001 from './migrations/001_init.sql?raw';
import migration002 from './migrations/002_safety.sql?raw';
import migration003 from './migrations/003_rejected.sql?raw';
import migration004 from './migrations/004_hit_responder.sql?raw';
import migration005Place from './migrations/005_paid_session_place.sql?raw';
import migration005 from './migrations/005_portable_boundaries.sql?raw';
import migration006 from './migrations/006_patrol_area.sql?raw';
import migration007 from './migrations/007_restriction_reports.sql?raw';
import migration008 from './migrations/008_plate_tags.sql?raw';
import migration009 from './migrations/009_tag_removal_receipts.sql?raw';
import migration010 from './migrations/010_tag_removal_lookup.sql?raw';
import migration011 from './migrations/011_tag_where.sql?raw';
import migration012 from './migrations/012_lists.sql?raw';
import migration013 from './migrations/013_tag_permit.sql?raw';
import migration014 from './migrations/014_infringement_photos.sql?raw';
import migration015 from './migrations/015_infringement_service.sql?raw';
import migration016 from './migrations/016_list_external_id.sql?raw';
import migration017 from './migrations/017_hot_interaction.sql?raw';
import migration018 from './migrations/018_accounts.sql?raw';
import migration019 from './migrations/019_duty.sql?raw';
import migration020 from './migrations/020_alert_hit_rules.sql?raw';
import migration021 from './migrations/021_offence_time.sql?raw';
import migration022 from './migrations/022_offence_728.sql?raw';
import migration023 from './migrations/023_infringement_amendments.sql?raw';
import migration024 from './migrations/024_capture_officer_case_class.sql?raw';

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export interface Migration { id: string; sql: string }

/**
 * Migrations bundled into the server (in order). They run in each context's schema. The id is what
 * `schema_migrations` records, so an applied id is never renamed or renumbered (it would run again).
 * The two 005 scripts are kept as they are; every new migration takes the next unused number
 * (docs/BACKEND.md, Migrations).
 */
export const MIGRATIONS: Migration[] = [
  { id: '001_init', sql: migration001 },
  { id: '002_safety', sql: migration002 },
  { id: '003_rejected', sql: migration003 },
  { id: '004_hit_responder', sql: migration004 },
  { id: '005_paid_session_place', sql: migration005Place },
  { id: '005_portable_boundaries', sql: migration005 },
  { id: '006_patrol_area', sql: migration006 },
  { id: '007_restriction_reports', sql: migration007 },
  { id: '008_plate_tags', sql: migration008 },
  { id: '009_tag_removal_receipts', sql: migration009 },
  { id: '010_tag_removal_lookup', sql: migration010 },
  { id: '011_tag_where', sql: migration011 },
  { id: '012_lists', sql: migration012 },
  { id: '013_tag_permit', sql: migration013 },
  { id: '014_infringement_photos', sql: migration014 },
  { id: '015_infringement_service', sql: migration015 },
  { id: '016_list_external_id', sql: migration016 },
  { id: '017_hot_interaction', sql: migration017 },
  { id: '018_accounts', sql: migration018 },
  { id: '019_duty', sql: migration019 },
  { id: '020_alert_hit_rules', sql: migration020 },
  { id: '021_offence_time', sql: migration021 },
  { id: '022_offence_728', sql: migration022 },
  { id: '023_infringement_amendments', sql: migration023 },
  { id: '024_capture_officer_case_class', sql: migration024 },
];

/** The migration ids in the order they run (tests/migrations.test.ts). */
export const MIGRATION_IDS: readonly string[] = MIGRATIONS.map((m) => m.id);

/**
 * DATABASE_URL, or the standard PGHOST / PGPORT / PGUSER / PGPASSWORD / PGDATABASE variables (how
 * the AWS deployment injects the RDS secret). With `ca` the connection uses TLS and verifies the
 * server against that CA bundle (Amazon RDS: rds-ca.pem in the image).
 */
export function createPool(url: string | undefined, opts: { ca?: string; searchPath?: string; max?: number } = {}): Db {
  if (opts.searchPath !== undefined && !/^[a-z_][a-z0-9_]{0,62}$/.test(opts.searchPath)) throw new Error('Invalid schema name.');
  return new pg.Pool({
    ...(url ? { connectionString: url } : {}),
    max: opts.max ?? 10,
    // A context's pool is fixed to its schema for the life of every connection (WS4 D20): no query
    // sets it, so none can forget to. As the CivicMAPS host does (apps/platewatch/server/host.ts).
    ...(opts.searchPath ? { options: `-c search_path=${opts.searchPath}` } : {}),
    ...(opts.ca ? { ssl: { ca: opts.ca, rejectUnauthorized: true } } : {}),
  });
}

/**
 * Apply the migrations not yet recorded in `schema_migrations`, in the pool's schema. Signature kept
 * for the CivicMAPS host, which calls `migrate(db)` on its own context pool (WS4 D34).
 */
export async function migrate(db: Db, migrations: readonly Migration[] = MIGRATIONS): Promise<string[]> {
  const c = await db.connect();
  try {
    await c.query('select pg_advisory_lock(727101)');
    await c.query('create table if not exists schema_migrations (id text primary key, applied_at timestamptz not null default now())');
    const done = new Set((await c.query<{ id: string }>('select id from schema_migrations')).rows.map((r) => r.id));
    const applied: string[] = [];
    for (const m of migrations) {
      if (done.has(m.id)) continue;
      await c.query('begin');
      try {
        await c.query(m.sql);
        await c.query('insert into schema_migrations (id) values ($1)', [m.id]);
        await c.query('commit');
        applied.push(m.id);
      } catch (e) {
        await c.query('rollback');
        throw e;
      }
    }
    return applied;
  } finally {
    await c.query('select pg_advisory_unlock(727101)').catch(() => undefined);
    c.release();
  }
}

/** Advisory lock held by every transaction that changes infringements (see `txChanges`). */
const CHANGE_LOCK = 7_101_702;

/**
 * A transaction that changes infringements. `change_no` comes from a sequence, which hands out
 * numbers in call order, not commit order: a change numbered 100 could commit after one numbered
 * 101, and a handset polling `/api/updates` in between would move its cursor past 100 for good.
 * Taking this lock first, before any row lock, makes such transactions run one at a time, so
 * change numbers commit in order. (Volumes are small: issues, voids and payments.)
 */
export async function txChanges<T>(db: Db, fn: (c: Tx) => Promise<T>): Promise<T> {
  return tx(db, async (c) => {
    await c.query('select pg_advisory_xact_lock($1)', [CHANGE_LOCK]);
    return fn(c);
  });
}

export async function tx<T>(db: Db, fn: (c: Tx) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try {
    await c.query('begin');
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/**
 * Review R07: notices issued before case classes were kept, not signed as tests ('legacy', migration
 * 024), become operational when the server first starts live. A test server leaves them 'legacy',
 * never acted on there, so the live start still classes them. Audited; returns how many were classified.
 */
export async function classifyLegacyNotices(db: Db, testServer: boolean): Promise<number> {
  if (testServer) return 0;
  const to = 'operational';
  return tx(db, async (q) => {
    const n = (await q.query("update infringements set case_class = $1 where case_class = 'legacy'", [to])).rowCount ?? 0;
    if (n) await q.query("insert into audit_log (actor, role, action, entity, entity_id, data) values ('system', 'system', 'legacy_notices_classified', 'infringements', 'case_class', $1)", [JSON.stringify({ to, count: n })]);
    return n;
  });
}
