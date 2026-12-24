# Overview page, Lists page and no-list scan

Approved by the owner on 24/12/2026 ("Sounds right, run with it including the no-list scan").

## Why

The main page was the whole Lists feature plus today's counts, and officers found it overwhelming. An
officer should see the state of the shift at a glance and start a scan run in one tap, on the segment
they are standing on.

## What the officer gets

**Overview (`#/`)**, in order:
1. "N plates to review", only when a patrol review is waiting.
2. Three tiles: Scans (opens Scan history), Alerts, Issued.
3. Lists, with the number of lists (opens the Lists page).
4. The scan card and the Scan button.

The header holds Map, Settings and the bell.

**Scan card.** Follows GPS while the overview is open.

| Situation | Card | Scan button |
|---|---|---|
| One list covers the segment and side | Segment, between streets, restriction status, Change | Scans that list |
| Side not clear, several lists, or two segments equally close | One button per list to choose from | Waits for the choice |
| Restrictions not entered on that list | "Restrictions to enter", Change | Off, as everywhere else |
| No GPS or no listed segment here | Says which | Choose list / Scan with no list |
| Officer chose a list, or no list | That choice, "Use my location" | Scans the choice |

- GPS never guesses: a list signed for one side is applied only when GPS puts the handset on that side.
- A choice made in **Change** stays until "Use my location". A side tapped on the card answers for that
  segment only: GPS takes over again on the next segment.
- The segment never changes during a run.

**Choose list (`#/choose`)**: this segment, adjoining segments, search, recent lists, and no list.

**Lists page (`#/lists`)**: everything the old main page did for lists, unchanged (search, Filter, PEA,
RPA, nearest first, "Nearby · my segment", temporary lists), with Add list, Import and the text reader.

**Scan history** gains Dismissed captures.

**No-list scan (`#/scan/no-list`)**: check only. Hot lists are checked with the usual pop-up; the
plate's open timings are shown with their segment; plate, time, place and photo are recorded. No timer
starts, no overstay or permit offence is offered, and an open timing is not closed from here (the
place is not a known segment, so the vehicle may not have moved).

## Not included

Vert's bottom tab bar (PlateWatch moves inside EnforcementMAPS) and its map background. No server,
console or native change.

## Approaches

1. **Separate Overview and Lists pages, with a built-in empty hot list for the no-list scan (chosen).**
   The scan flow already treats a hot-list scan as check only, so every safety path is reused.
2. A fifth list type, "none". Cleaner on paper, but it reaches storage, backups, the server and the
   console for a list that is never stored.
3. Collapsing the list section on the existing page. Fewer changes, but it stays one long page.

## Builder's calls

- A segment is applied by GPS only within 30 m plus the fix accuracy (at most 20 m more) of its line.
- Two segments are "equally close" when their distances differ by less than the fix accuracy.
- The choice is held in memory only, so it ends when the app restarts.
