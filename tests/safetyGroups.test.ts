// Review 95a76e4, R01, R02 and R05: a hot-list answer or host result stays with its own group, and a
// report meant for one host is kept for it, never dropped or sent to another.
import { afterEach, expect, it, vi } from 'vitest';
import { cancelCode1, checkDeadline, earlierCode1, escalatedCode1, flushDeliveries, openHotAlert, pollLiveNow, raiseCode1 as raiseCode1Now, resetSafety, respond, safetyState } from '../src/lib/safety';
import { hot } from './fixtures';

const list = hot(['ABC123', 'XYZ789']);
/** Dispatch shows the Code 1 the handset raised ('c1') as open. */
const openAtDispatch = async () => ({ own: [{ id: 'c1', kind: 'code1', status: 'active' }], branch_code1: [] });
function open(scanId: string, at: number, entry = 0) {
  return openHotAlert({ hits: [{ list, entry: list.entries[entry]!, scanId }], at, openedAt: at, location: null });
}
afterEach(() => {
  resetSafety();
  vi.unstubAllGlobals();
});

it('R05 keeps the answer paired with its own caller during an overlapping save', async () => {
  vi.stubGlobal('window', {});
  const completions: string[] = [];
  const first = open('D', 1000).then(() => completions.push('D'));
  const saving = respond('safe_clear', '');
  void open('E', 2000).then(() => completions.push('E'));
  await saving;
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(completions).toEqual(['D']);
  await first;
});

it('R05 queues a second group behind the one on screen and answers each in turn', async () => {
  vi.stubGlobal('window', {});
  const a = open('A', 1000, 0);
  const b = open('B', 2000, 1);
  expect(safetyState().pending?.hits[0]?.hit.scanId).toBe('A');
  expect(safetyState().waiting.map((g) => g.hits[0]?.hit.scanId)).toEqual(['B']);
  const ea = await respond('safe_clear', 'first');
  expect(await a).toBe(ea);
  expect(ea[0]?.scanId).toBe('A');
  expect(safetyState().pending?.hits[0]?.hit.scanId).toBe('B');
  const eb = await respond('safe_clear', 'second');
  expect(await b).toBe(eb);
  expect(eb[0]?.scanId).toBe('B');
  expect(safetyState().pending).toBeNull();
});

it('R05 runs the deadline of a group waiting behind another', async () => {
  const raiseSoftCode1 = vi.fn(async () => ({ id: 'soft' }));
  vi.stubGlobal('window', { EnforcementMAPS: { raiseSoftCode1 } });
  void open('A', 30_000, 0);
  void open('B', 1000, 1);
  await checkDeadline(61_001);
  expect(raiseSoftCode1).toHaveBeenCalledOnce();
  expect(safetyState().waiting[0]?.softCode1?.status).toBe('sent');
  expect(safetyState().pending?.softCode1).toBeUndefined();
});

for (const outcome of ['success', 'failure', 'null id'] as const) {
  it(`R01 a late ${outcome} for an answered group leaves the next group's deadline alone`, async () => {
    const reply = Promise.withResolvers<{ id: string | null }>();
    const raiseSoftCode1 = vi.fn(() => reply.promise);
    vi.stubGlobal('window', { EnforcementMAPS: { raiseSoftCode1 } });
    const first = open('A', 1000);
    await checkDeadline(61_001);
    expect(raiseSoftCode1).toHaveBeenCalledOnce();
    await respond('safe_clear', '');
    await first;
    void open('B', 62_000, 1);
    if (outcome === 'failure') reply.reject(new Error('timeout'));
    else reply.resolve({ id: outcome === 'success' ? 'A-alert' : null });
    await reply.promise.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(safetyState().pending?.hits[0]?.hit.scanId).toBe('B');
    expect(safetyState().pending?.softCode1).toBeUndefined();
    // B's own deadline then sends once.
    raiseSoftCode1.mockImplementation(async () => ({ id: 'B-alert' }));
    await checkDeadline(122_001);
    expect(raiseSoftCode1).toHaveBeenCalledTimes(2);
    expect(safetyState().pending?.softCode1).toMatchObject({ status: 'sent', id: 'B-alert' });
  });
}

