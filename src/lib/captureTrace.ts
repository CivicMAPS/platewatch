/**
 * Capture workplan M0 (22 Dec 2026, docs/plans/capture-m0/): test-only tracing of first-pass patrol
 * capture, and the scorecard that labelled replays and field passes are scored with.
 *
 * Two halves, kept apart on purpose:
 * - **Stage traces** (`stageTrace`, `frameGapWatch`): what the patrol pipeline did with one
 *   capture, as times, counts and reason codes. They never hold a plate string: a trace says
 *   whether the first reading was kept and how far it was from the kept one, not what either was.
 *   They are written to the diagnostics log only in a test build (`VITE_PLATEWATCH_CAPTURE_TRACE=on`)
 *   with diagnostics on, so a live build records nothing new.
 * - **Scoring** (`classifyEncounter`, `scorecard`): an independent expected plate against what the
 *   app did, per encounter. Expected plates come from labelled synthetic or approved test fixtures
 *   and stay in approved test storage; nothing here sends or logs them.
 *
 * The categories are the workplan's (§4): correct automatic first-pass read, wrong automatic read,
 * captured but not confidently accepted, missed entirely. A manual correction, a second attempt or
 * a later revisit never counts as first-pass success.
 */
import { editDistance, plateKey } from './plate';
import type { FixQuality } from './fixQuality';
import { readAsIs, type ConfidenceReason } from './reviewConfidence';

/* ───────────────────────────── Build switch ───────────────────────────── */

/** The build switch: only the exact value `on` turns stage tracing on (test builds only). */
export function captureTraceSwitch(env: Record<string, unknown> = import.meta.env ?? {}): boolean {
  return env.VITE_PLATEWATCH_CAPTURE_TRACE === 'on';
}

let traceBuild = captureTraceSwitch();

/** Tests only: the build sets the switch. */
export function setCaptureTraceForTest(on: boolean): void {
  traceBuild = on;
}

/** Stage traces are written only in a test build, and only while field diagnostics are recording. */
export function captureTraceEnabled(diagnosticsOn: boolean): boolean {
  return traceBuild && diagnosticsOn;
}

/* ───────────────────────────── Stage traces ───────────────────────────── */

/** Why a patrol capture went to review instead of being accepted (scan view `needsReview`), or null. */
/**
 * `alert`: opened from a patrol alert during the run; `suppressed`: dismissed earlier this session
 * nearby; `closed`: still queued when the scan screen closed (reviewed after the next start).
 */
export type HeldBecause = 'restored' | 'no_record_at_read' | 'hot' | 'action' | 'location' | 'confidence' | 'other_plate' | 'threshold_off' | 'timing_closed' | 'alert' | 'suppressed' | 'closed';

/** What the pipeline did with one capture. No plate strings (see the module comment). */
export interface StageTrace {
  /** Opaque per capture in this patrol (`p<patrol>-c<n>`); links a trace to the decision written later. */
  traceId: string;
  mode: 'walking' | 'vehicle';
  manual: boolean;
  /** Frame time of the capture (the sighting's `at`). */
  capturedAt: number;
  /**
   * When the web layer received this same sighting (capture-to-web delay), or null when only an
   * earlier capture of the car was traced.
   */
  receivedAt: number | null;
  /** First frame that read this car (native, frame clock), when the native build reports it. */
  firstSeenAt: number | null;
  /**
   * When the first capture of this car reached the web layer, and how many captures dedup folded
   * into this trace (1 for one capture). Kept apart from `receivedAt`, which pairs with `capturedAt`.
   */
  encounterReceivedAt: number;
  captures: number;
  /** Frames that read this car by the latest vote report, and how many distinct readings they gave. */
  frames: number | null;
  readings: number;
  /** Share of those frames that read the kept plate (0–1), or null without counts. */
  keptShare: number | null;
  /** Rank of the kept plate among the readings by frame count (0 = most frames), or null without counts. */
  keptRank: number | null;
  /** Whether the first reading counted for the car is the plate kept, and its edit distance from it. */
  firstReadKept: boolean | null;
  firstReadDistance: number | null;
  /** Whether the clean-up changed the characters read (raw differs beyond spacing). */
  cleanedUp: boolean;
  /** Plate box in the saved frame (pixels): the crop the reader had to work with. */
  cropWidth: number;
  cropHeight: number;
  /** Position quality at the capture (`fixQuality.ts`). */
  fix: { grade: FixQuality['grade']; accuracy: number | null; ageMs: number | null };
}

