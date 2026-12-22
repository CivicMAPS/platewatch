import { afterEach, describe, expect, it } from 'vitest';
import {
  captureTraceEnabled, captureTraceSwitch, classifyEncounter, FIRST_PASS_TARGET, frameGapWatch, pairedComparison, percentile, scorecard,
  setCaptureTraceForTest, stageTrace, traceEvent, traceRecorder, type EncounterRun, type ScorecardContext,
} from '../src/lib/captureTrace';

// Capture workplan M0 (22 Dec 2026). Every plate below is invented for the test.

const context: ScorecardContext = {
  appVersion: '1.7.1', commit: '7937355', nativeBuild: 'test', device: 'synthetic', mode: 'walking', threshold: 90, dataset: 'unit', kind: 'replay',
};

describe('capture trace build switch', () => {
  afterEach(() => setCaptureTraceForTest(false));

  it('is on only for the exact value on', () => {
    expect(captureTraceSwitch({ VITE_PLATEWATCH_CAPTURE_TRACE: 'on' })).toBe(true);
    expect(captureTraceSwitch({ VITE_PLATEWATCH_CAPTURE_TRACE: 'ON' })).toBe(false);
    expect(captureTraceSwitch({ VITE_PLATEWATCH_CAPTURE_TRACE: 'true' })).toBe(false);
    expect(captureTraceSwitch({})).toBe(false);
  });

  it('is off in a build without the switch, whatever the diagnostics setting', () => {
    setCaptureTraceForTest(false);
    expect(captureTraceEnabled(true)).toBe(false);
  });

  it('needs diagnostics on as well in a test build', () => {
    setCaptureTraceForTest(true);
    expect(captureTraceEnabled(true)).toBe(true);
    expect(captureTraceEnabled(false)).toBe(false);
  });
});

describe('stageTrace', () => {
  const base = {
    traceId: 'p1-c1', mode: 'walking' as const, at: 10_000, receivedAt: 10_040, box: { width: 180.4, height: 61.6 },
    fix: { grade: 'review' as const, accuracy: 6.2, ageMs: 800 },
  };

  it('records stages, counts and position without any plate string', () => {
    const t = stageTrace({ ...base, plate: '1XA9KF', raw: '1XA9KF', firstSeenAt: 9_100, votes: { '1XA9KP': 1, '1XA9KF': 3 } });
    expect(t).toMatchObject({
      traceId: 'p1-c1', capturedAt: 10_000, receivedAt: 10_040, firstSeenAt: 9_100, frames: 4, readings: 2, keptShare: 0.75, keptRank: 0,
      firstReadKept: false, firstReadDistance: 1, cleanedUp: false, cropWidth: 180, cropHeight: 62, fix: { grade: 'review', accuracy: 6.2, ageMs: 800 },
    });
    const text = JSON.stringify(t);
    for (const plate of ['1XA9KF', '1XA9KP']) expect(text).not.toContain(plate);
  });

  it('shows when the first reading of the car was replaced by the vote winner', () => {
    const t = stageTrace({ ...base, plate: '1XA9KP', votes: { '1XA9KF': 1, '1XA9KP': 2 } });
    expect(t.firstReadKept).toBe(false);
    expect(t.firstReadDistance).toBe(1);
    expect(t.keptRank).toBe(0);
  });

  it('ranks a kept plate that most frames did not read', () => {
    const t = stageTrace({ ...base, plate: 'QWE123', votes: { QWE123: 1, QWE128: 4 } });
    expect(t.keptRank).toBe(1);
    expect(t.keptShare).toBe(0.2);
    expect(t.firstReadKept).toBe(true);
  });

  it('keeps the car\'s first receipt apart from this capture\'s own (PR #143 review)', () => {
    const t = stageTrace({ ...base, plate: 'QWE123', at: 3_000, receivedAt: 3_050, encounterReceivedAt: 1_000, captures: 2 });
    expect(t).toMatchObject({ capturedAt: 3_000, receivedAt: 3_050, encounterReceivedAt: 1_000, captures: 2 });
    expect(t.receivedAt! - t.capturedAt).toBeGreaterThanOrEqual(0);
    expect(stageTrace({ ...base, plate: 'QWE123' })).toMatchObject({ encounterReceivedAt: 10_040, captures: 1 });
  });

  it('leaves counts unknown before any vote report', () => {
    const t = stageTrace({ ...base, plate: 'QWE123', raw: 'QWE 123' });
    expect(t).toMatchObject({ frames: null, readings: 1, keptShare: null, keptRank: null, firstReadKept: null, firstReadDistance: null, firstSeenAt: null, cleanedUp: false });
  });

  it('notes a clean-up that changed characters, not one that only dropped the VIC emblem', () => {
    expect(stageTrace({ ...base, plate: 'YSF822', raw: 'YSF8Z2' }).cleanedUp).toBe(true);
    expect(stageTrace({ ...base, plate: '1QR6QX', raw: '1QRX6QX' }).cleanedUp).toBe(false);
  });
});

