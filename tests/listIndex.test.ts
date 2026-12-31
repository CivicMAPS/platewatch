import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SEARCH_CATEGORIES,
  categoryKinds, categoryOptions, listHasOption, streetsTyped, pickedRows, councilInUse, councilProvider, groupByZone, hasLoadingZone, isAllTimesPermitZone, isMeterQuery, patrolZones, searchHome, searchTimedLists,
  zoneKey, zoneLabel, NO_ZONE, type SearchCategory,
} from '../src/lib/listIndex';
import { addRecentSearch, clearRecentSearches, recentSearches } from '../src/lib/recentSearches';
import { markListUsed, recentListIds, recentLists } from '../src/lib/recentLists';
import type { PermitZoneList, TimedList } from '../src/lib/types';
import { timed } from './fixtures';

const seg = (
  id: string,
  street: string,
  fromStreet: string,
  toStreet: string,
  extra: Partial<TimedList> = {},
): TimedList => ({
  ...timed(),
  id,
  name: id,
  segment: { street, fromStreet, toStreet, side: 'north', suburb: 'South Melbourne' },
  ...extra,
});

const lists = [
  seg('york', 'York Street', 'Northumberland Street', 'Cecil Street', { patrolZone: '1', rpa: '12', payment: { easyPark: ['3051'], payStay: [{ zone: '00042', meter: '4521' }] } }),
  seg('coventry', 'Coventry Street', 'Clarendon Street', 'Cecil Street', { patrolZone: '1', rpa: '7' }),
  seg('york-west', 'York Street', 'Clarendon Street', 'Northumberland Street', { patrolZone: '1' }),
  seg('fitzroy', 'Fitzroy Street', 'Grey Street', 'Park Street', { patrolZone: '10', payment: { easyPark: [], payStay: [{ zone: '00099', meter: '7788' }] } }),
  seg('chapel', 'Chapel Street', 'Dandenong Road', 'Inkerman Street', { patrolZone: '2' }),
  seg('loose', 'Bay Street', 'Graham Street', 'Ross Street'),
  // City of Melbourne: zone number with an operational name, one parking area number per segment.
  seg('lonsdale', 'Lonsdale Street', 'William Street', 'Queen Street', { patrolZone: '14', patrolZoneName: 'Flagstaff', payment: { parkingArea: '637', easyPark: [], payStay: [] } }),
  seg('latrobe', 'La Trobe Street', 'King Street', 'William Street', { patrolZone: '14', patrolZoneName: 'Flagstaff', payment: { parkingArea: '63', easyPark: [], payStay: [] } }),
  // City of Port Phillip: PayStay numbers are 3388 + assigned segment number + four digits for the side.
  seg('market', 'Coventry Street', 'Cecil Street', 'Market Street', { patrolZone: '9', patrolZoneName: 'South Melbourne Market', payment: { easyPark: [], payStay: [{ zone: '338851200001', meter: '' }, { zone: '338851200002', meter: '' }] } }),
];

const ids = (q: string) => searchTimedLists(lists, q).map((r) => r.list.id);

