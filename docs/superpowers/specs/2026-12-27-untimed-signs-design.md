# Signs without a time limit, and the red-sign pop-up

**Status:** design for the owner's approval. Nothing is built.
**Asked for (owner, 27/12/2026):** a way to enter signs that have no time allocated, and a pop-up on a scan showing the red sign restriction. Clearway (CW) and No Stopping (NS) show the sign; No Parking (NP) starts a 5-minute timer for all vehicles.

Boards: [handset](2026-12-27-untimed-signs/signs-handset.png), [console](2026-12-27-untimed-signs/signs-console.png), [source](2026-12-27-untimed-signs/signs-mock.html). All data in them is made up.

## The fault today

- Neither kerb form can add a sign without a time limit. Only a file import can, so clearways were entered as timed restrictions.
- A scan while an untimed clearway, No Stopping or No Parking sign is in force says no restriction is in force, and the patrol camera stays silent.

## What people see

| Case | Scan result | Patrol camera |
| --- | --- | --- |
| CW or NS in force | Amber pop-up with the sign in red, the plate and "No stopping allowed". No timer. | The same alert, once per vehicle. The sign stays on screen while in force. |
| NP in force, first scan | Blue pop-up with the sign in red; the 5-minute timer starts. | Timer starts; brief confirmation, no pause. |
| NP, scanned again within 5 minutes | Time left. | Silent. |
| NP, scanned again after 5 minutes | Amber pop-up with the time over. | The same alert. |
| Sign not in force | As today. | As today. |

- Permits, disability permits and tags neither exempt a vehicle nor lengthen the 5 minutes.
- The officer can dismiss for a vehicle that is allowed to stop, such as a taxi picking up in a clearway.
- Hot list alerts always come first.
- When a red sign and a time limit overlap, the red sign wins.
- The red is the kerb-sign red. Code 1 red is not used.

## Entering signs

A "Signs without a time limit" section in both forms: sign, days, hours, whole or part of kerb, notes. "Other" holds the untimed types PlateWatch already stores (loading, bus, taxi, works and permit zones); these show on the kerb card only.

**Whole or part of kerb** is needed because a No Stopping sign often covers only the last few metres. Without it, every legally parked vehicle on that kerb would raise the pop-up. Signs already stored have no such setting, so they stay on the kerb card only until someone marks them "Whole kerb".

## Road rules checked

Road Safety Road Rules 2017 (Vic), authorised version 018 (1 July 2022). A later version was not checked.

| Rule | What it says | Effect on the design |
| --- | --- | --- |
| 167 No Stopping | Must not stop | No timer |
| 176 Clearway | Must not stop, except a public bus or commercial passenger vehicle dropping off or picking up passengers | No timer; dismiss button |
| 168 No Parking | Only while dropping off or picking up, staying within 3 metres, and within the time on the sign. **2 minutes** if the sign gives none; **5 minutes** with a disability permit | See decision 1 |

A 5-minute timer never alerts too early for a sign that shows no time. A sign showing a longer time needs that time instead.

## Decisions for the owner

1. **No Parking time.** The rule gives 5 minutes only with a disability permit; other vehicles get 2. Recommended: keep 5 minutes for all as the owner directed, as an operational allowance. Screens say "5 minutes passed", never that 5 minutes is the legal limit.
2. **Issuing.** PlateWatch issues only 701, 702 and 728. The codes for these signs (621 No Parking, 793 No Stopping, 800 Clearway) are in its offence catalogue but cannot be issued. Recommended: this work records only. An overstay on the No Parking timer must never offer 701, which is a different offence.
