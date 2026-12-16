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

// Owner 16/12/2026: Nearby is the segment the handset is on, its from and to streets, and adjoining segments.
import { nearbySegments } from '../src/lib/patrolProximity';
const M = 1 / 111320;
type K = { id: string; segment: { street: string; fromStreet: string; toStreet: string }; line: { lat: number; lng: number }[] };
const k = (id: string, street: string, fromStreet: string, toStreet: string, a: [number, number], b: [number, number]): K =>
  ({ id, segment: { street, fromStreet, toStreet }, line: [{ lat: a[1] * M, lng: a[0] * M }, { lat: b[1] * M, lng: b[0] * M }] });
// A grid in metres (x east, y north): Main St runs east through First St (x=0) and Second St (x=100).
const grid = [
  k('main-n', 'Main St', 'First St', 'Second St', [0, 0], [100, 0]),
  k('main-s', 'Main Street', 'Second Street', 'First Street', [0, -1], [100, -1]),
  k('main-w', 'Main St', 'Zero St', 'First St', [-100, 0], [0, 0]),
  k('main-e', 'Main St', 'Second St', 'Third St', [100, 0], [200, 0]),
  k('first-n', 'First St', 'Main St', 'North Rd', [0, 0], [0, 100]),
  k('second-s', 'Second St', 'South Rd', 'Main St', [100, -100], [100, 0]),
  k('far', 'Main St', 'Third St', 'Fourth St', [200, 0], [300, 0]),
  k('parallel', 'North Rd', 'First St', 'Second St', [0, 100], [100, 100]),
];
const at = (x: number, y: number, accuracy = 5, now = 0) => nearbySegments(grid, (g) => g.line, { ...fix, latitude: y * M, longitude: x * M, accuracy }, now, 25);

it('puts the segment the handset is on first, then its from, to and adjoining segments only', () => {
  const r = at(50, 3)!;
  expect(r.on.id).toBe('main-n');
  expect([...r.onIds].sort()).toEqual(['main-n', 'main-s']);
  expect([...r.relatedIds].sort()).toEqual(['first-n', 'main-e', 'main-w', 'second-s']);
  expect(r.order.slice(0, 2).sort()).toEqual(['main-n', 'main-s']);
  expect(r.ids.has('far')).toBe(false);
  expect(r.ids.has('parallel')).toBe(false);
});

it('moves with the handset from segment to segment', () => {
  expect(at(150, 2)!.on.id).toBe('main-e');
  expect([...at(150, 2)!.relatedIds]).toContain('far');
  expect(at(2, 60)!.on.id).toBe('first-n');
  expect([...at(2, 60)!.relatedIds].sort()).toEqual(['main-n', 'main-s', 'main-w', 'parallel']);
});

it('pauses without a fresh, usable fix or a kerb within reach', () => {
  expect(at(50, 3, 51)).toBeNull();
  expect(at(50, 3, 40)).not.toBeNull();
  expect(at(50, 3, 5, 15001)).toBeNull();
  expect(at(50, 500)).toBeNull();
});
