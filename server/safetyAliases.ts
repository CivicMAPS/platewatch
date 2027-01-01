/**
 * `/api/safety/*`: the officer-safety routes in the CivicMAPS rebuild's request and response shape
 * (WS4 D27; docs/BACKEND.md §5, Safety aliases). Each route translates onto PlateWatch's own safety
 * rules in server/safety.ts, so the old routes and these behave the same. Standalone only (D34):
 * hosted, the rebuild answers these routes with its own safety service.
 *
 * Differences from the old routes, decided by the owner:
 * - IDs are UUIDs (hits, alerts); a non-UUID ID is refused with 400 (D27, D38).
 * - `officer.id` is the account linked to the officer number; `officerNumber` is a PlateWatch
 *   extension (D37).
 * - An officer's CODE 1 answer raises the Code 1 here, closing an open soft Code 1 (D39).
 * - One open Code 1 per officer for duress: a repeat press returns it (D40).
 * - Console actions carry the alert's `version` and are refused with 409 when it moved on.
 * - The handset's own soft Code 1 is refused with 409 before the deadline (5 s tolerance), and with
 *   404 until its hit has been sent.
 *
 * Alarm received (`POST /api/alerts/:id/receipt`) has no alias: it stays a PlateWatch extension.
 */
import { tx, type Db } from './db';
import { HttpError, send, str, type Ctx, type DeviceAccess, type Router, type StaffRole } from './http';
import { plateKey } from '../src/lib/plate';
import {
  ALERT_COLS, alertActions, event, officerCode1ForHit, officerOf, OPEN, raiseAlert, recordResponse, upsertHit,
  consoleSeesSql, mayChange, ownAlert, type AlertAction, type AlertRow, type Location, type Recipients, type SafetyConfig, LINK_DEVICE, lockOfficerCode1, needUnlock, noteJoined, sentBefore } from './safety';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RISK_LEVELS = ['caution', 'high', 'extreme'];
const ACTIONS: readonly AlertAction[] = ['acknowledge', 'radio_ok', 'escalate', 'clear', 'cancel'];
const CONSOLE: readonly StaffRole[] = ['dispatch', 'team_supervisor', 'compliance_lead'];
/** How far a handset's sighting time may sit from the server's (the rebuild's limits). */
const MAX_SIGHTING_AGE_MS = 10 * 60_000;
const MAX_CLOCK_AHEAD_MS = 60_000;
/** The handset's own soft Code 1 is accepted this much before the deadline (clock skew, D27). */
const HANDSET_EARLY_MS = 5_000;

/** The statuses each console action starts from (the rebuild's apps/shared/safety-alerts.mjs). */
const FROM: Record<string, Partial<Record<AlertAction, readonly string[]>>> = {
  soft_code1: { acknowledge: ['active'], radio_ok: ['active', 'radio_requested'], escalate: ['active', 'radio_requested'] },
  code1: { acknowledge: ['active'], clear: ['active', 'acknowledged'], cancel: ['active', 'acknowledged'] },
};

type Staff = NonNullable<Ctx['staff']>;
/** A handset: its officer number ("unknown" when it has none) and its device key. */
type Me = { officer: string; keyId: string };
type Viewer = { staff: Staff } | Me;

/**
 * Whether an alert or hit is this handset's officer's own. Without an officer number every handset
 * reads as "unknown", so the device key is the identity then: two unidentified handsets are never
 * one officer (their duress is never merged, and neither sees or cancels the other's as its own).
 */
const isMine = (me: Me, officer: string, keyId: string | null) => officer === me.officer && (me.officer !== 'unknown' || keyId === me.keyId);
/** The same rule in SQL on `alerts a`, with the officer and key as parameters. */
const mineSql = (officer: string, key: string) => `(a.officer_number = ${officer} and (${officer} <> 'unknown' or a.device_key_id = ${key}))`;
/** A hit is the officer's own, or one reported as "unknown" from this handset before the number was known. */
const isMyHit = (me: Me, officer: string, keyId: string | null) => isMine(me, officer, keyId) || (officer === 'unknown' && keyId === me.keyId);
type Q = Pick<Db, 'query'>;

const bad = (message: string) => new HttpError(400, 'invalid', message);
const iso = (v: unknown) => (v === null || v === undefined ? null : new Date(v as string | number | Date).toISOString());

