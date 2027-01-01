/**
 * PlateWatch backend: device API (sync, soft Code 1 alerts, I-N statements, evidence, updates,
 * payment lookup) and the CommandMAPS console API. See docs/BACKEND.md.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { canonical, GENESIS_HASH, keyIdOf, sha256Hex, verifyStatement } from '../src/lib/inNumber';
import { councilName } from '../src/lib/listIndex';
import { buildEvidencePackage, handoffPhotoMeta, type PackagePhoto } from './evidencePackage';
import { normalisePlate, plateKey } from '../src/lib/plate';
import { classifyLegacyNotices, tx, UNKNOWN_DECIDED_SQL, txChanges, type Db, type Tx } from './db';
import { applyCors, CONSOLE_ROLES, HttpError, MANAGER_ROLES, need, num, readBody, Router, send, STAFF_ROLES, str, type Ctx, type DeviceAccess, type StaffRole } from './http';
import { checkSignedBody, signedDevice } from './signedRequest';
import { councilDay, recordResponse, mayChange, registerSafety, upsertHit, type SafetyConfig } from './safety';
import { acceptBundle, recordInfringementEvent, VOID_REASONS, type BundleIn } from './verify';
import { acceptAmendment, acceptedAmendments, type AmendmentIn } from './amendments';
import { applyAmendments, scanPhotoId } from '../src/lib/evidenceAmend';
import { TAG_REMOVAL_REASONS } from '../src/lib/tagSync';
import { officerDigits } from '../src/lib/inNumber';
import { scanOfficer, taggingOfficer, verifiedOfficer } from './scanOfficer';
import { validPermitDate } from '../src/lib/permit';

import { developmentAuth, type Auth } from './auth';
import { ON_DUTY_SQL, registerDuty } from './duty';
import { registerSafetyAliases } from './safetyAliases';
import { ownAlertsOnly, principalOf, staffRoleOf, type Principal } from './principal';
import { registerLists, type ListMode } from './lists';
import { inDaySql, registerDashboard, warningsOn } from './dashboard';
import { registerSharedHotLists, sharedHotLists } from './sharedHotLists';
import { registerSightings } from './sightings';
import { registerReleases, type UpdateDefaults } from './releases';
import { ProviderUnavailable, type PaymentProvider } from './paymentProvider';
import { registerPay, type PayConfig } from './pay/portal';
import type { PhotoStorage } from './photoStorage';
import { registerPublicNotices } from './publicNotices';
import { kerbLines } from '../src/lib/signForm';
import type { StripeClient, StripeConfig } from './stripe';
import type { EvidencePhoto, IssuedRecord, PatrolAreaAssignment, ServiceMethod, StreetSide } from '../src/lib/types';

export interface Config {
  council: string;
  deviceToken?: string;
  consoleToken?: string;
  auth?: Auth;
  photos?: PhotoStorage;
  payments?: PaymentProvider;
  /** Allowed CORS origins, or ['*']. */
  corsOrigins: string[];
  /** Built PlateWatch app (dist/) to serve at /, if present. */
  appDir?: string;
  /**
   * The console (React, npm run console:build → dist-console/), served at /console/. The old
   * /console/next/ addresses redirect here (console switchover, 21/12/2026).
   */
  consoleDir?: string;
  /** CivicMAPS design tokens and fonts (src/styles/civicmaps), served at /console/civicmaps/. */
  tokensDir?: string;
  version: string;
  /** WS3 4.2: serve the cross-officer plate history (PLATEWATCH_SHARED_HISTORY=on). Off by default. */
  sharedHistory?: boolean;
  /** The council's offence table (OQ30-8), e.g. from PLATEWATCH_OFFENCES. */
  offences?: { code: string; label: string }[];
  now?: () => number;
  safety: SafetyConfig;
  /**
   * Test issue mode (owner 15/12/2026; PLATEWATCH_TEST_ISSUES=on): handsets may issue and print
   * test infringements against this server, each marked TEST - NOT A VALID NOTICE. Off by default.
   */
  testIssues?: boolean;
  /**
   * Review R3: the last watchdog pass for this context, for /api/health. The watchdog raises the soft
   * Code 1 when a handset could not; monitoring watches `watchdog.stale`.
   */
  watchdog?: () => { lastPassAt: number | null; lastErrorAt: number | null; lastError: string | null };
  /** WS5: how lists sync (PLATEWATCH_LIST_MODE). Development unless set to enforcementmaps. */
  listMode?: ListMode;
  /**
   * Handset sign-in is on (console decision 3c): lists come from the console only, handset lists
   * stay on the handset, and the EnforcementMAPS list rules apply whatever `listMode` says.
   */
  listsLocal?: boolean;
  /** Other contexts whose hot lists this one's handsets are also given (owner 26/12/2026). */
  sharedHotLists?: () => readonly import('./sharedHotLists').HotListSource[];
  /** Published app releases for in-app updates (owner 10/12/2026): latest.json, apk/, web/. */
  releases?: PhotoStorage;
  /** The council's update defaults; a device's own device management (e.g. Intune) overrides them. */
  updateDefaults?: UpdateDefaults;
  /**
   * Hosted (WS4 D34): the CivicMAPS host's principal for this app. Standalone, the front router
   * attaches the session's principal to each request instead.
   */
  principal?: Principal;
  locationAccess?: import('./identity').Identity['locationAccess'];
  /** Standalone with accounts: the council's sign-in and account events, which the compliance lead's Audit adds. */
  councilAudit?: (limit: number) => Promise<import('./identity').CouncilAuditRow[]>;
  /** One account's trail in this council (identity.accountAudit). */
  accountAudit?: (accountId: string, limit: number) => Promise<import('./identity').CouncilAuditRow[]>;
  /** WS2 part A2: sightings across every branch of the council, for an account with a governance grant. */
  governance?: import('./sightings').SightingsHelpers['governance'];
  /** Duty sign-off ends the officer's handset session (D32): the identity service does it. */
  onDutySignOff?: (e: { accountId: string; tokenHash?: string }) => Promise<void>;
  /** The pay-your-fine portal (owner 17/12/2026) at /pay/<council>/<branch>/; off when absent. */
  pay?: PayConfig;
  /** The portal's static files (server/pay/public). */
  payDir?: string;
  /**
   * The public notice look-up (owner 16/12/2026): the secret that signs photo links and, when set up,
   * Stripe Connect for Pay now. Absent: no public routes are served.
   */
  publicNotices?: { linkSecret: string; stripe?: { client: StripeClient; config: StripeConfig } };
  /** Public look-up page static files (server/public), served at /notices/. */
  publicDir?: string;
}

const MB = 1024 * 1024;
const reviewJson = (r: Record<string, unknown>) => ({
  id: r.id, reference: r.reference, number: r.number, grounds: r.grounds, explanation: r.explanation, name: r.name, email: r.email, phone: r.phone ?? null,
  status: r.status, createdAt: (r.created_at as Date).toISOString(), closedAt: r.closed_at ? (r.closed_at as Date).toISOString() : null, closedBy: r.closed_by ?? null, outcome: r.outcome ?? null,
});
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const ms = (d: Date | null | undefined) => (d ? d.getTime() : null);


/** Decision 3c: why a manager closes a report without linking a list. */
export const REPORT_CLOSE_REASONS: Record<string, string> = {
  already_published: 'Already published',
  duplicate: 'Duplicate report',
  no_restriction: 'No restriction applies',
  not_council: 'Not council-managed',
  other: 'Other',
};

