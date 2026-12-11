import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseImportFile, planImport } from '../src/lib/importer';
import { searchTimedLists } from '../src/lib/listIndex';
import { matchMelbourneAddress, melbourneRoadSegment, type MelbourneAddressIndex } from '../src/lib/melbourneAddresses';
import type { TimedList } from '../src/lib/types';

const text = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const systemFile = 'public/melbourne/system-lists.json';

describe('Melbourne system lists', () => {
  it('imports named road segments intact, keeping bays searchable as references', () => {
    const parsed = parseImportFile(text(systemFile), 'Melbourne');
    expect(parsed.issues).toEqual([]);
    const plan = planImport(parsed.drafts, [], { updateExisting: true });
    expect(plan.created).toHaveLength(3236);
    expect(plan.placeholders).toBe(3236);
    const lists = plan.created as TimedList[];
    expect(new Set(lists.map((l) => l.roadSegmentId)).size).toBe(3234);
    expect(lists.every((l) => l.source?.origin === 'system' && !l.payment)).toBe(true);
    expect(searchTimedLists(lists, 'bay 67857').map(({ list }) => list.id).sort()).toEqual([
      'com-21649-north', 'com-21649-south',
    ]);
    expect(searchTimedLists(lists, 'bay 751458')).toEqual([]);
  });

  it('retains entered restrictions, verified bays and ID on re-import', () => {
    const parsed = parseImportFile(text(systemFile), 'Melbourne');
    const drafts = parsed.drafts.filter((d) => d.kind === 'timed' && d.systemId === 'com-21649-north');
    const first = planImport(drafts, [], { updateExisting: true }).created[0] as TimedList;
    const restriction = { id: 'rp', code: '1P', limitMinutes: 60, graceMinutes: 0, days: [1] as [1], startTime: '08:00', endTime: '18:00', allDay: false, description: '' };
    const edited = { ...first, id: 'already-has-scans', notes: 'Sign surveyed', bays: [99], restrictions: [restriction] };
    const second = planImport(drafts, [edited], { updateExisting: true });
    expect(second.created).toEqual([]);
    expect(second.updated[0]).toMatchObject({ id: edited.id, bays: [99], notes: 'Sign surveyed', restrictions: [restriction] });
    expect(melbourneRoadSegment(edited)).toBe('21649');
    expect(melbourneRoadSegment({ ...edited, displayId: 'copp-21649' })).toBeUndefined();
    expect(melbourneRoadSegment({ ...edited, roadSegmentId: '20055' })).toBeUndefined();
  });
});

describe('offline permit GPS lookup', () => {
  const index = JSON.parse(text('public/melbourne/address-index.json')) as MelbourneAddressIndex;
  const atRoyalParade = { latitude: -37.795161, longitude: 144.957768, accuracy: 1 };
  const registered = { street: 'Royal Pde.', streetNumber: '61' };

  it('uses the bundled exact street number and council segment for the capture fix', () => {
    expect(matchMelbourneAddress(index, registered, '22363', atRoyalParade, 1000)).toEqual({
      status: 'at_address', distanceM: 0, accuracyM: 1, source: 'melbourne_directory',
    });
    for (const [address, seg] of [[{ ...registered, streetNumber: '61A' }, '22363'], [registered, '20055'], [{ ...registered, street: 'Royal Road' }, '22363']] as const) {
      expect(matchMelbourneAddress(index, address, seg, atRoyalParade, 1000)).toEqual({ status: 'confirm', reason: 'different_address' });
    }
  });

  it('asks for confirmation when the fix is poor, stale, or also covers a cross street', () => {
    expect(matchMelbourneAddress(index, registered, '22363', { ...atRoyalParade, accuracy: 16 }, 1000)).toMatchObject({ reason: 'poor_accuracy' });
    expect(matchMelbourneAddress(index, registered, '22363', atRoyalParade, 16_000)).toMatchObject({ reason: 'stale_fix' });
    const street = index.streets.indexOf('Royal Parade');
    const nearCorner: MelbourneAddressIndex = {
      streets: index.streets,
      cells: { '-37796:144957': [[street, '61', -37795161, 144957768, 22363], [0, '10', -37795180, 144957768, 65432]] },
    };
    expect(matchMelbourneAddress(nearCorner, registered, '22363', { ...atRoyalParade, accuracy: 4 }, 1000)).toMatchObject({ reason: 'ambiguous_address' });
  });
});
