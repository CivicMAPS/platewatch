import { afterEach, expect, it, vi } from 'vitest';
import { checkChosenPrinter, choosePrinter, copies, inspectPrinter, printNotice, printSample, printStatus, reconcilePrint, usableWidth } from '../src/lib/printer';
import { printFailure } from '../src/lib/printFailure';
import { clearDiagnostics, configureDiagnostics, diagnosticsExport } from '../src/lib/diagnostics';
import { deleteKv } from '../src/lib/db';
import { requireTestBackend, checkService } from '../src/lib/noticeApproval';
import type { IssuedRecord } from '../src/lib/types';
import { getKv, getKvsByPrefix, putKv } from '../src/lib/db';
import type { PrintAttempt } from '../src/lib/noticeJob';

const transport = vi.hoisted(() => ({ print: vi.fn(), inspect: vi.fn(), checkPermissions: vi.fn(), listPaired: vi.fn() }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
  registerPlugin: () => transport,
}));
const profile = { language: 'hybrid_xml_zpl', model: 'ZQ310 Plus', maximum: 384, width: 384, media: 'continuous', ready: true, manual: '', dpm: 8 };
const paired = { address: 'test', name: 'Misleading ZQ630' };
const record: IssuedRecord = {
  number: '00001234567890123456', handoffId: 'test', handoff: {}, offenceCode: '701', offenceOverridden: false,
  issuedAt: '2026-01-01T11:01:00+11:00', timeFrom: '2026-01-01T08:00:00+11:00', timeTo: '2026-01-01T11:00:00+11:00',
  officerNumber: '0001', notes: '', vehicle: { registration: 'TEST' }, service: { method: 'hand' },
};
async function prepare() {
  await choosePrinter(paired);
  transport.inspect.mockResolvedValue(profile);
  await inspectPrinter(paired);
  transport.print.mockResolvedValue({ readyAfter: true });
  vi.stubGlobal('window', { confirm: () => true });
}
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });

it('rejects unverified language and bad widths, caps an unidentified printer and respects configuration', () => {
  expect(() => usableWidth()).toThrow();
  expect(() => usableWidth({ ...profile, language: 'line_print' })).toThrow();
  expect(() => usableWidth({ ...profile, dpm: 12 })).toThrow();
  expect(() => usableWidth({ ...profile, width: 300 })).toThrow();
  expect(usableWidth({ ...profile, maximum: 0, width: 832 })).toBe(384);
  expect(usableWidth({ ...profile, maximum: 832, width: 576 })).toBe(576);
});
it('keeps live issuance closed without approved wording', () => {
  expect(() => requireTestBackend('https://platewatch.example.org')).toThrow(/blocked/);
  expect(() => requireTestBackend('http://localhost:80@example.org')).toThrow();
  expect(() => requireTestBackend('http://127.0.0.1:8123')).not.toThrow();
});
it('offline retry and reprint keep the original record and only count physical confirmations', async () => {
  await prepare();
  const before = structuredClone(record);
  transport.print.mockRejectedValueOnce({ code: 'NOT_SENT' }).mockRejectedValueOnce({ code: 'UNCERTAIN' });
  await expect(printNotice(record,'test')).rejects.toMatchObject({ code: 'NOT_SENT' });
  await expect(printNotice(record,'test')).rejects.toThrow(/uncertain/);
  expect(transport.print).toHaveBeenCalledTimes(2);
  expect(await copies(record)).toMatchObject({ prints: 0, previous: 'uncertain' });
  // No second copy after an uncertain transmission until the officer has checked the paper (P0.3).
  await expect(printNotice(record,'test')).rejects.toMatchObject({ code: 'CHECK_PRINT' });
  expect(transport.print).toHaveBeenCalledTimes(2);
  await reconcilePrint(record, false);
  vi.stubGlobal('window', { confirm: vi.fn().mockReturnValueOnce(false).mockReturnValue(true) });
  expect(await printNotice(record,'test')).toBe(false);
  expect((await copies(record)).prints).toBe(0);
  await printNotice(record,'test');
  await printNotice(record,'test');
  expect((await copies(record)).prints).toBe(2);
  for (const [job] of transport.print.mock.calls) {
    expect(job.width).toBe(384);
    expect(job.data).toContain('^FD>;' + record.number);
  }
  expect(record).toEqual(before);
  expect(await getKvsByPrefix('service:')).toEqual([]);
});
it('synthetic tests cannot duplicate jobs or change notice history', async () => {
  await prepare();
  const before = await getKvsByPrefix('printLog:');
  const pending = printSample('test','calibration');
  await expect(printSample('test','stress')).rejects.toThrow(/in progress/);
  await pending;
  expect(transport.print).toHaveBeenCalledTimes(1);
  expect(await getKvsByPrefix('printLog:')).toEqual(before);
  expect(await getKvsByPrefix('service:')).toEqual([]);
});

