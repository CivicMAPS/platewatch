# PlateWatch patrol map implementation workplan

14 December 2026 · [Assessment and evidence A–L](../MAP-PARITY-ASSESSMENT.md) · [WS4](WS4-live-location-map.md) · [Location contracts](../LIVE-LOCATION.md)

This is a proposed breakdown of WS4 S2–S6 into reviewable changes. Existing owner decisions govern. The released map is the baseline for **01**. An officer should be able to identify their street, inspect work, act and come back without losing position. Keep safety controls and alarms available throughout.

## Implementation checkpoint · [#69](https://github.com/CivicMAPS/platewatch/pull/69), [#71](https://github.com/CivicMAPS/platewatch/pull/71), [#73](https://github.com/CivicMAPS/platewatch/pull/73) and [draft #75](https://github.com/CivicMAPS/platewatch/pull/75)

The checklists below describe acceptance criteria. The table records what can be exercised now and what still needs verification or a decision.

| Phase | Available for review | Remaining work |
|---|---|---|
| 01–02 | Patrol layout, line and timing selection, overlap chooser, highlighted pin, second tap within 350 ms, context menu within 40 m, list and scan return, focus from lists and confirmed alarms | Verify touch gestures on Android, accessibility and simultaneous interruptions. A long press depends on the platform emitting a context menu. |
| 03 | Fixed offline frame, heading and accuracy, zone polygons, manual fallback and retry | Exercise live SDK authentication failure, missing tiles, partial packs and reconnection on device. |
| 04 | Zone details, boundary inclusion, street and lane counts and device work | S1d review of sources, versioning, shared edges, stale data and real geometry before activation. |
| 05 | Optional 100 m filter and nearest work using current accuracy warning and fresh GPS | Confirm Q2/Q3, qualify walking and driving traces and retain manual Scan selection until then. |
| 06–07 | Duty directory and internal service for audited shares, request status, approvals, expiry and reads | Confirm route names and Q5. Complete shared persistence, revocation, change notifications, handset consent and multi-device tests. No live peer positions yet. |
| 08 | Map Duress and branch incident focus reuse the Code 1 lifecycle | Isolated two-device tests for delivery, withdrawal, reconnect and safety priority. Never test against live dispatch. |
| 09 | Local returns prioritise the earliest allowance per list within the alarm lead, then nearest stops. Distances are straight-line estimates. | Confirm Q8, Code 2 transitions, Code 21 source, priority policy and navigation contract before adding jobs or ETA. |
| 10 | Production build, unit and PostgreSQL suites, Chromium regression and focused synthetic smoke | Complete the device matrix, battery and accessibility checks and obtain owner acceptance before release. |

For the focused check, build without a Maps key or connected backend. Serve the build with `npx vite preview --port 4191 --strictPort` and run `node scripts/patrol-map-smoke.mjs http://localhost:4191/#/map` in another shell. The script supplies synthetic polygons, GPS and timings, restricts network requests to local reads and checks the unavailable Duress path.

### Compass qualification

The dial and marker use the projected screen-top direction from absolute orientation readings.
Android rotation-vector readings and WebKit compass headings are treated as magnetic. When a
fresh fix is available the offline `geomagnetism` model corrects for local variation. Other providers
retain a Device label. Relative yaw, nearly vertical readings, rejected WebKit accuracy and sensor
silence over five seconds cannot provide a facing direction. GPS course remains a separate fallback.
The phone cannot determine body orientation independently of how the officer holds it.

Run the focused smoke in portrait and again with `--landscape`. On the field handset record the
model, WebView version, permission state and date. Compare with known true bearings at four
cardinal directions away from vehicles, while stationary and walking, in both orientations.
Check that an eastbound walk with the phone pointing north shows the handset direction when
available and GPS east when denied. Verify the north crossing, background and return, stale GPS,
offline packs, Google Maps and magnetic interference. Record observed angular errors and battery
cost before release. Synthetic browser tests do not establish field accuracy.

