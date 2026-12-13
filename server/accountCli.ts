/**
 * `node dist-server/server.mjs create-account --council com --email … --name … [options]` (WS4 D33).
 *
 * A one-off command DTS runs (as an ECS task) to create the first compliance lead of a council;
 * after that, compliance leads create accounts in the console. Prints the temporary password once:
 * it must be changed at the first sign-in. Options:
 *   --role OFFICER | SUPERVISOR | DISPATCHER   (default SUPERVISOR)
 *   --tier TEAM_SUPERVISOR | COMPLIANCE_LEAD   (default COMPLIANCE_LEAD for a supervisor)
 *   --badge <digits>  --team <name>
 *   --branch <key>    grant the council's context for that branch (default: every context of the council)
 * Exit 0 done, 1 refused, 2 usage.
 */
import { readFileSync } from 'node:fs';
import { auditControl, linkStaff, type Account } from './identity';
import { hashPassword, temporaryPassword } from './passwords';
import { CONTROL_SCHEMA, listContexts, openContext, openControl } from './tenancy';

export async function createAccountCli(argv: readonly string[], env: NodeJS.ProcessEnv, log: (s: string) => void = console.log): Promise<number> {
  const opt = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1]?.trim() : undefined;
  };
  const code = opt('--council');
  const email = opt('--email')?.toLowerCase();
  const name = opt('--name');
  const role = opt('--role') ?? 'SUPERVISOR';
  const tier = role === 'SUPERVISOR' ? opt('--tier') ?? 'COMPLIANCE_LEAD' : null;
  const badge = opt('--badge') || null;
  if (!code || !email || !/^[^@\s]+@[^@\s]+$/.test(email) || !name || !['OFFICER', 'SUPERVISOR', 'DISPATCHER'].includes(role)
    || (tier !== null && !['TEAM_SUPERVISOR', 'COMPLIANCE_LEAD'].includes(tier)) || (badge !== null && !/^\d{1,12}$/.test(badge)) || (role === 'OFFICER' && !badge)) {
    console.error('Usage: create-account --council <code> --email <email> --name <name> [--role SUPERVISOR] [--tier COMPLIANCE_LEAD] [--badge <digits>] [--team <name>] [--branch <key>]');
    return 2;
  }
  const url = env.DATABASE_URL?.trim() || undefined;
  const ca = env.PLATEWATCH_DB_CA_FILE ? readFileSync(env.PLATEWATCH_DB_CA_FILE, 'utf8') : undefined;
  const controlSchema = env.PLATEWATCH_CONTROL_SCHEMA?.trim() || CONTROL_SCHEMA;
  const ctl = await openControl({ url, ca }, controlSchema);
  try {
    const contexts = (await listContexts(ctl)).filter((c) => c.councilCode === code && (!opt('--branch') || c.branchKey === opt('--branch')));
    if (!contexts.length) {
      console.error(`[create-account] No context for council ${code}${opt('--branch') ? ` branch ${opt('--branch')}` : ''}.`);
      return 1;
    }
    const temp = temporaryPassword();
    const actor = 'DTS (create-account command)';
    const a = (await ctl.query<Account>(
      `insert into accounts (council_id, email, badge_number, name, role, role_tier, team, password_hash, must_change_password, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,true,$9) returning *`,
      [contexts[0]!.councilId, email, badge, name, role, tier, opt('--team') || null, await hashPassword(temp), actor],
    )).rows[0]!;
    for (const c of contexts) {
      await ctl.query('insert into context_grants (account_id, context_id, granted_by) values ($1,$2,$3)', [a.id, c.id, actor]);
      const { db } = await openContext({ url, ca }, c.schema, { max: 1 }); // migrated as the server would
      try { await linkStaff(db, a, c.branchKey); } finally { await db.end(); }
    }
    await auditControl(ctl, { councilId: a.council_id, actor, action: 'account.created', entity: 'account', entityId: a.id, data: { role, roleTier: tier, contexts: contexts.map((c) => c.id) } });
    log(JSON.stringify({ accountId: a.id, email, role, roleTier: tier, contexts: contexts.map((c) => `${c.councilCode}/${c.branchKey}`), temporaryPassword: temp }, null, 2));
    return 0;
  } catch (e) {
    console.error(`[create-account] ${(e as { code?: string }).code === '23505' ? 'An account with that email or badge number already exists.' : (e as Error).message}`);
    return 1;
  } finally {
    await ctl.end();
  }
}
