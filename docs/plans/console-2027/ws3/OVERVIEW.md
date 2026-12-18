# WS3 · Sighting drawer: map, latest scans, segment history

Branch: `claude/console-ws3-sighting-drawer`

## Summary

Today a sighting can only be seen as its one-line row. After this workstream, tapping or clicking a row opens a side drawer from the right (WS1 drawer, as in CommandMAPS) with the sighting's full context.

## Drawer layout, top to bottom

1. **Map card.** A map tile with a pin for each scan of the sighting's set on this segment (latest pin highlighted). A control in the map's corner enlarges it. On desktop the enlarged map moves to the middle of the screen as a picture-in-picture panel over the page; on a phone it fills the screen. Closing returns it to the card.
2. **Most recent scan card.** Plate, date and time, result, officer, segment and restriction, GPS accuracy, payment check. Cropped plate images for both scans, the most recent one and the one before it on this segment. Clicking or tapping a crop opens the full original image. With only one scan in the set, the second image reads **Last seen for segment: Not available**.
3. **Earlier scans on this segment**, from the third card down: one preview card per scan, newest first, each with the cropped plate tile, date and time, and the result. Same preview style already used in the console.

## Data

- Cropped plate: the scan's thumbnail (`/api/console/scans/:id/thumb`).
- Full original: the scan's evidence image (`/api/console/evidence/:scanId`); until it is uploaded the drawer says so.
- Segment scan set (proposal; owner to confirm): scans of the same plate on the same segment (list) within the same timing (observation); where a scan has no timing, the same plate, segment and council day.

## Reference

Detail drawer in CivicMaps-preview `civicmaps/commandmaps/src/features/markup/MarkUpPage.tsx`; map card and pins as in `civicmaps/commandmaps/src/features/dashboard/DashboardPage.tsx` and `components/ZoneMap.tsx`.
