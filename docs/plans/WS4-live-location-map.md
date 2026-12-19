# WS4: Officer live location and map interface

For the v1.6.2 comparison and proposed implementation sequence, see the [map assessment](../MAP-PARITY-ASSESSMENT.md) and [workplan](MAP-PARITY.md).

Status: **workplan, ready to start.** Prepared 11/12/2026 from owner answers given in session.
Branch: `workstream/live-location-map` (from `main` @ `8e4828a`, PlateWatch v1.4.0).

## 1. Goal

Bring the eMAPS patrol-map feature set into PlateWatch, so that PlateWatch is ready to drop into
the CivicMAPS ecosystem (`TechCorp25/CivicMaps-rebuild`). The feature set covers:

- officer live location;
- the Code 1 / duress safety flow;
- a map interface showing patrol zones, segments, mark-ups and timings;
- **automatic list filtering by the officer's own position**.

The owner's reason: "the live location feature for an officer automatically filtering the correct
lists based on own position will significantly increase enforcement speed and safety."

The digital chalking workflow has already moved into PlateWatch, as timed lists with timings,
overstays, permits and payment checks. This phase adds the map and location layer around it.

## 2. Owner decisions (11/12/2026), do not reopen

| # | Decision |
|---|---|
| D1 Scope | **In:** officer live location; safety (Code 1 / duress, Code 2 status, Code 21 route bar); zones and segments on the map, with mark-up/timing markers and alerts. **Out:** the dispatch page and the CommandMAPS supervisor console. The existing PlateWatch console stand-in may only gain what the in-scope features need. |
| D2 Reference build | The **union** of `CivicMAPS/CivicMaps-preview`: the web `enforcementmaps-web` and the mobile Expo `src/features/patrol` (`PatrolScreen`, `PatrolMap`). Every feature found in either is in scope. **Web layout; mobile behaviour** where the two differ. Build it to fit the **rebuild's** eMAPS: the rebuild's names, contracts and domains, not the preview's. |
| D3 Privacy | Follow the preview's location privacy and sharing rules, as echoed in the rebuild (§4). |
| D4 Map base | **Google Maps online, with an offline fallback** (offline tiles or segment lines) when there is no signal. |
| D5 Identity | Add **stand-in officer accounts** (sign-in on the device, branch and role) to the PlateWatch server and console. Shape them on the rebuild's `domains/identity-access` and `officer-management`, so host identity can replace them later. |
| D6 Code 1 recipients | **Every on-shift handset in the branch** (alarm, sound, pin on the map) **plus the PlateWatch console** banner, as the preview does. |
| D7 Auto-filter | **Filter to segment.** Home and the map show the segment or segments the officer is standing on, plus neighbours within a set radius. Scan uses that segment. The officer can clear the filter. |
| D8 Geometry | Use the **rebuild's geo-data** (`geo-data/`, COM shared road reference) for segment lines. The **owner will supply polygon files** for City of Port Phillip patrol zones and RPAs. |

### Owner decisions (12–13/12/2026), do not reopen

These answer C1–C7 of the S0/S1 playback, Q1, Q4, Q6, Q9–Q14 (§7), two questions raised in S0 (D27, D28) and the S1 plan's questions (D29–D34), two S1b questions (D35, D36, 13/12/2026) four S1c questions (D37–D40, 13/12/2026) BE-19 (D41, 13/12/2026) Q7 (D42–D45, 14/12/2026) and the S2 zone data (D46, 14/12/2026).

