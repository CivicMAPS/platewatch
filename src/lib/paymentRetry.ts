/**
 * Retry payment lookups that could not run (WS3 2.5, owner decision OQ30-12, 29/11/2026). A scan
 * whose lookup ended PAYMENT API OFFLINE (handset offline or provider unavailable) is looked up again
 * with its own shutter time when the connection returns. The late result is written to that scan
 * through the same rules as the scan screen (`withLookup`, timing rebuilt from all its scans), one
 * update at a time (`serialPayment`). A result counts as delivered only when the provider answers;
 * a failed retry leaves the scan unchecked for the next attempt. "No provider set up" is not retried.
 */
import { getObservation, getScan, getScansForObservation, getScansSince, saveScan } from './db';
import { capturePlace, classifySessions, timingPaymentFromScans, withLookup, type PaymentSession } from './paymentLookup';
import { serialPayment } from './paymentQueue';
import type { Observation, ScanRecord } from './types';

/** Retry unchecked lookups until a provider answers or an infringement locks the evidence. */
export function needsRetry(s: ScanRecord): boolean {
  const l = s.paymentLookup;
  return !!l && l.state === 'unchecked' && l.reason !== 'not_configured' && !s.payment?.approved
    && (!s.infringement || s.infringement.status === 'cancelled');
}

export interface RetryDeps {
  /** The provider call (backend.paymentSessions). */
  sessions: (plate: string, at: number) => Promise<PaymentSession[]>;
  officer: () => string;
  online: () => boolean;
  now?: () => number;
}

let running = false;
const savedListeners = new Set<(scan: ScanRecord, timing?: Observation) => void>();

export function onPaymentRetrySaved(listener: (scan: ScanRecord, timing?: Observation) => void): () => void {
  savedListeners.add(listener);
  return () => savedListeners.delete(listener);
}

/**
 * Look up again every scan of the last 24 hours that is still waiting for a payment result. Returns
 * how many scans got an authoritative answer.
 */
export async function retryUncheckedLookups(deps: RetryDeps): Promise<number> {
  if (running || !deps.online()) return 0;
  running = true;
  let answered = 0;
  try {
    const now = deps.now?.() ?? Date.now();
    const waiting = (await getScansSince(now - 24 * 3600_000)).filter(needsRetry);
    for (const s of waiting) {
      const place = capturePlace(s.meta);
      let found: PaymentSession[];
      try {
        found = await deps.sessions(s.plate, s.meta.capturedAt);
      } catch {
        continue; // Still no answer: stays unchecked for the next attempt.
      }
      const lookup = classifySessions(found, s.meta.capturedAt, place, Date.now());
      const saved = await serialPayment(async () => {
        const cur = await getScan(s.id);
        // The plate was corrected, or a result arrived meanwhile: leave it.
        if (!cur || cur.key !== s.key || !needsRetry(cur)) return false;
        const next: ScanRecord = { ...cur, ...withLookup(cur, lookup, place, deps.officer()) };
        const obs = next.observationId ? await getObservation(next.observationId) : undefined;
        const others = obs ? (await getScansForObservation(obs.id)).filter((x) => x.id !== next.id) : [];
        const timing = obs ? { ...obs, payment: timingPaymentFromScans([...others, next], obs.firstScanId) } : undefined;
        await saveScan(next, timing);
        for (const listener of savedListeners) listener(next, timing);
        return true;
      });
      if (saved) answered++;
    }
  } finally {
    running = false;
  }
  return answered;
}
