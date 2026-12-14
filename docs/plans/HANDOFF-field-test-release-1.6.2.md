# Handoff: PlateWatch 1.6.2 field-test release (server deploy, release gates, tag)

**For:** the agent handling CivicMAPS/platewatch. **Written:** 14/12/2026, by the session that built
the hand-off contract (#51), the CivicMaps verifier (TechCorp25/CivicMaps-rebuild#152) and the
deploy plan (#54).
**Read first:**
- [`DEPLOY-standalone-server.md`](DEPLOY-standalone-server.md): the deploy plan; the step numbers below refer to it;
- [`../INFRINGEMENT-CONTRACT.md`](../INFRINGEMENT-CONTRACT.md): the contract and the release gates;
- [`../ANDROID-RELEASES.md`](../ANDROID-RELEASES.md): the release runbook.

## Goal

Field testers get PlateWatch **v1.6.2** through in-app updates, against a standalone server that
accepts hand-off contract 1.1.

## The owner's approvals (14/12/2026)

- **Deploy** the standalone server from `main` for field testing.
- **Tag** `main` with the new release once the gates are closed.

- **Pre-deploy check: option A**, a rehearsal on a restored snapshot (deploy plan §3, R1–R4).
  Chosen by the owner on 14/12/2026.

**Not approved, do not do:**
- the WS4 data move (`move-data --apply`, deploy plan P11);
- `create-account`;
- any CivicMaps-rebuild change or deploy;
- force-pushes to `main`.

## Where things stand

| Item | State |
|---|---|
| `main` | `3f1e16ae93d627020dd20ee2a2f34efa2e52c08b`, package 1.6.2; CI (test, apk) green |
| Live server | 1.5.5 (`3d808cd`), features `["tag-permits"]`: no `handoff-1.1` |
| Gate `civicmaps-verifier-handoff-1.1` | **Ready to close.** #152 was merged as `0cdcdfba49db13c8addf6cbb17d37c5c5c463561` (21:12 UTC 13/12/2026) with CI green. Its `handoffContract.ts` is byte-identical to `main`'s. |
| Gate `standalone-server-handoff-1.1` | Open until the deploy (P5–P8) |
| Last release | v1.6.1 (`52daa0d`), published 13/12/2026 before the gates existed |
| #52 (smoke:backend stale text) | Not needed for this release |

## Tasks, in order

### T1. Release-prep PR (can merge before the deploy)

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
2. **`tests/releaseGates.test.ts:53`** ("the repository checker agrees with the file"): add
   `'--offline'` to the checker's arguments.
   - Without it, once T3 records the deployment, every CI test run fetches the live
     `/api/health`. CI then depends on the network, and a server rollback would fail every build.
   - The live check still runs where it matters: in the CI gate step and in `npm run android:release`.
   - Also add an assertion that the repository checker **without** `--offline` refuses while the
     server gate is open.
3. **`android/app/build.gradle`:** change `versionName "1.6.0"` to `"1.6.2"`. Today Android's app
   info shows 1.6.0. The in-app update manifest already takes 1.6.2 from `package.json`.
4. **`docs/BACKEND.md` §Migrations:** "the next is `018_`" becomes "the next is `021_`".
5. **Checks:**
   - `npx tsc --noEmit -p .`;
   - `npx vitest run` with `PLATEWATCH_TEST_DATABASE_URL` set;
   - `npm run build`, `npm run server:build`;
   - `node scripts/check-release-gates.mjs --offline` must fail only on the server gate.
6. Merge it once CI is green. It is covered by the owner's approval of this release; if in doubt, ask.

### T2. Deploy the server (deploy plan P1–P8)

- Run R1–R4 first (option A, chosen 14/12/2026). All four must pass; if any fails, stop, delete the
  temporary instance and report to the owner. Do not go on to P5.
- Then run P1–P8 exactly.
- **Deploy `main` as it is after T1.** T1 changes no `server/` file, so the server is the one this
  plan describes. If anything else has landed in `server/` since `3f1e16a`, stop and re-check plan
  §1–§2 first.
- Record the deployed commit (the full hash from your clean checkout).
- The **pass signal** is P7: `/api/health` lists `handoff-1.1`. Then run all P8 handset checks
  (§5, items 1–12).
- On any abort condition, roll back the image (§2) and report. Do not continue to T3.

### T3. Close the server gate (P9)

PR: set `standalone-server-handoff-1.1`:

```json
"satisfiedBy": { "version": "1.6.2", "commit": "<the full commit deployed in T2>", "approvedBy": "owner, <date>" }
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

- Run the 1.6.2 handset checks against the live server again: §5 items 4, 6, 7, 8 and 9.
- Report to the owner:
  - the deployed commit;
  - P7 output;
  - the P8 results;
  - the tag run's link;
  - the outcome of any rollback.
- Record in Empirical (tags `platewatch`, `CivicMaps-rebuild`): the deploy, the gate closures and
  the release. Record the owner's approvals as `authorType: user`, and your work as `agent`.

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
- **BE-19** (#55: console visibility and own-alert actions) is open with the owner. It does not
  block this release.
- **CivicMaps side:** nothing is needed for the standalone field test. The CivicMaps verifier is
  merged. Deploying it, and declaring `handoffVersions` on the EnforcementMAPS host, are CivicMaps
  adoption steps 2–3. They have their own owner instructions and matter only when CivicMaps embeds a
  1.1-emitting PlateWatch client.
