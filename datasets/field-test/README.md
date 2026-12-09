# PlateWatch field-test pack

Mock data to exercise every PlateWatch feature. **Not real data:** the signs are representative,
every restriction applies **at all times** (so you can test at any hour), and the plates are
fictitious. To test with the camera, print a synthetic plate from this pack or type it on the confirm screen. Checked on every build by `tests/fieldTestPack.test.ts`.

Every mock row is its own **Field test** part of the kerb (`part_from` = `Field test`), so importing this pack and real council data in either order never merges mock signs into a real list, or real data into an FT list. The test checks this against every real dataset in `datasets/`.

## Files and how to load them

| # | File | Load with | Gives you |
|---|---|---|---|
| 1 | `01-timed-segments.csv` | Home → Import (⇧) | 9 timed lists (8 on real Patrol Area 10 segments in South Melbourne, plus a foreshore space), names start `FT` |
| 2 | `02-permits.csv` | Home → Import (⇧) | 5 permit (allow) lists, 10 permits: RPA, RSP, RP, FS, COMB, another council |
| 3 | `03-hot-list.csv` | Home → Import (⇧) | Hot list `FT Officer safety`, 3 entries |
| 4 | `04-tagged-vehicles.backup.json` | Settings → Import backup → **Merge** | 2 tagged vehicles (disability, emergency) |
| 5 | `05-permits.json` (optional) | Home → Import (⇧) | 2 permits in the CivicMAPS permit JSON schema, list `Permits · copp` |
| 6 | `06-albert-park-segments.csv` | Home → Import (⇧) | 8 timed lists and 1 permit zone on real Albert Park (zone 13, RPA 25) kerbs, names start `FT AP` |
| 7 | `07-albert-park-permits.csv` | Home → Import (⇧) | 3 permit lists: RPA 25 (valid, expired, not yet valid, look-alike), RPA 13, RSP |
| 8 | `08-albert-park-hot-list.csv` | Home → Import (⇧) | Hot list `FT AP Officer safety`, 3 entries |
| — | `../dev-seed/platewatch-dev-seed.backup.json` | Settings → Import backup → **Merge**, or console Lists → Publish | Everything above, plus the CoPP road segments, with permit lists already linked. See `../dev-seed/README.md` |
| — | `../copp-patrol-area-10.release.json` | Home → Import (optional, first) | All 55 Area 10 segments as "Restrictions to enter" placeholders. The FT lists are added beside them and never fill or change them |

Before testing hot lists: **Settings → Officer → Officer number** (any number, e.g. `4471`).
Tagged vehicles cannot be imported as CSV (a tag is created by a dismissal); file 4 is a backup
holding only the tags, so **Merge** keeps everything else on the device.

## Timed lists (file 1)

| List | Sign | Tests |
|---|---|---|
| FT Gladstone St N 2P (RPA 7) | 2P, Permit Zone 7 excepted | Timed, not paid → 701 after 2 h; RPA 7 permit applies here; disability 2 × |
| FT Gladstone St S 2P Ticket | 2P Ticket, PayStay 338800001001, meter FTM1 | Payment check on first sighting; 701 / 702 |
| FT Buckhurst St N 1P Meter | 1P Meter, EasyPark 7001 | Payment check (EasyPark); 701 after 1 h |
| FT Buckhurst St S P5 Ticket (quick test) | P5 Ticket, PayStay 338800002001 | **Quick** paid tests: 701 after 5 min; 702 5 min after paid to |
| FT Munro St P10 (quick test) | P10 | **Quick** overstay / Dismiss offence alert tests |
| FT Woodgate St LZ 30 (statutory) | LZ 30 | Red sign: no permit pop-up, no tag; only "Emergency services vehicle" on dismissal |
| FT Normanby Rd N 2P DIS | 2P, disability permit holders only | Prescribed time: "Disability permit displayed" not offered |
| FT Normanby Rd S Police only (statutory) | P5, Police vehicles only | Red sign recognised from the description |
| FT Beaconsfield Pde P10 Foreshore (quick test) | P10 Ticket, Foreshore, PayStay 338800003001 | FS permit: no payment, time limit still applies (701 after 10 min) |

## Plates and what to expect

All permits are council `copp` unless noted. Every permit shows the same details; **valid** = solid
green border, **expired** = amber verification status.