## Sequence and dependencies

| PR | Outcome | Assessment | Depends on |
|---|---|---|---|
| 01 · S2 | Map layout and visible GPS/data states | A B C L | Existing code and synthetic fixtures only |
| 02 · S2 | Select lines and timings, preview, act and return | A E F G | 01 |
| 03 · S2 | Offline and online interaction consistency | B D F L | 01–02 |
| 04 · S1d/S2 | Zone detail and reviewed geometry | C D E | 01 for UI. Data activation separately gated |
| 05 · S3 | Street card, position filter and scan defaults | C E | 01–02, validated geometry where available, Q2/Q3 for automated filtering |
| 06 · S4 | Duty, visibility, branch shares and peer positions | H | S1 identity/duty, Q5 and reviewed contracts |
| 07 · S4 | Consent requests, countdowns and expiry | I | 06 |
| 08 · S5 | Duress and incident visibility | J | 01, existing safety service, duty and scoped updates from 06 for live recipients |
| 09 · S5 | Code 2 and route bar | K | 02, Q8 and status/routing contracts |
| 10 · S6 | Device qualification and release evidence | A–L | All in-scope changes verified |

Numbers give a review order. Start council data preparation beside 01. Prototype 05 with deterministic points before production activation. The local Duress entry in 08 can be reviewed early against the existing SOS flow, independently of peer sharing. Split service migrations, handset UI and activation into separate reviews where needed.

## First implementation PR · 01

- [ ] Extend tests/patrolMap.test.ts and scripts/smoke-test.mjs around the existing patrol-map checks. Provide deterministic GPS and clock, a Google stub and fallback runs, two adjacent synthetic zones, a host assignment, one located timed list, one without points, three pin states and a missing first fix. Intercept the zone request in tests only. Capture baseline screenshots with empty and populated layers.
- [ ] Keep src/ui/views/map.ts responsible for mounting, disposal, position subscription and renderer choice. Extract shared lit-html controls into a patrol UI module. Derive display state in pure TypeScript in src/lib/patrolMap.ts. Keep Google objects out of state. Reuse [design tokens and icons](../DESIGN-SYSTEM.md).
- [ ] Place both renderers under the same full-height shell. Keep Home/back and Settings reachable in one tap. Restore the upper-left zone and live status stack, right navigation and conditional compass, bottom zone/locate/type/layers row. Reserve space for share, safety, route and action controls without shipping inert buttons. Keep provider attribution visible.
- [ ] Show waiting, denied, unsupported, lost/stale fix and retry states online and offline. A last-known point must be labelled and excluded from automatic actions. Show the reason a layer is empty in Layers, including missing data, invalid data, no located work or unavailable offline. Keep the assigned/current indicator separate from zone selection.
- [ ] Separate GPS updates from timed refresh. Avoid overlapping loads, discard late responses after navigation, refresh on resume and release subscriptions on exit. Do not stop a GPS watch owned by another view.

**Demonstration.** On a small portrait screen, open from Home without GPS. Home and Settings remain usable. Inject a fix in the assigned zone, move across the boundary, drag, then recentre. The badge changes without re-enabling follow on drag. Inspect another zone without changing assignment. Remove the zone file and deny GPS. No false outside-zone warning, stale automatic selection or blank control surface appears. Repeat with no Google key. This PR needs no production datasets, accounts or migrations.

## Local workflows · 02–05

### 02 · Make local work actionable

