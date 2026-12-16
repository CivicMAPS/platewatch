# Remediation board

[Evidence](README.md) · [Voice pilot](PTT.md)

All rows start open. Roles are proposed owners. Replace the role with an assignee when claimed. Move through In progress, In review and Verified. Tick only after adding a fix PR, regression evidence and reviewer in the last column. Keep synthetic fixtures and omit identifiers from attachments.

| Done | ID | Priority | Owner | First change | Dependency | PR, evidence, reviewer |
| --- | --- | --- | --- | --- | --- | --- |
| [ ] | R05 | P1 | Handset | Bind answer to hit group before first await | None | — |
| [ ] | R01 | P1 | Handset | Reject stale completion for another group | Share R05 group ID | — |
| [ ] | R03 | P1 | Sync | Bind queues to verified destination and freeze each run | None | — |
| [ ] | R02 | P1 | Safety | Persist intended host and park undeliverable retries | R03 context key | — |
| [ ] | R06 | P1 | Data | Preserve capture actor separately from uploader | Coordinate schema with R03 | — |
| [ ] | R07 | P1 | Issuance | Classify cases and separate operational actions | Before any mode switch | — |
| [ ] | R08 | P2 | Console | Restrict simulated payment in API and UI | R07 | — |
| [ ] | R04 | P2 | Permits | Validate supplied dates across imports and sync | None | — |
| [ ] | R09 | P2 | Reporting | Use context timezone for hours and local days | None | — |
| [ ] | R10 | P2 | Sync UI | Separate blocked, waiting and delivered jobs | Reuse R03 quarantine states | — |

## Reproduction and closure

From the repository root on Node 24 with dependencies installed, run the focused tests with the command below. They use fake IndexedDB and mock hosts. The four baseline failures are deliberate assertions of the desired outcomes. Filter with e.g. `-t R01`. Move each resolved case into the normal suite and remove its duplicate here. Retire the separate config when empty.

```sh
node_modules/.bin/vitest run --config docs/review-95a76e4/vitest.config.ts
```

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
