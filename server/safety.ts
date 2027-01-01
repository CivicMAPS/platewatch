/**
 * Officer safety on a hot-list match (owner direction 25/11/2026; docs/BACKEND.md §3).
 *
 *   hit (handset pop-up, officer blocked) ── SAFE & CLEAR ──▶ logged to the plate's history
 *        │                                 └─ CODE 1 ───────▶ Code 1 (red, whole branch)
 *        └─ no acknowledgement by the deadline ─▶ soft Code 1 (amber) to dispatch + the officer's
 *           team supervisor (not on shift: every team supervisor on shift + the compliance lead)
 *              acknowledge = radio response requested ─▶ radio OK: resolved
 *                                                       └─ no response: escalate ─▶ Code 1
 *   Code 1: every officer handset and console in the branch gets the alarm and the location pin;
 *   acknowledged by dispatch, cleared with an outcome (or cancelled as raised in error).
 *
 * The handset pushes the soft Code 1 at its deadline; the watchdog raises it here as well if the
 * handset could not (lost signal, damaged), after a grace period.
 */
import { randomUUID } from 'node:crypto';
import { ON_DUTY_SQL } from './duty';
import { plateKey, normalisePlate } from '../src/lib/plate';
import { tx, type Db, type Tx } from './db';
import { HttpError, need, num, str, type Ctx, type DeviceAccess, type Router, type StaffRole } from './http';

export interface SafetyConfig {
  timeZone: string;
  defaultBranch: string;
  /** Seconds the officer has to acknowledge the pop-up before the soft Code 1. */
  hotAckSeconds: number;
  /** Extra seconds the server waits for the handset's own soft Code 1 before raising it itself. */
  watchdogGraceSeconds: number;
  /** Auto-escalate a soft Code 1 with no radio response after this many seconds (0 = manual only). */
  radioEscalateSeconds: number;
}

type Q = Pick<Tx, 'query'>;
export type Location = { lat: number; lng: number; accuracyM?: number } | null;

export interface Recipients {
  roles: StaffRole[];
  staffIds: string[];
  fallback: boolean;
  /** Review F1: nobody eligible was on duty, so it went to every dispatcher and the compliance lead. */
  uncovered?: boolean;
  branch: string;
  reason: string;
}

