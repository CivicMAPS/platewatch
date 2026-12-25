# Live location and map: contracts (WS4)

The contracts for WS4, officer live location and the map interface. The decisions behind this
document are in [`plans/WS4-live-location-map.md`](plans/WS4-live-location-map.md) (D1–D28). Where
the two differ, the workplan wins. Written in slice S0, which adds no UI, no handset change, no
migration and no deploy (D22). Routes marked **planned** don't exist yet; each is built in the
slice named.

**Phases 06–07 in progress.** The standalone duty API now offers a provisional
`GET /api/duty/peers` directory. See [backend access rules](BACKEND.md#4b-accounts-sessions-and-duty-ws4-s1b).
The handset sends no coordinates to this feature. The compass uses local sensor data only.

**Internal service in draft [#75](https://github.com/CivicMAPS/platewatch/pull/75).** The standalone
identity layer supplies one `DutyLocations` instance per context. The peer directory returns only staff
IDs, names and officer numbers. Internal operations resolve the caller's session, device binding,
active grants, branch and duty. Named sharing and location publishing are limited to officers.
Supervisors and dispatch can request a pulse. Each request, answer and position read writes a
control audit record without coordinates or request tokens, then checks both participants again.
The request list contains only the caller's incoming and outgoing requests. Sign-out clears the
account's in-process state. Expired points and pulse grants are pruned on access and every ten seconds.

These operations have no public transport. The existing directory is the only peer route.
D47 and D48 settle foreground behaviour and route names for development. Before activation, complete authenticated handset and console flows,
durable grant and request storage, cross-instance revocation and session expiry, reminder delivery,
change-only notifications, multi-device testing and field acceptance. Do not expose the in-memory
service directly from a route. The caller must pass the existing device or staff authentication first.

Sources (read-only): the preview `CivicMAPS/CivicMaps-preview` @ `e53ec8c` (`civicmaps/`) and the
rebuild `TechCorp25/CivicMaps-rebuild` @ `baa741b`. PlateWatch follows the rebuild's names where they
exist (D2) and keeps every route the field handsets already call (D15).

## 1. Route map

| Feature | Preview | Rebuild | PlateWatch | Slice |
|---|---|---|---|---|
| Sign-in (D13) | `/api/auth/*` | `POST /api/auth/login`, `/logout`, `GET /api/auth/session`, `/contexts` | Same names, **planned**. Email or badge number plus password, hashed; no PIN. Badge sign-in works only after an email sign-in in the last 24 h (D23). The device token stays as the transport credential; every location and safety call also carries the officer's session, and the server takes the officer from the session, not from `X-Officer-Number`. Until a web release ships sign-in, 1.6.0 handsets that send only `X-Officer-Number` keep working; each use is logged and the header is retired with a sunset (D25). | S1 |
| Operating context (D19, D20) | none | `X-CivicMAPS-Context: <binding>`, `/api/auth/contexts` | Same header and route, **planned**. Selects the per-context schema, only among the officer's grants (§4). | S1 |
| Duty (D14) | `POST /api/officer/me/status/off-duty` | `GET /api/duty/me`, `POST /api/duty/me/sign-on`, `/sign-off`; supervisor `POST /api/duty/officers/:officerId/sign-on`, `/sign-off` | Same names, **planned**. Signing off ends sharing and any pulse token. Duty status, not the roster, decides soft Code 1 recipients and on-shift handsets (D24). | S1 |
| Accounts (D18) | admin pages | identity and officer management | Console pages for compliance leads, **planned**, extending `staff` (no second roster). | S1 |
| Own live position | `POST`/`DELETE /api/officer/me/location` | none | **Development contract:** `POST`/`DELETE /api/duty/me/location`. | S4 |
| Share toggle | `GET`/`PUT /api/officer/me/share-location` | none | **Development contract:** `GET`/`PUT /api/duty/me/share-location`. | S4 |
| Peers on the map | `GET /api/officer/patrols/active` | none | **Development contract:** `GET /api/duty/live-positions` (privacy gate on the server, §3). | S4 |
| Location pulse (D11, D12) | `/api/location-pulse/*` (alias `/api/location-tokens`) | `POST /api/requests/:id/location-share-requests`, `GET /api/duty/me/location-share-requests`, `POST /api/location-share-requests/:id/consent`, `GET /api/location-share-requests/:id/point` | Rebuild names with the **preview's behaviour** (D11): a live position for 5 min, standby reminders, automatic decline. With no dispatch job to hang it on (D1), the request is made against the officer, not a service request: **development contract** `POST /api/duty/officers/:officerId/location-share-requests`. Requesters: console supervisors, console dispatch, officer handsets; the target's approval is always needed (D12). | S4 |
| Peer share | `/api/peer-share/*` (`/branch-officers`, `/start`, `/stop`, `/my-active-share`, `/incoming`) | none | **Development contract** at `/api/duty/peer-share` for named sharing. The existing picker uses `GET /api/duty/peers`. | S4 |
| Code 1, hot list, alerts | `/api/code1/*` | `/api/safety/*` | Existing routes kept; `/api/safety/*` aliases added (§2). | S1 |
| Realtime (D16) | websocket with payloads, plus polling | `GET /api/realtime` (websocket), `POST /api/realtime/ticket` | Rebuild contract (§5), **planned**. | S4 |
| Zones and segment lines (D10, D17) | `GET /api/admin/patrol-zones` | `/api/gis/datasets`, `/api/gis/imports`, `/:id/preview`, `/activate`, `/retire` | S0: the offline contract and import (§6). Server tables and the console review page: S1 (D22). | S0, S1 |

## 2. Safety routes (D15)

Field handsets on 1.6.0 call the existing routes, so they are never renamed. The `/api/safety/*`
names are added beside them; handsets move to the new names in a later web-only release; the old
names are retired only after the logs show no calls for a period the owner sets (Q15). Code 1, the
hot-list routes and the 60 s watchdog are tested on both names until then.

| Existing (kept) | Rebuild name (alias) | Same request and response? |
|---|---|---|
| `POST /api/hot-hits` | `POST /api/safety/hot-list-hits` | To verify in S1. |
| `POST /api/hot-hits/:id/response` | `POST /api/safety/hot-list-hits/:id/response` | To verify in S1. |
| `POST /api/code1` | `POST /api/safety/code1` | To verify in S1. |
| `POST /api/code1/:id/location` | `POST /api/safety/code1/:id/location` | To verify in S1. |
| `POST /api/code1/:id/cancel` | `POST /api/safety/code1/:id/cancel` | To verify in S1. |
| `GET /api/alerts/live` | `GET /api/safety/alerts` | To verify in S1. |
| `POST /api/alerts/soft-code1` | `POST /api/safety/hot-list-hits/:id/soft-code1` | **No.** PlateWatch sends the hit in the body (and creates it if the handset never reached the server); the rebuild names a hit that exists in the path, and refuses before the deadline. The alias takes the rebuild's shape (D27). |
| `POST /api/alerts/:id/receipt` | none: **PlateWatch extension** | **No equivalent.** Kept as a PlateWatch-only route for the CivicMAPS host: it is how the console sees which handsets silenced a branch Code 1 (D27). |
| `POST /api/console/alerts/:id` | `POST /api/safety/alerts/:id/actions` | **Differs.** The alias takes the rebuild's `{ action, version, … }` (`acknowledge`, `radio_ok`, `escalate`, `clear`, `cancel`) with optimistic version checks. The console keeps its current route until it is moved over (D27). |

Every alias takes the **rebuild's request shape**, translated onto the existing handler; the old
routes stay exactly as they are (D27). S1 adds the aliases; handsets don't move to them in S1.
Before a later web-only release moves handsets, it must meet D27's conditions:

- **A soft Code 1 is never lost.** The client sends the hit and retries it until accepted, before the
  soft Code 1. A soft Code 1 refused because the hit is unknown is resent after the hit, never
  dropped. The server watchdog stays as the backstop.
- **Clock skew.** The "deadline not yet passed" refusal (409, 5 s tolerance) leads to a retry at the
  deadline, not a failure. Tested with a handset clock 30 s fast.
- **Hit IDs.** The rebuild requires UUIDs. S1 checks the handset's hit IDs, and the owner is asked
  before any change to their format.
- **Tests** cover Code 1 and soft Code 1 on both route names, including a hit not yet synced and
  clock skew.

### Foreground operation (D47–D48)

`src/lib/locationSharing.ts` defines the development paths, including
`GET /api/duty/me/location-share-requests`, `POST /api/location-share-requests/:id/consent`
and `GET /api/location-share-requests/:id/point`. These names do not enable public routes.
The map owns one sharing lifecycle. A future authenticated transport must supply the active
duty cancellation signal, publish only under explicit consent, honour abort and revoke the
specific grant on stop. The lifecycle has no active transport today.

Leave Map, hide or lock the app, lose duty or context, or stop manually to end ordinary sharing.
Returning to Map requires fresh consent. Never queue fixes offline. A disconnect or killed process
can prevent delivery of a stop request, so server expiry and revocation remain mandatory.
This lifecycle must never stop or suppress Code 1.

## 3. Privacy rules

Carried over from the preview (workplan §4), with the owner's decisions. The gate runs **on the
server**; a handset or console never filters positions itself.

1. **A position is stored, but who sees it is gated.** A viewer sees an officer's live position only
   if (a) the viewer is that officer; (b) the officer has **Share live location** on (off by
   default, limited to the current visible map visit); or (c) the viewer holds an unexpired, approved pulse token for
   that officer.
2. **Location pulse (D11, D12).** Console supervisors, console dispatch and officer handsets may ask.
   The target officer must approve. Approval gives that requester alone the **live** position for 5
   minutes. Tokens can't be passed on; one approved token per requester and target at a time. With
   no answer, a standby reminder every 5 minutes, 3 times, then a 60 s grace, then an automatic
   decline.
3. **Peer share.** The officer picks recipients from the same branch and runs a share with a
   stopwatch; recipients see it under incoming shares; the officer can stop it at any time.
4. **Positions expire** after 5 minutes by default (`LIVE_POSITION_TTL_SECONDS`). The handset re-sends
   every 20 s while sharing on duty with Map visible. D47 governs stopping and revocation.
5. **Duress / Code 1 makes the officer visible to the branch for the life of the incident.** Duress
   pins always carry `Officer #number`.
6. **Signing off duty ends sharing** (D14), and with it any pulse token.
7. **Coordinates never travel on the socket** (D16): no coordinates, people or records.
8. **Every read of a position is audit-logged** with the caller's ID, as is every pulse request and
   answer.
9. **Nothing crosses a context.** Positions, pulses, shares and Code 1 are scoped by the context's
   schema (§4).

## 4. Tenancy (D19, D20)

The full model is in the workplan, §2.1. In short:

- **Control schema (shared):** councils (tenant ID and council ID kept separate), branches (each in
  one council), teams (labels only: no data, no access), officer accounts (owned by one council),
  badge numbers unique per council, context grants (start, end, revocation), sessions and the
  shared audit log.
- **One schema per council branch context:** `platewatch_<context id>`, holding every existing
  PlateWatch table with the same migrations, and its own council code, time zone and database
  settings, as the rebuild's hosted build does (`apps/platewatch/server/host.ts`).
- **The schema comes only from the signed-in officer's granted context.** Nothing a handset sends in
  a body or header can choose a schema it isn't granted.
- `server/verify.ts` checks each infringement statement against **its context's** council code;
  statements signed under today's single `PLATEWATCH_COUNCIL` stay valid.
- S1 must prove that a Code 1 in one context never reaches another, including two councils that
  both have a branch called `parking`.
- The live server keeps everything in `public` today. It **moves into `platewatch_<id>`** (D26), so
  a connection that doesn't set its schema fails instead of reading a council's data. The move
  uses `ALTER … SET SCHEMA` in one transaction (no row copy), after a snapshot and a rehearsal on
  a restored copy; afterwards `public` stays empty and locked. No deploy without the owner's
  approval.

## 5. Realtime (D16)

One websocket, as in the rebuild's `services/api/realtime.mjs`. It only says that a feed changed;
the client then re-reads that feed over authenticated REST.

| Server message | Meaning |
|---|---|
| `{ "type": "ready" }` | The socket is authenticated: re-read every feed. |
| `{ "type": "changed", "feed": "<name>", "due"?: "<ISO time>" }` | A feed changed in this council and context. |
| `{ "type": "resync" }` | Messages may have been missed: re-read every feed. |

- **Close codes:** `4001` the session ended, expired or lost its context; `1001` the server is
  stopping.
- **Authentication:** in the rebuild, the session plus a short-lived ticket (`POST
  /api/realtime/ticket`, 30 s). PlateWatch handsets authenticate with the device token and the
  officer session; how the ticket is obtained and presented is designed in S4.
- **Scope:** a message reaches only sockets in the same council **and** context, as in the rebuild.
- **Feeds:** named in S4 (for example safety alerts, live positions, location pulse, peer share,
  duty).
- **What a handset does when the socket can't connect** (poor signal, for example) is an open
  question, to ask before S4 (§7).

## 6. Geometry import contract (D10, D17, D22)

Code: `src/lib/geometryImport.ts` (pure TypeScript, unit-tested; the S1 console review page reuses
it). Offline script: `scripts/import-geometry.ts`.

### 6.1 File format

A GeoJSON FeatureCollection (RFC 7946, WGS84 longitude/latitude) with a `civicmaps` member:

```json
{
  "type": "FeatureCollection",
  "civicmaps": {
    "contract": "civicmaps.geometry_import",
    "version": 1,
    "dataset": "zones",
    "council": "copp",
    "source": { "kind": "council-gis", "name": "CoPP GIS export, patrol zones", "referenceDate": "2026-12-15", "licence": "…" }
  },
  "features": [
    {
      "type": "Feature",
      "id": "gis-zone-13",
      "geometry": { "type": "Polygon", "coordinates": [[[144.95, -37.845], [144.957, -37.845], [144.957, -37.841], [144.95, -37.845]]] },
      "properties": { "zoneId": "copp-patrol-13", "scheme": "patrol", "code": "13", "displayName": "Albert Park" }
    }
  ]
}
```

- `source.kind` is one of the three sources the owner named: `council-open-data`, `owner-polygons`,
  `council-gis`. `name` is required; `referenceDate` (YYYY-MM-DD) and `licence` are optional. No other
  keys are allowed in `civicmaps` or `source`.
- `council` must match the council the import is run for.
- A `crs` member is accepted only if it names WGS84 (CRS84 or EPSG:4326). Projected coordinates
  (for example MGA zone 55) are rejected: reproject first.

| Dataset | Geometry | Attributes (allowlist; **required** in bold) | Key two sources must agree on |
|---|---|---|---|
| `zones` | Polygon, MultiPolygon | **`zoneId`**, **`scheme`** (`patrol` or `rpa`), **`code`**, `displayName` | `zoneId`, which must be `<council>-<scheme>-<code>` (`copp-patrol-10`, `copp-rpa-25`), as in kerbside releases |
| `segment-lines` | LineString, MultiLineString | **`segmentId`**, `street` (absent or empty for an unnamed lane), `fromStreet`, `toStreet`, `side` (`both`, `north`, `south`, `east`, `west`, `centre`, `odd`, `even`), `roadSegmentId` | `segmentId` and `side` (no side = `both`) |

`segmentId` is PlateWatch's segment ID (the `segment_id` column of the timed-segments template, for
example `copp-rpa25-ashworth-street-from-bleakhouse-lane-to-philipson-street`).

**Unnamed lanes (D28).** A segment line with no street name is accepted with the name stored
**empty, never invented**, and listed as an `unnamed-segment` notice with its source IDs and from/to
labels. A screen may build a label when it draws the lane ("Lane off <from street>", or "Unnamed
lane" with no from street), but that label is never saved as the name or written into evidence,
infringement or list location text. Location text for a record in an unnamed lane needs the
officer's confirmation or a named list. A later naming source, rebuild
`geo-data/com_assets_by_area.json`, falls under D10: where names disagree, flag, don't pick.

### 6.2 Validation (after the rebuild's GIS import)

Per feature: a stable, unique string `id`; positions `[longitude, latitude]` in range (a swapped
pair or projected coordinates gets a hint); rings closed, at least four positions, with area and
not self-intersecting; holes strictly inside the outer ring and not overlapping; MultiPolygon
members neither overlapping nor touching; lines with at least two positions and some length; only
allowlisted attributes; no two features with the same key in one file. At most 10,000 features per
file.

Unlike the rebuild, which rejects the whole file at the first problem, an invalid feature is left
out and listed, and the rest are still checked, because the report is what a person reviews.

### 6.3 Conflicts: flagged, never picked (D10)

Every valid feature from every file is compared. Nothing is merged or chosen.

| Finding | Type | Meaning |
|---|---|---|
| `geometry-mismatch` | conflict | Two sources draw the same zone or segment more than the tolerance apart (default 5 m, the largest gap between the shapes, both ways). |
| `attribute-mismatch` | conflict | Two sources give the same zone a different name, or the same segment different street names or road segment IDs. |
| `zone-overlap` | conflict | Two different zones of one scheme cover the same ground (touching along an edge is fine; an RPA inside a patrol zone is fine). |
| `name-collision` | conflict | Two segment IDs have the same street, cross streets and side. |
| `zone-mismatch` | conflict | With a segment list: a line's midpoint is in a different zone from the one the list gives it, or in none. |
| `zone-boundary` | notice | A line's midpoint is within the tolerance of a zone edge (a boundary road), so its zone can't be checked. |
| `missing-geometry` | notice | A segment in the list has no line from any source. |
| `unknown-segment` | notice | A line names a segment the list doesn't have. |
| `unnamed-segment` | notice | A line has no street name (D28). |

### 6.4 Resolving a point to a zone

`resolveZone` returns the rebuild's outcomes: `resolved` (one zone), `boundary` (on an edge),
`overlap` (in more than one zone, including a point on an edge two zones share), `outside`,
`invalid` (not a WGS84 point) or `stale` (the caller expected another dataset version). Only
`resolved` names a zone: the caller never guesses.

### 6.5 Running the import

```bash
npm run geo:import -- --council copp --out out/geo-report \
  --catalogue datasets/copp-road-segments-2026-12/copp-road-segments.csv \
  owner-zones.geojson gis-zones.geojson open-data-lines.geojson
```

It writes `report.json` and `report.md` and exits 0 when clean, 1 when anything needs review. It
reads files only: no database, server or network.

- `--catalogue` adds the coverage and zone checks against a timed-segments CSV (`patrol_zone` and
  `permit_area` become `copp-patrol-<n>` and `copp-rpa-<n>`).
- `--com-axes public/geo/com-road-axes.json` (with `--council com`) reads the bundled City of
  Melbourne road reference as segment lines. **These are straight start→end axes, not street
  lines** (D10), so they suit checks and tests, not side-of-street or corner detection (S3). All
  3,974 axes are valid; 740 are unnamed lanes, listed as notices (D28).
- `--tolerance-m` changes the 5 m tolerance.

Tests: `tests/geometryImport.test.ts` (the contract and every check) and
`tests/geometryImportScript.test.ts` (the script end to end on synthetic fixtures in
`tests/fixtures/geometry/`, which are **not council data**, and on the CoM axes).

### 6.6 When the CoPP files arrive

Before mapping them onto this contract, report their format, attributes, zone and RPA identifiers
and coordinate system against it, and ask the owner about anything that doesn't fit (D22).

## 6a. The handset map (S2, D42–D45)

`#/map`, from the Map button in the Home header. The pure rules are in `src/lib/patrolMap.ts`
(unit tests in `tests/patrolMap.test.ts`); the screen is `src/ui/views/map.ts`.

| Layer | Source | How it is drawn |
|---|---|---|
| Zones | `geo/zones.json`, a file in the §6 contract (dataset `zones`) | **Dark until the council's zone file is loaded** (owner, 14/12/2026). A file that fails the contract shows no zones. Solid outlines in Operations Teal (D42); fill per D43: own assigned zone outline only (5 px), selected 0.18, the zone the officer is in 0.10, others 0.06. Tapping a zone opens its panel (name and the kerbs on the device in that zone). |
| Own position | GPS | Dot with a heading wedge, accuracy circle capped at 60 m (4f.2); the compass dial while a heading is known (D44). |
| Segment lines | The device's timed lists, placed by `kerbPositions` (bay points, the council road axes, or geocoded cross streets) | By live status: restriction in force (blue), permit zone in force (teal), not in force (grey). |
| Timing pins | One pin per segment with open timings (D49), in the middle of the mapped segment line, or at the first located scan for an unmapped list. Tap: first and last scan time; tap the popup to open the list | The segment's most pressing timing: teal running; amber inside the alarm lead time (Settings → Alarms, the segment alarm's heads-up); red outline with a white centre once an allowance has passed (D45). Solid red is Code 1 only. |

Top right: Back, Settings, then recentre and follow (owner, 25/12/2026). Bottom row: Duress, zone status
(only once zones are loaded), map type (Google only: Standard, Satellite, Hybrid), layers, and the compass
in the corner with its reading above it. The segment alarm (timer alerts) is app-wide and
shows over the map.

Offline, or when Google Maps can't load, the map draws on the offline street map (the zone packs
from Settings → Offline street maps), about 200 m around the officer, with segment lines and pins
within 400 m.

