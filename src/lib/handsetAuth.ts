/**
 * D51 handset sign-in: the rules, kept apart from the screens so they can be tested.
 *
 * - Email and password once a shift. The session ends at Code 2 sign-off or after 14 hours.
 * - Locked after idle: under 15 minutes the phone's own unlock (fingerprint, face, screen lock);
 *   15 minutes or more, officer number and the 6-digit PIN.
 * - Five wrong PINs end the session: email and password again.
 * - The PIN is checked by the server. With no connection, a local PBKDF2 check stands in, so an
 *   officer is never locked out of their handset by a dead spot; its failures count the same.
 */

export const IDLE_PIN_MS = 15 * 60_000;
/** Back from another app or a dark screen after this long: locked (a glance at a message is not). */
export const LOCK_AFTER_HIDDEN_MS = 60_000;
export const PIN_TRIES = 5;
export const PIN_LENGTH = 6;

export type LockKind = 'device' | 'pin';

/** How the handset unlocks after this long idle (D51). */
export function lockKindFor(idleMs: number, deviceUnlock: boolean): LockKind {
  return deviceUnlock && idleMs < IDLE_PIN_MS ? 'device' : 'pin';
}

/**
 * Whether the handset should lock now. Back from the background after a minute or more; or no
 * touch for 15 minutes while the app stays open, except while the patrol camera runs (it scans
 * hands-free; a hot-list hit still shows above the lock).
 */
export function shouldLock(o: { now: number; lastActive: number; hiddenAt: number | null; visible: boolean; patrolling: boolean }): boolean {
  if (o.visible && o.hiddenAt !== null) return o.now - o.hiddenAt >= LOCK_AFTER_HIDDEN_MS;
  if (!o.visible || o.patrolling) return false;
  return o.now - o.lastActive >= IDLE_PIN_MS;
}

export interface SessionAccount {
  id: string;
  email: string;
  name: string;
  badgeNumber: string | null;
  team: string | null;
  pinSet: boolean;
  mustChangePassword: boolean;
}

export interface StoredSession {
  token: string;
  /** Epoch ms; 14 h after sign-in (server SESSION_HOURS). */
  expiresAt: number;
  account: SessionAccount;
  signedInAt: number;
}

export function sessionLive(s: StoredSession | null | undefined, now: number): s is StoredSession {
  return !!s && !!s.token && s.expiresAt > now;
}

/**
 * A stored session on start: locked, or email sign-in again when the setup was not finished (a
 * temporary password to change or no PIN yet): the password that setup needs is not kept.
 */
export function restoredPhase(s: StoredSession): 'locked' | 'signedOut' {
  return s.account.mustChangePassword || !s.account.pinSet ? 'signedOut' : 'locked';
}

/** While locked, the unlock needed now: the phone's unlock gives way to the PIN at 15 minutes idle, never back. */
export function lockNow(lock: LockKind | null, idleMs: number, deviceUnlock: boolean): LockKind {
  return lock === 'pin' ? 'pin' : lockKindFor(idleMs, deviceUnlock);
}

/** The same rules as the server (server/passwords.ts pinProblem), so the officer hears at once. */
export function pinProblem(pin: string, badgeNumber?: string | null): string | null {
  if (!/^\d{6}$/.test(pin)) return 'A PIN is 6 digits.';
  const d = [...pin].map(Number);
  const steps = d.slice(1).map((x, i) => (x - d[i]! + 10) % 10);
  if (steps.every((s) => s === 0)) return 'Choose a PIN that is not one digit repeated.';
  if (steps.every((s) => s === 1) || steps.every((s) => s === 9)) return 'Choose a PIN that is not a run of digits.';
  if (pin === pin.slice(0, 2).repeat(3) || pin === pin.slice(0, 3).repeat(2)) return 'Choose a PIN that is not a repeated pattern.';
  if (badgeNumber && badgeNumber.length >= 4 && pin.includes(badgeNumber)) return 'Choose a PIN that does not contain your officer number.';
  return null;
}

/** One key on the PIN pad: a digit (up to 6), or ⌫. */
export function keypad(value: string, key: string, max = PIN_LENGTH): string {
  if (key === '⌫') return value.slice(0, -1);
  if (/^\d$/.test(key) && value.length < max) return value + key;
  return value;
}

/* ───────────── local PIN check (offline unlock) ───────────── */

export interface PinVerifier {
  accountId: string;
  salt: string;
  hash: string;
  iterations: number;
}

const ITERATIONS = 210_000;
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((x) => parseInt(x, 16)));

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256));
}

export async function makePinVerifier(accountId: string, pin: string, iterations = ITERATIONS): Promise<PinVerifier> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { accountId, salt: hex(salt), hash: await derive(pin, salt, iterations), iterations };
}

export async function checkPinVerifier(v: PinVerifier, pin: string): Promise<boolean> {
  const got = await derive(pin, unhex(v.salt), v.iterations);
  // Constant-time compare of two hex strings of equal length.
  let diff = got.length ^ v.hash.length;
  for (let i = 0; i < Math.min(got.length, v.hash.length); i++) diff |= got.charCodeAt(i) ^ v.hash.charCodeAt(i);
  return diff === 0;
}

/* ───────────── duty (D52) ───────────── */

export type DutyCode = 'off' | 'code2' | 'code26';

export interface DutyView {
  status: 'on' | 'off';
  code: DutyCode;
  session: {
    id: string; signedOnAt: number; signedOffAt: number | null; source: string; note: string | null;
    availability: 'available' | 'unavailable'; availabilitySince: number; availabilityNote: string | null;
  } | null;
}

const hhmm = (at: number) => new Date(at).toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit', hour12: false });

/** The top-bar chip: OFF DUTY, CODE 2 · 07:02 (signed on), CODE 26 · 12:30 (since). */
export function dutyChip(d: DutyView | null): { code: DutyCode; label: string } {
  if (!d || d.code === 'off' || !d.session) return { code: 'off', label: 'OFF DUTY' };
  if (d.code === 'code26') return { code: 'code26', label: `CODE 26 · ${hhmm(d.session.availabilitySince)}` };
  return { code: 'code2', label: `CODE 2 · ${hhmm(d.session.signedOnAt)}` };
}
