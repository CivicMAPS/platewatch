# Remediation board

[Evidence](README.md) · [Voice pilot](PTT.md)

All rows start open. Roles are proposed owners. Replace the role with an assignee when claimed. Move through In progress, In review and Verified. Tick only after adding a fix PR, regression evidence and reviewer in the last column. Keep synthetic fixtures and omit identifiers from attachments.

| Done | ID | Priority | Owner | First change | Dependency | PR, evidence, reviewer |
| --- | --- | --- | --- | --- | --- | --- |
| [ ] | R05 | P1 | Handset · In review | Bind answer to hit group before first await | None | b177bd3 · tests/safetyGroups, tests/review95a76e4 (probe) · review pending |
| [ ] | R01 | P1 | Handset · In review | Reject stale completion for another group | Share R05 group ID | b177bd3 · tests/safetyGroups, tests/review95a76e4 (probe) · review pending |
| [ ] | R03 | P1 | Sync · In review | Bind queues to verified destination and freeze each run | None | 9881dc6 · tests/outboxDestination · review pending |
| [ ] | R02 | P1 | Safety · In review | Persist intended host and park undeliverable retries | R03 context key | b177bd3 · tests/safetyGroups, tests/review95a76e4 (probe) · review pending |
| [ ] | R06 | P1 | Data · In review | Preserve capture actor separately from uploader | Coordinate schema with R03 | 4e186a8 · migration 025, tests/captureOfficer, server.test R06 · review pending |
| [ ] | R07 | P1 | Issuance · In review | Classify cases and separate operational actions | Before any mode switch | 4e186a8 · migration 025, server.test test issue mode + posting · review pending |
| [ ] | R08 | P2 | Console · In review | Restrict simulated payment in API and UI | R07 | 4e186a8 · server.test R08 + test issue mode · review pending |
| [ ] | R04 | P2 | Permits · In review | Validate supplied dates across imports and sync | None | this branch · tests/permitDates, server.test tags, tests/review95a76e4 (probe) · review pending |
| [ ] | R09 | P2 | Reporting · In review | Use context timezone for hours and local days | None | 4e186a8 · server.test R09 (UTC session, both DST changes, council midnight) · review pending |
| [ ] | R10 | P2 | Sync UI · In review | Separate blocked, waiting and delivered jobs | Reuse R03 quarantine states | this branch · tests/syncRefused · review pending |

## Reproduction and closure

The four probes (R01, R02, R04, R05) pass and have moved into the normal suite as `tests/review95a76e4.test.ts`; the separate probe file and config are retired. Run them, or filter with e.g. `-t R01`:

```sh
node_modules/.bin/vitest run tests/review95a76e4.test.ts
```

### Remediation notes (16/12/2026)

- **R03** A record is bound to the server connected when it is first queued; a later change keeps that binding. Settings → Send every record rebinds everything to the server connected now (the officer confirms the destination). Rows queued while disconnected go to the next server connected. Rows queued before 1.6.7 are bound to the server connected when the app first starts, or held (Settings: send them here, or stop holding) when none is. Notice jobs (issue, void, amendment, photos, service, evidence) keep the server they were signed or queued for and wait for it; Settings counts them apart ("Notice records for another server") and the held-record buttons never move or drop them. A later change to a scan, sighting or hot event follows the record to the server that received it.
- **R04** An impossible supplied date (restore, backend, another device) is not kept and marks the tag `invalidDate`: listed as "Date not valid", never applied until the permit is entered again. A tag stored before the mark existed with an impossible date is treated the same. A tag with no date applies as before. Handsets from before 1.6.7 ignore the mark.
- **R06** Each scan carries the officer at the shutter (`meta.officerNumber`); the server keeps it as the scan's officer and the uploading officer as `uploaded_by`. Signed in as another officer (a shared handset), the capturing officer is kept apart in `claimed_officer` (source `claimed`; shown as unverified, never as the scan's officer) and the sender is `uploaded_by`. Scans captured before 1.6.7 and sent by 1.6.7 have an explicitly unknown capture officer (R06: retain the capturing officer or explicitly unknown), with the sender as `uploaded_by`; scans sent by older handsets keep the sender, marked `upload`. An authenticated sender with no officer number held (`unknown`) verifies no officer: the capture officer is kept as `claimed`. An impossible permit date is kept as written (in the date shape) beside the `invalidDate` mark, so handsets before 1.6.7 still compare it as text.
- **R07** `infringements.case_class` (migration 025) is fixed at issue: `test` when signed as a test, `operational` on a live server, `unknown` for an unsigned notice on a test server. Unsigned notices issued before the migration are `legacy` and are classed once, at the first start after it (audited): `operational` on a live server; a test server leaves them `legacy` (never acted on), and a later live start does not class them, as they may be test-mode notices. The standalone server classes them at start; a host that runs `migrate` and `createApp` itself gets the same once-only classing on the first class-filtered console action. The column default stays `legacy`, so a notice an older instance issues during a rolling deploy is not fixed as `unknown`: once classed live, the server classes such notices (and `unknown` ones nothing decided) operational at its next class-filtered action (audited `late_notices_classified`); a test server leaves them for a supervisor. A live operational reissue may replace an undecided `unknown` notice as it may a `legacy` one. A notice signed as a test is classed `test` whoever wrote it, and is never replaced by or classed as operational. Once a deployment has run in test issue mode since the first pass (audited `case_class_test_mode`), late classing stops and such notices are left for a supervisor. A classing failure is logged and never fails a console read. Classing runs on each class-filtered console action and before a public look-up, by index, taking its lock only when there is work. Queued records bind only to a server this device has registered with, and not while Save and verify holds sync; records from before 1.6.7, Send everything and restored backups bind to the server Settings shows. A supervisor classes each such notice in the console (operational or unknown, with a reason; audited). A live server's operational reissue may replace a `legacy` notice; a test server refuses it until it is classed. Posting, payment simulation, online Pay now on the public notice page, summary and analytics act on the server's mode class only. On a live server an `unknown` notice may be classed operational only when nothing decided it is unknown: not a supervisor's `unknown` class, and not an issue on a test server (the issued event records `testServer`).
- **R10** Settings shows waiting, refused and held-for-another-server counts, last contact and last full delivery, and lists refused records. Refused records keep the error up and are not resent until the record changes or is sent again (or dismissed) from Settings. A service refused because its notice is voided or cancelled is listed as moot, not as an error; such rows from before 1.6.7 are marked moot on upgrade.

