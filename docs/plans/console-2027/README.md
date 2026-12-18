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

## Decisions needed from the owner before the build starts

These are listed in full in each workstream's requirements. The ones that shape everything:

1. **Technology.** CommandMAPS is React, Vite and Tailwind. The PlateWatch console is plain JavaScript with no build step, served under a strict content security policy. Recommended: keep plain JavaScript and copy the CommandMAPS look, layout and behaviour (tokens, header, nav, panels, drawer). A React port is larger, adds a build step to the server image, and is better done when PlateWatch moves into the CivicMAPS host.
2. **Map provider** for the drawer map and the dashboard. CommandMAPS uses Google Maps (Map ID `aadaf0ce47fb616839a32e81`); the handset uses Google Maps with OpenStreetMap fallback. Either needs the console security policy widened for that provider only.
3. **Navigation grouping** (proposal in WS1).
4. **Filter meanings**: what "PE area", "RP area" and "infringement type" map to (proposals in WS2).
