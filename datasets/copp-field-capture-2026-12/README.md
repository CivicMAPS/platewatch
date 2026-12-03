# City of Port Phillip field capture, 30 Nov – 1 Dec 2026

Signs and meters captured on site with a mapping app: Lorne St, Beatrice St and Roy St between St Kilda Rd and
Queens Rd (RPA 8), Wellington St (RPA 9), and Odessa St. The council is City of Port Phillip: the meters in the
photos carry its name and the PayStay zones are 3388….

| File | What |
|---|---|
| `copp-field-capture-2026-12-timed-segments.csv` | The captures checked against the sign photos, in the [timed-segments template](../../docs/IMPORT-TEMPLATES.md). Load with **Home → Import (⇧)**. |
| `source/AM_Export_1.csv`, `source/AM_Export_1.kml` | The app's export as received: 16 placemarks. The KMZ also held 19 photos, which are not kept here. The export imports directly too (see [Field captures](../../docs/IMPORT-TEMPLATES.md#field-captures-csv-kml-kmz)). |

The checked CSV gives 5 timed lists, 1 permit zone (Wellington St, RPA 9) and 1 placeholder (Odessa St).

## To confirm at the next visit

| Capture | Finding |
|---|---|
| `33882242-SKP7` (2 points, St Kilda Rd near Roy St) | **Not imported:** no street, cross streets or side recorded. The two descriptions disagree: one says *2P Ticket Mon-Fri 0800-1600* and the other says *1P Ticket Mon-Fri 0800-1800*. **Both photos show 1P Ticket 8am-6pm Mon-Fri** (PayStay 33882242). |
| Roy St, both captures | Side not recorded. RYP1 (2P) was set to **south** and 33882250 (4P) to **north**, from GPS: their captures are about 17 m apart across the road. |
| `33882250-W` | Described as *Queens Ln to St Kilda Rd*, but captured west of the RYP1 points (Queens Rd – Queens Ln). Check where the 4P zone ends. |
| `33882250`, `33882250-W` | Other signs on the same posts, with no extent captured: Loading Zone 15 minute Mon-Fri; Taxi Zone at all other times; Permit Zone, Flexicar car share only. |
| `E-33882236-BTP2` | A Permit Zone for GoGet car share only, at the east end of Beatrice St. No extent captured. |
| Beatrice St | Road segment 229358 was recorded for both St Kilda Rd – Queens Ln and Queens Ln – Queens Rd. Each is kept as its own part of 229358. |
| `RPA-9-WELLINGTON-S` | The text says *St KILDA Rf*, which was read as St Kilda Road. The side (south) is taken from the capture name. No days or hours are on the sign, so the zone applies at all times. |
| `odessa-st_from_argyle-st_to_alma-rd` | No description was typed. The photo shows 1P 8am-6pm Mon-Sat, but the side and extent are unknown, so the street is left as a placeholder. |
| Roy St, Wellington St, Odessa St | No road segment ID and no PEA (patrol zone) were recorded. Their `segment_id`s use the asset-name form until the IDs are known. |

`PEA-n` in the captures is used as the patrol zone. A *Permit Area 8* plate is listed as an exception only where it is visible in a photo.
