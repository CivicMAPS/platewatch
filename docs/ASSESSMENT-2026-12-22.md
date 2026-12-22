# PlateWatch end-to-end assessment, 22 December 2026

**Baseline** — `CivicMAPS/platewatch` main at `8e0fcb86449c01a19c0ae71e6d94ea04c8552b18` (1.7.1). All references below use that tree. [Remediation workplan](plans/WORKPLAN-2026-12-22.md) tracks the findings by ID.

**Since this review** — Every finding below describes the baseline. The fixes merged in #133, #134 and #137; see the [status table](plans/WORKPLAN-2026-12-22.md#status-22-december-2026-after-the-review) for what is still open.

**Decision** — Keep field qualification open. A Code 2 dispatcher received an amber banner with another tab in front. Dispatch also received a *new* amber banner after sign-off. A separate capacity test made two active amber alerts disappear from the console response. Resolve the duty policy and protect open alerts before relying on the console as the sole notification channel. Retain radio checks in the interim.

P1 means a safety decision or signal can be wrong. P2 means a workflow, operator action or record can be materially misleading. P3 covers assurance and maintenance. Priority reflects consequence and exposure. No frequency in production can be inferred from these fixtures.

## Reproduced findings

### F1 · P1 · Soft Code 1 reaches off-duty staff

**Expected under the stated rule.** The dispatcher signs on by Code 2 and remains eligible during Code 26. A signed-out duty session should receive no fresh amber notification. Full Code 1 has a separate policy. [D24 and D52](plans/WS4-live-location-map.md) and the [switchover notes](plans/console-2027/SWITCHOVER.md) describe duty sessions. The existing Live explanation and server comments describe broader dispatch and lead coverage. Confirm any mandatory exception before changing emergency routing.

**Test.** On a disposable PostgreSQL 16 database use the development roster and approved handset setup from `scripts/smoke-console-next.mjs:120–156`. Add dispatcher D1 and compliance lead L1. Leave the officer's team supervisor S1 and L1 off duty. Sign into the console as D1. Have S1 radio-sign D1 on via `/api/duty/officers/D1/sign-on` and check the returned code. Bring a second Chromium tab to the front. Submit a distinct overdue synthetic hit through `POST /api/alerts/soft-code1` on each row below. Match the returned ID to an active soft banner with positive width. Check both documents' visibility before bringing the console back. Use a second hit after radio sign-off so a cached first alert cannot explain the result.

| D1 duty response | Console / front tab | Banner arrival in two runs | Siren state | D1 / L1 / S1 in alerts response |
| --- | --- | --- | --- | --- |
| code2 | hidden / visible | 4.042 s, 4.370 s | soft | forMe / forMe / absent |
| off | hidden / visible | 4.650 s, 4.947 s | soft | forMe / forMe / absent |

Both banners remained on return. These times include the POST and DOM sampling. Chromium ran without Puppeteer's background timer, occlusion and renderer throttling overrides. This proves short hidden-tab delivery and the siren mode flag. Audible sound, long suspension and managed browser policies remain unverified. Radio sign-off in the development roster leaves the console authenticated. Account sign-off can revoke the session. The lead result is from the API only.

**Account confirmation.** Repeat with the fresh account setup from `scripts/smoke-handset-sign-in.mjs:80–115`, creating a DISPATCHER in the lead's context. Log in with the dispatcher account. Seed an unanswered hit five minutes past its deadline and let the actual watchdog run. Before signing on (top bar “Code 2”), a 1,240 px wide amber banner arrived after 4.432 s. Return to the console, click Code 2, wait for “CODE 2 ·” and front the other tab again. A second overdue hit produced a second 1,240 px banner after 4.689 s. In both cases the console reported hidden, the other tab visible and the siren soft. This isolates the duty issue from development roster sign-off.

