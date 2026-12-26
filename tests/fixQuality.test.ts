/** Field reliability workplan 17/12/2026, package 8: position quality of a capture. */
import { describe, expect, it } from 'vitest';
import { autoAcceptable, fixesAcceptable, fixText, gradeFix } from '../src/lib/fixQuality';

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
    expect(autoAcceptable(gradeFix(null, T))).toBe(false);
    expect(gradeFix({ accuracy: 2, timestamp: T + 3_000 }, T).grade).toBe('review');
  });

  it('accepts a plate read up to 10 m on a fresh fix, a permit matched to its address only up to 5 m (owner 26/12/2026)', () => {
    expect(autoAcceptable(gradeFix(fix(6.4, 600), T))).toBe(true);
    expect(autoAcceptable(gradeFix(fix(10, 2_000), T))).toBe(true);
    expect(autoAcceptable(gradeFix(fix(10, 2_001), T))).toBe(false);
    expect(autoAcceptable(gradeFix(fix(6.4, 600), T), true)).toBe(false);
    expect(autoAcceptable(gradeFix(fix(5, 2_000), T), true)).toBe(true);
    // The grade itself, shown and logged, is unchanged.
    expect(gradeFix(fix(6.4, 600), T).grade).toBe('review');
  });

  it('checks the record saved at the read as well as the capture that replaced it (PR #186 review)', () => {
    const at = (accuracy: number, ageMs = 500) => gradeFix(fix(accuracy, ageMs), T);
    expect(fixesAcceptable(at(8), { fix: at(15) })).toBe(false);
    expect(fixesAcceptable(at(15), { fix: at(8) })).toBe(false);
    expect(fixesAcceptable(at(8), { fix: at(8, 2_500) })).toBe(false);
    expect(fixesAcceptable(at(8), { fix: at(4) })).toBe(true);
    // A permit matched to its address: 5 m for both.
    expect(fixesAcceptable(at(4), { fix: at(8), byAddress: true })).toBe(false);
    expect(fixesAcceptable(at(8), { fix: at(4), byAddress: true })).toBe(false);
    expect(fixesAcceptable(at(4), { fix: at(4), byAddress: true })).toBe(true);
    // Not known: the officer decides.
    expect(fixesAcceptable(at(4), {})).toBe(false);
    expect(fixesAcceptable(at(4), undefined)).toBe(false);
  });

  it('short text for the officer', () => {
    expect(fixText(gradeFix(fix(4.2, 1_234), T))).toBe('±4 m · 1.2 s');
    expect(fixText(gradeFix(undefined, T))).toBe('No position');
  });
});
