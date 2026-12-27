import { emptySign } from '../src/lib/kerbForm';
import { describe, expect, it } from 'vitest';
import {
  bayText, buildKerbList, directionProblem, draftFromList, draftFromReport, emptyKerbDraft, emptyRestriction, kerbKey, kerbName, kerbProblems, parseBayText, readKerbDraft, rowLimit,
  type KerbDraft,
} from '../src/lib/kerbForm';
import { allOtherTimes } from '../src/lib/restriction';
import type { TimedList, Weekday } from '../src/lib/types';
import { timed } from './fixtures';

const filled = (over: Partial<KerbDraft> = {}): KerbDraft => ({
  ...emptyKerbDraft(), street: 'Sample Street', fromStreet: 'Demo Rd', toStreet: 'Example Pde', side: 'north', suburb: 'Testville',
  restrictions: [{ ...emptyRestriction('r1'), code: '2P' }], ...over,
});

describe('kerb list form (decisions 3e, 3f)', () => {
  it('prefills from a report: segment fields, and the report location as the start position', () => {
    const d = draftFromReport({ street: ' Sample Street ', fromStreet: 'Demo Rd', toStreet: 'Example Pde', suburb: 'Testville', side: 'north', location: { lat: -37.8, lng: 144.9 } });
    expect(d).toMatchObject({ street: 'Sample Street', side: 'north', startAtReport: true, restrictions: [expect.objectContaining({ code: '' })] });
    expect(draftFromReport({ side: 'sideways', location: null })).toMatchObject({ side: 'both', startAtReport: false });
  });

  it('checks the form as the handset does', () => {
    expect(kerbProblems(filled())).toEqual({});
    expect(kerbProblems(filled({ street: '', toStreet: 'demo road' }))).toMatchObject({ street: 'Street is required.', toStreet: 'From and To must be different streets.' });
    expect(kerbProblems(filled({ restrictions: [] }))).toMatchObject({ restrictions: expect.stringContaining('No timed restrictions') });
    expect(kerbProblems(filled({ restrictions: [], noTimedRestrictions: true }))).toEqual({});
    // No allowance from the sign code: it must be typed.
    expect(kerbProblems(filled({ restrictions: [{ ...emptyRestriction('r1'), code: 'LZ' }] }))['r-r1']).toContain('allowance');
    expect(kerbProblems(filled({ restrictions: [{ ...emptyRestriction('r1'), code: 'LZ', limit: '30' }] }))).toEqual({});
    expect(kerbProblems(filled({ restrictions: [{ ...emptyRestriction('r1'), code: '2P', days: [] }] }))['r-r1']).toContain('day');
    expect(kerbProblems(filled({ bays: '58-x' }))).toMatchObject({ bays: expect.any(String) });
    expect(kerbProblems(filled({ payStay: '338851200001' }))).toMatchObject({ payment: 'Add the meter for the PayStay zone.' });
    expect(kerbProblems(filled({ payStay: '338851200001', meters: 'GLP1' }))).toEqual({});
    expect(kerbProblems(filled({ noPermitRestrictions: true, rpa: '12' }))).toMatchObject({ rpa: expect.any(String) });
  });

  it('reads the allowance from the sign code unless one is typed', () => {
    expect(rowLimit({ code: '2P', limit: '' })).toBe(120);
    expect(rowLimit({ code: '1/2P', limit: '' })).toBe(30);
    expect(rowLimit({ code: 'P15', limit: '' })).toBe(15);
    expect(rowLimit({ code: '2P', limit: '90' })).toBe(90);
    expect(rowLimit({ code: 'LZ', limit: '' })).toBeNull();
  });

  it('bays round-trip between text and numbers', () => {
    expect(parseBayText('58-60;80')).toEqual([58, 59, 60, 80]);
    expect(parseBayText('60-58')).toBeNull();
    expect(bayText([80, 58, 59, 60])).toBe('58-60;80');
  });

  it('builds a system kerb list named from the segment, starting at the report', () => {
    const l = buildKerbList(filled({ startAtReport: true, bays: '58-60', patrolZone: '9', meters: 'GLP1' }), { id: 'k1', now: 1000, from: 'CommandMAPS console', report: { location: { lat: -37.8, lng: 144.9 } } });
    expect(l).toMatchObject({
      id: 'k1', type: 'timed', name: kerbName(filled()), source: { origin: 'system', importedFrom: 'CommandMAPS console', importedAt: 1000 },
      segment: { street: 'Sample Street', points: [{ lat: -37.8, lng: 144.9 }] }, bays: [58, 59, 60], patrolZone: '9',
      restrictions: [{ id: 'r1', code: '2P', limitMinutes: 120, graceMinutes: 0, days: [1, 2, 3, 4, 5, 6] }],
      payment: { easyPark: [], payStay: [], meters: [{ id: 'GLP1', easyPark: [], payStay: [] }] }, allowListIds: [],
    });
    expect(l.name).toBe('N SAMPLE ST, demo rd & example pde');
    // Not ticked: no start position.
    expect(buildKerbList(filled(), { id: 'k1', now: 1, from: 'x', report: { location: { lat: 1, lng: 2 } } }).segment.points).toBeUndefined();
  });

  it('an edit keeps what the form does not show, and the published payment unless its numbers change', () => {
    const base: TimedList = {
      id: 'k1', type: 'timed', name: 'old', notes: 'kept', createdAt: 5, updatedAt: 6, externalId: '20055:north:1', untimedControls: [],
      segment: { street: 'Sample Street', fromStreet: 'Demo Rd', toStreet: 'Example Pde', side: 'north', suburb: 'Testville', points: [{ lat: 1, lng: 2 }, { lat: 1, lng: 1 }] },
      restrictions: [{ id: 'r1', code: '2P', limitMinutes: 120, graceMinutes: 0, days: [1], startTime: '08:00', endTime: '18:00', allDay: false, description: '', paidBy: { easyPark: ['7636'], payStay: [] } }],
      payment: { easyPark: ['7636'], payStay: [{ zone: '3388' }], meters: [{ id: 'GLP1', easyPark: [], payStay: ['3388'] }] },
      allowListIds: ['a1'],
    };
    const d = draftFromList(base);
    expect(d).toMatchObject({ easyPark: '7636', payStay: '3388', meters: 'GLP1', allowListIds: ['a1'], restrictions: [{ id: 'r1', limit: '120' }] });
    const same = buildKerbList(d, { id: 'k1', now: 9, base, from: 'c' });
    expect(same).toMatchObject({ notes: 'kept', createdAt: 5, externalId: '20055:north:1', payment: base.payment, restrictions: [{ paidBy: { easyPark: ['7636'] } }] });
    expect(same.segment.points).toEqual(base.segment.points);
    // From and To swapped: the end points swap with them. Another cross street: they are dropped.
    expect(buildKerbList({ ...d, fromStreet: 'Example Pde', toStreet: 'Demo Rd' }, { id: 'k1', now: 9, base, from: 'c' }).segment.points).toEqual([{ lat: 1, lng: 1 }, { lat: 1, lng: 2 }]);
    expect(buildKerbList({ ...d, toStreet: 'Other St' }, { id: 'k1', now: 9, base, from: 'c' }).segment.points).toBeUndefined();
    expect(buildKerbList({ ...d, meters: 'GLP2' }, { id: 'k1', now: 9, base, from: 'c' }).payment?.meters).toEqual([{ id: 'GLP2', easyPark: [], payStay: [] }]);
    expect(buildKerbList({ ...d, noPermitRestrictions: true }, { id: 'k1', now: 9, base, from: 'c' }).allowListIds).toEqual([]);
  });

  it('a sign keeps only the payment numbers the list still has (Codex P1, PR #112)', () => {
    const base: TimedList = {
      id: 'k1', type: 'timed', name: 'old', notes: '', createdAt: 5, updatedAt: 6, untimedControls: [],
      segment: { street: 'Sample Street', fromStreet: 'Demo Rd', toStreet: 'Example Pde', side: 'north', suburb: 'Testville' },
      restrictions: [{ id: 'r1', code: '2P', limitMinutes: 120, graceMinutes: 0, days: [1], startTime: '08:00', endTime: '18:00', allDay: false, description: '',
        paidBy: { easyPark: ['7636', '7637'], payStay: ['3388'] } }],
      payment: { easyPark: ['7636', '7637'], payStay: [{ zone: '3388' }], meters: [{ id: 'GLP1', easyPark: [], payStay: ['3388'] }] },
      allowListIds: [],
    };
    const d = draftFromList(base);
    // One area renamed: the sign keeps the area still listed and the zone.
    expect(buildKerbList({ ...d, easyPark: '7636, 9001' }, { id: 'k1', now: 9, base, from: 'c' }).restrictions[0]?.paidBy).toEqual({ easyPark: ['7636'], payStay: ['3388'] });
    // Every number it named is gone: the sign is paid by whatever the list's payment has.
    const moved = buildKerbList({ ...d, easyPark: '9001', payStay: '' }, { id: 'k1', now: 9, base, from: 'c' }).restrictions[0]!;
    expect(moved.paidBy).toBeUndefined();
    expect('paidBy' in moved).toBe(false);
  });

  it('a payment edit keeps each meter tied to the numbers it pays (Codex P2, PR #112)', () => {
    const base: TimedList = {
      id: 'k1', type: 'timed', name: 'old', notes: '', createdAt: 5, updatedAt: 6, untimedControls: [],
      segment: { street: 'Sample Street', fromStreet: 'Demo Rd', toStreet: 'Example Pde', side: 'north', suburb: 'Testville' },
      restrictions: [],
      payment: { parkingArea: '637', easyPark: ['7001', '7002'], payStay: [{ zone: '3388' }],
        meters: [{ id: 'M-A', easyPark: ['7001'], payStay: [] }, { id: 'M-B', easyPark: ['7002'], payStay: ['3388'] }] },
      allowListIds: [],
    };
    const d = draftFromList(base);
    // Only the parking area changes: both meters keep their own numbers.
    expect(buildKerbList({ ...d, parkingArea: '638' }, { id: 'k1', now: 9, base, from: 'c' }).payment?.meters).toEqual([
      { id: 'M-A', easyPark: ['7001'], payStay: [] }, { id: 'M-B', easyPark: ['7002'], payStay: ['3388'] },
    ]);
    // 7002 removed and a meter added: M-B keeps its zone, the new meter pays for the whole segment.
    expect(buildKerbList({ ...d, easyPark: '7001', meters: 'M-A, M-B, M-C' }, { id: 'k1', now: 9, base, from: 'c' }).payment?.meters).toEqual([
      { id: 'M-A', easyPark: ['7001'], payStay: [] }, { id: 'M-B', easyPark: [], payStay: ['3388'] }, { id: 'M-C', easyPark: [], payStay: [] },
    ]);
  });

  it('opens a list saved before space types with the space type its sign text gives (Codex P2, PR #112)', () => {
    const r = (id: string, description: string) => ({ id, code: '2P', limitMinutes: 120, graceMinutes: 0, days: [1], startTime: '08:00', endTime: '18:00', allDay: false, description });
    const old = { id: 'k1', type: 'timed', name: 'old', notes: '', createdAt: 5, updatedAt: 6, untimedControls: [],
      segment: { street: 'Sample Street', fromStreet: 'Demo Rd', toStreet: 'Example Pde', side: 'north', suburb: 'Testville' },
      restrictions: [r('a', 'Meter 2P'), r('b', 'Ticket 2P'), r('c', '')], allowListIds: [] } as unknown as TimedList;
    expect(draftFromList(old).restrictions.map((x) => x.spaceType)).toEqual(['meter', 'ticket', 'timed']);
  });

  it('"PZ at all other times" follows the restrictions as saved; permit hours entered on their own are kept (Codex P1, PR #112)', () => {
    const r1 = { id: 'r1', code: '2P', limitMinutes: 120, graceMinutes: 0, days: [1, 2, 3, 4, 5] as Weekday[], startTime: '08:00', endTime: '18:00', allDay: false, description: '' };
    const segment = { street: 'Sample Street', fromStreet: 'Demo Rd', toStreet: 'Example Pde', side: 'north' as const, suburb: 'Testville' };
    const base: TimedList = { id: 'k1', type: 'timed', name: 'old', notes: '', createdAt: 5, updatedAt: 6, segment, restrictions: [r1], allowListIds: [],
      untimedControls: [{ control: 'no_stopping', days: [0], startTime: '00:00', endTime: '24:00', description: 'kept' } as never, ...allOtherTimes([r1])] };
    const d = draftFromList(base);
    const shorter = buildKerbList({ ...d, restrictions: d.restrictions.map((x) => ({ ...x, endTime: '17:00' })) }, { id: 'k1', now: 9, base, from: 'c' });
    expect(shorter.untimedControls).toEqual([base.untimedControls![0], ...allOtherTimes(shorter.restrictions)]);
    expect(shorter.untimedControls!.some((c) => c.control === 'permit_zone' && c.startTime === '17:00')).toBe(true);
    // Permit zone hours that are not "all other times" stay as entered.
    const own = { ...base, untimedControls: [{ control: 'permit_zone', days: [6], startTime: '09:00', endTime: '12:00', description: 'Sat PZ' } as never] };
    expect(buildKerbList(draftFromList(own), { id: 'k1', now: 9, base: own, from: 'c' }).untimedControls).toEqual(own.untimedControls);
  });

  it('checks the payment as it will be saved, with the meters\' links (Codex P2, PR #112)', () => {
    const base = { easyPark: [], payStay: [{ zone: 'Z-A' }, { zone: 'Z-B' }], meters: [{ id: 'M-A', easyPark: [], payStay: ['Z-A'] }, { id: 'M-B', easyPark: [], payStay: ['Z-B'] }] };
    const d = { ...filled({ payStay: 'Z-A, Z-B', meters: 'M-A' }) };
    expect(kerbProblems(d, base)).toHaveProperty('payment');
    expect(kerbProblems({ ...d, meters: 'M-A, M-B' }, base)).not.toHaveProperty('payment');
  });

  it('keeps bay positions only for the same kerb and the bays it still has (Codex P2, PR #112)', () => {
    const base: TimedList = {
      id: 'k1', type: 'timed', name: 'old', notes: '', createdAt: 5, updatedAt: 6, untimedControls: [], restrictions: [], allowListIds: [],
      segment: { street: 'Sample Street', fromStreet: 'Demo Rd', toStreet: 'Example Pde', side: 'north', suburb: 'Testville' },
      bays: [1, 2, 3], bayPoints: [{ bay: 1, lat: -37.81, lng: 144.95 }, { bay: 2, lat: -37.81, lng: 144.951 }, { bay: 3, lat: -37.81, lng: 144.952 }],
    };
    const d = draftFromList(base);
    const build = (over: Partial<KerbDraft>) => buildKerbList({ ...d, ...over }, { id: 'k1', now: 9, base, from: 'c' }).bayPoints;
    expect(build({})).toEqual(base.bayPoints);
    expect(build({ fromStreet: 'Example Pde', toStreet: 'Demo Rd' })).toEqual(base.bayPoints);
    expect(build({ bays: '1-2' })).toEqual(base.bayPoints!.slice(0, 2));
    expect(build({ bays: '7-9' })).toBeUndefined();
    expect(build({ street: 'Other Street' })).toBeUndefined();
    expect(build({ toStreet: 'Other Pde' })).toBeUndefined();
    expect(build({ side: 'south' })).toBeUndefined();
  });

  it('opens a list published from a file that leaves restriction fields out', () => {
    const d = draftFromList({ segment: { street: 'S', fromStreet: 'A', toStreet: 'B', side: 'north', suburb: '' }, restrictions: [{ code: '2P' } as never] });
    expect(d.restrictions).toEqual([expect.objectContaining({ id: 'r-1', code: '2P', limit: '', days: [], allDay: false, startTime: '', endTime: '', grace: '0' })]);
    expect(draftFromList({})).toMatchObject({ street: '', side: 'both', restrictions: [], allowListIds: [] });
  });

  it('council direction: From is the east or south end', () => {
    expect(directionProblem([{ lat: -37.8, lng: 144.97 }, { lat: -37.8, lng: 144.96 }])).toBeUndefined();
    expect(directionProblem([{ lat: -37.8, lng: 144.96 }, { lat: -37.8, lng: 144.97 }])).toContain('east end');
    expect(directionProblem([{ lat: -37.81, lng: 144.96 }, { lat: -37.80, lng: 144.96 }])).toBeUndefined();
    expect(directionProblem([{ lat: -37.80, lng: 144.96 }, { lat: -37.81, lng: 144.96 }])).toContain('south end');
    expect(directionProblem([{ lat: 1, lng: 1 }])).toBeUndefined();
  });

  it('the same kerb whichever order the cross streets are in', () => {
    expect(kerbKey({ street: 'Sample St', fromStreet: 'Demo Rd', toStreet: 'Example Pde', side: 'north' }))
      .toBe(kerbKey({ street: 'sample street', fromStreet: 'Example Parade', toStreet: 'Demo Road', side: 'north' }));
    expect(kerbKey({ street: 'Sample St', fromStreet: 'Demo Rd', toStreet: 'Example Pde', side: 'north' }))
      .not.toBe(kerbKey({ street: 'Sample St', fromStreet: 'Demo Rd', toStreet: 'Example Pde', side: 'south' }));
  });

  it('reads a draft sent to the server defensively', () => {
    const d = readKerbDraft({ street: '  X St ', side: 'up', restrictions: [{ code: '2P', days: [1, 9, 'x', 1] }, null], allowListIds: ['a', 'a', 3], startAtReport: 'yes' });
    expect(d).toMatchObject({ street: 'X St', side: 'both', allowListIds: ['a'], startAtReport: false });
    expect(d.restrictions[0]).toMatchObject({ code: '2P', days: [1], spaceType: 'timed' });
    expect(d.restrictions).toHaveLength(2);
    expect(readKerbDraft(null)).toMatchObject({ street: '', restrictions: [] });
  });
});