it('R02 keeps a failed host delivery while disconnected, then sends it to that host', async () => {
  vi.stubGlobal('window', { EnforcementMAPS: { reportHotHit: async () => { throw Error('offline'); } } });
  void open('C', 1000);
  await checkDeadline(1001);
  const pending = safetyState().deliveries[0]!;
  expect(pending.attempts).toBe(1);
  vi.stubGlobal('window', {});
  await flushDeliveries(pending.nextAt + 1);
  expect(safetyState().deliveries.map((d) => d.key)).toContain(pending.key);
  const reportHotHit = vi.fn(async () => undefined);
  vi.stubGlobal('window', { EnforcementMAPS: { reportHotHit } });
  await flushDeliveries(pending.nextAt + 2);
  expect(reportHotHit).toHaveBeenCalledOnce();
  expect(safetyState().deliveries).toEqual([]);
});

it('R02 never sends a hit or its answer to a different host', async () => {
  const fail = async () => { throw Error('offline'); };
  vi.stubGlobal('window', { EnforcementMAPS: { destination: 'backend:a', reportHotHit: fail, reportHotHitResponse: fail } });
  const answered = open('F', 1000);
  await respond('safe_clear', '');
  await answered;
  await flushDeliveries(Date.now() + 60_000);
  expect(safetyState().deliveries.map((d) => d.kind).sort()).toEqual(['hit', 'response']);
  const other = { destination: 'backend:b', reportHotHit: vi.fn(async () => undefined), reportHotHitResponse: vi.fn(async () => undefined) };
  vi.stubGlobal('window', { EnforcementMAPS: other });
  await flushDeliveries(Date.now() + 120_000);
  expect(other.reportHotHit).not.toHaveBeenCalled();
  expect(other.reportHotHitResponse).not.toHaveBeenCalled();
  expect(safetyState().deliveries).toHaveLength(2);
  const back = { destination: 'backend:a', reportHotHit: vi.fn(async () => undefined), reportHotHitResponse: vi.fn(async () => undefined) };
  vi.stubGlobal('window', { EnforcementMAPS: back });
  await flushDeliveries(Date.now() + 180_000);
  expect(back.reportHotHit).toHaveBeenCalledOnce();
  expect(back.reportHotHitResponse).toHaveBeenCalledOnce();
  expect(safetyState().deliveries).toEqual([]);
});

it('R02 a hit made with no host stays on the device', async () => {
  vi.stubGlobal('window', {});
  void open('G', 1000);
  await flushDeliveries(Date.now());
  expect(safetyState().deliveries).toEqual([]);
});

it('R05 follow-up: a banner answer for a waiting group answers that group, not the one on screen', async () => {
  vi.stubGlobal('window', {});
  const w = open('W', 1000, 0);
  const x = open('X', 2000, 1);
  const ex = await respond('safe_clear', '', undefined, ['X']);
  expect(await x).toBe(ex);
  expect(ex.map((e) => e.scanId)).toEqual(['X']);
  expect(safetyState().pending?.hits[0]?.hit.scanId).toBe('W');
  expect(safetyState().waiting).toEqual([]);
  // Answered already: a second answer for X changes nothing.
  expect(await respond('safe_clear', '', undefined, ['X'])).toEqual([]);
  expect(safetyState().pending?.hits[0]?.hit.scanId).toBe('W');
  const ew = await respond('interaction', '', undefined, ['W']);
  expect(await w).toBe(ew);
  expect(safetyState().pending).toBeNull();
});

