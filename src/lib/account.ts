/**
 * D51 handset sign-in and D52 Code 2, on a server that signs officers in with accounts. A server
 * without accounts (development, or before the data move) keeps today's behaviour: the officer
 * number from Settings, no sign-in screen.
 *
 * The session, the officer it belongs to, and the local PIN check are kept per server. Nothing here
 * stops a Code 1: the safety overlay sits above the lock, and the server takes a Code 1 on the
 * device path whatever the session (D32).
 */
import { deleteKv, getKv, putKv } from './db';
import {
  accountsEnabled, backendScope, BackendError, changePassword, dutyCode26, dutyMe, dutySignOff, dutySignOn, isConfigured, login, logoutOnServer,
  registerDevice, setPinOnServer, setSessionSource, unlockOnServer,
} from './backend';
import {
  checkPinVerifier, lockKindFor, lockNow, makePinVerifier, PIN_TRIES, restoredPhase, sessionLive, shouldLock, type DutyView, type LockKind, type PinVerifier, type StoredSession,
} from './handsetAuth';
import { confirmDeviceUnlock, deviceUnlockAvailable } from './deviceUnlock';
import type { Settings } from './types';

export type Phase =
  /** No accounts on this server: no sign-in (today's behaviour). */
  | 'legacy'
  | 'signedOut'
  | 'changePassword'
  | 'setPin'
  | 'locked'
  | 'ready';

export interface AccountState {
  phase: Phase;
  session: StoredSession | null;
  lock: LockKind | null;
  duty: DutyView | null;
  /** Who this handset was last signed in by, shown on the sign-in screen. */
  assigned: { badge: string; name: string } | null;
  /** After sign-in while off duty: offer Code 2 once. */
  offerCode2: boolean;
  /** Why the officer is back at the sign-in screen, if not by choice. */
  notice: string;
}

const K = {
  enabled: () => `handset:accounts:${backendScope()}`,
  session: () => `handset:session:${backendScope()}`,
  assigned: () => `handset:assigned:${backendScope()}`,
  pin: () => `handset:pin:${backendScope()}`,
  lastActive: () => `handset:lastActive:${backendScope()}`,
  failures: () => `handset:pinFailures:${backendScope()}`,
};

let state: AccountState = { phase: 'legacy', session: null, lock: null, duty: null, assigned: null, offerCode2: false, notice: '' };
const listeners = new Set<() => void>();
let settingsRef: () => Settings = () => ({}) as Settings;
let saveSettings: (patch: Partial<Settings>) => Promise<void> = async () => undefined;
/** The password just typed, kept in memory only until the PIN is set. */
let heldPassword = '';
let lastActive = Date.now();
let hiddenAt: number | null = null;
let patrolling: () => boolean = () => false;
let dutyTimer: number | undefined;
/** The server scope `state.session` was read or made on: its token goes to that server only. */
let sessionScope = '';

export const accountState = (): AccountState => state;
export function onAccountChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function set(patch: Partial<AccountState>): void {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
}

/** The badge number the session belongs to, when signed in (the officer everywhere, D13). */
export function signedInOfficer(): string | null {
  return state.phase !== 'legacy' && sessionLive(state.session, Date.now()) ? state.session.account.badgeNumber : null;
}

/* ───────────── start ───────────── */

export async function installAccount(o: { settings: () => Settings; save: (patch: Partial<Settings>) => Promise<void>; patrolling: () => boolean }): Promise<void> {
  settingsRef = o.settings;
  saveSettings = o.save;
  patrolling = o.patrolling;
  setSessionSource((scope) => (state.phase === 'legacy' || scope !== sessionScope ? null : state.session?.token ?? null), (scope) => {
    if (scope === backendScope() && scope === sessionScope) void endLocally('Your session ended. Sign in to continue.');
  });
  if (typeof window !== 'undefined') {
    // Only use of the app counts: touches on a lock screen do not shorten the time away.
    const touch = () => { if (state.phase !== 'locked') lastActive = Date.now(); };
    window.addEventListener('pointerdown', touch, { capture: true, passive: true });
    window.addEventListener('keydown', touch, { capture: true });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        void putKv(K.lastActive(), lastActive).catch(() => undefined);
      } else {
        checkLock();
        hiddenAt = null;
        if (state.phase === 'ready') void refreshDuty();
      }
    });
    window.setInterval(checkLock, 30_000);
  }
  await reload();
}