describe('traceRecorder', () => {
  it('gives every traced capture exactly one decision, whichever path takes it first (PR #143 review)', () => {
    const r = traceRecorder<object>();
    r.startPatrol();
    const fromAlert = {}, atEnd = {}, untraced = {};
    expect(r.register(fromAlert, 1_000, 'walking')).toBe('p1-c1');
    expect(r.register(atEnd, 2_000, 'walking')).toBe('p1-c2');
    // Opened from a patrol alert during the run: decided there, not again at the end of the run.
    expect(r.take(fromAlert)).toEqual({ traceId: 'p1-c1', receivedAt: 1_000, mode: 'walking', firstReceivedAt: 1_000, captures: 1 });
    expect(r.take(fromAlert)).toBeNull();
    expect(r.take(atEnd)?.traceId).toBe('p1-c2');
    expect(r.take(untraced)).toBeNull();
  });

  it('keeps one trace per car when dedup folds one capture into another (PR #143 review)', () => {
    const r = traceRecorder<object>();
    r.startPatrol();
    const first = {}, repeat = {}, untraced = {};
    r.register(first, 1_000, 'walking');
    r.register(repeat, 3_000, 'walking');
    // A shutter capture replaces the earlier automatic one: it takes the car's trace ID and first
    // receipt, and keeps its own receipt so capture-to-web delay is never negative.
    r.merge(repeat, first);
    expect(r.take(first)).toBeNull();
    expect(r.take(repeat)).toEqual({ traceId: 'p1-c1', receivedAt: 3_000, mode: 'walking', firstReceivedAt: 1_000, captures: 2 });
    // Folding into a capture with no trace hands the trace over without a receipt time of its own;
    // folding an untraced one changes nothing.
    const a = {}, b = {};
    r.register(b, 5_000, 'walking');
    r.merge(a, b);
    r.merge(a, untraced);
    expect(r.take(b)).toBeNull();
    expect(r.take(a)).toEqual({ traceId: 'p1-c3', receivedAt: null, mode: 'walking', firstReceivedAt: 5_000, captures: 1 });
  });

  it('numbers captures per patrol', () => {
    const r = traceRecorder<object>();
    r.startPatrol();
    r.register({}, 0, 'walking');
    r.startPatrol();
    expect(r.register({}, 0, 'vehicle')).toBe('p2-c1');
  });
});

describe('traceEvent', () => {
  it('keeps what was recorded at the read under its own field, as the log writes the event name to kind (PR #143 review)', () => {
    const t = stageTrace({ traceId: 'p1-c1', mode: 'walking', plate: 'ABC123', at: 0, receivedAt: 5, box: { width: 100, height: 30 }, fix: { grade: 'acceptable', accuracy: 4, ageMs: 500 } });
    const e = traceEvent(t, { decidedAt: 9, accepted: false, held: 'confidence', confidence: 75, reasons: ['variants'], gate: 90, recordKind: 'permit' });
    expect(e).not.toHaveProperty('kind');
    expect({ ...e, t: 9, kind: 'capture_trace' }).toMatchObject({ kind: 'capture_trace', recordKind: 'permit', traceId: 'p1-c1', held: 'confidence' });
  });
});

describe('frameGapWatch', () => {
  it('reports a window with no frames', () => {
    const w = frameGapWatch();
    expect(w.observe(30_000, { frames: 450, seconds: 30 }, false)).toBeNull();
    expect(w.observe(60_000, { frames: 0, seconds: 30 }, true)).toEqual({ gapMs: 30_000, frames: 0, hidden: true, cause: 'no_frames' });
  });

  it('reports a pause with no window at all (the 85 s kind)', () => {
    const w = frameGapWatch();
    w.observe(30_000, { frames: 450, seconds: 30 }, false);
    expect(w.observe(115_000, { frames: 12, seconds: 31 }, true)).toEqual({ gapMs: 85_000, frames: 12, hidden: true, cause: 'no_window' });
  });

  it('reports a pause before the first window, though frames were read before it (PR #143 review)', () => {
    const w = frameGapWatch();
    expect(w.observe(100_000, { frames: 40, seconds: 100 }, true)).toEqual({ gapMs: 100_000, frames: 40, hidden: true, cause: 'no_window' });
    // Counted once: the next window on time is not a gap.
    expect(w.observe(130_000, { frames: 450, seconds: 30 }, false)).toBeNull();
  });

  it('ignores the short window at the end of a patrol and starts again after reset', () => {
    const w = frameGapWatch();
    w.observe(30_000, { frames: 450, seconds: 30 }, false);
    expect(w.observe(32_000, { frames: 0, seconds: 2 }, false)).toBeNull();
    w.reset();
    expect(w.observe(500_000, { frames: 300, seconds: 30 }, false)).toBeNull();
  });
});

