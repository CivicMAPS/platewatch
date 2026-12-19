/** D51/D52 handset sign-in rules: when to lock and how, the PIN pad, the local PIN check, the duty chip. */
import { describe, expect, it } from 'vitest';
import { pinProblem as serverPinProblem } from '../server/passwords';
import {
  checkPinVerifier, dutyChip, IDLE_PIN_MS, keypad, lockKindFor, lockNow, LOCK_AFTER_HIDDEN_MS, makePinVerifier, pinProblem, restoredPhase, sessionLive, shouldLock, type DutyView,
} from '../src/lib/handsetAuth';

describe('handset lock (D51)', () => {
  it('unlocks with the phone under 15 minutes idle, with officer number and PIN from 15 minutes', () => {
    expect(lockKindFor(14 * 60_000, true)).toBe('device');
    expect(lockKindFor(IDLE_PIN_MS, true)).toBe('pin');
    // No screen lock or fingerprint on the phone: the PIN, however short the idle.
    expect(lockKindFor(1000, false)).toBe('pin');
  });

  it('locks after a minute away or 15 minutes without a touch, but not while the patrol camera scans', () => {
    const now = 10_000_000;
    const base = { now, lastActive: now, hiddenAt: null, visible: true, patrolling: false };
    expect(shouldLock(base)).toBe(false);
    expect(shouldLock({ ...base, hiddenAt: now - LOCK_AFTER_HIDDEN_MS + 1 })).toBe(false); // a glance at a message
    expect(shouldLock({ ...base, hiddenAt: now - LOCK_AFTER_HIDDEN_MS })).toBe(true);
    expect(shouldLock({ ...base, lastActive: now - IDLE_PIN_MS })).toBe(true);
    expect(shouldLock({ ...base, lastActive: now - IDLE_PIN_MS, patrolling: true })).toBe(false);
    expect(shouldLock({ ...base, lastActive: now - IDLE_PIN_MS, visible: false })).toBe(false); // decided when it comes back
  });

  it('while locked, the phone unlock turns into the PIN at 15 minutes idle, and stays the PIN', () => {
    expect(lockNow('device', 14 * 60_000, true)).toBe('device');
    expect(lockNow('device', IDLE_PIN_MS, true)).toBe('pin');
    expect(lockNow('pin', 1000, true)).toBe('pin');
    expect(lockNow(null, 1000, false)).toBe('pin');
  });

  it('a stored session with its setup unfinished needs email sign-in again; a finished one is locked', () => {
    const s = (o: { pinSet: boolean; mustChangePassword: boolean }) => ({ token: 'x', expiresAt: 2000, signedInAt: 0, account: { id: 'a', email: 'e', name: 'n', badgeNumber: '4471', team: null, ...o } });
    expect(restoredPhase(s({ pinSet: true, mustChangePassword: false }))).toBe('locked');
    expect(restoredPhase(s({ pinSet: false, mustChangePassword: false }))).toBe('signedOut');
    expect(restoredPhase(s({ pinSet: true, mustChangePassword: true }))).toBe('signedOut');
  });

  it('a session is live until it expires', () => {
    const s = { token: 'x', expiresAt: 2000, signedInAt: 0, account: { id: 'a', email: 'e', name: 'n', badgeNumber: '4471', team: null, pinSet: true, mustChangePassword: false } };
    expect(sessionLive(s, 1999)).toBe(true);
    expect(sessionLive(s, 2000)).toBe(false);
    expect(sessionLive(null, 0)).toBe(false);
  });
});

describe('PIN (D51)', () => {
  it('applies the same rules as the server', () => {
    for (const pin of ['582039', '123456', '987654', '000000', '121212', '582582', '944719', '12345', '890123', '730415']) {
      expect(pinProblem(pin, '4471'), pin).toBe(serverPinProblem(pin, '4471'));
    }
  });

  it('the pad takes 6 digits and ⌫', () => {
    let v = '';
    for (const k of ['5', '8', 'x', '2', '0', '3', '9', '1']) v = keypad(v, k);
    expect(v).toBe('582039');
    expect(keypad(v, '⌫')).toBe('58203');
    expect(keypad('', '⌫')).toBe('');
  });

  it('checks the PIN offline against a salted PBKDF2 hash', async () => {
    const v = await makePinVerifier('acct', '582039', 1000);
    expect(v.hash).not.toContain('582039');
    expect(await checkPinVerifier(v, '582039')).toBe(true);
    expect(await checkPinVerifier(v, '582030')).toBe(false);
    expect((await makePinVerifier('acct', '582039', 1000)).salt).not.toBe(v.salt);
  });
});

describe('duty chip (D52)', () => {
  const at = (h: number, m: number) => new Date(2026, 11, 19, h, m).getTime();
  const on = (code: 'code2' | 'code26'): DutyView => ({
    status: 'on', code,
    session: { id: 'd', signedOnAt: at(7, 2), signedOffAt: null, source: 'handset', note: null, availability: code === 'code26' ? 'unavailable' : 'available', availabilitySince: at(12, 30), availabilityNote: null },
  });
  it('shows off duty, Code 2 from sign-on and Code 26 from when it began', () => {
    expect(dutyChip(null)).toEqual({ code: 'off', label: 'OFF DUTY' });
    expect(dutyChip({ status: 'off', code: 'off', session: null })).toEqual({ code: 'off', label: 'OFF DUTY' });
    expect(dutyChip(on('code2'))).toEqual({ code: 'code2', label: 'CODE 2 · 07:02' });
    expect(dutyChip(on('code26'))).toEqual({ code: 'code26', label: 'CODE 26 · 12:30' });
  });
});
