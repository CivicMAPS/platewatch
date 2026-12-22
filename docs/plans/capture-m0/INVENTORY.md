# Capture M0 · code and test path inventory

**Capture workplan M0, 22 December 2026.** Pinned at `main` `7937355` (PR #137), package version 1.7.1. Foot patrol (walking, Multi capture) first. This maps where a plate goes from camera frame to saved, accepted or held record, and which tests cover each stage. Line numbers are at `7937355` and will drift.

Related open work, not duplicated here: [#136](https://github.com/CivicMAPS/platewatch/pull/136) (field diagnostics plan WS01–WS08), [#139](https://github.com/CivicMAPS/platewatch/pull/139) (WS02 review confidence and restore), [#141](https://github.com/CivicMAPS/platewatch/pull/141) (WS05 thermal pacing), [#138](https://github.com/CivicMAPS/platewatch/pull/138) (WS01 timing), [#140](https://github.com/CivicMAPS/platewatch/pull/140) (WS03 Zebra). M0 adds the per-capture stage trace and scorecard that #136 WS07/WS08 call for but do not yet specify for first-pass capture.

## Pipeline at a glance

```
CameraX frame ─▶ pacing ─▶ ML Kit on guide band ─▶ plate-shaped line ─▶ PlateRules clean-up
   (bind/retry)    (ThermalPacer)   (PatrolCamera.analyze)  (plateShaped, aspect ≥1.2)  (reading, autoCapture 6–8 chars)
        │
        ▼
ReadVotes per car ─▶ two frames agree (≤1.5 s walking) ─▶ capture = vote leader ─▶ `sighting` event + saved JPEG
        │                                                                              │
        └─ later frames: `variant`, `votes` events ─────────────────────────────────────┤
                                                                                       ▼
scan view: fix at capture (geo.latestAtCapture) ─▶ dedup (sightingDedup) ─▶ queue ─▶ realtime check at read
   ─▶ timing or permit recorded at read ─▶ end of run: needsReview / auto-accept (reviewConfidence + fixQuality)
   ─▶ held items go to the review screen (live queue) ─▶ record, correction, sync outbox
```

## Stage by stage

| Stage | Code | What it decides today | Tests |
|---|---|---|---|
| Camera lifecycle | `android/.../PatrolCamera.java` `start` 254, `bindCamera` 363, `rebindForRotation` 420, `retryCamera` 442, `finish` 508 | Binds preview and analysis to the Activity lifecycle (CameraX pauses on screen off and resumes by itself). One retry per patrol if no frame arrives within 2 s of a bind or the camera reports an error; a second failure ends the patrol. There is **no** explicit handling or logging of screen lock, app background or resume, so a pause shows only as a missing `patrol_stats` window. | `StatsWindowTest`, `ModeExplainerTest` (native); no lock or resume test. |
| Frame pacing | `ThermalPacer.java`, `PatrolCamera.analyze` 965, `updateFrameRate` 1239 | Level 0 uncapped; level 1 about 6 reads/s; level 2+ about 3 reads/s; frame-rate cap follows. Frames counted as read, dropped (OCR busy) or paced. | `ThermalPacerTest`, `StatsWindowTest`. #141 changes severe-heat walking pacing. |
| Crop and detection | `PatrolCamera.guideImage` 795, `guideRect` 777, `plateShaped` 870, `FrameGeometry.java` | OCR reads the guide band cut from the native 2560×1440 frame. A line counts as a plate when its cleaned text is 2–8 characters and its oriented aspect is at least 1.2 (corner points used, so angled plates pass). No dedicated plate detector: ML Kit text lines are the detector. | `FrameGeometryTest`, `PlateRulesTest`, `tests/plateRules.test.ts` with shared vectors `tests/fixtures/plate-lines.tsv`, `plate-readings.tsv`. |
| Clean-up and auto-capture rule | `PlateRules.reading`, `autoCapture` 229, `variant` 247; `src/lib/plate.ts` mirrors | State format fix, VIC series fix, emblem and edge glyphs. **Automatic capture only for 6–8 characters with a letter and a digit**: custom all-letter plates and short plates never auto-capture (shutter only). | `PlateRulesTest`, `tests/plateRules.test.ts`, `tests/plate.test.ts`. |
| Candidate voting | `ReadVotes.java`; `PatrolCamera.analyze` 1020–1066; `reportVotes` 911; `recentlyCaptured` 888 | Every frame's reading counted per car (variants within 10 s). Capture needs two frames within 1.5 s walking (0.9 s vehicle) that read the same plate or a variant. The captured plate is the reading with more frames than the current one. `raw` is the current frame's line, not the first reading. Later frames send `votes` and `variant` events. | `ReadVotesTest`, `tests/variantReview.test.ts`. |
| Sighting into the web layer | `src/lib/patrol.ts` `Sighting`, `votedReadings`; `scan.ts` sighting listener 1046, `votes` 1096, `variant` 1084 | Fix chosen by `geo.latestAtCapture` (latest fix at or before the frame, `src/lib/geo.ts` 123). Every vote reading other than the plate is appended to `variants`. | `tests/patrolDuplicates.test.ts`, `tests/variantReview.test.ts`. |
| Dedup | `src/lib/sightingDedup.ts` (10 s, 10 m, badge, two edits); `scan.ts` `mergeQueued` 474 | One car, one queue entry; the merged reading becomes a variant. | `tests/sightingDedup.test.ts`, `tests/patrolDuplicates.test.ts`. |
| Check at the read | `scan.ts` `realtime` 559, `checkAtRead`, `startTimingAtRead` 655, `recordPermitAtRead` | Hot and allow lists checked at once; a timing is started at the read (Q4) or a valid permit recorded (permit floor 80) when a location fix exists if required. | `tests/patrolAlert.test.ts`, `tests/patrolReview.test.ts`. |
| Plate confidence | `src/lib/reviewConfidence.ts` | Heuristic 0–100: −25 per other reading, −30 for a character fix, −30 for O or Q, −50 outside the VIC series, cap 40 for non-standard format. **Release threshold 90** (`DEFAULT_AUTO_REVIEW_THRESHOLD`, Settings default); officer may pick 0, 80, 85, 95 or 100. Permit gate is max(80, threshold). | `tests/reviewConfidence.test.ts`. #139 changes restored-review scoring and conflict veto. |
| Location gate | `src/lib/fixQuality.ts` | Accepted unseen only on an excellent (≤3 m, ≤1 s) or acceptable (≤5 m, ≤2 s) fix. | `tests/fixQuality.test.ts`. #136 WS04. |
| Auto-save and auto-accept | `scan.ts` `needsReview` 742, `markAutoReviewed` 755, `reviewNext` 883 | Runs **only at the end of a patrol run**. A capture is accepted unseen only when a timing or permit was recorded at the read, it is not hot or actionable, the fix passes, and confidence ≥ gate. Every other capture (including every plate with no list record at the read) stays in the review queue. | `tests/reviewConfidence.test.ts`, `tests/patrolReview.test.ts`, `tests/review95a76e4.test.ts`. |
| Review UI (live queue) | `scan.ts` `openItem` 947, `restoreUnreviewed` 862, `src/lib/patrolReview.ts` | One screen per held capture; reading chips, vote leader first, VIC series fix offered. Restored after restart from the saved evidence. | `tests/patrolReview.test.ts`, `tests/variantReview.test.ts`. |
| Segmentation and side | `src/lib/segmentPosition.ts`, `sideAlarm.ts`, `segmentAlarm.ts`, `kerbPositions.ts` | Kerb list position and street side for timing and return alarms. Not part of the auto-accept rule. | `tests/segmentAlarm.test.ts`, `tests/segmentAlarmNative.test.ts`, `tests/sideAlarm.test.ts`. #138 WS01. |
| Timing | `src/lib/engine.ts` `decideTimed`, `timingLife.ts` | Timing started at read; voided or kept at review. | `tests/engine.test.ts`, `tests/timingLife.test.ts`. #138 WS01. |
| Sync | `src/lib/backend.ts` `scanJson` 309, `pushOutbox` 328 | Saved scans go to the outbox and the server when configured. Unchanged by capture. | `tests/server.test.ts`, `tests/outboxDestination.test.ts`, `tests/syncRefused.test.ts`. |
| Diagnostics | `src/lib/diagnostics.ts`; `scan.ts` `sighting`, `variant`, `review_kept`, `review_auto`, `patrol_stats`, `patrol_camera`, `record` events | On-device log, exported by the officer. **On by default in 1.7.1** (`DEFAULT_SETTINGS.diagnostics`), and existing events already carry plate strings. | `tests/diagnostics.test.ts`. |

## Added by this M0 change (test builds only)

| Piece | Where | Notes |
|---|---|---|
| Build switch | `src/lib/captureTrace.ts` `captureTraceSwitch` | Only `VITE_PLATEWATCH_CAPTURE_TRACE=on` at build time, and diagnostics on, writes the new events. A live build without the switch writes nothing new. |
| `capture_trace` | `scan.ts` `traceDecision`, once per capture via `traceRecorder`: accepted or held in `reviewNext`, opened from a patrol alert, suppressed (at the read or at review), or left queued when the screen closes; dedup folds duplicates into one trace per car | Per capture, with no plate string: trace ID, capture, receive, first-seen, first-capture-of-the-car and decision times, and captures folded into one trace; frames, distinct readings, kept share and rank; whether the first reading was kept and its edit distance; whether clean-up changed characters; crop size; fix grade, accuracy and age; confidence, reasons, gate; what was recorded at the read (`recordKind`); accepted or held and why. |
| `capture_gap` | `scan.ts` `stats` listener, `frameGapWatch` | A patrol window with no frames, or more than 60 s without a window, with page visibility and heat level. |
| `firstSeenAt` on the sighting | `ReadVotes.Car.firstFrameAt`, `PatrolCamera.emitSighting` | Time the first frame that read the car was taken, on the same clock as the sighting's `at`. Needs a new APK; web-only builds leave it null. |
| Scoring | `captureTrace.ts` `classifyEncounter`, `scorecard`, `pairedComparison` | Workplan §4 categories and the failure stages: no frame, no detection, not read, not captured, candidate lost, confidence rejected, location rejected, held other, wrong auto-accept. |
| Tests | `tests/captureTrace.test.ts`, `ReadVotesTest.remembersWhenTheCarWasFirstRead` | Every failure stage is told apart; traces are checked to hold no plate string. |

Not changed: the confidence threshold, the location gate, the live review queue, printer settings, evidence and sync.

## What the 20 December leads map to (leads, not established facts)

| Lead from the 20 Dec field log | Stage | Owner |
|---|---|---|
| ~85 s app-wide pause, sample timer stalled too | Camera lifecycle (screen off or background); no lock or resume handling | M1 here; `capture_gap` measures it |
| Every reviewed plate needed correction | Candidate voting and confidence; the reviewed set is selected, so not an accuracy rate | M1 here and #139 (WS02) |
| No `rt_check` after corrections | Correction re-runs checks | #136 WS02 |
| Deferred alarm at 5:45 pm with no overstay possible before 6 pm | Timing and side alarms | #138 (WS01) |
| Saved record loses the first OCR read when the vote winner replaces it | Candidate voting: `raw` is the current frame, the first reading is only in `votes` | M1 here (keep first read) |
| Location gate sends nearly every capture to review at 5–7 m street GPS | Location gate (`fixQuality` acceptable ≤5 m) | #136 WS04; measure with `capture_trace.fix` before any change |
