// Review F6 (22/12/2026): a branch Code 1's "received" that does not reach dispatch is sent again, and
// the alarm the officer silenced stays silenced meanwhile, with the banner saying it is not yet sent.
import { afterEach, expect, it, vi } from 'vitest';
import { alarmRinging, pollLiveNow, receiveCode1, resetSafety, ringingBranchCode1, safetyState } from '../src/lib/safety';

afterEach(() => {
  resetSafety();
  vi.unstubAllGlobals();
});

const branchC1 = (received: boolean, status = 'active') => ({ id: 'b1', kind: 'code1', status, officerNumber: '4471', received });

it('review F6: a lost receipt is sent again with each poll; the alarm stays silenced', async () => {
  let serverReceived = false;
  let failing = true;
  const receive = vi.fn(async () => { if (failing) throw new Error('offline'); serverReceived = true; });
  vi.stubGlobal('window', { EnforcementMAPS: { liveAlerts: async () => ({ own: [], branch_code1: [branchC1(serverReceived)] }), receiveCode1: receive } });
  await pollLiveNow();
  expect(ringingBranchCode1()?.id).toBe('b1');
  expect(alarmRinging()).toBe(true);

  await receiveCode1('b1');
  expect(receive).toHaveBeenCalledTimes(1);
  expect(alarmRinging()).toBe(false);
  // The server has no receipt: the poll must not restart the alarm, and the receipt is sent again.
  await pollLiveNow();
  expect(ringingBranchCode1()).toBeUndefined();
  expect(alarmRinging()).toBe(false);
  expect(safetyState().branch[0]).toMatchObject({ received: true, receiptPending: true });
  await vi.waitFor(() => expect(receive).toHaveBeenCalledTimes(2));

  failing = false;
  await pollLiveNow();
  await vi.waitFor(() => expect(serverReceived).toBe(true));
  await pollLiveNow();
  expect(safetyState().branch[0]).toMatchObject({ received: true });
  expect(safetyState().branch[0]?.receiptPending).toBeFalsy();
  const sent = receive.mock.calls.length;
  await pollLiveNow();
  expect(receive).toHaveBeenCalledTimes(sent);
});

it('review F6: a pending receipt is dropped once the Code 1 closes', async () => {
  let status = 'active';
  const receive = vi.fn(async () => { throw new Error('offline'); });
  vi.stubGlobal('window', { EnforcementMAPS: { liveAlerts: async () => ({ own: [], branch_code1: [branchC1(false, status)] }), receiveCode1: receive } });
  await pollLiveNow();
  await receiveCode1('b1');
  status = 'cleared';
  await pollLiveNow();
  const calls = receive.mock.calls.length;
  await pollLiveNow();
  expect(receive).toHaveBeenCalledTimes(calls);
  expect(safetyState().branch[0]?.receiptPending).toBeFalsy();
});
