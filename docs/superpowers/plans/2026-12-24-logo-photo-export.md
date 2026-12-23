# Logo photo export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]` is done) syntax for tracking.

**Goal:** A one-off export on the handset of photos of the area above each plate, labelled with the confirmed make, to train and test the logo reader.

**Architecture:** `src/lib/logoPhotos.ts` holds the rules (which makes count, where to crop, what to cover, the ZIP) with the photo reader passed in, so it is tested without a camera or canvas. `src/lib/logoPhotoReader.ts` does the canvas and ML Kit work. `src/ui/logoPhotos.ts` is the Settings card.

**Tech Stack:** TypeScript, lit-html, IndexedDB, the existing `patrol.readText` (ML Kit) and `zipStore`. No new dependency, no native change.

**Spec:** `docs/superpowers/specs/2026-12-24-logo-reader-design.md` (step 1; approved 24 December 2026)

The owner asked for the plan and the build together, so it is built in the same session.

## Global Constraints

- Search area: 1.5 plate widths wide, centred on the plate, reaching 2.5 plate widths above it.
- "The export holds only crops and makes: no plates, locations, times or officer details."
- "The owner looks through it before sharing it."
- "Only makes set by an officer, or on an issued notice, count as correct."
- "Photos where the plate is not found again are skipped."
- Crops never enter this repository. Android app only; the browser has no ML Kit.

## Decisions

- **One vehicle, one label.** A confirmed make applies to every saved photo of that plate. Two different confirmed makes: the vehicle is left out. A reissued notice replaces the one it corrects.
- **Vehicle numbers are random** (`v001`…), so photos of one vehicle can stay on one side of the test split without naming the plate.
- **The data bar goes first.** Evidence photos carry the plate, place and time in a bar underneath; it is cut off before the plate is looked for.
- **Other plates are covered.** Any line above the plate that could be a plate (4 or more characters with a digit) is painted over. ML Kit can miss one, so the owner's look-through is still needed.

## Review Focus

- The data bar holds the plate as text: it must never be taken for the vehicle's plate. A photo whose bar is not where expected is skipped.
- Another vehicle's plate in the crop: painted over.
- The plate at the top of the photo: skipped, not a sliver.
- One unreadable photo: counted and skipped; the rest continue.
- Settings closed part-way: the work stops, and nothing is shared.

---

### Task 1: The rules

**Files:** Create `src/lib/logoPhotos.ts`; Test `tests/logoPhotos.test.ts`

**Interfaces — Produces:**
- `confirmedMakes(scans, bundles): { makes: Map<string, ConfirmedMake>; conflicts: number }`, keyed by `plateKey`; `ConfirmedMake = { make: string; source: 'officer' | 'notice' | 'test_notice' }`
- `searchArea(plate: Rect, photo: Size): Rect | null`
- `findPlate(lines: readonly TextLine[], plate: string): TextLine | null`
- `platesToCover(lines, plate: string, area: Rect): Rect[]`
- `collectLogoPhotos({ scans, bundles, open, onProgress, stopped, random }): Promise<LogoPhotoSet>`
- `logoPhotosZip(photos: readonly LogoPhoto[]): Promise<Blob>`
- `OpenPhoto = (scan) => Promise<{ lines; width; height; crop(area, cover): Promise<Blob> } | null>`

- [x] Write the tests, run `npx vitest run tests/logoPhotos.test.ts`, expect FAIL (module missing)
- [x] Implement; expect PASS; commit

### Task 2: Read the photo on the handset

**Files:** Create `src/lib/logoPhotoReader.ts`; Modify `src/lib/capture.ts` (`dataBarHeight(width: number, lines: number): number`, used by `drawDataBar`); Test `tests/logoPhotos.test.ts`

**Interfaces — Produces:** `openEvidencePhoto: OpenPhoto`; `barIsBlack(pixels: Uint8ClampedArray): boolean`

- [x] Test `dataBarHeight(2560, 3)` is 194 and `barIsBlack` accepts JPEG noise and rejects road; expect FAIL
- [x] Implement; expect PASS; commit

### Task 3: Settings → Data & backup → Logo photos

**Files:** Create `src/ui/logoPhotos.ts`; Modify `src/ui/views/settings.ts`; Check in Chromium with a stand-in ML Kit

- [x] Prepare, with progress and Stop; then a grid of crops with their makes, tap to leave one out; count per make; Save
- [x] Drive it in Chromium: seeded records, a crop left out, and the ZIP opened to confirm it holds only crops and `crops.csv`
- [x] Full checks: typecheck, full Vitest with PostgreSQL, `npm run server:build`, `npm run build`; commit