/** Read this server's state again (start, or the server changed in Settings). */
export async function reload(): Promise<void> {
  const scope = backendScope();
  if (!isConfigured(settingsRef())) return set({ phase: 'legacy', session: null, lock: null, duty: null, offerCode2: false });
  const [cached, session, assigned, stored] = await Promise.all([
    getKv<boolean>(K.enabled()), getKv<StoredSession>(K.session()), getKv<AccountState['assigned']>(K.assigned()), getKv<number>(K.lastActive()),
  ]).catch(() => [undefined, undefined, undefined, undefined] as const);
  // Settings changed again while this read: the newer reload applies its own server's state.
  if (scope !== backendScope()) return;
  const live = sessionLive(session, Date.now()) ? session : null;
  sessionScope = scope;
  if (stored) lastActive = stored;
  const apply = async (enabled: boolean) => {
    if (!enabled) return set({ phase: 'legacy', session: live, assigned: assigned ?? null });
    if (!live) return set({ phase: 'signedOut', session: null, lock: null, assigned: assigned ?? null });
    if (restoredPhase(live) === 'signedOut') {
      // Setup not finished and its password is gone: end that session, then email sign-in again.
      // The notice comes with the sign-in screen, not after the server answers.
      // The stored copy goes first: a sign-in made while the server logout is pending keeps its own.
      await deleteKv(K.session()).catch(() => undefined);
      set({ phase: 'signedOut', session: live, lock: null, assigned: assigned ?? null, notice: 'Sign in again to finish setting up this handset.' });
      await logoutOnServer().catch(() => undefined);
      // Only the discarded session is cleared: a new sign-in meanwhile is left as it is.
      if (state.session === live) set({ session: null });
      return;
    }
    // The officer is the session's badge number (D13): another server's sign-in may have changed it.
    await syncOfficer(live);
    // Started again with a session: locked as after any time away.
    const kind = lockKindFor(Date.now() - lastActive, await deviceUnlockAvailable());
    set({ phase: 'locked', session: live, lock: kind, assigned: assigned ?? null });
  };
  await apply(cached === true);
  const fresh = await accountsEnabled();
  // The server changed while this was asked: the newer reload applies its own server's answer.
  if (scope !== backendScope()) return;
  if (fresh === null || fresh === (cached === true)) return;
  await putKv(K.enabled(), fresh).catch(() => undefined);
  await apply(fresh);
}

/* ───────────── sign-in ───────────── */

/** Email and password. The handset becomes this officer's (D51); another officer is refused. */
export async function signIn(email: string, password: string): Promise<void> {
  const scope = backendScope();
  const out = await login(email.trim(), password);
  if (scope !== backendScope()) throw new Error('The server settings changed during sign-in. Sign in again.');
  const session: StoredSession = {
    token: out.token,
    expiresAt: Date.now() + out.expiresInSeconds * 1000,
    signedInAt: Date.now(),
    account: { ...out.account, pinSet: out.account.pinSet === true },
  };
  await putKv(K.session(), session);
  const assigned = { badge: out.account.badgeNumber ?? '', name: out.account.name };
  await putKv(K.assigned(), assigned).catch(() => undefined);
  await putKv(K.failures(), 0).catch(() => undefined);
  await syncOfficer(session);
  sessionScope = scope;
  heldPassword = password;
  lastActive = Date.now();
  set({ session, assigned, lock: null, notice: '', phase: session.account.mustChangePassword ? 'changePassword' : session.account.pinSet ? 'ready' : 'setPin' });
  // The signing key goes to the server with the session, which links it to this account.
  void registerDevice().catch(() => undefined);
  if (state.phase === 'ready') await afterSignIn();
}