describe('WS7: the kerb form edits the other areas a kerb accepts', () => {
  it('reads, checks and saves them', () => {
    const d = draftFromList(timed({ rpa: '23', acceptedAreas: ['24', '23B'] }));
    expect(d.acceptedAreas).toBe('24, 23B');
    expect(kerbProblems(filled({ rpa: '23', acceptedAreas: '24; 23b 24B' }))).toEqual({});
    expect(kerbProblems(filled({ rpa: '23', acceptedAreas: '24, rpa' }))).toMatchObject({ acceptedAreas: expect.stringContaining('rpa') });
    expect(kerbProblems(filled({ acceptedAreas: '24' }))).toMatchObject({ acceptedAreas: expect.stringContaining('own RPA') });
    expect(kerbProblems(filled({ acceptedAreas: '24', noPermitRestrictions: true }))).toMatchObject({ rpa: expect.stringContaining('other areas') });
    const l = buildKerbList(filled({ rpa: '23', acceptedAreas: '24, 23b, 23, 24' }), { id: 'k', now: 1, from: 'x' });
    expect(l.acceptedAreas).toEqual(['24', '23B']);
    expect(buildKerbList(filled({ rpa: '23', acceptedAreas: '' }), { id: 'k', now: 1, from: 'x', base: { acceptedAreas: ['24'] } }).acceptedAreas).toBeUndefined();
    expect(readKerbDraft({ acceptedAreas: '24, 23B' }).acceptedAreas).toBe('24, 23B');
  });
});

