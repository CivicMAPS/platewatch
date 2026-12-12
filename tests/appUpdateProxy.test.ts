import { describe, expect, it, vi } from 'vitest';

// Field test 12/12/2026: a Capacitor plugin is a Proxy that answers every property, `then` included,
// with a native call that never runs the promise callbacks. This stands in for it.
const notifyAppReady = vi.fn(() => Promise.resolve());
const current = vi.fn(() => Promise.resolve({ bundle: { version: 'builtin', status: 'success' }, native: '1.4.0' }));
let next: { id: string; version: string; status: string } | null = null;
const setBundle = vi.fn(() => Promise.resolve());
const answers: Record<string, unknown> = {
  notifyAppReady, current, set: setBundle,
  getFailedUpdate: () => Promise.resolve(null),
  getNextBundle: () => Promise.resolve(next),
};
const proxy = new Proxy({}, {
  get: (_t, prop) => answers[prop as string] ?? (() => new Promise(() => {})),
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
    expect(setBundle).not.toHaveBeenCalled();
  }, 2_000);

  it('applies a staged newer bundle at launch (field test 12/12/2026: not applied on close)', async () => {
    logged.length = 0;
    next = { id: 'mZXWjNU1kA', version: String((__APP_BUILD__.number ?? 0) + 3), status: 'pending' };
    const { markAppReady } = await import('../src/lib/appUpdate');
    await markAppReady();
    expect(setBundle).toHaveBeenCalledWith({ id: 'mZXWjNU1kA' });
    expect(logged.map((e) => e.kind)).toContain('update_apply');
  }, 2_000);
});
