/**
 * WS4 S1b: duty sign-on and sign-off (D14, D24, D32, D35; WS4-S1-plan.md §5). Route names follow
 * the CivicMAPS rebuild. Duty needs a signed-in account: a legacy handset (D25) has no duty state.
 * Hosted (D34), the host keeps duty and these routes are not served.
 */
import { CONSOLE_ROLES, HttpError, num, str, type Ctx, type Router, type StaffRole } from './http';
import type { Db } from './db';
import type { Principal } from './principal';

interface Helpers {
  hosted: boolean;
  locationAccess?: import('./identity').Identity['locationAccess'];
  principal: (c: Ctx) => Principal | undefined;
  deviceAuth: (c: Ctx) => Promise<unknown>;
  staffAuth: (c: Ctx, roles?: readonly StaffRole[]) => Promise<NonNullable<Ctx['staff']>>;
  audit: (c: Ctx, action: string, entity: string, id: string, data?: unknown, self?: { actor: string; role: string }) => Promise<unknown>;
  onSignOff?: (e: { accountId: string; tokenHash?: string }) => Promise<void>;
  /** The council day (YYYY-MM-DD), for the transitional Roster tick. */
  today?: () => string;
}

type Source = 'handset' | 'console' | 'radio';
/** Who acted, for the audit, when it is the person themselves. */
type Self = { actor: string; role: string };
interface DutyRow {
  id: string; staff_id: string; status: 'on' | 'off'; signed_on_at: Date; signed_on_by: string; declared_end_at: Date | null; signed_off_at: Date | null;
  availability: 'available' | 'unavailable'; availability_since: Date; availability_note: string | null; availability_by: string | null;
  sign_on_source: Source; sign_on_note: string | null; sign_off_source: string | null;
}
/**
 * D52: on duty is Code 2 (available) or Code 26 (unavailable: still alerted for Code 1 and the hot
 * list, not given service requests). `code` is what the handset chip and the console show.
 */
const view = (d: DutyRow | undefined) => {
  const on = d?.status === 'on';
  return {
    status: on ? 'on' : 'off',
    code: !on ? 'off' : d.availability === 'unavailable' ? 'code26' : 'code2',
    session: d ? {
      id: d.id, signedOnAt: d.signed_on_at.getTime(), declaredEndAt: d.declared_end_at?.getTime() ?? null, signedOffAt: d.signed_off_at?.getTime() ?? null,
      source: d.sign_on_source, signedOnBy: d.signed_on_by, note: d.sign_on_note,
      availability: d.availability, availabilitySince: d.availability_since.getTime(), availabilityNote: d.availability_note,
    } : null,
  };
};
/** A short free-text note (a radio call's reason, a Code 26 reason). */
const noteOf = (v: unknown) => str(v, 200).trim() || null;
/** Handset (device key present) or the person themselves in the console. */
const selfSource = (c: Ctx): Source => (c.req.headers['x-device-key'] ? 'handset' : 'console');

/** Who is on duty right now: staff with an account by their duty session; staff without one by today's roster (D35). */
/**
 * On duty: a Code 2 or Code 26 session, for anyone (D52; dispatch logs it by radio for staff with no
 * account). Until the old console with its Roster tick is switched off (console WS1 step 6), a
 * roster-only member ticked for today still counts, so live soft Code 1 routing is unchanged.
 */
export const ON_DUTY_SQL = `(exists (select 1 from duty_sessions d where d.staff_id = s.id and d.status = 'on')
   or (s.account_id is null and exists (select 1 from shifts h where h.staff_id = s.id and h.day = $1)))`;

