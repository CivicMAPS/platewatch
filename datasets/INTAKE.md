# Dataset intake register

Every file received for import is checked here before anything reaches `datasets/`. Only data that is
**validated, unique, and correctly structured and formatted** passes. A rejected file is not stored;
its hash is recorded so the same file is recognised if it is sent again.

Checks, in order:
1. **Scope:** public reference data only. Live operational records and personal details are rejected and not stored.
2. **Structure:** a PlateWatch template ([IMPORT-TEMPLATES](../docs/IMPORT-TEMPLATES.md)) or a
   `civicmaps.kerbside_release` v1 table ([KERBSIDE-RELEASE](../docs/KERBSIDE-RELEASE.md)), with its required columns.
3. **Validity:** each kerb has a named road, real cross streets or boundaries on that road, a side, and a council.
   An extent stays within one road segment, so it never crosses an intersection.
4. **Uniqueness:** nothing duplicates or overlaps data already here. Mock field-test data never merges with
   real data (`tests/fieldTestPack.test.ts`).

| Received | File (SHA-256, first 12) | Verdict | Where / why |
|---|---|---|---|
| 09/12/2026 | `Areas_5-6.zip` (`725386aca690`) | **Passed in part** | 25 placeholders in [`copp-areas-5-6/`](copp-areas-5-6/README.md). 2 screenshots of a live customer request with personal details were rejected; 5 restriction-layer maps are unreadable without a legend. |
| 09/12/2026 | `01-timed-segments.csv` (`ffa4fbfe251a`) | **Duplicate** | Byte-identical to [`field-test/01-timed-segments.csv`](field-test/README.md). The check found that the mock rows merged into real CoPP lists on 4 kerbs. Fixed: each mock row is now its own *Field test* part of the kerb. |
| 09/12/2026 | `broad_scope.csv` (`e4e477d03664`) | **Rejected** | See below. |
| 09/12/2026 | `RPP_zone_23.json` (`dcfe28abadd8`), `RPP_zone_24.json` (`df06012059da`), `RPP_zone_25.json` (`e0077571e2a6`), `RPP_zone_26.json` (`61dc05fdce8c`) | **Rejected: not stored** | See below. |
| 09/12/2026 | `Vert_to_PlateWatch_CSVs.zip` (`076ed409a666`) | **Passed in part** | 13 City of Melbourne placeholders in [`com-vert-scan-lists-2026-05/`](com-vert-scan-lists-2026-05/README.md). 11 draft rows held for confirmation, 2 rejected (no extent), 3 header-only files duplicate the templates, and the scan history (plates, officer details, GPS, images) was rejected and not stored. |
| 09/12/2026 | `RPP_zone_23`–`26.json`, second version (`96e15497c7d7`, `45dcd9629c64`, `b655b3349714`, `61dc05fdce8c`), and `PlateWatch_RPP_Zones_23-26.csv` (`f011efdd8375`) | **Validated, not stored** | 44 permits; the CSV matches the JSON record for record. Owner direction: needed for permit matching and for residential address parking. Real permit holders' details are kept out of git (the repository and its review bots), so the files are imported on the handset instead. A copy with the council set was prepared for import. Still missing: `valid_from`/`valid_to` (permits show as *unverified* at permit zones), and the current permit for the one plate that holds two. |
| 09/12/2026 | `copp-patrol-area-10.release.json` (`7efee58a2023`) | **Duplicate** | Byte-identical to [`copp-patrol-area-10.release.json`](copp-patrol-area-10.release.json). |
| 09/12/2026 | `CoPP10_CoPP-RPA32_Gladstone_Street_PayStay.json` (`16b41167e6c5`) | **Duplicate** | Same data as the 4 Gladstone Street (Boundary–Montague) PayStay rows in [`copp-road-segments-2026-12/`](copp-road-segments-2026-12/): areas 33883196, 33883194, 33883192 and 33883190, with the same sides, meters (GLP1–GLP6), 1P/4P/2P ticket limits, Mon–Fri 08:00–18:00, RPA 32 and patrol zone 10. The south side P(NO-LIMIT) ticket area stays `pending_field_capture`, as before. |
| 09/12/2026 | `RPP_zone_4.json` (`b3afb7184d06`), `RPP_zone_9.json` (`71f6a2a00719`), `RPP_zone_13.json` (`ada4ec1b024d`), `RPP_zone_14.json` (`65355b9968b1`), `RPP_zone_29.json` (`d85062adade4`) | **Validated, not stored** | 16 permits (Resident and Comb Res/For). Each type matches its number prefix, each zone matches its file, and each address is in the City of Port Phillip. No plate or permit number is repeated within the batch or with zones 23–26. As with zones 23–26, real permit holders' details stay out of git; a prepared copy with council, body type and Vicmap address points (all 16 located) was given for import on the handset. Still missing: `valid_from`/`valid_to`. |
| 14/12/2026 | `PlateWatch_All_Lists_2026-12-14.zip` (`88cfa36c37ef`), 70 files of CoPP lists captured to date | **Passed in part** | Consolidated with the handset export below into [`copp-system-lists-2026-12-14/`](copp-system-lists-2026-12-14/README.md). Kerbs passed: 115 new kerbs (Patrol 6 / RPA 1, Patrol 5 / RPA 7, field capture 9 Dec) and 4 newer versions. Not stored: 103 RPA-25 whole-street placeholders and 4 others (they overlap kerbs already held in more detail), the 7 *FT* field-test kerbs (mock signs never merge with real data), 2 parts found only in earlier files, the `04_Review` records, and an unparseable segment release. Permit records (`02`, `05`, `07`, `08`) and disability tags (`03`) are **validated, not stored**: real permit holders' details stay out of git and reach handsets through the council's authenticated list publish. |
| 14/12/2026 | `platewatch-full_dismissed.json` (`5b0e00c0fa1a`), handset export, app 1.6.1 | **Passed in part** | 1,342 kerbs and 10 officer lists became the base of [`copp-system-lists-2026-12-14/`](copp-system-lists-2026-12-14/README.md). Permits, tags and the scan history (plates, GPS, images) were **not stored**; they are published only to the council backend. 7 test scans were quarantined (GPS outside the council they were recorded against). |
| 15/12/2026 | `PlateWatch_CoPP_Patrol_1_Timed_Segments_Mapped.csv` (`f22a51e3e5ec`), `PlateWatch_CoPP_Patrol_2_Timed_Segments_Mapped.csv` (`2b3abfad7b0d`) | **Passed** | 458 `pending_field_capture` kerbs (Patrol Zones 1 and 2: Balaclava, Ripponlea, St Kilda, St Kilda East; RPA 9–14) in [`copp-patrol-zones-1-2-2026-12-15/`](copp-patrol-zones-1-2-2026-12-15/README.md). No issues or duplicates. 392 new kerbs. 66 were already held in the 14 Dec lists: their signs, IDs and permit links are kept, and 33 had their notes or patrol zone refreshed. One gap is held elsewhere and needs its sides confirmed (Woodstock St, Bothwell–Grosvenor). One kerb's field signs differ from IntraMaps (W Bowen St). Road segment IDs are blank. |
| 16/12/2026 | `street-segmont-parking-restrictions.kmz` (`bda1353ab1fc`; KML kept, 66 photos not kept) | **Passed with corrections** | Field capture of 9–16 Dec in [`copp-field-capture-2026-12-16/`](copp-field-capture-2026-12-16/README.md). Nine kerb corrections were checked against the photos: Rosamond St 228955 is a Permit Zone, not 2P; St Kilda Rd Park–Dorcas is 1P until 6pm with meters SKP20 and SKP22; the W Arthur St kerb was built from a mislabelled capture and should be retired; Dorcas St is P Ticket; St Kilda Rd Argyle–Farmer is 2P Ticket (229506); Farmer St is 229488; Beatrice St's PayStay zone is 33882228. A kerb file brings the repository in line with release v6 (368 kerbs). Geometry: the Patrol Zone 4 polygon (walked trace, loops removed) and 8 kerb lines, all valid under the geometry contract. |
| 16/12/2026 | `2026-12-16T02-26-06-372Z_platewatch-full_dismissed.json` (`9845af300c73`; not kept: permits, plates and records) | **Passed with clean-up** | Server audit in [`copp-server-audit-2026-12-16/`](copp-server-audit-2026-12-16/README.md): 2,275 lists. 1,879 are release v6, unchanged. 379 are handset copies of the 15 Dec patrol zone kerbs, 4 are older permit lists, and 10 are officer lists. Officers' signs were moved onto 12 system kerbs and 4 new kerbs were adopted (release v7). A removal file lists the 387 lists to delete; after it, no kerb is held twice. |