/** The decision written for a traced capture: accepted unseen, or held for the officer and why. */
export interface TraceDecision {
  traceId: string;
  decidedAt: number;
  accepted: boolean;
  held: HeldBecause | null;
  confidence: number;
  reasons: readonly ConfidenceReason[];
  /** The gate the read was held against: the officer's threshold, or the permit floor. */
  gate: number;
  /**
   * What was recorded at the read. Not `kind`: the diagnostics log writes the event name there
   * (PR #143 review).
   */
  recordKind: 'timing' | 'permit' | 'none';
}

/** The `capture_trace` event body: the stage trace and its decision, without the trace ID twice. */
export function traceEvent(trace: StageTrace, decision: Omit<TraceDecision, 'traceId'>): StageTrace & Omit<TraceDecision, 'traceId'> {
  return { ...trace, ...decision };
}

export interface TraceInput {
  traceId: string;
  mode: 'walking' | 'vehicle';
  manual?: boolean;
  plate: string;
  raw?: string;
  at: number;
  receivedAt: number | null;
  firstSeenAt?: number;
  /** The first capture of this car (defaults to `receivedAt`) and captures folded in (default 1). */
  encounterReceivedAt?: number;
  captures?: number;
  /** Frame counts per reading in first-read order (the `votes` event), when they have arrived. */
  votes?: Record<string, number>;
  box: { width: number; height: number };
  fix: Pick<FixQuality, 'grade' | 'accuracy' | 'ageMs'>;
}

/** The stage trace of one capture (pure; the caller decides whether it is written). */
export function stageTrace(i: TraceInput): StageTrace {
  const plate = plateKey(i.plate);
  const counts = i.votes ? Object.entries(i.votes).map(([r, n]) => [plateKey(r), n] as const) : [];
  const frames = counts.length ? counts.reduce((s, [, n]) => s + n, 0) : null;
  const kept = counts.find(([r]) => r === plate)?.[1] ?? 0;
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  const rank = ranked.findIndex(([r]) => r === plate);
  const first = counts[0]?.[0];
  return {
    traceId: i.traceId,
    mode: i.mode,
    manual: !!i.manual,
    capturedAt: i.at,
    receivedAt: i.receivedAt,
    firstSeenAt: i.firstSeenAt ?? null,
    encounterReceivedAt: i.encounterReceivedAt ?? i.receivedAt ?? i.at,
    captures: i.captures ?? 1,
    frames,
    readings: counts.length || 1,
    keptShare: frames ? Math.round((kept / frames) * 100) / 100 : null,
    keptRank: counts.length ? (rank < 0 ? counts.length : rank) : null,
    firstReadKept: first === undefined ? null : first === plate,
    firstReadDistance: first === undefined ? null : editDistance(first, plate),
    cleanedUp: !readAsIs(i.raw, i.plate),
    cropWidth: Math.round(i.box.width),
    cropHeight: Math.round(i.box.height),
    fix: { grade: i.fix.grade, accuracy: i.fix.accuracy, ageMs: i.fix.ageMs },
  };
}

/**
 * Frame continuity for a patrol: fed each native `stats` window as it arrives. Reports a gap when a
 * window read no frames, or when more than `factor` intervals passed since the previous window (the
 * 20 Dec export's 85 s pause had no window at all). `hidden` is the page's visibility at arrival.
 */
export function frameGapWatch(intervalMs = 30_000, factor = 2) {
  let last: number | null = null;
  return {
    observe(now: number, w: { frames?: number; seconds: number }, hidden: boolean): { gapMs: number; frames: number; hidden: boolean; cause: 'no_window' | 'no_frames' } | null {
      // The first window has none before it: its own length covers the time since the patrol started.
      const since = last === null ? Math.round(w.seconds * 1000) : now - last;
      last = now;
      if (since > intervalMs * factor) return { gapMs: since, frames: w.frames ?? 0, hidden, cause: 'no_window' };
      if ((w.frames ?? 0) === 0 && w.seconds >= 5) return { gapMs: Math.round(w.seconds * 1000), frames: 0, hidden, cause: 'no_frames' };
      return null;
    },
    reset(): void { last = null; },
  };
}

/**
 * Which captures are traced in this patrol, and whose decision is already written: a capture leaves
 * the queue by several paths (accepted, held at the end of the run, opened from an alert, suppressed),
 * and each path takes its registration once, so every traced capture gets exactly one decision.
 */
