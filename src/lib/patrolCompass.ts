import { model } from 'geomagnetism';
import { usableHeading } from './patrolMap';

export interface OrientationSample {
  absolute: boolean;
  alpha: number | null;
  beta: number | null;
  gamma: number | null;
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
}

export interface Bearing {
  degrees: number;
  source: 'True' | 'Mag' | 'Device' | 'GPS';
}

const rad = Math.PI / 180;

/** Horizontal projection of the screen's top edge direction in the W3C Z-X-Y rotation.
 * Relative alpha has an arbitrary zero. WebKit instead supplies a clockwise magnetic heading. */
export function deviceAzimuth(event: OrientationSample, angle: number): number | null {
  const { alpha, beta, gamma, webkitCompassHeading: compass, webkitCompassAccuracy: accuracy } = event;
  if (beta == null || gamma == null || ![beta, gamma, angle].every(Number.isFinite)) return null;
  const turn = angle * rad;
  const x = Math.sin(turn) * Math.cos(gamma * rad);
  const y = Math.cos(turn) * Math.cos(beta * rad) + Math.sin(turn) * Math.sin(beta * rad) * Math.sin(gamma * rad);
  // An almost vertical top axis has no stable horizontal direction.
  if (Math.hypot(x, y) < 0.25) return null;
  const offset = Math.atan2(x, y) / rad;
  if (compass != null) {
    if (compass < 0 || compass > 360 || (accuracy != null && (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 30))) return null;
    return usableHeading(compass + offset);
  }
  if (!event.absolute || alpha == null || alpha < 0 || alpha > 360) return null;
  return usableHeading(offset - alpha);
}

/** WMM runs locally, once per position update, never on the sensor hot path. */
export function declination(lat: number, lng: number, date = new Date()): number | null {
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return null;
  try {
    const field = model(date).point([lat, lng]);
    return field.h >= 2000 && Number.isFinite(field.decl) ? field.decl : null;
  } catch { return null; } // Out of model range. Keep magnetic readings labelled.
}

export function facing(degrees: number, magnetic: boolean, correction: number | null): Bearing {
  if (!magnetic) return { degrees, source: 'Device' };
  return correction == null ? { degrees, source: 'Mag' }
    : { degrees: usableHeading(degrees + correction)!, source: 'True' };
}

/** Low pass on the shortest arc. A turn from 359 to 1 must not pass south. */
export function smoothAzimuth(previous: number | null, next: number, elapsed: number) {
  if (previous == null || elapsed > 500) return next;
  const delta = ((next - previous + 540) % 360) - 180;
  return usableHeading(previous + delta * (1 - Math.exp(-elapsed / 100)))!;
}

/** The angle for `degrees` closest to the last one drawn, so an animated needle never spins the long way round. */
export function nearestTurn(previous: number | null, degrees: number): number {
  return previous === null ? degrees : previous + ((((degrees - previous) % 360) + 540) % 360) - 180;
}
