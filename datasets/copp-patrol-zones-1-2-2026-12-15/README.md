# City of Port Phillip Patrol Zones 1 and 2 road segments (15 December 2026)

The owner supplied two road segment files on 15/12/2026, in the timed-segments template
(`docs/IMPORT-TEMPLATES.md`, with an extra `segment_sequence` column). They are kept unchanged in
`source/`:

| File | Rows | Patrol zone | Suburbs | Permit areas |
|---|---|---|---|---|
| `PlateWatch_CoPP_Patrol_1_Timed_Segments_Mapped.csv` | 250 | 1 | Balaclava, Ripponlea, St Kilda | 12, 13, 14 |
| `PlateWatch_CoPP_Patrol_2_Timed_Segments_Mapped.csv` | 208 | 2 | St Kilda, St Kilda East | 9, 10, 11 |

Every row is `pending_field_capture`. Each one is a kerb, with its side, cross streets, suburb,
permit area and patrol zone, and no confirmed signs yet. The IntraMaps reading of 15 Dec 2026
(e.g. `2P`, `NSAT / PZ`) stays in the notes until the signs are checked in the field. The importer
ignores a sign code on a pending row, so none of these kerbs times or enforces anything yet.

Road segment (asset) IDs are blank in both files. Officers still find each kerb by its street,
cross streets, side and suburb.

## Result

`copp-patrol-zones-1-2.system-lists.json` holds the 458 kerbs of the two files as system lists of
`copp`, one list per line. It is meant to be published **on top of** the 14 Dec kerb lists
(`../copp-system-lists-2026-12-14/`).

| | Kerbs |
|---|---|
| Rows imported (no issues, nothing skipped, no duplicates) | 458 |
| **New kerbs** | **392** (Patrol Zone 1: 249 · Patrol Zone 2: 143) |
| Already held in the 14 Dec lists: notes or patrol zone refreshed | 33 |
| Already held in the 14 Dec lists: unchanged | 33 |
| CoPP kerbs after this release | 1,846 |

Kerbs were matched by the app's own rule (`planImport`: extent ID first, then street segment), the
same rule the console uses.

- **Matched kerbs keep everything they had.** That covers list ID, extent ID, display ID, signs,
  untimed controls, payment areas and permit links, so publishing this file updates the same lists
  on handsets and never adds copies.
  - The new files only fill gaps. W Bowen St gained its patrol zone (1).
  - 32 kerbs took the newer IntraMaps note, e.g. `IntraMaps labels: 1P. Verify on site.` became
    `IntraMaps 15 Dec 2026: 1P. Verify extent and hours.`
- **W Bowen St · Grosvenor St to Bothwell St** is the one matched kerb with signs (2P, 8:00–24:00,
  except RPA 13 permits).
  - The file names it in the other direction (Bothwell → Grosvenor). The published extent ID was
    kept, so its scans and timings still match.
- **New kerbs:**
  - each has a stable ID (from its extent ID), a display ID equal to the file's `segment_id`, and
    its permit area;
  - kerbs in RPA 12, 13 and 14 are linked to the council's permit list for that area;
  - **RPA 10 and 11 (St Kilda East, 143 kerbs) have no CoPP permit list yet**, so they carry the
    area but no link.

Every decision, row by row, is in `kerb-decisions.csv`. It has no plates, permits or personal
details. The counts are in `consolidation-summary.json`.

## Checks

Nothing duplicates or overlaps the other datasets here:

- `copp-road-segments-2026-12`, `copp-field-capture-2026-12`, `copp-areas-5-6`, `copp-rpa-25`,
  `copp-patrol-area-10`, and the field-test packs;
- the 14 Dec kerb lists, apart from the 66 matches above.

Same-street hits elsewhere are other stretches, or same-named streets in other suburbs (e.g.
Victoria Ave, Alfred St and Railway Pl in Albert Park / South Melbourne).

Each street's segments run continuously from one cross street to the next, with one exception:

- **Woodstock St, Bothwell St – Grosvenor St (Balaclava)** is skipped in the Patrol Zone 1 file
  (sequence 5). `copp-road-segments-2026-12` already holds it, but only as a *south* side, on a
  street that runs north–south. Confirm its sides.

These roads have one side only. The other side is another council or another patrol zone:

| Road | Side here | Other side |
|---|---|---|
| Brighton Rd | east | another zone |
| Hotham St (Patrol Zone 1) | west | Glen Eira |
| Orrong Rd | west | Stonnington |
| St Kilda Rd | east | another zone |
| Alma Rd (Patrol Zone 2) | south | Patrol Zone 3 holds the north side |
| Inkerman St | — | Patrol Zone 1 holds the south side, Patrol Zone 2 the north |

## To confirm in the field

1. **W Bowen St · Grosvenor St – Bothwell St:** the field signs say 2P on the west side, but
   IntraMaps shows nothing on that side and 2P on the east. The field signs are kept.
2. **Woodstock St, Bothwell St – Grosvenor St:** which sides exist (see above).
3. **Placeholder end points:** `West End` / `East End` (Graylings Gr), `Southern Connector`,
   `Montague Avenue Connector`, `Kalymna Grove Connector`, and `Parking Area 13–14 Boundary`
   (Brighton Rd, Hotham St). Use the real cross street or landmark where there is one.
4. **Oak Gr · Glen Eira Ave to Glen Eira Ave** is a loop with both ends on the same street. Name the
   end points (e.g. by house number) if officers need to tell the two ends apart.
5. **RPA 10 and 11:** a permit list for these areas is needed before their permit holders can be
   matched.

## Publish

The private release (with the council's permit lists) carries all 1,846 kerbs and 25 permit lists
in one file. To publish it:

1. Open the console in the CoPP context.
2. Go to **Lists → Publish** and choose that file.

From this repository, publish `../copp-system-lists-2026-12-14/copp-kerbs.system-lists.json`, then
this folder's file. Either way the lists are updated by ID.

See `deploy/aws/README.md` → *Adding a council*. Handsets reach a CoPP context only once they sign
in to it.
