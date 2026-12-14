# PlateWatch patrol map assessment

14 December 2026 · [Implementation workplan](plans/MAP-PARITY.md) · [WS4 decisions](plans/WS4-live-location-map.md) · [Location and API contracts](LIVE-LOCATION.md)

## Finding

An officer can open Map, follow their position and see some work nearby. They cannot tell from the map which kerb they are on, inspect a timing, start the corresponding scan, or see who needs assistance. Returning Home loses the map context. The most useful first change is a persistent patrol layout with street context and **tap → inspect → open list or scan → return**. That can be demonstrated with local lists before Port Phillip polygons or live sharing arrive.

Three different problems can look like an empty map.

- **Data unavailable.** The release has no bundled zone file. A timed list needs at least two usable points to draw a line. A timing needs a first scan with a location. A valid device with lists can therefore have no overlays at all.
- **Data present but inaccessible.** The view computes line status and pin state but exposes neither a selectable line nor a timing detail sheet. A full council dataset alone cannot fix this.
- **Workflow absent.** Other officers, live requests, safety beacons and route planning need state beyond the local map. Existing alarms, duty and safety services cover parts of these workflows.

## Evidence and scope

Source and test inspection, not a field or pixel comparison. No live tenant, Google cloud styling, APK, GPS trace or real alert was exercised. The layout below describes declared styles. Runtime reachability, visual contrast and gesture behaviour need the checks in the workplan.

