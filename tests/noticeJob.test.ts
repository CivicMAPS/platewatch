import { describe, expect, it } from 'vitest';
import { nextAttemptNumber, noticeTodos, reconcileEntry, reprintBlock, summarisePrints, type NoticeFacts, type PrintAttempt } from '../src/lib/noticeJob';

const at = (m: number) => `2026-12-17T09:${String(m).padStart(2, '0')}:00+11:00`;
const e = (id: string, outcome: PrintAttempt['outcome'], m: number, extra: Partial<PrintAttempt> = {}): PrintAttempt => ({ id, at: at(m), outcome, ...extra });

describe('print log summary (P0.3)', () => {
  it('reads each unfinished outcome as one to check, unless it is running now', () => {
    expect(summarisePrints([])).toMatchObject({ state: 'none', attempts: 0, copies: 0, needsReconcile: false });
    const cut = [e('a', 'started', 1)];
    expect(summarisePrints(cut)).toMatchObject({ state: 'interrupted', needsReconcile: true });
    expect(summarisePrints(cut, 'a')).toMatchObject({ state: 'printing', needsReconcile: false });
    const sent = [...cut, e('a', 'transmitted', 2)];
    expect(summarisePrints(sent)).toMatchObject({ state: 'awaiting_answer', transmissions: 1, copies: 0, needsReconcile: true });
    expect(summarisePrints([...cut, e('a', 'uncertain', 2)])).toMatchObject({ state: 'uncertain', transmissions: 1, needsReconcile: true });
    expect(summarisePrints([...cut, e('a', 'failed', 2)])).toMatchObject({ state: 'failed', transmissions: 0, needsReconcile: false });
  });

  it('counts only confirmed copies, from the answer or the reconciliation, and keeps every attempt', () => {
    const log = [
      e('a', 'started', 1), e('a', 'transmitted', 2), e('a', 'confirmed', 3),
      e('b', 'started', 4), e('b', 'uncertain', 5), e('b', 'reconciled', 9, { printed: true }),
      e('c', 'started', 10), e('c', 'transmitted', 11), e('c', 'unconfirmed', 12),
    ];
    expect(summarisePrints(log)).toMatchObject({ state: 'unconfirmed', attempts: 3, transmissions: 3, copies: 2, printedAt: at(9), lastAttemptId: 'c', needsReconcile: false });
    expect(nextAttemptNumber(log)).toBe(4);
    expect(nextAttemptNumber([])).toBe(1);
  });

  it('reconciles only the attempt whose outcome is unknown, and blocks a reprint until then', () => {
    const log = [e('a', 'started', 1, { attempt: 1 }), e('a', 'uncertain', 2, { attempt: 1 })];
    expect(reprintBlock(summarisePrints(log))).toMatch(/may have reached the printer.*Check the paper/);
    const r = reconcileEntry(log, false, at(5));
    expect(r).toEqual({ id: 'a', at: at(5), outcome: 'reconciled', printed: false, attempt: 1 });
    const after = summarisePrints([...log, r]);
    expect(after).toMatchObject({ state: 'unconfirmed', copies: 0, needsReconcile: false });
    expect(reprintBlock(after)).toBeUndefined();
    expect(() => reconcileEntry([...log, r], true, at(6))).toThrow(/no print outcome/);
    expect(() => reconcileEntry([], true, at(6))).toThrow();
    expect(reprintBlock(summarisePrints([e('x', 'started', 1)], 'x'))).toMatch(/in progress/);
  });
});

describe('notice to-do list (P0.3)', () => {
  const none = summarisePrints([]);
  const base: NoticeFacts = { issue: { status: 'issued', sync: 'synced' }, plannedService: 'hand', prints: none };

  it('lists each fact that is still open, from facts kept apart', () => {
    expect(noticeTodos(base)).toEqual(['serve']);
    expect(noticeTodos({ ...base, issue: { status: 'issued', sync: 'pending' } })).toEqual(['send_issue', 'serve']);
    expect(noticeTodos({ ...base, prints: summarisePrints([e('a', 'started', 1)]) })).toEqual(['check_print', 'serve']);
    const served = { ...base, service: { method: 'hand' as const, servedAt: at(5) } };
    expect(noticeTodos({ ...served, serviceQueued: true })).toEqual(['send_service']);
    expect(noticeTodos({ ...served, serviceQueued: false })).toEqual([]);
    expect(noticeTodos({ ...base, plannedService: 'post' })).toEqual([]);
  });

  it('a refused issue stops the rest; a voided notice still checks an unknown copy; a cancelled number has nothing', () => {
    expect(noticeTodos({ ...base, issue: { status: 'issued', sync: 'rejected' } })).toEqual(['issue_refused']);
    expect(noticeTodos({ ...base, issue: { status: 'voided', sync: 'synced' }, prints: summarisePrints([e('a', 'transmitted', 1)]) })).toEqual(['check_print']);
    expect(noticeTodos({ ...base, issue: { status: 'voided', sync: 'synced' } })).toEqual([]);
    expect(noticeTodos({ ...base, issue: { status: 'cancelled', sync: 'synced' } })).toEqual([]);
  });
});
