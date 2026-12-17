/**
 * A notice's job state, read from facts kept apart (workplan 17/12/2026, P0.3): the issue and its
 * sync, every print attempt, the officer's answer about the paper, the service and its delivery to
 * the server. Each is persisted on its own, keyed by the original notice number, so no one fact is
 * inferred from another: a transmission is never taken for a printed copy, a print never for service.
 *
 * A print attempt is a run of entries with one id in the notice's print log (append-only):
 *   started → failed | uncertain | transmitted → confirmed | unconfirmed
 * and, for an attempt whose outcome was never known, one `reconciled` entry with the officer's
 * finding. The last attempt decides what may happen next: an attempt cut off while writing (the app
 * closed), one whose outcome was uncertain, and one transmitted but never answered all need the
 * officer to check the paper and say what printed before anything is sent again. Nothing here
 * reprints on its own. Pure.
 */
import type { InfringementRecord, ServiceMethod } from './types';

export type PrintOutcome = 'started' | 'failed' | 'uncertain' | 'transmitted' | 'confirmed' | 'unconfirmed' | 'reconciled';

export interface PrintAttempt {
  id: string;
  /** ISO 8601, local offset. */
  at: string;
  outcome: PrintOutcome;
  readyAfter?: boolean;
  /** The label sent, for a notice (the package's printed copy). */
  zpl?: string;
  /** 1 for the first attempt on this notice, 2 for the first reprint, … (older logs have none). */
  attempt?: number;
  /** For `reconciled`: whether the officer found a complete, legible copy with this number. */
  printed?: boolean;
}

export type PrintState =
  | 'none'
  | 'printing'
  /** Started and never finished: the app closed or crashed while the job was being written. */
  | 'interrupted'
  /** The write failed after data may have reached the printer. */
  | 'uncertain'
  /** Transmitted, and the officer never said whether a copy came out. */
  | 'awaiting_answer'
  | 'failed'
  /** The officer found no complete copy (answered, or on reconciliation). */
  | 'unconfirmed'
  | 'confirmed';

export interface PrintSummary {
  state: PrintState;
  /** Distinct attempts on this notice. */
  attempts: number;
  /** Attempts that reached the printer (transmitted, uncertain or later). */
  transmissions: number;
  /** Complete copies the officer confirmed, at the time or on reconciliation. */
  copies: number;
  lastAttemptId?: string;
  lastAt?: string;
  /** When the officer last confirmed a copy. */
  printedAt?: string;
  needsReconcile: boolean;
}

const RECONCILE: ReadonlySet<PrintState> = new Set(['interrupted', 'uncertain', 'awaiting_answer']);

/** What the print log says. `inFlight` is the attempt running in this page now (not interrupted). */
export function summarisePrints(log: readonly PrintAttempt[], inFlight?: string): PrintSummary {
  const order: string[] = [];
  const last = new Map<string, PrintAttempt>();
  const settled = new Map<string, PrintAttempt>();
  let transmissions = 0;
  const reached = new Set<string>();
  for (const a of log) {
    if (!last.has(a.id) && !settled.has(a.id)) order.push(a.id);
    if (a.outcome === 'reconciled') settled.set(a.id, a);
    else last.set(a.id, a);
    if ((a.outcome === 'transmitted' || a.outcome === 'uncertain') && !reached.has(a.id)) {
      reached.add(a.id);
      transmissions++;
    }
  }
  const stateOf = (id: string): PrintState => {
    const r = settled.get(id);
    if (r) return r.printed ? 'confirmed' : 'unconfirmed';
    const a = last.get(id);
    switch (a?.outcome) {
      case 'started':
        return id === inFlight ? 'printing' : 'interrupted';
      case 'transmitted':
        return id === inFlight ? 'printing' : 'awaiting_answer';
      case 'uncertain':
        return 'uncertain';
      case 'failed':
        return 'failed';
      case 'confirmed':
        return 'confirmed';
      case 'unconfirmed':
        return 'unconfirmed';
      default:
        return 'none';
    }
  };
  let copies = 0;
  let printedAt: string | undefined;
  for (const id of order) {
    if (stateOf(id) !== 'confirmed') continue;
    copies++;
    printedAt = (settled.get(id) ?? last.get(id))!.at;
  }
  const lastId = order.at(-1);
  const state = lastId ? stateOf(lastId) : 'none';
  const lastEntry = lastId ? settled.get(lastId) ?? last.get(lastId) : undefined;
  return {
    state,
    attempts: order.length,
    transmissions,
    copies,
    ...(lastId ? { lastAttemptId: lastId, lastAt: lastEntry!.at } : {}),
    ...(printedAt ? { printedAt } : {}),
    needsReconcile: RECONCILE.has(state),
  };
}