### Alert group and delivery work

- **R05** Run the overlap probe. Also open two groups before answering either. Verify distinct scan IDs, the correct answer per group and exactly one resolution per caller. Reload with both groups pending. Confirm both deadlines run and hardware SOS remains immediate with a stalled IndexedDB write.
- **R01** Delay A, answer it and open B. Complete A with success, failure and a null ID in separate runs. B remains pending until its own deadline, then sends once. Race its send with the server watchdog and verify one alert per hit.
- **R02** Fail a hit and its answer, disconnect for two retry periods, reload and reconnect. The original host receives both, with no duplicate event on replay. A different host receives neither. A handset that started local-only stays local. Verify the radio instruction remains visible without connectivity.

### Offline data and permits

- **R03** Use two isolated fixture contexts and approved test devices. Queue scan, timing, tag, list and hot event under A. Change to B before send and halfway through a 51-item flush. Inspect both fixture stores. B must receive zero A records and A must retain all unacknowledged jobs. Repeat after restart and a token refresh within A. Test legacy unbound jobs and explicit restore separately.
- **R06** Capture offline as A, change officer to B, reconnect, edit and resend. History and JSON retain A or explicitly unknown for legacy data. Audit identifies B as uploader. Verify OIDC and development paths separately. Require a verified identity binding or hold for A when attribution cannot be established.
- **R04** Cover backup, tag API, server round trip and already stored rows with bad format, 31 February, non-leap and leap days, reversed dates, omitted expiry and last valid day. Invalid supplied dates require review and cannot trigger an allowance extension.
- **R10** Mix one accepted, one transient and one permanent rejection in one batch. After restart and successful polling the counts remain disjoint, the error is discoverable and only the transient row retries. Correction requeues only the selected row.

### Case lifecycle and analytics

- **R07** Seed signed test, legacy unknown and operational fixtures. Toggle mode with an offline test upload outstanding. Only verified operational rows reach operational posting, exports and counts. Enforce at action time too. Keep the test watermark on reprint and PDF. Confirm simulation remains possible in the isolated trial.
- **R08** Test staff roles × test/live mode × case classification. Denied combinations leave status and payment timestamps unchanged. A permitted simulation is visibly labelled and audited once. Verify genuine payment handling separately.
- **R09** Run identical fixtures under UTC and Melbourne database sessions. Include local midnight, the skipped hour in spring and repeated hour in autumn. Verify totals and labels for two councils, including the console summary.

Use additive migrations and retain the old rows through reconciliation. Compare source and migrated counts by destination, actor and case class. If counts diverge, pause sends or posting, keep queues intact and revert readers only where they preserve isolation. Never erase a handset to recover a queue.

## Verification before merging each fix

Run `npm run build`, `npm run server:build`, `node --check server/console/console.js` and `npm test` with PLATEWATCH_TEST_DATABASE_URL set to an isolated disposable PostgreSQL 16 database. Run `npm run smoke`, `npm run smoke:backend` and `npm run smoke:map` sequentially. Include native tests for handset changes and the infrastructure suite for deployment changes. Record the SHA, environment, results and skips. Recheck live feature gates from an approved connected runner before release. Physical notice validation remains a separate owner decision.
