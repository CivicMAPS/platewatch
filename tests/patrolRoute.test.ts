import { expect, it } from 'vitest';
import { planReturns } from '../src/lib/patrolRoute';

const start = { lat: 0, lng: 0 };
const stop = (id: string, metres: number, minutes: number, listId = id) => ({
  id, at: { lat: metres / 111320, lng: 0 },
  observation: { listId, allowanceEndsAt: minutes * 60000, windowEndsAt: 3600000, status: 'active' },
});
it('plans one visit per list, urgent first then closest to the previous return', () => {
  const p = planReturns(start, [stop('near', 10, 20), stop('next', 75, 30), stop('late', 98, 10, 'x'), stop('urgent', 100, 3, 'x')], 0, 15);
  expect(p.ordered.map(s => s.id)).toEqual(['urgent', 'next', 'near']);
  expect(p.legs.map(Math.round)).toEqual([100, 25, 65]);
  expect(p.metres).toBeCloseTo(190);
});
it('excludes payments, closed timings and returns outside the restriction window', () => {
  const s = stop('a', 10, 10);
  expect(planReturns(start, [stop('b', 5, 60), { ...s, observation: { ...s.observation, paymentOnly: true } },
    { ...s, observation: { ...s.observation, status: 'dismissed' } }], 0, 15).ordered).toEqual([]);
});