/** A traced capture: `receivedAt` is this capture's own; `firstReceivedAt` the car's first capture. */
export interface TraceRegistration {
  traceId: string;
  receivedAt: number | null;
  mode: 'walking' | 'vehicle';
  firstReceivedAt: number;
  captures: number;
}

export function traceRecorder<T extends object>() {
  const live = new WeakMap<T, TraceRegistration>();
  const done = new WeakSet<T>();
  let runs = 0, captures = 0;
  return {
    startPatrol(): void { runs++; captures = 0; },
    register(item: T, receivedAt: number, mode: 'walking' | 'vehicle'): string {
      const traceId = `p${runs}-c${++captures}`;
      live.set(item, { traceId, receivedAt, mode, firstReceivedAt: receivedAt, captures: 1 });
      return traceId;
    },
    /**
     * One car, one trace: when dedup folds `dropped` into `kept`, `kept` takes the trace ID and first
     * receipt of the car's earlier capture, keeps its own receipt time (which pairs with its own
     * capture data), and `dropped` gets no decision of its own (PR #143 review).
     */
    merge(kept: T, dropped: T): void {
      const a = done.has(kept) ? undefined : live.get(kept), b = done.has(dropped) ? undefined : live.get(dropped);
      if (!b) return;
      const earlier = a && a.firstReceivedAt <= b.firstReceivedAt ? a : b;
      live.set(kept, {
        traceId: earlier.traceId,
        receivedAt: a ? a.receivedAt : null,
        mode: a?.mode ?? b.mode,
        firstReceivedAt: earlier.firstReceivedAt,
        captures: (a?.captures ?? 0) + b.captures,
      });
      done.add(dropped);
    },
    /** The capture's registration, once: null when it was never traced or its decision is written. */
    take(item: T): TraceRegistration | null {
      const t = live.get(item);
      if (!t || done.has(item)) return null;
      done.add(item);
      return t;
    },
  };
}

/* ───────────────────────────── Scoring ───────────────────────────── */

/** Workplan §4 categories, per independently counted eligible encounter. */
export type EncounterOutcome = 'auto_correct' | 'auto_wrong' | 'held' | 'missed';

/**
 * The pipeline stage an encounter failed at (or `auto_correct`):
 * - `no_frame`: no camera frame was analysed while the plate was in view (lifecycle, pause);
 * - `no_detection`: frames were read but no plate-shaped reading was found for it;
 * - `not_read`: plate-shaped readings, none of them the expected plate;
 * - `not_captured`: the expected plate was read but no capture was formed (no agreement);
 * - `candidate_lost`: the expected plate was read, but another reading was captured;
 * - `confidence_rejected`, `location_rejected`, `held_other`: captured correctly, not accepted;
 * - `wrong_auto_accept`: a wrong plate was accepted unseen (a safety metric, never averaged away).
 */
export type FailureStage = 'auto_correct' | 'no_frame' | 'no_detection' | 'not_read' | 'not_captured' | 'candidate_lost' | 'confidence_rejected' | 'location_rejected' | 'held_other' | 'wrong_auto_accept';

/** What the app did for one encounter, from a replay or a labelled field pass (test storage only). */
export interface EncounterRun {
  id: string;
  /** Independent expected plate, labelled before the app's output was seen. */
  expected: string;
  /** Scenario cohort (angle, light, motion, custom/interstate, adjacent look-alike…). */
  cohort?: string;
  /** Frames analysed while the plate was in view, and plate-shaped readings found for it. */
  framesInView: number;
  readings: readonly string[];
  /** The plate captured on the first pass, if any. */
  captured?: string;
  /** Accepted without the officer on the first pass (only meaningful when captured). */
  accepted?: boolean;
  held?: HeldBecause | null;
  /** When the plate became visible and when the correct read was accepted (ms), for latency. */
  visibleAt?: number;
  acceptedAt?: number;
  /** Extra accepted captures for this encounter (duplicates or spurious): counted separately. */
  extraAccepts?: number;
}

export function classifyEncounter(r: EncounterRun): { outcome: EncounterOutcome; stage: FailureStage } {
  const expected = plateKey(r.expected);
  const readings = r.readings.map(plateKey);
  if (r.captured === undefined || plateKey(r.captured) === '') {
    if (r.framesInView <= 0) return { outcome: 'missed', stage: 'no_frame' };
    if (!readings.length) return { outcome: 'missed', stage: 'no_detection' };
    return { outcome: 'missed', stage: readings.includes(expected) ? 'not_captured' : 'not_read' };
  }
  const right = plateKey(r.captured) === expected;
  if (r.accepted) return right ? { outcome: 'auto_correct', stage: 'auto_correct' } : { outcome: 'auto_wrong', stage: 'wrong_auto_accept' };
  if (!right) return { outcome: 'held', stage: readings.includes(expected) ? 'candidate_lost' : 'not_read' };
  return { outcome: 'held', stage: r.held === 'confidence' ? 'confidence_rejected' : r.held === 'location' ? 'location_rejected' : 'held_other' };
}

