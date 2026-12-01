# WS3 — Owner decisions of 29/11/2026

Branch: `workstream/owner-decisions-2026-11-29` (from `main` @ `f11abe5`, after PR #11 and PR #12).
Source: owner answers to the S26–S35 open questions, recorded as Decisions in Empirical
(CivicMAPS-rebuild). Summary table: [../S26-S35-STATUS.md](../S26-S35-STATUS.md).

Each item ships as its own commit with tests; the smoke tests are extended where a screen changes.
Order: officer safety first, then evidence and payment correctness, then workflow, then the rest.

## 1. Officer safety

| # | Item | Scope | Acceptance |
|---|---|---|---|
| 1.1 | SOS on the camera (26c.3) | SOS button (≥ 44 px, top corner) on the web live camera calling the existing Code 1 path. | Smoke: Code 1 raised from the camera without leaving it. |
| 1.2 | SOS on the patrol overlay (33a.6) | Native button in `PatrolCamera.java` calling the bridge → Code 1. | Native unit test + manual device check. |
| 1.3 | Hardware shortcut | Volume-down ×3 within 2 s (owner: no preference, recommended pattern used 30/11/2026) raises Code 1 from any screen of the Android app, with a confirm vibration; key repeats ignored; an open patrol overlay is closed so the Code 1 banner shows. | JUnit `SosKeyDetectorTest`; manual device check. |

## 2. Payment and evidence correctness

| # | Item | Scope | Acceptance |
|---|---|---|---|
| 2.1 | Top-up cap (OQ30-1) | A newer paid to counts only within the allowance; flag on the record when a paid to runs past the allowance end. | Unit tests in `paymentLookup` / `offence`. |
| 2.2 | Space type (OQ30-7) | `spaceType` on restrictions (meter / ticket / time limit only / free): types, list form, release schema + adapters, hand-off. | Schema + importer + hand-off tests. |
| 2.3 | Expired ticket photo (OQ30-3) | Manual check *Ticket* with an expired ticket requires a ticket photo; photo joins the evidence package and hand-off. | Unit + smoke. |
| 2.4 | Paid-only restriction (OQ30-10, 30f) | New restriction kind with no allowance clock; 702 only; data standard + engine + offence. | Decision-table tests. |
| 2.5 | Offline lookup retry (OQ30-12) | Outbox job with the shutter time; re-send on reconnect; late result written through the serial payment queue. | Unit + backend smoke (offline then online). |
| 2.6 | Record manual check (30h.1) | Manual check form on the record for scans of an open timing; locked once issued. | Smoke. |
| 2.7 | Council offence table (OQ30-8) | Read labels from the host / backend offence table; built-in labels as fallback. | Unit. |

## 3. Field workflow

| # | Item | Scope | Acceptance |
|---|---|---|---|
| 3.1 | Confirm screen (26g.4) | Check disabled while blocked (banner shows why); new *Dismiss* to abort and go to the next scan. | Smoke. |
| 3.2 | Placeholder segments (26a.8, OQ26-14) | Scan disabled → *Report missing restrictions* (mandatory sign photo, side-of-street confirm/edit) → queued to backend / CommandMAPS → create an officer list for the shift. | Smoke + backend endpoint test. |
| 3.3 | Officer lists (OQ34-3) | End of day → *temporary lists* tab for reuse; records sync to the council plate history. | Unit (listPolicy) + smoke. |
| 3.4 | Capture-mode explainer (OQ33-1) | One-line card per mode on first use; *Don't show again* per mode. | Native + manual check. |
| 3.5 | Android permission health (OQ34-2) | Settings shows notifications and *Manage app if unused*, link to app info (APK only). | Manual device check. |

## 4. History, alerts, sync

| # | Item | Scope | Acceptance |
|---|---|---|---|
| 4.1 | Alerts (OQ35-4) | Add expired-permit sightings and scans waiting for a payment result to `alertKinds`. | Unit. |
| 4.2 | Cross-officer history (OQ35-5) | Server query API + client behind a setting / flag, off by default. | Server test; flag off by default. |
| 4.3 | Tag sync + CommandMAPS (OQ32-3) | Tags in the sync; console *Tagged vehicles* for supervisors+ with removal reasons and audit; removal propagates. | Server tests + backend smoke. |

## 5. Maps and drawings

| # | Item | Scope | Acceptance |
|---|---|---|---|
| 5.1 | OSM maps (OQ26-11, OQ34-1) | MapLibre/Leaflet with OSM tiles; offline tile pack per patrol zone; record map, day view. CSP + tile attribution. | Smoke (offline tiles render). |
| 5.2 | S32 drawings (OQ32-4) | FS and permit-zone pop-up variants added to the wireframe set. | Wireframe parity check. |

## Status (30/11/2026)

| # | Status | Commit / note |
|---|---|---|
| 1.1 | Done | `b282a11` |
| 1.2 | Done (PR #11, native SOS on the overlay); shown always since `b282a11` | — |
| 1.3 | Done | `ef93109` |
| 2.1 | Done | `fa99b70` |
| 2.2 | Done | `dfa9498` |
| 2.3 | Done | `cb5cd43` |
| 2.4 | Done by PR #11 (`paymentOnly` restriction) | — |
| 2.5 | Done | `953c812` |
| 2.6 | Done | `d832c09` |
| 2.7 | Done | `4c3716d` |
| 3.1 | Done | `23e7966` |
| 3.2 | Done | `608699c` (migration 007) |
| 3.3 | Done | `0d88670` |
| 3.4 | Done (needs a device check) | `63905b1` |
| 3.5 | Done (needs a device check) | `a69c31d` |
| 4.1 | Done | `932cef5` |
| 4.2 | Done, off by default (client setting + `PLATEWATCH_SHARED_HISTORY`) | `3420578` |
| 4.3 | Done (migration 008; console *Tagged vehicles*) | `27acb1b` |
| 5.1 | Done: offline packs per patrol zone in Cache Storage; online map from PR #11 | `5ed9a69` |
| 5.2 | Drawn: S32 32j (FS) and 32k (permit zone), 32i updated as built; parity ALL OK. The wireframe pack is not in this repository: the revised files are delivered with the session for the wireframe project. | — |

## Still open

- 5.1 offline packs need the council's own tile server (`VITE_PLATEWATCH_MAP_TILE_ORIGIN`): OpenStreetMap's public servers forbid bulk download. Default proposal: tiles served from an S3-compatible bucket in the field-test AWS account.
- 3.4 / 3.5 / 1.3 need a check on a field handset (no Android SDK in this environment; Java compiled and unit-tested only for the pure classes).