describe('searchTimedLists', () => {
  it('returns every list for an empty query', () => {
    expect(ids('  ')).toHaveLength(lists.length);
  });
  it('finds a segment by meter ID, EasyPark area or PayStay zone and says which field matched', () => {
    // Field test 2026-12-07 item 5: a bare number is not a meter ID (meters are 4 characters with a
    // P), so the meter field is searched when the query names it or METER is ticked.
    const [hit] = searchTimedLists(lists, 'meter 4521');
    expect(hit?.list.id).toBe('york');
    expect(hit?.matches[0]).toEqual({ label: 'Meter ID', value: '4521' });
    expect(ids('3051')).toEqual(['york']);
    expect(ids('00099')).toEqual(['fitzroy']);
  });
  it('uses field words in the query to narrow the field (rpa 12 is not patrol zone 12)', () => {
    expect(ids('rpa 12')).toEqual(['york']);
    expect(ids('rpa 7')).toEqual(['coventry']);
    expect(ids('zone 10')).toEqual(['fitzroy']);
    expect(ids('meter 7788')).toEqual(['fitzroy']);
  });
  it('matches road segment names by prefix, across words, and with one typo', () => {
    expect(ids('chap')).toEqual(['chapel']);
    expect(ids('fitzroi')).toEqual(['fitzroy']);
    expect(ids('york cecil')).toEqual(['york']);
    expect(ids('clarendon')).toEqual(expect.arrayContaining(['coventry', 'york-west']));
  });
  it('ranks an exact field match above a partial one', () => {
    expect(ids('york')[0]).toMatch(/^york/);
    expect(searchTimedLists(lists, '1')[0]?.matches[0]?.label).toBe('Patrol zone');
  });
  it('finds a patrol zone by its operational name', () => {
    expect(ids('flagstaff')).toEqual(expect.arrayContaining(['lonsdale', 'latrobe']));
    expect(ids('flagstaff')).toHaveLength(2);
    expect(ids('south melbourne market')).toEqual(['market']);
  });
  it('finds a segment by parking area number', () => {
    expect(ids('area 637')).toEqual(['lonsdale']);
  });
  it('finds the segment from a bay sign number: parking area + bay (63758 → area 637, bay 58)', () => {
    const [best, next] = searchTimedLists(lists, '63758');
    expect(best?.list.id).toBe('lonsdale');
    expect(best?.matches[0]).toEqual({ label: 'Bay sign', value: '63758 = area 637 · bay 58' });
    // A shorter area that also prefixes the sign ranks below the longer one.
    expect(next?.list.id).toBe('latrobe');
    expect(ids('bay 63758')[0]).toBe('lonsdale');
  });
  it('finds a Port Phillip PayStay zone by its assigned segment number or the full number', () => {
    expect(ids('5120')).toEqual(['market']);
    expect(ids('338851200002')).toEqual(['market']);
    expect(searchTimedLists(lists, '338851200002')[0]?.matches[0]).toEqual({ label: 'PayStay zone', value: '338851200002' });
  });
  it('treats field words that are part of an address as ordinary words (Bay Street + suburb)', () => {
    expect(ids('bay street south melbourne')[0]).toBe('loose');
    expect(ids('york street cecil')[0]).toBe('york');
    // A leading field word still narrows the search.
    expect(ids('rpa 12')).toEqual(['york']);
  });
  it('finds a segment by its council road segment ID', () => {
    const withId = [...lists, seg('lb-south', 'Little Bourke Street', 'Swanston Street', 'Elizabeth Street', { roadSegmentId: '20055' })];
    expect(searchTimedLists(withId, '20055').map((r) => r.list.id)).toEqual(['lb-south']);
    expect(searchTimedLists(withId, '20055')[0]?.matches[0]?.label).toBe('Segment ID');
  });
  it('uses bay numbers to pick the sub-segment a bay sign belongs to', () => {
    const subs = [
      seg('bays-58-72', 'Little Bourke Street', 'Swanston Street', 'Elizabeth Street', { payment: { parkingArea: '645', easyPark: [], payStay: [] }, bays: [58, 59, 72] }),
      seg('bays-80-90', 'Little Bourke Street', 'Swanston Street', 'Elizabeth Street', { payment: { parkingArea: '645', easyPark: [], payStay: [] }, bays: [80, 90] }),
      seg('no-bays', 'Little Bourke Street', 'Swanston Street', 'Elizabeth Street', { payment: { parkingArea: '645', easyPark: [], payStay: [] } }),
    ];
    const ids = searchTimedLists(subs, '64558').map((r) => r.list.id);
    // Bay 58 is listed for the first; the second lists its bays without 58; the third does not list bays.
    expect(ids).toEqual(['bays-58-72', 'no-bays']);
  });
  it('finds a bay by its own plate number when it does not follow area + bay', () => {
    const odd = seg('odd-plates', 'Bay Street', 'Graham Street', 'Ross Street', { bays: [3], bayPoints: [{ bay: 3, lat: -37.84, lng: 144.94, sign: 'PM-0003' }] });
    expect(searchTimedLists([...lists, odd], 'PM-0003').map((r) => r.list.id)).toEqual(['odd-plates']);
  });
  it('matches sub-segment bounds such as an address', () => {
    const part = seg('part', 'Little Bourke Street', 'Swanston Street', 'Russell Street');
    part.segment = { ...part.segment, subFrom: 'Russell Street', subTo: '234 Little Bourke Street' };
    expect(searchTimedLists([...lists, part], '234').map((r) => r.list.id)).toEqual(['part']);
  });
  it('matches nothing for unrelated text', () => {
    expect(ids('qqqq')).toEqual([]);
  });
});

