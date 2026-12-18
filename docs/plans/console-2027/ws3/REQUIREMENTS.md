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

## Decisions needed

1. Segment scan set: same plate, same segment, same timing (observation), else same council day. Confirm or redefine.
2. Map provider (shared with WS1 and WS4).
3. Should the drawer also offer actions (open the infringement, open the plate's tags), or stay read-only for now? Proposal: read-only, with a link to the infringement when there is one.

## Done when

- The owner has approved the designs and the built drawer matches them.
- Checks pass locally and in CI; Codex clear on the head commit; merged on the owner's request.
