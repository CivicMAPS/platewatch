/** Field reliability workplan 17/12/2026, package 8: position quality of a capture. */
import { describe, expect, it } from 'vitest';
import { autoAcceptable, fixText, gradeFix } from '../src/lib/fixQuality';

const T = 1_000_000;
const fix = (accuracy: number, ageMs: number) => ({ accuracy, timestamp: T - ageMs });

describe('package 8: fix grade', () => {
  it('grades on the poorer of accuracy and age', () => {
    expect(gradeFix(fix(3, 1_000), T).grade).toBe('excellent');
    expect(gradeFix(fix(3, 1_500), T)).toMatchObject({ grade: 'acceptable', limitedBy: ['age'] });
    expect(gradeFix(fix(4.9, 500), T)).toMatchObject({ grade: 'acceptable', limitedBy: ['accuracy'] });
    expect(gradeFix(fix(9, 4_000), T)).toMatchObject({ grade: 'review', limitedBy: ['accuracy', 'age'] });
    expect(gradeFix(fix(10.4, 200), T).grade).toBe('refresh');
    expect(gradeFix(null, T)).toMatchObject({ grade: 'refresh', limitedBy: ['missing'] });
  });

  it('replays the field export stale fixes (26, 42 and 61 s): none accepted automatically', () => {
    for (const age of [26_000, 42_000, 61_018]) {
      const q = gradeFix(fix(5.3, age), T);
      expect(q.grade).toBe('refresh');
      expect(autoAcceptable(q)).toBe(false);
    }
  });

  it('never accepts above 5 s or 10 m; a fix produced after the capture counts its distance too', () => {
    expect(autoAcceptable(gradeFix(fix(2, 5_001), T))).toBe(false);
    expect(autoAcceptable(gradeFix(fix(10.1, 0), T))).toBe(false);
    expect(autoAcceptable(gradeFix(fix(9, 4_000), T))).toBe(false);
    expect(autoAcceptable(gradeFix(fix(5, 2_000), T))).toBe(true);
    expect(gradeFix({ accuracy: 2, timestamp: T + 3_000 }, T).grade).toBe('review');
  });

  it('short text for the officer', () => {
    expect(fixText(gradeFix(fix(4.2, 1_234), T))).toBe('±4 m · 1.2 s');
    expect(fixText(gradeFix(undefined, T))).toBe('No position');
  });
});
