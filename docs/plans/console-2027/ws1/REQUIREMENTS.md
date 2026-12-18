# WS1 · Expectations and requirements

## Must

- Every current console page is reachable from the new nav; no feature is removed or hidden behind a role it did not need before.
- Live safety alerts (Code 1 and soft Code 1) stay one click away and their count stays visible on every page.
- Look and layout follow CommandMAPS in CivicMaps-preview, with the CivicMAPS design profile tokens (the profile wins where the production Tailwind palette differs, as its README says).
- Plain JavaScript, no build step, served by the PlateWatch server (unless the owner chooses the React port, decision 1).
- Strict content security policy kept: no inline scripts or styles; any widening only for the chosen map provider's hosts.
- Works from 360 px phone to wide desktop; keyboard usable; focus visible; WCAG 2.1 AA contrast.
- Owner UI rules: glanceable, nothing double-stacked, no repeated information, brief text, identifiers whole on one line.
- Old addresses (`#infringements`, `#lists`, …) still open the same pages.

## Should

- Dark mode, as CommandMAPS has (theme provider), if it fits in the estimate.

## Decisions needed

1. Plain JavaScript copy of the CommandMAPS look (recommended) or a React and Tailwind port.
2. Navigation grouping (table in OVERVIEW.md).
3. Map provider: Google Maps with the CommandMAPS Map ID, or OpenStreetMap tiles.

## Done when

- The owner has approved the screen designs, and the built screens match them.
- All checks pass locally and in CI; Codex has no unresolved findings on the head commit; merged on the owner's request.
