# End-of-run patrol review (field test 15/12/2026)

Field test feedback on build 372: the review at the end of a patrol was too slow (three screens for
each plate, about 50 plates per run), the captured image could not be opened full size, and
landscape captures were cropped and saved sideways.

## Reads accepted without a review screen

`src/lib/reviewConfidence.ts` scores each patrol read 0–100. ML Kit reports no confidence for the
patrol camera, so the score is built from what the field exports show goes wrong:

| Sign | Lowers the score by | From the 15/12/2026 export |
|---|---|---|
| Another reading of the same car arrived (each) | 25 | 31 of 57 such reads corrected, against 7 of 35 with none |
| The clean-up changed characters (not the VIC emblem or a plate-edge glyph) | 30 | TUA558 for WUA558 |
| O or Q in the plate (VIC issues both) | 30 | 7 O↔Q corrections (1OV6HR for 1QV6HR) |
| VIC 1AB2CD shape starting outside the issued series (1AA·1AA to 2AG·xx) | 50 | 5 reads of 7 for the leading 1 (7NW7LM for 1NW7LM) |
| Not a standard plate format | capped at 40 | custom plates, badge words |

**Settings → Officer and patrol → Skip review for confident reads** sets the level (default 90;
80, 85, 95, 100, or Off). At the end of the run, before the first review screen:

- a timing started at the read (Multi capture) and still running, and
- a valid permit recorded at the read (`docs/PERMITS-AND-EXEMPTIONS.md`)

are accepted when the read scores at that level. The scan records `reviewAuto` (score, level,
reasons, time) and the review header shows *N accepted*. Always reviewed: hot-list plates and
look-alikes, plates with a banner action (overstay, no permit), plates restored after the app
closed, and anything the officer has to decide.

Calibration (both exports, build 372): at 80 and above no read the officer corrected would have
been accepted. Read quality limits the gain for now: almost every read in the 15/12 export had
another reading, so few reads clear the level (2 of 88). Fixing the reads (below) is what raises it.

## Fewer screens per reviewed plate

- **One tap on a reading checks it.** In the patrol review the reading chips under the plate pick
  and check in one tap.
- **Leading 7 on a VIC plate.** `vicSeriesFix` offers 1NW7LM first for a 7NW7LM read, with the read
  kept beside it (review only; the patrol reader is unchanged).
- **Moves on by itself.** A result that needs nothing (timing started or kept, exempt, allow list,
  no hot hit, offer, open question, payment lookup or open sheet) moves to the next plate after
  2.5 s, with a progress bar, *Next plate now* and *Stay*.

## Full photo

Every capture image on the confirm and result screens (and each other reading's frame) opens in
the evidence viewer: pinch, double tap, buttons or the mouse wheel to zoom (up to 8×), drag to pan,
*Turn* for a quarter turn (photos saved sideways before the camera fix), *Fit* to reset.
Transforms go through the CSSOM (the CSP has no `unsafe-inline` styles).

## Read accuracy (phase 02, `docs/plans/FIELD-TEST-2026-12-15.md`)

- **VIC issued series at the read:** a VIC 7AB·2CD reading (or T read for the 7) is read as 1AB·2CD
  by both readers (`PlateRules.issuedSeries`, `plate.ts issuedSeries`, shared vectors).
- **Leading character before a VIC plate (owner decision 21/12/2026):** a leading L, I, 1, E or T is
  dropped when the other 6 characters are a VIC format as they stand (`droppedEdge` in `plate.ts` and
  `PlateRules`, shared vectors). The reading as read stays beside it. A WA 1ABC123 reads the same, so
  a plate with WA read on it or on a hot list keeps its 1, and with no state read on the plate the
  capture is never accepted without the officer.
- **Frame counts per car (Android):** `ReadVotes` counts every frame's reading of a car. The capture
  takes the reading more frames saw, and while the car stays in view a `votes` event updates the
  counts; the review shows the most-seen reading first and the `record` diagnostic keeps the
  counts, so the next export can calibrate the review level on real frame agreement.
- **Silent Q tail check** (owner 26/12/2026, new APK). With diagnostics on, the patrol camera measures
  each O, 0, Q and D for the tail of a Q in every frame (`QTail.java`) and the `record` event logs the
  result (`tails`) beside the confirmed plate. It changes no reading, score or acceptance.
  `node scripts/patrol-calibration.mjs <export.json>` lists the scores by confirmed character.

## Landscape capture (Android, needs an APK release)

`PatrolCamera.java` bound the preview and analysis with the rotation of the display at start-up
only (`analysisRotation` 90 in every export), so a phone turned to landscape kept a portrait frame:
cropped, and saved sideways. The camera now sets the target rotation at bind and rebinds when the
display rotation changes (zoom kept, a `camera` event with `rotated: true` logged). This is native
code: it ships in the next APK, not over the air.

## Dismissing an offence: DRTV and official warning (owner 15/12/2026)

Wherever an offence is offered (701 overstay, 702 no payment, 728 permit zone), **Dismiss offence
alert** offers two more reasons, statutory restrictions included (officer discretion, not an
exemption). For 728 they are the only reasons: a displayed permit is added at the vehicle.

- **DRTV · driver returned to vehicle:** no infringement; a running timing closes as dismissed (not
  re-alerted this restriction period). The scan keeps the reason and the offence code.
- **Official warning:** no infringement; the timing closes; the scan keeps `warning` (offence code,
  time from, time, officer number) and the plate's warnings are listed in kv
  `warning:<plate key>:<scan id>`. A warning needs the officer number (Settings or the host).
  The vehicle's later results show *Previous official warning · 728 · dd/mm/yyyy* (last three), and
  history shows *Warning · 701 · Official warning*. Warnings reach the server with the scan data.

The patrol offence banner has four answers in two rows: Issue infringement, Official warning, DRTV,
Dismiss alert. Warning and DRTV open the result screen and record it there; Next resumes the run.
