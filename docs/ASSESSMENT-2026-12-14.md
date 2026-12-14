# PlateWatch engineering assessment · 14 December 2026

Reviewed CivicMAPS/platewatch 1.6.2 at main commit `5e1015b559505993d2695d7a6f59267596e470d6`. See the [delivery plan](plans/ASSESSMENT-2026-12-14.md) for sequencing and acceptance tests.

**Recommendation — keep the field trial controlled.** Before expanding issuance, protect the whole evidence record across deletion, backup and retention. A two-sighting case can lose its first photo while the issued scan remains locked. A list deletion can remove both. A successful sync of the remaining queue cannot establish that every original record arrived. These are local results on synthetic data. No loss in a deployed council system was observed or inferred.

## Scope and checks

The review sampled code across the 504 tracked files, concentrating on capture and patrol recovery, permits, timing, IndexedDB, sync, issuance, console, PWA caching, Android packaging, release automation and AWS infrastructure. Tests supplied broader coverage of OCR rules, import fixtures, safety workflows, identity, tenancy, migrations and reporting. This was a source and local execution review. It does not certify every dataset, production settings, legal wording, hardware behaviour or external integrations.

| Check | Observed result |
|---|---|
| Node 24.22.3, npm ci, npm run build, npm run server:build, node --check server/console/console.js | Passed including strict TypeScript and service worker generation |
| npm test without database | 1,182 passed and 92 skipped |
| npm test with PLATEWATCH_TEST_DATABASE_URL on isolated PostgreSQL 16 | 91 files passed, 1,272 tests passed and 2 skipped. The separate test:server command passed 64 of these |
| Skips | tests/handoffContract.test.ts:45 needs CIVICMAPS_REBUILD_DIR. tests/releaseGates.test.ts:59 applies only with an unsatisfied server gate in the file |
| Chromium npm run smoke with CI Maps fixture | All 59 checks passed including narrow layouts, simulated GPS, evidence verification, offline maps and interrupted patrol |
| Chromium npm run smoke:backend with disposable PostgreSQL | All 19 passed on a clean default build including signing, void and reissue, console, escalations and payment. Reusing the web smoke build initially produced InvalidKeyMapError after 18 checks because the fake key reached the real Maps loader |
| Android Java tests | 42 passed via Eclipse compiler 3.39 and JUnit 4.13.2 on Java 21. Excluded BackgroundSamplesTest because its dependencies require Android classes. No Android SDK, Gradle APK, signing, physical camera, alarm or printer validation |
| Deployment | Compose configuration parsed with a temporary .env from .env.example. In deploy/aws, clean install, seven assertions and CDK synth passed. CDK warned about implicit strong cross-stack references. No deployment or full container build |
| npm run release:gates | Blocked because the standalone health fetch failed from this environment. Recorded approvals exist. This result establishes neither an outage nor deployed compatibility |

For repeat runs use a disposable database only. Build the web fixture with VITE_GOOGLE_MAPS_API_KEY=platewatch-smoke-fixture and run smoke with PLATEWATCH_SMOKE_GOOGLE_MAPS=1. Rebuild without those variables before smoke:backend. The four focused checks below used temporary Vitest cases with the fake IndexedDB setup and helpers from tests/db.test.ts. They asserted current behaviour and were removed after verification.

## Findings

P1 means possible evidence loss or incorrect case handling. P2 means a material reliability or operational gap. P3 covers maintenance and reproducibility. Reproduced results are distinguished from source review and conditional risks.

### F01 · P1 · List deletion discards issued records and pending uploads — reproduced

The record screen disables deletion for an issued scan (src/ui/views/record.ts:638,768). The list confirmation warns of permanent loss but checks list permissions only (src/ui/views/listDetail.ts:138–150). In src/lib/db.ts:249–322 a timing with no replacement list loses its observations, scans and queued work. Remote deletion waits for unsent work, but the subsequent cascade has no issued-record check.

With one timed list, an initial scan and a second scan marked issued and pending on the same observation, deleteList removed the issued scan and left zero scan jobs. This is particularly consequential offline. Archive the list while retaining protected records and retry state. Apply the same rule to remote deletions.

### F02 · P1 · Retention breaks multi-sighting evidence — reproduced

src/lib/infringement.ts:113–145 includes the first photographed sighting in the handoff. Lines 242–266 put the infringement on the current scan. src/lib/db.ts:549–573 checks only each scan's own infringement. The existing test at tests/db.test.ts:67 puts the infringement on the first scan itself.

With the same two scans, purging at day 40 with a 30-day limit retained the issued scan and removed the first, leaving scan:first queued. src/lib/backend.ts:229–254 includes missing items in the acknowledgement list even when no payload was added. A successful batch can therefore clear the remaining reference. Automatic purge is opt-in (src/lib/types.ts:875). Protect all referenced evidence and distinguish missing payloads from deliveries.

### F03 · P1 · Merge can roll back an issued scan — reproduced