The map uses `VITE_GOOGLE_MAPS_MAP_ID` (Advanced Markers need a map ID). With a map ID, Google
ignores styles set in code, so the preview's operational style (no POIs, transit or road icons)
belongs in that map ID's cloud style.

**When the zone files arrive:** the contract has no zone colour attribute, so every zone is Operations
Teal for now; add a colour attribute to the contract if the files carry one. The zone panel's
boundary table (4b.4, D42) needs boundary data the contract does not yet hold.

## 6b. Timing returns route planner (D50)

On the map, **Plan timing returns** lists the kerbs to go back to, in order, with
a **Walking / Vehicle** switch (owner, 15/12/2026). The choice is kept on the device. The rules are
pure TypeScript with unit tests (`tests/routePlanner.test.ts`, `tests/routeGraphBuild.test.ts`):

| Piece | File | What it does |
|---|---|---|
| Stops | `src/lib/patrolRoute.ts` | One stop per list, at its earliest allowance. Payments, closed timings and those past the restriction period are left out. Each stop sits at its segment pin (D49). |
| Travel cost | `src/lib/routeCost.ts` | **Walking:** Tobler's hiking function scaled to a 4.8 km/h flat pace. Climbs are slower, a gentle descent (about 3 %) is a little faster, steep descents are slower, and grades are capped at 30 %. **Vehicle:** a planning speed per road class plus 2 min per stop to park and walk to the kerb. Walking stops take 30 s. |
| Street network | `src/lib/routeGraph.ts`, `public/geo/route-graph.json` | Nodes with heights, and edges flagged for walking, driving and one-way. Vehicles keep to one-way rules; walkers don't. Routes are worked out on the handset; nothing is sent to a server. |
| Order | `src/lib/routeOptimise.ts` | Minimises (check time − allowance end) summed over stops, plus the time to finish the round, plus a large penalty for a stop reached after its restriction ends. Arriving early means waiting. A greedy start is improved with or-opt and 2-opt moves. |

