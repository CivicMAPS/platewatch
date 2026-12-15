# Infringement times

Owner direction, 15 December 2026. Four times appear on an infringement. They are all different, and one can never stand in for another.

## The owner's definitions (verbatim)

> Time from = when a vehicle was first seen or observed or marked
>
> Offence time = for statutory offences eg red signs this is the same as the time from because the offence is on the spot issuance. For a period longer its the minute at which a observation period or timed period expires. Eg a marked vehicle in a 2hr space marked at 1200 noon the offence time would be 1400 if there were ungrounded sensors then it would be 2hrs after the vehicle entered the space and triggered the sensor. For a paid offence eg 702 its the minute payment expired or non payment is observed
>
> Infringement issuance is the time at which it was finalised and printed
>
> Time to is the same as time.finalised and printed and generally only applies to overstay offences

## How PlateWatch applies them

| Time | 701 (overstay) | 702 (payment) | Source |
| --- | --- | --- | --- |
| **Time from** | First sighting (the mark) | First sighting | `times.firstSightingAt` |
| **Offence time** | Time from + the signed limit. Grace is not added; grace only delays when the offence is offered. A disability permit doubles the limit, and the hand-off already carries the doubled limit. | Paid session expired: the paid to. No payment: when non-payment was observed, which is the payment check. Never before time from. | Derived from `offence.limitMinutes`, `payment.paidTo` and `payment.checkedAt` |
| **Time to** | The same as issued | Not applicable: not recorded and not printed | `issuedAt` |
| **Issued** | When the notice was finalised (signed) and printed | Same | The device clock at finalisation |

The officer enters none of these times. The wizard shows time from and offence time as locked, and captures time to and issued at finalisation. The server re-derives time from, offence time and time to from the signed hand-off, and refuses a number whose record disagrees (`time_from`, `offence_time`, `time_to`).

Worked example, from the owner: a vehicle is marked at 12:00 in a 2-hour space, the 5-minute grace passes, and the officer finalises at 14:15. The notice then shows:
- time from: 12:00;
- offence time: 14:00;
- time to: 14:15;
- issued: 14:15.

## Records

- The issued record gains `offenceAt`, and `timeTo` is present only on a 701.
- The server stores the offence time in `infringements.offence_at` (migration `021_offence_time`).
- The printed notice shows **Time from**, **Offence time**, and **Time to** (701 only), in place of the earlier "Observed from … to …". The synthetic ZQ310 samples in `docs/zq310/` were regenerated: a notice is now 88 dots (about 11 mm) longer.
- The location prints as four separate whole lines (owner, 15/12/2026): **Street**, **Side**, **Between** and **Parking no.** (EP EasyPark area, PS PayStay zone, PA parking area). A line is never split or carried onto the next line: all four take the largest font in which the longest fits (F, then D, then the narrow A font). Only if a line still does not fit are street types shortened (Street to St, Road to Rd, as the kerb display standard does). A line that still does not fit is condensed in the printer's scalable font so that it prints whole: the notice is already signed, so it must always print.
- The vehicle prints one detail to a line, label and value side by side, in the order of the owner's test print (15/12/2026): **Rego**, **Make**, **Type**, **State**. Colour, registration type and model follow on their own rows when known. The values line up in one column, clear of the longest label.
- Officers don't tag what each photo shows (owner, 15/12/2026). Photos taken in the wizard or added after the issue are stored with the role `other`, and the console and the PDF caption them "Photo". The system's own scan photos keep their captions.
- The console and the evidence package show all four times.

### Records issued before this change

Before this change:
- for a 702 on an expired paid session, time from was the paid to;
- the officer entered time to.

Records signed that way have no `offenceAt`. Handsets may still hold some in their offline queue. The server accepts them under the rule they were signed with, and stores no offence time. The console marks them "issued before 15/12/2026". Their notices print as they did before. The handset shows them as signed and does not work out an offence time for them.

The server accepts the earlier rule only for records issued before **1 February 2027** (`LEGACY_TIMES_UNTIL` in `server/verify.ts`). That leaves time for every handset to update and for its offline queue to drain. A later record without an offence time is refused ("Update PlateWatch on this handset"). The owner can move this date.

## The hand-off contract is unchanged

The hand-off (contract 1.0 and 1.1) already carries everything needed: `times.firstSightingAt`, `offence.limitMinutes`, `payment.paidTo` and `payment.checkedAt`. No new contract version is needed.

`times.timeFrom` in the hand-off keeps its existing meaning: the *basis time*, which is the first sighting, or the paid to for an expired session. It is **not** the notice's time from. A host that issues from a hand-off must take time from from `times.firstSightingAt`. If a future contract version renames these fields, it should say so.

## Not covered yet

- **Statutory, on-the-spot offences** (for example No Stopping): offence time = time from, with no time to. PlateWatch issues only 701 and 702. The EnforcementMAPS field form in CivicMaps applies this rule separately.
- **In-ground sensors**: the offence time would be the sensor's arrival time plus the limit. No sensor feed exists yet.
- **Precision**: times are stored to the second and printed to the minute (`dd/mm/yyyy hh:mm`).
- **Daylight saving**: an offence time worked out by adding the limit is written in the local time in force at that moment, so a 701 across the change prints the right clock time.
- **On the handset**: the scan screen and the start sheet show the same offence time the notice will carry. For a 702 with no payment found, that is the time of the payment check.
