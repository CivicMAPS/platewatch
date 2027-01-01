# Clickable notifications, tagged vehicles and sign reports: brief for the next session

Requested by the owner on 29/12/2026, with screenshots. Assessed by reading the 1.14.0 code; nothing was run then. **A and D are built** (31/12/2026); B, C and E are not. Separate jobs: A is in the handset app (needs an app release), B and C are in the console (server deploy), and D needs both. Agree each design with the owner first.

## A. Notifications behind the bell open what they are about

**Asked for.** Where a notification is about something, tapping it goes there. The owner's list is examples, not the full set:

| Notification | Tapping it opens |
|---|---|
| App update | Settings → App updates (not just the words telling you to go there) |
| List imported | that list |
| List updated | that list |
| Several lists imported or updated | Lists, filtered to just those lists |
| Alert | the alert it is about |

**Today.** A notice holds only an id, message, tone and time (`src/ui/notices.ts`), so there is nothing to open. `renderNotices` (`src/ui/app.ts`, about 219) draws plain rows. `app.toast(message, tone, ms)` makes them all, from about 110 places.

**Suggested work**

1. Give a notice an optional target, passed through `app.toast`. Tapping closes the panel and navigates. A row with a target is a real button with a chevron; one without stays plain text, so nothing looks tappable that is not.
2. Targets, from the messages found:
   - App update ready (`src/main.ts` 102) → `/settings/updates`.
   - Import finished (`importView.ts` 131) → `/list/<id>` for one list; for several, Lists showing only those. `save()` already has the lists in `p.created` and `p.updated`. A permits-only import → `/tags`.
   - Also fit: permits imported in Settings, list saved, restrictions reported (its list), offline and sync messages (their Settings page), "plates from your last patrol to review". Go through every `app.toast` call and decide each one.
3. **Lists needs a "just these lists" filter,** which it does not have. Owner, 29/12/2026: it is a **system filter**. Only tapping a notification applies it; it is never offered in the Filter, PEA or RPA menus or anywhere else the officer could choose it. While it is on, Lists says so ("Showing 27 imported lists") with one way out, "Show all lists", so the officer never mistakes the short list for every list. It is not saved: a fresh visit to Lists shows everything. Opening a list and pressing Back returns to the filtered lists (see `LIST-NAVIGATION-BRIEF.md`).
4. **Two of the examples have no notification yet.** No bell message was found for a list that arrives or changes by sync from the console, or for an overstay alert. They must be added first: one message per sync, not one per list. List updates go to **every handset** (owner, 29/12/2026): they wait behind the bell to be read at any time and never interrupt the screen in use. An alert opens `/record/<id>`, which is only useful once `RECORD-ISSUE-BRIEF.md` is built.
5. If the target has gone (list deleted, record removed), say so and stay put.

**Tests:** each target opens the right page; one list against several; a deleted target; a row without a target is not a button; the pop-up amber messages still behave as before; leaving an open scan by a notification does not lose an alert.

