import { describe, expect, it } from 'vitest';
import { councilToday } from '../console-app/src/features/sightings/sightingsLogic';
import { filterTags, ofKind, removalLine, removalProblem, tagCounts, tagLine, tagPlace, withoutSighting, type Tag } from '../console-app/src/features/tags/tagLogic';

const tag = (o: Partial<Tag>): Tag => ({
  key: 'SMK001', plate: 'SMK001', kind: 'disability', where: null, permit: null, source: null, createdAt: 1, confirmedDay: null,
  officerNumber: '9001', sourceScanId: null, hasSighting: false, removedAt: null, removedBy: null, removalReason: null, removalNote: null, ...o,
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

  it('lists one tag type, or all', () => {
    const tags = [tag({ key: 'A' }), tag({ key: 'B', kind: 'emergency' }), tag({ key: 'C', removedAt: 5 })];
    expect(ofKind(tags, 'disability').map((t) => t.key)).toEqual(['A', 'C']);
    expect(tagCounts(ofKind(tags, 'disability'))).toEqual({ active: 1, removed: 1, all: 2 });
    expect(ofKind(tags, null)).toBe(tags);
  });

  it('opens the council day of a tag, not the UTC day', () => {
    // 1 Jan 2027, 00:30 in Melbourne is still 31 Dec in UTC; 23:59 is the same council day.
    expect(councilToday('Australia/Melbourne', Date.parse('2027-01-01T00:30:00+11:00'))).toBe('2027-01-01');
    expect(councilToday('Australia/Melbourne', Date.parse('2027-01-01T23:59:59+11:00'))).toBe('2027-01-01');
  });

  it('says why there is no sighting to open', () => {
    expect(withoutSighting(tag({ source: 'manual', where: { rpa: '9' } }))).toMatch(/by hand at the vehicle/);
    expect(withoutSighting(tag({ source: 'manual' }))).toMatch(/by hand on the handset/);
    expect(withoutSighting(tag({ sourceScanId: 'gone' }))).toMatch(/^The sighting it came from is no longer held/);
    // A permit added at the vehicle names its scan: corrected to another plate, or not sent yet (review on #207).
    expect(withoutSighting(tag({ source: 'manual', where: { rpa: '9' }, sourceScanId: 'gone' }))).toMatch(/^Added by hand at the vehicle\. The sighting it came from is no longer held/);
    expect(withoutSighting(tag({}))).toMatch(/No sighting was recorded/);
  });

  it('needs a reason, and a note for Other', () => {
    expect(removalProblem('', '')).toMatch(/reason/);
    expect(removalProblem('other', '  ')).toMatch(/note/);
    expect(removalProblem('other', 'sold')).toBeNull();
    expect(removalProblem('permit_invalid', '')).toBeNull();
  });
});
