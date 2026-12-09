# City of Port Phillip, Patrol Zones 5 and 6 (archive `Areas_5-6.zip`, 9 Dec 2026)

The archive held 13 phone screenshots taken 09/12/2026, 08:56–09:25. None of them is kept here.

| File | What |
|---|---|
| `copp-areas-5-6-timed-segments.csv` | 25 placeholders in the [timed-segments template](../../docs/IMPORT-TEMPLATES.md): 20 in Zone 5 and 5 in Zone 6. Load with **Home → Import (⇧)**. Each one imports as a list showing *Restrictions to enter*. |

These are public reference data: zone boundaries and street names from the council's public map.

## What the archive held

| Screenshots | Content | Use |
|---|---|---|
| `085559`, `085616` | A council customer request record: a live operational record with personal details. | **Excluded.** Not reference data; live operational data is out of scope for non-production testing. Not stored anywhere. |
| `092300`, `092314`, `092503` | Patrol Zone 5 boundary: Queens Road, Queens Lane, St Kilda Road; cross streets Arthur, Leopold, Louise, Hanna. | **Used** for the Zone 5 placeholders. |
| `092337`, `092348`, `092352` | Patrol Zone 6 boundary: Dorcas Street, Kings Way, St Kilda Road. Streets inside include Bank St, Little Bank St, Park St, Wells St, Millers Ln, Kings Pl, Cobden St, Palmerston Cres, Albert Rd, Bowen Cres, Bowen Ln. | **Used in part:** 5 blocks whose two ends are both visible. |
| `092442`–`092500` | The same areas with the parking-restriction layer on. Kerbs are coloured (brown, purple, red, dashed) but have no legend and no readable labels. | **Not usable yet.** Restrictions can't be read from colour alone. |

SHA-256 of the 11 map screenshots, in the order above:

```
6eb298419361ac838abdaabba052d93335d9cab38898ccf7c72ea10ae722daaf  092300
8282160ae6a2730ca56d62015b72ee75d809ca6eb625499a81350291168e1f49  092314
7a14c277cfd4f83808b5c8508ce2cdf811649e855193df238b9bf2e01134aef7  092503
e92ed6f15e077647337ad395121f965863901681fa6dca386a225a03e26278d2  092337
4f649918de65ec25afa7649209f5a7995adf3d975cb9a89e16178208b6575bab  092348
8474807faa0d1f991825057d51ab88a4a6f251a37df4d702ec12af231e05b5d0  092352
456666db6606e6dfc22e73d774d7e5429e2a2618cfadd19c8c1419912cdefd2d  092442
236a35793098c541d181b0b02756ca51afd818148432e7bdc9760f0c180cf747  092446
0c5a136c7f0a819a37ea0a5d55b9b03d484bba361b1a5779c051f7b7ce7011d3  092451
ce709c9d642de715b664f4f4207c025538f50931d0b99c334681cdfb9841d567  092455
668e411480832d96037cbe25a2bb7156951ae53c4320c1524ac9404f68b47d7d  092500
```

## To confirm

| Item | Finding |
|---|---|
| Zone 5 south end | Taken as Hanna Street. The screenshots don't show the boundary south of Albert Reserve (towards Roy Street, which is RPA 8 in the [field capture](../copp-field-capture-2026-12/README.md)). |
| Zone 5 north / Zone 6 south | The boundary crosses Queens Road and Queens Lane mid-block, south of Bowen Crescent. These blocks use *Patrol Zone 5 north boundary* or *Patrol Zone 6 south boundary* in place of a cross street. |
| Queens Road, St Kilda Road | Zone 5 has one side only: Queens Road east (the west side faces Albert Park) and St Kilda Road west (the east side is City of Melbourne). |
| Zone 6 streets not yet included | Little Bank St, Park St, Millers Ln, Kings Pl, Cobden St, Palmerston Cres, Albert Rd, Bowen Cres, Bowen Ln, Kings Way, St Kilda Rd: their block ends aren't clear at this zoom. |
| Restrictions | Need the restriction layer's legend, or zoomed-in screenshots where labels show (as in the [Zone 13 data](../copp-road-segments-2026-12/README.md): *Map label: 1P*). Then the placeholders can be changed to `supplied` rows. |
| Road segment asset IDs, permit areas, PayStay zones | Not shown. `segment_id` uses the `copp-z<zone>-<road>-from-…-to-…` name until the asset ID is known. |
