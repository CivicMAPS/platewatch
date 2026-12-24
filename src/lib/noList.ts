/**
 * Owner 24/12/2026: a scan run with no list, "check only". Hot lists are checked and the plate's open
 * timings are shown; the plate, time, place and photo are recorded. No restriction is known, so no
 * timer starts and no overstay or permit offence is offered.
 *
 * It is a built-in hot list with no entries, so the scan flow treats it exactly as any other
 * check-only scan. It is never stored, synced or listed; its records carry `NO_LIST_ID`.
 */
import type { HotList, Observation } from './types';

/** Reserved: `refuseReservedList` keeps any stored list from using it, so a record's list ID says which it was. */
export const NO_LIST_ID = 'platewatch:no-list';
export const NO_LIST: Readonly<HotList> = Object.freeze({ id: NO_LIST_ID, type: 'hot', name: 'No list', notes: '', createdAt: 0, updatedAt: 0, entries: [] });

export const isNoList = (id: string | null | undefined): boolean => id === NO_LIST_ID;

/** A list saved under the reserved ID would scan with no timer: refuse it, whatever brought it. */
export function refuseReservedList(lists: readonly { id: string }[]): void {
  if (lists.some((l) => isNoList(l.id))) throw new Error('A list uses an ID reserved by PlateWatch. Nothing was saved.');
}

/** The plate's timings still running at `at`, on any segment (`key` as from `plateKey`). */
export function openTimings(observations: readonly Observation[], key: string, at: number): Observation[] {
  return observations.filter((o) => o.status === 'active' && o.key === key && o.startedAt < at && o.windowEndsAt > at);
}
