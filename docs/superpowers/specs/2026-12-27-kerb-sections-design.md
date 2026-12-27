# Signs that cover part of a kerb

**Status:** draft for the owner's approval. Nothing is built.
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
| Pins on the map, handset or console | Dragged along the kerb |
| Avenza CSV, KML or KMZ | Two pins with the same sign on the same kerb become A and B. The CSV and KML hold no accuracy, so ±10 m is assumed |
| GeoCapture JSON | From its recorded bay positions: the first and last bay the sign covers. The current export format has to be checked against a sample file |

An imported pin too far from the named kerb is held for review, never moved to fit. One pin alone sets A only.

## What a scan does

The vehicle's position is measured along the kerb.

| Position | Result |
| --- | --- |
| Inside, further from both ends than the GPS accuracy | The section's sign applies, and the rest of the kerb's time limit does not |
| Outside by the same margin | The rest of the kerb applies |
| Closer to an end than the accuracy, or no usable fix | The officer is asked. Nothing starts until they answer |

- **Bus, taxi and works zones:** the scan names the zone and starts no timer. Recorded only.
- **Loading zone with a time:** its own time limit, inside the section only.
- **Clearway, No Stopping, No Parking:** the approved pop-up and No Parking timer, now also for part of a kerb.
- **On patrol:** a vehicle close to an end goes to review; the camera is not paused to ask.
- A sign with "Part of kerb" and no A and B stays on the kerb card only, as now.

## Not in this work

- New offences for bus, taxi or loading zones.
- Moving kerbs already split with "Part from" and "Part to".
