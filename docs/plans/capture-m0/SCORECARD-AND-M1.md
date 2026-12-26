# Capture M0 · baseline scorecard, replay harness plan and proposed M1 changes

**Capture workplan M0, 22 December 2026.** Companion to [INVENTORY.md](INVENTORY.md). Scoring code: `src/lib/captureTrace.ts` (`classifyEncounter`, `scorecard`, `pairedComparison`), tests in `tests/captureTrace.test.ts`. No real plates belong in Git, in this document or in general telemetry; fixtures here use invented plates, and labelled recordings stay in approved test storage.

## 1. Baseline to pin

Record every field before comparing builds. A scorecard without them is not comparable.

| Field | Value at M0 | Where to confirm |
|---|---|---|
| Code | `main` `7937355`, package 1.7.1. Deployed tag `v1.7.1` is `6b7ba15` (export header of build 687). | `git rev-parse`, export `build` |
| Native build | Build 687 for the web layer; the APK in use on the test handset | Settings → About, export `build.number` |
| Device | Model, Android version, thermal state at start | `patrol_stats.thermal`, `heatLevel` |
| Mode | Walking, Multi capture | `patrol_start.mode` |
| **Release confidence threshold** | **90** (`DEFAULT_AUTO_REVIEW_THRESHOLD`); permit floor 80 | `patrol_end.autoReviewThreshold` on the handset, which the officer can change |
| Location gate | Acceptable at ≤5 m and ≤2 s (`fixQuality.ts`) | unchanged in M0 |
| Capture rule | Two agreeing frames within 1.5 s; 6–8 characters with a letter and a digit | `PatrolCamera.analyze`, `PlateRules.autoCapture` |
| Build switch | `VITE_PLATEWATCH_CAPTURE_TRACE=on` for test builds only | `capture_trace` events present |

What the code already implies about the baseline, before any field number: a capture can only be accepted unseen when a timing or permit was recorded at the read, **only one reading** was counted for the car (each other reading costs 25 points, so any second reading leaves at most 75 against a gate of 90), there is no O or Q, and the fix is ≤5 m and ≤2 s. Every other capture goes to the live review queue at the end of the run. The 20 December leads (every reviewed read corrected, street GPS at 5 to 7 m) are consistent with that, but the reviewed set was selected, so it is not an accuracy rate.

## 2. Scorecard

One row per independently counted eligible plate encounter on a defined pass (workplan §4). Expected plates are labelled before anyone sees the app's output, and plates one app missed are never dropped.

| Outcome | Meaning | Failure stages (`classifyEncounter`) |
|---|---|---|
| Correct automatic first-pass read | Captured, right, accepted without the officer | `auto_correct` |
| Wrong automatic read | Accepted without the officer, wrong plate. Safety metric: reported on its own, never averaged | `wrong_auto_accept` |
| Captured, not confidently accepted | Held for the officer | `candidate_lost`, `not_read`, `confidence_rejected`, `location_rejected`, `held_other` |
| Missed entirely | No capture while in view | `no_frame`, `no_detection`, `not_read`, `not_captured` |

Duplicates and spurious accepts are counted separately (`extraAccepts`). A manual correction, a second attempt or a revisit never counts as first-pass success.

Report, for the whole pass and per cohort (head-on, oblique left and right, low light, motion blur, partial occlusion, custom and interstate, adjacent look-alikes):

- numerator, denominator and proportion for each outcome;
- failure stage counts;
- visible-to-accepted latency p50 and p95 for correct automatic reads only, with misses reported beside it so poor coverage never flatters the timing;
- context fields from §1.

**Release gate:** correct automatic first-pass reads ≥ 90% of all eligible encounters at the unchanged threshold, with no increase in wrong automatic reads or misses against the paired baseline (`pairedComparison`). The Vert 98 of 100 observation is a comparison to aim for, not a matched baseline.

### Baseline sheet (to fill)

| Run | Kind | Encounters | Auto correct | Auto wrong | Held | Missed | p50 / p95 ms | Threshold | Build | Device |
|---|---|---|---|---|---|---|---|---|---|---|
| B1 | field, walking | | | | | | | 90 | | |
| B2 | replay of B1 clips | | | | | | | 90 | | |

## 3. Replay harness plan

Three levels, built in this order so the same labelled encounters can score every build.

1. **Decision replay in CI (no device).** Feed recorded per-frame ML Kit lines (text, box, corners, frame time) through the capture decisions and score with `scorecard`. Needs the agreement and voting loop in `PatrolCamera.analyze` lifted into a pure `CaptureDecider` (plain Java beside `ReadVotes`, with a TypeScript mirror or shared vectors as `PlateRules` has). Fixtures: invented plates only, in `tests/fixtures/capture-frames/`. This makes "same clips reproducibly score on baseline" a unit test. First M1 task, behaviour unchanged.
2. **Clip replay on a test build.** A debug-only frame source in the patrol camera reads an approved recording instead of the camera, at its own frame times, with the build switch on. Scores the real ML Kit and pacing on the device. Recordings and their labels stay in approved test storage; only scorecards and plate-free traces leave it.
3. **Field pass.** Independent expected list, matched route, alternating order, cohorts recorded before outputs are seen. `capture_trace` and `capture_gap` locate each failure; the labels file joins encounters to trace IDs by time.

Label file (approved storage only): `{ id, expected, cohort, eligible, visibleFrom, visibleTo, side, notes }` per encounter, plus the §1 context.

## 4. Proposed M1 changes, smallest first

Each is a separate small PR with a failing replay or unit case first, scored by paired replay. None lowers the threshold.

| # | Failure stage | Change | Size | Measure |
|---|---|---|---|---|
| 1 | Replay harness | Lift the agreement and voting loop into pure `CaptureDecider`; shared vectors. No behaviour change. | Medium | Baseline replay scores identically before and after |
| 2 | Original evidence (20 Dec: first read lost when the vote winner replaced it) | Carry the car's first reading and per-reading frame counts on the sighting and keep them on the scan record beside `raw`. No change to what is captured. | Small | Record keeps both readings; review shows both |
| 3 | `confidence_rejected` with the right plate captured | Score agreement, not the count of other readings: no 25-point loss per alternative when the kept reading leads by a clear frame margin over enough frames. Coordinate with #139, which changes the same module. | Small | Auto correct up, auto wrong not up, on the same encounters |
| 4 | `candidate_lost`, `not_captured` | While a car stays visible and agreement is weak, collect a few more frames within a fixed budget (for example 600 ms walking) before choosing; weight sharp, larger crops. | Medium | Candidate lost and latency p95 on replay |
| 5 | `no_frame` (20 Dec ~85 s pause) | Observe screen-off, background and resume in the patrol camera; log them, check frames arrive after resume as after a bind, and mark captures made just after a resume. | Small | `capture_gap` counts and causes on a lock-screen test |
| 6 | Custom and short plates never auto-capture | Treat format as a clue: allow letters-only and 2–5 character readings with stronger agreement (more frames). | Small | Custom/interstate cohort; wrong auto-accept on look-alike negatives |
| 7 | `location_rejected` | **Decided and built (owner, 26/12/2026):** a confident read is accepted at up to 10 m on a fix of up to 2 s; a permit matched to its registered address still needs 5 m. In the logs to 20/12, 96 of 189 reads with a fix met 5 m and 2 s, and 173 met 10 m and 2 s. | Built | Held-on-location share by cohort |

Out of M1 scope: acceptance at the read instead of at the end of the run, and plates with no list record at the read always being held. Both belong to M3 (live queue removal). Model or detector changes only if replay shows the remaining bottleneck needs them.
