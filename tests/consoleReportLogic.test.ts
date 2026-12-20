import { describe, expect, it } from 'vitest';
import {
  alsoReported, closeProblem, filterReports, linkCandidates, outcomeLine, reportCounts, segmentKey, sideText, streetKey, type Report,
} from '../console-app/src/features/reports/reportLogic';

// Decision 3c/3d: the console's Lists › Reports page. Made-up streets only.
const rep = (p: Partial<Report>): Report => ({
  id: 'r1', kind: 'missing_list', officerNumber: '4471', listId: null, displayId: null, street: 'Sample Street', fromStreet: 'Demo Rd', toStreet: 'Example Pde',
  suburb: 'Testville', listedSide: null, side: 'north', sideCorrected: false, note: null, location: null, reportedAt: 1, receivedAt: 1, status: 'open',
  resolvedAt: null, resolvedBy: null, publishedListId: null, publishedListName: null, closeReason: null, closeNote: null, ...p,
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
      { id: 'x', source: 'system', name: 'Another Street', segment: { street: 'Another Street' } },
      { id: 'mine', source: 'officer', name: 'Sample Street (mine)', segment: { street: 'Sample Street' } },
      { id: 'y', source: 'system', name: 'Sample St north', segment: { street: 'Sample St' } },
    ];
    expect(linkCandidates(lists, rep({}), '').map((l) => l.id)).toEqual(['y', 'x']);
    expect(linkCandidates(lists, rep({}), 'another').map((l) => l.id)).toEqual(['x']);
  });
});
