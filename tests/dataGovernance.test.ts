import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBackup } from '../src/lib/backup';
import { findPermits } from '../src/lib/engine';
import { validateGeometryImport } from '../src/lib/geometryImport';
import { CSV_TEMPLATES, parseImportFile, planImport } from '../src/lib/importer';
import { directionProblem } from '../src/lib/kerbForm';
import type { AllowList, PermitZoneList, PlateList, TimedList } from '../src/lib/types';

// docs/data/2-DATA-SCHEMAS.md and 3-DATA-REQUIREMENTS.md tell people how to build data files. These
// tests run the documents' own examples, and the behaviour they warn about, so neither can go stale.
const doc = readFileSync(new URL('../docs/data/2-DATA-SCHEMAS.md', import.meta.url), 'utf8');
const example = (language: string, name: string) => {
  const found = [...doc.matchAll(new RegExp(`\`\`\`${language} ${name}\\n([\\s\\S]*?)\`\`\``, 'g'))];
  expect(found, `one ${language} example named ${name}`).toHaveLength(1);
  return found[0]![1]!;
};
const read = (text: string, name = 'example.csv') => parseImportFile(text, name);
const plan = (text: string, existing: PlateList[] = []) => planImport(read(text).drafts, existing, { updateExisting: true });
const columnsOf = (csv: string) => csv.trim().split('\n')[0]!.split(',');

describe('data schema examples', () => {
  it('kerbs CSV: a border kerb with a permit zone after hours, a permit zone and a kerb awaiting signs', () => {
    const csv = example('csv', 'kerbs');
    expect(columnsOf(csv).filter((c) => !CSV_TEMPLATES.timed.header.split(',').includes(c))).toEqual([]);
    const r = read(csv);
    expect(r.issues).toEqual([]);
    expect(r.skipped).toEqual([]);
    expect(r.drafts.map((d) => [d.kind, d.kind === 'timed' && d.pending])).toEqual([['timed', false], ['permit_zone', false], ['timed', true]]);
    const [timed, zone] = plan(csv).created as [TimedList, PermitZoneList];
    expect(timed).toMatchObject({ rpa: '24', acceptedAreas: ['23', '23B', '24B'], externalId: 'copp-99001:north:all' });
    expect(timed.restrictions).toMatchObject([{ code: '2P', limitMinutes: 120, days: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '18:00' }]);
    expect(timed.untimedControls).toMatchObject([{ control: 'permit_zone', startTime: '18:00', endTime: '08:00' }]);
    expect(zone).toMatchObject({ councilCode: 'copp', rpa: '24' });
    expect(zone.schedule).toBeUndefined();
  });

  it('bays CSV joins the kerb in the kerbs example', () => {
    const p = planImport([...read(example('csv', 'kerbs')).drafts, ...read(example('csv', 'bays')).drafts], [], { updateExisting: true });
    expect(p.unmatchedBays).toEqual([]);
    expect((p.created[0] as TimedList).bays).toEqual([1, 2]);
  });

  it('permits CSV and JSON', () => {
    const csv = example('csv', 'permits');
    expect(columnsOf(csv)).toEqual(CSV_TEMPLATES.allow.header.split(','));
    expect(read(csv).issues).toEqual([]);
    expect((plan(csv).created[0] as AllowList).entries.map((e) => [e.permitTypes, e.validTo])).toEqual([[['RPA'], '2027-12-31'], [['RPA', 'FS'], '2027-12-28']]);
    const json = read(example('json', 'permits'), 'permits.json');
    expect([json.kind, json.issues, json.drafts.length]).toEqual(['permits-json', [], 1]);
  });

  it('disability and hot list CSV', () => {
    const disability = read(example('csv', 'disability'));
    expect(disability.issues).toEqual([]);
    expect(disability.permits?.map((p) => p.kind)).toEqual(['disability', 'px2']);
    const hot = read(example('csv', 'hot'));
    expect([hot.kind, hot.issues, hot.drafts.length]).toEqual(['hot-csv', [], 1]);
  });

  it('publish file: nothing in it is dropped or altered when it is read, and its permit applies on both kerbs', () => {
    const text = example('json', 'publish');
    const { lists } = parseBackup(text);
    expect(lists).toEqual((JSON.parse(text) as { lists: unknown[] }).lists.map((l) => expect.objectContaining(l as object)));
    const [timed, zone, permits] = lists as [TimedList, PermitZoneList, AllowList];
    expect(timed.allowListIds).toEqual([permits.id]);
    expect(directionProblem(timed.segment.points)).toBeUndefined();
    for (const kerb of [timed, zone])
      expect(findPermits('ZZZ999', kerb, [permits], Date.parse('2027-06-01T02:00:00Z'))).toMatchObject([{ validity: 'valid', scope: 'applies' }]);
  });

  it('removal file names lists by ID', () => {
    const removal = JSON.parse(example('json', 'removal')) as { schema: string; lists: { id: string }[] };
    expect(removal.schema).toBe('platewatch.list_removal.v1');
    expect(removal.lists.every((l) => typeof l.id === 'string' && l.id)).toBe(true);
  });

  it('map shapes', () => {
    const r = validateGeometryImport(JSON.parse(example('json', 'geometry')), 'zones.geojson', { council: 'copp' });
    expect(r.issues).toEqual([]);
    expect(r.features).toHaveLength(1);
  });
});

