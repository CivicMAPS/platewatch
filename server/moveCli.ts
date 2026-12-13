/**
 * `node dist-server/server.mjs move-data --dry-run | --apply | --rollback [options]` (WS4 D26).
 *
 *   --council <code>       council the moved data belongs to (default PLATEWATCH_COUNCIL or "com")
 *   --council-name <name>  its name (default the known name for the code)
 *   --branch <key>         branch (default "parking", D30)
 *   --source <schema>      schema the data is in now (default "public")
 *   --context <id>         rollback: the context to reverse (default the moved legacy context)
 *
 * Connects as the server does (DATABASE_URL or PG*, PLATEWATCH_DB_CA_FILE). Prints a JSON report of
 * names, counts and checksums. Run with the service stopped; the owner approves every live run.
 * Exit 0 done, 1 refused or failed (nothing changed), 2 usage.
 */
import { readFileSync } from 'node:fs';
import { councilName } from '../src/lib/listIndex';
import { createPool } from './db';
import { moveData, rollbackMove } from './moveData';
import { CONTROL_SCHEMA, openControl } from './tenancy';

export async function moveDataCli(argv: readonly string[], env: NodeJS.ProcessEnv, log: (s: string) => void = console.log): Promise<number> {
  const flags = new Set(['--dry-run', '--apply', '--rollback']);
  const modes = argv.filter((a) => flags.has(a));
  const opt = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  if (modes.length !== 1) {
    console.error('Usage: move-data --dry-run | --apply | --rollback [--council com] [--council-name …] [--branch parking] [--source public] [--context <id>]');
    return 2;
  }
  const url = env.DATABASE_URL?.trim() || undefined;
  const ca = env.PLATEWATCH_DB_CA_FILE ? readFileSync(env.PLATEWATCH_DB_CA_FILE, 'utf8') : undefined;
  const controlSchema = env.PLATEWATCH_CONTROL_SCHEMA?.trim() || CONTROL_SCHEMA;
  const code = (opt('--council') ?? env.PLATEWATCH_COUNCIL ?? 'com').trim();
  const branch = (opt('--branch') ?? 'parking').trim();
  const ctl = await openControl({ url, ca }, controlSchema);
  const pool = createPool(url, { ca, max: 1 });
  const client = await pool.connect();
  try {
    const report = modes[0] === '--rollback'
      ? await rollbackMove(client, { contextId: opt('--context'), controlSchema })
      : await moveData(client, {
        source: opt('--source') ?? 'public',
        controlSchema,
        council: { code, name: opt('--council-name') ?? councilName(code), timeZone: env.PLATEWATCH_TIMEZONE ?? 'Australia/Melbourne' },
        branch: { key: branch, name: branch.charAt(0).toUpperCase() + branch.slice(1) },
        legacy: true,
      }, modes[0] === '--apply');
    log(JSON.stringify(report, null, 2));
    return 0;
  } catch (e) {
    console.error(`[move-data] ${(e as Error).message}`);
    return 1;
  } finally {
    client.release();
    await pool.end();
    await ctl.end();
  }
}
