# CoPP system lists, 14 December 2026: field test and list archive consolidation

These are the kerb lists published as **system lists** to council handsets. They are the 14 Dec
handset export (app 1.6.1) consolidated with the archive of every CoPP list captured so far. Each
council's lists go only to that council's officers: CoPP kerbs to CoPP handsets, Maribyrnong kerbs
to Maribyrnong handsets. City of Melbourne handsets keep
[`public/melbourne/system-lists.json`](../../public/melbourne/system-lists.json), which is
unchanged.

| File | What it holds |
|---|---|
| [`copp-kerbs.system-lists.json`](copp-kerbs.system-lists.json) | 1,454 City of Port Phillip kerbs: 1,447 timed, 7 permit zones (`platewatch.backup` v2) |
| [`mbcc-kerbs.system-lists.json`](mbcc-kerbs.system-lists.json) | 3 Maribyrnong kerbs from officer field lists (`platewatch.backup` v2) |
| [`kerb-decisions.csv`](kerb-decisions.csv) | Every kerb decision: added, replaced, kept, filled or left out, with the source file and reason |
| [`consolidation-summary.json`](consolidation-summary.json) | Counts per source file, and the files not imported |
| [`suburb-research.csv`](suburb-research.csv) | Suburb, confidence and source for the 100 kerbs that had none |

[`tests/coppSystemLists.test.ts`](../../tests/coppSystemLists.test.ts) checks these files:
- every file restores through PlateWatch's own backup parser;
- every kerb is a system list of its council, with a unique ID, extent ID and name;
- every sign passes `validateRestriction`;
- no field-test kerb is included;
- neither file holds a permit, plate, record or tag.

## Not in this repository

Permit holders, disability tags and scan records are personal or operational data (see
[INTAKE](../INTAKE.md), *Scope*), so they are **not stored here**. They reach handsets only through
the council backend.
- **Permits:** 233 CoPP permits in 25 area lists, and 3 Stonnington permits.
- **Tags:** 24 disability and PX2 tags.
- **Records:** 25 scans with evidence images, 10 timings and 1 dismissed capture.

The published file for each council carries the same kerbs as here, with the same list IDs, plus
that council's permit lists.

## Publish to handsets (per council)

Handsets receive system lists from the backend context of their council branch (`PLATEWATCH_LIST_MODE=enforcementmaps`):

1. Sign in to the CommandMAPS console as a manager and choose the **CoPP parking** context.
2. **Lists → Publish** with the CoPP system-lists file of this release. Use the private release
   file, which includes the permit lists. This repository's file works for kerbs only.
3. Handsets signed in to that context pull the lists at their next sync.
4. Do the same for Maribyrnong with `mbcc-kerbs.system-lists.json`, but only once a Maribyrnong
   context exists. `mbcc` is a placeholder code and must match the council code registered in the
   control schema.
5. The Stonnington permit lists wait for a Stonnington context.

Officer-made lists are unaffected: an officer's own list stays for that day only.

Publishing again with a later file updates lists by ID. The console keeps lists already held by ID
or by release extent.

## How the sources were consolidated

Every archive file was read with PlateWatch's importer (`parseImportFile`, `parseBackup`). Kerbs
were matched by the app's rule: extent ID first, then street segment. That is the same rule a
handset uses on re-import.

Precedence follows the archive's README. A higher-precedence source wins, and at equal precedence
the version already held stays.

| Precedence | Source |
|---|---|
| 100 | Officer lists, and system lists edited on the handset after import (17 kerbs) |
| 55–50 | `01_Roads` (`01-timed-segments.gladstone-updated.csv` 55, field capture 9 Dec 52; the earlier Gladstone file 45) |
| 30 | `05_Combined_exports` (may predate local updates) |
| 20 | `06_Alternate_formats`: adds only what nothing else holds |
| 10 | `07_Earlier_standalone`: comparison only, never added |
| — | `04_Review`: not imported (not permissions; RPA kerbs need sign verification) |

A held kerb never loses its signs to a lower source. It only takes facts it lacks from one: permit
area, suburb, asset ID or patrol zone.

