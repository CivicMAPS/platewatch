/**
 * WS4 S1b: accounts, sign-in, sessions and grants (WS4-S1-plan.md §3–4; D13, D18, D23, D25,
 * D31–D33, D36). Everything here lives in the control schema; a context's own data is touched only
 * to link an account to that context's roster (`staff.account_id`, no second roster).
 *
 * Sessions are opaque tokens sent in `X-PlateWatch-Session` (PlateWatch uses no cookies); only
 * their SHA-256 is stored. A session lasts until duty sign-off, 14 hours at most (D32).
 */
import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { DutyLocations } from './dutyLocations';
import type { Db, Tx } from './db';
import { HttpError, readBody, Router, send, str, type Ctx } from './http';
import { checkSignedBody, signedDevice } from './signedRequest';
import { hashPassword, passwordProblem, pinProblem, temporaryPassword, verifyOrBurn } from './passwords';
import { staffRoleOf, type AccountRole, type Principal } from './principal';

type Q = Pick<Db, 'query'>;

export const SESSION_HEADER = 'x-platewatch-session';
export const SESSION_HOURS = 14;
/** Wrong PINs before the handset session ends and email sign-in is needed again (D51). */
export const PIN_TRIES = 5;
const ROLES: readonly AccountRole[] = ['OFFICER', 'SUPERVISOR', 'DISPATCHER'];
const TIERS = ['TEAM_SUPERVISOR', 'COMPLIANCE_LEAD'] as const;

export interface IdentityContext { id: string; db: Db; councilId: string; branchKey: string; legacy: boolean }

export interface Account {
  id: string;
  council_id: string;
  email: string;
  badge_number: string | null;
  name: string;
  role: AccountRole;
  role_tier: string | null;
  team: string | null;
  password_hash: string;
  must_change_password: boolean;
  active: boolean;
  pin_hash: string | null;
  pin_failures: number;
}

export interface Resolved {
  account: Account;
  tokenHash: string;
  deviceKeyId: string | null;
  /** Context IDs the account holds a current grant for. */
  grants: string[];
}

export const digest = (token: string) => createHash('sha256').update(token).digest('hex');

const accountView = (a: Account) => ({
  id: a.id, email: a.email, badgeNumber: a.badge_number, name: a.name, role: a.role, roleTier: a.role_tier, team: a.team,
  staffRole: staffRoleOf(a.role, a.role_tier), mustChangePassword: a.must_change_password, active: a.active, pinSet: !!a.pin_hash,
});

export function principalFor(r: Resolved, contextId: string): Principal {
  const a = r.account;
  return {
    userId: a.id, contextId, name: a.name, officerNumber: a.badge_number ?? '', role: a.role, roleTier: a.role_tier ?? undefined, team: a.team,
    session: { tokenHash: r.tokenHash, deviceKeyId: r.deviceKeyId },
  };
}

/** Write one row to the shared audit log. */
export async function auditControl(q: Q, e: { councilId?: string | null; accountId?: string | null; actor: string; action: string; entity?: string; entityId?: string; data?: unknown }): Promise<void> {
  await q.query('insert into audit_log (council_id, account_id, actor, action, entity, entity_id, data) values ($1,$2,$3,$4,$5,$6,$7)', [
    e.councilId ?? null, e.accountId ?? null, e.actor, e.action, e.entity ?? '', e.entityId ?? '', e.data === undefined ? null : JSON.stringify(e.data),
  ]);
}

/**
 * Put an account on a context's roster, or bring its row up to date: the row already linked to it,
 * else the unlinked row with its badge number as officer number (an officer already in the roster
 * keeps their history), else a new row keyed by the account ID.
 */
export async function linkStaff(db: Q, a: Pick<Account, 'id' | 'name' | 'role' | 'role_tier' | 'team' | 'badge_number'>, branchKey: string): Promise<string> {
  const role = staffRoleOf(a.role, a.role_tier);
  const linked = await db.query<{ id: string }>(
    'update staff set name = $2, role = $3, officer_number = $4, team = $5, branch = $6, active = true, updated_at = now() where account_id = $1 returning id',
    [a.id, a.name, role, a.badge_number, a.team, branchKey],
  );
  if (linked.rows[0]) return linked.rows[0].id;
  if (a.badge_number) {
    const byBadge = await db.query<{ id: string }>(
      'update staff set account_id = $1, name = $2, role = $3, team = $5, branch = $6, active = true, updated_at = now() where officer_number = $4 and account_id is null returning id',
      [a.id, a.name, role, a.badge_number, a.team, branchKey],
    );
    if (byBadge.rows[0]) return byBadge.rows[0].id;
  }
  await db.query('insert into staff (id, name, role, officer_number, team, branch, account_id) values ($1,$2,$3,$4,$5,$6,$7)', [a.id, a.name, role, a.badge_number, a.team, branchKey, a.id]);
  return a.id;
}

/** Sign-in attempts: 20 a minute per client address and per identifier (as the rebuild). */
function throttle() {
  const buckets = new Map<string, { start: number; count: number }>();
  return (address: string, identifier: string, now: number) => {
    for (const [k, b] of buckets) if (now - b.start >= 60_000) buckets.delete(k);
    const keys = [`a:${address}`, `i:${digest(identifier.trim().toLowerCase())}`];
    if (buckets.size + keys.length > 10_000) throw new HttpError(503, 'busy', 'Sign-in temporarily unavailable.');
    const values = keys.map((k) => buckets.get(k) ?? buckets.set(k, { start: now, count: 0 }).get(k)!);
    if (values.some((b) => b.count >= 20)) throw new HttpError(429, 'too_many', 'Too many sign-in attempts. Try again in a minute.');
    for (const b of values) b.count++;
  };
}