it('R02 follow-up: an answer given after a disconnect stays with its hit for that host', async () => {
  const sent: string[] = [];
  let up = false;
  const hostA = {
    destination: 'backend:A',
    reportHotHit: async (h: { scanId: string | null }) => { if (!up) throw Error('offline'); sent.push(`hit:${h.scanId}`); return { id: 'x' }; },
    reportHotHitResponse: async (h: { scanId: string | null }) => { sent.push(`response:${h.scanId}`); return { id: 'y' }; },
  };
  vi.stubGlobal('window', { EnforcementMAPS: hostA });
  const answered = open('H', 1000);
  await flushDeliveries(1001);
  expect(safetyState().deliveries.map((d) => [d.key.split(':')[0], d.dest])).toEqual([['hit', 'backend:A']]);
  vi.stubGlobal('window', {});
  await respond('safe_clear', '');
  await answered;
  expect(safetyState().deliveries.map((d) => [d.key.split(':')[0], d.dest]).sort()).toEqual([['hit', 'backend:A'], ['response', 'backend:A']]);
  up = true;
  vi.stubGlobal('window', { EnforcementMAPS: hostA });
  await flushDeliveries(Date.now() + 60_000);
  expect(sent).toEqual(['hit:H', 'response:H']);
  expect(safetyState().deliveries).toEqual([]);
});

it('R05 follow-up: CODE 1 on a banner is raised even when its group was answered already', async () => {
  const raiseCode1 = vi.fn(async () => ({ id: 'c1' }));
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1 } });
  const x = open('X', 1000);
  await respond('safe_clear', '', undefined, ['X']);
  await x;
  expect(await respond('code1', '', '4471', ['X'])).toEqual([]);
  expect(safetyState().code1).toMatchObject({ cause: 'hot_list_code1', officerNumber: '4471' });
});

it('a Code 1 the server has no council for says so, and is still retried; any other failure does not', async () => {
  const refuse = (code: string) => vi.fn(async () => { throw Object.assign(new Error('no'), { code }); });
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1: refuse('unknown_device') } });
  await raiseCode1Now({ cause: 'duress' });
  expect(safetyState().code1).toMatchObject({ status: 'failed', unknownHandset: true });
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1: refuse('network') } });
  await raiseCode1Now({ cause: 'duress' });
  expect(safetyState().code1).toMatchObject({ status: 'failed', unknownHandset: false });
});

it('R05 follow-up: CODE 1 on a banner after the pop-up raised it is one Code 1, not two', async () => {
  const raiseCode1 = vi.fn(async () => ({ id: 'c1' }));
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1, liveAlerts: openAtDispatch } });
  const x = open('X', 1000);
  await respond('code1', '', '4471');
  await pollLiveNow();
  await x;
  const first = safetyState().code1?.id;
  expect(await respond('code1', '', '4471', ['X'])).toEqual([]);
  expect(raiseCode1).toHaveBeenCalledTimes(1);
  expect(safetyState().code1?.id).toBe(first);
});

it('R02 follow-up: an answer for a hit already delivered goes to the host that has it; reports for a gone host lapse after a day', async () => {
  const a = { destination: 'backend:A', reportHotHit: vi.fn(async () => ({ id: 'h' })), reportHotHitResponse: vi.fn(async () => ({ id: 'r' })) };
  const b = { destination: 'backend:B', reportHotHit: vi.fn(async () => ({ id: 'h' })), reportHotHitResponse: vi.fn(async () => ({ id: 'r' })) };
  vi.stubGlobal('window', { EnforcementMAPS: a });
  const answered = open('H', Date.now());
  await flushDeliveries(Date.now());
  expect(a.reportHotHit).toHaveBeenCalledOnce();
  vi.stubGlobal('window', { EnforcementMAPS: b });
  await respond('safe_clear', '');
  await answered;
  expect(b.reportHotHitResponse).not.toHaveBeenCalled();
  expect(safetyState().deliveries.map((d) => [d.kind, d.dest])).toEqual([['response', 'backend:A']]);
  await flushDeliveries(Date.now() + 25 * 3600_000);
  expect(safetyState().deliveries).toEqual([]);
  expect(b.reportHotHitResponse).not.toHaveBeenCalled();
});

