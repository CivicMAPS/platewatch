# Console rebuild: handoff log

Read this first if you are continuing the console rebuild. Newest entry at the top. Add an entry with every commit: what changed, what was checked, and what comes next. The plan is in `README.md` and `ws1/WORKPLAN.md`.

## Rules that apply

- AGENTS.md workflow: branch `claude/console-ws1-commandmaps-shell` (PR #112), local checks before every push, CI and Codex clear, merge only on the owner's request.
- Never commit council data (plates, permits, observations).
- No inline scripts or styles: the console runs under `CONSOLE_CSP` in `server/app.ts`.
- Reference implementation: CivicMaps-preview `civicmaps/commandmaps` (read only).
- Owner UI rules: glanceable, nothing double-stacked, no repeated information, brief text, identifiers whole on one line.

## Log

### 18/12/2026 · Plan updated for React

- The owner approved React and TypeScript (Q1) and asked for small, regular commits with progress recorded for a second agent.
- Updated `README.md` (decision 1), `ws1/REQUIREMENTS.md` and `ws1/WORKPLAN.md` (layout, steps).
- Next: step 1, scaffold `console-app/` and the `/console/next/` route.
