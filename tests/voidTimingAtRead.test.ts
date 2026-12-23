/**
 * PR #148 review: closing a timing started at the read says whether it was reset, so `rt_recheck`
 * does not report a corrected plate's timing as voided when it was kept.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getObservation, saveScan } from '../src/lib/db';
import { newObservation, timingLocation } from '../src/lib/engine';
import { voidTimingAtRead } from '../src/lib/patrolReview';
import type { ScanRecord } from '../src/lib/types';
import { at, r2P, timed } from './fixtures';

const FIRST = at(2026, 12, 20, 16, 20);
const list = timed({ id: 'seg', restrictions: [r2P({ days: [0, 1, 2, 3, 4, 5, 6] })] });
const instance = { restriction: list.restrictions[0]!, start: at(2026, 12, 20, 8), end: at(2026, 12, 20, 18) };
const timing = newObservation({ id: 't1', list, plate: 'BES594', scanId: 's1', at: FIRST, instance });
const scan: ScanRecord = {
  id: 's1', listId: list.id, observationId: 't1', plate: 'BES594', key: 'BES594', ocrText: '', ocrConfidence: 90, corrected: false, outcome: 'recorded',
  meta: { capturedAt: FIRST, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: null, locationAgeMs: null, userAgent: 'test', timingLocation: timingLocation(list) },
  image: new Blob(['x']), thumb: new Blob(['x']), sha256: 'x', createdAt: FIRST,
};
const auto = { scanId: 's1', observationId: 't1', plate: 'BES594' };

beforeEach(async () => {
  await closeDb();
  await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); });
});

describe('voidTimingAtRead', () => {
  it('resets a running timing started at the read and says so', async () => {
    await saveScan(scan, timing);
    expect(await voidTimingAtRead(auto, 'plate_corrected')).toBe(true);
    expect((await getObservation('t1'))?.status).toBe('reset');
  });

  it('keeps a timing seen again since, and says it was not reset', async () => {
    await saveScan(scan, { ...timing, lastScanId: 's2' });
    expect(await voidTimingAtRead(auto, 'plate_corrected')).toBe(false);
    expect((await getObservation('t1'))?.status).toBe('active');
  });

  it('keeps a timing already closed, and says it was not reset', async () => {
    await saveScan(scan, { ...timing, status: 'reset', closedAt: FIRST + 60_000 });
    expect(await voidTimingAtRead(auto, 'plate_corrected')).toBe(false);
    expect(await voidTimingAtRead({ ...auto, scanId: 'missing' }, 'plate_corrected')).toBe(false);
  });
});
