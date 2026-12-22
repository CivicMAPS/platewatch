# WS3 designs: the sighting drawer

**Approved by the owner, 21/12/2026,** with the answers below. The officer is shown by number only.

All data in them is made up. The mock is `drawer-mock.html`. Open it with these parameters to see each state:

- `?n=1|2|5`: how many scans are in the segment set.
- `?w=phone`: phone layout.
- `?t=dark`: dark theme.
- `?v=map`: the enlarged map.
- `?v=image`: the full image viewer.
- `?e=pending`: the original has not been uploaded yet.
- `?x=inf`: an infringement was issued from this sighting.
- `?g=none`: the most recent scan has no location.

The page behind the drawer is the WS2 Sightings design.

## Screens

| File | Shows |
| --- | --- |
| `drawer-desktop-two.png` | Two scans in the set: the map, and the two crops side by side. |
| `drawer-desktop-one.png` | One scan: the second crop reads "Last seen for segment: Not available". |
| `drawer-desktop-five.png` | Five scans: the map with numbered pins, and "Earlier on this segment · 3". One earlier scan has no location. |
| `drawer-desktop-dark.png` | The same in dark. |
| `drawer-desktop-infringement.png` | An infringement was issued: the only action is "Open infringement", with its number. |
| `drawer-desktop-no-location.png` | The most recent scan has no location: no pin for it, and GPS reads "No location". |
| `drawer-desktop-map.png` | The enlarged map, in the middle of the screen over the page, with a key to the pins. |
| `drawer-desktop-image.png` | The full original image, opened from a crop. |
| `drawer-desktop-pending.png` | The original has not been uploaded yet: the crop is marked, and the viewer says so. |
| `drawer-phone.png` | Phone: the drawer fills the screen. |
| `drawer-phone-map.png` | Phone: the enlarged map fills the screen. |
| `drawer-phone-image.png` | Phone: the full image viewer. |

## How it works

- **Opening and closing.** One click or tap on a Sightings row opens the drawer from the right, and the row stays marked. The drawer closes by ×, Escape or the shaded page, and focus returns to the row.
- **Title.** The plate, whole. It is not repeated in the cards (the crops are the evidence and show it as captured).
- **Card 1, map.**
  - A pin for each scan in the set that has a location. Pins are numbered newest first; the most recent pin is gold and larger.
  - The segment is drawn in gold.
  - "N of M with no location" shows only when a scan has none.
  - The corner control enlarges the map: to the middle of the screen on a desktop, to the full screen on a phone. The enlarged map has a key (pin number and time). Its corner control, or Escape, returns it to the card.
  - The build uses Google Maps with Map ID `aadaf0ce47fb616839a32e81`. The mock draws a plain street plan.
- **Card 2, most recent scan.**
  - Two crops: "Most recent" and "Last seen for segment · time". Clicking or tapping a crop opens the full original.
  - Then: Captured, Result, Officer, Segment and side, Between (cross streets), Restriction, On segment (time since the first scan of the set; only with two or more scans), GPS accuracy, and Payment.
- **Card 3, earlier on this segment.** Shown only with three or more scans. It lists the scans before the two in the crops, newest first. Each has its crop, time and date, result, officer, and its pin number or "No location".
- **Images are evidence.**
  - The crop is the handset's thumbnail. The viewer shows the stored original, unaltered, and says so.
  - Until the handset uploads the original, the crop is marked "Original not uploaded yet" and the viewer says the handset still holds it.
- **Read-only.** The drawer changes nothing (decision 3 of 18/12). When an infringement was issued, "Open infringement" opens its existing page. Otherwise the drawer has no footer.

## Owner's answers, 21/12/2026

1. **Earlier scans card:** starts from the third scan. Approved as designed.
2. **On segment:** keep it.
3. **Officer:** never show an officer's name in an operational view, only the officer number: `Officer: 4471` (or `PEO-4471`). The drawer shows the number only.
4. **Drawer width:** 520 px, approved with the design.