## `broad_scope.csv`: rejected

One row: `extent_id 89bbf1b8-…`, `street_id 37a45d0c-…`, `side_label south`, `source_from Russell Street`, `source_to Elizabeth Street`.

| Check | Result |
|---|---|
| Structure | Not a PlateWatch template or a kerbside release table. The columns `street_id`, `side_label`, `source_from` and `source_to` match neither. A release `extent_id` is `<segment_id>:<side>:<part>`, not a UUID. There is no `segment_id`, `from_type`/`to_type`, `restrictions_status` or `verification`. |
| Validity | **No road name.** `street_id` is a version 5 UUID that can't be resolved without the register that issued it, so the kerb can't be placed. |
| Validity | **Spans an intersection.** Russell Street to Elizabeth Street crosses Swanston Street, which is two road segments (Russell–Swanston, Swanston–Elizabeth), not one extent. |
| Scope | **No council.** Russell, Swanston and Elizabeth Streets are in the Melbourne CBD (City of Melbourne, `com`), not City of Port Phillip. Nothing in the file says so. |
| Content | No restrictions, permit area, zone or meter data. Even if placed, it would only be a placeholder. |

To pass, send it with: the road name (or the street register that resolves `street_id`), the council, one row per
road segment (split at Swanston Street), and either the restrictions or `pending_field_capture`.

## `RPP_zone_23`–`26.json`: rejected, not stored

25 resident and combined permits across permit zones 23–26. Each one gives a registration, permit type, council
permit number and **the holder's home address**. The content isn't repeated here.

| Check | Result |
|---|---|
| Scope | **Fails.** Permit records that tie a plate to a home address are personal information and live operational data, not public reference data. They aren't stored in this repository, the dev seed or project notes. Real permits reach handsets only through the council's authenticated permit sync, and only once real-world use is authorised. |
| Structure | Well-formed and consistent: every record has the same keys, its zone matches the file, and the permit-number prefix matches the type (`PKRP` Resident, `PKRC` Resident Conc, `PKCB` Comb Res/For, `PKCC` Comb Res/For Conc). It isn't the CivicMAPS permit schema (`schemas/civicmaps-parking-permit.v1.schema.json`): no council code, no `validFrom`/`validTo`, and make, vehicle type and colour are all null. |
| Validity | 1 permit has no registration, so it can't be matched. 1 registration holds two permits, numbered 2025 and 2026; with no dates, the current one can't be told apart. Without validity dates, PlateWatch can't tell a valid permit from an expired one. |

For field testing, use the fictitious permits in [`field-test/07-albert-park-permits.csv`](field-test/README.md)
(RPA 25: valid, expired, not yet valid, and a look-alike plate). If these permit types should be recognised, the
type names and number prefixes above can be added to the permit-type mapping without any personal data.