- [ ] Join observations to list IDs and first scan locations in a view model. Expose status, restriction, allowance end, time remaining, street/side and available actions. Keep missing-location work reachable through lists. Derive countdowns from timestamps and the existing timing rules, refresh visible details on clock/resume and invalidate changed records without rereading all scans each tick.
- [ ] Add line selection, tap preview, callout or explicit Details action, same-pin double tap under 350 ms and nearest eligible long press within 40 m. Reuse src/lib/mapHit.ts for screen distances. Offer a chooser for coincident pins. Prevent pan, zoom and polygon taps from also opening the wrong item. Provide keyboard and screen-reader equivalents.
- [ ] Use /list/:id and /scan/:id with the real list ID. Add reverse focus from list and alarm context, enlarged highlighted selection and an explicit return to Map. Preserve centre, zoom, follow, layers and selected ID in transient state. Clear selection on deletion or context switch. Connect new timing and infringement shortcuts only through existing eligibility and review flows.
- [ ] Keep src/ui/segmentAlarmOverlay.ts and native alarms authoritative. Offer show-on-map when located. Do not interpret opening a sheet as confirming, snoozing or dismissing an alarm.

**Pass** when two adjacent and two identical coordinates can each open the correct list, back restores the viewport, a closed timing disappears, and running → urgent → lapsed → window end agrees with records and alarms. Test payment-only timings, changed alarm lead and concurrent safety interruption.

### 03 · Consistent fallback

- [ ] Extend src/ui/locationMap.ts and src/ui/offlineMaps.ts where needed. Use the same hit targets, selected state and heading/accuracy semantics on cached tiles and line-only views. Provide accessible controls outside image-only semantics. Draw validated cached polygons or mark the layer unavailable. Distinguish a fixed frame from a pannable map.
- [ ] Exercise SDK load failure, auth rejection, tile failure while still online, partial packs and reconnection. Provide an explicit switch to offline street map if tile failure cannot be reliably detected. Preserve selection and controls without duplicate timers or listeners.

**Pass** when a previously loaded timing remains actionable in airplane mode, missing packs still allow line inspection, no-fix retains navigation and reconnection produces one own marker and one alarm stream. Check history and scan maps for regressions in shared components.

### 04 · Zone intelligence

- [ ] Use src/lib/geometryImport.ts and the S1d review process. Validate WGS84 geometry against the active council, source version and scheme. Reject invalid or wrong-context data, surface stale imports and send conflicting sources for review. Keep reviewed data isolated by context. Never substitute Melbourne geometry for Port Phillip.
- [ ] Define a versioned companion dataset keyed by council, scheme and zone ID for colour, compass edge, between streets, included/excluded sections, shared/split sections, internal streets and lanes. Confirm authority and licensing before activation. Keep existing strict imports compatible. Show unavailable detail separately from zero results and label device-only lists.
- [ ] Implement info from current-zone button or polygon, badges, boundary table and Streets & Lanes tab with counts and linked local work. Use D42–D43 solid outlines and state precedence. Retain current and assigned state while inspecting a third zone.

**Pass** on synthetic holes, multipolygons, nested RPA, boundary, overlap, outside, wrong council, stale version and no-file cases. Activate real layers only after S1d review of council files. Roll back to the last approved version or disable the layer.

### 05 · Position and nearby work

- [ ] Build a shared resolver over geo.ts, kerbPositions.ts, segmentPosition.ts and reviewed lines. Return confidence, candidate IDs and reasons for ambiguity. Do not force the nearest street on parallel roads or equate an axis with a kerb. Include supported standalone permit lists with distinct semantics.
- [ ] Show street, between, side, PA/EasyPark and distances per C when authoritative fields exist. Check number labels at close zoom with a verified source. Never derive payment identifiers from street names. D28 unnamed-lane labels are display-only.
- [ ] Share the “You are here” selection and neighbours across Home and Map. Offer clear, manual choice and reset. Default Scan only on an unambiguous, sufficiently accurate fix. Preserve explicit overrides and evidence capture rules. Resolve Q2 radius/travel mode and Q3 accuracy threshold before enabling automation.

**Pass** with walking and vehicle traces through corners, ends, opposite sides, unnamed lanes, drift, stale fixes and no geometry. Uncertain results keep the full list accessible. Verify assignment distance inside, in another zone and outside all zones.

## Live and safety workflows · 06–09

### 06–07 · Location and consent

