# WS4: Officer live location and map interface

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
- Native: decide background behaviour before building it (§7 Q5).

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
| Q1 | S0 | What format and fields will the CoPP patrol zone and RPA polygon files have (GeoJSON? attributes for zone number and name, RPA code), and when will they arrive? |
| Q2 | S3 | How far should the neighbour radius reach (metres or number of adjacent segments)? Should it change between walking and vehicle patrol? |
| Q3 | S3 | Above what GPS accuracy should the filter turn off, and should it follow the existing Scanning "warn when worse than" setting? |
| Q4 | S0 | Websocket push, as in the preview, or HTTP polling (preview intervals: 8 s pulse, 30 s peers)? The current AWS ALB supports both. |
| Q5 | S4 | Should sharing continue while the app is in the background or the screen is locked (a native foreground service, with Android's persistent notification)? Should it run only while on shift? |
| Q6 | S1 | Which roles and branches should the stand-in accounts start with? Should the existing `staff` roles (`officer`, `team_supervisor`, `dispatch`, `compliance_lead`) be kept? Who can create accounts in the console? |
| Q7 | S2 | WF-S4 has open questions OQ4-1 to OQ4-5: dashed boundaries, opacity tokens, heading arrow on the web, SR colours, the Compass stub. Follow the code or the design profile? |
| Q8 | S5 | Code 21 route bar: where do Code 21 jobs come from in PlateWatch, given dispatch is out of scope? Should it only show if a job exists? |
| Q9 | S0 | The server's council code defaults to `com`. Confirm the council code and naming for City of Port Phillip data in this phase. |
