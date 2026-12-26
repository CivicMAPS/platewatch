/** Owner 24/12/2026: the segment the handset is on is applied to Scan, and the officer can change it. */
import { beforeEach, describe, expect, it } from 'vitest';
import { getScanPick, pickEnded, scanTarget, setScanPick, type ScanPick } from '../src/lib/scanTarget';
import { centrePoints, geocodeKey, kerbPoints, placedByName, roadReference, type GeocodeEntry, type LatLng } from '../src/lib/segmentPosition';
import type { HotList, StreetSide, TimedList } from '../src/lib/types';

const M = 1 / 111_320;
const NOW = 1_000_000;
type Placed = TimedList & { line: LatLng[] };
const kerb = (id: string, street: string, side: StreetSide, a: [number, number], b: [number, number], from = 'First St', to = 'Second St', extra: Partial<TimedList> = {}): Placed => ({
  id, type: 'timed', name: id, notes: '', createdAt: 0, updatedAt: 0, allowListIds: [], payment: { easyPark: [], payStay: [] },
  segment: { street, fromStreet: from, toStreet: to, side, suburb: '' }, noTimedRestrictions: true, restrictions: [], ...extra,
  line: [{ lat: a[1] * M, lng: a[0] * M }, { lat: b[1] * M, lng: b[0] * M }],
}) as unknown as Placed;

// Metres, x east and y north. Main St runs east from First St (x = 0); First St runs north.
const north = kerb('main-n', 'Main St', 'north', [0, 0], [200, 0]);
const south = kerb('main-s', 'Main St', 'south', [0, 0], [200, 0]);
const both = kerb('main-b', 'Main St', 'both', [0, 0], [200, 0]);
const east = kerb('main-east', 'Main St', 'both', [200, 0], [400, 0], 'Second St', 'Third St');
const first = kerb('first', 'First St', 'both', [0, 0], [0, 200], 'Main St', 'North Rd');
const hot = { id: 'hot', type: 'hot', name: 'Hot', notes: '', createdAt: 0, updatedAt: 0, entries: [] } as unknown as HotList;
const empty = { noTimedRestrictions: undefined };