describe('groupByZone', () => {
  it('groups by patrol zone (natural order, no zone last), then by road segment name', () => {
    const groups = groupByZone(lists);
    expect(groups.map((g) => g.zone)).toEqual(['1', '2', '9', '10', '14', NO_ZONE]);
    expect(groups.find((g) => g.zone === '14')?.name).toBe('Flagstaff');
    const zone1 = groups[0]!;
    expect(zone1.streets.map((s) => s.street)).toEqual(['Coventry Street', 'York Street']);
    // Segments of one road are ordered by their first cross street.
    expect(zone1.streets[1]!.lists.map((l) => l.id)).toEqual(['york-west', 'york']);
  });
  it('lists the zones for the filter and labels them', () => {
    expect(patrolZones(lists)).toEqual(['1', '2', '9', '10', '14']);
    expect(zoneLabel('1')).toBe('Patrol zone 1');
    expect(zoneLabel('14', 'Flagstaff')).toBe('Patrol zone 14 · Flagstaff');
    // Owner 25/12/2026: a name that only repeats the number is not shown twice.
    for (const same of ['Patrol Zone 1', 'patrol zone 1', 'Zone 1', 'PEA 1', '1', ' Patrol  Zone 1 ']) expect(zoneLabel('1', same)).toBe('Patrol zone 1');
    expect(zoneLabel('1', 'Patrol Zone 10')).toBe('Patrol zone 1 · Patrol Zone 10');
    expect(zoneLabel('North', 'NORTH')).toBe('North');
    expect(zoneLabel('North')).toBe('North');
    expect(zoneLabel(NO_ZONE)).toBe('No patrol zone');
  });
});

describe('display ID', () => {
  it('finds a segment by what users see (com-20567)', () => {
    const l = seg('bourke', 'Bourke Street', 'Russell Street', 'Swanston Street', { displayId: 'com-20567', roadSegmentId: '20567' });
    expect(searchTimedLists([...lists, l], 'com-20567').map((r) => r.list.id)).toEqual(['bourke']);
  });
});

describe('imported permit zones in patrol zones (review 30/11/2026)', () => {
  it('a permit zone carries its kerb’s patrol zone for the zone filter', () => {
    const zone = { type: 'permit_zone' as const, patrolZone: '13', patrolZoneName: undefined };
    expect(zoneKey(zone)).toBe('13');
    expect(patrolZones([zone, { patrolZone: '9' }])).toEqual(['9', '13']);
    expect(zoneKey({})).toBe(NO_ZONE);
  });
});

