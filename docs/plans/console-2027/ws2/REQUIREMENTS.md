# WS2 · Expectations and requirements

## Must

- Paging and filtering happen on the server; the browser never loads the whole table.
- Filters work alone or together; with several set, only rows meeting every one are shown.
- Today only, From and To use the council's time zone (Australia/Melbourne for CoM and CoPP), including the daylight saving changes.
- Area, infringement type and officer lists are built from this council's own data at request time: PE areas and RP areas from its lists, officers from its authorised officers for the branch. Nothing from another council is ever offered or returned.
- Type-to-complete matches anywhere in the label (e.g. "09" finds RPA-09) and works by keyboard.
- No personal data in the repository: tests use synthetic plates, officers and lists only.
- Response time: first page under 500 ms on 100,000 scans.

## Owner decisions, 18/12/2026

1. **Area filters:** enforcement areas (shown by name or number, as the council uses them) and residential parking areas (RPA numbers, e.g. RPA-09), both built from this council's lists.
2. **Infringement type:** offence codes of infringements issued from the sighting (and official warnings), plus the scan outcomes **Overstay** and **Valid permit**, so sightings with no infringement can be found too.
3. **Officer:** searchable by officer number within the branch, including officers no longer with the branch. **Exception:** governance and audit staff can search sightings from every branch of their council (never another council). This needs a governance/audit grant in the control schema and a server query across that council's branch schemas; the officer list then shows each officer with their branch.
4. **Page size:** 50 per page. On desktop the size can be raised in steps of 50 (50, 100, 150, 200; the server caps a page at 200).

## Done when

- All filter combinations behave as above in tests and smoke checks.
- Checks pass locally and in CI; Codex clear on the head commit; merged on the owner's request.