/** A route with its IDs replaced, for the legacy-use counts: /api/console/alerts/:id/acknowledge. */
export function routeLabel(method: string, pathname: string): string {
  const parts = pathname.split('/').map((s) => (s === '' || /^[a-z]+(-[a-z]+)*[0-9]?$/.test(s) && s.length <= 24 ? s : ':id'));
  return `${method} ${parts.join('/')}`;
}

export interface IdentityOptions {
  ctl: Db;
  contexts: readonly IdentityContext[];
  now?: () => number;
  /** How often counted legacy uses are written (ms); 0 = only on flush(). */
  flushEveryMs?: number;
  /**
   * D51 roll-out: handsets ask officers to sign in only once this is on (PLATEWATCH_HANDSET_SIGN_IN),
   * after every officer has an account. Until then they work as today (D25).
   */
  handsetSignIn?: boolean;
}

export function createIdentity(o: IdentityOptions) {
  const { ctl } = o;
  const now = () => (o.now ? o.now() : Date.now());
  const byId = new Map(o.contexts.map((c) => [c.id, c]));
  const allow = throttle();
  // PIN set and unlock: an account already signed in, counted apart from sign-in by address.
  const allowPin = throttle();
  const r = new Router();

  /* ───────────── sessions ───────────── */

  async function grantsOf(q: Q, accountId: string): Promise<string[]> {
    const rows = await q.query<{ context_id: string }>(
      `select g.context_id from context_grants g join contexts x on x.id = g.context_id
        where g.account_id = $1 and g.revoked_at is null and g.starts_at <= now() and (g.ends_at is null or g.ends_at > now()) and x.status = 'active'
        order by x.legacy desc, g.created_at`,
      [accountId],
    );
    return [...new Set(rows.rows.map((x) => x.context_id))].filter((id) => byId.has(id));
  }

  /** Duty alone can outlive a temporary grant. Check the control schema on each lookup. */
  async function locationAccess(p: Principal) {
    const { contextId, session } = p;
    if (!session || (p.role === 'OFFICER' && !session.deviceKeyId)) {
      throw new HttpError(403, 'session', 'A current location session is required.');
    }
    const context = byId.get(contextId);
    if (!context) throw new HttpError(403, 'context', 'Unknown duty context.');
    const { rows } = await ctl.query<{ account_id: string }>(
      `select g.account_id from context_grants g
         join accounts a on a.id = g.account_id and a.active and a.council_id = $2
         join contexts x on x.id = g.context_id and x.status = 'active'
        where g.context_id = $1 and g.revoked_at is null and g.starts_at <= now()
          and (g.ends_at is null or g.ends_at > now())`,
      [contextId, context.councilId],
    );
    const { rows: staff } = await context.db.query<{
      id: string; name: string; officerNumber: string | null; account: string; duty: string; officer: boolean;
    }>(
      `select s.id, s.name, s.officer_number as "officerNumber", s.account_id as account,
              d.id as duty, s.role = 'officer' as officer
         from staff s join duty_sessions d on d.staff_id = s.id and d.status = 'on'
        where s.active and s.branch = $1 and s.account_id = any($2::uuid[])
          and ($3::text is null or exists (
            select 1 from devices where key_id = $3 and account_id = $4 and status = 'approved'
          ))
        order by s.name, s.id`,
      [context.branchKey, rows.map(row => row.account_id), session.deviceKeyId, p.userId],
    );
    // A retained principal must not outlive logout, device relinking or a role change.
    const current = await ctl.query(
      `select 1 from sessions s join accounts a on a.id = s.account_id
        where s.token_hash = $1 and s.account_id = $2 and s.ended_at is null and s.expires_at > now()
          and s.device_key_id is not distinct from $3 and a.active and a.role = $4 and not a.must_change_password`,
      [session.tokenHash, p.userId, session.deviceKeyId, p.role],
    );
    const members = staff.map(row => ({ ...row, context: contextId }));
    const self = members.find(row => row.account === p.userId);
    if (!current.rowCount || !self) throw new HttpError(403, 'duty', 'Active duty and current access required.');
    return { self, members };
  }

  const locations = new Map(o.contexts.map(context => [
    context.id, new DutyLocations(context.id, locationAccess, event => auditControl(ctl, {
      councilId: context.councilId, accountId: event.caller, actor: event.caller, action: event.action,
      entity: 'location', entityId: event.subject, data: { contextId: event.context },
    }), now),
  ]));

  // Remove expired records even when no subsequent request arrives.
  const expiry = setInterval(() => {
    for (const service of locations.values()) service.expire();
  }, 10_000);
  expiry.unref();

  /** The live session for a token, or null (unknown, ended, expired, or the account disabled). */
  /** The council a handset is assigned to, signed in or not (D51); undefined when it was never claimed. */
  async function deviceCouncil(keyId: string): Promise<string | undefined> {
    return (await ctl.query<{ council_id: string }>('select council_id from device_assignments where device_key_id = $1', [keyId])).rows[0]?.council_id;
  }

  async function resolve(token: string): Promise<Resolved | null> {
    if (!/^[0-9a-f]{64}$/.test(token)) return null;
    const tokenHash = digest(token);
    const row = await ctl.query<Account & { device_key_id: string | null }>(
      `select a.*, s.device_key_id from sessions s join accounts a on a.id = s.account_id
        where s.token_hash = $1 and s.ended_at is null and s.expires_at > now() and a.active
          -- D51: a handset session lasts only while that handset is assigned to its account.
          and (s.device_key_id is null or exists (select 1 from device_assignments d where d.device_key_id = s.device_key_id and d.account_id = s.account_id))`,
      [tokenHash],
    );
    const hit = row.rows[0];
    if (!hit) return null;
    const { device_key_id: deviceKeyId, ...account } = hit;
    return { account, tokenHash, deviceKeyId, grants: await grantsOf(ctl, account.id) };
  }

  type SessionWhere = { tokenHash?: string; accountId?: string; deviceKeyId?: string | null };
  /** End sessions through `q` (the pool, or a transaction's client) and return whose ended; the
   *  caller clears their live locations ({@link forgetLocations}) once any transaction commits. */
  async function endSessionsVia(q: Db | Tx, where: SessionWhere, reason: string, exceptTokenHash?: string): Promise<string[]> {
    const out = await q.query<{ account_id: string }>(
      `update sessions set ended_at = now(), ended_reason = $4
        where ended_at is null and ($1::text is null or token_hash = $1) and ($2::uuid is null or account_id = $2)
          and ($3::text is null or device_key_id = $3) and ($5::text is null or token_hash <> $5) returning account_id`,
      [where.tokenHash ?? null, where.accountId ?? null, where.deviceKeyId ?? null, reason, exceptTokenHash ?? null],
    );
    return out.rows.map((r) => r.account_id);
  }
  function forgetLocations(accountIds: readonly string[]): void {
    for (const id of accountIds) for (const service of locations.values()) service.clear(id);
  }
  async function endSessions(where: SessionWhere, reason: string, exceptTokenHash?: string): Promise<number> {
    const ended = await endSessionsVia(ctl, where, reason, exceptTokenHash);
    forgetLocations(ended);
    return ended.length;
  }

  async function linkEverywhere(a: Account): Promise<void> {
    for (const id of await grantsOf(ctl, a.id)) {
      const c = byId.get(id)!;
      await linkStaff(c.db, a, c.branchKey);
    }
  }

  async function unlink(accountId: string, contextIds: readonly string[]): Promise<void> {
    for (const id of contextIds) await byId.get(id)?.db.query('update staff set active = false, updated_at = now() where account_id = $1', [accountId]);
  }

  /* ───────────── legacy-use counts (D36) ───────────── */

  const pending = new Map<string, { kind: string; subject: string; contextId: string; route: string; officer: string; uses: number; first: number; last: number }>();
  function countLegacy(kind: 'device' | 'console', subject: string, contextId: string, route: string, officer: string): void {
    if (!subject || !contextId) return;
    const key = JSON.stringify([kind, subject, contextId, route, officer]);
    const t = now();
    const p = pending.get(key);
    if (p) { p.uses++; p.last = t; } else pending.set(key, { kind, subject: subject.slice(0, 64), contextId, route, officer: officer.slice(0, 12), uses: 1, first: t, last: t });
  }
  async function flush(): Promise<void> {
    const rows = [...pending.values()];
    pending.clear();
    for (const p of rows) {
      await ctl.query(
        `insert into legacy_uses (kind, subject, context_id, route, officer_number, first_at, last_at, uses) values ($1,$2,$3,$4,$5,to_timestamp($6/1000.0),to_timestamp($7/1000.0),$8)
         on conflict (kind, subject, context_id, route, officer_number)
         do update set uses = legacy_uses.uses + excluded.uses, last_at = greatest(legacy_uses.last_at, excluded.last_at)`,
        [p.kind, p.subject, p.contextId, p.route, p.officer, p.first, p.last, p.uses],
      ).catch((e) => console.error('[legacy-uses]', (e as Error).message));
    }
  }
  const timer = o.flushEveryMs === 0 ? null : setInterval(() => void flush(), o.flushEveryMs ?? 10_000);
  timer?.unref();

  /* ───────────── routes ───────────── */

  const clientAddress = (c: Ctx) => c.req.socket.remoteAddress ?? 'unknown';
  async function session(c: Ctx, opts: { allowPasswordChange?: boolean } = {}): Promise<Resolved> {
    const s = await resolve(str(c.req.headers[SESSION_HEADER], 128));
    if (!s) throw new HttpError(401, 'sign_in', 'Sign in to continue.');
    // A session made on a handset is bound to its device key, here as on every context route.
    if (s.deviceKeyId && str(c.req.headers['x-device-key'], 64).trim() !== s.deviceKeyId) throw new HttpError(401, 'sign_in', 'Sign in to continue.');
    if (s.deviceKeyId) await signedDevice(c.req);
    if (s.account.must_change_password && !opts.allowPasswordChange) throw new HttpError(403, 'password_change_required', 'Change your temporary password first.');
    return s;
  }
  async function lead(c: Ctx): Promise<Resolved> {
    const s = await session(c);
    if (staffRoleOf(s.account.role, s.account.role_tier) !== 'compliance_lead') throw new HttpError(403, 'forbidden', 'Only a compliance lead manages accounts.');
    return s;
  }
  const actorOf = (a: Account) => `${a.name} (${a.id})`;
  const contextView = async (ids: readonly string[]) => {
    if (!ids.length) return [];
    const rows = await ctl.query<{ id: string; council: string; councilName: string; branch: string; branchName: string; legacy: boolean }>(
      `select x.id, c.code as council, c.name as "councilName", b.key as branch, b.name as "branchName", x.legacy
         from contexts x join councils c on c.id = x.council_id join branches b on b.id = x.branch_id where x.id = any($1::uuid[])`,
      [ids],
    );
    return ids.map((id) => rows.rows.find((x) => x.id === id)).filter(Boolean);
  };

  r.on('POST', '/api/auth/login', async (c) => {
    // From a handset: it proves it holds the key before that key is claimed for an account (D51).
    const deviceKeyId = str(c.req.headers['x-device-key'], 64).trim() ? (await signedDevice(c.req)).keyId : null;
    const b = await c.body<{ identifier?: unknown; email?: unknown; password?: unknown }>();
    const identifier = str(b.identifier ?? b.email, 200).trim();
    const password = str(b.password, 256);
    if (!identifier || !password) throw new HttpError(400, 'invalid', 'Email or badge number and password are required.');
    allow(clientAddress(c), identifier, now());
    const byEmail = identifier.includes('@');
    // A badge number is unique within a council; the context header names the council when two share one.
    const named = str(c.req.headers['x-civicmaps-context'], 64).trim().toLowerCase();
    const council = named ? byId.get(named)?.councilId ?? null : null;
    const found = byEmail
      ? await ctl.query<Account>('select * from accounts where email = $1 and active', [identifier.toLowerCase()])
      : /^\d{1,12}$/.test(identifier)
        ? await ctl.query<Account>('select * from accounts where badge_number = $1 and active and ($2::uuid is null or council_id = $2) limit 2', [identifier, council])
        : { rows: [] as Account[] };
    const account = found.rows.length === 1 ? found.rows[0] : undefined;
    const ok = await verifyOrBurn(password, account?.password_hash);
    if (!account || !ok) {
      if (account) await auditControl(ctl, { councilId: account.council_id, accountId: account.id, actor: actorOf(account), action: 'login.failed', data: { method: byEmail ? 'email' : 'badge' } });
      throw new HttpError(401, 'sign_in', 'Email, badge number or password is incorrect.');
    }
    if (!byEmail) {
      // D23: badge sign-in only within 24 hours of an email sign-in (database clock).
      const fresh = await ctl.query<{ fresh: boolean }>("select coalesce(last_email_sign_in_at > now() - interval '24 hours', false) as fresh from accounts where id = $1", [account.id]);
      if (!fresh.rows[0]?.fresh) {
        await auditControl(ctl, { councilId: account.council_id, accountId: account.id, actor: actorOf(account), action: 'login.badge_refused' });
        throw new HttpError(403, 'email_login_required', 'Sign in with your email first: badge sign-in works for 24 hours after it.');
      }
    }
    const token = randomBytes(32).toString('hex');
    // The handset claim and the session in one transaction: the claim's row lock is held until the
    // session exists, so a reassignment either comes first (and refuses this sign-in) or after
    // (and ends this session).
    // The control pool is small (two connections): nothing else uses the pool while `tx` is held.
    const tx = await ctl.connect();
    let claimed = false;
    let refusedFor: string | null = null;
    try {
      await tx.query('begin');
      if (deviceKeyId) {
        // D51: a handset belongs to one person. The first account to sign in on a key claims it;
        // anyone else is refused until a compliance lead reassigns it.
        const claim = (await tx.query<{ account_id: string; inserted: boolean }>(
          `insert into device_assignments (device_key_id, account_id, council_id, assigned_by) values ($1,$2,$3,$4)
           on conflict (device_key_id) do update set device_key_id = excluded.device_key_id returning account_id, (xmax = 0) as inserted`,
          [deviceKeyId, account.id, account.council_id, `sign-in: ${actorOf(account)}`],
        )).rows[0]!;
        if (claim.account_id !== account.id) refusedFor = claim.account_id;
        else claimed = claim.inserted;
      }
      if (refusedFor) await tx.query('rollback');
      else {
        await tx.query(`insert into sessions (token_hash, account_id, device_key_id, method, expires_at) values ($1,$2,$3,$4, now() + make_interval(hours => $5))`, [
          digest(token), account.id, deviceKeyId, byEmail ? 'email' : 'badge', SESSION_HOURS,
        ]);
        await tx.query('commit');
      }
    } catch (e) {
      await tx.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      tx.release();
    }
    if (refusedFor) {
      await auditControl(ctl, { councilId: account.council_id, accountId: account.id, actor: actorOf(account), action: 'login.device_refused', entity: 'device', entityId: deviceKeyId!, data: { assignedTo: refusedFor } });
      throw new HttpError(403, 'device_assigned', 'This handset is assigned to another officer. Ask a compliance lead to reassign it.');
    }
    if (claimed) await auditControl(ctl, { councilId: account.council_id, accountId: account.id, actor: actorOf(account), action: 'device.claimed', entity: 'device', entityId: deviceKeyId! });
    if (byEmail) await ctl.query('update accounts set last_email_sign_in_at = now(), pin_failures = 0 where id = $1', [account.id]);
    await auditControl(ctl, { councilId: account.council_id, accountId: account.id, actor: actorOf(account), action: byEmail ? 'login.email' : 'login.badge', data: deviceKeyId ? { deviceKeyId } : undefined });
    await linkEverywhere(account);
    const grants = await grantsOf(ctl, account.id);
    return { token, expiresInSeconds: SESSION_HOURS * 3600, account: accountView(account), contexts: await contextView(grants) };
  });

  /* ───────────── handset PIN (D51) ───────────── */

  // Set or change the PIN. The password is asked again, so a handset left unlocked cannot change it.
  r.on('POST', '/api/auth/pin', async (c) => {
    const s = await session(c);
    const b = await c.body<{ pin?: unknown; password?: unknown }>();
    allowPin(`account:${s.account.id}`, `pin-set:${s.tokenHash}`, now());
    const problem = pinProblem(b.pin, s.account.badge_number);
    if (problem) throw new HttpError(422, 'pin', problem);
    if (!(await verifyOrBurn(str(b.password, 256), s.account.password_hash))) throw new HttpError(400, 'password', 'The password is incorrect.');
    await ctl.query('update accounts set pin_hash = $2, pin_set_at = now(), pin_failures = 0 where id = $1', [s.account.id, await hashPassword(b.pin as string)]);
    await auditControl(ctl, { councilId: s.account.council_id, accountId: s.account.id, actor: actorOf(s.account), action: s.account.pin_hash ? 'pin.changed' : 'pin.set', data: s.deviceKeyId ? { deviceKeyId: s.deviceKeyId } : undefined });
    return { ok: true, pinSet: true };
  });

  // Unlock a live handset session after 15 minutes idle: officer number and PIN. Five wrong tries
  // end the handset's session; the officer then signs in with email and password.
  r.on('POST', '/api/auth/unlock', async (c) => {
    const s = await session(c);
    if (!s.deviceKeyId) throw new HttpError(422, 'device', 'PIN unlock is for a signed-in handset.');
    const b = await c.body<{ badge?: unknown; pin?: unknown }>();
    allowPin(`account:${s.account.id}`, `unlock:${s.account.id}`, now());
    const a = s.account;
    if (!a.pin_hash) throw new HttpError(409, 'pin_not_set', 'Set a PIN first.');
    const badgeOk = !!a.badge_number && str(b.badge, 12).trim() === a.badge_number;
    const pinOk = await verifyOrBurn(str(b.pin, 12), a.pin_hash);
    if (badgeOk && pinOk) {
      await ctl.query('update accounts set pin_failures = 0 where id = $1', [a.id]);
      await auditControl(ctl, { councilId: a.council_id, accountId: a.id, actor: actorOf(a), action: 'unlock.pin', entity: 'device', entityId: s.deviceKeyId });
      return { ok: true };
    }
    const failures = (await ctl.query<{ pin_failures: number }>('update accounts set pin_failures = pin_failures + 1 where id = $1 returning pin_failures', [a.id])).rows[0]!.pin_failures;
    if (failures >= PIN_TRIES) {
      // Email and password again: the badge sign-in window (D23) closes until the next email sign-in.
      await ctl.query('update accounts set pin_failures = 0, last_email_sign_in_at = null where id = $1', [a.id]);
      await endSessions({ accountId: a.id, deviceKeyId: s.deviceKeyId }, 'pin_failures');
      await auditControl(ctl, { councilId: a.council_id, accountId: a.id, actor: actorOf(a), action: 'unlock.locked', entity: 'device', entityId: s.deviceKeyId });
      throw new HttpError(401, 'email_login_required', 'Too many wrong tries. Sign in with your email and password.');
    }
    const left = PIN_TRIES - failures;
    await auditControl(ctl, { councilId: a.council_id, accountId: a.id, actor: actorOf(a), action: 'unlock.failed', entity: 'device', entityId: s.deviceKeyId, data: { triesLeft: left } });
    throw new HttpError(403, 'pin', `Officer number or PIN is incorrect. ${left} ${left === 1 ? 'try' : 'tries'} left.`);
  });

  /** Whether accounts are on (after the data move); the console offers account sign-in when they are. */
  r.on('GET', '/api/auth/accounts', async () => ({ enabled: true, handsetSignIn: o.handsetSignIn === true }));

  r.on('POST', '/api/auth/logout', async (c) => {
    const s = await session(c, { allowPasswordChange: true });
    await endSessions({ tokenHash: s.tokenHash }, 'sign_out');
    await auditControl(ctl, { councilId: s.account.council_id, accountId: s.account.id, actor: actorOf(s.account), action: 'logout' });
    return { ok: true };
  });

  r.on('GET', '/api/auth/session', async (c) => {
    const s = await session(c, { allowPasswordChange: true });
    return { account: accountView(s.account), contexts: await contextView(s.grants) };
  });

  r.on('GET', '/api/auth/contexts', async (c) => {
    const s = await session(c, { allowPasswordChange: true });
    return { contexts: await contextView(s.grants) };
  });

  r.on('POST', '/api/auth/change-password', async (c) => {
    const s = await session(c, { allowPasswordChange: true });
    const b = await c.body<{ currentPassword?: unknown; newPassword?: unknown }>();
    allow(clientAddress(c), `password-change:${s.tokenHash}`, now());
    const problem = passwordProblem(b.newPassword);
    if (problem) throw new HttpError(422, 'password', problem);
    if (b.newPassword === b.currentPassword) throw new HttpError(422, 'password', 'Choose a password different from the current one.');
    if (!(await verifyOrBurn(str(b.currentPassword, 256), s.account.password_hash))) throw new HttpError(400, 'password', 'The current password is incorrect.');
    await ctl.query('update accounts set password_hash = $2, must_change_password = false where id = $1', [s.account.id, await hashPassword(b.newPassword as string)]);
    const ended = await endSessions({ accountId: s.account.id }, 'password_changed', s.tokenHash);
    await auditControl(ctl, { councilId: s.account.council_id, accountId: s.account.id, actor: actorOf(s.account), action: 'password.changed', data: { endedSessions: ended } });
    return { ok: true, endedSessions: ended };
  });

  /* ───────────── account management: compliance leads (D18) ───────────── */

  const inCouncil = async (lead_: Resolved, id: string) => {
    const a = (await ctl.query<Account>('select * from accounts where id = $1 and council_id = $2', [id, lead_.account.council_id])).rows[0];
    if (!a) throw new HttpError(404, 'not_found', 'No such account in your council.');
    return a;
  };
  const grantable = async (councilId: string, ids: unknown): Promise<string[]> => {
    const list = Array.isArray(ids) ? ids.map((x) => str(x, 64).toLowerCase()).filter(Boolean) : [];
    for (const id of list) if (byId.get(id)?.councilId !== councilId) throw new HttpError(422, 'context', 'A grant must name a context of your council.');
    return [...new Set(list)];
  };

  r.on('GET', '/api/accounts', async (c) => {
    const s = await lead(c);
    const rows = await ctl.query<Account & { grants: { id: string; contextId: string; endsAt: string | null }[] | null; last_email_sign_in_at: Date | null; governance: boolean }>(
      `select a.*, (select json_agg(json_build_object('id', g.id, 'contextId', g.context_id, 'endsAt', g.ends_at) order by g.created_at)
                      from context_grants g where g.account_id = a.id and g.revoked_at is null and (g.ends_at is null or g.ends_at > now())) as grants,
              exists (select 1 from governance_grants v where v.account_id = a.id and v.revoked_at is null) as governance
         from accounts a where a.council_id = $1 order by a.active desc, a.name`,
      [s.account.council_id],
    );
    const contexts = await contextView([...byId.values()].filter((x) => x.councilId === s.account.council_id).map((x) => x.id));
    return { accounts: rows.rows.map((a) => ({ ...accountView(a), lastEmailSignInAt: a.last_email_sign_in_at, grants: a.grants ?? [], governance: a.governance })), contexts };
  });

  r.on('POST', '/api/accounts', async (c) => {
    const s = await lead(c);
    const b = await c.body<Record<string, unknown>>();
    const email = str(b.email, 200).trim().toLowerCase();
    const name = str(b.name, 120).trim();
    const role = str(b.role, 20) as AccountRole;
    const tier = role === 'SUPERVISOR' ? str(b.roleTier, 20) : '';
    const badge = str(b.badgeNumber, 12).trim() || null;
    const team = str(b.team, 40).trim() || null;
    if (!/^[^@\s]+@[^@\s]+$/.test(email) || !name) throw new HttpError(422, 'invalid', 'Email and name are required.');
    if (!ROLES.includes(role) || (role === 'SUPERVISOR' && !(TIERS as readonly string[]).includes(tier))) throw new HttpError(422, 'invalid', 'Choose a role (and a supervisor tier).');
    if (role === 'OFFICER' && !badge) throw new HttpError(422, 'invalid', 'An officer needs a badge number.');
    if (badge && !/^\d{1,12}$/.test(badge)) throw new HttpError(422, 'invalid', 'A badge number is 1 to 12 digits.');
    const contexts = await grantable(s.account.council_id, b.contextIds);
    if (!contexts.length) throw new HttpError(422, 'context', 'Choose at least one context.');
    const temp = temporaryPassword();
    const created = (await ctl.query<Account>(
      `insert into accounts (council_id, email, badge_number, name, role, role_tier, team, password_hash, must_change_password, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,true,$9) returning *`,
      [s.account.council_id, email, badge, name, role, tier || null, team, await hashPassword(temp), actorOf(s.account)],
    )).rows[0]!;
    for (const id of contexts) await ctl.query('insert into context_grants (account_id, context_id, granted_by) values ($1,$2,$3)', [created.id, id, actorOf(s.account)]);
    await linkEverywhere(created);
    await auditControl(ctl, { councilId: s.account.council_id, accountId: s.account.id, actor: actorOf(s.account), action: 'account.created', entity: 'account', entityId: created.id, data: { role, roleTier: tier || null, contexts } });
    // Shown once to the compliance lead, who hands it over; it must be changed at the next sign-in (D33).
    return { account: accountView(created), temporaryPassword: temp };
  });

  r.on('POST', '/api/accounts/:id/reset-password', async (c) => {
    const s = await lead(c);
    const a = await inCouncil(s, c.params.id!);
    const temp = temporaryPassword();
    await ctl.query('update accounts set password_hash = $2, must_change_password = true where id = $1', [a.id, await hashPassword(temp)]);
    const ended = await endSessions({ accountId: a.id }, 'password_reset');
    await auditControl(ctl, { councilId: a.council_id, accountId: s.account.id, actor: actorOf(s.account), action: 'password.reset', entity: 'account', entityId: a.id, data: { endedSessions: ended } });
    return { temporaryPassword: temp };
  });

  r.on('POST', '/api/accounts/:id/reset-pin', async (c) => {
    const s = await lead(c);
    const a = await inCouncil(s, c.params.id!);
    await ctl.query('update accounts set pin_hash = null, pin_set_at = null, pin_failures = 0 where id = $1', [a.id]);
    const ended = await endSessions({ accountId: a.id }, 'pin_reset');
    await auditControl(ctl, { councilId: a.council_id, accountId: s.account.id, actor: actorOf(s.account), action: 'pin.reset', entity: 'account', entityId: a.id, data: { endedSessions: ended } });
    return { ok: true };
  });

  /* ───────────── handset assignment (D51): compliance leads ───────────── */

  r.on('GET', '/api/accounts/handsets', async (c) => {
    const s = await lead(c);
    const rows = await ctl.query(
      `select d.device_key_id as "keyId", d.account_id as "accountId", a.name, a.badge_number as "badgeNumber", d.assigned_at as "assignedAt", d.assigned_by as "assignedBy"
         from device_assignments d join accounts a on a.id = d.account_id where d.council_id = $1 order by a.name, d.assigned_at`,
      [s.account.council_id],
    );
    return { assignments: rows.rows };
  });

  // Reassign a handset to another account, or release it (accountId null) so the next sign-in
  // claims it. Either way the sessions on that handset end.
  r.on('POST', '/api/accounts/handsets/:keyId/assign', async (c) => {
    const s = await lead(c);
    const keyId = str(c.params.keyId, 64).trim();
    const b = await c.body<{ accountId?: unknown }>();
    let to: Account | null = null;
    if (b.accountId !== null) {
      if (typeof b.accountId !== 'string' || !/^[0-9a-f-]{36}$/i.test(b.accountId)) throw new HttpError(422, 'invalid', 'Name an account, or null to release the handset.');
      to = await inCouncil(s, b.accountId);
      if (!to.active) throw new HttpError(422, 'invalid', 'That account is disabled.');
    }
    // One transaction, the council checked in each write: a handset claimed meanwhile by another
    // council's sign-in is never taken over or released from here. Audit once the client is back.
    const council = s.account.council_id;
    const tx = await ctl.connect();
    let before: { account_id: string } | undefined;
    let done = false;
    let foreign = false;
    let ended: string[] = [];
    try {
      await tx.query('begin');
      const held = (await tx.query<{ account_id: string; council_id: string }>('select account_id, council_id from device_assignments where device_key_id = $1 for update', [keyId])).rows[0];
      foreign = !!held && held.council_id !== council;
      if (!foreign) {
        before = held;
        done = to
          ? !!(await tx.query(
            `insert into device_assignments (device_key_id, account_id, council_id, assigned_by) values ($1,$2,$3,$4)
             on conflict (device_key_id) do update set account_id = excluded.account_id, assigned_at = now(), assigned_by = excluded.assigned_by
               where device_assignments.council_id = excluded.council_id
             returning device_key_id`,
            [keyId, to.id, council, actorOf(s.account)],
          )).rows[0]
          : !!held && !!(await tx.query('delete from device_assignments where device_key_id = $1 and council_id = $2 returning device_key_id', [keyId, council])).rows[0];
      }
      // End the handset's sessions in the same transaction, while the assignment row is locked: a
      // sign-in waiting on that row then gets in only afterwards (its session survives), and a
      // released key can't be claimed by another council before these sessions end.
      if (done) ended = await endSessionsVia(tx, { deviceKeyId: keyId }, 'device_reassigned');
      await tx.query(done ? 'commit' : 'rollback');
    } catch (e) {
      await tx.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      tx.release();
    }
    // A conflict with another council's claim (made meanwhile) leaves `done` false too.
    if (!done) throw new HttpError(404, 'not_found', to || foreign ? 'No such handset in your council.' : 'That handset is not assigned.');
    forgetLocations(ended);
    await auditControl(ctl, { councilId: s.account.council_id, accountId: s.account.id, actor: actorOf(s.account), action: to ? 'device.reassigned' : 'device.released', entity: 'device', entityId: keyId, data: { from: before?.account_id ?? null, to: to?.id ?? null, endedSessions: ended.length } });
    return { keyId, accountId: to?.id ?? null };
  });

  r.on('POST', '/api/accounts/:id/active', async (c) => {
    const s = await lead(c);
    const a = await inCouncil(s, c.params.id!);
    const { active } = await c.body<{ active?: unknown }>();
    if (typeof active !== 'boolean') throw new HttpError(422, 'invalid', 'active must be true or false.');
    if (!active && a.id === s.account.id) throw new HttpError(422, 'invalid', 'You cannot disable your own account.');
    await ctl.query(active ? 'update accounts set active = true, disabled_at = null, disabled_by = null where id = $1' : 'update accounts set active = false, disabled_at = now(), disabled_by = $2 where id = $1', active ? [a.id] : [a.id, actorOf(s.account)]);
    if (active) await linkEverywhere({ ...a, active: true });
    else {
      await endSessions({ accountId: a.id }, 'account_disabled');
      await unlink(a.id, [...byId.keys()]);
    }
    await auditControl(ctl, { councilId: a.council_id, accountId: s.account.id, actor: actorOf(s.account), action: active ? 'account.enabled' : 'account.disabled', entity: 'account', entityId: a.id });
    return { active };
  });

  r.on('POST', '/api/accounts/:id/grants', async (c) => {
    const s = await lead(c);
    const a = await inCouncil(s, c.params.id!);
    const b = await c.body<{ contextId?: unknown; endsAt?: unknown }>();
    const [contextId] = await grantable(a.council_id, [b.contextId]);
    if (!contextId) throw new HttpError(422, 'context', 'Name a context.');
    const endsAt = typeof b.endsAt === 'number' && b.endsAt > now() ? new Date(b.endsAt) : null;
    const g = await ctl.query<{ id: string }>(
      `insert into context_grants (account_id, context_id, ends_at, granted_by) values ($1,$2,$3,$4)
       on conflict (account_id, context_id) where revoked_at is null do update set ends_at = excluded.ends_at returning id`,
      [a.id, contextId, endsAt, actorOf(s.account)],
    );
    if (a.active) await linkStaff(byId.get(contextId)!.db, a, byId.get(contextId)!.branchKey);
    await auditControl(ctl, { councilId: a.council_id, accountId: s.account.id, actor: actorOf(s.account), action: 'grant.given', entity: 'account', entityId: a.id, data: { contextId, endsAt } });
    return { id: g.rows[0]!.id };
  });

  r.on('POST', '/api/accounts/:id/grants/:grantId/revoke', async (c) => {
    const s = await lead(c);
    const a = await inCouncil(s, c.params.id!);
    const g = await ctl.query<{ context_id: string }>('update context_grants set revoked_at = now(), revoked_by = $3 where id = $1 and account_id = $2 and revoked_at is null returning context_id', [c.params.grantId, a.id, actorOf(s.account)]);
    const contextId = g.rows[0]?.context_id;
    if (!contextId) throw new HttpError(404, 'not_found', 'No such open grant.');
    if (!(await grantsOf(ctl, a.id)).includes(contextId)) {
      locations.get(contextId)?.clear(a.id);
      await unlink(a.id, [contextId]);
    }
    await auditControl(ctl, { councilId: a.council_id, accountId: s.account.id, actor: actorOf(s.account), action: 'grant.revoked', entity: 'account', entityId: a.id, data: { contextId } });
    return { ok: true };
  });

  /*
   * WS2 part A2: governance and audit staff search sightings in every branch of their own council.
   * A compliance lead gives or revokes the grant, never for another council's account; both audited.
   */
  r.on('POST', '/api/accounts/:id/governance', async (c) => {
    const s = await lead(c);
    const a = await inCouncil(s, c.params.id!);
    const { on } = await c.body<{ on?: unknown }>();
    if (typeof on !== 'boolean') throw new HttpError(422, 'invalid', 'on must be true or false.');
    const changed = on
      ? (await ctl.query('insert into governance_grants (account_id, granted_by) values ($1, $2) on conflict (account_id) where revoked_at is null do nothing', [a.id, actorOf(s.account)])).rowCount
      : (await ctl.query('update governance_grants set revoked_at = now(), revoked_by = $2 where account_id = $1 and revoked_at is null', [a.id, actorOf(s.account)])).rowCount;
    if (changed) await auditControl(ctl, { councilId: a.council_id, accountId: s.account.id, actor: actorOf(s.account), action: on ? 'governance.given' : 'governance.revoked', entity: 'account', entityId: a.id });
    return { governance: on };
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    try {
      const m = r.match(req.method ?? 'GET', url.pathname);
      if (m === 'method') throw new HttpError(405, 'method', 'Method not allowed.');
      if (!m) throw new HttpError(404, 'not_found', 'No such endpoint.');
      let cached: Buffer | null = null;
      const ctx: Ctx = {
        req, res, url, params: m.params,
        raw: async (limit) => (cached ??= await checkSignedBody(req, await readBody(req, limit))),
        body: async <T>() => {
          const buf = (cached ??= await checkSignedBody(req, await readBody(req, 64 * 1024)));
          if (!buf.length) return {} as T;
          try { return JSON.parse(buf.toString('utf8')) as T; } catch { throw new HttpError(400, 'json', 'Body is not valid JSON.'); }
        },
      };
      send(res, 200, (await m.handler(ctx)) ?? { ok: true });
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.code, message: e.message, ...(e.details !== undefined ? { details: e.details } : {}) });
      if ((e as { code?: string }).code === '23505') return send(res, 409, { error: 'conflict', message: 'An account with that email or badge number already exists.' });
      if ((e as { status?: number }).status === 503) return send(res, 503, { error: 'busy', message: (e as Error).message });
      console.error('[identity]', e);
      return send(res, 500, { error: 'server', message: 'Internal error.' });
    }
  }

  return {
    handle,
    resolve,
    deviceCouncil,
    locationAccess,
    locationsFor: (contextId: string) => locations.get(contextId),
    endSessions,
    countLegacy,
    flush,
    audit: (e: Parameters<typeof auditControl>[1]) => auditControl(ctl, e),
    /** The council's own events (sign-in, PIN, accounts, handsets), newest first, for the compliance lead's console Audit. */
    async councilAudit(councilId: string, limit: number): Promise<CouncilAuditRow[]> {
      const rows = await ctl.query<{ at: Date; actor: string; action: string; entity: string; entity_id: string; data: unknown }>(
        'select at, actor, action, entity, entity_id, data from audit_log where council_id = $1 order by id desc limit $2', [councilId, limit]);
      return rows.rows.map((r) => ({ at: r.at.toISOString(), actor: r.actor, role: '', action: r.action, entity: r.entity, entity_id: r.entity_id, data: r.data }));
    },
    /**
     * One person's trail, as CommandMAPS shows it in the Directory: what was done to their account
     * (created, password and PIN resets, branches, disabled) and their own sign-ins, unlocks and
     * handset claims. Not what they did to others. Newest first, within the council.
     */
    async accountAudit(councilId: string, accountId: string, limit: number): Promise<CouncilAuditRow[]> {
      const rows = await ctl.query<{ at: Date; actor: string; action: string; entity: string; entity_id: string; data: unknown }>(
        `select at, actor, action, entity, entity_id, data from audit_log
          where council_id = $1 and ((entity = 'account' and entity_id = $2) or (account_id::text = $2 and entity in ('', 'device')))
          order by id desc limit $3`, [councilId, accountId, limit]);
      return rows.rows.map((r) => ({ at: r.at.toISOString(), actor: r.actor, role: '', action: r.action, entity: r.entity, entity_id: r.entity_id, data: r.data }));
    },
    /**
     * WS2 part A2: the branches an account may search sightings in across its council: every active
     * context of its own council that this server serves, or null without an open governance grant
     * (or a disabled account). Checked on each request, so a revoke takes effect at once.
     */
    async governanceBranches(accountId: string): Promise<GovernanceBranch[] | null> {
      const rows = await ctl.query<{ id: string; schema_name: string; key: string; name: string; council_id: string }>(
        `select x.id, x.schema_name, b.key, b.name, x.council_id
           from accounts a
           join governance_grants v on v.account_id = a.id and v.revoked_at is null
           join contexts x on x.council_id = a.council_id and x.status = 'active'
           join branches b on b.id = x.branch_id
          where a.id = $1 and a.active
          order by b.name, b.key`,
        [accountId],
      );
      const out = rows.rows.filter((x) => byId.get(x.id)?.councilId === x.council_id).map((x) => ({ contextId: x.id, schema: x.schema_name, key: x.key, name: x.name }));
      return out.length ? out : null;
    },
    /** Stop the legacy-use timer and write what is pending. */
    async close() {
      clearInterval(expiry);
      if (timer) clearInterval(timer);
      await flush();
    },
  };
}

export type Identity = ReturnType<typeof createIdentity>;
export type GovernanceBranch = { contextId: string; schema: string; key: string; name: string };
export type CouncilAuditRow = { at: string; actor: string; role: string; action: string; entity: string; entity_id: string; data: unknown };
