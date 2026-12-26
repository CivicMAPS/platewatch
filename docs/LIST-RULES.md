# PlateWatch — list ownership and import rules

Source: owner decision OQ26-5 (23/11/2026, wireframes WF-S26/S27) and the CivicMAPS integration
brief. Code: `src/lib/listPolicy.ts` (pure functions, tested in `tests/listPolicy.test.ts`).

## Where a list comes from

Every list carries `source` (`src/lib/types.ts`):

| Origin | How it is made | Shown as |
|---|---|---|
| `system` | Created or updated by an import (`planImport`). In EnforcementMAPS: published from the CommandMAPS dashboard. | `SYSTEM` tag + "Imported from <file> · <date>" |
| `officer` | Created on the device (`listForm`). Records the local day it was made (`serviceDay`). | "Officer list · created <date>" |

Lists saved before `source` existed count as undated officer lists. Backups keep `source`; a
malformed one is dropped on restore.

## Rules by build

The build sets the mode: `VITE_PLATEWATCH_MODE=enforcementmaps`. Anything else, including unset,
is **development**, so a typo can never lock officers out during field testing.

| | Development (now) | EnforcementMAPS (after integration) |
|---|---|---|
| Import lists from a file | Yes, on the device | No: done in **CommandMAPS** by team leaders and parking services management with import authorisation (`canImportInCommandMaps`) |
| Create lists | Timed, non-timed permit zone, hot, allow | Officers: timed only (daily digital chalking lists) |
| Paid parking on a list made on the device | Yes | No: officer lists are for segments with time restrictions that are not linked to paid parking |
| Edit / delete a system list | Yes (form shows a "System list — editable in this development build" notice) | No: ✎ and Delete are hidden; a read-only notice is shown |
| Edit / delete an officer list | Yes | Yes, on the day it was created |
| Officer list after its day | Kept | Hidden from Lists and the overview; read-only if opened (boundary: local midnight) |

## Editing lists in the console and duplicate lists (owner 18/12/2026)

The CoPP RPA permit lists were imported twice under two spellings (COPP-RPA-9 and COPP-RPA-09),
and the console could not open a list to see or fix its entries. Now:

- **Open a list** (console → Lists → its name or Open): every entry is shown, with a search.
  Team supervisors and the compliance lead can add, change and delete entries of permit and hot
  lists, rename the list and edit its notes, then **Save and publish to all handsets**. In
  EnforcementMAPS mode only system lists can be edited there; an officer's own list stays theirs.
  Kerb lists open read-only (restrictions are edited on a handset or republished).
- **One entry per plate**: a plate already on the list is caught while adding it (edit that entry
  instead); repeats already in a list are flagged with a **Keep one entry per plate** button. The
  server refuses a save with a repeated plate unless the editor agrees to combine them.
- **One list per name**: permit and hot lists of one type are the same list when their names match
  once case, punctuation and leading zeros are ignored (`src/lib/listDuplicates.ts`:
  COPP-RPA-9 = COPP-RPA-09 = copp rpa 009; RPA 9.1 = RPA 09.01). The Lists page warns when names
  repeat (**Show → Same name**), and **Merge…** combines a group into the list chosen to keep: one
  entry per plate (the entry added last kept, its blank fields filled from the others; any field
  that disagrees is shown first), the other lists deleted from every handset. A rename onto another
  list's name is refused with an offer to merge, and a file published from the console that holds a
  duplicate is merged on confirmation or not published at all.
- Handsets in development mode can still create a list with a name already in use (they work
  offline); the console flags it for merging.

## Council in use (owner, 26 Dec 2026)

**Settings → Officer & patrol → Council in use** (`src/lib/councilFilter.ts`):

- **A council chosen:** Lists, Choose list, the Scan button and the map use only that council's
  lists. The next map opened moves there when the handset is elsewhere.
- **Automatic (GPS):** Lists and Choose list follow the council of the nearest kerb
  (a kerb that names no council counts as the registered one's). The Scan
  button, Nearby and the map keep both councils, so the far side of a boundary street is not hidden.
- **Only hot lists cross between councils**, in testing too. A list that names no council belongs
  to the council the handset is registered to.
- **Shared hot lists** (`src/lib/sharedHotLists.ts`, `server/sharedHotLists.ts`): every handset also
  checks plates against the other councils' hot lists. Only the plate, vehicle, risk level, risk
  tags, alert message and council code cross. The owner description, notes, list name, officers, hits
  and Code 1 stay with the reporting council. They are not shown on Lists, cannot be edited and are
  not in backups; a match says "Reported by" the council. A hit is recorded by the officer's own council.
- **Only the author changes a hot-list entry.** The console shows the other councils' entries under
  **Lists → Other councils' hot lists**. An edit there saves the council's own version in its own hot
  list (one per plate, marked "Our version of COPP's"): it is that version's author and can edit or
  delete only that. The original is untouched and still alerts, and the version is shared like any other
  entry. Where a plate is on several lists, the pop-up shows the highest risk first, then the officer's
  own council's entry.
- **Show all councils** on Lists and Choose list lifts the filter until the app restarts or the
  setting changes. The officer's own open timings always stay on the map, and still alert.
- Notices are issued for the registered council. The issue wizard warns when the kerb recorded on the
  notice (then its list, then the council chosen) is another one, also on a reissue.
- Plate checks are unchanged: a permit that names another council counts only where the sign
  accepts it (`docs/PERMITS-AND-EXEMPTIONS.md`).
- Hot-list and shared history on the handset show the reporting council's code, not an officer
  number. The server keeps the officer number.

## Plate tags (known disability / PX2 / emergency vehicles)

| | Development (now) | EnforcementMAPS |
|---|---|---|
| View the permit list, add a disability or PX2 permit | Add list (+) → Disability & PX2 permits (any officer) | Same |
| Remove a tag | Add list (+) → Disability & PX2 permits, or Dismiss at a vehicle check | Dismiss at a vehicle check; otherwise CommandMAPS operational dashboard, supervisors and above with parking services branch authority (`canRemoveTagsInCommandMaps`) |

See `docs/PERMITS-AND-EXEMPTIONS.md`.

## Still open (Sequence 29)

- Expiry boundary: local midnight (implemented) or end of shift.
- What happens to sightings and evidence recorded on an expired officer list (retained under the
  retention setting; the list is hidden).
- The "report missing restrictions" path for system placeholder segments (OQ26-14). The scan
  result still says "Add them under Edit list", which is right for development but not for
  EnforcementMAPS.
- The role and authorisation come from the EnforcementMAPS operating context; standalone
  PlateWatch has no sign-in, so an EnforcementMAPS build assumes the user is an officer.
