import { expect, it } from 'vitest';
import { nearbyWork } from '../src/lib/patrolProximity';

const fix = { latitude: 0, longitude: 0, timestamp: 0, accuracy: 5, altitude: null, heading: null, speed: null, altitudeAccuracy: null };
const query = (distances: number[], now = 0, accuracy = 5) => nearbyWork(
  distances.map(d => ({ id: String(d), d })), s => [{ lat: s.d / 111320, lng: 0 }], { ...fix, accuracy }, now, 25,
);

it('keeps both kerbs available at a corner and never guesses a side', () => {
  expect(query([5, 2])?.unique).toBeNull();
  expect(query([1, 11])?.unique).toBeNull();
  expect(query([9])?.unique).toBeNull();
  expect(query([20, 2, 101])?.unique?.id).toBe('2');
  expect([...query([20, 2, 101])!.ids]).toEqual(['2', '20']);
});

it('suspends filtering on stale, future or imprecise locations', () => {
  expect(query([1], 15001)).toBeNull();
  expect(query([1], -1)).toBeNull();
  expect(query([1], 0, 26)).toBeNull();
  expect(query([1], 0, NaN)).toBeNull();
});
