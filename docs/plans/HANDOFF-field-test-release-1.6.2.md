# Workstream handoff: PlateWatch 1.6.2 field-test release

**For:** a new session of the agent handling CivicMAPS/platewatch.
**Written:** 14/12/2026 by the session that built the hand-off contract (#51), the CivicMaps
verifier (TechCorp25/CivicMaps-rebuild#152) and the deploy plan (#54). Updated the same day for #58
(BE-19) and #52.
**Companion:** CivicMaps-rebuild has its own field-test workstream for the alpha runtime
(`docs/plans/field-test-release-2026-12/README.md` in that repository). The two releases are
independent; neither waits for the other.

**Read first:**
- [`DEPLOY-standalone-server.md`](DEPLOY-standalone-server.md): the deploy plan. Step numbers
  (R1–R4, P1–P11, §5 checks) refer to it.
- [`../INFRINGEMENT-CONTRACT.md`](../INFRINGEMENT-CONTRACT.md): the contract and the release gates.
- [`../ANDROID-RELEASES.md`](../ANDROID-RELEASES.md): the release runbook.

## Session start prompt

Paste this as the first message of the new session:

```text
You are running the PlateWatch 1.6.2 field-test release on CivicMAPS/platewatch.

1. Orient (before any change)
   - Read docs/plans/HANDOFF-field-test-release-1.6.2.md (the run contract), then
     docs/plans/DEPLOY-standalone-server.md, docs/INFRINGEMENT-CONTRACT.md (release gates) and
     docs/ANDROID-RELEASES.md.
   - Empirical: query tags [platewatch] and [CivicMaps-rebuild, platewatch] for the latest owner
     decisions and status; tagsAll [platewatch, scar-tissue] before deploying.
   - git fetch origin; note main's head. Another agent merges branches into main: if main has
     moved past e3342b8, list any server/, deploy/ or migration change and stop if there is one
     (handoff "Where things stand").
   - Check live: curl -s https://platewatch.civicmaps.com.au/api/health
   - State in one line what you loaded and any conflict.

2. Work the tasks T1, T1b, T2, T3, T4, T5 in order. Each has its own pass condition; stop and
   report at the first failure. AWS actions only as the handoff allows (the owner approved the
   deploy with option A). Never the data move, create-account, or anything in CivicMaps-rebuild.

3. Record each step in Empirical in the same turn (owner words as authorType user, your work as
   agent), and report to the owner at the end of T2, T4 and T5.
```

## The owner's approvals

| Date | Approval |
|---|---|
| 14/12/2026 | **Deploy** the standalone server from `main` for field testing. |
| 14/12/2026 | **Tag** `main` with the new release once both gates are closed. |
| 14/12/2026 | **Pre-deploy check: option A**, a rehearsal on a restored snapshot (deploy plan §3, R1–R4). |
| 14/12/2026 | **#52** is fixed as part of this release (task T1b). |
| 13/12/2026 | **BE-19** answered (D41): adopt the rebuild's own-alert and console-visibility rules. Built in #58 and merged; it ships in this release. |

**Not approved, do not do:**
- the WS4 data move (`move-data --apply`, deploy plan P11);
- `create-account`;
- any CivicMaps-rebuild change or deploy;
- force-pushes to `main`, or moving or deleting a published tag.

## Where things stand (14/12/2026, about 01:45 UTC)

| Item | State |
|---|---|
| `main` | `e3342b816ead3be0f45842ec6c24444bd276d94f`, package 1.6.2. Verified locally: `tsc` OK, vitest 1,256 passed and 1 skipped (PostgreSQL 16), `npm run build` and `npm run server:build` OK. Hosted CI was still running when this was written; check it. |
| Since the first plan (`3f1e16a`) | #58 (BE-19 safety rules): `server/` and tests only. **No migration, no `deploy/` change** (`staff.officer_number` exists since 002). The plan's §1 and §5 cover it. |
| Live server | 1.5.5 (`3d808cd`), features `["tag-permits"]`, migrations up to 017 |
| Gate `civicmaps-verifier-handoff-1.1` | **Ready to close** (T1). #152 was merged as `0cdcdfba49db13c8addf6cbb17d37c5c5c463561` (21:12 UTC 13/12/2026) with CI green. Its `handoffContract.ts` is byte-identical to `main`'s. |
| Gate `standalone-server-handoff-1.1` | Open until the deploy (T2); closed in T3 |
| Last release | v1.6.1 (`52daa0d`), published 13/12/2026 before the gates existed |
| #52 (`smoke:backend` stale text) | Open; fixed in T1b |
| `android/app/build.gradle` | `versionName "1.6.0"`; fixed in T1 |

## Tasks, in order

### T1. Release-prep PR (merge before the deploy)

Branch from `main`. One PR, no behaviour change:

1. **`release-gates.json`:** close the CivicMaps gate only:
   ```json
   "satisfiedBy": {
     "pr": "https://github.com/TechCorp25/CivicMaps-rebuild/pull/152",
     "mergeCommit": "0cdcdfba49db13c8addf6cbb17d37c5c5c463561",
     "approvedBy": "owner, 14/12/2026"
   }
   ```
   Leave `standalone-server-handoff-1.1` as `null`.
2. **`tests/releaseGates.test.ts`** ("the repository checker agrees with the file", about line 53):
   add `'--offline'` to the checker's arguments.
   - Without it, once T3 records the deployment, every CI test run fetches the live
     `/api/health`. CI then depends on the network, and a server rollback would fail every build.
   - The live check still runs where it matters: in the CI gate step and in `npm run android:release`.
   - Also add an assertion that the repository checker **without** `--offline` refuses while the
     server gate is open.
3. **`android/app/build.gradle`:** `versionName "1.6.0"` → `"1.6.2"`. Today Android's app info
   shows 1.6.0. The in-app update manifest already takes 1.6.2 from `package.json`.
4. **Checks:**
   - `npx tsc --noEmit -p .`;
   - `npx vitest run` with `PLATEWATCH_TEST_DATABASE_URL` set;
   - `npm run build`, `npm run server:build`;
   - `node scripts/check-release-gates.mjs --offline` must fail **only** on the server gate.
5. Merge once CI is green. It is covered by the owner's approval of this release; if in doubt, ask.

### T1b. Fix #52: `smoke:backend` (merge before the deploy)

A separate small PR that says `Fixes #52`. It changes `scripts/smoke-backend.mjs` only.

1. `scripts/smoke-backend.mjs:273` waits for `Device key awaiting approval`. #37 renamed that
   banner to `Awaiting approval` (`src/ui/views/settings.ts:418`). Match the current banner.
2. Run the smoke to the end. The later steps (console approval, issue, confirmation, void,
   reissue) have not run since #37 and may wait for other renamed text. Fix each one against the
   current UI. **Change the script, not the app.** If a step fails because the app is wrong, stop
   and report it as a new issue.
3. Make it exercise this release: the issue step should produce a 1.1 hand-off (the `issued` event
   has `handoffContract: "1.1"`), against the server built from `main`.
4. How to run (from #52): PostgreSQL 16 and a disposable database the smoke may wipe; Chromium at
   `/opt/pw-browsers/chromium`.
   ```sh
   npm ci && npm run build && npm run server:build
   PLATEWATCH_TEST_DATABASE_URL=postgres://…/platewatch_smoke CHROME_PATH=/opt/pw-browsers/chromium npm run smoke:backend
   ```
5. Pass: the full backend flow passes, and `npm run smoke` stays 58/58. Put both outputs in the PR.
6. Merge once CI is green (covered by the owner's 14/12 instruction to fix #52).

### T2. Rehearse, then deploy the server (deploy plan R1–R4, P1–P8)

1. **R1–R4 first** (option A). All four must pass. On any failure: stop, delete the temporary
   instance and report to the owner. Do not go on to P5.
2. **Then P1–P8 exactly.** Deploy `main` as it is after T1 and T1b. Neither changes `server/`,
   `deploy/` or a migration, so the server is the one the plan describes. If anything else has
   landed there since `e3342b8`, stop and re-check plan §1–§2 first.
3. **Before P5, tell the supervisors:** after the deploy they see fewer alerts on the console, and
   can't act on alerts about themselves (BE-19). Their field feedback depends on knowing this.
4. Record the deployed commit (the full hash from your clean checkout).
5. The **pass signal** is P7: `/api/health` lists `handoff-1.1`. Then run all P8 checks
   (plan §5, items 1–13, including 12 for BE-19).
6. On any abort condition, roll back the image (plan §2) and report. Do not continue to T3.
7. Report to the owner: R1–R4 logs, the deployed commit, P7 output, P8 results.

### T3. Close the server gate (P9)

PR: set `standalone-server-handoff-1.1`:

```json
"satisfiedBy": { "version": "1.6.2", "commit": "<the full commit deployed in T2>", "approvedBy": "owner, 14/12/2026" }
```

- `npm run release:gates` (live) must exit 0.
- Merge once CI is green. CI's own test runs use `--offline` after T1.

### T4. Tag and publish (P10)

1. Tag `v1.6.2` on `main` after T3's merge: an annotated tag on the merge commit.
2. Watch the tag's "Test & build APK" run. Each of these must succeed:
   - the gate step (`ok=true`);
   - the signed release build;
   - the signer check;
   - "Publish release for in-app updates".
3. Confirm the update manifest serves 1.6.2. A handset on v1.6.1 should be offered the update.
4. **If the gate step fails on the tag:** the run fails and nothing is published. Fix the cause and
   re-tag **only** with the owner's approval. Never delete or move a published tag.

### T5. After the release

- Run the 1.6.2 handset checks against the live server again: plan §5 items 4, 6, 7, 8, 9 and 12.
- Report to the owner:
  - the deployed commit;
  - P7 output;
  - the P8 results;
  - the tag run's link;
  - the outcome of any rollback.
- Record in Empirical (tags `platewatch`, `CivicMaps-rebuild`): the deploy, the gate closures and
  the release. Record the owner's approvals as `authorType: user`, and your work as `agent`.
- **Done when:** the live server lists `handoff-1.1`, both gates are closed on `main`, v1.6.2 is
  published, #52 is closed, and the owner has the report.

## Things to know

- **A 1.6.2 handset refuses every infringement issue until the server lists `handoff-1.1`.** This is
  by design (the host version gate): no number is used. Before T2, keep debug builds of `main` off
  field handsets.
- **CI only signs a release while every gate is closed.** Until then a `v*` tag fails, `main` builds
  only the debug APK, and `npm run android:release` stops.
- **Rollback after T4:**
  - The server image can still roll back (plan §2).
  - Clients cannot roll back through in-app updates.
  - If the server must roll back after 1.6.2 is out, 1.6.2 handsets fall back to refusing issues,
    which is safe: no number is used. Tell the owner at once.
- **Migration 020 is not reversible with SQL** once the new image has served traffic (plan §2).
  Roll back by image only.
- **BE-19 is live with this deploy** (#58). Own-alert actions get 403 `own_alert`. A supervisor or
  compliance lead sees every Code 1, alerts about themselves and the soft Code 1s addressed to
  them; dispatch sees every alert.
- **CivicMaps side:** nothing is needed for the standalone field test. The CivicMaps agent releases
  the alpha runtime separately, under its own owner instruction.

## Open with the owner (not blocking this release)

| Item | Recommendation given 14/12/2026 |
|---|---|
| 1.0-standalone cut-off date | Set it after v1.6.2 is published, no earlier than about 4 weeks after; confirm it once every handset has updated. |
| Q15: retirement periods | 30 consecutive days with no calls. For the old safety route names, count from a handset release that uses `/api/safety`; for `X-Officer-Number` and the roster pick, from when every officer has an account. |
| The data move (P11) | After 1–2 weeks of clean field testing on 1.6.2, in its own window, rehearsed on a restored snapshot (`move-data`, then `--rollback`). Name the first compliance lead beforehand. |
