import { describe, expect, it } from 'vitest';
import {
  alsoReported, closeProblem, filterReports, kerbListFor, linkCandidates, linkWarning, outcomeLine, reportCounts, segmentKey, sideText, signForForm, streetKey, type Report,
} from '../console-app/src/features/reports/reportLogic';

// Decision 3c/3d: the console's Lists › Reports page. Made-up streets only.
const rep = (p: Partial<Report>): Report => ({
  id: 'r1', kind: 'missing_list', officerNumber: '4471', listId: null, displayId: null, street: 'Sample Street', fromStreet: 'Demo Rd', toStreet: 'Example Pde',
  suburb: 'Testville', listedSide: null, side: 'north', sideCorrected: false, note: null, roadSegmentId: null, location: null, reportedAt: 1, receivedAt: 1, status: 'open',
  resolvedAt: null, resolvedBy: null, publishedListId: null, publishedListName: null, publishedListType: null, publishedSigns: [], closeReason: null, closeNote: null, ...p,
});

describe('console reports', () => {
  it('counts and filters by status', () => {
    const rs = [rep({ id: 'a' }), rep({ id: 'b', status: 'closed' }), rep({ id: 'c', status: 'published' }), rep({ id: 'd' })];
    expect(reportCounts(rs)).toEqual({ open: 2, published: 1, closed: 1, all: 4 });
    expect(filterReports(rs, 'open').map((r) => r.id)).toEqual(['a', 'd']);
    expect(filterReports(rs, 'all')).toHaveLength(4);
  });

  it('says when the officer corrected the listed side', () => {
    expect(sideText(rep({ side: 'east', listedSide: 'west', sideCorrected: true }))).toBe('East (listed West)');
    expect(sideText(rep({ side: 'both' }))).toBe('Both');
  });

  it('matches the same segment loosely and either way round', () => {
    expect(streetKey('Demo Road')).toBe(streetKey('demo rd.'));
    expect(segmentKey(rep({}))).toBe(segmentKey(rep({ street: 'SAMPLE ST', fromStreet: 'Example Parade', toStreet: 'Demo Road' })));
    const all = [rep({ id: 'now', receivedAt: 5 }), rep({ id: 'old', street: 'Sample St', receivedAt: 2 }), rep({ id: 'other', street: 'Trial Street' }), rep({ id: 'mid', receivedAt: 3 })];
    expect(alsoReported(all[0]!, all).map((r) => r.id)).toEqual(['mid', 'old']);
  });

  it('describes the outcome, and needs a note for "Other"', () => {
    const reasons = { duplicate: 'Duplicate report', other: 'Other' };
    expect(outcomeLine(rep({ status: 'published', publishedListName: 'Sample Street north' }), reasons)).toBe('Published · Sample Street north');
    expect(outcomeLine(rep({ status: 'closed', closeReason: 'duplicate', closeNote: 'Same as 16/12' }), reasons)).toBe('Closed · Duplicate report · Same as 16/12');
    expect(closeProblem('', '')).toBe('Choose a reason.');
    expect(closeProblem('other', ' ')).toBe('A note is required for "Other".');
    expect(closeProblem('duplicate', '')).toBeNull();
  });

  it('offers published lists only, the reported street first', () => {
    const lists = [
      { id: 'x', type: 'timed', source: 'system', name: 'Another Street', segment: { street: 'Another Street' } },
      { id: 'mine', type: 'timed', source: 'officer', name: 'Sample Street (mine)', segment: { street: 'Sample Street' } },
      { id: 'y', type: 'timed', source: 'system', name: 'Sample St north', segment: { street: 'Sample St' } },
      // Lists of vehicles never answer a report, whatever they are named.
      { id: 'hot', type: 'hot', source: 'system', name: 'Sample Street' }, { id: 'allow', type: 'allow', source: 'system', name: 'Sample Street permits' },
    ];
    expect(linkCandidates(lists, rep({}), '').map((l) => l.id)).toEqual(['y', 'x']);
    expect(linkCandidates(lists, rep({}), 'another').map((l) => l.id)).toEqual(['x']);
  });

  it('finds the list the reported kerb already has', () => {
    const list = (id: string, side: string, o: object = {}) => ({ id, type: 'timed', source: 'system', segment: { street: 'Sample St', fromStreet: 'Example Parade', toStreet: 'Demo Road', side, suburb: 'Testville', subFrom: '', subTo: '', placed: true }, ...o });
    const lists = [list('hot', 'north', { type: 'hot' }), list('own', 'north', { source: 'officer' }), list('bay', 'north', { externalId: 's1:north:2' }), list('n', 'north'), list('s', 'south')];
    const found = (p: Partial<Report>, ls = lists) => { const f = kerbListFor(rep(p), ls); return f && ('choose' in f ? ['choose', ...f.choose.map((l) => l.id)] : [f.list.id, f.sideWrong]); };
    expect(found({})).toEqual(['n', false]);
    expect(found({ kind: 'restrictions', listId: 'bay', listedSide: 'north' })).toEqual(['bay', false]);
    expect(found({ side: 'east' })).toBeNull();
    // Listed south, seen on the north: the north list, or the south one with its side put right.
    const corrected = { listId: 's', listedSide: 'south', side: 'north', sideCorrected: true };
    expect(found(corrected)).toEqual(['n', false]);
    expect(found(corrected, [list('s', 'south')])).toEqual(['s', true]);
    expect(found({ listId: 'hot' })).toEqual(['n', false]);
    // The same street names in another suburb are another kerb, whichever list comes first.
    const inSuburb = (id: string, suburb: string, o: object = {}) => { const l = list(id, 'north', o); return { ...l, segment: { ...l.segment, suburb } }; };
    const here = inSuburb('here', 'TESTVILLE'), away = inSuburb('away', 'Farville'), unsaid = inSuburb('unsaid', '');
    expect([found({}, [away, here]), found({}, [here, away])]).toEqual([['here', false], ['here', false]]);
    expect(found({}, [away])).toBeNull();
    expect(found({ ...corrected, suburb: 'Farville' }, [list('s', 'south'), here])).toEqual(['s', true]);
    // Nothing says which: the manager chooses.
    expect(found({}, [unsaid])).toEqual(['choose', 'unsaid']);
    expect(found({ suburb: null }, [away, here])).toEqual(['choose', 'away', 'here']);
    expect(found({}, [here, inSuburb('twin', 'Testville')])).toEqual(['choose', 'here', 'twin']);
    expect(found({}, [unsaid, here])).toEqual(['here', false]);
    // Another road segment is another kerb too.
    expect(found({ roadSegmentId: '77' }, [inSuburb('r1', 'Testville', { roadSegmentId: '78' }), inSuburb('r2', '', { roadSegmentId: '77' })])).toEqual(['r2', false]);
  });

  it('fills in only the signs the list does not have, and warns before linking a list without them', () => {
    const limit = { kind: 'limit', code: '2P', minutes: 120, days: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '18:00', arrow: 'right' } as const;
    const loading = { kind: 'loading_zone', minutes: 15, days: [1, 2, 3, 4, 5, 6], startTime: '08:00', endTime: '18:00', arrow: 'left' } as const;
    const signs = [limit, loading].map((s) => ({ ...s, days: [...s.days] }));
    const list = { type: 'timed', restrictions: [{ id: 'r', code: '2P', limitMinutes: 120, graceMinutes: 0, days: [1, 2, 3, 4, 5] as (1 | 2 | 3 | 4 | 5)[], allDay: false, startTime: '08:00', endTime: '18:00', description: '' }] };
    const all = signForForm({ data: signs, isError: false });
    expect(all).toMatchObject({ state: 'read', already: [], rows: { restrictions: [{ code: '2P' }], signs: [{ control: 'loading_zone', minutes: '15' }] } });
    const some = signForForm({ data: signs, isError: false }, list);
    expect(some).toMatchObject({ already: [expect.stringContaining('2P')], rows: { restrictions: [], signs: [{ control: 'loading_zone' }] } });
    expect([signForForm({ isError: false }).state, signForForm({ isError: true }).state]).toEqual(['reading', 'failed']);
    expect(linkWarning(list, signs)).toMatch(/^This list does not have: LOADING ZONE/);
    expect(linkWarning(list, [signs[0]!])).toBeNull();
    expect(linkWarning(list, [{ arrow: 'left', green: true }])).toBeNull();
    const ticket = { ...signs[0]!, paid: 'ticket' as const };
    expect(linkWarning(list, [ticket])).toBe('This list has 2P (NO PAYMENT) / Mon-Fri / 0800-1800, but the sign shows 2P TICKET / Mon-Fri / 0800-1800.');
    expect(signForForm({ data: [ticket], isError: false }, list)).toMatchObject({ already: [], rows: { restrictions: [], signs: [] }, differs: [{ id: 'r', fix: { spaceType: 'ticket' } }] });
    expect(linkWarning({ type: 'timed', restrictions: [] }, [])).toMatch(/no restrictions on it/);
    expect(linkWarning({ type: 'permit_zone' }, [{ kind: 'permit', arrow: 'left' }])).toBeNull();
  });
});