describe('kerb kind filters (owner direction 30/11/2026)', () => {
  const pz = { type: 'permit_zone' as const, id: 'z', name: 'PZ', notes: '', createdAt: 0, updatedAt: 0, segment: timed().segment, councilCode: 'copp', rpa: '25' };
  it('PZ all times: permit zones without a schedule only', () => {
    expect(isAllTimesPermitZone(pz)).toBe(true);
    expect(isAllTimesPermitZone({ ...pz, schedule: [{ days: [1, 2, 3, 4, 5], allDay: false, startTime: '09:00', endTime: '18:00' }] })).toBe(false);
    expect(isAllTimesPermitZone(timed())).toBe(false);
  });
  it('loading zones: an LZ sign or a loading zone control on a timed kerb', () => {
    const lz = timed();
    lz.restrictions = [{ ...lz.restrictions[0]!, code: 'LZ30', limitMinutes: 30 }];
    expect(hasLoadingZone(lz)).toBe(true);
    expect(hasLoadingZone({ ...timed(), untimedControls: [{ control: 'loading_zone', label: 'Loading zone', days: [1], allDay: true, startTime: '00:00', endTime: '24:00', description: '' }] })).toBe(true);
    expect(hasLoadingZone(timed())).toBe(false);
    expect(hasLoadingZone(pz)).toBe(false);
  });
});

/* ───────────── Field test 2026-12-07 item 5: home search (owner) ───────────── */

const meter = (id: string) => ({ id, easyPark: [], payStay: [] });
const home = [
  seg('marl-n', 'Marlborough Street', 'Woodstock Street', 'Dead End', { displayId: 'copp-1', patrolZone: '3', payment: { easyPark: [], payStay: [{ zone: '338800110001' }], meters: [meter('BTP3')] } }),
  seg('marl-s', 'Marlborough Street', 'Dead End', 'Woodstock Street', { displayId: 'copp-2', patrolZone: '3', payment: { easyPark: [], payStay: [], meters: [meter('BTP4')] } }),
  seg('marl-e', 'Marlborough Street', 'Woodstock Street', 'Carlisle Street', { displayId: 'copp-3', patrolZone: '3' }),
  seg('wood', 'Woodstock Street', 'Marlborough Street', 'Inkerman Street', { displayId: 'copp-4', patrolZone: '3' }),
  seg('other-block', 'Pakington Street', 'Woodstock Street', 'Dead End', { displayId: 'copp-5', patrolZone: '4' }),
  seg('far', 'Grey Street', 'Acland Street', 'Fitzroy Street', { displayId: 'copp-6', patrolZone: '4', rpa: 'BTP3' }),
  seg('bt-street', 'Btp3 Lane', 'Acland Street', 'Fitzroy Street', { displayId: 'copp-7' }),
  seg('area', 'Queen Street', 'Lonsdale Street', 'La Trobe Street', { displayId: 'com-1', payment: { parkingArea: '637', easyPark: ['6370'], payStay: [{ zone: '4410' }] } }),
];
const kinds = (q: string, categories: SearchCategory[] = [], provider: 'easypark' | 'paystay' | null = null) =>
  searchHome(home, q, { categories: new Set(categories), provider }).map((r) => `${r.kind}:${r.list.id}`);

