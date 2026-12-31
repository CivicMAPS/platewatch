# Signs without a time limit, and the red-sign pop-up

**Status:** approved by the owner on 27/12/2026, with the No Parking timing below.
**Asked for (owner, 27/12/2026):** a way to enter signs that have no time allocated, and a pop-up on a scan showing the red sign restriction. Clearway (CW) and No Stopping (NS) show the sign; No Parking (NP) is timed for all vehicles.

Boards: [handset](2026-12-27-untimed-signs/signs-handset.png), [console](2026-12-27-untimed-signs/signs-console.png), [source](2026-12-27-untimed-signs/signs-mock.html). All data in them is made up.

## The fault today

- Neither kerb form can add a sign without a time limit. Only a file import can, so clearways were entered as timed restrictions.
- A scan while an untimed clearway, No Stopping or No Parking sign is in force says no restriction is in force, and the patrol camera stays silent.

## What people see

| Case | Scan result | Patrol camera |
| --- | --- | --- |
| CW or NS in force | Amber pop-up with the sign in red, the plate and "No stopping allowed". No timer. | The same alert, once per vehicle. The sign stays on screen while in force. |
| NP in force, first scan | Blue pop-up with the sign in red; the 2-minute timer starts. "Can issue from" shows first seen plus 5 minutes. | Timer starts; brief confirmation, no pause. |
| NP, scanned again within 2 minutes | Time left. | Silent. |
| NP, scanned again from 2 to 5 minutes | Amber pop-up. The infringement can be prepared. Issuing it, or an official warning, is locked with a countdown. | The same alert, once per vehicle. |
| NP, 5 minutes or more after the first scan | The infringement (621) and official warning unlock. | The same alert, unlocked. |
| Sign not in force | As today. | As today. |

- Permits, disability permits and tags neither exempt a vehicle nor change when issuing opens.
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
| 168 No Parking | Only while dropping off or picking up, staying within 3 metres, and within the time on the sign. **2 minutes** if the sign gives none; **5 minutes** with a disability permit | See No Parking timing |

## No Parking timing (owner, 27/12/2026)

The rule allows 2 minutes. Councils add a small allowance on top, making 5. So:

- The timer is 2 minutes, stored as a 2-minute limit with 3 minutes' grace.
- The infringement process can start after 2 minutes, once a second scan shows the vehicle still there.
- Neither an infringement nor an official warning can be issued until 5 minutes after the first scan. The server refuses an earlier one too, so the lock does not depend on the handset alone.
- If the sign shows its own time, that time replaces the 2 minutes. Issuing opens at 5 minutes or at the sign's time, whichever is later.
- A disability permit changes nothing (owner, 31/12/2026; this replaces an earlier wait until 5 to prepare). It is valid only in green signed parking.
- **Not built:** in a school zone during school zone times, No Parking has no 2 minutes and is treated as No Stopping (owner, 31/12/2026). The lists do not say where school zones are or their times; see `docs/plans/NOTIFICATIONS-AND-CONSOLE-BRIEF.md`, E.

## Issuing

PlateWatch issues only 701, 702 and 728 today. No Parking needs 621 (rule 168(1)), whose wording is already in the offence catalogue. It needs a new hand-off version (1.3), a server migration and a verifier rule, as 728 did. EnforcementMAPS must also accept 1.3 before a 621 can be issued through it. The No Parking timer never offers 701, which is a different offence.

## Not in this work

Clearway (800) and No Stopping (793) are recorded only, as approved. Issuing them needs the owner's word first.