**Built** (31/12/2026, #207; design approved by the owner the same day). `src/ui/notices.ts` holds what a message is about; `openNotice` in `src/ui/app.ts` opens it.

- Tapping opens: app update, its Settings page; list saved, imported, updated or reported, that list; several lists, Lists showing only those; permits imported, `/tags`; connection, sending and offline map messages, their Settings page. Messages about something already on screen or gone (record deleted, state set, a refused read) open nothing and are not buttons.
- Lists arriving by sync give one message per sync. This handset's own edits coming back do not count. The first sync with a server says how many were received and opens Lists.
- An alert left without being issued, warned or dismissed (701, 702, 621, 728) waits behind the bell and opens its record. It goes once the record shows it was dealt with. A repeat about the same scan replaces the first.
- Leaving an unsaved scan this way asks first; an unanswered hot-list alert must be answered first. Forms (editing a list, a report) do not ask, as Back does not.
- Kept on the handset for 24 hours or until cleared, at most 50.

## B. Console: Tagged vehicles entries do something

**Asked for.** Tapping:

- the **plate** opens the full sighting record;
- the **tag type** filters the list to that type;
- the **date** lists all scans on that day.

**Today.** `console-app/src/features/tags/TagsPage.tsx` draws all three as plain text; only Remove… works.

**Suggested work**

1. **Plate.** A tag stores the scan it came from (`sourceScanId`, already sent to the page). Open the existing `SightingDrawer` with it. Tags added by hand or from a permit import have no scan, and an old scan may have been removed: then show the tag's permit details and how it was added, say there is no sighting behind it, and list any other sightings of that plate (suggested; the owner has not confirmed this). The Sightings page has no plate filter today, so that part needs one on the server too (`server/sightings.ts`).
2. **Tag type.** Filter by `kind` (Disability permit, PX2, Resident permit, Emergency services), with a visible chip to clear it, kept with the search and Show choice.
3. **Date.** Open Sightings with `from` and `to` set to that day. The filter exists and lives in the address. Use the council's day, not UTC.
4. Browser Back returns to Tagged vehicles with its search and filters kept.

**Also seen:** Officer shows "—" on the rows in the screenshot. The server takes it from the device's own record (`c.device?.officerNumber`, `server/app.ts` 707), so it may be blank for officers who sign in by name. Check, and credit the signed-in officer.

**Tests:** each tap; a tag with no scan; a day boundary in Melbourne time; keyboard use; Remove… still works.

**Built** (1/1/2027, #207; design approved by the owner the same day). Needs a server deploy, no app update.

- **Plate:** opens the sighting in the Sightings side panel. With none behind the tag, `TagDrawer.tsx` says why, shows the permit and how the tag was added, and lists the plate's other sightings, each openable. `/api/console/scans` takes `plate` for this.
- **Tag type:** lists only that type, with a chip to clear it. Kept with the search and Show choice, so Back finds the page as it was.
- **Date:** opens Sightings on that council day.
- **Officer:** tags were stored with the signed-in account's number only. They now fall back to the handset's own number, as scans do. Where the sighting behind a tag recorded its officer at capture, that officer is shown, so older tags gain one too.

## C. Console: a reported sign is read, checked and published

**Asked for.** The manager should be able to act on a missing-restrictions report. The intention was always that the sign photo is read automatically and fills in the form, ready for a person to check and publish to handsets.

**Today**

- An **open** report has Publish list…, Link published list… and Close… (`ReportsPage.tsx`). Managers only.
- A **settled** report has no actions at all. The one in the owner's screenshot shows Outcome "Published", which is why nothing could be done with it.
- **Linking marks a report Published without checking that the sign's restriction is on the list.** The server checks only that the list exists (`restriction-reports/:id/link`, `server/app.ts`). So a report can read "Published" while handsets still lack the restriction. Check whether the owner's loading zone is on its list.
- Publish list… fills in only street, from, to, side, suburb and segment ID (`PREFILL_FIELDS`, `src/lib/kerbForm.ts` 94). **The sign is never read.** The manager types its restrictions from the photo.

**Suggested work**

1. **Let a settled report be acted on:** open its published list to edit, and reopen the report, with an audit entry.
2. **Read the sign and fill in the restrictions.** The handset already has a general text reader (`recogniseText`, `src/lib/ocr.ts`); the console has none. Suggested: read the photo in the manager's browser when the form opens, which also covers reports already received. Keep the photo on the council's systems.
3. **Turn the words into form fields:** type, minutes, days, hours and arrow. `parseSign` and `parseDays` (`src/lib/importer.ts`) are a start but expect template wording: "LOADING ZONE 15 MINUTE" is not matched as a 15-minute zone, because only "min", "mins" and "minutes" are accepted. Several panels on one pole must give several restrictions.
4. **Always a person's decision.** Mark each filled field as read from the photo, leave unclear ones empty, never guess, and never publish automatically. A wrong restriction leads to wrong infringements.
5. **Add to the existing kerb list when there is one,** instead of making a second list for the same kerb. Check what Publish list… does now for a report that names a list.
6. Show on the report what was published, not only the list's name.
7. **Accept only a kerb list as a report's published list** (found in review of #207, confirmed in the code). `linkCandidates` (`reportLogic.ts`) and the server's link endpoint accept any published list, so a report can be marked Published against a vehicle hot list and leave Open with the restriction still missing. Refuse hot and allow lists in both places and leave the report open. Before opening a linked list to edit, handle a wrong link already saved. `tests/server.test.ts` links to a `type: 'hot'` list as its success case: use a real kerb there, and assert that hot and allow lists are refused.

**Tests:** the owner's sign type (loading zone, 15 minutes, 8 am–6 pm, Mon–Sat, arrow) fills in correctly; a blurred photo fills in nothing and says so; two panels; nothing is published without the button; linking to a list without the restriction warns. Try a set of real sign photos, kept out of the repository, and report how many fields were right before calling it done.

**Built** (1/1/2027, #207; design approved by the owner). Needs a server deploy, no app update.

- **Reading:** `src/lib/signRead.ts` finds each panel, reads it line by line and keeps a field only when two readings agree or one is sure. `readSign.ts` (console) runs it in the manager's browser with the handset's own text reader, served at `/console/ocr/`. The photo goes to no other service.
- **Form:** one row for each panel, each read field outlined in gold until it is changed. Unclear fields stay empty, and nothing is published before the manager presses Publish.
- **A kerb that already has a list:** only the signs it lacks are added to that list (`kerbListFor`, `reportLogic.ts`). A list in another suburb or of another road segment is never chosen; where it is unclear, the manager chooses.
- **A row that differs from the sign** (No Parking with another time, or a time limit with another payment type) must be corrected or deliberately left before publishing (`signDifference`, `signForm.ts`).
- **Linking:** only kerb lists, in the console and on the server. A list without the sign in the photo gives a warning first.
- **Settled reports:** show what is on the list, open it, and can be reopened (`report_reopened` in the audit). One linked to a vehicle list, or to a list since deleted, says so.
- **Tried on real photos** (kept out of the repository). Four signs the reader was not tuned on: 21 of 29 fields right, 8 left empty, none wrong, after one wrong hour in the first run was fixed. Six held-back signs: about 32 of 46 right, none wrong. 79 photos without a sign: nothing filled in.

## D. A tag prompts a check in permit zones too (visitor permits)

**The owner's rule (29/12/2026).** A tag is a prompt to check the vehicle, to avoid an infringement issued in error. It is not proof of a permit. Tags are for:

- vehicles seen with a **disability permit**: it belongs to the person, so it may not be with that vehicle next time;
- vehicles seen with a **visitor permit**: it belongs to the address, so a scan does not show the vehicle as permitted and, in a permit zone, prompts a 728;
- **emergency services vehicles**, such as unmarked police cars.

**Built** (31/12/2026, #207): as described in `docs/PERMITS-AND-EXEMPTIONS.md`, "Tags in a permit zone". A disability permit counts only in green signed parking (owner, 31/12/2026), so it gives no prompt in a permit zone. The 12 months without an expiry date is our suggestion.

## E. No Parking in school zones

**The owner's rule (31/12/2026).** In a school zone, during school zone times, No Parking has no 2 minutes: it carries the same compliance as No Stopping.

**Today.** Neither the lists nor the app hold school zones or their times, so every No Parking sign starts the 2-minute timer.

**Times (owner, 31/12/2026):** 8:00–9:30 am and 2:30–4:00 pm. The owner is looking for a list of school zones. Not yet confirmed: whether it is off on weekends and school holidays, and whether any school differs.

**To agree with the owner first:** where school zones and their times come from (a data set, or marked on the list), whether school holidays and pupil-free days are known, and what the officer can issue there.

## Questions for the owner

Answered 29/12/2026: list updates notify every handset (A). A settled report may be set back to Open by those who can publish or close it now, team supervisors and the compliance lead (C). A visitor permit tag lasts as long as the permit is valid (D).

None open, apart from what each section says to agree with the owner.
