# 3. Data requirements

What is non-negotiable when building a data file for PlateWatch. Shapes are in [2. Data schemas](2-DATA-SCHEMAS.md).

A file that breaks a **MUST** is not published. If a rule cannot be met, stop, list the rows held back and say why. Do not
guess a value to make a row pass.

**Who catches a mistake** matters as much as the rule:

- **App:** the importer or console refuses it or lists it as an issue.
- **Nobody:** it is accepted without warning. Only the check in this document finds it.

## A. Before you start

| # | Rule | Caught by |
|---|---|---|
| A1 | MUST start from a **fresh backup** of the live lists, taken the same day. An older copy silently undoes newer changes | Nobody |
| A2 | MUST record the source of every row: council file, sign photo or field capture, with its date | Nobody |
| A3 | MUST use a template or an example from document 2, with its exact column names. Read *Columns not used* after importing | App refuses a near-miss and lists other unknown names; a missing column **nobody** |
| A4 | MUST keep the original files unchanged. Work on copies, and delete only the copies | Nobody |
| A5 | MUST NOT put a real plate, permit, address or name in the repository, a pull request, a test or a screenshot | Nobody |

## B. Every file

| # | Rule | Caught by |
|---|---|---|
| B1 | MUST hold one kind of data for one council | Console (another council's lists: refused in EnforcementMAPS mode, a warning in development) |
| B2 | MUST use real dates as `YYYY-MM-DD`. A date that does not exist, such as `2027-02-31`, stops that row | App |
| B3 | MUST keep IDs, plates and area numbers as text | Nobody |
| B4 | MUST leave an unknown value blank and say so in the notes. Never invent one, and never write `TBC` or `N/A` | Nobody |
| B5 | MUST NOT contain duplicates: one kerb per side and part, one entry per plate in a list, one list per name | Partly: names in the console; kerbs **nobody** |
| B6 | MUST keep the ID of every list that already exists. A new ID makes a second copy; a reused ID overwrites | Nobody |

## C. Kerbs

| # | Rule | Caught by |
|---|---|---|
| C1 | MUST name the side by **true compass direction**, worked out from the street's line on the map and not from memory or a photo | Nobody |
| C2 | MUST use the same pair of sides along the whole street: north/south or east/west. A diagonal street keeps the pair its live kerbs already use | Nobody |
| C3 | MUST give each side its own rows. `both` is only for a kerb whose sides have not been recorded. **A blank side is read as `both`** | Nobody |
| C4 | MUST set From to the **east** end on an east–west street, and the **south** end on a north–south street | Console kerb form only; not files |
| C5 | MUST cover one block: from one cross street to the next, never across an intersection | Nobody |
| C6 | MUST split a side into parts where its signs change, each with its own `part_id` | Nobody |
| C7 | MUST give a `segment_id`: the council asset ID when known, otherwise the street-name form | App for permit zones; otherwise nobody |
| C8 | MUST mark a kerb with unknown signs `pending_field_capture`. Unknown is **never** unrestricted | Nobody |
| C9 | MUST give the days and hours on the sign. Blank means every day at all times, so blank is a statement and not a gap | Nobody |
| C10 | MUST list a border kerb's **own area first**, then every other area it accepts. One value on its own removes the rest | App checks the codes, not the order |
| C11 | MUST NOT put a permit area in `parking_area`. That column is a payment number | Nobody |
| C12 | MUST leave payment columns **out** when the file does not deal with payment. A blank payment column can clear the live numbers | Nobody |
| C13 | MUST give a meter with every PayStay zone | Console kerb form only; not files |
| C14 | MUST NOT try to correct a side, From or To by importing over a kerb. Publish the corrected kerb, then retire the wrong one | Nobody |

**Why C1 to C4 are strict:** in December 2026 eight published lists on Danks Street, Withers Street and Cardigan Place were found
on the wrong side, and 85 lists held both sides together. An officer on the correct side saw the other side's signs.

**Border kerbs.** For Armstrong Street, between areas 23 and 24, the owner has decided that both sides accept 23, 23B, 24 and
24B: the east side is written `23;24;23B;24B` and the west side `24;23;23B;24B`.

## D. Permits

| # | Rule | Caught by |
|---|---|---|
| D1 | MUST have a **plate, permit number, council, permit area and end date** | App: plate only |
| D2 | MUST have an end date. Without one the permit is not accepted in permit zones | Nobody |
| D3 | MUST have a permit number copied exactly. Its prefix decides where the permit counts; an unknown prefix gives it no type | Nobody (permits CSV); App (permits JSON) |
| D4 | MUST name a list `COPP-RPA-<area>`, no leading zero | Console offers to merge matching names |
| D5 | MUST have one permit per plate in a list. For two, keep the current one. A later row replaces an earlier one without warning | Nobody |
| D6 | MUST give complete rows. Importing over a plate replaces its whole entry, and blanks wipe what was there | Nobody |
| D7 | MUST have a plate of 1 to 10 letters and digits. A longer one stops that row. A **wrong** plate of the right length is not caught | App checks the length only |
| D8 | MUST hold a permit back when its plate, number, area or date cannot be confirmed, and list it with the reason | Nobody |
| D9 | MUST NOT treat a disability or PX2 permit as a resident permit. They go in their own file | Nobody |

### Field-captured permits with no end date (development only)

The owner set this rule on 28 December 2026 so that captured permits work during development. A permit may be treated as valid
when **both** are held:

1. a dated image of the permit card or the council's permit lookup, and
2. an image of the matching vehicle, showing the same plate.

Then `valid_to` is **one year from the capture date**, and `label` says `End date assumed: 1 year from capture on <date>`. If
either image is missing, hold the permit back.

This is an assumption and not the council's date. Before real enforcement, every assumed date MUST be replaced with the council's.
Search for `End date assumed` to find them.

## E. Hot lists and disability permits

| # | Rule | Caught by |
|---|---|---|
| E1 | MUST give a hot-list entry a risk level, a reason, and an alert message an officer can act on in one glance | App checks the level's value only |
| E2 | MUST state facts from a recorded incident. No opinions, and no more personal detail than the officer needs | Nobody |
| E3 | MUST be entered by the council that holds the incident. Another council's entry is never edited | Console |
| E4 | MUST give a disability or PX2 permit its kind, and its state and expiry when shown | App checks the values only |

## F. Checking and publishing

| # | Rule | Caught by |
|---|---|---|
| F1 | MUST run the file through PlateWatch's importer first, with **zero issues**, and read *Columns not used*, *Left out* and *Placeholders*. Zero issues does not mean the data is right | App reports; a person reads |
| F2 | MUST compare the result with the fresh backup: lists added, changed and removed, and **nothing else touched** | Nobody |
| F3 | MUST publish through the console, as JSON. The console does not check inside a list, so F1 and F2 come first | Nobody |
| F4 | MUST publish the replacements **before** deleting the old lists | Nobody |
| F5 | MUST publish and delete **outside a patrol**. Timings can be running on a list | Console warns when a list was scanned today |
| F6 | MUST keep the backup from A1 until the change has been checked on a handset | Nobody |
| F7 | MUST check on a handset afterwards: one timed kerb, one permit zone, one permit from each changed list | Nobody |
| F8 | MUST have the owner's or a manager's go-ahead to publish. Building a file is not permission to publish it | Console allows managers only |

## Checklist

Copy this into the hand-over of every file.

```
File:                      Council:              Built by / date:
Source and its date:       Live backup used (date and time):

[ ] Template columns, exact names                         A3
[ ] One council, one kind of data                         B1
[ ] Real dates, YYYY-MM-DD                                B2
[ ] No duplicate kerbs, plates or list names              B5
[ ] Existing list IDs kept                                B6
Kerbs
[ ] Sides match the true compass, same pair per street    C1 C2
[ ] No blank side; one group of rows per side             C3
[ ] From is the east or south end                         C4
[ ] Unknown signs are pending_field_capture               C8
[ ] Own permit area first; none in parking_area           C10 C11
[ ] Payment columns left out unless intended              C12
Permits
[ ] Plate, number, council, area and end date on each     D1 D2
[ ] Assumed end dates labelled, both images held          D
[ ] Held-back rows listed with reasons                    D8
Before publishing
[ ] Importer: 0 issues; Columns not used, Left out
    and Placeholders read                                 F1
[ ] Compared with the live backup; nothing else changed   F2
[ ] Removal file ready, for after the new lists are live  F4
[ ] Go-ahead given by:                                    F8

Rows in:        Rows out:        Held back:
To confirm on site:
```

## Known gaps in the software

**Closed on 28 December 2026** (owner): a file can no longer bring in an impossible date, a plate over 10 characters or a
misspelt column name in silence, and a hot list without its `risk_level` column is no longer read as a permit list. This is
in the app after 1.13.0. The console's publish step still does not check these (gap 4).

These are mistakes PlateWatch could catch and does not. Until it does, the checks above are the only protection.

1. A blank side becomes `both` without a warning.
2. The permits CSV accepts a permit with no end date, or with a number it does not recognise, without a warning.
3. Importing over a permit wipes what the row leaves blank, without a warning.
4. The console publishes a file without checking inside its lists, or for a kerb that is already live.
5. The console cannot read a CSV, so each one has to be converted by hand.
6. Nothing checks a kerb's side or its From and To against the map when a file is loaded.
7. The permit JSON schema document lists only CivicMAPS permit numbers. The importer also accepts Port Phillip's `PK…` numbers.
8. A re-import cannot correct a side, From or To.

## Decisions still with the owner

- When assumed permit end dates stop being accepted.
- How long plates, photos, positions and hot-list hits are kept on the server. There is no automatic deletion today.
