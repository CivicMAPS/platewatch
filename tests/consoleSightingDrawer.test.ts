// WS3: the sighting drawer's text and pins (ws3/designs, approved 21/12/2026). Made-up data only.
import { describe, expect, it } from 'vitest';
import {
  betweenLine, clock, correctedTo, officerOf, resultOf, rowTime, daysText, gpsText, imagePath, noLocationNote, onSegment, paymentText, pinsOf, restrictionText, segmentLine, stamp, type SetScan,
} from '../console-app/src/features/sightings/drawerLogic';

const TZ = 'Australia/Melbourne';
const at = (t: string) => Date.parse(`2026-12-19T${t}:07+11:00`);
const scan = (id: string, t: string, location: SetScan['location']): SetScan => ({ id, capturedAt: at(t), outcome: 'recorded', officerNumber: '4471', location, hasThumb: true, hasEvidence: true });
const here = (lat: number) => ({ lat, lng: 144.9, accuracyM: 6 });

describe('sighting drawer', () => {
  const set = [scan('a', '10:42', here(-37.81)), scan('b', '08:28', null), scan('c', '07:31', here(-37.82))];

  it('numbers pins newest first, skips scans with no location, and highlights the most recent', () => {
    expect(pinsOf(set, TZ)).toEqual([
      { id: 'a', n: 1, lat: -37.81, lng: 144.9, hi: true, time: '10:42' },
      { id: 'c', n: 3, lat: -37.82, lng: 144.9, hi: false, time: '07:31' },
    ]);
    expect(pinsOf([scan('x', '09:00', null), scan('y', '08:00', here(-37.8))], TZ)[0]).toMatchObject({ n: 2, hi: false });
  });

  it('finds a sighting now held under another plate', () => {
    const d = (plate: string) => ({ scan: { plate } });
    expect([correctedTo('TST702', d('TST703')), correctedTo('TST702', d('tst 702')), correctedTo('TST702', undefined)]).toEqual(['TST703', null, null]);
  });

  it('says how many have no location only when one has none', () => {
    expect(noLocationNote(set, 3)).toBe('1 of 3 with no location');
    expect(noLocationNote([set[0]!], 1)).toBeNull();
  });

  it('gives the time on the segment from the first scan, only with two or more', () => {
    expect(onSegment(set, TZ)).toBe('3 h 11 m since 07:31');
    expect(onSegment(set.slice(0, 2), TZ)).toBe('2 h 14 m since 08:28');
    expect(onSegment([scan('a', '10:42', null), scan('b', '10:30', null)], TZ)).toBe('12 m since 10:30');
    expect(onSegment([set[0]!], TZ)).toBeNull();
    // The set lists the latest 50: the whole set's first scan counts (Codex P2 on #114).
    expect(onSegment(set, TZ, Date.parse('2026-12-19T06:00:07+11:00'))).toBe('4 h 42 m since 06:00');
  });

  it('shows times in the council time zone', () => {
    expect(clock(at('10:42'), TZ)).toBe('10:42');
    expect(stamp(at('10:42'), TZ)).toBe('19/12/2026 10:42:07');
    expect(stamp(Date.parse('2026-12-19T23:05:00Z'), TZ)).toBe('20/12/2026 10:05:00');
  });

  it('gives a Sightings row its time in the council time zone, with the year only when not this year (owner 21/12/2026)', () => {
    const now = Date.parse('2026-12-21T09:00:00+11:00');
    // 23:05 UTC on 19 December is 10:05 on the 20th in Melbourne.
    expect(rowTime(Date.parse('2026-12-19T23:05:00Z'), true, TZ, now)).toBe('10:05');
    expect(rowTime(Date.parse('2026-12-19T23:05:00Z'), false, TZ, now)).toBe('20/12 10:05');
    expect(rowTime(Date.parse('2025-12-31T14:30:00Z'), false, TZ, now)).toBe('01/01 01:30');
    expect(rowTime(Date.parse('2025-12-31T12:30:00Z'), false, TZ, now)).toBe('31/12/2025 23:30');
    expect(rowTime(Date.parse('2026-12-19T23:05:00Z'), false, 'Australia/Perth', now)).toBe('20/12 07:05');
  });

  it('gives the result as the row does: a voided notice is not in force (Codex P2 on #114)', () => {
    const scan0 = { ...set[0]!, plate: 'SMP001', outcome: 'overstay' };
    expect(resultOf({ scan: scan0, infringement: { number: 'N1', status: 'issued', offenceCode: '702' } })).toEqual({ text: '702 · Infringement', tone: 'issued' });
    expect(resultOf({ scan: scan0, infringement: { number: 'N1', status: 'voided', offenceCode: '702' } })).toEqual({ text: 'Overstay', tone: 'alert' });
    expect(resultOf({ scan: { ...scan0, warning: { offenceCode: '702' } }, infringement: { number: 'N1', status: 'voided', offenceCode: '701' } })).toEqual({ text: '702 · Warning', tone: 'alert' });
  });

  it('writes the segment, cross streets and restriction as the design does', () => {
    const g = { listId: 'L', displayId: null, street: 'Sample St', suburb: 'Testville', side: 'north', fromStreet: 'Demo Rd', toStreet: 'Example Pde' };
    expect(segmentLine(g)).toBe('Sample St, Testville · North side');
    expect(segmentLine({ ...g, subFrom: 'Bay 58', subTo: 'Bay 70' })).toBe('Sample St, Testville · North side (Bay 58 – Bay 70)');
    expect(segmentLine(null)).toBe('—');
    expect(betweenLine(g)).toBe('Demo Rd – Example Pde');
    expect(restrictionText({ code: '2P', days: [1, 2, 3, 4, 5, 6], startTime: '08:00', endTime: '18:00', description: '' })).toBe('2P 8am–6pm Mon–Sat');
    expect(restrictionText({ code: '1P', days: [0, 1, 2, 3, 4, 5, 6], allDay: true })).toBe('1P All day Every day');
    expect(restrictionText({ code: '2P', description: '2P 7:30am–6:30pm Mon–Fri' })).toBe('2P 7:30am–6:30pm Mon–Fri');
    expect(restrictionText({ code: '4P', limitMinutes: 240 })).toBe('4P');
    expect(restrictionText(null)).toBe('—');
    // 24:00 ends a rule at midnight, not noon (Codex P2 on #114).
    expect(restrictionText({ code: '2P', days: [5, 6], startTime: '18:00', endTime: '24:00', allDay: false })).toBe('2P 6pm–midnight Fri, Sat');
    expect(restrictionText({ code: 'NS', days: [1], startTime: '00:00', endTime: '07:30' })).toBe('NS midnight–7:30am Mon');
    expect(restrictionText({ code: '1P', days: [1], startTime: '12:00', endTime: '12:30' })).toBe('1P 12pm–12:30pm Mon');
    expect(daysText([1, 3, 5])).toBe('Mon, Wed, Fri');
    expect(daysText([6, 0])).toBe('Sun, Sat');
  });

  it('shows the officer by number, saying when it may not be the officer at capture (Codex P2 on #114)', () => {
    expect(officerOf({ officerNumber: '4471', officerSource: 'device' })).toEqual({ text: '4471' });
    expect(officerOf({ officerNumber: '4471', officerSource: 'upload' })).toEqual({ text: '4471', note: expect.stringContaining('not necessarily at capture') });
    expect(officerOf({ officerNumber: null, claimedOfficer: '6001' })).toEqual({ text: '6001', note: expect.stringContaining('not verified') });
    expect(officerOf({ officerNumber: null })).toEqual({ text: '—' });
  });

  it('writes GPS and payment, and the image addresses with a branch', () => {
    expect(gpsText(here(-37.8))).toBe('±6 m');
    expect(gpsText(null)).toBe('No location');
    expect(paymentText({ status: 'not_found', source: 'EasyPark' }, TZ)).toBe('Not found · EasyPark');
    expect(paymentText({ status: 'paid', source: 'PayStay', paidTo: at('12:00') }, TZ)).toBe('Paid · PayStay to 12:00');
    expect(paymentText(null, TZ)).toBe('—');
    expect(imagePath('thumb', 'a/1')).toBe('/api/console/scans/a%2F1/thumb');
    expect(imagePath('original', 'a', 'traffic')).toBe('/api/console/evidence/a?branch=traffic');
  });
});
