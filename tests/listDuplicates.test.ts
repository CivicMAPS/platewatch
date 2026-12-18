import { describe, expect, it } from 'vitest';
import { dedupeEntries, listNameKey, mergeNotes, nameDuplicateGroups, repeatedPlates } from '../src/lib/listDuplicates';

describe('list name duplicates (owner 18/12/2026: COPP-RPA-9 and COPP-RPA-09 imported as two lists)', () => {
  it('matches names that differ only in case, punctuation or leading zeros', () => {
    const k = listNameKey('COPP-RPA-9');
    for (const n of ['COPP-RPA-09', 'copp rpa 009', 'COPP_RPA_9', ' Copp–Rpa–09 ', 'COPP RPA9', 'COPPRPA 9'.replace('COPPRPA', 'COPP RPA')]) expect(listNameKey(n)).toBe(k);
    expect(listNameKey('COPP-RPA-9B')).toBe(listNameKey('COPP-RPA-09B'));
    expect(listNameKey('RPA 9.1')).toBe(listNameKey('RPA 09.01'));
    expect(listNameKey('RPA 0')).toBe('rpa 0');
    expect(listNameKey('Café list')).toBe(listNameKey('CAFE LIST'));
  });

  it('keeps different areas apart', () => {
    expect(listNameKey('COPP-RPA-9')).not.toBe(listNameKey('COPP-RPA-9B'));
    expect(listNameKey('COPP-RPA-9')).not.toBe(listNameKey('COPP-RPA-90'));
    expect(listNameKey('COPP-RPA-1')).not.toBe(listNameKey('COPP-RPA-10'));
    expect(listNameKey('RPA 1 2')).not.toBe(listNameKey('RPA 12'));
    expect(listNameKey('RPA 9.1')).not.toBe(listNameKey('RPA 9.10'));
  });

  it('groups permit and hot lists of one type by name; kerb lists and other types stay apart', () => {
    const groups = nameDuplicateGroups([
      { id: 'a', type: 'allow', name: 'COPP-RPA-9' },
      { id: 'b', type: 'allow', name: 'COPP-RPA-09' },
      { id: 'c', type: 'hot', name: 'COPP-RPA-9' },
      { id: 'd', type: 'timed', name: 'E Danks St' },
      { id: 'e', type: 'timed', name: 'E Danks St' },
      { id: 'f', type: 'allow', name: 'COPP-RPA-10' },
      { id: 'g', type: 'allow', name: '' },
      { id: 'h', type: 'allow', name: '—' },
    ]);
    expect(groups).toEqual([{ type: 'allow', key: 'copp rpa 9', ids: ['a', 'b'] }]);
  });
});

describe('duplicate entries within a list', () => {
  const e = (id: string, plate: string, addedAt: number, more: Record<string, unknown> = {}) => ({ id, plate, key: plate.replace(/\W/g, '').toUpperCase(), addedAt, label: '', permitNo: '', ...more });

  it('keeps one entry per plate (spacing and case ignored), the latest added, gaps filled from the others', () => {
    const r = dedupeEntries([
      e('1', 'ABC123', 10, { permitNo: 'RPA-2026-1', label: 'Old' }),
      e('2', 'XYZ999', 11),
      e('3', 'abc 123', 20, { label: 'New', rpa: '9' }),
    ]);
    expect(r.entries.map((x) => x.id)).toEqual(['3', '2']);
    expect(r.entries[0]).toMatchObject({ id: '3', label: 'New', rpa: '9', permitNo: 'RPA-2026-1' });
    expect(r.removed).toBe(1);
    expect(r.repeated).toEqual([{ plate: 'ABC123', count: 2 }]);
    expect(r.conflicts).toEqual([{ plate: 'ABC123', field: 'label', kept: 'New', dropped: 'Old' }]);
  });

  it('identical entries merge without conflicts; `last` prefers the later entry whatever its date', () => {
    const same = dedupeEntries([e('1', 'AAA111', 5, { permitNo: 'P1' }), e('2', 'AAA111', 5, { permitNo: 'P1' })]);
    expect(same).toMatchObject({ removed: 1, conflicts: [] });
    expect(same.entries).toHaveLength(1);
    const last = dedupeEntries([e('1', 'AAA111', 50, { permitNo: 'OLD' }), e('2', 'AAA111', 5, { permitNo: 'FILE' })], 'last');
    expect(last.entries[0]).toMatchObject({ id: '2', permitNo: 'FILE' });
  });

  it('leaves a list without repeats unchanged', () => {
    const list = [e('1', 'AAA111', 1), e('2', 'BBB222', 2)];
    expect(dedupeEntries(list)).toEqual({ entries: list, removed: 0, repeated: [], conflicts: [] });
    expect(repeatedPlates(list)).toEqual([]);
  });

  it('gives each kept entry its own ID when two lists numbered their entries the same way (Codex review, PR #107)', () => {
    const r = dedupeEntries([e('1', 'AAA111', 1), e('2', 'BBB222', 1), e('1', 'CCC333', 1), e('1', 'DDD444', 1), e('1~2', 'EEE555', 1)]);
    expect(r.entries.map((x) => [x.plate, x.id])).toEqual([['AAA111', '1'], ['BBB222', '2'], ['CCC333', '1~3'], ['DDD444', '1~4'], ['EEE555', '1~2']]);
    expect(new Set(r.entries.map((x) => x.id)).size).toBe(5);
  });

  it('merges notes once each', () => {
    expect(mergeNotes(['Imported 16/12', '', 'Imported 16/12', ' Imported 17/12 ', null])).toBe('Imported 16/12\nImported 17/12');
  });
});
