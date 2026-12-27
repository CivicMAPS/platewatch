import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BADGE_WORDS, canonicalPlate, droppedEdge, extractPlateCandidates, isAutoCapturePlate, isBadgeWord, isPlateVariant, leadingGlyphVariant, plateTokens, reviewReadings, stateFormatFix, stateReading } from '../src/lib/plate';

const vectors = readFileSync(new URL('./fixtures/plate-readings.tsv', import.meta.url), 'utf8')
  .split('\n')
  .filter((l) => l.trim() && !l.startsWith('#'))
  .map((l) => l.split('\t') as [string, string, string, string?]);
/** A row with a state (fourth column) is the single-capture review with that detected state (3.2). */
const reviewed = (raw: string, state?: string) => {
  if (!state) return canonicalPlate(raw);
  const read = extractPlateCandidates(raw);
  return reviewReadings(read[0] ?? '', read, state, raw).plate;
};

describe('canonicalPlate (shared vectors with the native patrol reader)', () => {
  it.each(vectors)('%s → %s', (raw, canonical, _a, state) => {
    expect(reviewed(raw, state)).toBe(canonical);
  });
});

describe('isAutoCapturePlate (shared vectors)', () => {
  it.each(vectors)('%s auto-capture: %s', (raw, _c, auto, state) => {
    expect(isAutoCapturePlate(reviewed(raw, state))).toBe(auto === 'yes');
  });
});

describe('field test 2026-12-07 item 3: OCR parser accuracy', () => {
  it('3.1 folds accents before tokenising, so an accent never splits the plate', () => {
    expect(extractPlateCandidates('UVR7Ö5')[0]).toBe('UVR705');
    expect(extractPlateCandidates('1ŽZ3ČL')[0]).toBe('1ZZ3CL');
    expect(extractPlateCandidates('İEAQ718')[0]).toBe('1EAQ718');
    expect(plateTokens('VIC UVR7Ö5')).toEqual(['UVR7O5']);
  });

  it('3.2 the state format fix becomes primary and the reading as read stays a variant', () => {
    expect(reviewReadings('10Y3HW', ['10Y3HW', '10Y3'], 'VIC', '10Y3 HW')).toEqual({ plate: '1OY3HW', candidates: ['1OY3HW', '10Y3HW', '10Y3'] });
    expect(reviewReadings('S986ADJU', ['S986ADJU'], 'SA', 'S986aDJU')).toEqual({ plate: 'S986DJU', candidates: ['S986DJU', 'S986ADJU'] });
    // Only the detected state's formats.
    expect(stateFormatFix('10Y3HW', 'NSW')).toBeNull();
    expect(stateFormatFix('S986aDJU', 'VIC')).toBeNull();
    // Without the lower-case glyph there are four ways to drop one letter: none is chosen.
    expect(stateFormatFix('S986ADJU', 'SA')).toBeNull();
    // Never an all-letter custom plate, never a reading that fits as read.
    expect(stateFormatFix('ALLPACE', 'VIC')).toBeNull();
    expect(stateFormatFix('1OY3HW', 'VIC')).toBeNull();
  });

  it('8 Dec item 2: up to 2 swaps; the fix is primary and the raw read a variant (IPJ50D, 2EN393, 10Y3HW)', () => {
    expect(stateFormatFix('IPJ50D', 'VIC')).toBe('1PJ5OD');
    expect(stateFormatFix('2EN393', 'VIC')).toBe('ZEN393');
    expect(stateFormatFix('10Y3HW', 'VIC')).toBe('1OY3HW');
    expect(stateReading('IPJ50D', 'VIC')).toBe('1PJ5OD');
    // Without a state it fits the QLD ABC12D format as read.
    expect(stateReading('IPJ50D', undefined)).toBe('IPJ50D');
    expect(reviewReadings('IPJ50D', ['IPJ50D'], 'VIC', 'IPJ50D')).toEqual({ plate: '1PJ5OD', candidates: ['1PJ5OD', 'IPJ50D'] });
    // A reading that clean-up changed before the state was known is found again in the raw text.
    expect(reviewReadings('1OY3HW', ['1OY3HW'], 'VIC', '1OY3HW')).toEqual({ plate: '1OY3HW', candidates: ['1OY3HW'] });
    // Field test 15/12/2026 (02a): T or 7 leading a VIC 1AB2CD plate is its 1 (7AB2CD is not issued).
    expect(reviewReadings('7DD2DS', ['7DD2DS'], 'VIC', 'TDD2DS').plate).toBe('1DD2DS');
    // Patrol: the native reading is already fixed; the raw read stays a variant.
    expect(reviewReadings('ZEN393', ['ZEN393', '2EN393'], 'VIC', 'VIC 2EN393')).toEqual({ plate: 'ZEN393', candidates: ['ZEN393', '2EN393'] });
    expect(reviewReadings('2EN393', ['2EN393'], 'VIC', 'VIC 2EN393').plate).toBe('ZEN393');
    // Three swaps: left for the officer. Custom all-letter plates are untouched.
    expect(stateFormatFix('I0J50D', 'VIC')).toBeNull();
    expect(stateFormatFix('ALLPACE', 'VIC')).toBeNull();
  });

  it('3.3 a 7-character reading with a leading I, İ, 1, Y or L shows its 6-character variant', () => {
    expect(reviewReadings('1EAQ718', ['1EAQ718'], 'VIC', 'IEAQ:718')).toEqual({ plate: 'EAQ718', candidates: ['EAQ718', 'IEAQ718', '1EAQ718'] });
    expect(reviewReadings('1EAQ718', ['1EAQ718'], 'NSW', 'IEAQ:718').candidates).toEqual(['1EAQ718', 'EAQ718']);
    for (const r of ['IEAQ718', 'İEAQ718', '1EAQ718', 'YEAQ718', 'LEAQ718']) expect(leadingGlyphVariant(r)).toBe('EAQ718');
    expect(leadingGlyphVariant('EAQ718')).toBeNull();
    expect(leadingGlyphVariant('XEAQ718')).toBeNull();
  });
});

