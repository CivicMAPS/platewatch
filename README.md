# platewatch

---
title: PlateWatch
version: 1.6.6
platforms: [Android APK (Capacitor 8), PWA (Chrome/Android, any HTTPS host)]
stack: [TypeScript, Vite 8, lit-html, Tailwind CSS 4 (local build) on CivicMAPS Design System 2.0.0-rc tokens, Lucide icons, Tesseract.js 7 (on-device WASM), IndexedDB, piexifjs]
---

# PlateWatch

Offline-first number plate scanning for timed parking enforcement, permit allow lists and
officer-safety hot lists. Runs as an installable PWA or as a native Android APK.

## Features

| Requirement | Implementation |
|---|---|
| Precise location metadata | High-accuracy GNSS watch kept warm while the camera is open; the fix closest to the true position *at the shutter* is attached: produced at or before the shutter, within 15 s, ranked by accuracy plus distance moved since the fix (a later fix is never used; none qualifying = `LOCATION UNAVAILABLE`) (lat/lng, ±accuracy, altitude, heading, speed, fix age). Embedded as **EXIF GPS** (≈3 mm rational precision, `GPSHPositioningError`) and burned into a data bar on the image. |
| Device date/time | Clock read *at the shutter* (before location is awaited): epoch ms, ISO 8601 local with offset, IANA zone. Embedded as **EXIF DateTimeOriginal + OffsetTimeOriginal + SubSecTime**, plus GPS UTC stamp. |
| Image text → editable text | On-device Tesseract LSTM (no network). Plate mode: guide-box crop, contrast stretch + Otsu binarisation, 3-pass consensus; result is an editable field with alternative candidates. **Text reader** screen converts any photo (signs, permits) to editable text. |
| Allow list (permits) | Plates (+ holder label, permit no., validity dates, vehicle description, permit area and/or streets), bulk paste and CSV import. On a timed list, a plate holding a permit on any allow list raises the **permit pop-up** with the permit's details and status (applies here / another area or street / expired / not yet valid); the officer chooses *Exempt here* (green "Permit valid", recorded, no clock) or *Not exempt here — continue* (timed as usual). A permit typed but not yet added is saved with the list. |
| Overstay dismissal and known vehicles | *Dismiss offence alert* on an overstay: Disability permit displayed (re-times the vehicle against **2 × the allowance** in timed and paid + timed spaces; prescribed time in disability-only spaces), Emergency services vehicle, or Permit displayed (physical resident permit). The scan stays in history with the reason. Disability and emergency dismissals tag the plate: from the next day every scan asks the officer to check the vehicle (*Confirmed*: tag kept — emergency no timer, disability timed at 2 ×; *Dismiss*: tag removed, timed as signed). Never applied in statutory (red sign) restrictions. Home → **Disability & PX2 permits** lists every disability and PX2 permit and lets an officer add interstate disability and PX2 permits by plate (issuing state, permit number, optional expiry); a **PX2** permit doubles the time in all green signed spaces, paid and not paid, with no access to disability-only spaces. Tags can be removed there (development; CommandMAPS once integrated). See [docs/PERMITS-AND-EXEMPTIONS.md](docs/PERMITS-AND-EXEMPTIONS.md). |
| Non-timed permit zone | In **Create list**, select **Non-timed permit zone** and enter the street, cross streets, side, council code and residential parking area. Scans check permits on the device. Confirm a current matching area (RPA) or street (RSP) permit, or record the sighting as permit unconfirmed. Neither outcome starts a timer. |
| Timed list | Patrol zone: the internal enforcement area number (e.g. 9) and its operational name (e.g. Flagstaff); residential permit area (RPA); street segment, between streets, side, suburb; one or more restrictions (sign code → auto allowance, days, hours incl. overnight / all-times, grace); link any saved allow lists. |
| Overview (24/12/2026) | The first screen: plates waiting for review, today's scans, alerts and issued infringements, the way to Lists, and Scan. The scan card follows GPS to the segment and side the handset is on; when the side is not clear it asks, and *Change* picks another segment, a recent or searched list, or no list. A chosen list stays until *Use my location*. |
| Scan with no list (24/12/2026) | Check only: hot lists and the plate's open timings are checked and the plate, time, place and photo are recorded. No timer starts, no overstay or permit offence is raised, and no open timing is closed. |
| Finding lists | *Overview → Lists* opens to the officer's assigned patrol zone or residential parking area. Officers without an assignment start on Unassigned and can select an area or search. Timed lists group by patrol zone and road segment, with a scan button, live restriction status and overdue counts. Fuzzy search matches patrol zone, RPA, street, parking area, EasyPark area, PayStay zone and meter ID. A bay's kerb sign number finds its segment (`63758` means area 637, bay 58). |
| Hot list | Plate, risks (aggressive, previous assault, spitting, verbal abuse, threats, weapon sighted, flees/evades, other), risk level, make, type, colour, **alert message** (instruction + cause shown first on the pop-up), registered owner description, notes. |
| Camera zoom and focus | One zoom button on every camera: each tap steps 1× → 1.75× → 3.5× → 5× → 1× (steps beyond the lens range are skipped); long-press for a slider up to 10×. The last zoom is remembered. Autofocus and exposure stay continuous but measure only inside the plate guide, so the lens does not refocus onto passing objects. |
| Plate reading | Android app: Google ML Kit (on-device) reads the plate guide plus a margin and picks the plate from the recognised lines. Browser build, or if ML Kit fails: Tesseract on the guide crop. Readings are cleaned up with Australian plate formats (VIC first): letters at digit positions become digits (`IQR6QX` → `1QR6QX`), and a reading that fits no format is retried without the VIC triangle (`1QRX6QX` → `1QR6QX`) or a plate-frame edge (`EQXS987` → `QXS987`). Letter positions are never changed, and the raw reading is always shown for the officer to confirm. |
| Walking / vehicle patrol | Native camera screen with Exit (and Android Back), a capture counter and Single/Multi capture modes. Multi reads continuously and captures a plate seen in two frames close together, but only plate-like text (letters *and* digits, 4–8 characters) in a full-width band around the plate guide (three guide heights; OCR reads only that band, at the camera's native 16:9 resolution), so plates at an angle are captured; a second reading of the same plate (`1QP6QX` after `1QR6QX`) is offered as a choice at review instead of a new capture. Single reads only on the shutter, which also takes all-letter personalised plates. The shutter works in both. Every capture flashes the screen and vibrates. |
| Real-time patrol alerts (1.6.0, owner 12/12/2026) | In Multi capture every plate is checked as it is read. A result needing action pauses the run on a banner low on the camera screen, with sound (alarm channel, heard on silent) and vibration: **hot list** (Code 1 · Confirmed — interaction · Dismiss, answered through the existing pop-up log and 60 s watchdog), **possible hot list** (Check plate), **expired permit** (Check permit · Not exempt here — continue), **701 / 702** (Issue infringement · Dismiss offence alert), **728 · permit zone, no valid permit** when a permit zone is in force (a permit zone list, or a timed kerb that is a permit zone at that time) and no permit on record counts there (Check vehicle · Permit displayed — continue; 1.6.2, owner 14/12/2026: alert only, issuing a 728 waits for the hand-off contract). Buttons that need a workflow open the existing result screen over the paused camera, which comes back when that workflow ends; the plate then leaves the review queue. Code 1 (man down / duress) ends the patrol, like the SOS button, so the Code 1 banner is on screen. Hot-list Dismiss and Dismiss offence alert carry on the run; the plate stays queued for its full review. A valid permit (green tick), an alert dismissed earlier and a disability time extension show a brief confirmation only. The camera keeps reading while paused; waiting alerts follow one at a time, hot list first. A first sighting with nothing to act on starts its timing at the read and shows a brief *Timing started · 2P* card (1.6.2, owner 14/12/2026) (closed if the officer corrects or dismisses it at review). In a paid space the payment lookup gets 5 s; without an answer there is no 702 and the plate is reviewed as PAYMENT API OFFLINE. If the app is closed before the end-of-run review, plates whose timing started at the read come back for review on the next start (Home shows them; 1.6.1, owner 13/12/2026). Officers set sound, volume and vibration in *Settings → Alert sound & vibration*. In the Android app every alarm and warning (patrol banner, hot list, Code 1, segment alarm) plays on the alarm channel at this volume, not the phone's alarm slider (the alarm volume is set for the beeps, then put back). Android 15+ does not let an app lift Do Not Disturb: when it blocks alarms, *Settings → Device* shows it and the patrol asks before starting. |
| Mark-up return alarm (workplan 17/12/2026) | One return per **street side and patrol pass**: council, road segment and kerb side, across every list on that side. It is due at the allowance end of the **last first scan** on the side; rescans never move it, and each vehicle keeps its own allowance and evidence (the return never decides an offence). It sounds **once** (*Rescan now*, with street, cross streets, side, due and later vehicles and the last mark-up); unanswered it stays on screen silently for up to 30 minutes, with no automatic repeats. *Snooze 5 min* rings once more inside the restriction period only. A return that falls at or after the restriction end gives one silent explanation instead. *Settings → Return alarm* sets an optional silent heads-up (5–30 min before). Membership freezes at the first ring; later mark-ups start the next pass. On Android the native alarm rings with the app closed; the browser build must be open to sound. Diagnostics log planned, replaced, cancelled, displayed, fired (target, native and collection times), answered, unanswered, missed, suppressed and finished events with opaque side, pass and revision. |
| Position and permit-address checks (workplan 17/12/2026) | Each capture's fix is graded on reported accuracy and age at the scan, the poorer of the two: excellent ≤3 m and ≤1 s, acceptable ≤5 m and ≤2 s, review ≤10 m and ≤5 s, otherwise refresh. A confident patrol read is accepted without the review screen on a fix of up to 10 m and 2 s (owner 26/12/2026), or 5 m and 2 s when a permit was matched to its registered address; the grade is logged with each sighting. A resident permit's address check now says why it could not run: no registered address, no council road segment on the kerb, the street address directory not loaded, or no point held. Every unresolved check asks the officer; missing location data never decides against a vehicle. |
| Notice print and service records (workplan 17/12/2026) | Each notice's issue and sync, print attempts, the officer's answer about the paper, the service and the server's acknowledgement of it are kept apart, by the original notice number. A transmission is never counted as a copy: only a confirmed copy is. A print cut off when the app closed, one whose outcome was uncertain, and one sent but never answered must be checked on paper (**Copy printed** / **No copy**) before another copy can be sent; nothing reprints on its own. Every reprint keeps the number and is numbered in the print log and the audit trail. After a restart, **Issued** lists the notices still to finish (check print, service to do, waiting to send). Sample prints keep their own log per printer. |
| Print reliability (workplan 17/12/2026, P0.2) | A print no longer fails in an instant on an old or missing inspection: if the saved inspection is missing, not ready or reported no width, the printer is inspected again (twice at most, 1.5 s apart) before anything is sent. Diagnostics record each job's ID, its notice's handoff (never the number), the time taken, how many inspections it needed, and where it stopped: the app's step and Android's (permission, adapter, device, bond, connect, language, identify, ready, validate, write, status) with the exception's class name only. An unknown model and a zero width are logged as such. On start and resume the app notes if the chosen printer is no longer paired. |
| Border permits (workplan 17/12/2026, package 9) | A permit held for two or more adjoining areas (written 23/24, RPA 23 & 24 or com-rpa23/24) applies in each of them, on timed kerbs, in permit zones and as a tag. Council, dates and the address check are unchanged. |
| Field diagnostics | On by default during the development stage (Settings → Field diagnostics). Records camera resolution and zoom range, each capture's OCR engine, reading and time, the plate the officer confirmed, GPS accuracy and fix age, and every minute battery, battery temperature and Android thermal status; patrol adds frame and read rates every 30 s. On-device only; export as JSON from Settings. |
| Street segment data | **[civicmaps.kerbside_release](docs/KERBSIDE-RELEASE.md)** is the CivicMAPS road and kerbside data standard (lean pilot core), shared with EnforcementMAPS: 15 flat tables (segments, extents, bays, zones, provider areas, meters, rules and their assignments, sources; each rule tied to the EasyPark or PayStay numbers that pay for it) in which every record has the same keys, with null where unknown. Every council's data is adapted to it. Keys use the council's linking ID (or its council code until onboarded) and the road segment asset ID; users see `com-20567`. Delivered as one JSON for devices and one CSV per table for councils, with a JSON Schema ([schemas/](schemas)), scripts to make the CSV and swap in the linking ID, and releases in [datasets/](datasets), including City of Port Phillip Patrol Area 10. |
| Bulk import / export | *Lists → Import* (header ⇧), *New list → Import from file*, Settings, or the empty Lists page. Reads civicmaps.kerbside_release files (validated first), field captures from a mapping app (CSV, KML or KMZ, e.g. Avenza PDF Maps), area datasets (`street_segments` + `record_defaults`), the CSV templates (timed segments, numbered bays with positions, allow and hot lists; [docs/IMPORT-TEMPLATES.md](docs/IMPORT-TEMPLATES.md), [templates/](templates), rules and schemas in [docs/data/](docs/data/README.md)) and CivicMAPS-preview data files. Shows what will be created, updated and left out, and why, before saving. Re-imports match on extent IDs, then street and side, and update lists in place; segments not yet surveyed import as placeholders. Exports all timed lists as a candidate release (JSON, or a zip of CSV tables). |
| List ownership | Imported lists are **system** lists (`SYSTEM` tag, "Imported from …"); lists made on the device are the officer's own. In this development build every list can be imported, created, edited and deleted. In an EnforcementMAPS build (`VITE_PLATEWATCH_MODE=enforcementmaps`) import moves to CommandMAPS (team leaders and parking services management, with authorisation), system lists are read-only, and officers create timed lists without paid parking that last for the day. See [docs/LIST-RULES.md](docs/LIST-RULES.md). |
| Look-alike plates (WF-S28) | OCR look-alikes (0·O·Q·D, 1·I·L, 8·B, 5·S, 2·Z, 6·G, 7·T, V·U, R·P, A·4, F·E, N·M) are routed by source: a hot-list look-alike gets a verify interrupt (never dropped), a permit look-alike asks for the displayed permit (never exempts), a timed look-alike goes to *Possible earlier sighting* with both scans side by side. Every choice is logged on the records. |
| Hot-list officer safety (owner 25/11/2026) | A hot-list hit opens a **blocking pop-up** (plate, vehicle, alert message, More information with history, known locations and owner description) that must be answered **CODE 1** or **SAFE & CLEAR** (optional note; time, location and officer logged). No answer by the deadline: the handset raises a **soft Code 1** to dispatch and the team supervisor on shift (else all supervisors on shift and the compliance lead), who request a radio response or escalate to a **Code 1** for the whole branch: alarm with sound and the location pin on every handset. Needs the backend or EnforcementMAPS; standalone, the pop-up still blocks and tells the officer to use the radio. |
| Payment check, 701 / 702 (WF-S30 rev B) | Payment is looked up automatically on every scan in a paid space (provider: the backend's test provider in field testing); PAYMENT API OFFLINE when no answer, non-blocking, no 702 without a result; a payment for another area, segment or side is no valid payment here (last valid payment kept); a manual check is the fallback, and a disagreement with the lookup needs the officer's approval. See [docs/S26-S35-STATUS.md](docs/S26-S35-STATUS.md). **Time first, then payment** (owner, 25/11/2026): past the allowance it is **701** whatever the payment state; within it, **702** when no valid payment was found or paid to + 5 min grace has passed. The officer only ever sees 702; the internal 702 / 702e split (`no_payment` / `expired_session`) is derived from the payment check and travels in internal data only. |
| Issue infringement (WF-S31) | Inside EnforcementMAPS: hands a validated pre-fill (contract 1.0 or 1.1, see [docs/INFRINGEMENT-CONTRACT.md](docs/INFRINGEMENT-CONTRACT.md)) to the wizard and stores the infringement number back; issued records are locked. With the PlateWatch backend configured (development / field testing): the four-step wizard runs on the device, the I-N is allocated and signed on the device (works offline), the backend verifies and accepts it; void (supervisor approval) and void + reissue (no approval) from the record. Evidence photos taken or added in the wizard are SHA-256 hashed into the signed record, and the backend refuses an upload that does not match. After issue, a service sheet records how the notice was served: **Hand**, **Affix** (needs a windscreen photo) or **Post** (the console's *To post* tab lists these). On Android the notice prints on a paired **Zebra ZQ** printer over Bluetooth (choose it in *Settings → Printer*). The console builds an **A4 evidence package** (PDF) for each infringement. The penalty amount and the payment, review and court wording print as "TO BE CONFIRMED by the council" until the council supplies them. Hidden in the standalone build. See [docs/BACKEND.md](docs/BACKEND.md). |
| Backend and console (field testing) | Optional Node + PostgreSQL server ([docs/BACKEND.md](docs/BACKEND.md)) serving the app, a CommandMAPS stand-in console and the API: sync of scans, timings and hot-list events; soft Code 1 banners (amber, dispatch + compliance coordinator, acknowledged per recipient); infringement verification and life cycle; a test payment provider; 702 / 702e analytics. Configure in *Settings → Backend*. |
| Scan history (WF-S35) | The overview shows today's scans and alerts; *Alerts today* (701, 702, hot list, look-alike), scan history by day with a street map and offline GPS pins, and plate search (lists, infringements, scans; look-alikes offered apart). Device-only. A plate scanned at a different location closes its earlier timing (WF-S27 27h). |
| Backup | Export lists, or lists + scan records, as JSON; *Include dismissed captures* (off by default) adds the Dismissed list with its evidence images. Import merges or replaces; a backup without dismissed captures leaves the device's Dismissed list untouched. |
| Evidence integrity | SHA-256 recorded at capture; in-app re-verification and EXIF read-back. File names are ISO-8601-UTC-prefixed. |

## Scan workflow (as implemented)

```
No lists → Create list → choose type → required fields → Save
List present → Select list → camera opens → align plate → capture
  → image captured; precise location + device date/time embedded
  → plate read (editable) → Check
     ├─ Hot lists are ALWAYS checked (officer safety) → full-screen alert
     └─ Timed list:
          no restriction in force now ............. NOT IN FORCE (nothing saved)
          alert dismissed earlier this period ..... EXEMPT (recorded, no time limit)
          tagged disability / emergency vehicle ... new day: CHECK VEHICLE pop-up
                                                      Confirmed → emergency: no time limit
                                                                  disability: timed at 2 × allowance
                                                      Dismiss   → tag removed, timed below
          permit held for the plate ............... PERMIT pop-up (details + status)
                                                      Exempt here → PERMIT VALID
                                                      continue    → timed below
          match with an active observation ........ show SCAN 1 vs SCAN N + time elapsed
               elapsed ≥ allowance + grace ........ OVERSTAY → Dismiss offence alert (reason;
                                                    disability re-times at 2 × allowance)
               otherwise .......................... WITHIN ALLOWANCE (time remaining)
          otherwise ............................... create scan record for the segment
                                                    and start the time allowance
```

Interpretation notes:

- **"Last scan within list time applied"** is modelled as an *observation* (the chalk mark):
  it lasts until the restriction period it started in ends (e.g. 18:00), then expires.
  A re-sighting inside that window always shows the scan 1 / scan 2 comparison with elapsed
  time; it is flagged **Overstay** once allowance + grace is exceeded.
- **Vehicle moved — restart timing** closes the observation and starts a new allowance from
  the current scan (valve-stem / position changed).
- Exact matching compares the plate characters as read (`O` and `0` are different). OCR
  look-alikes (`O/Q/D↔0`, `I/L↔1`, `B↔8`, `S↔5`, `Z↔2`, `G↔6`, `T↔7`, `U↔V`) produce a
  **possible match**: a *Near match* dialog shows the capture beside the candidate(s) and the
  officer edits or dismisses it. A possible match never exempts a vehicle automatically.
- Checks are evaluated against the shutter time, not the time "Check" was pressed.
- **Paid parking:** a timed list can carry:
  - a parking area number (one per segment, e.g. City of Melbourne);
  - EasyPark area numbers (several when a side changes restriction during the day);
  - PayStay zones (City of Port Phillip: `3388` + segment number + four digits for the side);
  - meters, each covering the whole segment and its parking area, or the EasyPark areas and PayStay zones chosen. One meter can serve several numbers.

  Each restriction is tied to the numbers that pay for it (*Paid with*). The numbers for the
  restriction in force, with their meters, are snapshotted into each capture, burned into the
  evidence data bar and shown as *Check payment before enforcing* on first sightings and
  re-sightings. A restriction with no *Paid with* numbers shows all of the segment's numbers.
- **Correcting a saved record:** *Record → Edit plate* re-runs the check for the corrected
  plate at the original shutter time, moves the record to the right observation (or none),
  repairs both observations' scan 1 / overstay outcomes, and keeps a revision history. The
  evidence image and its SHA-256 are never altered.
- **Correcting the state of registration:** *Record → Edit state* sets the state on every
  sighting of the vehicle in that timing (marked *Set by officer*, so a later assumed state never
  replaces it), and the infringement hand-off from the record starts from it. Issued evidence is
  locked and keeps its state.
- **Infringement audit:** each infringement step (offer shown, declined, hand-off started,
  number allocated, result, error, reissue, void request) is written to field diagnostics,
  including a Start tap that did nothing and what was missing. A build with
  `VITE_PLATEWATCH_AUDIT_TRAIL=on` also keeps an append-only, SHA-256 hash-chained audit trail
  in its own on-device database. Officers cannot turn it off or clear it, and it is exported
  from *Settings → Field diagnostics*, where the export says whether the chain is intact. That
  check is internal link verification (`chain.scope: "links"`): it finds an edited, removed or
  reordered entry, but not entries cut off the end. To find that, keep each export's `chain.count`
  and `chain.head` off the device and check a later trail against them
  (`verifyAuditTrail(entries, { count, head })`, `scope: "anchored"`). It is off by default, for a
  later real-world deployment build.

### Patrol mode (Android APK only)

On the APK the scan screen also offers **Walking patrol** / **Vehicle patrol**. A native
CameraX + ML Kit text-recognition overlay (`PatrolCamera.java`, bridged by
`src/lib/patrol.ts`) reads plates continuously; a plate must be seen in two frames within
1.5 s (walking) / 0.9 s (vehicle) to count. Preview and analysis share one CameraX `ViewPort`, so
only text visible on screen is read; walking patrol also requires the plate inside the guide.
Readings go through `PlateRules.java` (the native twin of `canonicalPlate` / `isAutoCapturePlate`
/ `isPlateVariant` in `src/lib/plate.ts`; both run `tests/fixtures/plate-readings.tsv`). A reading
within one character of a plate captured in the last 8 s (walking) / 4 s (vehicle) is not captured
again; it is attached to that capture as an alternative reading. Each sighting saves a frame to the app cache and
beeps if the plate is on a hot list, a linked allow list or already being timed. *Finish patrol
and review* then walks the officer through every sighting in the normal Confirm → Check flow,
using the frame time and the best GPS fix at or before it; cached frames are deleted once
reviewed. A patrol capture can be **checked** or **dismissed** (there is no retake: the vehicle
is usually gone by review). The plate stays editable either way. A dismissed capture is saved
with its evidence frame and metadata to the global **Dismissed** list (Scan history → Dismissed captures),
apart from every plate list: it starts no timing and matches nothing. A plate on a hot list
asks for confirmation before it can be dismissed. Dismissed captures follow the retention setting. Patrol mode is not available in the PWA.

## Install

**APK (sideload):** copy the APK to the device → open → allow "Install unknown apps" →
grant Camera and Location (Precise) on first scan.

**PWA:** host `dist/` on any HTTPS origin (camera and GPS require a secure context) and open
in Chrome on Android → ⋮ → *Install app*. `dist/_headers` carries the CSP and security
headers for Cloudflare Pages / Netlify; replicate them on other hosts.

## Develop

Use Node 22.12+ on the 22.x line (CI), Node 24 or Node 26+. Install dependencies separately in deploy/aws for infrastructure checks.

```bash
npm ci
npm run dev          # http://localhost:5173 (copies OCR assets first)
npm test             # unit tests: engine, restrictions, plates, storage, backup, corrections
npm run build        # typecheck + production build (CSP applied)
npm run smoke        # E2E in headless Chrome: fake camera + GPS, production CSP
npm run smoke:map    # default build without Maps key, portrait and landscape patrol checks

# Backend (docs/BACKEND.md): PostgreSQL + Node
cp .env.example .env && npm run server                 # app at :8787/, console at :8787/console/
docker compose up --build                              # same, with PostgreSQL in a container
PLATEWATCH_TEST_DATABASE_URL=postgres://… npm run test:server    # API tests against a real database
PLATEWATCH_TEST_DATABASE_URL=postgres://… npm run smoke:backend  # browser E2E: handset + console
```

### Patrol map

Select a line or timing to inspect local work. Tap a single pin twice to open its list or choose a timing where pins overlap. Use Layers to switch to the fixed offline view, show nearby lines or plan approximate timing returns. The Lists page shares the optional nearby filter. Scan selection stays manual.

The map stays north up. Tap **Enable** on the compass if prompted. Hold the phone roughly level, with its top edge pointing the way you face. The round dial sits under the Back and Settings buttons, with the bearing and its source in the label beside it. The gold needle and the wedge at your position show the same bearing. Tap the dial for guidance. Metal, magnetic cases and vehicle mounts can affect the reading.

| Dial label | Meaning |
|---|---|
| True | Handset bearing corrected locally for magnetic variation using the World Magnetic Model and a fresh position. |
| Mag | Magnetic handset bearing without a usable correction. |
| Device | Absolute handset bearing from a provider whose north reference is unspecified. |
| GPS | Direction of travel. Turning the phone in place will not change GPS course. |
| North up | No usable direction. The map remains oriented north. |

Choose **Layers → Plan timing returns** to see one numbered stop per street side with a located, active timing. Payment-only checks are excluded. Each side's stop is its return: the allowance end of the last first scan on that side, across lists, the same time the return alarm rings. Overdue returns and those within the alarm lead time come first, in time order. Remaining stops follow nearest-first from the previous stop. Distances are straight-line estimates. Tap a stop to inspect it, or use **Clear plan** to remove the numbers without changing timings or alarms.

The standalone server has an on-duty [peer directory](docs/LIVE-LOCATION.md). Live peer markers and location requests are still in development.

The optional `public/geo/zone-directory.json` companion supplies details for reviewed `public/geo/zones.json` polygons. Match the council and `civicmaps.source.name` exactly and use unique zone IDs from those polygons. An invalid directory leaves details unavailable. The example below is synthetic. See the [workplan](docs/plans/MAP-PARITY.md) for activation and verification gates.

```json
{
  "version": 1, "source": "Synthetic", "council": "copp",
  "zones": [{
    "zoneId": "copp-patrol-10", "colour": "#1a7a6d",
    "streets": ["First St"], "lanes": ["Test Lane"],
    "boundaries": [
      {"compass": "N", "street": "Boundary St", "between": "First to Second", "included": false}
    ]
  }]
}
```

### Scan maps

Set `VITE_GOOGLE_MAPS_API_KEY` in the ignored `.env.local` for web and local Android builds,
or set the repository's `GOOGLE_MAPS_API_KEY` Actions secret for hosted APK builds.
Enable Maps JavaScript API and allow the web app origin or the Android WebView origin
(`https://localhost`) as appropriate for that build. The browser key is included in the
client bundle. Set `VITE_GOOGLE_MAPS_MAP_ID` (Actions variable `GOOGLE_MAPS_MAP_ID`) to use
your own Google map ID. Docker builds take both Vite settings as build arguments.

Scan history maps cover the retained scans on the handset, or the selected day. The scan
record map shows the GPS fix for that sighting. Each map opens in a larger in-app view.
If Google Maps is unavailable, the app shows GPS pins using the street map and any
downloaded tiles. Council tile hosts used for offline packs need to serve zooms 0–18.

Scan records and daily history load OpenStreetMap street tiles for the visible area. The tile host receives tile indices and the app origin. The request includes no plate, photo, or scan ID. If tiles are unavailable, saved GPS pins remain visible. Set `VITE_PLATEWATCH_MAP_TILE_ORIGIN` before building to use a council-hosted HTTPS OpenStreetMap raster XYZ service. For use of the public tile service, see the [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/).

### Android APK

The existing Capacitor wrapper compiles and targets Android API 36. For a Samsung Galaxy S26 Ultra field test, build the debug APK with JDK 21 and Android SDK Platform 36 installed. Install it from the handset or run `adb install -r android/app/build/outputs/apk/debug/app-debug.apk` with the device connected and USB debugging enabled. Allow camera and precise location when prompted. The device permission screen is under **Settings → Device & permissions**.

The offline app opens without a backend. To test synced alerts, signing, infringement delivery and void status, connect to the HTTPS backend in **Settings → Backend**. The [synthetic field-test pack](datasets/field-test/README.md) includes lists for a local trial.



Requirements: JDK 21, Android SDK (platform 36, build-tools 35.0.0), `ANDROID_HOME` set.

```bash
npm run android:apk        # → android/app/build/outputs/apk/debug/app-debug.apk
npm run android:release    # signed when android/keystore.properties or ANDROID_KEYSTORE_* env is set
npx cap open android       # Android Studio
```

CI: `.github/workflows/android-apk.yml` runs typecheck, unit tests, build and the smoke test,
then builds the debug APK and uploads it as an artifact. On `main` and `v*` tags it also builds a
release APK, signed with the key in AWS Secrets Manager through an OIDC role. A `v*` tag also
publishes the release for in-app updates. See `docs/ANDROID-RELEASES.md`.

## Project layout

```
src/
  lib/            framework-free domain + device code
    patrol.ts       bridge to the native PatrolCamera plugin (APK only)
    corrections.ts  amend a saved record's plate and repair observations
    payment.ts      EasyPark / PayStay display lines
    engine.ts       pure decision engine (permit valid / not in force / new / re-sighting / overstay / hot)
    restriction.ts  restriction periods (days, hours, overnight, all-times), sign-code parsing
    plate.ts        normalisation, strict + loose matching keys, OCR candidate extraction
    db.ts           IndexedDB (lists, scans, observations, settings), cascades, retention
    capture.ts      shutter metadata → evidence JPEG (data bar + EXIF) → thumb → SHA-256
    exif.ts         EXIF GPS / DateTimeOriginal / OffsetTime / UserComment writer + reader
    geo.ts          high-accuracy GNSS tracker, best-fix selection
    camera.ts       rear camera, torch, zoom, continuous AF, wake lock
    ocr.ts / image.ts  Tesseract worker, ROI mapping, preprocessing
    backup.ts / files.ts  JSON export/import, share/save on web + Android
  styles/civicmaps/  vendored CivicMAPS design-system tokens + DM Sans (see docs/DESIGN-SYSTEM.md)
  ui/             lit-html views (overview, lists, choose list, list form, list detail, scan, record, text reader, settings)
tests/            vitest suites
scripts/          OCR asset copy, icon generation, E2E smoke test
android/          Capacitor project (permissions, signing, backup exclusions, PatrolCamera plugin)
docs/SECURITY.md  CSP, data handling, permissions
docs/EMAPS-INTEGRATION-ASSESSMENT.md  EnforcementMAPS integration gaps, battery/GPS plan
docs/DESIGN-SYSTEM.md  CivicMAPS design system wiring and conformance (D1–D16)
docs/BACKEND.md   backend, console, I-N verification, API and data model
server/           backend (Node + PostgreSQL): API, I-N verifier, migrations, console (static)
```

## Data & privacy

All data (lists, plates, evidence images, locations) is saved in IndexedDB on the device first.
Standalone, there is no server and the app makes no network requests of its own other than
loading itself. When a PlateWatch backend is configured (*Settings → Backend*, field testing),
scan records, timings and hot-list events are synced to it, and evidence images are uploaded for
issued infringements and acknowledged hot-list sightings ([docs/BACKEND.md](docs/BACKEND.md)). In
the APK, Google ML Kit (patrol mode) runs on-device with a bundled model, but per Google's
ML Kit terms it may contact Google to send API usage/performance metrics; no images or plate
text are sent. Android cloud backup and
device-transfer are disabled for app data. Configure auto-deletion under *Settings → Data
retention*; exports containing scan records are personal information.

## Known limitations

- OCR is general-purpose Tesseract, not a trained ALPR model: best results come from filling
  the guide box with the plate, square-on, in reasonable light. The plate is always editable
  before checking, and the officer's correction is recorded (`corrected: true`).
- Validity dates and restriction times use the device clock and time zone.
- The APK was built and its manifest/assets verified, but has not been exercised on a physical
  device in this delivery — run a field check (camera permission, precise location, OCR
  speed) on the target handsets before rollout.
