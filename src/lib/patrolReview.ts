/**
 * Owner 13/12/2026 (1.6.0 field test): a timing started at the read (Q4) whose plate was never
 * reviewed (the app was closed with the review queue open) comes back for review on the next start.
 * The review queue lives in memory, so each timing started at the read is noted here until its
 * plate is reviewed; what is left on the next start is reviewed from the saved evidence photo.
 */
import { db, deleteKv, getKvsByPrefix, getObservation, getScan, putKv, saveScan } from './db';
import { logDiag } from './diagnostics';
import type { Decision } from './engine';
import type { Observation, ScanRecord } from './types';

const PREFIX = 'patrolReview:';

interface ReviewCapture {
  scanId: string;
  listId: string;
  plate: string;
  /** The reading as made (before the plate rules' clean-up). */
  raw: string;
  /** Capture time. */
  at: number;
  /** The plate in the patrol frame, in that frame's pixels. */
  box: { x: number; y: number; width: number; height: number };
  frameWidth: number;
  frameHeight: number;
  state?: string;
  stateSource?: 'ocr' | 'inferred' | 'officer';
  badge?: string;
  variants?: string[];
  votes?: Record<string, number>;
}

export type PatrolReviewEntry = ReviewCapture & (
  | { observationId: string; decision: Extract<Decision, { kind: 'timed_new' }> }
  | { observationId: null; permit: true }
);

export function canRecordAtRead(requireLocation: boolean, location: unknown): boolean {
  return !requireLocation || !!location;
}

export const rememberForReview = (e: PatrolReviewEntry): Promise<void> => putKv(PREFIX + e.scanId, e);

export const reviewed = (scanId: string): Promise<void> => deleteKv(PREFIX + scanId);

export const awaitingReview = (): Promise<PatrolReviewEntry[]> => getKvsByPrefix<PatrolReviewEntry>(PREFIX);

/** A timing started at the read: the capture and timing it made, and the plate it was made for. */
export interface TimingAtRead { scanId: string; observationId: string; plate: string }

/**
 * Close a timing started at the read whose plate was corrected, dismissed, merged or suppressed.
 * A timing that was seen again since (a later sighting belongs to it) or is no longer running is
 * left for the officer. Says whether the timing was reset, so `rt_recheck` reports what happened
 * (PR #148 review).
 */
export async function voidTimingAtRead(auto: TimingAtRead, why: string): Promise<boolean> {
  await reviewed(auto.scanId).catch(() => undefined);
  const [scan, obs] = await Promise.all([getScan(auto.scanId), getObservation(auto.observationId)]);
  if (!scan || !obs || obs.status !== 'active' || obs.lastScanId !== auto.scanId) return false;
  await saveScan({ ...scan, outcome: 'reviewed' }, { ...obs, status: 'reset', closedAt: Date.now() });
  void logDiag('timing_void', { plate: auto.plate, observationId: obs.id, scanId: scan.id, why });
  return true;
}

/**
 * Still to review: its timing is still running and nothing has been recorded against it since
 * (a later sighting means the officer has already worked the plate).
 */
export function stillToReview(e: PatrolReviewEntry, scan: Pick<ScanRecord, 'id' | 'recordedAtRead' | 'reviewAuto' | 'supersededAtReview'> | undefined, obs: Pick<Observation, 'status' | 'lastScanId'> | undefined): boolean {
  if (!scan || scan.id !== e.scanId) return false;
  if (e.observationId === null) return !!scan.recordedAtRead && !scan.reviewAuto && !scan.supersededAtReview;
  return !!obs && obs.status === 'active' && obs.lastScanId === e.scanId;
}

/** Where the plate sits in the saved evidence photo: the frame resized, with the data bar below it. */
export function evidenceGeometry(e: Pick<PatrolReviewEntry, 'box' | 'frameWidth' | 'frameHeight'>, imageWidth: number): { scale: number; frameHeight: number; box: PatrolReviewEntry['box'] } {
  const scale = e.frameWidth > 0 ? imageWidth / e.frameWidth : 1;
  return {
    scale,
    frameHeight: Math.round(e.frameHeight * scale),
    box: { x: e.box.x * scale, y: e.box.y * scale, width: e.box.width * scale, height: e.box.height * scale },
  };
}

// Native reports can arrive after the scan is saved. Never recreate a settled
// review, or overwrite its original plate, image geometry or capture time.
export async function updateReviewReadings(scanId: string, variants: readonly string[], votes?: Record<string, number>): Promise<void> {
  const tx = (await db()).transaction('kv', 'readwrite');
  const key = PREFIX + scanId;
  const entry = await tx.store.get(key) as PatrolReviewEntry | undefined;
  if (entry) await tx.store.put({ ...entry, variants: [...variants], votes }, key);
  await tx.done;
}
