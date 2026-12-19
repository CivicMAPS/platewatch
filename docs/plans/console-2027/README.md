# Console upgrade 2027: workstreams

Owner request, 18/12/2026: page the Operational → Sightings list and add filters, open a sighting in a side drawer, reorganise the navigation, and rebuild the PlateWatch console to look and work like the CommandMAPS management dashboard (CivicMaps-preview), keeping every current console page and feature.

The work is split into four workstreams, each on its own branch with its own overview, workplan, and expectations and requirements.

| # | Workstream | Branch | Depends on |
| --- | --- | --- | --- |
| WS1 | CommandMAPS shell, navigation and shared parts | `claude/console-ws1-commandmaps-shell` | — |
| WS2 | Sightings: server paging and filters | `claude/console-ws2-sightings-filters` | WS1 shared parts (filter bar, pager); server part can start at once |
| WS3 | Sighting drawer: map, latest scans, segment history | `claude/console-ws3-sighting-drawer` | WS1 (drawer, map tile), WS2 (row list) |
| WS4 | Dashboard page: live map and operations panel | `claude/console-ws4-dashboard` | WS1 (shell, map tile) |

## Order

1. WS1 screen designs to the owner for approval (nav, header, drawer, filter bar, dashboard). Nothing is built before approval.
2. WS1 build. In parallel, WS2's server part (paged and filtered scans API), which does not depend on the look.
3. WS2 user interface on the WS1 parts.
4. WS3 and WS4 in parallel.

Each workstream merges on its own, through the AGENTS.md workflow (branch and PR, local checks, CI and Codex clear, merge on the owner's request). The console ships inside the server image, so a merged workstream reaches users at the next server deploy.

## Owner decisions, 18/12/2026

| # | Question | Answer |
| --- | --- | --- |
| 1 | Technology | **React and TypeScript (owner approved 18/12/2026).** React, React Router, TanStack Query, Tailwind and Vite, ported from CommandMAPS. Built to static files served by the PlateWatch server under the same security policy. Work in small, regular commits; progress recorded for a second agent in `HANDOFF.md`. |
| 2 | Map provider | Google Maps, as CommandMAPS has it (Map ID `aadaf0ce47fb616839a32e81`). |
| 3 | Navigation | Copy the CommandMAPS console over first; organise the navigation after that, on the copied shell. The grouping table in WS1 is a starting point only. |
| 3a | Navigation, approved 19/12/2026 | CommandMAPS top bar of flat sections, with the section's pages as tabs below it (designs in `ws1/designs/`): Live · Enforcement · Payments · Lists · Staff · Audit. **Caveat:** "Payments" is a working name. Once a notice is issued, the enforcement team has little to do with it, especially after the first 28 days, apart from court hearings and review requests. The section is expected to be renamed for the notice's life cycle after issue. That life cycle is still useful to the enforcement, compliance and management teams, and to other teams in parking services. Payments will become one page inside the section, not a section name. |
| 3b | Audit record keeping, owner 19/12/2026 | One branch-wide list of every audit event does not suit record keeping, because a branch can have several teams. The audit trail belongs on each individual's record. Access follows the CommandMAPS tiers: console roles may read it, officers may not; dispatch reads within its own branch. **The exception is service requests (Code 21):** each keeps its own self-contained trail, searchable by request type and by the requester's details (mobile, email, last name, the address of the request), so a request can be linked to its requester, an address or a type for analysis and audit. PlateWatch has no service requests yet, so this applies when they arrive. |
| 3c | Lists are published from the console, owner 19/12/2026 | As a general rule, lists are added only through the console, which is management access. The PlateWatch app is for field operations. Once handsets are in authorised use (handset sign-in on), a list an officer makes on the handset is kept only on that officer's handset: it is not uploaded or synced, and the server refuses handset list writes. For official publication the officer reports a missing list through the in-app report (sign photo and side of street). The console's Lists section gets a Reports page where managers publish a kerb list from a report or close it with a reason. |
| 3d | Report screens approved, owner 19/12/2026 | The handset "Report a missing list" screen and the console Lists › Reports page are approved as designed (`ws1/designs/missing-list-handset-*`, `reports-*`). Publishing from a report must not depend on uploading a file: a manager publishes the kerb list from the console. The form for that is still to be agreed (see the handoff log). |
| 3e | One kerb list form, owner 19/12/2026 | Publishing a list must not be limited to uploading a file. The earlier decision to give the console a list edit form stands, and the same form publishes a new list: the console list editor's read-only kerb view becomes an editable kerb form. It edits a published kerb list, and "Publish list…" on a report opens it prefilled from the report (street, cross streets, side, suburb), with the sign photo and note beside it. Publishing marks the report published. Owner said "Approved to proceed"; the screen designs (`ws1/designs/kerb-form-*`) were sent 19/12/2026 and **await approval before building**. |
| 3f | Kerb list form approved, owner 19/12/2026 | The designs `ws1/designs/kerb-form-*` are approved to build. A list published from a report starts on the map at the report's location (the officer's position when reporting) until the council position replaces it at the next segment data publish. |
| 3g | Audit page, owner 19/12/2026 (restating an earlier decision) | The Audit page opens **blank**: nothing is listed until a manager deliberately chooses whose trail to view. No branch-wide list of recent events. Viewing a trail must be a specific, intended selection. |
| 3h | Person trail views, owner 19/12/2026 | A person's trail has a governance switch: **About them** (what was done to their record: duty, patrol area, account, sign-ins) and **By them** (what they did themselves, on any record: approvals, voids, reports closed or published, lists published). The two are kept apart. Each view has a type filter for its events. |
| 4 | Area filters | Enforcement areas (by name or number, as the council uses) and residential parking areas. |
| 5 | Infringement type | Offence codes, plus the scan outcomes Overstay and Valid permit. |
| 6 | Officer filter | Officer number, within the branch, including officers no longer with the branch. Governance and audit staff can search every branch. |
| 7 | Page size | 50 per page; on desktop adjustable upward in steps of 50. |
| 8 | Segment scan set | Same plate, same segment, same timing; else the same council day. Confirmed. |
| 9–11 | Drawer actions, KPI tiles, sightings layer | Owner agrees in principle and asked for more detail (in WS3 and WS4). |
