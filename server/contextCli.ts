/**
 * Add a council branch to a running deployment (WS4 tenancy; docs/BACKEND.md §4c).
 *
 *   node dist-server/server.mjs create-context --council copp [--council-name "City of Port Phillip"]
 *        [--branch parking] [--branch-name Parking] [--time-zone Australia/Melbourne] [--dry-run]
 *   node dist-server/server.mjs list-contexts
 *
 * `create-context` registers the council (when new), its branch and the branch's context in the
 * control schema, then creates the context's schema and runs every migration in it, exactly as the
 * server does on start. It never touches another context and never changes which context is the
 * legacy one. Running it again for the same council and branch reports the existing context and
 * changes nothing. The server opens contexts when it starts: restart it (ECS: force a new
 * deployment) for the new context to serve requests. Then create the council's first compliance
 * lead with `create-account --council <code>`.
 *
 * Connects as the server does (DATABASE_URL or PG*, PLATEWATCH_DB_CA_FILE, PLATEWATCH_CONTROL_SCHEMA).
 * Prints a JSON report. Exit 0 done (or already there), 1 refused or failed, 2 usage.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { councilName } from '../src/lib/listIndex';
import { auditControl } from './identity';
import { CONTROL_SCHEMA, insertContext, listContexts, openContext, openControl, schemaHasObjects, TENANCY_LOCK, type ContextRow } from './tenancy';

const CODE = /^[a-z][a-z0-9-]{1,15}$/;
const KEY = /^[a-z][a-z0-9-]{1,31}$/;

function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-AU', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const view = (c: ContextRow) => ({ contextId: c.id, schema: c.schema, council: c.councilCode, councilName: c.councilName, branch: c.branchKey, timeZone: c.timeZone, legacy: c.legacy });

function connection(env: NodeJS.ProcessEnv) {
  return {
    conn: { url: env.DATABASE_URL?.trim() || undefined, ca: env.PLATEWATCH_DB_CA_FILE ? readFileSync(env.PLATEWATCH_DB_CA_FILE, 'utf8') : undefined },
    controlSchema: env.PLATEWATCH_CONTROL_SCHEMA?.trim() || CONTROL_SCHEMA,
  };
}

export async function listContextsCli(env: NodeJS.ProcessEnv, log: (s: string) => void = console.log): Promise<number> {
  const { conn, controlSchema } = connection(env);
  const ctl = await openControl(conn, controlSchema);
  try {
    log(JSON.stringify((await listContexts(ctl)).map(view), null, 2));
    return 0;
  } catch (e) {
    console.error(`[list-contexts] ${(e as Error).message}`);
    return 1;
  } finally {
    await ctl.end();
  }
}

export async function createContextCli(argv: readonly string[], env: NodeJS.ProcessEnv, log: (s: string) => void = console.log): Promise<number> {
  const opt = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1]?.trim() : undefined;
  };
  const code = opt('--council')?.toLowerCase();
  const branchKey = (opt('--branch') ?? 'parking').toLowerCase();
  const timeZone = opt('--time-zone') ?? env.PLATEWATCH_TIMEZONE ?? 'Australia/Melbourne';
  const dryRun = argv.includes('--dry-run');
  if (!code || !CODE.test(code) || !KEY.test(branchKey) || !validTimeZone(timeZone)) {
    console.error('Usage: create-context --council <code> [--council-name <name>] [--branch parking] [--branch-name <name>] [--time-zone Australia/Melbourne] [--dry-run]');
    return 2;
  }
  const name = opt('--council-name') || councilName(code);
  const branchName = opt('--branch-name') || branchKey.charAt(0).toUpperCase() + branchKey.slice(1);
  const { conn, controlSchema } = connection(env);
  const ctl = await openControl(conn, controlSchema);
  try {
    const before = await listContexts(ctl);
    const existing = before.find((c) => c.councilCode === code && c.branchKey === branchKey);
    if (existing) {
      log(JSON.stringify({ created: false, ...view(existing), message: 'This council branch already has a context. Nothing changed.' }, null, 2));
      return 0;
    }
    if (!before.length) {
      // The first context is the legacy one: the server makes it on a new database, the data move on an old one.
      const unmoved = await schemaHasObjects(ctl, 'public');
      console.error(`[create-context] No context is registered yet. ${unmoved
        ? 'The data is still in public: run move-data --apply first.'
        : 'Start the server once so it creates the first council\'s context, then add councils.'}`);
      return 1;
    }
    const plan = { council: { code, name, timeZone }, branch: { key: branchKey, name: branchName } };
    if (dryRun) {
      log(JSON.stringify({ dryRun: true, wouldCreate: plan, existing: before.map(view) }, null, 2));
      return 0;
    }
    const client = await ctl.connect();
    let made: Awaited<ReturnType<typeof insertContext>>;
    try {
      await client.query('begin');
      await client.query('select pg_advisory_xact_lock($1)', [TENANCY_LOCK]);
      const again = (await listContexts(client)).find((c) => c.councilCode === code && c.branchKey === branchKey);
      if (again) {
        await client.query('rollback');
        log(JSON.stringify({ created: false, ...view(again), message: 'Created by another run a moment ago. Nothing changed.' }, null, 2));
        return 0;
      }
      made = await insertContext(client, controlSchema, { ...plan, legacy: false, contextId: randomUUID() });
      await client.query('commit');
    } catch (e) {
      await client.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
    // The schema and its tables, as the server would create them on start.
    const { db, applied } = await openContext(conn, made.schema, { max: 1 });
    await db.end();
    const row = (await listContexts(ctl)).find((c) => c.id === made.contextId)!;
    await auditControl(ctl, {
      councilId: row.councilId, actor: 'DTS (create-context command)', action: 'context.created', entity: 'context', entityId: row.id,
      data: { council: code, branch: branchKey, createdCouncil: made.createdCouncil, createdBranch: made.createdBranch, migrations: applied.length },
    });
    log(JSON.stringify({
      created: true, ...view(row), createdCouncil: made.createdCouncil, createdBranch: made.createdBranch, migrationsApplied: applied,
      next: [
        'Restart the server (ECS: force a new deployment) so it opens the new context.',
        `Create the first compliance lead: create-account --council ${code} --branch ${branchKey} --email <email> --name <name>`,
        `Sign in to the console with that account, choose ${row.councilName} · ${branchName}, then Lists → Publish the council's system lists.`,
      ],
    }, null, 2));
    return 0;
  } catch (e) {
    console.error(`[create-context] ${(e as Error).message}`);
    return 1;
  } finally {
    await ctl.end();
  }
}
