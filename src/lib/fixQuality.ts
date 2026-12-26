/**
 * Position quality of a capture (field reliability workplan 17/12/2026, package 8). The field
 * export of 16–17 December had automatic sightings on fixes 5–61 s old, and reported accuracy up
 * to 22 m, with no grade applied before a capture was accepted unseen.
 *
 * A fix is graded on its reported accuracy and on its age at the capture, and the poorer of the two
 * wins:
 * - excellent: ≤ 3 m and ≤ 1 s;
 * - acceptable: ≤ 5 m and ≤ 2 s;
 * - review: ≤ 10 m and ≤ 5 s (the officer confirms the position);
 * - refresh: worse, or no fix: refresh the position. The scan is kept while it waits, and needs an
 *   explicit resolution if the refresh fails.
 * A confident plate read may be accepted without the officer on a fix of up to 10 m and 2 s (owner
 * 26/12/2026): the officer selects the segment, so the fix does not decide the plate. A permit that
 * rests on its registered address being here still needs 5 m and 2 s.
 * Reported accuracy is the device's own estimate: it does not measure where the vehicle is, or
 * prove the kerb side.
 */
import type { GeoFix } from './types';

export type FixGrade = 'excellent' | 'acceptable' | 'review' | 'refresh';

const ORDER: readonly FixGrade[] = ['excellent', 'acceptable', 'review', 'refresh'];

/** Bounds per grade: [metres, milliseconds]. */
export const FIX_BOUNDS: Readonly<Record<Exclude<FixGrade, 'refresh'>, readonly [number, number]>> = {
  excellent: [3, 1_000],
  acceptable: [5, 2_000],
  review: [10, 5_000],
};

export interface FixQuality {
  grade: FixGrade;
  /** Reported accuracy (m) and fix age at the capture (ms); null without a fix. */
  accuracy: number | null;
  ageMs: number | null;
  /** What limited the grade: the accuracy, the age, both, or no fix. */
  limitedBy: ('accuracy' | 'age' | 'missing')[];
}

const gradeOf = (value: number, index: 0 | 1): FixGrade => {
  for (const g of ['excellent', 'acceptable', 'review'] as const) if (value <= FIX_BOUNDS[g][index]) return g;
  return 'refresh';
};

/**
 * The grade of `fix` for a capture at `capturedAt`. Age counts either way: a fix produced after the
 * capture is as far from the moment of the scan as one produced before it.
 */
export function gradeFix(fix: Pick<GeoFix, 'accuracy' | 'timestamp'> | null | undefined, capturedAt: number): FixQuality {
  if (!fix || !Number.isFinite(fix.accuracy) || !Number.isFinite(fix.timestamp)) return { grade: 'refresh', accuracy: null, ageMs: null, limitedBy: ['missing'] };
  const ageMs = Math.abs(capturedAt - fix.timestamp);
  const byAccuracy = gradeOf(fix.accuracy, 0);
  const byAge = gradeOf(ageMs, 1);
  const grade = ORDER[Math.max(ORDER.indexOf(byAccuracy), ORDER.indexOf(byAge))]!;
  const limitedBy: FixQuality['limitedBy'] = [];
  if (byAccuracy === grade && grade !== 'excellent') limitedBy.push('accuracy');
  if (byAge === grade && grade !== 'excellent') limitedBy.push('age');
  return { grade, accuracy: fix.accuracy, ageMs, limitedBy };
}

/** Limits for accepting a capture without the officer: [metres, milliseconds]. */
const ACCEPT_READ: readonly [number, number] = [FIX_BOUNDS.review[0], FIX_BOUNDS.acceptable[1]];
const ACCEPT_ADDRESS = FIX_BOUNDS.acceptable;

/**
 * May a capture with this fix be accepted without the officer? `byAddress`: it was recorded because
 * the position matched the permit's registered address, so the stricter accuracy applies.
 */
export function autoAcceptable(q: Pick<FixQuality, 'accuracy' | 'ageMs'>, byAddress = false): boolean {
  const [metres, ms] = byAddress ? ACCEPT_ADDRESS : ACCEPT_READ;
  return q.accuracy !== null && q.ageMs !== null && q.accuracy <= metres && q.ageMs <= ms;
}

/** The position a record was saved with at the read, kept beside its id. */
export interface SavedFix { fix?: Pick<FixQuality, 'accuracy' | 'ageMs'>; byAddress?: boolean }

/**
 * May a capture be accepted with the record saved at its read? A later shutter capture of the same car
 * takes over the earlier record (PR #186 review), so the saved evidence must pass as well as the
 * capture's own fix. A record without its fix goes to the officer.
 */
export function fixesAcceptable(capture: Pick<FixQuality, 'accuracy' | 'ageMs'>, saved: SavedFix | undefined): boolean {
  return !!saved?.fix && autoAcceptable(saved.fix, saved.byAddress) && autoAcceptable(capture, saved.byAddress);
}

/** Short text for the officer: "±4 m · 1.2 s". */
export function fixText(q: FixQuality): string {
  if (q.accuracy === null || q.ageMs === null) return 'No position';
  return `±${Math.round(q.accuracy)} m · ${(q.ageMs / 1000).toFixed(1)} s`;
}