// When one of these fails because the software now catches the mistake, update document 3 with it.
describe('what the requirements warn about', () => {
  const permit = (cells: Partial<Record<string, string>>) => `list_name,plate,permit_no,council,valid_to,parking_area\n${['COPP-RPA-24', cells.plate ?? 'ZZZ999', 'PKRP/00001/2027', 'copp', cells.valid_to ?? '', '24'].join(',')}\n`;
  const kerb = 'segment_id,road,between_from,between_to';

  it('B2, D7: an impossible date and an 11-character plate are refused', () => {
    expect(read(permit({ valid_to: '2027-02-31' })).issues).toHaveLength(1);
    expect(read(permit({ plate: 'ZZZZZZZZZZ9' })).issues).toHaveLength(1);
  });

  it('D2: a permit with no end date is accepted on a timed kerb and not in a permit zone', () => {
    const [timed, zone] = parseBackup(example('json', 'publish')).lists as [TimedList, PermitZoneList];
    const permits = plan(permit({})).created as AllowList[];
    const at = Date.parse('2027-06-01T02:00:00Z');
    expect(findPermits('ZZZ999', timed, permits, at)[0]!.validity).toBe('valid');
    expect(findPermits('ZZZ999', zone, permits, at)[0]!.validity).toBe('unverified');
  });

  it('D6: importing over a plate wipes the dates the file leaves blank', () => {
    const before = plan(permit({ valid_to: '2027-12-31' })).created;
    const after = plan(permit({}), before).updated[0] as AllowList;
    expect(after.entries.map((e) => e.validTo)).toEqual(['']);
  });

  it('A3, C3: a misspelt column is refused, and a blank side is both', () => {
    expect(read(`${kerb},side,permitarea,sign_code\ncopp-99001,Example Street,First Street,Second Street,,24,2P\n`).drafts).toEqual([]);
    const r = read(`${kerb},side,sign_code\ncopp-99001,Example Street,First Street,Second Street,,2P\n`);
    expect([r.issues, r.drafts[0]]).toMatchObject([[], { list: { segment: { side: 'both' } } }]);
  });

  it('C10, C12, C14: what importing over a kerb changes', () => {
    const live = parseBackup(example('json', 'publish')).lists.slice(0, 1) as TimedList[];
    live[0]!.payment = { parkingArea: '645', easyPark: ['7514'], payStay: [] };
    live[0]!.restrictions[0]!.paidBy = { easyPark: ['7514'], payStay: [] };
    const over = (columns: string, cells: string) =>
      plan(`${kerb},side,permit_area,sign_code${columns}\ncopp-99001,Example Street,Second Street,First Street,north,24,2P${cells}\n`, live).updated[0] as TimedList;
    expect(over('', '').acceptedAreas).toBeUndefined();
    expect(over('', '').payment?.easyPark).toEqual(['7514']);
    expect(over(',easypark_areas', ',').payment?.easyPark ?? []).toEqual([]);
    expect(over('', '').segment.fromStreet).toBe('First Street');
  });
});
