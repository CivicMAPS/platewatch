# Console rebuild: handoff log

Read this first if you are continuing the console rebuild. Newest entry at the top. Add an entry with every commit: what changed, what was checked, and what comes next. The plan is in `README.md` and `ws1/WORKPLAN.md`.

## Rules that apply

- AGENTS.md workflow: branch `claude/console-ws1-commandmaps-shell` (PR #112), local checks before every push, CI and Codex clear, merge only on the owner's request.
- Never commit council data (plates, permits, observations).
- No inline scripts or styles: the console runs under `CONSOLE_CSP` / `consolePageCsp` in `server/app.ts`.
- Reference implementation: CivicMaps-preview `civicmaps/commandmaps` (read only).
- Owner UI rules: glanceable, nothing double-stacked, no repeated information, brief text, identifiers whole on one line.

## Current position (19/12/2026, end of session: weekly usage allowance reached)

Read this section first. It is the whole state of the console rebuild and the work around it. The log below has the detail of each commit.

### Branches and PRs

- Console work is all on `claude/console-ws1-commandmaps-shell` (**PR #112, draft; do not merge**). Head `8348669` or later (see `git log`). CI was green on `f09017e`. Later runs failed only in the handset smokes around midnight AEDT (see the CI note below); confirm them green after re-running away from midnight. Everything is committed and pushed; nothing is held locally.
- `claude/console-ws2-sightings-filters` (#113), `-ws3-sighting-drawer` (#114) and `-ws4-dashboard` (#115) hold only plan documents. Drafts; do not merge.
- PR #121 (another agent's draft) adds `docs/plans/WORKPLAN-2026-12-19.md`.
- `main` is at `4a8ccd8` (PR #120, handset sign-in screens). v1.6.9 is deployed (task definition `:18`) and tagged.
- **Release (version bump, deploy, tag) is on hold** until the owner says otherwise. Handset changes A and B below ship in the next APK.

### Done on PR #112 (all checked locally: typecheck, full Vitest on PostgreSQL 16, server:build, console:build, smokes)

- The React console at `/console/next/`: shell, nav (Live · Enforcement · Payments · Lists · Staff · Audit) and all 15 pages, including Lists (table, delete, publish from file, editor, merge), Tagged vehicles, Roster, Duty, Devices, Accounts and Audit with per-person trails.
- Decision 3c (lists come from the console):
  - **A**: once handset sign-in is on, lists a handset makes stay on that handset; the server refuses handset list writes (`lists_local`).
  - **B**: the handset "Report a missing list" screen (`/report-list`) and its server kind `missing_list` (migration 030).
  - **C**: report outcomes on the server (migration 031; Link and Close routes; per-report trail), and the console Lists › Reports page with Link published list and Close.
- The Audit page opens blank, with a person search (3g). A person's trail has About them / By them views, each with a type filter (3h).
- **E designs** (the kerb list form) are approved (3f). Nothing of E is built yet: **E is the next task.**

### CI note (19/12/2026, 23:50 AEDT)

- The `backend` and `test` jobs failed on c76c930 and f5daa79, in the handset smokes (`smoke:backend` step 17 waiting for `plate-input`; the camera smoke waiting for `shutter`). Those commits changed no handset code, and f09017e passed every check at about 23:20 AEDT.
- A local `smoke:backend` started at 23:50 AEDT also failed, at the wizard. Likely cause: the run crosses midnight in the council's time zone, so the council day rolls over mid-test and earlier scans no longer count.
- A re-run is scheduled for after 00:15 AEDT to confirm. If it passes, this is a pre-existing time-of-day fragility in the smokes, not this branch. If it fails, investigate before anything else.
- **Follow-up at 00:20 AEDT (20/12):**
  - A local `smoke:backend` passed all 20 checks after midnight. That supports the midnight theory for the backend smoke.
  - The CI `test` job on da4851d, started at 00:18 AEDT, still failed, in the camera smoke at `[data-testid=comparison]`, after step 16. Its 1,801 unit tests passed.
  - So the camera smoke failures are NOT explained by the midnight theory alone.
  - **First job for the next agent:**
    1. Run the camera smoke locally (the command CI's `test` job uses; see `.github/workflows`).
    2. Compare against f09017e, which passed at 23:20 AEDT.
    3. Check for anything time-of-day dependent, for example the time-of-day activation windows the owner asked for (14:00–18:00 AEDT) or a council-day rule.
    4. Find and fix the real cause, with a test, before building E.

**Resolved 20/12/2026:** both failures are explained and the sign-in smoke is fixed; see the newest log entry.

### (Done) a real regression to fix (found 20/12/2026 00:25 AEDT)

- The CI `backend` job on da4851d fails in `scripts/smoke-handset-sign-in.mjs` (about line 342), at "Timed out waiting for pin.reset in Audit". This is caused by the Audit page change (decision 3g, commit f5daa79).
- That smoke still opens `/console/next/audit` and expects the old branch-wide list: `[data-audit-action="pin.reset"]`, `account.disabled`, `device.claimed` and `login.device_refused`. The page now opens blank; a trail shows only for a chosen person, as `[data-trail-action]` rows in `StaffTrail`.
- **Fix:** rewrite that step to follow decision 3g:
  1. Check the page opens blank.
  2. Type an officer (for example 4471) in `[data-testid=audit-search]`, then pick them (`[data-testid=audit-pick]`).
  3. Expect their account events in About them (`pin.reset`, `login.email`, `device.claimed`). The trail includes the council account events only when the roster entry has `account_id`; check the smoke's data and adjust.
  4. Check `account.disabled` on 4473's trail, or drop that check if 4473 has no roster entry.
  5. Check `login.device_refused` on the person it concerns.
- Rebuild before running it: `npm run build && npm run server:build && npm run console:build`, then `npm run smoke:sign-in` with the test database URL and `CHROME_PATH`.
- Do not bring back a branch-wide list to make the old step pass. Decision 3g forbids it.

### Outstanding work, in order

0. ~~Audit page blank until a person is chosen~~ (decision 3g): done 19/12/2026, see the log.
1. **E: the kerb list form** (designs approved, decision 3f). Build it as follows:
   - Server: one route for managers (MANAGER_ROLES) to publish a single kerb list from the console, as a system list. Use the same checks as `/api/console/lists/publish`: same-name refusal, and kerb direction east→west, south→north. Given a `reportId`, the same transaction marks that report published, records `published_list_id`, and writes `report_published` to the report's trail.
   - Console: turn `console-app/src/features/lists/ListEditor.tsx`'s read-only kerb view into the form, with fields modelled on the handset's `src/ui/views/listForm.ts`. Add "Publish list…" to the report drawer's actions (`ReportsPage.tsx`, beside Link and Close) to open it prefilled.
   - Tests: a server test, logic tests and a smoke step in `scripts/smoke-console-next.mjs`.
   - Afterwards, remove the sentence "Its restrictions and signs are published from the kerb release, not edited on handsets" from the editor if it no longer fits.
2. ~~**The switch from `/console/` to the new console**~~: built (PR #130) and deployed 21/12/2026 (deploy plan §18).
3. **WS2 sightings** (paged and filtered scans API, then its interface), then **WS3** (the sighting drawer) and **WS4** (the dashboard), per their branches' plans.
4. Rename the "Payments" section to the notice life cycle (decision 3a); Payments becomes a page inside it.
5. Service request (Code 21) trails, when service requests exist (decision 3b).
6. Turn `PLATEWATCH_HANDSET_SIGN_IN` on, together with a new APK (this is what makes A take effect).
7. Update PR #112's title and body to describe everything on the branch before it is marked ready for review.
8. Outside the console: 50 kerb lists are not yet placed on the map. They wait for the owner's KMZ geocoding (council data stays in the scratchpad and is never committed).

### Open questions for the owner

1. ~~Kerb list form designs~~: approved 19/12/2026 (decision 3f).
2. ~~Map position for a list published from a report~~: start at the report's location until the council position replaces it (decision 3f).
3. ~~Person trail "About them / By them" switch~~: included, for governance (decision 3h). Built 19/12/2026 with a type filter in each view.
4. ~~Audit section~~: the page opens blank and lists nothing until a person is chosen (decision 3g). Built 19/12/2026.

### How to continue accurately

- Follow AGENTS.md exactly:
  - branch, local checks, push;
  - CI and Codex clear (fix every Codex finding, P2 and optional ones too);
  - merge only when the owner asks;
  - the owner pushes tags.
- Run the checks as in the log entries:
  - `PLATEWATCH_TEST_DATABASE_URL=postgres://pwtest:pwtest@localhost/platewatch_test STRIPE_SECRET_KEY= npx vitest run`;
  - `npm run typecheck`, `npm run console:build` and `npm run server:build`;
  - `CHROME_PATH=/opt/pw-browsers/chromium` with the same database URL, then `npm run smoke:console-next`.
  - If PostgreSQL has stopped, start it with `pg_ctlcluster 16 main start`.
- Send a new screen's design to the owner for approval before building it. Use made-up data only in designs, tests and smokes.
- With every commit, add an entry to this log and record an Empirical memory (category build, tags platewatch, console-rebuild, work-history, handoff).

## Log

### 22/12/2026 · Review remainder (R1, F5, F8)

- **R1:** every page shows "Alerts not updating since hh:mm" when the alert feed fails or has not
  updated for 15 s; known alerts stay on screen (`features/live/feedHealth.ts`, Banners).
- **F5:** the lists, merge, kerb form, editor and reports fetch every page of
  `GET /api/console/lists` (`fetchAllLists` in listLogic); the truncation warning stays for a
  console cached from before paging and past 40 pages.
- **F8:** `stamp`, `clock`, the lists' scanned time and the paid sessions form use the council zone
  (`lib/councilTime.ts`, set at sign-in from `/api/console/me`).

### 22/12/2026 · Soft Code 1 reaches staff on duty only (review F1)

- Owner's policy, 22/12/2026: every dispatcher and team supervisor on duty in the branch (Code 2 or Code 26); no supervisor on duty → the compliance lead on duty; nobody on duty → every dispatcher signed in and the compliance lead, marked "no one was on duty". Staff coming on duty see open soft Code 1s without a new chime; recipients stay as notified (audit). Full Code 1 unchanged.
- Live's alert detail names the recipients (`features/live/recipients.ts`) instead of a blanket "Dispatch".
- Deployed the review fixes (#133) server-only: task definition `:22` (deploy log §19).

### 22/12/2026 · Review fixes (PR #132 findings)

- **F2:** `GET /api/console/alerts` returns every open alert; only closed history (`?all=1`) is capped at 200. Code 1 first.
- **F4:** page state kept across navigation (`lib/kept.ts`) is cleared at sign-out, so the next person starts with no search or selection.
- **F5 (interim):** `GET /api/console/lists` returns `total` and `truncated` and orders by id after the name. Past 5,000 lists the Lists page warns and turns off "select all matching". Server pagination is still to do.
- **F8:** duty times and day words ("today", "yesterday") use the council's zone (`auth.timeZone`, default Australia/Melbourne), not the browser's. Other `stamp`/`clock` displays still use the browser's zone: owner to decide.
- **Open:** F1 (who a soft Code 1 reaches) waits on the owner's policy answer.

### 21/12/2026 · Switchover deployed

- #130 merged (`3efd6a2`) and deployed server-only (task definition `:21`, no tag). `/console/` is the React console live; `/console/next/…` redirects. Details and rollback in `DEPLOY-standalone-server.md` §18.
- **Open:** P8 handset checks (owner), including a soft Code 1 reaching dispatch signed on by Code 2.

### 21/12/2026 · Switchover built: `/console/` is the new console (PR #130)

- The owner approved `SWITCHOVER.md` with the recommendation on all five questions.
- **Serving:** the React console is served at `/console/` (Vite `base` and router `basename` changed). `/console/next/…` redirects (301) to the same page at `/console/`, query kept. `server/console/` (the old console) is deleted; the Docker image copies `dist-console` to `dist-server/console`. CI no longer checks `console.js`.
- **Roster tick removed (D52):** `ON_DUTY_SQL` counts duty sessions only. `POST /api/console/staff/:id/shift` is gone; sign-off no longer deletes a `shifts` row; `GET /api/console/duty` no longer returns `shiftTick`; `GET /api/console/staff` reports `onShift` from duty. The `shifts` table stays as history.
- **Bug found by the ported smoke, fixed:** the console stopped polling alerts while its tab was in the background (React Query's default), so a dispatcher with another tab in front got no soft Code 1 banner or siren. Alerts now poll in the background too (`features/live/alertsPolling.ts`; `tests/consoleAlertsPolling.test.ts` fails without it).
- **Smokes:** `smoke:backend` and `smoke:console-lists` drive the new console; staff sign on by radio instead of the tick. `smoke:console-next` and `smoke:sign-in` use `/console/`, and the console smoke checks the `/console/next/` redirect.
- Checks: typecheck; Vitest 148 files, 1,909 passed on PostgreSQL 16; build, server:build, console:build; smoke:backend (20), smoke:console-lists, smoke:console-next, smoke:sign-in.
- **Next:** CI and Codex on PR #130; merge on the owner's word; then the server-only deploy (no tag) in a quiet window after staff are told (deploy plan §18).

### 21/12/2026 · Switchover plan (`SWITCHOVER.md`)

- The owner asked for a plan to make `/console/` the new console (WS1 step 6). It is in `SWITCHOVER.md`; nothing is built.
- **Findings:** every old tab is ported; the only old-console API the new one does not call is the branch-wide `GET /api/console/audit` (3g). The Roster shift-tick fallback in `ON_DUTY_SQL` is the one behaviour still tied to the old console.
- **Next:** the owner's answers to `SWITCHOVER.md` §6 (Q1–Q5), then one PR as in §3.

### 21/12/2026 · WS3: two more Codex P2 findings fixed (#114)

- The drawer now marks an officer number that may not belong to the officer at capture, as the Sightings rows do: a number sent by an older handset, and a number claimed on another officer's handset. The detail and its set carry `officerSource` and `claimedOfficer`. Rows and drawer share one component (`features/sightings/Officer.tsx`, with `officerOf` in `drawerLogic.ts`). Server and unit tests added.
- A rule ending at 24:00 now reads "midnight" instead of "12pm"; one starting at 00:00 also reads "midnight". Unit test added.
- Checks: typecheck; Vitest 147 files, 1,908 passed; builds; smoke:console-next.

### 21/12/2026 · WS3: two more Codex P2 findings fixed (#114)

- The drawer's restriction is now the one the handset saw at capture (`scans.data.meta.restriction`), which the infringement builder also uses first. The list as it is now is used only for older scans without that copy. Server test added.
- A voided notice is no longer shown as in force. The set leaves it out of each scan's result, as the Sightings rows do. The detail still names it, so "Open infringement" can open it, and the footer marks it Voided. The result tag (`resultOf`) ignores a voided notice. Server and unit tests added.
- Checks: typecheck; Vitest 147 files, 1,907 passed; builds; smoke:console-next.

### 21/12/2026 · WS3: three Codex P2 findings fixed (#114)

- A row's Map link keeps its own Enter and click: the row opens the drawer only for keys on the row itself and clicks outside its links and buttons. Smoke check added; it fails on the previous build.
- The detail's set gives each earlier scan its warning and the infringement in force, so the history shows "702 · Warning" or "702 · Infringement" as the rows do. Server test added.
- "On segment" counts from the whole set's first scan (`setFirstAt`), not the 50th listed. Server and unit tests added.
- Checks: typecheck; Vitest 147 files, 1,906 passed; build, server:build, console:build; smoke:console-next.

### 21/12/2026 · WS3 drawer, map and image viewer built (#114)

- A Sightings row opens the drawer by click, tap, Enter or Space. The row stays marked, and closing by ×, Escape or the backdrop returns the focus to it. Files: `features/sightings/SightingDrawer.tsx`, `drawerLogic.ts`, and the row wiring in `SightingsPage.tsx`.
- The drawer is 520 px, and full screen on a phone. Its cards: map, most recent scan, and earlier on this segment (from the third scan). Officers are shown by number only. Its only action is "Open infringement"; for another branch's infringement it shows the number without a link, because the Infringements page reads only this branch.
- An earlier row opens the sighting at its most recent scan (a second detail request), as the design's "Most recent scan" card needs.
- `components/MapTile.tsx`, WS1's map tile, built here:
  - Google Maps, with Map ID `aadaf0ce47fb616839a32e81` unless the build sets `VITE_GOOGLE_MAPS_MAP_ID`.
  - Numbered pins, newest first, with the latest gold and larger; the segment drawn in gold.
  - Without Maps (no key, offline or refused), a plain plan of the pins and line.
  - Enlarged: in the middle of the screen on a desktop and full screen on a phone, with a key. Escape or its corner control returns it.
- Image viewer: shows the stored original as stored. When the original is not uploaded yet, it says the handset still holds it.
- `Drawer` gained `width`, `label` and `footer`. It now keeps the focus when the page redraws (Sightings refreshes every 4 s).
- Server:
  - The crop and original routes (`/api/console/scans/:id/thumb`, `/api/console/evidence/:scanId`) moved to `server/sightings.ts`. They take `?branch=` for governance, reading that branch's own photo store (`governance.photos(contextId)` in `server/main.ts`).
  - `/console/next/` pages get a fresh nonce for each request, and a CSP widened for Google Maps as Google lists it.
  - The page's empty `<style>` carries that nonce: Maps copies it onto the styles it adds. This was checked against the real Maps script, with no violations. The current `/console/` keeps its own CSP.
  - The referrer for `/console/next/` is now `strict-origin` (origin only) so the Maps key's site restriction works.
- CI: the console is built with a stand-in Maps key, and `smoke:console-next` serves a Maps stand-in at Google's address and requires the Google path.
- Tests:
  - `tests/consoleSightingDrawer.test.ts`.
  - The branch images test in `tests/sightingsGovernance.test.ts`, which fails without the change.
  - The nonce test in `tests/consoleNext.test.ts`.
- Checks: typecheck; Vitest 147 files, 1,905 passed; build, server:build, console:build; smoke:console-next.
- Owner, 21/12/2026: keep `'unsafe-eval'` in the CSP (Google lists it), and show the Sightings rows' times in the council's time zone too, as the drawer does.
  - Done: `rowTime()` in `drawerLogic.ts`, with a unit test; the smoke check compares a row's time with the drawer's while the browser runs in UTC. Payment times in the rows use the council's zone too.
  - Checks: typecheck; Vitest 147 files, 1,906 passed; builds; smoke:console-next.

### 21/12/2026 · WS3 server: the drawer opens other branches' rows for governance (#114)

- On the owner's word, #113's branch (WS2 parts A1 and A2) was merged into #114. The merge is 6f38790; the HANDOFF log conflict was resolved by keeping both entries.
- The detail route moved from `server/app.ts` to `server/sightings.ts`, as `sightingDetail()` (reads any branch schema) plus its route in `registerSightings`.
- `?branch=<key>` (one branch, never `all`) reads that branch of the account's own council, using the same governance check as the Sightings search. The answer then names the branch. Another council's scan, or an id not in the branch, is a 404. The legacy roster sign-in gets 403.
- Test in `tests/sightingsGovernance.test.ts`. It fails without the branch handling (404).
- Checks: typecheck; Vitest 144 files, 1,863 passed; build, server:build, console:build; smoke:console-next.
- The WS2 officer filter still returns and shows officer names, which the owner's numbers-only rule of 21/12 forbids. Raised with the owner; it is #113's to change.

### 21/12/2026 · WS3 server: sighting detail route (#114)

- `GET /api/console/scans/:id/detail` in `server/app.ts`, for console roles. It returns:
  - the scan;
  - its segment, taken from the kerb list;
  - the restriction its timing runs under;
  - the timing;
  - the infringement in force issued from the scan: a reissue wins over the one it voided, and cancelled numbers are left out;
  - the segment scan set (at most 50, newest first) with `setTotal`.
- The set is the same plate, the same segment and the same timing. A scan with no timing is grouped with untimed scans of the same plate and segment on the same council day. A scan with no segment is alone.
- Officers by number only (owner, 21/12).
- Tests:
  - `tests/server.test.ts`: two new tests. They failed before the route existed.
  - `tests/tenancy.test.ts`: the isolation test now checks that another council's scan id is a 404.
- Checks: typecheck; Vitest 142 files, 1,821 passed; build, server:build, console:build; smoke:console-next.
- Next: the drawer itself, once WS2's Sightings rows exist (#113, another session).

### 21/12/2026 · WS3 drawer designs approved (#114)

- The owner approved the WS3 designs: the earlier scans card starts from the third scan, and "On segment" stays.
- Owner rule: an operational view never shows an officer's name, only the number (`4471` or `PEO-4471`). The mock's Officer line now shows the number only; screenshots regenerated. Recorded in `ws3/REQUIREMENTS.md` (decisions 4 and 5).
- Next: the WS3 API (`GET /api/console/scans/:id/detail`) after WS2 Part A (#113, another session).

### 21/12/2026 · WS3 sighting drawer designs sent for approval (#114)

- `ws3/designs/`: `drawer-mock.html` and 12 screenshots: desktop with one, two and five scans, dark, an infringement issued, no location, the enlarged map, the image viewer and the original not uploaded yet; phone drawer, map and viewer. Made-up data only.
- The design and four questions for the owner are in `ws3/designs/README.md`.
- Nothing is built. Next: the owner's answers. Then the WS3 API (`GET /api/console/scans/:id/detail`), after WS2 Part A, which another session is building on #113.

### 21/12/2026 · WS2: officers by number only (branch `claude/ws2-officer-numbers`)

- Owner rule (21/12/2026): an operational view never shows an officer's name, only the number.
- `server/sightings.ts`: `GET /api/console/sightings/filters` no longer returns officer names, on this branch or across branches.
- Tests in `tests/sightings.test.ts` and `tests/sightingsGovernance.test.ts` expect numbers only. They failed before the change.
- The WS2 mock's officer chip and picker show numbers. `sightings-desktop-officer`, `-empty` and `-governance` were regenerated.

### 21/12/2026 · WS2 part B: the Sightings page, paged and filtered

- Branch `claude/console-ws2-sightings-ui`, from `main` after #113. Checked first for overlap with the other agents:
  - WS3 (#114) has the drawer's server route and will build the drawer in `features/sightings/`, opened from these rows. Part B does not build the drawer.
  - The WS2 officer-name fix on the server is with the WS3 agent. Part B does not touch the filter choices on the server; the page shows numbers only whatever it gets.
  - WS4 (#115) is a plan only.
- `console-app/src/components/`: `FilterBar` (with `FilterControl`, a control that opens a panel), `Combo` (matches anywhere, keyboard up, down, Enter, Escape), `DateRange` (Today only, From, To in council days), `Pager` (range, page numbers, page size; ‹ › only on a phone), `filterParts.ts` (their pure parts).
- `features/sightings/SightingsPage.tsx`, as designed and approved on 20/12:
  - Date, Area, Type and Officer controls; × on each and Clear N; the filters and page in the address, so reload, back and forward keep the view.
  - Governance staff get a Branch control and start on Every branch, with a Branch column.
  - One line per row and one outcome tag ("701 · Infringement", "702 · Warning"). The date is hidden with Today, the Officer column with one officer.
  - Page 1 refreshes every 4 seconds. On a later page the rows stay put and a bar counts new sightings, with Back to newest.
  - Phone: cards, a Filters button with the filters beside it, and a sheet whose Show N applies them.
  - Officers by number only (owner, 21/12/2026).
- `server/sightings.ts` (additive): each row adds `infringement` (offence code and status, in force: issued, void requested or paid) and `place` (its kerb list's street and suburb).
- Tests: `tests/consoleSightingsLogic.test.ts` (10), one more in `tests/sightings.test.ts`. Smoke: 18 new Sightings checks (each control, address, reload, clear, paging, the new-sightings bar, back and forward, page size, phone sheet); screenshots `console-next-sightings-*.png`.
- Not in the smoke: the governance branch control in the browser (the smoke signs in with the roster). The server side is in `tests/sightingsGovernance.test.ts`; the query in the logic test.
- Checks: typecheck; Vitest 145 files, 1,871 passed; build, server:build, console:build; smoke:console-next; smoke:backend 20/20.
- Codex on `5b48a68`, two P2 findings, both fixed:
  - A phone opened at `size=100` or more fetched that many rows but paged by 50. It now pages by 50 from the page holding the first row (`viewFor`).
  - A later page still refreshed when the window regained focus or the network came back, moving its rows. Only page 1 refreshes now.
  - Each has a check that fails without its fix: a logic test and a smoke check for the phone, and a smoke check for the focus refresh.

### 20/12/2026 · WS2 part A2: Sightings across branches for governance (#113)

- Control migration `C004_governance`: table `governance_grants`, at most one open grant per account.
- `server/identity.ts`:
  - `POST /api/accounts/:id/governance {on: true|false}`, compliance leads only, same council only. Audited as `governance.given` or `governance.revoked`, only when something changed.
  - `GET /api/accounts` adds `governance` to each account.
  - `governanceBranches(accountId)` lists the active branches of the account's council that this server serves. It returns null with no open grant, or when the account is disabled.
- `server/sightings.ts`:
  - `branch=all` or `branch=<key>` on `GET /api/console/scans` and `/api/console/sightings/filters`.
  - One statement across the branch schemas, on the control pool, newest first. Each row and officer carries its `branch`, and the answer lists `branches`.
  - No grant, or a legacy sign-in: 403. An unknown branch key: 400. A revoke applies on the next request.
  - The plain filters answer adds `governance.branches` for an account with the grant, so the console starts on Every branch.
- Tests: `tests/sightingsGovernance.test.ts` (7). Two branches of one council and a second council: merge order, filters in each branch, paging total, never another council, grant and revoke audited, non-lead refused, disabled account.
- Checks: typecheck; Vitest 144 files, 1,860 passed; build, server:build and console:build; smoke:console-next; smoke:backend 20/20.
- Deploy note: `C004` is a control-schema migration, so the next deploy needs the R1–R4 rehearsal.
- The test database URL above is corrected to the `pwtest` role.
- Next: part B, the interface on the WS1 parts.

### 20/12/2026 · WS2 part A1: Sightings paged and filtered on the server (#113)

- The owner approved the WS2 designs and said yes to all four questions. Governance and audit staff start on Every branch.
- `server/sightings.ts`:
  - `GET /api/console/scans` now pages and filters, moved out of `app.ts`.
    - Parameters: `page`, `size` (50, 100, 150 or 200), `from`/`to` (council days) or `today=1`, `area` (`pe:` or `rp:`), `type` (offence code or outcome) and `officer`.
    - The response adds `total`, `page` and `size`.
    - Any bad value gives 400.
    - `limit` alone keeps the old answer.
  - `GET /api/console/sightings/filters` returns the PE areas, RP areas, types and officers. Officers who have left, and numbers no longer on the roster, are included as `left: true`.
- Migration `032_sightings_indexes`: additive indexes only.
- Tests: `tests/sightings.test.ts` (34). They cover each filter, all filters together, paging edges, the Melbourne day across the start of daylight saving, bad input, the filter choices, and another council's data never returned.
- Timing on 100,000 synthetic scans:
  - first page 3–14 ms;
  - with an offence code, about 140 ms, because of the warning check in the scan's data;
  - filter choices 13 ms.
- Next: part A2, governance across branches. Then part B, the interface on the WS1 parts.

### 20/12/2026 · WS2 sightings designs sent for approval (#113)

- `ws2/designs/`: `sightings-mock.html` and 11 screenshots (desktop light, dark, each filter open, one officer, empty, new scans on page 2, governance across branches; phone list and filter sheet). Made-up data only.
- The design and the owner's four open questions are in `ws2/designs/README.md`.
- Nothing is built. Next: the owner's answers, then WS2 part A (the server: paged and filtered `GET /api/console/scans`, the filter options route, and indexes).

### 20/12/2026 · v1.7.0 tagged and published

- The owner pushed `v1.7.0` on `7af3407` and published the GitHub release.
- The tag build (run 50577711716) is green. The signed APK is published for in-app updates: `latest.json` reads 1.7.0, version code 647, commit `7af3407`.
- #122 (the 1.7.0 deploy log) was merged as `bc98324` on the owner's word, after a clean Codex review and green CI.
- The release is complete. Only the P8 handset smoke checks remain open, and they need the owner's handsets.
- Next: the "Update, 20/12/2026" list in the #121 workplan.

### 20/12/2026 · #112 merged; 1.7.0 deployed; tag waiting on the owner

- Codex's fifth review of `ea82434` found nothing; CI was green; no threads were open. #112 was merged as `7af3407`, on the owner's word of 20/12 ("If all come back clear … complete tag and release phase on latest main").
- Deployed to the live server, following `docs/plans/DEPLOY-standalone-server.md`. Its §16 is the deploy log.
  - Snapshot `pre-v170-20261220` was taken first.
  - `cdk diff` showed only the image changing.
  - An R1–R4 rehearsal on a restored copy applied migrations 028–031 and C003, and the 1.6.9 image still ran on the migrated copy.
  - The deploy rolled out as task definition `:19`. `/api/health` reports 1.7.0, and the release gates are all satisfied.
- Open:
  - The owner pushes tag `v1.7.0` on `7af3407`; CI then signs and publishes the APK.
  - P8 handset smoke checks, which need the owner's handsets.
- Rollback: task definition `:18`.
- After 1.7.0: see "Update, 20/12/2026" in `docs/plans/WORKPLAN-2026-12-19.md` (#121).

### 20/12/2026 · Codex's fourth round on #112: bay positions follow the kerb

- Codex P2 on 85a96b2: an edit kept the imported `bayPoints`, which `kerbPoints` puts first, so an edited kerb stayed at its old place on the handset.
  - Fix: the new `bayPointsOf` in `src/lib/kerbForm.ts`. Positions are dropped when the street, cross streets (either order) or side change, and kept only for bays the list still has.
  - Test: in `tests/kerbForm.test.ts`; it fails without the fix.
- Checked: typecheck; Vitest 1,819; both builds; smoke:console-next.
- Next: the fifth Codex review. Then, as the owner said, merge and release. The deploy needs the owner's AWS sign-in (`aws login --remote` link).

### 20/12/2026 · Codex's third round on #112: one P1 and two P2 fixed

Codex re-reviewed c4435c0. Each fix has a test that fails without it.

1. **P1, "PZ at all other times".** It is worked out from the restrictions, but an edit kept the old hours. Shortening a 2P to 17:00 left the permit zone starting at 18:00, so 17:30 had no rule.
   - Fix: `buildKerbList` works the hours out again from the saved restrictions when every permit-zone control is "all other times", as the handset list form does. Hours entered on their own are kept.
2. **P2, payment check.** It ignored the meters' saved links, so removing a zone's only meter passed.
   - Fix: a new `paymentProblem` runs on the payment as it will be saved. The form gets `basePayment`, and the server's `kerbChecks` checks the built list (422 `kerb`).
   - Test: also in `server.test`.
3. **P2, stale list after a publish or merge.** An opened list stayed cached after a file publish or a merge.
   - Fix: `refreshLists` (`listLogic.ts`) marks every opened list stale along with the table; ListsPage and MergeLists use it.
   - Test: `consoleListLogic.test`, with a real QueryClient.

Checked: typecheck; Vitest 142 files, 1,818 passed; both builds; smoke:console-next, sign-in, backend and console-lists.

Next: the fourth Codex review. If CI and Codex are both clear, the owner said (20/12) to merge and go on to the release.

### 20/12/2026 · Codex's second round on #112: three P2 findings fixed

Codex re-reviewed 4fa8fbd. Three P2 findings, each fixed with a test that fails without the fix:

1. **Meter links reset on payment edits.** Changing any payment number on a kerb list rebuilt every meter with empty links, which means a whole-segment meter, so a sign started accepting another area's meter.
   - Fix: `paymentOf` (`src/lib/kerbForm.ts`). A meter already on the list keeps the numbers it pays for that the list still has (pruned with `prunePaidBy`, as the handset list form does). A new meter pays for the whole segment.
2. **Lists saved before space types.** Opening such a list defaulted meter and ticket signs to `timed`, and saving rewrote them.
   - Fix: `draftFromList` now uses `spaceTypeOf` (the sign text), as the handset editor does.
3. **Sign-off did not end the old Roster tick.** A roster-only member ticked in the old console stayed on duty after a sign-off, so `softCode1Recipients` kept choosing them.
   - Fix: `signOff` (`server/duty.ts`) deletes today's `shifts` tick and audits `shift_removed` with `reason: 'sign_off'`.
   - Test: in `tests/identity.test.ts`.

Checked: typecheck; Vitest 142 files, 1,815 passed; server:build; console:build; smoke:console-next; smoke:sign-in; smoke:backend.

Next: Codex's third review and CI; then the owner's go-ahead to merge.

### 20/12/2026 · Version 1.7.0; PR #112 ready for review; Codex's two P1 findings fixed

- `Version 1.7.0` (2526301) changes `package.json`, `package-lock.json` and `versionName`, at the owner's choice of 1.7.0. #112 is the last PR before the release.
- #112 was marked ready for review on the owner's yes. Codex reviewed 2526301 and found two P1 issues; both are fixed:
  1. **Sign-out kept the last sign-in's data.** Query keys name no account or branch, and an opened list is cached with `staleTime: Infinity`. So after signing out and in again, possibly to another branch, the old list showed without asking the server.
     - Fix: `auth-context.tsx` cancels and clears the query cache at sign-out and at sign-in.
     - Test: a smoke step opens a list, signs out and in, opens it again and checks it is fetched afresh. It fails without the fix.
  2. **A sign kept old payment numbers.** When an edit changed a list's EasyPark areas or PayStay zones, a sign kept its old `paidBy`, so `paymentFor` found nothing and the handset missed valid payments.
     - Fix: `restrictionOf` in `src/lib/kerbForm.ts` prunes `paidBy` against the rebuilt payment (`prunePaidBy`), as the handset list form does.
     - Test: in `tests/kerbForm.test.ts`; it fails without the fix.
- Checked: typecheck; Vitest 142 files, 1,813 passed; server:build; console:build; smoke:console-next; smoke:sign-in.
- Next: Codex's re-review of the new head, and CI; then the owner's go-ahead to merge, followed by the deploy and the release gates. The owner pushes the tag.

### 20/12/2026 · Release scope agreed with the owner; the console message moved off the save bar

- Owner's answers, 20/12/2026:
  - This release is WS1 (PR #112). The new console stays at `/console/next/`; the `/console/` switchover waits for a later release.
  - `PLATEWATCH_HANDSET_SIGN_IN` stays off in this release's APK.
  - The message covering Save is fixed.
- WS2–WS4 were checked at the owner's request.
  - The owner answered their requirement questions on 18/12, recorded as decisions 4–8 in README.
  - Decisions 9–11 (drawer actions, KPI tiles, sightings layer) were "agree in principle, more detail".
  - No screen designs for them exist or were approved: only the nav, Reports and kerb form designs are in `ws1/designs/`. They need designs first and are not in this release.
- Fix: the console's message (toast) now shows at the top centre, under the header, and lets clicks through (`components/ui.tsx`). Before, it sat bottom right over the sticky Save / Publish bars for 4 seconds.
  - The smoke checks that the message after publishing does not cover the kerb form's save bar, then clicks Save at its position.
- CI passed on c409ce0 (test, backend, infrastructure, apk).
- Checked: typecheck; Vitest 142 files, 1,812 passed; server:build; console:build; smoke:console-next.
- Next: Codex review of #112, then merge and the release when the owner asks.

### 20/12/2026 · E (part 2): the console kerb list form, built to the approved designs

- `console-app/src/features/lists/KerbForm.tsx` is one form for both uses, with the fields of the handset's `listForm.ts` and the checks in `src/lib/kerbForm.ts`:
  - street segment (From is the east or south end), parts, bays, road segment ID and the list name from the segment;
  - enforcement area and the two "no restrictions" flags;
  - restriction rows: sign code, allowance (from the code unless typed), days with All day, HH:MM hours, grace, space type, and notes on the row's own line;
  - paid parking, linked permit lists and map position.
- Report fields prefilled from a report have a gold outline while they keep the report's value.
- Layout:
  - On wide screens each restriction row is one table line. Notes moved to their own line under the row, because the design's single line has no room left for them at this width.
  - Below that, rows are two-column cards. On a phone the report sits above the form.
- Publish: "Publish list…" in the report drawer (`ReportsPage.tsx`, beside Link and Close) opens `/reports/:id/publish` (`PublishFromReport.tsx`). The report's photo, note, officer, time and Map link are beside the form, and "Start from where the report was made" is ticked. Publishing opens the new list in the edit form.
- Edit: `ListEditor.tsx` shows `KerbEdit.tsx` to managers. It has the list's facts (published, scanned today, reports) and its own trail beside the form, and handles `changed` (Reopen) and `duplicate_name` (Open the other list). Others still see the read-only details, with new wording.
- Input text shows in capitals: the CivicMAPS stylesheet's owner rule (all text entry after sign-in is uppercase), as everywhere in the console.
- Observation: a toast sits over the bottom-right Save button for its 4 seconds. The smoke clicks in the page; to raise with the owner if it bothers users.
- Smoke (`smoke-console-next.mjs`): a third made-up report goes from Publish list… to the prefilled form (gold fields, note beside it) to the sign code required. Then it checks the name from the segment, the phone layout (report first, no sideways scroll), the publish (placed at the report, "1 linked"), an edit saved and stored, and the report marked "Published · <name>".
- Tests: `tests/kerbForm.test.ts` (10).
- Checked: typecheck; Vitest 142 files, 1,811 passed; server:build; console:build; smoke:console-next; smoke:sign-in.
- Next: update PR #112's title and body. The remaining items need the owner (see Outstanding work).

### 20/12/2026 · E (part 1): server routes for the kerb list form

- New shared module `src/lib/kerbForm.ts`, used by the server now and by the console form next. It holds the form draft, `kerbProblems` (the handset's checks), `buildKerbList`, `draftFromReport` / `draftFromList`, `directionProblem` and `kerbKey`.
- `buildKerbList` rules:
  - The list is named from the segment.
  - Fields the form does not show are kept: bay points, signs without an allowance, the release IDs and which meter pays which zone (the payment is kept unless its numbers change).
  - End points are kept when the streets are unchanged, swapped when From and To are swapped, and dropped otherwise.
- `server/lists.ts` (managers only, one transaction each):
  - `POST /api/console/lists/kerb {kerb, reportId?}` publishes a new system list. With `reportId`, the open report is marked published (status, `published_list_id`, `resolved_by`/`resolved_at`) and `report_published` is written to its trail, beside `list_published` on the list. With "start at report" ticked, the list starts at the report's location (decision 3f).
  - `PUT /api/console/lists/:id/kerb {kerb, baseUpdatedAt}` edits a kerb list (`changed` if it moved on since it was opened).
  - Checks on both: the same kerb (street, cross streets in either order, side, part) is refused (`duplicate_name`); where both end points are known, From must be the east or south end (`direction`); linked permit lists must exist.
- `GET /api/console/lists/:id`: kerb lists are now `editable` for managers, with `facts` (scans and officers today, linked reports). New `GET /api/console/lists/:id/audit` returns the list's own trail.
- Tests: `tests/kerbForm.test.ts` (9); `tests/server.test.ts` "decisions 3e and 3f…".
- Checked: typecheck; Vitest 142 files, 1,811 passed; server:build; console:build; smoke:console-next.
- Next: E part 2, the console form (ListEditor kerb view; Publish list… in the report drawer) and its smoke step.

### 20/12/2026 · Camera smoke runs on a fixed clock: noon in Melbourne (owner: "Fix the test")

- `scripts/smoke-test.mjs`: every app page gets `pinClock`, which shifts `Date` (and GPS fix timestamps, which the browser stamps on the real clock) to noon in Melbourne on the current day. The clock still ticks from there. Node-side "today" uses the same clock (`appNow`). The fake camera page is not pinned. `SMOKE_REAL_CLOCK=1` keeps the real clock.
- Why: the steps that move timings back up to 4 hours crossed local midnight between 00:00 and about 04:05 AEDT (see the two entries below).
- Proof: at about 12:05 AEDT, 64/64 checks passed. A throwaway copy pinned at 01:30 failed at `comparison`, as the night runs did. One pinned at 22:00 (a 10-hour shift) passed 64/64.
- Checked: typecheck; Vitest 141 files, 1,801 passed; server:build; console:build; smoke:console-next; smoke 64/64.
- Next: confirm CI is green on this commit, then E (the kerb list form).

### 20/12/2026 03:30 AEDT · Camera smoke window is 00:00 to about 04:05 AEDT, not 03:00

- CI on 792410a: `backend` and `infrastructure` passed, so the sign-in smoke fix works in CI. `test` failed at 00:32 AEDT, in the camera smoke at `comparison`, which is the known window. Failed jobs re-run at 03:16 AEDT (run 50493322996).
- Local `npm run smoke` at 03:16 AEDT passed steps 1–59, then failed at the segment alarm (`[data-list=smoke-alarm]`, about line 2381). Same cause: the alarm step backdates a timing by its allowance plus 1 minute. That allowance is 240 min, because the earlier disability step doubled it from 2P. So before about 04:05 AEDT the timing starts the previous day and has already closed at midnight.
- So the camera smoke cannot pass between 00:00 and about 04:05 AEDT. Every backdating step in `smoke-test.mjs` has this fault (also at about line 2562).
- Waiting for the owner: fix the smoke by pinning its browser clock to a fixed daytime (recommended), or only run CI outside the window. E starts after the owner's answer.

### 20/12/2026 · CI failures explained; sign-in smoke follows decision 3g

- **Sign-in smoke (regression, fixed):** `scripts/smoke-handset-sign-in.mjs` still expected the old branch-wide Audit list. Step 15 now checks that Audit opens blank, then searches for and picks officers 4471 (`pin.reset`, `login.email`, `device.claimed`), 4472 (`login.device_refused`) and 4473 (`account.disabled`), expecting each event in that person's trail.
- **Camera smoke (pre-existing, test only; not this branch):** `scripts/smoke-test.mjs` moves timings back in time: 2h05m at step 24 (overstay) and 3h at the EXPIRED step. A timing closes at local midnight (owner rule of 11/12/2026, `timingWindowEnd`), so between **00:00 and about 03:00 AEDT** the moved timing falls into the previous day:
  - step 24 shows no comparison;
  - the EXPIRED step finds the timing closed.
  Reproduced locally at 00:27 AEDT. With the browser on Auckland time (02:29 there), step 24 passed and the 3-hour step still failed, as the cause predicts. `smoke:backend` passed at 00:26 AEDT.
- Proposed fix (owner to choose): pin the smoke browser's clock to a fixed daytime, or accept that the smoke cannot pass between 00:00 and 03:00 AEDT and re-run CI outside that window.
- Checked: typecheck; Vitest 141 files, 1,801 passed; build, server:build, console:build; smoke:sign-in, smoke:backend, smoke:console-next passed; smoke (camera) fails only in the window above.
- Next: re-run CI after 03:00 AEDT; then E (the kerb list form) once the owner has heard these findings.

### 19/12/2026 · Person trail: About them / By them, with a type filter (decision 3h)

- Server: `GET /api/console/staff/:id/audit?view=by` returns what the person did themselves. These are events whose actor is `Name (id)` from the console, or `officer <number>` from their handset, on any record. `view=about` (the default) is the existing trail about them; any other view is 400. Same access as before: console roles only, own branch.
- Console: `StaffTrail` in `features/audit/PersonTrail.tsx` holds the "About them / By them" switch, used on the Audit page and in the Roster trail drawer. "By them" lines show the record (type and id) in place of who acted. Each view has a type filter (`actionCounts` in `auditLogic.ts`), which resets when the view changes.
- Tests: `tests/server.test.ts` "decision 3h…"; `tests/consoleAuditLogic.test.ts` (actionCounts). The smoke checks the type filter, and that the supervisor's "By them" view shows the reports they closed and published.
- Next: E, the kerb list form.

### 19/12/2026 · Audit page opens blank (decision 3g)

- Owner answers: kerb form designs approved and the report location is the start position (3f); the Audit page opens blank (3g). Recorded in README.md.
- `console-app/src/features/audit/AuditPage.tsx` no longer lists recent events. It shows a "Find a person: name or officer number" box only. Matches appear once something is typed; picking one shows that person's `PersonTrail` (`/api/console/staff/:id/audit`), opened. "Choose another person" clears it. The roster is fetched only once something is typed.
- `auditLogic.filterAudit` and `entityCounts` are now unused by the page; they are kept with their tests. `GET /api/console/audit` stays for the current `/console/`.
- Smoke: Audit opens blank; typing "demo officer" and picking O1 shows O1's trail, newest first.
- Checked: typecheck; Vitest 141 files, 1,799 passed; console:build; server:build; smoke:console-next.
- Next: E, the kerb list form (approved).

### 19/12/2026 · E: kerb list form designs sent to the owner (not built)

- `docs/plans/console-2027/ws1/designs/kerb-form-mock.html` (`?m=edit`, `?w=phone`, `?t=dark`) and its PNGs: kerb-form-publish-desktop, kerb-form-edit-desktop, kerb-form-publish-dark, kerb-form-publish-phone. All made-up data.
- One page form in two uses. Publish list opens from a report, with fields prefilled from it (gold outline) and the report's photo, note and officer beside it; on a phone the report sits at the top. Edit opens from Kerb lists, with the list's facts and trail beside it.
- Sections follow the handset's `listForm.ts`: street segment (cross streets east or south end first), enforcement area and the two "no restrictions" flags, parking restrictions as rows, paid parking, linked permit lists, and map position.
- Open design question: may a list published from a report start at the report's location until the council position replaces it?
- Waiting for the owner's approval before building. To build: a server route to publish one kerb list from the console, which marks the report published in the same transaction.

### 19/12/2026 · C (part 2): console Lists › Reports page

- The owner answered the open question: one form. The console list editor's read-only kerb view becomes an editable kerb form. It edits a kerb list and, prefilled from a report, publishes a new one. Approved to proceed; design first (task E).
- New `console-app/src/features/reports/`:
  - `reportLogic.ts`: filters (Open, Published, Closed, All), counts, side and cross-street text, other reports of the same kerb (street names normalised, cross streets in either order), outcome line, close checks, and link candidates (published lists, same street first).
  - `ReportsPage.tsx`: the approved design. Status shows only under All. A drawer holds the photo, details, outcome, other reports of the same kerb and the report's own trail. Managers get "Link published list…" and "Close…" on open reports.
- Nav: Lists has three tabs, Kerb lists, Tagged vehicles and Reports. The tab count is `reports_open`.
- Tests: `tests/consoleReportLogic.test.ts`; `tests/consoleNav.test.ts` checks the Lists tabs.
- `scripts/smoke-console-next.mjs` seeds two made-up reports. It closes one (Other needs a note) and links the other to a published kerb list. 15 pages now open from the nav.
- Checked: typecheck; Vitest 141 files, 1,799 passed; console:build; server:build; smoke:console-next.
- Next: E. Design the editable kerb form (edit, and Publish list from a report with the photo beside it), send it to the owner, then build. It needs a server route to publish one kerb list from the console and to mark the report published.

### 19/12/2026 · C (part 1): report outcomes on the server

- The owner approved both report designs (decision 3d). Publishing from a report must not need a file upload.
- Migration `031_report_resolution.sql`:
  - new columns `resolved_at`, `resolved_by`, `published_list_id`, `close_reason`, `close_note`;
  - status limited to open, published or closed.
- Routes in `server/app.ts` (managers only):
  - `POST /api/console/restriction-reports/:id/link {listId}` takes a live system list only; anything else is 422.
  - `POST /api/console/restriction-reports/:id/close {reason, note}`, with reasons in `REPORT_CLOSE_REASONS`; `other` needs a note.
  - Both answer 409 once a report is settled, and 404 for an unknown report.
- `GET /api/console/restriction-reports/:id/audit` (console roles) returns the report's own trail, `{ audit }` as for a person. `report_received` is written once when the handset's report first arrives, as `officer <number>`.
- `GET /api/console/restriction-reports` adds the outcome fields, `publishedListName` and `closeReasons`. `/api/console/summary` adds `reports_open`.
- Test: `tests/server.test.ts` "decision 3c: a manager links a report…".
- Checked: typecheck; Vitest 140 files, 1,794 passed; server:build.
- Open question to the owner: can the existing console list editor also publish a new kerb list, or is a separate form needed? Today it shows kerb lists read-only; the restriction fields are in the handset's `src/ui/views/listForm.ts`.
- Next: the console Reports page (Link and Close), then Publish list once the form is agreed.

### 19/12/2026 · B and C designs sent to the owner; B screen built, waiting for approval

- B, handset: "Report a missing list" card on Add list (`src/ui/views/home.ts`, `type-report-missing`). It opens `#/report-list` (`missingListView` in `src/ui/views/reportRestrictions.ts`).
  - Fields: Street; From and To (hints "East/south end" and "West/north end", the council direction); Suburb (optional); side; sign photo (required); note.
  - It saves through `buildMissingListReport` and the outbox.
  - **Not yet approved by the owner.** Change it to match their answer.
- C, console Reports page: mock only (`ws1/designs/reports-mock.html`, PNGs `reports-*`). It is a third tab under Lists with Open, Published, Closed and All filters. Status shows only under All, so it doesn't repeat the filter.
  - The drawer shows the photo, details, other reports of the same street, the record's audit trail, and three actions: Publish list…, Link published list…, Close… (reason and note).
- Question to the owner: "Publish list…" needs a kerb-list form in the console (restrictions, hours, days). Today kerb lists come only from the kerb release file. Either build that form, or start with "Link published list" and Close.
- Designs: `ws1/designs/missing-list-handset-*.png`, `reports-*.png`. Made-up data only.
- Checked: typecheck; Vitest 140 files, 1,793 passed.
- Next: the owner's answer, then the C server routes (close, link, publish), the page and smoke checks.

### 19/12/2026 · B (part 1): missing-list reports, server and handset logic, no screen yet

- Migration `030_missing_list_reports.sql`:
  - `restriction_reports.kind`: 'restrictions' or 'missing_list';
  - `list_id` and `listed_side` may now be null;
  - a check requires them for 'restrictions'.
- `PUT /api/restriction-reports/:id` takes `kind: 'missing_list'`, which needs street, both cross streets, side and photo, and no list. `GET /api/console/restriction-reports` returns `kind`.
- Handset (`src/lib/restrictionReport.ts`):
  - `buildMissingListReport` checks the street, both cross streets and the photo;
  - `missingListReports()` lists them;
  - `reportJson` leaves out the list fields;
  - backups keep the kind (`src/lib/backup.ts`).
- Tests: `tests/server.test.ts` "decision 3c: a missing list…", `tests/restrictionReport.test.ts` "missing-list report", `tests/backup.test.ts` "restores a missing-list report".
- Checked: typecheck; Vitest 140 files, 1,793 passed; server:build.
- Next:
  - designs for the B handset screen ("Report a missing list" from the Lists screen) and the C console Reports page go to the owner together;
  - build both after approval.

### 19/12/2026 · A: handset lists stay on the handset once sign-in is on (decision 3c)

- Server:
  - New config `listsLocal` (`server/app.ts`), set in `server/main.ts` from `PLATEWATCH_HANDSET_SIGN_IN=on` when accounts exist.
  - With it on, the EnforcementMAPS list rules apply whatever `PLATEWATCH_LIST_MODE` says.
  - `PUT /api/lists/:id` refuses every handset write with 403 `lists_local`.
  - `/api/devices/me` and `GET /api/lists` report `listsLocal: true`.
- Handset (`src/lib/backend.ts`):
  - The profile's `listsLocal` is stored per server (`backendListsLocal`).
  - `listGoesUp(list, mode, local)` is false for every list when it is on.
  - Queued list changes are dropped from the outbox, not sent. The first-sync seed is skipped.
  - A `lists_local` refusal stores the flag and drops the change.
- Handset list screen: an officer's own list shows a grey "This handset only" tag (`handset-only-tag`, new `phone` icon).
- Tests: `tests/server.test.ts` "decision 3c…" and `tests/listSync.test.ts` "decision 3c…". Both fail without the change.
- Checked:
  - typecheck;
  - Vitest 140 files, 1,789 passed;
  - server:build;
  - smoke:sign-in and smoke:backend.
- Next: B, "Report a missing list" from the handset Lists screen.

### 19/12/2026 · Lists are published from the console (decision 3c)

- Owner rule: lists are added only through the console (management). The app is for field work. Once handset sign-in is on, a list an officer makes stays on that handset only. Missing lists are reported from the app.
- This commit: decision 3c in `README.md`. Both consoles' kerb-list notice no longer says restrictions "are edited on a handset".
- Checked: `npm run typecheck`, `npm run console:build`.
- Plan approved by the owner, in this order (each its own commit):
  - **A.** Handset: officer lists are not uploaded once sign-in is on (`listGoesUp` in `src/lib/backend.ts`). Server: `PUT /api/lists/:id` refuses handset writes when sign-in is on. The list screen says "Kept on this handset only".
  - **B.** Handset: "Report a missing list" on the Lists screen, not only on placeholder segments. Same report and outbox. The server accepts a report with no list.
  - **C.** Console: Reports page under Lists (managers). Design to the owner first, then build: photo, location, officer, Publish list / Close with reason, both on the record trail.
- Next: A.

### 19/12/2026 · One person's audit trail, with the CommandMAPS tiers

- The owner asked for the per-person trail with CommandMAPS's permission tiers (`officers.routes.ts` `GET /:id/audit`): every console role may read it, officers may not; read-only roles (dispatch) only in their own branch.
- Server:
  - `GET /api/console/staff/:id/audit` (`CONSOLE_ROLES`): staff on this branch's roster only, so 404 otherwise. It returns branch events about them (duty, patrol area, staff saves) plus, when they have an account, `identity.accountAudit`.
  - `GET /api/console/accounts/:accountId/audit` (compliance lead): the account's council-wide trail, with this branch's events for it.
  - `identity.accountAudit(councilId, accountId, limit)`: what was done to the account (entity `account`, entity_id = the account) and their own sign-ins, unlocks and handset claims (account_id = the account, entity '' or 'device'). It leaves out what they did to others.
  - New config hook `Config.accountAudit`, wired in `main.ts`.
- Console:
  - `features/audit/PersonTrail.tsx`: the collapsed "Audit trail (N)" line, as in the CommandMAPS Directory, plus `AuditTag` and `TONE`, now shared with the Audit page.
  - The Accounts detail shows the account's trail.
  - Roster rows have an **Audit** button for every console role. It opens `components/Drawer.tsx`, the first WS1 shared part: Escape, close button or shade closes it, and focus returns.
- Tests:
  - `tests/identity.test.ts`: dispatch (legacy staff), supervisor, officer refused, another council 404, lead by account, and the lead's own trail leaves out accounts they created.
  - smoke:console-next: the Roster drawer trail. smoke:sign-in: the account trail after the PIN reset.
- Checks: Vitest 140 files / 1,787 passed, builds, smoke:console-next, smoke:sign-in, smoke:backend, smoke:console-lists.
- **Owner direction, received during this work:** the branch-wide Audit list is not suitable for record keeping. See README decision 3b. The Audit section is to be reworked around individual records, awaiting the owner's answers. Service requests get their own searchable trail when they come to PlateWatch.

### 19/12/2026 · Duty: an officer's own handset actions are audited as the officer

- Before this, Code 2, Code 26 and sign-off from the officer's own handset were audited with actor "system", because a handset request carries no console staff member.
- `server/app.ts` `audit(...)` takes an optional `self { actor, role }`, used only when no console staff member is on the request. In `server/duty.ts`, `me()` returns `self` (name, staff id and staff role), and `signOn`, `signOff` and `code26` pass it on. Radio and console paths are unchanged.
- Test: in `tests/identity.test.ts` (Code 2 and Code 26 test), the officer's own rows have actor "Officer 4471 (…)" and role officer. It failed before the fix.
- Checks: typecheck, Vitest 140 files / 1,786 passed, server:build, console:build, smoke:sign-in, smoke:console-next, smoke:backend.

### 19/12/2026 · Navigation built as approved

- The owner approved the designs on 19/12/2026, with one caveat. "Payments" stays for now, but the section is to be renamed for the notice's life cycle after issue (reviews, court, payment), and Payments will become one page inside it. See README decision 3a.
- `app/nav.ts`: `SECTIONS` (Live, Enforcement, Payments, Lists, Staff, Audit), `sectionOf`, `sectionPages`. 701 / 702 moves to Enforcement. The labels "Kerb lists" and "Audit trail" are new. Route keys are unchanged.
- `components/AppShell.tsx`: section links (`data-section`, `aria-current`, counts summed) and a page-tab strip (`data-testid=section-tabs`, `data-tab`), with no strip for a one-page section. The phone menu lists every page by section. `GroupMenu` is removed.
- `features/auth/roles.ts`: `isManager` and `isLead` in plain TS, so the nav and its test don't need React. `auth-context` re-exports them.
- Tests: `tests/consoleNav.test.ts`. smoke:console-next now walks every section and tab.
- Checks: typecheck, Vitest 140 files / 1,786 passed, server:build, console:build, smoke:console-next, smoke:backend, smoke:console-lists, smoke:sign-in.
- Next: workplan step 5, the `/console/` switchover (needs the owner's yes), then WS2.

### 19/12/2026 · Navigation screen designs, awaiting the owner's approval

- Designs in `docs/plans/console-2027/ws1/designs/`: `nav-desktop-light.png`, `nav-desktop-dark.png` (1440 px), `nav-phone-light.png`, `nav-phone-menu-dark.png` (412 px), with the mock-up `nav-mock.html`. All data is made up.
- Proposal: the CommandMAPS top bar (flat sections, icon + name, counts), with the section's pages as tabs below it. No dropdowns. Sections: Live (one click) · Enforcement (Infringements, To post, Sightings, 701 / 702) · Payments (Review requests, Online payments, Pay portal, Paid sessions (test)) · Lists (Kerb lists, Tagged vehicles) · Staff (Roster, Duty, Devices, Accounts) · Audit (Audit trail). On the phone, the menu button opens every page grouped by section.
- **Nothing is built until the owner approves.** Once approved: `GROUPS` in `console-app/src/app/nav.ts` and the header in `components/AppShell.tsx`. Keep the route keys, because old `#tab` links map onto them.

### 19/12/2026 · Audit: who by name, "code 2" spaced

- `actorName()` in `auditLogic.ts` drops the record id the server adds in brackets ("Demo Lead (6a42…)" → "Demo Lead"). The full actor stays in the tooltip and in search.
- `actionLabel()` spaces code numbers: "duty code 2 · handset", "duty code 26".
- Tests: `tests/consoleAuditLogic.test.ts` (4). Checks: typecheck, Vitest 139 files / 1,784 passed, builds, smoke:console-next, smoke:sign-in.
- Still open: an officer's own handset sign-off is audited as "system" (`server/duty.ts`, device path).
- Next: workplan step 4, navigation screen designs for the owner's approval.

### 19/12/2026 · Audit: the compliance lead also sees the council's sign-in and account events (server)

- `GET /api/console/audit` now adds, for the **compliance lead only**, the council's events from the control schema's log (newest 300, merged by time with the branch's 300). These are `login.*`, `password.*`, `pin.reset`, `account.*`, `grant.*`, `device.claimed`, `unlock.*` and `context.*`. Accounts belong to the council, so team supervisors keep seeing their branch's events only. The old console's Audit tab reads the same route and gets them too.
- **Wiring:**
  - `identity.councilAudit(councilId, limit)` reads the log for one council;
  - `Config.councilAudit` in `server/app.ts`;
  - `server/main.ts` passes each context's council.
  - A server without accounts is unchanged.
- **Test:** `tests/identity.test.ts`, "the compliance lead's console audit adds the council's sign-in and account events". It fails without the change. It checks:
  - the lead sees `account.created`, `password.changed` and `login.badge_refused`;
  - the lead does not see another council's event;
  - events are newest first;
  - a team supervisor sees none of them.
- **Smoke:** `smoke:sign-in` step 15. After the console steps, the lead's Audit shows `pin.reset`, `account.disabled`, `device.claimed` and `login.device_refused`.
- **Console:** "duty code2" (back to Code 2 from Code 26) is now green, like sign-on.
- **Seen, not changed:** an officer's own sign-off from the handset is logged by the branch as actor `system` (the device path has no console staff row). Worth recording the officer instead; that is a server follow-up for `server/duty.ts`.
- **Checked:**
  - typecheck;
  - full Vitest on PG16 (139 files, 1,783 passed);
  - server:build and console:build;
  - smoke:console-next, smoke:backend, smoke:console-lists and smoke:sign-in (15 steps).
- **Next (WORKPLAN step 2.3 onward):**
  - Shared parts as WS2–WS4 need them.
  - Navigation screen designs for the owner's approval.
  - The `/console/` switchover (owner yes), which also removes the shift tick fallback.

### 19/12/2026 · Step 3: Audit (CommandMAPS Audit Trail layout)

- `features/audit/AuditPage.tsx` at `/audit` (team supervisors and the compliance lead), logic in `auditLogic.ts`, tests in `tests/consoleAuditLogic.test.ts`.
- **Layout:** as the CommandMAPS Audit Trail (`commandmaps/src/features/audit/AuditPage.tsx`).
  - A type filter (record types present, with counts), plus a search over who, action and record.
  - One line per event: a coloured action tag (`duty sign on · radio`), the record type, the record id (whole, not cut to 8 characters as CommandMAPS does), and "by Name (id) · role — time".
- **Tag colours:**
  - red: refused, failed, void, sign-off, removed, deleted;
  - amber: requests, resets, Code 26, merged, edited;
  - green: approved, claimed, sign-on, enabled, posted;
  - blue: created, issued, published;
  - grey: anything else.
- **Data:** `GET /api/console/audit`, the branch's latest 300 events, unchanged. Sign-in, PIN and account events (`login.*`, `pin.reset`, `account.*`, `device.claimed`) go to the control schema's log and are not in it yet. That is the next commit (server).
- **Smoke:** `smoke:console-next` opens Audit after the radio calls. It checks that the radio Code 2 is listed with who logged it, then the type filter and search.
- **Checked:** typecheck; full Vitest on PG16 (139 files, 1,782 passed); server:build; console:build; smoke:console-next.

### 19/12/2026 · Step 3: Accounts (CommandMAPS Directory layout), and main merged with PR #120

- **Merged `main`** (afa57ab) with PR #120 (handset sign-in screens) and #119. Conflicts were in `package.json` and `.github/workflows/android-apk.yml` (both `smoke:console-next` and `smoke:sign-in` are kept, each with its database URL).
- **Accounts** (`features/accounts/AccountsPage.tsx`, logic in `accountsLogic.ts`, tests in `tests/consoleAccountsLogic.test.ts`), compliance lead with an account session only, as before.
  - **Owner (19/12/2026):** model it on the civicmaps-preview console. It follows the CommandMAPS Directory (`commandmaps/src/features/directory/DirectoryPage.tsx`).
  - **Right:** the directory. It has a search (name, number, email, team), "+ New account", and the groups Management (compliance lead, dispatch), Supervisors and Officers. Each card shows the name, number · team, the role badge (CL/DSP/TS/OFC), and live duty (CODE 2 / CODE 26 from `/api/console/duty`, where CommandMAPS shows ONLINE) or DISABLED.
  - **Left:** the chosen account. The header reads "OFFICER 4471 / Name"; the details are Email, Officer number, Role, Team, Status, Last email sign-in, Password, Handset PIN and Branches.
  - Actions: Reset password…, Reset PIN… (only when a PIN is set; D51), Branches… (grant and revoke), and Disable… or Enable.
  - Each reset or disable asks first in a red box, as CommandMAPS does. A temporary password is shown once in an amber box, never in an alert.
  - New account uses the same pane: name, officer number (required for officers), email, role, team and branches. The temporary password is then shown with Done.
  - Not ported: CommandMAPS's Update (editing details) and its per-person audit trail. There is no server route to edit an account. The audit trail can follow the Audit page.
- **Smoke:** `smoke:sign-in` now ends with the console as the lead. It checks:
  - the directory groups and 4472 on Code 2 by radio;
  - Reset PIN… on 4471, cleared on the server;
  - New account, refused without an officer number, then created; its temporary password signs in and must be changed;
  - Disable…, after which sign-in is refused;
  - search.
  It needs `npm run console:build` first. CI builds it.
- **Note:** text inputs show in capitals. That is the CivicMAPS rule in `colors_and_type.css` (`input:not([type=password]):not([type=email])`), as in CommandMAPS; the value is sent as typed.
- **Checked:** typecheck; full Vitest on PG16 (138 files, 1,779 passed); server:build; console:build; smoke:sign-in (14 steps); smoke:console-next; smoke:backend; smoke:console-lists.
- **Next:** Audit (all old Audit tab events plus `login.device_refused`, `device.*`, `pin.reset`, `duty_*:radio`), then the shared parts, navigation designs and the switchover (`docs/plans/WORKPLAN-2026-12-19.md`, PR #121).

### 19/12/2026 · Roster: no shift tick for anyone (owner decision D52)

- The owner confirmed the decision of 19/12/2026: the Roster's manual "On shift" tick goes with the Code 2 sign-on workflow. The earlier entry kept it for roster-only staff; that was wrong.
- **Roster:** Now shows every person's live duty, read-only (CODE 2, CODE 26, OFF). There is no tick, and `shift()` and its `POST /api/console/staff/:id/shift` call are gone from the new console.
- **Duty:** roster-only staff (no account) get the same radio actions: Code 2…, Code 26…, Sign off…. "Roster only" is gone.
- **Server** (`server/duty.ts`):
  - The radio routes no longer refuse staff with no account (`422 no_account`). Sign-off ends an account's sessions only when there is an account.
  - `ON_DUTY_SQL` counts a duty session for anyone.
  - **Transitional:** a roster-only member ticked for today in the *old* console still counts, so live soft Code 1 routing is unchanged while the old console is the one in use. `/api/console/duty` returns `shiftTick`, and the new console shows such a row as "ON SHIFT (old console)".
  - Remove the tick from `ON_DUTY_SQL`, the `shifts` route and the old console's checkbox at the switchover (WORKPLAN step 6).
- **Checked:**
  - typecheck; full Vitest on PG16 (135 files, 1,759 passed); server:build; console:build.
  - smoke:console-next: no tick; O2 (no account) goes on Code 2 by radio and the Roster shows it.
  - smoke:backend; smoke:console-lists.
  - The tests fail without the change: identity "roster-only staff go on duty by radio" and consoleDutyLogic.

### 19/12/2026 · Merged main with PR #119 (no console change)

- PR #119 (server sign-in, D51/D52) is merged into `main` as ea988c7. This branch merged `main` (f233edc), so the #119 files drop out of this PR's diff.
- It brings the last #119 fix (93e22c7): a handset's sessions now end in the same transaction as its reassignment or release. The console's Devices "Reassign…" calls that route; nothing changes on the console side.
- The handset screens (PR #120) are not merged here. The console does not use them.
- Checked: typecheck; full Vitest on PG16 (135 files, 1,759 passed); server:build; console:build; smoke:console-next.
- Next: Accounts page (pinSet, Reset PIN…), then Audit. See `docs/plans/WORKPLAN-2026-12-19.md` for the rest.

### 19/12/2026 · Merged PR #119's review fixes (no console change)

- Brought in `claude/handset-sign-in-code2` up to 0d21ce4. It fixes three Codex findings:
  - a PIN lockout now needs email sign-in;
  - a handset session is valid only while that handset is assigned to its account;
  - a refused sign-in releases its transaction client before auditing (the control pool has two connections).
- Handset side (PR #120, 416acae): the unlock is re-checked while locked; a session restored with its setup unfinished needs email sign-in. Both PRs await Codex re-review.
- Next here: the Accounts page (pinSet, Reset PIN…), then Audit.

### 19/12/2026 · Console: Duty radio calls, Roster "Now", Devices assignment, top-bar Code 2 (D51/D52)

- **Merged `claude/handset-sign-in-code2` (PR #119, server)** into this branch for the D51/D52 routes. That merge also brings `main` up to d7a3bde. Once #119 merges, its files drop out of this PR's diff.
- **Duty** (`features/duty/DutyPage.tsx`, logic in `dutyLogic.ts`, tests in `tests/consoleDutyLogic.test.ts`):
  - Columns: Name, Officer, Team, Status (`CODE 2 · 07:02`, `CODE 26 · 12:30` with its note, `OFF since 16:00 yesterday`, `Roster only`), and Set by (Handset / Console / `Radio · name`).
  - Title: `Duty · N Code 2 · N Code 26`.
  - Dispatch, supervisors and the lead get per-row radio actions (Code 2… / Code 26… / Sign off…). Each opens an inline confirm, "Log Code 2 for Name (4471) by radio?", with an optional note, and calls `/api/duty/officers/:id/sign-on|code26|sign-off`.
  - The old Sign on / Sign off toggle is gone.
- **Roster:**
  - Account holders show their live duty under **Now** (CODE 2 / CODE 26 / OFF), read-only.
  - The shift tick stays only for roster-only staff (no account). They have no other way onto `ON_DUTY_SQL`, and the owner's complaint was about field officers. Ask the owner whether to drop it once every officer has an account.
  - The "On shift" filter is now "On duty" and follows the duty status.
- **Devices** (lead with an account session):
  - Officer becomes **Assigned to** (`Name · 4471` from `/api/accounts/handsets`).
  - **Reassign…** opens an inline picker (an account, or "No one (next sign-in claims it)"). It calls `/api/accounts/handsets/:keyId/assign`, which signs out that handset.
  - Non-leads see the registered officer number, as before.
- **Top bar:**
  - `Code2Button` in `AppShell.tsx` is shown to dispatch, supervisors and the lead with an account session.
  - Off: "Code 2" signs on with one tap. On: a green `CODE 2 · 07:02` chip.
  - Tapping the chip asks first, then signs off. That also ends the console session (D32), so it signs out.
- **Checked:**
  - typecheck; full Vitest (135 files, 1,758 passed); server:build; console:build.
  - `smoke:console-next` passed: the Roster Now with no tick for O1; a radio Code 2 with a note → Code 26 "meal" → sign off; the audit reads `duty_sign_on:radio, duty_code26:radio, duty_sign_off:radio`.
  - A one-off account-mode run (not committed) passed: handset claimed → Devices shows `Demo Officer · 4471` → reassigned to 4472, after which the officer's handset session gets 401 → top-bar Code 2 → Duty shows "Console" → the chip's sign-off signs out.
- **Next:**
  - Accounts page: show `pinSet`, with Reset PIN… calling `/api/accounts/:id/reset-pin`.
  - Audit page.
  - Then nav designs and the `/console/` switchover (owner yes).

### 19/12/2026 · Owner: handset sign-in screen (D51) and Code 2 (D52) recorded (no code)

- The owner asked for a PlateWatch sign-in screen. Each handset is assigned to one officer (government email + officer number). Code 2 stays a separate manual sign-on for safety compliance and Code 21 availability.
- **Answers** (in `docs/plans/WS4-live-location-map.md` as D51 and D52; D51 replaces D13's "No PIN"):
  - Email + password once a shift: sign-off or 14 h ends the session.
  - Idle under 15 min: device unlock. Idle 15 min or more: officer number + a 6-digit PIN (set by the officer, hashed on the server, 5 tries, a compliance lead can reset it).
  - Another officer signing in on an assigned handset is refused and audited. Compliance leads reassign handsets in Devices.
- **Updated designs sent for approval** (scratchpad `design/signin-code2.html`):
  - A–D handset sign-in: email + password; set PIN; device unlock; officer number + PIN.
  - 1–3 handset Code 2.
  - 4–6 console: Duty with radio actions, Roster without the tick, Devices with Assigned to and Reassign….
- **Build only after approval.** Server parts that exist (WS4 S1b): accounts, `POST /api/auth/login`, sessions tied to the device key, duty sessions. New: the PIN, the device-unlock check, refusing other officers, Code 26 with source and note, radio logging, `ON_DUTY_SQL` for officers.
- Meanwhile, console pages still to port: Audit, Accounts.

### 19/12/2026 · Owner's answers on Code 2 sign-on (no code)

- **Answers:**
  - Officers sign on with **Code 2 at handset sign-in**: a one-tap "Code 2 — Available" prompt with an optional note.
  - **Code 26** (on duty, unavailable) and **Sign off** are in Settings › Duty. A chip in the handset top bar shows the state.
  - The console Roster's manual **On shift tick is removed**. Roster and Duty show the live status read-only.
  - **Dispatch and supervisors log Code 2, Code 26 or sign-off by radio** from the console Duty page, with a note. It is audited and shown as "Radio · name".
- **Screen designs were sent to the owner for approval.** The source is in the session scratchpad (`design/code2.html`, not in the repo). Five screens: the sign-on prompt, signed on, Settings › Duty, console Duty, Roster.
- **Build only after approval.** Notes for the build:
  - The handset has no account sign-in yet; field handsets send `X-Officer-Number`. So the "sign-in" moment is opening PlateWatch while off duty.
  - Duty needs a device-authenticated path that finds the officer's staff row by officer number.
  - Duty also needs a Code 26 state and a source (handset / radio), with a note.
  - `ON_DUTY_SQL` and `server/safety.ts` must use duty for officers.
  - The `shifts` tick goes from the Roster page.

### 19/12/2026 · Step 3: Devices, and owner feedback on sign-on

- `features/devices/DevicesPage.tsx` at `/devices`, reading `GET /api/console/devices` every 10 s.
  - Columns as the old console: Key, Device, Officer, Status (hover shows who decided and when), Registered, Last seen. The title counts pending keys. Show All / Pending / Approved / Revoked with counts.
  - Supervisors and the compliance lead: Approve, and Revoke…, which now asks first, naming the handset and officer (revoking stops its notices being accepted). Both post `POST /api/console/devices/:keyId/decision`.
- **Smoke:** registers a third, pending key ("Smoke spare handset"), checks "· 1 pending", the Pending filter, Approve, and Revoke… with its confirmation. Screenshot `console-next-devices.png`.
- **Owner feedback (19/12/2026), not yet acted on:** "Having to manually check an on shift for a field officer is unrealistic and clunky. The sign on or Code 2 feature of civicmaps-preview was much more effective, a smoother more automated workflow and what was expected to be integrated."
  - In civicmaps-preview the officer signs on from the field app: a "Code 2 — Available" button (optional note, "You are now ONLINE", dispatch notified); Settings toggles Code 2 (signed on / off) and Code 26 (on duty, unavailable); dispatch can log a Code 2 for an officer from a radio call (`officer-status.routes.ts`, `officer.routes.ts`, `enforcementmaps-web/.../Code2Button.tsx`, `SettingsPage.tsx`).
  - PlateWatch already has duty sessions with handset routes (`/api/duty/me/sign-on|sign-off` in `server/duty.ts`), but the handset never calls them, and there is no Code 26. The Roster's On shift tick only stands in for staff without an account (`ON_DUTY_SQL`); it also decides which supervisors get Soft Code 1 alerts (`server/safety.ts`).
  - Proposed to the owner (awaiting answers): handset Code 2 / Code 26 / sign off, the console's Duty and Roster showing that status read-only, and the manual tick removed for officers. Screen designs first. Do not build it before the owner answers.
- **Checks:** typecheck, console:build, smoke:console-next, full Vitest on PG16 (134 files, 1,739 passed, 2 skipped), server:build.
- **Next:** the owner's answers on sign-on; meanwhile Audit, then Accounts (`/api/accounts`, compliance lead, needs identity mode).

### 19/12/2026 · Step 3: Duty

- `features/duty/DutyPage.tsx` at `/duty`, reading `GET /api/console/duty` every 10 s (active staff, signed-on first).
  - Columns: Name, Role, Team, Status ("On since HH:MM", plus "to HH:MM" when the officer declared an end; "Off"; "Roster only" for staff with no account). The title counts who is on ("Duty · 1 on").
  - Supervisors and the compliance lead get Sign on / Sign off for staff with an account (`POST /api/duty/officers/:id/sign-on|sign-off`), with a toast.
- **Smoke:** development auth has no accounts, so the smoke gives O1 one by SQL (`update staff set account_id = gen_random_uuid()`; there is no foreign key). It checks Roster only with no button for S1, Off for O1, signs O1 on (title "Duty · 1 on") and off. Screenshot `console-next-duty.png`.
- **Checks:** typecheck, console:build, smoke:console-next, full Vitest on PG16 (134 files, 1,739 passed, 2 skipped), server:build.
- **Next: Devices** (`VIEWS.devices` in `console.js`: approve / revoke handset keys). After it: Accounts (`/api/accounts`, compliance lead, needs identity mode), Audit.

### 19/12/2026 · Step 3: Roster

- `features/roster/RosterPage.tsx` at `/roster`, reading `GET /api/console/staff` every 15 s.
  - **Managers** (team supervisor, compliance lead) get the Add staff form (staff number, name, role, officer number, team, branch; branch defaults to the sign-in's). Typing a staff number already on the roster turns it into Update. Edit on a row fills the form. An update sends the record's own `active` flag, because the server would otherwise make an inactive record active again (the old console did that).
  - Each row: staff number, name (struck through when inactive), role, officer number, team, branch, patrol area, Today. Managers tick On shift (`POST /api/console/staff/:id/shift` with the day) and set an officer's patrol area in the row (`POST .../patrol-area`; Save shows only when it changed). Others see pills and labels.
  - Added: a search and Show All / On shift / Off with counts, kept while the console is open.
- **Logic:** `rosterLogic.ts` (`patrolLabel`, `patrolProblem` and `staffProblem` with the server's own checks, `formOf`, `filterStaff`), tested in `tests/consoleRosterLogic.test.ts`.
- **Smoke:** adds officer O2 (refused first without an officer number), ticks On shift and filters by it, refuses RPA 123 then saves RPA 9 for O1, and edits O2's team keeping the shift. Screenshot `console-next-roster.png`.
- Controls inside table rows use `inputClass` without `w-full` (`inlineInput`); with `w-full` they stretch across the cell.
- **Checks:** typecheck, console:build, smoke:console-next, full Vitest on PG16 (134 files, 1,739 passed, 2 skipped), server:build.
- **Next: Duty** (`VIEWS.duty` in `console.js`). After it: Devices, Accounts, Audit.

### 19/12/2026 · Step 3: Tagged vehicles

- `features/tags/TagsPage.tsx` at `/tags`, reading `GET /api/console/tags` every 10 s.
  - Columns as the old console: Plate, Tag (kind · where a permit applies · its number, state and dates · how it was added), Tagged, Officer, Status, and Remove… for supervisors and above.
  - Added: a search (plate whatever its spacing, or words in the tag, officer or removal) and Show Active / Removed / All with counts. Active is the default, so removed tags no longer fill the list. Both are kept while the console is open.
  - Removed rows show the time, the reason (console or handset), the note and who removed it.
  - Remove… opens a form in the row: reason, note, Remove tag / Cancel. Other needs a note; this is checked before sending, and the server checks it too. It posts `POST /api/console/tags/:key/remove`.
- **Logic:** `tagLogic.ts` (`tagLine`, `tagPlace`, `removalLine`, `filterTags`, `tagCounts`, `removalProblem`), tested in `tests/consoleTagLogic.test.ts`.
- **Smoke:** seeds three made-up tags through the handset API (`PUT /api/tags/:key`) and removes one on the handset. It checks the counts, the permit line, the plate search, the "Other needs a note" toast, the removal with a note, and both removal lines. Screenshot `console-next-tags.png`.
  - In development auth a handset removal reads "officer" with no number, because that route takes the officer from the sign-in identity. The old console shows the same; it is not a console bug.
- **Checks:** typecheck, console:build, smoke:console-next, full Vitest on PG16 (133 files, 1,735 passed, 2 skipped), server:build.
- **Next: Roster** (`VIEWS.roster` in `console.js`). After it: Duty, Devices, Accounts, Audit.

### 19/12/2026 · Step 3: Lists, part 5 of 5 (merge lists with the same name). Lists is done

- `features/lists/MergeLists.tsx` at `/lists/merge?ids=a,b`. The `merge` route sits before `:id`, so it ranks first. Use `mergePath(ids)` to link to it.
  - The page keeps the list with the most entries by default; you can choose another.
  - It shows a `checkOnly` preview: the result, what is deleted, entries that disagree, and a scanned-today warning.
  - Merge and publish then sends `keepId` and returns to Lists with a toast. The audit log keeps the merged lists in full, so a merge can be undone by publishing them again.
- **Where Merge… is offered:**
  - the banner "n list names are used more than once (e.g. A and B)", with Review and merge, which sets Show to Same name;
  - the Merge… button on Same name rows;
  - the editor's same-name warning (Merge these lists…, only when there are no unsaved changes);
  - the editor's `duplicate_name` save error (Merge them instead…).
- **Smoke:** the banner names COPP-RPA-9 and COPP-RPA-09. The editor of COPP-RPA-09 offers the merge. The preview keeps COPP-RPA-9 (1 entry), and the merge deletes COPP-RPA-09 and clears the banner. Screenshot `console-next-list-merge.png`.
- **Next: Tagged vehicles** (`VIEWS.tags` in `console.js`, `GET /api/console/tags`, Remove… with a reason and note for supervisors, `POST /api/console/tags/:key/remove`). After it: Roster, Duty, Devices, Accounts, Audit.

### 19/12/2026 · Step 3: Lists, part 4 of 5 (the list editor)

- `features/lists/ListEditor.tsx` at `/lists/:id`. List names on Lists link to it, and ‹ All lists goes back, asking first if there are unsaved changes. The filters are kept.
  - **Kerb lists:** street, cross streets, suburb, map position (`list-map-position`: "Set (both ends)" or "Not set"), PEA/RPA, signs and payment.
  - **Permit and hot lists:** name and notes, search, + Add entry, Edit and Delete per entry, Undo last delete, a warning for repeated plates with Keep one entry per plate, a warning when another list has the same name, and a save bar (Discard / Save and publish to all handsets).
  - **Save** sends `PUT /api/console/lists/:id` with `baseUpdatedAt`. `duplicate_entries` asks, then resends with `dedupe`. `changed` offers Reopen the current version. `duplicate_name` is shown; its merge button comes in part 5.
- **PR #106/#108 fixes kept:**
  - The entry form finds its entry by ID each time.
  - The form is keyed by entry ID, so Combine keeps an unrelated open edit and its typed changes. It closes the form only when the edited plate was combined.
- **Logic:** `withEntryIds`, `repeatedIn`, `combineRepeats` and `listChanges` are in `listLogic.ts`, with Vitest tests.
  - Discard resets the draft directly, because a refetch that returns the same data keeps the same object.
  - System lists keep "system" as their author on save (PR #110).
- **Smoke:** the checks from `smoke-console-lists.mjs`, ported:
  - Combine keeps the BBB222 edit, then closes the AAA111 edit.
  - Save stores AAA111:second and BBB222:unique.
  - The kerb shows "Set (both ends)".
  - Set a React input by `e.select()` and then typing. A triple-click does not select. Screenshot `console-next-list-editor.png`.
- Inputs show upper case by the CivicMAPS rule, including list names. Only the display changes; the stored name is unchanged. Raise this with the owner at the design review if it confuses.
- **Next: part 5, merge lists with the same name** (`openMerge`/`mergeCard`, `POST /api/console/lists/merge` with `checkOnly`, then `keepId`). It is opened from:
  - Same name rows (Merge…);
  - the banner "n list names are used more than once";
  - the editor's same-name warning and the `duplicate_name` save error.

### 19/12/2026 · Step 3: Lists, part 3 of 5 (publish from a file)

- For supervisors: "Publishing to <council · branch>" (`publishTarget`), Choose lists file and Publish to all handsets. Publish stays off until a file is chosen.
- Ported `publishLists` from `console.js`:
  - It first runs a `checkOnly` pass over the whole file in batches of 200, so a refused batch publishes nothing. In EnforcementMAPS mode the server refuses other councils' lists (422).
  - Lists for another council need a confirmation (development mode only).
  - Same names need a merge confirmation: held lists the check reports, and lists in the file that match each other (`sameNamesInFile`). Publishing then sends `mergeDuplicates`. Cancel publishes nothing.
  - The Melbourne system lists schema publishes add-only.
- `listsInFile`, `isAddOnlyFile` and `sameNamesInFile` are in `listLogic.ts`, with Vitest tests. `ContextOption` gains an optional `council` code.
- Smoke: publishes a file with two same-name hot lists (SMOKE-HOT-1 / smoke hot 01). It checks that the confirmation names them, the toast says one was merged in, and one hot list with both plates remains. Clear the filters before each Lists step: Show and Type carry over.
- Next: part 4, the list editor (`openList`/`listEditor`/`loadList` in `console.js`, `GET`/`PUT /api/console/lists/:id`). Open it at `/lists/:id`. Keep the PR #106/#108 fixes: edits keyed by entry id, and Combine (Keep one entry per plate) keeps an unrelated open edit and closes the edit of a combined plate (see `scripts/smoke-console-lists.mjs`). Kerb lists show their map position (`list-map-position`, "Not set").

### 19/12/2026 · Step 3: Lists, part 2 of 5 (select and delete)

- Supervisors (`isManager`) get a tick box on each row and one for the page, Select all matching, Clear selection, Select from removal file, Delete selected and Delete on each row.
- Deleting runs `POST /api/console/lists/delete` with `checkOnly` first, in batches of 500. The confirmation names the lists, the first eight, and adds `scannedWarning` (in `listLogic.ts`, with a Vitest test) when any were scanned today: deleting ends timings running on them (16/12/2026). Delete on a row does the same check, then `POST /api/console/lists/:id/delete`.
- A removal file (`{ lists: [{ id }] }` or an array of IDs) ticks the lists it names that are held, then switches Show to Selected.
- The selection is kept in a module variable, like the filters. No separate "n selected" text: the Delete selected (n) button carries the count.
- Smoke: deletes Smoke St B by tick box (the confirmation names it), selects Smoke St U from a removal file (one ID not held), then deletes it from its row.
- Next: part 3, Publish to all handsets from a file (`POST /api/console/lists/publish`). Run a `checkOnly` pass over the whole file in batches of 200. Confirm when lists belong to another council. Confirm a merge when names match a held list or each other in the file (`mergeDuplicates`). The melbourne system lists schema publishes add-only. Port `publishLists` and `publishTarget` from `console.js`.

### 19/12/2026 · Step 3: Lists, part 1 of 5 (table, search, filters)

- The Lists page is split into five commits: 1 table, search and filters; 2 selection and delete; 3 publish from a file; 4 the list editor; 5 merge lists with the same name.
- `features/lists/listLogic.ts`: the current console's search, filters, kerb duplicate check (`kerbKey`), same-name key (`listNameKey`) and "no map position", as plain TypeScript. `tests/consoleListLogic.test.ts` checks it with Vitest. Keep it in step with `server/console/console.js` until the switchover.
- `features/lists/ListsPage.tsx`: search, Type, Source, PEA, RPA and Show filters, pages of 25–200, and badges for Duplicate ×n, Same name ×n and No map position. The search, filters and page are kept in a module variable, so they survive opening a list (part 4) and coming back.
- Smoke: publishes made-up lists (two kerbs on one kerb with cross streets reversed, a kerb with no position, permit list COPP-RPA-9). It inserts COPP-RPA-09 straight into the council schema, because publishing a same-name list is now refused. It checks the Show counts, the Duplicates, No map position and Same name filters, and a search by plate. Screenshot `console-next-lists.png`.
- Next: part 2. Add a tick box per row, select all matching, and select from a removal file. Add Delete selected and Delete per row, both with the `checkOnly` pass and the scanned-today warning (`POST /api/console/lists/delete`, `/api/console/lists/:id/delete`). These are for supervisors only (`isManager`).

### 19/12/2026 · Step 3: 701 / 702 page

- `features/analytics/AnalyticsPage.tsx`: offences issued with the derived 702 split and bars, the 702e shortfall (n, average, median, longest), and 702 by zone and segment, by hour (council time zone) and by payment source. Refreshes every 15 s.
- Bars are SVG `rect` widths, not `style` widths, so nothing depends on inline styles under `CONSOLE_CSP` (`style-src 'self'`). Use the same for any other bar or meter.
- Smoke: the two issued 702s (no payment check) are counted as `702:<variant>=2`, a bar is drawn, and there are no CSP violations. Screenshot `console-next-analytics.png`.
- Next: Lists (`VIEWS.lists` in `console.js`, the largest page: list editor, publish, duplicate checks from PR #106/#108). Read `scripts/smoke-console-lists.mjs` for what the current console's lists flow must keep doing.

### 19/12/2026 · Step 3: Paid sessions page

- `features/paid/PaidSessionsPage.tsx` (route `payments`, nav label "Paid sessions (test)"): a form to create a synthetic paid session for the test payment provider (`POST /api/console/paid-sessions`) and the list (`GET`). Times are kept on one line.
- Smoke: the server now runs with `PLATEWATCH_PAYMENT_PROVIDER=test`, which the create needs (else 503 "PAYMENT API OFFLINE"). A session for SMK123 is created and listed with source, ref, side and author. Screenshot `console-next-paid-sessions.png`.
- Next: 701 / 702 (`VIEWS.analytics`, `GET /api/console/analytics/offences`).

### 19/12/2026 · Step 3: Pay portal page

- `features/pay/PayPage.tsx`: the branch's payment page link, one card per route (PayID, PayTo, Test) with On / On, not usable / Off and why it can't be used, PayID details, and Save / Switch (compliance lead only, `PUT /api/console/pay/settings`). Below is the Payments table (open by default; Show all), where managers have Confirm received (PayID, bank reference by prompt, amount must match) and Cancel (note by prompt).
- Inputs are uppercase by the CivicMAPS rule in `colors_and_type.css` (all but password and email). Kept as the design system has it.
- Smoke: inserts a made-up PayID payment (`PWSMOKE1`) in the council schema. The portal link and routes show, and there is no switch for a supervisor. Confirm received with a bank reference confirms it, and it shows under Show all. Screenshot `console-next-pay.png`.
- Next: Paid sessions (`VIEWS.payments`, `GET/POST /api/console/paid-sessions`), then 701/702 (`VIEWS.analytics`).

### 19/12/2026 · Step 3: Online payments page

- `features/online/OnlinePage.tsx`: Stripe payments from the public look-up (`GET /api/console/online-payments`), refunds needed first, with columns Notice (links to it), plate, amount, status pill ("(test)" when not live mode), started, settled, Stripe session and note. Notice links on To post and here are now styled as links.
- Smoke: inserts a `refund_required` test payment straight into the council's schema. The council's tables are in `platewatch_<context>`, not `public`; look the schema up from `information_schema.tables` where `infringements` lives. The row shows "$99.00", "Refund required (test)" and the note, and its notice opens from the row. Screenshot `console-next-online.png`.
- Next: Pay portal (`VIEWS.pay`, `GET /api/console/pay` and `/api/console/pay/payments?status=open`).

### 19/12/2026 · Step 3: Review requests page

- `features/reviews/ReviewsPage.tsx`: customer review requests, open first, with "· N open" in the title. Each card is `features/infringements/ReviewCard.tsx`, the same card a notice shows. Close request is disabled until an outcome is written (testid `close-review`).
- Smoke: the server starts with `PLATEWATCH_PUBLIC_LOOKUP=on` and `STRIPE_SECRET_KEY` blanked, because this container may carry a Stripe key and a live key stops the server unless Stripe is approved. A made-up customer sends a review of the first notice through `/api/public/com/notices/:n/review`. The request is listed as open with its reference; Close with an outcome records it. Screenshot `console-next-reviews.png`.
- Also on PR #118 (not this branch): Codex P2 fixed in c393f01. The side of the street now comes from the centre line, not bay positions.
- Next: Online payments (`VIEWS.online`, `GET /api/console/online-payments`), then Pay portal.

### 19/12/2026 · Step 3: Sightings page

- `features/sightings/SightingsPage.tsx`: the latest 200 scans (`GET /api/console/scans?limit=200`, every 4 s), with captured time, plate, outcome (plus any official warning), officer ("(sender)" or "(unverified)" as now), location with Map, the payment check and evidence. Ported as it is today. The owner's upgrade (pages of 50, date, area, type and officer filters, a side drawer with map and scan cards) is ws2 and builds on this page.
- Seed helper: each notice's scan now syncs first through `/api/sync`, as the handset does. The payment check is at the top of the scan (`payment`), and the payment areas are in `meta.payment`.
- Smoke: the synced scan is listed with its officer, payment check and map link. Screenshot `console-next-sightings.png`.
- Next: Review requests (`VIEWS.reviews`, reuse `features/infringements/ReviewCard.tsx`), then Online payments.

### 18/12/2026 · Step 3: To post page

- `features/posting/PostingPage.tsx`: the posting queue (`GET /api/console/posting-queue`), with columns I-N (links to the notice), plate, offence, issued, officer, why post, and Mark posted (`POST /api/console/infringements/:n/posted`). It refreshes every 4 s.
- Smoke: the seed helper gained `serve(number, method)`, the handset's `/api/infringements/:n/service`. A second notice is served by post. It is queued (the first is not), Mark posted takes it off, and its detail shows "Post · … · posted … by …". Screenshot `console-next-posting.png`.
- Next: Sightings (`VIEWS.sightings`, `GET /api/console/scans`). Port it as the current console has it first; the owner's sightings upgrade (pagination by 50, filters, side drawer) is ws2 and comes after the port.

### 18/12/2026 · Step 3: Infringements page

- `features/infringements/`: `labels.ts` (status pills, case class, service, photo roles, void reasons, 702 variants, review grounds, `money`), `types.ts`, `ReviewCard.tsx` (a customer review request; Close with outcome), `InfringementsPage.tsx` (list; the notice at `/infringements/:number` with every row the current console shows, evidence and issue photos via `AuthImage`, the affixed-notice photo, Class this notice (managers, legacy or unknown), Void decision (managers; others see "Awaiting a supervisor's void decision"), simulated payment (test notices in test issue mode), Evidence package PDF, review requests, online payments, life cycle, signed statements).
- The evidence package is fetched with `authHeaders(loadAuth())`, so it works for account sessions too (the current console sends only token headers there).
- Smoke: `scripts/smoke-seed-infringement.ts` (loaded with `jiti`, now a direct devDependency) registers a second handset key, which the smoke approves, and issues a signed 702 through `/api/infringements/statements` as the field app does. Checks: listed with plate, offence and status; opens at its own address and after a reload; the detail shows location, officer, notes and override; the life cycle shows the issue; the PDF is built (200, application/pdf) and the button downloads without an error. Screenshot `console-next-infringement.png`.
- Not covered by the smoke yet: void decision and case class (need a void statement or a legacy notice). They mirror `console.js` line for line.
- Next: To post (`VIEWS.post` in `console.js`): notices to post, mark posted.

### 18/12/2026 · Step 3: Live page (first ported page)

- `features/live/`: `alerts.ts` (types, status labels, `useMyAlerts` every 4 s, `useAlertAction`), `Banners.tsx` (on every page, in `AppShell` above the page: Code 1 red, soft Code 1 amber, timers, Open, Acknowledge / Radio OK / No response / Clear as in the current console), `useSiren.ts` (Code 1 siren or soft chime while one is active for this console; sets `html[data-siren]` for tests), `LivePage.tsx` (alerts table, hot-list hits, alert detail at `/live/:id`).
- `components/ui.tsx` and `ui.css`: shared parts carried over from the current console (pills, plate, hot banner, `dl.kv`, timeline, thumbs, `table.data`), `stamp`/`clock`/`elapsed`/`fmtIN`, `Where`/`MapLink`, `Card`, `Table`, `AuthImage` (evidence with the sign-in), `ToastProvider`/`useToast`.
- Smoke: a handset key is registered and approved, raises a Code 1. The banner shows on another page with the siren; Open shows the detail; Acknowledge stops the siren; Clear (outcome by prompt) closes the banner and the life cycle shows it. Screenshots: `console-next-code1.png`, `console-next-live.png`.
- Next: Infringements (list, detail with photos and evidence PDF, void decision, case class, payment), then To post.

### 18/12/2026 · Step 2: CommandMAPS shell and sign-in

- `components/AppShell.tsx` follows CommandMAPS: a navy header with the product name in accent, the nav, who is signed in, a theme button and Sign out; on a phone a menu button. The current console's grouping is kept for now (Live on its own; Operational, Staff, Audit / review menus; `app/nav.ts`) until the owner organises the nav (step 5). Badges come from `/api/console/summary` every 4 s (Live: open alerts; Infringements: void requests; Devices: pending).
- `features/auth/`: `AuthProvider` and `LoginPage`, with every sign-in path the current console has (account, new password, context pick, legacy token, roster pick, first-manager setup). The sign-in is kept in `sessionStorage['pw-console']`, so the two consoles share it.
- `lib/api.ts`: `api()`, `ApiError`, `imageUrl()`, auth headers as `console.js` sends them.
- `features/theme/ThemeProvider.tsx`: light, dark or system, kept on this browser. Also `components/ErrorBoundary.tsx` (copied) and `components/Icon.tsx` (Lucide icons from the `lucide` package as inline SVG).
- `pages/NotPorted.tsx`: each page not ported yet links to the same page in the current console. Port a page by adding it to `PAGES` in `app/App.tsx`.
- Fix: the token CSS is imported into `layer(base)`. Its unlayered `h1` rule was beating Tailwind utilities.
- Server quirk, found here and not fixed: with accounts on, `GET /api/auth/mode` is 404. The sign-in asks `/api/auth/accounts` first.
- `scripts/smoke-console-next.mjs` (`npm run smoke:console-next`, also in CI) covers sign-in, the 14 pages beside Live, Escape on menus, reload, the shared sign-in, theme, the phone menu, sign-out, and no CSP or console errors. Screenshots are `smoke-screenshots/console-next-*.png`.
- Next: step 3, port Live first (alert banners with Code 1 and soft Code 1 actions, siren, hits, alert detail). Read `server/console/console.js` `banners()`, `siren()`, `VIEWS.live` and `loadDetail()`.

### 18/12/2026 · Step 1: scaffold and `/console/next/`

- `console-app/`: Vite, React 19, Tailwind with the CivicMAPS tokens (`index.css` copied from CommandMAPS). Placeholder `App`.
- No `@vitejs/plugin-react`: its optional Babel 8 peer clashes with `vite-plugin-pwa`'s Babel 7 under `npm ci`. Vite 8 compiles JSX itself (`oxc.jsx.runtime: 'automatic'` in `console-app/vite.config.ts`). Fast Refresh in dev is the only loss.
- `npm run console:build` builds to `dist-console/` (git-ignored). `npm run typecheck` also checks `console-app/` (its own `tsconfig.json`, `jsx: react-jsx`).
- Server: `consoleNextDir` in `server/app.ts` and `server/main.ts`. `/console/next/` is served under `CONSOLE_CSP`; addresses with no extension fall back to `index.html`; assets are cached as immutable. The Dockerfile builds it and copies it to `dist-server/console-next`. The backend CI job runs `console:build`.
- Test: `tests/consoleNext.test.ts` (5 tests).
- Checked: typecheck, full Vitest on PG16 (131 files, 1,721 passed), `server:build`, `console:build`.
- Next: step 2, the CommandMAPS shell (`AppShell`, `ThemeProvider`, icons, error boundary) and sign-in. Add `scripts/smoke-console-next.mjs`.

### 18/12/2026 · Plan updated for React

- The owner approved React and TypeScript (Q1) and asked for small, regular commits with progress recorded for a second agent.
- Updated `README.md` (decision 1), `ws1/REQUIREMENTS.md` and `ws1/WORKPLAN.md` (layout, steps).
- Next: step 1, scaffold `console-app/` and the `/console/next/` route.
