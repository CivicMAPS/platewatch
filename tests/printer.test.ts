import { afterEach, expect, it, vi } from 'vitest';
import { choosePrinter, copies, inspectPrinter, printNotice, printSample, usableWidth } from '../src/lib/printer';
import { requireTestBackend, checkService } from '../src/lib/noticeApproval';
import type { IssuedRecord } from '../src/lib/types';
import { getKvsByPrefix } from '../src/lib/db';

const transport = vi.hoisted(() => ({ print: vi.fn(), inspect: vi.fn() }));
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
