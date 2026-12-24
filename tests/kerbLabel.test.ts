/** PR 158 review: two lists offered together never read the same, and the status names a permit zone. */
import { describe, expect, it } from 'vitest';
import { parseImportFile, planImport } from '../src/lib/importer';
import { kerbLabel, statusText } from '../src/ui/kerbCard';
import type { StreetSide, TimedList } from '../src/lib/types';

const DAYS = [0, 1, 2, 3, 4, 5, 6];
const NOW = new Date(2026, 11, 22, 22, 0).getTime(); // Tuesday 22:00
const list = (id: string, extra: object = {}, seg: object = {}) => ({
  id, type: 'timed', name: id, restrictions: [], allowListIds: [], rpa: '7', ...extra,
  segment: { street: 'Main St', fromStreet: 'First Rd', toStreet: 'Second Rd', side: 'both' as StreetSide, suburb: '', ...seg },
}) as unknown as TimedList;
const text = (l: TimedList, among: TimedList[]) => { const k = kerbLabel(l, among); return [k.title, k.side, k.between, k.part, k.name].join('|'); };

describe('kerb labels', () => {
  it('tells two blocks of one street apart by their cross streets', () => {
    const a = list('a'), b = list('b', {}, { fromStreet: 'Second Rd', toStreet: 'Third Rd' });
    expect(text(a, [a, b])).toBe('MAIN ST|Both sides|first rd & second rd||');
    expect(text(b, [a, b])).toContain('second rd & third rd');
  });
  it('shows the bay range, and the list name only when the rest is the same', () => {
    const a = list('Bays A', {}, { subFrom: 'Bay 1', subTo: 'Bay 10' }), b = list('Bays B', {}, { subFrom: 'Bay 11', subTo: 'Bay 20' });
    expect(kerbLabel(a, [a, b])).toMatchObject({ part: 'Bay 1 → Bay 10', name: '' });
    const c = list('One'), d = list('Two');
    expect(kerbLabel(c, [c, d]).name).toBe('One');
    expect(kerbLabel(d, [c, d]).name).toBe('Two');
  });
});

describe('imported parts with one boundary (PR 158 follow-up)', () => {
  const HEADER = 'street,from_street,to_street,side,suburb,sub_from,sub_to,parking_area,sign,days,start,end';
  const imported = () => planImport(parseImportFile([HEADER,
    'Main St,First Rd,Second Rd,north,Alpha,,Bay 10,1001,2P,Mon-Fri,08:00,18:00',
    'Main St,First Rd,Second Rd,north,Alpha,,Bay 20,2002,2P,Mon-Fri,08:00,18:00'].join('\n'), 'kerbs.csv').drafts, [], { updateExisting: true }).created as TimedList[];
  it('shows a lone end boundary', () => {
    const [a, b] = imported();
    expect(kerbLabel(a!, [a!, b!]).part).toBe('To Bay 10');
    expect(text(a!, [a!, b!])).not.toBe(text(b!, [a!, b!]));
  });
  it('names the parking area when the names are the same too', () => {
    const [a, b] = imported().map((l) => ({ ...l, name: 'Main', segment: { ...l.segment, subTo: undefined } }));
    expect(kerbLabel(a!, [a!, b!]).name).toBe('Parking area 1001');
    expect(kerbLabel(b!, [a!, b!]).name).toBe('Parking area 2002');
  });
  it('gives the suburb when the same names are in two suburbs', () => {
    const a = list('a', {}, { suburb: 'Alpha', side: 'south' }), b = list('b', {}, { suburb: 'Beta', side: 'north' });
    expect(kerbLabel(a, [a, b]).between).toBe('first rd & second rd · Alpha');
    expect(kerbLabel(a, [a]).between).toBe('first rd & second rd');
  });
});

describe('kerb status', () => {
  const row = (code: string, o: object = {}) => ({ id: code, code, limitMinutes: 120, graceMinutes: 0, days: DAYS, allDay: true, startTime: '00:00', endTime: '24:00', description: '', ...o });
  it('says a permit zone row is in force', () => {
    expect(statusText(list('pz', { restrictions: [row('PZ')] }), NOW)).toEqual({ kind: 'in_force', text: 'Permit zone · RPA 7' });
    expect(statusText(list('pz', { restrictions: [row('PZ')], rpa: undefined }), NOW).text).toBe('Permit zone');
  });
  it('says a permit zone at all other times is in force, and the time limit in its hours', () => {
    const l = list('mix', {
      restrictions: [row('2P', { allDay: false, startTime: '08:00', endTime: '18:00' })],
      untimedControls: [{ control: 'permit_zone', label: 'PZ', days: DAYS, allDay: false, startTime: '18:00', endTime: '24:00', description: '' }],
    });
    expect(statusText(l, NOW)).toEqual({ kind: 'in_force', text: 'Permit zone · RPA 7' });
    expect(statusText(l, NOW - 10 * 3_600_000).text).toMatch(/^2P until/);
  });
});
