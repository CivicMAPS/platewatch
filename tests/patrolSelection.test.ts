import { expect, it } from 'vitest';
import { nearbyPins, timingSummary } from '../src/lib/patrolSelection';

it('keeps adjacent and coincident timings reachable in nearest order', () => {
  const pins = [42, 0, 0, 44, -10].map((x, id) => ({ id: String(id), x, y: 0 }));
  expect(nearbyPins(pins, '1').map(p => p.id)).toEqual(['1', '2', '4', '0']);
  expect(nearbyPins(pins, 'missing')).toEqual([]);
});

it('never counts down payment-only or closed observations', () => {
  const o = { status: 'active', allowanceEndsAt: 60001, windowEndsAt: 90000 } as const;
  expect(timingSummary(o, 0, 15)).toBe('2 min left');
  expect(timingSummary(o, 60001, 15)).toBe('Allowance elapsed');
  expect(timingSummary({ ...o, paymentOnly: true }, 60001, 15)).toBe('Payment check');
  expect(timingSummary(o, 90000, 15)).toBeNull();
});
