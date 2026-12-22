# WS2 designs: Enforcement › Sightings, paged and filtered

These designs are for the owner's approval. Nothing is built until they are approved.

All data in them is made up. The mock is `sightings-mock.html`. Open it with `?w=phone`, `?t=dark`, `?s=date|area|type|officer` (opens one control), `?f=none|officer|empty|new` and `?r=gov` to see each state.

## Screens

| File | Shows |
| --- | --- |
| `sightings-desktop-light.png` | The default view, with Today and RPA-09 set. |
| `sightings-desktop-date.png` | The Date control: Today only, or a From and To date in council time. |
| `sightings-desktop-area.png` | The Area control. Typing "09" finds PE areas and RP areas, in two groups. |
| `sightings-desktop-type.png` | The Type control: offence codes (infringement or warning), plus the outcomes Overstay and Valid permit. |
| `sightings-desktop-officer.png` | One officer chosen. The Officer column is hidden, because every row would repeat it. |
| `sightings-desktop-dark.png` | The same in dark. |
| `sightings-desktop-empty.png` | No match. It names the filters and offers Clear. |
| `sightings-desktop-new.png` | Page 2 while new scans arrive: a bar says how many, and the rows stay put. |
| `sightings-desktop-governance.png` | Governance or audit staff: an Every branch control and a Branch column. The officer list shows each officer's branch and officers who have left. |
| `sightings-phone-light.png` | Phone: cards, a Filters button with the active filters beside it, and ‹ › paging. |
| `sightings-phone-filters.png` | Phone: the filters open in a bottom sheet, with Show N to apply them. |

## How it works

- **Filters.** There are four controls on one row: Date, Area, Type and Officer. A set control shows its value, with × to remove it. "Clear N" removes them all. When several are set, a row must meet every one.
- **Address.** The filters and the page are kept in the address, so a view can be refreshed, bookmarked or shared.
- **Type-to-complete.** It matches anywhere in the label and works by keyboard: up, down, Enter and Escape.
- **Paging.**
  - 50 rows per page, newest first.
  - On desktop, the page size can be 50, 100, 150 or 200.
  - "1–50 of 1,240" at the bottom left, with page numbers beside it.
  - A phone has ‹ › only, at 50 per page.
- **No repeated information.**
  - With Today set, the first column shows the time only.
  - With one officer set, the Officer column is hidden.
  - The Branch column shows only for Every branch.
- **One line per row.**
  - The outcome is one tag. A warning or infringement shows its code in the tag ("702 · Warning"), instead of the second line the current page has.
  - Plates and officer numbers stay whole.
- **Officers by number only** (owner, 21/12/2026). An operational view never shows an officer's name: the Officer control, its list and its chip show the number (`4471`). The filter choices route returns no names.
- **Live updates.**
  - Page 1 refreshes every 4 seconds, as today.
  - On any other page the rows stay put. A bar says "N new sightings since this page opened", with "Back to newest".
- **Not in WS2.** Clicking a row opens the sighting drawer, which is WS3. Export is out of scope.

## Approved, 20/12/2026

The owner approved these designs and answered yes to all four questions:

1. **New scans:** on page 2 and later, a "N new sightings" bar; the rows do not move.
2. **Repeated columns:** the Officer column is hidden when one officer is chosen, and the date is hidden when Today is set.
3. **Type filter:** Within allowance and Recorded are filters too, beside the offence codes, Overstay and Valid permit.
4. **Governance and audit staff** start on Every branch.
