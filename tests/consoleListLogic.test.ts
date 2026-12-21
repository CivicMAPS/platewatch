import { describe, expect, it } from 'vitest';
import { NO_FILTERS, combineRepeats, listChanges, repeatedIn, withEntryIds, isAddOnlyFile, listsInFile, sameNamesInFile, scannedWarning, duplicateGroups, filterLists, kerbKey, listNameKey, nameGroupsById, whereLine, areasOf, type ListSummary } from '../console-app/src/features/lists/listLogic';

const seg = (o: Partial<NonNullable<ListSummary['segment']>> = {}) => ({ street: 'Smoke Street', fromStreet: 'First Road', toStreet: 'End Lane', side: 'north', suburb: 'Testville', subFrom: '', subTo: '', placed: true, ...o });
const list = (o: Partial<ListSummary>): ListSummary => ({ id: 'x', type: 'timed', source: 'system', name: 'X', entries: null, updatedAt: 0, payStay: [], meters: [], codes: [], ...o });

describe('new console list logic (same as the current console)', () => {
  it('finds two lists on one kerb whatever the cross street order and street type spelling', () => {
    const a = list({ id: 'a', segment: seg() });
    const b = list({ id: 'b', segment: seg({ street: 'Smoke St', fromStreet: 'End Lane', toStreet: 'First Rd' }) });
    const other = list({ id: 'c', segment: seg({ side: 'south' }) });
    expect(kerbKey(a)).toBe(kerbKey(b));
    expect([...duplicateGroups([a, b, other])]).toEqual([['a', 2], ['b', 2]]);
    expect(kerbKey(list({ type: 'allow', segment: seg() }))).toBeNull();
  });

  it('matches names ignoring case, punctuation and leading zeros', () => {
    expect(listNameKey('COPP-RPA-09')).toBe(listNameKey('copp rpa 9'));
    expect(listNameKey('COPP-RPA-10')).not.toBe(listNameKey('COPP-RPA-1'));
  });

  it('filters by every search word, type, PEA none, and the Show choices', () => {
    const lists = [
      list({ id: 'k1', name: 'Placed', patrolZone: '12', codes: ['2P'], segment: seg() }),
      list({ id: 'k2', name: 'Unplaced', segment: seg({ placed: false }) }),
      list({ id: 'p1', type: 'allow', name: 'COPP-RPA-9', plates: ['ABC123'] }),
      list({ id: 'p2', type: 'allow', name: 'COPP-RPA-09', plates: [] }),
    ];
    const named = nameGroupsById([{ type: 'allow', ids: ['p1', 'p2'] }]);
    const ids = (f: Partial<typeof NO_FILTERS>, sel = new Set<string>()) => filterLists(lists, { ...NO_FILTERS, ...f }, duplicateGroups(lists), named, sel).map((l) => l.id);
    expect(ids({ q: 'smoke first' })).toEqual(['k1', 'k2']);
    expect(ids({ q: 'abc123' })).toEqual(['p1']);
    expect(ids({ q: '2p' })).toEqual(['k1']);
    expect(ids({ type: 'allow' })).toEqual(['p1', 'p2']);
    expect(ids({ pea: '-' })).toEqual(['k2', 'p1', 'p2']);
    expect(ids({ show: 'unplaced' })).toEqual(['k2']);
    expect(ids({ show: 'unsigned' })).toEqual(['k2']);
    expect(ids({ show: 'names' })).toEqual(['p1', 'p2']);
    expect(ids({ show: 'selected' }, new Set(['p2']))).toEqual(['p2']);
  });

  it('describes where a kerb is on one line', () => {
    expect(whereLine(list({ segment: seg(), patrolZone: '12', payStay: ['7514'], codes: ['2P', 'no_stopping'] }))).toBe('Testville · PEA 12 · PayStay 7514 · 2P · No stopping');
  });

  it('warns before deleting lists scanned today, and says nothing otherwise', () => {
    expect(scannedWarning(0)).toBe('');
    const at = new Date(2026, 11, 19, 9, 5).getTime();
    expect(scannedWarning(1, at)).toContain('1 list was scanned today (last 09:05). Deleting ends any timings running on it');
    expect(scannedWarning(3, at)).toContain('3 lists were scanned today');
  });

  it('reads a publish file and finds same-name permit lists inside it', () => {
    const lists = [{ id: '1', type: 'allow', name: 'COPP-RPA-9' }, { id: '2', type: 'allow', name: 'copp rpa 09' }, { id: '3', type: 'hot', name: 'COPP-RPA-9' }, { id: '4', type: 'timed', name: 'X' }, { id: '5', type: 'timed', name: 'X' }];
    expect(listsInFile({ lists })).toHaveLength(5);
    expect(listsInFile(lists)).toHaveLength(5);
    expect(listsInFile({ nothing: true })).toEqual([]);
    expect(sameNamesInFile(lists)).toEqual(['COPP-RPA-9 = copp rpa 09']);
    expect(isAddOnlyFile({ schema: 'platewatch.melbourne_system_lists.v1', lists })).toBe(true);
    expect(isAddOnlyFile({ lists })).toBe(false);
  });
});