/** The rebuild's `{ latitude, longitude, accuracyMeters }`; null or absent means no fix. */
function position(v: unknown): Location {
  if (v === null || v === undefined) return null;
  const p = v as Record<string, unknown>;
  const ok = typeof v === 'object' && !Array.isArray(v)
    && Object.keys(p).every((k) => ['latitude', 'longitude', 'accuracyMeters'].includes(k))
    && Number.isFinite(p.latitude) && Math.abs(p.latitude as number) <= 90
    && Number.isFinite(p.longitude) && Math.abs(p.longitude as number) <= 180
    && (p.accuracyMeters === null || p.accuracyMeters === undefined || (Number.isFinite(p.accuracyMeters) && (p.accuracyMeters as number) >= 0 && (p.accuracyMeters as number) <= 100_000));
  if (!ok) throw bad('Location must be a latitude and longitude');
  return { lat: p.latitude as number, lng: p.longitude as number, ...(p.accuracyMeters === null || p.accuracyMeters === undefined ? {} : { accuracyM: Math.round(p.accuracyMeters as number) }) };
}

function optionalText(v: unknown, max: number, message: string): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' || v.length > max) throw bad(message);
  return v.trim() || null;
}

const uuidParam = (c: Ctx, message: string) => {
  const id = c.params.id ?? '';
  if (!UUID.test(id)) throw bad(message);
  return id.toLowerCase();
};

/** A retry key that is a UUID names the alert, so a retried raise is the same alert. */
const idempotencyKey = (c: Ctx) => {
  const k = str(c.req.headers['idempotency-key'], 64).trim().toLowerCase();
  return UUID.test(k) ? k : undefined;
};

/** The actions this viewer may take now (shown on each alert, as in the rebuild). */
function permitted(viewer: Viewer, a: { kind: string; status: string; officer_number: string; device_key_id: string | null; recipients: Recipients }): AlertAction[] {
  const open = (action: AlertAction) => FROM[a.kind]?.[action]?.includes(a.status) ?? false;
  if ('officer' in viewer) return a.kind === 'code1' && isMine(viewer, a.officer_number, a.device_key_id) && open('cancel') ? ['cancel'] : [];
  const s = viewer.staff;
  if (ownAlert(s, a)) return a.kind === 'code1' && open('cancel') ? ['cancel'] : []; // BE-19
  const mayAct = a.kind === 'code1' || s.role === 'dispatch' || (a.recipients?.staffIds ?? []).includes(s.id);
  return mayAct ? ACTIONS.filter(open) : [];
}

/** The rebuild's alert shape, plus `officerNumber` (D37) and, for handsets, `received`. */
function alertView(viewer: Viewer, a: Record<string, any>) {
  const last = a.last_location as { lat: number; lng: number; accuracyM: number | null } | null;
  const where = last ?? (a.lat === null ? null : { lat: a.lat, lng: a.lng, accuracyM: a.accuracy_m });
  const entry = (a.hit?.entry ?? {}) as Record<string, string>;
  return {
    id: a.id,
    kind: a.kind,
    status: a.status,
    version: a.version,
    cause: a.cause,
    officer: { id: a.officer_account_id ?? null, name: a.officer_name ?? null },
    officerNumber: a.officer_number,
    raisedBy: a.raised_by,
    raisedAt: iso(a.raised_at),
    location: where ? { latitude: where.lat, longitude: where.lng, accuracyMeters: where.accuracyM ?? null } : null,
    recipients: { reason: a.recipients?.reason ?? null, fallback: Boolean(a.recipients?.fallback) },
    acknowledgedAt: iso(a.acknowledged_at),
    acknowledgedBy: a.acknowledged_by ?? null,
    closedAt: iso(a.closed_at),
    closedBy: a.closed_by ?? null,
    outcome: a.outcome ?? null,
    escalatedFrom: a.escalated_from ?? null,
    escalatedTo: a.escalated_to ?? null,
    hit: a.hit
      ? {
          id: a.resolved_hit_id,
          plate: a.hit.plate,
          registrationState: null,
          listName: entry.listName || null,
          riskLevel: entry.riskLevel || null,
          alertMessage: entry.alertMessage || null,
          vehicle: { make: entry.make || undefined, type: entry.type || undefined, colour: entry.colour || undefined },
          seenAt: iso(a.hit.at),
          response: a.hit.response ?? null,
          respondedAt: iso(a.hit.responded_at),
          note: a.hit.note ?? null,
        }
      : null,
    actions: permitted(viewer, a as never),
    ...('officer' in viewer && a.received !== undefined ? { received: a.received } : {}),
  };
}

