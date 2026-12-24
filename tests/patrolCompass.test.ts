import { expect, it } from 'vitest';
import { declination, deviceAzimuth, facing, nearestTurn, smoothAzimuth } from '../src/lib/patrolCompass';

const flat = { absolute: true, alpha: 0, beta: 0, gamma: 0 };

it('measures the screen top clockwise from north across rotations and tilt', () => {
  expect(deviceAzimuth(flat, 0)).toBe(0);
  expect(deviceAzimuth({ ...flat, alpha: 270, beta: 50 }, 0)).toBe(90);
  expect(deviceAzimuth({ ...flat, alpha: 90 }, 90)).toBeCloseTo(0);
  expect(deviceAzimuth(flat, 270)).toBeCloseTo(270);
  expect(deviceAzimuth(flat, 180)).toBeCloseTo(180);
  expect(deviceAzimuth({ ...flat, beta: 90 }, 0)).toBeNull();
  expect(deviceAzimuth({ ...flat, gamma: 90 }, 90)).toBeNull();
});

it('rejects relative, missing and unreliable samples, preserving zero', () => {
  const relative = { ...flat, absolute: false };
  expect(deviceAzimuth(relative, 0)).toBeNull();
  expect(deviceAzimuth({ ...flat, alpha: null }, 0)).toBeNull();
  expect(deviceAzimuth({ ...flat, alpha: NaN }, 0)).toBeNull();
  const apple = { ...relative, webkitCompassHeading: 0 };
  expect(deviceAzimuth(apple, 0)).toBe(0);
  for (const webkitCompassAccuracy of [-1, 45]) expect(deviceAzimuth({ ...apple, webkitCompassAccuracy }, 0)).toBeNull();
});

it('applies local magnetic variation only for known magnetic inputs', () => {
  const east = declination(-37.9, 144.95, new Date('2026-12-15'));
  expect(east).toBeCloseTo(12, 0);
  expect(facing(355, true, 12)).toEqual({ degrees: 7, source: 'True' });
  expect(facing(355, false, 12)).toEqual({ degrees: 355, source: 'Device' });
  expect(facing(355, true, null).source).toBe('Mag');
  expect(declination(0, 0, new Date('2040-01-01'))).toBeNull();
});

it('smooths either direction through north and resets after a gap', () => {
  expect(smoothAzimuth(359, 1, 100)).toBeCloseTo(0.264, 2);
  expect(smoothAzimuth(1, 359, 100)).toBeCloseTo(359.736, 2);
  expect(smoothAzimuth(90, 180, 1000)).toBe(180);
});

it('turns the needle the short way round, through north and after several turns', () => {
  expect(nearestTurn(null, 350)).toBe(350);
  expect(nearestTurn(350, 10)).toBe(370);
  expect(nearestTurn(370, 350)).toBe(350);
  expect(nearestTurn(5, 355)).toBe(-5);
  expect(nearestTurn(-725, 0)).toBe(-720);
});
