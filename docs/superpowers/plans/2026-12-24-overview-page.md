# Overview Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A glanceable overview with a GPS-aware Scan button, a separate Lists page, and a check-only scan with no list.

**Architecture:** `home.ts` becomes the Lists page; its kerb drawing moves to a shared module. A pure function decides what the Scan button would scan, and the new overview only draws it. The no-list scan is a built-in, never stored, empty hot list.

**Tech Stack:** TypeScript, lit-html, IndexedDB, Vitest, puppeteer smoke scripts.

**Spec:** `docs/superpowers/specs/2026-12-24-overview-page-design.md`

## Global Constraints

- Colours are CivicMAPS tokens only; every status is colour + icon + text; red is Code 1 only.
- Touch targets at least 44 px. Brief text, nothing shown twice, no title in the header.
- No server, console or native change. The no-list list is never stored.

## Review Focus

- Handset near a corner: asks, never picks a segment.
- Fix goes stale while the overview is open: the GPS choice is withdrawn without a tap.
- List chosen by the officer is deleted elsewhere: falls back to GPS.
- Plate with an open timing, scanned with no list: shown, and still running afterwards.
- No-list record opened, corrected and listed in history: reads "No list", not "Deleted list".

---

### Task 1: What the Scan button scans

**Files:** Create `src/lib/scanTarget.ts`; Test `tests/scanTarget.test.ts`

**Interfaces — Produces:** `scanTarget(kerbs, near, fix, pick): ScanTarget`; `ScanPick`; `getScanPick/setScanPick`; `segmentCandidates`.

- [ ] Write failing tests: one list per side with side named; side unclear asks; both-sides list applies; only the other side listed asks; two segments within accuracy asks; beyond reach is none; reference placeholder gives way to a real list; officer pick wins and survives moving; card pick ends on the next segment; deleted pick falls back.
- [ ] Run `npx vitest run tests/scanTarget.test.ts`: fails, module missing.
- [ ] Implement, run again: passes. Commit.

### Task 2: No-list scan

**Files:** Create `src/lib/noList.ts`; Modify `src/ui/views/scan.ts`, `src/lib/capture.ts`, `src/lib/corrections.ts`, `src/ui/views/record.ts`, `src/ui/views/history.ts`; Test `tests/noList.test.ts`

**Interfaces — Produces:** `NO_LIST_ID = 'no-list'`, `NO_LIST: HotList`, `isNoList(id)`, `openTimings(observations, key, at)`.

- [ ] Write failing tests: `evaluate` with `NO_LIST` still returns hot hits and decides `hot_none`; `openTimings` returns only this plate's running timings; correcting a no-list record keeps it `reviewed` with no timing.
- [ ] Implement; run; commit.

### Task 3: Lists page and overview

**Files:** Create `src/ui/kerbCard.ts`, `src/ui/views/overview.ts`, `src/ui/views/chooseList.ts`; Rename `src/ui/views/home.ts` to `lists.ts`; Modify `src/main.ts`, back links to the old page, `history.ts`

**Interfaces — Consumes:** Tasks 1 and 2.

- [ ] Move kerb drawing; keep `kerbTitle` tests green from the new module.
- [ ] Build the three pages and routes `/`, `/lists`, `/choose`.
- [ ] `npm run typecheck` and `npx vitest run`: pass. Commit.

### Task 4: End-to-end and docs

**Files:** Modify `scripts/smoke-test.mjs`, `scripts/smoke-backend.mjs`, `scripts/patrol-map-smoke.mjs`, `docs/DESIGN-SYSTEM.md`, `README.md`

- [ ] Point list checks at `#/lists`; add overview, choice and no-list scan checks with screenshots.
- [ ] Run typecheck, full Vitest with PostgreSQL 16, server build, and every smoke script. Look at the screenshots. Commit, push, draft PR.
