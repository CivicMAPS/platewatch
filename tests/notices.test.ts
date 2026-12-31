/** Owner 31/12/2026 (docs/plans/NOTIFICATIONS-AND-CONSOLE-BRIEF.md, A): what a notification opens, and how long it is kept. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let held: Map<string, string>;
let limit = Infinity;
const open = async () => { vi.resetModules(); return import('../src/ui/notices'); };

beforeEach(() => {
  held = new Map();
  limit = Infinity;
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => held.get(k) ?? null,
    setItem: (k: string, v: string) => { if (v.length > limit) throw new Error('quota'); held.set(k, v); },
    removeItem: (k: string) => held.delete(k),
  });
  vi.useFakeTimers({ now: Date.parse('2026-12-31T05:00:00Z'), toFake: ['Date'] });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('notifications', () => {
  it('open the page, the one list, or Lists showing several; a plain message opens nothing', async () => {
    const { notices, noticePath } = await open();
    expect(noticePath(notices.add('Update', 'info', { to: '/settings/updates' }))).toBe('/settings/updates');
    expect(noticePath(notices.add('One', 'success', { lists: ['a'] }))).toBe('/list/a');
    const several = notices.add('Two', 'success', { lists: ['a', 'b'] });
    expect(noticePath(several)).toBe(`/lists?only=${several.id}`);
    expect(notices.get(several.id)?.lists).toEqual(['a', 'b']);
    expect(noticePath(notices.add('Record deleted.', 'success'))).toBeNull();
    expect(noticePath(notices.add('None', 'info', { lists: [] }))).toBeNull();
  });

  it('are kept over a restart for 24 hours, unread ones still counted, and ids never repeat', async () => {
    const first = await open();
    first.notices.add('Old', 'info');
    vi.setSystemTime(Date.now() + 23 * 3_600_000);
    const recent = first.notices.add('Recent', 'info', { lists: ['a', 'b'] });
    vi.setSystemTime(Date.now() + 2 * 3_600_000);
    const { notices } = await open();
    expect(notices.all().map((n) => n.message)).toEqual(['Recent']);
    expect(notices.unread()).toBe(1);
    expect(notices.get(recent.id)?.lists).toEqual(['a', 'b']);
    // The handset's clock went back: the next id still moves on.
    vi.setSystemTime(Date.now() - 3 * 3_600_000);
    expect(notices.add('Next', 'info').id).toBeGreaterThan(recent.id);
    notices.clear();
    expect((await open()).notices.all()).toEqual([]);
  });

  it('a later message about the same thing replaces the first, and goes once dealt with', async () => {
    const { notices } = await open();
    notices.add('ABC123 · 701', 'info', { key: 'alert:s1' });
    notices.add('Other', 'info');
    notices.add('ABC123 · 701', 'info', { key: 'alert:s1' });
    expect(notices.all().map((n) => n.message)).toEqual(['ABC123 · 701', 'Other']);
    expect(notices.unread()).toBe(2);
    notices.drop('alert:s1');
    expect(notices.all().map((n) => n.message)).toEqual(['Other']);
    expect(notices.unread()).toBe(1);
  });

  it('a full or unreadable store never stops a message', async () => {
    held.set('platewatch.notices.v1', '{bad');
    const { notices } = await open();
    notices.add('Before', 'info');
    limit = 400;
    notices.add('Big', 'info', { lists: Array.from({ length: 100 }, (_, i) => `list-${i}`) });
    expect(notices.all()).toHaveLength(2);
    expect((await open()).notices.all()).toEqual([]);
  });
});
