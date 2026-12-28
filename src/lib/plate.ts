/**
 * Number plate normalisation and matching keys.
 *
 * - `normalisePlate`: what we display/store — uppercase A–Z/0–9 only.
 * Exact keys preserve letters and digits. Shape substitutions are review-only.
 */

const STRICT_MAP: Record<string, string> = { O: '0', Q: '0', I: '1' };
/**
 * OCR look-alike classes (WF-S28 OQ28-1): every member of a class is a look-alike of every other.
 * 0·O·Q·D, 1·I·L, 8·B, 5·S, 2·Z, 6·G, 7·T, V·U; owner decision 23/11/2026 adds R·P (the field
 * misread 1QP6QX / 1QR6QX) and the proposed A·4, F·E, N·M. D stays in the 0 class, so P/R are not
 * look-alikes of 0/O/Q/D. Mirrored in PlateRules.java LOOSE; shared vectors in
 * tests/fixtures/plate-lookalikes.tsv.
 */
const LOOSE_MAP: Record<string, string> = {
  ...STRICT_MAP,
  D: '0',
  B: '8',
  S: '5',
  Z: '2',
  G: '6',
  L: '1',
  T: '7',
  U: 'V',
  P: 'R',
  '4': 'A',
  E: 'F',
  M: 'N',
};

export const PLATE_MIN = 1;
export const PLATE_MAX = 10;

