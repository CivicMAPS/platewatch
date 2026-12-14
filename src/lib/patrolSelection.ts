import { pinState } from './patrolMap';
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
export function nearbyPins(pins: readonly { id: string; x: number; y: number }[], selected: string) {
  const point = pins.find(p => p.id === selected);
  if (!point) return [];
  const distance = (p: typeof point) => Math.hypot(p.x - point.x, p.y - point.y);
  return pins.filter(p => Math.abs(p.x - point.x) < 44 && Math.abs(p.y - point.y) < 44)
    .sort((a, b) => distance(a) - distance(b));
}
