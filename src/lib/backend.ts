/**
 * PlateWatch backend client (development and field testing, docs/BACKEND.md).
 *
 * - Sync: every scan, timing and hot-list event is queued in the outbox in the same transaction as
 *   the change; this sends them (images stay on the device except evidence for infringements and
 *   acknowledged hot-list sightings, which is uploaded with its SHA-256 checked by the server).
 * - Updates: pulls infringement status (void decisions, payment) and CommandMAPS acknowledgements
 *   of soft Code 1 alerts, and applies them to the device's records.
 * - Development host: when a backend is configured and no EnforcementMAPS host is present, installs
 *   `window.EnforcementMAPS` so hot-list alerts reach the console and Issue infringement works
 *   end to end (the wizard runs on the device; the I-N is allocated and signed here, offline-safe).
 */
import { requireTestBackend, isTestBackend, checkService, testIssueAllowed, TEST_ISSUES_FEATURE } from './noticeApproval';
import { getRestrictionReport, reportJson } from './restrictionReport';
import { removalApplies } from './tagSync';
import { councilWarning, type CouncilWarning } from './councilFilter';
import { applyRemoteFlag, applyRemoteList, applyRemoteListDeletion, enqueueLists, getQueuedList, acknowledgeFlagRemoval, dropFlagIf, getQueuedFlag, outboxSummary, releaseHeld, resolveRefused, setOutboxOwner, OUTBOX_OWN, type RefusedOutboxItem, getKvsByPrefix, bindLegacyOutbox, claimOutbox, setOutboxDestination, type OutboxItem, getHotEvent, getOutbox, getList, getScan, getSettings, getScansForObservation, markOutboxFailed, removeOutbox, saveScan, enqueue, getKv, putKv, putKvsAndQueue, getObservation, LIST_CURSOR_PREFIX, SHARED_HOT_LISTS, TAG_CURSOR_NAMES, type SharedHotStore } from './db';
import { toSharedHotLists, type SharedHotGroup } from './sharedHotLists';
import type { EnforcementMapsHost, HotProfile, LiveAlert } from './host';
import type { DutyView } from './handsetAuth';
import { sha256Hex } from './hash';
import { signedHeaders } from './requestSignature';
import { setAckSeconds } from './safety';
import { applyInfringementResult, openPermitSighting, type InfringementHandoff, type InfringementResult } from './infringement';
import { logAudit } from './audit';
import { buildIssuedRecord, issueOpensFor, type WizardValues } from './issuance';
import { evidencePhotoBlob } from './evidencePhotos';
import { allocateNumber, amendmentJob, closeNumber, deviceKey, getAmendments, getBundle, scopeOfKey, holdWizard, ifAbandoned, raisePoolFloors, setAmendmentResult, setSigningScope, evidenceJob, infringementPhotoJob, parseEvidenceJob, type StoredBundle } from './signer';
import { reissueEvidence } from './evidenceAmend';
import { policyContext, setBackendListMode } from './listPolicy';
import { noticeTodos, type NoticeTodo } from './noticeJob';
import { printStatus } from './printer';
import { toLocalIso } from './time';
import { serialPayment } from './paymentQueue';
import { recordedPaymentOffer } from './recordSummary';
import { missingExpiredTicketPhoto } from './paymentLookup';
import { flagPermit } from './permitList';
import { isFieldPermit } from './fieldPermit';
import { HANDOFF_VERSIONS, UNDECLARED_HOST_VERSIONS, type HandoffVersion } from './handoffContract';
import type { HotHitPayload, InfringementRecord, IssuedRecord, ServiceEvent, PatrolAreaAssignment, PaymentSession, PlateFlag, PlateList, ScanRecord, Settings, SharedSighting, VoidReason } from './types';


/** Epoch-ms times of an issued record (`offenceAt` and `timeTo` only when the record has them). */
function recordTimes(r: Pick<IssuedRecord, 'timeFrom' | 'offenceAt' | 'timeTo'>): { timeFrom: number; offenceAt?: number; timeTo?: number } {
  return { timeFrom: Date.parse(r.timeFrom), ...(r.offenceAt ? { offenceAt: Date.parse(r.offenceAt) } : {}), ...(r.timeTo ? { timeTo: Date.parse(r.timeTo) } : {}) };
}
export interface BackendState {
  configured: boolean;
  device?: { keyId: string; status: 'pending' | 'approved' | 'revoked' | 'unregistered'; council?: string; hotAckSeconds?: number };
  /** The last sync that reached the server and finished (review R10: contact, not delivery). */
  lastSyncAt?: number;
  /** The last sync after which nothing was left to send to this server and nothing was refused. */
  lastDeliveredAt?: number;
  lastError?: string;
  /** Records still to send to this server. */
  pending: number;
  /** Records the server refused for good: not sent again by themselves; reconcile them (review R10). */
  refused?: RefusedOutboxItem[];
  /** Records held for another server the handset was connected to (review R03). */
  elsewhere?: number;
  /** Notice jobs waiting for the server they were issued on (another server): sent only there. */
  notices?: number;
  syncing: boolean;
  /** WS5: bumped when lists or tags arrive from the backend, so open screens reload them. */
  remoteChanges?: number;
}

/**
 * WS5 (owner, 2026-12-07): how the backend shares lists. development: every list both ways between
 * all handsets. enforcementmaps: system lists come from CommandMAPS only; this officer's own lists
 * are kept for them on the backend.
 */
export type ListSyncMode = 'development' | 'enforcementmaps';

/**
 * Registration, update cursor and last-sync time belong to one server: keyed by the backend URL, so
 * pointing the handset at another server registers afresh and pulls that server's updates from 0
 * (and switching back resumes where it left off).
 */
const serverScope = () => (settingsRef().backendUrl ?? '').trim().replace(/\/+$/, '').toLowerCase();
const serverKey = (name: string) => () => `${name}:${serverScope()}`;
const DEVICE_KEY = serverKey('backendDevice');
const CURSOR_KEY = serverKey('backendCursor');
const LAST_KEY = serverKey('backendLast');
const DELIVERED_KEY = serverKey('backendDelivered');
const TAG_CURSOR_KEY = serverKey(TAG_CURSOR_NAMES[0]);
const TAG_RECEIPT_KEY = serverKey(TAG_CURSOR_NAMES[1]);
// A cursor of its own for each new kind of tag: the older one has passed tags this app was not sent.
const TAG_CHANGE_KEY = serverKey(TAG_CURSOR_NAMES[4]);
// Per officer as well: in EnforcementMAPS mode each officer is sent a different set of lists, so one
// officer's cursor would skip another's older lists on a shared handset.
const LIST_CURSOR_KEY = () => `${LIST_CURSOR_PREFIX}${serverScope()}:${settingsRef().officerNumber?.trim() ?? ''}`;
const LIST_MODE_KEY = serverKey('backendListMode');
/** Decision 3c: the server publishes lists from the console only, so this handset's lists stay here. */
const LISTS_LOCAL_KEY = serverKey('backendListsLocal');
const LISTS_SEEDED_KEY = serverKey('backendListsSeeded');
/**
 * Servers this device has registered with: a PlateWatch server answered and took the key. Only these
 * bind queued records (review R03), so a mistyped or refused server never holds the officer's work.
 */
const verifiedScopes = new Set<string>();
/**
 * The server queued changes are for: this one while connected, verified and not held by Save and
 * verify; '' otherwise (claimed by the next verified server). Read synchronously; see verifiedScopes.
 */
const destination = () => {
  const sc = serverScope();
  return isConfigured() && !syncHeld && verifiedScopes.has(sc) ? sc : '';
};
/** The server Settings counts the queue against: the one saved, verified or not. */
const shownScope = () => (isConfigured() ? serverScope() : '');
/** Marks the saved server verified when this device holds a registration with it. */
const loadVerified = (): Promise<void> => {
  const sc = serverScope();
  const key = DEVICE_KEY();
  return getKv<BackendState['device']>(key).then((d) => { if (d) verifiedScopes.add(sc); }).catch(() => undefined);
};
const profileScope = () => JSON.stringify([serverScope(), settingsRef().officerNumber?.trim(), settingsRef().backendToken?.trim()]);

let settingsRef: () => Settings = () => ({}) as Settings;
/** The server these settings point at (backend URL, lower case): sign-in is kept per server. */
export const backendScope = (): string => serverScope();

/* D51: the signed-in session, when the server has accounts (src/lib/account.ts holds it). */
/** The session token for a server scope: only the server the session was made on gets it. */
let sessionToken: (scope: string) => string | null = () => null;
let sessionEnded: (scope: string) => void = () => undefined;
export function setSessionSource(token: (scope: string) => string | null, ended: (scope: string) => void): void {
  sessionToken = token;
  sessionEnded = ended;
}
let state: BackendState = { configured: false, pending: 0, syncing: false };
let areaProfile: { scope: string; area: PatrolAreaAssignment | null } | undefined;
const listeners = new Set<() => void>();

export function backendState(): BackendState {
  return state;
}
export function onBackendChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function setState(patch: Partial<BackendState>): void {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
}

export function isConfigured(s: Settings = settingsRef()): boolean {
  return !!s.backendUrl?.trim() && !!s.backendToken?.trim();
}

/** Refusals about the handset or its sign-in, not the record sent: it waits and is sent again. */
const WAITS = new Set(['device_not_approved', 'unknown_device', 'sign_in', 'clock', 'replayed', 'signature', 'signature_required']);

/** How far the server's clock is ahead of this handset's, learnt when it refuses a request's time. */
let clockOffset = 0;

export class BackendError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
  /** Worth retrying later (network, server busy, device not yet approved or signed in). */
  get retryable(): boolean {
    return this.status === 0 || this.status >= 500 || this.status === 429 || WAITS.has(this.code);
  }
}