export function normalisePlate(input: string): string {
  return foldAccents(input)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/**
 * Field test 2026-12-07 item 3.1 (owner): accented glyphs ML Kit returns for plate characters
 * (UVR7Ö5, 1ŽZ3ČL) are the plain letter: İ→I, then NFKD and combining marks stripped. Applied
 * before a line is split into tokens, so an accent never splits a plate. Mirrored in
 * PlateRules.fold.
 */
export function foldAccents(input: string): string {
  return input.replace(/İ/g, 'I').normalize('NFKD').replace(/\p{M}/gu, '');
}

function mapChars(plate: string, map: Record<string, string>): string {
  let out = '';
  for (const ch of plate) out += map[ch] ?? ch;
  return out;
}

export function plateKey(input: string): string {
  return normalisePlate(input);
}

export function looseKey(input: string): string {
  return mapChars(normalisePlate(input), LOOSE_MAP);
}

export function isValidPlate(input: string): boolean {
  const p = normalisePlate(input);
  return p.length >= PLATE_MIN && p.length <= PLATE_MAX;
}

export type MatchStrength = 'exact' | 'possible' | 'none';

export function comparePlates(a: string, b: string): MatchStrength {
  if (plateKey(a) === plateKey(b)) return 'exact';
  if (looseKey(a) === looseKey(b)) return 'possible';
  return 'none';
}

/* ───────────── Plate formats and reading clean-up ─────────────
 * Mirrored in android/.../PlateRules.java (native patrol). Both run the shared vectors in
 * tests/fixtures/plate-readings.tsv, so keep the two implementations in step.
 */

/**
 * General-issue serial formats (D digit, L letter), in priority order: Victoria first, then
 * interstate plates often seen in Victoria (NSW, QLD, WA, SA).
 */
export const PLATE_FORMATS = ['DLLDLL', 'LLLDDD', 'LLDDLL', 'LLLDDL', 'DDDLLL', 'DLLLDDD', 'LDDDLLL'] as const;

/**
 * Letters text recognition returns for a digit (ML Kit reads a 1 as I and a 6 as G inside
 * a run of letters). Only applied at positions where the format needs a digit. Letter
 * positions are never changed, so O and 0 stay distinct as described in the README.
 */
const LETTER_AS_DIGIT: Record<string, string> = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', G: '6', B: '8', T: '7' };
/** Glyphs read for the VIC triangle between the groups of a 1AB▼2CD plate. */
const EMBLEM_GLYPHS = new Set(['X', 'V', 'Y']);
/** Glyphs read for the plate's edge or a dealer frame beside the characters. */
const EDGE_GLYPHS = new Set(['E', 'I', 'L', 'J', '1']);
const MAX_FORMAT_FIXES = 2;
/**
 * Vehicle badge and dealer words read off the car body. Format clean-up would otherwise bend them
 * into plates (field log 30/11/2026: NISSAN → NI55AN, TOYOTA → 7OY0TA, auto-captured and matched as
 * re-sightings). A reading containing one is left as read, so it has no digit and is never
 * auto-captured. Five letters or more, so a real plate is very unlikely to contain one.
 * Mirrored in PlateRules.java BADGE_WORDS.
 */
export const BADGE_WORDS = [
  'NISSAN', 'TOYOTA', 'HOLDEN', 'MAZDA', 'HONDA', 'SUBARU', 'SUZUKI', 'HYUNDAI', 'ISUZU', 'MITSUBISHI',
  'LEXUS', 'VOLVO', 'SKODA', 'TESLA', 'HAVAL', 'PEUGEOT', 'RENAULT', 'CITROEN', 'PORSCHE', 'JAGUAR',
  'CHERY', 'DODGE', 'INFINITI', 'GENESIS', 'CUPRA', 'POLESTAR', 'VOLKSWAGEN', 'MERCEDES', 'CHEVROLET', 'CHRYSLER',
  'COROLLA', 'CAMRY', 'HILUX', 'PRADO', 'YARIS', 'KLUGER', 'LANDCRUISER', 'RANGER', 'EVEREST',
  'NAVARA', 'XTRAIL', 'PATROL', 'QASHQAI', 'OUTLANDER', 'TRITON', 'PAJERO', 'FORESTER', 'OUTBACK',
  'IMPREZA', 'COMMODORE', 'COLORADO', 'TUCSON', 'SPORTAGE', 'CERATO', 'SORENTO',
  'TIGUAN', 'AMAROK', 'CIVIC', 'ACCORD', 'HYBRID', 'TURBO', 'DIESEL', 'SPORT', 'MOTORS', 'AUTOS',
];

/**
 * State of registration printed on the plate (owner direction 30/11/2026): the only plate words
 * kept, to pre-fill the registration state. Short codes count only as a whole word; full names
 * also inside a slogan line (VICTORIA - THE EDUCATION STATE). Mirrored in PlateRules.java.
 */
export const PLATE_STATE_CODES = ['NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'ACT', 'NT'] as const;
const STATE_NAMES: Record<string, (typeof PLATE_STATE_CODES)[number]> = {
  NEWSOUTHWALES: 'NSW', VICTORIA: 'VIC', QUEENSLAND: 'QLD', SOUTHAUSTRALIA: 'SA', WESTERNAUSTRALIA: 'WA',
  TASMANIA: 'TAS', AUSTRALIANCAPITALTERRITORY: 'ACT', NORTHERNTERRITORY: 'NT',
};

const isStateCode = (t: string | undefined) => (PLATE_STATE_CODES as readonly string[]).includes(t ?? '');
const linePieces = (line: string) => foldAccents(line).toUpperCase().split(/[\s\-–—]+/).map((t) => t.replace(/[^A-Z0-9]/g, '')).filter(Boolean);

/**
 * The pieces [from, to) that are one registration in a general-issue format, when the line has nothing
 * else but a state code at either end: all of 1 SA 2CD and SA 12 BC, the last three of VIC 1 SA 2CD.
 */
function registrationSpan(all: readonly string[]): [number, number] | null {
  const n = all.length, first = isStateCode(all[0]) ? 1 : 0, last = isStateCode(all[n - 1]) ? n - 1 : n;
  const spans: [number, number][] = [[0, n], [first, n], [0, last], [first, last]];
  return spans.find(([from, to]) => fitsPlateFormat(all.slice(from, to).join(''))) ?? null;
}

/** The state of registration named in a line of plate text, or ''. Letters of the registration name none (1 SA 2CD). */
export function plateState(line: string): string {
  const all = linePieces(line), whole = registrationSpan(all);
  if (whole) return [...all.slice(0, whole[0]), ...all.slice(whole[1])][0] ?? '';
  const tokens = line.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  for (const t of tokens) if ((PLATE_STATE_CODES as readonly string[]).includes(t)) return t;
  const joined = normalisePlate(line);
  for (const [name, code] of Object.entries(STATE_NAMES)) if (joined.includes(name)) return code;
  return '';
}

/** True when the line holds a full state name (a state or slogan line, never plate characters). */
function hasStateName(line: string): boolean {
  const joined = normalisePlate(line);
  return Object.keys(STATE_NAMES).some((name) => joined.includes(name));
}

/**
 * The plate characters of a line of plate text, as tokens: separated at spaces and hyphens, a
 * state code beside the characters dropped (VIC 1AB 2CD, VIC-1AB2CD → 1AB 2CD). A line naming a
 * state in full (NEW SOUTH WALES, a slogan) has none. When dropping the code leaves only digits,
 * the code is part of the registration (ACT 123) and is kept; a Tasmanian A12BC keeps its own five
 * characters (TAS A12BC → A12BC). Letters that complete a general-issue registration are never taken
 * for a code (1 SA 2CD, SA 12 BC). A code on its own is not plate characters.
 * Mirrored in PlateRules.plateCharacters; shared vectors in tests/fixtures/plate-lines.tsv.
 */
export function plateTokens(line: string): string[] {
  line = foldAccents(line);
  if (hasStateName(line)) return [];
  const all = linePieces(line), whole = registrationSpan(all);
  if (whole) return all.slice(...whole);
  const kept = all.filter((t) => !(PLATE_STATE_CODES as readonly string[]).includes(t));
  return kept.length && kept.length < all.length && /^\d+$/.test(kept.join('')) ? all : kept;
}

/**
 * Tesla's boot badge (MODEL 3), which has no make in it: read as a plate on patrol, with a timer started
 * (field log 29/12/2026). Whole readings only, look-alikes too. Mirrored in PlateRules.TESLA_MODEL.
 */
const TESLA_MODEL = new Set(['MODEL', 'MODEL3', 'MODELY', 'MODELS', 'MODELX'].map(looseKey));

const ZOOM_SLOGAN = looseKey('ZOOMZOOM');
const VICTORIA_LOOSE = looseKey('VICTORIA');
/** VICTORIA with its V lost, and perhaps its second I (1CTORA). */
const VICTORIA_CLIPPED = /^1C70R1?A$/;

/**
 * True for sign text that patrol read as a plate (field log 27/12/2026): Mazda's ZOOM-ZOOM (200M-Z00M)
 * and the VICTORIA of a plate or its frame, also in OCR look-alikes. A clipped VICTORIA has the shape
 * of a VIC plate (1CT 0RA), so it counts only as read with at most one digit: a real 1CT 0RA read
 * with its zero is still a plate, and so is V1CTOR. Mirrored in PlateRules.signText.
 */
export function isSignText(input: string): boolean {
  return isWholeSignText(input) || isClippedSignText(input);
}

function isWholeSignText(input: string): boolean {
  const loose = looseKey(normalisePlate(input));
  return loose.includes(ZOOM_SLOGAN) || loose.includes(VICTORIA_LOOSE);
}

function isClippedSignText(input: string): boolean {
  const p = normalisePlate(input);
  return VICTORIA_CLIPPED.test(looseKey(p)) && p.replace(/\D/g, '').length <= 1;
}

/**
 * True when the reading contains a vehicle badge or dealer word (see BADGE_WORDS), also when read
 * with OCR look-alikes (T0Y0TA), or is sign text: neither must become a plate.
 */
export function isBadgeWord(input: string): boolean {
  const p = normalisePlate(input);
  const loose = looseKey(p);
  return isSignText(p) || TESLA_MODEL.has(loose) || BADGE_WORDS.some((w) => p.includes(w) || loose.includes(looseKey(w)));
}

function fitFormat(p: string, maxFixes = MAX_FORMAT_FIXES): string | null {
  let best: { out: string; fixes: number } | null = null;
  for (const format of PLATE_FORMATS) {
    if (format.length !== p.length) continue;
    let out = '';
    let fixes = 0;
    for (let i = 0; i < p.length && out.length === i; i++) {
      const c = p[i]!;
      const digit = c >= '0' && c <= '9';
      if (format[i] === 'L') {
        if (!digit) out += c;
      } else if (digit) out += c;
      else if (LETTER_AS_DIGIT[c]) {
        out += LETTER_AS_DIGIT[c];
        fixes++;
      }
    }
    // Ties go to the earlier (local) format.
    if (out.length === p.length && fixes <= maxFixes && (!best || fixes < best.fixes)) best = { out, fixes };
  }
  return best?.out ?? null;
}

/**
 * Clean up a plate reading using Australian plate formats. A reading that fits a format is
 * kept, with letters at digit positions corrected (IQR6QX → 1QR6QX). A reading that fits
 * none is retried without the VIC triangle (1QRX6QX → 1QR6QX) or without an edge character
 * picked up from the plate frame (EQXS987 → QXS987); the shortened reading must then fit a
 * format exactly, so sign words are not bent into plates. Anything else is returned as read:
 * personalised plates do not follow a format and the officer always confirms the reading.
 */
export function canonicalPlate(input: string): string {
  const p = normalisePlate(input);
  if (p.length < 5 || p.length > 8 || isBadgeWord(p)) return p;
  // Owner decision 2026-12-06: an all-letter reading is a custom plate as read (EGLEYE), never
  // turned into digits (VICTOR became VIC70R, BOLLEO became 8OL1EO in the 5 Dec field test).
  if (!/\d/.test(p)) return p;
  const direct = fitFormat(p);
  if (direct) return direct;
  if (p.length === 7 && EMBLEM_GLYPHS.has(p[3]!)) {
    const fit = fitFormat(p.slice(0, 3) + p.slice(4), 0);
    if (fit) return fit;
  }
  const trimmed = new Set<string>();
  if (EDGE_GLYPHS.has(p[0]!)) {
    const fit = fitFormat(p.slice(1), 0);
    if (fit) trimmed.add(fit);
  }
  if (EDGE_GLYPHS.has(p[p.length - 1]!)) {
    const fit = fitFormat(p.slice(0, -1), 0);
    if (fit) trimmed.add(fit);
  }
  return trimmed.size === 1 ? [...trimmed][0]! : p;
}

/**
 * Field test 2026-12-07 item 3.2 (owner): the general-issue formats of a state, for the state
 * format fix: VIC 1AB2CD and SA S123ABC. Field test 2026-12-08 item 2 adds the older VIC ABC123
 * (ZEN393 read as 2EN393). Mirrored in PlateRules.STATE_FORMATS.
 */
const STATE_FORMATS: Record<string, readonly string[]> = { VIC: ['DLLDLL', 'LLLDDD'], SA: ['LDDDLLL'] };
/**
 * Look-alike swaps of the state format fix (8 Dec, up to 2): a digit read at a letter position
 * (0→O, 1→I, 2→Z) and a letter read at a digit position (as LETTER_AS_DIGIT, but D is a plate
 * letter here: IPJ50D must not fit ABC123 as IPJ500 beside 1PJ5OD). 5→S, 8→B, 6→G are not swapped
 * at letter positions: 1UA55E is a real plate. Mirrored in PlateRules.java.
 */
const DIGIT_AS_LETTER: Record<string, string> = { '0': 'O', '1': 'I', '2': 'Z' };
const STATE_LETTER_AS_DIGIT: Record<string, string> = { O: '0', Q: '0', I: '1', L: '1', Z: '2', S: '5', G: '6', B: '8', T: '7' };
export const MAX_STATE_SWAPS = 2;

/** Glyphs read for a plate's left edge before a complete VIC plate (owner decision 21/12/2026). */
const DROPPED_EDGE = new Set(['L', 'I', '1', 'E', 'T']);

/**
 * Owner decision 21/12/2026: a leading L, I, 1, E or T is dropped when the remaining 6 characters
 * are a VIC format as they stand (LABC123 and 1ABC123 → ABC123). Null when it does not apply.
 * 1ABC123 is also a WA plate: a state printed on the plate decides, and with none read the reading
 * as read is kept beside it and the capture goes to the officer (reviewConfidence.ts). Mirrored in
 * PlateRules.droppedEdge.
 */
export function droppedEdge(reading: string, state: string | undefined): string | null {
  if ((state ?? '').toUpperCase() !== 'VIC') return null;
  const p = normalisePlate(reading);
  if (p.length !== 7 || !DROPPED_EDGE.has(p[0]!) || isBadgeWord(p)) return null;
  const rest = p.slice(1);
  if (!STATE_FORMATS.VIC!.some((f) => fitStateFormat(rest, f)?.fixes === 0)) return null;
  return issuedSeries(rest, state) ?? rest;
}

function fitStateFormat(p: string, format: string): { out: string; fixes: number } | null {
  if (p.length !== format.length) return null;
  let out = '';
  let fixes = 0;
  for (let i = 0; i < p.length; i++) {
    const c = p[i]!;
    const digit = c >= '0' && c <= '9';
    if (format[i] === 'L') {
      if (!digit) out += c;
      else if (DIGIT_AS_LETTER[c]) { out += DIGIT_AS_LETTER[c]; fixes++; }
      else return null;
    } else if (digit) out += c;
    else if (STATE_LETTER_AS_DIGIT[c]) { out += STATE_LETTER_AS_DIGIT[c]; fixes++; }
    else return null;
  }
  return fixes <= MAX_STATE_SWAPS ? { out, fixes } : null;
}

/**
 * 3.2 / 8 Dec item 2: the reading (as read, before canonicalPlate) corrected to the format of the
 * detected state, when exactly one state format fits within up to 2 look-alike swaps (IPJ50D →
 * 1PJ5OD, 2EN393 → ZEN393, 10Y3 HW → 1OY3HW), or a stray lower-case glyph among capitals dropped
 * (S986aDJU → S986DJU). Null when the reading already fits, when no or several corrections fit, or
 * for an all-letter reading (a custom plate, never converted). Mirrored in PlateRules.stateFix.
 */
export function stateFormatFix(reading: string, state: string | undefined): string | null {
  const formats = STATE_FORMATS[(state ?? '').toUpperCase()];
  if (!formats) return null;
  const folded = foldAccents(reading).replace(/[^A-Za-z0-9]/g, '');
  const p = folded.toUpperCase();
  if (!/\d/.test(p) || !/[A-Z]/.test(p) || isBadgeWord(p)) return null;
  // Field test 15/12/2026: a VIC reading that fits as read can still be outside the issued series.
  if (formats.some((f) => fitStateFormat(p, f)?.fixes === 0)) return issuedSeries(p, state);
  const edge = droppedEdge(p, state);
  if (edge) return edge;
  const tries = [p];
  if (/[A-Z]/.test(folded)) for (let i = 0; i < folded.length; i++) if (/[a-z]/.test(folded[i]!)) tries.push(p.slice(0, i) + p.slice(i + 1));
  const outs = new Set<string>();
  for (const t of tries) for (const f of formats) { const fit = fitStateFormat(t, f); if (fit) outs.add(fit.out); }
  if (outs.size !== 1) return null;
  const out = [...outs][0]!;
  return issuedSeries(out, state) ?? out;
}

/**
 * Field test 15/12/2026 (phase 02a): VIC general issue runs 1AA·1AA to 2AG·xx (December 2026), so a
 * VIC 7AB·2CD reading (the patrol reader's 7 or T for the leading 1: 7NW7LM, 7WY3NC, 7BR7XX, 7AH5IK,
 * 7CE5VN, all confirmed as 1…) is read as 1AB·2CD. Null when nothing changes. Mirrored in
 * PlateRules.issuedSeries.
 */
function issuedSeries(plate: string, state: string | undefined): string | null {
  return (state ?? '').toUpperCase() === 'VIC' && /^7[A-Z]{2}\d[A-Z]{2}$/.test(plate) ? '1' + plate.slice(1) : null;
}

/**
 * The reading in the state's format when the state fix applies, else canonicalPlate (8 Dec item 2:
 * the patrol reader applies the fix to every frame, so its duplicate and variant checks agree).
 */
export function stateReading(reading: string, state: string | undefined): string {
  return stateFormatFix(reading, state) ?? canonicalPlate(reading);
}

/**
 * Field test 15/12/2026: the patrol reader returns 7 for the leading 1 of a VIC 1AB·2CD plate
 * (7NW7LM, 7WY3NC, 7BR7XX, 7AH5IK, 7CE5VN, all confirmed as 1… by the officer). VIC general issue
 * runs 1AA·1AA to 2AG·xx (December 2026), so a 7 there is never issued: at review the 1 reading is
 * offered first, the reading as read kept beside it. VIC (read or inferred) only; null otherwise.
 * Review-side only (the patrol reader and its duplicate checks are unchanged).
 */
export function vicSeriesFix(plate: string, state: string | undefined): string | null {
  if (state && state.toUpperCase() !== 'VIC') return null;
  const p = normalisePlate(plate);
  return /^7[A-Z]{2}\d[A-Z]{2}$/.test(p) ? '1' + p.slice(1) : null;
}

/** Glyphs read for the plate's edge before a 6-character plate (3.3). */
const LEADING_EDGE = new Set(['I', '1', 'Y', 'L']);

/**
 * 3.3: for a 7-character reading with a leading I, İ, 1, Y or L, the 6-character reading without
 * it, offered at single-capture review as patrol does (IEAQ:718 → 1EAQ718, also EAQ718).
 */
export function leadingGlyphVariant(reading: string): string | null {
  const p = normalisePlate(reading);
  if (p.length !== 7 || !LEADING_EDGE.has(p[0]!)) return null;
  return canonicalPlate(p.slice(1));
}

/** The words, lines and joined plate characters of the OCR text. */
function rawTokens(raw: string): string[] {
  const lines = raw.split('|').map((l) => l.trim());
  return raw.split(/[\s|]+/).concat(lines, lines.map((l) => plateTokens(l).join('')));
}

/**
 * The reading with its leading character when that plate is on a hot list, also when the patrol reader
 * already dropped the character (`plate` ABC123 read as 1ABC123); undefined otherwise. It stays first
 * at review, whatever the frame counts, which are kept under the shortened reading.
 */
export function listedReading(plate: string, raw: string, state: string | undefined, listed: (plate: string) => boolean): string | undefined {
  const withEdge = [...rawTokens(raw), plate].find((t) => { const d = droppedEdge(t, state); return d !== null && [d, canonicalPlate(t), normalisePlate(t)].includes(plate); });
  const read = withEdge === undefined ? undefined : canonicalPlate(withEdge);
  return read !== undefined && listed(read) ? read : undefined;
}

/**
 * Single-capture review (3.2, 3.3): the primary reading and the readings shown beside it. A state
 * format fix becomes primary, with the reading as read kept as a variant; a 6-character variant of
 * a 7-character reading with a leading edge glyph is shown too. `raw` holds the OCR text, so a
 * lower-case glyph read in the plate is still seen. A reading on a hot list (`listed`) keeps its
 * leading character: a listed WA 1ABC123 is never turned into ABC123.
 */
export function reviewReadings(plate: string, candidates: readonly string[], state: string | undefined, raw = '', listed: (plate: string) => boolean = () => false): { plate: string; candidates: string[] } {
  if (!plate) return { plate, candidates: [...candidates] };
  // The plate as read, case kept: the OCR token whose characters are the plate's, or (8 Dec) whose
  // clean-up is the plate (IPJ50D, cleaned up to IPJ500 before the state is known).
  const tokens = rawTokens(raw);
  const asRead = tokens.find((t) => t && normalisePlate(t) === plate) ?? tokens.find((t) => t && canonicalPlate(t) === plate) ?? plate;
  const asListed = listedReading(plate, raw, state, listed);
  const fixed = asListed ? null : stateFormatFix(asRead, state);
  const primary = asListed ?? fixed ?? plate;
  // The raw read stays a variant (8 Dec).
  const shown = [primary, ...(fixed ? [normalisePlate(asRead)] : []), plate, ...candidates];
  for (const c of [primary, plate]) { const v = leadingGlyphVariant(c); if (v) shown.splice(shown.indexOf(c) + 1, 0, v); }
  return { plate: primary, candidates: [...new Set(shown.filter(Boolean))].slice(0, 6) };
}

/**
 * The readings offered at review, with the main reading's O read as Q and Q as O straight after it, one
 * letter at a time. In the field logs to 20/12/2026 the reader missed the tail of the Q in every frame of
 * most Q plates, so the right plate was not offered and had to be typed. Review only: it changes neither
 * the main reading nor its confidence.
 */
export function withOqReadings(plate: string, candidates: readonly string[]): string[] {
  const swaps = [...plate].flatMap((c, i) => (c === 'O' || c === 'Q' ? [plate.slice(0, i) + (c === 'O' ? 'Q' : 'O') + plate.slice(i + 1)] : []));
  return swaps.length ? [...new Set([plate, ...swaps, ...candidates])] : [...candidates];
}

/** True when the plate matches a general-issue format exactly, as read. */
export function fitsPlateFormat(plate: string): boolean {
  return fitFormat(normalisePlate(plate), 0) !== null;
}

/**
 * True when a whole line of text is one registration in a general-issue format, however it is split:
 * KIA 123 and 1 SA 2CD are plates, whatever their pieces spell. A state code beside it is allowed.
 */
export function isRegistrationLine(line: string): boolean {
  return fitsPlateFormat(plateTokens(line).join(''));
}

/**
 * Plate-like enough to capture without the shutter: 6–8 characters with at least one letter
 * and one digit. Sign words (LAWS, CITYOFP), street numbers and badge words are rejected.
 * Shorter readings are almost always a plate cut off at the guide edge (field log 30/11/2026:
 * 0B905 for XOB905, HM6A0 for HM6A01), so a short personalised plate, like an all-letter one,
 * is captured with the shutter instead.
 */
export function isAutoCapturePlate(plate: string): boolean {
  // A badge misread with digits (T0Y0TA) is still a badge.
  return /^(?=.*\d)(?=.*[A-Z])[A-Z0-9]{6,8}$/.test(plate) && !isBadgeWord(plate);
}

/**
 * True when two readings are most likely the same plate: identical after clean-up, the same
 * apart from look-alike glyphs, one character different, or one extra character.
 */
export function isPlateVariant(a: string, b: string): boolean {
  // Compare the readings as read and cleaned up: clean-up can move one reading of a pair
  // further from the other (EQFB877 → DAB899 against EQF8877).
  const xs = new Set([normalisePlate(a), canonicalPlate(a)]);
  const ys = new Set([normalisePlate(b), canonicalPlate(b)]);
  for (const x of xs) for (const y of ys) if (closeReadings(x, y)) return true;
  return false;
}

/**
 * Field test 2026-12-07 item 2.1(b) (owner): two readings of one car within the patrol dedup window
 * can be up to 2 edits apart, and the fixes compose: a leading-glyph fix plus one substitution
 * (YWD000 / 1YND000, read as LYND-000). Each reading is compared as read and cleaned up; the
 * shorter must have at least 5 characters. Used to link patrol sightings only (window + radius).
 */
export function isSameCarPlate(a: string, b: string): boolean {
  if (isPlateVariant(a, b)) return true;
  const xs = new Set([normalisePlate(a), canonicalPlate(a)]);
  const ys = new Set([normalisePlate(b), canonicalPlate(b)]);
  for (const x of xs) for (const y of ys) {
    if (Math.min(x.length, y.length) < 5) continue;
    if (editDistance(x, y, 2) <= 2) return true;
  }
  return false;
}

/** Levenshtein distance, stopping early once it exceeds `max` (returns max + 1 then). */
export function editDistance(x: string, y: string, max = Infinity): number {
  if (Math.abs(x.length - y.length) > max) return max + 1;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= y.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]!);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[y.length]!;
}

