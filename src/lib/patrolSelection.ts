import { pinState, within } from './patrolMap';
import type { LatLng } from './segmentPosition';
import type { Observation } from './types';

type Timing = Pick<Observation, 'status' | 'paymentOnly' | 'allowanceEndsAt' | 'windowEndsAt'>;

export function timingSummary(timing: Timing, now: number, leadMinutes: number) {
  const state = pinState(timing, now, leadMinutes);
  if (!state) return null;
  if (timing.paymentOnly) return 'Payment check';
  if (state === 'lapsed') return 'Allowance elapsed';
  return `${Math.ceil((timing.allowanceEndsAt - now) / 60000)} min left`;
}

/** Include adjacent pins in the chooser so a larger target never traps a covered pin. */
export function nearbyPins<T extends { at: LatLng }>(pins: readonly T[], point: LatLng, radius = 40) {
  const scale = Math.cos(point.lat * Math.PI / 180);
  const distance = (p: T) => Math.hypot(p.at.lat - point.lat, (p.at.lng - point.lng) * scale);
  return pins.filter((pin) => within(pin.at, point, radius)).sort((a, b) => distance(a) - distance(b));
}
