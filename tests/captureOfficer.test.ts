/**
 * Review 95a76e4, R06: a scan keeps the officer who captured it. A shared handset that is handed over
 * before its captures are sent sends them under the officer at the shutter, not the next officer.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let release: (() => void) | undefined;
vi.mock('../src/lib/geo', () => ({
  geo: { fixForCapture: () => new Promise((res) => { release = () => res(null); }) },
}));

import { captureMeta } from '../src/lib/capture';
import { closeDb, saveScan } from '../src/lib/db';
import { holdSync, installBackend, syncNow } from '../src/lib/backend';
import { startSafety } from '../src/lib/safety';
import { DEFAULT_SETTINGS, type ScanRecord, type Settings } from '../src/lib/types';

let settings: Settings;
let sent: Record<string, unknown>[];

beforeEach(async () => {
  await closeDb();
  await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
  settings = { ...DEFAULT_SETTINGS, backendUrl: 'https://a.example', backendToken: 'token', officerNumber: '4471' };
  sent = [];
  await startSafety(() => settings);
  installBackend(() => settings);
  holdSync(false);
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const path = input.slice('https://a.example'.length);
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (path === '/api/health') return json({ ok: true, council: 'test', version: '1', features: [] });
    if (path === '/api/devices/register') return json({ keyId: 'k1', status: 'approved', council: 'test' });
    if (path.startsWith('/api/updates')) return json({ cursor: 0, infringements: [] });
    if (path.startsWith('/api/tags/removals')) return json({ removals: [], receiptCursor: 0 });
    if (path.startsWith('/api/tags?')) return json({ tags: [], cursor: 0, more: false });
    if (path.startsWith('/api/lists?')) return json({ lists: [], cursor: 0, more: false });
    if (path === '/api/sync') {
      sent.push(...((JSON.parse(String(init.body)) as { scans?: Record<string, unknown>[] }).scans ?? []));
      return json({ rejected: [] });
    }
    return json({});
  }));
});
afterEach(() => vi.unstubAllGlobals());

const scan = (id: string, officer?: string): ScanRecord => ({
  id, listId: 'l1', observationId: null, plate: 'ABC123', key: 'ABC123', ocrText: 'ABC123', ocrConfidence: 90, corrected: false, outcome: 'recorded',
  meta: { ...(officer ? { officerNumber: officer } : {}), capturedAt: 1000, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 't' },
  image: new Blob(['i']), thumb: new Blob(['t']), sha256: 'a'.repeat(64), createdAt: 1000,
}) as unknown as ScanRecord;

it('records the officer at the shutter, even if the handset changes hands while the fix is awaited', async () => {
  const meta = captureMeta(1000);
  settings = { ...settings, officerNumber: '5123' };
  release!();
  expect((await meta).officerNumber).toBe('4471');
});

it('sends a scan under its capturing officer; a scan from before capture officers were kept is sent with none', async () => {
  await saveScan(scan('s1', '4471'));
  await saveScan(scan('s2'));
  settings = { ...settings, officerNumber: '5123' };
  await syncNow();
  const byId = Object.fromEntries(sent.map((s) => [s.id, s]));
  expect(byId.s1).toMatchObject({ officerNumber: '4471', meta: { officerNumber: '4471' } });
  expect(byId.s2!.officerNumber).toBe('5123'); // for a server from before 1.6.7 only; meta says unknown
  expect((byId.s2!.meta as Record<string, unknown>).officerNumber).toBe('');
});
