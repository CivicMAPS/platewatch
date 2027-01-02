import { describe, expect, it } from 'vitest';
import { clearsThreshold, DEFAULT_AUTO_REVIEW_THRESHOLD, PERMIT_CONFIDENCE_FLOOR, readAsIs, readConfidence } from '../src/lib/reviewConfidence';
import { listedReading, reviewReadings, vicSeriesFix } from '../src/lib/plate';
import { totalVotes, votedReadings } from '../src/lib/patrol';
import { withOqReadings } from '../src/lib/plate';
import { DEFAULT_SETTINGS } from '../src/lib/types';

describe('a listed plate against frame counts (PR #183 review)', () => {
  it('stays first when the patrol reader counted its frames under the shortened reading', () => {
    const listed = (p: string) => p === '1ABC123';
    const shown = reviewReadings('ABC123', ['ABC123'], 'VIC', '1ABC123', listed);
    const keep = listedReading('ABC123', '1ABC123', 'VIC', listed);
    expect(keep).toBe('1ABC123');
    expect(votedReadings(shown.plate, shown.candidates, { ABC123: 4 }, keep)).toEqual({ plate: '1ABC123', candidates: ['1ABC123', 'ABC123'] });
  });
  it('leaves the counts to decide when nothing is listed', () => {
    const keep = listedReading('ABC123', '1ABC123', 'VIC', () => false);
    expect(keep).toBeUndefined();
    expect(votedReadings('1ABC123', ['1ABC123', 'ABC123'], { ABC123: 4 }, keep).plate).toBe('ABC123');
  });
});

describe('readConfidence (field test 15/12/2026)', () => {
  it('scores a clean standard read 100', () => {
    expect(readConfidence({ plate: '1AB2CD', raw: '1AB2CD', state: 'VIC' })).toEqual({ score: 100, reasons: [] });
    expect(readConfidence({ plate: 'ABC123', raw: 'ABC 123' }).score).toBe(100);
  });

  it('does not count the VIC emblem or a plate-edge glyph as a correction', () => {
    expect(readAsIs('1QRX6QX', '1QR6QX')).toBe(true);
    expect(readAsIs('I1AB2CD', '1AB2CD')).toBe(true);
    expect(readAsIs('1AB2CD|VIC', '1AB2CDVIC')).toBe(true);
    expect(readConfidence({ plate: '1AB2CD', raw: '1ABX2CD' }).score).toBe(100);
  });

  it('lowers the score for a characters fix', () => {
    expect(readAsIs('IPJ50D', '1PJ5OD')).toBe(false);
    const c = readConfidence({ plate: 'YSF822', raw: 'YSF8Z2' });
    expect(c.score).toBe(70);
    expect(c.reasons).toEqual(['format_fix']);
  });

  it('holds a VIC ABC123 whose dropped leading character may be a WA 1ABC123 (owner decision 21/12/2026)', () => {
    for (const raw of ['1ABC123', 'LABC123', 'I ABC123', 'TABC123']) {
      const c = readConfidence({ plate: 'ABC123', raw, state: 'VIC', stateSource: 'inferred' });
      expect(clearsThreshold(c, PERMIT_CONFIDENCE_FLOOR), raw).toBe(false);
    }
    // VIC printed on the plate: the character is not part of it.
    expect(readConfidence({ plate: 'ABC123', raw: '1ABC123', state: 'VIC', stateSource: 'ocr' }).score).toBe(100);
  });

  it('lowers the score for each other reading of the car', () => {
    expect(readConfidence({ plate: 'UFH300', variants: ['UFH308'] }).score).toBe(75);
    expect(readConfidence({ plate: 'UFH300', variants: ['UFH308', 'UFH30B', 'UFH300'] }).score).toBe(50);
  });

  it('lowers the score for O or Q, which VIC issues and the reader confuses', () => {
    expect(readConfidence({ plate: 'ZOK349', raw: 'ZOK349' })).toEqual({ score: 70, reasons: ['o_q'] });
    expect(readConfidence({ plate: '1QV6HR', raw: '1QV6HR' }).score).toBe(70);
  });

  it('flags a VIC 1AB2CD-shape read outside the issued series (the misread leading 1)', () => {
    const c = readConfidence({ plate: '7NW7LM', raw: '7NW7LM', state: 'VIC' });
    expect(c.score).toBe(50);
    expect(c.reasons).toContain('vic_series');
    expect(readConfidence({ plate: '7NW7LM', state: 'NSW' }).reasons).not.toContain('vic_series');
    expect(readConfidence({ plate: '2AG1AA', state: 'VIC' }).score).toBe(100);
  });

  it('caps non-standard formats and gives no plate 0', () => {
    expect(readConfidence({ plate: 'SAMSUNG' }).score).toBe(40);
    expect(readConfidence({ plate: '' })).toEqual({ score: 0, reasons: ['not_plate'] });
    expect(readConfidence({ plate: 'DTCOM1', variants: ['DTC0M1', 'OTCOM1'] }).score).toBe(0);
  });

  it('applies the threshold, with 0 meaning off', () => {
    const c = { score: 90, reasons: [] };
    expect(clearsThreshold(c, 90)).toBe(true);
    expect(clearsThreshold(c, 95)).toBe(false);
    expect(clearsThreshold({ score: 100, reasons: [] }, 0)).toBe(false);
  });

  it('defaults to the recommended threshold, never below the permit floor', () => {
    expect(DEFAULT_SETTINGS.autoReviewThreshold).toBe(DEFAULT_AUTO_REVIEW_THRESHOLD);
    expect(DEFAULT_AUTO_REVIEW_THRESHOLD).toBeGreaterThanOrEqual(PERMIT_CONFIDENCE_FLOOR);
  });

  it('auto-accepts none of the reads the officer corrected in the 15/12/2026 export', () => {
    // Officer-corrected reads from the export, with what the patrol reader logged.
    const corrected = [
      { plate: '7NW7LM', raw: '7NW7LM', variants: ['1NW7LM'] },
      { plate: '1OV6HR', raw: '1OV6HR', variants: ['1QV6HR'] },
      { plate: 'UFH300', raw: 'UFH300', variants: ['UFH308'] },
      { plate: 'CHE660', raw: 'CHE660', variants: ['CHE860'] },
      { plate: 'TUA558', raw: 'TUA55B' },
      { plate: 'ZOK349', raw: 'ZOK349' },
      { plate: 'COH43J', raw: 'COH43J' },
    ];
    for (const r of corrected) expect(clearsThreshold(readConfidence({ ...r, state: 'VIC' }), 80), r.plate).toBe(false);
  });
});

