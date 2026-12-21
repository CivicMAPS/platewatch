# WS3 · Workplan

Branch: `claude/console-ws3-sighting-drawer`. Starts after WS1 (drawer, map tile) and WS2 Part B (row list). AGENTS.md workflow applies.

## Steps

1. **Done 21/12/2026:** screen designs, approved by the owner (`designs/`).
   Covered: drawer on desktop and phone, with two scans, with one scan ("Not available"), with five scans, the enlarged map (desktop picture-in-picture and phone full screen), the full image viewer, and evidence not yet uploaded.
2. **Done 21/12/2026: API.** New `GET /api/console/scans/:id/detail` in `server/app.ts`: the scan, its segment and restriction, and its segment scan set (ids, times, results, locations, which have thumbnails and evidence). Staff auth and council scoping as for other console routes; at most 50 scans in the set, newest first, with `setTotal`. It also returns the timing and the infringement in force issued from the scan (for "Open infringement"). Officers by number only.
3. **Done 21/12/2026: tests** in `tests/server.test.ts` (and the isolation check in `tests/tenancy.test.ts`): one scan, several scans, scans of the same plate on another segment or another day left out, another council's scan refused (404), scan with no location.
4. **Done 21/12/2026: drawer** in the React console (`console-app/src/features/sightings/`), using WS1's `Drawer` component, opened from the WS2 Sightings rows: the three card types, the image viewer (full original, Escape to close), loading and error states.
5. **Done 21/12/2026: map** (`components/MapTile.tsx`, WS1's map tile, built here): pins in scan order, latest highlighted; enlarge control; desktop picture-in-picture in the middle of the screen; phone full screen; keyboard and screen-reader labels.
6. **Done 21/12/2026: smoke checks** (`scripts/smoke-console-next.mjs`): open from a row, the three cards, crop opens the original, "Not available" with one scan, enlarge and restore the map, close by Escape, backdrop and button, focus returns to the row; no CSP violations.
7. Local checks, PR, CI and Codex clear, merge on the owner's request.

## Estimate

About 2 sessions after design approval.
