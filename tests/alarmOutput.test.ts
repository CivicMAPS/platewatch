// Owner 12/12/2026: in the Android app, alarms and warnings play on the native alarm channel at the
// officer's own volume; an older app without it falls back to the web tones.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { feedback, setAlarmOutput } from '../src/lib/feedback';

afterEach(() => setAlarmOutput(null));

describe('native alarm output', () => {
  it('sends alarms and warnings with the officer volume', () => {
    const out = vi.fn(() => Promise.resolve());
    setAlarmOutput(out);
    feedback('alarm', { sound: true, vibrate: true, alertVolume: 40 });
    feedback('warn', { sound: true, vibrate: false });
    expect(out.mock.calls).toEqual([['alarm', 40, true], ['warn', 100, false]]);
  });

  it('keeps shutter, ok and info tones, and anything with sound off, in the web layer', () => {
    const out = vi.fn(() => Promise.resolve());
    setAlarmOutput(out);
    for (const k of ['shutter', 'ok', 'info'] as const) feedback(k, { sound: true, vibrate: true });
    feedback('alarm', { sound: false, vibrate: true });
    expect(out).not.toHaveBeenCalled();
  });

  it('stops using a native output that is not there', async () => {
    const out = vi.fn(() => Promise.reject(new Error('not implemented')));
    setAlarmOutput(out);
    feedback('alarm', { sound: true, vibrate: false });
    await Promise.resolve();
    await Promise.resolve();
    feedback('alarm', { sound: true, vibrate: false });
    expect(out).toHaveBeenCalledTimes(1);
  });
});