it('preserves posting on existing live records and requires positive physical counts on street tests', () => {
  const remote = 'https://platewatch.example.org';
  expect(() => checkService(remote,'post',0)).not.toThrow();
  for (const method of ['hand','affix'] as const) {
    expect(() => checkService(remote,method,1)).toThrow(/blocked/);
    expect(() => checkService('http://localhost:3000',method,0)).toThrow(/physical/);
    expect(() => checkService('http://localhost:3000',method,1)).not.toThrow();
  }
});

const other: IssuedRecord = { ...record, number: '00001234567890129999', handoffId: 'p03' };
const logOf = async (r: IssuedRecord) => (await getKv<PrintAttempt[]>('printLog:' + r.handoffId + ':' + r.number)) ?? [];

it('a print cut off by a restart is checked on paper before a reprint, which keeps the number and is counted', async () => {
  await prepare();
  // The app closed while the first job was being written: only its start was saved.
  await putKv('printLog:' + other.handoffId + ':' + other.number, [{ id: 'a1', at: '2026-12-17T09:00:00+11:00', outcome: 'started', attempt: 1 }]);
  expect(await printStatus(other)).toMatchObject({ state: 'interrupted', needsReconcile: true, attempts: 1, copies: 0 });
  await expect(printNotice(other, 'test')).rejects.toMatchObject({ code: 'CHECK_PRINT' });
  expect(transport.print).not.toHaveBeenCalled();
  // The officer finds the copy: it counts, and nothing more is sent on its own.
  expect(await reconcilePrint(other, true)).toMatchObject({ state: 'confirmed', copies: 1, needsReconcile: false });
  await expect(reconcilePrint(other, true)).rejects.toThrow(/no print outcome/);
  expect(await printNotice(other, 'test')).toBe(true);
  const log = await logOf(other);
  expect(log.filter((a) => a.outcome === 'reconciled')).toEqual([expect.objectContaining({ id: 'a1', printed: true, attempt: 1 })]);
  expect(log.filter((a) => a.outcome === 'confirmed')).toEqual([expect.objectContaining({ attempt: 2 })]);
  expect(transport.print.mock.calls[0]![0].data).toContain('^FD>;' + other.number);
  expect(await copies(other)).toMatchObject({ prints: 2 });
});

it('a transmission nobody answered (the app closed at the question) is not taken for a printed copy', async () => {
  await prepare();
  const third = { ...other, number: '00001234567890128888' };
  vi.stubGlobal('window', { confirm: () => { throw new Error('closed'); } });
  await expect(printNotice(third, 'test')).rejects.toThrow('closed');
  expect(await printStatus(third)).toMatchObject({ state: 'awaiting_answer', transmissions: 1, copies: 0, needsReconcile: true });
  vi.stubGlobal('window', { confirm: () => true });
  await expect(printNotice(third, 'test')).rejects.toMatchObject({ code: 'CHECK_PRINT' });
  expect(transport.print).toHaveBeenCalledTimes(1);
  expect(await reconcilePrint(third, false)).toMatchObject({ state: 'unconfirmed', copies: 0, needsReconcile: false });
});

type Ev = { kind: string; [k: string]: unknown };
const events = async () => JSON.parse(await (await diagnosticsExport('test')).text()).events as Ev[];

it('a missing or zero-width inspection is renewed before the job, not failed in a millisecond (P0.2)', async () => {
  await prepare();
  configureDiagnostics(true);
  await clearDiagnostics();
  // The saved inspection is gone (a failed inspection deletes it): the job inspects again first.
  await deleteKv('printer:' + paired.address);
  expect(await printSample('test', 'calibration')).toBe(true);
  expect(transport.inspect).toHaveBeenCalledTimes(2);
  expect(transport.print).toHaveBeenCalledTimes(1);
  // A zero width saved: renewed; the first renewal fails, the second (after a pause) is ready.
  await putKv('printer:' + paired.address, { ...profile, width: 0, ready: false });
  transport.inspect.mockRejectedValueOnce({ message: 'Printer unavailable', code: 'NOT_SENT', data: { stage: 'connect', ms: 3200, error: 'IOException' } }).mockResolvedValueOnce(profile);
  expect(await printSample('test', 'calibration')).toBe(true);
  expect(transport.print).toHaveBeenCalledTimes(2);
  const jobs = (await events()).filter((e) => e.kind === 'printer_job');
  expect(jobs.at(-1)).toMatchObject({ outcome: 'confirmed', refreshed: 2, job: expect.any(String) });
  expect(typeof jobs.at(-1)!.ms).toBe('number');
  expect((await events()).filter((e) => e.kind === 'printer_inspected')).toContainEqual(expect.objectContaining({ ok: false, native: 'connect', nativeMs: 3200, error: 'IOException' }));
  configureDiagnostics(false);
}, 15000);

