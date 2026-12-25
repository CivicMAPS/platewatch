/** Owner 25/12/2026: the scan screen's second line: side, pay number or parking area and bay, restriction. */
import { describe, expect, it } from 'vitest';
import { bayAt, scanLine, scanTitle, shortRestriction } from '../src/lib/scanLine';
import type { KerbList } from '../src/lib/segmentPosition';
import type { GeoFix, TimedList, TimedRestriction } from '../src/lib/types';

const NOON = new Date(2026, 11, 23, 12).getTime(); // a Wednesday
const NIGHT = new Date(2026, 11, 23, 22).getTime();
const r = (p: Partial<TimedRestriction> = {}): TimedRestriction => ({
  id: 'r', code: '2P', limitMinutes: 120, graceMinutes: 0, days: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '18:00', allDay: false, description: '', ...p,
});
const list = (p: Partial<TimedList> = {}): TimedList => ({
  id: 'l', type: 'timed', name: 'N SMITH ST', segment: { street: 'Smith Street', fromStreet: 'A St', toStreet: 'B St', side: 'north', suburb: '' },
  restrictions: [r()], allowListIds: [], createdAt: 0, updatedAt: 0, ...p,
} as TimedList);
const fix = (metresNorth: number, accuracy = 4): GeoFix => ({ latitude: -37.8 + metresNorth / 111_195, longitude: 144.9, accuracy, timestamp: NOON, speed: null } as GeoFix);
const bayPoints = [11, 12, 13].map((bay, i) => ({ bay, lat: -37.8 + (i * 6) / 111_195, lng: 144.9 }));
const line = (l: KerbList, at = NOON, f: GeoFix | null = null) => scanLine(l, at, f, 20).join(' ');

describe('scan line', () => {
  it("the owner's paid example: side, PayStay number, restriction", () => {
    expect(line(list({ payment: { easyPark: [], payStay: [{ zone: '33885214' }], parkingArea: '654' }, bayPoints, restrictions: [r({ spaceType: 'ticket' })] }), NOON, fix(6))).toBe('N 33885214 2P TICK');
  });
  it("the owner's time-only example: parking area, the bay the officer is at, restriction", () => {
    const l = list({ payment: { easyPark: [], payStay: [], parkingArea: '654' }, bayPoints, restrictions: [r({ code: '1/4P', limitMinutes: 15 })] });
    expect(line(l, NOON, fix(6))).toBe('N PA654 B12 1/4P');
    expect(line(l, NOON, null)).toBe('N PA654 1/4P');
  });
  it('an EasyPark number is shown the same way', () => {
    expect(line(list({ payment: { easyPark: ['7514'], payStay: [] }, restrictions: [r({ spaceType: 'meter' })] }))).toBe('N 7514 2P MTR');
  });
  it('shows only the number that pays for the period in force, and none in a free one', () => {
    const l = list({
      payment: { easyPark: ['7514', '7515'], payStay: [], parkingArea: '654' },
      restrictions: [r({ endTime: '13:00', spaceType: 'ticket', paidBy: { easyPark: ['7515'], payStay: [] } }), r({ id: 'free', code: '1P', startTime: '13:00', spaceType: 'timed' })],
    });
    expect(line(l)).toBe('N 7515 2P TICK');
    expect(line(l, NOON + 2 * 3_600_000)).toBe('N PA654 1P');
  });
  it('never shows a restriction that is not in force', () => {
    expect(line(list({ payment: { easyPark: ['7514'], payStay: [], parkingArea: '654' } }), NIGHT)).toBe('N PA654 Not in force');
    expect(line(list({ restrictions: [] }))).toBe('N Restrictions to enter');
    expect(line(list({ restrictions: [], noTimedRestrictions: true }))).toBe('N No time limit');
  });
  it('a kerb for both sides has no side letter', () => {
    expect(line(list({ segment: { ...list().segment, side: 'both' } }))).toBe('2P');
  });
});

describe('scan title', () => {
  const seg = { ...list().segment, street: 'Roy Street', fromStreet: 'St Kilda Road', toStreet: 'Queens Road' };
  it('names the segment without its side, which starts the second line', () => {
    const l = list({ name: 'N Roy St · St Kilda Rd to Queens Rd', segment: seg });
    expect(scanTitle(l)).toEqual({ street: 'Roy St', between: 'St Kilda Rd to Queens Rd', part: '' });
    expect(line(l)).toBe('N 2P');
  });
  it('keeps the part of the side a list covers, and leaves out cross streets not known', () => {
    expect(scanTitle(list({ segment: { ...seg, subFrom: 'Bay 1', subTo: 'Bay 10' } }))).toEqual({ street: 'Roy St', between: 'St Kilda Rd to Queens Rd', part: 'Bay 1 → Bay 10' });
    expect(scanTitle(list({ segment: { ...seg, toStreet: '' } })).between).toBe('St Kilda Rd');
    expect(scanTitle(list({ segment: { ...seg, fromStreet: '', toStreet: '' } })).between).toBe('');
  });
  it('falls back to the list name when the segment has no street', () => {
    expect(scanTitle(list({ name: 'Foreshore', segment: { ...seg, street: ' ' } }))).toEqual({ street: 'Foreshore', between: '', part: '' });
  });
});

describe('bay', () => {
  it('is left out on a weak fix or away from the bays', () => {
    expect(bayAt({ bayPoints }, fix(6), 20)).toBe(12);
    expect(bayAt({ bayPoints }, fix(6, 15), 20)).toBeNull();
    expect(bayAt({ bayPoints }, fix(60), 20)).toBeNull();
    expect(bayAt({}, fix(6), 20)).toBeNull();
  });
});

describe('restriction shorthand', () => {
  it('shortens ticket and meter and keeps the sign code', () => {
    expect(shortRestriction(r({ code: '2P Ticket', spaceType: 'ticket' }))).toBe('2P TICK');
    expect(shortRestriction(r({ code: '¼P' }))).toBe('1/4P');
    expect(shortRestriction(r({ code: 'Ticket parking', paymentOnly: true }))).toBe('P TICK');
  });
});