function closeReadings(x: string, y: string): boolean {
  if (x === y || looseKey(x) === looseKey(y)) return true;
  if (Math.min(x.length, y.length) < 5) return false;
  if (x.length === y.length) {
    let diff = 0;
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) diff++;
    return diff <= 1;
  }
  if (Math.abs(x.length - y.length) !== 1) return false;
  const [long, short] = x.length > y.length ? [x, y] : [y, x];
  for (let i = 0; i < long.length; i++) if (long.slice(0, i) + long.slice(i + 1) === short) return true;
  return false;
}

/**
 * The runs of pieces left when sign text (200M + Z00M) is taken out, the shortest group first. Whole
 * words go before a clipped VICTORIA: V 1CT ORIA must not leave its V beside the plate.
 */
function withoutSignText(pieces: readonly string[]): string[][] {
  if (!pieces.length) return [];
  for (const isSign of [isWholeSignText, isClippedSignText]) {
    for (let size = 1; size <= pieces.length; size++) {
      for (let from = 0; from + size <= pieces.length; from++) {
        if (!isSign(pieces.slice(from, from + size).join(''))) continue;
        return [...withoutSignText(pieces.slice(0, from)), ...withoutSignText(pieces.slice(from + size))];
      }
    }
  }
  return [[...pieces]];
}

