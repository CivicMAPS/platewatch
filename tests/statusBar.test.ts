import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Owner 01/01/2027: the phone's clock and status icons were dark on the navy bar.
const setStyle = vi.fn(async (_: unknown) => undefined);
let native = true;
vi.mock('@capacitor/core', async (original) => {
  const m = await original<typeof import('@capacitor/core')>();
  return { ...m, SystemBars: { setStyle: (o: unknown) => setStyle(o) }, Capacitor: { ...m.Capacitor, isNativePlatform: () => native, isPluginAvailable: () => true } };
});

const load = () => import('../src/lib/statusBar');

beforeEach(() => { vi.resetModules(); setStyle.mockReset().mockResolvedValue(undefined); native = true; });

describe('the status bar icons', () => {
  it('are white on every screen but the amber hot-list pop-up', async () => {
    const { statusIconsFor } = await load();
    expect(statusIconsFor(false, 'light')).toBe('white');
    expect(statusIconsFor(false, 'dark')).toBe('white');
    expect(statusIconsFor(true, 'light')).toBe('dark');
    expect(statusIconsFor(true, 'dark')).toBe('white');
  });

  it('are set for the status bar only, and only when they change', async () => {
    const { setStatusIcons } = await load();
    setStatusIcons('white'); setStatusIcons('white'); setStatusIcons('dark'); setStatusIcons('white');
    expect(setStyle.mock.calls.map(([o]) => o)).toEqual([
      { style: 'DARK', bar: 'StatusBar' }, { style: 'LIGHT', bar: 'StatusBar' }, { style: 'DARK', bar: 'StatusBar' },
    ]);
  });

  it('are tried again after a failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    setStyle.mockRejectedValueOnce(new Error('no activity'));
    const { setStatusIcons } = await load();
    setStatusIcons('white');
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    setStatusIcons('white');
    expect(setStyle).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('are left alone in a browser', async () => {
    native = false;
    const { setStatusIcons } = await load();
    setStatusIcons('white');
    expect(setStyle).not.toHaveBeenCalled();
  });

  it('are set before the first screen, and again with the safety overlay', () => {
    const main = readFileSync('src/main.ts', 'utf8');
    expect(main.indexOf("setStatusIcons('white')")).toBeGreaterThan(0);
    expect(main.indexOf("setStatusIcons('white')")).toBeLessThan(main.indexOf('await app.start()'));
    expect(readFileSync('src/ui/safetyOverlay.ts', 'utf8')).toContain('setStatusIcons(statusIconsFor(');
  });
});
