/**
 * Review R1 (22/12/2026): whether the console's alert feed is current. The banners and the siren have
 * no other source, so a dispatcher must see on every page when it stopped updating: a failed request,
 * or no successful one for a while (a throttled or suspended background tab, a stalled network).
 * Known open alerts stay on screen meanwhile (React Query keeps the last data on an error).
 */
export const FEED_STALE_MS = 15_000; // about four missed polls at 4 s

export type FeedHealth = { state: 'ok' } | { state: 'stale' | 'failing' | 'starting'; since: number | null };

export function feedHealth(o: { now: number; updatedAt: number; failing: boolean; startedAt: number }): FeedHealth {
  const since = o.updatedAt || null;
  if (o.failing) return { state: 'failing', since };
  if (!o.updatedAt) return o.now - o.startedAt > FEED_STALE_MS ? { state: 'starting', since: null } : { state: 'ok' };
  return o.now - o.updatedAt > FEED_STALE_MS ? { state: 'stale', since } : { state: 'ok' };
}
