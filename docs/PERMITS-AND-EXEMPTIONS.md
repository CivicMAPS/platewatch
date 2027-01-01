# PlateWatch — permits, dismissed alerts and known vehicles

How a scan on a timed list deals with resident permits, disability permits and emergency
services vehicles. Owner direction 22/11/2026, open questions answered 23/11/2026; aligned with
`CIVICMAPS-PARK-ARCH-001` (Parking Enforcement Architecture) §5 and §16. The engine decides
nothing on the officer's behalf: it shows what is held and the officer chooses. One exception (owner
15/12/2026): a valid permit that applies here outright is recorded at once (see
[Valid permits: recorded with no review](#valid-permits-recorded-with-no-review-owner-15122026)).

Code: `src/lib/engine.ts` (`decideTimed`, `findPermits`, `isStatutoryRestriction`),
`src/lib/dismissal.ts`, `src/ui/views/scan.ts`. Tests: `tests/engine.test.ts`,
`tests/dismissal.test.ts`, `tests/db.test.ts`, smoke steps 12–15.

## Order of checks on a timed list

0. **Red sign in force** on the whole kerb (Clearway, No Stopping, No Parking; owner 27/12/2026):
   permits, tags and earlier dismissals neither exempt nor stop the check. Clearway and No Stopping:
   the sign is shown and the sighting recorded, no timer. No Parking: a 2-minute timer for every
   vehicle; a 621 or an official warning can be issued from 5 minutes. A disability permit on record
   changes nothing here (owner 31/12/2026): start from 2 minutes, issue from 5, for every vehicle.
1. **No restriction in force** and no running timing → *Not in force*; nothing recorded.
2. **Alert dismissed earlier in this restriction period** (same list, same plate) → recorded
   as exempt ("Exempt · <reason>"), no timer.
3. **Tagged plate** (disability / PX2 / emergency, see below), not in a statutory restriction:
   confirmed today → emergency: recorded, no timer; disability and PX2: timed against 2 × the
   allowance (a PX2 permit gives no access to disability-only spaces: the signed time applies).
   Otherwise the *check vehicle* pop-up. A listed permit past its expiry date no longer applies.
4. **Permit held** for the plate on any allow list (or added at the vehicle), not in a statutory
   restriction → recorded as exempt at once when it is valid and applies here outright; otherwise
   the *permit* pop-up.
5. Timing as before: re-sighting (within allowance / overstay) or new sighting.

## Visitor permits in a permit zone (owner 27/12/2026)

A vehicle with no permit applying in a permit zone shows as *Permit unconfirmed*. When a visitor
permit is displayed, the officer taps **Visitor permit displayed**, on the result or on the patrol
camera's alert. The 728 flag is dismissed with the reason, the officer number and the time. The read is
kept as recorded and no timer starts. The same button is on the *Verify permit*
sheet, when a permit is on record but does not clearly apply. The patrol camera does not alert for
that vehicle in that zone again that day while the app stays open.

### Tags in a permit zone (owner 29 and 31/12/2026)

A tag is a prompt to check the vehicle, never proof. In a permit zone it goes with the 728 alert (result,
*Verify permit* sheet, patrol alert, and the record's 728) and never clears it.

| Tag | In a permit zone |
|---|---|
| Visitor permit | Prompts in the same council and parking area (the same street where the kerb has no area). Left by **Visitor permit displayed** |
| Emergency vehicle | Prompts everywhere. **Emergency vehicle confirmed** dismisses the 728 on that sighting |
| Disability, PX2 | No prompt, and no exemption: valid only in green signed parking (timed, timed paid, paid). Not in loading zones, permit zones, No Stopping, No Parking or taxi zones |
| Resident permit displayed | No prompt |

- A visitor tag lasts until its permit expires. After the tap, **Add permit expiry** takes the date and,
  optionally, the number. With no date it lasts 12 months from the last time the permit was seen.
- When the permit or vehicle is not there, **remove tag** takes the tag off and the 728 can go on.
- A visitor tag never replaces another kind still in use; other kinds, and a permit added at the vehicle,
  replace it. It does nothing on a timed kerb.
- Sync: the server lists `visitor-tags` on `/api/health` before a handset sends one, and sends them only to
  apps that ask (`GET /api/tags?kinds=px2,visitor`). The app reads tags from the start once after the
  update, so none passed earlier is missed.

### Permit valid here (field report 27/12/2026)

A permit on record that the lists cannot settle used to offer only **Record unconfirmed**. The sheet now
also offers **Permit valid here** when the permit has no usable dates on record, is a border permit of
this kerb's area (`12B` in area 12), or has no council or type held. The scan is saved as a valid permit, with
"confirmed by officer" in its reason. It is not offered for an expired permit, one that has not started,
or a permit for another area or council.

Border permits (owner 27/12/2026): `12B` counts only on the street the border lies on, both sides, and
the segments directly joining it, not across area 12. Those kerbs list `12B` in their accepted areas and
it then counts by itself. On a kerb that does not, the sheet states this rule and the officer decides.

## Disability & PX2 permit list (owner direction 09/12/2026)

The council's data holds only the disability and PX2 permits its state issued. **Add list (+) → Disability
& PX2 permits** (also in Settings) lists every disability and PX2 permit on the device and lets any
officer add one by plate — interstate permits in particular:

| Field | |
|---|---|
| Number plate | Required |
| Permit type | **Disability** or **PX2** only |
| Issuing state or territory | Optional (VIC, NSW, QLD, SA, WA, TAS, ACT, NT) |
| Permit number | Optional |
| Expiry date | Optional; after it the permit no longer applies at a scan and is shown *Expired* |

Many permits at once: fill the disability & PX2 permits CSV template (docs/IMPORT-TEMPLATES.md), then
load it with **Import lists** or **Settings → Import backup**.

An added permit is a plate tag like one left by a *Disability permit displayed* dismissal, so the
first scan of the plate (and the first on each later day) shows the *check vehicle* pop-up with the
permit's state, number and expiry. **Confirmed**:

| Kind | Timed (green sign) space, paid or not | Disability-only space | Statutory (red sign) |
|---|---|---|---|
| Disability | 2 × the allowance | Prescribed (signed) time | Never exempt |
| PX2 | 2 × the allowance | **No access** — the signed time applies; the pop-up says so | Never exempt |

Added permits sync to the backend with their details (`plate_tags.tag_permit`, `tag_source =
manual`) and show in CommandMAPS → Tagged vehicles, where supervisors remove them as any tag.
Other tagged vehicles (emergency, resident permit displayed) are listed below the permits.

## Resident permits — the permit pop-up

Officers today enter a plate and, if a permit is linked, a pop-up shows its details. PlateWatch
does the same on every scan of a timed list:

- Every permit held for the plate is shown with the **same details whatever its status**, so the
  officer checks them against the vehicle: plate, vehicle (colour, make, type, registration type,
  state), permit number and types, area (`com-rpa7`), registered address, valid from / to, council,
  holder and list.
- **Status is only `valid` or `expired`.** Valid from 00:00 on *valid from* until midnight at the
  end of *valid to*; a permit not yet started shows as expired ("not yet valid"). A **valid**
  permit has a **solid green border**; an **expired** one a **steady amber border**.
- Where it applies here, from the permit types in the permit number:

  | Type | Applies | Here |
  |---|---|---|
  | `RPA` residential parking area | Any time or paid space in its area (same council) | *Applies here* when the segment's area matches |
  | `RSP` residential street permit | Anywhere on the street segment of the registered address | *Applies here* when the segment's street is the address street |
  | `RP` resident permit | Directly in front of the registered address | *Applies here* on the address street — the officer checks the house number |
  | `FS` foreshore | Paid foreshore spaces in its own municipality; time limits still apply | *No payment required here (foreshore)* in a foreshore space (restriction description contains "Foreshore") |
  | `COMB` combination, e.g. `RPA/COMB/FS` | Each listed type | The widest that applies (RPA area first, else FS in a foreshore space) |

  Otherwise *For another area, street or council*. Permits without types (older lists) use their
  area / streets, or the linked list: *No area or street held — check where it applies*.
- Buttons: valid and applies → **Exempt here** (recorded with validity, scope and type, no timer);
  valid FS in a foreshore space → **No payment (foreshore) — time limits apply** (timing runs, the
  payment check and 702 are skipped, 701 still applies); expired → no exempt button.
  **Not exempt here — continue** is always offered.
- Councils: each council has a user-facing code (`com`, `copp`) and a CivicMAPS linking ID used
  operationally: area 7 is `com-rpa7` on screen and `919379201-com-rpa7` in data. Area codes
  compare across these forms (`7`, `RPA 7`, `com-rpa-7`, `919379201-com-rpa7`), but never across
  councils. Streets compare without the street type (`Smith St` = `smith street`).

Permit data follows `schemas/civicmaps-parking-permit.v1.schema.json` (the permit number is
authoritative; issue year, sequential ID and amendment are derived from it). Load it as JSON, the
allow-list CSV template, or the add-permit form (`docs/IMPORT-TEMPLATES.md`).

## Valid permits: recorded with no review (owner 15/12/2026)

A valid permit that applies here needs no confirmation or action screen. `outrightPermit`
(`src/lib/patrolAlert.ts`) picks the permit; the scan is recorded as *Permit valid* (outcome
`permit_valid`, with the permit on `exemption`), with no permit pop-up:

- **Patrol (Multi):** at the read, from the patrol frame (`recordedAtRead`). A brief card says
  *Permit valid · recorded* and the plate is left out of the end-of-run review.
  Only a confident read is recorded this way (field test 15/12/2026, `src/lib/reviewConfidence.ts`):
  the read must score at least the officer's *Skip review for confident reads* level, and never
  less than 80 even with that setting off. A misread that happens to match another car's permit
  plate usually carries the signs the score counts (other readings of the car, a format fix,
  O/Q, a VIC leading digit outside the issued series), so it goes to the review instead. If other
  readings arrive after the permit was recorded, the plate goes back into the review; Check there
  marks the record made at the read as superseded (`supersededAtReview`) and records the plate the
  officer confirmed.
- **Single scan, or a plate reviewed:** after Check, straight to the green result.

The officer still decides when there is something to check, and sees the pop-up as before:

| Case | Why it is shown |
|---|---|
| Expired, not yet started, or in its grace days after the end date | The officer sees it ended or has not started |
| Another area, street or council; no area or street held | It may not count here |
| Foreshore payment-only right | Timing still runs |
| Resident permit (RP) on a timed kerb, GPS fix not matched to its address | It counts outside the address only |
| Known-vehicle check (disability, PX2, emergency, permit displayed) | The vehicle is checked |
| A hot-list plate, or a look-alike of a permit plate | Never recorded quietly |

## Permits added at the vehicle (owner 15/12/2026)

On a permit-zone check with no permit counting here (*Permit unconfirmed*), the result offers
**Add displayed permit**, and **Issue infringement · 728** where an infringement host is present
(hand-off contract 1.2, `docs/INFRINGEMENT-CONTRACT.md`).

Add displayed permit (`src/ui/fieldPermitSheet.ts`, `src/lib/fieldPermit.ts`):

1. **Photograph permit** opens the camera. The photo is read on the device (text recognition, no
   network) and fills in what it finds: permit number (council formats, with recognition slips such
   as O for 0 corrected), types from the number, parking area, valid from and valid to (labelled or
   not; day first). Each filled field is marked *Read from photo*.
2. The scanned plate is looked for on the permit: printed on it (green), a look-alike (check it), or
   another plate (red: a permit for another vehicle cannot be added).
3. The officer checks every field. Council and area start from the kerb. Valid to is required: a
   permit zone counts only a dated permit. Before saving, the sheet says whether the permit is valid
   here.
4. **Save permit**: kept permanently on the device and sent to CommandMAPS as a manual permit tag
   (`plate_tags`: kind `permit`, `tag_source = manual`, details in `tag_permit`, place in
   `tag_where`). The scan is decided again with it: valid here → recorded *Permit valid*; otherwise it
   stays *Permit unconfirmed*, noted with the permit. The photo is kept on the device and its hash,
   what recognition filled in and what the officer changed are on the scan (`fieldPermit`).

From then on the engine checks the permit like the council's own (`fieldPermitList`): every later
scan of the vehicle where it applies is recorded at once. Supervisors see it under CommandMAPS →
Tagged vehicles (*added at the vehicle*, with its number and dates) and remove it there; the removal
reaches every handset at its next sync. A plate tagged disability, PX2 or emergency cannot take one
on the handset (that tag is changed in CommandMAPS); a permit-displayed tag, or a permit added
earlier, is replaced. A server must list `field-permits` on `/api/health` before these tags are sent
(an older one would keep the tag and drop its details), so they wait on the device until it does.

## Dismissing an overstay alert

On an overstay result, **Dismiss offence alert** opens the reasons:

| Reason | Effect |
|---|---|
| Disability permit displayed | Scan kept with the reason; the timing **continues against 2 × the allowance** (e.g. 2P → 4P from the first sighting); plate tagged *disability*. Not offered when the vehicle is over even 2 ×, in a disability-only space, or in a statutory restriction. |
| Emergency services vehicle | Scan kept with the reason; timing closed as *dismissed*; plate tagged *emergency* |
| Permit displayed | Same, no tag (a physically displayed resident permit; not all are digital yet) |

The scan stays in history as *Overstay* with a grey *Dismissed · <reason>* pill. After an
emergency or permit dismissal, further scans of the plate on that list in the same restriction
period are recorded as exempt. After a disability dismissal they are re-sightings timed against
the doubled allowance, so a vehicle staying beyond 2 × is an overstay again (and the disability
reason is no longer offered).

### Disability permits: twice the allowance

| Space | Allowance with a displayed disability permit |
|---|---|
| Timed (e.g. 2P) | 2 × the signed time |
| Paid + timed (e.g. 2P Meter, 2P Ticket) | 2 × the signed time; no payment required while the permit is displayed |
| Disability permit only | The prescribed time — no extension |
| Statutory (red signs) | No exemption |

Disability-only spaces are recognised from the restriction code or description (`DIS`, `DPP`,
"disabled", "accessible").

**Statutory restrictions** (red signs): loading, bus and taxi zones, no stopping / parking,
clearways, works zones, **police vehicles only**, **except authorised vehicles**, **NSEGCV** (no
stopping except goods carrying vehicles, usually 5–15 min). A disability permit or a displayed
resident permit does not exempt, so only *Emergency services vehicle* is offered, and neither tags
nor permits are applied there. Recognised from the restriction code or its description.

## Known vehicles — the check-vehicle pop-up

A disability permit and an emergency vehicle are not tied to a plate, so the tag only prompts a
look at the vehicle. From the day after the dismissal, every scan of the plate on a timed list
shows:

- *Known emergency services vehicle — check vehicle*, or
- *Previous disability permit vehicle — check vehicle for displayed permit*

with two options:

- **Confirmed** — tag kept. Emergency: scan recorded (*Vehicle confirmed*), no timer. Disability:
  timed against 2 × the allowance (prescribed time in disability-only spaces). Later scans that
  day need no check.
- **Dismiss** — the authorised vehicle or a valid permit was not confirmed at the check: tag
  removed, scan recorded, timer applied (and a permit pop-up follows if the plate holds one).

Tags are stored on the device (IndexedDB `flags`, keyed by plate) and travel with the
*lists + scan records* backup.

### Removing a tag

- At a vehicle check: **Dismiss** on the check-vehicle pop-up.
- **Development build:** Settings → *Tagged vehicles* lists every tag and removes one.
- **EnforcementMAPS:** not on the officer's device. Supervisors and above who hold assigned
  authority within the parking services branch remove tags from the CommandMAPS operational
  dashboard (`canRemoveTagsInCommandMaps`).

## Not done / to decide

- **Payment.** There is still no payment provider; payment remains an officer check (and is not
  required for a displayed disability permit).
- **Sign recognition.** Statutory and disability-only spaces are recognised from restriction codes
  and descriptions. Per-council policy data would replace this once CommandMAPS publishes it.
- **Role order.** "Supervisors and above" is taken as supervisor, team leader and parking services
  manager; CommandMAPS supplies the role and branch authority.
