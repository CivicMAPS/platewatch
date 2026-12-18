# WS2 · Expectations and requirements

## Must

- Paging and filtering happen on the server; the browser never loads the whole table.
- Filters work alone or together; with several set, only rows meeting every one are shown.
- Today only, From and To use the council's time zone (Australia/Melbourne for CoM and CoPP), including the daylight saving changes.
- Area, infringement type and officer lists are built from this council's own data at request time: PE areas and RP areas from its lists, officers from its authorised officers for the branch. Nothing from another council is ever offered or returned.
- Type-to-complete matches anywhere in the label (e.g. "09" finds RPA-09) and works by keyboard.
- No personal data in the repository: tests use synthetic plates, officers and lists only.
- Response time: first page under 500 ms on 100,000 scans.

## Decisions needed

1. **PE area** means the list's patrol zone (parking enforcement area). Confirm, or name the field it should use.
2. **Infringement type** means the offence code of an infringement issued from that sighting (and an official warning for that code). Should sightings with no infringement be findable by their scan outcome too (e.g. "Overstay", "Valid permit")?
3. **Officer** list: officers and patrolling supervisors with an officer number, active, in this console's branch. Include inactive officers so old sightings can still be found?
4. Default page size 50: acceptable?

## Done when

- All filter combinations behave as above in tests and smoke checks.
- Checks pass locally and in CI; Codex clear on the head commit; merged on the owner's request.