export function registerDuty(r: Router, db: Db, h: Helpers): void {
  const notHosted = () => { if (h.hosted) throw new HttpError(404, 'not_found', 'Duty is kept by CivicMAPS.'); };

  /** The signed-in account's roster row in this context. Handsets also present the device token. */
  async function me(c: Ctx): Promise<{ staffId: string; p: Principal; self: Self }> {
    notHosted();
    const p = h.principal(c);
    if (!p) throw new HttpError(401, 'sign_in', 'Sign in to go on duty.');
    if (c.req.headers['x-device-key']) await h.deviceAuth(c);
    const row = (await db.query<{ id: string; role: string }>('select id, role from staff where account_id = $1 and active', [p.userId])).rows[0];
    if (!row) throw new HttpError(403, 'staff', 'Your account is not on this context\'s roster.');
    // From a handset there is no console staff member on the request: audit the person themselves.
    return { staffId: row.id, p, self: { actor: `${p.name} (${row.id})`, role: row.role } };
  }
  const latest = async (staffId: string) =>
    (await db.query<DutyRow>('select * from duty_sessions where staff_id = $1 order by (status = \'on\') desc, signed_on_at desc limit 1', [staffId])).rows[0];

  async function signOn(c: Ctx, staffId: string, by: string, source: Source, self?: Self): Promise<DutyRow> {
    const b = await c.body<{ declaredEndAt?: unknown; note?: unknown }>();
    const end = num(b.declaredEndAt);
    const declared = end && end > Date.now() && end - Date.now() <= 16 * 3600_000 ? new Date(end) : null;
    const note = noteOf(b.note);
    const ins = await db.query<DutyRow>(
      `insert into duty_sessions (staff_id, device_key_id, signed_on_by, declared_end_at, sign_on_source, sign_on_note) values ($1,$2,$3,$4,$5,$6)
       on conflict (staff_id) where status = 'on' do nothing returning *`,
      [staffId, source === 'handset' ? str(c.req.headers['x-device-key'], 64) || null : null, by, declared, source, note],
    );
    if (ins.rows[0]) await h.audit(c, 'duty_sign_on', 'staff', staffId, { by, source, note, declaredEndAt: declared }, self);
    return ins.rows[0] ?? (await latest(staffId))!;
  }
  async function signOff(c: Ctx, staffId: string, by: string, source: Source, self?: Self): Promise<DutyRow | undefined> {
    const note = noteOf((await c.body<{ note?: unknown }>()).note);
    const up = await db.query<DutyRow>(
      "update duty_sessions set status = 'off', signed_off_at = now(), signed_off_by = $2, sign_off_source = $3, sign_off_note = $4 where staff_id = $1 and status = 'on' returning *",
      [staffId, by, source, note],
    );
    if (up.rows[0]) await h.audit(c, 'duty_sign_off', 'staff', staffId, { by, source, note }, self);
    // A sign-off also ends today's tick from the old console's Roster, or ON_DUTY_SQL would keep a
    // roster-only member on duty (and receiving soft Code 1) after they signed off.
    const day = h.today?.();
    if (day && (await db.query('delete from shifts where staff_id = $1 and day = $2', [staffId, day])).rowCount) {
      await h.audit(c, 'shift_removed', 'staff', staffId, { day, by, source, reason: 'sign_off' }, self);
    }
    return up.rows[0] ?? (await latest(staffId));
  }
  /** Code 26 on (unavailable) or off (back to Code 2). Only while on duty. */
  async function code26(c: Ctx, staffId: string, by: string, source: Source, self?: Self): Promise<DutyRow> {
    const b = await c.body<{ on?: unknown; note?: unknown }>();
    if (typeof b.on !== 'boolean') throw new HttpError(422, 'invalid', 'on must be true or false.');
    const availability = b.on ? 'unavailable' : 'available';
    const note = b.on ? noteOf(b.note) : null;
    const up = await db.query<DutyRow>(
      `update duty_sessions set availability = $2, availability_since = case when availability = $2 then availability_since else now() end,
              availability_note = $3, availability_by = $4
        where staff_id = $1 and status = 'on' returning *`,
      [staffId, availability, note, by],
    );
    if (!up.rows[0]) throw new HttpError(409, 'off_duty', 'Sign on for duty first.');
    await h.audit(c, b.on ? 'duty_code26' : 'duty_code2', 'staff', staffId, { by, source, note }, self);
    return up.rows[0];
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
    const { self, members } = await h.locationAccess(p);
    // Never serialize internal account IDs or duty handles into the picker.
    return { peers: members.filter(row => row.officer && row.account !== self.account)
      .map(({ id, name, officerNumber }) => ({ id, name, officerNumber })) };
  });

  r.on('GET', '/api/duty/me', async (c) => view(await latest((await me(c)).staffId)));
  r.on('POST', '/api/duty/me/sign-on', async (c) => {
    const { staffId, p, self } = await me(c);
    return view(await signOn(c, staffId, `${p.name} (${staffId})`, selfSource(c), self));
  });
  r.on('POST', '/api/duty/me/code26', async (c) => {
    const { staffId, p, self } = await me(c);
    return view(await code26(c, staffId, `${p.name} (${staffId})`, selfSource(c), self));
  });
  r.on('POST', '/api/duty/me/sign-off', async (c) => {
    const { staffId, p, self } = await me(c);
    const out = view(await signOff(c, staffId, `${p.name} (${staffId})`, selfSource(c), self));
    // D32: signing off ends this session (the handset signs in again for the next duty).
    await h.onSignOff?.({ accountId: p.userId, tokenHash: p.session?.tokenHash });
    return out;
  });

  // D52: by radio. Dispatch or a supervisor logs a Code 2, Code 26 or sign-off for someone else
  // (no handset, a flat battery); the source and the note are kept and audited.
  const officer = async (c: Ctx) => {
    notHosted();
    const sup = await h.staffAuth(c, CONSOLE_ROLES);
    const row = (await db.query<{ id: string; account_id: string | null }>('select id, account_id from staff where id = $1 and active', [c.params.officerId])).rows[0];
    if (!row) throw new HttpError(404, 'not_found', 'No such staff member.');
    return { sup, row };
  };
  const radio = (row: { id: string }, sup: { id: string }): Source => (row.id === sup.id ? 'console' : 'radio');
  r.on('POST', '/api/duty/officers/:officerId/sign-on', async (c) => {
    const { sup, row } = await officer(c);
    return view(await signOn(c, row.id, `${sup.name} (${sup.id})`, radio(row, sup)));
  });
  r.on('POST', '/api/duty/officers/:officerId/code26', async (c) => {
    const { sup, row } = await officer(c);
    return view(await code26(c, row.id, `${sup.name} (${sup.id})`, radio(row, sup)));
  });
  r.on('POST', '/api/duty/officers/:officerId/sign-off', async (c) => {
    const { sup, row } = await officer(c);
    const out = view(await signOff(c, row.id, `${sup.name} (${sup.id})`, radio(row, sup)));
    if (row.account_id) await h.onSignOff?.({ accountId: row.account_id });
    return out;
  });

  /** Console: everyone on the roster with their duty, and roster-only staff ticked today in the old console. */
  r.on('GET', '/api/console/duty', async (c) => {
    notHosted();
    await h.staffAuth(c);
    const rows = await db.query(
      `select s.id, s.name, s.role, s.team, s.officer_number as "officerNumber", s.account_id is not null as "hasAccount",
              d.id as "dutyId", d.signed_on_at as "signedOnAt", d.declared_end_at as "declaredEndAt",
              case when d.id is null then 'off' when d.availability = 'unavailable' then 'code26' else 'code2' end as code,
              d.sign_on_source as "source", d.signed_on_by as "signedOnBy", d.sign_on_note as "note",
              d.availability_since as "availabilitySince", d.availability_note as "availabilityNote", d.availability_by as "availabilityBy",
              (select max(o.signed_off_at) from duty_sessions o where o.staff_id = s.id and o.status = 'off') as "lastSignedOffAt",
              (d.id is null and s.account_id is null and exists (select 1 from shifts h where h.staff_id = s.id and h.day = $1)) as "shiftTick"
         from staff s left join duty_sessions d on d.staff_id = s.id and d.status = 'on'
        where s.active order by (d.id is null), s.role, s.name`,
      [h.today?.() ?? ''],
    );
    return { staff: rows.rows };
  });
}
