import { fitsPlateFormat, normalisePlate } from './plate';

/**
 * Owner 15/12/2026: how sure a patrol read is, so captures at or above the officer's threshold
 * skip the end-of-patrol review. The score is not ML Kit's own confidence (the patrol camera
 * does not report one); it is built from what the field logs show goes wrong.
 *
 * Calibrated on the two 15/12/2026 field exports (build 372, 119 patrol reads with a recorded
 * outcome, 66 corrected by the officer):
 * - 7 or T read for the leading 1 of a VIC 1AB2CD plate (7NW7LM for 1NW7LM, 5 corrections);
 * - O read for Q, or Q for O (1OV6HR for 1QV6HR, 7 corrections; VIC issues both letters);
 * - other readings of the same car (variants) arrived: 31 of 57 such reads were corrected,
 *   against 7 of 35 reads with none;
 * - the clean-up changed the characters read (beyond the VIC emblem or a plate-edge glyph).
 * Field test 2/1/2027 (owner): one odd frame held a plate every other frame agreed on. With frame
 * counts, a reading the plate clearly outvotes (clearMajority) no longer counts as a variant.
 * At 80 and above none of the reads the officer corrected would have been accepted (3 of 119 reads
 * scored that high: read quality, not the level, limits the gain). The score only ever lowers: a
 * read nothing counts against scores 100.
 */

export type ConfidenceReason = 'not_plate' | 'format' | 'variants' | 'format_fix' | 'o_q' | 'vic_series';

export interface ReadConfidence {
  /** 0–100. */
  score: number;
  reasons: ConfidenceReason[];
}

export interface ReadForConfidence {
  /** The plate as cleaned up. */
  plate: string;
  /** The text line as read, before clean-up. */
  raw?: string;
  /** Other readings of the same car. */
  variants?: readonly string[];
  /** How many frames read each reading of this car (`votes` event), the plate's own included. */
  votes?: Readonly<Record<string, number>>;
  /** State of registration, read or inferred. */
  state?: string;
  /** Where the state came from: 'ocr' when it was printed on the plate and read. */
  stateSource?: string;
}

export const CONFIDENCE_REASON_TEXT: Record<ConfidenceReason, string> = {
  not_plate: 'No plate read',
  format: 'Not a standard plate format',
  variants: 'Read differently in other frames',
  format_fix: 'Characters corrected to fit the plate format',
  o_q: 'Contains O or Q (often confused)',
  vic_series: 'Leading digit outside the current VIC series',
};

/** The default threshold (percent): above the calibrated 80, for margin while officers build trust. */
export const DEFAULT_AUTO_REVIEW_THRESHOLD = 90;
/** A valid permit is never recorded unseen below this, even with automatic review off. */
export const PERMIT_CONFIDENCE_FLOOR = 80;
/** Thresholds the officer can choose; 0 turns automatic review off. */
export const AUTO_REVIEW_THRESHOLDS = [0, 80, 85, 90, 95, 100] as const;

/** VIC triangle glyphs between the groups, and plate-edge glyphs, dropped by the clean-up. */
const EMBLEM = new Set(['X', 'V', 'Y']);
const EDGE = new Set(['E', 'I', 'L', 'J', '1']);

/** True when the clean-up only dropped the VIC emblem or a plate-edge glyph (nothing was re-read). */
export function readAsIs(raw: string | undefined, plate: string): boolean {
  const p = normalisePlate(plate);
  const r = normalisePlate(raw ?? '');
  if (!r || r === p) return true;
  if (r.length !== p.length + 1) return false;
  for (let i = 0; i < r.length; i++) {
    if (r.slice(0, i) + r.slice(i + 1) !== p) continue;
    const c = r[i]!;
    if (EMBLEM.has(c) && i > 0 && i < r.length - 1) return true;
    if (EDGE.has(c) && (i === 0 || i === r.length - 1)) return true;
  }
  return false;
}

/**
 * Owner decision 21/12/2026: a leading L, I, 1 or T is dropped before a VIC ABC123. A WA 1ABC123
 * reads the same, so unless the state was read on the plate the officer confirms it.
 */
function maybeWa(read: ReadForConfidence, plate: string): boolean {
  return read.stateSource !== 'ocr' && /^[A-Z]{3}\d{3}$/.test(plate)
    && /^[LI1T]/.test(normalisePlate(read.raw ?? '')) && normalisePlate(read.raw ?? '').slice(1) === plate;
}

/** Frames needed, and the share of them that must agree, before a plate outvotes its other readings. */
export const MAJORITY_FRAMES = 5;
export const MAJORITY_SHARE = 0.8;

/** The readings `plate` clearly outvotes: none without enough frames or a strong enough majority. */
function outvoted(plate: string, votes: ReadForConfidence['votes']): Set<string> {
  const counts = Object.entries(votes ?? {}).map(([r, n]) => [normalisePlate(r), n] as const);
  const frames = counts.reduce((sum, [, n]) => sum + n, 0);
  const own = counts.reduce((sum, [r, n]) => (r === plate ? sum + n : sum), 0);
  if (frames < MAJORITY_FRAMES || own < frames * MAJORITY_SHARE) return new Set();
  return new Set(counts.map(([r]) => r));
}

/** How sure the read is (see the module comment). */
export function readConfidence(read: ReadForConfidence): ReadConfidence {
  const plate = normalisePlate(read.plate);
  if (plate.length < 2) return { score: 0, reasons: ['not_plate'] };
  const reasons: ConfidenceReason[] = [];
  let score = 100;
  const lower = (by: number, why: ConfidenceReason) => {
    score -= by;
    if (!reasons.includes(why)) reasons.push(why);
  };
  if (!fitsPlateFormat(plate)) {
    score = Math.min(score, 40);
    reasons.push('format');
  }
  // A reading without a frame count (a dropped leading character, a doubtful merge) is never outvoted.
  const settled = outvoted(plate, read.votes);
  const others = [...new Set((read.variants ?? []).map(normalisePlate).filter((v) => v && v !== plate && !settled.has(v)))];
  for (let i = 0; i < others.length; i++) lower(25, 'variants');
  if (!readAsIs(read.raw, plate) || maybeWa(read, plate)) lower(30, 'format_fix');
  if (/[OQ]/.test(plate)) lower(30, 'o_q');
  // VIC general issue 1AA·1AA onwards (2AG·xx in December 2026): a 1AB2CD-shaped plate starting
  // 3–9 or 0 is a misread leading 1 (or a VIC plate read where none is issued).
  const vic = !read.state || read.state === 'VIC';
  if (vic && /^\d[A-Z]{2}\d[A-Z]{2}$/.test(plate) && !/^[12]/.test(plate)) lower(50, 'vic_series');
  return { score: Math.max(0, Math.min(100, score)), reasons };
}

/** The reading itself is doubtful, whatever the other frames read: not a plate format, or corrected to fit one. */
export function doubtfulRead(read: Omit<ReadForConfidence, 'variants' | 'votes'>): boolean {
  return readConfidence({ ...read, variants: [] }).reasons.some((r) => r === 'format' || r === 'format_fix' || r === 'vic_series');
}

/** Whether a read clears the officer's threshold (0 = automatic review off). */
export function clearsThreshold(c: ReadConfidence, threshold: number): boolean {
  return threshold > 0 && !c.reasons.includes('variants') && c.score >= threshold;
}
