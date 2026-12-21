/** WS2 part B: the Sightings filters in the address, the server query, the choices and the row tag. */
import { describe, expect, it } from 'vitest';
import { dateLabel, pageList } from '../console-app/src/components/filterParts';
import {
  apiQuery, areaOptions, cleared, councilToday, filterCount, officerOptions, outcomeTag, readFilters, typeOptions, valueLabel, viewFor, writeFilters, type Choices,
} from '../console-app/src/features/sightings/sightingsLogic';

const P = (s: string) => new URLSearchParams(s);
const choices: Choices = {
  peAreas: [{ value: '09', name: 'Sample Central' }, { value: '4' }],
  rpAreas: [{ value: '09' }, { value: '109' }],
  types: [{ value: '702', label: 'Failed to pay', group: 'offence' }, { value: 'overstay', label: 'Overstay', group: 'outcome' }],
  officers: [{ number: '4471', left: false, branch: 'parking' }, { number: '4402', left: true, branch: 'traffic' }, { number: '4471', left: true, branch: 'traffic' }],
};

describe('sightings filters in the address', () => {
  it('reads and writes every filter, leaving out page 1 and 50 a page', () => {
    const f = readFilters(P('branch=traffic&from=2026-12-01&to=2026-12-19&area=rp:09&type=702&officer=4471&page=3&size=100'));
    expect(f).toEqual({ branch: 'traffic', date: { today: false, from: '2026-12-01', to: '2026-12-19' }, area: 'rp:09', type: '702', officer: '4471', page: 3, size: 100 });
    expect(writeFilters(f).toString()).toBe('branch=traffic&from=2026-12-01&to=2026-12-19&area=rp%3A09&type=702&officer=4471&page=3&size=100');
    expect(writeFilters(readFilters(P(''))).toString()).toBe('');
  });

  it('Today only wins over dates, and bad values are left out', () => {
    expect(readFilters(P('today=1&from=2026-12-01')).date).toEqual({ today: true });
    expect(readFilters(P('from=1/12/2026&page=0&size=75&officer=44 71&area=zz:1&branch=Bad')))
      .toEqual({ date: { today: false }, page: 1, size: 50 });
  });

  it('sends Every branch for governance staff unless a branch is chosen', () => {
    const f = readFilters(P('today=1&page=2'));
    expect(apiQuery(f, false)).toBe('today=1&page=2&size=50');
    expect(apiQuery(f, true)).toBe('today=1&branch=all&page=2&size=50');
    expect(apiQuery(readFilters(P('branch=parking')), true, 1, 50)).toBe('branch=parking&page=1&size=50');
  });

  it('pages by 50 on a phone, at the page holding the first row (Codex P2 on #125)', () => {
    const f = readFilters(P('size=100&page=2'));
    expect(viewFor(f, true)).toMatchObject({ size: 50, page: 3 });
    expect(apiQuery(viewFor(f, true), false)).toBe('page=3&size=50');
    expect(viewFor(readFilters(P('size=150&page=1')), true)).toMatchObject({ size: 50, page: 1 });
    expect(viewFor(f, false)).toBe(f);
  });

  it('counts and clears the four filters, keeping the branch and page size', () => {
    const f = readFilters(P('branch=all&today=1&area=pe:4&officer=4471&page=4&size=150'));
    expect(filterCount(f)).toBe(3);
    expect(cleared(f)).toEqual({ branch: 'all', date: { today: false }, page: 1, size: 150 });
    expect(filterCount(cleared(f))).toBe(0);
  });

  it('labels a date filter', () => {
    expect([dateLabel({ today: true }), dateLabel({ today: false }), dateLabel({ today: false, from: '2026-12-01', to: '2026-12-19' }),
      dateLabel({ today: false, from: '2026-12-19', to: '2026-12-19' }), dateLabel({ today: false, to: '2026-12-19' })])
      .toEqual(['Today', null, '01/12/2026 – 19/12/2026', '19/12/2026', 'To 19/12/2026']);
  });
});

describe('sightings choices', () => {
  it('groups areas, PE then RP, and labels set values', () => {
    expect(areaOptions(choices).map((o) => [o.group, o.label])).toEqual([['PE areas', 'PE 09 · Sample Central'], ['PE areas', 'PE 4'], ['RP areas', 'RPA-09'], ['RP areas', 'RPA-109']]);
    expect(valueLabel('area', 'rp:09', choices)).toBe('RPA-09');
    expect(valueLabel('area', 'pe:77', undefined)).toBe('PE 77');
    expect(typeOptions(choices).map((o) => o.label)).toEqual(['702 · Failed to pay', 'Overstay']);
    expect(valueLabel('type', '702', choices)).toBe('702 · Failed to pay');
  });

  it('shows officers by number only, once each, with their branches and whether they have left', () => {
    const name = (k: string) => ({ parking: 'Parking', traffic: 'Traffic' })[k] ?? k;
    expect(officerOptions(choices, name, true)).toEqual([
      { value: '4471', label: '4471', note: 'Parking, Traffic', group: 'Officers · every branch' },
      { value: '4402', label: '4402', note: 'Traffic · left', group: 'Officers · every branch' },
    ]);
    expect(officerOptions({ ...choices, officers: [{ number: '4471', left: false }] }, name, false)).toEqual([{ value: '4471', label: '4471', note: undefined, group: 'Officers · this branch' }]);
    // A name the server still sends is never shown.
    const withName = { ...choices, officers: [{ number: '4471', left: false, name: 'Demo Officer' } as never] };
    expect(JSON.stringify(officerOptions(withName, name, false))).not.toContain('Demo');
  });
});

describe('sightings rows', () => {
  it('shows one outcome tag: the infringement, else the warning, else the outcome', () => {
    expect(outcomeTag({ outcome: 'overstay', infringement: { offenceCode: '701' }, warning: { offenceCode: '702' } })).toEqual({ text: '701 · Infringement', tone: 'issued' });
    expect(outcomeTag({ outcome: 'recorded', warning: { offenceCode: '702' } })).toEqual({ text: '702 · Warning', tone: 'alert' });
    expect(outcomeTag({ outcome: 'permit_valid' })).toEqual({ text: 'Valid permit', tone: 'active' });
    expect(outcomeTag({ outcome: 'within_allowance' })).toEqual({ text: 'Within allowance', tone: 'inactive' });
    expect(outcomeTag({ outcome: 'something_new' }).text).toBe('something_new');
  });

  it('pages: first, last and two around this one, with gaps', () => {
    expect(pageList(1, 25)).toEqual([1, 2, 3, null, 25]);
    expect(pageList(10, 25)).toEqual([1, null, 9, 10, 11, null, 25]);
    expect(pageList(25, 25)).toEqual([1, null, 23, 24, 25]);
    expect(pageList(1, 1)).toEqual([1]);
    expect(pageList(2, 4)).toEqual([1, 2, 3, 4]);
  });

  it('knows the council day', () => {
    // 20/12/2026 13:30 UTC is 21/12 00:30 in Melbourne (AEDT).
    expect(councilToday('Australia/Melbourne', Date.parse('2026-12-20T13:30:00Z'))).toBe('2026-12-21');
  });
});
