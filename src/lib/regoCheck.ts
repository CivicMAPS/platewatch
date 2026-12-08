/**
 * Field test 2026-12-08 item 4: a manual patrol capture with no plate read is not queued. The
 * officer gets a "No plate read" alert: Dismiss, or VIN, which opens the registration check of the
 * patrol area's state (configured in src/data/registration-checks.json).
 */
import checks from '../data/registration-checks.json';

export interface RegoCheck {
  url: string;
  /** Android app opened instead of the URL when it is installed (QLD's Check Rego). */
  androidPackage?: string;
}

const table = checks.states as Record<string, RegoCheck | null>;

/** The registration check for a state, or null when none is configured. */
export function regoCheckFor(state: string | undefined): RegoCheck | null {
  const c = table[(state ?? '').trim().toUpperCase()];
  return c?.url ? { url: c.url, ...(c.androidPackage ? { androidPackage: c.androidPackage } : {}) } : null;
}

export type NoReadChoice = 'dismiss' | 'vin';

/** True for a capture that must not be queued: the officer's shutter press with no plate read. */
export const isEmptyManualCapture = (s: { manual?: boolean; plate: string }): boolean => !!s.manual && !s.plate.trim();

/** The `no_read` diagnostics event. */
export const noReadEvent = (choice: NoReadChoice, state: string | undefined): { choice: NoReadChoice; state: string } =>
  ({ choice, state: (state ?? '').toUpperCase() });
