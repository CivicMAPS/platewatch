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
