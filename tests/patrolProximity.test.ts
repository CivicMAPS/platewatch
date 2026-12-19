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

// Owner 18/12/2026 (EnforcementMAPS street bar): the side of the block the handset is on.
import { streetSide } from '../src/lib/patrolProximity';
type S = K & { segment: K['segment'] & { side: string } };
const sided = (id: string, street: string, side: string, a: [number, number], b: [number, number], from = 'First St', to = 'Second St'): S => {
  const base = k(id, street, from, to, a, b);
  return { ...base, segment: { ...base.segment, side } };
};
// Both sides of each block share the centre line (two junctions), as published for Port Phillip.
const blocks = [
  sided('main-north', 'Main St', 'north', [0, 0], [100, 0]),
  sided('main-south', 'Main St', 'south', [0, 0], [100, 0]),
  sided('cross-east', 'First St', 'east', [0, 0], [0, 100], 'Main St', 'North Rd'),
  sided('cross-west', 'First St', 'west', [0, 0], [0, 100], 'Main St', 'North Rd'),
];
const fixAt = (x: number, y: number, accuracy = 4) => ({ ...fix, latitude: y * M, longitude: x * M, accuracy });
const line = (a: [number, number], b: [number, number]) => [{ lat: a[1] * M, lng: a[0] * M }, { lat: b[1] * M, lng: b[0] * M }];

it('names the side from the fix against the centre line, only when the fix is clearly on it', () => {
  expect(streetSide(fixAt(50, -8), line([0, 0], [100, 0]), ['north', 'south'])).toEqual({ side: 'south', metres: 8 });
  expect(streetSide(fixAt(50, 8), line([0, 0], [100, 0]), ['north', 'south'])).toMatchObject({ side: 'north' });
  expect(streetSide(fixAt(7, 50), line([0, 0], [0, 100]), ['east', 'west'])).toMatchObject({ side: 'east' });
  // Within the fix's own accuracy of the centre line, or close to it however precise: not clear.
  expect(streetSide(fixAt(50, -8, 12), line([0, 0], [100, 0]), ['north', 'south'])).toEqual({ side: null, accuracy: 12 });
  expect(streetSide(fixAt(50, 2, 1), line([0, 0], [100, 0]), ['north', 'south'])).toEqual({ side: null, accuracy: 1 });
  // At a corner the handset may be on the cross street.
  expect(streetSide(fixAt(3, -8), line([0, 0], [100, 0]), ['north', 'south'])).toMatchObject({ side: null });
  expect(streetSide(fixAt(105, -8), line([0, 0], [100, 0]), ['north', 'south'])).toMatchObject({ side: null });
  // Nothing to say without a line or a list on a compass side.
  expect(streetSide(fixAt(50, -8), line([0, 0], [100, 0]).slice(0, 1), ['north'])).toBeNull();
  expect(streetSide(fixAt(50, -8), line([0, 0], [100, 0]), ['both'])).toBeNull();
});

it('uses the pair of sides the council labels the block with, whatever its direction', () => {
  // A diagonal street the council labels east and west: the fix south-east of it is on the east side.
  expect(streetSide(fixAt(60, 40), line([0, 0], [100, 100]), ['east', 'west'])).toMatchObject({ side: 'east' });
  expect(streetSide(fixAt(60, 40), line([0, 0], [100, 100]), ['north', 'south'])).toMatchObject({ side: 'south' });
  // One side listed: the other side is still named (the handset may be on the unlisted side).
  expect(streetSide(fixAt(50, 8), line([0, 0], [100, 0]), ['south'])).toMatchObject({ side: 'north' });
});

it('puts the list on the handset\'s side first in Nearby, and none when the side is not clear', () => {
  const r = nearbySegments(blocks, (b) => b.line, fixAt(50, -8), 0, 25)!;
  expect(r.side).toEqual({ side: 'south', metres: 8 });
  expect([...r.mine]).toEqual(['main-south']);
  expect(r.order.slice(0, 2)).toEqual(['main-south', 'main-north']);
  const north = nearbySegments(blocks, (b) => b.line, fixAt(50, 8), 0, 25)!;
  expect(north.order[0]).toBe('main-north');
  const unclear = nearbySegments(blocks, (b) => b.line, fixAt(50, -3, 9), 0, 25)!;
  expect(unclear.side).toEqual({ side: null, accuracy: 9 });
  expect(unclear.mine.size).toBe(0);
});

it('names the side from the street centre line, not from bay positions on either kerb (Codex, PR 118)', () => {
  // Imported bays 10 m either side of the centre line; the handset 5 m north of centre (accuracy 4 m)
  // is south of the north bays but on the north side of the street.
  const bays = [
    { ...sided('main-north', 'Main St', 'north', [0, 10], [100, 10]), centre: line([0, 0], [100, 0]) },
    { ...sided('main-south', 'Main St', 'south', [0, -10], [100, -10]), centre: line([0, 0], [100, 0]) },
  ];
  const r = nearbySegments(bays, (b) => b.line, fixAt(50, 5), 0, 25, (b) => b.centre)!;
  expect(r.side).toEqual({ side: 'north', metres: 5 });
  expect(r.order[0]).toBe('main-north');
  // With no centre line known, the side is not named from the bays.
  const none = nearbySegments(bays, (b) => b.line, fixAt(50, 5), 0, 25, () => null)!;
  expect(none.side).toBeNull();
  expect(none.mine.size).toBe(0);
});