it('when the printer stays unavailable nothing is sent, the stage is kept and a retry is allowed (P0.2)', async () => {
  await prepare();
  configureDiagnostics(true);
  await clearDiagnostics();
  const fourth = { ...other, number: '00001234567890127777' };
  await deleteKv('printer:' + paired.address);
  transport.inspect.mockRejectedValue({ message: 'Turn on Bluetooth before printing.', code: 'NOT_SENT', data: { stage: 'adapter', ms: 2 } });
  await expect(printNotice(fourth, 'test')).rejects.toMatchObject({ code: 'NOT_SENT' });
  expect(transport.print).not.toHaveBeenCalled();
  expect(transport.inspect).toHaveBeenCalledTimes(3); // prepare, then two bounded tries
  const failed = (await events()).filter((e) => e.kind === 'printer_job').at(-1)!;
  expect(failed).toMatchObject({ outcome: 'failed', stage: 'profile', native: 'adapter', handoff: fourth.handoffId, attempt: 1, refreshed: 2 });
  expect(JSON.stringify(failed)).not.toContain(fourth.number);
  // Failed before sending: not a print to reconcile, so the next job goes ahead.
  expect(await printStatus(fourth)).toMatchObject({ needsReconcile: false, copies: 0 });
  transport.inspect.mockResolvedValue(profile);
  expect(await printNotice(fourth, 'test')).toBe(true);
  configureDiagnostics(false);
}, 15000);

it('keeps the native stage and class name only, and says when the width was not reported (P0.2)', () => {
  expect(printFailure('send', { message: 'Print outcome uncertain.', code: 'UNCERTAIN', data: { stage: 'write', ms: 812.4, error: 'IOException' } }))
    .toEqual({ stage: 'send', code: 'UNCERTAIN', reason: 'Print outcome uncertain.', native: 'write', nativeMs: 812, error: 'IOException' });
  expect(printFailure('send', { message: 'x', data: { stage: 'elsewhere', ms: -1, error: 'read failed: 00:11:22:33:44:55' } })).toEqual({ stage: 'send', reason: 'x' });
  expect(() => usableWidth({ ...profile, width: 0 })).toThrow(/did not report its print width/);
});

it('on resume, says whether the chosen printer is still paired without asking for permission (P0.2)', async () => {
  await choosePrinter(paired);
  transport.checkPermissions.mockResolvedValue({ bluetooth: 'prompt' });
  expect(await checkChosenPrinter()).toBe('unknown');
  expect(transport.listPaired).not.toHaveBeenCalled();
  transport.checkPermissions.mockResolvedValue({ bluetooth: 'granted' });
  transport.listPaired.mockResolvedValue({ devices: [paired] });
  expect(await checkChosenPrinter()).toBe('paired');
  transport.listPaired.mockResolvedValue({ devices: [] });
  expect(await checkChosenPrinter()).toBe('unpaired');
  await choosePrinter(null);
  expect(await checkChosenPrinter()).toBe('none');
});

it('sends the 380-dot ZQ310 Plus samples and workflow with centred bars and preserved margins', async () => {
  await prepare();
  transport.inspect.mockResolvedValue({ ...profile, model: 'ZQ310 Plus-200dpi', width: 380 });
  await inspectPrinter(paired);
  for (const kind of ['calibration', 'representative', 'stress'] as const) await printSample('field380', kind);
  await printNotice({ ...record, handoffId: 'field380' }, 'field380');
  expect(transport.print).toHaveBeenCalledTimes(4);
  for (const [job] of transport.print.mock.calls) {
    expect(job.width).toBe(380);
    expect(job.data).toContain('^PW380^LL');
    expect(job.data).toMatch(/\^FO45,\d+\^BY2\^BCN.*\^FD>;00001234567890123456/);
  }
  expect(transport.print.mock.calls[0]![0].data).toMatch(/\^FO361,\d+\^GB3,80,3/);
  expect(() => usableWidth({ ...profile, width: 379 })).toThrow();
});

it('blocks a complete profile without readiness before entering the send stage', async () => {
  await prepare();
  const busy = { ...profile, ready: false };
  await putKv('printer:' + paired.address, busy);
  transport.inspect.mockResolvedValue(busy);
  await expect(printSample('test', 'calibration')).rejects.toThrow(/not ready/i);
  expect(transport.print).not.toHaveBeenCalled();
});

it('distinguishes an absent language reply from an incompatible shared printer', () => {
  expect(() => usableWidth({ ...profile, language: '' })).toThrow(/did not report.*language/i);
  expect(() => usableWidth({ ...profile, language: 'line_print' })).toThrow(/incompatible/i);
});
