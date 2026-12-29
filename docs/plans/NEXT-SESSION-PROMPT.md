# First prompt for the next session

Paste the text below as the first message of a new Claude Code session on `civicmaps/platewatch`.

---

Continue PlateWatch from the handoff of 29/12/2026, on branch `workstream/patrol-test-1.14.0` and its draft PR #207. You may push to that branch. Keep #207 as a draft until the work is finished.

1. Start:
   - `git fetch origin` and check out `workstream/patrol-test-1.14.0`. Read `AGENTS.md`, then `docs/plans/HANDOFF-2026-12-29.md`, `docs/plans/RECORD-ISSUE-BRIEF.md`, `docs/plans/LIST-NAVIGATION-BRIEF.md` and `docs/plans/NOTIFICATIONS-AND-CONSOLE-BRIEF.md`.
   - Query Empirical memory with the tag `platewatch` (also `handoff` and `scar-tissue`), and read this repository's Claude Code memory notes.
   - If `main` has moved on, merge it into the branch. Do not rebase or force-push.
2. Check the live state against the handoff, and tell me what has changed:
   - `main` head (`91f9717` at handoff, the 1.14.0 code plus documents), open PRs (draft #207 from this branch), and their CI and Codex state;
   - the server version at `https://platewatch.civicmaps.com.au/api/health` and the app version at `/api/app/release` (both 1.14.0 at handoff);
   - whether another session is working on PlateWatch, so you do not touch its files.
   Trust `git log` and GitHub over the handoff where they differ.
3. If I have attached a diagnostics export, compare it with §4 of the handoff and report what it shows. Mask plates.
4. Then stop and give me a short status, the questions waiting on me (§5), and your recommended next step (§3). The next builds are, in order, issuing an overstay from its record, then list search, filters and Back, then clickable notifications, tagged vehicles and sign reports: propose each design in plain words for me to approve. Do not build, merge, deploy or tag until I say so.

Rules: follow `AGENTS.md` exactly. Fix every Codex finding, P2 and optional ones too. Merge only on my word. I push the tags. Never commit council data. Keep replies short and plain: I read them on my phone. My weekly usage may be low, so ask before starting anything large.
