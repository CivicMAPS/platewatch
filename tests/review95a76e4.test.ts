/**
 * Review 95a76e4 (docs/review-95a76e4): the reviewer's reproductions of R01, R02, R04 and R05, moved
 * here from the review's probe file once resolved. Fuller cases: safetyGroups, outboxDestination,
 * permitDates, captureOfficer and syncRefused tests.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { flagApplies } from '../src/lib/engine';
import { flagPermit, manualPermitFlag } from '../src/lib/permitList';
import { checkDeadline, flushDeliveries, openHotAlert, resetSafety, respond, safetyState } from '../src/lib/safety';
import { hot, timed } from './fixtures';

const list = hot(['ABC123']);
function open(scanId: string, at: number) {
  return openHotAlert({ hits: [{ list, entry: list.entries[0]!, scanId }], at, openedAt: at, location: null });
}
afterEach(() => {
  resetSafety();
  vi.unstubAllGlobals();
});

it('R01 ignores a late success for a previous hit', async () => {
  const reply = Promise.withResolvers<{ id: string }>();
  const raiseSoftCode1 = vi.fn(() => reply.promise);
  vi.stubGlobal('window', { EnforcementMAPS: { raiseSoftCode1 } });
  const first = open('A', 1000);
  await checkDeadline(61001);
  expect(raiseSoftCode1).toHaveBeenCalledOnce();
  await respond('safe_clear', '');
  await first;
  void open('B', 62000);
  reply.resolve({ id: 'A-alert' });
  await reply.promise;
  expect(safetyState().pending?.hits[0]?.hit.scanId).toBe('B');
  expect(safetyState().pending?.softCode1).toBeUndefined();
});

it('R02 keeps a failed host delivery while disconnected', async () => {
  vi.stubGlobal('window', { EnforcementMAPS: { reportHotHit: async () => { throw Error('offline'); } } });
  void open('C', 1000);
  await checkDeadline(1001);
  const pending = safetyState().deliveries[0]!;
  expect(pending.attempts).toBe(1);
  vi.stubGlobal('window', {});
  await flushDeliveries(pending.nextAt + 1);
  expect(safetyState().deliveries.map(d => d.key)).toContain(pending.key);
});

it('R04 excludes an impossible restored expiry from the vehicle check', () => {
  const at = new Date(2026, 11, 16).getTime();
  const base = manualPermitFlag({ kind: 'px2', plate: 'ABC123' }, at);
  const restored = { ...base, ...flagPermit({ expires: '2027-02-31' }) };
  expect(flagApplies(restored, timed(), at)).toBe(false);
});

it('R05 keeps the answer paired with its own caller during an overlapping save', async () => {
  vi.stubGlobal('window', {});
  const completions: string[] = [];
  const first = open('D', 1000).then(() => completions.push('D'));
  const saving = respond('safe_clear', '');
  void open('E', 2000).then(() => completions.push('E'));
  await saving;
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(completions).toEqual(['D']);
  await first;
});
