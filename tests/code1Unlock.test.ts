// Owner 1/1/2027: an officer's Code 1 is cancelled only after the phone's own unlock, as in Duress Alarm,
// so that someone else holding the phone cannot silence it.
import { afterEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ available: true, noLock: false, ok: true, asked: [] as string[] }));
vi.mock('../src/lib/deviceUnlock', () => ({
  deviceUnlockAvailable: async () => phone.available,
  deviceHasNoLock: async () => phone.noLock,
  confirmDeviceUnlock: async (_subtitle: string, title: string) => (phone.asked.push(title), phone.ok),
}));
import { cancelCode1, cancelCode1Unlocked, pollLiveNow, raiseCode1, resetSafety, safetyState } from '../src/lib/safety';

const cancels: unknown[][] = [];
let refuse: Error | null = null;
const raise = async () => {
  vi.stubGlobal('window', { EnforcementMAPS: {
    raiseCode1: async () => ({ id: 'c1' }),
    cancelCode1: async (...a: unknown[]) => { cancels.push(a); if (refuse) throw refuse; },
  } });
  await raiseCode1({ cause: 'officer_duress' });
};
afterEach(() => {
  resetSafety();
  vi.unstubAllGlobals();
  cancels.length = 0;
  refuse = null;
  Object.assign(phone, { available: true, noLock: false, ok: true, asked: [] });
});

describe('cancelling a Code 1', () => {
  it('goes on only after the unlock, and tells the server so', async () => {
    await raise();
    expect(await cancelCode1Unlocked('raised in error')).toBe(true);
    expect(phone.asked).toEqual(['Cancel Code 1']);
    expect(cancels).toEqual([['c1', 'raised in error', undefined, true]]);
    expect(safetyState().code1).toBeNull();
  });

  it('a refused unlock leaves the Code 1 active', async () => {
    await raise();
    phone.ok = false;
    expect(await cancelCode1Unlocked('raised in error')).toBe(false);
    expect(cancels).toEqual([]);
    expect(safetyState().code1).toMatchObject({ id: 'c1', status: 'sent' });
    expect(safetyState().code1?.cancelRequested).toBeUndefined();
  });

  it.each([
    ['a phone with no screen lock can still cancel, a linked Code 1 too: its officer must never be stuck with an alarm', true],
    ['where PlateWatch cannot ask, as in a browser, it does not claim an unlock', false],
  ])('%s', async (_what, noLock) => {
    await raise();
    Object.assign(phone, { available: false, noLock });
    expect(await cancelCode1Unlocked('raised in error')).toBe(true);
    expect(phone.asked).toEqual([]);
    expect(cancels).toEqual([['c1', 'raised in error', undefined, noLock]]);
  });

  it('a linked Code 1 the server will not cancel without an unlock stays active, and is not tried again by itself', async () => {
    await raise();
    refuse = Object.assign(new Error('Cancel this Code 1 in Duress Alarm.'), { status: 409, code: 'unlock_required' });
    await cancelCode1('raised in error', false);
    expect(safetyState().code1).toMatchObject({ id: 'c1', status: 'sent', cancelRefused: true });
    expect(safetyState().code1?.cancelRequested).toBeUndefined();
    await pollLiveNow();
    expect(cancels).toHaveLength(1);
  });
});
