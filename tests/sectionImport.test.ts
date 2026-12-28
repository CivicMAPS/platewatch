import { describe, expect, it } from 'vitest';
import { captureToRow, pinsToSection, type FieldCapture } from '../src/lib/fieldCapture';
import { parseImportFile, planImport } from '../src/lib/importer';
import { endsToPlace, kerbView, parsePoint, readSection } from '../src/lib/kerbSection';
import { buildKerbList, draftFromList, readKerbDraft } from '../src/lib/kerbForm';
import { BACKUP_SCHEMA, parseBackup } from '../src/lib/backup';
import { evaluate, findPermits, newObservation } from '../src/lib/engine';
import { keepSignExtent } from '../src/lib/untimedSigns';
import { listsToRelease, releaseToDrafts } from '../src/lib/releaseAdapters';
import { validateRelease } from '../src/lib/kerbsideRelease';
import { permitZoneInForce, restrictionInForce, sectionKey } from '../src/lib/restriction';
import { offenceFor } from '../src/lib/offence';
import { normalisePayment } from '../src/lib/payment';
import type { AllowList, PermitZoneList, PlateFlag, TimedList, UntimedControl } from '../src/lib/types';

/* Made-up kerb: Sample Street runs east from 144.98 at latitude -37.87. One metre of longitude there is about 0.00001138 degrees. */
const LAT = -37.87, LNG = 144.98, M = 1 / (111_320 * Math.cos((LAT * Math.PI) / 180));
const pin = (m: number, title: string, description = '', north = 0) =>
  `<Placemark><name>${title}</name><TimeStamp><when>2026-12-27T10:0${Math.min(9, Math.max(0, Math.round(m / 20)))}:00+11:00</when></TimeStamp><description>${description}</description><Point><coordinates>${LNG + m * M},${LAT + north / 111_320},20</coordinates></Point></Placemark>`;
