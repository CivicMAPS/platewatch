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