| Baseline | Evidence |
|---|---|
| [PlateWatch v1.6.2](https://github.com/CivicMAPS/platewatch/releases/tag/v1.6.2), 5e1015b | Latest published release checked 14 December. [Map view](https://github.com/CivicMAPS/platewatch/blob/5e1015b559505993d2695d7a6f59267596e470d6/src/ui/views/map.ts) and [map rules](../src/lib/patrolMap.ts). Planning branch starts from main 688452d including subsequent recovery work. The patrol view and rules are unchanged between them. |
| [CivicMaps-preview e53ec8c](https://github.com/CivicMAPS/civicmaps-preview/tree/e53ec8caa902ced7b38f688a2b249320276545b4/civicmaps) | W below means [enforcementmaps-web/src](https://github.com/CivicMAPS/civicmaps-preview/tree/e53ec8caa902ced7b38f688a2b249320276545b4/civicmaps/enforcementmaps-web/src). M means [src/features/patrol](https://github.com/CivicMAPS/civicmaps-preview/tree/e53ec8caa902ced7b38f688a2b249320276545b4/civicmaps/src/features/patrol). PlateWatch paths are repository-relative. |

WS4 D1–D8 specify the union of both officer clients, web layout and mobile interactions. Use PlateWatch timed lists for Mark-Ups. Dispatch pages, service-request markers (D44) and a new supervisor console are excluded. Code 2 status and Code 21 routing remain in scope. The older EMAPS integration assessment concerns the rebuild. It cannot establish preview parity.

The preview has multiple entry points. W features/patrol/PatrolPage.tsx mounts PatrolMapView without extra props. Its focus and extra control slots are reusable capabilities, not proof of a list button on that page. M screens/PatrolScreen.tsx mounts components/PatrolMap.tsx. The preview HANDOFF flags unreachable tabs, but this revision mounts EnforcementFab and contains pushes to /tabs. Count the shortcuts as design evidence. Do not assume every destination works or port the duplicate tabs tree.

## Layout and styling

Reference sources are W components/AppShell.tsx:11–112, index.css, [PatrolMapView.tsx](https://github.com/CivicMAPS/civicmaps-preview/blob/e53ec8caa902ced7b38f688a2b249320276545b4/civicmaps/enforcementmaps-web/src/features/patrol/PatrolMapView.tsx#L879-L1030) (V below), ZoneInfoPanel.tsx:185–365 and [PatrolScreen.tsx](https://github.com/CivicMAPS/civicmaps-preview/blob/e53ec8caa902ced7b38f688a2b249320276545b4/civicmaps/src/features/patrol/screens/PatrolScreen.tsx#L786-L1028) (S below). Diagram shows anchors, not measured screenshots.

```text
Preview, web with mobile actions             PlateWatch 1.6.2
┌───────────────────────────────┐           ┌───────────────────────────────┐
│ ● Zone   Assigned       Patrol│           │ ‹ Map                         │
│ Street                Dispatch│           ├───────────────────────────────┤
│ Between / side         Mark-Up│           │ [selected zone list]  compass │
│ PA / EP / distance     Profile│           │                               │
│                        compass│           │            own fix            │
│        actionable pins        │           │        lines and dots         │
│ Share / elapsed      shortcuts│           │                     [layers]  │
│ Duress    [route summary]     │           │                               │
│ Zone status    locate type [+]│           │ [zone]    locate type layers  │
└───────────────────────────────┘           └───────────────────────────────┘
```

| Area | Preview implementation | Release delta and target |
|---|---|---|
| Canvas | Full-height relative shell, clipped flex main, absolute floating controls. V:51–83, 555–598 requests dark Google roadmap, zoom 15, greedy gestures and no stock UI. Style rules suppress POI, transit, road icons, neighbourhood, parcel and building labels while restoring muted park geometry. | src/ui/views/map.ts:115–137, 303–322 uses a full dynamic viewport with conventional Back header, zoom 17, greedy gestures, historyMapId and disabled clickable POIs. No equivalent explicit dark scheme or decluttering rules here. Check the effective cloud map ID style on device. Keep history independent and evaluate the close kerb zoom. |
| Upper left | Zone bar at 12 px, right clearance 80 px, max width 28 rem. Coloured dot, 13 px uppercase mono name, Assigned badge and location issue indicator. Location card starts at 56 px or 12 px without a zone. Compact 11/10 px rows, gold icon and distance. | No persistent stack. The selected-zone list spans the top, up to 45% height, and can cover the compass. Separate current location from inspected zone. Show location failure even with no zone. |
| Upper right | 44 px round buttons 8 px apart, 12 px inset, active/focus treatment. Profile menu and sign-out. Web 56 px rotating compass at 260 px with cardinal text. Mobile uses safe insets, inbox, peer share and settings. | Only the heading dial at top right. Adapt links to Home, lists, settings and authorised features. Derive dial position from visible controls. Preserve back navigation. |
| Detail | Web 340 px top-right scroll panel with coloured heading, badges and tabs. Mobile info button and modal. | Plain segment names and close. Use a bounded side panel on wide screens and a dismissible sheet on narrow screens, restoring focus and leaving safety accessible. |
| Lower edge | V:961–1028, 1682–1783 uses a flexible status pill and square locate/type buttons, 12 px inset, 10 px gaps. Share/stopwatch above Duress at left, group anchored 88 px up. Mobile adds centre route and right quick actions. | Similar bottom geometry and 48 px controls, extra Layers switcher. Missing action groups. Reserve space for alerts, attribution and system insets. Do not paste both layouts on top of each other. |
| Visual language | W index.css imports shared tokens. Navy #0F1A32 surfaces, #2C3E6B borders, gold #D4A843 accents, rounded corners, shadows, tracked mono uppercase and tabular figures over DM Sans. Overlay wrappers pass through gestures, controls accept input. | Reuse src/styles.css and src/styles/civicmaps/colors_and_type.css, local DM Sans and JetBrains Mono, light and dark themes. Present controls already use navy, while the status pill and panel use theme surfaces. Match hierarchy and weight, test scaled text and pair colour with labels. |

## Workflow inventory

IDs link directly to the workplan. **Partial** means that an officer can complete only part of the workflow. **Absent** means absent from the patrol map unless otherwise qualified.

| ID and state | Original behaviour and source | PlateWatch evidence and impact |
|---|---|---|
| A · Partial | AppShell and S:807–910 provide immediate navigation, peer and alert surfaces. M EnforcementFab offers Settings, infringement, new Mark-Up and Code 21 count. | src/ui/views/home.ts:501 opens /map. src/main.ts and map.ts return to Home. No contextual workflow links or restoration. Keep existing review and infringement prerequisites. |
| B · Present online | V:1429–1451, 1682–1783, 1982 onward follows first fix, recentres to at least 16 and cycles roadmap, satellite, hybrid. M PatrolMap:188–254 disables rotation/pitch, draws heading and accuracy. | map.ts:175–212 follows continuously until drag, recentres and raises low zoom to 17, same cycle, heading wedge, eight-way dial and 60 m cap. Preserve these gains. Heading comes from fix, unlike M useHeading. Test stationary and unknown readings. |
| C · Absent | V:396–449, 1529–1669 and S:938–955 display street, cross streets, side, parking area and EasyPark number. In assignment omit distance. In another zone show distance to assignment. Outside show nearest and assignment when available. M PatrolMap:144–164 adds street numbers below 0.004 latitude span. | No context card, boundary distance, parking lookup or number layer. map.ts:281–300 records location errors but the online canvas does not show geoNote. A prior fix can remain on screen. Distinguish unknown, stale and outside. |
| D · Partial, data gated | V:879–932, 1914–1981 uses per-zone colour, polygon selection and assigned/current states. ZoneInfoPanel has included/excluded boundaries, compass, between streets, split sections, internal streets and lanes with counts. | src/lib/patrolMap.ts and map.ts:93–112, 151–165, 237–252 support host patrol/RPA assignment, current scheme and tapped polygon. Single teal colour. Correct D43 fill/stroke width/opacity for assigned (0/5/1), selected (.18/4/.95), current (.10/3/.95), other (.06/2/.9). No separate NO ZONE pill when unassigned outside. Missing boundary data and full directory. D42 requires solid lines. |
| E · Partial | M domain/street-position.ts and zone-detection.ts supply context. D7 extends this to automatic list selection. | Home ranks nearby lists with nearestFirst. Map draws only timed lists with pointsFor and orderAlong. Six, five and four pixel lines indicate active restriction, permit control and inactive respectively. A permit control on a timed list differs from a standalone permit_zone list. Lines are non-clickable. No shared current segment, neighbours, override or scan default. |
| F · Partial | S:101–234, 274–383 and M PatrolMap:310–345 show Mark-Up mode or stop number, time remaining, urgent and overdue states. Tap previews, same pin twice within 350 ms or callout opens detail, long press picks nearest eligible stop within 40 m. | map.ts:93–112, 165–174 reads active observations and first scan position. Minute refresh versus mobile 30 s tick. Title and dot only. No preview, countdown, detail, focus from list, stop order or collision handling. Preserve actual timingDisplay rules, configured lead, closed/window suppression and D45 white-centred red ring. Never infer an offence from a pin. |
| G · Partial | W components/TimerAlertsOverlay.tsx shows timer notices with dismiss and Mark-Up navigation. | src/ui/segmentAlarmOverlay.ts already provides staged alarms, confirm, snooze and notices beneath safety. Android has SegmentAlarm.java. No direct map focus action. Integrate the existing alarm queue without duplicate alerts. |
| H · Absent | V:225–293, 489–509, 614–663, 788–860, 1232–1428 and M usePeerPositions/usePeerShare show peer status, age, incoming labelled shares, branch directory, elapsed time and stop. | No peer source, consent UI, incoming layer or duty-bound sharing in map.ts. server/identity.ts, duty.ts and tenancy.ts are foundations. Opening Map and following GPS do not establish permission to share. |
| I · Absent | W IncomingPulseOverlay and M LocationPulseHandler, IncomingRequestBanner and pulse hooks cover request, response, standby and temporary visibility. | No request, countdown or expiry surface. Ordinary visibility toggle is a WS4 requirement. A component file alone does not prove a mounted toggle in either patrol screen. |
| J · Partial elsewhere | V:723–787, 1049–1231 and S:441–589 show Duress, active emergency state, initial incidents and subsequent beacon changes. | src/ui/views/scan.ts has SOS, src/ui/safetyOverlay.ts has active/received alerts, server/safety.ts and safetyAliases.ts own lifecycle. Map lacks a direct trigger, incident layer and focus. Reuse the existing flow and offline radio warning. |
| K · Absent | M useCode21Route, Code21RouteBar and S:385–440 combine outstanding jobs and Mark-Ups, prioritise urgent work, replan on acknowledgement or changed stops, draw route and order, show next stop, distance, ETA, approximate fallback, navigation handoff, feedback and clear. W features/dispatch/Code2Button is a related status control. | No route model, bar or Code 2 action on Map. Job source remains Q8. Separate routing from excluded dispatch UI and service-request markers. |
| L · Partial, PlateWatch extension | V:528–589 has missing-key messaging and a map error boundary. D4 adds offline operation. | map.ts:254–328 and src/ui/locationMap.ts render a fixed north-up street frame with cached tile fallback, own dot and nearby timings/lines within 400 m. No fix means message only. No polygon rendering despite shared zone checkbox, no wedge/circle or free pan. SDK/auth/offline events trigger fallback. A loaded SDK with blank tiles needs independent testing. |

## Why the zone file alone cannot deliver parity

Only public/geo/com-road-axes.json is tracked under public/geo in the release. The view requests geo/zones.json every minute and maps missing, rejected and fetch-error cases to an empty array, disabling Zones as “not loaded” (D46). This does not establish what a separately provisioned deployment serves. The call does not pass the optional expected council to zonesFromFile. The [geometry contract](../src/lib/geometryImport.ts) carries zone ID, scheme, code and display name. It cannot encode the boundary table, colour or street directory. Never infer legal inclusion from a polygon edge or a local list name.

The bundled Melbourne axes are straight references. Sorting bay points by their projection can connect unrelated points across bends. Neither establishes precise kerb side at a corner. Port Phillip requires its own reviewed data. Ambiguous geometry should lead to manual selection. The proposed work separates this dependency from immediate UI improvements.