describe('home search (field test 2026-12-07 item 5)', () => {
  it('reads a query as a meter only in the meter format: 4 letters or digits with a P', () => {
    expect(isMeterQuery('BTP3')).toBe(true);
    expect(isMeterQuery('glp1')).toBe(true);
    expect(isMeterQuery('4521')).toBe(false);
    expect(isMeterQuery('BT33')).toBe(false);
    expect(isMeterQuery('BTP33')).toBe(false);
  });
  it('BTP3 with nothing ticked: the meter result before anything else matching the text', () => {
    const r = searchHome(home.filter((l) => l.id !== 'bt-street'), 'BTP3');
    expect(r[0]?.list.id).toBe('marl-n');
    expect(r[0]?.matches[0]).toEqual({ label: 'Meter ID', value: 'BTP3' });
  });
  it('an ambiguous meter-format query lists the street results first', () => {
    const r = kinds('BTP3').filter((k) => k.startsWith('match:'));
    expect(r.indexOf('match:bt-street')).toBeLessThan(r.indexOf('match:marl-n'));
  });
  it('Marl with nothing ticked: street results', () => {
    const r = searchHome(home, 'Marl').filter((h) => h.kind === 'match');
    // Marlborough Street, and Woodstock Street whose segment starts at Marlborough Street.
    expect(r.map((h) => h.list.id).sort()).toEqual(['marl-e', 'marl-n', 'marl-s', 'wood']);
    expect(r.every((h) => ['Road segment', 'Between', 'And'].includes(h.matches[0]!.label))).toBe(true);
  });
  it('a number is not a meter in a global search; ticking METER searches meter IDs', () => {
    expect(kinds('BTP4', ['street'])).toEqual([]);
    expect(kinds('BTP4', ['meter'])[0]).toBe('match:marl-s');
  });
  it('PEA and RPA are separate fields since 11/12/2026: PEA the patrol zone only, RPA the permit area only', () => {
    expect([...categoryKinds(new Set(['zone']), null)]).toEqual(['zone']);
    expect([...categoryKinds(new Set(['rpa']), null)]).toEqual(['rpa']);
    expect(kinds('Marl', ['zone'])).toEqual([]);
    expect(kinds('Marl', ['rpa'])).toEqual([]);
  });
  it('PA (parking area) follows the council in use: EasyPark areas and parking areas, or PayStay zones', () => {
    expect([...categoryKinds(new Set(['parking_area']), 'easypark')].sort()).toEqual(['easypark', 'parkingarea']);
    expect([...categoryKinds(new Set(['parking_area']), 'paystay')]).toEqual(['paystay']);
    expect(kinds('4410', ['parking_area'], 'easypark')).toEqual([]);
    expect(kinds('4410', ['parking_area'], 'paystay')[0]).toBe('match:area');
    expect(kinds('6370', ['parking_area'], 'easypark')[0]).toBe('match:area');
  });
  it('orders similar results: same street and cross streets (both sides), then the block ring, with the segment meters', () => {
    const r = searchHome(home, 'BTP3', { categories: new Set(['meter']) });
    expect(r.map((h) => `${h.kind}:${h.list.id}`)).toEqual([
      'match:marl-n',
      // The other side of the same segment (from and to swapped), with its meter.
      'similar:marl-s',
      // The block: another street between the same cross streets, and the cross street's segment
      // that meets this one. Not the next segment of the same street, nor other blocks.
      'similar:other-block',
      'similar:wood',
    ]);
    expect(r[1]?.matches).toEqual([{ label: 'Similar', value: 'same segment' }, { label: 'Meters', value: 'BTP4' }]);
  });
});

describe('recent searches (field test 2026-12-07 item 5)', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  });
  it('keeps the 5 most recent, newest first, without repeats, in device storage', () => {
    for (const q of ['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'C3']) addRecentSearch(q);
    expect(recentSearches()).toEqual(['C3', 'f6', 'e5', 'd4', 'b2']);
    // A restart reads them back from storage.
    expect(JSON.parse(store.get('platewatch.recentSearches.v1')!)).toEqual(['C3', 'f6', 'e5', 'd4', 'b2']);
  });
  it('Clear empties the list', () => {
    addRecentSearch('Marl');
    clearRecentSearches();
    expect(recentSearches()).toEqual([]);
  });
});