export function createApp(db: Db, cfg: Config) {
  const now = () => (cfg.now ? cfg.now() : Date.now());
  const r = new Router();
  // Decision 3c: with handset sign-in on, the EnforcementMAPS list rules apply.
  const listMode: ListMode = cfg.listsLocal ? 'enforcementmaps' : cfg.listMode ?? 'development';

  const auth = cfg.auth ?? developmentAuth(cfg.deviceToken ?? '', cfg.consoleToken ?? '');
  /** The signed-in account (standalone session) or the host's principal (hosted); none on the legacy paths. */
  const principal = (c: Ctx): Principal | undefined => principalOf(c.req) ?? cfg.principal;
  /** The handset itself: the transport credential and its signature. Its registration is needDevice's. */
  const deviceAuth = async (c: Ctx) => {
    if (cfg.principal) {
      // Hosted: the host authenticated the officer and the handset (EnforcementMAPS enrolment).
      c.device = { keyId: str(c.req.headers['x-device-key'], 64) || cfg.principal.userId, officerNumber: cfg.principal.officerNumber };
      return undefined;
    }
    // The device token (or OIDC device token) stays the transport credential, with or without a session.
    const identity = await auth.authenticate(c, 'device');
    const proof = await signedDevice(c.req);
    const p = principalOf(c.req);
    const row = (await db.query<{ status: 'pending' | 'approved' | 'revoked'; public_jwk: JsonWebKey }>('select status, public_jwk from devices where key_id = $1', [proof.keyId])).rows[0];
    // The key id is a short hash of the key: the key registered under it is the one that must sign.
    if (row && `${row.public_jwk.x}.${row.public_jwk.y}` !== proof.publicKey) throw new HttpError(401, 'signature', 'This request is not signed by the handset it names.');
    c.device = { keyId: proof.keyId, officerNumber: p ? p.officerNumber : identity?.officerNumber, status: row?.status };
    return identity;
  };
  /**
   * What a handset may do (Codex review 26/12/2026), in one place. By default it must be approved and,
   * once handsets sign in, someone must be signed in on it. `known`: registered, whatever its status
   * (its own status page). `emergency`: a hot-list hit, its answer and a Code 1 are never refused for
   * approval, revocation or sign-in; the console shows the handset's status on the alert.
   */
  const needDevice = async (c: Ctx, allow: DeviceAccess = 'approved'): Promise<string> => {
    const identity = await deviceAuth(c);
    const keyId = c.device!.keyId;
    if (allow !== 'emergency' && !cfg.principal) {
      const status = c.device!.status;
      if (!status) throw new HttpError(403, 'unknown_device', 'Register this device first.');
      if (allow === 'approved' && status !== 'approved') throw new HttpError(403, 'device_not_approved', `Device key ${keyId} is ${status}.`);
      if (allow === 'approved' && !signedIn(c)) throw new HttpError(401, 'sign_in', 'Sign in to continue.');
    }
    const p = principalOf(c.req);
    if (p) {
      // The account signed in on this key (devices.account_id); a key moving between accounts is audited.
      const moved = await db.query<{ before: string | null }>(
        'with o as (select account_id from devices where key_id = $1) update devices set account_id = $2 where key_id = $1 and account_id is distinct from $2 returning (select account_id from o) as before',
        [keyId, p.userId],
      );
      const before = moved.rows[0]?.before;
      if (before) await db.query("insert into audit_log (actor, role, action, entity, entity_id, data) values ($1,'officer','device_account_changed','device',$2,$3)", [`${p.name} (${p.userId})`, keyId, JSON.stringify({ from: before, to: p.userId })]);
    }
    if (identity) {
      const row = (await db.query('select 1 from devices where key_id = $1 and auth_subject = $2 and officer_number = $3', [keyId, identity.subject, identity.officerNumber])).rowCount;
      if (!row) throw new HttpError(403, 'device_key', 'This device key is not registered to your account.');
    }
    return keyId;
  };
  /** Someone is signed in on this handset, or this server does not ask handsets to sign in. */
  const signedIn = (c: Ctx) => !cfg.listsLocal || officerProven(c);
  /** The officer comes from a sign-in, not from a number typed on the handset. */
  const officerProven = (c: Ctx) => !!principal(c) || (auth.mode === 'oidc' && !!c.device?.officerNumber);
  /** An approved handset in use sees colleagues' alerts; any other sees only what it raised itself. */
  const seesOthers = (c: Ctx) => !!cfg.principal || (c.device?.status === 'approved' && signedIn(c) && !ownAlertsOnly(c.req));
  const STAFF_COLS = "id, name, role, team, branch, nullif(trim(officer_number), '') as \"officerNumber\"";
  const staffAuth = async (c: Ctx, roles: readonly StaffRole[] = CONSOLE_ROLES): Promise<NonNullable<Ctx['staff']>> => {
    const p = principal(c);
    if (p) {
      const role = staffRoleOf(p.role, p.roleTier);
      if (role === 'officer' && !roles.includes('officer')) throw new HttpError(403, 'forbidden', 'Officers use the handset, not the console.');
      if (!roles.includes(role)) throw new HttpError(403, 'forbidden', `Only ${roles.join(' or ')} can do this.`);
      if (cfg.principal) return (c.staff = { id: p.userId, name: p.name, role, team: p.team ?? null, branch: 'parking', officerNumber: p.officerNumber || null });
      // Standalone: the account's row in this context's roster (linked at sign-in and on grant).
      const row = (await db.query<NonNullable<Ctx['staff']>>(`select ${STAFF_COLS} from staff where account_id = $1 and active`, [p.userId])).rows[0];
      if (!row) throw new HttpError(403, 'staff', 'Your account is not on this context\'s roster.');
      return (c.staff = row);
    }
    const identity = await auth.authenticate(c, 'console');
    const id = identity?.subject ?? str(c.req.headers['x-staff-id'], 64).trim();
    if (!id) throw new HttpError(400, 'staff', 'X-Staff-Id required: choose who you are from the roster.');
    const row = (await db.query<NonNullable<Ctx['staff']>>(`select ${STAFF_COLS} from staff where id = $1 and active`, [id])).rows[0];
    if (!row) throw new HttpError(401, 'staff', 'Not an active staff member in the roster.');
    if (row.role === 'officer') throw new HttpError(403, 'forbidden', 'Officers use the handset, not the console.');
    if (!roles.includes(row.role)) throw new HttpError(403, 'forbidden', `Only ${roles.join(' or ')} can do this.`);
    c.staff = row;
    return row;
  };
  const deviceOfficer = async (c: Ctx): Promise<string> => {
    // With a session the officer is the signed-in account (D13), never a header.
    const p = principal(c);
    if (p) return p.officerNumber || 'unknown';
    const header = str(c.req.headers['x-officer-number'], 12).trim();
    if (auth.mode === 'development' && header) return header;
    const row = (await db.query<{ officer_number: string }>('select officer_number from devices where key_id = $1', [c.device?.keyId])).rows[0];
    // Never refuse a Code 1 for want of an officer number: it is raised as "unknown" (device key kept).
    return row?.officer_number?.trim() || 'unknown';
  };
  /** `deviceOfficer`, or null where no number is known. */
  const knownOfficer = async (c: Ctx): Promise<string | null> => {
    const officer = await deviceOfficer(c);
    return officer === 'unknown' ? null : officer;
  };
  /** Audited as the console staff member, else as `self` (an officer acting from their own handset), else "system". */
  const audit = (c: Ctx, action: string, entity: string, id: string, data?: unknown, self?: { actor: string; role: string }) =>
    db.query('insert into audit_log (actor, role, action, entity, entity_id, data) values ($1,$2,$3,$4,$5,$6)', [c.staff ? `${c.staff.name} (${c.staff.id})` : self?.actor ?? 'system', c.staff?.role ?? self?.role ?? 'system', action, entity, id, data === undefined ? null : JSON.stringify(data)]);
  /** Review R07: the class of notice this server acts on (test notices in test issue mode). */
  const modeClass = (): 'test' | 'operational' => (cfg.testIssues ? 'test' : 'operational');
  /**
   * Review R07: notices from before classes are classed (once, guarded in the database) before any
   * action by class. The standalone server does it at start; a host that runs migrate and createApp
   * itself (the CivicMAPS host) gets it here, on first use.
   */
  // Run on each class-filtered action (cheap when nothing is unclassed): it also classes what older
  // instances write during a rolling deploy, after the first pass (review round 15).
  // A failure is logged, never the request's: the console reads on, and the next action classes again.
  const classLegacy = () => classifyLegacyNotices(db, !!cfg.testIssues).catch((e: unknown) => { console.warn('[platewatch-server] classing notices failed', e); return 0; });
  const classRefusal = (cls: string) => cls === 'unknown'
    ? 'This notice is of unknown class (not signed as a test, issued on a test server or before classes were kept): it is not acted on.'
    : cfg.testIssues ? 'This server is in test issue mode: only test notices are acted on.' : 'This is a test notice: it is not acted on by a live server.';
  const touchDevice = (keyId: string) => db.query('update devices set last_seen_at = now() where key_id = $1', [keyId]);

  /* ─────────────────────────── Public ─────────────────────────── */

  r.on('GET', '/api/auth/mode', async () => ({ mode: auth.mode }));

  /** OQ30-8: the council's offence labels for the handset (codes and labels only, no penalties). */
  r.on('GET', '/api/offences', async (c) => {
    await deviceAuth(c);
    return { offences: cfg.offences ?? [] };
  });

  /** WS3 4.2 (OQ35-5): every officer's sightings of a plate, newest first, without images. */
  r.on('GET', '/api/plate-history', async (c) => {
    const keyId = await needDevice(c);
    if (!cfg.sharedHistory) throw new HttpError(404, 'shared_history_off', 'Council plate history is not switched on for this backend.');
    const key = plateKey(normalisePlate(str(c.url.searchParams.get('plate'), 16)));
    if (!key) throw new HttpError(400, 'plate', 'plate required.');
    const rows = await db.query<{ id: string; plate: string; outcome: string; captured_at: Date; officer_number: string | null; officer_source: string | null; claimed_officer: string | null; list_id: string | null; lat: number | null; lng: number | null; accuracy_m: number | null; device_key_id: string | null }>(
      'select id, plate, outcome, captured_at, officer_number, officer_source, claimed_officer, list_id, lat, lng, accuracy_m, device_key_id from scans where plate_key = $1 order by captured_at desc limit 200',
      [key],
    );
    return {
      sightings: rows.rows.map((s) => ({ id: s.id, plate: s.plate, outcome: s.outcome, capturedAt: ms(s.captured_at), officerNumber: s.officer_number, ...(s.officer_source === 'upload' ? { officerAtUpload: true } : {}), ...(s.officer_source === 'claimed' && s.claimed_officer ? { claimedOfficer: s.claimed_officer } : {}), listId: s.list_id, location: s.lat === null ? null : { lat: s.lat, lng: s.lng, accuracyM: s.accuracy_m }, mine: s.device_key_id === keyId })),
    };
  });

  r.on('GET', '/api/health', async () => {
    await db.query('select 1');
    // features: what handsets may rely on. tag-permits: PX2 tags and permit details on tags are kept.
    // handoff-1.1: issued records with hand-off contract 1.1 are accepted (server/handoffContract.ts).
    // handoff-1.2: and 1.2, which adds offence 728 (permit zone, no valid permit; owner 15/12/2026).
    // handoff-1.3: and 1.3, which adds offence 621 (No Parking; owner 27/12/2026).
    // field-permits: permits added at the vehicle keep their details (number, dates, types, area).
    // evidence-amendments: signed photo and note changes after the issue (server/amendments.ts).
    // test-issues: a test server; handsets issue and print test notices against it (owner 15/12/2026).
    // permit-dates: a tag's permit with a date that is not a real one keeps its invalidDate mark (review R04).
    const features = ['tag-permits', 'handoff-1.1', 'handoff-1.2', 'handoff-1.3', 'field-permits', 'infringement-times', 'evidence-amendments', 'permit-dates', 'visitor-tags', ...(cfg.testIssues ? ['test-issues'] : [])];
    const w = cfg.watchdog?.();
    // Public: the error itself, which can name a hit or an alert, is in the server log only (review PW12).
    // A pass runs every 5 s; a minute without one means hits the handsets could not report are not being raised.
    const watchdog = w ? { lastPassAt: w.lastPassAt ? new Date(w.lastPassAt).toISOString() : null, stale: !w.lastPassAt || now() - w.lastPassAt > 60_000, lastError: w.lastError ? 'watchdog_error' : null, lastErrorAt: w.lastErrorAt ? new Date(w.lastErrorAt).toISOString() : null } : undefined;
    return { ok: true, council: cfg.council, version: cfg.version, time: new Date(now()).toISOString(), features, ...(watchdog ? { watchdog } : {}) };
  });

  /* ─────────────────────────── Device API ─────────────────────────── */

  r.on('POST', '/api/devices/register', async (c) => {
    const identity = await deviceAuth(c);
    const b = await c.body<{ publicJwk?: JsonWebKey; label?: string; officerNumber?: string }>();
    const jwk = b.publicJwk;
    if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || typeof jwk.x !== 'string' || typeof jwk.y !== 'string') throw new HttpError(422, 'invalid', 'publicJwk must be an EC P-256 public key.');
    const keyId = await keyIdOf(jwk);
    // A handset registers the key it signs with, and no other.
    if (!cfg.principal && keyId !== c.device!.keyId) throw new HttpError(403, 'device_key', 'A handset registers its own key only.');
    const pub = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
    const row = (
      await db.query<{ status: string }>(
        `insert into devices (key_id, public_jwk, label, officer_number, auth_subject, last_seen_at) values ($1,$2,$3,$4,$5, now())
         on conflict (key_id) do update set label = excluded.label, officer_number = excluded.officer_number, last_seen_at = now()
         where devices.auth_subject is not distinct from excluded.auth_subject
         returning status`,
        [keyId, JSON.stringify(pub), str(b.label, 120), identity?.officerNumber ?? str(b.officerNumber, 12), identity?.subject ?? null],
      )
    ).rows[0];
    if (!row) throw new HttpError(403, 'device_key', 'This key is registered to another identity.');
    return { keyId, status: row.status, council: cfg.council, hotAckSeconds: cfg.safety.hotAckSeconds };
  });

  /** Daily I-N pools the backend has accepted for an officer (recent days), for a handset to continue. */
  const poolsFor = async (officer: string) => {
    let digits: string;
    try {
      digits = officerDigits(officer);
    } catch {
      return [];
    }
    const rows = await db.query<{ day: string; last_sequence: number }>('select day, last_sequence from pools where officer = $1 order by day desc limit 3', [digits]);
    return rows.rows.map((p) => ({ day: p.day, lastSequence: p.last_sequence }));
  };

  r.on('GET', '/api/devices/me', async (c) => {
    const keyId = await needDevice(c, 'known');
    const row = (await db.query<{ status: string }>('select status from devices where key_id = $1', [keyId])).rows[0];
    if (!row) throw new HttpError(404, 'unknown_device', 'Register this device first.');
    await touchDevice(keyId);
    const officer = await deviceOfficer(c);
    const staff = (await db.query<{ patrol_area: PatrolAreaAssignment | null }>(
      'select patrol_area from staff where officer_number = $1 and active', [officer],
    )).rows[0];
    return { keyId, status: row.status, council: cfg.council, hotAckSeconds: cfg.safety.hotAckSeconds, pools: await poolsFor(officer), patrolArea: staff?.patrol_area ?? null, listMode, listsLocal: cfg.listsLocal === true };
  });

  r.on('POST', '/api/sync', async (c) => {
    const keyId = await needDevice(c);
    const me = { keyId, officer: await deviceOfficer(c), proven: officerProven(c) };
    const officer = auth.mode === 'oidc' ? await deviceOfficer(c) : undefined;
    // Review R06: the officer who uploads (signed in, else the handset's) is not the officer who
    // captured: a shared handset may send another officer's earlier, offline captures.
    const uploader = officer ?? await deviceOfficer(c);
    // The officer the server knows is sending (OIDC, a session or the hosted principal): a capture
    // officer that differs is kept as claimed, not verified. An authenticated sender with no number
    // ('unknown') verifies no officer: the capture officer is then claimed, not trusted.
    const p = principal(c);
    const verified = verifiedOfficer(p ? (p.officerNumber ?? '') : undefined, officer);
    const b = await c.body<{ scans?: unknown[]; observations?: unknown[]; hotEvents?: unknown[] }>();
    const accepted = { scans: [] as string[], observations: [] as string[], hotEvents: [] as string[] };
    const rejected: { kind: string; id: string; error: string }[] = [];
    await tx(db, async (q) => {
      for (const raw of (b.scans ?? []).slice(0, 200)) {
        const s = raw as Record<string, unknown> & { meta?: Record<string, unknown> & { officerNumber?: unknown; location?: { latitude?: number; longitude?: number; accuracy?: number } | null }; thumbJpegBase64?: string };
        const id = str(s.id, 64);
        const capturedAt = num(s.meta?.capturedAt);
        if (!id || !str(s.plate) || capturedAt === null || !/^[0-9a-f]{64}$/.test(str(s.sha256, 64))) {
          rejected.push({ kind: 'scan', id: id || '?', error: 'id, plate, meta.capturedAt and sha256 are required' });
          continue;
        }
        const { thumbJpegBase64, ...data } = s;
        const loc = s.meta?.location ?? null;
        const thumb = thumbJpegBase64 ? Buffer.from(String(thumbJpegBase64), 'base64') : null;
        const thumbKey = cfg.photos && thumb ? `thumb-${createHash('sha256').update(thumb).digest('hex')}` : null;
        if (thumbKey && thumb) await cfg.photos!.put(thumbKey, thumb, 'image/jpeg');
        const by = scanOfficer(s.meta, s.officerNumber, verified);
        const saved = await q.query(
          `insert into scans (id, device_key_id, officer_number, list_id, plate, plate_key, outcome, captured_at, lat, lng, accuracy_m, sha256, observation_id, thumb_jpeg, data, thumb_key, uploaded_by, officer_source, claimed_officer)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
           on conflict (id) do update set plate = excluded.plate, plate_key = excluded.plate_key, outcome = excluded.outcome, observation_id = excluded.observation_id,
             thumb_jpeg = case when excluded.thumb_key is not null then null else coalesce(excluded.thumb_jpeg, scans.thumb_jpeg) end,
             thumb_key = coalesce(excluded.thumb_key, scans.thumb_key), data = excluded.data, updated_at = now()
           where scans.sha256 = excluded.sha256 and scans.device_key_id = excluded.device_key_id`,
          [
            id, keyId, by.officer, str(s.listId, 64), normalisePlate(str(s.plate, 16)), plateKey(str(s.plate, 16)), str(s.outcome, 40), new Date(capturedAt),
            num(loc?.latitude), num(loc?.longitude), num(loc?.accuracy), str(s.sha256, 64), str(s.observationId, 64) || null,
            thumbKey ? null : thumb, JSON.stringify(data), thumbKey, uploader, by.source, by.claimed ?? null,
          ],
        );
        if (saved.rowCount) accepted.scans.push(id);
        else rejected.push({ kind: 'scan', id, error: 'Scan ID already belongs to different evidence or another device' });
      }
      for (const raw of (b.observations ?? []).slice(0, 200)) {
        const o = raw as Record<string, unknown>;
        const id = str(o.id, 64);
        const started = num(o.startedAt);
        if (!id || started === null) {
          rejected.push({ kind: 'observation', id: id || '?', error: 'id and startedAt are required' });
          continue;
        }
        const saved = await q.query(
          `insert into observations (id, device_key_id, list_id, plate, status, started_at, data) values ($1,$2,$3,$4,$5,$6,$7)
           on conflict (id) do update set status = excluded.status, plate = excluded.plate, started_at = excluded.started_at, data = excluded.data, updated_at = now()
           where observations.device_key_id = excluded.device_key_id`,
          [id, keyId, str(o.listId, 64), str(o.plate, 16), str(o.status, 20), new Date(started), JSON.stringify(o)],
        );
        if (saved.rowCount) accepted.observations.push(id);
        else rejected.push({ kind: 'observation', id, error: 'Observation ID already belongs to another device' });
      }
      for (const raw of (b.hotEvents ?? []).slice(0, 200)) {
        const e = raw as Record<string, unknown>;
        const res = await upsertHotEvent(q, me, e);
        if (res) rejected.push({ kind: 'hotEvent', id: str(e.id, 64) || '?', error: res });
        else accepted.hotEvents.push(str(e.id, 64));
      }
    });
    await touchDevice(keyId);
    return { accepted, rejected };
  });

  async function upsertHotEvent(q: { query: Db['query'] }, me: { keyId: string; officer: string; proven: boolean }, e: Record<string, unknown>): Promise<string | null> {
    const { keyId } = me;
    const id = str(e.id, 64);
    const at = num(e.at);
    if (!id || at === null || !str(e.plate) || !str(e.hotListEntryId)) return 'id, at, plate and hotListEntryId are required';
    // Officer-safety flow (25/11/2026): a hit opens the pop-up; an acknowledgement answers it.
    if (e.kind === 'hit' && e.hit) await upsertHit(q as never, keyId, e.hit as Record<string, unknown>, cfg.safety);
    const hit = e.kind === 'acknowledged' && e.hitId && e.response
      ? (await q.query<{ officer_number: string; device_key_id: string | null }>('select officer_number, device_key_id from hot_hits where id = $1', [str(e.hitId, 64)])).rows[0]
      : undefined;
    // Only the hit's own handset (or its signed-in officer) answers it.
    if (hit && mayChange(me, hit))
      await recordResponse(q as never, str(e.hitId, 64), { response: str(e.response, 20), note: str(e.note, 1000), at, officer: str(e.officerNumber, 12) });
    const loc = e.location as { lat?: number; lng?: number; accuracyM?: number } | null;
    await q.query(
      `insert into hot_events (id, device_key_id, kind, plate, plate_key, hot_list_entry_id, scan_id, at, officer_number, lat, lng, accuracy_m, data)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) on conflict (id) do update set data = excluded.data
       where hot_events.device_key_id is not distinct from excluded.device_key_id`,
      [id, keyId, str(e.kind, 40), str(e.plate, 16), plateKey(str(e.plate, 16)), str(e.hotListEntryId, 64), str(e.scanId, 64) || null, new Date(at), str(e.officerNumber, 12), num(loc?.lat), num(loc?.lng), num(loc?.accuracyM), JSON.stringify(e)],
    );
    return null;
  }

  r.on('POST', '/api/infringements/statements', async (c) => {
    const keyId = await needDevice(c);
    const b = await c.body<BundleIn>();
    if (b.keyId !== keyId) throw new HttpError(422, 'key_mismatch', 'Bundle key does not match X-Device-Key.');
    if (!str(b.scanId, 64)) throw new HttpError(422, 'invalid', 'scanId is required.');
    const out = await txChanges(db, (q) => acceptBundle(q, b, {
      council: cfg.council, now: now(), oidcOfficer: auth.mode === 'oidc' ? c.device?.officerNumber ?? '' : undefined, testServer: !!cfg.testIssues,
    }));
    await touchDevice(keyId);
    return out;
  });

  /** Void without a reissue: waits for supervisor approval (owner, 23/11/2026). */
  r.on('POST', '/api/infringements/:number/void-request', async (c) => {
    const keyId = await needDevice(c);
    const b = await c.body<{ reason?: string; note?: string; requestedAt?: number; officerNumber?: string }>();
    const reason = str(b.reason, 40);
    if (!(VOID_REASONS as readonly string[]).includes(reason)) throw new HttpError(422, 'invalid', `reason must be one of ${VOID_REASONS.join(', ')}.`);
    return txChanges(db, async (q) => {
      const row = (await q.query<{ status: string; key_id: string }>('select status, key_id from infringements where number = $1 for update', [c.params.number])).rows[0];
      if (!row) throw new HttpError(404, 'not_found', 'No such infringement (sync the issue first).');
      if (row.key_id !== keyId) throw new HttpError(403, 'forbidden', 'Only the issuing device can request a void.');
      if (row.status === 'void_requested') return { status: 'void_requested' };
      if (row.status !== 'issued') throw new HttpError(409, 'state', `A ${row.status} infringement cannot be voided.`);
      const request = { reason, note: str(b.note, 500), requestedAt: num(b.requestedAt) ?? now(), officerNumber: str(b.officerNumber, 12) };
      await q.query("update infringements set status = 'void_requested', void_request = $2, updated_at = now(), change_no = nextval('change_seq') where number = $1", [c.params.number, JSON.stringify(request)]);
      await recordInfringementEvent(q, c.params.number!, { actor: request.officerNumber || 'officer', role: 'officer', action: 'void_requested', from: 'issued', to: 'void_requested', reason, data: { note: request.note } });
      return { status: 'void_requested' };
    });
  });

  /**
   * A signed change to an issued infringement's evidence (owner 15/12/2026): a photo added or
   * removed, or a note for the prosecutions and review teams. Issuing device only (server/amendments.ts).
   */
  r.on('POST', '/api/infringements/:number/amendments', async (c) => {
    const keyId = await needDevice(c);
    const b = await c.body<AmendmentIn>();
    const out = await txChanges(db, (q) => acceptAmendment(q, c.params.number!, keyId, b));
    await touchDevice(keyId);
    return out;
  });

  r.on('PUT', '/api/evidence/:scanId', async (c) => {
    const keyId = await needDevice(c);
    const want = str(c.req.headers['x-content-sha256'], 64);
    const bytes = await c.raw(15 * MB);
    const got = createHash('sha256').update(bytes).digest('hex');
    if (got !== want) throw new HttpError(422, 'sha256', 'Evidence bytes do not match X-Content-SHA256.');
    const scan = (await db.query<{ sha256: string; device_key_id: string }>('select sha256, device_key_id from scans where id = $1', [c.params.scanId])).rows[0];
    if (scan && scan.sha256 !== got) throw new HttpError(422, 'sha256', 'Evidence does not match the SHA-256 recorded at capture.');
    if (!scan) throw new HttpError(404, 'not_found', 'Sync the scan before uploading evidence.');
    if (scan.device_key_id !== keyId) throw new HttpError(403, 'forbidden', 'Only the capturing device can upload evidence.');
    const mime = 'image/jpeg';
    const storageKey = cfg.photos ? `evidence-${got}` : null;
    if (storageKey) await cfg.photos!.put(storageKey, bytes, mime);
    await db.query(
      `insert into evidence (scan_id, sha256, mime, bytes, storage_key) values ($1,$2,$3,$4,$5)
       on conflict (scan_id) do update set storage_key = excluded.storage_key, bytes = excluded.bytes
       where evidence.sha256 = excluded.sha256 and excluded.storage_key is not null`,
      [c.params.scanId, got, mime, storageKey ? null : bytes, storageKey],
    );
    return { scanId: c.params.scanId, sha256: got, verifiedAgainstCapture: true };
  });

  /** Image types a wizard photo may be served as; anything else is served as bytes. */
  const PHOTO_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

  /**
   * A photo the officer added in the issue wizard (owner 09/12/2026). Accepted only from the issuing
   * device, after the issue, and only when the bytes hash to the SHA-256 in the signed record.
   */
  r.on('PUT', '/api/infringements/:number/photos/:photoId', async (c) => {
    const keyId = await needDevice(c);
    const want = str(c.req.headers['x-content-sha256'], 64);
    const bytes = await c.raw(20 * MB);
    const got = createHash('sha256').update(bytes).digest('hex');
    if (got !== want) throw new HttpError(422, 'sha256', 'Photo bytes do not match X-Content-SHA256.');
    type Photo = { id: string; sha256: string; mime?: string };
    const inf = (await db.query<{ key_id: string; status: string; record: { photos?: Photo[] } | null; service: { affixPhoto?: Photo } | null }>('select key_id, status, record, service from infringements where number = $1', [c.params.number])).rows[0];
    if (!inf) throw new HttpError(404, 'not_found', 'No such infringement.');
    if (inf.key_id !== keyId) throw new HttpError(403, 'forbidden', 'Only the issuing device can upload its photos.');
    if (!inf.record) throw new HttpError(409, 'not_issued', 'Sync the issue before its photos.');
    const added = (await acceptedAmendments(db, c.params.number!)).flatMap((a) => (a.kind === 'photo_added' ? [a.photo] : []));
    const photo = inf.record.photos?.find((p) => p.id === c.params.photoId) ?? (inf.service?.affixPhoto?.id === c.params.photoId ? inf.service!.affixPhoto : undefined)
      ?? added.find((p) => p.id === c.params.photoId);
    if (!photo) throw new HttpError(404, 'not_found', 'That photo is not on the signed record, the service or an accepted amendment.');
    if (photo.sha256 !== got) throw new HttpError(422, 'sha256', 'Photo does not match the SHA-256 in the signed record.');
    const mime = PHOTO_MIMES.includes(String(photo.mime)) ? String(photo.mime) : 'application/octet-stream';
    const storageKey = cfg.photos ? `infphoto-${got}` : null;
    if (storageKey) await cfg.photos!.put(storageKey, bytes, mime);
    await db.query(
      `insert into infringement_photos (number, photo_id, sha256, mime, bytes, storage_key) values ($1,$2,$3,$4,$5,$6)
       on conflict (number, photo_id) do nothing`,
      [c.params.number, c.params.photoId, got, mime, storageKey ? null : bytes, storageKey],
    );
    return { number: c.params.number, photoId: c.params.photoId, sha256: got, verifiedAgainstRecord: true };
  });

  const SERVICE_METHODS = ['hand', 'affix', 'post'];
  /** An ISO 8601 time with its offset, as the device writes it; '' otherwise. */
  const isoTime = (v: unknown): string => (typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v)) ? v : '');

  /**
   * How the notice was served (owner 09/12/2026), from the issuing device, once per infringement.
   * Hand and affix need a print on the street; affix also a photo of the notice in place; a method
   * other than the one signed at issue needs a reason (only a change to post is accepted).
   */
  r.on('POST', '/api/infringements/:number/service', async (c) => {
    const keyId = await needDevice(c);
    const b = await c.body<Record<string, unknown>>();
    const out = await txChanges(db, async (q) => {
      const inf = (await q.query<{ key_id: string; status: string; record: { service?: { method?: string }; officerNumber?: string } | null; service: unknown }>('select key_id, status, record, service from infringements where number = $1 for update', [c.params.number])).rows[0];
      if (!inf) throw new HttpError(404, 'not_found', 'No such infringement.');
      if (inf.key_id !== keyId) throw new HttpError(403, 'forbidden', 'Only the issuing device records service.');
      if (!inf.record) throw new HttpError(409, 'not_issued', 'Sync the issue before its service.');
      if (inf.service) return { status: 'recorded', duplicate: true };
      if (inf.status === 'voided' || inf.status === 'cancelled') throw new HttpError(409, 'state', `Infringement is ${inf.status}: it cannot be served.`);
      const method = str(b.method, 8);
      if (!SERVICE_METHODS.includes(method)) throw new HttpError(422, 'invalid', 'method must be hand, affix or post.');
      const planned = inf.record.service?.method;
      if (planned && method !== planned && method !== 'post') throw new HttpError(422, 'service_method', `Signed for ${planned}: only a change to post is accepted.`);
      const changeReason = str(b.changeReason, 300).trim();
      if (planned && method !== planned && !changeReason) throw new HttpError(422, 'invalid', 'A change of service method needs a reason.');
      const servedAt = isoTime(b.servedAt);
      if (!servedAt) throw new HttpError(422, 'invalid', 'servedAt must be an ISO 8601 time.');
      const prints = Math.max(0, Math.min(99, Math.floor(Number(b.prints) || 0)));
      if (method !== 'post' && !prints) throw new HttpError(422, 'invalid', 'A notice served on the street must be printed.');
      const a = b.affixPhoto as Record<string, unknown> | undefined;
      const affixPhoto = a && typeof a === 'object' && /^[0-9a-f]{64}$/.test(String(a.sha256)) && str(a.id, 64)
        ? { id: str(a.id, 64), role: 'notice_affixed', sha256: String(a.sha256), capturedAt: isoTime(a.capturedAt), timeSource: a.timeSource === 'shutter' ? 'shutter' : 'added', ...(isoTime(a.addedAt) ? { addedAt: isoTime(a.addedAt) } : {}), source: 'camera', mime: str(a.mime, 40), bytes: Number(a.bytes) || 0, ...(a.location && typeof a.location === 'object' ? { location: a.location } : {}) }
        : undefined;
      if (method === 'affix' && !affixPhoto) throw new HttpError(422, 'invalid', 'An affixed notice needs a photo of it in place.');
      const l = b.location as Record<string, unknown> | undefined;
      const location = l && Number.isFinite(Number(l.lat)) && Number.isFinite(Number(l.lng)) ? { lat: Number(l.lat), lng: Number(l.lng), accuracyM: Number(l.accuracyM) || null } : null;
      const service = {
        method, servedAt, prints, location,
        ...(planned && method !== planned ? { plannedMethod: planned, changeReason } : {}),
        ...(isoTime(b.printedAt) ? { printedAt: isoTime(b.printedAt) } : {}),
        ...(method === 'affix' ? { affixPhoto } : {}),
        ...(method === 'hand' && str(b.driverDescription, 500).trim() ? { driverDescription: str(b.driverDescription, 500).trim() } : {}),
        receivedAt: new Date(now()).toISOString(),
      };
      await q.query("update infringements set service = $2, updated_at = now(), change_no = nextval('change_seq') where number = $1", [c.params.number, JSON.stringify(service)]);
      await recordInfringementEvent(q, c.params.number!, { actor: String(inf.record.officerNumber ?? ''), role: 'officer', action: method === 'post' ? 'queued_for_post' : 'served', from: inf.status, to: inf.status, reason: service.changeReason ?? null, data: { method, servedAt, prints } });
      return { status: 'recorded' };
    });
    return out;
  });

  /** The console's posting queue: notices to post, oldest first (owner 09/12/2026). */
  r.on('GET', '/api/console/posting-queue', async (c) => {
    await staffAuth(c);
    await classLegacy();
    // Review R07: only notices of this server's mode (test notices on a test server, operational ones
    // on a live server); a notice of unknown class is never put in the queue.
    const rows = await db.query("select * from infringements where service->>'method' = 'post' and posted_at is null and status in ('issued', 'void_requested') and case_class = $1 order by issued_at limit 500", [modeClass()]);
    return { infringements: rows.rows.map((x) => ({ ...infJson(x), service: x.service })) };
  });

  r.on('POST', '/api/console/infringements/:number/posted', async (c) => {
    const s = await staffAuth(c);
    await classLegacy();
    const out = await txChanges(db, async (q) => {
      const x = (await q.query<{ status: string; service: { method?: string } | null; posted_at: Date | null; case_class: string }>('select status, service, posted_at, case_class from infringements where number = $1 for update', [c.params.number])).rows[0];
      if (!x) throw new HttpError(404, 'not_found', 'No such infringement.');
      if (x.service?.method !== 'post') throw new HttpError(409, 'state', 'This notice is not to be posted.');
      if (x.case_class !== modeClass()) throw new HttpError(409, 'case_class', classRefusal(x.case_class));
      if (x.posted_at) return { status: 'posted', duplicate: true };
      if (!['issued', 'void_requested'].includes(x.status)) throw new HttpError(409, 'state', 'Notice no longer eligible for posting. Check the refreshed queue.');
      await q.query("update infringements set posted_at = now(), posted_by = $2, updated_at = now(), change_no = nextval('change_seq') where number = $1", [c.params.number, s.name]);
      await recordInfringementEvent(q, c.params.number!, { actor: s.name, role: s.role, action: 'posted', from: x.status, to: x.status, reason: null });
      return { status: 'posted' };
    });
    await audit(c, 'notice_posted', 'infringement', c.params.number!);
    return out;
  });

  /* ─────────── WS3 4.3: known-vehicle tags (shared; removed in CommandMAPS with a reason) ─────────── */

  const TAG_KINDS = ['disability', 'px2', 'emergency', 'permit', 'visitor'];
  const tagOut = (t: any) => ({ key: t.key, plate: t.plate, kind: t.kind, createdAt: ms(t.created_at), confirmedDay: t.confirmed_day, sourceScanId: t.source_scan_id, where: t.tag_where ?? undefined, permit: t.tag_permit ?? undefined, source: t.tag_source ?? undefined });
  const TAG_STATES = ['VIC', 'NSW', 'QLD', 'SA', 'WA', 'TAS', 'ACT', 'NT'];
  const TAG_PERMIT_TYPES = ['RPA', 'RSP', 'RP', 'FS', 'CS'];
  /**
   * A permit's details on a tag, known fields only; null otherwise. Disability / PX2: number, issuing
   * state, expiry. A permit added at the vehicle (owner 15/12/2026): also valid from and its types.
   */
  const tagPermit = (v: unknown): string | null => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const src = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    const number = str(src.number, 40).trim();
    const state = str(src.state, 3).trim().toUpperCase();
    const expires = str(src.expires, 10).trim();
    const validFrom = str(src.validFrom, 10).trim();
    const types = Array.isArray(src.types) ? [...new Set(src.types.filter((t): t is string => typeof t === 'string' && TAG_PERMIT_TYPES.includes(t)))] : [];
    if (number) out.number = number;
    if (TAG_STATES.includes(state)) out.state = state;
    // Review R04: an impossible date (2025-02-30) marks the tag rather than vanishing, so that
    // handsets do not take it for an undated tag (which applies). A date in the YYYY-MM-DD shape is
    // kept as sent: handsets before 1.6.7 ignore the mark and compare the text (a past one is expired).
    const shaped = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
    if (shaped(expires)) out.expires = expires;
    if (shaped(validFrom)) out.validFrom = validFrom;
    if (types.length) out.types = types;
    if (src.invalidDate === true || [expires, validFrom].some((d) => d !== '' && !validPermitDate(d))) out.invalidDate = true;
    return Object.keys(out).length ? JSON.stringify(out) : null;
  };
  /** A permit tag's place (council, parking area, street), text fields only; null for other kinds. */
  const tagWhere = (v: unknown): string | null => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const src = v as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const k of ['council', 'rpa', 'street']) { const x = str(src[k], 120).trim(); if (x) out[k] = x; }
    return Object.keys(out).length ? JSON.stringify(out) : null;
  };
  const CONSOLE_REMOVAL = Object.keys(TAG_REMOVAL_REASONS);
  const DEVICE_REMOVAL = ['not_confirmed', 'removed_on_device'];
  const changeTags = <T>(fn: (q: Tx) => Promise<T>) => tx(db, async (q) => {
    // Tag uploads and removals are ordered through commit, including removals received before a tag.
    await q.query('select pg_advisory_xact_lock($1)', [7_101_408]);
    return fn(q);
  });
  const recordTagRemoval = (sql: string, params: unknown[]) => changeTags(async (q) => {
    const row = (await q.query<{ key: string; removed_at: Date }>(sql, params)).rows[0];
    if (!row) return false;
    await q.query('insert into plate_tag_removal_receipts (key, removed_at) values ($1,$2)', [row.key, row.removed_at]);
    return true;
  });

  /** A tag from a handset. A re-tag after a removal brings it back; an older one answers removed. */
  r.on('PUT', '/api/tags/:key', async (c) => {
    const keyId = await needDevice(c);
    const key = plateKey(normalisePlate(str(c.params.key, 16)));
    const b = await c.body<{ plate?: string; kind?: string; createdAt?: number; sourceScanId?: string; confirmedDay?: string; where?: unknown; permit?: unknown; source?: string }>();
    const kind = need(str(b.kind, 16), 'kind');
    if (!key || !TAG_KINDS.includes(kind)) throw new HttpError(400, 'tag', 'Plate and kind (disability / px2 / emergency / permit / visitor) required.');
    // Permit details are kept for disability / PX2 tags and for permits added at the vehicle.
    const permitTag = kind === 'disability' || kind === 'px2' || kind === 'visitor' || (kind === 'permit' && b.source === 'manual');
    const createdAt = num(b.createdAt);
    if (createdAt === null) throw new HttpError(400, 'createdAt', 'createdAt required.');
    // The signed-in officer, else the handset's own: as a scan's uploader is known.
    const officer = await knownOfficer(c);
    let kept: ReturnType<typeof tagOut> | undefined;
    const removed = await changeTags(async (q) => {
      const tombstone = await q.query(
        'select 1 from plate_tag_removal_receipts where key = $1 and removed_at >= to_timestamp($2 / 1000.0) limit 1',
        [key, createdAt],
      );
      if (tombstone.rowCount) return true;
      // One tag per plate: a visitor tag does not replace another kind still in use, which goes back to
      // a handset that had not heard of it. A permit's last day is a day later at most in UTC.
      if (kind === 'visitor') {
        const other = (await q.query("select * from plate_tags where key = $1 and kind <> 'visitor' and removed_at is null", [key])).rows[0];
        const seen = str(b.confirmedDay, 10) || new Date(createdAt).toISOString().slice(0, 10);
        if (other && !(other.tag_permit?.expires && other.tag_permit.expires < seen)) { kept = tagOut(other); return false; }
      }
      // Past the receipts above, a tag newer than the row was never removed: it brings the plate back.
      const row = (await q.query<{ removed: boolean }>(
      `insert into plate_tags (key, plate, kind, created_at, source_scan_id, confirmed_day, officer_number, device_key_id, tag_where, tag_permit, tag_source)
       values ($1,$2,$3,to_timestamp($4 / 1000.0),$5,$6,$7,$8,$9,$10,$11)
       on conflict (key) do update set
         plate = case when excluded.created_at > plate_tags.created_at then excluded.plate else plate_tags.plate end,
         kind = case when excluded.created_at > plate_tags.created_at then excluded.kind else plate_tags.kind end,
         tag_where = case when excluded.created_at > plate_tags.created_at then excluded.tag_where else plate_tags.tag_where end,
         tag_permit = case when excluded.created_at > plate_tags.created_at then excluded.tag_permit else plate_tags.tag_permit end,
         tag_source = case when excluded.created_at > plate_tags.created_at then excluded.tag_source else plate_tags.tag_source end,
         created_at = greatest(plate_tags.created_at, excluded.created_at),
         confirmed_day = case
           when excluded.created_at > plate_tags.created_at then excluded.confirmed_day
           when excluded.created_at = plate_tags.created_at then greatest(plate_tags.confirmed_day, excluded.confirmed_day)
           else plate_tags.confirmed_day end,
         source_scan_id = case when excluded.created_at > plate_tags.created_at then excluded.source_scan_id else plate_tags.source_scan_id end,
         officer_number = case when excluded.created_at > plate_tags.created_at then excluded.officer_number else plate_tags.officer_number end,
         device_key_id = case when excluded.created_at > plate_tags.created_at then excluded.device_key_id else plate_tags.device_key_id end,
         removed_at = case when excluded.created_at > plate_tags.created_at then null else plate_tags.removed_at end,
         removed_by = case when excluded.created_at > plate_tags.created_at then null else plate_tags.removed_by end,
         removal_reason = case when excluded.created_at > plate_tags.created_at then null else plate_tags.removal_reason end,
         removal_note = case when excluded.created_at > plate_tags.created_at then null else plate_tags.removal_note end,
         updated_at = now()
       returning removed_at is not null as removed`,
      [key, normalisePlate(str(b.plate, 16)) || key, kind, createdAt, str(b.sourceScanId, 64) || null, str(b.confirmedDay, 10) || null, officer, keyId, kind === 'permit' || kind === 'visitor' ? tagWhere(b.where) : null,
        permitTag ? tagPermit(b.permit) : null, permitTag && b.source === 'manual' ? 'manual' : null],
      )).rows[0];
      return !!row?.removed;
    });
    // permits: this server keeps PX2 and permit details (older servers dropped them and said nothing).
    // fieldPermits: and the details of permits added at the vehicle.
    return { key, removed, permits: true, fieldPermits: true, ...(kind === 'visitor' ? { visitors: true } : {}), ...(kept ? { kept } : {}) };
  });

  /**
   * A tag removed on a handset (not confirmed at a vehicle check). `tagCreatedAt` is the tag it removed:
   * one made after that stays, however late the removal arrives. Older handsets send only the time.
   */
  r.on('POST', '/api/tags/:key/remove', async (c) => {
    await needDevice(c);
    const key = plateKey(normalisePlate(str(c.params.key, 16)));
    if (!key) throw new HttpError(400, 'tag', 'Plate required.');
    const b = await c.body<{ reason?: string; at?: number; tagCreatedAt?: number }>();
    const reason = str(b.reason, 32);
    if (!DEVICE_REMOVAL.includes(reason)) throw new HttpError(400, 'reason', 'Unknown removal reason.');
    const at = num(b.at) ?? cfg.now?.() ?? Date.now();
    const upTo = Math.min(at, num(b.tagCreatedAt) ?? at);
    const officer = await knownOfficer(c);
    await changeTags(async (q) => {
      await q.query(
        `update plate_tags set removed_at = to_timestamp($2 / 1000.0), removed_by = $3, removal_reason = $4, updated_at = now()
         where key = $1 and removed_at is null and created_at <= to_timestamp($5 / 1000.0)`,
        [key, at, `officer ${officer ?? ''}`.trim(), reason, upTo],
      );
      await q.query(
        `insert into plate_tag_removal_receipts (key, removed_at)
         select $1, to_timestamp($2 / 1000.0)
         where not exists (
           select 1 from plate_tag_removal_receipts where key = $1 and removed_at >= to_timestamp($2 / 1000.0)
         )`,
        [key, upTo],
      );
    });
    return { key, removed: true };
  });

  /** Receipt-ordered removals, with the legacy timestamp cursor for older handsets. */
  r.on('GET', '/api/tags/removals', async (c) => {
    await needDevice(c);
    const receipt = c.url.searchParams.get('after');
    if (receipt !== null) {
      const after = Number(receipt);
      if (!Number.isSafeInteger(after) || after < 0) throw new HttpError(400, 'cursor', 'Invalid tag removal cursor.');
      const { rows } = await db.query<{ key: string; removed_at: Date; receipt_id: string }>(
        'select key, removed_at, receipt_id from plate_tag_removal_receipts where receipt_id > $1 order by receipt_id limit 500', [after],
      );
      return {
        removals: rows.map((row) => ({ key: row.key, removedAt: ms(row.removed_at)! })),
        receiptCursor: Number(rows.at(-1)?.receipt_id ?? after),
      };
    }
    const since = Number(c.url.searchParams.get('since') ?? 0) || 0;
    const rows = await db.query<{ key: string; removed_at: Date }>("select key, date_trunc('milliseconds', removed_at) as removed_at from plate_tags where date_trunc('milliseconds', removed_at) > to_timestamp($1 / 1000.0) order by removed_at limit 500", [since]);
    const removals = rows.rows.map((x) => ({ key: x.key, removedAt: ms(x.removed_at)! }));
    return { removals, cursor: Math.max(since, ...removals.map((x) => x.removedAt)) };
  });

  /**
   * WS5: every tag change since the cursor (new, re-confirmed or removed), so tags reach every handset.
   * PX2 tags go only to handsets that say they understand them (`kinds=px2`): a handset from before
   * PX2 would read the unknown kind as a full exemption and start no clock. Visitor permit tags the
   * same way (`kinds=visitor`, owner 29/12/2026).
   */
  r.on('GET', '/api/tags', async (c) => {
    await needDevice(c);
    const after = Number(c.url.searchParams.get('after') ?? 0);
    if (!Number.isSafeInteger(after) || after < 0) throw new HttpError(400, 'cursor', 'Invalid tag cursor.');
    const asked = (c.url.searchParams.get('kinds') ?? '').split(',');
    const unasked = ['px2', 'visitor'].filter((k) => !asked.includes(k));
    const { rows } = await db.query(`select * from plate_tags where change_no > $1 and kind <> all($2::text[]) order by change_no limit 500`, [after, unasked]);
    return {
      tags: rows.map((t) => ({ ...tagOut(t), removedAt: ms(t.removed_at) })),
      cursor: rows.length ? Number(rows.at(-1).change_no) : after,
      more: rows.length === 500,
    };
  });

  r.on('GET', '/api/console/tags', async (c) => {
    await staffAuth(c);
    // The sighting behind a tag, while it is held here under the tag's plate.
    const rows = await db.query(
      `select t.*, s.id is not null as has_sighting, s.officer_number as scan_officer, s.officer_source as scan_officer_source,
         s.data->'fieldPermit' as field_permit
       from plate_tags t left join scans s on s.id = t.source_scan_id and s.plate_key = t.key
       order by (t.removed_at is null) desc, coalesce(t.removed_at, t.created_at) desc limit 500`);
    return {
      tags: rows.rows.map((t) => ({ key: t.key, plate: t.plate, kind: t.kind, where: t.tag_where ?? null, permit: t.tag_permit ?? null, source: t.tag_source ?? null, createdAt: ms(t.created_at), confirmedDay: t.confirmed_day, officerNumber: taggingOfficer(t), sourceScanId: t.source_scan_id, hasSighting: t.has_sighting, removedAt: ms(t.removed_at), removedBy: t.removed_by, removalReason: t.removal_reason, removalNote: t.removal_note })),
      reasons: TAG_REMOVAL_REASONS,
    };
  });

  /** Supervisors and above remove a tag with a reason ("Other" needs a note); audited. */
  r.on('POST', '/api/console/tags/:key/remove', async (c) => {
    const s = await staffAuth(c, MANAGER_ROLES);
    const key = plateKey(normalisePlate(str(c.params.key, 16)));
    const b = await c.body<{ reason?: string; note?: string }>();
    const reason = str(b.reason, 32);
    const note = str(b.note, 500).trim();
    if (!CONSOLE_REMOVAL.includes(reason)) throw new HttpError(400, 'reason', 'Choose a removal reason.');
    if (reason === 'other' && !note) throw new HttpError(400, 'note', 'A note is required for Other.');
    const removed = await recordTagRemoval('update plate_tags set removed_at = now(), removed_by = $2, removal_reason = $3, removal_note = $4, updated_at = now() where key = $1 and removed_at is null returning key, removed_at', [key, `${s.name} (${s.id})`, reason, note || null]);
    if (!removed) throw new HttpError(404, 'not_found', 'No active tag for this plate.');
    await audit(c, 'tag_removed', 'plate_tag', key, { reason, note: note || undefined });
    return { key, removed: true };
  });

  /**
   * WS3 3.2 (OQ26-14): a missing-restrictions report with its sign photo. Idempotent per report id.
   * Decision 3c: `kind: 'missing_list'` reports a list that is not on the handset at all, so it names
   * no list and no listed side.
   */
  r.on('PUT', '/api/restriction-reports/:id', async (c) => {
    const keyId = await needDevice(c);
    const id = str(c.params.id, 64);
    if (!id) throw new HttpError(400, 'id', 'Report id required.');
    const b = await c.body<{
      kind?: string; listId?: string; displayId?: string; roadSegmentId?: string; street?: string; fromStreet?: string; toStreet?: string; suburb?: string;
      listedSide?: string; side?: string; note?: string; officerNumber?: string; reportedAt?: number;
      location?: { lat?: number; lng?: number; accuracyM?: number } | null;
      photo?: { sha256?: string; jpegBase64?: string };
    }>();
    const kind = b.kind === undefined || b.kind === 'restrictions' ? 'restrictions' : b.kind === 'missing_list' ? 'missing_list' : null;
    if (!kind) throw new HttpError(400, 'kind', 'Unknown report kind.');
    const missing = kind === 'missing_list';
    const sides = ['both', 'north', 'south', 'east', 'west', 'centre', 'odd', 'even'];
    const side = need(str(b.side, 8), 'side');
    const listedSide = missing ? null : need(str(b.listedSide, 8), 'listedSide');
    if (!sides.includes(side) || (listedSide !== null && !sides.includes(listedSide))) throw new HttpError(400, 'side', 'Unknown side of street.');
    const listId = missing ? null : need(str(b.listId, 64), 'listId');
    const bytes = Buffer.from(String(b.photo?.jpegBase64 ?? ''), 'base64');
    if (!bytes.length) throw new HttpError(400, 'photo', 'Sign photo required.');
    if (bytes.length > 12 * MB) throw new HttpError(413, 'photo', 'Photo too large.');
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (sha !== b.photo?.sha256) throw new HttpError(422, 'sha256', 'Photo does not match its SHA-256.');
    const reportedAt = num(b.reportedAt);
    if (reportedAt === null) throw new HttpError(400, 'reportedAt', 'reportedAt required.');
    const photoKey = cfg.photos ? `restriction-report-${sha}` : null;
    if (photoKey) await cfg.photos!.put(photoKey, bytes, 'image/jpeg');
    const loc = b.location ?? null;
    const inserted = await db.query(
      `insert into restriction_reports (id, device_key_id, officer_number, list_id, display_id, road_segment_id, street, from_street, to_street, suburb, listed_side, side, note, lat, lng, accuracy_m, photo_sha256, photo_bytes, photo_key, reported_at, kind)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,to_timestamp($20 / 1000.0),$21)
       on conflict (id) do nothing returning id`,
      [id, keyId, str(c.device?.officerNumber ?? b.officerNumber, 16) || null, listId, missing ? null : str(b.displayId, 64) || null, missing ? null : str(b.roadSegmentId, 64) || null,
        need(str(b.street, 200), 'street'), need(str(b.fromStreet, 200), 'fromStreet'), need(str(b.toStreet, 200), 'toStreet'), str(b.suburb, 120) || null,
        listedSide, side, str(b.note, 500) || null, num(loc?.lat) ?? null, num(loc?.lng) ?? null, num(loc?.accuracyM) ?? null, sha, photoKey ? null : bytes, photoKey, reportedAt, kind],
    );
    // The report's own trail (decision 3b/3c) starts with its receipt, as the officer who sent it.
    if (inserted.rowCount) {
      const officer = str(c.device?.officerNumber ?? b.officerNumber, 16) || 'unknown';
      await audit(c, 'report_received', 'restriction_report', id, { kind }, { actor: `officer ${officer}`, role: 'officer' });
    }
    return { id, received: true };
  });

  /** Changes for this device since its cursor: infringement status and alert acknowledgements. */
  r.on('GET', '/api/updates', async (c) => {
    const keyId = await needDevice(c);
    const since = Number(c.url.searchParams.get('since') ?? 0) || 0;
    const inf = await db.query<{ number: string; scan_id: string; status: string; void_request: unknown; paid_at: Date | null; change_no: string; rejection: { message?: string } | null }>(
      'select number, scan_id, status, void_request, paid_at, change_no, rejection from infringements where key_id = $1 and change_no > $2 order by change_no limit 500',
      [keyId, since],
    );
    const cursor = Math.max(since, ...inf.rows.map((x) => Number(x.change_no)));
    await touchDevice(keyId);
    return {
      cursor,
      infringements: inf.rows.map((x) => ({ number: x.number, scanId: x.scan_id, status: x.status, voidRequest: x.void_request, paidAt: ms(x.paid_at), ...(x.rejection ? { rejection: x.rejection } : {}) })),
    };
  });

  /**
   * Test payment provider (WF-S30 rev B, OQ30-11): every payment for the plate in the 24 hours before
   * `at`, each with its parking area and the road segment and side it is linked to. The handset
   * decides which applies where the vehicle was scanned. `session` (the one covering `at`, else the
   * latest) is kept for handsets from before rev B.
   */
  r.on('GET', '/api/payments/lookup', async (c) => {
    await needDevice(c);
    if (!cfg.payments) throw new HttpError(503, 'payment_offline', 'PAYMENT API OFFLINE');
    const plate = plateKey(need(c.url.searchParams.get('plate'), 'plate'));
    const at = num(Number(c.url.searchParams.get('at'))) || now();
    if (Math.abs(at) > 8.64e15) throw new HttpError(422, 'invalid', 'Invalid scan time.');
    let sessions;
    try {
      sessions = await cfg.payments.history(plate, at);
    } catch (e) {
      // Any provider without a full answer: no 702 on a partial result (owner 16/12/2026).
      if (e instanceof ProviderUnavailable) {
        console.warn('[payments] provider unavailable', e.message);
        throw new HttpError(503, 'payment_offline', 'PAYMENT API OFFLINE');
      }
      throw e;
    }
    const ref = c.url.searchParams.get('ref');
    return { sessions, session: sessions.find((session) => !ref || session.sourceRef === ref || session.sourceRef === '') ?? null };
  });

  /* ─────────────────────────── Console API (CommandMAPS stand-in) ─────────────────────────── */

  r.on('GET', '/api/console/me', async (c) => ({ ...(await staffAuth(c)), council: cfg.council, version: cfg.version, hotAckSeconds: cfg.safety.hotAckSeconds, radioEscalateSeconds: cfg.safety.radioEscalateSeconds, testIssues: !!cfg.testIssues, timeZone: cfg.safety.timeZone }));

  r.on('GET', '/api/console/summary', async (c) => {
    await staffAuth(c);
    await classLegacy();
    // Today is the council's day (review R09), whatever the database session's time zone; notices are
    // those of this server's mode (R07).
    const q = await db.query<{ k: string; n: string }>(`
      select 'alerts_active' k, count(*)::text n from alerts where status in ('active', 'radio_requested', 'acknowledged')
      union all select 'void_requests', count(*)::text from infringements where status = 'void_requested'
      union all select 'devices_pending', count(*)::text from devices where status = 'pending'
      union all select 'reports_open', count(*)::text from restriction_reports where status = 'open'
      union all select 'issued_today', count(*)::text from infringements where case_class = $2 and issued_at >= (date_trunc('day', now() at time zone $1) at time zone $1)
      union all select 'scans_today', count(*)::text from scans where captured_at >= (date_trunc('day', now() at time zone $1) at time zone $1)`, [cfg.safety.timeZone, modeClass()]);
    return Object.fromEntries(q.rows.map((x) => [x.k, Number(x.n)]));
  });

  const infJson = (x: Record<string, unknown>) => ({
    number: x.number, status: x.status, scanId: x.scan_id, officerNumber: x.officer_number, plate: x.plate, offenceCode: x.offence_code,
    internalVariant: x.internal_variant, variantSource: x.variant_source, shortfallMinutes: x.shortfall_minutes,
    timeFrom: iso(x.time_from as Date | null), offenceAt: iso(x.offence_at as Date | null), timeTo: iso(x.time_to as Date | null), issuedAt: iso(x.issued_at as Date | null), allocatedAt: iso(x.allocated_at as Date),
    location: x.location, reissueOf: x.reissue_of, reissuedBy: x.reissued_by, voidRequest: x.void_request, paidAt: iso(x.paid_at as Date | null), updatedAt: iso(x.updated_at as Date), rejection: x.rejection ?? null,
    caseClass: x.case_class ?? 'unknown',
  });

  r.on('GET', '/api/console/infringements', async (c) => {
    await staffAuth(c);
    // WS4: the dashboard's "Infringements today" opens the notices it counted (this server's mode,
    // the council's day), with the day's official warnings, which are kept on their scans.
    if (c.url.searchParams.get('today') === '1') {
      await classLegacy();
      const day = councilDay(now(), cfg.safety.timeZone);
      const rows = await db.query(`select * from infringements where case_class = $3 and ${inDaySql('issued_at', '$1', '$2')} order by issued_at desc`, [day, cfg.safety.timeZone, modeClass()]);
      return { infringements: rows.rows.map(infJson), warnings: await warningsOn(db, day, cfg.safety.timeZone) };
    }
    const status = c.url.searchParams.get('status');
    const rows = await db.query(`select * from infringements ${status ? 'where status = $1' : ''} order by coalesce(issued_at, allocated_at) desc limit 300`, status ? [status] : []);
    return { infringements: rows.rows.map(infJson) };
  });

  r.on('GET', '/api/console/infringements/:number', async (c) => {
    await staffAuth(c);
    const x = (await db.query('select * from infringements where number = $1', [c.params.number])).rows[0];
    if (!x) throw new HttpError(404, 'not_found', 'No such infringement.');
    const events = await db.query('select at, actor, actor_role, action, from_status, to_status, reason, data from infringement_events where number = $1 order by id', [c.params.number]);
    const stmts = await db.query('select type, hash, prev_hash, received_at, statement from statements where number = $1 order by received_at', [c.params.number]);
    const record = x.record as { notes?: string; vehicle?: unknown; evidenceOverride?: unknown; handoff?: { evidence?: { scanId: string; role: string; sha256: string }[] } } | null;
    const evidence = record?.handoff?.evidence ?? [];
    const have = new Set((await db.query<{ scan_id: string }>('select scan_id from evidence where scan_id = any($1)', [evidence.map((e) => e.scanId)])).rows.map((e) => e.scan_id));
    const photos = (x.record as { photos?: Record<string, unknown>[] } | null)?.photos ?? [];
    const gotPhotos = new Set((await db.query<{ photo_id: string }>('select photo_id from infringement_photos where number = $1', [c.params.number])).rows.map((p) => p.photo_id));
    const service = x.service as { affixPhoto?: { id: string } } | null;
    // Evidence changes after the issue: a removed photo stays listed, marked, and is never shown to the customer.
    const amendments = (await db.query<{ seq: number; amendment: Record<string, unknown>; refusal: string | null; received_at: Date }>('select seq, amendment, refusal, received_at from infringement_amendments where number = $1 order by seq', [c.params.number])).rows;
    const pkg = record ? applyAmendments(record as unknown as IssuedRecord, await acceptedAmendments(db, c.params.number!)) : null;
    const removedOf = (id: string) => pkg?.photos.find((p) => p.id === id)?.removed ?? null;
    return {
      photos: [...photos, ...(pkg?.photos.filter((p) => p.origin === 'added').map((p) => ({ ...p.photo, addedAt: p.addedAt, addedAfterIssue: true })) ?? [])]
        .map((p) => ({ ...p, uploaded: gotPhotos.has(String(p.id)), removed: removedOf(String(p.id)) })),
      notesAfterIssue: pkg?.notes ?? [],
      amendments: amendments.map((a) => ({ seq: a.seq, ...a.amendment, refusal: a.refusal, receivedAt: iso(a.received_at) })),
      service: service ? { ...service, ...(service.affixPhoto ? { affixPhoto: { ...service.affixPhoto, uploaded: gotPhotos.has(service.affixPhoto.id) } } : {}), postedAt: iso(x.posted_at as Date | null), postedBy: x.posted_by ?? null } : null,
      infringement: { ...infJson(x), notes: record?.notes ?? null, vehicle: record?.vehicle ?? null, evidenceOverride: record?.evidenceOverride ?? null },
      // The scan image is uploaded per scan; a ticket photo (OQ30-3) is held on the handset and listed by hash only.
      evidence: evidence.map((e) => ({ ...e, uploaded: e.role === 'payment_ticket' ? false : have.has(e.scanId), removed: removedOf(scanPhotoId(e.scanId, e.role)) })),
      events: events.rows.map((e) => ({ ...e, at: iso(e.at as Date) })),
      onlinePayments: (await db.query('select session_id, amount_cents, status, problem, livemode, created_at, settled_at from notice_payments where number = $1 order by created_at', [c.params.number])).rows
        .map((p) => ({ sessionId: p.session_id, amountCents: p.amount_cents, status: p.status, problem: p.problem, livemode: p.livemode, createdAt: iso(p.created_at as Date), settledAt: iso(p.settled_at as Date | null) })),
      reviewRequests: (await db.query('select * from review_requests where number = $1 order by created_at', [c.params.number])).rows.map(reviewJson),
      statements: stmts.rows.map((s) => ({ type: s.type, hash: s.hash, prevHash: s.prev_hash, receivedAt: iso(s.received_at as Date), statement: s.statement })),
    };
  });

  /* Public look-up (owner 16/12/2026): the customer's review requests and online payments. */
  r.on('GET', '/api/console/review-requests', async (c) => {
    await staffAuth(c);
    const rows = await db.query("select * from review_requests order by (status = 'submitted') desc, created_at desc limit 300");
    return { reviews: rows.rows.map(reviewJson) };
  });

  r.on('POST', '/api/console/review-requests/:id/close', async (c) => {
    const s = await staffAuth(c, MANAGER_ROLES);
    const b = await c.body<{ outcome?: unknown }>();
    const outcome = str(b.outcome, 1000).trim();
    if (!outcome) throw new HttpError(422, 'invalid', 'Record the decision.');
    const out = await tx(db, async (q) => {
      const row = (await q.query<{ number: string; reference: string }>("update review_requests set status = 'closed', closed_at = now(), closed_by = $2, outcome = $3 where id = $1 and status = 'submitted' returning number, reference", [c.params.id, `${s.name} (${s.id})`, outcome])).rows[0];
      if (!row) throw new HttpError(409, 'state', 'This review request is not open.');
      await recordInfringementEvent(q, row.number, { actor: s.name, role: s.role, action: 'review_closed', reason: outcome, data: { reference: row.reference } });
      return row;
    });
    await audit(c, 'review_closed', 'infringement', out.number, { reference: out.reference });
    return { ok: true };
  });

  r.on('GET', '/api/console/online-payments', async (c) => {
    await staffAuth(c);
    const rows = await db.query("select p.*, i.plate from notice_payments p join infringements i using (number) where p.status <> 'created' or p.created_at > now() - interval '1 day' order by (p.status = 'refund_required') desc, p.created_at desc limit 300");
    return { payments: rows.rows.map((p) => ({ number: p.number, plate: p.plate, sessionId: p.session_id, amountCents: p.amount_cents, status: p.status, problem: p.problem, livemode: p.livemode, createdAt: iso(p.created_at as Date), settledAt: iso(p.settled_at as Date | null) })) };
  });

  r.on('POST', '/api/console/infringements/:number/void-decision', async (c) => {
    const s = await staffAuth(c, MANAGER_ROLES);
    const b = await c.body<{ approve?: boolean; note?: string }>();
    if (typeof b.approve !== 'boolean') throw new HttpError(422, 'invalid', 'approve must be true or false.');
    const out = await txChanges(db, async (q) => {
      const x = (await q.query<{ status: string; void_request: Record<string, unknown> }>('select status, void_request from infringements where number = $1 for update', [c.params.number])).rows[0];
      if (!x) throw new HttpError(404, 'not_found', 'No such infringement.');
      if (x.status !== 'void_requested') throw new HttpError(409, 'state', `Infringement is ${x.status}, not awaiting a void decision.`);
      const to = b.approve ? 'voided' : 'issued';
      const request = { ...x.void_request, decision: b.approve ? 'approved' : 'rejected', decidedBy: s.name, decidedAt: now(), decisionNote: str(b.note, 500) };
      await q.query("update infringements set status = $2, void_request = $3, updated_at = now(), change_no = nextval('change_seq') where number = $1", [c.params.number, to, JSON.stringify(request)]);
      await recordInfringementEvent(q, c.params.number!, { actor: s.name, role: s.role, action: b.approve ? 'void_approved' : 'void_rejected', from: 'void_requested', to, reason: str(b.note, 500) || null });
      return { status: to };
    });
    await audit(c, out.status === 'voided' ? 'void_approved' : 'void_rejected', 'infringement', c.params.number!);
    return out;
  });

  /**
   * Review R07: a supervisor classes a notice from before case classes ('legacy') after checking it:
   * operational (acted on by a live server) or unknown (never acted on). Once, with a reason, audited.
   * On a live server an 'unknown' notice (issued by an older instance during a rolling deploy) may be
   * classed operational the same way.
   */
  r.on('POST', '/api/console/infringements/:number/case-class', async (c) => {
    const s = await staffAuth(c, MANAGER_ROLES);
    const b = await c.body<{ caseClass?: string; reason?: string }>();
    if (b.caseClass !== 'operational' && b.caseClass !== 'unknown') throw new HttpError(422, 'invalid', 'caseClass must be operational or unknown.');
    const reason = str(b.reason, 500).trim();
    if (!reason) throw new HttpError(422, 'invalid', 'A reason is required.');
    const out = await txChanges(db, async (q) => {
      const x = (await q.query<{ case_class: string; status: string }>('select case_class, status from infringements where number = $1 for update', [c.params.number])).rows[0];
      if (!x) throw new HttpError(404, 'not_found', 'No such infringement.');
      // An 'unknown' notice opens to operational on a live server only when nothing decided it is
      // unknown: not a supervisor (a case_classified event), and not an issue on a test server (the
      // issued event records the mode). Left: one an older instance issued during a rolling deploy.
      const decided = x.case_class === 'unknown' && (await q.query(`select ${UNKNOWN_DECIDED_SQL('$1')} as d`, [c.params.number])).rows[0]!.d;
      const open = x.case_class === 'legacy' || (x.case_class === 'unknown' && !cfg.testIssues && b.caseClass === 'operational' && !decided);
      if (!open) throw new HttpError(409, 'case_class', decided ? 'This notice was classed unknown by a supervisor or issued on a test server; it stays unknown.' : `This notice is already classed ${x.case_class}.`);
      await q.query("update infringements set case_class = $2, updated_at = now(), change_no = nextval('change_seq') where number = $1", [c.params.number, b.caseClass]);
      await recordInfringementEvent(q, c.params.number!, { actor: s.name, role: s.role, action: 'case_classified', from: x.status, to: x.status, reason, data: { from: x.case_class, to: b.caseClass } });
      return { caseClass: b.caseClass as string, from: x.case_class };
    });
    await audit(c, 'case_classified', 'infringement', c.params.number!, { from: out.from, to: out.caseClass, reason });
    return { caseClass: out.caseClass };
  });

  /** Development: simulate the customer paying (the council infringement system's event). */
  r.on('POST', '/api/console/infringements/:number/payment', async (c) => {
    const s = await staffAuth(c);
    const out = await txChanges(db, async (q) => {
      const x = (await q.query<{ status: string; case_class: string }>('select status, case_class from infringements where number = $1 for update', [c.params.number])).rows[0];
      if (!x) throw new HttpError(404, 'not_found', 'No such infringement.');
      // Review R08: a simulated payment is for test notices on a test server only.
      if (!cfg.testIssues || x.case_class !== 'test') throw new HttpError(409, 'case_class', 'A simulated payment can be recorded only for a test notice on a server in test issue mode.');
      if (x.status !== 'issued') throw new HttpError(409, 'state', `A ${x.status} infringement cannot be paid.`);
      await q.query("update infringements set status = 'paid', paid_at = now(), updated_at = now(), change_no = nextval('change_seq') where number = $1", [c.params.number]);
      await recordInfringementEvent(q, c.params.number!, { actor: s.name, role: s.role, action: 'payment_recorded', from: 'issued', to: 'paid', reason: 'Simulated payment (development backend)' });
      return { status: 'paid' };
    });
    await audit(c, 'payment_recorded', 'infringement', c.params.number!, { simulated: true });
    return out;
  });

  r.on('GET', '/api/console/devices', async (c) => {
    await staffAuth(c);
    const rows = await db.query('select key_id, label, officer_number, status, registered_at, decided_by, decided_at, last_seen_at from devices order by registered_at desc');
    return { devices: rows.rows.map((d) => ({ keyId: d.key_id, label: d.label, officerNumber: d.officer_number, status: d.status, registeredAt: iso(d.registered_at), decidedBy: d.decided_by, decidedAt: iso(d.decided_at), lastSeenAt: iso(d.last_seen_at) })) };
  });

  r.on('POST', '/api/console/devices/:keyId/decision', async (c) => {
    const s = await staffAuth(c, MANAGER_ROLES);
    const b = await c.body<{ approve?: boolean }>();
    if (typeof b.approve !== 'boolean') throw new HttpError(422, 'invalid', 'approve must be true or false.');
    const row = (await db.query<{ status: string }>('update devices set status = $2, decided_by = $3, decided_at = now() where key_id = $1 returning status', [c.params.keyId, b.approve ? 'approved' : 'revoked', s.name])).rows[0];
    if (!row) throw new HttpError(404, 'not_found', 'No such device.');
    await audit(c, b.approve ? 'device_approved' : 'device_revoked', 'device', c.params.keyId!);
    return { status: row.status };
  });

  registerDashboard(r, db, { staffAuth, classLegacy, modeClass, timeZone: cfg.safety.timeZone, now });
  registerSightings(r, db, { staffAuth, timeZone: cfg.safety.timeZone, now, governance: cfg.governance, photos: cfg.photos, accountOf: (c) => principalOf(c.req)?.userId });

  r.on('GET', '/api/console/infringements/:number/photos/:photoId', async (c) => {
    await staffAuth(c);
    const row = (await db.query<{ bytes: Buffer | null; storage_key: string | null; mime: string; sha256: string }>('select bytes, storage_key, mime, sha256 from infringement_photos where number = $1 and photo_id = $2', [c.params.number, c.params.photoId])).rows[0];
    const bytes = row?.storage_key && cfg.photos ? await cfg.photos.get(row.storage_key) : row?.bytes;
    if (!row || !bytes) throw new HttpError(404, 'not_found', 'Photo not uploaded yet.');
    send(c.res, 200, bytes, { 'Content-Type': row.mime, 'X-Content-SHA256': row.sha256, 'Cache-Control': 'private, max-age=3600' });
  });

  /**
   * The A4 evidence package for an issued infringement (owner 09/12/2026): built on each request from
   * what the backend holds, so later photos, service, posting and decisions are always in it.
   */
  r.on('GET', '/api/console/infringements/:number/package.pdf', async (c) => {
    const staff = await staffAuth(c);
    const x = (await db.query('select * from infringements where number = $1', [c.params.number])).rows[0];
    if (!x) throw new HttpError(404, 'not_found', 'No such infringement.');
    if (!x.record) throw new HttpError(409, 'not_issued', 'Only an issued infringement has an evidence package.');
    const record = x.record as IssuedRecord;
    const bytesOf = async (row: { bytes: Buffer | null; storage_key: string | null } | undefined) => (row?.storage_key && cfg.photos ? await cfg.photos.get(row.storage_key).catch(() => null) : row?.bytes ?? null);

    type ScanRow = { id: string; captured_at: Date; lat: number | null; lng: number | null; accuracy_m: number | null; sha256: string; outcome: string; observation_id: string | null };
    const issueScan = (await db.query<ScanRow>('select id, captured_at, lat, lng, accuracy_m, sha256, outcome, observation_id from scans where id = $1', [x.scan_id])).rows[0];
    const scans = issueScan?.observation_id
      ? (await db.query<ScanRow>('select id, captured_at, lat, lng, accuracy_m, sha256, outcome, observation_id from scans where observation_id = $1 order by captured_at', [issueScan.observation_id])).rows
      : issueScan ? [issueScan] : [];
    const scanById = new Map(scans.map((s) => [s.id, s]));

    const pkg = applyAmendments(record, await acceptedAmendments(db, x.number));
    const removed = new Map(pkg.photos.filter((ph) => ph.removed).map((ph) => [ph.id, ph]));
    const removedPhotos: { title: string; sha256: string; at: string; by: string; reason: string }[] = [];
    const photos: PackagePhoto[] = [];
    const EV_ROLE: Record<string, string> = { first_sighting: 'First sighting', current_scan: 'Scan at issue', payment_ticket: 'Payment ticket' };
    for (const e of ((record.handoff as { evidence?: { scanId: string; role: string; capturedAt?: string; sha256: string }[] }).evidence ?? [])) {
      const gone = removed.get(scanPhotoId(e.scanId, e.role))?.removed;
      if (gone) {
        removedPhotos.push({ title: EV_ROLE[e.role] ?? e.role, sha256: e.sha256, ...gone });
        continue;
      }
      const sc = scanById.get(e.scanId) ?? (await db.query<ScanRow>('select id, captured_at, lat, lng, accuracy_m, sha256, outcome, observation_id from scans where id = $1', [e.scanId])).rows[0];
      const row = e.role === 'payment_ticket' ? undefined : (await db.query<{ bytes: Buffer | null; storage_key: string | null; mime: string }>('select bytes, storage_key, mime from evidence where scan_id = $1', [e.scanId])).rows[0];
      photos.push({
        title: EV_ROLE[e.role] ?? e.role,
        ...handoffPhotoMeta(e.role, e.capturedAt ?? null, sc ? { capturedAt: sc.captured_at.toISOString(), lat: sc.lat, lng: sc.lng, accuracyM: sc.accuracy_m } : undefined),
        sha256: e.sha256, mime: row?.mime ?? 'image/jpeg', bytes: await bytesOf(row),
        ...(e.role === 'payment_ticket' ? { note: 'Held on the officer\'s handset; listed here by its hash.' } : {}),
      });
    }
    const photoRows = new Map((await db.query<{ photo_id: string; bytes: Buffer | null; storage_key: string | null; mime: string }>('select photo_id, bytes, storage_key, mime from infringement_photos where number = $1', [x.number])).rows.map((p) => [p.photo_id, p]));
    const ROLE: Record<string, string> = { vehicle: 'Vehicle', plate: 'Number plate', signage: 'Signage', tyre_valve: 'Tyre valve', context: 'Position in the space', notice_affixed: 'Notice on the windscreen', other: 'Photo' };
    const service = x.service as (Record<string, unknown> & { method: ServiceMethod; servedAt: string; affixPhoto?: EvidencePhoto }) | null;
    const later = new Set(pkg.photos.filter((ph) => ph.origin === 'added').map((ph) => ph.id));
    for (const ph of [...(record.photos ?? []), ...(service?.affixPhoto ? [service.affixPhoto] : []), ...pkg.photos.flatMap((q) => (q.origin === 'added' && q.photo ? [q.photo] : []))]) {
      const title = `${ROLE[ph.role] ?? ph.role} (added ${later.has(ph.id) ? 'after the issue' : `at ${ph.role === 'notice_affixed' ? 'service' : 'issue'}`})`;
      const gone = removed.get(ph.id)?.removed;
      if (gone) {
        removedPhotos.push({ title, sha256: ph.sha256, ...gone });
        continue;
      }
      photos.push({
        title, capturedAt: ph.capturedAt,
        timeSource: ph.timeSource === 'shutter' ? 'shutter' : 'added', addedAt: ph.addedAt ?? null,
        source: ph.source === 'upload' ? `uploaded file${ph.fileTime ? `, file time ${ph.fileTime}` : ''}` : 'device camera',
        location: ph.location ?? null, sha256: ph.sha256, mime: ph.mime, bytes: await bytesOf(photoRows.get(ph.id)),
      });
    }

    const dev = (await db.query<{ public_jwk: JsonWebKey }>('select public_jwk from devices where key_id = $1', [x.key_id])).rows[0];
    const stmts = (await db.query<{ type: string; hash: string; prev_hash: string; received_at: Date; statement: Record<string, unknown>; signature: string; prev_held: boolean }>(
      `select s.type, s.hash, s.prev_hash, s.received_at, s.statement, s.signature,
              exists (select 1 from statements p where p.hash = s.prev_hash and p.key_id = s.key_id) as prev_held
         from statements s where s.number = $1 order by s.received_at`, [x.number])).rows;
    const recordHash = await sha256Hex(canonical(record));
    const statements = await Promise.all(stmts.map(async (st) => ({
      type: st.type, hash: st.hash, prevHash: st.prev_hash, receivedAt: st.received_at.toISOString(),
      signatureValid: dev ? await verifyStatement(dev.public_jwk, { statement: st.statement as never, signature: st.signature }).catch(() => false) : false,
      ...(st.type === 'issue' ? { recordHashMatches: st.statement.recordHash === recordHash } : {}),
      prevKnown: st.prev_hash === GENESIS_HASH || st.prev_held,
    })));
    // Amendments are chained per infringement onto the issue statement (server/amendments.ts).
    const amends = (await db.query<{ hash: string; prev_hash: string; received_at: Date; statement: Record<string, unknown>; signature: string; kind: string; refusal: string | null; prev_held: boolean }>(
      `select a.hash, a.prev_hash, a.received_at, a.statement, a.signature, a.kind, a.refusal,
              exists (select 1 from statements s where s.hash = a.prev_hash and s.number = a.number and s.type = 'issue')
              or exists (select 1 from infringement_amendments p where p.hash = a.prev_hash and p.number = a.number) as prev_held
         from infringement_amendments a where a.number = $1 order by a.seq`, [x.number])).rows;
    statements.push(...await Promise.all(amends.map(async (a) => ({
      type: `amend - ${a.kind.replace(/_/g, ' ')}${a.refusal ? ' (refused, no effect)' : ''}`, hash: a.hash, prevHash: a.prev_hash, receivedAt: a.received_at.toISOString(),
      signatureValid: dev ? await verifyStatement(dev.public_jwk, { statement: a.statement as never, signature: a.signature }).catch(() => false) : false,
      prevKnown: a.prev_held,
    }))));
    const events = (await db.query('select at, actor, actor_role, action, from_status, to_status, reason from infringement_events where number = $1 order by id', [x.number])).rows
      .map((e) => ({ at: (e.at as Date).toISOString(), actor: String(e.actor), role: String(e.actor_role), action: String(e.action), from: (e.from_status as string | null) ?? null, to: (e.to_status as string | null) ?? null, reason: (e.reason as string | null) ?? null }));

    const pdf = await buildEvidencePackage({
      councilName: councilName(cfg.council), timeZone: cfg.safety.timeZone, test: !!cfg.testIssues, generatedAt: new Date(now()).toISOString(), generatedBy: `${staff.name} (${staff.role})`,
      infringement: {
        number: x.number, status: x.status, plate: x.plate ?? '', offenceCode: x.offence_code ?? '', timeFrom: iso(x.time_from), offenceAt: iso(x.offence_at), timeTo: iso(x.time_to), issuedAt: iso(x.issued_at),
        officerNumber: x.officer_number ?? '', reissueOf: x.reissue_of, reissuedBy: x.reissued_by, voidRequest: x.void_request, paidAt: iso(x.paid_at),
      },
      record,
      sightings: scans.map((s) => ({ id: s.id, capturedAt: s.captured_at.toISOString(), lat: s.lat, lng: s.lng, accuracyM: s.accuracy_m, sha256: s.sha256, outcome: s.outcome, isIssueScan: s.id === x.scan_id })),
      photos,
      service: service ? { ...service, postedAt: iso(x.posted_at), postedBy: x.posted_by ?? null } : null,
      deviceKeyId: x.key_id,
      statements,
      events,
      laterNotes: pkg.notes,
      removedPhotos,
    });
    await audit(c, 'evidence_package', 'infringement', x.number);
    send(c.res, 200, Buffer.from(pdf), { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="infringement-${x.number}.pdf"`, 'Cache-Control': 'no-store' });
  });

  /** WS3 3.2: missing-restrictions reports for CommandMAPS (newest first). */
  /** Lists of a kerb, which a report may be linked to; the others are of vehicles. */
  const KERB_TYPES = ['timed', 'permit_zone'];
  r.on('GET', '/api/console/restriction-reports', async (c) => {
    await staffAuth(c);
    const rows = await db.query(`select r.id, r.kind, r.officer_number, r.list_id, r.display_id, r.road_segment_id, r.street, r.from_street, r.to_street, r.suburb, r.listed_side, r.side, r.note, r.lat, r.lng, r.accuracy_m,
        r.photo_sha256, r.reported_at, r.received_at, r.status, r.resolved_at, r.resolved_by, r.published_list_id, r.close_reason, r.close_note, l.body->>'name' as published_list_name,
        case when l.deleted_at is null then l.type end as published_list_type, jsonb_build_object('type', l.type, 'restrictions', l.body->'restrictions', 'untimedControls', l.body->'untimedControls', 'schedule', l.body->'schedule') as published_signs
      from restriction_reports r left join lists l on l.id = r.published_list_id order by r.received_at desc limit 300`);
    return {
      reports: rows.rows.map((x) => ({
        id: x.id, kind: x.kind, officerNumber: x.officer_number, listId: x.list_id, displayId: x.display_id, roadSegmentId: x.road_segment_id, street: x.street, fromStreet: x.from_street, toStreet: x.to_street, suburb: x.suburb,
        listedSide: x.listed_side, side: x.side, sideCorrected: x.listed_side !== null && x.side !== x.listed_side, note: x.note, location: x.lat === null ? null : { lat: x.lat, lng: x.lng, accuracyM: x.accuracy_m },
        photoSha256: x.photo_sha256, reportedAt: ms(x.reported_at), receivedAt: ms(x.received_at), status: x.status,
        resolvedAt: ms(x.resolved_at), resolvedBy: x.resolved_by, publishedListId: x.published_list_id, publishedListName: x.published_list_name ?? null,
        // What the list holds now, in the sign's words; the type is null once the list is deleted. A report may have been linked to a vehicle list before that was refused.
        publishedListType: x.published_list_type ?? null, publishedSigns: KERB_TYPES.includes(x.published_list_type) ? kerbLines(x.published_signs) : [],
        closeReason: x.close_reason, closeNote: x.close_note,
      })),
      closeReasons: REPORT_CLOSE_REASONS,
    };
  });

  /**
   * Decision 3c: a manager settles an open report. Linked: the kerb list published for it (a system
   * list on this server). Closed: with a reason, and a note when the reason is "other".
   */
  const settleReport = async (c: Ctx, id: string, set: { status: 'published' | 'closed'; listId?: string; reason?: string; note?: string }) => {
    const s = await staffAuth(c, MANAGER_ROLES);
    const by = `${s.name} (${s.id})`;
    const row = (await db.query<{ status: string }>(
      `update restriction_reports set status = $2, resolved_at = now(), resolved_by = $3, published_list_id = $4, close_reason = $5, close_note = $6
       where id = $1 and status = 'open' returning status`,
      [id, set.status, by, set.listId ?? null, set.reason ?? null, set.note || null],
    )).rows[0];
    if (!row) {
      const exists = (await db.query('select 1 from restriction_reports where id = $1', [id])).rowCount;
      throw exists ? new HttpError(409, 'not_open', 'This report has already been settled.') : new HttpError(404, 'not_found', 'No such report.');
    }
    await audit(c, set.status === 'published' ? 'report_published' : 'report_closed', 'restriction_report', id,
      set.status === 'published' ? { listId: set.listId } : { reason: set.reason, note: set.note || undefined });
    return { id, status: set.status };
  };

  r.on('POST', '/api/console/restriction-reports/:id/link', async (c) => {
    const id = need(str(c.params.id, 64), 'id');
    const b = await c.body<{ listId?: string }>();
    const listId = need(str(b.listId, 128), 'listId');
    // A kerb list only: against a vehicle list the report would leave Open with its restriction still missing.
    const list = (await db.query("select 1 from lists where id = $1 and source = 'system' and type = any($2::text[]) and deleted_at is null", [listId, KERB_TYPES])).rowCount;
    if (!list) throw new HttpError(422, 'list', 'Link a kerb list published from the console.');
    return settleReport(c, id, { status: 'published', listId });
  });

  /** A settled report opened again (owner 01/01/2027). Its list keeps what was published; the trail keeps how it was settled. */
  r.on('POST', '/api/console/restriction-reports/:id/reopen', async (c) => {
    await staffAuth(c, MANAGER_ROLES);
    const id = need(str(c.params.id, 64), 'id');
    const was = (await db.query<{ status: string; published_list_id: string | null; close_reason: string | null }>(
      `with was as (select id, status, published_list_id, close_reason from restriction_reports where id = $1 and status <> 'open' for update)
       update restriction_reports r set status = 'open', resolved_at = null, resolved_by = null, published_list_id = null, close_reason = null, close_note = null
       from was where r.id = was.id returning was.status, was.published_list_id, was.close_reason`, [id])).rows[0];
    if (!was) {
      const exists = (await db.query('select 1 from restriction_reports where id = $1', [id])).rowCount;
      throw exists ? new HttpError(409, 'open', 'This report is already open.') : new HttpError(404, 'not_found', 'No such report.');
    }
    await audit(c, 'report_reopened', 'restriction_report', id, { was: was.status, ...(was.published_list_id ? { listId: was.published_list_id } : {}), ...(was.close_reason ? { reason: was.close_reason } : {}) });
    return { id, status: 'open' };
  });

  r.on('POST', '/api/console/restriction-reports/:id/close', async (c) => {
    const id = need(str(c.params.id, 64), 'id');
    const b = await c.body<{ reason?: string; note?: string }>();
    const reason = need(str(b.reason, 32), 'reason');
    if (!(reason in REPORT_CLOSE_REASONS)) throw new HttpError(422, 'reason', 'Unknown reason.');
    const note = str(b.note, 500);
    if (reason === 'other' && !note) throw new HttpError(422, 'note', 'A note is required for "Other".');
    return settleReport(c, id, { status: 'closed', reason, note });
  });

  /** One report's own trail, newest first (decision 3b: a record keeps its own audit trail). */
  r.on('GET', '/api/console/restriction-reports/:id/audit', async (c) => {
    await staffAuth(c);
    const id = need(str(c.params.id, 64), 'id');
    if (!(await db.query('select 1 from restriction_reports where id = $1', [id])).rowCount) throw new HttpError(404, 'not_found', 'No such report.');
    const rows = await db.query("select at, actor, role, action, entity, entity_id, data from audit_log where entity = 'restriction_report' and entity_id = $1 order by id desc limit 200", [id]);
    return { audit: rows.rows.map((a) => ({ ...a, at: iso(a.at as Date)! })) };
  });

  r.on('GET', '/api/console/restriction-reports/:id/photo', async (c) => {
    await staffAuth(c);
    const row = (await db.query<{ photo_bytes: Buffer | null; photo_key: string | null; photo_sha256: string }>('select photo_bytes, photo_key, photo_sha256 from restriction_reports where id = $1', [c.params.id])).rows[0];
    const bytes = row?.photo_key && cfg.photos ? await cfg.photos.get(row.photo_key) : row?.photo_bytes;
    if (!row || !bytes) throw new HttpError(404, 'not_found', 'No such report.');
    send(c.res, 200, bytes, { 'Content-Type': 'image/jpeg', 'X-Content-SHA256': row.photo_sha256, 'Cache-Control': 'private, max-age=3600' });
  });

  r.on('GET', '/api/console/paid-sessions', async (c) => {
    await staffAuth(c);
    const rows = await db.query('select * from paid_sessions order by created_at desc limit 200');
    return { sessions: rows.rows.map((p) => ({ id: Number(p.id), plate: p.plate_key, source: p.source, sourceRef: p.source_ref, parkingAreaId: p.parking_area_id, segmentId: p.segment_id, side: p.side, paidFrom: ms(p.paid_from), paidTo: ms(p.paid_to), createdBy: p.created_by, createdAt: ms(p.created_at) })) };
  });

  r.on('POST', '/api/console/paid-sessions', async (c) => {
    const s = await staffAuth(c);
    const b = await c.body<{ plate?: string; source?: string; sourceRef?: string; paidFrom?: number; paidTo?: number; parkingAreaId?: string; segmentId?: string; side?: StreetSide }>();
    if (!cfg.payments) throw new HttpError(503, 'payment_offline', 'PAYMENT API OFFLINE');
    const plate = plateKey(need(str(b.plate, 16), 'plate'));
    const source = need(str(b.source, 20), 'source');
    if (!['easypark', 'paystay', 'meter', 'ticket', 'other'].includes(source)) throw new HttpError(422, 'invalid', 'Unknown payment source.');
    const from = need(num(b.paidFrom), 'paidFrom');
    const to = need(num(b.paidTo), 'paidTo');
    if (to <= from) throw new HttpError(422, 'invalid', 'Paid to must be after paid from.');
    const row = (await db.query<{ id: string }>('insert into paid_sessions (plate_key, source, source_ref, paid_from, paid_to, created_by, parking_area_id, segment_id, side) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id', [plate, source, str(b.sourceRef, 40), new Date(from), new Date(to), s.name, str(b.parkingAreaId, 64) || null, str(b.segmentId, 64) || null, str(b.side, 12) || null])).rows[0]!;
    await audit(c, 'paid_session_created', 'paid_session', row.id, { plate, source, from, to });
    return { id: Number(row.id) };
  });

  /** 701 / 702 with the derived 702 split (702 / 702e) — internal analytics only. */
  r.on('GET', '/api/console/analytics/offences', async (c) => {
    await staffAuth(c);
    await classLegacy();
    // Notices of this server's mode only (review R07); hours in the council's time zone (R09).
    const where = `status in ('issued', 'void_requested', 'paid') and case_class = '${modeClass()}'`;
    const [byCode, byZone, byHour, bySource, shortfall] = await Promise.all([
      db.query(`select offence_code, coalesce(internal_variant, '') as variant, count(*)::int n from infringements where ${where} group by 1, 2 order by 1, 2`),
      db.query(`select coalesce(location->>'patrolZone', '—') zone, coalesce(location->>'displayId', location->>'listId', '—') segment, coalesce(internal_variant, '') variant, count(*)::int n from infringements where ${where} and offence_code = '702' group by 1, 2, 3 order by 1, 2, 3`),
      db.query(`select extract(hour from issued_at at time zone $1)::int h, coalesce(internal_variant, '') variant, count(*)::int n from infringements where ${where} and offence_code = '702' group by 1, 2 order by 1, 2`, [cfg.safety.timeZone]),
      db.query(`select coalesce(record->'handoff'->'payment'->>'source', 'none') source, coalesce(internal_variant, '') variant, count(*)::int n from infringements where ${where} and offence_code = '702' group by 1, 2 order by 1, 2`),
      db.query(`select count(*)::int n, coalesce(round(avg(shortfall_minutes)), 0)::int avg, coalesce(percentile_cont(0.5) within group (order by shortfall_minutes), 0)::int median, coalesce(max(shortfall_minutes), 0)::int max from infringements where ${where} and internal_variant = 'expired_session' and shortfall_minutes is not null`),
    ]);
    return { byCode: byCode.rows, byZone: byZone.rows, byHour: byHour.rows, bySource: bySource.rows, shortfall: shortfall.rows[0], timeZone: cfg.safety.timeZone, caseClass: modeClass() };
  });

  r.on('GET', '/api/console/audit', async (c) => {
    const s = await staffAuth(c, MANAGER_ROLES);
    const rows = await db.query('select at, actor, role, action, entity, entity_id, data from audit_log order by id desc limit 300');
    const branch = rows.rows.map((a) => ({ ...a, at: iso(a.at as Date)! }));
    // Accounts belong to the council, so its sign-in and account events are for the compliance lead only.
    const council = s.role === 'compliance_lead' && cfg.councilAudit ? await cfg.councilAudit(300) : [];
    return { audit: [...branch, ...council].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 300) };
  });

  /**
   * One person's audit trail, with the CommandMAPS permission tiers (officers.routes.ts `/:id/audit`):
   * every console role may read it, officers may not, and a read is limited to the branch the caller
   * is signed in to (the roster of this context). Their branch events (duty, patrol area) and, when
   * they have an account, what was done to it and their own sign-ins.
   */
  const personAudit = async (staffIds: string[], accountId: string | null) => {
    const rows = staffIds.length
      ? (await db.query("select at, actor, role, action, entity, entity_id, data from audit_log where entity = 'staff' and entity_id = any($1) order by id desc limit 200", [staffIds])).rows.map((a) => ({ ...a, at: iso(a.at as Date)! }))
      : [];
    const account = accountId && cfg.accountAudit ? await cfg.accountAudit(accountId, 200) : [];
    return [...rows, ...account].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200);
  };
  /**
   * What one person did themselves (owner decision 3h, "By them"): events whose actor is them, written
   * as `Name (id)` from the console or `officer <number>` from their handset, whatever record they
   * acted on. Kept apart from the trail about them for governance.
   */
  const byPerson = async (id: string, officerNumber: string | null) =>
    (await db.query(
      `select at, actor, role, action, entity, entity_id, data from audit_log
        where right(actor, length($1) + 2) = '(' || $1 || ')' or ($2::text is not null and actor = 'officer ' || $2)
        order by id desc limit 200`,
      [id, officerNumber],
    )).rows.map((a) => ({ ...a, at: iso(a.at as Date)! }));
  r.on('GET', '/api/console/staff/:id/audit', async (c) => {
    await staffAuth(c, CONSOLE_ROLES);
    const s = (await db.query<{ id: string; account_id: string | null; officer_number: string | null }>(
      "select id, account_id, nullif(trim(officer_number), '') as officer_number from staff where id = $1", [c.params.id])).rows[0];
    if (!s) throw new HttpError(404, 'not_found', 'No such staff member in this branch.');
    const view = c.url.searchParams.get('view') ?? 'about';
    if (view === 'by') return { audit: await byPerson(s.id, s.officer_number) };
    if (view !== 'about') throw new HttpError(400, 'view', 'view is about or by.');
    return { audit: await personAudit([s.id], s.account_id) };
  });
  /** The compliance lead manages accounts across the council: an account's trail, with this branch's duty for it. */
  r.on('GET', '/api/console/accounts/:accountId/audit', async (c) => {
    await staffAuth(c, ['compliance_lead']);
    if (!cfg.accountAudit) throw new HttpError(404, 'not_found', 'Accounts are not enabled.');
    const id = str(c.params.accountId, 64);
    const staff = (await db.query<{ id: string }>('select id from staff where account_id::text = $1', [id])).rows.map((r) => r.id);
    return { audit: await personAudit(staff, id) };
  });

  /* ─────────────────────────── Roster (staff and shifts) ─────────────────────────── */

  const consoleStaffCount = async () => Number((await db.query<{ n: string }>("select count(*) n from staff where active and role <> 'officer'")).rows[0]!.n);

  /** Who can sign in to the console (token only). Empty roster: bootstrap the first manager. */
  r.on('GET', '/api/console/directory', async (c) => {
    if (auth.mode === 'oidc') return { staff: [await staffAuth(c)], bootstrap: false, council: cfg.council };
    await auth.authenticate(c, 'console');
    const rows = await db.query("select id, name, role, team, branch from staff where active and role <> 'officer' order by name");
    return { staff: rows.rows, bootstrap: rows.rows.length === 0, council: cfg.council };
  });

  r.on('GET', '/api/console/staff', async (c) => {
    await staffAuth(c);
    // onShift: on duty now (a Code 2 or Code 26 session, D52). The old console's Roster tick is gone.
    const rows = await db.query(`select s.*, ${ON_DUTY_SQL} as on_duty from staff s order by s.branch, s.team nulls first, s.role, s.name`);
    return { day: councilDay(now(), cfg.safety.timeZone), staff: rows.rows.map((x) => ({ id: x.id, name: x.name, role: x.role, officerNumber: x.officer_number, team: x.team, branch: x.branch, active: x.active, onShift: x.on_duty, patrolArea: x.patrol_area })) };
  });

  r.on('POST', '/api/console/staff', async (c) => {
    const bootstrap = (await consoleStaffCount()) === 0;
    if (bootstrap && auth.mode === 'development') await auth.authenticate(c, 'console');
    else await staffAuth(c, MANAGER_ROLES);
    const b = await c.body<{ id?: string; name?: string; role?: string; officerNumber?: string; team?: string; branch?: string; active?: boolean }>();
    const role = str(b.role, 30) as StaffRole;
    if (!STAFF_ROLES.includes(role)) throw new HttpError(422, 'invalid', `role must be one of ${STAFF_ROLES.join(', ')}.`);
    if (bootstrap && !MANAGER_ROLES.includes(role)) throw new HttpError(422, 'invalid', 'The first roster entry must be a team supervisor or the compliance lead.');
    const officerNumber = str(b.officerNumber, 12).trim() || null;
    if (role === 'officer' && !officerNumber) throw new HttpError(422, 'invalid', 'An officer needs an officer number.');
    const id = need(str(b.id, 64).trim(), 'id');
    await db.query(
      `insert into staff (id, name, role, officer_number, team, branch, active) values ($1,$2,$3,$4,$5,$6,$7)
       on conflict (id) do update set name = excluded.name, role = excluded.role, officer_number = excluded.officer_number, team = excluded.team, branch = excluded.branch, active = excluded.active, updated_at = now()`,
      [id, need(str(b.name, 120).trim(), 'name'), role, officerNumber, str(b.team, 60).trim() || null, str(b.branch, 60).trim() || cfg.safety.defaultBranch, b.active !== false],
    );
    await audit(c, bootstrap ? 'roster_bootstrap' : 'staff_saved', 'staff', id, { role, team: b.team, branch: b.branch });
    return { id };
  });

  r.on('POST', '/api/console/staff/:id/patrol-area', async (c) => {
    await staffAuth(c, MANAGER_ROLES);
    const { patrolArea } = await c.body<{ patrolArea?: { type?: string; value?: string } | null }>();
    let assigned: PatrolAreaAssignment | null = null;
    if (patrolArea !== null) {
      const type = patrolArea?.type;
      const value = typeof patrolArea?.value === 'string' ? patrolArea.value.trim() : '';
      if ((type !== 'patrol_zone' && type !== 'rpa') || !value || value.length > 64 || (type === 'rpa' && !/^\d{1,2}[a-z]?$/i.test(value))) {
        throw new HttpError(422, 'invalid', 'Enter a patrol zone or residential parking area.');
      }
      assigned = { type, value: type === 'rpa' ? value.toUpperCase() : value };
    }
    const saved = await db.query('update staff set patrol_area = $1, updated_at = now() where id = $2 and active and officer_number is not null',
      [assigned, c.params.id]);
    if (!saved.rowCount) throw new HttpError(404, 'staff', 'An active officer with a handset officer number is required.');
    await audit(c, 'patrol_area_saved', 'staff', c.params.id!, assigned);
    return { patrolArea: assigned };
  });

  registerSafety(r, db, cfg.safety, { now, needDevice, seesOthers, officerProven, deviceOfficer, staffAuth, audit });
  // The rebuild-shaped /api/safety/* routes (D27); hosted, CivicMAPS answers them itself (D34).
  if (!cfg.principal) registerSafetyAliases(r, db, cfg.safety, { now, needDevice, seesOthers, officerProven, deviceOfficer, staffAuth, audit });
  /** Duty is the signed-in officer's own record: kept from a handset waiting for approval, never from a revoked one. */
  const dutyDevice = async (c: Ctx) => {
    await deviceAuth(c);
    if (c.device?.status === 'revoked') throw new HttpError(403, 'device_not_approved', `Device key ${c.device.keyId} is revoked.`);
  };
  registerDuty(r, db, { locationAccess: cfg.locationAccess, hosted: !!cfg.principal, principal, deviceAuth: dutyDevice, staffAuth, audit, onSignOff: cfg.onDutySignOff });
  registerLists(r, db, listMode, { needDevice, deviceOfficer, staffAuth, audit, council: cfg.council, now, timeZone: cfg.safety.timeZone, listsLocal: cfg.listsLocal === true,
    sharedHot: async () => (await sharedHotLists(cfg.sharedHotLists?.() ?? [], '')).groups ?? [] });
  registerSharedHotLists(r, cfg.sharedHotLists, needDevice);
  registerReleases((m, p, h) => r.on(m, p, h), cfg.releases, cfg.updateDefaults ?? {}, now);
  if (cfg.pay) registerPay(r, db, { ...cfg.pay, reviewPath: cfg.publicDir && cfg.publicNotices ? `/notices/?council=${encodeURIComponent(cfg.council)}` : undefined }, { council: cfg.council, now, photos: cfg.photos, staffAuth, audit });
  if (cfg.publicNotices && !cfg.principal) {
    registerPublicNotices(r, db, {
      council: cfg.council, councilName: councilName(cfg.council), timeZone: cfg.safety.timeZone, photos: cfg.photos, now,
      linkSecret: cfg.publicNotices.linkSecret, stripe: cfg.publicNotices.stripe, audit, caseClass: modeClass(), classify: classLegacy,
    });
  }

  /* ─────────────────────────── Static ─────────────────────────── */

  const TYPES: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
    '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.traineddata': 'application/octet-stream', '.gz': 'application/gzip',
  };
  const CONSOLE_CSP = "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
  /**
   * The console (/console/) also shows Google Maps (WS3 sighting drawer, WS4 dashboard):
   * CONSOLE_CSP widened for the Maps JavaScript API as Google's strict policy lists it
   * (developers.google.com/maps/documentation/javascript/content-security-policy), with a nonce
   * made for each page. The API copies the nonce of the page's first nonced <style> (an empty one in
   * console-app/index.html) onto the styles it adds. Nothing inline of our own: the page's only
   * nonced elements are its built script, its style sheet and that empty <style>. Checked against the
   * real API (21/12/2026): no violations. 'unsafe-eval' and blob: are kept as Google lists them.
   */
  const CONSOLE_NONCE = '__PW_CSP_NONCE__';
  const consolePageCsp = (nonce: string) => [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'unsafe-eval' blob: https://*.googleapis.com https://*.gstatic.com *.google.com https://*.ggpht.com *.googleusercontent.com`,
    `style-src 'self' 'nonce-${nonce}' https://fonts.googleapis.com`,
    "img-src 'self' blob: data: https://*.googleapis.com https://*.gstatic.com *.google.com *.googleusercontent.com",
    "connect-src 'self' https://*.googleapis.com *.google.com https://*.gstatic.com data: blob:",
    "font-src 'self' https://fonts.gstatic.com",
    'frame-src *.google.com',
    // Ours reads reported signs (/console/ocr/); blob: is Google's.
    "worker-src 'self' blob:",
    "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
  ].join('; ');
  /** The text reader's own worker (console OCR files): it compiles its WebAssembly and loads only its own files. */
  const OCR_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";
  /** The portal: one page for every branch, at /pay/<council>/<branch>/ (this context's only). */
  const payPage = cfg.pay ? `/pay/${cfg.council}/${cfg.pay.branchKey}` : null;

  // The public look-up page: its own scripts only; map tiles from OpenStreetMap; Pay now leaves for Stripe's page.
  const PUBLIC_CSP = "default-src 'self'; img-src 'self' https://tile.openstreetmap.org; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

  async function serveFile(res: ServerResponse, root: string, rel: string, fallback?: string, headers: Record<string, string> = {}): Promise<boolean> {
    const base = resolve(root);
    let file = normalize(join(base, rel));
    if (file !== base && !file.startsWith(base + sep)) return false;
    try {
      if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
      const body = await readFile(file);
      send(res, 200, body, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', ...headers });
      return true;
    } catch {
      if (fallback) return serveFile(res, root, fallback, undefined, headers);
      return false;
    }
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    try {
      applyCors(cfg.corsOrigins, req, res);
      if (url.pathname.startsWith('/api/')) {
        if (req.method === 'OPTIONS') return send(res, 204, undefined);
        const m = r.match(req.method ?? 'GET', url.pathname);
        if (m === 'method') throw new HttpError(405, 'method', 'Method not allowed.');
        if (!m) throw new HttpError(404, 'not_found', 'No such endpoint.');
        let cached: Buffer | null = null;
        const ctx: Ctx = {
          req, res, url, params: m.params,
          raw: async (limit) => (cached ??= await checkSignedBody(req, await readBody(req, limit))),
          body: async <T>() => {
            const buf = (cached ??= await checkSignedBody(req, await readBody(req, 12 * MB)));
            if (!buf.length) return {} as T;
            try {
              return JSON.parse(buf.toString('utf8')) as T;
            } catch {
              throw new HttpError(400, 'json', 'Body is not valid JSON.');
            }
          },
        };
        const out = await m.handler(ctx);
        if (!res.headersSent) send(res, 200, out ?? { ok: true });
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method', 'Method not allowed.');
      if (cfg.tokensDir && url.pathname.startsWith('/console/civicmaps/')) {
        if (await serveFile(res, cfg.tokensDir, decodeURIComponent(url.pathname.slice('/console/civicmaps/'.length)), undefined, { 'Cache-Control': 'public, max-age=86400' })) return;
        throw new HttpError(404, 'not_found', 'Not found.');
      }
      if (url.pathname === '/pay' || url.pathname.startsWith('/pay/')) {
        if (!payPage || !cfg.payDir) throw new HttpError(404, 'not_found', 'Not found.');
        // The council's Pay / Apply / Report page (hub.html) and this branch's own page share their files.
        const hubPage = `/pay/${cfg.council}`;
        if (url.pathname === payPage || url.pathname === hubPage) return send(res, 301, undefined, { Location: `${url.pathname}/` });
        let rel: string;
        if (url.pathname.startsWith(`${payPage}/`)) rel = url.pathname.slice(payPage.length + 1) || 'index.html';
        else if (url.pathname === `${hubPage}/`) rel = 'hub.html';
        else if (/^[a-z0-9-]+\.(?:css|js)$/.test(url.pathname.slice(hubPage.length + 1)) && url.pathname.startsWith(`${hubPage}/`)) rel = url.pathname.slice(hubPage.length + 1);
        else throw new HttpError(404, 'not_found', 'Not found.');
        if (await serveFile(res, cfg.payDir, decodeURIComponent(rel), undefined, { 'Content-Security-Policy': CONSOLE_CSP, 'Cache-Control': 'no-cache', 'Referrer-Policy': 'no-referrer' })) return;
        throw new HttpError(404, 'not_found', 'Not found.');
      }
      if (cfg.publicDir && cfg.publicNotices && (url.pathname === '/notices' || url.pathname.startsWith('/notices/'))) {
        const rel = url.pathname.replace(/^\/notices\/?/, '') || 'index.html';
        if (await serveFile(res, cfg.publicDir, decodeURIComponent(rel), undefined, { 'Content-Security-Policy': PUBLIC_CSP, 'Cache-Control': 'no-cache', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' })) return;
        throw new HttpError(404, 'not_found', 'Not found.');
      }
      // Console switchover (21/12/2026): the new console moved from /console/next/ to /console/.
      // Old bookmarks keep working: the same page under /console/.
      if (url.pathname === '/console/next' || url.pathname.startsWith('/console/next/')) {
        return send(res, 301, undefined, { Location: `/console${url.pathname.slice('/console/next'.length) || '/'}${url.search}` });
      }
      if (url.pathname === '/console') return send(res, 301, undefined, { Location: '/console/' });
      if (url.pathname.startsWith('/console/')) {
        if (!cfg.consoleDir) throw new HttpError(404, 'not_found', 'Not found.');
        const rel = url.pathname.slice('/console/'.length) || 'index.html';
        // Page addresses (no file extension) are the app's own routes: answer with its page, with this
        // response's nonce in its policy and on its script and style sheet. A missing file is a 404.
        if (!extname(rel) || rel === 'index.html') {
          const page = await readFile(join(resolve(cfg.consoleDir), 'index.html'), 'utf8').catch(() => null);
          if (!page) throw new HttpError(404, 'not_found', 'Not found.');
          const nonce = randomBytes(18).toString('base64');
          // Referrer: the origin only, which Google checks against the Maps key's allowed sites; never the address.
          return send(res, 200, Buffer.from(page.replaceAll(CONSOLE_NONCE, nonce)), {
            'Content-Type': TYPES['.html']!, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': consolePageCsp(nonce), 'Cache-Control': 'no-cache', 'Referrer-Policy': 'strict-origin',
          });
        }
        if (await serveFile(res, cfg.consoleDir, decodeURIComponent(rel), undefined, { 'Content-Security-Policy': rel.startsWith('ocr/') ? OCR_CSP : CONSOLE_CSP, 'Cache-Control': /^(assets|ocr\/[0-9a-f]{64})\//.test(rel) ? 'public, max-age=31536000, immutable' : 'no-cache', 'Referrer-Policy': 'no-referrer' })) return;
        throw new HttpError(404, 'not_found', 'Not found.');
      }
      if (cfg.appDir && (await serveFile(res, cfg.appDir, decodeURIComponent(url.pathname), 'index.html'))) return;
      if (url.pathname === '/') return send(res, 302, undefined, { Location: '/console/' });
      throw new HttpError(404, 'not_found', 'Not found.');
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.code, message: e.message, ...(e.details !== undefined ? { details: e.details } : {}) });
      const pgCode = (e as { code?: string }).code;
      if (pgCode === '23505') return send(res, 409, { error: 'conflict', message: 'That record already exists.' });
      console.error('[platewatch-server]', e);
      return send(res, 500, { error: 'server', message: 'Internal error.' });
    }
  };
}