/** Council-local calendar day (YYYY-MM-DD) for shift lookups. */
export function councilDay(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

export async function officerOf(q: Q, officerNumber: string): Promise<{ id: string; name: string; team: string | null; branch: string } | null> {
  return (await q.query<{ id: string; name: string; team: string | null; branch: string }>('select id, name, team, branch from staff where officer_number = $1 and active', [officerNumber])).rows[0] ?? null;
}

/**
 * Soft Code 1 recipients (review F1, owner 22/12/2026). Only staff on duty (a duty session: Code 2 or
 * Code 26) are notified:
 * - every dispatcher on duty;
 * - every team supervisor on duty in the officer's branch, whatever their team;
 * - when no supervisor of the branch is on duty, the compliance leads on duty in the branch.
 * If nobody at all is on duty, it falls back to the earlier routing so the officer is never left
 * uncovered: every dispatcher signed in and the branch's compliance leads, marked `uncovered`.
 * Recipients are kept with the alert as notified at the time (the audit record); staff who come on
 * duty later see it while it is open, without a new chime (consoleSeesSql).
 */
export async function softCode1Recipients(q: Q, officerNumber: string, defaultBranch: string): Promise<Recipients & { officer: Awaited<ReturnType<typeof officerOf>> }> {
  const officer = await officerOf(q, officerNumber);
  const branch = officer?.branch ?? defaultBranch;
  const onDuty = async (where: string, params: unknown[]) =>
    (await q.query<{ id: string }>(`select s.id from staff s where s.active and ${where} and ${ON_DUTY_SQL} order by s.id`, params)).rows.map((r) => r.id);
  const dispatch = await onDuty("s.role = 'dispatch'", []);
  const sups = await onDuty("s.branch = $1 and s.role = 'team_supervisor'", [branch]);
  const leads = sups.length ? [] : await onDuty("s.branch = $1 and s.role = 'compliance_lead'", [branch]);
  const staffIds = [...dispatch, ...sups, ...leads];
  if (staffIds.length) {
    return {
      officer, roles: [], staffIds, fallback: !sups.length, branch,
      reason: sups.length ? `On duty: dispatch and the team supervisors of branch ${branch}` : `No team supervisor on duty in branch ${branch}: dispatch and the compliance lead on duty`,
    };
  }
  const allLeads = (await q.query<{ id: string }>("select id from staff where active and branch = $1 and role = 'compliance_lead' order by id", [branch])).rows.map((r) => r.id);
  return {
    officer, roles: ['dispatch'], staffIds: allLeads, fallback: true, uncovered: true, branch,
    reason: `No one on duty: every dispatcher and the compliance lead of branch ${branch}`,
  };
}

export async function event(q: Q, alertId: string, actor: string, role: string, action: string, note?: string | null): Promise<void> {
  await q.query('insert into alert_events (alert_id, actor, role, action, note) values ($1,$2,$3,$4,$5)', [alertId, actor, role, action, note ?? null]);
}

export const loc = (v: unknown): Location => {
  const l = v as { lat?: unknown; lng?: unknown; accuracyM?: unknown } | null | undefined;
  const lat = num(l?.lat);
  const lng = num(l?.lng);
  return lat === null || lng === null ? null : { lat, lng, accuracyM: num(l?.accuracyM) ?? undefined };
};

/** Record a hit (idempotent). Also used by the sync path for `kind: 'hit'` events. */
export async function upsertHit(q: Q, keyId: string | null, h: Record<string, unknown>, cfg: SafetyConfig): Promise<string> {
  const id = need(str(h.id, 64), 'hit.id');
  const at = need(num(h.at), 'hit.at');
  const plate = normalisePlate(need(str(h.plate, 16), 'hit.plate'));
  const l = loc(h.location);
  const deadline = num(h.ackDeadline) ?? at + cfg.hotAckSeconds * 1000;
  await q.query(
    `insert into hot_hits (id, plate, plate_key, hot_list_entry_id, scan_id, officer_number, device_key_id, lat, lng, accuracy_m, at, ack_deadline, entry)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) on conflict (id) do nothing`,
    // Never refuse a hit for want of an officer number (a CODE 1 carries it): logged as "unknown".
    [id, plate, plateKey(plate), need(str(h.hotListEntryId, 64), 'hit.hotListEntryId'), str(h.scanId, 64) || null, str(h.officerNumber, 12).trim() || 'unknown', keyId,
      l?.lat ?? null, l?.lng ?? null, l?.accuracyM ?? null, new Date(at), new Date(deadline), JSON.stringify(entryOf(h.entry, h.where))],
  );
  return id;
}

function entryOf(e: unknown, where: unknown): Record<string, unknown> {
  const x = (e ?? {}) as Record<string, unknown>;
  const w = (where ?? {}) as Record<string, unknown>;
  return {
    make: str(x.make, 60), type: str(x.type, 60), colour: str(x.colour, 40), riskLevel: str(x.riskLevel, 20),
    risks: Array.isArray(x.risks) ? x.risks.slice(0, 20).map((r) => str(r, 40)) : [], alertMessage: str(x.alertMessage, 160), ownerDescription: str(x.ownerDescription, 300),
    ...(str(x.reportedBy, 16) ? { reportedBy: str(x.reportedBy, 16) } : {}),
    listName: str(w.listName, 120), listId: str(w.listId, 64), displayId: str(w.displayId, 64),
  };
}

/**
 * Whether an alert or hit is this handset's to change (Codex review 26/12/2026): the handset that sent
 * it, or the officer it names once that officer has signed in. An officer number typed on another
 * handset proves nothing. A record with no handset goes by its officer.
 */
export function mayChange(me: { officer: string; keyId: string; proven: boolean }, row: { officer_number: string; device_key_id: string | null }): boolean {
  if (row.device_key_id === me.keyId) return true;
  return (me.proven || row.device_key_id === null) && me.officer !== 'unknown' && row.officer_number === me.officer;
}

/** The "handset" of a Code 1 that came from Duress Alarm. No real key has this form, so mayChange needs the officer signed in. */
export const LINK_DEVICE = 'duress-link';

/** One officer's Code 1s are raised one at a time, on every route, so two at once still make one alarm. */
export async function lockOfficerCode1(q: Q, who: string): Promise<void> {
  await q.query('select pg_advisory_xact_lock(hashtext($1))', [`platewatch.safety.code1:${who}`]);
}

/** The Code 1 that this very request raised or joined before, if its answer was lost. Also once that has closed: a retry is never a new alarm. */
export async function sentBefore(q: Q, officer: string, requestId: string | undefined): Promise<{ id: string; created: boolean } | undefined> {
  if (!requestId || officer === 'unknown') return undefined;
  const a = (await q.query<{ id: string }>("select id from alerts where kind = 'code1' and officer_number = $1 and (id = $2 or data->'joined' ? $2) limit 1", [officer, requestId])).rows[0];
  return a && { id: a.id, created: false };
}

/** A Code 1 by its ID, or by the ID of the officer's own request that joined it: a phone whose answer was lost knows only that one. */
export async function lockCode1(q: Q, id: string, officer: string): Promise<{ id: string; status: string; officer_number: string; device_key_id: string | null; data: { duressAlarm?: string } } | undefined> {
  return (await q.query(
    `select id, status, officer_number, device_key_id, data from alerts
      where kind = 'code1' and (id = $1 or (officer_number = $2 and data->'joined' ? $1)) order by (id = $1) desc limit 1 for update`, [id, officer])).rows[0];
}

export async function noteJoined(q: Q, alertId: string, requestId: string | undefined): Promise<void> {
  if (!requestId || requestId === alertId) return;
  await q.query(
    `update alerts set data = jsonb_set(data, '{joined}', coalesce(data->'joined', '[]') || to_jsonb($2::text))
      where id = $1 and not coalesce(data->'joined' ? $2, false)`, [alertId, requestId]);
}

/** The officer's own Code 1 that is also open in Duress Alarm, whichever raised it: the same alarm, not a second one. */
async function openFromLink(q: Q, officer: string, requestId: string | undefined): Promise<{ id: string; created: boolean } | undefined> {
  const a = (await q.query<{ id: string }>(`select a.id from alerts a where a.kind = 'code1' and a.officer_number = $1 and a.data->>'duressAlarm' is not null and ${OPEN} order by a.raised_at limit 1 for update`, [officer])).rows[0];
  if (!a) return undefined;
  await noteJoined(q, a.id, requestId);
  return { id: a.id, created: false };
}

/**
 * A Code 1 that is also open in Duress Alarm ends there too, and there its officer must unlock the
 * phone to cancel. So here as well: an attacker holding the phone must not silence it from PlateWatch.
 */
export function needUnlock(a: { data: { duressAlarm?: string } }, body: { unlocked?: unknown }): void {
  if (a.data.duressAlarm && body.unlocked !== true) throw new HttpError(409, 'unlock_required', 'Cancel this Code 1 in Duress Alarm, or update PlateWatch.');
}

export async function recordResponse(q: Q, hitId: string, r: { response: string; note?: string; at: number; officer?: string }): Promise<void> {
  if (r.response !== 'safe_clear' && r.response !== 'code1' && r.response !== 'interaction') throw new HttpError(422, 'invalid', 'response must be safe_clear, interaction or code1.');
  // The answering officer is kept (the pop-up requires a number); a hit reported as "unknown"
  // before the number was entered takes it too, so history and the console name the officer.
  const officer = r.officer?.trim() && r.officer.trim() !== 'unknown' ? r.officer.trim().slice(0, 12) : null;
  await q.query(
    `update hot_hits set response = coalesce(response, $2), responded_at = coalesce(responded_at, $3), note = coalesce($4, note),
       responded_by = coalesce(responded_by, $5),
       officer_number = case when $5::text is not null and officer_number in ('unknown', '') then $5 else officer_number end
     where id = $1`,
    [hitId, r.response, new Date(r.at), r.note?.trim() ? r.note.trim().slice(0, 1000) : null, officer],
  );
  // A late acknowledgement is shown on any open soft Code 1 for this hit (dispatch still confirms by radio).
  const open = (await q.query<{ id: string }>("select id from alerts where hit_id = $1 and kind = 'soft_code1' and status in ('active', 'radio_requested')", [hitId])).rows[0];
  if (open) {
    await event(q, open.id, 'handset', 'officer', `officer_${r.response}`, r.note ?? null);
    await q.query("update alerts set version = version + 1, updated_at = now(), change_no = nextval('change_seq'), data = data || $2 where id = $1", [open.id, JSON.stringify({ officerResponse: r.response, officerResponseAt: r.at })]);
  }
}

/**
 * Raise one alert, idempotently. A new alert gets a random UUID (D38) unless the caller names one
 * (a handset's own Code 1 ID). Duplicates are prevented by the database, not by the ID (migration
 * 020): one soft Code 1 per hit, and one open Code 1 per hit. The handset, the watchdog, the
 * officer's CODE 1 and a console escalation converge however they race; a CODE 1 pressed after the
 * hit's Code 1 closed is a new alarm.
 */
/**
 * The officer answered CODE 1 to a hit (D39): record the answer, raise the Code 1 for the hit, and
 * close an open soft Code 1 for the same hit as escalated to it, so dispatch cannot escalate it into
 * a second Code 1. The soft Code 1 is locked first, as a console escalating it locks it.
 */
export async function officerCode1ForHit(
  q: Q,
  cfg: SafetyConfig,
  o: { hitId: string; officer: string; keyId: string | null; at: number; now: number; location: Location; id?: string; note?: string; proven?: boolean },
): Promise<{ id: string; created: boolean }> {
  await lockOfficerCode1(q, o.officer);
  // Lock order: the officer, the hit, then its soft Code 1. The hit is locked FOR NO KEY UPDATE, which still
  // serialises the answer paths but never blocks the key-share lock a new Code 1's foreign key takes
  // on it: a console escalation (soft Code 1 locked, then a Code 1 for the hit) cannot deadlock this.
  const hit = (await q.query<{ plate: string; response: string | null }>('select plate, response from hot_hits where id = $1 for no key update', [o.hitId])).rows[0];
  const soft = (await q.query<{ id: string }>("select id from alerts where hit_id = $1 and kind = 'soft_code1' and status in ('active', 'radio_requested') for update", [o.hitId])).rows[0];
  await recordResponse(q, o.hitId, { response: 'code1', at: o.at, officer: o.officer, note: o.note });
  // The officer's alarm from Duress Alarm is the same emergency: it gets the hit, and no second Code 1 is raised.
  const before = await sentBefore(q, o.officer, o.id);
  const linked = before ?? (o.proven ? await openFromLink(q, o.officer, o.id) : undefined);
  if (linked && !before) {
    await q.query(
      `update alerts set hit_id = coalesce(hit_id, $2), version = version + 1, updated_at = now(), change_no = nextval('change_seq')
        where id = $1 and not exists (select 1 from alerts x where x.hit_id = $2 and x.kind = 'code1' and x.status in ('active', 'radio_requested', 'acknowledged'))`, [linked.id, o.hitId]);
    if (hit?.response !== 'code1') await event(q, linked.id, o.officer, 'officer', 'hot_list_code1', hit?.plate);
  }
  const out = linked ?? await raiseAlert(q, cfg, { id: o.id, kind: 'code1', hitId: o.hitId, cause: 'hot_list_code1', raisedBy: 'officer', officerNumber: o.officer, keyId: o.keyId, at: o.at, location: o.location, now: o.now });
  if (soft) {
    await q.query(
      `update alerts set version = version + 1, status = 'escalated', escalated_to = $2, outcome = 'Officer answered CODE 1', closed_by = $3, closed_at = now(), updated_at = now(), change_no = nextval('change_seq')
       where id = $1`,
      [soft.id, out.id, `officer ${o.officer}`],
    );
    await event(q, soft.id, o.officer, 'officer', 'escalated_to_code1', 'Officer answered CODE 1');
  }
  return out;
}

/** Which existing alert for the same hit is "the same alarm" (the partial unique indexes of migration 020). */
const HIT_RULE = "(kind = 'soft_code1' or status in ('active', 'radio_requested', 'acknowledged'))";

export async function raiseAlert(
  q: Q,
  cfg: SafetyConfig,
  input: { id?: string; kind: 'soft_code1' | 'code1'; hitId?: string | null; escalatedFrom?: string | null; cause: string; raisedBy: string; officerNumber: string; keyId?: string | null; at: number; location: Location; now: number },
): Promise<{ id: string; created: boolean }> {
  const a = { ...input, id: input.id ?? randomUUID() };
  const sameHit = (await q.query<{ id: string }>(`select id from alerts where hit_id = $1 and kind = $2 and ${HIT_RULE} limit 1`, [a.hitId ?? null, a.kind])).rows[0];
  if (sameHit) return { id: sameHit.id, created: false };
  // A caller-named ID (a handset's Code 1 ID, a retry key) is the same alert only when it is the
  // caller's own of the same kind: an ID that names someone else's alert never returns it, and the
  // caller's emergency is raised under a fresh ID instead.
  const dup = (await q.query<{ id: string; kind: string; officer_number: string; device_key_id: string | null }>('select id, kind, officer_number, device_key_id from alerts where id = $1', [a.id])).rows[0];
  if (dup) {
    const own = dup.kind === a.kind && dup.officer_number === a.officerNumber && (a.officerNumber !== 'unknown' || dup.device_key_id === (a.keyId ?? null));
    if (own) return { id: dup.id, created: false };
    a.id = randomUUID();
  }
  const r = await softCode1Recipients(q, a.officerNumber, cfg.defaultBranch);
  // A Code 1 goes to the whole branch: every console role and every officer handset.
  const recipients: Recipients =
    a.kind === 'code1' ? { roles: ['dispatch', 'team_supervisor', 'compliance_lead'], staffIds: [], fallback: false, branch: r.branch, reason: `Code 1: all staff and officers of branch ${r.branch}` } : { roles: r.roles, staffIds: r.staffIds, fallback: r.fallback, ...(r.uncovered ? { uncovered: true } : {}), branch: r.branch, reason: r.reason };
  const inserted = await q.query(
    `insert into alerts (id, kind, hit_id, escalated_from, cause, raised_by, officer_number, officer_name, team, branch, device_key_id, lat, lng, accuracy_m, location_at, raised_at, recipients, status)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'active') on conflict do nothing`,
    [a.id, a.kind, a.hitId ?? null, a.escalatedFrom ?? null, a.cause, a.raisedBy, a.officerNumber, r.officer?.name ?? null, r.officer?.team ?? null, r.branch, a.keyId ?? null,
      a.location?.lat ?? null, a.location?.lng ?? null, a.location?.accuracyM ?? null, a.location ? new Date(a.at) : null, new Date(a.at), JSON.stringify(recipients)],
  );
  if (!inserted.rowCount) {
    // Raised meanwhile by a concurrent request (the same ID, or the same hit and kind): that one stands.
    const other = (await q.query<{ id: string }>(`select id from alerts where id = $1 or (hit_id = $2 and kind = $3 and ${HIT_RULE}) limit 1`, [a.id, a.hitId ?? null, a.kind])).rows[0];
    if (!other) throw new HttpError(409, 'conflict', 'This alert conflicts with another record.');
    return { id: other.id, created: false };
  }
  if (a.location) await q.query('insert into alert_locations (alert_id, at, lat, lng, accuracy_m) values ($1,$2,$3,$4,$5)', [a.id, new Date(a.at), a.location.lat, a.location.lng, a.location.accuracyM ?? null]);
  await event(q, a.id, a.raisedBy, a.raisedBy === 'handset' || a.raisedBy === 'officer' ? 'officer' : a.raisedBy === 'server_watchdog' ? 'system' : 'staff', `${a.kind}_raised`, a.cause);
  return { id: a.id, created: true };
}

/** Raise the soft Code 1 for overdue hits the handset did not report, and auto-escalate if configured. */
/**
 * The watchdog's soft Code 1 for one overdue hit. The hit row is locked and rechecked first: an
 * answer recorded after the overdue query (recordResponse updates the same row, so the two are
 * serialised) means the officer answered, and no alarm is raised for an acknowledged hit.
 */
export async function raiseOverdueSoftCode1(
  db: Db,
  cfg: SafetyConfig,
  h: { id: string; officer_number: string; device_key_id: string | null; lat: number | null; lng: number | null; accuracy_m: number | null },
  now: number,
): Promise<{ id: string; created: boolean }> {
  return tx(db, async (q) => {
    const cur = (await q.query<{ response: string | null }>('select response from hot_hits where id = $1 for no key update', [h.id])).rows[0];
    if (!cur || cur.response) return { id: '', created: false };
    return raiseAlert(q, cfg, { kind: 'soft_code1', hitId: h.id, cause: 'hot_list_timeout', raisedBy: 'server_watchdog', officerNumber: h.officer_number, keyId: h.device_key_id, at: now, location: h.lat === null ? null : { lat: h.lat, lng: h.lng!, accuracyM: h.accuracy_m ?? undefined }, now });
  });
}

/**
 * Review R2: one watchdog pass at a time per context, across server tasks (a pg advisory lock keyed by
 * this lock number and the context's schema: contexts share a database, one schema each).
 */
const WATCHDOG_LOCK = 7_101_513;

export type WatchdogResult = { softCode1: string[]; escalated: string[]; errors: string[]; /** When it ended. */ at: number; /** Another task holds the lock. */ skipped?: boolean; /** With `skipped`: when any task last completed a pass. */ completedAt?: number | null };

export interface WatchdogState { lastPassAt: number | null; lastErrorAt: number | null; lastError: string | null }

/**
 * Keep a pass for /api/health. A skipped one is not a pass: another task holds the lock. It counts the
 * last pass any task completed, so a task that always skips is not stale while the other works, and
 * every task turns stale when the lock holder is stuck (review PW12 and of #155).
 */
export function noteWatchdogPass(state: WatchdogState, r: WatchdogResult): void {
  if (r.skipped) {
    if (r.completedAt) state.lastPassAt = Math.max(state.lastPassAt ?? 0, r.completedAt);
    return;
  }
  state.lastPassAt = r.at;
  if (r.errors.length) { state.lastErrorAt = r.at; state.lastError = r.errors.join('; ').slice(0, 300); }
}

/**
 * One watchdog pass: raise the soft Code 1 for hits the handset could not report, and escalate soft
 * Code 1s with no radio response when that is configured. Review R2 (22/12/2026): a pass runs alone
 * (a second one skips), each candidate is checked again under its row lock, one already resolved is
 * skipped, and an unexpected error on one candidate is reported without stopping the others.
 * `now`, the start, decides what is overdue; the pass counts as completed when it ends, by `clock`.
 */
export async function runWatchdog(db: Db, cfg: SafetyConfig, now: number, clock: () => number = Date.now): Promise<WatchdogResult> {
  const out: WatchdogResult = { softCode1: [], escalated: [], errors: [], at: now };
  const lock = await db.connect();
  try {
    if (!(await lock.query<{ ok: boolean }>('select pg_try_advisory_lock($1, hashtext(current_schema())) as ok', [WATCHDOG_LOCK])).rows[0]?.ok) {
      const last = (await lock.query<{ completed_at: Date }>('select completed_at from watchdog_passes')).rows[0];
      return { ...out, skipped: true, completedAt: last?.completed_at.getTime() ?? null };
    }
    try {
      const overdue = await db.query<{ id: string; officer_number: string; device_key_id: string | null; lat: number | null; lng: number | null; accuracy_m: number | null }>(
        `select h.id, h.officer_number, h.device_key_id, h.lat, h.lng, h.accuracy_m from hot_hits h
         where h.response is null and h.ack_deadline < $1 and not exists (select 1 from alerts a where a.hit_id = h.id)
         order by h.ack_deadline, h.id`,
        [new Date(now - cfg.watchdogGraceSeconds * 1000)],
      );
      for (const h of overdue.rows) {
        try {
          const r = await raiseOverdueSoftCode1(db, cfg, h, now);
          if (r.created) out.softCode1.push(r.id);
        } catch (e) {
          out.errors.push(`hit ${h.id}: ${(e as Error).message}`);
        }
      }
      if (cfg.radioEscalateSeconds > 0) {
        const cutoff = new Date(now - cfg.radioEscalateSeconds * 1000);
        const stale = await db.query<{ id: string }>("select id from alerts where kind = 'soft_code1' and status = 'radio_requested' and acknowledged_at < $1 order by acknowledged_at, id", [cutoff]);
        for (const s of stale.rows) {
          try {
            const id = await tx(db, async (q) => {
              // Checked again under the row lock: dispatch may have resolved or escalated it meanwhile.
              const row = (await q.query<{ status: string; acknowledged_at: Date | null }>('select status, acknowledged_at from alerts where id = $1 for update', [s.id])).rows[0];
              if (!row || row.status !== 'radio_requested' || !row.acknowledged_at || row.acknowledged_at >= cutoff) return null;
              return escalate(q, cfg, s.id, { actor: 'server_watchdog', role: 'system', note: `No radio response within ${cfg.radioEscalateSeconds} s`, now });
            });
            if (id) out.escalated.push(id);
          } catch (e) {
            out.errors.push(`alert ${s.id}: ${(e as Error).message}`);
          }
        }
      }
      out.at = clock();
      await lock.query('insert into watchdog_passes (completed_at) values ($1) on conflict (id) do update set completed_at = excluded.completed_at', [new Date(out.at)]);
    } finally {
      await lock.query('select pg_advisory_unlock($1, hashtext(current_schema()))', [WATCHDOG_LOCK]);
    }
  } finally {
    lock.release();
  }
  return out;
}

async function escalate(q: Q, cfg: SafetyConfig, softId: string, by: { actor: string; role: string; note?: string; now: number }): Promise<string> {
  const s = (await q.query<{ status: string; officer_number: string; device_key_id: string | null; hit_id: string | null; lat: number | null; lng: number | null; accuracy_m: number | null }>(
    "select status, officer_number, device_key_id, hit_id, lat, lng, accuracy_m from alerts where id = $1 and kind = 'soft_code1' for update",
    [softId],
  )).rows[0];
  if (!s) throw new HttpError(404, 'not_found', 'No such soft Code 1.');
  if (!['active', 'radio_requested'].includes(s.status)) throw new HttpError(409, 'state', `Soft Code 1 is ${s.status}.`);
  // The Code 1 carries the hit (D38), so the officer's own open CODE 1 for the same match and this
  // escalation converge on one Code 1 (migration 020), in either order.
  const { id: code1Id } = await raiseAlert(q, cfg, { kind: 'code1', hitId: s.hit_id, escalatedFrom: softId, cause: 'no_radio_response', raisedBy: by.actor, officerNumber: s.officer_number, keyId: s.device_key_id, at: by.now, location: s.lat === null ? null : { lat: s.lat, lng: s.lng!, accuracyM: s.accuracy_m ?? undefined }, now: by.now });
  await q.query("update alerts set version = version + 1, status = 'escalated', escalated_to = $2, closed_by = $3, closed_at = now(), updated_at = now(), change_no = nextval('change_seq') where id = $1", [softId, code1Id, by.actor]);
  await event(q, softId, by.actor, by.role, 'escalated_to_code1', by.note ?? 'No radio response');
  return code1Id;
}

/** The alert's hot-list hit: its own, or the soft Code 1's it was escalated from. */
const ALERT_HIT = `coalesce(a.hit_id, (select s.hit_id from alerts s where s.id = a.escalated_from))`;

export const ALERT_COLS = `a.*, ${ALERT_HIT} as resolved_hit_id, (select d.status from devices d where d.key_id = a.device_key_id) as device_status, (select json_build_object('lat', l.lat, 'lng', l.lng, 'accuracyM', l.accuracy_m, 'at', (extract(epoch from l.at) * 1000)::bigint) from alert_locations l where l.alert_id = a.id order by l.id desc limit 1) as last_location,
  (select row_to_json(h) from (select plate, entry, response, responded_at, note, at from hot_hits where id = ${ALERT_HIT}) h) as hit`;

const ms = (d: Date | null | undefined) => (d ? d.getTime() : null);

export function alertJson(a: Record<string, any>) {
  const last = a.last_location as { lat: number; lng: number; accuracyM: number | null; at: string | number } | null;
  return {
    id: a.id, kind: a.kind, status: a.status, cause: a.cause, raisedBy: a.raised_by, officerNumber: a.officer_number, officerName: a.officer_name, team: a.team, branch: a.branch,
    // Only when the handset is waiting for approval or revoked: the alert still counts, dispatch is told.
    ...(a.device_status === 'pending' || a.device_status === 'revoked' ? { handsetStatus: a.device_status } : {}),
    raisedAt: ms(a.raised_at), acknowledgedBy: a.acknowledged_by, acknowledgedAt: ms(a.acknowledged_at), closedBy: a.closed_by, closedAt: ms(a.closed_at), outcome: a.outcome,
    escalatedFrom: a.escalated_from, escalatedTo: a.escalated_to, recipients: a.recipients, hitId: a.resolved_hit_id ?? a.hit_id,
    location: last ? { ...last, at: Number(last.at) } : a.lat === null ? null : { lat: a.lat, lng: a.lng, accuracyM: a.accuracy_m, at: ms(a.location_at) },
    hit: a.hit ? { plate: a.hit.plate, entry: a.hit.entry, response: a.hit.response, note: a.hit.note, at: Date.parse(a.hit.at), respondedAt: a.hit.responded_at ? Date.parse(a.hit.responded_at) : null } : null,
    officerResponse: a.data?.officerResponse ?? null,
  };
}

export const OPEN = "a.status in ('active', 'radio_requested', 'acknowledged')";

export type AlertAction = 'acknowledge' | 'radio_ok' | 'escalate' | 'clear' | 'cancel';
export type AlertRow = { kind: string; status: string; recipients: Recipients; officer_number: string };
type Staff = NonNullable<Ctx['staff']>;

/**
 * BE-19 (owner, 13/12/2026), as in the rebuild: the officer an alert is about never acknowledges,
 * resolves, escalates or clears it from the console, even when they hold a console role (a
 * supervisor on patrol), so a coerced officer cannot make the alarm go away. They may only cancel
 * a Code 1 of theirs as raised in error, with a reason.
 */
export const ownAlert = (s: Staff, a: { officer_number: string }): boolean => !!s.officerNumber && s.officerNumber === a.officer_number;

/**
 * BE-19, as in the rebuild: dispatch sees every alert; a supervisor or compliance lead sees every
 * Code 1, alerts about themselves, and the soft Code 1s addressed to them. Review F1 (owner,
 * 22/12/2026): staff on duty in the alert's branch also see an open soft Code 1 raised before they
 * came on duty (handover). $1 staff ID, $2 their officer number, $3 whether they are dispatch.
 */
export const consoleSeesSql = (staffId: string, officer: string, dispatch: string) =>
  `(${dispatch} or a.kind = 'code1' or a.officer_number = ${officer} or coalesce(a.recipients->'staffIds', '[]'::jsonb) ? ${staffId}
    or (${OPEN} and exists (select 1 from staff s where s.id = ${staffId} and s.active and s.branch = a.branch and ${ON_DUTY_SQL})))`;
type ActionFn = (q: Q, a: AlertRow, s: Staff, b: Record<string, unknown>, id: string) => Promise<Record<string, unknown>>;

/**
 * The console's alert actions: one rule set for the console's routes and the /api/safety alias
 * (D27). The caller has locked the alert row.
 */
export function alertActions(cfg: SafetyConfig, now: () => number): Record<AlertAction, ActionFn> {
  const actions: Record<AlertAction, ActionFn> = {
    /** Soft Code 1: acknowledging requests the officer's radio response. Code 1: dispatch has it. */
    acknowledge: async (q, a, s, _b, id) => {
      if (a.kind === 'soft_code1') {
        if (s.role !== 'dispatch' && !a.recipients.staffIds.includes(s.id)) throw new HttpError(403, 'forbidden', 'Only dispatch or the designated supervisors acknowledge this soft Code 1.');
        if (a.status !== 'active') throw new HttpError(409, 'state', `Already ${a.status}.`);
        await q.query("update alerts set version = version + 1, status = 'radio_requested', acknowledged_by = $2, acknowledged_at = now(), updated_at = now(), change_no = nextval('change_seq') where id = $1", [id, `${s.name} (${s.id})`]);
        await event(q, id, s.id, s.role, 'acknowledged_radio_requested');
        return { status: 'radio_requested' };
      }
      if (a.status !== 'active') throw new HttpError(409, 'state', `Already ${a.status}.`);
      await q.query("update alerts set version = version + 1, status = 'acknowledged', acknowledged_by = $2, acknowledged_at = now(), updated_at = now(), change_no = nextval('change_seq') where id = $1", [id, `${s.name} (${s.id})`]);
      await event(q, id, s.id, s.role, 'code1_acknowledged');
      return { status: 'acknowledged' };
    },
    radio_ok: async (q, a, s, b, id) => {
      if (a.kind !== 'soft_code1') throw new HttpError(409, 'state', 'Only a soft Code 1 is resolved by radio.');
      if (s.role !== 'dispatch' && !a.recipients.staffIds.includes(s.id)) throw new HttpError(403, 'forbidden', 'Only dispatch or the designated supervisors resolve this soft Code 1.');
      if (!['active', 'radio_requested'].includes(a.status)) throw new HttpError(409, 'state', `Already ${a.status}.`);
      await q.query("update alerts set version = version + 1, status = 'resolved', outcome = $2, closed_by = $3, closed_at = now(), acknowledged_by = coalesce(acknowledged_by, $3), acknowledged_at = coalesce(acknowledged_at, now()), updated_at = now(), change_no = nextval('change_seq') where id = $1", [id, `Radio response received: officer OK${str(b.note, 300) ? ` — ${str(b.note, 300)}` : ''}`, `${s.name} (${s.id})`]);
      await event(q, id, s.id, s.role, 'radio_ok', str(b.note, 300));
      return { status: 'resolved' };
    },
    escalate: async (q, a, s, b, id) => {
      if (a.kind !== 'soft_code1') throw new HttpError(409, 'state', 'Only a soft Code 1 escalates.');
      if (s.role !== 'dispatch' && !a.recipients.staffIds.includes(s.id)) throw new HttpError(403, 'forbidden', 'Only dispatch or the designated supervisors escalate this soft Code 1.');
      const code1 = await escalate(q, cfg, id, { actor: s.id, role: s.role, note: str(b.note, 300) || 'No radio response', now: now() });
      return { status: 'escalated', code1 };
    },
    clear: async (q, a, s, b, id) => {
      if (a.kind !== 'code1') throw new HttpError(409, 'state', 'Only a Code 1 is cleared.');
      if (!['active', 'acknowledged'].includes(a.status)) throw new HttpError(409, 'state', `Already ${a.status}.`);
      const outcome = need(str(b.outcome, 500).trim(), 'outcome');
      await q.query("update alerts set version = version + 1, status = 'cleared', outcome = $2, closed_by = $3, closed_at = now(), acknowledged_by = coalesce(acknowledged_by, $3), acknowledged_at = coalesce(acknowledged_at, now()), updated_at = now(), change_no = nextval('change_seq') where id = $1", [id, outcome, `${s.name} (${s.id})`]);
      await event(q, id, s.id, s.role, 'code1_cleared', outcome);
      return { status: 'cleared' };
    },
    cancel: async (q, a, s, b, id) => {
      if (a.kind !== 'code1') throw new HttpError(409, 'state', 'Only a Code 1 is cancelled.');
      if (!['active', 'acknowledged'].includes(a.status)) throw new HttpError(409, 'state', `Already ${a.status}.`);
      const reason = need(str(b.reason, 300).trim(), 'reason');
      await q.query("update alerts set version = version + 1, status = 'cancelled', outcome = $2, closed_by = $3, closed_at = now(), updated_at = now(), change_no = nextval('change_seq') where id = $1", [id, `Raised in error: ${reason}`, `${s.name} (${s.id})`]);
      await event(q, id, s.id, s.role, 'code1_cancelled', reason);
      return { status: 'cancelled' };
    },
  };
  const guarded = {} as Record<AlertAction, ActionFn>;
  for (const [name, fn] of Object.entries(actions) as [AlertAction, ActionFn][]) {
    guarded[name] = (q, a, s, b, id) => {
      if (ownAlert(s, a) && !(a.kind === 'code1' && name === 'cancel')) {
        throw new HttpError(403, 'own_alert', 'Your own alert is actioned by dispatch or another supervisor; you may only cancel a Code 1 you raised in error.');
      }
      return fn(q, a, s, b, id);
    };
  }
  return guarded;
}

/** Device and console routes for the safety flow. */
export function registerSafety(
  r: Router,
  db: Db,
  cfg: SafetyConfig,
  h: {
    now: () => number;
    needDevice: (c: Ctx, allow?: DeviceAccess) => Promise<string>;
    seesOthers: (c: Ctx) => boolean;
    officerProven: (c: Ctx) => boolean;
    deviceOfficer: (c: Ctx) => Promise<string>;
    staffAuth: (c: Ctx, roles?: readonly StaffRole[]) => Promise<NonNullable<Ctx['staff']>>;
    audit: (c: Ctx, action: string, entity: string, id: string, data?: unknown) => Promise<unknown>;
  },
): void {
  /* ── Device ── */

  r.on('POST', '/api/hot-hits', async (c) => {
    const keyId = await h.needDevice(c, 'emergency');
    const b = await c.body<{ hit?: Record<string, unknown> }>();
    const id = await tx(db, (q) => upsertHit(q, keyId, b.hit ?? {}, cfg));
    const row = (await db.query<{ ack_deadline: Date }>('select ack_deadline from hot_hits where id = $1', [id])).rows[0]!;
    return { id, ackDeadline: row.ack_deadline.getTime(), hotAckSeconds: cfg.hotAckSeconds };
  });

  r.on('POST', '/api/hot-hits/:id/response', async (c) => {
    const keyId = await h.needDevice(c, 'emergency');
    const me = { officer: await h.deviceOfficer(c), keyId, proven: h.officerProven(c) };
    const b = await c.body<{ response?: string; note?: string; at?: number; officerNumber?: string; hit?: Record<string, unknown> }>();
    const officer = str(b.officerNumber, 12).trim() || str(b.hit?.officerNumber, 12).trim() || me.officer;
    await tx(db, async (q) => {
      if (b.hit) await upsertHit(q, c.device?.keyId ?? null, b.hit, cfg);
      const hit = (await q.query<{ officer_number: string; device_key_id: string | null }>('select officer_number, device_key_id from hot_hits where id = $1', [c.params.id])).rows[0];
      // Another handset's answer would silence this officer's soft Code 1.
      if (!hit || !mayChange(me, hit)) throw new HttpError(404, 'not_found', 'Unknown hit: send the hit first.');
      await recordResponse(q, c.params.id!, { response: str(b.response, 20), note: str(b.note, 1000), at: num(b.at) ?? h.now(), officer });
    });
    return { ok: true };
  });

  /** The handset's own soft Code 1 at the acknowledgement deadline (idempotent per hit). */
  r.on('POST', '/api/alerts/soft-code1', async (c) => {
    const keyId = await h.needDevice(c, 'emergency');
    const b = await c.body<{ hit?: Record<string, unknown>; at?: number; location?: unknown }>();
    const now = h.now();
    return tx(db, async (q) => {
      const hitId = await upsertHit(q, keyId, b.hit ?? {}, cfg);
      // Locked like the watchdog's check: an answer recorded meanwhile wins, never an alarm for it.
      const hit = (await q.query<{ officer_number: string; response: string | null }>('select officer_number, response from hot_hits where id = $1 for no key update', [hitId])).rows[0]!;
      if (hit.response) return { id: null, status: 'not_needed', response: hit.response };
      const out = await raiseAlert(q, cfg, { kind: 'soft_code1', hitId, cause: 'hot_list_timeout', raisedBy: 'handset', officerNumber: hit.officer_number, keyId, at: num(b.at) ?? now, location: loc(b.location), now });
      return { id: out.id, status: 'raised' };
    });
  });

  const sosFromLink = async (q: Q, c: Ctx, officer: string, requestId: string) => {
    await lockOfficerCode1(q, officer);
    return await sentBefore(q, officer, requestId) ?? (h.officerProven(c) ? await openFromLink(q, officer, requestId) : undefined);
  };

  /** Officer duress (from the hot-list pop-up, or any Code 1 the handset raises). */
  r.on('POST', '/api/code1', async (c) => {
    const keyId = await h.needDevice(c, 'emergency');
    const b = await c.body<{ id?: string; hit?: Record<string, unknown>; cause?: string; at?: number; location?: unknown }>();
    const now = h.now();
    // No officer header (older handset, number typed on the pop-up): the hit's officer, then the device's.
    const hitOfficer = c.req.headers['x-officer-number'] ? '' : str(b.hit?.officerNumber, 12).trim();
    const officer = hitOfficer || (await h.deviceOfficer(c));
    return tx(db, async (q) => {
      const id = need(str(b.id, 64), 'id');
      const at = num(b.at) ?? now;
      const hitId = b.hit ? await upsertHit(q, keyId, b.hit, cfg) : null;
      const out = hitId
        ? await officerCode1ForHit(q, cfg, { id, hitId, officer, keyId, at, now, location: loc(b.location), proven: h.officerProven(c) })
        : await sosFromLink(q, c, officer, id) ?? await raiseAlert(q, cfg, { id, kind: 'code1', cause: str(b.cause, 40) || 'officer_duress', raisedBy: 'officer', officerNumber: officer, keyId, at, location: loc(b.location), now });
      return { id: out.id, status: 'raised' };
    });
  });

  r.on('POST', '/api/code1/:id/location', async (c) => {
    const keyId = await h.needDevice(c, 'emergency');
    const me = { officer: await h.deviceOfficer(c), keyId, proven: h.officerProven(c) };
    const l = loc(await c.body());
    if (!l) throw new HttpError(422, 'invalid', 'lat and lng are required.');
    const at = num((await c.body<{ at?: number }>()).at) ?? h.now();
    return tx(db, async (q) => {
      const a = await lockCode1(q, c.params.id!, me.officer);
      if (!a || !mayChange(me, a)) throw new HttpError(404, 'not_found', 'No such Code 1.');
      // Closed: the handset stops sharing, and nothing more is kept.
      // Duress Alarm sends its own position, and no trail of it is kept.
      if (!['active', 'acknowledged'].includes(a.status) || a.device_key_id === LINK_DEVICE) return { status: a.status };
      await q.query('insert into alert_locations (alert_id, at, lat, lng, accuracy_m) values ($1,$2,$3,$4,$5)', [a.id, new Date(at), l.lat, l.lng, l.accuracyM ?? null]);
      await q.query("update alerts set version = version + 1, updated_at = now(), change_no = nextval('change_seq') where id = $1", [a.id]);
      return { status: a.status };
    });
  });

  r.on('POST', '/api/code1/:id/cancel', async (c) => {
    const keyId = await h.needDevice(c, 'emergency');
    const officer = await h.deviceOfficer(c);
    const b = await c.body<{ reason?: string; unlocked?: unknown }>();
    return tx(db, async (q) => {
      const a = await lockCode1(q, c.params.id!, officer);
      if (!a) throw new HttpError(404, 'not_found', 'No such Code 1.');
      if (a.officer_number !== officer || !mayChange({ officer, keyId, proven: h.officerProven(c) }, a)) throw new HttpError(403, 'forbidden', 'Only the officer who raised it can cancel from the handset.');
      if (!['active', 'acknowledged'].includes(a.status)) return { status: a.status };
      needUnlock(a, b);
      await q.query("update alerts set version = version + 1, status = 'cancelled', outcome = $2, closed_by = $3, closed_at = now(), updated_at = now(), change_no = nextval('change_seq') where id = $1", [a.id, `Raised in error: ${str(b.reason, 300) || 'no reason given'}`, `officer ${officer}`]);
      await event(q, a.id, officer, 'officer', 'code1_cancelled', str(b.reason, 300));
      return { status: 'cancelled' };
    });
  });

  /** What the handset shows: its own open alerts and the branch's Code 1s (alarm until received). */
  r.on('GET', '/api/alerts/live', async (c) => {
    const keyId = await h.needDevice(c, 'emergency');
    const officer = await h.deviceOfficer(c);
    if (!h.seesOthers(c)) {
      // Not approved, or nobody signed in: only what this handset raised, so its officer still sees
      // their own Code 1 acknowledged. No colleague's name, position or plate.
      const mine = await db.query(
        `(select ${ALERT_COLS} from alerts a where a.device_key_id = $1 and ${OPEN})
         union all
         (select ${ALERT_COLS} from alerts a where a.device_key_id = $1 and not ${OPEN} and a.raised_at > $2 order by a.raised_at desc limit 20)`,
        [keyId, new Date(h.now() - 12 * 3600_000)],
      );
      mine.rows.sort((x, y) => y.raised_at.getTime() - x.raised_at.getTime());
      return { officerNumber: officer, branch: cfg.defaultBranch, own: mine.rows.map(alertJson), branch_code1: [] };
    }
    const me = await officerOf(db, officer);
    const branch = me?.branch ?? cfg.defaultBranch;
    const since = new Date(h.now() - 12 * 3600_000);
    // Every open alert, however old or many, is returned; the 12 h window and the limit of 20 apply
    // only to closed history, so recent history can never push an open emergency off the feed.
    const own = await db.query(
      `(select ${ALERT_COLS} from alerts a where a.officer_number = $1 and ${OPEN})
       union all
       (select ${ALERT_COLS} from alerts a where a.officer_number = $1 and not ${OPEN} and a.raised_at > $2 order by a.raised_at desc limit 20)`,
      [officer, since],
    );
    const branchC1 = await db.query(
      `(select ${ALERT_COLS}, exists (select 1 from alert_receipts r where r.alert_id = a.id and r.officer_number = $3) as received
        from alerts a where a.kind = 'code1' and a.branch = $1 and a.officer_number <> $3 and ${OPEN})
       union all
       (select ${ALERT_COLS}, exists (select 1 from alert_receipts r where r.alert_id = a.id and r.officer_number = $3) as received
        from alerts a where a.kind = 'code1' and a.branch = $1 and a.officer_number <> $3 and not ${OPEN} and a.closed_at > $2 order by a.closed_at desc limit 20)`,
      [branch, since, officer],
    );
    const newest = (x: Record<string, any>, y: Record<string, any>) => y.raised_at.getTime() - x.raised_at.getTime();
    own.rows.sort(newest);
    branchC1.rows.sort(newest);
    return { officerNumber: officer, branch, own: own.rows.map(alertJson), branch_code1: branchC1.rows.map((a) => ({ ...alertJson(a), received: a.received })) };
  });

  r.on('POST', '/api/alerts/:id/receipt', async (c) => {
    await h.needDevice(c);
    const officer = await h.deviceOfficer(c);
    // One statement: the receipt and its timeline event are written together, and a retried receipt
    // (a lost response) adds neither a second receipt nor a second event (review F6, 22/12/2026).
    await db.query(
      `with r as (insert into alert_receipts (alert_id, officer_number) values ($1,$2) on conflict do nothing returning alert_id)
       insert into alert_events (alert_id, actor, role, action) select alert_id, $2, 'officer', 'alarm_received' from r`,
      [c.params.id, officer],
    );
    return { ok: true };
  });

  /** Full profile for the pop-up's "More information": match history, interactions, known locations. */
  r.on('GET', '/api/hot-profile', async (c) => {
    await h.needDevice(c);
    return profile(db, c.url.searchParams.get('plate') ?? '', c.url.searchParams.get('entryId'));
  });

  /* ── Console ── */

  const CONSOLE: readonly StaffRole[] = ['dispatch', 'team_supervisor', 'compliance_lead'];

  r.on('GET', '/api/console/alerts', async (c) => {
    const s = await h.staffAuth(c, CONSOLE);
    const all = c.url.searchParams.get('scope') === 'all';
    // Every open alert, however many, is returned: the banners and the siren have no other source
    // (review F2, 22/12/2026). Only closed history (scope=all) is bounded, so it can never push an open
    // alert off the console. Full Code 1s first, newest first, the id breaking ties.
    const sees = consoleSeesSql('$1', '$2', '$3');
    const rows = await db.query(
      `select * from (
         (select ${ALERT_COLS} from alerts a where ${sees} and ${OPEN})
         ${all ? `union all (select ${ALERT_COLS} from alerts a where ${sees} and not ${OPEN} order by a.raised_at desc, a.id desc limit 200)` : ''}
       ) x order by (x.kind = 'code1') desc, x.raised_at desc, x.id desc`,
      [s.id, s.officerNumber, s.role === 'dispatch'],
    );
    return {
      alerts: rows.rows.map((a) => {
        const j = alertJson(a);
        const rec = a.recipients as Recipients;
        const forMe = a.kind === 'code1' ? s.role === 'dispatch' || a.branch === s.branch : rec.roles.includes(s.role) || rec.staffIds.includes(s.id);
        return { ...j, forMe };
      }),
    };
  });

  r.on('GET', '/api/console/alerts/:id', async (c) => {
    const s = await h.staffAuth(c, CONSOLE);
    const a = (await db.query(`select ${ALERT_COLS} from alerts a where a.id = $4 and ${consoleSeesSql('$1', '$2', '$3')}`, [s.id, s.officerNumber, s.role === 'dispatch', c.params.id])).rows[0];
    if (!a) throw new HttpError(404, 'not_found', 'No such alert.');
    const [events, trail, receipts, recips] = await Promise.all([
      db.query('select at, actor, role, action, note from alert_events where alert_id = $1 order by id', [c.params.id]),
      db.query('select at, lat, lng, accuracy_m from alert_locations where alert_id = $1 order by id desc limit 50', [c.params.id]),
      db.query('select officer_number, at from alert_receipts where alert_id = $1 order by at', [c.params.id]),
      db.query<{ id: string; name: string; role: string }>('select id, name, role from staff where id = any($1)', [(a.recipients as Recipients).staffIds]),
    ]);
    const hit = a.resolved_hit_id ? (await db.query<{ plate: string; scan_id: string | null; hot_list_entry_id: string }>('select plate, scan_id, hot_list_entry_id from hot_hits where id = $1', [a.resolved_hit_id])).rows[0] : undefined;
    return {
      alert: alertJson(a),
      recipients: recips.rows,
      events: events.rows.map((e) => ({ ...e, at: ms(e.at) })),
      trail: trail.rows.map((t) => ({ at: ms(t.at), lat: t.lat, lng: t.lng, accuracyM: t.accuracy_m })),
      receipts: receipts.rows.map((x) => ({ officerNumber: x.officer_number, at: ms(x.at) })),
      scanId: hit?.scan_id ?? null,
      profile: hit ? await profile(db, hit.plate, hit.hot_list_entry_id) : null,
    };
  });

  const act = (path: string, action: AlertAction) =>
    r.on('POST', `/api/console/alerts/:id/${path}`, async (c) => {
      const s = await h.staffAuth(c, CONSOLE);
      const body = await c.body<Record<string, unknown>>();
      const out = await tx(db, async (q) => {
        const a = (await q.query<AlertRow>('select kind, status, recipients, officer_number from alerts where id = $1 for update', [c.params.id])).rows[0];
        if (!a) throw new HttpError(404, 'not_found', 'No such alert.');
        return actions[action](q, a, s, body, c.params.id!);
      });
      await h.audit(c, `alert_${path}`, 'alert', c.params.id!, body);
      return out;
    });
  const actions = alertActions(cfg, h.now);
  act('acknowledge', 'acknowledge');
  act('radio-ok', 'radio_ok');
  act('escalate', 'escalate');
  act('clear', 'clear');
  act('cancel', 'cancel');

  r.on('GET', '/api/console/hits', async (c) => {
    await h.staffAuth(c, CONSOLE);
    const rows = await db.query('select id, plate, officer_number, at, lat, lng, accuracy_m, response, responded_at, responded_by, note, entry from hot_hits order by at desc limit 200');
    return { hits: rows.rows.map((x) => ({ id: x.id, plate: x.plate, officerNumber: x.officer_number, at: ms(x.at), location: x.lat === null ? null : { lat: x.lat, lng: x.lng, accuracyM: x.accuracy_m }, response: x.response, respondedAt: ms(x.responded_at), respondedBy: x.responded_by, note: x.note, entry: x.entry })) };
  });

  r.on('GET', '/api/console/hot-profile', async (c) => {
    await h.staffAuth(c, CONSOLE);
    return profile(db, c.url.searchParams.get('plate') ?? '', c.url.searchParams.get('entryId'));
  });
}

/** Match history, interactions and known locations for a plate (all officers). */
export async function profile(db: Q, plate: string, entryId: string | null) {
  const key = plateKey(plate);
  if (!key && !entryId) throw new HttpError(422, 'invalid', 'plate or entryId is required.');
  const hits = await db.query<{ id: string; plate: string; officer_number: string; at: Date; lat: number | null; lng: number | null; accuracy_m: number | null; response: string | null; responded_at: Date | null; responded_by: string | null; note: string | null; entry: Record<string, string> }>(
    'select id, plate, officer_number, at, lat, lng, accuracy_m, response, responded_at, responded_by, note, entry from hot_hits where plate_key = $1 or hot_list_entry_id = $2 order by at desc limit 100',
    [key, entryId ?? ''],
  );
  const alerts = await db.query<{ hit_id: string; kind: string; status: string; outcome: string | null }>('select hit_id, kind, status, outcome from alerts where hit_id = any($1)', [hits.rows.map((x) => x.id)]);
  const places = new Map<string, { label: string; lat: number | null; lng: number | null; count: number; lastAt: number }>();
  for (const x of hits.rows) {
    const label = x.entry.listName || (x.lat !== null ? `${x.lat.toFixed(3)}, ${x.lng!.toFixed(3)}` : 'Location unavailable');
    const k = x.entry.listId || label;
    const p = places.get(k) ?? { label: x.entry.displayId ? `${label} (${x.entry.displayId})` : label, lat: x.lat, lng: x.lng, count: 0, lastAt: 0 };
    p.count += 1;
    p.lastAt = Math.max(p.lastAt, x.at.getTime());
    places.set(k, p);
  }
  const latest = hits.rows[0]?.entry ?? {};
  return {
    plate: hits.rows[0]?.plate ?? plate,
    entry: latest,
    history: hits.rows.map((x) => ({
      at: ms(x.at), officerNumber: x.officer_number, location: x.lat === null ? null : { lat: x.lat, lng: x.lng, accuracyM: x.accuracy_m },
      where: x.entry.listName || null, response: x.response, respondedAt: ms(x.responded_at), respondedBy: x.responded_by, note: x.note,
      alerts: alerts.rows.filter((a) => a.hit_id === x.id).map((a) => ({ kind: a.kind, status: a.status, outcome: a.outcome })),
    })),
    interactions: hits.rows.filter((x) => x.note).map((x) => ({ at: ms(x.at), officerNumber: x.responded_by ?? x.officer_number, note: x.note })),
    knownLocations: [...places.values()].sort((a, b) => b.count - a.count || b.lastAt - a.lastAt),
  };
}
