# PlateWatch remediation workplan · 14 December 2026

The [assessment](../ASSESSMENT-2026-12-14.md) contains the evidence and baseline. Suggested owners and effort ranges are planning estimates in engineering days. They exclude council decisions, hardware access and deployment windows. No remediation is included in this review commit.

## Immediate controls

1. Field lead should keep trial devices with issued or unsent records out of list deletion, purge and backup restore workflows pending reconciliation. Coordinate any retention exception with the records owner. Check outstanding uploads against the console before device replacement.
2. Operations should independently check suspect dates and refresh posting eligibility immediately before mailing. Escalate discrepancies to the supervisor.
3. Release lead should rerun the existing release gate from the intended runner and verify the external host contract with CIVICMAPS_REBUILD_DIR set. Preserve the block on failure. Record the checked commit, deployed version and feature response.

## Wave 1 · Evidence and decisions

Start A and B together. C depends on A's preservation rules. D and E can proceed independently.

| PR | Proposed owner and effort | Deliverable and acceptance |
|---|---|---|
| A · F01, F02 | Client storage, 3–5 days | Define protected scan IDs from issued observations, evidence references, history and outstanding jobs. Apply inside IndexedDB transactions to single deletion, local and remote list deletion and purge. Test two photographs, ticket photos, shared lists, pending and synced cases. Verify both hashes and observation links survive, unrelated expired data clears and missing payloads raise a visible reconciliation error. |
| B · F04 | Permits, 1–2 days | Share real-date validation across JSON, CSV, legacy reads and backup. Test 29 February in leap and ordinary years, month 13, reversed dates, optional start and grace boundaries. Timed and permit-zone screens must never label malformed dates valid. |
| C · F03, F07 | Client storage and sync, 3–5 days | Preview affected counts and conflicts. Reject destructive changes to protected data. Specify which restored rows may sync and require destination reconciliation before replay. Merge old and new snapshots in both orders, restore twice on an empty device and interrupt mid-write. Verify no rollback, duplicate delivery or partial state. |
| D · F05 | Server and console, 1–2 days | Agree status transitions with operations. Recheck eligibility under the existing row lock. Exercise two sessions with a void between queue read and posting. Verify conflict feedback, unchanged posted_at and no false lifecycle event. Retrying a completed posting must remain idempotent. |
| E · F06 | Patrol client, 2–3 days | Extend the scan transaction to include the review marker. Inject write failure, close immediately after capture, restart twice and review once. Require either a complete recoverable timing or a visible failure with no orphan. Repeat on Android. |

**Exit decision.** QA should retain regression tests for each reproduced case and verify a representative offline issuance through reconnect, evidence package generation and restore. Compare first and current image hashes, number, status and audit events. The field lead should review any historical gaps separately. Code changes cannot reconstruct missing photographs.

## Wave 2 · Release reliability and retention

| PR | Proposed owner and effort | Deliverable and acceptance |
|---|---|---|
| F · F11, F12 | Build engineering, 1–2 days | Align Node engines, lock metadata and setup docs. Separate default backend smoke from the Maps fixture. Add CDK test and synth checks. On a fresh runner verify both browser suites, record intentional skips and fail on missing database configuration. |
| G · F09 | Release engineering, 1–2 days | Test initial publication, failed read, unchanged native hash, changed hash and overlapping tags against a disposable store. Failed reads must leave latest.json untouched. An older build must never replace a newer one. |
| H · F10 | PWA, 1–2 days | Derive OCR paths from asset bytes. Warm build A, install B with changed assets, then go offline. Confirm B reads a fixture with matching worker, model and core. Keep A usable until B is ready. |
| I · F08 | Records owner and platform, 2–4 days for handset and policy design | Seed more than 20,000 events across sessions shorter than 250 writes. Verify startup bounds, newest-event retention and export. Inventory server tables, object versions, logs and backups. Obtain sign-off on expiry, legal holds and audit records before separately estimating server deletion jobs. |

## Verification and rollout

- Run the root build, database suite, both browser suites and deployment checks from the assessment. Compare results by suite and explain changes to skips. Run Gradle testDebugUnitTest and assembleDebug with the CI SDK. Test low storage, process loss, camera, alarm volume restoration, Bluetooth printing and offline restart on representative handsets.
- Pilot with synthetic cases on a limited device group. Track missing evidence, unresolved restore conflicts, oldest pending upload, unrecovered patrol items and stale posting attempts. Require zero unexplained evidence mismatches or lost review items before widening rollout.
- If a mismatch appears, stop expansion and pause destructive maintenance. Preserve the database and outbox, compare against the server and recover from verified copies under records-owner supervision. Revert only to a build compatible with the stored schema. Exercise that rollback on a copy before release.

## Implementation record · PR 64

The waves above describe the original plan. The changes are grouped on one branch at the owner's request.

- F01–F03 and F07. Local destructive operations refuse protected records. Remote list removal preserves issued history while hiding the deleted list. Connected devices retain queued sightings through disconnect. Merge rejects collisions with protected history as a unit. Restore treats historical scans, timings, tags and events as local archives. Review the council, device and newer server edits before explicitly sending all records. Lists and pending sign reports retain their existing sync behaviour. A backup does not transfer a signing identity.
- F04–F06. Permit intake checks calendar validity. Posting checks the queue's existing eligibility rules under the row lock. Escalate mail sent before a void to the supervisor for reconciliation. Patrol review markers commit with the timing.
- F08. Diagnostic pruning runs at startup and periodically. Records inventory for approval includes IndexedDB history, diagnostics and exports, PostgreSQL observations, scans, events, notices and audit tables, local or versioned S3 photos, service logs and seven-day CDK database backups. The records owner must specify the clock, expiry, hold authority, disposal evidence and recovery exceptions for each class. No automatic server deletion is authorized by this plan.
- F09–F12. Publication uses conditional object writes. On a conflict check the current manifest and build number before retrying. OCR files share a content digest. CI checks both browser builds and the infrastructure package. Node support and deployment notes are aligned.

Field acceptance still requires hardware checks, live compatibility confirmation, policy approval and a pilot. Merging code does not complete these operational controls.
