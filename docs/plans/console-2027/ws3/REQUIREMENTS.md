# WS3 · Expectations and requirements

## Must

- One tap or click on a sighting row opens the drawer; it closes by its button, Escape or the backdrop, and focus returns to the row.
- Card order: map, most recent scan, then earlier scans on this segment.
- Cropped plate images for the two most recent scans; each opens the full original. With one scan: "Last seen for segment: Not available".
- Map pins only for scans with a location; scans without one are still listed and marked "No location".
- Desktop: the enlarged map moves to the middle of the screen; phone: full screen.
- Only this council's data; images served with staff auth and private caching only.
- Images are evidence: shown unaltered (no filters or re-crops); the full original is the stored evidence file.
- Owner UI rules: glanceable cards, nothing repeated between cards, identifiers whole on one line.

## Owner decisions, 18/12/2026

1. **Segment scan set: confirmed.** Same plate, same segment, same timing (observation); a scan with no timing is grouped with the same plate on the same segment on the same council day.
2. **Map provider:** Google Maps (shared with WS1 and WS4).
3. **Drawer actions: agreed in principle; detail for the owner.** Read-only for now. The drawer shows the evidence and history and changes nothing: no void, edit or tag action inside it, so nothing can be changed by a stray tap while reading. When an infringement was issued from the sighting, a single "Open infringement" link opens its existing page in the console, where void, reissue and the evidence package already sit behind their own checks. Actions can be added to the drawer later if the owner wants them.

## Owner decisions, 21/12/2026

4. **Designs approved** (`designs/`). The earlier scans card starts from the third scan; "On segment" stays.
5. **Officer by number only.** An operational view never shows an officer's name, only the officer number (`4471`, or `PEO-4471`).

## Done when

- The owner has approved the designs and the built drawer matches them.
- Checks pass locally and in CI; Codex clear on the head commit; merged on the owner's request.