**Cause and impact.** `server/duty.ts:50–54` defines the session predicate. `server/safety.ts:57–76,192–196,519–530` checks supervisors, includes dispatch by role and takes all active fallback leads without checking duty. Alert recipients can therefore include someone unavailable to respond. `consoleSeesSql` at 309 intentionally allows dispatch oversight. Separate visibility, notification and action rights. `Banners.tsx:13–18` and `useSiren.ts:10–11` under `console-app/src/features/live` consume the same flag. The standard smoke signs on D1 and both supervisors, tests team B exclusion and preserves form focus (`scripts/smoke-backend.mjs:132–133,654–688`). It misses the negative dispatch case.

### F2 · P1 · A bounded console query drops open emergencies

**Test.** Keep two active soft alerts, sign D1 back on, raise one full Code 1 and add 199 synthetic acknowledged full Code 1 rows in the same test context. The ordinary console alerts GET returned 200 rows and **zero** soft alerts. This is a boundary test, not a claim about typical concurrent volume.

**Cause and impact.** `server/safety.ts:517–530` sorts full alerts first and limits the combined result to 200. The banner and chime have no other source. Even a brand-new soft alert loses to acknowledged full alerts. At 201 full alerts an older open one can also drop out. Live requests `scope=all` (`LivePage.tsx:22–30`), where even closed full alerts can displace an active soft alert from the table. That latter case follows from the query and was not separately load-tested. The handset already separates open alerts from bounded history at `server/safety.ts:477–494`. Preserve that invariant on the console.

### F3 · P2 · The handset service worker captures public links

**Test.** Serve the production builds on a single local origin with public lookup enabled. Visit the handset root in Chromium, wait for `navigator.serviceWorker.ready`, then navigate in that browser. Compare an independent HTTP GET and the browser navigation response.

| Route | Server | Chromium after handset registration |
| --- | --- | --- |
| `/notices/` | 200, notice page | 200 from worker, title PlateWatch |
| `/pay/com/` | 200, council hub | 200 from worker, title PlateWatch |
| `/console/` | 200, console | 200 from network, title PlateWatch console |

`src/main.ts:139–150` registers the production web worker. `vite.config.ts:148–150` excludes API and console navigations from the handset fallback. The public routes served at `server/app.ts:1462–1479` are missing. A browser that previously opened the handset can show the scanner in place of the public page even online. A fresh public-only profile or the native APK has different preconditions. No money was moved.

### F4 · P2 · List selection survives a change of operator

**Test.** Sign in as supervisor S1, search for synthetic list Sample00001, select its checkbox and sign out. Without reloading, sign in as a different supervisor S2 and open Lists. Both sessions showed the same search and **Delete selected (1)**. The probe stopped before deletion. The existing confirmation still applies.

`console-app/src/features/auth/auth-context.tsx:19–45` cancels and clears queries. `features/lists/ListsPage.tsx:30–44,55–71,220–226` retains search and selected IDs in module variables and uses that selection for batch operations. The next operator can inherit working data and an unintended deletion target. The existing sign-in smoke verifies refetch after signing back in, which does not reset module state. Review similar retained filters in Tags, Roster, Devices and Reports. Only Lists was reproduced.

### F5 · P2 · Console search silently loses list 5,001

**Test.** Seed 5,001 active system allow lists with unique, zero-padded names Sample00001 through Sample05001. The lists GET returned 5,000 entries ending at Sample05000. Response keys were mode, council, nameDuplicates and lists. No continuation or truncation indicator was available.

`server/lists.ts:259–291` limits rows before duplicate grouping. `ListsPage.tsx:39,159–172,205–220` searches and pages the returned subset. A valid list becomes unfindable and a duplicate pair spanning the boundary can be missed. Equal sort keys lack an ID tie-breaker. The device change feed has separate cursor handling at `server/lists.ts:239–248`. This finding concerns console completeness, not loss of stored rows.

### F6 · P2 · Receipt retry creates two timeline events

**Test.** Raise a full Code 1 and submit the same officer's receipt twice. Both requests returned 200. Console detail contained one receipt and two `alarm_received` events. The primary key in `server/migrations/002_safety.sql:96–101` deduplicates the receipt. `server/safety.ts:500–505,539–551` writes the event unconditionally in a separate statement. A retry can overstate acknowledgements and a failure between writes can leave the timeline incomplete. The latter outcome is inferred.