/**
 * Pick the most plausible plate from OCR text. Tesseract may return extra
 * tokens (state name, slogans, border noise); prefer the longest alphanumeric
 * token of 2–8 characters that contains at least one digit, else the longest.
 */
export function extractPlateCandidates(ocrText: string): string[] {
  const all: string[] = [];
  for (const line of foldAccents(ocrText).toUpperCase().split(/[\n\r|]+/)) {
    if (hasStateName(line)) continue;
    // Sign text beside the plate (1QR 6QX 200M-Z00M) is left out, and nothing is joined across it.
    for (const run of withoutSignText(linePieces(line))) {
      // A state code beside the plate (VIC 1AB2CD) or a state name is the state of registration,
      // never plate characters.
      const span = plateTokens(run.join(' '));
      // Plates are often printed with a gap ("1AB 2CD"): consider single tokens,
      // adjacent pairs, and the whole line joined.
      all.push(...span);
      for (let i = 0; i + 1 < span.length; i++) all.push(span[i]! + span[i + 1]!);
      if (span.length > 2) all.push(span.join(''));
    }
  }
  // Typical Australian plates are 5–7 characters mixing letters and digits; a reading that
  // matches a general-issue format after clean-up (1QRX6QX → 1QR6QX) ranks above one that does not.
  const score = (t: string) =>
    (/\d/.test(t) ? 10 : 0) + (/[A-Z]/.test(t) ? 5 : 0) - Math.abs(t.length - 6) + (fitsPlateFormat(t) ? 4 : 0);
  // A badge (NISSAN, HILUX) is the vehicle's make and a state word (VICTORIA) its state of
  // registration, read separately (vehicleRead.ts): never a plate.
  return [...new Set(all.map(canonicalPlate))]
    .filter((t) => t.length >= 2 && t.length <= 8 && !isBadgeWord(t) && !plateState(t))
    .sort((a, b) => score(b) - score(a));
}