- [ ] Reuse server/identity.ts, duty.ts and tenancy.ts. Confirm proposed endpoint names in LIVE-LOCATION.md. Enforce grants, active duty and branch scope on the server. Implement opted-in visibility, same-branch directory, named recipients, elapsed stopwatch, stop and incoming markers with freshness. Keep ordinary visibility off by default. A visible UI layer is never an authorisation check.
- [ ] Refresh at 20 s while sharing, expire positions after five minutes by default and clear on stop, screen close, sign-out and duty end per WS4. Resolve Q5 before background or lock-screen broadcasting. Use D16 change-only socket signals and authenticated REST reads. Clear local peer state on lost access and resync after reconnect.
- [ ] Support requesting a fresh point from a peer, incoming banner across screens, accept/standby/decline and sender feedback. Require target approval even for supervisors and dispatch. Three five-minute reminders then 60 s grace and auto-decline. One non-transferable live grant per pair for five minutes, with countdown. Audit requests, responses and every read.

**Pass** with requester, target, unrelated colleague and second context. Test revoked grants, simultaneous requests, token replay by another user, sign-off, reconnect, expiry and stopped shares. Verify no coordinates, names or records on the socket and no residual unauthorised markers.

### 08 · Safety

- [ ] Wire Duress and active state to src/lib/safety.ts, src/ui/safetyOverlay.ts, server/safety.ts and safetyAliases.ts. Share the SOS and hot-list lifecycle. Preserve acknowledgement, reasoned cancellation, repeat-press handling, receipt and offline radio guidance. Never report delivery before confirmation.
- [ ] Load current branch incidents, update on change and remove closed beacons. Show officer number, location freshness and focus. Reserve solid red for Code 1, use a static ring with reduced motion. Keep alarms, sound and console banner/pin aligned with D6, D35 and D40–D41. Emergency visibility must not enable ordinary sharing.

**Pass** in isolated test contexts with simultaneous alarm, sheet and incoming request. Safety wins. Confirm one incident after repeated activation, correct on-duty audience, no cross-branch delivery, recovery after reconnect and removal on closure. Do not exercise live dispatch during tests.

### 09 · Availability and routing

- [ ] Confirm Q8 job source, status transitions, permitted routing provider and handoff data. Add Code 2 Available with optional notes, pending, confirmed and retry states. Keep routes conditional on eligible work. No synthetic jobs in production.
- [ ] Combine authorised outstanding stops with due timing returns. Preview useCode21Route prioritises due within 15 minutes then nearest neighbour. Confirm how this interacts with configurable alarm lead. Recalculate on acknowledgement, changes and completion. Present route line, order on eligible timing pins, next stop, distance, ETA, feedback, external navigation and clear. Respect D44 even where the preview draws dispatch pins.

**Pass** with zero stops, missing fix, ties, completed stops, stale route responses and routing outage. Label straight-line estimates approximate. Do not transmit plate, evidence or officer details to a navigation provider.

## 10 · Verification and release

- [ ] Extend tests/patrolMap.test.ts, tests/mapHit.test.ts and scripts/smoke-test.mjs. Run WS4 §6 typecheck, Vitest including isolated PostgreSQL tests, build and browser smoke for implementation PRs. Add native tests if background or alarm integration changes.
- [ ] Capture before/after at 360×800, 412×915 and landscape, light/dark and enlarged text. Inspect actual Google styling, offline packs, focus order, touch targets of at least 44 px, safe areas, gesture conflicts and attribution. Verify safety remains reachable above all ordinary overlays.
- [ ] Record refresh cost with representative list counts, GPS accuracy, battery and reconnection on Android under [WS2](WS2-field-qualification.md). Record build IDs, fixture versions, failures and owner acceptance. Update README, BACKEND, LIVE-LOCATION and integration notes.
- [ ] Keep the current local map available during rollout. Disable unqualified new surfaces independently, revoke live grants on rollback and preserve existing safety, alarms, lists and evidence. Follow WS4 approval gates for merge, migration, deployment and release.
