import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBackup } from '../src/lib/backup';
import { foreignLists } from '../src/lib/listCouncil';
import { parseImportFile, planImport, segmentKey } from '../src/lib/importer';
import type { PlateList, TimedList } from '../src/lib/types';

/** CoPP Patrol Zones 1 and 2 road segments of 15 Dec 2026 (datasets/copp-patrol-zones-1-2-2026-12-15/README.md). */
const dir = 'datasets/copp-patrol-zones-1-2-2026-12-15';
const read = (f: string) => readFileSync(`${dir}/${f}`, 'utf8');
const SOURCES = ['source/PlateWatch_CoPP_Patrol_1_Timed_Segments_Mapped.csv', 'source/PlateWatch_CoPP_Patrol_2_Timed_Segments_Mapped.csv'];
const text = read('copp-patrol-zones-1-2.system-lists.json');
const lists = parseBackup(text).lists as TimedList[];
const base = parseBackup(readFileSync('datasets/copp-system-lists-2026-12-14/copp-kerbs.system-lists.json', 'utf8')).lists as PlateList[];
const baseById = new Map(base.map((l) => [l.id, l]));

describe(dir, () => {
  it('both source files import with no issues: 458 kerbs, all still to be surveyed', () => {
    const drafts = SOURCES.flatMap((f) => {
      const r = parseImportFile(read(f), f.split('/').pop()!);
      expect(r.issues, f).toEqual([]);
      expect(r.skipped, f).toEqual([]);
      return r.drafts;
    });
    expect(drafts).toHaveLength(458);
    expect(drafts.every((d) => d.kind === 'timed' && d.pending)).toBe(true);
  });

  it('holds the 458 kerbs as CoPP system lists: 392 new, 66 already in the 14 Dec lists', () => {
    expect(lists).toHaveLength(458);
    expect(lists.every((l) => l.type === 'timed' && l.source?.origin === 'system')).toBe(true);
    expect(foreignLists(lists, 'copp')).toEqual([]);
    expect(lists.filter((l) => baseById.has(l.id))).toHaveLength(66);
    expect(lists.filter((l) => l.patrolZone === '1')).toHaveLength(250);
    expect(lists.filter((l) => l.patrolZone === '2')).toHaveLength(208);
  });

  it('kerbs only: no permits, plates, records or tags', () => {
    const raw = JSON.parse(text);
    expect(raw.scans).toEqual([]);
    expect(raw.observations).toEqual([]);
    expect(raw.flags).toBeUndefined();
    expect(text).not.toMatch(/"entries"\s*:/);
    expect(text).not.toMatch(/PK(RP|RC|CB|CC|FS|VP)\/\d+\/\d{4}/);
  });

  it('a matched kerb keeps its ID, extent ID, signs and permit links', () => {
    for (const l of lists) {
      const was = baseById.get(l.id) as TimedList | undefined;
      if (!was) continue;
      expect(l.externalId, l.name).toBe(was.externalId);
      expect(l.displayId, l.name).toBe(was.displayId);
      expect(l.restrictions, l.name).toEqual(was.restrictions);
      expect(l.allowListIds, l.name).toEqual(was.allowListIds);
      expect(l.name, l.name).toBe(was.name);
    }
    const bowen = lists.find((l) => l.name === 'W Bowen St · Grosvenor St to Bothwell St')!;
    expect(bowen.restrictions.map((r) => r.code)).toEqual(['2P']);
    expect(bowen.patrolZone).toBe('1');
  });

  it('new kerbs never time anything yet, and are unique across all CoPP kerbs', () => {
    const fresh = lists.filter((l) => !baseById.has(l.id));
    expect(fresh).toHaveLength(392);
    expect(fresh.every((l) => l.restrictions.length === 0 && !l.untimedControls?.length)).toBe(true);
    const all = [...base, ...fresh] as TimedList[];
    for (const key of ['id', 'externalId', 'name'] as const) expect(new Set(all.map((l) => l[key])).size, key).toBe(all.length);
    const held = new Set(base.filter((l): l is TimedList => 'segment' in l && !!l.segment).map((l) => segmentKey(l.segment)));
    expect(fresh.filter((l) => held.has(segmentKey(l.segment))).map((l) => l.name)).toEqual([]);
    expect(new Set(fresh.map((l) => segmentKey(l.segment))).size).toBe(fresh.length);
  });

  it('publishing on top of the 14 Dec lists adds no copies', () => {
    const plan = planImport(lists.map((l) => ({ kind: 'timed' as const, list: l, pending: true, source: 'x' })), base, { updateExisting: true });
    expect(plan.created).toHaveLength(392);
    expect(plan.updated.length + plan.unchanged).toBe(66);
  });
});