/** The officer is the account's badge number while signed in (D13). */
async function syncOfficer(s: StoredSession): Promise<void> {
  const badge = s.account.badgeNumber;
  if (badge && settingsRef().officerNumber !== badge) await saveSettings({ officerNumber: badge });
}

/** A temporary password is changed before anything else. */
export async function chooseNewPassword(newPassword: string): Promise<void> {
  await changePassword(heldPassword, newPassword);
  heldPassword = newPassword;
  const session = { ...state.session!, account: { ...state.session!.account, mustChangePassword: false } };
  await putKv(K.session(), session);
  set({ session, phase: session.account.pinSet ? 'ready' : 'setPin' });
  if (state.phase === 'ready') await afterSignIn();
}

export async function setPin(pin: string): Promise<void> {
  const s = state.session!;
  await setPinOnServer(pin, heldPassword);
  heldPassword = '';
  await putKv(K.pin(), await makePinVerifier(s.account.id, pin));
  const session = { ...s, account: { ...s.account, pinSet: true } };
  await putKv(K.session(), session);
  set({ session, phase: 'ready' });
  await afterSignIn();
}

async function afterSignIn(): Promise<void> {
  heldPassword = '';
  await refreshDuty();
  set({ offerCode2: state.duty?.status !== 'on' });
}

/* ───────────── lock and unlock ───────────── */

function checkLock(): void {
  if (state.phase === 'locked') return relock();
  if (state.phase !== 'ready') return;
  const now = Date.now();
  if (!sessionLive(state.session, now)) return void endLocally('Your session ended after 14 hours. Sign in to continue.');
  const visible = document.visibilityState === 'visible';
  if (!shouldLock({ now, lastActive, hiddenAt, visible, patrolling: patrolling() })) return;
  void deviceUnlockAvailable().then((device) => {
    if (state.phase !== 'ready') return;
    set({ phase: 'locked', lock: lockKindFor(Date.now() - lastActive, device) });
  });
}

/** Still locked: from 15 minutes idle the phone's unlock is no longer enough (D51). */
function relock(): void {
  if (state.lock !== 'device') return;
  void deviceUnlockAvailable().then((device) => {
    const kind = lockNow(state.lock, Date.now() - lastActive, device);
    if (state.phase === 'locked' && kind !== state.lock) set({ lock: kind });
  });
}

/** A session past its 14 hours is not unlocked, online or offline: email sign-in again. */
async function expired(): Promise<boolean> {
  if (sessionLive(state.session, Date.now())) return false;
  await endLocally('Your session ended after 14 hours. Sign in to continue.');
  return true;
}

function unlocked(): void {
  lastActive = Date.now();
  hiddenAt = null;
  void putKv(K.failures(), 0).catch(() => undefined);
  set({ phase: 'ready', lock: null, notice: '' });
  void refreshDuty();
}

/** Fingerprint, face or the phone's screen lock (idle under 15 minutes). */
export async function unlockWithDevice(): Promise<boolean> {
  if (await expired()) return false;
  // Checked again before and after the prompt: the time away may have passed 15 minutes meanwhile.
  if (lockNow(state.lock, Date.now() - lastActive, true) === 'pin') return usePin(), false;
  const ok = await confirmDeviceUnlock(`Officer ${state.session?.account.badgeNumber ?? ''}`.trim());
  if (!ok || state.phase !== 'locked') return false;
  if (lockNow(state.lock, Date.now() - lastActive, true) === 'pin') return usePin(), false;
  if (await expired()) return false;
  unlocked();
  return true;
}

/** The officer chose the PIN on the device-unlock screen (no fingerprint to hand). */
export const usePin = (): void => set({ lock: 'pin' });

/**
 * Officer number and PIN. Checked by the server; with no connection, by the local check made when
 * the PIN was set. Five wrong tries end the session either way.
 */
