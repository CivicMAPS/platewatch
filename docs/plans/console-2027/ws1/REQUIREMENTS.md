# WS1 · Expectations and requirements

## Must

- Every current console page is reachable from the new nav; no feature is removed or hidden behind a role it did not need before.
- Live safety alerts (Code 1 and soft Code 1) stay one click away and their count stays visible on every page.
- Look and layout follow CommandMAPS in CivicMaps-preview, with the CivicMAPS design profile tokens (the profile wins where the production Tailwind palette differs, as its README says).
- Technology per the owner's choice (decision 1, open). Either way the console is served by the PlateWatch server.
- Strict content security policy kept: no inline scripts or styles; any widening only for the chosen map provider's hosts.
- Works from 360 px phone to wide desktop; keyboard usable; focus visible; WCAG 2.1 AA contrast.
- Owner UI rules: glanceable, nothing double-stacked, no repeated information, brief text, identifiers whole on one line.
- Old addresses (`#infringements`, `#lists`, …) still open the same pages.

## Should

- Dark mode, as CommandMAPS has (theme provider), if it fits in the estimate.

## Decisions

1. **Technology: open.** Recommended: React and TypeScript, built with Vite and Tailwind like CommandMAPS (React 18, React Router, TanStack Query, `@vis.gl/react-google-maps`), so CommandMAPS parts can be copied over nearly as they are and the console can later move into the CivicMAPS host unchanged. Built to static files served by the PlateWatch server, under the same strict security policy.
2. **Navigation (owner 18/12/2026):** copy the CommandMAPS console over first, then organise the navigation on the copied shell. The table in OVERVIEW.md is a starting point, not a decision.
3. **Map provider (owner 18/12/2026):** Google Maps, with the CommandMAPS Map ID. The security policy is widened for Google Maps hosts only.

## Done when

- The owner has approved the screen designs, and the built screens match them.
- All checks pass locally and in CI; Codex has no unresolved findings on the head commit; merged on the owner's request.