| # | Decision |
|---|---|
| D9 Field device | The field device runs **1.5.5 or later**, with web-only live updates: a release reaches the device with no APK, so every release is a field change. The exact version is in D21. |
| D10 Geometry sources (C1, refines D8) | City of Port Phillip segment lines come from **three sources**: council open data, the owner's polygon files and a council GIS export. Where they overlap or disagree, **nothing is picked automatically**: the conflict is flagged for review. Note: the CoM road reference bundled as `public/geo/com-road-axes.json` (from rebuild `data/curated/city-of-melbourne/gis/road-reference-segments.json`) is **one straight start→end axis per segment, not true street-line geometry**. That limits side-of-street and corner detection (S3). Port Phillip has no segment geometry in any repository. |
| D11 Location pulse (C2) | The **preview model**. The requester sees the **live** position for 5 min after approval. Standby reminders every 5 min, 3 times, then a 60 s grace, then automatic decline. One approved token per requester and target; it can't be passed on; every request and every read is audit-logged; coordinates never travel on the socket. |
| D12 Pulse requesters (C7) | **Console supervisors, console dispatch and officer handsets** may request a pulse. **Approval by the target officer is always needed.** |
| D13 Sign-in (C3) | The **rebuild model**: email or badge number plus password. **No PIN.** Passwords are stored hashed. |
| D14 Duty (C4) | S1 adds **duty sign-on and sign-off**, shaped on the rebuild's `duty_sessions`. **Signing off ends sharing.** |
| D15 Safety routes (C5) | Add **`/api/safety/*` aliases now** and keep the existing `/api/code1`, `/api/hot-hits` and `/api/alerts/*` working. Move handsets to the new names in a later web-only release. Retire the old names only once the logs show no calls for a period the owner sets later (Q15). Code 1, the hot-list routes and the watchdog are tested on **both names** until then. Field-facing routes are never renamed. |
| D16 Realtime (C6, Q4) | A **websocket that sends only "this feed changed" signals** (`ready` / `changed{feed}` / `resync`), as in rebuild `services/api/realtime.mjs`. Clients re-read over authenticated REST. **No coordinates, people or records on the socket.** |
| D17 Geometry contract (Q1) | The polygon file format is not known yet. Define a **GeoJSON contract** modelled on the rebuild's GIS import (`domains/gis-operations/service-areas.mjs`): WGS84 only; closed, non-degenerate, non-self-intersecting rings; an explicit attribute allowlist; outcomes resolved / boundary / overlap / outside / invalid / stale. The owner's files are mapped onto it when they arrive. |
| D18 Roles (Q6) | Mapped onto the rebuild: **OFFICER**; **SUPERVISOR** with tier **TEAM_SUPERVISOR** or **COMPLIANCE_LEAD**; **DISPATCHER**. **Compliance leads** create and disable accounts. |
| D19 Tenancy (Q9) | **Many councils, each its own separate tenant**, each with its own branches. A branch has several teams and officers, as in the rebuild (`docs/architecture/CivicMAPS_Architecture_Configuration_and_Tenancy_Model_v0.1.0.md` §3.1; migration 004 operating-context bindings and grants; `council_badges`). |
| D20 Isolation (Q9) | **Each council branch context gets its own PostgreSQL schema**, as the hosted build does (rebuild `apps/platewatch/HOST-INTEGRATION.md`, `apps/platewatch/server/host.ts`: schema `platewatch_<context id>`, the same PlateWatch migrations, its own council code and time zone per context). Identity sits in a shared control schema (§2.1). |
| D21 Field device (Q10) | The testing handset runs **PlateWatch 1.6.0**, with web-only live updates. |
| D22 S0 scope (Q11) | **Option (a): docs and an offline script.** S0 is `docs/LIVE-LOCATION.md`, the GeoJSON contract and an offline import script (modelled on `scripts/build-road-axes.mjs`) that validates the files and writes a conflict report. **No migration, no deploy, no UI, no handset change.** The conflict checks are pure TypeScript in `src/lib` with unit tests, so the later console review page reuses them unchanged. The server tables and the console review page move to S1 (with its migration and deploy) unless the owner says otherwise when the S1 plan is shared. The CoPP polygon files are expected in 1–2 working days. Until then, test with synthetic fixtures and the CoM axes, and don't wait for the files to open the S0 PR. When they arrive, report their format, attributes, zone and RPA identifiers and CRS against the contract **before** mapping them, and ask if anything doesn't fit. |
| D23 Badge sign-in (Q12) | **Keep the rebuild rule:** sign-in with a badge number works only if the officer signed in with their email in the last 24 h; otherwise email is required. |
| D24 On-shift state (Q13) | **Duty status replaces the roster** for soft Code 1 recipients and for D6 "on-shift handsets": only signed-on officers count. The `shifts` roster stays as the planning record. |
| D25 Transition for 1.6.0 handsets (Q13) | **Keep accepting `X-Officer-Number`** on today's routes, with no signed-in session, until a web release ships sign-in. **Log each use**, and retire it once the logs show none for a period the owner sets, as for D15. |
| D26 Live data move (Q14) | **Move the live data into `platewatch_<id>`**, leaving `public` empty and locked, so a connection that doesn't set its schema fails instead of reading a council's data. Conditions: (1) a database snapshot just before the move; (2) a rehearsal first on a restored copy of the live data, with row counts and checksums compared before and after and the server tests run against it; (3) the move uses `ALTER … SET SCHEMA` (no row copy) for tables, sequences and functions in one transaction, in a quiet window (handsets queue offline during the brief outage); (4) afterwards `public` stays empty, with the right to create in it revoked; (5) rollback is the reverse `SET SCHEMA` in one transaction, with the snapshot as the last resort; (6) **no deploy without the owner's explicit approval.** |
| D27 Safety aliases in the rebuild shape | Each `/api/safety/*` alias takes the **rebuild's request shape**, translated onto the existing handlers. The old routes (`/api/hot-hits`, `/api/alerts/soft-code1`, `/api/code1…`, `/api/alerts/live`, `/api/alerts/:id/receipt`, the console alert actions) stay exactly as they are; 1.6.0 handsets keep using them. **Alarm received** stays a PlateWatch-only route, documented as a PlateWatch extension for the CivicMAPS host: it is how the console sees which handsets silenced a branch Code 1. **Console alert actions:** the alias takes the rebuild's `{ action, version, … }` with optimistic version checks; the console keeps its current routes until it is moved over. **Before any handset moves to the new names** (a later web-only release, not S1): (1) a soft Code 1 is never lost: the client sends the hit (`POST /api/safety/hot-list-hits`) and retries until accepted, before the soft Code 1; a soft Code 1 refused because the hit is unknown is resent after the hit, never dropped; the server watchdog stays as the backstop; (2) clock skew: the "deadline not yet passed" refusal (409, 5 s tolerance) leads to a retry at the deadline, not a failure, tested with a handset clock 30 s fast; (3) hit IDs: check whether handset-generated hit IDs are UUIDs, as the rebuild requires; if not, say how the alias maps them and **ask the owner before changing the ID format**; (4) Code 1 and the soft Code 1 path pass on both route names, including hit-not-yet-synced and clock-skew cases. |
| D28 Unnamed segment lines | **Accepted, flagged.** A segment line with no street name is accepted with the name stored **empty, never invented**, and listed as a notice (not an error) in the import report, with its source ID and from/to labels if the source has them. The same rule applies to Port Phillip laneways. The UI may build a label at display time (e.g. "Lane off <from street>", or "Unnamed lane" with no from street), but it is **never saved** as the name or written into evidence, infringement or list location text. S3 position filtering uses these segments like any other, and "You are here" shows the lane; any location text for a record (scan, evidence, infringement) needs the officer's confirmation or a named list, never an automatic unnamed-lane label. Later naming source: rebuild `geo-data/com_assets_by_area.json` names many CBD lanes (with the street each comes off); it is an optional source under D10: where names disagree, flag, don't pick. |
| D29 S1 delivery | S1 ships as **three PRs and three deploys**, each after the owner's approval: **S1a** tenancy (control schema, one app per context, the data move), **S1b** identity and duty (accounts, sign-in, duty, console pages), **S1c** safety aliases. The geometry review tables and console page move to a small **S1d** after the CoPP files arrive and have been checked against the contract (replaces that part of D22). |
| D30 First context | The live field data becomes the **`com` / `parking`** context (City of Melbourne, as the server's council code and every statement signed so far). CoPP becomes a further context when its data is used in the field. |
| D31 Console sign-in | Console staff **sign in with accounts** in S1b, rebuild-shaped so CivicMAPS identity can replace it. Today's console token plus roster pick (`X-Staff-Id`) **keeps working, logged, with a sunset** like D25. |
| D32 Handset session length | A handset session lasts **until duty sign-off, 14 hours at most**. An expired or missing session **never blocks a Code 1**: the D25-style device path stays for Code 1. |
| D33 First accounts and resets | A **one-off server command**, run by DTS (ECS task), creates the first compliance lead. Compliance leads reset an officer's password with a **temporary password that must be changed at the next sign-in**. Every step audited. (Standalone build only: hosted, accounts belong to CivicMAPS identity.) |
| D34 Standalone and hosted | The same server runs **standalone** (PlateWatch accounts, sign-in, duty, safety routes) or **hosted** in the rebuild (`apps/platewatch/server/host.ts`: CivicMAPS supplies the principal, context, schema, duty and safety service; PlateWatch's stand-in is off). Identity, sessions and context sit behind one interface with both implementations. The exports the host uses (`createApp`, `migrate`, `txChanges`, `applyVerifiedIssue`, `send`) keep their signatures, and **a test runs the app the way `host.ts` does**, so no slice can break the embedding. New migrations avoid the host's own table names (`managed_lists`, `managed_issue_keys`, `hosted_objects`). |
| D35 Duty transition | Soft Code 1 recipients and "on shift": **a staff member with an account counts only when signed on duty; one without an account still counts from today's shifts roster** (the console roster pick), until the legacy sunset (Q15). Mirrors D25: legacy users keep today's behaviour. |
| D36 Legacy-use log | Each legacy use (D25 `X-Officer-Number` from a 1.6.0 handset; D31 console roster pick) is **counted, not logged per request**: one row per device key (or staff ID), route and officer number, with first seen, last seen and a use count; a new row when the officer number changes. |
| D37 Officer in the safety aliases | In `/api/safety/*` responses, `officer.id` is the **PlateWatch account ID** linked to the alert's officer number (null for roster-only staff), as the rebuild's client matches it against the signed-in user; `officerNumber` is added as a PlateWatch extension field (owner, 13/12/2026). |
| D38 Alert IDs | **From S1c, every alert the server creates gets a random UUID**, as in the rebuild; the derived `sc1-<hit>` / `c1-sc1-<hit>` IDs stop. Duplicate alarms are prevented by the database: **migration 020** (approved by the owner the same day, replacing `alerts_hit_kind`) allows one soft Code 1 per hit and one *open* Code 1 per hit. An escalated Code 1 carries its hit, so the officer's CODE 1 and dispatch's escalation converge on one Code 1 in either order, and a CODE 1 pressed after the hit's Code 1 closed is a new alarm. Alerts created before the deploy keep their IDs (their events, trail, receipts and audit rows point at them); they stay readable in the feeds and actionable on the console's current routes. The `/api/safety/*` routes accept UUIDs only. 1.6.0 handsets already use the ID the server returns (owner, 13/12/2026). |
| D39 Officer CODE 1 supersedes the soft Code 1 | When the officer answers CODE 1 to a hit with an open soft Code 1, **the soft Code 1 closes as escalated, pointing at the Code 1**, on both the old and the new routes (the rebuild's rule): one alarm per incident, and dispatch cannot escalate it into a second Code 1 (owner, 13/12/2026). |
| D40 Repeat duress | `POST /api/safety/code1` keeps **one open Code 1 per officer**: a repeat press while one is open returns it (200, logged as a repeat); a new Code 1 is raised only after it closes. The old `/api/code1` is unchanged (owner, 13/12/2026). |
| D41 Own alerts and console visibility (BE-19) | Adopt the rebuild's two rules on both route names. (1) The officer an alert is about never acknowledges, resolves, escalates or clears it from the console, even with a console role (a supervisor on patrol); they may only cancel their own Code 1 as raised in error, with a reason. (2) Dispatch sees every alert; a supervisor or compliance lead sees every Code 1, alerts about themselves and the soft Code 1s addressed to them, open and recently closed (owner, 13/12/2026). |
| D42 Zone boundaries (Q7, OQ4-1) | Zone outlines are solid. Shared or split boundaries are listed in the zone info panel's boundary table, not drawn as dashed lines (owner, 14/12/2026). |
| D43 Zone fill (Q7, OQ4-2) | Follow the preview's officer maps (`PatrolMapView`, mobile `PatrolMap`), not the console's values or the design tokens: own assigned zone outline only (no fill, 5 px stroke, opacity 1); selected zone 0.18 fill, 4 px, 0.95; zone the officer is in 0.10 fill, 3 px, 0.95; other zones 0.06 fill, 2 px, 0.9. The gap from the tokens (0.12 / 0.25) is a note for the rebuild's design system (owner, 14/12/2026). |
| D44 Heading (Q7, OQ4-3, OQ4-5) | The officer's own marker has the heading wedge and an accuracy circle capped at 60 m (4f.2), **and** the map shows the preview's compass dial (a needle turned to the heading, with N/NE/… beneath) while a heading is known. No service-request markers; the rebuild's `Compass.tsx` stub is not ported (owner, 14/12/2026). |
| D45 Red is Code 1 only (Q7, OQ4-4) | Solid red on the map means Code 1 only. A lapsed timing pin is drawn with a red outline and a white centre, not solid red (owner, 14/12/2026). |
| D46 S2 before the zone files | Build S2 now with zones dark: the zone layer and panel are built and tested against the S0 contract with sample data, and show no zones until the council's zone file is loaded (with S1d). The map ships with segment lines, the officer's position and compass, timing pins and the offline fallback (owner, 14/12/2026). |
| D47 Foreground sharing (Q5, 15 Dec 2026) | Ordinary sharing requires active duty, explicit consent and the visible patrol map. Stop on hide, lock, map exit, context change or duty end. Never auto-resume. Code 1 is independent. |
| D48 Development routes (15 Dec 2026) | Adopt the proposed duty and location pulse names in LIVE-LOCATION.md and `/api/duty/peer-share` for named sharing. Keep live sharing disabled during development. |
| D49 One pin per segment (15 Dec 2026) | Digital chalking shows **one pin per segment (list)**, not one per scan: the pin sits in the middle of the mapped segment line (else at the first located scan) and takes the most pressing state of its open timings (lapsed, then urgent, then running; D45 colours). Tapping it shows the segment's first and last scan time; tapping that popup opens the list. Individual vehicles stay in the list and in Scan history, which is its own feature (owner, 15/12/2026). |
| D50 Route planner (15 Dec 2026) | Timing returns get a **Walking / Vehicle** switch. **Walking** follows street gradient (Tobler's hiking function), so climbs cost time. **Vehicle** follows one-way rules and adds time to park at each stop. The order gets the officer to each kerb as soon after its allowance ends as possible, then finishes the round quickly (greedy start, then or-opt and 2-opt improvement). Routes are worked out on the handset over a static per-council street network built from OpenStreetMap (`npm run geo:route-graph`). Without it, the plan falls back to straight lines, total marked ≈. The panel shows only the mode switch, stop names and check times (owner, 15/12/2026). |
| D51 Handset sign-in (19 Dec 2026) | **Replaces D13's "No PIN".** Each handset is assigned to one officer, tied to their government email and officer number. **Email + password** at least once a shift: Code 2 sign-off ends the session, otherwise it ends after 14 h (D32). Within a session, **idle under 15 min: device unlock** (fingerprint, face or the phone's screen lock); **15 min or more: officer number + a 6-digit PIN**. The officer sets the PIN at their first email sign-in on the handset; the server holds it hashed; 5 wrong tries force email + password; a compliance lead can reset it. **Another officer's sign-in on an assigned handset is refused and audited**; a compliance lead reassigns the handset in the console. |
| D52 Code 2 sign-on (19 Dec 2026) | Sign-in identifies the officer; **Code 2 is still a separate, manual sign-on**, required for safety compliance and to be available for, or assigned, service requests (Code 21). After sign-in the handset offers one-tap **Code 2 — Available** (optional note). **Code 26** (on duty, unavailable) and **Sign off** are in Settings › Duty, with a duty chip in the top bar. The console's manual "On shift" tick goes; Roster and Duty show the live status. **Dispatch and supervisors can log Code 2, Code 26 or sign-off by radio**, with a note, audited. Duty status decides soft Code 1 recipients (D24). |

### 2.1 Tenancy model (S1 onward)

- **Control schema (shared):**
  - councils, keeping the tenant ID and the council ID separate even though they are one-to-one today;
  - branches, each belonging to one council (the same name in two councils is two branches);
  - teams: labels for supervision, scheduling and dispatch only, owning no data and granting no access;
  - officer accounts, each owned by one council;
  - badge or officer numbers, unique per council, not across the server;
  - context grants, with start and end dates and revocation;
  - sign-in sessions and the shared audit log.
- **Per-context schema `platewatch_<context id>`:** all existing PlateWatch tables, with unchanged migrations. The council code, time zone and database are configured on the server for each context.
- **Selecting a schema:** only from the signed-in officer's granted context, like the rebuild's `X-CivicMAPS-Context`. Nothing a handset sends in a body or header may choose a schema it isn't granted.
- **Infringement-number checks:** `server/verify.ts` checks each statement's council against the context's council, not against one `PLATEWATCH_COUNCIL` for the whole server. Statements already signed must stay valid (tested).
- **Safety:** Code 1, soft Code 1, the pulse gate, peer share and live positions are scoped by their schema. **Required S1 test:** a Code 1 in one context never reaches handsets or consoles in another, including two councils that both have a branch called `parking`.
- **Moving the live deployment:** the field server keeps everything in `public` today. It moves into `platewatch_<id>` under the conditions of D26; S1 includes the written plan, rehearsal and rollback. **No deploy without the owner's explicit approval.**

## 3. Sources (read-only, never modify them)

- Preview `CivicMAPS/CivicMaps-preview` @ `e53ec8c`, under `civicmaps/`:
  - **Web** `enforcementmaps-web/src/`:
    - `features/patrol/`: `PatrolMapView.tsx` (2,010 lines), `ZoneInfoPanel`, `useLocationBroadcast`, `useGeolocation`, `zone-detection`;
    - `features/location-requests/`: pulse;
    - `features/markup/`: timer alerts and markers;
    - `lib/ws.ts`, `components/IncomingPulseOverlay`, `components/TimerAlertsOverlay`.
  - **Mobile** `src/features/patrol/`:
    - `screens/PatrolScreen.tsx`;
    - components `PatrolMap`, `DuressTrigger`, `Code1EmergencyModal`, `PeerShareDirectory`, `ShareStopwatch`, `ShareLocationToggle`, `LocationPulseHandler`, `IncomingRequestBanner`, `Code21RouteBar`, `ZoneInfoModal`, `PinDetailSheet`, `EnforcementFab`;
    - hooks `useLocationTracking`, `useLocationBroadcast`, `usePeerPositions`, `usePeerShare`, `useCode1`, `useCode21Route`, `useHeading`, `useAssignedZone`, pulse hooks;
    - `domain/street-position.ts`, `domain/zone-detection.ts`;
    - `state/LocationVisibilityProvider`.
  - **Server** `server/src/modules/`:
    - `officer-status` (`live-positions.ts`, `officer.routes.ts`, including the privacy gate);
    - `location-pulse`;
    - `peer-share`;
    - Code 1 / duress broadcasts.
    - `docs/permissions/permission_heirachy.md`.
  - **Known gap:** the preview mobile `enforcementmaps/tabs/` tree is coded but cannot be reached in the live app (`HANDOFF.md`). Treat `PatrolScreen` as the live mobile behaviour.
- Rebuild `TechCorp25/CivicMaps-rebuild` @ `baa741b`:
  - `_ds/wireframes/annotations/WF-S4 - Live Map - Annotations.md`: screens 4a–4f, the map spec, with open questions OQ4-1 to OQ4-5;
  - WF-S2, WF-S3 and WF-S7 (Code 21);
  - `_ds/ui_kits/enforcementmaps`;
  - `domains/identity-access`, `officer-management`, `emergency-response`, `gis-operations`;
  - `geo-data/` and `apps/platewatch/HOST-INTEGRATION.md`.
- PlateWatch today:
  - `server/safety.ts` and migration `002_safety.sql`: there are already `staff` (role, `officer_number`, `branch`), `shifts`, branch-wide Code 1, soft Code 1 and the console banner. **Extend these; don't duplicate them.**
  - `server/auth.ts`: device tokens.
  - `src/lib/googleMaps.ts`, `src/ui/offlineMaps.ts`, `src/ui/scanLocationMap.ts`.
  - `src/lib/geo.ts`: fix ranking, C1/C1b.
  - `docs/EMAPS-INTEGRATION-ASSESSMENT.md`.

## 4. Privacy rules to carry over (from the preview server; check them against the rebuild)

1. **The position is always stored, but visibility is gated.** Peers see an officer's live position only if:
   - (a) the viewer is that officer;
   - (b) the officer has **"Share live location"** on, which is the always-visible / duress safety toggle (off by default, remembered per user); or
   - (c) the viewer holds an **unexpired, approved location-pulse token** for that officer.
2. **Location pulse.**
   - A colleague or dispatcher requests the officer's location, and the officer accepts or declines.
   - An approval gives the requester alone a token for 5 minutes (`LOCATION_EXPIRY_MINUTES = 5`). Tokens are **non-transferable**, and only one approved token per requester and target pair is active at a time.
   - If the officer doesn't answer, a standby reminder repeats every 5 minutes, followed by a 60-second final grace window, then the request is declined automatically.
   - Coordinates are **never** carried in websocket payloads: clients fetch them over authenticated HTTP.
   - Every read of a marker is audit-logged with the caller's ID.
3. **Peer share.**
   - The officer picks recipients from the **same branch** (`/branch-officers`) and runs a share with a stopwatch.
   - Recipients see it under incoming shares.
   - The officer can stop the share at any time.
4. **Live positions expire.**
   - They expire after `POSITION_TTL_MS`: 5 minutes by default, set by `LIVE_POSITION_TTL_SECONDS`.
   - The handset re-sends every 20 s while sharing, and sends a clear when sharing is turned off, the screen closes, or the user signs out, so markers disappear at once.
5. **Duress / Code 1 makes the officer visible to the branch for the life of the incident.**
   - Duress pins always carry `Officer #number`.
6. Sign-off or the end of a shift ends sharing.

If the rebuild's documents differ from the preview on any of these, **stop and ask the owner**: don't choose.

## 5. Delivery slices (one PR per slice, CI green, owner approval before each merge)

**S0. Groundwork and contracts (no UI)**
- Map every preview endpoint and websocket channel to a PlateWatch server route, using the rebuild's naming (`domains/*`).
- Write `docs/LIVE-LOCATION.md` with the contracts and the privacy rules above.
- Decide polling vs websocket (§7 Q4).
- Add a geometry import path for the owner's polygon files (format: §7 Q1) and the rebuild's geo-data segment lines.

**S1. Stand-in identity (D5)**
- Officer accounts with sign-in on the handset, branch and role.
- Link them to the existing `staff` and `shifts` tables and the device approval.
- Console pages to create and disable accounts.
- Keep the device token as the transport credential where that is simpler, but every location and safety call must name the signed-in officer.
- Migration plus server tests.

**S2. Map interface (D2, D4, WF-S4)**
- A Map tab or screen in the lit-html app, using the Google Maps JS API through `src/lib/googleMaps.ts`.
  - Apply the operational map style and map ID from `PatrolMapView`.
- Layers:
  - Zone polygons with the 4a states. Zone colour comes from the zone data.
  - Zone info panel (4b).
  - The officer's own marker with a heading wedge and an accuracy circle capped at 60 m (4f.2).
  - Segment lines from geo-data, coloured by the restriction's live status.
  - Mark-up / timing pins, three-state from mobile 4f.4: teal, amber when urgent, red when lapsed.
  - Timer alerts overlay.
  - Bottom controls: map type, recentre/follow, layers.
- **Offline fallback:** with no network or no Google tiles, draw from the offline street map packs and segment lines. Reuse `offlineMaps.ts`.
- Port the logic as pure TypeScript into `src/lib/` (no React) with unit tests. Write the UI in lit-html.
  - Do not add React or Expo to PlateWatch. Only the `@vis.gl/react-google-maps` behaviour carries over.

**S3. Position-based list filtering (D7)**
- Use `src/lib/geo.ts` for the fix and `street-position.ts` / `zone-detection.ts` (ported) to find the segment the officer stands on, with side of street where the geometry allows.
- Show that segment, plus neighbours within the set radius (value: §7 Q2), on Home and the map. Pin it with a "You are here" chip. Scan defaults to that segment.
- The officer can clear the filter or pick another segment.
- Show no filter when GPS accuracy is worse than the configured limit; the existing Settings → Scanning "warn when worse than" setting may apply (§7 Q3).
- Unit tests cover kerb sides, corners, segment ends and poor accuracy.

**S4. Live location (§4)**
- Handset:
  - The "Share live location" toggle, with throttled broadcasts every 20 s and a clear on stop.
  - Peer positions on the map.
  - The peer share directory (same branch) with a stopwatch and incoming shares.
  - Location pulse: request, incoming request banner, accept/decline, standby reminders, auto-decline, and a token pin with a countdown (4d.4).
- Server:
  - In-memory live positions with a TTL, plus the database tables pulse and share need.
  - The privacy gate, enforced **on the server**, and audit logging.
- D47 excludes background sharing. No foreground service is required for this scope.

**S5. Safety on the map (D6)**
- A manual **DURESS** button with the Code 1 emergency modal; while active it shows "CODE 1 ACTIVE — TAP TO CLEAR" (4f.7).
- Code 1 beacon markers: animated on the web layout, a static ring on mobile, per 4d.1 and 4f.5. Other officers' incidents are shown.
- Code 2 status and Code 21 route bar with route polyline (4f.3, 4f.6).
- Feed all of this into the existing `server/safety.ts` Code 1 life cycle, so the hot-list Code 1 and the manual duress share one feed.
- The console banner gains the duress source and a map pin.

**S6. Field build and documentation**
- Update `docs/BACKEND.md`, `README.md` and `docs/EMAPS-INTEGRATION-ASSESSMENT.md`, and add a rebuild-integration note mapping each piece to its rebuild domain.
- Battery and GPS measurement on the device, following the WS2 protocol.
- Release through the normal v* tag flow, after owner approval.

## 6. Engineering rules for this workstream

- Develop on `workstream/live-location-map`, cutting a branch per slice from it, or as the owner directs. Use draft PRs into `main`. **No merge, deploy, tag or release without the owner's explicit approval** in the session.
- Before each PR, run:
  - `npx tsc --noEmit -p .`
  - `npx vitest run` (start the local PostgreSQL for the server tests)
  - `npm run build`
  - `CHROME_PATH=/opt/pw-browsers/chromium npm run smoke`
  - `cd deploy/aws && npm test` when the infrastructure changes
- A server change that adds a migration needs a deploy, so ask first.
- Reuse what exists (`safety.ts`, `staff`, `shifts`, `geo.ts`, `googleMaps.ts`, `offlineMaps.ts`); don't make parallel copies.
- Never put secrets in the repository or the chat. The Google Maps key is the existing `VITE_GOOGLE_MAPS_API_KEY` repository variable.
- When the preview, the rebuild and PlateWatch disagree, or a detail isn't covered here, **ask the owner. Don't guess.**

## 7. Questions to ask the owner before the slice that needs them

| # | Before | Question |
|---|---|---|
| Q1 | S0 | What format and fields will the CoPP patrol zone and RPA polygon files have (GeoJSON? attributes for zone number and name, RPA code), and when will they arrive? **Answered: D17.** |
| Q2 | S3 | How far should the neighbour radius reach (metres or number of adjacent segments)? Should it change between walking and vehicle patrol? |
| Q3 | S3 | Above what GPS accuracy should the filter turn off, and should it follow the existing Scanning "warn when worse than" setting? |
| Q4 | S0 | Websocket push, as in the preview, or HTTP polling (preview intervals: 8 s pulse, 30 s peers)? The current AWS ALB supports both. **Answered: D16.** |
| Q5 | S4 | **Answered in D47.** On duty and foreground only. Stop when leaving Map. |
| Q6 | S1 | Which roles and branches should the stand-in accounts start with? Should the existing `staff` roles (`officer`, `team_supervisor`, `dispatch`, `compliance_lead`) be kept? Who can create accounts in the console? **Answered: D18.** |
| Q7 | S2 | WF-S4 has open questions OQ4-1 to OQ4-5: dashed boundaries, opacity tokens, heading arrow on the web, SR colours, the Compass stub. Follow the code or the design profile? **Answered: D42–D45.** |
| Q8 | S5 | Code 21 route bar: where do Code 21 jobs come from in PlateWatch, given dispatch is out of scope? Should it only show if a job exists? |
| Q9 | S0 | The server's council code defaults to `com`. Confirm the council code and naming for City of Port Phillip data in this phase. **Answered: D19, D20.** |
| Q10 | S0 | Is the field device on 1.5.5 or 1.6.0? **Answered: D21.** |
| Q11 | S0 | C1 asks for conflicts "flagged for review". Is S0 (a) `docs/LIVE-LOCATION.md` plus an offline import script that writes a conflict report, with the console review page and its tables in a later slice, or (b) also the server tables, a migration and a console review page (needs a deploy approval)? **Answered: D22.** |
| Q12 | S1 | Does the rebuild rule that badge sign-in needs an email sign-in within the last 24 h apply? **Answered: D23.** |
| Q13 | S1 | Does the duty sign-on state replace the roster `shifts` table for routing soft Code 1 recipients and for D6 "on-shift handsets", or do both run side by side? During the transition, should handsets that still send `X-Officer-Number` with no signed-in session keep working until a web release ships sign-in (with a sunset like D15's)? **Answered: D24, D25.** |
| Q14 | S1 | Live data move: map `public` as the first context in place, or move it into `platewatch_<id>` with a backup and rollback? **Answered: D26.** |
| Q15 | Later | The D15 retirement period: how many days with no calls before the old safety route names are retired? |
