import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BADGE_WORDS, canonicalPlate, isAutoCapturePlate, isBadgeWord, isPlateVariant } from '../src/lib/plate';

const vectors = readFileSync(new URL('./fixtures/plate-readings.tsv', import.meta.url), 'utf8')
  .split('\n')
  .filter((l) => l.trim() && !l.startsWith('#'))
  .map((l) => l.split('\t') as [string, string, string]);

describe('canonicalPlate (shared vectors with the native patrol reader)', () => {
  it.each(vectors)('%s → %s', (raw, canonical) => {
    expect(canonicalPlate(raw)).toBe(canonical);
  });
});

describe('isAutoCapturePlate (shared vectors)', () => {
  it.each(vectors)('%s auto-capture: %s', (raw, _c, auto) => {
    expect(isAutoCapturePlate(canonicalPlate(raw))).toBe(auto === 'yes');
  });
});

describe('isPlateVariant', () => {
  it('treats one OCR slip of the same plate as the same vehicle', () => {
    expect(isPlateVariant('1QR6QX', '1QP6QX')).toBe(true); // R read as P
    expect(isPlateVariant('1QR6QX', '1QD6QX')).toBe(true); // R read as D
    expect(isPlateVariant('EQF8877', 'EQFB877')).toBe(true); // 8 read as B
    expect(isPlateVariant('EQF8877', 'QF8877')).toBe(true); // extra leading character
    expect(isPlateVariant('ABO123', 'AB0123')).toBe(true);
  });
  it('keeps different vehicles apart', () => {
    expect(isPlateVariant('1QR6QX', '3QF90T')).toBe(false);
    expect(isPlateVariant('ZQF907', '5QX5QZ')).toBe(false);
    expect(isPlateVariant('ABC123', 'ABC789')).toBe(false);
  });
});

describe('BADGE_WORDS', () => {
  it('matches the native list in PlateRules.java', () => {
    const java = readFileSync(new URL('../android/app/src/main/java/au/techcorp/platewatch/PlateRules.java', import.meta.url), 'utf8');
    const block = java.slice(java.indexOf('BADGE_WORDS = {'), java.indexOf('};', java.indexOf('BADGE_WORDS = {')));
    expect([...block.matchAll(/"([A-Z]+)"/g)].map((m) => m[1])).toEqual(BADGE_WORDS);
  });
  it('only holds words of five letters or more', () => {
    for (const w of BADGE_WORDS) expect(w.length).toBeGreaterThanOrEqual(5);
  });
  it('flags badge readings, not plates', () => {
    expect(isBadgeWord('NISSAN')).toBe(true);
    expect(isBadgeWord('ENISSAN')).toBe(true);
    expect(isBadgeWord('1QR6QX')).toBe(false);
  });
});
