/**
 * Diagnostics added after the field diagnostics of 20 December 2026 (build 647): the check of a
 * corrected plate, and the native patrol's pauses.
 */
import { describe, expect, it } from 'vitest';
import { lifecycleDiag, recheckDiag } from '../src/lib/patrolDiag';

const base = { listId: 'l-1', decision: 'timed_new', hotHits: 0, readTimingVoided: true, latencyMs: 42 };

describe('recheckDiag: the check that runs after a plate correction', () => {
  it('logs a corrected plate with what was read and what the check decided', () => {
    expect(recheckDiag({ ...base, ocr: { plate: 'BES594', engine: 'patrol' }, plate: 'BGS594' })).toEqual({
      plate: 'BGS594', ocrPlate: 'BES594', listId: 'l-1', engine: 'patrol', decision: 'timed_new', hotHits: 0, readTimingVoided: true, latencyMs: 42,
    });
  });

  it('a plate confirmed as read is not a correction (same rule as the record event)', () => {
    expect(recheckDiag({ ...base, ocr: { plate: 'dno-653' }, plate: 'DNO653' })).toBeNull();
    expect(recheckDiag({ ...base, ocr: null, plate: 'DNO653' })).toBeNull();
  });

  it('a typed plate replacing the read is logged, and the latency is never negative', () => {
    expect(recheckDiag({ ...base, ocr: { plate: 'NNA021' }, plate: '1ZP4NN', latencyMs: -5 })).toMatchObject({ ocrPlate: 'NNA021', plate: '1ZP4NN', engine: null, latencyMs: 0 });
  });
});

describe('lifecycleDiag: the native patrol paused and resumed', () => {
  it('keeps the time it happened and the pause length on a resume', () => {
    expect(lifecycleDiag('walking', { state: 'pause', at: 1_000 })).toEqual({ data: { mode: 'walking', state: 'pause' }, at: 1_000 });
    expect(lifecycleDiag('walking', { state: 'resume', at: 86_500, pausedMs: 85_500 })).toEqual({ data: { mode: 'walking', state: 'resume', pausedMs: 85_500 }, at: 86_500 });
  });
});
