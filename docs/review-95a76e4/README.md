# PlateWatch main review · 16 December 2026

**Keep the field trial isolated.** Resolve alert ownership and offline delivery before introducing voice into patrol. Keep test notices separate from operational workflows before changing issue mode. No production incident is inferred.

Reviewed CivicMAPS/platewatch 1.6.6 at [95a76e4](https://github.com/CivicMAPS/platewatch/tree/95a76e46469da2add6f630d10aab240d350895e0), fetched from main. Use the [remediation board](WORK.md) to assign fixes and the [push-to-talk plan](PTT.md) for the provider decision. This branch contains assessment material only. All findings remain open.

## Evidence and limits

Repository-wide inventory of 608 tracked files. Targeted source tracing covered camera and patrol handoff, alerts and dispatch, persistence, sync and account changes, permits, notice signing, posting, PDF output, analytics, Android input and updates, CI and infrastructure. Automated tests extend coverage to tenancy, auth, migrations, payment, maps, OCR rules, retention, lists and printing. This was a risk-based review. It does not certify each data row, source line, council rule, deployment or physical device.

| Check on unchanged main code | Result |
| --- | --- |
| Node 24.22.3, installed workspace dependencies, npm run build, npm run server:build, node --check server/console/console.js | Passed, including strict TypeScript and PWA generation |
| npm test without DB | 1,435 passed, 103 skipped |
| npm test with disposable PostgreSQL 19.0 on loopback | 114 files passed, 1,536 tests passed, 2 skipped. No CivicMaps sibling checkout for handoffContract.test.ts:46. releaseGates.test.ts:60 needs an unsatisfied server gate in the file. CI uses PostgreSQL 16 |
| Chromium npm run smoke, smoke:backend, smoke:map | 60 web checks and 20 backend checks passed. Map passed portrait and landscape. Default build, synthetic fixtures |
| deploy/aws npm test | 8 passed. No deployment or live infrastructure inspection |
| Java 21, workspace ECJ and JUnit 4.13.2 | 53 passed across ten pure Java test classes under au/com/civicmaps/platewatch. Excluded Android-dependent BackgroundSamplesTest and stock example. No Android SDK build, signing, hardware, radio or physical printer tests |
| npm run release:gates | Blocked twice by failed standalone health fetch for handoff-1.1 and infringement-times. Cannot establish deployed compatibility or outage. zq310-field-validation remains open for live issuance. No gate changed |
| Four additional [review probes](review.probe.ts) | All four failed their desired-behaviour assertions on this revision. They run separately from CI. Reproduction instructions in WORK.md |

Initial sandbox runs denied sockets, subprocesses and Chromium. The table records completed reruns with those capabilities. The disposable database was stopped after testing. No real notices were issued. Prior [assessment](../ASSESSMENT-2026-12-14.md) is historical. In particular, db.ts now checks protected records on deletion, purge and restore, app.ts:481–486 rechecks posting status under lock, OCR paths include a digest, release publication uses a conditional manifest write and CI now includes backend and infrastructure jobs. R04 below concerns a separate tag path.

## Findings

P1 warrants resolution before expanding the affected workflow. P2 warrants a scheduled fix with a regression test. Reproduced means local synthetic execution. Source findings describe the conditions required and have no demonstrated production impact. Line numbers refer to the pinned revision.

### R01 · P1 · A previous timeout can suppress the next handset escalation · reproduced

In src/lib/safety.ts:183–207 the timer sends when no result exists or a failure is due. After awaiting the host, both outcomes update whichever pending group exists. Let A time out, answer A, open B, then finish A's request. B now carries A's alert ID and sent status. Its own deadline no longer triggers a handset request. The standalone watchdog in server/safety.ts:233–243 can compensate only when it has the unanswered hit. Compare a stable group and request identity before applying either result. Preserve B's deadline across reload.

### R02 · P1 · Disconnect discards previously failed safety deliveries · reproduced

src/lib/safety.ts:165–179 treats an absent host method as success. A failed hit queued for retry disappeared when the host was removed before the retry. The same branch handles answers. Settings disconnect clears credentials (src/ui/views/settings.ts:384–399), making the getter in src/lib/backend.ts:1292 return no host. The separate local event log can repair some cases via server/app.ts:304–318. That depends on a successful local write, subsequent sync and an existing hit for an answer. Hosted deployments may lack that fallback. Distinguish local-only creation from temporarily unavailable transport. Park previously addressed work until the same destination returns.

### R03 · P1 · Ordinary queued records follow a changed backend · source

src/lib/db.ts:37–46,910–915 keys ordinary scan, observation and hot-event jobs by kind and ID. src/lib/backend.ts:114–125,221–277 reads the current connection when flushing them. Settings saves the new destination before checking it and starts sync on successful registration (settings.ts:336–380). A handset with unsent A records connected to an approved B can therefore send A's plates, thumbnails and locations to B. Verification establishes connectivity, not ownership of the backlog. An already running sync also passes the hold check only at entry (backend.ts:963–995). Scope jobs and cursors to a verified context, freeze configuration per run and quarantine unbound history. Keep shared devices on one destination pending migration.

### R04 · P2 · Restored PX2 or disability tags can retain impossible dates · reproduced

Manual entry checks calendar validity (src/lib/permitList.ts:41–53). Restore and backend import instead use flagPermit at lines 92–109 via backup.ts:361 and backend.ts:554. The server formatter also checks shape (server/app.ts:514–515). A PX2 expiry of 2027-02-31 remained applicable on 16 December 2026 in engine.ts:364–369. A malformed value dropped altogether can also become indistinguishable from an intentionally undated tag. This can trigger an inappropriate vehicle check and doubled time if confirmed. It does not automatically exempt the vehicle. Quarantine invalid supplied dates at every boundary and retain legitimate undated tags.

### R05 · P1 · Overlapping hot hits resolve the wrong caller · reproduced

src/lib/safety.ts:125,145–156 stores one global resolver. While D's response awaited a local write, E opened. Finishing D resolved E's promise with D's events and left D waiting. scan.ts:517–524,1618–1626 stores these promises with scan IDs. The probe forces the interleaving at the module boundary. UI frequency is unknown. Capture and detach the resolver before yielding, and queue or group arrivals when another prompt is still open. Each group needs independent persistence and deadlines. Never defer a duress send behind a save.

### R06 · P1 · A shared handset can attribute a scan to the next officer · source

src/lib/backend.ts:212–218 assigns the current settings officer during serialization. server/app.ts:240–271 uses the uploading OIDC officer or the supplied number for the first insert. A captures offline, B takes over, then the handset sends for the first time. History at app.ts:174–178 can show B. A later upsert leaves the column intact while replacing JSON. Keep capture identity separate from authenticated uploader and retain unknown provenance for legacy rows. This concerns scan history, independent of the signed infringement.

### R07 · P1 · Test and operational case workflows share the same queue · conditional

The handset intentionally caches test mode for offline use (src/lib/backend.ts:386–400,1091–1121). The signed test flag survives and the PDF checks it (server/evidencePackage.ts:264–269). However server/verify.ts writes issued status for both, and server/app.ts:471–490,1040–1051 filters posting and statistics by state without separating test records. A database reused after changing mode can still show unposted test cases as actionable. A late offline upload can repopulate a cleared queue. Isolate test data or persist an immutable classification and enforce it on every downstream operation. Preserve approved simulation inside the trial.

### R08 · P2 · Simulated payment remains available across modes · source

server/console/console.js:909 offers simulated payment for issued rows. server/app.ts:827–839 checks staff and current status, then sets paid and records the simulation in the audit. Neither path requires simulation mode. A simulated transition can remove a future real case from the posting queue and prevent ordinary voiding. Keep it available only to authorised testers against classified test data. Coordinate with R07 before any operational use.

### R09 · P2 · Hourly analytics depend on the database session · source

server/app.ts:1046 groups timestamptz by the database TimeZone while main.ts:118–120,166 supplies a council timezone per context. console.js:512 shows just the hour. With a UTC session, 2026-12-16 00:30 UTC lands in 00 instead of Melbourne 11. The summary at app.ts:754–762 likewise uses session midnight for both daily counts. Parameterise the council zone and label the chart. Cover winter and both daylight-saving transitions.

### R10 · P2 · A successful sync timestamp can mask permanent rejects · source

src/lib/backend.ts:222,271–277 excludes rejected jobs on subsequent runs and marks per-row rejects without throwing. Lines 1007–1016 special-case missing records, otherwise recording success and clearing the error. db.ts:947 counts all jobs. Settings shows waiting and last sync (settings.ts:425–429,465) even when rows cannot retry. Some errors appear on individual records (record.ts:659). Separate last contact from completed delivery, expose blocked counts and provide a reconciliation view without automatic resubmission.
