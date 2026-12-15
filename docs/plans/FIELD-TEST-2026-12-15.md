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

| Item | Scope | Acceptance |
|---|---|---|
| 02a VIC series at the read | `PlateRules.reading` and `stateReading` (mirrored, shared `plate-readings.tsv`): a VIC 7AB·2CD reading becomes 1AB·2CD | Shared fixture rows pass in Vitest and JUnit |
| 02b Consensus capture | New `ReadVote` (pure Java, JUnit): readings of one car within the agreement gap are pooled; two exact reads capture at once; a pair that only agrees as variants waits for one more frame (up to the gap) and captures the per-character majority; the others are reported as variants | JUnit cases from the export's corrected pairs; `capture`/`variant` diagnostics carry the votes |
| 02c O/Q evidence | Record which frames read O and which Q (votes in diagnostics) before any glyph rule | Next export shows O/Q vote splits |
| 02d Calibration rerun | Re-score the next export with `reviewConfidence`; adjust weights only with evidence | Report: share auto-accepted, corrected reads above the level (must stay 0) |

## 03 · Field qualification

1. CI: Vitest, PostgreSQL suite, both browser suites, Gradle `testDebugUnitTest` and `assembleDebug`.
2. Handset: portrait and landscape patrol (walking and vehicle), rotate mid-run, check the saved
   photo is upright and uncropped; open the full photo, zoom and turn; run a 30+ plate patrol with
   the level at 90 and record accepted, reviewed and corrected counts; tap a reading chip; let a
   quiet result advance and press Stay on another.
3. Permit zone: add a displayed permit from its photo; check it in CommandMAPS; issue a 728 against
   a host declaring hand-off 1.2.
4. Rollout: server first (health lists `handoff-1.2`, `field-permits`), then the web build, then the
   APK. No merge, deployment or release without the owner's go-ahead.
