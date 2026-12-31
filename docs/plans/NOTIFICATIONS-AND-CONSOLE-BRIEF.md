# Clickable notifications, tagged vehicles and sign reports: brief for the next session

Requested by the owner on 29/12/2026, with screenshots. Assessed by reading the 1.14.0 code; nothing was run and **nothing is built**. Four separate jobs: A is in the handset app (needs an app release), B and C are in the console (server deploy), and D needs both. Agree each design with the owner first.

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

## D. A tag prompts a check in permit zones too (visitor permits)

**The owner's rule (29/12/2026).** A tag is a prompt to check the vehicle, to avoid an infringement issued in error. It is not proof of a permit. Tags are for:

- vehicles seen with a **disability permit**: it belongs to the person, so it may not be with that vehicle next time;
- vehicles seen with a **visitor permit**: it belongs to the address, so a scan does not show the vehicle as permitted and, in a permit zone, prompts a 728;
- **emergency services vehicles**, such as unmarked police cars.

**Today**

- Timed kerbs work this way: a tagged plate brings up "check vehicle" on its first scan each later day (`flagApplies` and the end of `decideTimed`, `src/lib/engine.ts`).
- **Permit zones never look at tags.** `case 'permit_zone'` in `engine.ts` checks permits only, so a tagged emergency vehicle or disability permit vehicle gives the same 728 alert as any other.
- **A visitor permit leaves no tag.** "Visitor permit displayed" closes that 728 and is remembered for the day while the app stays open. The next day the vehicle is an ordinary 728 again. This was written as intended on 27/12/2026 (`docs/PERMITS-AND-EXEMPTIONS.md`); the owner's rule above replaces it.

**Suggested work**

1. "Visitor permit displayed" tags the plate as a new kind, visitor permit, with its council and parking area and the scan it came from. It prompts only in that area.
   - **The tag lasts as long as that visitor permit is valid** (owner, 29/12/2026): a permit may have only 3 months left and never be bought again. `flagApplies` already stops a tag after `permit.expires`, so store the permit's expiry there.
   - The expiry has to be captured. "Visitor permit displayed" is one tap today and the details are optional. Offer the expiry (and number) as a quick optional step, typed or read from a photo of the permit, without holding up the patrol.
   - No expiry captured: 12 months from the sighting (the owner called 12 months reasonable; using it as the fallback is our suggestion). Seeing a newer permit replaces the date.
2. In a permit zone, a tagged plate shows the prompt with the 728 alert, for example "Seen with a visitor permit here on 27/12. Check for one today". The officer confirms the permit or carries on to the 728. **The tag never clears a 728 by itself.**
3. Decide with the owner what a confirmed disability permit or emergency vehicle means in a permit zone. Do not assume the timed-kerb result.
4. The new kind reaches the server, every handset and Tagged vehicles (its filter in B too). Older apps and servers must not break on it: follow how `field-permits` was introduced.
   - **The server must not send visitor tags to an app that did not ask for them** (found in review of #207, confirmed in the code). App 1.14.0 stores any kind it is sent, `flagApplies` checks the area only for `permit`, and a tag confirmed today counts as an exemption, so an unknown kind would show "undefined · no timer" and start no timing. Use the `kinds` parameter of `GET /api/tags`, as for PX2.
   - An app that upgrades must still receive visitor tags its cursor passed before the upgrade: a fresh cursor or a backfill. Test an old `kinds=px2` pull, then a later unrelated tag, then the upgrade.
5. Update `docs/PERMITS-AND-EXEMPTIONS.md` and the button's "No tag" wording (`src/lib/dismissal.ts` 36).

**Tests:** tagged one day, prompted the next, in the same area; no prompt in another area or council; no permit shown → the 728 can still be issued; the tag stops the day after the permit expires; the fallback date when none was captured; the tag removed when the officer says there was no permit; an old app ignores the new kind safely.

## Questions for the owner

Answered 29/12/2026: list updates notify every handset (A). A settled report may be set back to Open by those who can publish or close it now, team supervisors and the compliance lead (C). A visitor permit tag lasts as long as the permit is valid (D).

None open, apart from what each section says to agree with the owner.
