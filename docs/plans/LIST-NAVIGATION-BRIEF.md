# List search, filters and Back: brief for the next session

Requested by the owner on 29/12/2026. Assessed from the code on `main` (`91f9717`). 

**Built 31/12/2026 on draft PR #207 (design approved by the owner that day); not merged or released, and not tried on a handset.** The rest of this page describes `main` before the change.

- **Lists opens as it was left:** search, filters, area and scroll position, for that history entry only (`App.kept`, `View.keep`, `src/lib/navStack.ts`). In memory only; clean when opened fresh from the overview; never carried to another officer. Choose list keeps its search the same way.
- **One Back for all:** the top arrow, Android's Back button and a swipe press the same control (`src/ui/backStep.ts`). A sheet, menu or photo closes first. Mark a new sheet's way out with `data-back`, a menu's with `data-back="menu"`; without a mark, Back does nothing there, on purpose (hot-list alert, segment alarm, serving a notice).
- **Unsaved scan:** leaving the plate check screen asks "Discard this scan?", from the arrow too. In the infringement steps, Back goes to the previous step and never cancels the notice.
- **On the overview** Back puts the app in the background.
- **Swipes** are off on maps, photos, the camera and pages with a form (a swipe would lose what was typed). Forward never opens a camera or a form.
- **Streets while typing:** up to six matching streets under the search; one tap shows that street only (`streetsTyped`).
- **Finished or deleted pages** step back to the page behind them instead of leaving a copy (`App.navigate(path, true)`).
- Android's Back comes from Capacitor's own `@capacitor/app` plugin, so phones need a **full app install**. The patrol camera's handler still wins while it is open.
- Tests: `tests/navStack.test.ts`, `tests/swipe.test.ts`, `tests/listIndex.test.ts` and `scripts/smoke-navigation.mjs` (part of `npm run smoke`).
- **Still to check on a handset:** the Back button, both swipes, Back on patrol, and gesture navigation on and off.

## What the owner asked for

> You search a street segment name, you have to filter by st to get that exact segment list, open list, choose specific segment. Once finished you have to start the full sequence again just to get back to the same segment. There needs to be a back button that steps back one step.

(Spelling tidied.) In short:

1. Back goes back **one step**, to the page as it was left.
2. It works from Android's own Back button at the bottom of the screen, as in most apps.
3. Swipe left to right for back, and right to left for forward one step when there is one.
4. Searching and filtering to one street segment takes less work.

## What happens now, and why

| # | What the officer sees | Cause in the code |
| --- | --- | --- |
| 1 | The search, filters and place in the list are gone on return | `listsView` keeps them all in local variables (`query`, `categories`, `picked`, `manualArea`, `showOnly`, `menu`: `src/ui/views/lists.ts` 56–84). `App.resolve()` builds a new view on every page change, so they start empty. Only the last five search texts are kept (`recentSearches.ts`), not the filters |
| 2 | The page always opens at the top | `App.resolve()` calls `window.scrollTo(0, 0)` every time (`src/ui/app.ts` 161), before the lists have loaded |
| 3 | The arrow at the top does not really go back | A list's arrow opens a **new** Lists page (`listDetail.ts` 397), and leaving the scanner opens a **new** list page (`leave`, `scan.ts` 189). History grows forward: Lists → list → scan → list → Lists. Other pages use `app.back()`, which does step back |
| 4 | Android's Back does not step back in the app | Only the patrol camera and the alarm screen handle Back (`PatrolCamera.java` 321, `AlarmActivity.java` 146). `MainActivity` has no handler, `@capacitor/app` is not installed, and Capacitor's own core has none. By the code, Back leaves the app. **Confirm on the handset** |
| 5 | No swipes | There is no swipe handling outside the map and photo viewer |
| 6 | A street name alone brings up too much | With nothing ticked, the search looks in every field, including cross streets, zones and areas, then adds "Similar" segments (`searchHome`, `listIndex.ts` 364). To get one street the officer opens Filter, ticks Street and picks the value. That is the work lost by cause 1 |

**Causes 3 and 4 must be fixed together.** If Android's Back is connected while the arrows still open new pages, it will walk back through copies of the same pages.

## Suggested work, in order

Each part can be tested on its own. This is a proposal: agree the design with the owner before building.

1. **Keep the Lists page as it was left.** Save search text, ticked fields, picked value, area, "show only" and scroll position against the page's history entry, and restore them after the lists load. Keep them in memory only. A fresh opening from the overview starts clean. Do the same for the search on Choose list (`chooseList.ts`), which loses its text the same way.
2. **Make every arrow a real step back.** Use `app.back(<fallback>)` in place of `app.navigate(...)` for back arrows and for leaving the scanner. After a deleted list or a finished form, replace the entry so Back never opens a dead page. Keep the existing `?from=map` and `?from=home` routes working.
3. **Connect Android's Back button.** One handler in the app decides, in this order: close an open sheet, menu or photo; then step back; then, on the overview, leave the app as Android normally does.
4. **Swipes.** Left to right for back, right to left for forward, using the same handler as the button. Forward does nothing when there is no forward step.
5. **Shorter search for a street.** For example, offer matching streets as one-tap choices while typing, with no need to open Filter first. The parts exist already (`categoryOptions`, `pickedRows`).

## Must not break

- **Scanner and results.** Back must never drop an unsaved capture without warning, or skip a hot-list result that must be acknowledged (`mustAcknowledge`, `scan.ts` 4484: its page has no back arrow on purpose). The infringement and hand-off sheets need the same care. A forward swipe must not restart a camera or repeat a save.
- **Patrol camera.** Android's Back leaves patrol, the same as Exit. Its own handler must stay in charge while it is open.
- **SOS and alarms.** Back and swipes must not dismiss the safety overlay or a segment alarm in any new way.
- **Swipe conflicts.** Leave out the map, the photo viewer, text boxes and anything that scrolls sideways. If the phone uses Android's gesture navigation, a swipe in from **either** edge already means Back, so a right-to-left forward swipe has to start away from the edge.
- **Changed data.** Lists can be updated or removed while another page is open. Restore the search against current lists, and fall back cleanly if an area or value no longer exists.
- **Shift or officer change.** Do not carry one officer's area or search to the next.

## Release note for planning

Parts 1, 2, 4 and 5 are web code. Part 3 needs native code (a plugin or a handler in `MainActivity`), so it changes the native fingerprint and phones need a **full app install**, not only a web update.

## Tests to write first

- Search, filter by street, scroll, open a segment, go back: same results, filters and position.
- The same through the scanner: Lists → segment → scan → back → back.
- Back from the overview after a long run of pages does not walk through copies.
- Back closes an open sheet or menu before it changes page.
- Back on a hot-list result that needs acknowledging does nothing.
- Forward after back returns to the segment; with no forward step, nothing happens.
- A list removed while its page is open.
- On a handset: the Back button, both swipes, gesture navigation on and off, and Back on patrol.

`scripts/smoke-test.mjs` already uses `page.goBack()` (line 894), so browser steps can be added there. Unit tests for the search are in `tests/listIndex.test.ts`.

## Questions for the owner

1. On the Lists page, should Back also undo the last filter or search? **Suggested:** no. Back closes an open menu, then leaves the page, and clearing a filter keeps its own button.
2. Answered 29/12/2026 from the owner's screenshots: the handset uses the three-button bar, so the screen edges are free for swipes there. Other phones may use gestures.
