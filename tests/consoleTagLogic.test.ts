import { describe, expect, it } from 'vitest';
import { filterTags, removalLine, removalProblem, tagCounts, tagLine, tagPlace, type Tag } from '../console-app/src/features/tags/tagLogic';

const tag = (o: Partial<Tag>): Tag => ({
  key: 'SMK001', plate: 'SMK001', kind: 'disability', where: null, permit: null, source: null, createdAt: 1, confirmedDay: null,
  officerNumber: '9001', sourceScanId: null, removedAt: null, removedBy: null, removalReason: null, removalNote: null, ...o,
});
const REASONS = { permit_invalid: 'Permit no longer valid', other: 'Other' };

describe('new console tag logic (same as the current console)', () => {
  it('shows a resident permit by council and RPA, else its street', () => {
    expect(tagLine(tag({ kind: 'permit', where: { council: 'Port Phillip', rpa: '09', street: 'Smoke St' } }))).toBe('Resident permit · Port Phillip RPA 09');
    expect(tagPlace(tag({ kind: 'permit', where: { council: 'Port Phillip', street: 'Smoke St' } }))).toBe('Port Phillip Smoke St');
  });

  it('shows a visitor permit with its area and expiry', () => {
    expect(tagLine(tag({ kind: 'visitor', where: { council: 'copp', rpa: '25', street: 'Smith Street' }, permit: { number: 'V1', expires: '2027-01-31' } }))).toBe('Visitor permit · copp RPA 25 · V1 · exp 2027-01-31');
  });

  it('adds the permit details of a permit added at the vehicle or on the handset', () => {
    const permit = { state: 'VIC', number: 'P123', validFrom: '2026-01-01', expires: '2027-01-01' };
    expect(tagPlace(tag({ kind: 'permit', source: 'manual', where: { council: 'Port Phillip', rpa: '9' }, permit }))).toBe('Port Phillip RPA 9 · VIC · P123 · from 2026-01-01 · exp 2027-01-01 · added at the vehicle');
    expect(tagLine(tag({ kind: 'px2', source: 'manual', permit: { state: 'NSW', number: 'X9' } }))).toBe('PX2 permit · NSW · X9 · added on handset');
    expect(tagLine(tag({ kind: 'emergency' }))).toBe('Emergency services');
    expect(tagLine(tag({ kind: 'future_kind' }))).toBe('future_kind');
  });

  it('reads console and handset removals', () => {
    expect(removalLine(tag({ removedAt: 2, removalReason: 'other', removalNote: 'sold', removedBy: 'Sam (1)' }), REASONS)).toBe('Other — sold · Sam (1)');
    expect(removalLine(tag({ removedAt: 2, removalReason: 'not_confirmed', removedBy: 'officer 9001' }), REASONS)).toBe('Not confirmed at a vehicle check · officer 9001');
  });

  it('filters by Show and by plate whatever its spacing, or by words', () => {
    const tags = [tag({ key: 'A', plate: 'ABC 123' }), tag({ key: 'B', plate: 'XYZ789', kind: 'emergency', removedAt: 5, removalReason: 'permit_invalid' })];
    expect(tagCounts(tags)).toEqual({ active: 1, removed: 1, all: 2 });
    expect(filterTags(tags, '', 'active').map((t) => t.key)).toEqual(['A']);
    expect(filterTags(tags, '', 'removed').map((t) => t.key)).toEqual(['B']);
    expect(filterTags(tags, 'abc123', 'all').map((t) => t.key)).toEqual(['A']);
    expect(filterTags(tags, 'emergency', 'all').map((t) => t.key)).toEqual(['B']);
    expect(filterTags(tags, 'no longer valid', 'all', REASONS).map((t) => t.key)).toEqual(['B']);
  });

  it('needs a reason, and a note for Other', () => {
    expect(removalProblem('', '')).toMatch(/reason/);
    expect(removalProblem('other', '  ')).toMatch(/note/);
    expect(removalProblem('other', 'sold')).toBeNull();
    expect(removalProblem('permit_invalid', '')).toBeNull();
  });
});