describe('vicSeriesFix', () => {
  it('offers the leading 1 for a VIC 7AB2CD read', () => {
    expect(vicSeriesFix('7NW7LM', 'VIC')).toBe('1NW7LM');
    expect(vicSeriesFix('7WY3NC', undefined)).toBe('1WY3NC');
  });
  it('leaves other states, other formats and issued series alone', () => {
    expect(vicSeriesFix('7NW7LM', 'QLD')).toBeNull();
    expect(vicSeriesFix('1NW7LM', 'VIC')).toBeNull();
    expect(vicSeriesFix('TGS392', 'VIC')).toBeNull();
    expect(vicSeriesFix('7NW7L', 'VIC')).toBeNull();
  });
});

describe('votedReadings (phase 02b)', () => {
  it('puts the reading most frames saw first when more frames saw it', () => {
    expect(votedReadings('CHE660', ['CHE660', 'CHE860'], { CHE660: 1, CHE860: 4 })).toEqual({ plate: 'CHE860', candidates: ['CHE860', 'CHE660'] });
  });
  it('keeps the capture on a tie and orders the rest by count', () => {
    expect(votedReadings('UFH300', ['UFH300', 'UFH30E'], { UFH300: 2, UFH308: 2, UFH30E: 1 })).toEqual({ plate: 'UFH300', candidates: ['UFH300', 'UFH308', 'UFH30E'] });
  });
  it('changes nothing without counts', () => {
    expect(votedReadings('1QV6HR', ['1QV6HR', '1OV6HR'], undefined)).toEqual({ plate: '1QV6HR', candidates: ['1QV6HR', '1OV6HR'] });
  });
});

it('counts original capture errors separately from automatic and unscored records', async () => {
  // @ts-expect-error Plain Node reporting script.
  const { calibration } = await import('../scripts/patrol-calibration.mjs');
  const record = { kind: 'record', engine: 'patrol', captureCorrected: true, captureScore: 90 };
  const report = calibration([{ kind: 'review_auto' }, { ...record, votes: { ABC12Q: 4, ABC12O: 2 } },
    { ...record, captureScore: 89 }, { ...record, captureScore: undefined }, { ...record, engine: 'typed' }]);
  expect(report).toEqual({ threshold: 90, automatic: 1, automaticShare: 0.25, reviewed: 2, above: 1, correctedAbove: 1, missing: 1, oVotes: 2, qVotes: 4, tails: {} });
  expect(JSON.stringify(report)).not.toContain('ABC12');
});

it('holds conflicting frame readings even with a low imported threshold', () => {
  for (const candidate of ['321CBA', 'ABC128', 'IABC123', 'XYZ987']) {
    expect(clearsThreshold(readConfidence({ plate: 'ABC123', variants: [candidate] }), 70)).toBe(false);
  }
});