export async function unlockWithPin(badge: string, pin: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const s = state.session;
  if (!s) return { ok: false, message: 'Sign in to continue.' };
  if (await expired()) return { ok: false, message: '' };
  // One count of wrong tries for the handset, online and offline together.
  if (((await getKv<number>(K.failures())) ?? 0) >= PIN_TRIES) return tooManyTries();
  try {
    await unlockOnServer(badge, pin);
    await putKv(K.pin(), await makePinVerifier(s.account.id, pin)).catch(() => undefined);
    if (await expired()) return { ok: false, message: '' };
    unlocked();
    return { ok: true };
  } catch (e) {
    if (!(e instanceof BackendError)) return { ok: false, message: (e as Error).message };
    if (e.code === 'email_login_required' || e.code === 'sign_in') {
      await endLocally(e.code === 'sign_in' ? 'Your session ended. Sign in to continue.' : 'Too many wrong tries. Sign in with your email and password.');
      return { ok: false, message: '' };
    }
    if (e.code === 'pin') return wrongTry();
    if (e.status !== 0) return { ok: false, message: e.message };
  }
  // No connection: the local check, counted with the server's refusals.
  const v = await getKv<PinVerifier>(K.pin());
  if (!v || v.accountId !== s.account.id) return { ok: false, message: 'No connection. Try again when connected.' };
  const right = badge.trim() === (s.account.badgeNumber ?? '') && (await checkPinVerifier(v, pin));
  if (right) {
    if (await expired()) return { ok: false, message: '' };
    unlocked();
    return { ok: true };
  }
  return wrongTry();
}

async function wrongTry(): Promise<{ ok: false; message: string }> {
  const failures = ((await getKv<number>(K.failures())) ?? 0) + 1;
  await putKv(K.failures(), failures).catch(() => undefined);
  if (failures >= PIN_TRIES) return tooManyTries();
  const left = PIN_TRIES - failures;
  return { ok: false, message: `Officer number or PIN is incorrect. ${left} ${left === 1 ? 'try' : 'tries'} left.` };
}

/** Five wrong tries, online or offline: the session ends here and, when it can, on the server. */
async function tooManyTries(): Promise<{ ok: false; message: string }> {
  await logoutOnServer().catch(() => undefined);
  await endLocally('Too many wrong tries. Sign in with your email and password.');
  return { ok: false, message: '' };
}

/** Back to the sign-in screen: the session is forgotten on this handset (and ended on the server when it can be). */
export async function signOutHere(): Promise<void> {
  await logoutOnServer().catch(() => undefined);
  await endLocally('');
}

async function endLocally(notice: string): Promise<void> {
  if (state.phase === 'legacy') return;
  await deleteKv(K.session()).catch(() => undefined);
  heldPassword = '';
  clearInterval(dutyTimer);
  dutyTimer = undefined;
  set({ phase: 'signedOut', session: null, lock: null, duty: null, offerCode2: false, notice });
}

/* ───────────── duty (D52) ───────────── */

export async function refreshDuty(): Promise<void> {
  if (state.phase !== 'ready' && state.phase !== 'locked') return;
  try {
    set({ duty: await dutyMe() });
  } catch {
    /* offline: keep the last known state */
  }
  if (dutyTimer === undefined && typeof window !== 'undefined') dutyTimer = window.setInterval(() => void refreshDuty(), 60_000);
}

export async function signOnCode2(note: string): Promise<void> {
  set({ duty: await dutySignOn(note.trim()), offerCode2: false });
}

export const dismissCode2 = (): void => set({ offerCode2: false });

export async function setCode26(on: boolean, note = ''): Promise<void> {
  set({ duty: await dutyCode26(on, note.trim()) });
}

/** Sign off: ends duty and, on the server, this session (D32); the next shift signs in again. */
export async function signOffDuty(): Promise<void> {
  await dutySignOff();
  await endLocally('Signed off. Sign in at the start of your next shift.');
}
