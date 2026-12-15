/**
 * WS4 S1b: duty sign-on and sign-off (D14, D24, D32, D35; WS4-S1-plan.md §5). Route names follow
 * the CivicMAPS rebuild. Duty needs a signed-in account: a legacy handset (D25) has no duty state.
 * Hosted (D34), the host keeps duty and these routes are not served.
 */
import { HttpError, MANAGER_ROLES, num, str, type Ctx, type Router, type StaffRole } from './http';
import type { Db } from './db';
import type { Principal } from './principal';

interface Helpers {
  hosted: boolean;
  locationAccess?: import('./identity').Identity['locationAccess'];
  principal: (c: Ctx) => Principal | undefined;
  deviceAuth: (c: Ctx) => Promise<unknown>;
  staffAuth: (c: Ctx, roles?: readonly StaffRole[]) => Promise<NonNullable<Ctx['staff']>>;
  audit: (c: Ctx, action: string, entity: string, id: string, data?: unknown) => Promise<unknown>;
  onSignOff?: (e: { accountId: string; tokenHash?: string }) => Promise<void>;
}

interface DutyRow { id: string; staff_id: string; status: 'on' | 'off'; signed_on_at: Date; declared_end_at: Date | null; signed_off_at: Date | null }
const view = (d: DutyRow | undefined) => ({
  status: d?.status === 'on' ? 'on' : 'off',
  session: d ? { id: d.id, signedOnAt: d.signed_on_at.getTime(), declaredEndAt: d.declared_end_at?.getTime() ?? null, signedOffAt: d.signed_off_at?.getTime() ?? null } : null,
});

/** Who is on duty right now: staff with an account by their duty session; staff without one by today's roster (D35). */
export const ON_DUTY_SQL = `((s.account_id is not null and exists (select 1 from duty_sessions d where d.staff_id = s.id and d.status = 'on'))
   or (s.account_id is null and exists (select 1 from shifts h where h.staff_id = s.id and h.day = $1)))`;

