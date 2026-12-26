// Owner's Code 1 field test, 26/12/2026: the diagnostics export held no trace of it. Each step of a
// Code 1 is recorded on the handset that raised it and on the one that heard it, with field diagnostics
// on or off, and never with a name, an officer number, a plate or a position.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cancelCode1, pollLiveNow, raiseCode1, receiveCode1, resetSafety, retryCode1Now } from '../src/lib/safety';
import { clearDiagnostics, configureDiagnostics, diagnosticsExport } from '../src/lib/diagnostics';

type Step = { kind: string; step: string; alert?: string; [k: string]: unknown };
const steps = async (): Promise<Step[]> => (JSON.parse(await (await diagnosticsExport('t')).text()).events as Step[]).filter((e) => e.kind === 'code1');
const names = async () => (await steps()).map((e) => e.step);
const host = (h: Record<string, unknown>) => vi.stubGlobal('window', { EnforcementMAPS: h });

beforeEach(async () => { configureDiagnostics(false); await clearDiagnostics(); });
afterEach(() => { resetSafety(); vi.unstubAllGlobals(); });

it('records a Code 1 from the press to its close, with field diagnostics off', async () => {
  let id = '';
  let own: Record<string, unknown>[] = [];
  host({ raiseCode1: async (c: { id: string }) => { id = c.id; own = [{ id, kind: 'code1', status: 'active' }]; return { id }; }, liveAlerts: async () => ({ own, branch_code1: [] }) });
  await raiseCode1({ cause: 'officer_duress', officerNumber: '4471' });
  own = [{ id, kind: 'code1', status: 'acknowledged', acknowledgedBy: 'Dana Dispatch (D1)' }];
  await pollLiveNow();
  await pollLiveNow();
  own = [{ id, kind: 'code1', status: 'cleared', acknowledgedBy: 'Dana Dispatch (D1)' }];
  await pollLiveNow();
  await vi.waitFor(async () => expect(await names()).toEqual(['pressed', 'sent', 'acknowledged', 'closed']));
  const all = await steps();
  expect(all[0]).toMatchObject({ cause: 'officer_duress', hasOfficer: true, hasLocation: false });
  expect(all[1]).toMatchObject({ attempt: 1 });
  expect(all[3]).toMatchObject({ status: 'cleared' });
  expect(new Set(all.map((e) => e.alert))).toEqual(new Set([id.slice(0, 8)]));
  expect(JSON.stringify(all)).not.toMatch(/4471|Dana|D1\)/);
});

it('records why a send failed and which attempt got through', async () => {
  let fail = true;
  host({ raiseCode1: async (c: { id: string }) => { if (fail) throw Object.assign(new Error('officer 4471 refused'), { status: 403, code: 'unknown_device' }); return { id: c.id }; }, liveAlerts: async () => ({ own: [], branch_code1: [] }) });
  await raiseCode1({ cause: 'officer_duress', officerNumber: '4471' });
  fail = false;
  await retryCode1Now();
  await vi.waitFor(async () => expect(await names()).toEqual(['pressed', 'failed', 'sent']));
  const all = await steps();
  expect(all[1]).toMatchObject({ attempt: 1, status: 403, code: 'unknown_device' });
  expect(all[2]).toMatchObject({ attempt: 2 });
  expect(JSON.stringify(all)).not.toContain('4471');
});

it('records a handset with no connection to dispatch, and a cancel', async () => {
  host({});
  await raiseCode1({ cause: 'officer_duress' });
  await vi.waitFor(async () => expect(await names()).toEqual(['pressed', 'unavailable']));
  resetSafety();
  await clearDiagnostics();
  host({ raiseCode1: async (c: { id: string }) => ({ id: c.id }), cancelCode1: async () => undefined, liveAlerts: async () => ({ own: [], branch_code1: [] }) });
  await raiseCode1({ cause: 'officer_duress' });
  await cancelCode1('pressed by 4471 in error');
  await vi.waitFor(async () => expect(await names()).toEqual(['pressed', 'sent', 'cancel_pressed', 'cancelled']));
  expect(JSON.stringify(await steps())).not.toContain('4471');
});

it("records a colleague's alarm sounding, Received, and the receipt reaching dispatch", async () => {
  let fail = true;
  host({ liveAlerts: async () => ({ own: [], branch_code1: [{ id: 'b1234567-rest', kind: 'code1', status: 'active', officerNumber: '4471', received: false }] }), receiveCode1: async () => { if (fail) throw new Error('offline'); } });
  await pollLiveNow();
  await pollLiveNow();
  await receiveCode1('b1234567-rest');
  fail = false;
  await pollLiveNow();
  await vi.waitFor(async () => expect(await names()).toEqual(['alarm_on', 'received_pressed', 'receipt_failed', 'receipt_sent']));
  expect((await steps()).every((e) => e.alert === 'b1234567')).toBe(true);
});