describe('a leading L, I, 1, E or T before a VIC plate (owner decision 21/12/2026)', () => {
  it('makes the shortened reading primary and keeps the reading as read', () => {
    expect(reviewReadings('1ABC123', ['1ABC123'], 'VIC', '1ABC123')).toEqual({ plate: 'ABC123', candidates: ['ABC123', '1ABC123'] });
    expect(reviewReadings('ABC123', ['ABC123'], 'VIC', '1ABC123').plate).toBe('ABC123');
  });
  it('leaves other states, other lengths and rests that need a correction', () => {
    expect(droppedEdge('1ABC123', 'WA')).toBeNull();
    expect(droppedEdge('1ABC123', undefined)).toBeNull();
    expect(droppedEdge('1AB2CD', 'VIC')).toBeNull();
    expect(droppedEdge('TABC12B', 'VIC')).toBeNull();
  });
  it('never drops it from a plate on a hot list', () => {
    const listed = (p: string) => p === '1ABC123';
    expect(reviewReadings('1ABC123', ['1ABC123'], 'VIC', '1ABC123', listed).plate).toBe('1ABC123');
    // Shortened by the patrol reader before it was listed, or with both plates listed (PR #183 review).
    expect(reviewReadings('ABC123', ['ABC123'], 'VIC', '1ABC123', listed).plate).toBe('1ABC123');
    expect(reviewReadings('ABC123', ['ABC123'], 'VIC', '1ABC123', () => true)).toEqual({ plate: '1ABC123', candidates: ['1ABC123', 'ABC123'] });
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

describe('sign text (field log 27/12/2026)', () => {
  it('offers no plate from ZOOM-ZOOM or a misread VICTORIA, and keeps the plate beside it', () => {
    expect(extractPlateCandidates('200M-Z00M')).toEqual([]);
    expect(extractPlateCandidates('1CTORA')).toEqual([]);
    expect(extractPlateCandidates('1QR 6QX\n1CTORA')[0]).toBe('1QR6QX');
    expect(extractPlateCandidates('1CT 0RA')[0]).toBe('1CT0RA');
  });

  it('drops only the sign words when they share a line with the plate (PR #194 review)', () => {
    for (const line of ['1QR 6QX 200M-Z00M', '200M-Z00M 1QR 6QX', 'V1CT0RIA 1QR 6QX', '1QR 6QX 1CTORA']) {
      const read = extractPlateCandidates(line);
      expect(read[0]).toBe('1QR6QX');
      for (const t of read) expect(['1QR6QX', '1QR', '6QX']).toContain(t);
    }
    // A whole VICTORIA goes before its clipped end, so its V never joins the plate.
    for (const line of ['A12 BC V 1CT ORIA', 'V 1CT ORIA A12 BC', 'A12 BC V1CTORIA']) {
      const read = extractPlateCandidates(line);
      expect(read[0]).toBe('A12BC');
      expect(read).not.toContain('A12BCV');
      expect(read).not.toContain('VA12BC');
    }
    // Letters that look like a state code stay in the plate beside a slogan.
    expect(extractPlateCandidates('VIC 1 SA 2CD ZOOM-ZOOM')[0]).toBe('1SA2CD');
    // Nothing is joined across the words taken out.
    expect(extractPlateCandidates('1QR 200M-Z00M 6QX')).not.toContain('1QR6QX');
  });
});

describe('BADGE_WORDS', () => {
  it('matches the native list in PlateRules.java', () => {
    const java = readFileSync(new URL('../android/app/src/main/java/au/com/civicmaps/platewatch/PlateRules.java', import.meta.url), 'utf8');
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

const lineVectors = readFileSync(new URL('./fixtures/plate-lines.tsv', import.meta.url), 'utf8')
  .split('\n')
  .filter((l) => l.trim() && !l.startsWith('#'))
  .map((l) => l.split('\t') as [string, string]);

describe('plateTokens (shared vectors with the native reader)', () => {
  it.each(lineVectors)('%s → "%s"', (line, chars) => {
    expect(plateTokens(line).join('')).toBe(chars ?? '');
  });
});

describe('review 30/11/2026', () => {
  it('a badge misread with look-alikes is never a plate', () => {
    expect(extractPlateCandidates('T0Y0TA')).toEqual([]);
    expect(isAutoCapturePlate(canonicalPlate('T0Y0TA'))).toBe(false);
  });
  it('keeps a state-like token that belongs to the registration', () => {
    expect(extractPlateCandidates('ACT 123')[0]).toBe('ACT123');
    expect(extractPlateCandidates('VIC 1AB 2CD')[0]).toBe('1AB2CD');
  });
  it('a full state name is never split into plate candidates', () => {
    expect(extractPlateCandidates('NEW SOUTH WALES')).toEqual([]);
    const beside = extractPlateCandidates('NEW SOUTH WALES\n1AB 2CD');
    expect(beside[0]).toBe('1AB2CD');
    expect(beside.some((c) => /NEW|SOUTH|WALES/.test(c))).toBe(false);
  });
  it('reads a hyphen after the state code like the native reader', () => {
    expect(extractPlateCandidates('VIC-1AB2CD')[0]).toBe('1AB2CD');
  });
});