it('R05 follow-up: a banner answer for merged captures answers each of their groups; captures with no group answer none', async () => {
  vi.stubGlobal('window', {});
  const w = open('W', 1000, 1);
  const a = open('A', 2000, 0);
  const b = open('B', 3000, 0);
  // A capture with no group of its own (a partial match): nothing is answered for it.
  expect(await respond('safe_clear', '', undefined, [])).toEqual([]);
  expect(safetyState().pending?.hits[0]?.hit.scanId).toBe('W');
  const events = await respond('safe_clear', '', undefined, ['A', 'B']);
  expect(events.map((e) => e.scanId).sort()).toEqual(['A', 'B']);
  expect((await a).map((e) => e.scanId)).toEqual(['A']);
  expect((await b).map((e) => e.scanId)).toEqual(['B']);
  expect(safetyState().pending?.hits[0]?.hit.scanId).toBe('W');
  expect(safetyState().waiting).toEqual([]);
  await respond('safe_clear', '');
  await w;
});

it('R02 follow-up: the answer to a hit kept on the device only stays on the device, whatever host comes up', async () => {
  vi.stubGlobal('window', {});
  const answered = open('L', Date.now());
  await flushDeliveries(Date.now());
  expect(safetyState().deliveries).toEqual([]);
  const reportHotHitResponse = vi.fn(async () => ({ id: 'r' }));
  vi.stubGlobal('window', { EnforcementMAPS: { destination: 'backend:A', reportHotHit: vi.fn(async () => ({ id: 'h' })), reportHotHitResponse } });
  await respond('safe_clear', '');
  await answered;
  await flushDeliveries(Date.now() + 60_000);
  expect(reportHotHitResponse).not.toHaveBeenCalled();
  expect(safetyState().deliveries).toEqual([]);
});

it('R05 follow-up: the pop-up answers only the group it showed; a second tap meant for it never answers the next', async () => {
  vi.stubGlobal('window', {});
  const a = open('A', 1000, 0);
  const b = open('B', 2000, 1);
  const shown = safetyState().pending!.id;
  const ea = await respond('safe_clear', '', '4471', undefined, shown);
  expect(await a).toBe(ea);
  expect(await respond('safe_clear', '', '4471', undefined, shown)).toEqual([]);
  expect(safetyState().pending?.hits[0]?.hit.scanId).toBe('B');
  await respond('safe_clear', '');
  await b;
});

it('R05 follow-up: CODE 1 on a second hit while the first Code 1 is at dispatch answers it without a second alert', async () => {
  const raiseCode1 = vi.fn(async () => ({ id: 'c1' }));
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1, liveAlerts: openAtDispatch } });
  const a = open('A', 1000, 0);
  const b = open('B', 2000, 1);
  await respond('code1', '', '4471');
  await pollLiveNow();
  await a;
  const first = safetyState().code1?.id;
  const eb = await respond('code1', '', '4471');
  expect(await b).toBe(eb);
  expect(eb.map((e) => e.scanId)).toEqual(['B']);
  expect(raiseCode1).toHaveBeenCalledTimes(1);
  expect(safetyState().code1?.id).toBe(first);
});