describe('classifyEncounter: each failure stage is told apart', () => {
  const run = (r: Partial<EncounterRun>): EncounterRun => ({ id: 'e', expected: 'ABC123', framesInView: 6, readings: ['ABC123'], ...r });

  it.each([
    ['no frame while the plate was in view', run({ framesInView: 0, readings: [] }), 'missed', 'no_frame'],
    ['frames but no plate-shaped reading', run({ readings: [] }), 'missed', 'no_detection'],
    ['readings, none of them right, nothing captured', run({ readings: ['ABC128'] }), 'missed', 'not_read'],
    ['the right reading seen but no capture formed', run({ readings: ['ABC123', 'ABC128'] }), 'missed', 'not_captured'],
    ['the right reading seen, another one captured and held', run({ readings: ['ABC123', 'ABC128'], captured: 'ABC128', accepted: false, held: 'confidence' }), 'held', 'candidate_lost'],
    ['a wrong capture held, the right reading never seen', run({ readings: ['ABC128'], captured: 'ABC128', accepted: false, held: 'confidence' }), 'held', 'not_read'],
    ['captured right, held on confidence', run({ captured: 'ABC123', accepted: false, held: 'confidence' }), 'held', 'confidence_rejected'],
    ['captured right, held on location', run({ captured: 'ABC123', accepted: false, held: 'location' }), 'held', 'location_rejected'],
    ['captured right, opened from a patrol alert', run({ captured: 'ABC123', accepted: false, held: 'alert' }), 'held', 'held_other'],
    ['captured right, held with no timing at the read', run({ captured: 'ABC123', accepted: false, held: 'no_record_at_read' }), 'held', 'held_other'],
    ['captured right and accepted', run({ captured: 'abc 123', accepted: true }), 'auto_correct', 'auto_correct'],
    ['a wrong plate accepted unseen', run({ readings: ['ABC123', 'ABC128'], captured: 'ABC128', accepted: true }), 'auto_wrong', 'wrong_auto_accept'],
  ] as const)('%s', (_name, r, outcome, stage) => {
    expect(classifyEncounter(r)).toEqual({ outcome, stage });
  });
});

describe('scorecard', () => {
  const runs: EncounterRun[] = [
    ...Array.from({ length: 8 }, (_, i): EncounterRun => ({ id: `a${i}`, expected: 'ABC123', cohort: 'head-on', framesInView: 5, readings: ['ABC123'], captured: 'ABC123', accepted: true, visibleAt: 0, acceptedAt: 400 + i * 100 })),
    { id: 'w', expected: 'ABC123', cohort: 'oblique', framesInView: 5, readings: ['ABC128'], captured: 'ABC128', accepted: true },
    { id: 'm', expected: 'ABC123', cohort: 'oblique', framesInView: 0, readings: [], extraAccepts: 1 },
  ];

  it('counts every eligible encounter in the denominator and keeps wrong reads apart', () => {
    const s = scorecard(context, runs);
    expect(s.overall.denominator).toBe(10);
    expect(s.overall.counts).toEqual({ auto_correct: 8, auto_wrong: 1, held: 0, missed: 1 });
    expect(s.overall.rates.auto_correct).toBe(0.8);
    expect(s.overall.stages).toEqual({ auto_correct: 8, wrong_auto_accept: 1, no_frame: 1 });
    expect(s.overall.extraAccepts).toBe(1);
    expect(s.meetsFirstPassTarget).toBe(false);
    expect(s.byCohort.oblique!.denominator).toBe(2);
    expect(s.context.threshold).toBe(90);
  });

  it('times correct automatic reads only', () => {
    const s = scorecard(context, runs);
    expect(s.overall.latencyMs).toEqual({ p50: 700, p95: 1100, timed: 8 });
  });

  it('meets the target at 90 per cent and not by dropping misses', () => {
    const good: EncounterRun[] = Array.from({ length: 9 }, (_, i) => ({ id: `g${i}`, expected: 'ABC123', framesInView: 3, readings: ['ABC123'], captured: 'ABC123', accepted: true }));
    expect(FIRST_PASS_TARGET).toBe(0.9);
    expect(scorecard(context, [...good, { id: 'x', expected: 'ABC123', framesInView: 0, readings: [] }]).meetsFirstPassTarget).toBe(true);
    expect(scorecard(context, [...good.slice(1), { id: 'x', expected: 'ABC123', framesInView: 0, readings: [] }, { id: 'y', expected: 'ABC123', framesInView: 0, readings: [] }]).meetsFirstPassTarget).toBe(false);
    expect(scorecard(context, []).meetsFirstPassTarget).toBe(false);
  });

  it('flags a candidate that adds wrong automatic reads or misses as a regression', () => {
    const base = scorecard(context, runs).overall;
    const better = scorecard(context, runs.map((r) => r.id === 'm' ? { ...r, framesInView: 4, readings: ['ABC123'], captured: 'ABC123', accepted: true } : r)).overall;
    expect(pairedComparison(base, better)).toEqual({ autoCorrectDelta: 1, autoWrongDelta: 0, missedDelta: -1, regression: false });
    const worse = scorecard(context, runs.map((r) => r.id === 'a0' ? { ...r, captured: 'ABC128' } : r)).overall;
    expect(pairedComparison(base, worse).regression).toBe(true);
    expect(pairedComparison(base, scorecard(context, runs.slice(1)).overall).regression).toBe(true);
  });

  it('percentile uses the nearest rank', () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([5], 95)).toBe(5);
    expect(percentile([1, 2, 3, 4], 50)).toBe(2);
  });
});
