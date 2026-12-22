// Owner 13/12/2026: a timing started at the read whose plate was never reviewed comes back for review.
import { describe, expect, it } from 'vitest';
import { evidenceGeometry, stillToReview, type PatrolReviewEntry } from '../src/lib/patrolReview';

const entry = { scanId: 's1', box: { x: 400, y: 1000, width: 300, height: 100 }, frameWidth: 1440, frameHeight: 2560 } as PatrolReviewEntry;

describe('patrol plates to review after the app was closed', () => {
  it('only while the timing started at the read is running and nothing was recorded since', () => {
    expect(stillToReview(entry, { id: 's1' }, { status: 'active', lastScanId: 's1' })).toBe(true);
    expect(stillToReview(entry, { id: 's1' }, { status: 'active', lastScanId: 's2' })).toBe(false);
    expect(stillToReview(entry, { id: 's1' }, { status: 'reset', lastScanId: 's1' })).toBe(false);
    expect(stillToReview(entry, undefined, { status: 'active', lastScanId: 's1' })).toBe(false);
    expect(stillToReview(entry, { id: 's1' }, undefined)).toBe(false);
  });

  it('finds the plate in the saved photo, resized, above the data bar', () => {
    expect(evidenceGeometry(entry, 1440)).toEqual({ scale: 1, frameHeight: 2560, box: entry.box });
    expect(evidenceGeometry(entry, 720)).toEqual({ scale: 0.5, frameHeight: 1280, box: { x: 200, y: 500, width: 150, height: 50 } });
  });
});

it('holds both permits and timings for a required GPS fix', async () => {
  const { canRecordAtRead } = await import('../src/lib/patrolReview');
  expect(canRecordAtRead(true, null)).toBe(false);
  expect(canRecordAtRead(false, null)).toBe(true);
  expect(canRecordAtRead(true, { latitude: 0, longitude: 0 })).toBe(true);
});

it('recovers an unresolved permit without a timing only until review', () => {
  const permit = { ...entry, observationId: null, permit: true } as const;
  const scan = { id: 's1', recordedAtRead: true } as const;
  expect(stillToReview(permit, scan, undefined)).toBe(true);
  expect(stillToReview(permit, { ...scan, supersededAtReview: true }, undefined)).toBe(false);
  expect(stillToReview(permit, { ...scan, reviewAuto: { confidence: 100, threshold: 90, at: 1, reasons: [] } }, undefined)).toBe(false);
});

it('retains late votes across restart without resurrecting a reviewed capture', async () => {
  const { rememberForReview, awaitingReview, reviewed, updateReviewReadings } = await import('../src/lib/patrolReview');
  const { closeDb } = await import('../src/lib/db');
  await rememberForReview(entry);
  const votes = { ABC123: 3, ABC128: 2 };
  await updateReviewReadings(entry.scanId, ['ABC128'], votes);
  await closeDb();
  expect(await awaitingReview()).toMatchObject([{ variants: ['ABC128'], votes }]);
  await reviewed(entry.scanId);
  await updateReviewReadings(entry.scanId, ['ABC129'], votes);
  expect(await awaitingReview()).toEqual([]);
});