/** Nearest-rank percentile of `values` (0–100), or null when empty. */
export function percentile(values: readonly number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!;
}

export interface Tally {
  denominator: number;
  counts: Record<EncounterOutcome, number>;
  /** Proportions of the denominator, rounded to 3 places. */
  rates: Record<EncounterOutcome, number>;
  stages: Partial<Record<FailureStage, number>>;
  extraAccepts: number;
  /** Visible-to-accepted for correct automatic reads only (misses are reported, never timed). */
  latencyMs: { p50: number | null; p95: number | null; timed: number };
}

function tally(runs: readonly EncounterRun[]): Tally {
  const counts: Record<EncounterOutcome, number> = { auto_correct: 0, auto_wrong: 0, held: 0, missed: 0 };
  const stages: Partial<Record<FailureStage, number>> = {};
  const latency: number[] = [];
  let extraAccepts = 0;
  for (const r of runs) {
    const c = classifyEncounter(r);
    counts[c.outcome]++;
    stages[c.stage] = (stages[c.stage] ?? 0) + 1;
    extraAccepts += r.extraAccepts ?? 0;
    if (c.outcome === 'auto_correct' && r.visibleAt !== undefined && r.acceptedAt !== undefined) latency.push(r.acceptedAt - r.visibleAt);
  }
  const n = runs.length;
  const rate = (k: number) => (n ? Math.round((k / n) * 1000) / 1000 : 0);
  return {
    denominator: n,
    counts,
    rates: { auto_correct: rate(counts.auto_correct), auto_wrong: rate(counts.auto_wrong), held: rate(counts.held), missed: rate(counts.missed) },
    stages,
    extraAccepts,
    latencyMs: { p50: percentile(latency, 50), p95: percentile(latency, 95), timed: latency.length },
  };
}

/** What the run was measured on: without these, two scorecards cannot be compared. */
export interface ScorecardContext {
  appVersion: string;
  commit: string;
  nativeBuild: string;
  device: string;
  mode: 'walking' | 'vehicle';
  /** The confidence threshold in force (Settings → Skip review for confident reads). */
  threshold: number;
  /** Route or fixture set, and whether it is a replay, lab or field run. */
  dataset: string;
  kind: 'replay' | 'lab' | 'field';
}

export interface Scorecard {
  context: ScorecardContext;
  overall: Tally;
  byCohort: Record<string, Tally>;
  /** First-release gate (§1): correct automatic first-pass reads / all eligible encounters ≥ 0.9. */
  meetsFirstPassTarget: boolean;
}

export const FIRST_PASS_TARGET = 0.9;

export function scorecard(context: ScorecardContext, runs: readonly EncounterRun[]): Scorecard {
  const cohorts = new Map<string, EncounterRun[]>();
  for (const r of runs) {
    const key = r.cohort ?? 'unlabelled';
    cohorts.set(key, [...(cohorts.get(key) ?? []), r]);
  }
  const overall = tally(runs);
  return {
    context,
    overall,
    byCohort: Object.fromEntries([...cohorts].map(([k, rs]) => [k, tally(rs)])),
    meetsFirstPassTarget: overall.denominator > 0 && overall.counts.auto_correct / overall.denominator >= FIRST_PASS_TARGET,
  };
}

/**
 * Paired comparison of a candidate against the baseline on the same encounters (M1 exit): better
 * when correct automatic reads rise and wrong automatic reads and misses do not.
 */
export function pairedComparison(baseline: Tally, candidate: Tally): { autoCorrectDelta: number; autoWrongDelta: number; missedDelta: number; regression: boolean } {
  const autoCorrectDelta = candidate.counts.auto_correct - baseline.counts.auto_correct;
  const autoWrongDelta = candidate.counts.auto_wrong - baseline.counts.auto_wrong;
  const missedDelta = candidate.counts.missed - baseline.counts.missed;
  return { autoCorrectDelta, autoWrongDelta, missedDelta, regression: autoWrongDelta > 0 || missedDelta > 0 || baseline.denominator !== candidate.denominator };
}