describe('signs without a time limit (design approved 27/12/2026)', () => {
  const own = () => timed({ untimedControls: [
    { control: 'clearway', label: 'CLEARWAY TOW AWAY', days: [1, 2, 3, 4, 5], allDay: false, startTime: '07:00', endTime: '09:30', description: '' },
    { control: 'permit_zone', label: 'Permit zone', days: [6], allDay: true, startTime: '00:00', endTime: '24:00', description: '' },
  ] });
  const build = (d: KerbDraft, base = own()) => buildKerbList(d, { id: 'k1', now: 9, base, from: 'c' }).untimedControls;

  it('a published sign is marked "Whole kerb" with its wording kept; permit hours are not touched', () => {
    const d = draftFromList(own());
    expect(d.signs).toHaveLength(1);
    expect(build(d)).toEqual(own().untimedControls);
    const [cw, pz] = build({ ...d, signs: [{ ...d.signs![0]!, extent: 'whole' }] })!;
    expect(cw).toMatchObject({ control: 'clearway', label: 'CLEARWAY TOW AWAY', extent: 'whole' });
    expect(pz).toEqual(own().untimedControls![1]);
    expect(build({ ...d, signs: [] })).toEqual([own().untimedControls![1]]);
  });
  it('a kerb can be published with signs only, read back from the server as sent', () => {
    const np = { ...emptySign('n1'), control: 'no_parking' as const, minutes: '10', allDay: true };
    const d = readKerbDraft(JSON.parse(JSON.stringify(filled({ restrictions: [], signs: [np] }))));
    expect(kerbProblems(d)).toEqual({});
    expect(buildKerbList(d, { id: 'k', now: 1, from: 'x' }).untimedControls).toEqual([
      { control: 'no_parking', label: 'No Parking', days: [1, 2, 3, 4, 5], allDay: true, startTime: '00:00', endTime: '24:00', description: '', extent: 'whole', signMinutes: 10 },
    ]);
  });
  it('names a sign with no days, bad hours or a bad time', () => {
    const e = kerbProblems(filled({ signs: [{ ...emptySign('a'), days: [] }, { ...emptySign('b'), endTime: '7' }, { ...emptySign('c'), control: 'no_parking', minutes: 'x' }] }));
    expect(Object.keys(e)).toEqual(['s-a', 's-b', 's-c']);
  });
  it('a save from a console page without this section leaves the signs as they are', () => {
    const { signs: _, ...old } = draftFromList(own());
    expect(build(readKerbDraft(old))).toEqual(own().untimedControls);
  });
});
