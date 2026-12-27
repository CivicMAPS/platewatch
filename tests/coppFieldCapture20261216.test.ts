import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBackup } from '../src/lib/backup';
import { validateGeometryImport } from '../src/lib/geometryImport';
import { parseImportFile, segmentKey } from '../src/lib/importer';
import { foreignLists } from '../src/lib/listCouncil';
import { validateRestriction } from '../src/lib/restriction';
import type { PermitZoneList, PlateList, TimedList } from '../src/lib/types';

/** CoPP field capture of 9–16 Dec 2026 (datasets/copp-field-capture-2026-12-16/README.md). */
const dir = 'datasets/copp-field-capture-2026-12-16';
const read = (f: string) => readFileSync(`${dir}/${f}`, 'utf8');
const lists = (f: string) => parseBackup(readFileSync(f, 'utf8')).lists as PlateList[];
const text = read('copp-kerbs-2026-12-16.system-lists.json');
const fix = parseBackup(text).lists as (TimedList | PermitZoneList)[];
// Publish order: 14 Dec, 15 Dec, then this file. Lists are updated by ID.
const merged = new Map<string, PlateList>();
for (const l of [...lists('datasets/copp-system-lists-2026-12-14/copp-kerbs.system-lists.json'), ...lists('datasets/copp-patrol-zones-1-2-2026-12-15/copp-patrol-zones-1-2.system-lists.json'), ...fix]) merged.set(l.id, l);
const kerbs = [...merged.values()] as (TimedList | PermitZoneList)[];
const byExt = (ext: string) => kerbs.find((l) => l.externalId === ext)!;

describe(dir, () => {
  it('the KML as received: the app reads 11 kerbs and lists the rest as issues', () => {
    const r = parseImportFile(read('source/street-segmont-parking-restrictions.kml'), 'street-segmont-parking-restrictions.kml');
    expect(r.kind).toBe('field-capture');
    expect(r.drafts).toHaveLength(11);
    expect(r.issues).toHaveLength(44);
  });

  it('holds 368 CoPP kerbs, kerbs only, and every one is already published', () => {
    expect(fix).toHaveLength(368);
    expect(fix.every((l) => l.type === 'timed' || l.type === 'permit_zone')).toBe(true);
    expect(foreignLists(fix, 'copp')).toEqual([]);
    expect(text).not.toMatch(/"entries"\s*:/);
    expect(merged.size).toBe(1846);
  });

  it('after publishing: one list per kerb segment (side and part), unique names and extent IDs, valid signs', () => {
    const seen = new Set<string>();
    for (const k of kerbs) {
      const key = `${segmentKey(k.segment)}|${k.externalId?.split(':')[2] ?? ''}`;
      expect(seen.has(key), k.name).toBe(false);
      seen.add(key);
    }
    expect(new Set(kerbs.map((k) => k.name)).size).toBe(kerbs.length);
    expect(new Set(kerbs.map((k) => k.externalId)).size).toBe(kerbs.length);
    for (const k of kerbs) if (k.type === 'timed') for (const r of k.restrictions) expect(validateRestriction(r), k.name).toEqual([]);
  });

  it('applies the photo-checked corrections', () => {
    const rosamond = byExt('copp-228955:east:all') as PermitZoneList;
    expect(rosamond.type).toBe('permit_zone');
    expect(rosamond).toMatchObject({ councilCode: 'copp', rpa: '13', schedule: [{ days: [1, 2, 3, 4, 5, 6], startTime: '08:00', endTime: '18:00' }] });
    const skr = byExt('copp-229479:south:all') as TimedList;
    expect(skr.restrictions.map((r) => [r.code, r.endTime])).toEqual([['1P', '18:00']]);
    expect(skr.payment?.meters?.map((m) => m.id)).toEqual(['SKP20', 'SKP22']);
    const westArthur = byExt('copp-229363:west:queens-lane-queens-road') as TimedList;
    expect(westArthur.restrictions).toEqual([]);
    expect(westArthur.payment).toBeUndefined();
    expect((byExt('copp-229363:south:st-kilda-road-queens-lane') as TimedList).untimedControls?.map((u) => u.control)).toEqual(['accessible']);
    const dorcas = byExt('copp-230236:south:all') as TimedList;
    expect(dorcas.restrictions).toMatchObject([{ code: 'P TICKET', days: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '18:00', description: 'Except Permit Area 1' }]);
    expect(dorcas.payment?.meters?.map((m) => m.id)).toEqual(['DOP8', 'DOP9']);
    const stp8 = byExt('copp-st-kilda-road-from-argyle-street-to-farmer-street:east:all') as TimedList;
    expect(stp8).toMatchObject({ displayId: 'copp-229506', restrictions: [{ code: '2P', limitMinutes: 120, days: [1, 2, 3, 4, 5] }] });
    expect(stp8.payment?.payStay).toEqual([{ zone: '33882135' }]);
    expect((byExt('copp-229358:south:st-kilda-rd-to-queens-ln') as TimedList).payment?.payStay).toEqual([{ zone: '33882228' }]);
  });

  it('the geometry files pass the import contract', () => {
    for (const f of ['geometry/copp-patrol-zone-4.zones.geojson', 'geometry/copp-field-capture-2026-12-16.segment-lines.geojson']) {
      const v = validateGeometryImport(JSON.parse(read(f)), f, { council: 'copp' });
      expect(v.issues, f).toEqual([]);
    }
    const lines = JSON.parse(read('geometry/copp-field-capture-2026-12-16.segment-lines.geojson')).features as { properties: { segmentId: string } }[];
    const ids = new Set(kerbs.map((k) => k.externalId!.split(':')[0]));
    expect(lines.filter((f) => !ids.has(f.properties.segmentId))).toEqual([]);
  });
});