The handset marks the alert received before awaiting the server and discards send errors (`src/lib/safety.ts:497–516,531–535`). A poll can restore the alarm if the server missed the receipt. Verify disconnected and delayed responses before introducing retries. A local tap alone cannot establish that dispatch has confirmation.

### F7 · P3 · Release output contradicts the live issuance gate

`npm run release:gates -- --offline` reported the open ZQ310 field validation gate, skipped two live checks and concluded “Release gates: all 4 satisfied.” The checker intentionally permits packaging while keeping live issuance blocked (`scripts/check-release-gates.mjs:42–48,78–83`, `release-gates.json`). The final line can mislead an operator reading only the job tail. Keep the policy and change the summary. The [physical acceptance procedure](ZQ310-PRINT-VALIDATION.md) still applies.

### F8 · P2 · The duty clock can show a different day from council records

In the account check the Code 2 chip displayed 18:24 on a UTC browser at 05:24 AEDT the next day. `console-app/src/features/duty/dutyLogic.ts:17,30–34` uses browser hours and minutes. `components/AppShell.tsx:139` does not identify the zone. Sightings uses the council zone (`features/sightings/SightingsPage.tsx:83–85`). A remote desk or misconfigured workstation can misread a shift start. No evidence of corrupted stored timestamps. This display issue is distinct from the known midnight smoke failure.

## Risks requiring qualification

| ID | Evidence and consequence | Uncertainty |
| --- | --- | --- |
| R1 · P1 | `features/live/alertsPolling.ts:7` requests polling every four seconds in background. `Banners.tsx:13–19` reads only data and can show nothing when the first request fails. `LivePage.tsx:22–36` has an error message for its separate query. A dispatcher on another page cannot tell from the banner surface when the feed went stale. | No extended sleep, stalled-network or audible-device test. A browser may throttle or suspend timers. |
| R2 · P2 | `server/main.ts:266–268` schedules the watchdog every five seconds. `server/safety.ts:232–260` selects stale radio requests then locks each in turn. Concurrent manual resolution can turn the first into a 409 and end that pass before later items. | Conditional on automatic escalation being enabled. The checked CDK context sets zero. A later pass can recover. No production delay measured. |
| R3 · P2 | `deploy/aws/lib/stacks.ts:142–182` specifies one Fargate task and single-AZ PostgreSQL, with seven-day backups and deletion protection. Service outage also affects watchdog coverage. | Template evidence only. Actual topology, recovery time, alerting outside this stack and restoration integrity require operational evidence. |
| R4 · P3 | Handset and console entry chunks measured 980.57 and 538.04 kB minified. The handset precache covers 29 entries, 5,801.99 KiB. `src/ui/views/scan.ts` spans 4,092 lines across the scanner workflow. | Build warnings and change concentration are review signals. No measured field performance regression. |
| R5 · P3 | The runtime Docker stage installs from `server/runtime-package.json` without a runtime lock and fetches the RDS CA bundle at build time (`server/Dockerfile:20–31`). Direct versions are fixed but the transitive tree and CA input can vary between builds. | Local builds exercised bundles and CDK, without publishing images or comparing two clean image builds. |

Console paths in this table are relative to `console-app/src/`.

## Coverage and limits

The baseline contains 839 tracked files. Inventory used `git ls-tree -r --name-only 8e0fcb8`. A full-file automated pass read 612 source, configuration and structured files including JSON and lockfiles, parsed JSON, XML and Python, and ran Node syntax checks on JS and MJS. Counts below describe that selection. Type checking, compilation, tests and source tracing provide different levels of assurance. Manual reading focused on workflow boundaries and failure paths. This is not a line-by-line human audit of every file or a statement of branch coverage. Binary assets, data accuracy, reference material, external services and physical equipment were outside the executable checks.

