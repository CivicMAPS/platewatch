# Issuing after leaving the alert screen: brief for the next session

Reported by the owner on 29/12/2026, with handset screenshots of a real overstay record. Assessed from the code of 1.14.0. **Nothing is built.** Do this before the list navigation work: it stops an officer finishing an overstay.

## What the owner reported

> There is no way to issue an infringement after the second scan if you leave the alert screen, even for a second.

(Spelling tidied.) The vehicle's record, opened from Alerts today, shows OVERSTAY and OVERDUE, but its only visible action is **Vehicle left**, which stops the timing.

## Two separate faults

**1. The re-scan button is invisible.** `recordSightingCard.ts` 119 draws "Re-scan for overstay" in the space left of Vehicle left, as white text on `bg-amber-800`. The theme removes Tailwind's stock colours (`--color-*: initial`, `src/styles.css` 40), so that class makes no style: white text on a white card. The screenshots show the empty space where it sits. It still works if tapped.

- "Issue 702 PIN" (line 117, `bg-red-700`) uses missing colours too, so it should be invisible in the same way. Check it.
- All the missing colours: `recordSightingCard.ts` (unpaid chip, progress bar, both buttons), `record.ts` (`text-amber-700`) and `scan.ts` (`text-amber-700`, `border-amber-500`).
- It has been there since #80 (15/12/2026). The smoke test did not notice because it finds and clicks buttons by test ID, and an unstyled button still counts as visible.

**2. The record never offers to issue an overstay.** Only the scan result screen can (`issueButton`, `scan.ts` 3773). The record page handles 702 (unpaid parking) only:

- `recordedPaymentOffer` returns nothing unless the offence is 702 (`src/lib/recordSummary.ts` 42), and accepts only `recorded` and `within_allowance` sightings, never `overstay` (31–32);
- `currentPaymentSighting` stops once the time limit has passed (`record.ts`, about 660);
- the card hides the issue action when overdue (`paymentAction`, `recordSightingCard.ts`).

So once the result screen closes, the overstay already recorded cannot be issued. The officer must scan the car a third time.

## Until it is fixed

Tap the empty space to the left of **Vehicle left**. It opens the scanner for that list. Scan the car again and issue from the result. Do not tap Vehicle left: it stops the timing. (From the code; not yet confirmed on the handset.)

## Suggested work

1. **Make the buttons visible.** Use the app's own colours or button classes in all the places above. Add a test that fails when a class names a colour the theme does not have, so this cannot return.
2. **Offer the issue from the record.** For an open overstay that is not issued or dismissed, show "Issue infringement · 701" as the main action, with Re-scan and Vehicle left below it. Reuse the scan screen's rules rather than copying them.
3. **Check the other offences.** 621 (No Parking) and 728 (permit zone) are also issued only from the result screen. Decide with the owner whether they get the same fix.
4. **Show it in Alerts today.** An alert still waiting for a decision could say so, so it is easy to find again. Ask the owner first.

## Must keep

- "Same position? (tyre/valve)" is answered before any overstay is issued (`needsPositionCheck`), and the answer is saved on that sighting.
- The offence uses the **second scan's** own time and photo, not the time the record is opened.
- Second plate entry, vehicle details, and hot-list handling as on the result screen.
- No issue when payment results disagree, a permit or dismissal applies, an infringement already exists, the timing is closed, or a later sighting has replaced this one (`canActOnSighting`).
- Nothing issued twice if the record and the result screen are both used.

## Tests to write first

- Overstay found, result screen left, record opened from Alerts today: issue is offered and completes.
- The same after the app is closed and reopened.
- Not offered for each case in "Must keep". Position answered "moved": no infringement.
- The re-scan and issue buttons can be read in light and dark themes (check the drawn colours, not only that the button exists).

## Question for the owner

How long after the second scan may an overstay still be issued from the record? **Suggested:** the rule 702 already uses: until the timing closes or its restriction period ends, and only from the latest sighting.

## Also seen in the same screenshots

- **A logo was read on the handset:** the make was right and marked "Read from the logo". First confirmed field read. App version not shown; confirm it from the next diagnostics export.
- **The handset uses the three-button navigation bar.** This answers question 2 in `LIST-NAVIGATION-BRIEF.md`.
- **Possible wrong street:** the record is on a N Park St list, but its map pin (±3 m) sits beside Nelson Rd. Ask the owner which street the car was on before changing anything. An overstay on the wrong list is a wrong notice.
