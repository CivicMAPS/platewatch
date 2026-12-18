# WS4 · Dashboard page: live map and operations panel

Branch: `claude/console-ws4-dashboard`

## Summary

CommandMAPS opens on a dashboard: a full-height map with a collapsible operations panel on the right (KPI tiles, zone assignments, recent jobs). This workstream gives the PlateWatch console the same landing page, built from PlateWatch's own operational data, and moves today's **Live** page into it so officer-safety alerts stay first.

## Layout (from CivicMaps-preview `civicmaps/commandmaps/src/features/dashboard/DashboardPage.tsx`)

- **Map**, full height: officers on duty at their last reported position, open Code 1 and soft Code 1 alerts, today's hot-list hits, and (toggle) today's sightings by segment.
- **Operations panel**, right side, collapsible with the side handle as in CommandMAPS:
  1. Safety alerts first (what the Live page shows today: Code 1, soft Code 1, acknowledge and resolve actions).
  2. KPI tiles: officers on duty, sightings today, infringements today, notices to post, open review requests.
  3. Hot-list hits today.
  4. Roster: who is on which zone today.
- Clicking an item highlights it on the map; clicking a sighting opens the WS3 drawer.

## Out of scope

Dispatch features CommandMAPS has that PlateWatch does not (Code21 service requests, Mark-Up timers, push-to-talk). They stay in CommandMAPS.
