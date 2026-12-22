# PlateWatch field diagnostics remediation · 22 December 2026

**Start here.** The handset maintainer should take WS01 and the capture maintainer should take WS02. Start WS03 inspection and WS08 baseline collection in parallel. Claim an ID that has no PR below in a small implementation PR from current main, reference this plan and attach the failing regression case before changing behaviour. Split unrelated fixes. The labels below apply only to this plan.

This is a documentation change against main `9e4ed82`. It supplements [PR #132](https://github.com/CivicMAPS/platewatch/pull/132), which covers a separate end-to-end review. No change to production, printer settings, thresholds or council data is authorised by this plan.

## Implementation PRs

| Workstream | PR | Still needs a field check |
| --- | --- | --- |
| WS01 | [#138](https://github.com/CivicMAPS/platewatch/pull/138) | Android sleep, delayed callbacks and corrections; the 30-minute change is not attributed |
| WS02 | [#139](https://github.com/CivicMAPS/platewatch/pull/139) | Adjacent vehicles, badges and late frame association |
| WS03 | [#140](https://github.com/CivicMAPS/platewatch/pull/140) | A witnessed synthetic notice and a PinForce control print |
| WS05 | [#141](https://github.com/CivicMAPS/platewatch/pull/141) | The same labelled clips cold and warm: throughput, battery, missed plates |
| WS07, WS08 | [#143](https://github.com/CivicMAPS/platewatch/pull/143) (capture trace and scorecard only) | Labelled baseline passes; the rest of WS07 |
| WS04, WS06 | None yet | All |

A merged PR does not close its workstream: the pass conditions below still apply.

## Evidence and limits

The 22 December 10:48 AEDT export contains 1,463 events from 20–22 December. The first web build 687 check was at 22:34:53 AEDT on 21 December. All patrol samples and printer inspections precede it, during build 647. The export header identifies 1.7.1 build 687 (`6b7ba15`). Use collection time for replay analysis and occurrence time for enforcement chronology. Keep the raw export private. Use synthetic fixtures with invented identifiers.

## P0 · Verify before operational sign-off

### WS01 · Timing and street-side alarms — handset and Android

- 211 expiry rows represent 47 observation IDs and 48 distinct observation/deadline pairs. The 163 repeated pairs include session replays. In `src/lib/timingLife.ts`, the expiry log guard is an in-memory set keyed by observation ID. Allowance expiry keeps the timing open. Window closure is a separate persisted transition. Check those side effects independently.
- Reproduce a 30-minute observation, expiry, rescan at 57 minutes and a deadline advancing exactly 30 minutes. Trace the original read, policy, corrections, extensions and persisted revision. Require a recorded reason for an authorised change. Preserve the original start and prior decision. Test same-session and cold-start behaviour.
- In `src/lib/sideAlarm.ts` and `segmentAlarm.ts`, replay 19 eligible vehicles on one side, an opposite-side control and a later pass. Correct or void the latest member. Verify one current return target per side and pass, recalculation from the remaining eligible members and rejection of superseded native callbacks. Preserve the separate heads-up stage.
- Seven returns fired, six within 100 ms and one 13.625 seconds late. Compare target, native fire and collection timestamps. Exercise background, restart, snooze past close and delayed collection. A deferred explanation is silent by design. Verify no ring or actionable return after close.
- **Pass** when repeated sweeps and restarts produce one persisted close, no duplicate enforcement effects and no stale alarm. Extend `timingLife`, `sideAlarm`, `segmentAlarm` and `segmentAlarmNative` tests. Coordinate event identity with WS07.

### WS02 · Registration review and evidence — capture

- Officers corrected 28 of 35 patrol-engine records and 29 of 46 records overall. This selected set cannot estimate accuracy across all sightings. One restored review scored 100 and was corrected. The score in `src/lib/reviewConfidence.ts` is heuristic. The export does not show that this example bypassed review.
- Replay similar glyphs, extra edge characters, reversed order, competing frame votes and adjacent vehicles through `patrolReview.ts` and the scan view. Include restore at score 100 and both sides of the configured threshold. Compare the chosen frame with the actual vehicle before attributing an error to OCR.
- **Pass** when unresolved conflicts require review, edits retain original evidence and audit history, and the corrected identity reruns permit, timing and overstay checks without leaving an active orphan. Add `reviewConfidence` and `patrolReview` regressions and verify WS01 alarm membership. Measure reviewed and independently sampled auto-accepted reads separately before tuning.

### WS03 · Shared Zebra — print and Android

- Two inspections failed at connection with IOException. Two returned ready=false with unknown model and width. The 138 unpaired entries include state checks in `src/lib/printer.ts`. They cannot establish 138 disconnects or the active printer language.
- Extend `printer` and `printFailure` tests for missing pairing, partial reply, unknown width, incompatible mode, disconnect during send and uncertain delivery. Record stage, elapsed time and capability result without device identifiers. Keep inspection read-only. Do not change the shared PinForce configuration.
- **Pass** when blocked attempts give an accurate reason and uncertain delivery cannot silently retry. On an authorised device, verify one legible synthetic 58 mm notice against the approved template, confirm unchanged settings and check PinForce still prints. Keep physical qualification open until witnessed.

### WS08 · Baseline and release verification — field QA

1. Before fixes, record the exact native and web build, device, thermal state and test conditions. Repeat on build 687 if available and on the candidate. Label any missing baseline. Start with walking patrol and repeat vehicle mode separately.
2. Exercise offline capture, restart, correction, opposite sides, permit boundaries, expiry, overstay, background return, window close and synthetic printing. Include cold and warmed-device runs. Use the same route and labelled cases for comparison.
3. For every case record build, mode, expected and actual outcome, redacted evidence reference, pass/fail/blocked, owner and linked fix. Compare correction counts with denominators, location grades, latency percentiles, alarm offsets and print outcome. Never treat a missing hardware run as passed.
4. **Pass** only with all P0 scenarios demonstrated on the candidate, no unresolved identity or timing discrepancy, physical print evidence and documented P1 disposition. Follow [repository gates](../../AGENTS.md) separately for every merge and release.

## P1 · Supporting fixes

| ID and owner | Evidence and implementation starting point | Regression and acceptance |
| --- | --- | --- |
| WS04 · Location | 42 acceptable, 35 review and 5 refresh fixes across 82 sightings. Trace shutter-time selection in `geo.ts` and grading in `fixQuality.ts` under `src/lib`. | Simulate stale, future, missing and opposite-kerb fixes. Keep raw coordinates separate from matched geometry, reject future fixes and require confirmation for ambiguous sides. Verify no silent reassignment across permit areas. |
| WS05 · Capture performance | Walking OCR averaged about 39 ms at thermal level 0 and 121 ms at level 3, weighted by completed reads. Inspect pacing in `src/lib/patrol.ts`. Heat and workload may both contribute. | Replay identical clips at levels 0–3 and recovery. Measure paced and dropped frames separately, throughput, latency and verified reads. Require bounded work, recovery without oscillation and no loss of labelled correct reads on the fixed set. Compare sustained walking runs with WS08. |
| WS06 · Permit data | All nine address checks returned `no_address_point`. Trace source coverage, import, lookup keys and `src/lib/addressMatch.ts` separately from GPS. | Extend `permitAddress`, `addressMatch` and `borderPermit` tests with missing points, valid points, wrong council, adjacent sides and eligible 23B/24B border cases. Missing evidence must prompt confirmation where required. Never infer entitlement solely from proximity. |
| WS07 · Diagnostics | Repeated expiry and unpaired rows complicate attribution. Start in `src/lib/diagnostics.ts` with WS01 and WS03. | Stamp native/web build and session at collection. Distinguish occurrence, replay and collection. Group by observation and deadline revision. Coalesce unchanged printer status while retaining transitions and counts. Test restart, revised deadline, reconnect and legacy export parsing. Preserve genuine changes without adding personal data. |

## Implementation handoff

Use the named suites in `tests/*.test.ts` first. Run `npm run typecheck`, full `npm test` with `PLATEWATCH_TEST_DATABASE_URL` pointing to a disposable PostgreSQL 16 database, and `npm run server:build`. Run native unit tests for Android changes. Include before/after results, remaining field gates and rollback instructions with each PR. Revert isolated changes if qualification regresses. Preserve existing observations and evidence across rollback.
