/**
 * D51 handset sign-in state (src/lib/account.ts) against a stand-in server: the session token goes
 * only to its own server, a restored session brings back its officer number, and wrong PINs count
 * once for the handset, online and offline together.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Settings } from '../src/lib/types';

const server = vi.hoisted(() => ({
  url: 'https://a.example',
  token: null as null | ((scope: string) => string | null),
  unlock: vi.fn<(badge: string, pin: string) => Promise<void>>(),
  logins: new Map<string, { id: string; badge: string; pinSet?: boolean }>(),
  enabled: async (): Promise<boolean | null> => true,
  logout: async (): Promise<void> => undefined,
}));

vi.mock('../src/lib/backend', async (importActual) => {
  const actual = await importActual<typeof import('../src/lib/backend')>();
  return {
    BackendError: actual.BackendError,
    backendScope: () => server.url,
    isConfigured: () => true,
    accountsEnabled: () => server.enabled(),
    setSessionSource: (token: (scope: string) => string | null) => { server.token = token; },
    login: async (identifier: string) => {
      const who = server.logins.get(`${server.url} ${identifier}`)!;
      return { token: `token-${who.id}`, expiresInSeconds: 14 * 3600, account: { id: who.id, email: identifier, name: who.badge, badgeNumber: who.badge, team: null, pinSet: who.pinSet ?? true, mustChangePassword: false } };
    },
    unlockOnServer: (badge: string, pin: string) => server.unlock(badge, pin),
    logoutOnServer: () => server.logout(),
    registerDevice: async () => undefined,
    dutyMe: async () => ({ status: 'on', code: 'code2', since: null }),
    changePassword: async () => undefined,
    setPinOnServer: async () => undefined,
    dutyCode26: async () => undefined,
    dutySignOff: async () => undefined,
    dutySignOn: async () => undefined,
  };
});
vi.mock('../src/lib/deviceUnlock', () => ({ deviceUnlockAvailable: async () => false, confirmDeviceUnlock: async () => false }));

const { BackendError } = await import('../src/lib/backend');
const account = await import('../src/lib/account');
const { putKv } = await import('../src/lib/db');
const { makePinVerifier } = await import('../src/lib/handsetAuth');

let settings = { officerNumber: '' } as Settings;
const save = async (patch: Partial<Settings>) => { settings = { ...settings, ...patch }; };

beforeEach(async () => {
  server.url = `https://a-${Math.random().toString(36).slice(2)}.example`;
  server.unlock.mockReset();
  server.enabled = async () => true;
  server.logout = async () => undefined;
  settings = { officerNumber: '' } as Settings;
  await account.installAccount({ settings: () => settings, save, patrolling: () => false });
});

afterEach(() => vi.restoreAllMocks());

describe('handset sign-in state (D51)', () => {
  it('sends the session token only to the server it was made on', async () => {
    const a = server.url;
    server.logins.set(`${a} one@example.test`, { id: 'acc-1', badge: '4471' });
    await account.signIn('one@example.test', 'password-123456');
    expect(server.token!(a)).toBe('token-acc-1');
    // Settings now point at another server; its state is not read yet.
    server.url = 'https://b.example';
    expect(server.token!('https://b.example')).toBeNull();
  });

  it('a restored session brings back its own officer number', async () => {
    const a = server.url;
    const b = `${a}.b`;
    server.logins.set(`${a} one@example.test`, { id: 'acc-1', badge: '4471' });
    server.logins.set(`${b} two@example.test`, { id: 'acc-2', badge: '5002' });
    await account.signIn('one@example.test', 'password-123456');
    expect(settings.officerNumber).toBe('4471');
    server.url = b;
    await account.reload();
    await account.signIn('two@example.test', 'password-123456');
    expect(settings.officerNumber).toBe('5002');
    server.url = a;
    await account.reload();
    expect(account.accountState().phase).toBe('locked');
    expect(settings.officerNumber).toBe('4471');
    expect(server.token!(a)).toBe('token-acc-1');
  });

  it('five wrong PINs end the session, online and offline counted together', async () => {
    const a = server.url;
    server.logins.set(`${a} one@example.test`, { id: 'acc-1', badge: '4471' });
    await account.signIn('one@example.test', 'password-123456');
    await putKv(`handset:pin:${a}`, await makePinVerifier('acc-1', '582039'));
    await account.reload();
    expect(account.accountState().phase).toBe('locked');
    server.unlock.mockRejectedValue(new BackendError(403, 'pin', 'Officer number or PIN is incorrect.'));
    for (let i = 0; i < 3; i++) expect((await account.unlockWithPin('4471', '111111')).ok).toBe(false);
    server.unlock.mockRejectedValue(new BackendError(0, 'network', 'Cannot reach the backend.'));
    expect(await account.unlockWithPin('4471', '111111')).toEqual({ ok: false, message: 'Officer number or PIN is incorrect. 1 try left.' });
    expect(account.accountState().phase).toBe('locked');
    await account.unlockWithPin('4471', '111111');
    expect(account.accountState()).toMatchObject({ phase: 'signedOut', session: null });
    // Even the right PIN does not unlock now: email sign-in is needed.
    expect((await account.unlockWithPin('4471', '582039')).ok).toBe(false);
  });

  it('a session past its 14 hours is not unlocked, even offline with the right PIN', async () => {
    const a = server.url;
    server.logins.set(`${a} one@example.test`, { id: 'acc-1', badge: '4471' });
    await account.signIn('one@example.test', 'password-123456');
    await putKv(`handset:pin:${a}`, await makePinVerifier('acc-1', '582039'));
    await account.reload();
    expect(account.accountState().phase).toBe('locked');
    const real = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(real + 15 * 3600_000);
    server.unlock.mockRejectedValue(new BackendError(0, 'network', 'Cannot reach the backend.'));
    expect((await account.unlockWithPin('4471', '582039')).ok).toBe(false);
    expect(account.accountState()).toMatchObject({ phase: 'signedOut', session: null });
    expect(server.unlock).not.toHaveBeenCalled();
  });

  it("a slow answer from the server left behind does not undo the current server's session", async () => {
    const a = server.url;
    const b = `${a}.b`;
    server.url = b;
    server.logins.set(`${b} two@example.test`, { id: 'acc-2', badge: '5002' });
    await account.reload();
    await account.signIn('two@example.test', 'password-123456');
    // Server A, never seen: its answer is slow. Meanwhile back to B, which restores its session.
    server.url = `${a}.new`;
    let answer: (v: boolean) => void = () => undefined;
    server.enabled = () => new Promise((ok) => { answer = ok; });
    const toA = account.reload();
    await new Promise((ok) => setTimeout(ok, 20));
    server.url = b;
    server.enabled = async () => true;
    await account.reload();
    expect(account.accountState()).toMatchObject({ phase: 'locked', session: { token: 'token-acc-2' } });
    answer(true);
    await toA;
    expect(account.accountState()).toMatchObject({ phase: 'locked', session: { token: 'token-acc-2' } });
  });

  it('signing in again while the unfinished session is being ended keeps the new session', async () => {
    const a = server.url;
    server.logins.set(`${a} one@example.test`, { id: 'acc-1', badge: '4471', pinSet: false });
    await account.signIn('one@example.test', 'password-123456');
    expect(account.accountState().phase).toBe('setPin');
    // Restarted with setup unfinished: email sign-in again, while the old session's logout is slow.
    let loggedOut: () => void = () => undefined;
    server.logout = () => new Promise((ok) => { loggedOut = ok; });
    const restart = account.reload();
    await new Promise((ok) => setTimeout(ok, 20));
    expect(account.accountState().phase).toBe('signedOut');
    server.logins.set(`${a} one@example.test`, { id: 'acc-1', badge: '4471', pinSet: true });
    await account.signIn('one@example.test', 'password-123456');
    loggedOut();
    await restart;
    expect(account.accountState()).toMatchObject({ phase: 'ready', session: { token: 'token-acc-1', account: { pinSet: true } } });
    expect(server.token!(a)).toBe('token-acc-1');
    const { getKv } = await import('../src/lib/db');
    expect(await getKv(`handset:session:${a}`)).toMatchObject({ account: { pinSet: true } });
  });
});
