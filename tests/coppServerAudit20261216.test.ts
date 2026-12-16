import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBackup } from '../src/lib/backup';
import { segmentKey } from '../src/lib/importer';
import { foreignLists } from '../src/lib/listCouncil';
import { validateRestriction } from '../src/lib/restriction';
import type { PermitZoneList, TimedList } from '../src/lib/types';

/** CoPP server audit of 16 Dec 2026 (datasets/copp-server-audit-2026-12-16/README.md). */
const dir = 'datasets/copp-server-audit-2026-12-16';
const read = (f: string) => readFileSync(`${dir}/${f}`, 'utf8');
const text = read('copp-kerbs-2026-12-16-audit.system-lists.json');
const kerbs = parseBackup(text).lists as (TimedList | PermitZoneList)[];
const removal = JSON.parse(read('copp-list-removal-2026-12-16.json')) as { schema: string; lists: { id: string; name: string; why: string }[] };

describe(dir, () => {
  it('holds the 16 kerbs that change in release v7: CoPP, kerbs only, valid signs, each kerb once', () => {
    expect(kerbs).toHaveLength(16);
    expect(kerbs.every((l) => (l.type === 'timed' || l.type === 'permit_zone') && l.source?.origin === 'system')).toBe(true);
    expect(foreignLists(kerbs, 'copp')).toEqual([]);
    expect(text).not.toMatch(/"entries"\s*:/);
    for (const k of kerbs) if (k.type === 'timed') for (const r of k.restrictions) expect(validateRestriction(r), k.name).toEqual([]);
    expect(new Set(kerbs.map((k) => `${segmentKey(k.segment)}|${k.externalId?.split(':')[2]}`)).size).toBe(16);
    expect(kerbs.filter((k) => k.type === 'permit_zone').map((k) => k.name).sort()).toEqual([
      'S Alma Rd · Chapel St to Raglan St', 'S Argyle St · Chapel St to Queen St', 'S Crews St · Chapel St to Queen St',
      'W Marriott St · Argyle St to Fiona Ct', 'W Marriott St · Fiona Ct to Inkerman St',
    ]);
    expect(kerbs.map((k) => k.name)).toEqual(expect.arrayContaining(['E Lynott St · Duke St to Dead End', 'W Lynott St · Duke St to Dead End', 'W Glenmark Ave · Duke St to Dead End', 'C Alfred St Car Park · Camden St to Nelson St']));
  });

  it('the removal file names 387 lists, each once with a reason, and never a kerb that v7 changes', () => {
    expect(removal.schema).toBe('platewatch.list_removal.v1');
    expect(removal.lists).toHaveLength(387);
    expect(new Set(removal.lists.map((l) => l.id)).size).toBe(387);
    expect(removal.lists.every((l) => l.id && l.name && l.why)).toBe(true);
    const changed = new Set(kerbs.map((k) => k.id));
    expect(removal.lists.filter((l) => changed.has(l.id))).toEqual([]);
    expect(removal.lists.filter((l) => /^Copy of /.test(l.why))).toHaveLength(379);
  });
});