async function request<T>(method: string, path: string, opts: { json?: unknown; body?: Blob; headers?: Record<string, string>; timeoutMs?: number; bound?: string } = {}, retried = false): Promise<T> {
  // A queued record goes only to the server it was queued for: if the settings changed since the
  // send began (or are being verified), it stays queued (review R03). Checked before the settings
  // are read, with no await between.
  if (opts.bound !== undefined && (opts.bound !== destination() || syncHeld)) {
    throw new BackendError(0, 'destination_changed', 'The server settings changed during this sync; the rest waits for the server it was queued for.');
  }
  const s = settingsRef();
  const base = s.backendUrl.trim().replace(/\/+$/, '');
  const sc = serverScope();
  const session = sessionToken(sc);
  // Every request is signed with this handset's key for this server (owner 26/12/2026), registered yet or not.
  const key = await deviceKey(sc);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${s.backendToken.trim()}`,
    ...(session ? { 'X-PlateWatch-Session': session } : {}),
    ...(s.officerNumber?.trim() ? { 'X-Officer-Number': s.officerNumber.trim() } : {}),
    ...(opts.headers ?? {}),
  };
  if (opts.json !== undefined) headers['Content-Type'] = 'application/json';
  const payload = opts.json !== undefined ? JSON.stringify(opts.json) : opts.body;
  const bytes = typeof payload === 'string' ? new TextEncoder().encode(payload) : payload && new Uint8Array(await payload.arrayBuffer());
  // The path as the server receives it: encoded, and without a path in the server's own address.
  let target: string;
  try {
    const url = new URL(`${base}${path}`);
    target = `${url.pathname}${url.search}`.slice(new URL(base).pathname.replace(/\/+$/, '').length);
  } catch (e) {
    throw new BackendError(0, 'network', `Cannot reach the backend (${(e as Error).message}).`);
  }
  const signed = await signedHeaders(key, { method, target, headers, body: bytes, time: Date.now() + clockOffset });
  // Signing takes a moment: a queued record still goes only to the server it was queued for.
  if (opts.bound !== undefined && (opts.bound !== destination() || syncHeld)) {
    throw new BackendError(0, 'destination_changed', 'The server settings changed during this sync; the rest waits for the server it was queued for.');
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 20_000);
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { method, headers: signed, body: payload, signal: ctrl.signal });
  } catch (e) {
    throw new BackendError(0, 'network', ctrl.signal.aborted ? 'The backend did not answer in time.' : `Cannot reach the backend (${(e as Error).message}).`);
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    const d = (data ?? {}) as { error?: string; message?: string; details?: { serverTime?: unknown } };
    // The handset's clock is wrong: sign once more with the server's time.
    const serverTime = d.error === 'clock' ? d.details?.serverTime : undefined;
    if (!retried && typeof serverTime === 'number' && Number.isFinite(serverTime)) {
      clockOffset = serverTime - Date.now();
      return request<T>(method, path, opts, true);
    }
    // The session ended on the server (sign-off, 14 hours, reassigned handset): sign in again.
    if (session && res.status === 401 && (d.error === 'sign_in' || d.error === 'email_login_required') && sessionToken(sc) === session) sessionEnded(sc);
    throw new BackendError(res.status, d.error ?? 'http', d.message ?? `HTTP ${res.status}`);
  }
  return data as T;
}

/* ───────────── D51 sign-in and D52 duty ───────────── */

/**
 * Whether this server asks handsets to sign in (accounts on and the D51 roll-out switch on; null:
 * could not tell, e.g. offline).
 */
export async function accountsEnabled(): Promise<boolean | null> {
  if (!isConfigured()) return false;
  try {
    const out = await request<{ enabled?: boolean; handsetSignIn?: boolean }>('GET', '/api/auth/accounts', { timeoutMs: 8000 });
    return out?.enabled === true && out.handsetSignIn === true;
  } catch (e) {
    return e instanceof BackendError && e.status === 404 ? false : null;
  }
}

export interface LoginResult {
  token: string;
  expiresInSeconds: number;
  account: { id: string; email: string; name: string; badgeNumber: string | null; team: string | null; pinSet?: boolean; mustChangePassword: boolean };
}
/** Email (or badge) and password, sent with this handset's key, which the account then holds. */
export async function login(identifier: string, password: string): Promise<LoginResult> {
  return request<LoginResult>('POST', '/api/auth/login', { json: { identifier, password }, timeoutMs: 15_000 });
}
export const changePassword = (currentPassword: string, newPassword: string) => request<{ ok: true }>('POST', '/api/auth/change-password', { json: { currentPassword, newPassword } });
export const setPinOnServer = (pin: string, password: string) => request<{ ok: true; pinSet: true }>('POST', '/api/auth/pin', { json: { pin, password } });
export const unlockOnServer = (badge: string, pin: string) => request<{ ok: true }>('POST', '/api/auth/unlock', { json: { badge, pin }, timeoutMs: 8000 });
export const logoutOnServer = () => request<{ ok: true }>('POST', '/api/auth/logout', { timeoutMs: 5000 });

export const dutyMe = () => request<DutyView>('GET', '/api/duty/me', { timeoutMs: 8000 });
export const dutySignOn = (note: string) => request<DutyView>('POST', '/api/duty/me/sign-on', { json: { note } });
export const dutyCode26 = (on: boolean, note = '') => request<DutyView>('POST', '/api/duty/me/code26', { json: { on, note } });
export const dutySignOff = () => request<DutyView>('POST', '/api/duty/me/sign-off', { json: {} });

type DeviceProfile = { status?: NonNullable<BackendState['device']>['status']; pools?: { day: string; lastSequence: number }[]; patrolArea?: PatrolAreaAssignment | null; listMode?: ListSyncMode; listsLocal?: boolean };

async function restoreDeviceArea() {
  const scope = profileScope();
  // An offline assignment belongs to this server and sign-in. Keep the bearer token out of the storage key.
  const key = `patrolArea:${await sha256Hex(new Blob([scope]))}`;
  if (areaProfile?.scope !== scope) {
    const cached = await getKv<PatrolAreaAssignment | null>(key).catch(() => null);
    if (profileScope() !== scope) return null;
    areaProfile = { scope, area: cached ?? null };
    setState({});
  }
  return { key, scope };
}

async function refreshDeviceProfile(profile: Awaited<ReturnType<typeof restoreDeviceArea>>): Promise<DeviceProfile | null> {
  if (!profile || profile.scope !== profileScope() || areaProfile?.scope !== profile.scope) return null;
  const { scope, key } = profile;
  const me = await request<DeviceProfile>('GET', '/api/devices/me', { timeoutMs: 5000 }).catch(() => null);
  if (!me || profileScope() !== scope) return null;
  const area = me.patrolArea ?? null;
  if (areaProfile.area?.type !== area?.type || areaProfile.area?.value !== area?.value) {
    areaProfile = { scope, area };
    setState({});
    await putKv(key, area).catch(() => undefined);
  }
  return me;
}

/** The officer a Code 1 call is about, when known (overrides the Settings number in `request`). */
const officerHeader = (officer?: string): Record<string, string> => (officer?.trim() ? { 'X-Officer-Number': officer.trim() } : {});

/** Register this device's signing key (idempotent). */
export async function registerDevice(): Promise<NonNullable<BackendState['device']>> {
  // The backend this registration is for, fixed before the key is loaded: its key, its record.
  const sc = serverScope();
  const key = DEVICE_KEY();
  const k = await deviceKey(sc);
  if (serverScope() !== sc) throw new BackendError(0, 'backend_changed', 'The backend changed during registration; it registers again on the next sync.');
  const out = await request<{ keyId: string; status: 'pending' | 'approved' | 'revoked'; council: string; hotAckSeconds?: number }>('POST', '/api/devices/register', {
    json: { publicJwk: k.publicJwk, label: typeof navigator === 'undefined' ? 'device' : navigator.userAgent.slice(0, 120), officerNumber: settingsRef().officerNumber },
  });
  const device = { keyId: out.keyId, status: out.status, council: out.council, hotAckSeconds: out.hotAckSeconds };
  if (out.hotAckSeconds) setAckSeconds(out.hotAckSeconds);
  // Stored only if the backend did not change while registering (the next sync registers again).
  if (DEVICE_KEY() !== key) return device;
  await putKv(key, device);
  verifiedScopes.add(sc);
  setState({ device });
  return device;
}

export async function testConnection(): Promise<{ council: string; version: string }> {
  return request('GET', '/api/health', { timeoutMs: 8000 });
}

async function blobToBase64(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function scanJson(s: ScanRecord): Promise<Record<string, unknown>> {
  const { image: _image, thumb, ...withPayment } = s;
  // A ticket photo stays on the device and in the evidence package; only its hash and time sync.
  const strip = (p: ScanRecord['payment']) => (p?.ticketPhoto ? { ...p, ticketPhoto: { sha256: p.ticketPhoto.sha256, capturedAt: p.ticketPhoto.capturedAt } } : p);
  const rest = { ...withPayment, ...(withPayment.payment ? { payment: strip(withPayment.payment) } : {}), ...(withPayment.paymentAlt ? { paymentAlt: strip(withPayment.paymentAlt) } : {}) };
  // The officer who captured it (review R06), not whoever is signed in when it is sent. A scan from
  // before 1.6.7 carries none: sent as empty in its metadata, its officer is unknown, and the server
  // keeps it so. A server from before 1.6.7 reads only the top-level officer: the sender, as before.
  return { ...rest, meta: { ...rest.meta, officerNumber: s.meta.officerNumber ?? '' }, officerNumber: s.meta.officerNumber || settingsRef().officerNumber || '', thumbJpegBase64: thumb && thumb.size < 200_000 ? await blobToBase64(thumb) : undefined };
}

/** The server the running send is for; every request it makes is bound to it (review R03). */
let pushing: string | null = null;
const send = <T>(method: string, path: string, opts: Parameters<typeof request>[2] = {}) => request<T>(method, path, { ...opts, ...(pushing !== null ? { bound: pushing } : {}) });

/**
 * Send what is queued for this server, oldest first. Infringement statements go in chain order.
 * Rows queued for another server wait for it; rows queued with none connected are claimed here.
 */
async function pushOutbox(): Promise<void> {
  const scope = destination();
  if (!scope) return;
  const items: OutboxItem[] = [];
  for (const item of await getOutbox()) {
    // A notice job is tied to its server by its own scope: its send function decides.
    if (item.dest === OUTBOX_OWN && !item.rejected) { items.push(item); continue; }
    // Not yet bound (from before 1.6.7, settings not loaded yet): left for bindLegacyQueue.
    if (item.rejected || item.dest === undefined || (item.dest && item.dest !== scope)) continue;
    if (!item.dest && !(await claimOutbox(item.key, item.queuedAt, scope))) continue;
    items.push({ ...item, dest: scope });
  }
  pushing = scope;
  try {
    await pushItems(items);
  } finally {
    pushing = null;
  }
}

async function pushItems(items: OutboxItem[]): Promise<void> {
  // WS5: lists first, so the kerbs the sightings refer to are on the backend before them.
  const mode = await listSyncMode();
  const local = await listsLocal();
  for (const it of items) {
    if (it.kind !== 'list') continue;
    try {
      if (await pushList(it, mode, local)) await removeOutbox(it.key, it.queuedAt);
    } catch (e) {
      const err = e as BackendError;
      // Lists turned local on the server since this sync began: the change stays on the handset.
      if (err.code === 'lists_local') {
        await putKv(LISTS_LOCAL_KEY(), true).catch(() => undefined);
        await removeOutbox(it.key, it.queuedAt);
        continue;
      }
      await markOutboxFailed(it.key, it.queuedAt, err.message, err.code === 'system_list' || err.code === 'not_yours' || err.status === 400);
    }
  }
  const batch: { scans: unknown[]; observations: unknown[]; hotEvents: unknown[] } = { scans: [], observations: [], hotEvents: [] };
  const batched: typeof items = [];
  for (const it of items) {
    if (it.kind === 'scan') {
      const s = await getScan(it.id);
      if (!s) {
        await markOutboxFailed(it.key, it.queuedAt, 'Missing local record. Reconcile with the server.', true);
        continue;
      }
      // Send everything can also enqueue a permit that is still awaiting review.
      if (s.recordedAtRead && !s.reviewAuto && !s.supersededAtReview && await getKv('patrolReview:' + s.id)) continue;
      batch.scans.push(await scanJson(s));
      batched.push(it);
    } else if (it.kind === 'observation') {
      const o = await getObservation(it.id);
      if (!o) {
        await markOutboxFailed(it.key, it.queuedAt, 'Missing local record. Reconcile with the server.', true);
        continue;
      }
      batch.observations.push(o);
      batched.push(it);
    } else if (it.kind === 'hotEvent') {
      const e = await getHotEvent(it.id);
      if (!e) {
        await markOutboxFailed(it.key, it.queuedAt, 'Missing local record. Reconcile with the server.', true);
        continue;
      }
      batch.hotEvents.push(e);
      batched.push(it);
    }
    if (batched.length >= 50) await flushBatch();
  }
  await flushBatch();

  async function flushBatch() {
    if (!batched.length) return;
    try {
      const response = await send<{ rejected: { kind: string; id: string; error: string }[] }>('POST', '/api/sync', { json: batch });
      const rejected = new Map(response.rejected.map((row) => [`${row.kind}:${row.id}`, row.error]));
      for (const it of batched) {
        const error = rejected.get(it.key);
        if (error) await markOutboxFailed(it.key, it.queuedAt, error, true);
        else await removeOutbox(it.key, it.queuedAt);
      }
    } catch (e) {
      for (const it of batched) await markOutboxFailed(it.key, it.queuedAt, (e as Error).message);
      throw e;
    } finally {
      batched.length = 0;
      batch.scans = [];
      batch.observations = [];
      batch.hotEvents = [];
    }
  }

  // Infringements (in chain order), then void requests and evidence, after the records they refer to.
  // A stopped signing chain holds back only later statements: evidence (hot-list photos for dispatch
  // included) and void requests still go, and the chain's error is reported afterwards.
  let chainError: unknown = null;
  try {
    await pushInfringements(items.filter((it) => it.kind === 'infringement'));
  } catch (e) {
    chainError = e;
  }
  // Evidence amendments after the issues they change, and before the photos they add.
  try {
    await pushAmendments(items.filter((it) => it.kind === 'amendment'));
  } catch (e) {
    chainError ??= e;
  }
  // Issue-wizard photos last: the photo of an affixed notice needs its service sent first.
  for (const it of [...items].sort((a, b) => Number(a.kind === 'infringementPhoto') - Number(b.kind === 'infringementPhoto'))) {
    if (it.kind !== 'voidRequest' && it.kind !== 'evidence' && it.kind !== 'infringementPhoto' && it.kind !== 'service' && it.kind !== 'restrictionReport' && it.kind !== 'flag') continue;
    try {
      const done =
        it.kind === 'voidRequest' ? await pushVoidRequest(it.id)
        : it.kind === 'service' ? await pushService(it.id)
        : it.kind === 'infringementPhoto' ? await pushInfringementPhoto(it.id)
        : it.kind === 'restrictionReport' ? await pushRestrictionReport(it.id)
        : it.kind === 'flag' ? await pushFlag(it)
        : await pushEvidence(it.id, it.queuedAt);
      if (done) await removeOutbox(it.key, it.queuedAt);
    } catch (e) {
      // A service the server refuses because the notice is voided or cancelled can never be sent:
      // keep it on the device as refused instead of retrying it on every sync. The server's state
      // makes it moot: listed, but not an error to reconcile (review R10).
      const final = it.kind === 'service' && e instanceof BackendError && e.code === 'state';
      await markOutboxFailed(it.key, it.queuedAt, (e as Error).message, final, final);
    }
  }
  if (chainError) throw chainError;
}

/**
 * WS3 4.3: a known-vehicle tag, or its removal on this device. A tag the backend already had removed
 * (in CommandMAPS, after this tag was made) is dropped here too.
 */
const TAG_PERMITS_WAIT = 'The server must be updated before PX2 tags and permit details are sent; they wait on this device.';
const FIELD_PERMITS_WAIT = 'The server must be updated before permits added at the vehicle are sent; they wait on this device.';
const VISITOR_TAGS_WAIT = 'The server must be updated before visitor permit tags are sent; they wait on this device.';
const PERMIT_DATES_WAIT = 'The server must be updated before permits with a date that is not valid are sent; they wait on this device.';
/** Whether the server keeps PX2 tags and permit details (tag-permits), and field-permit details (field-permits), per server. */
let tagPermitSupport: { scope: string; features: readonly string[]; at: number } | undefined;
async function serverTagFeatures(): Promise<readonly string[]> {
  const scope = serverScope();
  // Asked again after 5 minutes, so a server updated during the shift is noticed.
  if (tagPermitSupport?.scope === scope && Date.now() - tagPermitSupport.at < 300_000) return tagPermitSupport.features;
  const h = await request<{ features?: unknown }>('GET', '/api/health', { timeoutMs: 8000 });
  const features = Array.isArray(h.features) ? h.features.filter((f): f is string => typeof f === 'string') : [];
  tagPermitSupport = { scope, features, at: Date.now() };
  return features;
}

/** The hand-off versions a server's /api/health features say it accepts (1.0 only without any). */
export function handoffVersionsFromFeatures(features: unknown): readonly HandoffVersion[] {
  const f = Array.isArray(features) ? features : [];
  if (f.includes('handoff-1.3')) return HANDOFF_VERSIONS;
  if (f.includes('handoff-1.2')) return ['1.0', '1.1', '1.2'];
  if (f.includes('handoff-1.1')) return ['1.0', '1.1'];
  return UNDECLARED_HOST_VERSIONS as readonly HandoffVersion[];
}

/**
 * Hand-off contract versions the configured server accepts (its /api/health lists handoff-1.1),
 * per server (docs/INFRINGEMENT-CONTRACT.md). The last answer is kept in device storage so an
 * officer can still issue offline; a server never heard from, or one without the feature, takes
 * 1.0 only. Asked again after 5 minutes, so a server updated during the shift is noticed.
 */
const HANDOFF_VERSIONS_CACHE = 'platewatch.backendHandoffVersions.v1';
let handoffSupport: { scope: string; versions: readonly HandoffVersion[]; at: number } | undefined;
export async function serverHandoffVersions(): Promise<readonly HandoffVersion[]> {
  const scope = serverScope();
  if (handoffSupport?.scope === scope && Date.now() - handoffSupport.at < 300_000) return handoffSupport.versions;
  try {
    const h = await request<{ features?: unknown }>('GET', '/api/health', { timeoutMs: 8000 });
    const versions = handoffVersionsFromFeatures(h.features);
    handoffSupport = { scope, versions, at: Date.now() };
    try { localStorage.setItem(HANDOFF_VERSIONS_CACHE, JSON.stringify({ scope, versions })); } catch { /* kept in memory only */ }
    return versions;
  } catch {
    // Offline or unreachable: the server's last answer, else 1.0 only.
    try {
      const c = JSON.parse(localStorage.getItem(HANDOFF_VERSIONS_CACHE) ?? 'null') as { scope?: string; versions?: unknown } | null;
      const known = c?.scope === scope && Array.isArray(c.versions) ? c.versions.filter((v): v is HandoffVersion => (HANDOFF_VERSIONS as readonly unknown[]).includes(v)) : [];
      if (known.length) return known;
    } catch { /* fall through */ }
    return UNDECLARED_HOST_VERSIONS as readonly HandoffVersion[];
  }
}

/**
 * Whether the configured server is in test issue mode (its /api/health lists test-issues; owner
 * 15/12/2026). Asked afresh each time, so a server switched to live is noticed at once; offline, the
 * server's last answer, kept in device storage so a test issue can still be made without signal.
 */
const TEST_ISSUES_CACHE = 'platewatch.backendTestIssues.v1';
export async function serverTestMode(): Promise<boolean> {
  const scope = serverScope();
  if (!scope) return false;
  try {
    const h = await request<{ features?: unknown }>('GET', '/api/health', { timeoutMs: 5000 });
    const on = Array.isArray(h.features) && h.features.includes(TEST_ISSUES_FEATURE);
    if (scope === serverScope()) try { localStorage.setItem(TEST_ISSUES_CACHE, JSON.stringify({ scope, on })); } catch { /* not kept */ }
    return on;
  } catch {
    try {
      const c = JSON.parse(localStorage.getItem(TEST_ISSUES_CACHE) ?? 'null') as { scope?: string; on?: unknown } | null;
      return c?.scope === scope && c.on === true;
    } catch {
      return false;
    }
  }
}

async function pushFlag(item: OutboxItem): Promise<boolean> {
  const key = item.id;
  const change = await getQueuedFlag(item);
  if (!change) return false;
  const { flag: f, removal } = change;
  if (removal) {
    await send('POST', `/api/tags/${encodeURIComponent(key)}/remove`, { json: { reason: removal.reason, at: removal.at, ...(removal.tagCreatedAt !== undefined ? { tagCreatedAt: removal.tagCreatedAt } : {}) } });
    if (!(await acknowledgeFlagRemoval(item)) || !f) return false;
  }
  if (f) {
    // A server from before PX2 rejects a PX2 tag, and keeps a disability tag but drops its permit
    // details while answering success: such tags wait here until the server is updated.
    if (f.kind === 'visitor' && !(await serverTagFeatures()).includes('visitor-tags')) throw new BackendError(0, 'server_update', VISITOR_TAGS_WAIT);
    const needsPermits = f.kind === 'px2' || !!f.permit || f.source === 'manual';
    // A permit added at the vehicle: an older server keeps the tag but drops its details, so it waits.
    const field = isFieldPermit(f);
    if (needsPermits) {
      const features = await serverTagFeatures();
      if (!features.includes('tag-permits')) throw new BackendError(0, 'server_update', TAG_PERMITS_WAIT);
      // Review R04: an older server drops the invalid-date mark and keeps the tag as undated (which applies).
      if (f.permit?.invalidDate && !features.includes('permit-dates')) throw new BackendError(0, 'server_update', PERMIT_DATES_WAIT);
      if (field && !features.includes('field-permits')) throw new BackendError(0, 'server_update', FIELD_PERMITS_WAIT);
    }
    const res = await send<{ removed?: boolean; permits?: boolean; fieldPermits?: boolean; kept?: RemoteTag }>('PUT', `/api/tags/${encodeURIComponent(key)}`, { json: { plate: f.plate, kind: f.kind, createdAt: f.createdAt, sourceScanId: f.sourceScanId, confirmedDay: f.confirmedDay, ...(f.where ? { where: f.where } : {}), ...(f.permit ? { permit: f.permit } : {}), ...(f.source ? { source: f.source } : {}) } });
    if ((needsPermits && !res.permits) || (field && !res.fieldPermits)) {
      tagPermitSupport = undefined;
      throw new BackendError(0, 'server_update', field ? FIELD_PERMITS_WAIT : TAG_PERMITS_WAIT);
    }
    if (res.removed) await dropFlagIf(key, (cur) => !!cur && cur.createdAt <= f.createdAt);
    // The plate has a tag of another kind this handset had not heard of: that one stays.
    else if (res.kept && await dropFlagIf(key, (cur) => cur?.kind === 'visitor' && cur.createdAt <= f.createdAt)) await applyRemoteFlag(remoteFlag(res.kept));
    return true;
  }
  return true;
}

/* ─────────────────────────── WS5: lists and tags shared through the backend ─────────────────────────── */

/** The backend's list mode, as last reported (development until it says otherwise). */
export async function listSyncMode(): Promise<ListSyncMode> {
  return (await getKv<ListSyncMode>(LIST_MODE_KEY())) === 'enforcementmaps' ? 'enforcementmaps' : 'development';
}

const LIST_MODE_CACHE = 'platewatch.backendListMode.v1';

/**
 * Apply the backend's list mode to the handset's list permissions. Also kept in device storage so
 * it holds from the first screen after a restart. True when the mode in force changed.
 */
function applyListMode(mode: ListSyncMode | undefined): boolean {
  const before = policyContext().mode;
  setBackendListMode(mode);
  try {
    if (mode) localStorage.setItem(LIST_MODE_CACHE, JSON.stringify({ scope: serverScope(), mode }));
    else localStorage.removeItem(LIST_MODE_CACHE);
  } catch { /* storage unavailable: the mode is applied again at the next sync */ }
  return policyContext().mode !== before;
}

function cachedListMode(): ListSyncMode | undefined {
  try {
    const c = JSON.parse(localStorage.getItem(LIST_MODE_CACHE) ?? 'null') as { scope?: string; mode?: ListSyncMode } | null;
    return c?.scope === serverScope() && (c.mode === 'enforcementmaps' || c.mode === 'development') ? c.mode : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the server publishes lists from the console only (decision 3c, handset sign-in on). Then
 * no list goes up: one the officer makes stays on this handset.
 */
export async function listsLocal(): Promise<boolean> {
  return (await getKv<boolean>(LISTS_LOCAL_KEY())) === true;
}

/**
 * In EnforcementMAPS only the officer's own lists go up; system lists come from CommandMAPS. With
 * lists kept local (decision 3c) none go up.
 */
export const listGoesUp = (l: PlateList, mode: ListSyncMode, local = false): boolean =>
  !local && (mode === 'development' || l.source?.origin !== 'system');

type WireList = { id: string; deleted: boolean; updatedAt: number; list?: PlateList };

const LIST_DELETES_WAITING_KEY = serverKey('backendListDeletesWaiting');

/** Lists that arrived or changed in one sync, for the message behind the bell (owner 31/12/2026). */
export interface ListsArrived { lists: { id: string; name: string }[]; /** This server's first sync: every list it has. */ first: boolean }
let listsArrived: (a: ListsArrived) => void = () => undefined;
export function onListsArrived(fn: (a: ListsArrived) => void): void { listsArrived = fn; }
const arrived = new Map<string, string>();
let firstPull = false;
function announceLists(): void {
  const lists = [...arrived].map(([id, name]) => ({ id, name }));
  const first = firstPull;
  arrived.clear();
  firstPull = false;
  if (lists.length) listsArrived({ lists, first });
}

/**
 * Apply a list (or its deletion) from the backend. True when this device changed. A deletion that
 * must wait for this device's sightings on the list to be sent is kept and tried after each send.
 */
async function applyWireList(w: WireList): Promise<boolean> {
  const key = LIST_DELETES_WAITING_KEY();
  const waiting = (await getKv<Record<string, number>>(key)) ?? {};
  if (!w.deleted && w.list) {
    // Restored after a deletion (a later edit elsewhere): the deletion no longer applies.
    if ((waiting[w.id] ?? Infinity) <= w.updatedAt) {
      delete waiting[w.id];
      await putKv(key, waiting);
    }
    // This handset's own edit comes back from the server unchanged: that is not news.
    const held = await getList(w.id);
    const applied = await applyRemoteList(w.list);
    if (applied && held?.updatedAt !== w.list.updatedAt) arrived.set(w.id, w.list.name);
    return applied;
  }
  arrived.delete(w.id);
  const outcome = await applyRemoteListDeletion(w.id, w.updatedAt);
  if (outcome === 'waiting') waiting[w.id] = w.updatedAt;
  else delete waiting[w.id];
  await putKv(key, waiting);
  return outcome === 'applied';
}

async function retryWaitingDeletions(): Promise<boolean> {
  const waiting = (await getKv<Record<string, number>>(LIST_DELETES_WAITING_KEY())) ?? {};
  let changed = false;
  for (const [id, at] of Object.entries(waiting)) if (await applyWireList({ id, deleted: true, updatedAt: at })) changed = true;
  return changed;
}

/** Send one list change. True when the row is done (sent, superseded, or nothing to send). */
async function pushList(item: OutboxItem, mode: ListSyncMode, local: boolean): Promise<boolean> {
  const change = await getQueuedList(item);
  if (!change) return false;
  const { list, deletedAt } = change;
  if (local) return true;
  if (list && !listGoesUp(list, mode)) return true;
  if (!list && deletedAt === undefined) return true;
  const res = await send<{ status: 'applied' | 'stale'; current?: WireList }>('PUT', `/api/lists/${encodeURIComponent(item.id)}`, {
    json: list ? { list } : { deleted: { at: deletedAt } },
    timeoutMs: 60_000,
  });
  // Changed on another handset or in CommandMAPS after this edit: the newer version is kept everywhere.
  if (res.status === 'stale' && res.current) {
    await removeOutbox(item.key, item.queuedAt);
    if (await applyWireList(res.current)) bumpRemote();
    return false;
  }
  return true;
}

let remoteChanges = 0;
const bumpRemote = () => setState({ remoteChanges: ++remoteChanges });

/** Lists changed on other handsets or in CommandMAPS since the last pull. */
async function pullLists(): Promise<void> {
  const key = LIST_CURSOR_KEY();
  let after = (await getKv<number>(key)) ?? 0;
  if (!after) firstPull = true;
  let changed = false;
  for (let page = 0; page < 100; page++) {
    const res = await request<{ lists: WireList[]; cursor: number; more: boolean; mode?: ListSyncMode }>('GET', `/api/lists?after=${after}`, { timeoutMs: 60_000 });
    if (LIST_CURSOR_KEY() !== key) return;
    for (const w of res.lists) if (await applyWireList(w)) changed = true;
    if (res.cursor > after) {
      after = res.cursor;
      await putKv(key, after);
    }
    if (!res.more) break;
  }
  if (changed) bumpRemote();
}

/** Other councils' hot lists (owner 26/12/2026). The server sends them only when they have changed. */
async function pullSharedHotLists(): Promise<void> {
  const scope = serverScope();
  const held = await getKv<SharedHotStore>(SHARED_HOT_LISTS);
  const res = await request<{ rev: string; groups?: SharedHotGroup[] }>('GET', `/api/hot-lists/shared?rev=${held?.scope === scope ? held.rev : ''}`, { timeoutMs: 60_000 });
  if (serverScope() !== scope || !res.groups) return;
  await putKv(SHARED_HOT_LISTS, { scope, rev: res.rev, lists: toSharedHotLists(res.groups) } satisfies SharedHotStore);
  bumpRemote();
}

type RemoteTag = Omit<PlateFlag, 'permit' | 'source'> & { permit?: unknown; source?: string };
const remoteFlag = (t: RemoteTag): PlateFlag => ({ key: t.key, plate: t.plate, kind: t.kind, createdAt: t.createdAt, sourceScanId: t.sourceScanId ?? '', confirmedDay: t.confirmedDay ?? '', ...(t.where ? { where: t.where } : {}), ...flagPermit(t.permit), ...(t.source === 'manual' ? { source: 'manual' as const } : {}) });

/** Tags made or re-confirmed on other handsets since the last pull (removals: `pullTagRemovals`). */
async function pullTags(): Promise<void> {
  const key = TAG_CHANGE_KEY();
  let after = (await getKv<number>(key)) ?? 0;
  let changed = false;
  for (let page = 0; page < 100; page++) {
    const res = await request<{ tags: (RemoteTag & { removedAt: number | null })[]; cursor: number; more: boolean }>('GET', `/api/tags?after=${after}&kinds=px2,visitor`);
    if (TAG_CHANGE_KEY() !== key) return;
    for (const { removedAt, ...t } of res.tags) {
      if (removedAt) continue;
      if (await applyRemoteFlag(remoteFlag(t))) changed = true;
    }
    if (res.cursor > after) {
      after = res.cursor;
      await putKv(key, after);
    }
    if (!res.more) break;
  }
  if (changed) bumpRemote();
}

/** First sync with a backend: this device's lists go up once (then every change is queued as made). */
async function seedLists(mode: ListSyncMode, local: boolean): Promise<void> {
  const key = LISTS_SEEDED_KEY();
  if (await getKv<boolean>(key)) return;
  // Kept local: nothing goes up, and the seed is left for a server that takes lists again.
  if (local) return;
  await enqueueLists((l) => listGoesUp(l, mode));
  await putKv(key, true);
}

/** WS3 4.3: tags removed elsewhere (CommandMAPS, another handset) since the last pull. */
async function pullTagRemovals(): Promise<void> {
  const legacyKey = TAG_CURSOR_KEY();
  const receiptKey = TAG_RECEIPT_KEY();
  const [since = 0, after = 0] = await Promise.all([getKv<number>(legacyKey), getKv<number>(receiptKey)]);
  const res = await request<{ removals: { key: string; removedAt: number }[]; cursor?: number; receiptCursor?: number }>(
    'GET', `/api/tags/removals?after=${after}&since=${since}`,
  );
  for (const r of res.removals) await dropFlagIf(r.key, (f) => removalApplies(f, r.removedAt));
  if (res.receiptCursor !== undefined && res.receiptCursor > after) await putKv(receiptKey, res.receiptCursor);
  else if (res.cursor !== undefined && res.cursor > since) await putKv(legacyKey, res.cursor);
}

/** WS3 3.2: a missing-restrictions report with its sign photo. Gone from the device = nothing to send. */
async function pushRestrictionReport(id: string): Promise<boolean> {
  const r = await getRestrictionReport(id);
  if (!r) return true;
  await send('PUT', `/api/restriction-reports/${encodeURIComponent(id)}`, { json: await reportJson(r), timeoutMs: 60_000 });
  return true;
}

interface ChainStep {
  item: OutboxItem;
  b: StoredBundle;
  closing: boolean;
  hash: string;
  prev: string;
}

/**
 * The queued statements in the order they were signed. The outbox holds one row per number, but the
 * chain interleaves numbers (a recovery cancel for A can be signed while B is open: A alloc → B
 * alloc → A cancel → B issue), so the order is rebuilt from the statements' prevHash links.
 */
export function chainOrder(steps: ChainStep[]): ChainStep[] {
  const byPrev = new Map(steps.map((st) => [st.prev, st]));
  const hashes = new Set(steps.map((st) => st.hash));
  const out: ChainStep[] = [];
  const seen = new Set<string>();
  for (const start of steps.filter((st) => !hashes.has(st.prev))) {
    for (let st: ChainStep | undefined = start; st && !seen.has(st.hash); st = byPrev.get(st.hash)) {
      seen.add(st.hash);
      out.push(st);
    }
  }
  return [...out, ...steps.filter((st) => !seen.has(st.hash))];
}

/**
 * Send the queued infringement statements one at a time in chain order. An allocation goes with its
 * closing when that is the next statement, otherwise on its own (the server accepts a re-send).
 */
async function pushInfringements(items: OutboxItem[]): Promise<void> {
  if (!items.length) return;
  const key = (await deviceKey()).keyId;
  const steps: ChainStep[] = [];
  for (const item of items) {
    const b = await getBundle(item.id);
    if (!b) {
      await removeOutbox(item.key, item.queuedAt);
      continue;
    }
    // Signed for another backend (Settings were switched): it stays queued for that backend.
    if (b.keyId !== key) continue;
    steps.push({ item, b, closing: false, hash: b.allocation.hash, prev: String(b.allocation.statement.prevHash) });
    if (b.closing) steps.push({ item, b, closing: true, hash: b.closing.hash, prev: String(b.closing.statement.prevHash) });
  }
  const ordered = chainOrder(steps);
  for (const [i, st] of ordered.entries()) {
    if (!st.closing && ordered[i + 1]?.closing && ordered[i + 1]?.b.number === st.b.number) continue; // sent with its closing
    try {
      await pushStatement(st.b, st.closing);
    } catch (e) {
      const err = e as BackendError;
      await markOutboxFailed(st.item.key, st.item.queuedAt, err.message);
      // A statement the server refuses outright (signature, chain, key) is not in its chain, so every
      // later statement chained onto it would be refused too: keep it queued and stop here, visibly,
      // instead of dropping it and the numbers after it (a supervisor must re-key the device).
      if (err instanceof BackendError && !err.retryable) {
        await markInfringementRejected(st.b.number, err.message);
        throw new BackendError(err.status, err.code, `Infringement sync stopped at ${st.b.number}: ${err.message} Later numbers are kept on the handset.`);
      }
      throw e; // never send a later statement past a failed one
    }
    if (st.closing) await removeOutbox(st.item.key, st.item.queuedAt);
    // A number left open when the app closed mid-wizard is consumed with a signed cancel: signed now,
    // so it chains after everything allocated since, and sent in that order on the next sync.
    // Not while its wizard is open in this page or in another tab (ifAbandoned checks the lock).
    else if (!st.b.closing && Date.now() - st.b.createdAt > 60_000) await ifAbandoned(st.b.number, () => closeNumber(st.b.number, null));
  }
}

/**
 * Signed issues the sighting does not show yet: the app closed (or a write failed) after the issue
 * statement was signed and queued but before the scan and timing were updated. The number will be
 * issued at the server whatever happens, so the handset records it too, closing the timing, before
 * anything else can be issued for that sighting. A later infringement on the scan is left alone.
 */
export async function reconcileIssued(): Promise<number> {
  return serialPayment(async () => {
    let fixed = 0;
    for (const bundle of await getKvsByPrefix<StoredBundle>('inBundle:')) if (await storeSignedIssue(bundle)) fixed++;
    return fixed;
  });
}

async function storeSignedIssue(b: StoredBundle, repairEvidence = true): Promise<boolean> {
  const r = b.record;
  if (!r || (b.closing?.statement as { type?: string } | undefined)?.type !== 'issue') return false;
  const scan = await getScan(b.scanId);
  if (!scan) return false;
  const cur = scan.infringement;
  if (cur?.number === b.number || scan.infringementHistory?.some((x) => x.number === b.number)) return false;
  // A later infringement on the scan stands; an earlier cancelled attempt (the wizard was cancelled,
  // then started again) or the infringement this one reissued is replaced and kept in the history.
  if (cur && cur.number !== r.reissueOf && cur.status !== 'cancelled') return false;
  const handoff = r.handoff as InfringementHandoff;
  const obs = scan.observationId ? await getObservation(scan.observationId) : undefined;
  const result: InfringementResult = { status: 'issued', number: b.number, offenceCode: r.offenceCode, ...recordTimes(r), issuedAt: Date.parse(r.issuedAt), sync: 'pending' };
  const out = applyInfringementResult({ scan, observation: obs ?? ({} as never), handoff, result });
  const reissued = !!cur && cur.number === r.reissueOf;
  const next: ScanRecord = !cur
    ? out.scan
    : {
        ...out.scan,
        infringement: reissued ? { ...out.scan.infringement!, reissueOf: r.reissueOf } : out.scan.infringement!,
        infringementHistory: [...(scan.infringementHistory ?? []), reissued ? { ...cur, status: 'voided' } : cur],
      };
  await saveScan(next, obs ? out.observation : undefined);
  // Issues signed before evidence was queued with them: make sure their photos still go up.
  if (repairEvidence) {
    for (const e of (handoff.evidence as { scanId?: string }[] | undefined) ?? []) {
      if (e.scanId) await enqueue('evidence', evidenceJob(b.scope ?? serverScope(), e.scanId));
    }
  }
  return true;
}

/** Send one statement: the allocation alone, or the allocation with its closing (and record). */
async function pushStatement(b: StoredBundle, withClosing: boolean): Promise<void> {
  const out = await send<{ status: string; rejection?: { code: string; message: string } }>('POST', '/api/infringements/statements', {
    json: { keyId: b.keyId, scanId: b.scanId, allocation: b.allocation, ...(withClosing ? { closing: b.closing, record: b.record } : {}) },
  });
  // Refused on a business rule (e.g. reissued offline after the original was paid): the server kept
  // the statements in this key's chain, so later numbers still follow; this one is not valid.
  if (out?.status === 'rejected') await markInfringementRejected(b.number, out.rejection?.message ?? 'Refused by the backend.');
  else if (withClosing) await updateScanInfringement(b.scanId, b.number, (r) => ({ ...r, sync: 'synced' }));
}

const AMENDMENTS_WAIT = 'The server must be updated before changes to issued evidence are sent; they wait on this device.';

/**
 * Evidence amendments (owner 15/12/2026; src/lib/evidenceAmend.ts), per number in the order they were
 * signed: each chains onto the one before, so a number stops at its first failure and the rest wait.
 * One refused on a business rule is kept in the server's chain and marked refused here.
 */
async function pushAmendments(items: OutboxItem[]): Promise<void> {
  if (!items.length) return;
  if (!(await serverTagFeatures()).includes('evidence-amendments')) {
    for (const it of items) await markOutboxFailed(it.key, it.queuedAt, AMENDMENTS_WAIT);
    return;
  }
  const byNumber = new Map<string, OutboxItem[]>();
  for (const it of items) {
    const number = it.id.slice(0, it.id.indexOf('|'));
    byNumber.set(number, [...(byNumber.get(number) ?? []), it]);
  }
  let failure: unknown = null;
  for (const [number, queued] of byNumber) {
    const list = await getAmendments(number);
    for (const stored of list) {
      const it = queued.find((q) => q.id === amendmentJob(number, stored.amendment.id));
      if (!it) continue;
      // Signed for another backend (Codex review, PR 79): left queued for that backend, as the photo uploads are.
      // The rest of this number's chain is that backend's too.
      if ((stored.scope ?? '') !== serverScope()) break;
      try {
        const out = await send<{ status: 'accepted' | 'refused'; refusal?: string }>('POST', `/api/infringements/${encodeURIComponent(number)}/amendments`, { json: { amendment: stored.amendment, signed: stored.signed } });
        await setAmendmentResult(number, stored.amendment.id, out.status === 'refused' ? out.refusal ?? 'Refused by the backend.' : null);
        await removeOutbox(it.key, it.queuedAt);
      } catch (e) {
        await markOutboxFailed(it.key, it.queuedAt, (e as Error).message);
        failure ??= e;
        break; // later amendments on this number chain onto this one
      }
    }
  }
  if (failure) throw failure;
}

/** False (kept queued) while the notice was signed for another backend: the void goes to the server that holds it. */
async function pushVoidRequest(number: string): Promise<boolean> {
  const b = await getBundle(number);
  if (b && b.keyId !== (await deviceKey()).keyId) return false;
  const scan = b ? await getScan(b.scanId) : undefined;
  const v = scan?.infringement?.number === number ? scan.infringement.voidRequest : undefined;
  if (!v) return true;
  await send('POST', `/api/infringements/${encodeURIComponent(number)}/void-request`, { json: { reason: v.reason, note: v.note, requestedAt: v.requestedAt, officerNumber: settingsRef().officerNumber } });
  return true;
}

/**
 * Upload a photo the officer added in the issue wizard, after its infringement. Kept queued while the
 * job is for another backend or the issue has not been accepted yet; dropped when the photo or its
 * record is no longer on this device.
 */
async function pushInfringementPhoto(jobId: string): Promise<boolean> {
  const [forScope, number, photoId] = (() => {
    const j = jobId.lastIndexOf('|');
    const i = jobId.lastIndexOf('|', j - 1);
    return [jobId.slice(0, i), jobId.slice(i + 1, j), jobId.slice(j + 1)];
  })();
  if (forScope !== serverScope()) return false;
  const b = await getBundle(number);
  const service = await getService(number);
  const affix = service?.affixPhoto?.id === photoId ? service.affixPhoto : undefined;
  // A photo added after the issue: its amendment goes first, and a refused one is never uploaded.
  const added = (await getAmendments(number)).find((a) => a.amendment.kind === 'photo_added' && a.amendment.photo.id === photoId);
  const photo = b?.record?.photos?.find((p) => p.id === photoId) ?? affix ?? (added?.amendment.kind === 'photo_added' ? added.amendment.photo : undefined);
  if (!b || !photo) return true;
  if (added && added.sync?.state !== 'accepted') return added.sync?.state === 'refused';
  // The photo of an affixed notice is listed by the service, which goes first.
  const outbox = await getOutbox();
  if (affix && outbox.some((it) => it.kind === 'service' && it.id.endsWith(`|${number}`))) return false;
  // The signed issue goes first: its job is queued with this one, before the scan shows it.
  if (outbox.some((it) => it.kind === 'infringement' && it.id === number)) return false;
  const scan = await getScan(b.scanId);
  const inf = scan?.infringement?.number === number ? scan.infringement : scan?.infringementHistory?.find((r) => r.number === number);
  if (inf?.sync === 'pending') return false;
  const blob = await evidencePhotoBlob(photoId);
  if (!blob) return true;
  await send('PUT', `/api/infringements/${encodeURIComponent(number)}/photos/${encodeURIComponent(photoId)}`, { body: blob, headers: { 'Content-Type': photo.mime, 'X-Content-SHA256': photo.sha256 }, timeoutMs: 90_000 });
  return true;
}

/* ───────────── Service of the notice (owner 09/12/2026) ───────────── */

export type ServiceFn = (args: { record: IssuedRecord; council: string; allowStreet: boolean; resume?: boolean }) => Promise<ServiceEvent | null>;
let serviceFlow: ServiceFn | null = null;
export function setServiceFlow(fn: ServiceFn): void {
  serviceFlow = fn;
}

const SERVICE_KEY = (number: string) => `service:${number}`;

export function getService(number: string): Promise<ServiceEvent | undefined> {
  return getKv<ServiceEvent>(SERVICE_KEY(number));
}

/** Keep the service on the device and queue it (and the photo of an affixed notice) for the backend. */
export async function recordService(e: ServiceEvent): Promise<void> {
  // The event and its uploads in one transaction: never served on the device but not on its way (Codex review, PR 27).
  await putKvsAndQueue([[SERVICE_KEY(e.number), e]], [
    ...(e.affixPhoto ? [{ kind: 'infringementPhoto' as const, id: infringementPhotoJob(serverScope(), e.number, e.affixPhoto.id) }] : []),
    { kind: 'service' as const, id: `${serverScope()}|${e.number}` },
  ]);
  void logAudit('infringement_served', { number: e.number, method: e.method, plannedMethod: e.plannedMethod, prints: e.prints, affixPhoto: !!e.affixPhoto });
  requestSync(100);
}

/**
 * Serve an issued infringement: right after the issue, or resumed from the record. Post needs nothing
 * on the street and is queued at once; hand and affix open the service sheet (print, photo). Null
 * while service is still to do (the officer chose "later").
 */
/** Whether a notice may still be served: not voided or cancelled, and not refused by the server. */
export function canServe(i: Pick<InfringementRecord, 'status' | 'sync'>): boolean {
  return i.status !== 'voided' && i.status !== 'cancelled' && i.sync !== 'rejected';
}

export async function serveInfringement(number: string, resume = false): Promise<ServiceEvent | null> {
  const done = await getService(number);
  if (done) return done;
  const b = await getBundle(number);
  const record = b?.record;
  if (!record?.service) return null;
  // A voided, cancelled or refused notice is not served (Codex review, PR 27).
  const scan = await getScan(b!.scanId);
  const inf = scan?.infringement?.number === number ? scan.infringement : scan?.infringementHistory?.find((r) => r.number === number);
  if (inf && !canServe(inf)) throw new Error(inf.sync === 'rejected' ? 'The server refused this notice: it cannot be served.' : `This notice is ${inf.status}: it cannot be served.`);
  const scope = serverScope();
  // Printed with this backend's council and queued for it: only the backend that holds the issue (Codex review, PR 27).
  if (b!.keyId !== (await deviceKey()).keyId || scope !== serverScope()) throw new Error(OTHER_BACKEND_SERVE);
  if (record.service.method === 'post') {
    const e: ServiceEvent = { number, method: 'post', servedAt: toLocalIso(Date.now()), prints: 0 };
    await recordService(e);
    return e;
  }
  if (!serviceFlow) return null;
  // A test notice is marked as not valid, so it may be printed on the street (owner 15/12/2026).
  const test = record.test === true;
  const e = await serviceFlow({ record, council: await council(), allowStreet: testIssueAllowed(scope, test), resume });
  if (e) {
    if (scope !== serverScope() || e.number !== number) throw new Error(OTHER_BACKEND_SERVE);
    checkService(scope, e.method, e.prints, test);
    await recordService(e);
  }
  return e;
}

async function pushService(jobId: string): Promise<boolean> {
  const i = jobId.lastIndexOf('|');
  if (jobId.slice(0, i) !== serverScope()) return false;
  const number = jobId.slice(i + 1);
  const e = await getService(number);
  if (!e) return true;
  // The issue goes first; a refused issue has nothing to serve.
  const b = await getBundle(number);
  const scan = b ? await getScan(b.scanId) : undefined;
  const inf = scan?.infringement?.number === number ? scan.infringement : scan?.infringementHistory?.find((r) => r.number === number);
  if (inf?.sync === 'pending') return false;
  const out = await send<{ status?: string; duplicate?: boolean } | undefined>('POST', `/api/infringements/${encodeURIComponent(number)}/service`, { json: e });
  // The server's acknowledgement is kept apart from the service itself (P0.3). A re-send after a lost
  // reply is acknowledged as a duplicate: the server holds the first and only one.
  await putKv(SERVICE_ACK_KEY(number), { at: toLocalIso(Date.now()), ...(out?.duplicate ? { duplicate: true } : {}) });
  return true;
}

const SERVICE_ACK_KEY = (number: string) => `serviceAck:${number}`;

/** When the server acknowledged this notice's service, if it has. */
export function getServiceAck(number: string): Promise<{ at: string; duplicate?: boolean } | undefined> {
  return getKv(SERVICE_ACK_KEY(number));
}

/**
 * What is still to do on each of these notices (P0.3), from the facts kept apart: the issue and its
 * sync, the print log, the service and whether it is still queued. Read fresh from storage, so jobs
 * left pending when the app closed are listed again after a restart.
 */
export async function noticeJobs(entries: readonly { number: string; state: string; sync: InfringementRecord['sync'] }[]): Promise<Map<string, NoticeTodo[]>> {
  const queued = new Set((await getOutbox()).filter((it) => it.kind === 'service').map((it) => it.id.slice(it.id.lastIndexOf('|') + 1)));
  const out = new Map<string, NoticeTodo[]>();
  for (const e of entries) {
    const b = await getBundle(e.number);
    const record = b?.record;
    if (!record) continue;
    const service = await getService(e.number);
    const todos = noticeTodos({
      issue: { status: e.state === 'paid' ? 'issued' : (e.state as InfringementRecord['status']), sync: e.sync },
      ...(record.service ? { plannedService: record.service.method } : {}),
      prints: await printStatus(record),
      ...(service ? { service: { method: service.method, servedAt: service.servedAt } } : {}),
      serviceQueued: queued.has(e.number),
    });
    if (todos.length) out.set(e.number, todos);
  }
  return out;
}

/** How long an evidence job waits for its scan to be saved (the hit is reported before the photo). */
const EVIDENCE_WAIT_MS = 60 * 60_000;

/** Queue a scan's photo for the backend configured now. */
export function queueEvidence(scanId: string): Promise<void> {
  return enqueue('evidence', evidenceJob(serverScope(), scanId));
}

/**
 * Upload a scan's photo. False (kept queued) while the job is for another backend than the one
 * configured, or while the scan is not saved yet (up to an hour).
 */
async function pushEvidence(jobId: string, queuedAt: number): Promise<boolean> {
  const { scope: forScope, scanId } = parseEvidenceJob(jobId);
  if (forScope !== undefined && forScope !== serverScope()) return false;
  const s = await getScan(scanId);
  if (!s) return Date.now() - queuedAt > EVIDENCE_WAIT_MS;
  if (!s.image.size) return true;
  await send('PUT', `/api/evidence/${encodeURIComponent(scanId)}`, { body: s.image, headers: { 'Content-Type': s.image.type || 'image/jpeg', 'X-Content-SHA256': s.sha256 }, timeoutMs: 60_000 });
  return true;
}

async function updateScanInfringement(scanId: string, number: string, fn: (r: InfringementRecord) => InfringementRecord): Promise<void> {
  const s = await getScan(scanId);
  if (!s) return;
  if (s.infringement?.number === number) return saveScan({ ...s, infringement: fn(s.infringement) });
  const i = s.infringementHistory?.findIndex((r) => r.number === number) ?? -1;
  if (i >= 0) {
    const history = [...s.infringementHistory!];
    history[i] = fn(history[i]!);
    await saveScan({ ...s, infringementHistory: history });
  }
}

async function markInfringementRejected(number: string, message: string): Promise<void> {
  const b = await getBundle(number);
  if (b) await updateScanInfringement(b.scanId, number, (r) => ({ ...r, sync: 'rejected', syncError: message }));
}

/** Apply the server's changes since our cursor. */
async function pullUpdates(): Promise<void> {
  const key = CURSOR_KEY();
  const since = (await getKv<number>(key)) ?? 0;
  const u = await request<{
    cursor: number;
    infringements: { number: string; scanId: string; status: InfringementRecord['status'] | 'paid' | 'allocated' | 'rejected'; voidRequest: InfringementRecord['voidRequest'] & { decision?: 'approved' | 'rejected'; decidedBy?: string; decidedAt?: number }; paidAt: number | null; rejection?: { message?: string } }[];
  }>('GET', `/api/updates?since=${since}`);
  // The backend changed while this was in flight: these updates and this cursor are not for it.
  if (CURSOR_KEY() !== key) return;
  for (const x of u.infringements) {
    if (x.status === 'allocated') continue;
    if (x.status === 'rejected') {
      await markInfringementRejected(x.number, x.rejection?.message ?? 'Refused by the backend.');
      continue;
    }
    const status = x.status === 'paid' ? 'issued' : x.status;
    await updateScanInfringement(x.scanId, x.number, (r) => ({
      ...r,
      status,
      sync: 'synced',
      ...(x.paidAt ? { paidAt: x.paidAt } : {}),
      ...(x.voidRequest && r.voidRequest
        ? { voidRequest: { ...r.voidRequest, ...(x.voidRequest.decision ? { decision: x.voidRequest.decision, decidedBy: x.voidRequest.decidedBy, decidedAt: x.voidRequest.decidedAt } : {}) } }
        : {}),
    }));
  }
  await putKv(key, u.cursor);
}

let running: Promise<void> | null = null;
/** One sync after the running one, shared by every call made while it runs. */
let followUp: Promise<void> | null = null;

/**
 * Send the outbox and pull updates. Concurrent calls coalesce. A call made while a sync runs waits for
 * the next one: the running sync read the outbox before the caller's change, so it may not send it.
 */
export function syncNow(): Promise<void> {
  if (!isConfigured()) {
    if (applyListMode(undefined)) bumpRemote();
    return Promise.resolve();
  }
  if (syncHeld) return Promise.resolve();
  if (running) {
    followUp ??= running.then(() => {
      followUp = null;
      return syncNow();
    });
    return followUp;
  }
  running = (async () => {
    setState({ syncing: true });
    try {
      await legacyBound;
      const area = await restoreDeviceArea();
      await reconcileIssued();
      const sc = serverScope();
      const dev = (await getKv<BackendState['device']>(DEVICE_KEY())) ?? undefined;
      // Registered with this server: it binds queued records, even if the start-up read failed.
      if (dev && serverScope() === sc) verifiedScopes.add(sc);
      const known = dev && dev.status === 'approved' && dev.keyId === (await deviceKey(sc)).keyId ? dev : await registerDevice();
      // Continue the officer's daily I-N sequence from what the backend already accepted (another handset).
      const officer = settingsRef().officerNumber?.trim();
      const asked = serverScope();
      const me = await refreshDeviceProfile(area);
      if (officer && me?.pools?.length) await raisePoolFloors(officer, me.pools, asked);
      // WS5: the backend's list mode, then (first time with this backend) this device's lists go up.
      if (me && serverScope() === asked) {
        await putKv(LIST_MODE_KEY(), me.listMode === 'enforcementmaps' ? 'enforcementmaps' : 'development');
        await putKv(LISTS_LOCAL_KEY(), me.listsLocal === true);
      }
      if (applyListMode(await listSyncMode())) bumpRemote();
      // Revoked, or registered afresh on the server, since it was last asked.
      if (me?.status && me.status !== known.status && serverScope() === asked) {
        const device = { ...known, status: me.status };
        await putKv(DEVICE_KEY(), device);
        setState({ device });
      }
      // The server takes and gives nothing until this handset is approved: everything waits here.
      if ((me?.status ?? known.status) !== 'approved') return void setState({ lastError: undefined });
      await seedLists(await listSyncMode(), await listsLocal());
      // Updates (void decisions, payments) are pulled even when sending failed, then the error shows.
      let pushError: unknown = null;
      try {
        await pushOutbox();
      } catch (e) {
        pushError = e;
      }
      await pullUpdates();
      await pullTagRemovals();
      // A backend from before WS5 has neither endpoint: nothing to pull from it.
      const notThere = (e: unknown) => { if ((e as BackendError).status !== 404) throw e; };
      await pullTags().catch(notThere);
      await pullLists().catch(notThere);
      await pullSharedHotLists().catch(notThere);
      if (await retryWaitingDeletions()) bumpRemote();
      if (pushError) throw pushError;
      // The server was reached and the run finished: that is contact. Delivery is complete only when
      // nothing is left for this server; refused rows are never retried, so they keep the error up
      // (review R10) until reconciled. A run that straddled a change of server records neither.
      if (destination() !== asked) return;
      const lastSyncAt = Date.now();
      await putKv(LAST_KEY(), lastSyncAt);
      setState({ lastSyncAt });
      const left = await outboxSummary(shownScope());
      const missing = left.refused.filter((it) => it.error.startsWith('Missing local record'));
      if (missing.length) throw new Error(`${missing.length} queued records are missing. Reconcile with the server.`);
      const blocking = left.refused.filter((it) => !it.superseded);
      if (blocking.length) throw new Error(`${blocking.length}${REFUSED_ERROR}`);
      if (!left.waiting) {
        await putKv(DELIVERED_KEY(), lastSyncAt);
        setState({ lastDeliveredAt: lastSyncAt });
      }
      setState({ lastError: undefined });
    } catch (e) {
      // The server no longer knows this handset: the next sync registers it again.
      if (e instanceof BackendError && e.code === 'unknown_device') await putKv(DEVICE_KEY(), null).catch(() => undefined);
      setState({ lastError: (e as Error).message });
    } finally {
      announceLists();
      await refreshQueueState();
      setState({ syncing: false });
      running = null;
    }
  })();
  return running;
}

let debounce: ReturnType<typeof setTimeout> | undefined;
/** Ask for a sync soon (after a save). */
export function requestSync(delayMs = 1500): void {
  if (!isConfigured()) return;
  clearTimeout(debounce);
  debounce = setTimeout(() => void syncNow(), delayMs);
}

/* ─────────────────────────── Development host ─────────────────────────── */

export type WizardOutcome = { action: 'issue'; values: WizardValues } | { action: 'cancel' };
export type WizardFn = (args: { handoff: InfringementHandoff; number: string; initial?: Partial<WizardValues>; reissueOf?: string; councilWarning?: CouncilWarning | null }) => Promise<WizardOutcome>;

let wizard: WizardFn | null = null;
/** The UI registers the four-step wizard (src/ui/infringementWizard.ts). */
export function setInfringementWizard(fn: WizardFn): void {
  wizard = fn;
}

let installed = false;

/** The council this handset is registered to, as last loaded (`council()` reads the store). */
export const homeCouncil = (): string => backendState().device?.council ?? 'com';

/** Council the device's numbers are for (from the backend registration). */
export async function council(): Promise<string> {
  return (await getKv<{ council?: string }>(DEVICE_KEY()))?.council ?? 'com';
}

async function wizardPaymentIsCurrent(handoff: InfringementHandoff, scanId: string, offenceCode: string): Promise<boolean> {
  if (handoff.offence.suggestedCode !== '702' && offenceCode !== '702') return true;
  const scan = await getScan(scanId);
  if (!scan || scan.paymentConflict || (scan.infringement && scan.infringement.status !== 'cancelled')) return false;
  if (handoff.offence.suggestedCode !== '702') return true;
  if (!scan.observationId) return false;
  const observed = handoff.sighting as { observationId?: string } | undefined;
  const vehicle = handoff.vehicle as { registration?: string } | undefined;
  if (observed?.observationId !== scan.observationId || vehicle?.registration !== scan.plate
    || Date.parse(handoff.times.timeTo) !== scan.meta.capturedAt) return false;
  const [timing, sightings] = await Promise.all([getObservation(scan.observationId), getScansForObservation(scan.observationId)]);
  if (!timing || timing.status !== 'active' || timing.lastScanId !== scanId) return false;
  const offer = recordedPaymentOffer(scan, timing, sightings);
  if (!offer || offer.basis !== handoff.offence.basis || offer.internalVariant !== handoff.offence.internalVariant
    || offer.timeFrom !== Date.parse(handoff.times.timeFrom)) return false;
  const check = offer.paymentEvidence?.check ?? scan.payment;
  const payment = handoff.payment as { status?: string; source?: string; sourceRef?: string; checkedAt?: string; paidFrom?: string; paidTo?: string } | undefined;
  if (!check || !payment || missingExpiredTicketPhoto(offer.paymentEvidence?.check, scan.meta.capturedAt)) return false;
  const ticket = (handoff.evidence as { role?: string; scanId?: string; sha256?: string }[] | undefined)?.find((e) => e.role === 'payment_ticket');
  if (ticket?.sha256 !== check.ticketPhoto?.sha256 || (ticket && ticket.scanId !== (offer.paymentEvidence?.scanId ?? scan.id))) return false;
  return payment.status === check.status && payment.source === check.source && payment.sourceRef === (check.sourceRef || undefined)
    && payment.checkedAt === toLocalIso(check.checkedAt)
    && payment.paidFrom === (check.paidFrom === undefined ? undefined : toLocalIso(check.paidFrom))
    && payment.paidTo === (check.paidTo === undefined ? undefined : toLocalIso(check.paidTo));
}

type WizardArgs = { handoff: InfringementHandoff; scanId: string; initial?: Partial<WizardValues>; reissueOf?: string; reissueReason?: VoidReason };

/** The wizard, then (once issued, the wizard closed) service: print and hand over or affix, or queue for post. */
async function runWizard(args: WizardArgs): Promise<{ result: InfringementResult; record?: ReturnType<typeof buildIssuedRecord> }> {
  const out = await runIssueWizard(args);
  if (out.result.status === 'issued' && out.result.number) {
    const number = out.result.number;
    await serveInfringement(number).catch((e: unknown) => void logAudit('infringement_error', { scanId: args.scanId, number, stage: 'service', message: (e as Error).message }));
  }
  return out;
}

async function runIssueWizard(args: WizardArgs): Promise<{ result: InfringementResult; record?: ReturnType<typeof buildIssuedRecord> }> {
  if (!wizard) throw new Error('The issue wizard is not available.');
  const officer = args.handoff.officerNumber;
  const issueScope = serverScope();
  // A loopback test server, or one in test issue mode: every notice issued is a test notice.
  const testServer = isTestBackend(issueScope) || (await serverTestMode());
  requireTestBackend(issueScope, testServer);
  const authority = await council();
  const kerb = (await getScan(args.scanId))?.listId;
  const differs = councilWarning(authority, args.handoff, kerb ? await getList(kerb) : undefined, (await getSettings()).council);
  if (issueScope !== serverScope()) throw new Error('The test backend changed before allocation.');
  const b = await allocateNumber({ officer, council: authority, scanId: args.scanId });
  void logAudit('infringement_number', { handoffId: args.handoff.handoffId, scanId: args.scanId, number: b.number, officerNumber: officer, ...(args.reissueOf ? { reissueOf: args.reissueOf } : {}) });
  const release = await holdWizard(b.number);
  try {
    const outcome = await wizard({ handoff: args.handoff, number: b.number, initial: args.initial, reissueOf: args.reissueOf, councilWarning: differs });
    if (issueScope !== serverScope()) throw new Error('The test backend changed during issue.');
    if (outcome.action === 'cancel') {
      await closeNumber(b.number, null);
      requestSync(100);
      return { result: { status: 'cancelled', number: b.number } };
    }
    return await serialPayment(async () => {
      if (!args.reissueOf && args.handoff.offence.suggestedCode === '728') {
        const scan = await getScan(args.scanId);
        if (!scan || !openPermitSighting(scan)) {
          await closeNumber(b.number, null);
          requestSync(100);
          throw new Error('Permit sighting changed while the wizard was open. Review it before issuing.');
        }
      }
      if (!args.reissueOf && !(await wizardPaymentIsCurrent(args.handoff, args.scanId, outcome.values.offenceCode))) {
        await closeNumber(b.number, null);
        requestSync(100);
        throw new Error('Payment changed while the wizard was open. Review the current sighting before issuing.');
      }
      if (issueScope !== serverScope()) throw new Error('The test backend changed before signing.');
      const issuedAt = Date.now();
      // No Parking (owner 27/12/2026): the server refuses an earlier one too.
      if (issuedAt < (issueOpensFor(args.handoff, outcome.values.offenceCode) ?? 0)) {
        await closeNumber(b.number, null);
        requestSync(100);
        throw new Error('A No Parking infringement cannot be issued until 5 minutes after the first scan.');
      }
      const record = buildIssuedRecord({ number: b.number, handoff: args.handoff, values: outcome.values, issuedAt: toLocalIso(issuedAt), council: authority, test: testServer, ...(args.reissueOf ? { reissueOf: args.reissueOf, reissueReason: args.reissueReason } : {}) });
      const signed = await closeNumber(b.number, record, issuedAt);
      if (!args.reissueOf) await storeSignedIssue(signed, false);
      requestSync(100);
      return {
        record,
        result: { status: 'issued', number: b.number, offenceCode: record.offenceCode, ...recordTimes(record), issuedAt, sync: 'pending' },
      };
    });
  } finally {
    release();
  }
}

/** Reissue and void requests go to the backend that holds the original. */
const OTHER_BACKEND = 'This infringement was issued for another backend. Switch Settings back to that backend to reissue or void it.';
const OTHER_BACKEND_SERVE = 'This infringement was issued for another backend. Switch Settings back to that backend to serve it.';

/**
 * Reissue (void + reissue, no approval — owner 23/11/2026): a new number for the same sighting,
 * pre-filled from the original; the original is voided when the backend accepts the reissue.
 * Cancelling the reissue consumes the new number and leaves the original in force.
 */
export async function reissue(scan: ScanRecord, reason: VoidReason): Promise<ScanRecord> {
  const cur = scan.infringement;
  if (!cur || cur.status !== 'issued') throw new Error('Only an issued infringement can be reissued.');
  const orig = await getBundle(cur.number);
  if (!orig?.record) throw new Error('The original issue record is not on this device.');
  // The replacement is signed with the configured backend's key: only the original's backend accepts it.
  if (orig.keyId !== (await deviceKey()).keyId) throw new Error(OTHER_BACKEND);
  // Start from the evidence as amended since the issue (Codex review, PR 79): removed photos stay out, added ones come in.
  const amended = reissueEvidence(orig.record, (await getAmendments(cur.number)).filter((a) => a.sync?.state !== 'refused').map((a) => a.amendment));
  const original = orig.record.handoff as InfringementHandoff;
  const handoff = { ...original, handoffId: crypto.randomUUID(), ...(Array.isArray(original.evidence) ? { evidence: amended.evidence as InfringementHandoff['evidence'] } : {}) };
  const { result } = await runIssueWizard({
    handoff,
    scanId: scan.id,
    initial: { offenceCode: orig.record.offenceCode, notes: orig.record.notes, vehicle: orig.record.vehicle, evidenceOverride: orig.record.evidenceOverride?.reason, ...(amended.photos.length ? { photos: amended.photos } : {}), ...(orig.record.service ? { service: orig.record.service } : {}) },
    reissueOf: cur.number,
    reissueReason: reason,
  });
  const latest = (await getScan(scan.id)) ?? scan;
  // A sync may already have reconciled the replacement: keep what it recorded.
  const known = latest.infringement?.number === result.number ? latest.infringement : latest.infringementHistory?.find((x) => x.number === result.number);
  const fresh: InfringementRecord = {
    status: result.status === 'issued' ? 'issued' : 'cancelled', sync: known?.sync ?? 'pending', pinSource: 'device', handoffId: handoff.handoffId, number: result.number!,
    offenceCode: result.offenceCode ?? orig.record.offenceCode, offenceOverridden: (result.offenceCode ?? orig.record.offenceCode) !== handoff.offence.suggestedCode,
    ...(result.timeFrom !== undefined ? { timeFrom: result.timeFrom, ...(result.offenceAt !== undefined ? { offenceAt: result.offenceAt } : {}), ...(result.timeTo !== undefined ? { timeTo: result.timeTo } : {}) } : recordTimes(orig.record)), ...(result.issuedAt ? { issuedAt: result.issuedAt } : {}),
    officerNumber: handoff.officerNumber, reissueOf: cur.number,
  };
  const next: ScanRecord =
    result.status === 'issued'
      ? { ...latest, infringement: fresh, infringementHistory: [...(latest.infringementHistory ?? []).filter((x) => x.number !== cur.number), { ...cur, status: 'voided' }] }
      : { ...latest, infringementHistory: [...(latest.infringementHistory ?? []), fresh] };
  await saveScan(next);
  requestSync(100);
  void logAudit('infringement_reissue', { scanId: scan.id, plate: scan.plate, original: cur.number, number: result.number, status: result.status, reason });
  // Service only once the replacement is saved: the sheet can stay open while syncs run (Codex review, PR 27).
  if (result.status === 'issued' && result.number) {
    await serveInfringement(result.number).catch((e: unknown) => void logAudit('infringement_error', { scanId: scan.id, number: result.number, stage: 'service', message: (e as Error).message }));
  }
  return (await getScan(scan.id)) ?? next;
}

/** Void without a reissue: request it; a supervisor decides in CommandMAPS. */
export async function requestVoid(scan: ScanRecord, reason: VoidReason, note: string): Promise<ScanRecord> {
  const cur = scan.infringement;
  if (!cur || cur.status !== 'issued') throw new Error('Only an issued infringement can be voided.');
  const b = await getBundle(cur.number);
  if (b && b.keyId !== (await deviceKey()).keyId) throw new Error(OTHER_BACKEND);
  const next: ScanRecord = { ...scan, infringement: { ...cur, status: 'void_requested', voidRequest: { reason, ...(note.trim() ? { note: note.trim() } : {}), requestedAt: Date.now() } } };
  // The local status and the request to the supervisor are saved together: never one without the other.
  await saveScan(next, undefined, [{ kind: 'voidRequest', id: cur.number, ...(b ? { owner: serverScope() } : {}) }]);
  requestSync(100);
  void logAudit('infringement_void_request', { scanId: scan.id, plate: scan.plate, number: cur.number, reason, hasNote: !!note.trim() });
  return next;
}

/**
 * Every payment the provider holds for the plate in the 24 hours before `at` (WF-S30 rev B,
 * OQ30-11), each with its parking area and, where known, its road segment and side. A server that
 * still answers with one covering `session` is read as a list of one.
 */
export async function paymentSessions(plate: string, at: number): Promise<PaymentSession[]> {
  const q = new URLSearchParams({ plate, at: String(at), window: '24h' });
  const out = await request<{ sessions?: PaymentSession[]; session?: PaymentSession | null }>('GET', `/api/payments/lookup?${q}`, { timeoutMs: 6000 });
  return out.sessions ?? (out.session ? [out.session] : []);
}

/**
 * Rows queued before 1.6.7 are bound once the settings are loaded (bindLegacyQueue), before any sync
 * reads them: to the server connected then, or held when none is (review R03).
 */
let legacyBound: Promise<void> = Promise.resolve();

const KEY_GONE = 'Signed with a key this device no longer holds: no server can accept it. Reconcile with the server, then dismiss it.';

/**
 * An issue, void or amendment queued before 1.6.7 names no server: it belongs to the server whose
 * key signed it (review R03), and waits for that server. Signed with a key no longer on the device:
 * refused here, listed with the reason, never retried in silence.
 */
async function assignLegacyOwners(): Promise<void> {
  for (const row of await getOutbox()) {
    if (row.dest !== OUTBOX_OWN || row.owner !== undefined || row.rejected) continue;
    if (row.kind !== 'infringement' && row.kind !== 'voidRequest' && row.kind !== 'amendment') continue;
    const number = row.kind === 'amendment' ? row.id.slice(0, row.id.indexOf('|')) : row.id;
    let owner: string | undefined;
    if (row.kind === 'amendment') {
      const stored = (await getAmendments(number)).find((a) => amendmentJob(number, a.amendment.id) === row.id);
      if (!stored) continue;
      owner = stored.scope ?? '';
    } else {
      const b = await getBundle(number);
      if (!b) continue; // nothing to send: the send drops it
      owner = await scopeOfKey(b.keyId);
    }
    if (owner === undefined) await markOutboxFailed(row.key, row.queuedAt, KEY_GONE, true);
    else await setOutboxOwner(row.key, row.queuedAt, owner);
  }
}

/** Call once the app's settings are loaded: binds the rows queued before 1.6.7 (see bindLegacyOutbox). */
export function bindLegacyQueue(): Promise<void> {
  // Never rejects: syncNow waits on it, and one failed read must not stop every later sync.
  // Rows from before 1.6.7 were queued for the one server then saved, registered yet or not.
  legacyBound = loadVerified().then(() => bindLegacyOutbox(shownScope())).then(assignLegacyOwners).then(() => refreshQueueState()).catch((e: unknown) => console.warn('[backend] queue from before 1.6.7 not bound', e));
  return legacyBound;
}

/** Install the development host when a backend is configured and EnforcementMAPS is absent. */
export function installBackend(getSettings: () => Settings): void {
  settingsRef = getSettings;
  setOutboxDestination(destination, shownScope);
  setSigningScope(serverScope);
  void loadVerified();
  void reconcileIssued().catch(() => undefined);
  if (typeof window === 'undefined') return;
  const configured = isConfigured();
  setState({ configured });
  // WS5: the list permissions the backend last set, before the first sync.
  if (configured) {
    applyListMode(cachedListMode());
    void listSyncMode().then((m) => applyListMode(m) && bumpRemote());
  }
  void getKv<number>(LAST_KEY()).then((lastSyncAt) => lastSyncAt && setState({ lastSyncAt }));
  void getKv<BackendState['device']>(DEVICE_KEY()).then((device) => {
    if (!device) return;
    setState({ device });
    if (device.hotAckSeconds) setAckSeconds(device.hotAckSeconds);
  });
  void getKv<number>(DELIVERED_KEY()).then((lastDeliveredAt) => lastDeliveredAt && setState({ lastDeliveredAt }));
  void refreshQueueState();
  if (installed || window.EnforcementMAPS) return;
  installed = true;
  const devHost: EnforcementMapsHost = {
    // No backend set up: no host for safety reports (kept on the device only).
    get destination() {
      return isConfigured() ? `backend:${serverScope()}` : null;
    },
    get officerNumber() {
      return isConfigured() ? settingsRef().officerNumber : undefined;
    },
    get patrolArea() {
      return areaProfile?.scope === profileScope() ? areaProfile.area : null;
    },
    async plateHistory(plate: string) {
      if (!isConfigured()) throw new Error('No backend configured.');
      return (await request<{ sightings: SharedSighting[] }>('GET', `/api/plate-history?plate=${encodeURIComponent(plate)}`, { timeoutMs: 8000 })).sightings;
    },
    async offenceTable() {
      if (!isConfigured()) throw new Error('No backend configured.');
      return (await request<{ offences: { code: string; label: string }[] }>('GET', '/api/offences', { timeoutMs: 6000 })).offences;
    },
    async reportHotHit(hit: HotHitPayload) {
      if (!isConfigured()) throw new Error('No backend configured.');
      await request('POST', '/api/hot-hits', { json: { hit }, timeoutMs: 8000 });
      if (hit.scanId) await queueEvidence(hit.scanId);
    },
    async reportHotHitResponse(hit, answer) {
      if (!isConfigured()) throw new Error('No backend configured.');
      await request('POST', `/api/hot-hits/${encodeURIComponent(hit.id)}/response`, { json: { ...answer, hit }, timeoutMs: 8000 });
    },
    async raiseSoftCode1(args) {
      if (!isConfigured()) throw new Error('No backend configured.');
      return request<{ id: string | null }>('POST', '/api/alerts/soft-code1', { json: args, timeoutMs: 10_000 });
    },
    async raiseCode1(args) {
      if (!isConfigured()) throw new Error('No backend configured.');
      return request<{ id: string }>('POST', '/api/code1', { json: args, headers: officerHeader(args.officerNumber), timeoutMs: 10_000 });
    },
    async code1Location(id, location, officer) {
      await request('POST', `/api/code1/${encodeURIComponent(id)}/location`, { json: location, headers: officerHeader(officer), timeoutMs: 8000 });
    },
    async cancelCode1(id, reason, officer, unlocked) {
      await request('POST', `/api/code1/${encodeURIComponent(id)}/cancel`, { json: { reason, unlocked: unlocked === true }, headers: officerHeader(officer), timeoutMs: 8000 });
    },
    async liveAlerts() {
      return request<{ own: LiveAlert[]; branch_code1: LiveAlert[] }>('GET', '/api/alerts/live', { timeoutMs: 6000 });
    },
    async receiveCode1(id) {
      await request('POST', `/api/alerts/${encodeURIComponent(id)}/receipt`, { json: {}, timeoutMs: 6000 });
    },
    async hotProfile(plate, entryId) {
      return request<HotProfile>('GET', `/api/hot-profile?${new URLSearchParams({ plate, entryId })}`, { timeoutMs: 8000 });
    },
    // Whatever the configured server says it accepts (an older server: 1.0 only).
    handoffVersions: serverHandoffVersions,
    async startInfringement(handoff: InfringementHandoff) {
      if (!isConfigured()) throw new Error('No backend configured.');
      const scanId = String((handoff.sighting as { scanId?: string } | undefined)?.scanId ?? '');
      return (await runWizard({ handoff, scanId })).result;
    },
  };
  // Only expose the capabilities while a backend is configured (IR-3 otherwise).
  // A real host assigned later replaces the development host.
  Object.defineProperty(window, 'EnforcementMAPS', {
    configurable: true,
    get: () => (isConfigured() ? devHost : undefined),
    set: (real: EnforcementMapsHost | undefined) => Object.defineProperty(window, 'EnforcementMAPS', { configurable: true, writable: true, value: real }),
  });
}

let syncHeld = false;
/**
 * Settings → Save and verify: no sync while a newly saved server and token are being checked, and
 * none after the server refused them, until they are verified or changed (or the app restarts).
 */
const REFUSED_ERROR = ' record(s) refused by the server are not sent again. Send again or dismiss each under Refused by the server.';

/**
 * Settings → Refused by the server (review R10): send one refused record again, or dismiss it (it
 * stays on the device, off the queue). Only that record changes; nothing is resent by itself.
 */
export async function resolveRefusedRecord(key: string, action: 'retry' | 'dismiss'): Promise<void> {
  await resolveRefused(key, action);
  await refreshQueueState();
  if (!state.refused?.some((r) => !r.superseded) && state.lastError?.endsWith(REFUSED_ERROR)) setState({ lastError: undefined });
  if (action === 'retry') void syncNow();
}

/** Settings → held records: send them to the server connected now, or take them off the queue (review R03). */
export async function releaseHeldRecords(action: 'here' | 'discard'): Promise<number> {
  // The server Settings shows (being verified or not): the officer chose it for these records.
  const n = await releaseHeld(action);
  await refreshQueueState();
  if (n && action === 'here') void syncNow();
  return n;
}

/** The queue counts Settings shows: to send, refused, held for another server (review R10). */
async function refreshQueueState(): Promise<void> {
  const q = await outboxSummary(shownScope());
  setState({ pending: q.waiting, refused: q.refused, elsewhere: q.elsewhere, notices: q.notices });
}

export function holdSync(hold: boolean): void {
  syncHeld = hold;
}

export function backendSettingsChanged(opts: { sync?: boolean } = {}): void {
  setState({ configured: isConfigured(), device: undefined, lastSyncAt: undefined, lastDeliveredAt: undefined, lastError: undefined });
  // Show this server's registration (none yet for a new server: the next sync registers).
  void getKv<BackendState['device']>(DEVICE_KEY()).then((device) => device && setState({ device }));
  void loadVerified().then(() => refreshQueueState());
  void getKv<number>(LAST_KEY()).then((lastSyncAt) => lastSyncAt && setState({ lastSyncAt }));
  void getKv<number>(DELIVERED_KEY()).then((lastDeliveredAt) => lastDeliveredAt && setState({ lastDeliveredAt }));
  void refreshQueueState();
  if (isConfigured() && opts.sync !== false) {
    syncHeld = false;
    void syncNow();
  }
}

/** Start the background loop (every 30 s, when back online, and when the app is shown). */
export function startSyncLoop(): void {
  if (typeof window === 'undefined') return;
  setState({ configured: isConfigured() });
  setInterval(() => void syncNow(), 30_000);
  window.addEventListener('online', () => void syncNow());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void syncNow());
  void syncNow();
}