it('R05 follow-up: CODE 1 long after an earlier one that dispatch cannot be asked about raises a new Code 1', async () => {
  const raiseCode1 = vi.fn(async () => ({ id: `c${raiseCode1.mock.calls.length}` }));
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1 } });
  const t0 = Date.now();
  const a = open('A', t0, 0);
  await respond('code1', '', '4471');
  await a;
  vi.useFakeTimers({ now: t0 + 10 * 60_000, toFake: ['Date'] });
  try {
    const b = open('B', Date.now(), 1);
    await respond('code1', '', '4471');
    await b;
    expect(raiseCode1).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it('R05 follow-up: CODE 1 after an earlier one that dispatch does not show as open raises a new Code 1', async () => {
  const raiseCode1 = vi.fn(async () => ({ id: `c${raiseCode1.mock.calls.length}` }));
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1, liveAlerts: async () => ({ own: [], branch_code1: [] }) } });
  const a = open('A', 1000, 0);
  const b = open('B', 2000, 1);
  await respond('code1', '', '4471');
  await a;
  await pollLiveNow();
  await respond('code1', '', '4471');
  await b;
  expect(raiseCode1).toHaveBeenCalledTimes(2);
});

it('R02 follow-up: a development host with no backend set up is no host: hits stay on the device', async () => {
  const reportHotHit = vi.fn(async () => { throw new Error('No backend configured.'); });
  vi.stubGlobal('window', { EnforcementMAPS: { destination: null, reportHotHit, reportHotHitResponse: vi.fn() } });
  const x = open('N', Date.now());
  await flushDeliveries(Date.now());
  expect(reportHotHit).not.toHaveBeenCalled();
  expect(safetyState().deliveries).toEqual([]);
  await respond('safe_clear', '', '4471');
  await x;
  await flushDeliveries(Date.now() + 60_000);
  expect(safetyState().deliveries).toEqual([]);
});

it('Review round 13: a Code 1 raised again without live proof keeps the first one, and a cancel reaches both', async () => {
  const raiseCode1 = vi.fn(async () => ({ id: `c${raiseCode1.mock.calls.length}` }));
  const cancelCode1Host = vi.fn(async () => undefined);
  // No live feed: whether the first is open at dispatch is not known.
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1, cancelCode1: cancelCode1Host } });
  await respond('code1', '', '4471');
  await respond('code1', '', '4471');
  expect(raiseCode1).toHaveBeenCalledTimes(2);
  expect(safetyState().code1).toMatchObject({ id: 'c2', status: 'sent' });
  expect(safetyState().code1Earlier).toEqual([expect.objectContaining({ id: 'c1', officerNumber: '4471' })]);
  await cancelCode1('raised in error');
  await new Promise((r) => setTimeout(r, 0));
  expect(cancelCode1Host.mock.calls.map((c) => (c as unknown[])[0]).sort()).toEqual(['c1', 'c2']);
  expect(safetyState().code1).toBeNull();
  expect(safetyState().code1Earlier).toEqual([]);
});

it('Review round 13: a pending cancel of the first Code 1 is kept when another is raised, and retried', async () => {
  const raiseCode1 = vi.fn(async () => ({ id: `c${raiseCode1.mock.calls.length}` }));
  let fail = true;
  const cancelCode1Host = vi.fn(async () => { if (fail) throw Object.assign(new Error('offline'), { status: 0 }); });
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1, cancelCode1: cancelCode1Host } });
  await respond('code1', '', '4471');
  await cancelCode1('wrong plate');
  expect(safetyState().code1).toMatchObject({ id: 'c1', cancelRequested: 'wrong plate' });
  await respond('code1', '', '4471');
  expect(safetyState().code1).toMatchObject({ id: 'c2' });
  expect(safetyState().code1Earlier).toEqual([expect.objectContaining({ id: 'c1', cancelRequested: 'wrong plate' })]);
  fail = false;
  await cancelCode1('both in error');
  await new Promise((r) => setTimeout(r, 0));
  expect(cancelCode1Host).toHaveBeenCalledWith('c1', 'wrong plate', '4471', false);
  expect(cancelCode1Host).toHaveBeenCalledWith('c2', 'both in error', '4471', false);
  expect(safetyState().code1Earlier).toEqual([]);
});

