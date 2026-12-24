/** PR 158 follow-up: browser Back cannot start a scan on an officer's list after its day. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeDb, putList, saveScan } from '../src/lib/db';
import { newObservation } from '../src/lib/engine';
import { setBackendListMode } from '../src/lib/listPolicy';
import { rememberForReview, type PatrolReviewEntry } from '../src/lib/patrolReview';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import { localDateString } from '../src/lib/time';
import type { ScanRecord } from '../src/lib/types';
import type { App } from '../src/ui/app';
import { scanView } from '../src/ui/views/scan';
import { r2P, timed } from './fixtures';
import { clicker, read } from './templateReader';

vi.mock('../src/lib/ocr', async (real) => ({ ...(await real<typeof import('../src/lib/ocr')>()), warmUpOcr: async () => undefined }));

const TODAY = new Date(2026, 11, 24, 12, 0).getTime();
const DAY = 24 * 3_600_000;
const flushed = () => new Promise((r) => setTimeout(r, 60));
let clock = TODAY;
const app = { update: vi.fn(), navigate: vi.fn(), toast: vi.fn(), back: vi.fn(), modalOpen: () => false, settings: DEFAULT_SETTINGS };
let view: ReturnType<typeof scanView>;
const open = async () => { view = scanView({ id: 'day' }, app as unknown as App); await view.mount!(); };

beforeEach(async () => {
  await closeDb();
  await new Promise<void>((res) => { indexedDB.deleteDatabase('platewatch').onsuccess = () => res(); });
  clock = TODAY;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('location', { hash: '#/scan/day?from=home', href: 'http://localhost/', origin: 'http://localhost' });
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => undefined, removeEventListener: () => undefined, createElement: () => { throw new Error('no canvas'); } });
  setBackendListMode('enforcementmaps');
  await putList({ ...timed(), id: 'day', source: { origin: 'officer', serviceDay: localDateString(TODAY) } });
  vi.clearAllMocks();
});
afterEach(async () => {
  await view.unmount?.();
  setBackendListMode(undefined);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('opens the scanner on the list’s day', async () => {
  await open();
  expect(app.navigate).not.toHaveBeenCalled();
});

it('goes back to the overview after its day', async () => {
  clock = TODAY + DAY;
  await open();
  expect(app.navigate).toHaveBeenCalledWith('/', true);
});

it('leaves a run opened on its day alone after midnight', async () => {
  await open();
  clock = TODAY + DAY;
  view.render();
  await flushed();
  expect(app.navigate).not.toHaveBeenCalled();
});

it('still opens saved plates for review after its day, and takes no new capture', async () => {
  const list = { ...timed(), id: 'day' };
  const obs = newObservation({ id: 'o1', list, plate: 'ABC123', scanId: 's1', at: TODAY, instance: { restriction: r2P(), start: TODAY, end: TODAY + 7_200_000 } });
  await saveScan({
    id: 's1', listId: 'day', observationId: 'o1', plate: 'ABC123', key: 'ABC123', ocrText: 'ABC123', ocrConfidence: 90, corrected: false, outcome: 'recorded', recordedAtRead: true,
    meta: { capturedAt: TODAY, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test' },
    image: new Blob(['x']), thumb: new Blob(['x']), sha256: 'x', createdAt: TODAY,
  } as unknown as ScanRecord, obs);
  await rememberForReview({ scanId: 's1', observationId: 'o1', listId: 'day', plate: 'ABC123', raw: 'ABC123', at: TODAY, box: { x: 0, y: 0, width: 10, height: 5 }, frameWidth: 100, frameHeight: 50,
    decision: { kind: 'timed_new' } } as unknown as PatrolReviewEntry);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 100, height: 50, close: () => undefined }));
  clock = TODAY + DAY;
  await open();
  expect(app.toast).toHaveBeenCalledWith('1 plate from your last patrol to review', 'info');
  expect(app.navigate).not.toHaveBeenCalled();
  // The photo cannot be drawn here (no canvas), so the scanner offers typed entry: refused on this list.
  expect(read(view.render())).toContain('Enter plate without photo');
  clicker(view.render(), 'typed-capture')!();
  await flushed();
  expect(app.navigate).toHaveBeenCalledWith('/', true);
});