const kml = (...pins: string[]) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${pins.join('')}</Document></kml>`;
const WHERE = 'SEGMENT ID 999001 NORTH SIDE SAMPLE STREET BETWEEN DEMO RD + EXAMPLE PDE';
const plan = (existing: (TimedList | PermitZoneList)[], ...pins: string[]) => {
  const r = parseImportFile(kml(...pins), 'made-up.kml');
  return { r, run: (confirmed?: Set<string>) => planImport(r.drafts, existing, { updateExisting: true, ...(confirmed ? { confirmed } : {}) }, 1) };
};
const kerb = (over: Partial<TimedList> = {}): TimedList => ({
  id: 'k1', type: 'timed', name: 'N Sample St', notes: '', createdAt: 0, updatedAt: 0, allowListIds: [],
  segment: { street: 'Sample Street', fromStreet: 'Demo Road', toStreet: 'Example Parade', side: 'north', suburb: '', points: [{ lat: LAT, lng: LNG }, { lat: LAT, lng: LNG + 200 * M }] },
  restrictions: [{ id: 'r1', code: '2P', limitMinutes: 120, graceMinutes: 0, days: [1, 2, 3, 4, 5], allDay: false, startTime: '08:00', endTime: '18:00', description: '' }],
  payment: { easyPark: [], payStay: [{ zone: '111222' }] }, ...over,
} as TimedList);
const capture = (description: string, title = 'x'): FieldCapture => ({ line: 1, title, date: '', lat: LAT, lng: LNG, description, photos: [] });

describe('pins as surveyors type them', () => {
  it.each([
    ['SEGMENT ID 999001 WEST SIDE ST KILDA RD BETWEEN DEMO ST + EXAMPLE ST LOADING ZONE 15MIN / MON-SAT / 0800-1800', 'LZ15', { street: 'St Kilda Road', from_street: 'Demo Street', to_street: 'Example Street', control: 'loading_zone', sign: 'LZ15', days: 'MON-SAT', start: '08:00' }],
    ['SEGMENT ID 999001 west side ST KILDA ROAD Demo St to Example St, MELBOURNE VIC 3004', 'LZ15', { street: 'St Kilda Road', from_street: 'Demo Street', to_street: 'Example Street', suburb: 'Melbourne', control: 'loading_zone', sign: 'LZ15' }],
    ['EGMENT ID 999001 SOUTH SIDE SAMPLE STREET BETWEEN DEMO RD + EXAMPLE LN', 'TAXI ZONE', { road_segment_id: '999001', street: 'Sample Street', side: 'south', control: 'taxi_zone' }],
    ['START RESTRICTIONS RD SEGMENT ID 999001 SAMPLE ST Demo Ln to Example Rd MELBOURNE 3004 West side 1 P / MON-SAT/ 0800-1800', 'x', { street: 'Sample Street', from_street: 'Demo Lane', to_street: 'Example Road', control: 'time_limit', sign: '1P', days: 'MON-SAT' }],
    ['WEST SIDE SAMPLE STREET Demo St to Godfrey Av ST KILDA EAST VIC 3183 PERMIT ZONE ALL TIMES', 'x', { to_street: 'Godfrey Avenue', suburb: 'St Kilda East', control: 'permit_zone' }],
    ['MAIL ZONE SEGMENT ID 999001 NORTH SIDE MONTAGUE STREET Demo St to Example St BAY 8008 MON-FRI / 1200-1800 P10 ALL OTHER TIMES', 'x', { street: 'Montague Street', control: 'other', sign: 'Mail zone', days: 'MON-FRI', start: '12:00' }],
  ])('%s', (text, title, want) => {
    expect(captureToRow(capture(text, title)).row).toMatchObject(want);
  });

  it('tells of a second sign instead of mixing or dropping it', () => {
    const { row } = captureToRow(capture(`${WHERE} 1P / MON-FRI / 0800-1800 1P / SAT / 0800-1300`));
    expect(row).toMatchObject({ sign: '1P', days: 'MON-FRI', end: '18:00' });
    expect(row!.notes).toMatch(/Also on the sign, not imported: 1P \/ SAT \/ 0800-1300/);
  });

  it('does not read a postcode as a time limit, nor guess a street', () => {
    expect(captureToRow(capture('SAMPLE ST Demo St to Example St MELBOURNE 3205 P TICKET / MON-FRI / 0800-1800')).row).toMatchObject({ control: 'ticket', sign: 'P Ticket', suburb: 'Melbourne' });
    expect(captureToRow(capture('WEST END LZ15 MON-SAT / 0800-1800', 'LZ15')).row).toBeNull();
  });

  it('takes the two pins furthest apart, and one place recorded twice as one', () => {
    const at = (m: number): FieldCapture => ({ ...capture(''), lng: LNG + m * M });
    const s = pinsToSection([at(40), at(0), at(24)])!;
    expect([s.a!.lng, s.b!.lng].sort()).toEqual([LNG, LNG + 40 * M].sort());
    expect(s.a).toMatchObject({ source: 'avenza' });
    expect(s.a!.accuracy).toBeUndefined();
    expect(pinsToSection([at(0), at(1)])!.b).toBeUndefined();
    expect(pinsToSection([{ ...capture(''), lat: null, lng: null }])).toBeUndefined();
  });
});

describe('importing pins onto a kerb', () => {
  it('adds a bus zone between A and B and leaves the rest of the kerb as it was', () => {
    const { run } = plan([kerb()], pin(0, 'BUS ZONE', WHERE), pin(60, 'BUS ZONE', WHERE));
    const p = run();
    const l = p.updated[0] as TimedList;
    expect(p.sections).toMatchObject([{ held: false, short: false }]);
    expect(l.restrictions).toEqual(kerb().restrictions);
    expect(l.payment!.payStay).toEqual([{ zone: '111222' }]);
    expect(l.untimedControls).toMatchObject([{ control: 'bus_zone', extent: 'part', section: { a: {}, b: {} } }]);
    const at = new Date(2026, 11, 28, 10).getTime();
    const scan = (m: number) => kerbView(l, at, { fix: { latitude: LAT, longitude: LNG + m * M, accuracy: 4, timestamp: at } as never });
    expect(scan(30).zone?.sign.control).toBe('bus_zone');
    expect(scan(100).list.restrictions[0]!.code).toBe('2P');
    expect(scan(58).ask).toBeTruthy();
  });

  it('makes a limit with two pins that part of the kerb, no longer all of it, keeping its payment', () => {
    const { run } = plan([kerb()], pin(0, 'x', `${WHERE} 2P TICKET / MON-FRI / 0800-1800 PAYSTAY 33300011`), pin(24, 'x', `${WHERE} 2P TICKET / MON-FRI / 0800-1800 PAYSTAY 33300011`));
    const l = run().updated[0] as TimedList;
    expect(l.restrictions).toEqual([]);
    expect(l.untimedControls).toMatchObject([{ control: 'time_limit', signMinutes: 120, spaceType: 'ticket', paidBy: { payStay: ['33300011'] } }]);
    expect(l.payment!.payStay.map((z) => z.zone)).toEqual(['111222', '33300011']);
    expect(run().sections[0]!.short).toBe(true);
  });

  it('keeps one pin of a zone as A, and one pin of a time limit as the kerb\'s limit', () => {
    const lz = plan([], pin(10, 'LZ30', WHERE)).run();
    expect((lz.created[0] as TimedList).untimedControls).toMatchObject([{ control: 'loading_zone', signMinutes: 30, extent: 'part' }]);
    expect((lz.created[0] as TimedList).untimedControls![0]!.section!.b).toBeUndefined();
    const p2 = plan([], pin(10, 'x', `${WHERE} 2P / MON-FRI / 0800-1800`)).run();
    expect((p2.created[0] as TimedList).restrictions).toMatchObject([{ code: '2P' }]);
    expect(p2.sections).toEqual([]);
  });

  it('holds pins too far from the kerb until the officer confirms the street', () => {
    const { run } = plan([kerb()], pin(0, 'BUS ZONE', WHERE, 41), pin(60, 'BUS ZONE', WHERE, 41));
    const p = run();
    expect(p.sections).toMatchObject([{ held: true, farM: 41 }]);
    expect([...p.created, ...p.updated]).toEqual([]);
    const yes = run(new Set([p.sections[0]!.id]));
    expect(yes.sections).toMatchObject([{ held: false, farM: 41 }]);
    // Never moved to fit.
    expect((yes.updated[0] as TimedList).untimedControls![0]!.section!.a!.lat).toBeCloseTo(LAT + 41 / 111_320, 7);
  });

  it('checks a kerb not entered yet against the line of the other side of its block', () => {
    const south = kerb({ segment: { ...kerb().segment, side: 'south' } });
    expect(plan([south], pin(900, 'BUS ZONE', WHERE), pin(960, 'BUS ZONE', WHERE)).run()).toMatchObject({ created: [], sections: [{ held: true, farM: 760 }] });
    expect(plan([south], pin(0, 'BUS ZONE', WHERE), pin(60, 'BUS ZONE', WHERE)).run()).toMatchObject({ created: [{ type: 'timed' }], sections: [{ held: false }] });
  });

  it('does not replace ends recorded on site with a file\'s', () => {
    const site = { a: { lat: LAT, lng: LNG, accuracy: 3, source: 'site' as const }, b: { lat: LAT, lng: LNG + 24 * M, accuracy: 3, source: 'site' as const } };
    const sign: UntimedControl = { control: 'bus_zone', label: 'Bus zone', days: [0, 1, 2, 3, 4, 5, 6], allDay: true, startTime: '00:00', endTime: '24:00', description: '', extent: 'part', section: site };
    const { run } = plan([kerb({ untimedControls: [sign] })], pin(0, 'BUS ZONE', WHERE), pin(60, 'BUS ZONE', WHERE));
    const signs = (run().updated[0] as TimedList).untimedControls!;
    expect(signs).toHaveLength(1);
    expect(signs[0]!.section).toEqual(site);
  });

  it('keeps a permit zone beside a sign added to it', () => {
    const { id, name, notes, createdAt, updatedAt, segment } = kerb();
    const pz: PermitZoneList = { id, name, notes, createdAt, updatedAt, segment, type: 'permit_zone', councilCode: 'copp', rpa: '12', externalId: 'copp-sample:north:all' };
    const l = plan([pz], pin(0, 'BUS ZONE', WHERE), pin(60, 'BUS ZONE', WHERE)).run().updated[0] as TimedList;
    expect(l).toMatchObject({ id: 'k1', type: 'timed', rpa: '12' });
    expect(l.untimedControls!.map((c) => c.control)).toEqual(['permit_zone', 'bus_zone']);
  });

  describe('what a pin does not say about the kerb stays', () => {
    const areas = (l: TimedList) => [l.rpa, l.acceptedAreas];
    const bus = (rpa = '') => [pin(0, 'BUS ZONE', `${rpa} ${WHERE}`), pin(60, 'BUS ZONE', `${rpa} ${WHERE}`)];
    const after = (over: Partial<TimedList>, ...pins: string[]) => plan([kerb(over)], ...pins).run().updated[0] as TimedList;

    it('keeps the border areas when the pins name the kerb\'s own area', () => {
      expect(areas(after({ rpa: '1', acceptedAreas: ['1B', '7B'] }, ...bus('RPA-1')))).toEqual(['1', ['1B', '7B']]);
      expect(areas(after({ rpa: '1', acceptedAreas: ['1B', '7B'] }, ...bus()))).toEqual(['1', ['1B', '7B']]);
    });

    it('keeps the kerb\'s own area when the pins name one it accepts, and does not list a new own area twice', () => {
      expect(areas(after({ rpa: '1', acceptedAreas: ['1B', '7B'] }, ...bus('RPA-7B')))).toEqual(['1', ['1B', '7B']]);
      expect(areas(after({ acceptedAreas: ['1', '7B'] }, ...bus('RPA-1')))).toEqual(['1', ['7B']]);
    });

    it('takes the area the pins give when the kerb has another or none', () => {
      expect(areas(after({}, ...bus('RPA-1')))).toEqual(['1', undefined]);
      expect(areas(after({ rpa: '7', acceptedAreas: ['1B', '7B'] }, ...bus('RPA-1')))).toEqual(['1', ['1B', '7B']]);
    });

    it('keeps the council written on the kerb\'s own area, so a border permit of another council still does not count', () => {
      const own = after({ rpa: 'copp-rpa1', acceptedAreas: ['7B'] }, ...bus('RPA-1'));
      expect(areas(own)).toEqual(['copp-rpa1', ['7B']]);
      expect(areas(after({ rpa: 'copp-rpa7', acceptedAreas: ['1', '7B'] }, ...bus('RPA-1')))).toEqual(['copp-rpa7', ['1', '7B']]);
      expect(areas(after({ rpa: 'copp-rpa7', acceptedAreas: ['7B'] }, ...bus('RPA-1')))).toEqual(['copp-rpa1', ['7B']]);

      const monday10 = new Date(2026, 11, 14, 10, 0).getTime();
      const far = { latitude: LAT, longitude: LNG + 150 * M, accuracy: 3, timestamp: monday10 } as never;
      for (const [council, scope, kind] of [['copp', 'applies', 'timed_flag_exempt'], ['com', 'other_area', 'timed_new']] as const) {
        const tag = { key: 'BRD023', plate: 'BRD023', kind: 'permit', where: { council, rpa: '7B' }, createdAt: monday10, sourceScanId: 's', confirmedDay: '2026-12-14' } as PlateFlag;
        const held = { id: 'a', type: 'allow', name: 'Permits', notes: '', createdAt: 0, updatedAt: 0, entries: [{ id: 'e', key: 'BRD023', plate: 'BRD023', addedAt: 0, council: { code: council }, permitTypes: ['RPA'], rpa: '7B', validFrom: '2026-01-01', validTo: '2026-12-31' }] } as unknown as AllowList;
        expect(findPermits('BRD023', own, [held], monday10)[0]).toMatchObject({ scope });
        expect(evaluate({ at: monday10, plate: 'BRD023', list: own, hotLists: [], allowLists: [], observations: [], flags: [tag], position: { fix: far } }).decision.kind).toBe(kind);
      }
    });

    it('takes a kerb restored from a backup that has no notes', () => {
      const { notes: _none, ...bare } = kerb();
      const [restored] = parseBackup(JSON.stringify({ schema: BACKUP_SCHEMA, version: 1, lists: [bare], observations: [], scans: [] })).lists;
      expect((plan([restored as TimedList], ...bus()).run().updated[0] as TimedList).notes).toMatch(/^Field capture/);
    });

    it('notes a placemark once when the pins come in another order or are repeated', () => {
      const [a, b] = bus() as [string, string];
      const once = after({}, a, b, b);
      expect(once.notes.match(/Field capture/g)).toHaveLength(2);
      expect(once.notes).toMatch(/Days or hours not recorded/);
      expect((plan([once], b, a, b).run().updated[0] as TimedList).notes).toBe(once.notes);
      expect((plan([], a, b, b).run().created[0] as TimedList).notes.match(/Field capture/g)).toHaveLength(2);
    });

    it('adds the captures to the kerb\'s notes, once each however often the file is read', () => {
      const once = after({ notes: 'West side (owner correction).' }, ...bus());
      expect(once.notes).toMatch(/^West side \(owner correction\)\. Field capture "BUS ZONE"/);
      expect(once.notes.match(/Field capture/g)).toHaveLength(2);
      const again = plan([once], ...bus(), pin(120, 'TAXI ZONE', WHERE)).run().updated[0] as TimedList;
      expect(again.notes.startsWith(once.notes)).toBe(true);
      expect(again.notes.match(/Field capture/g)).toHaveLength(3);
    });

    it('keeps a permit zone\'s areas and notes when a limit for the whole kerb takes its place', () => {
      const { id, name, createdAt, updatedAt, segment } = kerb();
      const pz: PermitZoneList = { id, name, notes: 'Checked on site.', createdAt, updatedAt, segment, type: 'permit_zone', councilCode: 'copp', rpa: '12', acceptedAreas: ['12B'], externalId: 'copp-sample:north:all', patrolZone: '4' };
      const l = plan([pz], pin(0, 'x', `${WHERE} 2P / MON-FRI / 0800-1800`)).run().updated[0] as TimedList;
      expect(l).toMatchObject({ id: 'k1', type: 'timed', rpa: '12', acceptedAreas: ['12B'], externalId: 'copp-sample:north:all', patrolZone: '4', restrictions: [{ code: '2P' }] });
      expect(l.untimedControls ?? []).toEqual([]);
      expect(l.notes).toMatch(/^Checked on site\. Field capture/);
    });
  });
});

describe('entering a section', () => {
  it('starts the map from the kerb line, or 12 m on from the end that is set', () => {
    const line = kerb().segment.points!;
    const both = endsToPlace({}, line, null, { at: 5, officer: '123' })!;
    expect(both.a).toMatchObject({ source: 'map', officer: '123' });
    expect((both.b!.lng - both.a!.lng) / M).toBeCloseTo(200 / 3, 0);
    const a = { lat: LAT, lng: LNG, source: 'site' as const, accuracy: 3 };
    const one = endsToPlace({ a }, line, null, { at: 5 })!;
    expect(one.a).toBe(a);
    expect((one.b!.lng - LNG) / M).toBeCloseTo(12, 0);
    expect(endsToPlace({}, null, null, { at: 5 })).toBeNull();
  });

  it('reads coordinates and sections defensively', () => {
    expect(parsePoint('-37.870000, 144.980000')).toEqual({ lat: -37.87, lng: 144.98 });
    for (const bad of ['', '-37.87', '-137, 144', 'a, b', '0, 0']) expect(parsePoint(bad)).toBeNull();
    expect(readSection({ a: { lat: 999, lng: 1 }, b: { lat: LAT, lng: LNG, accuracy: -4, source: 'x', extra: 1 }, label: 'No. 42' })).toEqual({ b: { lat: LAT, lng: LNG, source: 'map' }, label: 'No. 42' });
  });

  it('the console keeps, sets and clears a section, and marks a placed end with who saved it by number', () => {
    const a = { lat: LAT, lng: LNG, source: 'avenza' as const };
    const base = kerb({ untimedControls: [{ control: 'bus_zone', label: 'Bus zone', days: [1], allDay: true, startTime: '00:00', endTime: '24:00', description: '', extent: 'part', section: { a } }] });
    const save = (edit: (s: NonNullable<ReturnType<typeof draftFromList>['signs']>[number]) => void) => {
      const d = draftFromList(base);
      edit(d.signs![0]!);
      return buildKerbList(readKerbDraft(JSON.parse(JSON.stringify(d))), { base, id: base.id, now: 77, from: 'test', officer: '629' }).untimedControls![0]!;
    };
    expect(save(() => {}).section).toEqual({ a });
    // An older console page sends no section: the published one stays.
    expect(save((s) => { delete s.section; }).section).toEqual({ a });
    expect(save((s) => { s.section = {}; }).section).toBeUndefined();
    const b = { lat: LAT, lng: LNG + 24 * M, source: 'map' as const, officer: '999' };
    expect(save((s) => { s.section = { a, b }; }).section).toEqual({ a, b: { lat: b.lat, lng: b.lng, source: 'map', at: 77, officer: '629' } });
  });
});

/* Review of PR #197, 28/12/2026. */
describe('pins in doubt, and signs that look alike', () => {
  const MON10 = new Date(2026, 11, 28, 10).getTime();
  const fixAt = (m: number) => ({ latitude: LAT, longitude: LNG + m * M, accuracy: 4, timestamp: MON10 }) as never;
  const decide = (list: TimedList, m: number) => evaluate({ at: MON10, plate: 'ABC123', list, hotLists: [], allowLists: [], observations: [], position: { fix: fixAt(m) } }).decision;
  const only = (p: ReturnType<ReturnType<typeof plan>['run']>) => { const all = [...p.created, ...p.updated]; expect(all).toHaveLength(1); return all[0] as TimedList; };
  const siteBus = (from: number, to: number): UntimedControl => ({
    control: 'bus_zone', label: 'Bus zone', days: [0, 1, 2, 3, 4, 5, 6], allDay: true, startTime: '00:00', endTime: '24:00', description: '', extent: 'part',
    section: { a: { lat: LAT, lng: LNG + from * M, accuracy: 3, source: 'site' }, b: { lat: LAT, lng: LNG + to * M, accuracy: 3, source: 'site' } },
  });

  it('No Parking keeps the time on its sign: no 621 before it is up', () => {
    const text = `${WHERE} MON-FRI / 0800-1800`;
    const { r, run } = plan([kerb()], pin(0, 'NO PARKING 10 MIN', text), pin(60, 'NO PARKING 10 MIN', text));
    expect(r.issues).toEqual([]);
    const list = only(run());
    const d = decide(list, 30);
    if (d.kind !== 'timed_new') throw new Error(d.kind);
    expect(d.instance.restriction).toMatchObject({ redSign: 'no_parking', limitMinutes: 10 });
    const o = newObservation({ id: 'o', list, plate: 'ABC123', scanId: 's', at: MON10, instance: d.instance });
    expect(offenceFor(o, MON10 + 5 * 60_000)).toBeNull();
    expect(offenceFor(o, MON10 + 10 * 60_000)).toMatchObject({ code: '621' });
    expect(captureToRow(capture(`NO PARKING 10 MIN ${text}`)).row).toMatchObject({ minutes: '10', to_street: 'Example Parade' });
    expect(plan([], pin(0, 'NO PARKING 90 MIN', text)).r.issues[0]!.message).toMatch(/1 to 60 minutes/);
  });

  it.each([
    ['LOADING ZONE 0800-1800 MON-FRI', 'Loading zone', '08:00'], ['LOADING ZONE 15MIN 0800-1800 MON-FRI', 'LZ15', '08:00'], ['LZ 30 0800-1800 MON-FRI', 'LZ30', '08:00'],
    ['LOADING ZONE 8:00-18:00 MON-FRI', 'Loading zone', '08:00'], ['LOADING ZONE MON-FRI 0800-1800 20 MINUTES', 'LZ20', '08:00'],
  ])('%s: the hours are not the minutes', (text, sign, start) => {
    expect(captureToRow(capture(`${WHERE} ${text}`)).row).toMatchObject({ control: 'loading_zone', sign, start, end: '18:00', to_street: 'Example Parade' });
  });

  it('pins on two roads of the same name are never one section', () => {
    const other = WHERE.replace('999001', '999002');
    const { run } = plan([], pin(0, 'BUS ZONE', WHERE), pin(1200, 'BUS ZONE', other));
    const p = run();
    expect(only(p)).toMatchObject({ roadSegmentId: '999001', untimedControls: [{ section: { a: {} } }] });
    expect(only(p).untimedControls![0]!.section!.b).toBeUndefined();
    expect(p.sections.find((s) => s.held)!.road).toMatch(/999002; this kerb is 999001/);
    // Each on its own kerb where both are known.
    const both = plan([kerb({ roadSegmentId: '999001' }), kerb({ id: 'k2', roadSegmentId: '999002' })], pin(0, 'BUS ZONE', WHERE), pin(60, 'BUS ZONE', other)).run();
    expect(both.updated.map((l) => [l.id, (l as TimedList).untimedControls!.length])).toEqual([['k1', 1], ['k2', 1]]);
    // A capture that does not say which is held; with one road, the ID may be on either pin.
    expect(plan([], pin(0, 'BUS ZONE', WHERE), pin(60, 'BUS ZONE', other), pin(90, 'TAXI ZONE', WHERE.replace('SEGMENT ID 999001 ', ''))).run().sections.filter((s) => s.held)).toHaveLength(2);
    expect(only(plan([], pin(0, 'BUS ZONE', WHERE.replace('SEGMENT ID 999001 ', '')), pin(60, 'BUS ZONE', WHERE)).run())).toMatchObject({ roadSegmentId: '999001', untimedControls: [{ section: { a: {}, b: {} } }] });
  });

  it('confirming the kerb keeps the kerb\'s own road segment', () => {
    const { run } = plan([kerb({ roadSegmentId: '999009' })], pin(0, 'BUS ZONE', WHERE), pin(60, 'BUS ZONE', WHERE));
    const p = run();
    expect([p.updated, p.sections.length]).toEqual([[], 1]);
    expect(only(run(new Set([p.sections[0]!.id])))).toMatchObject({ roadSegmentId: '999009', untimedControls: [{ control: 'bus_zone' }] });
  });

  it('one far pin of a time limit does not change the kerb until it is confirmed; a near one does', () => {
    const { run } = plan([kerb()], pin(800, 'x', `${WHERE} 1P / MON-FRI / 0800-1800`));
    const p = run();
    expect([p.created, p.updated]).toEqual([[], []]);
    expect(p.sections).toMatchObject([{ name: '1P', held: true, farM: 600, part: false }]);
    expect(only(run(new Set([p.sections[0]!.id]))).restrictions).toMatchObject([{ code: '1P' }]);
    const near = plan([kerb()], pin(100, 'x', `${WHERE} 1P / MON-FRI / 0800-1800`)).run();
    expect(near.sections).toEqual([]);
    expect(only(near).restrictions).toMatchObject([{ code: '1P' }]);
  });

  it('held pins bring no payment numbers or meters', () => {
    const ticket = `${WHERE} 1P TICKET / MON-FRI / 0800-1800 PAYSTAY 33300011 METER ID ZZ9`;
    const { run } = plan([kerb({ payment: { easyPark: [], payStay: [] } })], pin(0, 'BUS ZONE', WHERE), pin(60, 'BUS ZONE', WHERE), pin(800, 'x', ticket), pin(860, 'x', ticket));
    const p = run();
    const pay = (l: TimedList) => { const n = normalisePayment(l.payment!); return [n.payStay.map((z) => z.zone), (n.meters ?? []).map((m) => m.id)]; };
    expect(only(p).untimedControls).toHaveLength(1);
    expect(pay(only(p))).toEqual([[], []]);
    expect(only(p).notes).not.toMatch(/PayStay|Field capture "x"/);
    expect(pay(only(run(new Set([p.sections.find((s) => s.held)!.id]))))).toEqual([['33300011'], ['ZZ9']]);
  });

  it('a confirmation is of those pins: another file of the same name asks again', () => {
    const first = plan([kerb()], pin(800, 'BUS ZONE', WHERE), pin(860, 'BUS ZONE', WHERE)).run();
    const yes = new Set([first.sections[0]!.id]);
    for (const [title, to] of [['NO STOPPING', 860], ['BUS ZONE', 870]] as const) {
      const p = plan([kerb()], pin(800, title, WHERE), pin(to, title, WHERE)).run(yes);
      expect([p.sections[0]!.held, p.updated]).toEqual([true, []]);
    }
  });

  it('the same sign elsewhere on the kerb is another one: surveyed sections stay', () => {
    const existing = kerb({ untimedControls: [siteBus(0, 40), siteBus(80, 120)] });
    const list = only(plan([existing], pin(140, 'BUS ZONE', WHERE), pin(190, 'BUS ZONE', WHERE)).run());
    expect(list.untimedControls).toHaveLength(3);
    expect(list.untimedControls!.slice(0, 2)).toEqual(existing.untimedControls);
    for (const m of [20, 100]) expect(decide(list, m).kind).toBe('section_zone');
    // Read again, nothing is entered twice.
    expect(only(plan([list], pin(140, 'BUS ZONE', WHERE), pin(190, 'BUS ZONE', WHERE)).run()).untimedControls).toHaveLength(3);
  });

  it.each([['over two of them', 0, 120], ['a little over one', 30, 78]])('pins %s wait for the officer', (_, from, to) => {
    const existing = kerb({ untimedControls: [siteBus(0, 40), siteBus(80, 120)] });
    const { run } = plan([existing], pin(from, 'BUS ZONE', WHERE), pin(to, 'BUS ZONE', WHERE));
    const p = run();
    expect(p.sections).toMatchObject([{ held: true, overlaps: true }]);
    expect(p.updated).toEqual([]);
    expect(only(run(new Set([p.sections[0]!.id]))).untimedControls).toHaveLength(3);
  });

  it('a loading zone does not take the place of ordinary parking for the same time', () => {
    const half = { ...kerb().restrictions[0]!, code: '1/2P', limitMinutes: 30, paidBy: { easyPark: ['010'], payStay: [] } };
    const text = `${WHERE} LOADING ZONE 30MIN / MON-FRI / 0800-1800`;
    const list = only(plan([kerb({ restrictions: [half], payment: { easyPark: ['010'], payStay: [] } })], pin(0, 'x', text), pin(60, 'x', text)).run());
    expect(list.restrictions).toEqual([half]);
    expect(list.untimedControls![0]!.paidBy).toBeUndefined();
    expect([30, 100].map((m) => { const d = decide(list, m); return d.kind === 'timed_new' ? d.instance.restriction.code : d.kind; })).toEqual(['LZ30', '1/2P']);
    // The kerb's own loading zone row is that sign.
    expect(only(plan([kerb({ restrictions: [half, { ...half, id: 'r2', code: 'LZ30' }] })], pin(0, 'x', text), pin(60, 'x', text)).run()).restrictions).toEqual([half]);
  });

  // Second review of PR #197, 28/12/2026.
  const HOURS = 'MON-FRI / 0800-1800';
  const limitAt = (list: TimedList, m: number) => { const d = decide(list, m); return d.kind === 'timed_new' ? [d.instance.restriction.code, d.instance.restriction.limitMinutes] : d.kind; };

  it.each([['1 HOUR', 60], ['1HOUR', 60], ['1 HR', 60], ['1/2 HOUR', 30], ['1 1/2 HOURS', 90], ['1.5 HOURS', 90], ['1 HOUR 30 MIN', 90], ['2 HOURS', 120], ['15 MIN', 15], ['15M', 15], ['15', 15]])('LOADING ZONE %s is %i minutes, in the name or the description', (time, minutes) => {
    const row = (title: string, text: string) => captureToRow({ ...capture(text), title }).row;
    expect(row(`LOADING ZONE ${time}`, `${WHERE} ${HOURS}`)).toMatchObject({ sign: `LZ${minutes}`, start: '08:00', to_street: 'Example Parade' });
    expect(row('x', `${WHERE} LOADING ZONE ${time} ${HOURS}`)).toMatchObject({ sign: `LZ${minutes}`, start: '08:00', to_street: 'Example Parade' });
  });

  it('a loading zone of an hour is offered no offence after one minute', () => {
    const list = only(plan([], pin(0, 'LOADING ZONE 1 HOUR', `${WHERE} ${HOURS}`), pin(60, 'LOADING ZONE 1 HOUR', `${WHERE} ${HOURS}`)).run());
    expect(limitAt(list, 30)).toEqual(['LZ60', 60]);
  });

  it('the name gives the time when the description names the same sign without it; two different times are not imported', () => {
    const row = (title: string, text: string) => captureToRow({ ...capture(`${WHERE} ${text} ${HOURS}`), title });
    expect(row('NO PARKING 10 MIN', 'NO PARKING').row).toMatchObject({ control: 'no_parking', minutes: '10' });
    expect(row('LZ15', 'LOADING ZONE').row).toMatchObject({ sign: 'LZ15' });
    expect(row('10 MIN', 'NO PARKING').row).toMatchObject({ minutes: '10' });
    expect(row('BUS ZONE 10 MIN', 'NO PARKING').row!.minutes).toBeUndefined();
    expect(row('NO PARKING 10 MIN', 'NO PARKING 10 MIN').row).toMatchObject({ minutes: '10' });
    for (const [title, text] of [['NO PARKING 10 MIN', 'NO PARKING 5 MIN'], ['LZ15', 'LOADING ZONE 30 MIN']] as const) {
      expect(row(title, text)).toMatchObject({ row: null, problem: expect.stringMatching(/check the sign/) });
    }
  });

  it('several kerbs on the device fit the pins: the officer says which, in any order', () => {
    const at = (id: string, suburb: string, roadSegmentId: string) => { const k = kerb({ id, roadSegmentId }); return { ...k, segment: { ...k.segment, suburb, points: undefined } } as TimedList; };
    const [alpha, beta] = [at('k1', 'Alpha', '999001'), at('k2', 'Beta', '999002')];
    const bare = WHERE.replace('SEGMENT ID 999001 ', '');
    for (const existing of [[alpha, beta], [beta, alpha]]) {
      const { run } = plan(existing, pin(0, 'BUS ZONE', bare), pin(60, 'BUS ZONE', bare));
      const p = run();
      expect([p.created, p.updated, p.sections.map((s) => s.held)]).toEqual([[], [], [true, true]]);
      const card = p.sections.find((s) => /Beta, road segment 999002/.test(s.road!))!;
      const done = run(new Set([card.id]));
      expect(only(done)).toMatchObject({ id: 'k2', untimedControls: [{ control: 'bus_zone', section: { a: {}, b: {} } }] });
      expect(done.sections.filter((s) => s.held)).toEqual([]);
      // The pins' own road ID settles it.
      expect(only(plan(existing, pin(0, 'BUS ZONE', WHERE), pin(60, 'BUS ZONE', WHERE)).run()).id).toBe('k1');
    }
  });

  it.each([['A', false], ['B', false], ['A', true], ['B', true]] as const)('only %s surveyed: a pair fills the other end (pins reversed: %s)', (which, reversed) => {
    const full = siteBus(0, 60);
    const { a, b } = full.section!;
    const existing = kerb({ untimedControls: [{ ...full, section: which === 'A' ? { a: a! } : { b: b! } }] });
    const [x, y] = reversed ? [60, 0] : [0, 60];
    const p = plan([existing], pin(x, 'BUS ZONE', `${WHERE} ALL DAYS ALL TIMES`), pin(y, 'BUS ZONE', `${WHERE} ALL DAYS ALL TIMES`)).run();
    const list = only(p);
    expect(list.untimedControls).toHaveLength(1);
    const got = list.untimedControls![0]!.section!;
    expect(which === 'A' ? got.a : got.b).toEqual(which === 'A' ? a : b);
    expect((which === 'A' ? got.b : got.a)!.source).toBe('avenza');
    expect(decide(list, 30).kind).toBe('section_zone');
  });

  it('a surveyed end in the middle of the pair is not guessed at', () => {
    const { control, section, ...rest } = siteBus(30, 90);
    const p = plan([kerb({ untimedControls: [{ ...rest, control, section: { a: section!.a! } }] })], pin(0, 'BUS ZONE', WHERE), pin(60, 'BUS ZONE', WHERE)).run();
    expect(p.updated).toEqual([]);
    expect(p.sections).toMatchObject([{ held: true, overlaps: true }]);
  });

  it('a pair over one section and into the next waits, and is added when confirmed', () => {
    const existing = kerb({ untimedControls: [siteBus(0, 40), siteBus(80, 120)] });
    const { run } = plan([existing], pin(0, 'BUS ZONE', WHERE), pin(95, 'BUS ZONE', WHERE));
    const p = run();
    expect([p.updated, p.sections.map((s) => [s.held, s.overlaps])]).toEqual([[], [[true, true]]]);
    const list = only(run(new Set([p.sections[0]!.id])));
    expect(list.untimedControls).toHaveLength(3);
    expect(decide(list, 60).kind).toBe('section_zone');
    // The same file again: already there.
    const again = plan([list], pin(0, 'BUS ZONE', WHERE), pin(95, 'BUS ZONE', WHERE)).run();
    expect(again.sections.map((s) => s.held)).toEqual([false]);
    expect(only(again).untimedControls).toHaveLength(3);
    // The same zone with its neighbour a few metres off is that zone, and the card shows the ends that stay.
    const close = plan([kerb({ untimedControls: [siteBus(0, 40), siteBus(44, 90)] })], pin(0, 'BUS ZONE', WHERE), pin(46, 'BUS ZONE', WHERE)).run();
    expect(close.sections).toMatchObject([{ held: false, kept: true, section: { b: { source: 'site' } } }]);
  });

  const np = (signMinutes: number): UntimedControl => ({ ...siteBus(0, 60), control: 'no_parking', label: 'No Parking', days: [1, 2, 3, 4, 5], allDay: false, startTime: '08:00', endTime: '18:00', signMinutes });
  it('a time given in a file replaces the sign\'s time, and one left out keeps it', () => {
    const { section, extent, ...plain } = np(10);
    expect(keepSignExtent([plain], [np(2)])).toEqual([np(10)]);
    const { signMinutes, ...silent } = plain;
    expect(keepSignExtent([silent], [np(2)])).toEqual([np(2)]);
    const second = { ...np(2), section: siteBus(100, 150).section! };
    expect(keepSignExtent([plain], [np(2), second]).map((c) => [c.signMinutes, c.section])).toEqual([[10, section], [10, second.section]]);
    // Two signs in the file: each is the one with its time.
    expect(keepSignExtent([{ ...plain, signMinutes: 2 }, plain], [np(2), { ...second, signMinutes: 10 }]).map((c) => [c.signMinutes, c.section])).toEqual([[2, section], [10, second.section]]);
    expect(extent).toBe('part');
    expect(signMinutes).toBe(10);
  });

  it('a payment-only record outside a section stays when another vehicle is scanned inside it', () => {
    const tick = { ...kerb().restrictions[0]!, code: 'P TICK', limitMinutes: 1440, spaceType: 'ticket' as const, paymentOnly: true, allDay: true, days: [0, 1, 2, 3, 4, 5, 6] as never };
    const lz: UntimedControl = { ...siteBus(0, 60), control: 'loading_zone', label: 'Loading zone', signMinutes: 15 };
    const list = kerb({ restrictions: [tick], untimedControls: [lz] });
    const first = decide(list, 100);
    if (first.kind !== 'timed_new') throw new Error(first.kind);
    const o = newObservation({ id: 'o', list, plate: 'ABC123', scanId: 's', at: MON10, instance: first.instance });
    expect(o.paymentOnly).toBe(true);
    const scan = (l: TimedList, m: number) => evaluate({ at: MON10 + 1000, plate: 'XYZ789', list: l, hotLists: [], allowLists: [], observations: [o], position: { fix: fixAt(m) } }).expireObservationIds;
    expect([scan(list, 30), scan(list, 100)]).toEqual([[], []]);
    // The same place now under a time limit: closed, as before.
    expect(scan(kerb({ untimedControls: [lz] }), 100)).toEqual(['o']);
  });

  it('a release says a time limit on part of a kerb in words, and reads back without enforcing it on the rest', () => {
    const text = `${WHERE} 1P / ${HOURS}`;
    const list = only(plan([kerb()], pin(0, 'x', text), pin(60, 'x', text)).run());
    const lz: UntimedControl = { ...siteBus(100, 140), control: 'loading_zone', label: 'LZ15', signMinutes: 15 };
    const from = { ...list, untimedControls: [...list.untimedControls!, lz] };
    const release = listsToRelease([from], { municipality: 'City of Example', timezone: 'Australia/Melbourne' });
    expect(validateRelease(release)).toEqual([]);
    const { drafts } = releaseToDrafts(release);
    const back = drafts[0]!.list as TimedList;
    expect(back.restrictions.map((r) => r.code)).toEqual(['2P']);
    expect(back.untimedControls!.map((c) => c.description).join()).toMatch(/60 min, part of the kerb only: .*15 min, part of the kerb only: /);
    expect(limitAt({ ...from, ...back, id: 'n' }, 100)).toEqual(['2P', 120]);
    // Read into the same kerb: its section stays.
    expect(keepSignExtent(back.untimedControls!, from.untimedControls)[0]).toEqual(from.untimedControls[0]);
  });

  // Third review of PR #197, 28/12/2026.
  const read = (title: string, text = '') => captureToRow({ ...capture(`${WHERE} ${text} ${HOURS}`), title });
  it.each(['LOADING ZONE 08:00-18:00', 'LOADING ZONE 08:00 - 18:00', 'LOADING ZONE_08:00_18:00', 'LOADING-ZONE-0800-1800', 'LOADING ZONE 8-6', 'LOADING ZONE 10-4', 'LOADING ZONE 8AM-6PM', 'LOADING ZONE 10 AM - 4 PM', 'LOADING ZONE 0800-1800 HRS', 'LOADING ZONE 5 BAYS', 'LOADING ZONE 1', 'LOADING ZONE 2'])('%s gives no minutes, in the name or the description', (sign) => {
    // Other hours in the name than in the description are held.
    if (/10 AM/.test(sign)) expect(read(sign)).toMatchObject({ row: null, problem: expect.stringMatching(/different days or hours/) });
    else expect(read(sign).row).toMatchObject({ control: 'loading_zone', sign: 'Loading zone', start: '08:00', end: '18:00' });
    const { row, problem } = read('x', sign.replace(/_|(?<=LOADING|ZONE)-/g, ' '));
    // Other hours beside the sign's own, or ones that cannot be read, are held.
    if (/8-6$|10|0_/.test(sign)) expect(problem).toMatch(/more than one period/);
    // In a name "LOADING ZONE 2" counts pins; in the description the number is not explained.
    else if (/ [12]$/.test(sign)) expect(problem).toMatch(/not clear/);
    else expect(row).toMatchObject({ control: 'loading_zone', sign: 'Loading zone', street: 'Sample Street' });
  });

  it.each([['LOADING ZONE 1½ HOURS', 90], ['LOADING ZONE 1 ½ HOURS', 90], ['LOADING ZONE ½ HOUR', 30], ['LOADING ZONE 1 / 2 HOUR', 30], ['LOADING ZONE 1 1 / 2 HOURS', 90], ['LOADING ZONE ¾ HR', 45], ['LOADING ZONE:15 MIN', 15], ['LOADING ZONE: 15', 15], ['LZ15-2', 15], ['LZ15_START', 15], ['LZ-15', 15], ['LOADING ZONE 30 MIN 0800-1800', 30]])('%s is %i minutes', (sign, minutes) => {
    expect(read(sign).row).toMatchObject({ sign: `LZ${minutes}` });
    expect(read('x', sign.replace(/[_-](?!1800)/g, ' ')).row).toMatchObject({ sign: `LZ${minutes}`, street: 'Sample Street' });
  });

  it.each(['LOADING ZONE TWO HOURS', 'LOADING ZONE 1,5 HOURS', 'LOADING ZONE 11/2 HOURS', 'LOADING ZONE 6/2 HOURS', 'LOADING ZONE 5-10 MIN', 'LOADING ZONE ⅛ HOUR', 'LOADING ZONE 24 HOURS', 'NO PARKING TEN MINUTES', 'NO PARKING 10 MIN OR 20 MIN', 'LZ15 30 MIN'])('%s is left for the officer', (sign) => {
    expect(read(sign)).toMatchObject({ row: null, problem: expect.stringMatching(/not clear.*check the sign/) });
    expect(read('x', sign)).toMatchObject({ row: null });
  });

  it.each(['NO PARKING:10 MIN', 'NO PARKING: 10 MIN', 'NO PARKING-10 MIN', 'NO PARKING (10 MIN)', 'NO PARKING 10', 'NO PARKING 10MINS'])('%s keeps its ten minutes', (sign) => {
    expect(read(sign).row).toMatchObject({ control: 'no_parking', minutes: '10' });
    expect(read(sign, 'NO PARKING').row).toMatchObject({ minutes: '10' });
  });

  // Codex on PR #197: hours that were set aside but not read made a sign apply all day.
  const bare = (title: string, text: string) => captureToRow({ ...capture(`${WHERE} ${text}`), title });
  it.each([
    ['8AM-6PM', '08:00', '18:00'], ['8am to 6pm', '08:00', '18:00'], ['8:30 AM - 6.15 PM', '08:30', '18:15'], ['0800AM-0600PM', '08:00', '18:00'], ['8 A.M. - 6 P.M.', '08:00', '18:00'],
    ['12PM-2PM', '12:00', '14:00'], ['6PM-12AM', '18:00', '00:00'], ['10PM-6AM', '22:00', '06:00'], ['08.00-18.00', '08:00', '18:00'], ['0800-1800 HRS', '08:00', '18:00'],
    ['8AM UNTIL 6PM', '08:00', '18:00'], ['0800 UNTIL 1800', '08:00', '18:00'], ['8-18', '08:00', '18:00'], ['2200-0600', '22:00', '06:00'], ['08:00-6PM', '08:00', '18:00'], ['9:30-14:30', '09:30', '14:30'],
  ])('hours of %s are read in the description or the name', (said, start, end) => {
    for (const sign of ['LOADING ZONE 15 MIN', 'NO PARKING 10 MIN', '1P']) {
      for (const text of [`${sign} MON-FRI ${said}`, `${sign} ${said} MON-FRI`]) expect(bare('x', text).row).toMatchObject({ start, end, days: 'MON-FRI', street: 'Sample Street', to_street: 'Example Parade' });
      expect(bare(`${sign} ${said}`, `${sign} MON-FRI`).row).toMatchObject({ start, end });
    }
  });

  it.each(['8-6', '8-6PM', '8AM-6', '9:30-4:30', '8AM', 'NOON-6PM', '0800 1800', '0800-1860', '8A-6P'])('hours of %s are left for the officer, never all day', (said) => {
    for (const sign of ['LOADING ZONE 15 MIN', 'NO PARKING', '1P']) {
      for (const text of [`${sign} MON-FRI ${said}`, `${sign} ${said} MON-FRI`]) expect(bare('x', text)).toMatchObject({ row: null, problem: expect.stringMatching(/hours .* not clear/) });
    }
  });

  it('a name that is unclear does not outweigh the description, and pin numbers in it are not hours', () => {
    expect(bare('LOADING ZONE 8AM-6', 'LOADING ZONE MON-FRI 0800-1800').row).toMatchObject({ start: '08:00', end: '18:00' });
    expect(bare('LOADING ZONE 8AM-6', 'LOADING ZONE MON-FRI').row).toBeNull();
    expect(bare('LOADING ZONE 1-2', 'LOADING ZONE MON-FRI').row).toMatchObject({ start: '', end: '' });
    expect(bare('BUS ZONE 8AM-6PM', 'LOADING ZONE MON-FRI').row).toBeNull();
    expect(bare('BUS ZONE 8AM-6PM', 'LOADING ZONE MON-FRI 0900-1700').row).toMatchObject({ start: '09:00', end: '17:00' });
    expect(bare('LOADING ZONE 8AM-6PM', 'LOADING ZONE ALL TIMES').row).toBeNull();
  });

  // Codex on PR #197: days given only in the name were left out, so the sign applied every day.
  it.each([['MON-FRI', 'MON-FRI', [1, 2, 3, 4, 5]], ['Mon - Fri', 'Mon-Fri', [1, 2, 3, 4, 5]], ['MONDAY TO FRIDAY', 'MONDAY TO FRIDAY', [1, 2, 3, 4, 5]], ['MON, WED & FRI', 'MON, WED & FRI', [1, 3, 5]], ['WEEKDAYS', 'MON-FRI', [1, 2, 3, 4, 5]], ['SAT-SUN', 'SAT-SUN', [0, 6]], ['TUES-THURS', 'TUES-THURS', [2, 3, 4]]])('days of %s are read from the name', (said, days, on) => {
    for (const sign of ['LOADING ZONE 15 MIN', 'NO PARKING 10 MIN', '1P']) {
      expect(bare(`${sign} ${said} 8AM-6PM`, sign === '1P' ? '1P' : '').row).toMatchObject({ days, start: '08:00', end: '18:00' });
    }
    const name = `LOADING ZONE 15 MIN ${said.replace('&', '&amp;')} 8AM-6PM`;
    const list = only(plan([kerb()], pin(0, name, WHERE), pin(60, name, WHERE)).run());
    expect([...list.untimedControls![0]!.days].sort()).toEqual(on);
  });

  it('days in a name are left for the officer when unclear, or other than the description\'s', () => {
    expect(bare('LOADING ZONE MON_FRI 8AM-6PM', '')).toMatchObject({ row: null, problem: expect.stringMatching(/more than one period/) });
    expect(bare('LOADING ZONE MON-FRI', 'LOADING ZONE SAT 0800-1300').row).toBeNull();
    expect(bare('LOADING ZONE MON-FRI', 'LOADING ZONE ALL TIMES').row).toBeNull();
    expect(bare('LOADING ZONE MONDAY TO FRIDAY', 'LOADING ZONE MON-FRI 0800-1300').row).toMatchObject({ days: 'MON-FRI' });
    expect(bare('BUS ZONE MON-FRI', 'LOADING ZONE 0800-1800').row).toBeNull();
    expect(bare('montague-st loading zone 8AM-6PM', '').row).toMatchObject({ days: '' });
  });

  it('a permit zone at all other times applies in a section when none of its signs is in force', () => {
    const pz = { control: 'permit_zone', label: 'Permit zone', description: '', days: [1, 2, 3, 4, 5], allDay: false, startTime: '18:00', endTime: '08:00' } as UntimedControl;
    const allDay = { ...pz, allDay: true };
    const zone = { ...siteBus(0, 60), ...weekday, control: 'loading_zone', label: 'Loading zone', signMinutes: 15 } as UntimedControl;
    const at = (hour: number) => new Date(2026, 11, 28, hour).getTime();
    for (const permit of [pz, allDay]) {
      const list = kerb({ rpa: '7', restrictions: [], untimedControls: [zone, permit] });
      const here = (hour: number) => kerbView(list, at(hour), { fix: null, answers: { [sectionKey(zone.section)!]: true } });
      expect(here(20).sectionId).toBeDefined();
      expect(permitZoneInForce(here(20).list, at(20))).toBe(true);
      expect(restrictionInForce(here(10).list, at(10))?.restriction.code).toBe('LZ15');
      expect(permitZoneInForce(here(10).list, at(10))).toBe(false);
    }
    const row = { ...kerb().restrictions[0]!, code: 'PZ', limitMinutes: 1440, startTime: '18:00', endTime: '23:00' };
    const view = kerbView(kerb({ restrictions: [row], untimedControls: [zone] }), at(20), { fix: null, answers: { [sectionKey(zone.section)!]: true } });
    expect(permitZoneInForce(view.list, at(20))).toBe(true);
  });

  // Codex on PR #197: a zone written after another sign lost its own hours and applied all day.
  it.each([
    ['2P / MON-FRI / 0800-1800 NO STOPPING / MON-FRI / 0700-0800', 'no_stopping', 'No Stopping', 'MON-FRI', '07:00', '08:00', '2P / MON-FRI / 0800-1800'],
    ['NO STOPPING / MON-FRI / 0700-0800 2P / SAT / 0800-1800', 'no_stopping', 'No Stopping', 'MON-FRI', '07:00', '08:00', '2P / SAT / 0800-1800'],
    ['2P MON-FRI 0800-1800 LOADING ZONE 15 MIN SAT 0900-1200 NO STOPPING SUN 0700-0800', 'loading_zone', 'LZ15', 'SAT', '09:00', '12:00', '2P MON-FRI 0800-1800 NO STOPPING SUN 0700-0800'],
    ['NO STOPPING MON-FRI 0700-0900 LOADING ZONE 30 MIN SAT 0900-1600', 'no_stopping', 'No Stopping', 'MON-FRI', '07:00', '09:00', 'LOADING ZONE 30 MIN SAT 0900-1600'],
    ['NO PARKING SAT 0700-0900 LOADING ZONE 30 MIN MON-FRI 0900-1600', 'no_parking', 'No Parking', 'SAT', '07:00', '09:00', 'LOADING ZONE 30 MIN'],
    ['1P MON-FRI 0800-1800 PERMIT ZONE ALL TIMES', 'time_limit', '1P', 'MON-FRI', '08:00', '18:00', 'PERMIT ZONE ALL TIMES'],
    ['PERMIT ZONE SAT 0800-1300 2P MON-FRI 0900-1700', 'time_limit', '2P', 'MON-FRI', '09:00', '17:00', 'PERMIT ZONE SAT 0800-1300'],
  ])('each sign keeps its own days and hours: %s', (text, control, sign, days, start, end, other) => {
    const { row } = bare('x', text);
    expect(row).toMatchObject({ control, sign, days, start, end, street: 'Sample Street', to_street: 'Example Parade', notes: expect.stringContaining(`not imported: ${other}`) });
    expect(row!.minutes).toBeUndefined();
  });

  it.each(['2P MON-FRI 0800-1800 NO STOPPING', 'LOADING ZONE 2P MON-FRI 0800-1800', 'MON-FRI 0800-1800 LOADING ZONE NO STOPPING SAT 0700-0900', 'NO STOPPING MON-FRI 2P 0800-1800'])('whose days and hours is not clear: %s is left for the officer', (text) => {
    expect(bare('x', text)).toMatchObject({ row: null, problem: expect.stringMatching(/more than one sign|not recorded/) });
  });

  // Codex on PR #197: "0700-0900 & 1600-1800" kept the morning only.
  it.each(['MON-FRI 0700-0900 & 1600-1800', 'MON-FRI 0700-0900 1600-1800', 'MON-FRI 7AM-9AM AND 4PM-6PM', 'MON-FRI 0700-0900 & 4-6', 'MON-FRI 0800-1800 SAT 0800-1300', 'MON-FRI 0800-1800 SAT', 'MON/WED/FRI 0800-1800'])('a sign with more than one period is left for the officer: %s', (said) => {
    for (const sign of ['NO STOPPING', 'LOADING ZONE 15 MIN', '1P', 'P TICKET']) expect(bare('x', `${sign} ${said}`)).toMatchObject({ row: null, problem: expect.stringMatching(/more than one period/) });
    expect(bare(`NO STOPPING ${said}`, '').row).toBeNull();
  });

  // Review of 41a5539 on PR #197: each of these was imported without a word, for other times than the sign's.
  it.each([
    ['2P MON-FRI 0800-1800', 'NO PARKING 10 MIN'], ['PERMIT ZONE MON-FRI 0800-1800', 'NO PARKING 10 MIN'], ['PZ MON-FRI', 'LOADING ZONE 15 MIN'],
    ['NO PARKING MON-FRI 0800-1800', '2P'], ['NO PARKING 10 MIN 2P MON-FRI 0800-1800', ''], ['x', 'NO STOPPING MON-FRI 0700-0900 SAT ALL TIMES'], ['x', 'NO STOPPING SAT ALL TIMES MON-FRI 0700-0900'],
    ['LOADING ZONE 15 MIN MON-FRI 8-6', ''], ['1P MON-FRI 8-6', '1P'], ['x', 'NO PARKING 10 MIN MON-FRI 0800 1800'], ['x', 'NO PARKING 10 MIN MON-FRI AFTER 1800'],
    ['x', 'LOADING ZONE 1 HOUR 30X MON-FRI 0800-1800'], ['x', 'NO PARKING 7 MON-FRI 0800-1800'],
  ])('%s | %s is left for the officer', (title, text) => {
    expect(bare(title, text)).toMatchObject({ row: null, problem: expect.stringContaining('Not imported') });
    expect(plan([kerb()], pin(0, title, `${WHERE} ${text}`), pin(60, title, `${WHERE} ${text}`)).r.drafts).toEqual([]);
  });

  it.each([
    ['LOADING ZONE 1 HOUR 30M', { sign: 'LZ90' }], ['LOADING ZONE 1 HR 30 MIN', { sign: 'LZ90' }], ['LOADING ZONE 7M', { sign: 'LZ7' }],
    ['NO PARKING 7M', { minutes: '7' }], ['NO PARKING 7 MIN', { minutes: '7' }], ['NO PARKING 5M', { minutes: '5' }],
  ])('the whole time of %s is read, in the name or the description', (sign, want) => {
    expect(bare(`${sign} MON-FRI 0800-1800`, '').row).toMatchObject({ ...want, days: 'MON-FRI', start: '08:00', end: '18:00' });
    expect(bare('x', `${sign} MON-FRI 0800-1800`).row).toMatchObject({ ...want, days: 'MON-FRI', start: '08:00', street: 'Sample Street' });
  });

  it.each([['ticket', 'P Ticket'], ['metered', 'P Meter']] as const)('%s parking with no time limit applies in a section once its signs are over', (control, label) => {
    const paid = { control, label, description: '', days: [1, 2, 3, 4, 5], allDay: false, startTime: '18:00', endTime: '22:00', paidBy: { payStay: ['111222'] } } as unknown as UntimedControl;
    const zone = { ...siteBus(0, 60), days: [1, 2, 3, 4, 5], allDay: false, startTime: '08:00', endTime: '18:00', control: 'loading_zone', label: 'LZ15', signMinutes: 15 } as UntimedControl;
    const row = { ...kerb().restrictions[0]!, code: label.toUpperCase(), limitMinutes: 1440, spaceType: control, startTime: '18:00', endTime: '22:00' } as TimedList['restrictions'][number];
    const scan = (list: TimedList, m: number, hour: number) => {
      const at = new Date(2026, 11, 28, hour).getTime();
      const d = evaluate({ at, plate: 'ABC123', list, hotLists: [], allowLists: [], observations: [], position: { fix: { ...(fixAt(m) as object), timestamp: at } as never } }).decision;
      return d.kind === 'timed_new' ? d.instance.restriction.code : d.kind;
    };
    for (const list of [kerb({ restrictions: [], untimedControls: [zone, paid] }), kerb({ restrictions: [row], untimedControls: [zone] })]) {
      expect([scan(list, 30, 20), scan(list, 30, 10)]).toEqual([scan(list, 100, 20), 'LZ15']);
      expect(scan(list, 30, 20)).toMatch(/^P (Ticket|Meter)$/i);
      const at = new Date(2026, 11, 28, 20).getTime();
      const view = kerbView(list, at, { fix: null, answers: { [sectionKey(zone.section)!]: true } });
      expect(view.list.payment!.payStay).toEqual([{ zone: '111222' }]);
    }
    // Marked as on the whole kerb, it still starts no timer in a zone that is in force.
    const whole = { ...paid, allDay: true, extent: 'whole' } as UntimedControl;
    for (const control of ['bus_zone', 'taxi_zone', 'works_zone'] as const) {
      const list = kerb({ restrictions: [], untimedControls: [{ ...siteBus(0, 60), control, label: control }, whole] });
      expect(scan(list, 30, 10)).toBe('section_zone');
      expect(scan(list, 100, 10)).toBe(label);
    }
    expect(scan(kerb({ restrictions: [], untimedControls: [zone, whole] }), 30, 10)).toBe('LZ15');
    // Paid parking on another part of the kerb is not this section's.
    const far = { ...paid, extent: 'part', section: siteBus(100, 140).section } as UntimedControl;
    expect(scan(kerb({ restrictions: [], untimedControls: [zone, far] }), 30, 20)).not.toMatch(/^P /);
  });

  it('the same period written twice is one', () => {
    expect(bare('x', 'NO STOPPING MON-FRI 0700-0900 (7AM-9AM)').row).toMatchObject({ days: 'MON-FRI', start: '07:00', end: '09:00' });
  });

  // Owner 28/12/2026: "P TICKET is un timed paid parking".
  it.each([['P TICKET', 'ticket', 'P Ticket'], ['P METER', 'metered', 'P Meter']])('%s is paid parking with no time limit, on the whole kerb', (sign, control, label) => {
    expect(bare('x', `PayStay 33889999 ${sign} / MON-FRI / 0800-1800`).row).toMatchObject({ control, sign: label, start: '08:00', end: '18:00', street: 'Sample Street' });
    for (const pins of [[20], [20, 90]]) {
      const { run } = plan([kerb({ restrictions: [] })], ...pins.map((at) => pin(at, 'METER ID ZZ1', `${WHERE} PayStay 33889999 ${sign} / MON-FRI / 0800-1800`)));
      const list = only(run());
      expect(list.untimedControls).toMatchObject([{ control, label, startTime: '08:00', endTime: '18:00', paidBy: { payStay: ['33889999'] } }]);
      expect(list.untimedControls![0]!.extent).toBeUndefined();
      expect(restrictionInForce(list, new Date(2026, 11, 28, 12).getTime())?.restriction).toMatchObject({ paymentOnly: true, paidBy: { payStay: ['33889999'] } });
    }
  });

  it('P TICKET already on the kerb as a whole-day row is not added a second time', () => {
    const row = { ...kerb().restrictions[0]!, code: 'P TICKET', limitMinutes: 1440, spaceType: 'ticket' as const, description: 'Except Permit Area 1' };
    const text = (hours: string) => pin(20, 'METER ID ZZ1', `${WHERE} PayStay 111222 P TICKET / MON-FRI / ${hours}`);
    const again = plan([kerb({ restrictions: [row] })], text('0800-1800')).run();
    for (const l of again.updated as TimedList[]) expect([l.restrictions, l.untimedControls ?? []]).toEqual([[row], []]);
    expect(again.created).toEqual([]);
    // Other hours are another sign.
    expect(only(plan([kerb({ restrictions: [row] })], text('1800-2000')).run()).untimedControls).toHaveLength(1);
  });

  it('the sign written first is the one imported beside a P TICKET sign', () => {
    expect(bare('x', '2P TICKET MON-FRI 0800-1800 P TICKET SAT 0800-1300').row).toMatchObject({ control: 'ticket', sign: '2P', days: 'MON-FRI', notes: expect.stringContaining('not imported: P TICKET SAT') });
    expect(bare('x', '2 P TICKET MON-FRI 0800-1800').row).toMatchObject({ sign: '2P' });
  });

  const weekday = { days: [1, 2, 3, 4, 5] as UntimedControl['days'], allDay: false, startTime: '08:00', endTime: '18:00' };
  const kinds: [string, Partial<UntimedControl>, string][] = [
    ['bus zones', {}, 'section_zone'], ['No Parking 10', { control: 'no_parking', label: 'No Parking', signMinutes: 10 }, 'timed_new'],
    ['LZ15', { control: 'loading_zone', label: 'LZ15', signMinutes: 15 }, 'timed_new'], ['1P', { control: 'time_limit', label: 'Time limit', signMinutes: 60 }, 'timed_new'],
  ];
  it.each(kinds)('two sections of %s survive importing their own release again and again', (_, sign, inside) => {
    const two = [siteBus(0, 60), siteBus(80, 140)].map((c) => ({ ...c, ...weekday, ...sign }));
    const original = kerb({ untimedControls: two });
    const release = JSON.stringify(listsToRelease([original], { municipality: 'City of Example', timezone: 'Australia/Melbourne' }));
    let list = original;
    for (let i = 0; i < 3; i++) {
      const r = parseImportFile(release, 'release.json');
      expect(r.issues).toEqual([]);
      list = only(planImport(r.drafts, [list], { updateExisting: true }));
      expect(list.untimedControls).toEqual(two);
    }
    expect([30, 110].map((m) => decide(list, m).kind)).toEqual([inside, inside]);
    expect(limitAt(list, 170)).toEqual(['2P', 120]);
  });

  it('rows that do not tell the kerb\'s sections apart leave them as they are', () => {
    const bus = (from: number, to: number) => ({ ...siteBus(from, to), ...weekday });
    const { extent: _e, section: _s, ...row } = bus(0, 60);
    const two = [bus(0, 60), bus(80, 140)];
    expect(keepSignExtent([row, row], two)).toEqual(two);
    expect(keepSignExtent([row], two)).toEqual(two);
    // One more in the file than on the kerb: it is added, with no ends.
    expect(keepSignExtent([row, row, row], two)).toHaveLength(3);
    // One was surveyed again after the release: the other is found by its ends.
    const words = (m: number, n: number) => `part of the kerb only: ${LAT.toFixed(6)}, ${(LNG + m * M).toFixed(6)} to ${LAT.toFixed(6)}, ${(LNG + n * M).toFixed(6)}`;
    const moved = [bus(5, 60), bus(80, 140)];
    expect(keepSignExtent([{ ...row, description: words(0, 60) }, { ...row, description: words(80, 140) }], moved)).toEqual(moved);
  });

  it('a distance accepted for one kerb is not accepted for another', () => {
    const at = (id: string, suburb: string, from: number) => { const k = kerb({ id }); return { ...k, segment: { ...k.segment, suburb, points: [{ lat: LAT, lng: LNG + from * M }, { lat: LAT, lng: LNG + (from + 200) * M }] } } as TimedList; };
    const bare = WHERE.replace('SEGMENT ID 999001 ', '');
    const { run } = plan([at('k1', 'Alpha', 0), at('k2', 'Beta', 1200)], pin(800, 'BUS ZONE', bare), pin(860, 'BUS ZONE', bare));
    const card = (re: RegExp) => run().sections.find((s) => re.test(s.road ?? ''))!.id;
    const [alpha, beta] = [card(/Alpha/), card(/Beta/)];
    const far = run(new Set([alpha])).sections.find((s) => s.farM)!;
    expect(far).toMatchObject({ farM: 660, held: true });
    expect(only(run(new Set([alpha, far.id]))).id).toBe('k1');
    const other = run(new Set([beta, far.id]));
    expect(other.updated).toEqual([]);
    expect(other.sections.find((s) => s.farM)).toMatchObject({ farM: 400, held: true });
  });
});

describe('ends placed in the console', () => {
  const save = (base: TimedList, edit: (d: ReturnType<typeof draftFromList>) => void, officer: string, now: number) => {
    const d = draftFromList(base);
    edit(d);
    return buildKerbList(readKerbDraft(JSON.parse(JSON.stringify(d))), { base, id: base.id, now, from: 'test', officer });
  };
  const legacy: UntimedControl = { control: 'bus_zone', label: 'Bus zone', days: [1], allDay: true, startTime: '00:00', endTime: '24:00', description: '' };
  const end = (m: number) => ({ lat: LAT, lng: LNG + m * M, source: 'map' as const });

  it('are saved on a sign from before sections; an untouched one stays as it was', () => {
    const base = kerb({ untimedControls: [legacy] });
    expect(save(base, (d) => { d.signs![0]!.section = { a: end(0), b: end(60) }; }, '222', 200).untimedControls![0]).toMatchObject({ extent: 'part', section: { a: { officer: '222' }, b: { officer: '222' } } });
    expect(save(base, (d) => { d.suburb = 'Sampleton'; }, '222', 200).untimedControls![0]).toEqual(legacy);
    expect(save(base, (d) => { d.signs![0]!.description = 'By the park'; }, '222', 200).untimedControls![0]!.extent).toBeUndefined();
  });

  it('keep who placed them, in whatever order the database returns their fields', () => {
    // PostgreSQL jsonb returns shorter keys first: at, lat, lng, source, officer.
    const stored = (m: number) => ({ at: 100, lat: LAT, lng: LNG + m * M, source: 'map' as const, officer: '111' });
    const base = kerb({ untimedControls: [{ ...legacy, extent: 'part', section: { a: stored(0), b: stored(60) } }] });
    expect(save(base, (d) => { d.suburb = 'Sampleton'; }, '222', 200).untimedControls).toEqual(base.untimedControls);
    expect(save(base, (d) => { d.signs![0]!.section = { a: stored(0), b: end(70) }; }, '222', 200).untimedControls![0]!.section).toEqual({ a: stored(0), b: { ...end(70), at: 200, officer: '222' } });
  });
});
