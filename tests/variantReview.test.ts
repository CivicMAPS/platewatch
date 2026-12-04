import { describe, expect, it } from 'vitest';
import { variantCheck } from '../src/lib/patrol';
import { reviewRect } from '../src/lib/image';

describe('variant review (field test item 8)', () => {
  it('records the readings shown and which one the officer kept', () => {
    expect(variantCheck(['DSD208', 'DSD200'], 'DSD208')).toEqual({ shown: ['DSD208', 'DSD200'], kept: 'DSD208', choice: 'primary' });
    expect(variantCheck(['DSD208', 'DSD200'], 'DSD200')).toEqual({ shown: ['DSD208', 'DSD200'], kept: 'DSD200', choice: 'variant' });
    expect(variantCheck(['1DD52V', '1DD52Y'], '1DD52W')?.choice).toBe('typed');
    expect(variantCheck(['ABC123'], 'ABC123')).toBeUndefined();
  });

  it('the review crop shows the whole plate around the tight text box, within the frame', () => {
    const frame = { width: 1440, height: 2560 };
    const r = reviewRect({ x: 500, y: 1200, width: 400, height: 100 }, frame);
    expect(r).toEqual({ x: 420, y: 1120, width: 560, height: 260 });
    // Near the edge: clamped, never outside the frame.
    const e = reviewRect({ x: 10, y: 5, width: 400, height: 100 }, frame);
    expect(e.x).toBe(0);
    expect(e.y).toBe(0);
    expect(e.x + e.width).toBeLessThanOrEqual(frame.width);
  });
});
