# Issuing after leaving the alert screen: brief for the next session

Reported by the owner on 29/12/2026, with handset screenshots of a real overstay record. Assessed from the code of 1.14.0.

**Built 31/12/2026 on draft PR #207; not merged or released.** The rest of this page describes 1.14.0, before the fix.

- The record of an open overstay shows **Issue infringement · 701** as its main action, using the second scan's own time and photo. Re-scan is secondary. "Same position?", the vehicle details and the second plate entry work as on the scan result.
- **Time limit** (owner 31/12/2026: a limited time after leaving the screen should apply). It is the restriction's own end, latest scan only, in one place: `canActOnSighting` and `canActOnPermitSighting` (`src/lib/recordSummary.ts`). Whether a fixed number of minutes should also apply is still a question for the owner.
- The hidden buttons and the other missing colours are fixed. `tests/themeColours.test.ts` fails if a class names a colour the theme lacks.
- The smoke test leaves the alert, reloads the app, opens the record from Alerts today and issues the 701 with no third scan.
- **Owner 31/12/2026, also built:** the same for No Parking (621) and permit zones (728), and the action card sits at the top of the record, so the button is in view without scrolling. A 728 asks "No permit displayed?" again at the time of issue. An official warning for 621 is still only on the scan screen.
- **Checked again before the issue opens, and again before the infringement starts** (Codex review, 31/12/2026), because lists can change after the scan. A new exact hot-list entry shows its safety warning first and stops there. A permit that applies outright stops a 701, 702 or 728; one the officer must judge is asked about. Red signs take no permit.
- **A 728 ends when it did at the scan,** even if the signs have changed since. Scans on timed kerbs from before this change cannot be issued as a 728 from the record.
- **Not built, for the owner to decide:** a "waiting for a decision" mark in Alerts today.

## What the owner reported

> There is no way to issue an infringement after the second scan if you leave the alert screen, even for a second.

(Spelling tidied.) The vehicle's record, opened from Alerts today, shows OVERSTAY and OVERDUE, but its only visible action is **Vehicle left**, which stops the timing.

## The requirement

Owner, 29/12/2026: the second scan has already happened and the alert is in place, yet even an accidental move away from the alert screen drops the ability to issue the 701.

**The second scan is the evidence. Leaving the alert screen, on purpose or by accident, must not lose the 701, and the officer must never need a third scan to issue it.** The alert stays open to act on until it is issued, dismissed, or no longer valid.

## What causes it

**Main fault: the record never offers to issue an overstay.** Only the scan result screen can (`issueButton`, `scan.ts` 3773). The record page handles 702 (unpaid parking) only:

- `recordedPaymentOffer` returns nothing unless the offence is 702 (`src/lib/recordSummary.ts` 42), and accepts only `recorded` and `within_allowance` sightings, never `overstay` (31–32);
- `currentPaymentSighting` stops once the time limit has passed (`record.ts`, about 660);
- the card hides the issue action when overdue (`paymentAction`, `recordSightingCard.ts`).

So once the result screen closes, the overstay already recorded cannot be issued. The officer must scan the car a third time.

**Side fault: the re-scan button is invisible.** Fixing this alone does **not** solve the owner's problem. `recordSightingCard.ts` 119 draws "Re-scan for overstay" in the space left of Vehicle left, as white text on `bg-amber-800`. The theme removes Tailwind's stock colours (`--color-*: initial`, `src/styles.css` 40), so that class makes no style: white text on a white card. The screenshots show the empty space where it sits. It still works if tapped.

- "Issue 702 PIN" (line 117, `bg-red-700`) uses missing colours too, so it should be invisible in the same way. Check it.
- All the missing colours: `recordSightingCard.ts` (unpaid chip, progress bar, both buttons), `record.ts` (`text-amber-700`) and `scan.ts` (`text-amber-700`, `border-amber-500`).
- It has been there since #80 (15/12/2026). The smoke test did not notice because it finds and clicks buttons by test ID, and an unstyled button still counts as visible.

## Until it is fixed (a poor workaround: it costs a third scan)

Tap the empty space to the left of **Vehicle left**. It opens the scanner for that list. Scan the car again and issue from the result. Do not tap Vehicle left: it stops the timing. (From the code; not yet confirmed on the handset.)

## Suggested work

1. **Issue from the second scan already recorded.** For an open overstay that is not issued or dismissed, show "Issue infringement · 701" as the main action on the record, reached from Alerts today, the list or history. Reuse the scan screen's rules rather than copying them. Re-scan is optional and secondary.
2. **Make the hidden buttons visible.** Use the app's own colours or button classes in all the places above. Add a test that fails when a class names a colour the theme does not have, so this cannot return.
3. **Check the other offences.** 621 (No Parking) and 728 (permit zone) are also issued only from the result screen. Decide with the owner whether they get the same fix.
4. **Show it in Alerts today.** An alert still waiting for a decision could say so, so it is easy to find again. Ask the owner first.

## Must keep

- "Same position? (tyre/valve)" is answered before any overstay is issued (`needsPositionCheck`), and the answer is saved on that sighting.
- The offence uses the **second scan's** own time and photo, not the time the record is opened.
- Second plate entry, vehicle details, and hot-list handling as on the result screen.
- No issue when payment results disagree, a permit or dismissal applies, an infringement already exists, the timing is closed, or a later sighting has replaced this one (`canActOnSighting`).
- Nothing issued twice if the record and the result screen are both used.

## Tests to write first

- Overstay found, result screen left by the arrow, Android Back, Home or a notification, then opened from Alerts today: issue is offered and completes **with no third scan**, using the second scan's time and photo.
- The same after the app is closed and reopened.
- Not offered for each case in "Must keep". Position answered "moved": no infringement.
- The re-scan and issue buttons can be read in light and dark themes (check the drawn colours, not only that the button exists).

## Question for the owner

How long after the second scan may an overstay still be issued from the record? **Suggested:** the rule 702 already uses: until the timing closes or its restriction period ends, and only from the latest sighting.

## Also seen in the same screenshots

- **A logo was read on the handset:** the make was right and marked "Read from the logo". First confirmed field read. App version not shown; confirm it from the next diagnostics export.
- **The handset uses the three-button navigation bar.** This answers question 2 in `LIST-NAVIGATION-BRIEF.md`.
- **Possible wrong street:** the record is on a N Park St list, but its map pin (±3 m) sits beside Nelson Rd. Ask the owner which street the car was on before changing anything. An overstay on the wrong list is a wrong notice.
