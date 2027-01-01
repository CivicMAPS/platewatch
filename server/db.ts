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
import migration024 from './migrations/024_public_notices.sql?raw';
import migration025 from './migrations/025_capture_officer_case_class.sql?raw';
import migration026 from './migrations/026_pay.sql?raw';
import migration027 from './migrations/027_case_class_indexes.sql?raw';
import migration028 from './migrations/028_system_list_author.sql?raw';
import migration029 from './migrations/029_duty_code2.sql?raw';
import migration030 from './migrations/030_missing_list_reports.sql?raw';
import migration031 from './migrations/031_report_resolution.sql?raw';
import migration032 from './migrations/032_sightings_indexes.sql?raw';
import migration033 from './migrations/033_watchdog_passes.sql?raw';
import migration034 from './migrations/034_offence_621.sql?raw';
import migration035 from './migrations/035_duress_link.sql?raw';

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
  { id: '024_public_notices', sql: migration024 },
  { id: '025_capture_officer_case_class', sql: migration025 },
  { id: '026_pay', sql: migration026 },
  { id: '027_case_class_indexes', sql: migration027 },
  { id: '028_system_list_author', sql: migration028 },
  { id: '029_duty_code2', sql: migration029 },
  { id: '030_missing_list_reports', sql: migration030 },
  { id: '031_report_resolution', sql: migration031 },
  { id: '032_sightings_indexes', sql: migration032 },
  { id: '033_watchdog_passes', sql: migration033 },
  { id: '034_offence_621', sql: migration034 },
  { id: '035_duress_link', sql: migration035 },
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
 * 025), are classed once, by the mode of the first start after the migration: operational on a live
 * server. A test server leaves them 'legacy' (never acted on) for staff to decide, and a later live
 * start does not class them: they may be test-mode notices. Audited; returns how many became operational.
 */
/** Notices that were issued (not an allocation, a cancelled allocation or a rejected statement). */
const ISSUED_STATUSES = "('issued', 'void_requested', 'paid', 'voided')";
/** Unclassed rows (the partial index infringements_unclassed covers case_class). */
const UNCLASSED = `case_class in ('legacy', 'unknown') and status in ${ISSUED_STATUSES}`;
const SIGNED_TEST = "record->>'test' = 'true'";

export async function classifyLegacyNotices(db: Db, testServer: boolean): Promise<number> {
  // Polled by every console: read-only checks first, through indexes; the lock only when there is work.
  const first = (await db.query<{ data: { testServer?: boolean } }>("select data from audit_log where action = 'legacy_notices_classified' order by id limit 1")).rows[0];
  // Review round 18: a deployment that has run in test issue mode since the first pass may hold notices
  // written then that look like rolling-deploy ones: from then on they are left for a supervisor.
  const ranTest = !!(await db.query("select 1 from audit_log where action = 'case_class_test_mode' limit 1")).rowCount;
  if (testServer && first && !ranTest) {
    await db.query("insert into audit_log (actor, role, action, entity, entity_id, data) select 'system', 'system', 'case_class_test_mode', 'infringements', 'case_class', '{}' where not exists (select 1 from audit_log where action = 'case_class_test_mode')");
  }
  const lateLive = !!first && !testServer && first.data?.testServer === false && !ranTest;
  // A notice signed as a test is a test notice, whoever wrote it (an older instance never sets the class).
  const late = lateLive ? ` or case_class = 'legacy' or not ${UNKNOWN_DECIDED_SQL('infringements.number')}` : '';
  const work = !first || (await db.query(`select 1 from infringements where ${UNCLASSED} and (${SIGNED_TEST}${late}) limit 1`)).rowCount;
  if (!work) return 0;
  return tx(db, async (q) => {
    await q.query('select pg_advisory_xact_lock(hashtext($1))', ['platewatch:legacy_notices_classified']);
    await q.query(`update infringements set case_class = 'test', updated_at = now(), change_no = nextval('change_seq') where ${UNCLASSED} and ${SIGNED_TEST}`);
    const marked = (await q.query<{ data: { testServer?: boolean } }>("select data from audit_log where action = 'legacy_notices_classified' order by id limit 1")).rows[0];
    if (!marked) {
      const n = testServer
        ? (await q.query<{ n: number }>("select count(*)::int as n from infringements where case_class = 'legacy'")).rows[0]!.n
        : (await q.query("update infringements set case_class = 'operational' where case_class = 'legacy'")).rowCount ?? 0;
      await q.query("insert into audit_log (actor, role, action, entity, entity_id, data) values ('system', 'system', 'legacy_notices_classified', 'infringements', 'case_class', $1)", [JSON.stringify({ to: testServer ? 'legacy' : 'operational', count: n, testServer })]);
      return testServer ? 0 : n;
    }
    // Review round 15: once classed live, a live server classes what older instances still running in a
    // rolling deploy write ('legacy' by the column default, or 'unknown' from an allocation they then
    // issued) operational too, unless something decided it is unknown. A test server, or a live one
    // classed first as a test server, leaves them for a supervisor.
    if (testServer || marked.data?.testServer !== false) return 0;
    if ((await q.query("select 1 from audit_log where action = 'case_class_test_mode' limit 1")).rowCount) return 0;
    const n = (await q.query(
      `update infringements i set case_class = 'operational', updated_at = now(), change_no = nextval('change_seq')
        where i.status in ${ISSUED_STATUSES} and (i.case_class = 'legacy' or (i.case_class = 'unknown' and not ${UNKNOWN_DECIDED_SQL('i.number')}))`)).rowCount ?? 0;
    if (n) await q.query("insert into audit_log (actor, role, action, entity, entity_id, data) values ('system', 'system', 'late_notices_classified', 'infringements', 'case_class', $1)", [JSON.stringify({ to: 'operational', count: n })]);
    return n;
  });
}

/**
 * SQL: something decided this 'unknown' notice is unknown, so it is never classed operational by
 * itself: a supervisor's class (a case_classified event to unknown), an issue on a test server (the
 * issued event records testServer), or a record signed as a test (classed test by classifyLegacyNotices). Left: an issue by an older instance during a rolling deploy.
 */
export const UNKNOWN_DECIDED_SQL = (number: string) => `(exists (select 1 from infringement_events e where e.number = ${number} and (
  (e.action = 'case_classified' and e.data->>'to' = 'unknown') or (e.action = 'issued' and (e.data->>'testServer')::boolean is true)))
  or exists (select 1 from infringements t where t.number = ${number} and t.record->>'test' = 'true'))`;
