import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBackup } from '../src/lib/backup';
import { segmentKey } from '../src/lib/importer';
import { councilOf } from '../src/lib/listIndex';
import { permitZoneInForce, restrictionInForce, validateRestriction } from '../src/lib/restriction';
import type { PermitZoneList, TimedList } from '../src/lib/types';

/** System kerb lists of 14 Dec 2026 (datasets/copp-system-lists-2026-12-14/README.md). */
const dir = 'datasets/copp-system-lists-2026-12-14';
const read = (f: string) => readFileSync(`${dir}/${f}`, 'utf8');

describe(dir, () => {
  for (const [file, council, count] of [['copp-kerbs.system-lists.json', 'copp', 1454], ['mbcc-kerbs.system-lists.json', 'mbcc', 3]] as const) {
    describe(file, () => {
      const text = read(file);
      const lists = parseBackup(text).lists as (TimedList | PermitZoneList)[];

      it(`restores every list: ${count} kerbs, all system lists`, () => {
        expect(lists).toHaveLength(count);
        expect(JSON.parse(text).lists).toHaveLength(count);
        expect(lists.every((l) => l.source?.origin === 'system')).toBe(true);
      });

      it('preserves explicit no-permit decisions when filling gaps', () => {
        for (const l of lists) {
          if (l.type === 'timed' && l.noPermitRestrictions) expect(l.rpa, l.name).toBeUndefined();
        }
        if (council === 'copp') {
          const ruskin = lists.filter(l => l.name.includes('Ruskin St') && l.type === 'timed' && l.noPermitRestrictions);
          expect(ruskin).toHaveLength(4);
        }
      });

      it('keeps permit-only periods out of the timing engine', () => {
        const timed = lists.filter((l): l is TimedList => l.type === 'timed');
        expect(timed.flatMap(l => l.restrictions).some(r => r.code === 'PZ')).toBe(false);
        if (council !== 'copp') return;
        const mixed = timed.filter(l => l.untimedControls?.some(c => c.control === 'permit_zone'));
        expect(mixed).toHaveLength(3);
        const night = new Date(2026, 11, 14, 19).getTime();
        for (const l of mixed) {
          expect(permitZoneInForce(l, night)).toBe(true);
          expect(restrictionInForce(l, night)).toBeFalsy();
          expect(restrictionInForce(l, new Date(2026, 11, 14, 12).getTime())).toBeTruthy();
        }
        expect(lists.find(l => l.name.startsWith('N Charnwood Rd · Charnwood Gr to Crimea'))?.type).toBe('permit_zone');
      });

      it('holds kerbs only: no permits, plates, records or tags', () => {
        const raw = JSON.parse(text);
        expect(lists.every((l) => l.type === 'timed' || l.type === 'permit_zone')).toBe(true);
        expect(raw.scans ?? []).toEqual([]);
        expect(raw.observations ?? []).toEqual([]);
        expect(raw.flags).toBeUndefined();
        expect(text).not.toMatch(/"entries"\s*:/);
        expect(text).not.toMatch(/PK(RP|RC|CB|CC|FS|VP)\/\d+\/\d{4}/);
      });

      it(`files every kerb under ${council}`, () => {
        for (const l of lists) {
          expect(l.externalId?.startsWith(`${council}-`), l.name).toBe(true);
          if (l.type === 'timed') expect(councilOf(l), l.name).toBe(council);
          else if (l.type === 'permit_zone') expect(l.councilCode, l.name).toBe(council);
        }
      });

      it('has unique IDs and extent IDs, valid signs, and no field-test kerbs', () => {
        expect(new Set(lists.map((l) => l.id)).size).toBe(count);
        expect(new Set(lists.map((l) => l.externalId)).size).toBe(count);
        expect(new Set(lists.map((l) => l.name)).size).toBe(count);
        for (const l of lists) {
          expect(l.name, l.name).not.toMatch(/^FT |quick test/i);
          if (l.type === 'timed') for (const r of l.restrictions) expect(validateRestriction(r), l.name).toEqual([]);
        }
      });

      it('has one list per kerb segment (side and part), except the Vautier St pair held for confirmation', () => {
        const seen = new Map<string, string[]>();
        for (const l of lists) if (l.type === 'timed' || l.type === 'permit_zone') {
          const k = `${segmentKey(l.segment)}|${l.externalId?.split(':')[2] ?? ''}`;
          seen.set(k, [...(seen.get(k) ?? []), l.name]);
        }
        const twice = [...seen.values()].filter((v) => v.length > 1);
        expect(twice.flat().every((n) => /Vautier St/.test(n))).toBe(true);
      });
    });
  }

  it('records a suburb source for every researched kerb', () => {
    const rows = read('suburb-research.csv').trim().split('\n').slice(1);
    expect(rows).toHaveLength(100);
    expect(rows.filter((r) => r.includes(',open,'))).toHaveLength(2);
  });
});
