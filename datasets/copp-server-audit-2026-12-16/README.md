# City of Port Phillip server audit, 16 December 2026

The console's Lists page held **2,275** lists on 16/12/2026. A handset's full export of that day
(`2026-12-16T02-26-06-372Z_platewatch-full_dismissed.json`, not kept: it holds permits, plates and
records) was compared with release v6 (repository kerbs: the 14, 15 and 16 Dec files).

| Found | Lists | What happens |
|---|---|---|
| Release v6, unchanged on the server | 1,879 | Kept |
| Copies of the 15 Dec Patrol Zone 1 and 2 kerbs: the raw CSVs were imported on a handset, so each kerb was held twice under new IDs | 379 | Removed. 9 of them carried signs officers entered on 14–16 Dec; those signs are moved onto the system kerbs first (below) |
| Older permit lists (`COPP-RPA-13 Residents (14 Dec 2026 lookup)`, `COPP-RPA-9 Residents (…)`, `COPP-Foreshore-18`, `COPP-RPA-24B`) | 4 | Removed: every permit in them is in the current permit lists |
| Officer lists | 10 | 4 new CoPP kerbs adopted as system kerbs under their own IDs; 2 merged into system kerbs and removed; 1 permit list removed (its permit is held); 3 Maribyrnong kerbs left as they are |
| Stonnington permit lists (`COS-RPA-10`, `-11`, `-40`) | 3 | Kept |
| W Arthur St · Queens Lane to Queens Rd (v6: built from a mislabelled capture) | 1 | Removed |

## Files

- **`copp-kerbs-2026-12-16-audit.system-lists.json`**: the 16 kerbs that change in release v7, kerbs only. Publish it after the 14, 15 and 16 Dec files.
  - 9 kerbs take the signs officers entered on the handset copies: Phillips St, Queen St, Westbury Cl, Duke St ×2, Inkerman St (St Kilda Rd – Marriott St) and Woodstock St, plus Argyle St and Crews St, which become **permit zones at all times** (they were entered as a "PZ" time limit).
  - **S Alma Rd · Chapel St to Raglan St**: permit zone at all times (officer entry); IntraMaps also shows disabled parking and a bus zone.
  - **W Marriott St**, both parts either side of Fiona Ct: permit zone, RPA 9 (an officer list covered the whole kerb from Inkerman St to Argyle St).
  - **New**: E and W Lynott St · Duke St to Dead End (229523), W Glenmark Ave · Duke St to Dead End, C Alfred St Car Park · Camden St to Nelson St (198105).
- **`copp-list-removal-2026-12-16.json`**: the 387 lists to delete, with the reason for each (IDs and names only). In the console: **Lists → Select from removal file**, review, **Delete selected**. Publish v7 first, so the moved signs are in place.
- **`v7-changes.csv`**: each change and where it came from.

After v7 and the removal, the server holds 1,888 lists (v7's 1,882, the 3 Stonnington permit lists and the 3 Maribyrnong officer kerbs) and **no kerb twice**: checked with the app's rule (street, cross streets, side and part).

## To confirm on site

- W Lynott St and W Glenmark Ave were entered as **1P all day, every day**: confirm the hours on the signs.
- S Alma Rd · Chapel St – Raglan St: the extents of the disabled bays and the bus zone.
- Removing the handset copies leaves their scans and timings in the records; they keep the kerb name. Delete outside an active patrol so no timing is open against a removed copy.
