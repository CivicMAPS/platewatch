import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearDiagnostics,
  configureDiagnostics,
  countDiagnostics,
  diagnosticsExport,
  logDiag,
  MAX_EVENTS,
  pruneDiagnostics,
  statsProblems,
} from '../src/lib/diagnostics';

beforeEach(async () => {
  configureDiagnostics(true);
  await clearDiagnostics();
});

describe('field diagnostics', () => {
  it('records events while enabled', async () => {
    await logDiag('capture', { surface: 'default', plate: 'ABC123' });
    await logDiag('record', { ocrPlate: 'ABC12', plate: 'ABC123', corrected: true });
    expect(await countDiagnostics()).toBe(2);
  });

  it('records nothing while disabled', async () => {
    configureDiagnostics(false);
    await logDiag('capture', { surface: 'default' });
    expect(await countDiagnostics()).toBe(0);
  });

  it('exports events in order with a timestamp and the app version', async () => {
    await logDiag('patrol_start', { mode: 'vehicle' });
    await logDiag('sighting', { plate: 'XYZ789' });
    const out = JSON.parse(await (await diagnosticsExport('1.2.3')).text());
    expect(out.appVersion).toBe('1.2.3');
    expect(out.events.map((e: { kind: string }) => e.kind)).toEqual(['patrol_start', 'sighting']);
    expect(typeof out.events[0].t).toBe('number');
    expect(out.events[1].plate).toBe('XYZ789');
  });

  it('exports the build commit and branch (WS6 build traceability)', async () => {
    const out = JSON.parse(await (await diagnosticsExport('1.3.0', { commit: 'abc1234', branch: 'main', number: 205 })).text());
    expect(out.build).toEqual({ commit: 'abc1234', branch: 'main', number: 205 });
  });

  it('keeps only the newest events once the cap is passed', async () => {
    for (let i = 0; i < 5; i++) await logDiag('sample', { i });
    await pruneDiagnostics(3);
    const out = JSON.parse(await (await diagnosticsExport('x')).text());
    expect(out.events.map((e: { i: number }) => e.i)).toEqual([2, 3, 4]);
    expect(MAX_EVENTS).toBeGreaterThan(1000);
  });

  it('clears all events', async () => {
    await logDiag('sample', {});
    await clearDiagnostics();
    expect(await countDiagnostics()).toBe(0);
  });
});

describe('sample heartbeat (field test item 9)', () => {
  it('samples every 30 s, however often it is ticked', async () => {
    const { heartbeat, SAMPLE_INTERVAL_MS } = await import('../src/lib/diagnostics');
    expect(SAMPLE_INTERVAL_MS).toBe(30_000);
    const runs: number[] = [];
    const beat = heartbeat(() => runs.push(1));
    // Timer ticks every 5 s plus native stats events in between, over 505 s (the field-test gap).
    for (let t = 0; t <= 505_000; t += 5_000) { beat.tick(t); beat.tick(t + 1_200); }
    expect(runs.length).toBe(17); // t = 0, 30 s, ... 480 s
  });

  it('still samples when only native stats events arrive (WebView timers throttled)', async () => {
    const { heartbeat } = await import('../src/lib/diagnostics');
    let n = 0;
    const beat = heartbeat(() => n++);
    for (let t = 0; t <= 120_000; t += 2_000) beat.tick(t);
    expect(n).toBe(5);
  });
});

describe('patrol stats windows (field test 2026-12-07 6.3)', () => {
  const window = { seconds: 30, frames: 900, reads: 120, dropped: 30, paced: 750, ocrDone: 120, framesPerMinute: 1800, readsPerMinute: 240 };
  it('accepts frames == reads + dropped + paced with completions of the window\'s own reads', () => {
    expect(statsProblems(window)).toEqual([]);
  });
  it('flags frames that are neither read, dropped nor paced', () => {
    expect(statsProblems({ ...window, paced: 740 })).toEqual(['frames 900 != reads 120 + dropped 30 + paced 740']);
  });
  it('flags more completions than runs started in the window', () => {
    expect(statsProblems({ ...window, ocrDone: 121 })).toEqual(['ocrDone 121 > reads 120']);
  });
  it('keeps the rule of no rates for windows under 5 s', () => {
    const short = { seconds: 2.4, frames: 70, reads: 9, dropped: 1, paced: 60, ocrDone: 9, framesPerMinute: null, readsPerMinute: null };
    expect(statsProblems(short)).toEqual([]);
    expect(statsProblems({ ...short, readsPerMinute: 225 })).toEqual(['rate under 5 s']);
  });
});
