import { expect, it } from 'vitest';
import { nearbyPins, timingSummary } from '../src/lib/patrolSelection';

it('keeps adjacent and coincident timings reachable in nearest order', () => {
  const at = { lat: -37.9, lng: 145 };
  const pins = [0.0002, 0, 0, 0.001].map((dy, id) => ({ id, at: { ...at, lat: at.lat + dy } }));
  expect(nearbyPins(pins, at).map(p => p.id)).toEqual([1, 2, 0]);
  expect(nearbyPins(pins, at, 5).map(p => p.id)).toEqual([1, 2]);
});

it('never counts down payment-only or closed observations', () => {
  const o = { status: 'active', allowanceEndsAt: 60001, windowEndsAt: 90000 } as const;
  expect(timingSummary(o, 0, 15)).toBe('2 min left');
  expect(timingSummary(o, 60001, 15)).toBe('Allowance elapsed');
  expect(timingSummary({ ...o, paymentOnly: true }, 60001, 15)).toBe('Payment check');
  expect(timingSummary(o, 90000, 15)).toBeNull();
});
