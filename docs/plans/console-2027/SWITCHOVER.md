# Console switchover: `/console/` becomes the new console

Plan, 21/12/2026. Approved by the owner on 21/12/2026 with the recommendation on all five questions (§6); built on PR #130.

## 1. Why

Since 1.7.0 the server serves two consoles. The old one (`server/console/`, 1,454 lines of `console.js`) is at `/console/`. The new React console (`console-app/`, built to `dist-console/`) is at `/console/next/`. Everything since 1.7.0 (the Sightings page, the sighting drawer, the kerb list form, Reports, person trails) is only in the new one. Staff who open `/console/` see none of it.

WS1 WORKPLAN: "When every page is ported, `/console/` switches to the new console and `server/console/console.js` is retired."

## 2. Where things stand

- **Every page is ported.** The old console's 16 tabs (`console.js` `TABS`) all have a page in the new one (`console-app/src/app/App.tsx` `PAGES`, no `NotPorted` left). The new console also has Reports.
- **API parity.** The old console calls 33 console API routes. The new one calls all of them except `GET /api/console/audit`, the branch-wide audit list, which decision 3g replaced with per-person trails.
- **Sign-in is shared.** Both consoles keep the session in `sessionStorage` under `pw-console` on the same origin, so staff stay signed in across the switch.
- **The old console uses no hash routes.** There are no old deep links to carry over, only the `/console/` address itself.
- **One behaviour still depends on the old console: the Roster shift tick.** `ON_DUTY_SQL` (`server/duty.ts`) still counts a roster-only staff member (no account) ticked "On shift" today in the old console's Roster. The new console has no tick (D52); it shows such a row as "ON SHIFT (old console)". The tick is set by `POST /api/console/staff/:id/shift` (`server/app.ts`).

## 3. The change (one PR)

### 3.1 Serve the new console at `/console/`

- `console-app/vite.config.ts`: `base: '/console/'`.
- `console-app/src/app/App.tsx`: `BrowserRouter basename="/console"`.
- `server/app.ts`:
  - serve `consoleNextDir` at `/console/`, with the SPA fallback to `index.html` and the asset caching now used for `/console/next/`;
  - keep `/console/civicmaps/` (design tokens) ahead of it;
  - `/console/next` and `/console/next/*`: 301 to the same path under `/console/`, so bookmarks still work.
- `server/main.ts`: drop `consoleDir`. Rename `consoleNextDir` to `consoleDir`, or keep the name and add a comment; whichever reads better in the diff.
- `server/console/` (`index.html`, `console.js`, `console.css`): delete.
- `server/Dockerfile`: drop `cp -r server/console /out/dist-server/console`. It keeps copying `dist-console` to `console-next`, or copies it to `console` if `main.ts` is renamed to match.

### 3.2 Remove the shift tick fallback

- `ON_DUTY_SQL`: on duty means a Code 2 or Code 26 session only (D52). Drop the `shifts` clause.
- Remove `POST /api/console/staff/:id/shift`.
- `GET /api/console/duty`: drop `shiftTick`. The new console drops the "ON SHIFT (old console)" row.
- The sign-off code that also ends today's tick (`server/duty.ts`) goes.
- **The `shifts` table stays.** No migration: it keeps its history, and dropping it can come later.
- **Effect:** a roster-only member ticked today stops counting as on duty, so soft Code 1 no longer reaches them. Dispatch signs them on by radio (Code 2) instead, as D52 intends.

### 3.3 Tests and smokes

- **Server tests:** a test that a roster-only member with today's `shifts` row is not on duty and does not get a soft Code 1. It must fail before the change. Remove or rewrite the tests of the shift route.
- **`smoke:backend` and `smoke:console-lists`:** both still drive the old console. Port their console steps to the new console's pages and selectors, keeping what each step proves.
- **`smoke:console-next` and `smoke:sign-in`:** change the addresses from `/console/next/` to `/console/`. Add a step that `/console/next/live` redirects to `/console/live`.
- CI runs all of these in the `backend` job. No workflow change is expected.

### 3.4 Docs

- Update `/console/next/` addresses in `docs/BACKEND.md`, `docs/LINKS.md` and the console plan files.
- Add a `console-2027/HANDOFF.md` log entry. The WS1 WORKPLAN step 6 is done.

## 4. Release

- **No migration.** It ships at the next server deploy (DEPLOY P1–P8). R1–R4 confirm that the 1.7.1 image still runs on the schema, as usual.
- **Rollback:** set the service back to the previous task definition. That brings both the old console and the tick back. Ticks set before the switch are still in `shifts`, so the fallback works again.
- **Handsets:** unaffected. They don't use the console, and no handset code changes.
- **Version:** see Q5.

## 5. Order of work

1. Owner answers §6.
2. Branch and draft PR: 3.2 first, with its test. Then 3.1, 3.3 and 3.4.
3. Local checks: typecheck, Vitest on PostgreSQL 16, all builds, and `smoke:backend`, `smoke:console-lists`, `smoke:console-next` and `smoke:sign-in`.
4. CI and Codex clear. The owner merges.
5. Server deploy, then check `/console/` and the `/console/next/` redirect on the live server.

## 6. Owner decisions

- **Q1. Go-ahead and timing.** Recommended: a quiet window. Before it, tell staff that `/console/` changes and bookmarks to `/console/next/` keep working.
- **Q2. Roster-only staff ticked "On shift".** After the switch they get soft Code 1 only when dispatch has signed them on (Code 2). Is dispatch ready to do that from day one? If not, the tick fallback can stay in the server for one more release while the console switches; that is not recommended.
- **Q3. The `/console/next/` redirect.** Recommended: keep it permanently. It is a few lines.
- **Q4. `GET /api/console/audit` (branch-wide list).** After the switch no page uses it; server tests still do. Recommended: keep it for now and decide later, because 3g only rules out showing it.
- **Q5. Version.** Bump to 1.7.2 and tag, which publishes an unchanged APK; or ship as a server-only deploy with no tag, as in §11 and §12 of the deploy plan. Recommended: server-only.

**Answers (owner, 21/12/2026): the recommendation on all five.** Q1: go ahead, in a quiet window, staff told first. Q2: the tick fallback goes; roster-only staff are on duty only when signed on (Code 2). Q3: keep the redirect permanently. Q4: keep `GET /api/console/audit` for now. Q5: server-only deploy, no version bump or tag.
