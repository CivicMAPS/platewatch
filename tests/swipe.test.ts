import { describe, expect, it } from 'vitest';
import { swipeOf } from '../src/ui/backStep';

describe('swipes between pages (owner 31/12/2026)', () => {
  it('left to right is back, right to left is forward', () => {
    expect(swipeOf(140, 10, 250)).toBe('back');
    expect(swipeOf(-140, -10, 250)).toBe('forward');
  });
  it('a scroll, a tap or a slow drag is not a swipe', () => {
    expect(swipeOf(90, 80, 250)).toBeNull();
    expect(swipeOf(20, 0, 80)).toBeNull();
    expect(swipeOf(200, 0, 1500)).toBeNull();
  });
});
