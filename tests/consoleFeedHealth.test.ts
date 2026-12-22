import { describe, expect, it } from 'vitest';
import { FEED_STALE_MS, feedHealth } from '../console-app/src/features/live/feedHealth';

describe('console alert feed health (review R1)', () => {
  const t0 = Date.parse('2026-12-22T01:00:00Z');
  it('is ok while polls succeed', () => {
    expect(feedHealth({ now: t0 + 4_000, updatedAt: t0, failing: false, startedAt: t0 - 60_000 })).toEqual({ state: 'ok' });
  });
  it('says failing as soon as a refresh fails, with the time of the last good one', () => {
    expect(feedHealth({ now: t0 + 4_000, updatedAt: t0, failing: true, startedAt: t0 - 60_000 })).toEqual({ state: 'failing', since: t0 });
  });
  it('says stale when no refresh has succeeded for a while (a suspended tab, a stalled network)', () => {
    expect(feedHealth({ now: t0 + FEED_STALE_MS + 1, updatedAt: t0, failing: false, startedAt: t0 - 60_000 })).toEqual({ state: 'stale', since: t0 });
  });
  it('gives the first request time, then warns if it never arrives', () => {
    expect(feedHealth({ now: t0 + 2_000, updatedAt: 0, failing: false, startedAt: t0 })).toEqual({ state: 'ok' });
    expect(feedHealth({ now: t0 + FEED_STALE_MS + 1, updatedAt: 0, failing: false, startedAt: t0 })).toEqual({ state: 'starting', since: null });
  });
});
