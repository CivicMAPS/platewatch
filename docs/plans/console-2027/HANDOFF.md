# Console rebuild: handoff log

Read this first if you are continuing the console rebuild. Newest entry at the top. Add an entry with every commit: what changed, what was checked, and what comes next. The plan is in `README.md` and `ws1/WORKPLAN.md`.

## Rules that apply

- AGENTS.md workflow: branch `claude/console-ws1-commandmaps-shell` (PR #112), local checks before every push, CI and Codex clear, merge only on the owner's request.
- Never commit council data (plates, permits, observations).
- No inline scripts or styles: the console runs under `CONSOLE_CSP` in `server/app.ts`.
- Reference implementation: CivicMaps-preview `civicmaps/commandmaps` (read only).
- Owner UI rules: glanceable, nothing double-stacked, no repeated information, brief text, identifiers whole on one line.

## Log

### 18/12/2026 · Step 1: scaffold and `/console/next/`

- `console-app/`: Vite, React 19, Tailwind with the CivicMAPS tokens (`index.css` copied from CommandMAPS). Placeholder `App`.
- No `@vitejs/plugin-react`: its optional Babel 8 peer clashes with `vite-plugin-pwa`'s Babel 7 under `npm ci`. Vite 8 compiles JSX itself (`oxc.jsx.runtime: 'automatic'` in `console-app/vite.config.ts`). Fast Refresh in dev is the only loss.
- `npm run console:build` builds to `dist-console/` (git-ignored). `npm run typecheck` also checks `console-app/` (its own `tsconfig.json`, `jsx: react-jsx`).
- Server: `consoleNextDir` in `server/app.ts` and `server/main.ts`. `/console/next/` is served under `CONSOLE_CSP`; addresses with no extension fall back to `index.html`; assets are cached as immutable. The Dockerfile builds it and copies it to `dist-server/console-next`. The backend CI job runs `console:build`.
- Test: `tests/consoleNext.test.ts` (5 tests).
- Checked: typecheck, full Vitest on PG16 (131 files, 1,721 passed), `server:build`, `console:build`.
- Next: step 2, the CommandMAPS shell (`AppShell`, `ThemeProvider`, icons, error boundary) and sign-in. Add `scripts/smoke-console-next.mjs`.

### 18/12/2026 · Plan updated for React

- The owner approved React and TypeScript (Q1) and asked for small, regular commits with progress recorded for a second agent.
- Updated `README.md` (decision 1), `ws1/REQUIREMENTS.md` and `ws1/WORKPLAN.md` (layout, steps).
- Next: step 1, scaffold `console-app/` and the `/console/next/` route.
