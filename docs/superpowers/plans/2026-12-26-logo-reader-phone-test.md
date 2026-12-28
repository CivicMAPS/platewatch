# Logo reader phone test Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]` is done) syntax for tracking.

**Goal:** The small-model logo reader in the Android app, off by default, so matched patrols can be compared with it on and off.

**Architecture:** `LogoReader.java` holds the picture handling and the blank rules with no Android classes, so it is unit tested. `LogoModels.java` runs the two models with LiteRT on one background thread. `src/lib/logoMake.ts` cuts the area above the plate, queues the reads and combines text and logo.

**Tech Stack:** Java, LiteRT 1.4.2, TypeScript, Capacitor.

**Spec:** `docs/superpowers/specs/2026-12-24-logo-reader-design.md` (step 3; the owner asked for it with the small model on 26 December 2026)

## Decisions

- **LiteRT 1.4.2, ARM only.** Half the size of 2.5, and the models need nothing newer. On an emulator the reader fails and the make stays blank.
- **The search area is the export's** (`searchArea`), measured from the plate characters the app reads. They are narrower than the plate edges used in the trial; on the held-out photos, boxes from 80% to 100% of the plate's width made no clear difference.
- **Pillow's resize, in Java.** Android's own shrinking reads four pixels and speckles a large photo; the models were not taught with that.
- **Hot means Android's critical thermal status (4) or worse** (owner, 29 December 2026). It was the camera's heat indicator, which is on from status 1: on the first summer patrol the phone was at 1 to 3 all morning and no logo was read. Phones here work outdoors, in a case, often in full sun, so hot is normal. A logo waits 30 seconds and asks again, up to 40 waiting. A make already read from text is saved at once.
- **The officer never waits.** A read that ends after the save fills a blank make. Until it ends the record has no make, not even one from text in review, so the result does not depend on how fast the officer confirms.
- **`makeSource: 'logo'`** is stored only when the logo alone gave the make. Otherwise the make came from text or, by `vehicleSource`, the officer.
- **A badge read on patrol is already on the record** when its photo is read, and rule 5 keeps it. The logo is still read, for the log, so the two can be compared.
- **Read while still on patrol** (owner, 28 December 2026). A plate saved at the read, a new timing or a recorded permit, has its logo read straight after, on the reader's background thread. The camera then shows one line, "ABC123 · Mazda (logo)", for 4 seconds; the next replaces it, and an alert hides it. Words elsewhere in the photo are still read after the patrol: if they name another make, the make is cleared (rule 5). Before this, every logo was read after the patrol.
- **Every car, with or without a list** (owner, 28 December 2026). The first phone patrol had no list, so nothing was saved until review and no line could show. Each car's logo is now read after its plate check and alert. With no record yet the line only shows the make; it is saved at review, from the same read. No line shows while an alert is open, when badge and logo differ, or when a hot phone delays the read by 15 seconds or more. With the logo reader off, badge text still shows. Each line the camera did show is in the log (`make_shown`). When a second photo takes the first's place, the logo of the first counts, and the second's is read only when the first gave none, whichever ends first.
- **Shown at review and on the record**, with where it came from. The officer can edit it on the record (`makeSource: 'officer'`), and later reads leave it alone.
- **Patrol captures only.** Typed plates and the browser are unchanged.

## Tasks

- [x] `scripts/logo-reader`: train on every car (`all`), and `export.py` to convert the models
- [x] `LogoReader.java` and `LogoReaderTest.java`
- [x] `LogoModels.java`, `readLogo` in `PatrolCamera.java`, the LiteRT library
- [x] `src/lib/logoMake.ts`, `makeSource` on the record, `tests/logoMake.test.ts`
- [x] `scan.ts`: reads accepted without review, and reviewed captures
- [x] Settings → Diagnostics: "Read make from logo (test)", off, with the photo set's credit
- [x] Smoke test: the make reaches both kinds of record
- [x] The model files in the build (approved by the owner on 26 December 2026, as this repository is public)
- [ ] Matched patrols by the owner

## Measured before the phone (26 December 2026)

- **Accuracy.** The app's own Java code with the converted models, run on a computer over the trial's 47 full photos, each read by models that had not seen that car: 29 filled in, all 29 right, 18 blank. The trial's scripts gave 33 filled and 32 right. Plate boxes were simulated at 88% of the plate's width.
- **Size.** 11.1 MB in the built app: 7.1 MB library, 4.0 MB models. The limit is 15 MB.
- **Not measured.** Speed, heat and battery on a phone.

## Fixed on the way

A plate whose timing starts at the read is saved before its photo is read. When the officer then confirmed it in review, a make read from the photo, badge text included, was dropped. It now fills the blank. The smoke test failed on this before the fix.

This also applies with the logo reader off, so compare the two patrols with each other, not with earlier ones.

## The matched patrols

Same phone, same street, same time of day, one straight after the other, once the phone has cooled.

1. Settings → Diagnostics: clear diagnostics, leave "Read make from logo (test)" off. Walk for 30 minutes, passing at least 30 cars. Export diagnostics.
2. Clear diagnostics, switch it on, walk the same way for 30 minutes. Export diagnostics.
3. Send both exports. For the second, open each record and correct a wrong or blank make with Edit make; save a right one too, so it counts as checked. Each save is in the export (`make_set`).

| Compared | From the log |
| --- | --- |
| Right when filled, and how often blank, for each make | `logo_read` against `make_set` |
| Plate check time, 95th percentile | `rt_check` in both |
| Heat | `stats` in both |
| Time for each logo | `logo_read.durationMs` |
