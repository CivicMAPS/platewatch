# Signs that cover part of a kerb

**Status:** approved by the owner 27/12/2026 and built, except the GeoCapture import, which waits for a sample export.
**Asked for (owner, 27/12/2026):** bus and loading zones are generally a section of the kerb, not all of it; entering a section only as text "isn't always helpful"; and coordinates recorded with GeoCapture or Avenza Maps should be usable.

Boards: [handset](2026-12-27-kerb-sections/sections-handset.png), [console](2026-12-27-kerb-sections/sections-console.png), [source](2026-12-27-kerb-sections/sections-mock.html). All data in them is made up.

## The fault today

- "Part from" and "Part to" are free text for the whole kerb list. The app cannot place them on the ground.
- A sign marked "Part of kerb" does not say which part, so it never acts on a scan.
- The Avenza import (CSV, KML, KMZ) reads each pin's coordinates, then keeps them only as text in the kerb's notes. Pins at the start and end of one zone become a single row and the section is lost. The two exports stored in `datasets/` hold five stretches with two or more pins.

## A section

A sign or a time limit can carry a section: two points, A and B, on the kerb, plus an optional label (address, bay or landmark). Each point keeps where it came from (recorded on site, map, Avenza, GeoCapture), when, and its accuracy if known. "Part from" and "Part to" stay as they are for kerbs already split that way.

| Way to set A and B | Notes |
| --- | --- |
| "Starts here", "Ends here" on the handset | Taken at up to ±10 m; otherwise wait, or use the map |
| Pins on the map, handset or console | Dragged along the kerb. A pin on the map has no measured accuracy, so ±5 m is assumed (proposed) |
| Avenza CSV, KML or KMZ | Two pins with the same sign on the same kerb become A and B. The CSV and KML hold no accuracy, so ±10 m is assumed |
| GeoCapture JSON | From its recorded bay positions: the first and last bay the sign covers. The current export format has to be checked against a sample file |

An imported pin more than 30 m from the named kerb's line is held for review, never moved to fit. (The line is the middle of the road; pins of the right kerb in the owner's export were 3 to 26 m from it.) One pin alone sets A only; one pin of a time limit says nothing about its ends, so the limit stays the kerb's.

## What a scan does

The vehicle's position is measured along the kerb. Both the scan and the recorded end can be out, so the **margin** at each end is the scan's accuracy plus that end's accuracy.

| Position | Result |
| --- | --- |
| Inside, further from each end than its margin | The section's sign applies, and the rest of the kerb's time limit does not |
| Outside, further from the nearer end than its margin | The rest of the kerb applies |
| Within the margin of either end (or exactly on it), or no usable fix | The officer is asked. Nothing starts until they answer |

Acceptance cases: a bus zone from 0 to 24 m with 2P beyond it, and B recorded at ±10 m.

| Scan | Past B | Margin | Result |
| --- | --- | --- | --- |
| 35 m ±4 m | 11 m | 14 m | Ask: the vehicle could be at 31 m and B at 34 m |
| 38 m ±4 m | 14 m | 14 m | Ask: exactly on the margin |
| 40 m ±4 m | 16 m | 14 m | Outside: 2P applies |

**Short zones with imported pins.** With both ends at ±10 m and a scan at ±4 m, a zone must be longer than 28 m before any scan is clearly inside it. A shorter one always asks until its ends are recorded again on site: at ±3 m each, the middle of a 24 m zone is clearly inside.

- **Bus, taxi and works zones:** the scan names the zone and starts no timer. Recorded only.
- **Loading zone with a time:** its own time limit, inside the section only.
- **Clearway, No Stopping, No Parking:** the approved pop-up and No Parking timer, now also for part of a kerb.
- **On patrol:** a vehicle within the margin of an end goes to review and no timer starts; the camera is not paused to ask.
- A sign with "Part of kerb" and no A and B stays on the kerb card only, as now.

## Not in this work

- New offences for bus, taxi or loading zones.
- Moving kerbs already split with "Part from" and "Part to".
