# Standard R5-Series Parking Sign Codes (AS 1742.11 & Victoria)

> Reference supplied by the owner on 09/12/2026 for the kerb display standard (see
> [DESIGN-SYSTEM.md § Kerb sign colours](DESIGN-SYSTEM.md#kerb-sign-colours-as-2700)). Not checked
> line by line against the published AS 1742.11 / AS 1744 texts; confirm against them before
> relying on a code in an evidence package or court document.

## 1. R5-series parking signs

In CAD schedules and GIS asset inventories, standard 225 mm wide linear parking plates use the `R5` prefix. High-visibility or multi-panel plates may be 300 mm wide.

### Permissive time-limited parking

Green legend on white.

| Code | Legend or application |
| --- | --- |
| `R5-1` to `R5-8` | Standard hourly limits. Examples include `R5-1` (1P), `R5-2` (2P), `R5-3` (3P), `R5-4` (4P), and `R5-8` (8P). |
| `R5-10` | Unrestricted parking (P) |
| `R5-12` | P2 min |
| `R5-13` | P5 min |
| `R5-14` | P10 min |
| `R5-15` | 1/4P |
| `R5-16` | 1/2P |
| `R5-17` | 1 1/2P |

**Victorian and City of Melbourne (CoM) modifiers.** Plates may include **METER** or **TICKET**, historically coded with `V` or `P` suffixes in VicRoads and CoM catalogues (e.g. `R5-1P` or `R5-2-1`). Supplementary text includes **PERMIT ZONE** and **HOLDERS EXCEPTED**.

### Special-purpose and commercial zones

Red header or legend on white, with blue for accessible (DDA) parking.

| Code | Zone |
| --- | --- |
| `R5-20` | Bus Zone |
| `R5-21` | Taxi Zone |
| `R5-22` | Permit Zone |
| `R5-23` | Loading Zone |
| `R5-24` | Truck Zone |
| `R5-25` | Works Zone |
| `R5-26` | Mail Zone |
| `R5-31` | Accessible / Disability Parking Only. White International Symbol of Access on an AS 2700 B21 Ultramarine panel. |

### Prohibitions and clearways

Red legend or symbol on white.

| Code | Restriction or application |
| --- | --- |
| `R5-35` / `R5-400` | No Stopping (red circle and slash over **S**) |
| `R5-36` | No Stopping at Specified Times |
| `R5-39` | Tow-Away Zone supplementary plate |
| `R5-40` | No Parking (red circle and slash over **P**) |
| `R5-41` | No Parking at Specified Times |
| `R5-45` / `R5-46` | Clearway (At Any Time / Specified Times) |
| `R5-50` / `R5-51` | Clearway Start / End |

### Area parking controls

| Code | Control |
| --- | --- |
| `R5-60` to `R5-64` | Area Parking (Major Entry, Minor Entry, Internal, End, Control Ahead) |
| `R5-65` | Park in Bays Only |

## 2. Typography and font specifications (AS 1744)

Regulatory parking plates use the Highway Gothic / AS 1744 Series sans-serif family described in AS 1744 (*Standard alphabets for road signs*). Legends use uppercase letters, with fractional numerals stacked vertically.

| Application | Font and layout |
| --- | --- |
| Primary legends (e.g. **P**, **1P**, **2P**, **NO STOPPING**) | AS 1744 Series D or Series E (Modified) for maximum stroke width and vertical legibility. |
| Days, times and supplementary conditions (e.g. **8.30 AM – 6.30 PM**, **MON – FRI**, **PERMIT HOLDERS EXCEPTED**) | AS 1744 Series C for narrower text or Series B for dense multi-line time restrictions on 225 mm plates. These series help maintain minimum character height and inter-line spacing within the plate width. |
| AutoCAD / Civil 3D concept drawings | When licensed AS 1744 `.shx` or `.ttf` fonts are unavailable, CoM engineering drawings typically use Arial Narrow or Swiss 721 Cn BT for sign schedule callouts. Sign manufacturers use exact AS 1744 vector lettering. |

## 3. City of Melbourne CAD and GIS requirements

These specifications apply to civil and traffic designs or as-built drawings submitted to the City of Melbourne Infrastructure and Assets branch under the City of Melbourne Engineering Standards.

### Coordinate system and units

| Item | Requirement |
| --- | --- |
| Coordinate reference system | GDA2020 / MGA Zone 55 (`EPSG:7855`) |
| Model space | Metres at 1:1 |
| Detail sheet dimensions | Millimetres |

### CAD layer naming

The CoM Engineering Services Branch (ESB) uses the `DISCIPLINE-CATEGORY-SUBTYPE-STATUS` naming convention to distinguish existing, proposed and demolished or removed assets.

| Layer | Application |
| --- | --- |
| `TRF-SIGN-EXST` / `TRF-SIGN-PROP` / `TRF-SIGN-REMV` | Sign poles, brackets and linear sign face callouts |
| `TRF-MARK-BAY-EXST` / `TRF-MARK-BAY-PROP` | White parking bay line marking, 80–100 mm wide per AS 1742.11 |
| `TRF-MARK-REST-PROP` | Yellow continuous edge lines for No Stopping / Clearway restrictions |
| `TRF-TEXT-SIGN` | Sign schedule tags, plate codes and arrow orientation callouts |

### GIS asset schema

In CoM spatial datasets published on DataVic and CoM Open Data, parking infrastructure is split into two relational tables.

| Table | Geometry and attributes |
| --- | --- |
| Sign posts / poles | Point geometry (latitude, longitude) for the physical post or socket, identified by `parent_sign_id`. |
| Sign plates / panels | Tabular or point records linked through `parent_sign_id`. Fields include `model_no` (e.g. `R5-2`), `panel_text` (exact restriction string), `arrow_direction` (`L`, `R`, `LR`), and `bay_id` (link to the adjacent kerbside parking bay polygon). |

## 4. Summary

| Attribute | Standard or value | Application in CoM layouts |
| --- | --- | --- |
| Primary sign codes | `R5-1` to `R5-80` (AS 1742.11) | CAD sign schedules and GIS `model_no` fields |
| Sign plate fonts | AS 1744 Series B, C, D and E | Series D/E for main P and zone headers. Series B/C for times and days. |
| Spatial projection | GDA2020 / MGA Zone 55 | Required for all CoM CAD as-builts and GIS layers. |
| Bay and restriction lines | White (80–100 mm) / yellow | White for permissive bays. Yellow kerb line for No Stopping. |