describe('new console list editor logic', () => {
  it('gives entries with no ID or a shared ID their own, keeping the others', () => {
    const out = withEntryIds([{ id: 'a', plate: 'A1' }, { id: 'a', plate: 'A2' }, { plate: 'B1' }, null], () => 'r');
    expect(out.map((e) => e.id)).toEqual(['a', 'e-loaded-1-r', 'e-loaded-2-r']);
    expect(withEntryIds(undefined)).toEqual([]);
  });

  it('keeps the latest of a repeated plate with its ID, fills its blanks, and leaves other entries alone', () => {
    const entries = [
      { id: 'a1', plate: 'aaa 111', label: 'first', permitNo: 'P1', addedAt: 1 },
      { id: 'b1', plate: 'BBB222', label: 'unique' },
      { id: 'a2', plate: 'AAA111', label: '', addedAt: 2 },
    ];
    expect([...repeatedIn(entries)]).toEqual([['AAA111', [0, 2]]]);
    const out = combineRepeats(entries);
    expect(out).toEqual([{ id: 'a2', plate: 'AAA111', key: 'AAA111', label: 'first', permitNo: 'P1', addedAt: 2 }, { id: 'b1', plate: 'BBB222', key: 'BBB222', label: 'unique' }]);
  });

  it('counts what changed since the list was opened', () => {
    const opened = { name: 'L', notes: '', entries: [{ id: 'a', plate: 'A' }, { id: 'b', plate: 'B' }] };
    expect(listChanges(opened, { name: 'L', notes: '', entries: opened.entries }).any).toBe(false);
    expect(listChanges(opened, { name: 'L2', notes: '', entries: [{ id: 'a', plate: 'A', label: 'x' }, { id: 'c', plate: 'C' }] }))
      .toEqual({ added: 1, changed: 1, removed: 1, meta: true, any: true });
  });
});

describe('refreshLists (Codex P2 on #112)', () => {
  it('marks every opened list stale with the table, so reopening one after a publish or merge fetches it again', async () => {
    const { QueryClient } = await import('@tanstack/query-core');
    const { refreshLists } = await import('../console-app/src/features/lists/listLogic');
    const qc = new QueryClient();
    qc.setQueryData(['lists'], { lists: [] });
    qc.setQueryData(['list', 'a'], { id: 'a' });
    qc.setQueryData(['audit', 'x'], {});
    await refreshLists(qc);
    expect(qc.getQueryState(['list', 'a'])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(['lists'])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(['audit', 'x'])?.isInvalidated).toBe(false);
  });
});

describe('WS7: the RPA filter shows every area a kerb accepts', () => {
  it('filters, offers and shows the other areas', () => {
    const east = list({ id: 'e', rpa: '23', acceptedAreas: ['24', '23B', '24B'], segment: seg({ street: 'Armstrong Street' }) });
    const nimmo = list({ id: 'n', rpa: '24', segment: seg({ street: 'Nimmo Street' }) });
    const by = (rpa: string) => filterLists([east, nimmo], { ...NO_FILTERS, rpa }, new Map(), new Map(), new Set()).map((l) => l.id);
    expect(by('24')).toEqual(['e', 'n']);
    expect(by('23B')).toEqual(['e']);
    expect(by('23')).toEqual(['e']);
    expect(areasOf([east, nimmo])).toEqual(['23', '23B', '24', '24B']);
    expect(whereLine(east)).toContain('RPA 23 (+24, 23B, 24B)');
    expect(filterLists([east, nimmo], { ...NO_FILTERS, q: 'rpa 23b' }, new Map(), new Map(), new Set()).map((l) => l.id)).toEqual(['e']);
  });
});
