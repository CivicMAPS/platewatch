# WS1 · Workplan

Branch: `claude/console-ws1-commandmaps-shell`. Follows AGENTS.md: branch and PR, local checks, CI and Codex clear, merge on the owner's request.

Technology: React and TypeScript (owner approved 18/12/2026). The work goes in small, regular commits, each one leaving the branch green. Progress is kept in `docs/plans/console-2027/HANDOFF.md` (and in the owner's Empirical memory, tagged `platewatch` and `console-rebuild`) so another agent can continue from any commit.

## Layout

- `console-app/`: the new console (React, React Router, TanStack Query, Tailwind, Vite). Its own `index.html`, `vite.config.ts` and `src/`.
- `npm run console:build` builds it to `dist-console/`. The server image copies that to `dist-server/console-next/`.
- During the port the server serves the new console at `/console/next/` beside the current one at `/console/`. Sign-in is shared (same `sessionStorage` key `pw-console`), so staff can switch between them. When every page is ported, `/console/` switches to the new console and `server/console/console.js` is retired.
- Same `CONSOLE_CSP` (no inline scripts or styles). It is widened for Google Maps hosts only, when WS3/WS4 add the map.

## Steps

0. **Copy first (owner 18/12/2026).** Bring the CommandMAPS shell over as it is (header, nav, theme provider, icons, error boundary, API client), signed in with PlateWatch's sign-in. The navigation is organised after that, with the owner, on the copied shell.
1. **Scaffold.** `console-app/` with Vite, React, Tailwind and the CivicMAPS tokens; `console:build`; the server route at `/console/next/` with fallback to `index.html`; a server test that the route serves under `CONSOLE_CSP`; the Dockerfile copy.
2. **Shell and sign-in.** The CommandMAPS `AppShell`, `ThemeProvider` (light and dark) and icons, with the PlateWatch tabs in its nav. The Live alert count shows on every page. Sign-in by staff account (`/api/auth/login`) or console token, as now.
3. **Pages, one commit each,** in this order: Live, Infringements, To post, Sightings, Review requests, Online payments, Pay portal, Paid sessions, 701 / 702, Lists, Tagged vehicles, Roster, Duty, Devices, Accounts, Audit. Each page calls the same `/api/console/...` endpoints as the old tab and does everything the old tab did. Each gets a smoke check in `scripts/smoke-console-next.mjs`.
4. **Shared parts** (as the pages need them): `Drawer`, `FilterBar`, `Combo` (type-to-complete, keyboard), `DateRange`, `Pager`, `KpiTile`, `MapTile`.
5. **Navigation with the owner.** Screen designs of the grouped nav (desktop 1440 px and phone 412 px, light and dark) for approval, then build.
6. **Switch over.** `/console/` serves the new console; old `#tab` addresses redirect to the matching route; the old console files are removed.
7. **Checks** at every push: typecheck, full Vitest on PostgreSQL 16, `npm run server:build`, `npm run console:build`, `npm run smoke:backend`, `npm run smoke:console-lists`, `npm run smoke:console-next`.
8. **PR**, CI and Codex review, fixes, then merge on the owner's request.