Settings describes Merge as adding or updating records (src/ui/views/settings.ts:250–269). src/lib/db.ts:945–971 writes matching observation and scan IDs unconditionally. In a two-snapshot test, merging the issued snapshot restored the issued status, then merging a snapshot with the same ID and no infringement removed it. This proves local rollback. It does not establish deletion of a server record or signed bundle. Repair from a local bundle requires a matching scan (src/lib/backend.ts:613–621).

Compare protected fields before writing. Preserve newer local state, report conflicts and reconcile related records together. Replace also clears scans even for lists-only input. Show counts and protect pending work before allowing that operation.

### F04 · P1 · Invalid permit dates can appear current — reproduced

A complete RPA JSON record with validFrom 2026-01-01 and validTo 2026-02-30 returned zero validation errors and valid status on 1 January. src/lib/permit.ts:130–156 has a calendar validator but checks only the date pattern at JSON intake. Lines 99–107 compare strings before checking calendar validity. src/lib/importer.ts:1202–1207 consumes that validation. The permit-zone path explicitly detects unverified dates, whereas timed lists use the general result (src/lib/engine.ts:218–226). An officer could rely on a misleading status. Use calendar checks at import and when reading legacy entries, preserving permitted empty dates.

### F05 · P1 · A stale posting queue can record a voided notice as posted — source review

server/app.ts:444–461 filters the queue to issued and void-requested cases. The write locks the row and checks method and duplicate posting but never checks current status. A supervisor can approve a void after another console loads the queue. That console can still record posting (server/console/console.js:473,747). The service route at server/app.ts:411 already rejects voided cases. Agree how to record mail physically sent before a void, then enforce the rule inside the transaction and refresh stale rows. No physical mail was sent or tested.

### F06 · P2 · Patrol recovery can miss a committed timing — source review

src/ui/views/scan.ts:545–551 commits scan and timing, then writes a separate review marker and suppresses write errors. Home relies on those markers (src/ui/views/home.ts:171–174). Termination between commits or a failed second write leaves a timing without the expected review prompt. The passing restart smoke covers a completed marker write. Commit all three together and surface persistence failures.

### F07 · P2 · Restore does not preserve delivery state consistently — source review

src/lib/backup.ts:24–43 carries pending state for sign reports. src/lib/db.ts:919–971 requeues restored lists and pending reports but writes scans, observations, flags and hot events without their original jobs. On a new device these records can remain local. Send everything exists (db.ts:851–863), but indiscriminate replay may overwrite newer changes. Specify local archive versus transfer semantics, expose unsent counts and reconcile by identity before replay.

### F08 · P2 · Diagnostic retention depends on session length — source review

src/lib/diagnostics.ts:11–23,53–85 schedules pruning every 250 writes using an in-memory counter against a persistent database. Repeated shorter sessions can exceed 20,000 events indefinitely. Export reads every event. The separate scan purge does not clear these logs, which can include plate and timing data (scan.ts:552). Prune on startup as well. Backend retention is separately documented as unresolved (docs/BACKEND.md:453–472). Establish independent approved lifetimes and holds before expanding the trial.

### F09 · P2 · Release publication can forget the previous APK — source review

.github/workflows/android-apk.yml:176–190 substitutes an empty object for any previous manifest download failure. scripts/release-manifest.mjs:18–22 treats missing history as a native change. A transient read failure followed by successful writes can turn a web-only change into an APK prompt. Concurrent tags also have distinct workflow concurrency groups (line 14) and write the same latest.json. Distinguish first publication from read failure and serialize or condition publication against the previous version.

### F10 · P2 · OCR updates can leave stale assets — conditional risk

vite.config.ts excludes OCR from precache and uses CacheFirst with a fixed cache name and entry count. The generated hosting headers mark OCR immutable for a year. src/lib/ocr.ts:28–30 and scripts/copy-ocr-assets.mjs:7–14 use stable paths. Updating worker, core or model bytes under the same URLs can leave returning devices running older assets. Version the entire asset directory together. First-use offline OCR still requires prior caching.

### F11 · P2 · CI misses two independent suites — confirmed configuration

.github/workflows/android-apk.yml runs the database-enabled root tests and web smoke but omits the handset-plus-console backend smoke and deploy/aws tests. The latter uses a separate lockfile. Both passed locally in isolation. Add independent jobs with the default build for backend smoke and infrastructure assertions on deployment changes. Avoid sharing mutable test databases.

### F12 · P3 · Toolchain and deployment documentation drift — confirmed configuration

package.json allows Node 20. Installed Vitest requires ^22.12.0, ^24 or >=26, Capacitor CLI needs >=22 and Puppeteer needs >=22.12. CI selects 22. README.md:5 says 1.0.0 while package.json and android/app/build.gradle say 1.6.2. deploy/aws/README.md:3 still says undeployed while release-gates.json records a December deployment. Align supported versions and date operational statements. The live version remains unverified.