| Area | Files in pass | Review and evidence |
| --- | ---: | --- |
| Handset `src` | 162 | OCR, scan decisions, look-alikes, timing, payments, permits, alarms, offline state, patrol and sync. Browser camera and GPS were simulated. F3, F6, R4. |
| Server | 81 | Identity and tenancy, duty, safety and aliases, lists, evidence, notices, payments, provider integration, migrations and static serving. 37 SQL files inventoried. Fresh DB tests do not exercise upgrading a live snapshot. F1–F6, R2, R5. |
| React console | 68 | Sign-in, duty, alert queries, list editor, sightings, accounts, audit, navigation and sign-out. F1, F2, F4, F5, F8, R1. |
| Android | 62 | Java, XML, Gradle and wrappers. Standalone JUnit covered alarm scheduling logic, tracking, geometry, plate rules, read voting, SOS detection, pacing, stats, mode explanation and Zebra protocol. Platform integrations remain open. |
| Tests and scripts | 167 + 29 | Vitest, Chromium journeys, release checks, data preparation and build tooling. Separate strict TypeScript pass on scripts. No bulk council import or publication. F7. |
| Deployment, workflow and root | 6 + 1 + 9 | CDK tests and synth, CI job sequence, Capacitor, Vite, manifests and Compose. R3–R5. |
| Schemas, public, datasets and docs | 5 + 3 + 14 + 5 | Structured inputs parsed. Contract and importer tests used repository fixtures. Parsing does not validate live council records. |

### Local execution record

Node 24.22.3, Chromium 156.0.8078.79, PostgreSQL 16, Linux. CI uses Node 22. Reuse the documented [backend test setup](BACKEND.md) with a disposable `PLATEWATCH_TEST_DATABASE_URL`. The smokes reset schemas and the account test creates a database. Use a separate database for concurrent probes. Build before running the smokes and run the shared-database jobs serially.

| Command or check | Observed outcome |
| --- | --- |
| `npm run typecheck`, `npm test` | Pass. 148 files, 1,909 passed, two conditional skips. External CivicMaps checkout comparison was unconfigured and the repository's open server-gate case was inapplicable. See `tests/handoffContract.test.ts:46` and `tests/releaseGates.test.ts:60`. |
| `npm run server:build`, `npm run build`, `npm run console:build` | Passed. Default handset build and console rebuilt with the CI fixture Maps key. Console map card reported google using the stub. |
| `npm run smoke` | 64 checks passed including OCR, evidence, offline recovery, alarms, patrol and screen sizing. |
| `npm run smoke:backend` | 20 passed, 05:21:47–05:22:45 AEDT on 22 December. Device approval, signed issue, void, reissue, evidence, sync, amber to full Code 1, receipt, payment, analytics and removal. Step 17 passed. No midnight crossing. |
| `npm run smoke:console-lists`, `npm run smoke:console-next` | 6 and 133 checks passed including merge/edit stability, navigation, account changes, live alerts, radio duty, audit and CSP. |
| `npm run smoke:sign-in`, `npm run smoke:map` | 15 account checks passed including PIN lock, Code 26, sign-off and handset assignment. Map passed in portrait and landscape. |
| In `deploy/aws`, `npm test` and `npm run synth` | 8 passed. Both stacks synthesized. CDK warned of implicit strong cross-stack references. No deployment. |
| Java 21, ECJ with Java 17 target, JUnit 4.13.2 | 64 passed across ten application test classes. Android SDK unavailable. BackgroundSamplesTest depends on Android imports. Gradle, APK, instrumentation, physical printing, actual camera, hardware key and OS background execution remain unverified locally. |
| `npm run release:gates -- --offline` | Exit 0 with the issuance restriction in F7. No live server check, release, signing or tagging. |

The additional probes above used temporary local adaptations of the existing smoke harnesses with synthetic inputs. They are outside the regular test count. No fixtures, screenshots, tokens or production data accompany this document. The known midnight issue is tracked as test debt in the workplan. Do not suppress an unrelated step 17 failure without checking the start and end dates.
