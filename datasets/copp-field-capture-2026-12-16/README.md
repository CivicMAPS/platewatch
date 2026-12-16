# City of Port Phillip field capture, 9–16 December 2026

A mapping-app export (Avenza PDF Maps), `street-segmont-parking-restrictions.kmz`, received
16/12/2026: 70 placemarks and 66 photos (258 MB, 5 exact duplicates). The KML is kept unchanged in
`source/`. The photos are not kept here; each correction below names the photos it rests on.

The first 16 placemarks (30 Nov – 1 Dec) are the export already in
[`copp-field-capture-2026-12`](../copp-field-capture-2026-12/README.md). The rest are new:

- Arthur St, St Kilda Rd (Park St and Argyle St) and Dorcas St on 9 Dec;
- Rosamond St on 14 Dec;
- St Kilda Rd and Farmer St, the Patrol Zone 4 boundary and 12 GPS tracks on 16 Dec.

The app's own field-capture import reads 7 kerbs from the KML and reports 54 issues. Most of the
issues are pins and tracks with no "street from X to Y" text. So the data is applied here by hand,
checked against the photos.

## Kerb corrections (`kerb-corrections.csv`)

| Kerb | Was | Now | Evidence |
|---|---|---|---|
| **E Rosamond St · Chapel St to Woodstock St** (228955) | 2P Mon–Sat 8–6 | **Permit Zone** 8am–6pm Mon–Sat, Permit Area 13 | Signs, 14 Dec |
| **S St Kilda Rd · Park St to Dorcas St** (PayStay 33882560) | 1P Mon–Fri 8am–**10pm**, meter **AUP3** | 1P Ticket Mon–Fri 8am–6pm, meters **SKP20, SKP22** | Signs and meters, 9 Dec. AUP3 is the Arthur St meter. |
| **W Arthur St · Queens Lane to Queens Rd** | 1P Mon–Sat 8–6, PayStay 33882300, meter SKP20 | Placeholder, no signs or meters; **retire it** | Built from the St Kilda Rd capture, whose text was copied from Arthur St. Arthur St has no west kerb. |
| S Arthur St · St Kilda Rd to Queens Lane | 1/2P Ticket, meter AUP3 | Same, plus a **disabled-only** control | Signs, 9 Dec |
| S Dorcas St · Dodds St to Wells St (230236) | No signs, meter DOP9 | **P Ticket** (no time limit) Mon–Fri 8–6, except Permit Area 1; meters DOP8, DOP9 | Signs and meters, 9 Dec |
| E St Kilda Rd · Argyle St to Farmer St | Placeholder | **2P Ticket** Mon–Fri 8–6, PayStay 33882135, meter STP8; road segment **229506** | Signs and meter, 16 Dec. No permit area plate. |
| N and S Farmer St · St Kilda Rd to Dead End | No asset ID | Road segment **229488** | Capture, 16 Dec |
| S Beatrice St · St Kilda Rd to Queens Lane | 2P, no payment | PayStay **33882228** (typed `3388228` in the capture), meter **BTP3** | Signs and meter, 1 Dec |

## Repository kerbs (`copp-kerbs-2026-12-16.system-lists.json`)

This file holds the 368 CoPP kerbs that differ from the repository's 14 Dec and 15 Dec files, one
per line. Publish it on top of those files (14 Dec, then 15 Dec, then this one); the result equals
the council release v6. Kerbs only: no permits, plates or records.

- **9 corrections** from the table above.
- **358 kerbs linked to their area's permit list** (RPA 1, 10 and 15; release v5 of 16 Dec). The
  links are list IDs only.
- **Vautier St, Elwood** (v5): the permit zone and the 2P kerb are held as the north and south ends
  of the west kerb, so no segment is held twice.

## Geometry (`geometry/`)

Both files follow the geometry import contract (`docs/LIVE-LOCATION.md` §6).

- **`copp-patrol-zone-4.zones.geojson`**
  - Patrol Zone 4 (RPA 8), bounded by St Kilda Rd, Roy St, Queens Rd and Union St, as described.
  - The walked trace crossed itself 22 times where it doubled back along Roy St. Those loops were
    removed and the ring simplified to within 1.5 m: 36 points, 14.9 ha, 2.0 km.
  - It is up to 18.6 m from the raw trace, where the loops were cut.
  - It follows the kerb line, not the road centre: replace it with the council's polygon when that
    is available.
- **`copp-field-capture-2026-12-16.segment-lines.geojson`**
  - 8 kerb lines, keyed to the held kerbs' `segment_id` and side: Lorne St, Beatrice St, Arthur St,
    St Kilda Rd (Park–Dorcas and Argyle–Farmer), Farmer St (centre line), Rosamond St and Odessa St.
  - They cover the signed extents walked, not whole segments.
- **Not converted:**
  - the 10 m "229363-N-ARTHUR" line (the disabled bays; same segment and side as the Arthur St line);
  - the 16-point bay walk on St Kilda Rd (the app holds no bays);
  - Tracks 8–9 and 13–24. These have no names or notes, and Tracks 19–24 run 4 km out towards
    Albert Park.

**Report.** `geometry/report/report.md` comes from `npm run geo:import` with
`geometry/copp-kerb-catalogue.csv`, every CoPP kerb in v6. Both files are valid.

- The 6 `zone-mismatch` conflicts are lines in Patrol Zones 1, 2 and 5. They are outside every zone
  only because Zone 4 is the only zone with a boundary so far.
- Lorne St and Beatrice St resolve inside Zone 4, as the kerbs say.

To regenerate it:

```bash
npm run geo:import -- --council copp --out out/geo-report \
  --catalogue datasets/copp-field-capture-2026-12-16/geometry/copp-kerb-catalogue.csv \
  datasets/copp-field-capture-2026-12-16/geometry/*.geojson
```

## To confirm on site

1. **Rosamond St runs east–west.** The capture and the held kerbs say east and west; say which kerb
   is north and which is south.
2. **St Kilda Rd, Park St – Dorcas St:**
   - where the Mon–Sat pole and the ¼P 15-minute zone apply (held as Mon–Fri until then);
   - which kerb "south" means on a north–south road.
3. **W Arthur St · Queens Lane – Queens Rd:** delete it in the console. Publishing does not remove a
   list.
4. **S Arthur St · Queens Lane – Queens Rd** is held as 1P Mon–Fri 8am–**10pm**. It came from the same
   field-test export as the St Kilda Rd error: check its end time.
5. **Arthur St disabled bays:** how many there are, and their extent.
6. **Patrol Zone 4:** the council's boundary, to replace the walked trace.
