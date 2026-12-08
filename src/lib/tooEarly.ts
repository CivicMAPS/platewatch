/**
 * Field test 2026-12-08 item 1.2 (owner): a rescan of an open timing before its allowance ends
 * shows "Expires in N min — wait?" with Wait (discard this read: nothing is recorded) or Record
 * anyway (within allowance, as before). Recording is never blocked. In patrol it shows at review.
 * (8 Dec: the 15-min heads-up brought the officer back 2–4 min before the allowances ended, so all
 * 9 rescans were within allowance and no overstay could be caught.)
 */
import type { Decision } from './engine';

/** Time left on the timing when this decision is a too-early rescan; null otherwise. */
export function tooEarlyRemainingMs(d: Decision): number | null {
  if (d.kind !== 'timed_resighting' || d.overstay || d.observation.paymentOnly) return null;
  return d.remainingMs > 0 ? d.remainingMs : null;
}

/** Whole minutes left, rounded up (59 s → 1 min). */
export const tooEarlyMinutes = (remainingMs: number): number => Math.max(1, Math.ceil(remainingMs / 60_000));

export const tooEarlyTitle = (remainingMs: number): string => `Expires in ${tooEarlyMinutes(remainingMs)} min — wait?`;

/** The `too_early` diagnostics event. */
export const tooEarlyEvent = (plate: string, remainingMs: number, choice: 'wait' | 'record') => ({ plate, remainingMs, choice });
