/**
 * Shared hot lists (owner 26/12/2026): every council's hot lists protect every council's officers.
 * Only the plate, vehicle, risk level, risk tags, alert message and reporting council cross. The registered
 * owner's description, notes, list name, officers, hits and Code 1 stay with the reporting council;
 * the server leaves them out (`server/sharedHotLists.ts`).
 *
 * On the handset they are kept apart from its own lists: checked on every scan, and never edited,
 * exported in a backup or sent to a server.
 */
import type { HotEntry, HotList } from './types';

/** What the server sends: one group per reporting council. */
export interface SharedHotGroup { council: string; entries: HotEntry[] }

const PREFIX = 'shared-hot:';
export const isSharedHotList = (id: string): boolean => id.startsWith(PREFIX);

export function toSharedHotLists(groups: readonly SharedHotGroup[]): HotList[] {
  return groups.map((g) => ({
    id: PREFIX + g.council, type: 'hot', name: `${g.council.toUpperCase()} hot list`, notes: '', createdAt: 0, updatedAt: 0,
    source: { origin: 'system' }, sharedBy: g.council, entries: g.entries,
  }));
}
