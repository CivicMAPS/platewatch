import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ native: true, plugin: true, status: async (): Promise<{ secure: boolean }> => ({ secure: false }) }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => phone.native, isPluginAvailable: () => phone.plugin },
  registerPlugin: () => ({ status: () => phone.status() }),
}));
import { deviceHasNoLock } from '../src/lib/deviceUnlock';

describe('a phone with no screen lock', () => {
  beforeEach(() => void Object.assign(phone, { native: true, plugin: true, status: async () => ({ secure: false }) }));

  it('is one where Android says so', async () => expect(await deviceHasNoLock()).toBe(true));
  it.each([
    ['a phone with a lock', { status: async () => ({ secure: true }) }],
    ['a browser', { native: false }],
    ['an older app', { plugin: false }],
    ['a check that failed', { status: async () => { throw new Error('x'); } }],
  ])('is not %s', async (_what, set) => {
    Object.assign(phone, set);
    expect(await deviceHasNoLock()).toBe(false);
  });
});
