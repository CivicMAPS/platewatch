/**
 * Password hashing for PlateWatch accounts (WS4 S1b): scrypt from node:crypto with a random salt,
 * the same stored format as the CivicMAPS rebuild (services/api/passwords.mjs), so accounts can
 * move across without a reset. Comparisons are timing-safe; an unknown account costs the same as a
 * wrong password.
 */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const STORED = /^[a-f0-9]{32}:[a-f0-9]{128}$/;
/** At most two derivations at once: Node's thread pool has four workers. */
let running = 0;

function derive(password: string, salt: string): Promise<Buffer> {
  if (running >= 2) return Promise.reject(Object.assign(new Error('Sign-in is busy. Try again.'), { status: 503 }));
  running++;
  return new Promise<Buffer>((ok, fail) => scrypt(password, salt, 64, (e, key) => (e ? fail(e) : ok(key)))).finally(() => running--);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${(await derive(password, salt)).toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (!STORED.test(stored)) throw new Error('Stored password hash is malformed.');
  const [salt, hash] = stored.split(':') as [string, string];
  return timingSafeEqual(await derive(password, salt), Buffer.from(hash, 'hex'));
}

const DUMMY = `${'0'.repeat(32)}:${'0'.repeat(128)}`;
/** Verify, spending the same time when there is no account (`stored` undefined). */
export async function verifyOrBurn(password: string, stored: string | undefined): Promise<boolean> {
  const ok = await verifyPassword(password, stored && STORED.test(stored) ? stored : DUMMY);
  return !!stored && ok;
}

/** New passwords, as the rebuild checks new staff passwords: 12 to 256 characters, not only spaces. */
export function passwordProblem(p: unknown): string | null {
  if (typeof p !== 'string' || p.length < 12) return 'Use at least 12 characters.';
  if (p.length > 256) return 'Use at most 256 characters.';
  if (!p.trim()) return 'A password cannot be only spaces.';
  return null;
}

/** A temporary password for a reset (D33): 16 characters, no look-alike characters. */
export function temporaryPassword(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(16);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

/**
 * A handset PIN (D51): exactly 6 digits, set by the officer. Refused: one digit repeated, a run up
 * or down (123456, 987654), a repeated pair or triple (121212, 123123) and the officer's own
 * badge number. The PIN only unlocks a live session; five wrong tries end it.
 */
export function pinProblem(pin: unknown, badgeNumber?: string | null): string | null {
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) return 'A PIN is 6 digits.';
  const d = [...pin].map(Number);
  const steps = d.slice(1).map((x, i) => (x - d[i]! + 10) % 10);
  if (steps.every((s) => s === 0)) return 'Choose a PIN that is not one digit repeated.';
  if (steps.every((s) => s === 1) || steps.every((s) => s === 9)) return 'Choose a PIN that is not a run of digits.';
  if (pin === pin.slice(0, 2).repeat(3) || pin === pin.slice(0, 3).repeat(2)) return 'Choose a PIN that is not a repeated pattern.';
  if (badgeNumber && badgeNumber.length >= 4 && pin.includes(badgeNumber)) return 'Choose a PIN that does not contain your officer number.';
  return null;
}
