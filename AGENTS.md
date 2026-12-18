# Agent rules for PlateWatch

These rules apply to every agent working on this repository: Claude Code, Claude in chat or Cowork, Codex and any other agent.

## The workflow (owner, 17 Dec 2026: established and must be followed)

This order keeps errors out of `main` and avoids rework. Do not skip or reorder steps.

1. **Branch and PR.** Work on a branch and open a PR to `main`. Never push to `main` directly.
2. **Check locally before pushing.** Run `npm run typecheck`, the full Vitest suite with PostgreSQL 16 (`PLATEWATCH_TEST_DATABASE_URL`, see `docs/BACKEND.md`), and `npm run server:build`. For Android code, also run the native unit tests. A bug fix comes with a test that fails without the fix.
3. **CI and Codex review, then merge** (see the section below). Fix every Codex finding first, including P2 and optional ones. Merging comes only on the owner's request.
4. **Version bump.** The last PR before a release carries a `Version x.y.z` commit that changes `package.json`, `package-lock.json` and `android/app/build.gradle` (`versionName`).
5. **Deploy the server before tagging,** following `docs/plans/DEPLOY-standalone-server.md`:
   - P1: CI passes on the commit you deploy.
   - P3: note the live task definition and take a manual snapshot `pre-<tag>-<yyyymmdd>`.
   - P4: `cdk diff` from a clean checkout. Only the image may change.
   - R1–R4: rehearse on a restored snapshot. Check that the new image migrates it and the old image still runs on it, then delete the copy.
   - P5–P7: `cdk deploy PlateWatchApp --exclusively`, watch the rollout, then check `/api/health`.
   - P8: handset smoke checks (§5).
   - Add a deploy log section to that file for every deploy.
6. **Release gates.** `npm run release:gates` must pass against the live server.
7. **Tag `v<version>`** on the deployed `main` commit. CI signs the APK and publishes it for in-app updates. Never tag a client release before its server is live. The agent's git proxy refuses tag pushes, so the owner pushes the tag.

Stop and report rather than continue if any step fails. Roll back as the deploy plan describes.

## Before merging a pull request

A PR is ready to merge only when **all** of these are true for its **current head commit**:

1. Every CI check has passed (test, backend, infrastructure, apk). A skipped CodeRabbit run is fine.
2. Codex has finished its code review of that commit and reports no unresolved findings. Check the `chatgpt-codex-connector` summary comment: its `codex-review-state` must show the head commit, `"status":"completed"` and `"has_unresolved_findings":false`.
3. There are no open review threads or merge conflicts.

Green CI alone is not enough. Codex findings marked P2 or "optional" still have to be fixed, or answered on their thread with the owner's agreement, before merging. Any push restarts both CI and the Codex review, so check both again afterwards.

**Why:** PR #106 (17 Dec 2026) was merged with green CI while two Codex P2 findings were still open. Both were real bugs: the console's entry editor could overwrite the wrong entry, and publishing a file that swapped two list names merged the two lists into one. They were fixed afterwards in a follow-up PR.

**How:** Codex starts its review when a PR is opened for review or when a draft is marked ready. To review again after a push, comment `@codex review`. Wait for the summary comment to show the new head commit before you merge.

## Data

Council data sets (plates, permits, disability observations) contain personal information. Never commit them to the repository.
