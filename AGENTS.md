# Agent rules for PlateWatch

These rules apply to every agent working on this repository: Claude Code, Claude in chat or Cowork, Codex and any other agent.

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
