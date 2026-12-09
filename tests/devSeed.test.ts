import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BACKUP_SCHEMA, BACKUP_VERSION, parseBackup, restoreBackup } from '../src/lib/backup';
import { closeDb, enqueueAll, getOutbox } from '../src/lib/db';
import { parseImportFile, planImport } from '../src/lib/importer';
import type { AllowList, PlateList, TimedList } from '../src/lib/types';

/**
 * Development server seed (owner 09/12/2026): one PlateWatch backup holding the City of Port
 * Phillip road segments, both field-test packs (Area 10 and Albert Park / RPA 25) with their
 * permits and hot lists, and the tagged test vehicles. Publish it from the console (Lists →
 * Publish) so every connected handset receives the same lists. See datasets/dev-seed/README.md.
 *
 * The file is generated: `SEED_WRITE=1 npx vitest run tests/devSeed.test.ts` rewrites it, and
 * this test fails when the committed file is out of date with its sources.
 */
const root = new URL('../datasets/', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');
const SEED = 'dev-seed/platewatch-dev-seed.backup.json';
/** Fixed, so the generated file only changes when a source does. */
const AT = Date.UTC(2026, 11, 9);

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function importAlone(file: string): PlateList[] {
  const r = parseImportFile(read(file), file.split('/').pop()!, AT);
  expect(r.issues, file).toEqual([]);
  return planImport(r.drafts, [], { updateExisting: true }, AT).created;
}

/**
 * Stable ids: a re-publish updates the same lists on the server instead of adding copies (BE-15).
 * Short (seed-<source>-<16 hex>, 26 characters): the backend keeps 64 characters of a list id on
 * scans, timings and reports, and a long slug cut there no longer told two kerbs apart (PR 26 review).
 */
function stable(lists: PlateList[], prefix: string): PlateList[] {
  const ids = new Map<string, string>();
  const out = lists.map((l) => {
    const ext = 'externalId' in l && l.externalId && !l.name.startsWith('FT ') ? l.externalId : l.name;
    const id = `seed-${prefix}-${createHash('sha256').update(slug(ext)).digest('hex').slice(0, 16)}`;
    ids.set(l.id, id);
    const entries = 'entries' in l ? { entries: l.entries.map((e) => ({ ...e, id: `${id}-${e.key}`, ...('addedAt' in e ? { addedAt: AT } : {}) })) } : {};
    const restrictions = l.type === 'timed' ? { restrictions: l.restrictions.map((r, i) => ({ ...r, id: `${id}-r${i + 1}` })) } : {};
    return { ...l, ...entries, ...restrictions, id } as PlateList;
  });
  return out.map((l) => (l.type === 'timed' ? { ...l, allowListIds: l.allowListIds.map((x) => ids.get(x) ?? x) } : l));
}

/** Link each FT timed list to the permit list for its area (Edit list → linked allow lists). */
function link(lists: PlateList[], permitList: string, area: string): PlateList[] {
  const allow = lists.find((l) => l.type === 'allow' && l.name === permitList);
  expect(allow, permitList).toBeTruthy();
  return lists.map((l) => (l.type === 'timed' && l.name.startsWith('FT ') && l.rpa === area ? { ...l, allowListIds: [...new Set([...l.allowListIds, allow!.id])] } : l));
}

function buildSeed() {
  const copp = stable(importAlone('copp-road-segments-2026-12/copp-road-segments.csv'), 'copp');
  let ft = [
    ...importAlone('field-test/01-timed-segments.csv'),
    ...importAlone('field-test/02-permits.csv'),
    ...importAlone('field-test/03-hot-list.csv'),
    ...importAlone('field-test/06-albert-park-segments.csv'),
    ...importAlone('field-test/07-albert-park-permits.csv'),
    ...importAlone('field-test/08-albert-park-hot-list.csv'),
  ];
  ft = link(ft, 'FT RPA 7 residents', '7');
  ft = link(ft, 'FT RPA 25 residents', '25');
  ft = stable(ft, 'ft');
  const tags = JSON.parse(read('field-test/04-tagged-vehicles.backup.json')).flags as unknown[];
  const lists = [...copp, ...ft];
  const body = {
    schema: BACKUP_SCHEMA,
    version: BACKUP_VERSION,
    exportedAt: new Date(AT).toISOString(),
    appVersion: 'dev-seed',
    includesScans: false,
    lists,
    observations: [],
    flags: [
      ...tags,
      { key: 'PWD251', plate: 'PWD251', kind: 'disability', createdAt: AT, sourceScanId: 'field-test', confirmedDay: '2000-01-01' },
      { key: 'PWE252', plate: 'PWE252', kind: 'emergency', createdAt: AT, sourceScanId: 'field-test', confirmedDay: '2000-01-01' },
    ],
    scans: [],
  };
  return `${JSON.stringify(body, null, 1)}\n`;
}

describe('development server seed', () => {
  const text = buildSeed();
  if (process.env.SEED_WRITE) writeFileSync(new URL(SEED, root), text);

  it('the committed seed matches its sources', () => {
    expect(read(SEED) === text, 'regenerate: SEED_WRITE=1 npx vitest run tests/devSeed.test.ts').toBe(true);
  });

  it('merges on a handset: every list and tag is restored', async () => {
    expect(await restoreBackup(text, true)).toMatchObject({ lists: 485, tags: 4 });
  });

  it('a seed handset delivers the tags with Send every record (PR 26 review)', async () => {
    await closeDb();
    indexedDB.deleteDatabase('platewatch');
    await restoreBackup(text, true);
    // A merge queues the lists; tags restored from a backup are not queued on their own.
    expect((await getOutbox()).filter((o) => o.kind === 'flag')).toHaveLength(0);
    await enqueueAll();
    const out = await getOutbox();
    expect(out.filter((o) => o.kind === 'flag').map((o) => o.id).sort()).toEqual(['PWD111', 'PWD251', 'PWE222', 'PWE252']);
    expect(out.filter((o) => o.kind === 'list')).toHaveLength(485);
  });

  it('every id fits the backend (64 characters for list ids, entry ids and restriction ids)', () => {
    for (const l of parseBackup(text).lists as PlateList[]) {
      expect(l.id.length).toBeLessThanOrEqual(26);
      for (const e of 'entries' in l ? l.entries : []) expect(e.id.length, e.id).toBeLessThanOrEqual(64);
      for (const r of l.type === 'timed' ? l.restrictions : []) expect(r.id.length, r.id).toBeLessThanOrEqual(64);
    }
  });

  it('restores as a backup with unique, stable ids and linked permits', () => {
    const b = parseBackup(text);
    const lists = b.lists as PlateList[];
    const ids = lists.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => id.startsWith('seed-'))).toBe(true);
    const timed = lists.filter((l): l is TimedList => l.type === 'timed');
    const ft = timed.filter((l) => l.name.startsWith('FT AP '));
    expect(ft.length).toBe(8); // + 1 permit zone list
    expect(lists.some((l) => l.type === 'permit_zone' && l.name.startsWith('FT AP Page St'))).toBe(true);
    const rpa25 = lists.find((l): l is AllowList => l.type === 'allow' && l.name === 'FT RPA 25 residents')!;
    expect(rpa25.entries.map((e) => e.plate).sort()).toEqual(['PWR251', 'PWR252', 'PWR255', 'PWR258']);
    for (const name of ['FT AP Bridport St N 1P (RPA 25)', 'FT AP Merton St P10 RPA 25 (quick test)'])
      expect(ft.find((l) => l.name === name)?.allowListIds).toEqual([rpa25.id]);
    expect(lists.filter((l) => l.type === 'hot').map((l) => l.name).sort()).toEqual(['FT AP Officer safety', 'FT Officer safety']);
    // Every CoPP kerb from the road segment import, and the real signs it supplies.
    expect(timed.filter((l) => l.id.startsWith('seed-copp-')).length + lists.filter((l) => l.type === 'permit_zone' && l.id.startsWith('seed-copp-')).length).toBe(457);
    expect(b.flags?.map((f) => f.plate).sort()).toEqual(['PWD111', 'PWD251', 'PWE222', 'PWE252']);
  });
});