describe('Home tick boxes and recent lists (owner, 2026-12-07)', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  });
  it('the Filter menu tick boxes read St, PA, MID (PEA and RPA have their own pickers, 11/12/2026), each with a full name read aloud', () => {
    expect(SEARCH_CATEGORIES.map((c) => c.label)).toEqual(['St', 'PA', 'MID']);
    expect(SEARCH_CATEGORIES.map((c) => c.id)).toEqual(['street', 'parking_area', 'meter']);
    for (const c of SEARCH_CATEGORIES) expect(c.name.length).toBeGreaterThan(c.label.length);
  });
  it('keeps the lists last used on this phone, newest first, without repeats, across restarts', () => {
    for (const id of ['a', 'b', 'c', 'd', 'e', 'b']) markListUsed(id);
    expect(recentListIds().slice(0, 4)).toEqual(['b', 'e', 'd', 'c']);
    expect(JSON.parse(store.get('platewatch.recentLists.v1')!).slice(0, 4)).toEqual(['b', 'e', 'd', 'c']);
  });
  it('shows at most 4, skipping lists that are gone, and fills from older ones', () => {
    for (const id of ['a', 'b', 'c', 'd', 'e']) markListUsed(id);
    const lists = ['a', 'b', 'c', 'e'].map((id) => ({ id }));
    expect(recentLists(lists).map((l) => l.id)).toEqual(['e', 'c', 'b', 'a']);
    expect(recentLists([])).toEqual([]);
  });
  it('storage that fails leaves no recent lists, and no error', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } });
    expect(() => markListUsed('a')).not.toThrow();
    expect(recentListIds()).toEqual([]);
  });
});

describe('council in use (field test 2026-12-07 item 5)', () => {
  it('the settings choice wins over GPS and the loaded lists', () => {
    expect(councilInUse('com', home, 'copp')).toEqual({ code: 'com', source: 'settings' });
  });
  it('then GPS (owner 26/12/2026), whatever most lists are', () => {
    expect(councilInUse('', home, 'com')).toEqual({ code: 'com', source: 'gps' });
  });
  it('then the loaded lists\' council, when they settle it', () => {
    expect(councilInUse(undefined, home, '')).toEqual({ code: 'copp', source: 'list' });
    expect(councilInUse(undefined, home.filter((l) => ['area', 'marl-n'].includes(l.id)), '')).toBeNull();
  });
  it('the council chooses the parking area provider', () => {
    expect(councilProvider('copp', home)).toBe('paystay');
    expect(councilProvider('com', home)).toBe('easypark');
    expect(councilProvider('copp', [])).toBe('paystay');
  });
});

