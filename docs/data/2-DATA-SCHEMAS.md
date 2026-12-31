# 2. Data schemas

How each data type must be shaped, structured and formatted. What each is for is in
[1. Data overview](1-DATA-OVERVIEW.md); the rules are in [3. Data requirements](3-DATA-REQUIREMENTS.md).

**Contents:** [Choosing a file](#choosing-a-file) · [Common formats](#common-formats) · [Kerbs CSV](#kerbs-csv) ·
[Bays CSV](#numbered-bays-csv) · [Permits CSV](#permits-csv) · [Permits JSON](#permits-json) ·
[Disability and PX2 CSV](#disability-and-px2-permits-csv) · [Hot list CSV](#hot-list-csv) ·
[Publish file JSON](#publish-file-json) · [Removal file JSON](#removal-file-json) · [Map shapes](#map-shapes-geojson) ·
[Releases and records](#releases-and-records)

Every value in the examples is made up. The examples marked *tested* are run through PlateWatch's own code by
`tests/dataGovernance.test.ts`.

## Choosing a file

| To do this | Use | Where it is loaded |
|---|---|---|
| Prepare or correct kerbs in a spreadsheet | Kerbs CSV | Handset import |
| Prepare permits in a spreadsheet | Permits CSV | Handset import |
| Receive permits from a council system | Permits JSON | Handset import |
| Add disability or PX2 permits | Disability and PX2 CSV | Handset import |
| **Send lists to every handset** | **Publish file JSON** | **Console → Lists → publish file** |
| Take old lists off every handset | Removal file JSON | Console → Lists → Select from removal file |
| Exchange a full kerb package | Kerbside release JSON | Handset import |
| Load zone outlines or street lines | GeoJSON | `npm run geo:import` (makes a report for review) |

**The console does not read CSV.** A CSV has to be turned into a publish file first.

## Common formats

| Value | Must be | Right | Wrong |
|---|---|---|---|
| File text | UTF-8; CSV with commas, and quotes around a value that contains a comma | `"Male, 40s"` | Semicolon-separated files |
| Column names | Exactly as in the template, lower case with `_` | `permit_area` | `permitarea` (the file is refused) |
| Plate | Capital letters and digits, 1 to 10, no spaces | `ZZZ999` | `ZZZ-999 (VIC)` |
| Date | `YYYY-MM-DD`, a real calendar date | `2027-06-30` | `30/6/27`, `2027-02-31` |
| Time | 24-hour `HH:MM` | `08:00`, `18:00` | `8am`, `6` |
| Days (CSV) | Three-letter names | `Mon-Fri`, `Mon,Wed`, `Every day` | `M-F` |
| Days (JSON) | Numbers, Sunday is 0 | `[1,2,3,4,5]` | `["Mon"]`, `7` |
| Date and time (JSON lists) | Milliseconds since 1970, UTC | `1798416000000` | `"28/12/2026"` |
| Position | WGS84 decimal degrees, latitude negative in Australia | `-37.8512`, `144.9563` | Swapped, or map-grid metres |
| Several values in one cell | Separated by `;` | `23;24;23B;24B` | `23/24` in a kerb's `permit_area` |
| Council code | Lower case | `copp`, `com`, `cos`, `mbcc` | `Port Phillip` |
| Permit area | One or two digits and an optional letter | `9`, `24`, `23B` | `RPA 24`, `009` |
| Side | `north`, `south`, `east`, `west`, `centre`, `odd`, `even`, `both` | `north` | Left blank (read as `both`) |
| Yes/no, unknown | Leave the cell blank | | `N/A`, `TBC`, `0` |
| State | `VIC` `NSW` `QLD` `SA` `WA` `TAS` `ACT` `NT` | `VIC` | `Victoria` |

**Column names are checked.** A name that is nearly right, such as `permitarea` or `dyas`, stops the whole file and
PlateWatch says which name it expected. Any other name it does not know is listed under *Columns not used*, and the rest
of the file is imported. A column that is simply missing is not reported.

Keep IDs, plates and area numbers as **text** in a spreadsheet. A spreadsheet can turn `33883296000100012` into
`3.3883E+16` and `1E5` into a number, without telling you.

**Vehicle type:** `sedan` `hatchback` `suv` `wagon` `coupe` `convertible` `ute` `van` `people_mover` `light_truck`
`truck` `bus` `motorcycle` `scooter` `other`.
**Registration type:** `private` `commercial` `company` `lease` `diplomatic` `other`.

### Identifiers

| Identifier | Shape | Example |
|---|---|---|
| Segment ID (one block) | `<council>-<road segment asset ID>` | `copp-99001` |
| …while there is no asset ID | `<council>-<street>-from-<a>-to-<b>` | `copp-example-street-from-first-street-to-second-street` |
| Extent ID (one kerb) | `<segment ID>:<side>:<part>`; part is `all` for a whole side | `copp-99001:north:all` |
| List ID | Any text up to 128 characters, unique, **never reused or changed** | `copp-kerb-99001-north-all` |
| Permit number (Port Phillip) | `<prefix>/<number>/<year>` | `PKRP/00001/2027` |
| Permit number (CivicMAPS) | `<types>-<year>-<4 digits>`, optional `/<amendment>` | `RPA-2027-0001`, `RPA/COMB/FS-2027-0002/1` |

### Permit list names

`COPP-RPA-<area>` with no leading zero: `COPP-RPA-9`, `COPP-RPA-24`, `COPP-RPA-23B`. PlateWatch treats `COPP-RPA-09`,
`copp rpa 9` and `COPP-RPA-9` as the same name when publishing.

## Kerbs CSV

File: `platewatch-timed-segments-template.csv`. **One row per sign.** Rows with the same `segment_id`, `side` and
`part_id` make one kerb.

| Column | Needed | Format and meaning |
|---|---|---|
| `segment_id` | Yes¹ | Segment ID. Without it a permit zone is refused, and matching falls back to street names |
| `part_id` | When a side has parts | `all`, or a short name such as `bay-58-bay-72` |
| `road_segment_id` | When known | The council's asset number only: `99001` |
| `patrol_zone`, `patrol_zone_name` | Yes¹ | `13`; `Patrol Zone 13` |
| `road` | **Yes** | Full name: `Example Street` |
| `locality` | Yes¹ | Suburb |
| `between_from`, `between_to` | **Yes** | Cross streets. From is the **east** or **south** end |
| `side` | Yes¹ | True compass side. One row group per side |
| `part_from`, `part_to` | When a side has parts | A bay, address or cross street |
| `permit_area` | When signed | Own area first, then others accepted: `24;23;23B;24B` |
| `parking_area` | Paid parking only | **Payment** number, never the permit area |
| `easypark_areas` | Paid parking only | `7514;7515` |
| `paystay_zones` | Paid parking only | `338899001001:TST1` (zone, then its meter) |
| `meter_ids` | Paid parking only | Meters serving the whole kerb |
| `restrictions_status` | Yes¹ | `supplied`, `pending_field_capture` or `no_parking_spaces` |
| `control` | Yes¹ with a sign | See below |
| `sign_code` | With a sign | As on the sign: `2P`, `1/2P`, `P15`, `LZ 30` |
| `limit_minutes` | When the sign code does not give it | Whole number, 1 to 1440 |
| `days`, `start`, `end` | With a sign | Blank means every day, all times. An end before the start runs overnight |
| `exceptions` | | `Permit Area 24 excepted` |
| `grace_minutes` | | 0 to 120 |
| `list_name` | | Leave blank to use the standard name |
| `notes` | | Source, date and anything to confirm |

¹ The importer does not insist on it. PlateWatch's requirements do.

**Control values:** `time_limit` `metered` `ticket` `loading_zone` `permit_zone` `no_stopping` `no_parking` `clearway`
`bus_zone` `taxi_zone` `accessible` `works_zone` `other`.

*Tested:* a timed side with a permit zone after hours, a permit zone, and a kerb still to be surveyed.

```csv kerbs
segment_id,part_id,road_segment_id,patrol_zone,patrol_zone_name,road,locality,between_from,between_to,side,permit_area,restrictions_status,control,sign_code,limit_minutes,days,start,end,exceptions,notes
copp-99001,all,99001,13,Patrol Zone 13,Example Street,Albert Park,First Street,Second Street,north,24;23;23B;24B,supplied,time_limit,2P,120,Mon-Fri,08:00,18:00,Permit Area 24 excepted,Sign photo 28 Dec 2026
copp-99001,all,99001,13,Patrol Zone 13,Example Street,Albert Park,First Street,Second Street,north,24;23;23B;24B,supplied,permit_zone,,,Mon-Fri,18:00,08:00,,
copp-99001,all,99001,13,Patrol Zone 13,Example Street,Albert Park,First Street,Second Street,south,24,supplied,permit_zone,,,Every day,,,,Sign photo 28 Dec 2026
copp-99002,all,99002,13,Patrol Zone 13,Example Street,Albert Park,Second Street,Third Street,north,24,pending_field_capture,,,,,,,,Signs still to be recorded
```

What becomes of a kerb depends on its signs:

| The rows give | PlateWatch makes |
|---|---|
| Any time limit | A timed kerb; other signs are kept beside it |
| Only `permit_zone` | A permit zone list (needs `segment_id` and one valid `permit_area`) |
| Only paid parking with no limit | A timed kerb, for payment checks |
| Only signs such as No Stopping | **Nothing.** The kerb is left out and listed under *Left out* |
| `pending_field_capture`, or no sign at all | A kerb awaiting signs |
| `no_parking_spaces` | Nothing |

### What an import does to a kerb already held

It is found by extent ID, then by street, cross streets, side and part.

| Field | Effect |
|---|---|
| Signs | **Replaced** by the file's; left alone when the row is `pending_field_capture` |
| `permit_area` | Replaced when given. One value **removes** the other accepted areas |
| Payment columns | Column **absent**: kept. Column present but **blank**: numbers tied to a sign are cleared, and all of that column's numbers are cleared when the row gives any other payment number |
| Notes, zone, suburb | Replaced when given, kept when blank |
| Street, From, To, side, list name, linked permit lists | **Never changed.** A wrong side or direction cannot be fixed by importing over it |

## Numbered bays CSV

File: `platewatch-bays-template.csv`. One row per bay. A bay never creates a kerb: the kerb must exist or be in the
same import. `road`, `between_from`, `between_to` and `bay` are required, and `segment_id`, `part_id` and `side` must match the
kerb. `lat` and `lng` go together. `sign_number` is given only when the kerb plate is not parking area + bay.

```csv bays
segment_id,part_id,road,between_from,between_to,side,part_from,part_to,bay,lat,lng,sign_number
copp-99001,all,Example Street,First Street,Second Street,north,,,1,-37.8451,144.9512,
copp-99001,all,Example Street,First Street,Second Street,north,,,2,-37.8452,144.9511,
```

## Permits CSV

File: `platewatch-allow-list-template.csv`. **One row per permit, one permit per plate in a list.**

| Column | Needed | Format and meaning |
|---|---|---|
| `list_name` | **Yes** | `COPP-RPA-24` |
| `plate` | **Yes** | `ZZZ999` |
| `permit_no` | Yes¹ | `PKRP/00001/2027`. Sets the permit's type, so a mistyped number loses its rights |
| `council` | Yes¹ | `copp`. Without it a permit never applies by itself in a permit zone |
| `valid_from` | When known | Date |
| `valid_to` | Yes¹ | Date. **Blank is not accepted in permit zones** |
| `parking_area` | Yes¹ for area permits | The **residential** area: `24`. Border permit: `23B`; two areas: `23/24` |
| `street_number`, `street` | When known | Registered address. Required for street permits (`RSP`, `RP`) |
| `address_lat`, `address_lng` | | Both or neither |
| `registration_state` | | Blank is read as `VIC` |
| `registration_type`, `type`, `make`, `colour` | When known | From the fixed lists above |
| `label` | When the date is assumed | Say so here |
| `streets` | | Extra streets a street permit covers: plain names with `;` between them, `Example Street;Sample Road`. No brackets or quotes |

¹ The importer does not insist on it. PlateWatch's requirements do.

```csv permits
list_name,plate,permit_no,council,linking_id,valid_from,valid_to,parking_area,street_number,street,address_lat,address_lng,registration_state,registration_type,type,make,colour,label
COPP-RPA-24,ZZZ999,PKRP/00001/2027,copp,,2027-01-01,2027-12-31,24,1,Example Street,,,VIC,private,suv,Mazda,White,Resident
COPP-RPA-24,ZZZ998,PKRC/00002/2027,copp,,,2027-12-28,24,3,Example Street,,,VIC,private,sedan,Toyota,Silver,End date assumed: 1 year from capture on 2026-12-28
```

**Importing over an existing list:** a plate already on the list has its **whole entry replaced**. A blank cell wipes what
was there, dates included. A plate that is not in the file stays.

## Permits JSON

Schema: [`civicmaps-parking-permit.v1.schema.json`](../../schemas/civicmaps-parking-permit.v1.schema.json). One permit, an
array, or `{ "permits": [ … ] }`. This is the **strictest** permit format: both dates, address and vehicle details are all
required, and any unknown field is refused. Permits are grouped into a list named `Permits · <council>`.

```json permits
{
  "permits": [
    {
      "authority": { "councilCode": "copp" },
      "permitNumber": "PKRP/00001/2027",
      "validFrom": "2027-01-01",
      "validTo": "2027-12-31",
      "parkingAreaCode": "24",
      "address": { "streetNumber": "1", "street": "Example Street" },
      "vehicle": {
        "registrationNumber": "ZZZ999",
        "registrationState": "VIC",
        "registrationType": "private",
        "vehicleType": "suv",
        "make": "Mazda",
        "colour": "White"
      }
    }
  ]
}
```

## Disability and PX2 permits CSV

File: `platewatch-disability-px2-permits-template.csv`. One row per plate. Only `plate` is required (2 to 10 characters).

| Column | Format |
|---|---|
| `kind` | `disability` (blank means this) or `px2` |
| `state` | Issuing state |
| `permit_number` | Up to 40 characters |
| `expires` | Real date, today or later. Blank means no expiry |
| `observed_at` | When it was seen, with a time zone: `2026-12-28T09:30:00+11:00` |

```csv disability
plate,kind,state,permit_number,expires
ZZZ997,disability,NSW,TEST-0001,2099-06-30
ZZZ996,px2,QLD,TEST-0002,
```

## Hot list CSV

File: `platewatch-hot-list-template.csv`. `list_name` and `plate` are required.

| Column | Format |
|---|---|
| `risk_level` | `caution` (blank means this), `high` or `extreme`. **The column itself must be present**, or the file is not read as a hot list |
| `risks` | Any of `Aggressive;Previous assault;Spitting;Verbal abuse;Threats / intimidation;Weapon sighted;Flees / evades;Other` |
| `alert_message` | One short instruction with its reason, up to 160 characters. Shown first to the officer |
| `owner_description` | Up to 300 characters. Personal information |
| `notes`, vehicle columns | As for permits |

```csv hot
list_name,plate,risk_level,risks,registration_state,registration_type,type,make,colour,notes,alert_message,owner_description
Officer safety,ZZZ995,high,Aggressive;Verbal abuse,VIC,private,ute,Ford,Blue,Made-up example,Do not approach alone: prior verbal abuse,
```

## Publish file JSON

What the console publishes to every handset. The wrapper is a PlateWatch backup without scans:

- `schema` is `platewatch.backup`; `version` is `2`; `lists` holds the lists.
- Every list has `id`, `type`, `name`, `notes`, `createdAt` and `updatedAt`.
- `type` is `timed`, `permit_zone`, `allow` or `hot`.

**The console checks only `id`, `type`, `name` and `updatedAt`, the council and repeated list names.** It publishes everything
else as written. A mistake inside a list goes straight to every handset.

| Type | Also needs |
|---|---|
| `timed` | `segment`, `restrictions` (may be empty), `allowListIds` (may be empty), `externalId`, `displayId`, `roadSegmentId`, `patrolZone`, `patrolZoneName`, `rpa`, `areaState`; when signed: `acceptedAreas`, `payment`, `untimedControls` |
| `permit_zone` | `segment`, `councilCode`, `rpa`, `externalId`, `displayId`; when signed: `acceptedAreas`, `schedule` (left out means all times) |
| `allow` | `entries`: each `id`, `plate`, `key`, `label`, `permitNo`, `validFrom`, `validTo`, `addedAt`, `council`, `rpa`, `permitTypes`; when known: `address` and the vehicle fields |
| `hot` | `entries`: each `id`, `plate`, `key`, `risks`, `riskLevel`, `registrationType`, `make`, `bodyType`, `colour`, `notes`, `addedAt` |

Points that are easy to get wrong:

- `key` is the plate in capitals with nothing but letters and digits.
- `allowListIds` holds the **IDs** of permit lists, not their names.
- `segment.points` runs From then To, as `{ "lat": …, "lng": … }`.
- A blank permit date is `""`. Text fields are never `null`.
- `paidBy` may name only numbers that are also in the kerb's `payment`.
- A PayStay zone needs a meter.

```json publish
{
  "schema": "platewatch.backup",
  "version": 2,
  "exportedAt": "2026-12-28T00:00:00.000Z",
  "appVersion": "1.13.0",
  "includesScans": false,
  "lists": [
    {
      "id": "copp-kerb-99001-north-all",
      "type": "timed",
      "name": "N Example St, First St to Second St",
      "notes": "Sign photo 28 Dec 2026",
      "createdAt": 1798416000000,
      "updatedAt": 1798416000000,
      "source": { "origin": "system", "importedFrom": "example.csv", "importedAt": 1798416000000 },
      "externalId": "copp-99001:north:all",
      "displayId": "copp-99001",
      "roadSegmentId": "99001",
      "areaState": "VIC",
      "patrolZone": "13",
      "patrolZoneName": "Patrol Zone 13",
      "rpa": "24",
      "acceptedAreas": ["23", "23B", "24B"],
      "segment": {
        "street": "Example Street",
        "fromStreet": "First Street",
        "toStreet": "Second Street",
        "side": "north",
        "suburb": "Albert Park",
        "points": [{ "lat": -37.8450, "lng": 144.9520 }, { "lat": -37.8455, "lng": 144.9500 }]
      },
      "restrictions": [
        {
          "id": "copp-99001-north-r1",
          "code": "2P",
          "spaceType": "timed",
          "limitMinutes": 120,
          "graceMinutes": 0,
          "days": [1, 2, 3, 4, 5],
          "allDay": false,
          "startTime": "08:00",
          "endTime": "18:00",
          "description": "Permit Area 24 excepted"
        }
      ],
      "untimedControls": [
        {
          "control": "permit_zone",
          "label": "Permit zone",
          "days": [1, 2, 3, 4, 5],
          "allDay": false,
          "startTime": "18:00",
          "endTime": "08:00",
          "description": ""
        }
      ],
      "allowListIds": ["copp-permits-rpa-24"],
      "payment": { "easyPark": [], "payStay": [] }
    },
    {
      "id": "copp-kerb-99001-south-all",
      "type": "permit_zone",
      "name": "S Example St, First St to Second St",
      "notes": "",
      "createdAt": 1798416000000,
      "updatedAt": 1798416000000,
      "externalId": "copp-99001:south:all",
      "displayId": "copp-99001",
      "councilCode": "copp",
      "rpa": "24",
      "patrolZone": "13",
      "patrolZoneName": "Patrol Zone 13",
      "segment": {
        "street": "Example Street",
        "fromStreet": "First Street",
        "toStreet": "Second Street",
        "side": "south",
        "suburb": "Albert Park"
      }
    },
    {
      "id": "copp-permits-rpa-24",
      "type": "allow",
      "name": "COPP-RPA-24",
      "notes": "",
      "createdAt": 1798416000000,
      "updatedAt": 1798416000000,
      "entries": [
        {
          "id": "example-permit-1",
          "plate": "ZZZ999",
          "key": "ZZZ999",
          "label": "Resident",
          "permitNo": "PKRP/00001/2027",
          "permitTypes": ["RPA"],
          "validFrom": "2027-01-01",
          "validTo": "2027-12-31",
          "addedAt": 1798416000000,
          "council": { "code": "copp" },
          "rpa": "24",
          "address": { "streetNumber": "1", "street": "Example Street" },
          "registrationState": "VIC",
          "registrationType": "private",
          "bodyType": "suv",
          "make": "Mazda",
          "colour": "White"
        }
      ]
    }
  ]
}
```

### What publishing does to a list already live

| Case | Effect |
|---|---|
| Same `id` | The **whole live list is replaced**, including anything changed since the file was made |
| New `id`, permit or hot list, matching name | Refused until you agree to merge. Merging keeps one entry per plate; the file's entry wins and its blanks are filled from the live entry |
| New `id`, kerb already held | **Not detected. A second copy of the kerb is made** |
| A list not in the file | Left as it is |

## Removal file JSON

Only ticks the named lists in the console. A person still reviews them and presses **Delete selected**. `id` is what counts;
`name` and `why` are for the reader.

```json removal
{
  "schema": "platewatch.list_removal.v1",
  "council": "copp",
  "lists": [{ "id": "copp-kerb-99003-both-all", "name": "Example St, Third St to Fourth St", "why": "Split into north and south" }]
}
```

## Map shapes GeoJSON

A `FeatureCollection` with a `civicmaps` member. Positions are **[longitude, latitude]**, the reverse of everywhere else.
At most 10,000 features. Attributes other than those listed are refused.

| `dataset` | Shape | Attributes (required in bold) |
|---|---|---|
| `zones` | Polygon or MultiPolygon, closed, not crossing itself | **`zoneId`** (`copp-rpa-24`, `copp-patrol-13`), **`scheme`** (`rpa` or `patrol`), **`code`**, `displayName` |
| `segment-lines` | LineString or MultiLineString | **`segmentId`**, `street`, `fromStreet`, `toStreet`, `side`, `roadSegmentId` |

`source.kind` is `council-open-data`, `owner-polygons` or `council-gis`.

```json geometry
{
  "type": "FeatureCollection",
  "civicmaps": {
    "contract": "civicmaps.geometry_import",
    "version": 1,
    "dataset": "zones",
    "council": "copp",
    "source": { "kind": "owner-polygons", "name": "Example shapes", "referenceDate": "2026-12-28" }
  },
  "features": [
    {
      "type": "Feature",
      "id": "copp-rpa-24",
      "properties": { "zoneId": "copp-rpa-24", "scheme": "rpa", "code": "24", "displayName": "Permit Area 24" },
      "geometry": {
        "type": "Polygon",
        "coordinates": [[[144.950, -37.846], [144.953, -37.846], [144.953, -37.844], [144.950, -37.844], [144.950, -37.846]]]
      }
    }
  ]
}
```

## Releases and records

**Kerbside release** (`civicmaps.kerbside_release`): 15 linked tables, checked in full before anything is imported. See
[KERBSIDE-RELEASE.md](../KERBSIDE-RELEASE.md) and its
[schema](../../schemas/civicmaps-kerbside-release.v1.schema.json).

**Field captures** (CSV, KML or KMZ from a mapping app): see
[IMPORT-TEMPLATES.md](../IMPORT-TEMPLATES.md#field-captures-csv-kml-kmz).

**Records** are written by PlateWatch only. Their shapes, for anyone reading an export:

| Record | Defined in | Main fields |
|---|---|---|
| Scan | `ScanRecord` | `id`, `listId`, `plate`, `key`, `outcome`, `meta` (time, zone, position, officer), `image`, `sha256`, `createdAt` |
| Timing | `Observation` | `id`, `listId`, `plate`, `startedAt`, `limitMinutes`, `allowanceEndsAt`, `windowEndsAt`, `status` |
| Vehicle tag | `PlateFlag` | `key`, `plate`, `kind` (`disability`, `px2`, `permit`, `emergency`, `visitor`), `createdAt`, `where`, `permit` |
| Infringement | `InfringementRecord`, `IssuedRecord` | `number` (20 digits), `offenceCode`, times, vehicle, photos, signature chain |
| Hot-list event | `HotListEvent` | `kind`, `plate`, `at`, `officerNumber`, `location`, `response` |
| Sign or missing-kerb report | `RestrictionReport` | `street`, cross streets, `listedSide`, `side`, `photo`, `reportedAt` |

The first five are in `src/lib/types.ts` and the last is in `src/lib/restrictionReport.ts`. Server tables are in
`server/migrations/`. The infringement hand-off is in [INFRINGEMENT-CONTRACT.md](../INFRINGEMENT-CONTRACT.md).