/** The number the next attempt on this notice gets (1 = first print, 2 = first reprint). */
export const nextAttemptNumber = (log: readonly PrintAttempt[]): number => new Set(log.map((a) => a.id)).size + 1;

/** The entry that records the officer's finding for an attempt whose outcome was not known. */
export function reconcileEntry(log: readonly PrintAttempt[], printed: boolean, at: string): PrintAttempt {
  const s = summarisePrints(log);
  if (!s.needsReconcile || !s.lastAttemptId) throw new Error('There is no print outcome to check on this notice.');
  const attempt = log.find((a) => a.id === s.lastAttemptId && a.attempt !== undefined)?.attempt;
  return { id: s.lastAttemptId, at, outcome: 'reconciled', printed, ...(attempt !== undefined ? { attempt } : {}) };
}

/** Why another copy may not be sent yet (undefined: it may, at the officer's request). */
export function reprintBlock(s: PrintSummary): string | undefined {
  if (s.state === 'printing') return 'A print is in progress.';
  if (s.needsReconcile) return `${PRINT_STATE_TEXT[s.state]} Check the paper and the printer, then say whether a complete copy printed.`;
  return undefined;
}

export const PRINT_STATE_TEXT: Record<PrintState, string> = {
  none: 'Not printed.',
  printing: 'Printing.',
  interrupted: 'The last print was cut off before it finished.',
  uncertain: 'The last print may have reached the printer.',
  awaiting_answer: 'The last print was sent but nobody said whether it came out.',
  failed: 'The last print failed before anything was sent.',
  unconfirmed: 'No complete copy of the last print.',
  confirmed: 'Printed.',
};

/* ───────────── The notice as a whole ───────────── */

export interface NoticeFacts {
  issue: Pick<InfringementRecord, 'status' | 'sync'>;
  /** The method of service chosen at issue. */
  plannedService?: ServiceMethod;
  prints: PrintSummary;
  /** The service the officer recorded on this handset. */
  service?: { method: ServiceMethod; servedAt: string };
  /** The service is still queued for the server. */
  serviceQueued?: boolean;
}

export type NoticeTodo = 'send_issue' | 'issue_refused' | 'check_print' | 'serve' | 'send_service';

/** What is still to do on a notice, most pressing first (empty: nothing). */
export function noticeTodos(f: NoticeFacts): NoticeTodo[] {
  if (f.issue.status === 'cancelled' || f.issue.status === 'allocated') return [];
  if (f.issue.sync === 'rejected') return ['issue_refused'];
  const out: NoticeTodo[] = [];
  const live = f.issue.status !== 'voided';
  // A copy whose fate is unknown is checked even on a voided notice: it may be on a windscreen.
  if (f.prints.needsReconcile) out.push('check_print');
  if (f.issue.sync === 'pending') out.push('send_issue');
  if (live && !f.service && f.plannedService && f.plannedService !== 'post') out.push('serve');
  if (f.service && f.serviceQueued) out.push('send_service');
  return out;
}

export const NOTICE_TODO_TEXT: Record<NoticeTodo, string> = {
  check_print: 'Check print',
  send_issue: 'Waiting to send',
  issue_refused: 'Refused by server',
  serve: 'Service to do',
  send_service: 'Service waiting to send',
};