describe('withOqReadings: the O and Q readings of a plate are both offered at review', () => {
  it('offers the other letter straight after the main reading, which stays first', () => {
    expect(withOqReadings('AOC123', ['AOC123', 'ADC123'])).toEqual(['AOC123', 'AQC123', 'ADC123']);
    expect(withOqReadings('1QB2CD', ['1QB2CD'])).toEqual(['1QB2CD', '1OB2CD']);
  });
  it('changes one letter at a time and never repeats a reading', () => {
    expect(withOqReadings('AOQ123', ['AOQ123'])).toEqual(['AOQ123', 'AQQ123', 'AOO123']);
    expect(withOqReadings('AOC123', ['AOC123', 'ADC123', 'AQC123'])).toEqual(['AOC123', 'AQC123', 'ADC123']);
  });
  it('leaves a plate with neither letter alone, a zero included', () => {
    expect(withOqReadings('ABC100', ['ABC100', 'ABD100'])).toEqual(['ABC100', 'ABD100']);
    expect(withOqReadings('', [])).toEqual([]);
  });
});

describe('silent Q tail check in the calibration', () => {
  it('groups the scores by the character the officer confirmed', async () => {
    // @ts-expect-error Plain Node reporting script.
    const { calibration } = await import('../scripts/patrol-calibration.mjs');
    const record = (plate: string, tails: { at: number; frames: number; score: number }[]) => ({ kind: 'record', engine: 'patrol', plate, captureScore: 70, captureCorrected: false, tails });
    expect(calibration([
      record('AQC120', [{ at: 1, frames: 4, score: 0.4 }, { at: 5, frames: 4, score: 0.01 }]),
      record('AQD123', [{ at: 1, frames: 2, score: 0.2 }, { at: 2, frames: 2, score: -0.1 }]),
      record('ABC123', [{ at: 1, frames: 2, score: 0.3 }]),
    ]).tails).toEqual({ 0: { plates: 1, lowest: 0.01, middle: 0.01, highest: 0.01 }, Q: { plates: 2, lowest: 0.2, middle: 0.4, highest: 0.4 }, D: { plates: 1, lowest: -0.1, middle: -0.1, highest: -0.1 } });
  });
});

describe('a reading outvoted by the other frames (field test 2/1/2027)', () => {
  const read = (votes: Record<string, number> | undefined, extra: object = {}) =>
    readConfidence({ plate: 'ABC123', raw: 'ABC123', state: 'VIC', variants: Object.keys(votes ?? { ABC128: 1 }).filter((v) => v !== 'ABC123'), votes, ...extra });

  it('no longer holds a plate at least 5 frames were read for and at least 80% agree on', () => {
    const strong: Record<string, number>[] = [{ ABC123: 8, ABC128: 1 }, { ABC123: 4, ABC128: 1 }, { ABC123: 16, ABC128: 2, A8C123: 2 }];
    for (const votes of strong) {
      expect(read(votes)).toEqual({ score: 100, reasons: [] });
      expect(clearsThreshold(read(votes), 90)).toBe(true);
    }
  });
  it('still holds too few frames, a weaker majority, or a plate most frames did not read', () => {
    const weak: Record<string, number>[] = [{ ABC123: 3, ABC128: 1 }, { ABC123: 5, ABC128: 2 }, { ABC123: 9, ABC128: 4, ABC12B: 4 }, { ABC123: 1, ABC128: 9 }, { ABC128: 9 }];
    for (const votes of weak) {
      expect(read(votes).reasons, JSON.stringify(votes)).toContain('variants');
      expect(clearsThreshold(read(votes), 70)).toBe(false);
    }
  });
  it('still holds a reading no frame count covers', () => {
    const c = read({ ABC123: 20 }, { variants: ['1ABC123'] });
    expect(c.reasons).toEqual(['variants']);
    expect(read(undefined).reasons).toEqual(['variants']);
  });
  it('leaves every other check in place, however many frames agree', () => {
    expect(clearsThreshold(readConfidence({ plate: '1QV6HR', raw: '1QV6HR', variants: ['1OV6HR'], votes: { '1QV6HR': 30, '1OV6HR': 1 } }), 90)).toBe(false);
    expect(clearsThreshold(readConfidence({ plate: '11AB2CD', raw: '11AB2CD', variants: ['1AB2CD'], votes: { '11AB2CD': 30, '1AB2CD': 1 } }), 90)).toBe(false);
    expect(clearsThreshold(readConfidence({ plate: '7NW7LM', raw: '7NW7LM', state: 'VIC', variants: ['1NW7LM'], votes: { '7NW7LM': 30, '1NW7LM': 1 } }), 90)).toBe(false);
  });
});

it('adds up the frame counts of captures merged as one car', () => {
  expect(totalVotes({ ABC123: { ABC123: 6, ABC128: 1 }, ABC128: { ABC128: 2 } })).toEqual({ ABC123: 6, ABC128: 3 });
  expect(totalVotes({})).toEqual({});
});