const VIEW_COLS = `${ALERT_COLS}, (select st.account_id from staff st where st.officer_number = a.officer_number limit 1) as officer_account_id`;

async function readAlert(q: Q, viewer: Viewer, id: string) {
  const a = (await q.query(`select ${VIEW_COLS} from alerts a where a.id = $1`, [id])).rows[0];
  if (!a) throw new HttpError(404, 'not_found', 'Alert not found');
  return alertView(viewer, a);
}

export function registerSafetyAliases(
  r: Router,
  db: Db,
  cfg: SafetyConfig,
  h: {
    now: () => number;
    needDevice: (c: Ctx, allow?: DeviceAccess) => Promise<string>;
    seesOthers: (c: Ctx) => boolean;
    officerProven: (c: Ctx) => boolean;
    deviceOfficer: (c: Ctx) => Promise<string>;
    staffAuth: (c: Ctx, roles?: readonly StaffRole[]) => Promise<Staff>;
    audit: (c: Ctx, action: string, entity: string, id: string, data?: unknown) => Promise<unknown>;
  },
): void {
  const actions = alertActions(cfg, h.now);

  /** The officer's own hit, locked; 404 for an unknown hit or another officer's. */
  async function ownHit(q: Q, id: string, me: Me) {
    const hit = (await q.query<{ id: string; officer_number: string; device_key_id: string | null; response: string | null; ack_deadline: Date; lat: number | null; lng: number | null; accuracy_m: number | null }>(
      'select id, officer_number, device_key_id, response, ack_deadline, lat, lng, accuracy_m from hot_hits where id = $1 for no key update', [id],
    )).rows[0];
    if (!hit || !isMyHit(me, hit.officer_number, hit.device_key_id)) throw new HttpError(404, 'not_found', 'Hit not found');
    return hit;
  }
  const hitLocation = (hit: { lat: number | null; lng: number | null; accuracy_m: number | null }): Location =>
    hit.lat === null || hit.lng === null ? null : { lat: hit.lat, lng: hit.lng, ...(hit.accuracy_m === null ? {} : { accuracyM: hit.accuracy_m }) };

  /* ── Field: the handset ── */

  r.on('POST', '/api/safety/hot-list-hits', async (c) => {
    const keyId = await h.needDevice(c, 'emergency');
    const officer = await h.deviceOfficer(c);
    const b = await c.body<Record<string, unknown>>();
    const id = str(b.id, 64).toLowerCase();
    if (!UUID.test(id)) throw bad('A hit identifier is required');
    const plate = typeof b.plate === 'string' ? plateKey(b.plate) : '';
    if (plate.length < 1 || plate.length > 10) throw bad('Enter the matched plate');
    const state = b.registrationState === null || b.registrationState === undefined ? null : String(b.registrationState).trim().toUpperCase();
    if (state !== null && !/^[A-Z]{2,3}$/.test(state)) throw bad('Unknown registration state');
    const entryId = typeof b.hotListEntryId === 'string' ? b.hotListEntryId.trim() : '';
    if (!entryId || entryId.length > 64) throw bad('The hot-list entry is required');
    if (!RISK_LEVELS.includes(b.riskLevel as string)) throw bad('Unknown risk level');
    const message = typeof b.alertMessage === 'string' ? b.alertMessage.trim() : '';
    if (!message || message.length > 160) throw bad('The hot-list alert message is required');
    const listName = optionalText(b.listName, 120, 'List name is too long');
    const vehicle: Record<string, string> = {};
    if (b.vehicle !== null && b.vehicle !== undefined) {
      if (typeof b.vehicle !== 'object' || Array.isArray(b.vehicle)) throw bad('Vehicle must be an object');
      for (const [k, max] of [['make', 60], ['type', 60], ['colour', 40]] as const) {
        const v = optionalText((b.vehicle as Record<string, unknown>)[k], max, `Vehicle ${k} is too long`);
        if (v) vehicle[k] = v;
      }
    }
    const location = position(b.location);
    const now = h.now();
    const seenAt = b.seenAt === null || b.seenAt === undefined ? now : b.seenAt;
    if (!Number.isSafeInteger(seenAt) || (seenAt as number) < now - MAX_SIGHTING_AGE_MS || (seenAt as number) > now + MAX_CLOCK_AHEAD_MS) {
      throw bad('The sighting time is outside the accepted window; check the handset clock');
    }
    const row = await tx(db, async (q) => {
      await upsertHit(q, keyId, {
        id, plate: b.plate, hotListEntryId: entryId, at: seenAt, officerNumber: officer,
        location: location && { lat: location.lat, lng: location.lng, accuracyM: location.accuracyM },
        entry: { ...vehicle, riskLevel: b.riskLevel, alertMessage: message },
        where: { listName: listName ?? '' },
      }, cfg);
      return (await q.query<{ officer_number: string; device_key_id: string | null; ack_deadline: Date }>('select officer_number, device_key_id, ack_deadline from hot_hits where id = $1', [id])).rows[0]!;
    });
    if (!isMyHit({ officer, keyId }, row.officer_number, row.device_key_id)) throw new HttpError(409, 'conflict', 'This hit identifier is already in use');
    send(c.res, 201, { hitId: id, ackDeadline: iso(row.ack_deadline), ackSeconds: cfg.hotAckSeconds });
  });

  // The officer's answer to the pop-up. The first answer stands; a later one is reported back.
  r.on('POST', '/api/safety/hot-list-hits/:id/response', async (c) => {
    const id = uuidParam(c, 'Invalid hit identifier');
    const keyId = await h.needDevice(c, 'emergency');
    const officer = await h.deviceOfficer(c);
    const b = await c.body<Record<string, unknown>>();
    if (b.response !== 'safe_clear' && b.response !== 'code1') throw bad('Answer SAFE & CLEAR or CODE 1');
    const note = optionalText(b.note, 1000, 'Note must be at most 1000 characters');
    const now = h.now();
    return tx(db, async (q) => {
      // Before the hit, as officerCode1ForHit does, so that the two routes cannot deadlock.
      if (b.response === 'code1') await lockOfficerCode1(q, officer);
      const hit = await ownHit(q, id, { officer, keyId });
      if (!mayChange({ officer, keyId, proven: h.officerProven(c) }, hit)) throw new HttpError(404, 'not_found', 'Hit not found');
      if (hit.response) return { response: hit.response, recorded: false };
      if (b.response === 'safe_clear') {
        await recordResponse(q, id, { response: 'safe_clear', at: now, officer, ...(note ? { note } : {}) });
        return { response: 'safe_clear', recorded: true };
      }
      const out = await officerCode1ForHit(q, cfg, { id: idempotencyKey(c), hitId: id, officer, keyId, at: now, now, location: hitLocation(hit), proven: h.officerProven(c), ...(note ? { note } : {}) });
      return { response: 'code1', recorded: true, alert: await readAlert(q, { officer, keyId }, out.id) };
    });
  });

  // The handset's own soft Code 1 at the deadline; the watchdog raises the same alert if it cannot.
  r.on('POST', '/api/safety/hot-list-hits/:id/soft-code1', async (c) => {
    const id = uuidParam(c, 'Invalid hit identifier');
    const keyId = await h.needDevice(c, 'emergency');
    const officer = await h.deviceOfficer(c);
    const location = position((await c.body<Record<string, unknown>>()).location);
    const now = h.now();
    return tx(db, async (q) => {
      const hit = await ownHit(q, id, { officer, keyId });
      if (hit.response) return { status: 'not_needed', response: hit.response };
      if (hit.ack_deadline.getTime() - HANDSET_EARLY_MS > now) throw new HttpError(409, 'too_early', 'The acknowledgement time has not passed');
      const out = await raiseAlert(q, cfg, { kind: 'soft_code1', hitId: id, cause: 'hot_list_timeout', raisedBy: 'handset', officerNumber: hit.officer_number === 'unknown' ? officer : hit.officer_number, keyId, at: now, location: location ?? hitLocation(hit), now });
      return { status: 'raised', alert: await readAlert(q, { officer, keyId }, out.id) };
    });
  });

  /* Officer duress (D40): one open Code 1 per officer. A repeat press returns the open one, logged
     on it: 201 { alert, created: true } for a new Code 1, 200 { alert, created: false } otherwise. */
  r.on('POST', '/api/safety/code1', async (c) => {
    const keyId = await h.needDevice(c, 'emergency');
    const officer = await h.deviceOfficer(c);
    const b = await c.body<Record<string, unknown>>();
    const location = position(b.location);
    const note = optionalText(b.note, 1000, 'Note must be at most 1000 characters');
    const now = h.now();
    const out = await tx(db, async (q) => {
      // One officer's presses run one at a time, so two at once still make one alarm.
      await lockOfficerCode1(q, officer === 'unknown' ? `key:${keyId}` : officer);
      const before = await sentBefore(q, officer, idempotencyKey(c));
      if (before) return { alert: await readAlert(q, { officer, keyId }, before.id), created: false };
      const open = (await q.query<{ id: string }>(`select a.id from alerts a where a.kind = 'code1' and ${mineSql('$1', '$2')} and ${OPEN} order by a.raised_at limit 1 for update`, [officer, keyId])).rows[0];
      if (open) {
        await event(q, open.id, officer, 'officer', 'officer_duress_repeat', note);
        await noteJoined(q, open.id, idempotencyKey(c));
        return { alert: await readAlert(q, { officer, keyId }, open.id), created: false };
      }
      const raised = await raiseAlert(q, cfg, { id: idempotencyKey(c), kind: 'code1', cause: 'officer_duress', raisedBy: 'officer', officerNumber: officer, keyId, at: now, location, now });
      if (raised.created && note) await event(q, raised.id, officer, 'officer', 'officer_note', note);
      return { alert: await readAlert(q, { officer, keyId }, raised.id), created: raised.created };
    });
    send(c.res, out.created ? 201 : 200, out);
  });

  // The officer's position while their Code 1 is open.
  r.on('POST', '/api/safety/code1/:id/location', async (c) => {
    const id = uuidParam(c, 'Invalid alert identifier');
    const keyId = await h.needDevice(c, 'emergency');
    const officer = await h.deviceOfficer(c);
    const location = position((await c.body<Record<string, unknown>>()).location);
    if (!location) throw bad('A location fix is required');
    const now = h.now();
    return tx(db, async (q) => {
      const a = (await q.query<{ status: string; officer_number: string; device_key_id: string | null }>("select status, officer_number, device_key_id from alerts where id = $1 and kind = 'code1' for update", [id])).rows[0];
      if (!a || !isMine({ officer, keyId }, a.officer_number, a.device_key_id) || !mayChange({ officer, keyId, proven: h.officerProven(c) }, a)) throw new HttpError(404, 'not_found', 'Code 1 not found');
      if (['active', 'acknowledged'].includes(a.status) && a.device_key_id !== LINK_DEVICE) {
        await q.query('insert into alert_locations (alert_id, at, lat, lng, accuracy_m) values ($1,$2,$3,$4,$5)', [id, new Date(now), location.lat, location.lng, location.accuracyM ?? null]);
        await q.query("update alerts set version = version + 1, updated_at = now(), change_no = nextval('change_seq') where id = $1", [id]);
      }
      return { alert: await readAlert(q, { officer, keyId }, id) };
    });
  });

  // The raising officer may cancel their own Code 1 as raised in error; dispatch sees the reason.
  r.on('POST', '/api/safety/code1/:id/cancel', async (c) => {
    const id = uuidParam(c, 'Invalid alert identifier');
    const keyId = await h.needDevice(c, 'emergency');
    const officer = await h.deviceOfficer(c);
    const b = await c.body<Record<string, unknown>>();
    const reason = typeof b.reason === 'string' && b.reason.length <= 300 ? b.reason.trim() : '';
    if (!reason) throw bad('Say why the Code 1 was raised in error');
    return tx(db, async (q) => {
      const a = (await q.query<{ status: string; officer_number: string; device_key_id: string | null; data: { duressAlarm?: string } }>("select status, officer_number, device_key_id, data from alerts where id = $1 and kind = 'code1' for update", [id])).rows[0];
      if (!a || !isMine({ officer, keyId }, a.officer_number, a.device_key_id) || !mayChange({ officer, keyId, proven: h.officerProven(c) }, a)) throw new HttpError(404, 'not_found', 'Code 1 not found');
      if (!['active', 'acknowledged'].includes(a.status)) throw new HttpError(409, 'state', `This alert is already ${a.status}`);
      needUnlock(a, b);
      await q.query("update alerts set version = version + 1, status = 'cancelled', outcome = $2, closed_by = $3, closed_at = now(), updated_at = now(), change_no = nextval('change_seq') where id = $1", [id, `Raised in error: ${reason}`, `officer ${officer}`]);
      await event(q, id, officer, 'officer', 'code1_cancelled', reason);
      return { alert: await readAlert(q, { officer, keyId }, id) };
    });
  });

  /* ── The live feed: handsets (with a device key) and consoles ── */

  r.on('GET', '/api/safety/alerts', async (c) => {
    const since = new Date(h.now() - 12 * 3600_000);
    let alerts: Record<string, any>[];
    let recent: Record<string, any>[];
    let viewer: Viewer;
    if (c.req.headers['x-device-key']) {
      const keyId = await h.needDevice(c, 'emergency');
      const officer = await h.deviceOfficer(c);
      viewer = { officer, keyId };
      const branch = (await officerOf(db, officer))?.branch ?? cfg.defaultBranch;
      const received = `exists (select 1 from alert_receipts rc where rc.alert_id = a.id and rc.officer_number = $1) as received`;
      // Their own open alerts and every open Code 1 in their branch; closed history: their own only.
      // Not approved, or nobody signed in: only what this handset raised.
      const all = h.seesOthers(c);
      const mine = all ? mineSql('$1', '$3') : 'a.device_key_id = $3';
      alerts = (await db.query(`select ${VIEW_COLS}, ${received} from alerts a where ${OPEN} and (${mine} or ($4 and a.kind = 'code1' and a.branch = $2)) order by a.raised_at desc`, [officer, branch, keyId, all])).rows;
      recent = (await db.query(`select ${VIEW_COLS}, ${received} from alerts a where not ${OPEN} and ${mine} and a.closed_at > $2 order by a.closed_at desc limit 20`, [officer, since, keyId])).rows;
    } else {
      const s = await h.staffAuth(c, CONSOLE);
      viewer = { staff: s };
      // BE-19: filtered in SQL before the limit, so others' closures never push out this person's.
      const sees = consoleSeesSql('$1', '$2', '$3');
      const who = [s.id, s.officerNumber, s.role === 'dispatch'];
      alerts = (await db.query(`select ${VIEW_COLS} from alerts a where ${OPEN} and ${sees} order by a.raised_at desc`, who)).rows;
      recent = (await db.query(`select ${VIEW_COLS} from alerts a where not ${OPEN} and ${sees} and a.closed_at > $4 order by a.closed_at desc limit 20`, [...who, since])).rows;
    }
    // When the server watchdog next falls due (the earliest unanswered hit's deadline plus grace):
    // a time only, no plate, officer or hit detail.
    const due = (await db.query<{ due: Date | null }>(
      'select min(h.ack_deadline) + make_interval(secs => $1) as due from hot_hits h where h.response is null and not exists (select 1 from alerts a where a.hit_id = h.id)',
      [cfg.watchdogGraceSeconds],
    )).rows[0]?.due;
    return { alerts: alerts.map((a) => alertView(viewer, a)), recent: recent.map((a) => alertView(viewer, a)), ...(due ? { watchdogDue: iso(due) } : {}) };
  });

  /* ── Console: dispatch and supervisors ── */

  r.on('POST', '/api/safety/alerts/:id/actions', async (c) => {
    const id = uuidParam(c, 'Invalid alert identifier');
    const b = await c.body<Record<string, unknown>>();
    const action = b.action as AlertAction;
    if (!ACTIONS.includes(action) || !Number.isSafeInteger(b.version) || (b.version as number) < 1) throw bad('Action and current version are required');
    const s = await h.staffAuth(c, CONSOLE);
    const viewer: Viewer = { staff: s };
    const out = await tx(db, async (q) => {
      const a = (await q.query<AlertRow & { version: number }>('select kind, status, recipients, officer_number, version from alerts where id = $1 for update', [id])).rows[0];
      if (!a) throw new HttpError(404, 'not_found', 'Alert not found');
      if (a.version !== b.version) throw new HttpError(409, 'version', 'This alert changed. Refresh before acting.');
      if (!FROM[a.kind]?.[action]) throw new HttpError(409, 'state', 'This action does not apply to this alert');
      const done = await actions[action](q, a, s, b, id);
      const escalatedTo = typeof done.code1 === 'string' ? done.code1 : null;
      return { alert: await readAlert(q, viewer, id), ...(escalatedTo ? { escalatedTo: await readAlert(q, viewer, escalatedTo) } : {}) };
    });
    await h.audit(c, `alert_${action.replace('_', '-')}`, 'alert', id, b);
    return out;
  });
}
