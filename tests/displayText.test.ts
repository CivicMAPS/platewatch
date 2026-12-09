/** Owner 09/12/2026: display standard for kerbs, restrictions, pay providers and recent searches. */
import { describe, expect, it } from 'vitest';
import {
  abbrevStreet, autoSegmentName, betweenText, compareSegments, controlColour, controlLine, recentSearchLabel,
  restrictionColour, restrictionLine, segmentName,
} from '../src/lib/displayText';
import type { StreetSegment, StreetSide, TimedRestriction, UntimedControl } from '../src/lib/types';

const seg = (street: string, from: string, to: string, side: StreetSide = 'both'): StreetSegment => ({ street, fromStreet: from, toStreet: to, side, suburb: '' });
const r = (p: Partial<TimedRestriction>): TimedRestriction => ({
  id: 'r', code: '2P', limitMinutes: 120, graceMinutes: 0, days: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '18:00', allDay: false, description: '', ...p,
});
const c = (p: Partial<UntimedControl>): UntimedControl => ({ control: 'no_stopping', label: 'No stopping', days: [1, 2, 3, 4, 5], allDay: false, startTime: '07:00', endTime: '09:30', description: '', ...p });

describe('street names', () => {
  it('abbreviates street types: Parade → Pde, Street → St, Lane → Ln', () => {
    expect(abbrevStreet('Beaconsfield Parade')).toBe('Beaconsfield Pde');
    expect(abbrevStreet('Ashley Street')).toBe('Ashley St');
    expect(abbrevStreet('Hosier Lane')).toBe('Hosier Ln');
    expect(abbrevStreet('Beaconsfield Parade West')).toBe('Beaconsfield Pde West');
    expect(abbrevStreet('Street')).toBe('Street');
    expect(abbrevStreet('Smith St')).toBe('Smith St');
  });
  it('segment name in capitals, between streets in lower case', () => {
    expect(segmentName('Ashley Street')).toBe('ASHLEY ST');
    expect(betweenText('Clarendon Street', 'Halstead Street')).toBe('clarendon st & halstead st');
  });
  it('a new kerb is named from side, street and between streets', () => {
    expect(autoSegmentName(seg('Ashley Street', 'Clarendon Street', 'Halstead Street', 'north'))).toBe('N ASHLEY ST, clarendon st & halstead st');
    expect(autoSegmentName(seg('Ashley Street', 'Clarendon Street', 'Halstead Street'))).toBe('ASHLEY ST, clarendon st & halstead st');
    expect(autoSegmentName({ ...seg('Little Bourke Street', 'Swanston Street', 'Elizabeth Street', 'south'), subFrom: 'Bay 58', subTo: 'Bay 72' }))
      .toBe('S LITTLE BOURKE ST, swanston st & elizabeth st · Bay 58 – Bay 72');
    expect(autoSegmentName(seg('', 'Clarendon Street', ''))).toBe('');
  });
});

describe('listing order', () => {
  it('side of street, then segment name, then between streets', () => {
    const lists = [
      seg('Ashley Street', 'Halstead Street', 'Kerferd Road'),
      seg('Bay Street', 'Clarendon Street', 'Halstead Street', 'south'),
      seg('Ashley Street', 'Clarendon Street', 'Halstead Street', 'north'),
      seg('Ashley Street', 'Clarendon Street', 'Halstead Street'),
      seg('Ashley St', 'Abbott Street', 'Clarendon Street', 'north'),
    ];
    expect([...lists].sort(compareSegments).map((s) => `${s.side} ${segmentName(s.street)} ${betweenText(s.fromStreet, s.toStreet)}`)).toEqual([
      'north ASHLEY ST abbott st & clarendon st',
      'north ASHLEY ST clarendon st & halstead st',
      'south BAY ST clarendon st & halstead st',
      'both ASHLEY ST clarendon st & halstead st',
      'both ASHLEY ST halstead st & kerferd rd',
    ]);
  });
});

describe('restrictions', () => {
  it('reads "2P / Mon-Fri / 0800-1800" with the code in capitals', () => {
    expect(restrictionLine(r({}))).toBe('2P / Mon-Fri / 0800-1800');
    expect(restrictionLine(r({ code: 'p ticket', days: [0, 1, 2, 3, 4, 5, 6], allDay: true }))).toBe('P TICKET / Every day / ALL TIMES');
    expect(controlLine(c({}))).toBe('NO STOPPING / Mon-Fri / 0700-0930');
  });
  it('AS 2700 colour: green permissive, red prohibitions, blue accessible', () => {
    expect(restrictionColour(r({}))).toBe('green');
    expect(restrictionColour(r({ description: 'Disabled permit holders only' }))).toBe('blue');
    expect(restrictionColour(r({ code: 'No Parking' }))).toBe('red');
    expect(controlColour(c({}))).toBe('red');
    expect(controlColour(c({ control: 'clearway', label: 'Clearway' }))).toBe('red');
    expect(controlColour(c({ control: 'accessible', label: 'Accessible parking' }))).toBe('blue');
    expect(controlColour(c({ control: 'time_limit', label: '2P' }))).toBe('green');
    expect(controlColour(c({ control: 'other', label: 'Unsigned' }))).toBeNull();
  });
  it('zone plates R5-20 … R5-26 are red; PERMIT ZONE as supplementary text stays green', () => {
    for (const [control, label] of [['bus_zone', 'Bus zone'], ['taxi_zone', 'Taxi zone'], ['permit_zone', 'Permit zone'], ['loading_zone', 'Loading zone'], ['works_zone', 'Works zone'], ['other', 'Truck Zone'], ['other', 'Mail Zone']] as const) {
      expect(controlColour(c({ control, label })), label).toBe('red');
    }
    expect(restrictionColour(r({ code: 'LZ30' }))).toBe('red');
    expect(restrictionColour(r({ code: 'Loading Zone 15' }))).toBe('red');
    expect(restrictionColour(r({ code: '2P', description: 'Permit zone 12 excepted' }))).toBe('green');
    expect(restrictionColour(r({ code: '1P', description: 'Meter' }))).toBe('green');
  });
});

describe('recent searches', () => {
  it('pay provider numbers shown as PS / EP, streets abbreviated', () => {
    expect(recentSearchLabel('paystay 33883190')).toBe('PS33883190');
    expect(recentSearchLabel('PayStay zone 33883190')).toBe('PS33883190');
    expect(recentSearchLabel('easypark 7514')).toBe('EP7514');
    expect(recentSearchLabel('Beaconsfield Parade')).toBe('Beaconsfield Pde');
    expect(recentSearchLabel('BTP3')).toBe('BTP3');
  });
});