export function registerDuty(r: Router, db: Db, h: Helpers): void {
  const notHosted = () => { if (h.hosted) throw new HttpError(404, 'not_found', 'Duty is kept by CivicMAPS.'); };

  /** The signed-in account's roster row in this context. Handsets also present the device token. */
  async function me(c: Ctx): Promise<{ staffId: string; p: Principal }> {
    notHosted();
    const p = h.principal(c);
    if (!p) throw new HttpError(401, 'sign_in', 'Sign in to go on duty.');
    if (c.req.headers['x-device-key']) await h.deviceAuth(c);
    const row = (await db.query<{ id: string }>('select id from staff where account_id = $1 and active', [p.userId])).rows[0];
    if (!row) throw new HttpError(403, 'staff', 'Your account is not on this context\'s roster.');
    return { staffId: row.id, p };
  }
  const latest = async (staffId: string) =>
    (await db.query<DutyRow>('select * from duty_sessions where staff_id = $1 order by (status = \'on\') desc, signed_on_at desc limit 1', [staffId])).rows[0];

  async function signOn(c: Ctx, staffId: string, by: string): Promise<DutyRow> {
    const b = await c.body<{ declaredEndAt?: unknown }>();
    const end = num(b.declaredEndAt);
    const declared = end && end > Date.now() && end - Date.now() <= 16 * 3600_000 ? new Date(end) : null;
    const ins = await db.query<DutyRow>(
      `insert into duty_sessions (staff_id, device_key_id, signed_on_by, declared_end_at) values ($1,$2,$3,$4)
       on conflict (staff_id) where status = 'on' do nothing returning *`,
      [staffId, str(c.req.headers['x-device-key'], 64) || null, by, declared],
    );
    if (ins.rows[0]) await h.audit(c, 'duty_sign_on', 'staff', staffId, { by, declaredEndAt: declared });
    return ins.rows[0] ?? (await latest(staffId))!;
  }
  async function signOff(c: Ctx, staffId: string, by: string): Promise<DutyRow | undefined> {
    const up = await db.query<DutyRow>("update duty_sessions set status = 'off', signed_off_at = now(), signed_off_by = $2 where staff_id = $1 and status = 'on' returning *", [staffId, by]);
    if (up.rows[0]) await h.audit(c, 'duty_sign_off', 'staff', staffId, { by });
    return up.rows[0] ?? (await latest(staffId));
  }

  // The directory is a picker only. A directory entry never grants a position read.
  r.on('GET', '/api/duty/peers', async (c) => {
    notHosted();
    if (!h.locationAccess) throw new HttpError(404, 'not_found', 'Location directory unavailable.');
    const p = h.principal(c);
    if (!p?.session) throw new HttpError(401, 'sign_in', 'Sign in to view duty peers.');
    if (p.role === 'OFFICER') {
      await h.deviceAuth(c);
      if (!p.session.deviceKeyId || p.session.deviceKeyId !== c.device?.keyId) {
        throw new HttpError(403, 'device_key', 'Use your signed-in handset.');
      }
    } else {
      await h.staffAuth(c);
    }
    const { branch, accounts } = await h.locationAccess(p.contextId);
    const { rows } = await db.query<{ id: string; name: string; officerNumber: string | null; self: boolean }>(
      `select s.id, s.name, s.officer_number as "officerNumber", s.account_id = $1 as self
         from staff s join duty_sessions d on d.staff_id = s.id and d.status = 'on'
        where s.active and s.branch = $2 and s.account_id = any($3::uuid[])
          and (s.role = 'officer' or s.account_id = $1)
          and ($4::text is null or exists (
            select 1 from devices where key_id = $4 and account_id = $1 and status = 'approved'
          ))
        order by s.name, s.id`,
      [p.userId, branch, accounts, p.session.deviceKeyId],
    );
    if (!rows.some(row => row.self)) throw new HttpError(403, 'duty', 'Active duty and current access required.');
    return { peers: rows.filter(row => !row.self).map(({ id, name, officerNumber }) => ({ id, name, officerNumber })) };
  });

  r.on('GET', '/api/duty/me', async (c) => view(await latest((await me(c)).staffId)));
  r.on('POST', '/api/duty/me/sign-on', async (c) => {
    const { staffId, p } = await me(c);
    return view(await signOn(c, staffId, `${p.name} (${staffId})`));
  });
  r.on('POST', '/api/duty/me/sign-off', async (c) => {
    const { staffId, p } = await me(c);
    const out = view(await signOff(c, staffId, `${p.name} (${staffId})`));
    // D32: signing off ends this session (the handset signs in again for the next duty).
    await h.onSignOff?.({ accountId: p.userId, tokenHash: p.session?.tokenHash });
    return out;
  });

  const officer = async (c: Ctx) => {
    notHosted();
    const sup = await h.staffAuth(c, MANAGER_ROLES);
    const row = (await db.query<{ id: string; account_id: string | null }>('select id, account_id from staff where id = $1 and active', [c.params.officerId])).rows[0];
    if (!row) throw new HttpError(404, 'not_found', 'No such staff member.');
    if (!row.account_id) throw new HttpError(422, 'no_account', 'Duty is for staff with an account; this one is on the roster only.');
    return { sup, row };
  };
  r.on('POST', '/api/duty/officers/:officerId/sign-on', async (c) => {
    const { sup, row } = await officer(c);
    return view(await signOn(c, row.id, `${sup.name} (${sup.id})`));
  });
  r.on('POST', '/api/duty/officers/:officerId/sign-off', async (c) => {
    const { sup, row } = await officer(c);
    const out = view(await signOff(c, row.id, `${sup.name} (${sup.id})`));
    await h.onSignOff?.({ accountId: row.account_id! });
    return out;
  });

  /** Console: everyone on the roster with their duty (or, without an account, today's roster). */
  r.on('GET', '/api/console/duty', async (c) => {
    notHosted();
    await h.staffAuth(c);
    const rows = await db.query(
      `select s.id, s.name, s.role, s.team, s.officer_number as "officerNumber", s.account_id is not null as "hasAccount",
              d.id as "dutyId", d.signed_on_at as "signedOnAt", d.declared_end_at as "declaredEndAt"
         from staff s left join duty_sessions d on d.staff_id = s.id and d.status = 'on'
        where s.active order by (d.id is null), s.role, s.name`,
    );
    return { staff: rows.rows };
  });
}