describe('category browser under the home search (owner, 09/12/2026)', () => {
  const zoned = [
    ...lists.filter((l) => ['york', 'coventry', 'york-west', 'fitzroy', 'chapel'].includes(l.id)),
    seg('zone9', 'Clarendon Street', 'York Street', 'Dorcas Street', { patrolZone: '9', patrolZoneName: 'South Melbourne Market', payment: { easyPark: ['637'], payStay: [], parkingArea: '637', meters: [{ id: 'BTP3', easyPark: [], payStay: [] }] } }),
    seg('zone90', 'Ferrars Street', 'York Street', 'Dorcas Street', { patrolZone: '90' }),
  ];
  const show = (cats: SearchCategory[], q = '', provider: 'easypark' | 'paystay' | null = null) =>
    categoryOptions(zoned, new Set(cats), q, provider).map((o) => `${o.label}:${o.value}${o.name ? `(${o.name})` : ''}×${o.count}`);

  it('PEA with nothing typed lists every patrol zone (with names and list counts) in natural order; RPA lists the RPAs', () => {
    expect(show(['zone'])).toEqual(['Patrol zone:1×3', 'Patrol zone:2×1', 'Patrol zone:9(South Melbourne Market)×1', 'Patrol zone:10×1', 'Patrol zone:90×1']);
    expect(show(['rpa'])).toEqual(['RPA:7×1', 'RPA:12×1']);
  });

  it('narrows as the officer types: values starting with it first, then containing it; zone names count', () => {
    expect(show(['zone'], '9')).toEqual(['Patrol zone:9(South Melbourne Market)×1', 'Patrol zone:90×1']);
    expect(show(['zone'], 'market')).toEqual(['Patrol zone:9(South Melbourne Market)×1']);
    expect(show(['zone'], 'zone 1')).toEqual(['Patrol zone:1×3', 'Patrol zone:10×1']);
    expect(show(['rpa'], 'rpa 1')).toEqual(['RPA:12×1']);
    expect(show(['street'], 'york')).toEqual(['Street:York Street×2']);
    expect(show(['street'], 'zzz')).toEqual([]);
  });

  it('PA follows the council provider; MID lists meter IDs', () => {
    expect(show(['parking_area'], '', 'easypark')).toEqual(['EasyPark area:637×1', 'EasyPark area:3051×1', 'Parking area:637×1']);
    expect(show(['parking_area'], '', 'paystay')).toEqual(['PayStay zone:00042×1', 'PayStay zone:00099×1']);
    expect(show(['meter'])).toEqual(['Meter ID:4521×1', 'Meter ID:7788×1', 'Meter ID:BTP3×1']);
  });

  it('a pick fills the search with its field word and matches its lists exactly (zone 9, not 90)', () => {
    const nine = categoryOptions(zoned, new Set(['zone']), '9').find((o) => o.value === '9')!;
    expect(nine.query).toBe('zone 9');
    expect(zoned.filter((l) => listHasOption(l, nine)).map((l) => l.id)).toEqual(['zone9']);
    const ids = searchHome(zoned, nine.query, { categories: new Set(['zone']) }).filter((r) => r.kind === 'match').map((r) => r.list.id);
    expect(ids).toContain('zone90');
    expect(ids.filter((id) => listHasOption(zoned.find((l) => l.id === id)!, nine))).toEqual(['zone9']);
  });

  it('offers matching streets while typing, for one tap (owner 31/12/2026)', () => {
    const names = (q: string) => streetsTyped(zoned, q).map((o) => `${o.value}×${o.count}`);
    expect(names('york')).toEqual(['York Street×2']);
    expect(names('york st')).toEqual(['York Street×2']);
    expect(names('y')).toEqual([]);
    expect(names('9')).toEqual([]);
    expect(names('zone 9')).toEqual([]);
    expect(names('ork')).toEqual([]);
    const york = streetsTyped(zoned, 'york')[0]!;
    const shown = pickedRows(searchHome(zoned, york.query), york);
    expect(shown.every((r) => r.list.segment.street === 'York Street')).toBe(true);
    expect(new Set(shown.map((r) => r.list.id)).size).toBe(york.count);
  });

  it('every row shown for a pick (match, similar or name) carries it: the shown count is the option count (PR 26 review)', () => {
    const all = categoryOptions(zoned, new Set(['zone', 'rpa', 'street', 'parking_area', 'meter']), '', 'easypark');
    expect(all.length).toBeGreaterThan(5);
    for (const o of all) {
      const rows = searchHome(zoned, o.query, { categories: new Set([o.category]), provider: 'easypark' });
      const shown = pickedRows(rows, o);
      expect(new Set(shown.map((r) => r.list.id)).size, `${o.label} ${o.value}`).toBe(o.count);
      expect(shown.every((r) => listHasOption(r.list, o))).toBe(true);
    }
    expect(pickedRows([{ list: zoned[0]! }], null)).toHaveLength(1);
  });

  it('lists permit-zone kerbs too, so the all-times PZ filter has values (PR 26 review)', () => {
    const pz: PermitZoneList = { type: 'permit_zone', id: 'pz', name: 'Test PZ', notes: '', createdAt: 0, updatedAt: 0, councilCode: 'copp', rpa: '25', patrolZone: '14',
      segment: { street: 'Test Street', fromStreet: 'A Street', toStreet: 'B Street', side: 'north', suburb: '' } };
    expect(categoryOptions([pz], new Set(['zone', 'rpa', 'street', 'parking_area', 'meter']), '').map((o) => `${o.label}:${o.value}`)).toEqual(['Street:Test Street', 'Patrol zone:14', 'RPA:25']);
    const zone = categoryOptions([pz], new Set(['zone']), '14')[0]!;
    expect(listHasOption(pz, zone)).toBe(true);
  });
});

