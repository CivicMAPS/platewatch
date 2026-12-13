// 1.6.0: one action alert at a time; later ones wait (hot list first) while the camera keeps reading.
import { describe, expect, it } from 'vitest';
import type { AlertSpec, ConfirmSpec } from '../src/lib/patrolAlert';
import { PatrolAlerts } from '../src/lib/patrolRun';

const spec = (id: string, tone: AlertSpec['tone'] = 'alert'): AlertSpec => ({ id, plate: id.toUpperCase(), title: tone === 'hot' ? 'Hot list' : '701 · Overstay', detail: '', tone, buttons: [] });

function harness() {
  const shown: string[] = [];
  const confirmed: string[] = [];
  let closes = 0;
  const alerts = new PatrolAlerts<{ n: string }>({
    show: async (s) => void shown.push(s.id),
    close: async () => void closes++,
    confirm: async (c: ConfirmSpec) => void confirmed.push(c.plate),
  });
  return { alerts, shown, confirmed, closes: () => closes };
}

describe('PatrolAlerts', () => {
  it('shows one alert at a time; the next waits until the run resumes', async () => {
    const h = harness();
    await h.alerts.raise(spec('a'), { n: 'a' });
    await h.alerts.raise(spec('b'), { n: 'b' });
    expect(h.shown).toEqual(['a']);
    expect(h.alerts.pending).toBe(1);
    expect(await h.alerts.answer('a', 'dismiss_offence')).toEqual({ n: 'a' });
    expect(h.closes()).toBe(1);
    // Answered, but the run is held until resume (a result screen may be open).
    expect(h.alerts.paused).toBe(true);
    expect(h.shown).toEqual(['a']);
    await h.alerts.resume();
    expect(h.shown).toEqual(['a', 'b']);
  });

  it('a hot-list alert goes ahead of waiting parking alerts, after earlier hot ones', async () => {
    const h = harness();
    await h.alerts.raise(spec('p1'), { n: 'p1' });
    await h.alerts.raise(spec('p2'), { n: 'p2' });
    await h.alerts.raise(spec('h1', 'hot'), { n: 'h1' });
    await h.alerts.raise(spec('h2', 'hot'), { n: 'h2' });
    for (const id of ['p1', 'h1', 'h2', 'p2']) {
      expect(h.alerts.current?.id).toBe(id);
      await h.alerts.answer(id, 'dismiss_offence');
      await h.alerts.resume();
    }
    expect(h.shown).toEqual(['p1', 'h1', 'h2', 'p2']);
    expect(h.alerts.paused).toBe(false);
  });

  it('ignores a stale or repeated answer and a repeated alert', async () => {
    const h = harness();
    await h.alerts.raise(spec('a'), { n: 'a' });
    await h.alerts.raise(spec('a'), { n: 'a' });
    expect(h.alerts.pending).toBe(0);
    expect(await h.alerts.answer('zzz', 'issue')).toBeUndefined();
    expect(await h.alerts.answer('a', 'issue')).toEqual({ n: 'a' });
    expect(await h.alerts.answer('a', 'issue')).toBeUndefined();
  });

  it('confirmations never stack on a paused run', async () => {
    const h = harness();
    expect(await h.alerts.confirm({ plate: 'OK1', text: 'Permit valid' })).toBe(true);
    await h.alerts.raise(spec('a'), { n: 'a' });
    expect(await h.alerts.confirm({ plate: 'OK2', text: 'Permit valid' })).toBe(false);
    expect(h.confirmed).toEqual(['OK1']);
  });

  it('retargets an alert to the kept capture of a merged car, and forgets dropped ones', async () => {
    const h = harness();
    const a = { n: 'a' }, b = { n: 'b' }, kept = { n: 'kept' };
    await h.alerts.raise(spec('a'), a);
    await h.alerts.raise(spec('b'), b);
    h.alerts.retarget((x) => x === a, kept);
    h.alerts.forget((x) => x === b);
    expect(h.alerts.pending).toBe(0);
    expect(await h.alerts.answer('a', 'issue')).toBe(kept);
  });

  it('reset drops everything when the run ends', async () => {
    const h = harness();
    await h.alerts.raise(spec('a'), { n: 'a' });
    await h.alerts.raise(spec('b'), { n: 'b' });
    h.alerts.reset();
    expect(h.alerts.paused).toBe(false);
    expect(h.alerts.pending).toBe(0);
    expect(h.alerts.current).toBeNull();
  });
});

describe('alert volume (officer setting)', () => {
  it('scales 0–100 to a level; older settings without one play at full level', async () => {
    const { volumeLevel } = await import('../src/lib/feedback');
    const { DEFAULT_SETTINGS } = await import('../src/lib/types');
    expect(volumeLevel(undefined)).toBe(1);
    expect(volumeLevel(0)).toBe(0);
    expect(volumeLevel(40)).toBeCloseTo(0.4);
    expect(volumeLevel(250)).toBe(1);
    expect(DEFAULT_SETTINGS.alertVolume).toBe(80);
  });
});