| Kerbs | Count |
|---|---|
| Handset export | 1,342 |
| **Added**: Patrol 6 / RPA 1 (73), Patrol 5 / RPA 7 (34), field capture 9 Dec (8: Lorne St, Beatrice St, Roy St, St Kilda Rd W) | 115 |
| **Replaced** by newer files: Gladstone St North's three PayStay kerbs; Wellington St S, now a permit zone (field capture 9 Dec) | 4 |
| **Kept as held** where a file differs (mostly signs officers entered on the handset) | 31 |
| **Gaps filled**: Rosamond St asset IDs 228955 / 228956, Cobden St RPA 1, Wellington St suburb and zone | 4 |
| **Not added**: RPA-25 v4 whole-street placeholders already held as part kerbs | 103 |
| **Not added**: other placeholders already held at another granularity | 4 |
| **Not added**: *FT* field-test kerbs (representative signs) | 7 |
| **Not added**: parts only in `07` | 2 |
| **Published** | 1,457 (CoPP 1,454 · Maribyrnong 3) |

Permits (counts only): 168 on the handset, 86 new, and 18 replaced by a later year's renewal of the
same plate and area, for 236 published.

## Formatting applied

- **System lists.** Officer lists were promoted to system lists. Every list has `origin: system`,
  and list IDs are unchanged.
- **Council identity.**
  - Timed kerbs carry a council `displayId` (`copp-<asset>` or `copp-<street slug>`).
  - Permit zones carry `councilCode`.
  - Kerbs without an extent ID got one, using the asset ID where known, e.g. `copp-228789`,
    `copp-230550`, `copp-230493`.
- **Names.** One convention: `E Docker St · Ormond Rd to Ormond Esp`, with `· Part N` from the extent
  ID where a kerb is split. Names already in that style were kept.
- **Permit-only periods.** Docker, Goldsmith and Vautier keep their timed signs with separate
  untimed permit controls. North Charnwood is an all-day permit zone. Verify east Goldsmith
  (Gordon to Byron) before field use. Its handset area 15 conflicts with the weekend note for 17.
- **Sign notes.** RPA sign notes were written in one form (`Except COPP-RPA-16 permits`,
  `COPP-RPA-9 permit holders only`), and an end time of 00:00 became 24:00.
- **Patrol zones.** Patrol zone names were corrected where the name and number disagreed.
- **Permit links.** Timed kerbs link to their area's permit list.
- **Suburbs.** 98 of 100 kerbs without a suburb now have one ([`suburb-research.csv`](suburb-research.csv)):
  - the source is the City of Port Phillip *Register of Public Roads* (June 2021), published
    addresses, or neighbouring kerbs;
  - 2 Pickles St kerbs are left open.
- **Asset IDs.** The numeric road segment IDs could not be retrieved: the council's asset service
  refuses automated access. Register section codes such as `BUCS01-10` are recorded in the CSV for
  reference only.

## Please confirm

1. **Vautier St, Elwood**: both kerbs (the 2P and the PZ) are on the west side after a handset edit
   on 4 Dec. The street runs north–south, so one is probably east. The test allows this pair only.
2. **Ruskin St ×4**: the handset explicitly records no residential permit restrictions. Keep the area empty
   unless field verification overrides that decision and clears the flag. Patrol 16 lists RPA 17.
3. **Whiteman St (City Rd–Cecil St E, City Rd–Clarendon St W)**: the permit area `3q` was read as
   **32**.
4. **Spray St permit zone** (officer, `228789`): the street was typed `spray` and was set to Spray
   Street, Elwood.
5. **Street names that look mistyped:**
   - **Imla Street** appears on 8 kerbs but is not in the council register. It is probably
     *Iffla Street*.
   - **Roshenville Place** is *Rosherville Place* in the register.

   Neither name has been changed.
6. **Pickles St** (Coventry–Ingles and Little Ingles–Coventry): the cross streets put each kerb
   across City Road, which is a suburb boundary. INTAKE requires one road segment per extent, so
   check them in the field.
7. **RPA-9 kerbs** still need sign verification.
8. **Maribyrnong**: `mbcc` is a placeholder council code. Wightman St has no suburb captured.
