# 1. Data overview

What PlateWatch holds, how it is used and what it is for. Shapes are in [2. Data schemas](2-DATA-SCHEMAS.md);
rules are in [3. Data requirements](3-DATA-REQUIREMENTS.md).

## The short version

PlateWatch answers one question at the kerb: **may this vehicle be parked here, now?** It needs three things:

1. **The kerb:** which street, which side, what the signs say. (*Kerb lists*)
2. **The vehicle's rights:** any permit it holds, and where that permit counts. (*Permit lists and tags*)
3. **What was seen:** the plate, the time and the place. (*Scans and timings*)

Data is of two kinds, and only the first is ever built as a file:

- **Reference data** is prepared by people and published to handsets: kerbs, bays, permits, hot lists, disability permits, map shapes.
- **Records** are made by the app during a patrol: scans, timings, infringements, alerts, reports. They are evidence. Never write or edit them by hand.

## How reference data travels

```
source (council data, signs, field capture)
   → data file (CSV or JSON, document 2)
   → checks (document 3)
   → console: Lists → publish file (JSON only)
   → every handset, at its next sync
```

A CSV can also be imported on a handset. Where handset sign-in is on, those lists **stay on that handset**. The console
is the only way to reach everyone.

## Reference data

| Data type | What it is | Used for | If it is wrong |
|---|---|---|---|
| **Timed kerb list** | One side of one block, or part of a side, with its signs, hours, permit areas and payment numbers | Starts the timer, decides which sign applies now, which permits count and whether payment is due | The wrong limit, or no limit, is enforced |
| **Permit zone list** | A kerb where only permit holders may park | Decides *Permit valid* or *Permit unconfirmed* (offence 728) | Residents are flagged, or non-residents missed |
| **Kerb awaiting signs** (placeholder) | A kerb we know exists but whose signs are not recorded | Can be found and scanned; shows *Restrictions to enter* | It must never be read as unrestricted parking |
| **Numbered bays** | Bay numbers, with positions | Bay choice, kerb plate numbers and payment | Payment is checked against the wrong bay |
| **Payment numbers** | EasyPark areas, PayStay zones, meters and parking areas, held on the kerb | Payment checks (offence 702) | A paid vehicle looks unpaid |
| **Permit list** (allow list) | Residential permits: plate, number, dates, area, address, vehicle | Shows and applies a vehicle's permit | A valid resident is not recognised, or an expired permit is accepted |
| **Disability and PX2 permits** | A tag on a plate, usually for interstate permits | First scan each day asks the officer to look for the displayed permit; then doubles the time on timed kerbs | A permit holder gets the wrong time allowance |
| **Hot list** | Plates with a safety risk | Officer-safety alert, acknowledgement and Code 1 | An officer is not warned |
| **Patrol zones and permit areas** (map shapes) | Outlines used to place a kerb or a position in an area | Map, coverage and assignment | Kerbs show in the wrong area |
| **Segment lines and end points** | Where a street block runs | Nearest-first lists, map drawing, checking From and To | The wrong kerb is offered first |
| **Kerbside release** | CivicMAPS' full kerb package: segments, signs, zones, bays, meters | Exchange between CivicMAPS, councils and PlateWatch | All of the kerb faults above |

Built-in reference data ships inside the app and changes only through a pull request: offence codes and penalties
(`src/data/vic-offences.json`), vehicle makes (`src/data/vehicle-makes.json`), vehicle types, colours and states
(`src/lib/vehicle.ts`), and permit prefixes (`src/lib/permit.ts`).

### Two pairs that are often confused

- **Permit area and parking area.** `permit_area` on a kerb is the *residential* permit area, such as 24. `parking_area`
  on a kerb is a *payment* number, such as 645. In a permit file, `parking_area` means the residential area. Same column
  name, different meaning.
- **Permit list and disability permits.** A resident's permit is an entry on a permit list. A disability or PX2 permit is
  a tag on the plate, because the permit belongs to a person and must be seen in the vehicle.

## How a permit is matched to a kerb

1. The plate must match **exactly**. Look-alikes are only ever offered to the officer.
2. The permit must belong to the kerb's **council**.
3. Its type decides where it counts:

| Permit number starts | Type | Counts |
|---|---|---|
| `PKRP` | Resident (RPA) | Its permit area |
| `PKRC`, `PKCB` | Resident + foreshore (RPA, FS) | Its permit area, and foreshore spaces |
| `PKCC` | Community service or club (CS, FS) | Its permit area, and foreshore spaces |
| `PKFS` | Foreshore (FS) | Foreshore spaces only |
| `RPA-…`, `RSP-…`, `RP-…`, `FS-…` | CivicMAPS numbers | Area, street, outside the address, foreshore |

In foreshore spaces a permit removes the need to pay; time limits still apply.

4. **Dates.** This differs by kerb, and has caused real gaps:

| Permit's end date | On a timed kerb | In a permit zone |
|---|---|---|
| Current | Accepted | Accepted |
| **Blank** | Accepted | **Not accepted:** shows as *unverified* |
| Up to 2 business days past | Accepted, officer checks | Accepted, officer checks |
| Later than that | Expired | Expired |
| Not a real date, such as 2027-02-31 | Refused at import. One already stored counts as expired | The same |

5. **Border kerbs.** A street on the edge of two areas lists its own area first, then every other area it accepts.

## Records made by PlateWatch

| Record | What it is for | Kept |
|---|---|---|
| **Scan** (sighting) | Photo, plate, time, position, result and its SHA-256 fingerprint | Handset; server without the full photo, unless it is evidence |
| **Timing** (observation) | The digital chalk mark: when the allowance started and ends | Handset and server |
| **Payment check** | What was found when payment was checked | On the scan |
| **Dismissed capture** | A patrol photo the officer discarded | Handset |
| **Vehicle tag** | Known disability, PX2, emergency or displayed permit | Handset and server |
| **Infringement and signed statements** | The issued notice, signed on the handset and chained | Handset and server |
| **Evidence photos, notes, service** | What supports a notice and how it was served | Handset and server |
| **Notice payment** | A payer's payment and its confirmation | Server |
| **Hot-list hit, acknowledgement, alert** | The safety trail | Handset and server |
| **Sign or missing-kerb report** | An officer's photo that a kerb is wrong or missing | Handset, then server |
| **Staff, roster, duty, devices** | Who is working, on which approved handset | Server |
| **Audit log** | Who changed what in the console | Server |
| **Settings** | The officer's choices on the handset | Handset |
| **Diagnostics** | Technical log for field testing | Handset only (newest 20,000 events); leaves it only when exported |

The app keeps scans until an officer sets a limit; the default is *keep all*. **There is no automatic deletion on the
server yet.** How long to keep plates, photos and hot-list hits is an open owner decision (BACKEND.md, BE-13).

## Who controls what

| Data | Source of truth | May publish | Contains personal information |
|---|---|---|---|
| Kerbs, bays, payment numbers | Signs on site, then council data | Team supervisor, compliance lead | No |
| Permits, disability permits | The issuing council | Team supervisor, compliance lead; officers can add one at a vehicle | **Yes** |
| Hot lists | The council that listed the vehicle | Its team supervisor, compliance lead | **Yes** |
| Map shapes | Council open data, owner's shapes, council GIS | Reviewed; conflicts are flagged, never picked | No |
| Records | PlateWatch itself | Nobody edits them; corrections are added beside the original | **Yes** |

**Personal information never goes into the repository, which is public.** Not in a dataset, test, screenshot, pull
request or commit message. Every plate in the repository is made up.
