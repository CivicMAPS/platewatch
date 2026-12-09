import { describe, expect, it } from 'vitest';
import { BACKUP_SCHEMA, restoreBackup } from '../src/lib/backup';
import { deleteFlag, getFlag, getLists, getOutbox, putFlag, putLists } from '../src/lib/db';
import { parseImportFile, planImport, templateCsv } from '../src/lib/importer';

const header = templateCsv('disability').split('\n')[0];
const date = '2026-01-01T09:00:00+11:00';
const tagRow = (plate: string, observedAt = date, kind = 'disability') =>
  `${plate},${kind},VIC,Toyota,White,hatchback,${observedAt},2026-01-01`;
const parse = (...rows: string[]) => parseImportFile([header, ...rows].join('\n'), 'tags.csv');

describe('disability tag import', () => {
  it('reads disability observations and rejects invalid rows without setting a confirmation date', () => {
    const result = parse(tagRow('AB-123'), tagRow('AB123', '2026-01-02T09:00:00+11:00'),
      tagRow('OTHER', date, 'emergency'), tagRow('BADTIME', '2026-02-30T09:00:00+11:00'));
    expect(result.kind).toBe('disability-tags-csv');
    expect(result.drafts).toEqual([]);
    expect(result.issues.map((issue) => issue.row)).toEqual([4, 5]);
    expect(result.tags).toEqual([{
      key: 'AB123', plate: 'AB123', kind: 'disability', createdAt: Date.parse('2026-01-02T09:00:00+11:00'),
      sourceScanId: '', confirmedDay: '',
    }]);
  });

  it('saves mixed imports, queues new tags and keeps existing tags and later removals on re-import', async () => {
    const result = parse(tagRow('NEW01'), tagRow('EXIST01'), tagRow('RM01'));
    const [tag, existing, removed] = result.tags!;
    await putFlag({ ...existing!, kind: 'emergency', confirmedDay: '2026-01-01' });
    await putFlag(removed!);
    await deleteFlag(removed!.key);
    const allow = parseImportFile(templateCsv('allow'), 'allow.csv');
    const { created } = planImport(allow.drafts, [], { updateExisting: true });
    expect(await putLists(created, result.tags)).toBe(1);
    expect(await putLists([], result.tags)).toBe(0);
    expect(await getLists()).toHaveLength(created.length);
    expect(await getFlag(tag!.key)).toMatchObject({ kind: 'disability', confirmedDay: '' });
    expect(await getFlag(existing!.key)).toMatchObject({ kind: 'emergency', confirmedDay: '2026-01-01' });
    expect(await getFlag(removed!.key)).toBeUndefined();
    expect((await getOutbox()).filter((item) => item.key === 'flag:NEW01')).toHaveLength(1);
  });

  it('reports vehicle tag counts in backup restores', async () => {
    const backup = JSON.stringify({
      schema: BACKUP_SCHEMA, version: 1, lists: [], scans: [], observations: [], flags: parse(tagRow('BACK01')).tags,
    });
    expect(await restoreBackup(backup, true)).toEqual({ lists: 0, scans: 0, dismissed: 0, tags: 1 });
    expect(await getFlag('BACK01')).toMatchObject({ kind: 'disability' });
  });
});
