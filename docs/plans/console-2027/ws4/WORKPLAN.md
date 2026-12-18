# WS4 · Workplan

Branch: `claude/console-ws4-dashboard`. Starts after WS1; uses the WS3 drawer when available. AGENTS.md workflow applies.

## Steps

1. **Screen designs for approval**: desktop with the panel open and collapsed, phone (panel as a bottom sheet), an active Code 1, a quiet day.
2. **API.** Reuse `/api/console/summary`, `/api/console/alerts` and the roster and duty routes; add `GET /api/console/dashboard` only for what they lack (officer last positions on duty, today's counts in council time). Council scoping and staff auth as elsewhere.
3. **Map** with WS1's `mapTile()`: layers for officers, alerts, hot hits and sightings; legend; toggles remembered per browser.
4. **Operations panel**: move the Live page's content in unchanged (actions included), then KPI tiles, hot hits, roster.
5. **Refresh**: the existing console refresh cycle; a Code 1 still sounds and shows on every page, not only the dashboard.
6. **Tests**: server tests for the new route (council scoping, day boundary); smoke checks for the panel, collapse, map layers, the Code 1 flow from the dashboard (acknowledge, safe, escalate) exactly as on the Live page today.
7. Local checks, PR, CI and Codex clear, merge on the owner's request.

## Estimate

About 2 to 3 sessions after design approval.
