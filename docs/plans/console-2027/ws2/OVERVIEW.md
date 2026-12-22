# WS2 · Sightings: server paging and filters

Branch: `claude/console-ws2-sightings-filters`

## Summary

Operational → Sightings is today one long table of the latest 200 scans (`GET /api/console/scans?limit=200`, `sightings()` in `server/console/console.js`). This workstream makes it a paged list that the server filters, with five filters that can be used alone or together. When several are set, only sightings that meet **all** of them are shown.

## Filters

| Filter | Control | Source (proposal; owner to confirm) |
| --- | --- | --- |
| Date | From date and To date pickers, plus a **Today only** check box (sets both to today and disables them) | `scans.captured_at`, in the council's time zone |
| Area | One type-to-complete dropdown with two groups: **PE areas** and **RP areas** | PE area: the list's patrol zone (`patrolZone` / `patrolZoneName`). RP area: the list's `rpa`. Both read live from this council's lists, so new areas appear with no code change |
| Infringement type | Type-to-complete dropdown | Offence code and name from the offence catalogue (701, 702, 728, …), matched against the infringement issued from the sighting, and against an official warning for that code |
| Officer | Type-to-complete dropdown | The council's authorised officers for this branch: active staff with an officer number (`staff`, branch of this console's context), shown as number and name |

## Paging

Server-side pages, 50 rows by default (25, 50 or 100), newest first, with "Showing 51–100 of 1,240". Filters and page live in the address, so a filtered view can be refreshed, bookmarked and shared with a colleague.

## Reference

Filter bar and type-to-complete in CivicMaps-preview `civicmaps/commandmaps/src/features/code21/Code21Page.tsx`; the parts themselves come from WS1.

## Out of scope

The sighting drawer (WS3). Exporting results.
