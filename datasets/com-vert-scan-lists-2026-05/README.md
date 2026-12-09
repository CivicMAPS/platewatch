# City of Melbourne: streets from Vert scan-list names (archive `Vert_to_PlateWatch_CSVs.zip`, scans 4–15 May)

| File | What |
|---|---|
| `com-vert-scan-lists-timed-segments.csv` | 13 placeholders in the [timed-segments template](../../docs/IMPORT-TEMPLATES.md), council `com`. Load with **Home → Import (⇧)**; each shows *Restrictions to enter*. |

The archive was a draft conversion from another LPR app's scan lists. A scan-list name is typed by an officer
(*"LittleBourke Btwn Queen + William EP7519 PA647"*), so every row was checked before it was accepted here.

## What the archive held

| File | Verdict |
|---|---|
| `01_PlateWatch_segments_draft.csv` (26 rows) | **13 passed**, 11 held, 2 rejected (below). |
| `02_…_bays_header_only.csv`, `03_…_permits_header_only.csv`, `04_…_safety_header_only.csv` | **Duplicates:** header-only, identical to `templates/platewatch-bays-template.csv`, `…-allow-list-template.csv` and `…-hot-list-template.csv`. Nothing to add. |
| `05_Vert_scan_history_review_only.csv` (536 scans) | **Rejected, not stored:** live scan history with plates, the officer's name and email, GPS positions and image links. It was used only to confirm that the 26 draft rows come from its scan lists, and its contents are kept nowhere. |

## Corrections made to the 13 that passed

| Draft | Fixed |
|---|---|
| `segment_id` began `vert-`, so the importer read the council as `vert` | `com-<road>-from-<a>-to-<b>`: City of Melbourne (CBD and Southbank). |
| Parking and EasyPark areas were inside `list_name` (`EP7519 PA647`) | Moved to `parking_area` and `easypark_areas` for the 4 rows that had them. Confirm them on the signs. |
| `list_name` held the typed scan-list name, with typos (*LottleCollins*, *Swanton*) | Left blank, so the standard name is used (*Russell St, Little Collins St – Bourke St*). |
| `side` blank | `both`, until a visit shows which side has which signs. |
| Notes held scan counts taken from the scan history | Removed. |

## Held: send confirmation to pass

| Draft rows | Why held |
|---|---|
| Drummond St and Cardigan St (Palmerston St – Elgin St), Faraday St (Drummond – Rathdowne), Swanston St (Elgin – Keppel), Dorrit St (Faraday – Grattan) | Carlton is City of Melbourne, but whether each pair of cross streets bounds a single block isn't confirmed. A row must not span an intersection. |
| Pitt St (Canning – Rathdowne), Kay St (Rathdowne – Canning), Charles St (Kay – Neil) | **Council not confirmed:** Carlton North is split between City of Melbourne and City of Yarra. |
| Lorimer St (Montague St – West Gate Freeway) | Council and the extent's west end (a freeway, not a cross street) to confirm. |
| Flinders Lane (Spencer St – King St) | Check that Flinders Lane runs west to Spencer Street. |
| Nicolson Place (Little Lonsdale St – dead end) | Check the lane's name and spelling. |
| Little Lonsdale St (Russell – Swanston) | Passed, but its scan-list name also says `7549` with no type (EasyPark area? parking area?), so that value was left out. |

## Rejected

| Draft rows | Why |
|---|---|
| `vert-palmerston-street-center`, `vert-palmerston-street-south` | No cross streets: *"Palmerston st CENTER"* and *"Palmerston st SOUTH"* name a street but not a block, so the kerb can't be placed. Send the cross streets. |