| Plate | Where held | Scan on | Expect |
|---|---|---|---|
| `PWP101` | RPA 7 (`RPA-2026-0101`) | FT Gladstone St N | **Valid · Applies here** → Exempt here |
| `PWP505` | RPA 5A | FT Gladstone St N | **Valid · For another area, street or council** |
| `PWP606` | RSP, 40 Gladstone Street | FT Gladstone St N or S | **Valid · Applies here** (street of the address) |
| `PWP707` | RP, 21 Buckhurst Street (NSW plate) | FT Buckhurst St N | **Valid · Applies here** — check it is in front of no. 21; on Gladstone St: another street |
| `PWP808` | FS | FT Beaconsfield Pde | **Valid · No payment required here (foreshore)** → No payment, timing runs, 701 after 10 min |
| `PWP909` | RPA/COMB/FS, RPA 7 | FT Gladstone St N; FT Beaconsfield Pde | Applies here (RPA); on the foreshore: no payment (FS) |
| `PWP110` | council `com` RPA 7 (`919379201-com-rpa7`) | FT Gladstone St N | **Valid · For another area, street or council** (com 7 is not copp 7) |
| `PWP303` | RPA 7, expired 2025 | FT Gladstone St N | **EXPIRED** (amber), no Exempt button |
| `PWP404` | RPA 7, from 2027 | FT Gladstone St N | **EXPIRED · not yet valid**, no Exempt button |
| `PWP2F7` (read) | look-alike of permit `PWP2E7` (F·E) | link FT RPA 7 residents to the list first (Edit list → linked allow lists) | Similar permit plate sheet → "Permit plate confirmed — edit plate" or "Not a match" |
| `PWH801` | FT Officer safety (extreme) | any list | Hot list match → **SAFE & CLEAR** or **CODE 1** before Next scan; entry log |
| `PWHB01` (read) | look-alike of hot `PWH801` (B·8) | any timed list | Hot-list verify interrupt → Same vehicle / Not the hot-list vehicle |
| `PWD111` | tagged: disability | any timed list (not LZ / Police) | "Previous disability permit vehicle — check vehicle…" → Confirmed = timed at 2 × |
| `PWE222` | tagged: emergency | any timed list | "Known emergency services vehicle — check vehicle" → Confirmed = no timer |
| any new plate, e.g. `PWT100` | — | FT Munro St | First sighting; re-scan after 10 min → **Overstay**, 701, Dismiss offence alert |
| `PWT100` then `PWT1OO` (read) | timed on the same list (O·0) | same list, while timing | **Possible earlier sighting** → Same vehicle (linked) / Different vehicle |

### Payment check walk-through

1. With the provider off, scan synthetic plate `PWT200` on the paid segment. The payment lookup shows as offline, and **Next scan** stays available.
2. Choose **Enter manual payment check**, select the posted provider or meter, and record what you found. A missing payment on a first scan offers **702**.
3. Scan again after the signed allowance on the same segment and parking area. The time-first rule offers **701**. Another parking area starts a new timing and keeps the earlier scans in history.
4. With the test provider enabled, create a synthetic session in the console and scan the plate again. To exercise approval, enter a manual result that disagrees with the automatic result.

With a connected development backend, use synthetic officer accounts and complete the issue wizard to exercise offline issue, sync, void approval and reissue.

## Albert Park (files 6–8, zone 13 / RPA 25)

| List | Sign | Tests |
|---|---|---|
| FT AP Bridport St N 1P (RPA 25) | 1P, Permit Zone 25 excepted | Timed, not paid → 701 after 1 h; RPA 25 permits exempt (linked) |
| FT AP Bridport St S 2P Ticket | 2P Ticket, PayStay 338800004001, meter FTM4 | Payment check on first sighting; 701 / 702 |
| FT AP Dundas Pl N 1/2P Meter | 1/2P Meter, EasyPark 7002 | Payment check (EasyPark); 701 after 30 min |
| FT AP Dundas Pl S P5 Ticket (quick test) | P5 Ticket, PayStay 338800005001 | Quick paid tests: 701 after 5 min; 702 |
| FT AP Merton St P10 RPA 25 (quick test) | P10, Permit Zone 25 excepted | Quick overstay → position check → infringement; RPA 25 exempt (linked) |
| FT AP Kerferd Pl 1/4P (quick test) | 1/4P | 15-minute timing; segment alarm before expiry |
| FT AP Page St PZ 25 (permit zone) | PZ, Permit Area 25 | Permit zone: only RPA 25 permits |
| FT AP Victoria Ave E LZ 30 (statutory) | LZ 30 | Statutory: no permit / disability / tag; emergency reason only |
| FT AP Victoria Ave W 2P DIS | 2P, disability permit holders only | Prescribed time; disability reason not offered |

| Plate | Where held | Scan on | Expect |
|---|---|---|---|
| `PWR251` | RPA 25 | FT AP Bridport St N or Merton St | **Valid · Applies here** → Exempt here |
| `PWR252` | RPA 25, expired 2025 | FT AP Bridport St N | **EXPIRED** (amber), no Exempt button |
| `PWR255` | RPA 25, from 2027 | FT AP Bridport St N | **EXPIRED · not yet valid** |
| `PWR25B` (read) | look-alike of permit `PWR258` (B·8) | FT AP Merton St | Similar permit plate sheet |
| `PWR253` | RPA 13 | FT AP Bridport St N | **Valid · For another area, street or council** |
| `PWR254` | RSP, 30 Merton Street | FT AP Merton St | **Valid · Applies here** (street of the address) |
| `PWH251` | FT AP Officer safety (extreme) | any list | Hot list match → SAFE & CLEAR or CODE 1 |
| `PWH252` | FT AP Officer safety (high, NSW plate) | any list | Hot list match with an NSW state |
| `PWD251` / `PWE252` | tagged: disability / emergency (seed file only) | any timed list | Disability 2 × / no timer after the check |
| any new plate, e.g. `PWT250` | — | FT AP Merton St | Overstay after 10 min → Same position? → Issue infringement (logged step by step in diagnostics) |