const target = (lists: (Placed | HotList)[], x: number, y: number, pick: ScanPick | null = null, accuracy = 4, at = NOW) => scanTarget({
  lists, pick, now: NOW, accuracyLimit: 25,
  points: (l) => (l as Placed).line, centre: (l) => (l as Placed).line,
  fix: { latitude: y * M, longitude: x * M, accuracy, timestamp: at, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
});

describe('the segment the handset is on', () => {
  it('applies the list on the side GPS puts the handset on', () => {
    expect(target([north, south], 100, 8)).toMatchObject({ kind: 'ready', by: 'gps', list: { id: 'main-n' } });
    expect(target([north, south], 100, -8)).toMatchObject({ kind: 'ready', by: 'gps', list: { id: 'main-s' } });
  });

  it('asks when the side is not clear, even with one side listed', () => {
    expect(target([north, south], 100, 1)).toMatchObject({ kind: 'choose', lists: [{ id: 'main-n' }, { id: 'main-s' }] });
    expect(target([north], 100, 1)).toMatchObject({ kind: 'choose', lists: [{ id: 'main-n' }] });
  });

  it('asks when only the other side is listed', () => {
    expect(target([south], 100, 8)).toMatchObject({ kind: 'choose', lists: [{ id: 'main-s' }] });
  });

  it('applies a both-sides list with no side needed', () => {
    expect(target([both], 100, 1)).toMatchObject({ kind: 'ready', list: { id: 'main-b' } });
  });

  it('asks when more than one list covers the side', () => {
    const r = target([north, south, both], 100, 8);
    expect(r.kind === 'choose' && r.lists.map((l) => l.id).sort()).toEqual(['main-b', 'main-n']);
  });

  it('asks near a corner, where another segment is as close', () => {
    const r = target([both, first], 3, 4);
    expect(r.kind === 'choose' && r.lists.map((l) => l.id).sort()).toEqual(['first', 'main-b']);
  });

  it('is not applied from further than 30 m plus the fix accuracy', () => {
    expect(target([both], 100, 33)).toMatchObject({ kind: 'ready' });
    expect(target([both], 100, 36)).toMatchObject({ kind: 'no_segment' });
    expect(target([], 100, 0)).toMatchObject({ kind: 'no_segment' });
  });

  it('is withdrawn when the fix goes stale or is not precise', () => {
    expect(target([both], 100, 1, null, 4, NOW - 15_001)).toMatchObject({ kind: 'no_gps' });
    expect(target([both], 100, 1, null, 80)).toMatchObject({ kind: 'no_gps' });
  });

  it('gives a segment whose restrictions are not entered as blocked, unless a real list covers it', () => {
    const blank = kerb('blank', 'Main St', 'both', [0, 0], [200, 0], 'First St', 'Second St', empty);
    expect(target([blank], 100, 8)).toMatchObject({ kind: 'blocked', list: { id: 'blank' } });
    expect(target([blank, north, south], 100, 8)).toMatchObject({ kind: 'ready', list: { id: 'main-n' } });
  });

  it('keeps an unentered side when only the other side has a real list', () => {
    const blankSouth = kerb('blank-s', 'Main St', 'south', [0, 0], [200, 0], 'First St', 'Second St', empty);
    expect(target([north, blankSouth], 100, -8)).toMatchObject({ kind: 'blocked', list: { id: 'blank-s' } });
  });
});

describe('the officer’s own choice', () => {
  beforeEach(() => setScanPick(null));

  it('stands wherever the handset goes, with or without GPS, for any list type and for no list', () => {
    const pick: ScanPick = { kind: 'list', id: 'main-s' };
    expect(target([north, south, east], 300, 1, pick)).toMatchObject({ kind: 'ready', by: 'officer', list: { id: 'main-s' } });
    expect(target([north, south], 100, 8, pick, 4, 0)).toMatchObject({ kind: 'ready', by: 'officer' });
    expect(target([north, hot], 100, 8, { kind: 'list', id: 'hot' })).toMatchObject({ kind: 'ready', by: 'officer', list: { id: 'hot' } });
    expect(target([north], 100, 8, { kind: 'none' })).toEqual({ kind: 'no_list' });
  });

  it('a side tapped on the card holds on that segment and ends on the next one', () => {
    const pick: ScanPick = { kind: 'here', id: 'main-s' };
    const on = target([north, south, east], 100, 1, pick);
    expect(on).toMatchObject({ kind: 'ready', by: 'officer', list: { id: 'main-s' } });
    expect(pickEnded(on, pick)).toBe(false);
    const next = target([north, south, east], 300, 1, pick);
    expect(next).toMatchObject({ kind: 'ready', by: 'gps', list: { id: 'main-east' } });
    expect(pickEnded(next, pick)).toBe(true);
    // A short loss of GPS does not lose the answer, but nothing is applied meanwhile.
    const lost = target([north, south, east], 100, 1, pick, 4, 0);
    expect(lost).toMatchObject({ kind: 'no_gps' });
    expect(pickEnded(lost, pick)).toBe(false);
  });

  it('falls back to GPS when the chosen list is gone', () => {
    const pick: ScanPick = { kind: 'list', id: 'deleted' };
    const r = target([north, south], 100, 8, pick);
    expect(r).toMatchObject({ kind: 'ready', by: 'gps', list: { id: 'main-n' } });
    expect(pickEnded(r, pick)).toBe(true);
    const noGps = target([north], 100, 8, pick, 4, 0);
    expect(pickEnded(noGps, pick)).toBe(true);
  });

  it('is kept between visits to the overview', () => {
    setScanPick({ kind: 'none' });
    expect(getScanPick()).toEqual({ kind: 'none' });
  });
});

describe('another block with the same street names (PR 158 review)', () => {
  const at = (id: string, side: StreetSide, y: number, suburb: string, roadSegmentId?: string) => {
    const l = kerb(id, 'Main St', side, [0, y], [200, y]);
    return { ...l, ...(roadSegmentId ? { roadSegmentId } : {}), segment: { ...l.segment, suburb } } as Placed;
  };
  const nearSouth = at('near-s', 'south', 0, 'Alpha', '1');
  const farNorth = at('far-n', 'north', 2200, 'Beta', '2');

  it('is never applied: with only the other side listed here, the officer is asked', () => {
    expect(target([nearSouth, farNorth], 100, 8)).toMatchObject({ kind: 'choose', lists: [{ id: 'near-s' }] });
    const bare = target([at('near-s', 'south', 0, ''), at('far-n', 'north', 2200, '')], 100, 8);
    expect(bare).toMatchObject({ kind: 'choose', lists: [{ id: 'near-s' }] });
    expect(bare.kind === 'choose' && bare.lists).toHaveLength(1);
  });

  it('does not keep a side tapped there, nor hide a segment still to enter here', () => {
    const pick: ScanPick = { kind: 'here', id: 'far-n' };
    const r = target([nearSouth, farNorth], 100, 8, pick);
    expect(r.kind).toBe('choose');
    expect(pickEnded(r, pick)).toBe(true);
    const blank = { ...at('blank', 'both', 0, 'Alpha', '1'), noTimedRestrictions: undefined } as Placed;
    expect(target([blank, farNorth], 100, 8)).toMatchObject({ kind: 'blocked', list: { id: 'blank' } });
  });

  it('with no position of its own is told apart by suburb or road segment', () => {
    expect(target([nearSouth, { ...farNorth, line: [] }], 100, 8)).toMatchObject({ kind: 'choose', lists: [{ id: 'near-s' }] });
    expect(target([nearSouth, { ...at('n', 'north', 0, 'Alpha'), line: [] }], 100, 8)).toMatchObject({ kind: 'ready', list: { id: 'n' } });
  });

  it('is not applied from bays further along the block than the handset can be', () => {
    const bays = kerb('bays-n', 'Main St', 'north', [180, 5], [200, 5]);
    expect(target([south, bays], 60, 8)).toMatchObject({ kind: 'choose', lists: [{ id: 'main-s' }] });
  });
});

describe('a position guessed from the street names (PR 158 follow-up)', () => {
  // The council road reference knows one Main St between First Rd and Second Rd: Alpha's.
  const ref = roadReference([['1', 'Main St', 'First Rd', 'Second Rd', 0, 0, 0, 200 * M]]);
  const list = (id: string, side: StreetSide, suburb: string, extra: object = {}) => {
    const l = kerb(id, 'Main St', side, [0, 0], [200, 0], 'First Rd', 'Second Rd', extra as Partial<TimedList>);
    return { ...l, segment: { ...l.segment, suburb } } as Placed;
  };
  const go = (lists: Placed[]) => scanTarget({
    lists, pick: null, now: NOW, accuracyLimit: 25,
    points: (l) => kerbPoints(l, ref, new Map()), centre: (l) => centrePoints(l, ref, new Map()), guessed: (l) => placedByName(l, ref),
    fix: { latitude: 8 * M, longitude: 100 * M, accuracy: 4, timestamp: NOW, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
  });
  const ids = (r: ReturnType<typeof go>) => (r.kind === 'choose' ? r.lists.map((l) => l.id).sort() : r.kind);
  const alpha = list('alpha-s', 'south', 'Alpha', { roadSegmentId: '1' });

  it('never puts another suburb’s list here, whichever is stored first', () => {
    const beta = list('beta-n', 'north', 'Beta');
    expect(ids(go([alpha, beta]))).toEqual(['alpha-s']);
    expect(ids(go([beta, alpha]))).toEqual(['alpha-s']);
    expect(ids(go([list('beta-n', 'north', 'Beta', { roadSegmentId: '9' }), alpha]))).toEqual(['alpha-s']);
  });
  it('still applies a list of the same suburb, or with none given', () => {
    expect(go([alpha, list('n', 'north', 'Alpha')])).toMatchObject({ kind: 'ready', list: { id: 'n' } });
    expect(go([alpha, list('n', 'north', '')])).toMatchObject({ kind: 'ready', list: { id: 'n' } });
  });
  // Its own line, no road ID and no suburb: nothing to tell it from either suburb (PR 159 review).
  const bare = (() => { const l = list('bare-s', 'south', ''); return { ...l, segment: { ...l.segment, points: [{ lat: 2 * M, lng: 0 }, { lat: 2 * M, lng: 200 * M }] } } as Placed; })();
  it('is not brought back by a third list with no suburb, placed or not', () => {
    const beta = list('beta-n', 'north', 'Beta');
    expect(ids(go([alpha, beta, bare]))).toEqual(['alpha-s', 'bare-s']);
    expect(ids(go([bare, beta, alpha]))).toEqual(['alpha-s', 'bare-s']);
    expect(ids(go([alpha, list('beta-n', 'north', 'Beta', { roadSegmentId: '9' }), bare]))).toEqual(['alpha-s', 'bare-s']);
    expect(ids(go([list('a', 'south', 'Alpha'), beta, bare]))).toEqual(['a', 'bare-s', 'beta-n']);
  });
  it('is not taken from the names when the list’s own road ID is another road', () => {
    expect(go([list('n', 'north', '', { roadSegmentId: '2' })]).kind).toBe('no_segment');
    expect(go([list('n', 'north', '')])).toMatchObject({ kind: 'ready', list: { id: 'n' } });
  });
  it('keeps a contradictory asset off a block placed by name', () => {
    const south = list('s', 'south', '');
    for (const asset of [{ roadSegmentId: '2' }, { externalId: 'com-2:north:all' }]) {
      const north = list('n', 'north', '', asset);
      expect(ids(go([south, north]))).toEqual(['s']);
      expect(go([north]).kind).toBe('no_segment');
    }
    expect(go([list('n', 'north', '', { externalId: 'com-main:north:all' })]).kind).toBe('ready');
  });
  it('is not joined by a list of another road that a cached geocode of the same names put there', () => {
    const cached = (l: Placed, x = 0): Map<string, GeocodeEntry> => new Map([[geocodeKey(l.segment), { at: NOW, points: [{ lat: 2 * M, lng: x * M }, { lat: 2 * M, lng: (x + 200) * M }] }]]);
    const warm = (lists: Placed[], codes: Map<string, GeocodeEntry>) => scanTarget({
      lists, pick: null, now: NOW, accuracyLimit: 25,
      points: (l) => kerbPoints(l, ref, codes), centre: (l) => centrePoints(l, ref, codes), guessed: (l) => placedByName(l, ref),
      fix: { latitude: 8 * M, longitude: 100 * M, accuracy: 4, timestamp: NOW, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
    });
    const south = list('s', 'south', '');
    const north = list('n', 'north', '', { roadSegmentId: '2' });
    for (const lists of [[south, north], [north, south]]) expect(ids(warm(lists, cached(north)))).toEqual(['s']);
    expect(warm([north], cached(north)).kind).toBe('no_segment');
    // A geocode somewhere else (another suburb's street of those names) still places it there.
    expect(centrePoints(north, ref, cached(north, 5000))).toHaveLength(2);
    // So does one for a list with no road ID, or for names the reference does not have.
    const other = { ...north, segment: { ...north.segment, street: 'Other St' } } as Placed;
    expect(centrePoints(other, ref, cached(other))).toHaveLength(2);
  });
  it('asks when both suburbs are guesses', () => {
    expect(ids(go([list('a', 'south', 'Alpha'), list('b', 'north', 'Beta')]))).toEqual(['a', 'b']);
  });
});

describe('a part of the side still to enter (PR 158 follow-up)', () => {
  const part = (id: string, from: number, to: number, x: number, extra: object = {}) => {
    const l = kerb(id, 'Main St', 'north', [x, 5], [x, 5], 'First St', 'Second St', { roadSegmentId: '1', ...extra } as Partial<TimedList>);
    return { ...l, line: [l.line[0]!], segment: { ...l.segment, ...(from ? { subFrom: `Bay ${from}`, subTo: `Bay ${to}` } : {}) } } as Placed;
  };
  const kindIds = (r: ReturnType<typeof target>) => (r.kind === 'choose' ? r.lists.map((l) => l.id).sort() : r.kind);

  it('is not hidden by the entered part beside it', () => {
    expect(kindIds(target([part('blank', 1, 10, 100, empty), part('next', 11, 20, 121), south], 100, 8))).toEqual(['blank', 'next']);
  });
  it('is told apart by its bays when no part is named', () => {
    const bays = (n: number, x: number) => ({ bayPoints: [{ bay: n, lat: 5 * M, lng: x * M }] });
    expect(kindIds(target([part('blank', 0, 0, 100, { ...empty, ...bays(3, 100) }), part('next', 0, 0, 121, bays(14, 121)), south], 100, 8))).toEqual(['blank', 'next']);
  });
  it('is told apart by parking area or bay sign when the bay numbers are the same', () => {
    const bay = (x: number, area?: string, sign?: string) => ({ bayPoints: [{ bay: 10, lat: 5 * M, lng: x * M, ...(sign ? { sign } : {}) }], payment: { easyPark: [], payStay: [], ...(area ? { parkingArea: area } : {}) } });
    const go = (a: object, b: object) => kindIds(target([part('blank', 0, 0, 100, { ...empty, ...a }), part('next', 0, 0, 121, b), south], 100, 8));
    const ep = (x: number, ...easyPark: string[]) => ({ ...bay(x), payment: { easyPark, payStay: [] } });
    expect(go(ep(100, '1001'), ep(121, '2002'))).toEqual(['blank', 'next']);
    expect(go(ep(100, '1001'), ep(121, '1001'))).toBe('ready');
    expect(go(bay(100, '1001'), bay(121, '2002'))).toEqual(['blank', 'next']);
    expect(go(bay(100, undefined, 'A10'), bay(121, undefined, 'B10'))).toEqual(['blank', 'next']);
    expect(go(bay(100, '1001'), bay(121, '1001'))).toBe('ready');
  });
  it('is told apart when one list gives the bay sign and the other only its area', () => {
    const bay = (x: number, pay: object, sign?: string) => ({ bayPoints: [{ bay: 10, lat: 5 * M, lng: x * M, ...(sign ? { sign } : {}) }], payment: { easyPark: [], payStay: [], ...pay } });
    const both = (a: object, b: object) => {
      const lists = [part('blank', 0, 0, 100, { ...empty, ...a }), part('next', 0, 0, 121, b), south];
      const [one, two] = [kindIds(target(lists, 100, 8)), kindIds(target([...lists].reverse(), 100, 8))];
      expect(two).toEqual(one);
      return one;
    };
    const ep = (...easyPark: string[]) => ({ easyPark });
    expect(both(bay(100, {}, '100110'), bay(121, ep('2002')))).toEqual(['blank', 'next']);
    expect(both(bay(100, ep('1001')), bay(121, {}, '200210'))).toEqual(['blank', 'next']);
    expect(both(bay(100, {}, '100110'), bay(121, { parkingArea: '2002' }))).toEqual(['blank', 'next']);
    // The blank list's own sign is of an area the other list does not have, though they share one.
    expect(both(bay(100, ep('1001', '2002'), '100110'), bay(121, ep('2002')))).toEqual(['blank', 'next']);
    // A council parking area and an EasyPark number are different schemes: one never contradicts the other.
    expect(both(bay(100, { parkingArea: '637' }), bay(121, ep('3051')))).toBe('ready');
    expect(both(bay(100, { parkingArea: '637' }, '63710'), bay(121, ep('3051')))).toBe('ready');
    expect(both(bay(100, { parkingArea: '637' }), bay(121, { parkingArea: '637', ...ep('3051') }))).toBe('ready');
    expect(both(bay(100, { parkingArea: '637', ...ep('3051') }), bay(121, ep('3052')))).toEqual(['blank', 'next']);
    // Without bays listed, its areas still say.
    expect(both(bay(100, {}, '100110'), { payment: { payStay: [], ...ep('2002') } })).toEqual(['blank', 'next']);
    // The same bay in either form, with or without a leading zero, or numbered the council's own way.
    expect(both(bay(100, {}, '100110'), bay(121, ep('1001')))).toBe('ready');
    expect(both(bay(100, ep('1001')), bay(121, {}, '1001010'))).toBe('ready');
    expect(both(bay(100, ep('1001'), 'A10'), bay(121, ep('1001')))).toBe('ready');
    expect(both(bay(100, {}, '100110'), bay(121, {}))).toBe('ready');
  });
  it('is not hidden by a permit zone on one part, known only by its extent ID', () => {
    const zone = (ext: string) => ({ ...part('zone', 0, 0, 100), type: 'permit_zone', councilCode: 'com', rpa: '7', externalId: ext }) as unknown as Placed;
    const blank = part('blank', 0, 0, 100, { ...empty, externalId: 'com-1:north:all' });
    expect(kindIds(target([blank, zone('com-1:north:part2'), south], 100, 8))).toEqual(['blank', 'zone']);
    expect(target([blank, zone('com-1:north:all'), south], 100, 8)).toMatchObject({ kind: 'ready', list: { id: 'zone' } });
  });
  it('gives way to an entered list for the same part, named in either order', () => {
    expect(target([part('blank', 1, 10, 100, empty), part('real', 10, 1, 100), south], 100, 8)).toMatchObject({ kind: 'ready', list: { id: 'real' } });
  });
});
