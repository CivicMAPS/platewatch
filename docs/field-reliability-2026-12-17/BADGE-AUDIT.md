# Make from badges: audit of the current reading · 24 December 2026

First step of [workplan](WORKPLAN.md) package 10 (F6), before any logo recognition. The [assessment](ASSESSMENT.md) found one make in 80 `badge_frame` events, and a make on 16 of 65 records.

**What the 1 in 80 means.** `badge_frame` is logged only when patrol had already read no badge, so it counts the hard cases. It logged a blank make without a reason, so those 79 cannot be explained now.

## Faults found in the code and fixed

| Fault | Effect | Fix |
| --- | --- | --- |
| 31 of the makes in the officer's list had no badge word (MG, Land Rover, Mini, Geely, Ram and others) | Never read, however clear the badge | Added as whole words, in the app and the Android reader |
| RANGE ROVER contains RANGER | Recorded as a Ford | Reads as Land Rover |
| TURBO, SPORT and other words that name no make counted as the capture's one badge | The make's own badge, read next, was ignored | The Android reader skips them as badges. They are still never plates |
| A timing or permit saved at the read kept only the badge read before it | A badge read just after was lost | A late badge fills a blank make |
| The whole photo is searched for a badge only in review | Reads accepted without review never had that search | Their photo is read in the background after acceptance |

A late make only fills a blank. It never replaces a make, changes a sighting whose vehicle the officer set, or touches an issued record.

## Not changed: needs field evidence

- **Distance.** A badge counts within four plate-text heights above or below the plate. High tailgate badges may fall outside. Widening this risks taking the next car's badge.
- **Logos without text** and **model names** such as RAV4 or CX-5 are not read.

`badge_frame` now logs `why`: `read`, `no_text`, `no_badge`, `too_far` (with the distance in plate sizes), `conflict` or `failed`. It never logs the text read. `late_make` logs a make filled in after saving.

## Next patrol

Export the diagnostics after a normal patrol and count `why`. Mostly `too_far` means review the distance; mostly `no_badge` or `no_text` means text reading has reached its limit and logo recognition is the next step. Accuracy still needs labelled photos, kept outside this repository.