it('Review round 13: a live poll drops an earlier Code 1 that dispatch shows closed or no longer lists', async () => {
  const raiseCode1 = vi.fn(async () => ({ id: `c${raiseCode1.mock.calls.length}` }));
  let own: { id: string; kind: string; status: string }[] = [{ id: 'c1', kind: 'code1', status: 'active' }];
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1 } });
  await respond('code1', '', '4471');
  await respond('code1', '', '4471');
  expect(safetyState().code1Earlier?.map((e) => e.id)).toEqual(['c1']);
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1, liveAlerts: async () => ({ own, branch_code1: [] }) } });
  await new Promise((r) => setTimeout(r, 2));
  await pollLiveNow();
  expect(safetyState().code1Earlier?.map((e) => e.id)).toEqual(['c1']);
  own = [{ id: 'c1', kind: 'code1', status: 'closed' }];
  await pollLiveNow();
  expect(safetyState().code1Earlier).toEqual([]);
});

it('Review round 14: an earlier Code 1 still being raised is not dropped by a poll, and is cancelled once it lands', async () => {
  let land!: (v: { id: string }) => void;
  const raiseCode1 = vi.fn()
    .mockImplementationOnce(() => new Promise<{ id: string }>((r) => { land = r; }))
    .mockImplementation(async () => ({ id: 'c2' }));
  const cancel = vi.fn(async () => undefined);
  // Dispatch lists neither yet.
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1, cancelCode1: cancel, liveAlerts: async () => ({ own: [], branch_code1: [] }) } });
  const first = raiseCode1Now({ cause: 'duress', officerNumber: '4471' });
  await raiseCode1Now({ cause: 'duress', officerNumber: '4471' });
  await pollLiveNow();
  expect(safetyState().code1Earlier).toHaveLength(1);
  await cancelCode1('raised in error');
  expect(cancel.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['c2']);
  land({ id: 'c1-host' });
  await first;
  await new Promise((r) => setTimeout(r, 0));
  expect(cancel).toHaveBeenCalledWith('c1-host', 'raised in error', '4471', false);
  expect(safetyState().code1Earlier).toEqual([]);
});

it('Review round 14: an earlier Code 1 still open is the officer\'s own, not a Code 1 dispatch raised for them', async () => {
  const raiseCode1 = vi.fn(async () => ({ id: `c${raiseCode1.mock.calls.length}` }));
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1 } });
  await respond('code1', '', '4471');
  await respond('code1', '', '4471');
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1, liveAlerts: async () => ({ own: [{ id: 'c1', kind: 'code1', status: 'active' }, { id: 'c2', kind: 'code1', status: 'closed' }, { id: 'e9', kind: 'code1', status: 'active' }], branch_code1: [] }) } });
  await new Promise((r) => setTimeout(r, 2));
  await pollLiveNow();
  expect(safetyState().code1).toBeNull();
  expect(earlierCode1().map((e) => e.id)).toEqual(['c1']);
  expect(escalatedCode1().map((a) => a.id)).toEqual(['e9']);
});

it('Review round 18: with no live feed, an earlier Code 1 is let go after an hour (it can never be shown closed)', async () => {
  const raiseCode1 = vi.fn(async () => ({ id: `c${raiseCode1.mock.calls.length}` }));
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1, cancelCode1: vi.fn(async () => undefined) } });
  await respond('code1', '', '4471');
  await respond('code1', '', '4471');
  expect(earlierCode1().map((e) => e.id)).toEqual(['c1']);
  expect(earlierCode1(Date.now() + 61 * 60_000)).toEqual([]);
  // With a live feed it stays until dispatch shows it closed.
  vi.stubGlobal('window', { EnforcementMAPS: { raiseCode1, liveAlerts: async () => ({ own: [{ id: 'c1', kind: 'code1', status: 'active' }], branch_code1: [] }) } });
  expect(earlierCode1(Date.now() + 61 * 60_000).map((e) => e.id)).toEqual(['c1']);
});
