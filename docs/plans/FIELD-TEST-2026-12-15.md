# Field test 15 December 2026 · workplan

Source: two diagnostics exports from build 1.6.2 (372) on 15/12/2026, and the owner's feedback the
same day. Branch `feat/field-test-2026-12-15`. Findings and design: [PATROL-REVIEW](../PATROL-REVIEW.md),
[PERMITS-AND-EXEMPTIONS](../PERMITS-AND-EXEMPTIONS.md), [INFRINGEMENT-CONTRACT](../INFRINGEMENT-CONTRACT.md).

## Evidence

| Export | Patrol reads with an outcome | Corrected by the officer | Review time |
|---|---|---|---|
| 14/12 21:48 (UTC) | 31 | 11 | 190 s for 27 queued |
| 15/12 00:16 (UTC) | 88 | 55 | about 270 s for 45 opened; 7–13 s median per plate |

Correction patterns: leading 1 of VIC 1AB·2CD read as 7 (5); O↔Q (7); other one-character
slips (T/W, 6/8, 0/8). A read with another reading of the same car was corrected 31 of 57 times,
against 7 of 35 with none. The patrol reader captures as soon as two frames read *similar*
plates (`PatrolCamera` variant agreement), and the later frame's reading becomes the plate.

## 01 · Review, permits and photos (done on this branch, web over the air except 01e)

| Item | Status | Acceptance |
|---|---|---|
| 01a Valid permit recorded at the read, no review screen | Done | Smoke 59; confidence floor 80 |
| 01b Permit added at the vehicle (camera + text recognition), sent to CommandMAPS | Done | Smoke 59, server tests |
| 01c Offence 728 on hand-off contract 1.2, no new release gate | Done | Contract tests, server 728 test |
| 01d Read confidence and automatic review (`reviewConfidence.ts`, setting default 90) | Done | Unit tests on both exports: 0 corrected reads at ≥80; smoke 59 |
| 01e Landscape capture: rebind on display rotation (`PatrolCamera.java`) | Written, not built | APK build in CI; handset test below |
| 01f Full photo viewer: zoom, pan, turn, fit | Done | Smoke 05 and 38 |
| 01g One-tap reading check, auto-advance on quiet results, VIC leading-7 suggestion | Done | Unit tests; handset check (smoke does not reach the advance) |

## 02 · Read accuracy (in progress)

Raises the share of reads that clear the review level. Native work ships in an APK.

Rejected: holding a capture until a third frame breaks a tie. A car leaving view would never be
captured, and the frame for the evidence photo would be gone. Per-character voting over the 15/12
readings (which carry no frame counts) fixed 1 more plate of 71 (27 against 26 right), 5 more with
02a; real frame counts are needed first, hence 02b.

| Item | Scope | Acceptance |
|---|---|---|
| 02a VIC series at the read | Done (609fc65). `PlateRules.issuedSeries` and `plate.ts issuedSeries` (mirrored, shared `plate-readings.tsv`): a VIC 7AB·2CD reading, or T read for the 7, becomes 1AB·2CD | Vitest plateRules 199 passed; JUnit PlateRulesTest 9 passed |
| 02b Frame counts per car | Done, native not built. `ReadVotes` (pure Java) counts each frame's reading of a car before and after capture. The capture takes the reading more frames saw (this frame's on a tie, so capture timing is unchanged and no car is lost); every other reading is a variant; a `votes` event reports counts while the car stays in view (leader change, or every 500 ms). The review puts the most-seen reading first (`votedReadings`), and the `record` diagnostic carries the counts | JUnit ReadVotesTest 6 passed; Vitest; smoke |
| 02c O/Q evidence | Covered by 02b's counts in the `record` diagnostic: no glyph rule until the next export shows how O/Q splits across frames | Next export shows O/Q vote splits |
| 02d Calibration rerun | Re-score the next export with `reviewConfidence`; adjust weights only with evidence | Report: share auto-accepted, corrected reads above the level (must stay 0) |

## 01h · DRTV and official warning (owner 15/12/2026)

| Item | Status | Acceptance |
|---|---|---|
| Dismiss reasons *DRTV · driver returned to vehicle* and *Official warning* on 701, 702 and 728 | Done | Unit tests (dismissal, patrolAlert); smoke 07 (728 DRTV, warning, warning shown at the next scan) |
| Patrol offence banner: Issue, Official warning, DRTV, Dismiss (native two rows) | Done, native not built | patrolAlert tests; smoke 59 banner buttons; handset check |
| CommandMAPS console view of warnings | Implemented | Sightings shows the warning code, time and officer with the synced scan |

## Calibration and release candidate 1.6.5

Run `node scripts/patrol-calibration.mjs export.json 90` locally on a new diagnostics export. The report separates automatic records from reviewed outcomes and counts original reads corrected at or above the selected threshold. Missing scores are reported separately. O and Q totals count votes containing each letter. An automatic read has no independent correction label. A zero result with no reviewed examples above the threshold provides no accuracy evidence. Keep raw exports off GitHub.

The 728 hand-off keeps both scan timestamps. On the issued notice time from and offence time equal the observation time. Time to is absent. Apply migration 022 after 021 (offence time). Confirm server health advertises infringement-times, handoff-1.2 and field-permits before handset rollout. Keep the existing ZQ310 approval and release gates in force.

## 03 · Field qualification

1. CI: Vitest, PostgreSQL suite, both browser suites, Gradle `testDebugUnitTest` and `assembleDebug`.
2. Handset: offence banner with four answers fits and records DRTV and a warning; portrait and landscape patrol (walking and vehicle), rotate mid-run, check the saved
   photo is upright and uncropped; open the full photo, zoom and turn; run a 30+ plate patrol with
   the level at 90 and record accepted, reviewed and corrected counts; tap a reading chip; let a
   quiet result advance and press Stay on another.
3. Permit zone: add a displayed permit from its photo; check it in CommandMAPS; issue a 728 against
   a host declaring hand-off 1.2.
4. Rollout: server first (health lists `handoff-1.2`, `field-permits`), then the web build, then the
   APK. No merge, deployment or release without the owner's go-ahead.
