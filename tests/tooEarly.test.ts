/** Field test 2026-12-08 item 1.2 (owner): the too-early rescan prompt. */
import { describe, expect, it } from 'vitest';
import { newObservation, resighting } from '../src/lib/engine';
import { tooEarlyEvent, tooEarlyMinutes, tooEarlyRemainingMs, tooEarlyTitle } from '../src/lib/tooEarly';
import { at, r2P, timed } from './fixtures';

const DAY = (h: number, m = 0, s = 0) => at(2026, 12, 8, h, m) + s * 1000;
const r1P = r2P({ id: 'r-1p', code: '1P', limitMinutes: 60, days: [0, 1, 2, 3, 4, 5, 6], startTime: '08:00', endTime: '18:00' });
const seg = timed({ id: 'seg', restrictions: [r1P] });
// First sighting 10:36 → the allowance ends 11:36.
const timing = newObservation({ id: 'o', list: seg, plate: '1WU6DL', scanId: 's', at: DAY(10, 36), instance: { restriction: r1P, start: DAY(8), end: DAY(18) } });

describe('field test 2026-12-08 1.2: too-early rescan', () => {
  it('a rescan at 11:33 of a timing ending at 11:36 → "Expires in 3 min — wait?"', () => {
    const d = resighting(timing, DAY(11, 33));
    const left = tooEarlyRemainingMs(d);
    expect(left).toBe(3 * 60_000);
    expect(tooEarlyTitle(left!)).toBe('Expires in 3 min — wait?');
    expect(tooEarlyEvent('1WU6DL', left!, 'wait')).toEqual({ plate: '1WU6DL', remainingMs: 180_000, choice: 'wait' });
  });

  it('rounds up, and asks nothing at or after the allowance end, for an overstay or a paid-only timing', () => {
    expect(tooEarlyMinutes(59_000)).toBe(1);
    expect(tooEarlyMinutes(61_000)).toBe(2);
    expect(tooEarlyRemainingMs(resighting(timing, DAY(11, 36)))).toBeNull();
    expect(tooEarlyRemainingMs(resighting(timing, DAY(11, 50)))).toBeNull();
    expect(tooEarlyRemainingMs(resighting({ ...timing, paymentOnly: true }, DAY(11, 33)))).toBeNull();
    expect(tooEarlyRemainingMs({ kind: 'timed_new', instance: { restriction: r1P, start: DAY(8), end: DAY(18) } } as never)).toBeNull();
  });
});
