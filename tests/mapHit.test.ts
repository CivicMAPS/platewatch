import { describe, expect, it } from 'vitest';
import { nearestPin } from '../src/lib/mapHit';

describe('nearestPin', () => {
  it('opens the dot under the tap when a neighbour’s larger hit area overlaps it', () => {
    // History map: an earlier scan 10–12 px from a stack of scans drawn on top of it.
    const pins = [
      { id: 'GPSMAP3', x: 435, y: 374 },
      { id: 'stacked', x: 445, y: 386 },
    ];
    expect(nearestPin(pins, 435, 374)).toBe('GPSMAP3');
    expect(nearestPin(pins, 446, 387)).toBe('stacked');
  });

  it('keeps the first pin drawn when pins share a position', () => {
    expect(nearestPin([{ id: 'a', x: 10, y: 10 }, { id: 'b', x: 10, y: 10 }], 12, 9)).toBe('a');
  });

  it('returns undefined when there are no pins', () => {
    expect(nearestPin([], 0, 0)).toBeUndefined();
  });
});
