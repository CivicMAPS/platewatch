import { describe, expect, it, vi } from 'vitest';

// Field test 12/12/2026: a Capacitor plugin is a Proxy that answers every property, `then` included,
// with a native call that never runs the promise callbacks. This stands in for it.
const notifyAppReady = vi.fn(() => Promise.resolve());
const current = vi.fn(() => Promise.resolve({ bundle: { version: 'builtin', status: 'success' }, native: '1.4.0' }));
const proxy = new Proxy({}, {
  get: (_t, prop) => (prop === 'notifyAppReady' ? notifyAppReady : prop === 'current' ? current : () => new Promise(() => {})),
});
vi.mock('@capgo/capacitor-updater', () => ({ CapacitorUpdater: proxy }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
  registerPlugin: () => ({}),
}));
const logged: { kind: string; data: unknown }[] = [];
vi.mock('../src/lib/diagnostics', () => ({ logDiagAlways: (kind: string, data: unknown) => { logged.push({ kind, data }); return Promise.resolve(); } }));

describe('markAppReady with the Capacitor plugin proxy', () => {
  it('reaches the plugin and reports the app ready instead of stalling on the proxy', async () => {
    const { markAppReady } = await import('../src/lib/appUpdate');
    await markAppReady();
    expect(notifyAppReady).toHaveBeenCalledTimes(1);
    expect(logged.map((e) => e.kind)).toEqual(['update_launch_start', 'update_launch']);
  }, 2_000);
});
