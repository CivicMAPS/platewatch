# WS4 · Expectations and requirements

## Must

- Code 1 and soft Code 1 handling works exactly as on today's Live page (same actions, same audit), and stays visible from every page.
- Only this council's officers, alerts and data; officer positions only while on duty.
- The panel collapses to give the map the full width, as in CommandMAPS.
- Works on a phone (panel becomes a bottom sheet) and on a wall screen.
- Owner UI rules: glanceable, no repeats, brief text.

## Owner decisions, 18/12/2026

1. **Map provider:** Google Maps (shared with WS1 and WS3).
2. **KPI tiles: agreed in principle; detail for the owner.** Five tiles across the top of the operations panel, each one number with a short label, counted for this branch and today in the council's time zone, refreshed with the Live data (every few seconds). A tap opens the page behind it:
   - **On duty:** officers signed on now → Duty.
   - **Sightings today:** scans since midnight → Sightings, filtered to today.
   - **Infringements today:** issued since midnight, warnings included → Infringements, today.
   - **To post:** notices waiting to be posted → To post.
   - **Open reviews:** review requests not yet decided → Review requests.
   A tile turns amber only when it needs action (To post or Open reviews above zero). Code 1 is not a tile: it keeps its own alert, which always shows.
3. **Sightings on the map: agreed in principle; detail for the owner.** A "Today's sightings" switch on the map, off when the page opens. Off, the map shows officers, Code 1 and zones only, so a busy day does not bury an officer's position. On, today's scans show as small dots, grouped into numbered clusters when zoomed out; a tap on a dot opens the same sighting drawer as WS3. The switch is remembered on that computer.

## Done when

- The owner has approved the designs and the built page matches them.
- The Code 1 smoke checks pass unchanged from the Live page.
- Checks pass locally and in CI; Codex clear on the head commit; merged on the owner's request.

## Screen designs, approved by the owner 22/12/2026

`designs/` (made-up data; officers by number only). Mock: `dashboard-mock.html` with `?s=code1|quiet`, `?p=closed`, `?map=sightings`, `?w=phone`, `?t=dark`.

| Screen | File |
| --- | --- |
| Desktop, panel open | `dashboard-desktop.png` |
| Active Code 1 | `dashboard-desktop-code1.png`, dark `dashboard-desktop-dark.png` |
| Panel collapsed (Code 1 banner returns) | `dashboard-desktop-collapsed.png` |
| Today's sightings switched on | `dashboard-desktop-sightings.png` |
| Quiet day | `dashboard-desktop-quiet.png` |
| Phone, bottom sheet | `dashboard-phone.png`, `dashboard-phone-code1.png` |

Design choices, approved with the designs:

1. **No repeat of Code 1.** On the dashboard the panel's Safety section is the alert, so the red every-page banner is hidden while the panel is open and returns when it is collapsed. Every other page keeps the banner as today.
2. **Collapsed panel** keeps a narrow handle with the open-alert count.
3. **Map markers** show the officer number only; Code 26 officers are grey. Code 1 and soft Code 1 pulse at the officer's last position; hot-list hits are purple diamonds.
4. **On duty by zone** lists only officers on duty now (Code 26 marked "· 26"); nobody off duty is listed.
5. **Phone:** map on top, panel as a bottom sheet with the tiles in rows of three.

## How it was built (22/12/2026)

- **Officer positions** are the last position in the officer's own records (a scan, a hot-list hit or a Code 1 fix) since they signed on, not live tracking. Live sharing and the pulse need the officer's consent (WS4 live location D11, D12, D47) and are not read. A marker fades once its position is over 15 minutes old; selecting it shows the time.
- **One marker per officer.** An officer with an open Code 1 or soft Code 1 shows as the alert, at their latest position, without a second marker.
- **Zones** are not drawn yet: no council boundary file is loaded (D46), so the map has no Zones button until there is one.
- **The Code 1 banner** hides only while the panel shows the same alert. It returns when the panel is collapsed and while a sighting is open over the panel. The siren and the "Alerts not updating" warning are unchanged.
- **Infringements today** counts notices and official warnings. Its page lists the day's notices and says how many warnings there were.
- **The previous Live page** (all alerts, all hits, alert detail) is kept at `/console/live/history` and `/console/live/<alert>`, behind History, All and Open.
