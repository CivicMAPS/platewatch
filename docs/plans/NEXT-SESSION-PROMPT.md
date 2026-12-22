# First prompt for the next session

Paste the text below as the first message of a new Claude Code session on `civicmaps/platewatch`.

---

Laconic mode. Continue PlateWatch from the handoff of 21/12/2026.

1. Bootstrap:
   - `git fetch origin`. Read `docs/plans/HANDOFF-2026-12-21.md` (on `main`, or on branch `claude/handoff-2026-12-21` if its PR has not merged yet), then the files it lists in §1.
   - Query Empirical memory (tag `platewatch`, also `handoff`, `console-rebuild` and `scar-tissue`).
   - Set up the container as in §4: start PostgreSQL 16 and use the `pwtest` test database URL. Run `npm ci`, typecheck, the full Vitest suite and the builds, and confirm `main` is green before changing anything.
2. Check the live state against the handoff, and report what has changed since it was written:
   - `main` head (`708e02c` at handoff);
   - open PRs (#114, #115, #124, #126 and the handoff PR), with their CI, Codex and conflict state;
   - what other agent sessions are doing now (`list_sessions`, `list_events`), so you do not touch their files;
   - whether P8 or the ZQ310 field watch has been recorded in DEPLOY §16.
   Trust `git log` and GitHub over the handoff where they differ.
3. Then stop and give me:
   - a short status;
   - the open owner decisions from §6;
   - your recommended next step from §5.
   Do not start building, merging, deploying or tagging until I say so.

Rules: follow AGENTS.md exactly.
- Fix every Codex finding, P2 and optional ones too.
- Merge only on my word.
- I push tags.
- Never commit council data.
- Get my approval on designs before building new screens.
- Officers by number only in operational views.
- Never rebase or force-push.
