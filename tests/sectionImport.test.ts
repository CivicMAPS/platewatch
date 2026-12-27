import { describe, expect, it } from 'vitest';
import { captureToRow, pinsToSection, type FieldCapture } from '../src/lib/fieldCapture';
import { parseImportFile, planImport } from '../src/lib/importer';
import { endsToPlace, kerbView, parsePoint, readSection } from '../src/lib/kerbSection';
import { buildKerbList, draftFromList, readKerbDraft } from '../src/lib/kerbForm';
import type { PermitZoneList, TimedList, UntimedControl } from '../src/lib/types';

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
    expect(captureToRow(capture('SAMPLE ST Demo St to Example St MELBOURNE 3205 P TICKET / MON-FRI / 0800-1800')).row).toMatchObject({ restrictions_status: 'pending_field_capture', suburb: 'Melbourne' });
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
