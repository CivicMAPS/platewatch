# WS1 · Workplan

Branch: `claude/console-ws1-commandmaps-shell`. Follows AGENTS.md: branch and PR, local checks, CI and Codex clear, merge on the owner's request.

## Steps

0. **Copy first (owner 18/12/2026).** Bring the CommandMAPS shell (header, nav, panels, drawer, filter bar) over as it is, with the current console pages inside it. The navigation is organised after that, with the owner, on the copied shell.
1. **Screen designs for approval.** Static HTML mock-ups, desktop (1440 px) and phone (412 px), light and dark, of: header and nav (with an open group menu), mobile menu, an empty side drawer, the filter bar with a type-to-complete dropdown open, pager. Sent to the owner as screenshots. No build until approved.
2. **Tokens.** Replace console colours in `server/console/console.css` with the CivicMAPS profile tokens; check contrast (WCAG AA) on every pill and badge.
3. **Header and nav.** Rewrite `shell()` in `server/console/console.js` to the approved layout. Keep the `TABS` keys so `#tab` links and tests keep working; map old keys onto the new groups.
4. **Shared parts** in a new `server/console/parts.js` (plain ES module, no build step): `drawer()`, `filterBar()`, `combo()` (type-to-complete with keyboard support), `dateRange()`, `pager()`, `kpiTile()`, `mapTile()` (an interface only; the map provider is wired in WS3 or WS4 once chosen).
5. **Security policy.** Only if the owner chooses a map provider now: widen `CONSOLE_CSP` in `server/app.ts` for that provider's hosts only, with a test that the policy has no wildcard.
6. **Tests.** `scripts/smoke-console-lists.mjs` and the backend smoke still pass; new smoke checks: every current page opens from the new nav; badges show; mobile menu opens and closes; drawer opens, closes on Escape and backdrop, and returns focus; the dropdown completes by keyboard; no CSP violations.
7. **Local checks**: typecheck, full Vitest on PostgreSQL 16, `npm run server:build`, both smoke tests. Screenshots checked against the approved designs.
8. **PR**, CI and Codex review, fixes, then merge on the owner's request.

## Estimate

About 2 to 3 working sessions after design approval.
