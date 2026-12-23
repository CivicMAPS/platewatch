/**
 * Diagnostic payloads added after the field diagnostics of 20 December 2026 (build 647), kept pure
 * so they can be tested apart from the scan view.
 */
import { normalisePlate, plateKey } from './plate';

/**
 * A corrected plate is checked afresh at review (hot lists, permits, allow lists, timings and flags
 * at the shutter time), but only the check at the read was logged, so the export could not show
 * that a corrected plate was rechecked. `null` when the plate is the one read (same rule as the
 * `record` event's `corrected`).
 */
export function recheckDiag(x: {
  ocr: { plate: string; engine?: string | null } | null;
  plate: string;
  listId: string;
  decision: string;
  hotHits: number;
  readTimingVoided: boolean;
  latencyMs: number;
}): Record<string, unknown> | null {
  if (!x.ocr || normalisePlate(x.ocr.plate) === x.plate) return null;
  return {
    plate: plateKey(x.plate), ocrPlate: plateKey(x.ocr.plate), listId: x.listId, engine: x.ocr.engine ?? null,
    decision: x.decision, hotHits: x.hotHits, readTimingVoided: x.readTimingVoided, latencyMs: Math.max(0, x.latencyMs),
  };
}

export interface PatrolLifecycleEvent { state: 'pause' | 'resume'; at: number; pausedMs?: number }

/** The native patrol's pause or resume, logged at the time it happened (the WebView may run later). */
export function lifecycleDiag(mode: string, l: PatrolLifecycleEvent): { data: Record<string, unknown>; at: number } {
  return { data: { mode, state: l.state, ...(typeof l.pausedMs === 'number' ? { pausedMs: l.pausedMs } : {}) }, at: l.at };
}