Without `geo/route-graph.json` (as now), the plan uses straight lines padded by 30 %; the total is shown with ≈. The panel carries no other text: the mode switch, then each stop's name and check time (owner, 15/12/2026).
With it, the route is drawn along the streets and the times follow them.

**Building the street network:** `npm run geo:route-graph -- --streets <extract> --council copp`.
The extract is an OpenStreetMap extract of the council's streets: Overpass JSON, or an `.osm` file
from an extract service. Data © OpenStreetMap contributors (ODbL), already credited on the map.

Heights come from the open AWS Terrain Tiles (`--elevation terrarium`). The build takes the median
height within 60 m along the streets, then averages it. **That model is too coarse for city
streets:** it sees roofs and trees as well as the ground. On a St Kilda sample (15/12/2026) it gave
Fitzroy Street 14 % and Queens Road 25 %. Walking times are only as good as the heights, so a
bare-earth model is needed before the walking times can be relied on: Vicmap Elevation 1 m DTM, or
the council's own LiDAR. Until then the file should not be published with terrain heights (use
`--elevation none`: street routing without hills).

## 7. Open questions

Q12–Q14 are answered (D23–D26). Still open, from the workplan and from this document:

- **Q15** (later) The retirement periods for the old safety route names (D15) and for
  `X-Officer-Number` (D25).
- **Before a handset moves to the safety aliases:** if the handset's hit IDs are not UUIDs, how
  the alias maps them (D27).
- **New, before S4:** what a handset does when the realtime socket can't connect: re-read the feeds
  on a timer at the preview's intervals (8 s pulse, 30 s peers), or something else?
- Each before its slice: Q2 and Q3 (S3), Q5 (S4), Q8 (S5). Q7 (S2) is answered (D42–D45).
