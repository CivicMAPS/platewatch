# Geometry import report: copp

Generated 2026-12-16T01:47:52.941Z. Contract `civicmaps.geometry_import` v1. Shapes may differ by up to 5 m before they count as a mismatch.

**Needs review:** 0 invalid or rejected item(s), 6 conflict(s). Nothing was picked automatically.

## Files

| File | Dataset | Source | Features | Valid | Left out |
|---|---|---|---|---|---|
| copp-patrol-zone-4.zones.geojson | zones | owner-polygons: Field capture street-segmont-parking-restrictions.kmz, placemark CoPP PATROL AREA 4 (walked trace, loops removed) | 1 | 1 | 0 |
| copp-field-capture-2026-12-16.segment-lines.geojson | segment-lines | owner-polygons: Field capture street-segmont-parking-restrictions.kmz: kerb lines walked along signed extents (not whole segments) | 8 | 8 | 0 |

## Conflicts for review

| Kind | Key | Detail | Sources |
|---|---|---|---|
| zone-mismatch | copp-229363\|south | Arthur Street (St Kilda Road to Queens Lane) is outside every patrol zone; the segment list gives copp-patrol-5 | copp-field-capture-2026-12-16.segment-lines.geojson (owner-copp-229363-south) |
| zone-mismatch | copp-229479\|south | St Kilda Road (Park Street to Dorcas Street) is outside every patrol zone; the segment list gives copp-patrol-5 | copp-field-capture-2026-12-16.segment-lines.geojson (owner-copp-229479-south) |
| zone-mismatch | copp-st-kilda-road-from-argyle-street-to-farmer-street\|east | St Kilda Road (Argyle Street to Farmer Street) is outside every patrol zone; the segment list gives copp-patrol-2 | copp-field-capture-2026-12-16.segment-lines.geojson (owner-copp-st-kilda-road-from-argyle-street-to-farmer-street-east) |
| zone-mismatch | copp-farmer-street-from-st-kilda-road-to-dead-end-at-jim-duggan-reserve\|centre | Farmer Street (St Kilda Road to Dead End at Jim Duggan Reserve) is outside every patrol zone; the segment list gives copp-patrol-2 | copp-field-capture-2026-12-16.segment-lines.geojson (owner-copp-farmer-street-from-st-kilda-road-to-dead-end-at-jim-duggan-reserve-centre) |
| zone-mismatch | copp-228955\|east | Rosamond Street (Chapel Street to Woodstock Street) is outside every patrol zone; the segment list gives copp-patrol-1 | copp-field-capture-2026-12-16.segment-lines.geojson (owner-copp-228955-east) |
| zone-mismatch | copp-odessa-street-from-alma-road-to-argyle-street\|both | Odessa Street (Alma Road to Argyle Street) is outside every patrol zone; the segment list gives copp-patrol-2 | copp-field-capture-2026-12-16.segment-lines.geojson (owner-copp-odessa-street-from-alma-road-to-argyle-street-both) |

## Notices

| Kind | Key | Detail | Sources |
|---|---|---|---|
| missing-geometry | copp-230090 | No source has a line for Danks Street (Kerferd Road to Philipson Street) | — |
| missing-geometry | copp-228956 | No source has a line for Rosamond Street (Woodstock Street to Dead End) | — |
| missing-geometry | copp-wellington-street-from-robertson-avenue-to-st-kilda-road | No source has a line for Wellington Street (Robertson Avenue to St Kilda Road) | — |
| missing-geometry | copp-228789 | No source has a line for Spray Street (Beach Avenue to Foam Street) | — |
| missing-geometry | copp-vautier-street-from-ormond-road-to-ormond-esplanade | No source has a line for Vautier Street (Ormond Road to Ormond Esplanade) | — |
| missing-geometry | copp-alfred-street-from-montague-street-to-west-end | No source has a line for Alfred Street (Montague Street to West end) | — |
| missing-geometry | copp-ann-street-from-buckhurst-street-to-south-end | No source has a line for Ann Street (Buckhurst Street to South end) | — |
| missing-geometry | copp-argyle-place-from-thistlethwaite-street-to-north-end | No source has a line for Argyle Place (Thistlethwaite Street to North end) | — |
| missing-geometry | copp-arthur-street-from-buckhurst-street-to-south-end | No source has a line for Arthur Street (Buckhurst Street to South end) | — |
| missing-geometry | copp-barkly-avenue-from-garton-street-to-south-end | No source has a line for Barkly Avenue (Garton Street to South end) | — |
| missing-geometry | copp-rpa25-barrett-lane-from-bridport-street-west-to-foote-lane | No source has a line for Barrett Lane (Bridport Street West to Foote Lane) | — |
| missing-geometry | copp-rpa25-barrett-lane-from-foote-lane-to-withers-street | No source has a line for Barrett Lane (Foote Lane to Withers Street) | — |
| missing-geometry | copp-rpa25-barrett-lane-from-withers-street-to-cowie-lane | No source has a line for Barrett Lane (Withers Street to Cowie Lane) | — |
| missing-geometry | copp-barring-buluk-circuit-from-ormond-esplanade-north-access-to-warrain-loop | No source has a line for Barring Buluk Circuit (Ormond Esplanade (north access) to Warrain Loop) | — |
| missing-geometry | copp-barring-buluk-circuit-from-warrain-loop-to-ormond-esplanade-south-access | No source has a line for Barring Buluk Circuit (Warrain Loop to Ormond Esplanade (south access)) | — |
| missing-geometry | copp-barring-buluk-circuit-car-park-elp3 | No source has a line for Barring Buluk Circuit Car Park (Barring Buluk Circuit to In front of Elwood Bathers) | — |
| missing-geometry | copp-barring-buluk-circuit-car-park-elp1 | No source has a line for Barring Buluk Circuit Car Park (Barring Buluk Circuit to Main Car Park (ELP1)) | — |
| missing-geometry | copp-barring-buluk-circuit-car-park-elp2 | No source has a line for Barring Buluk Circuit Car Park (Barring Buluk Circuit to Main Car Park (ELP2)) | — |
| missing-geometry | copp-barring-buluk-circuit-car-park-elp6 | No source has a line for Barring Buluk Circuit Car Park (Barring Buluk Circuit to South of Elwood Bathers) | — |
| missing-geometry | copp-baxter-place-from-dorcas-street-to-north-end | No source has a line for Baxter Place (Dorcas Street to North end) | — |
| missing-geometry | copp-rpa25-beaconsfield-lane-from-foote-street-to-withers-street | No source has a line for Beaconsfield Lane (Foote Street to Withers Street) | — |
| missing-geometry | copp-rpa25-beaconsfield-lane-from-withers-street-to-victoria-avenue | No source has a line for Beaconsfield Lane (Withers Street to Victoria Avenue) | — |
| missing-geometry | copp-rpa25-bleakhouse-lane-from-ashworth-street-to-beaconsfield-parade | No source has a line for Bleakhouse Lane (Ashworth Street to Beaconsfield Parade) | — |
| missing-geometry | copp-rpa25-bleakhouse-lane-from-danks-street-to-ashworth-street | No source has a line for Bleakhouse Lane (Danks Street to Ashworth Street) | — |
| missing-geometry | copp-boundary-street-from-buckhurst-to-thistlethwaite | No source has a line for Boundary Street (Buckhurst Street to Thistlethwaite Street) | — |
| missing-geometry | copp-boundary-street-from-gladstone-to-buckhurst | No source has a line for Boundary Street (Gladstone Street to Buckhurst Street) | — |
| missing-geometry | copp-boundary-street-from-patrol-zone-11-boundary-at-woodgate-street-park-to-gladstone-street | No source has a line for Boundary Street (Patrol Zone 11 boundary at Woodgate Street Park to Gladstone Street) | — |
| missing-geometry | copp-boundary-street-from-thistlethwaite-to-city | No source has a line for Boundary Street (Thistlethwaite Street to City Road) | — |
| missing-geometry | copp-rpa25-bridport-street-west-from-foote-street-to-richardson-street | No source has a line for Bridport Street West (Foote Street to Richardson Street) | — |
| missing-geometry | copp-buckhurst-lane-from-george-street-to-ferrars-street | No source has a line for Buckhurst Lane (George Street to Ferrars Street) | — |
| missing-geometry | copp-buckhurst-street-from-boundary-to-montague | No source has a line for Buckhurst Street (Boundary Street to Montague Street) | — |
| missing-geometry | copp-buckhurst-street-from-ferrars-street-to-meaden-street | No source has a line for Buckhurst Street (Ferrars Street to Meaden Street) | — |
| missing-geometry | copp-buckhurst-street-from-ingles-street-end-to-boundary-street | No source has a line for Buckhurst Street (Ingles Street end to Boundary Street) | — |
| missing-geometry | copp-buckhurst-street-from-kerr-street-to-ferrars-street | No source has a line for Buckhurst Street (Kerr Street to Ferrars Street) | — |
| missing-geometry | copp-buckhurst-street-from-montague-street-to-kerr-street | No source has a line for Buckhurst Street (Montague Street to Kerr Street) | — |
| missing-geometry | copp-rpa25-cameron-place-from-western-end-to-foote-street | No source has a line for Cameron Place (Western end to Foote Street) | — |
| missing-geometry | copp-carrington-place-from-thistlethwaite-street-to-south-end | No source has a line for Carrington Place (Thistlethwaite Street to South end) | — |
| missing-geometry | copp-cecil-street-from-city-road-to-whiteman-street | No source has a line for Cecil Street (City Road to Whiteman Street) | — |
| missing-geometry | copp-city-road-from-boundary-to-montague | No source has a line for City Road (Boundary Street to Montague Street) | — |
| missing-geometry | copp-city-road-from-montague-to-ferrars | No source has a line for City Road (Montague Street to Ferrars Street) | — |
| missing-geometry | copp-rpa25-college-place-from-faussett-lane-to-little-finlay-street | No source has a line for College Place (Faussett Lane to Little Finlay Street) | — |
| missing-geometry | copp-rpa25-college-place-from-little-finlay-street-to-kerferd-road | No source has a line for College Place (Little Finlay Street to Kerferd Road) | — |
| missing-geometry | copp-coote-street-from-coventry-street-to-dorcas-street | No source has a line for Coote Street (Coventry Street to Dorcas Street) | — |
| missing-geometry | copp-coventry-place-from-york-street-to-coventry-street | No source has a line for Coventry Place (York Street to Coventry Street) | — |
| missing-geometry | copp-coventry-street-from-imla-street-to-sol-green-reserve-roundabout | No source has a line for Coventry Street (Imla Street to Sol Green Reserve roundabout) | — |
| missing-geometry | copp-coventry-street-from-montague-street-to-morris-street | No source has a line for Coventry Street (Montague Street to Morris Street) | — |
| missing-geometry | copp-coventry-street-from-morris-street-to-ferrars-street | No source has a line for Coventry Street (Morris Street to Ferrars Street) | — |
| missing-geometry | copp-coventry-street-from-pickles-street-to-imla-street | No source has a line for Coventry Street (Pickles Street to Imla Street) | — |
| missing-geometry | copp-coventry-street-from-sol-green-reserve-roundabout-to-montague-street | No source has a line for Coventry Street (Sol Green Reserve roundabout to Montague Street) | — |
| missing-geometry | copp-rpa25-cowie-lane-from-barrett-lane-to-richardson-street | No source has a line for Cowie Lane (Barrett Lane to Richardson Street) | — |
| missing-geometry | copp-rpa25-cowie-lane-from-barrett-street-to-barrett-lane | No source has a line for Cowie Lane (Barrett Street to Barrett Lane) | — |
| missing-geometry | copp-crockford-street-from-ingles-street-to-boundary-street | No source has a line for Crockford Street (Ingles Street to Boundary Street) | — |
| missing-geometry | copp-dairy-lane-from-ingles-street-to-east-end | No source has a line for Dairy Lane (Ingles Street to East end) | — |
| missing-geometry | copp-rpa25-dundas-lane-from-faussett-street-to-montague-street | No source has a line for Dundas Lane (Faussett Street to Montague Street) | — |
| missing-geometry | copp-rpa25-dundas-lane-from-merton-street-to-faussett-street | No source has a line for Dundas Lane (Merton Street to Faussett Street) | — |
| missing-geometry | copp-rpa25-dundas-lane-from-montague-lane-to-dundas-place | No source has a line for Dundas Lane (Montague Lane to Dundas Place) | — |
| missing-geometry | copp-rpa25-dundas-lane-from-montague-street-to-montague-lane | No source has a line for Dundas Lane (Montague Street to Montague Lane) | — |
| missing-geometry | copp-rpa25-dundas-lane-from-victoria-lane-to-merton-street | No source has a line for Dundas Lane (Victoria Lane to Merton Street) | — |
| missing-geometry | copp-rpa25-durham-street-from-greig-street-to-little-greig-street | No source has a line for Durham Street (Greig Street to Little Greig Street) | — |
| missing-geometry | copp-rpa25-durham-street-from-little-greig-street-to-bridport-street-west | No source has a line for Durham Street (Little Greig Street to Bridport Street West) | — |
| missing-geometry | copp-rpa25-durham-street-from-little-st-vincent-street-to-greig-street | No source has a line for Durham Street (Little St Vincent Street to Greig Street) | — |
| missing-geometry | copp-rpa25-durham-street-from-st-vincent-street-to-little-st-vincent-street | No source has a line for Durham Street (St Vincent Street to Little St Vincent Street) | — |
| missing-geometry | copp-eville-street-from-montague-street-to-east-end | No source has a line for Eville Street (Montague Street to East end) | — |
| missing-geometry | copp-rpa25-faussett-lane-from-college-place-to-kerferd-road | No source has a line for Faussett Lane (College Place to Kerferd Road) | — |
| missing-geometry | copp-rpa25-faussett-lane-from-finlay-street-to-college-place | No source has a line for Faussett Lane (Finlay Street to College Place) | — |
| missing-geometry | copp-rpa25-faussett-lane-from-little-ogrady-street-to-finlay-street | No source has a line for Faussett Lane (Little O'Grady Street to Finlay Street) | — |
| missing-geometry | copp-ferrars-street-from-buckhurst-street-to-thistlethwaite-street | No source has a line for Ferrars Street (Buckhurst Street to Thistlethwaite Street) | — |
| missing-geometry | copp-ferrars-street-from-kirrip-park-end-to-buckhurst-street | No source has a line for Ferrars Street (Kirrip Park end to Buckhurst Street) | — |
| missing-geometry | copp-ferrars-street-from-thistlethwaite-street-to-city-road | No source has a line for Ferrars Street (Thistlethwaite Street to City Road) | — |
| missing-geometry | copp-rpa25-foote-lane-from-barrett-lane-to-barrett-street | No source has a line for Foote Lane (Barrett Lane to Barrett Street) | — |
| missing-geometry | copp-rpa25-foote-lane-from-richardson-street-to-barrett-lane | No source has a line for Foote Lane (Richardson Street to Barrett Lane) | — |
| missing-geometry | copp-garton-street-from-ingles-street-to-boundary-street-end | No source has a line for Garton Street (Ingles Street to Boundary Street end) | — |
| missing-geometry | copp-rpa25-gatehouse-lane-from-moubray-street-to-richardson-street | No source has a line for Gatehouse Lane (Moubray Street to Richardson Street) | — |
| missing-geometry | copp-george-street-from-buckhurst-street-to-thistlethwaite-street | No source has a line for George Street (Buckhurst Street to Thistlethwaite Street) | — |
| missing-geometry | copp-gladstone-lane-from-boundary-street-end-to-montague-street-end | No source has a line for Gladstone Lane (Boundary Street end to Montague Street end) | — |
| missing-geometry | copp-gladstone-place-from-gladstone-street-to-buckhurst-street | No source has a line for Gladstone Place (Gladstone Street to Buckhurst Street) | — |
| missing-geometry | copp-gladstone-street-from-montague-street-to-kerr-street | No source has a line for Gladstone Street (Montague Street to Kerr Street) | — |
| missing-geometry | copp-rpa25-gray-lane-from-finlay-street-to-little-finlay-street | No source has a line for Gray Lane (Finlay Street to Little Finlay Street) | — |
| missing-geometry | copp-rpa25-gray-lane-from-little-ogrady-street-to-finlay-street | No source has a line for Gray Lane (Little O'Grady Street to Finlay Street) | — |
| missing-geometry | copp-rpa25-gray-lane-from-ogrady-street-to-little-ogrady-street | No source has a line for Gray Lane (O'Grady Street to Little O'Grady Street) | — |
| missing-geometry | copp-rpa25-gray-lane-from-victoria-lane-to-ogrady-street | No source has a line for Gray Lane (Victoria Lane to O'Grady Street) | — |
| missing-geometry | copp-rpa25-greig-street-from-durham-street-to-smith-street | No source has a line for Greig Street (Durham Street to Smith Street) | — |
| missing-geometry | copp-heath-street-from-ingles-street-to-boundary-street-end | No source has a line for Heath Street (Ingles Street to Boundary Street end) | — |
| missing-geometry | copp-imla-street-from-coventry-street-to-normanby-street | No source has a line for Imla Street (Coventry Street to Normanby Street) | — |
| missing-geometry | copp-imla-street-from-normanby-street-to-dorcas-street | No source has a line for Imla Street (Normanby Street to Dorcas Street) | — |
| missing-geometry | copp-rpa25-johnson-lane-from-little-finlay-street-to-merton-place | No source has a line for Johnson Lane (Little Finlay Street to Merton Place) | — |
| missing-geometry | copp-rpa25-johnson-lane-from-merton-place-to-moubray-lane | No source has a line for Johnson Lane (Merton Place to Moubray Lane) | — |
| missing-geometry | copp-rpa25-johnson-lane-from-moubray-lane-to-richardson-street | No source has a line for Johnson Lane (Moubray Lane to Richardson Street) | — |
| missing-geometry | copp-rpa25-kerferd-lane-from-montague-lane-to-kerferd-place | No source has a line for Kerferd Lane (Montague Lane to Kerferd Place) | — |
| missing-geometry | copp-rpa25-kerferd-lane-from-montague-street-to-montague-lane | No source has a line for Kerferd Lane (Montague Street to Montague Lane) | — |
| missing-geometry | copp-kerr-street-from-gladstone-street-to-buckhurst-street | No source has a line for Kerr Street (Gladstone Street to Buckhurst Street) | — |
| missing-geometry | copp-rpa25-little-finlay-street-from-gray-lane-to-merton-street | No source has a line for Little Finlay Street (Gray Lane to Merton Street) | — |
| missing-geometry | copp-rpa25-little-finlay-street-from-merton-street-to-college-place | No source has a line for Little Finlay Street (Merton Street to College Place) | — |
| missing-geometry | copp-rpa25-little-finlay-street-from-moubray-street-to-gray-lane | No source has a line for Little Finlay Street (Moubray Street to Gray Lane) | — |
| missing-geometry | copp-rpa25-little-graham-street-from-foote-street-to-withers-street | No source has a line for Little Graham Street (Foote Street to Withers Street) | — |
| missing-geometry | copp-rpa25-little-greig-street-from-durham-street-to-smith-street | No source has a line for Little Greig Street (Durham Street to Smith Street) | — |
| missing-geometry | copp-rpa25-little-greig-street-from-richardson-street-to-durham-street | No source has a line for Little Greig Street (Richardson Street to Durham Street) | — |
| missing-geometry | copp-little-ingles-street-from-ingles-street-to-pickles-street | No source has a line for Little Ingles Street (Ingles Street to Pickles Street) | — |
| missing-geometry | copp-rpa25-little-merton-street-from-dundas-lane-to-ogrady-street | No source has a line for Little Merton Street (Dundas Lane to O'Grady Street) | — |
| missing-geometry | copp-rpa25-little-merton-street-from-finlay-street-to-college-place | No source has a line for Little Merton Street (Finlay Street to College Place) | — |
| missing-geometry | copp-rpa25-little-merton-street-from-little-ogrady-street-to-finlay-street | No source has a line for Little Merton Street (Little O'Grady Street to Finlay Street) | — |
| missing-geometry | copp-rpa25-little-merton-street-from-ogrady-street-to-little-ogrady-street | No source has a line for Little Merton Street (O'Grady Street to Little O'Grady Street) | — |
| missing-geometry | copp-rpa25-little-st-vincent-street-from-durham-street-to-smith-street | No source has a line for Little St Vincent Street (Durham Street to Smith Street) | — |
| missing-geometry | copp-rpa25-little-st-vincent-street-from-richardson-street-to-durham-street | No source has a line for Little St Vincent Street (Richardson Street to Durham Street) | — |
| missing-geometry | copp-rpa25-little-withers-street-from-richardson-street-to-withers-street | No source has a line for Little Withers Street (Richardson Street to Withers Street) | — |
| missing-geometry | copp-rpa25-little-withers-street-from-withers-street-to-mcfarlane-lane | No source has a line for Little Withers Street (Withers Street to McFarlane Lane) | — |
| missing-geometry | copp-rpa25-mcfarlane-lane-from-little-withers-street-to-richardson-street | No source has a line for McFarlane Lane (Little Withers Street to Richardson Street) | — |
| missing-geometry | copp-rpa25-mcfarlane-lane-from-withers-street-to-little-withers-street | No source has a line for McFarlane Lane (Withers Street to Little Withers Street) | — |
| missing-geometry | copp-meaden-street-from-buckhurst-street-to-city-of-melbourne-boundary | No source has a line for Meaden Street (Buckhurst Street to City of Melbourne boundary) | — |
| missing-geometry | copp-rpa25-merton-place-from-johnson-lane-to-merton-street | No source has a line for Merton Place (Johnson Lane to Merton Street) | — |
| missing-geometry | copp-rpa25-merton-place-from-moubray-lane-to-johnson-lane | No source has a line for Merton Place (Moubray Lane to Johnson Lane) | — |
| missing-geometry | copp-rpa25-merton-place-from-richardson-street-to-moubray-lane | No source has a line for Merton Place (Richardson Street to Moubray Lane) | — |
| missing-geometry | copp-rpa25-merton-street-from-little-finlay-street-to-merton-place | No source has a line for Merton Street (Little Finlay Street to Merton Place) | — |
| missing-geometry | copp-rpa25-merton-street-from-merton-place-to-kerferd-road | No source has a line for Merton Street (Merton Place to Kerferd Road) | — |
| missing-geometry | copp-milsom-place-from-buckhurst-street-to-north-end | No source has a line for Milsom Place (Buckhurst Street to North end) | — |
| missing-geometry | copp-rpa25-montague-lane-from-dundas-lane-to-kerferd-place | No source has a line for Montague Lane (Dundas Lane to Kerferd Place) | — |
| missing-geometry | copp-rpa25-montague-lane-from-dundas-place-to-dundas-lane | No source has a line for Montague Lane (Dundas Place to Dundas Lane) | — |
| missing-geometry | copp-rpa25-montague-lane-from-kerferd-lane-to-kerferd-road | No source has a line for Montague Lane (Kerferd Lane to Kerferd Road) | — |
| missing-geometry | copp-montague-street-from-alfred-street-to-thistlethwaite-street | No source has a line for Montague Street (Alfred Street to Thistlethwaite Street) | — |
| missing-geometry | copp-montague-street-from-buckhurst-street-to-alfred-street | No source has a line for Montague Street (Buckhurst Street to Alfred Street) | — |
| missing-geometry | copp-montague-street-from-coventry-to-dorcas | No source has a line for Montague Street (Coventry Street to Dorcas Street) | — |
| missing-geometry | copp-montague-street-from-gladstone-to-buckhurst | No source has a line for Montague Street (Gladstone Street to Buckhurst Street) | — |
| missing-geometry | copp-montague-street-from-patrol-zone-11-boundary-at-light-rail-to-gladstone-street | No source has a line for Montague Street (Patrol Zone 11 boundary at light rail to Gladstone Street) | — |
| missing-geometry | copp-montague-street-from-sol-green-reserve-end-to-coventry-street | No source has a line for Montague Street (Sol Green Reserve end to Coventry Street) | — |
| missing-geometry | copp-montague-street-from-thistlethwaite-to-city | No source has a line for Montague Street (Thistlethwaite Street to City Road) | — |
| missing-geometry | copp-morris-street-from-york-street-to-coventry-street | No source has a line for Morris Street (York Street to Coventry Street) | — |
| missing-geometry | copp-rpa25-moubray-lane-from-finlay-street-to-little-finlay-street | No source has a line for Moubray Lane (Finlay Street to Little Finlay Street) | — |
| missing-geometry | copp-rpa25-moubray-lane-from-little-finlay-street-to-merton-place | No source has a line for Moubray Lane (Little Finlay Street to Merton Place) | — |
| missing-geometry | copp-rpa25-moubray-lane-from-little-ogrady-street-to-finlay-street | No source has a line for Moubray Lane (Little O'Grady Street to Finlay Street) | — |
| missing-geometry | copp-rpa25-moubray-lane-from-merton-place-to-johnson-lane | No source has a line for Moubray Lane (Merton Place to Johnson Lane) | — |
| missing-geometry | copp-rpa25-moubray-lane-from-ogrady-street-to-little-ogrady-street | No source has a line for Moubray Lane (O'Grady Street to Little O'Grady Street) | — |
| missing-geometry | copp-rpa25-moubray-street-from-finlay-street-to-little-finlay-street | No source has a line for Moubray Street (Finlay Street to Little Finlay Street) | — |
| missing-geometry | copp-nixon-place-from-coventry-street-to-dorcas-street-end | No source has a line for Nixon Place (Coventry Street to Dorcas Street end) | — |
| missing-geometry | copp-normanby-street-from-dorcas-street-to-imla-street | No source has a line for Normanby Street (Dorcas Street to Imla Street) | — |
| missing-geometry | copp-normanby-street-from-imla-street-to-east-junction | No source has a line for Normanby Street (Imla Street to East junction) | — |
| missing-geometry | copp-octavia-crescent-from-octavia-street-west-junction-to-octavia-street-east-junction | No source has a line for Octavia Crescent (Octavia Street (west junction) to Octavia Street (east junction)) | — |
| missing-geometry | copp-patterson-place-from-montague-street-to-east-end | No source has a line for Patterson Place (Montague Street to East end) | — |
| missing-geometry | copp-peel-place-from-york-street-to-south-end | No source has a line for Peel Place (York Street to South end) | — |
| missing-geometry | copp-rpa25-philipson-street-from-dinsdale-street-to-page-street | No source has a line for Philipson Street (Dinsdale Street to Page Street) | — |
| missing-geometry | copp-pickles-street-from-city-road-to-little-ingles-street | No source has a line for Pickles Street (City Road to Little Ingles Street) | — |
| missing-geometry | copp-pickles-street-from-coventry-street-to-ingles-street | No source has a line for Pickles Street (Coventry Street to Ingles Street) | — |
| missing-geometry | copp-pickles-street-from-little-ingles-street-to-coventry-street | No source has a line for Pickles Street (Little Ingles Street to Coventry Street) | — |
| missing-geometry | copp-railway-place-from-city-road-end-to-meaden-street-end | No source has a line for Railway Place (City Road end to Meaden Street end) | — |
| missing-geometry | copp-rpa25-reed-lane-from-foote-street-to-withers-street | No source has a line for Reed Lane (Foote Street to Withers Street) | — |
| missing-geometry | copp-rpa25-reed-lane-from-western-end-to-foote-street | No source has a line for Reed Lane (Western end to Foote Street) | — |
| missing-geometry | copp-rpa25-reed-lane-from-withers-street-to-eastern-end-near-victoria-avenue | No source has a line for Reed Lane (Withers Street to Eastern end (near Victoria Avenue)) | — |
| missing-geometry | copp-rpa25-richardson-street-from-greig-street-to-little-greig-street | No source has a line for Richardson Street (Greig Street to Little Greig Street) | — |
| missing-geometry | copp-rpa25-richardson-street-from-merton-place-to-kerferd-road | No source has a line for Richardson Street (Merton Place to Kerferd Road) | — |
| missing-geometry | copp-rpa25-richardson-street-from-st-vincent-street-to-little-st-vincent-street | No source has a line for Richardson Street (St Vincent Street to Little St Vincent Street) | — |
| missing-geometry | copp-roshenville-place-from-buckhurst-street-to-south-end | No source has a line for Roshenville Place (Buckhurst Street to South end) | — |
| missing-geometry | copp-shamrock-place-from-thistlethwaite-street-to-south-end | No source has a line for Shamrock Place (Thistlethwaite Street to South end) | — |
| missing-geometry | copp-rpa25-smith-street-from-greig-street-to-little-greig-street | No source has a line for Smith Street (Greig Street to Little Greig Street) | — |
| missing-geometry | copp-rpa25-smith-street-from-little-greig-street-to-bridport-street-west | No source has a line for Smith Street (Little Greig Street to Bridport Street West) | — |
| missing-geometry | copp-rpa25-smith-street-from-little-st-vincent-street-to-greig-street | No source has a line for Smith Street (Little St Vincent Street to Greig Street) | — |
| missing-geometry | copp-rpa25-smith-street-from-st-vincent-street-to-little-st-vincent-street | No source has a line for Smith Street (St Vincent Street to Little St Vincent Street) | — |
| missing-geometry | copp-station-street-from-ingles-street-to-boundary-street-end | No source has a line for Station Street (Ingles Street to Boundary Street end) | — |
| missing-geometry | copp-tates-place-from-buckhurst-lane-to-thistlethwaite-street-end | No source has a line for Tates Place (Buckhurst Lane to Thistlethwaite Street end) | — |
| missing-geometry | copp-thistlethwaite-street-from-george-street-to-ferrars-street | No source has a line for Thistlethwaite Street (George Street to Ferrars Street) | — |
| missing-geometry | copp-thistlethwaite-street-from-montague-street-to-george-street | No source has a line for Thistlethwaite Street (Montague Street to George Street) | — |
| missing-geometry | copp-unnamed-access-from-alma-road-west-of-alma-place-to-somerset-street | No source has a line for Unnamed access (Alma Road west of Alma Place to Somerset Street) | — |
| missing-geometry | copp-unnamed-access-from-south-of-argyle-street-between-st-kilda-road-and-marriott-street-to-dead-end | No source has a line for Unnamed access (South of Argyle Street between St Kilda Road and Marriott Street to Dead End) | — |
| missing-geometry | copp-unnamed-link-from-st-kilda-road-between-charnwood-road-and-charnwood-crescent-to-charnwood-road-frontage | No source has a line for Unnamed link (St Kilda Road between Charnwood Road and Charnwood Crescent to Charnwood Road frontage) | — |
| missing-geometry | copp-unnamed-spur-from-alma-road-between-crimea-street-and-chapel-street-to-dead-end | No source has a line for Unnamed spur (Alma Road between Crimea Street and Chapel Street to Dead End) | — |
| missing-geometry | copp-unnamed-spur-from-charnwood-crescent-west-of-charnwood-grove-to-alma-road-frontage | No source has a line for Unnamed spur (Charnwood Crescent west of Charnwood Grove to Alma Road frontage) | — |
| missing-geometry | copp-unnamed-spur-from-wellington-street-east-of-marlton-crescent-to-dead-end | No source has a line for Unnamed spur (Wellington Street east of Marlton Crescent to Dead End) | — |
| missing-geometry | copp-rpa25-victoria-avenue-from-richardson-street-to-ogrady-street | No source has a line for Victoria Avenue (Richardson Street to O'Grady Street) | — |
| missing-geometry | copp-rpa25-victoria-lane-from-gray-lane-to-dundas-lane | No source has a line for Victoria Lane (Gray Lane to Dundas Lane) | — |
| missing-geometry | copp-rpa25-victoria-lane-from-victoria-avenue-to-gray-lane | No source has a line for Victoria Lane (Victoria Avenue to Gray Lane) | — |
| missing-geometry | copp-warrain-loop-from-barring-buluk-circuit-to-elwood-sailing-club-loop | No source has a line for Warrain Loop (Barring Buluk Circuit to Elwood Sailing Club loop) | — |
| missing-geometry | copp-whitaker-lane-from-boundary-street-to-east-end | No source has a line for Whitaker Lane (Boundary Street to East end) | — |
| missing-geometry | copp-williams-place-from-williams-street-end-to-west-end | No source has a line for Williams Place (Williams Street end to West end) | — |
| missing-geometry | copp-williams-street-from-thistlethwaite-street-to-south-end | No source has a line for Williams Street (Thistlethwaite Street to South end) | — |
| missing-geometry | copp-rpa25-withers-street-from-barrett-street-to-richardson-street | No source has a line for Withers Street (Barrett Street to Richardson Street) | — |
| missing-geometry | copp-rpa25-withers-street-from-beaconsfield-lane-to-reed-street | No source has a line for Withers Street (Beaconsfield Lane to Reed Street) | — |
| missing-geometry | copp-rpa25-withers-street-from-beaconsfield-parade-to-beaconsfield-lane | No source has a line for Withers Street (Beaconsfield Parade to Beaconsfield Lane) | — |
| missing-geometry | copp-wolseley-street-from-city-road-to-north-end | No source has a line for Wolseley Street (City Road to North end) | — |
| missing-geometry | copp-york-street-from-city-road-at-montague-street-to-morris-street | No source has a line for York Street (City Road at Montague Street to Morris Street) | — |
| missing-geometry | copp-york-street-from-morris-street-to-ferrars-street | No source has a line for York Street (Morris Street to Ferrars Street) | — |
| missing-geometry | copp-belford-street-car-park-from-belford-street-to-irwell-street | No source has a line for Belford Street Car Park (Belford Street to Irwell Street) | — |
| missing-geometry | copp-230550 | No source has a line for Kings Place South (Kings Way to Kings Way) | — |
| missing-geometry | copp-acland-street-from-albert-street-to-shakespeare-grove | No source has a line for Acland Street (Albert Street to Shakespeare Grove) | — |
| missing-geometry | copp-acland-street-from-carlisle-street-to-albert-street | No source has a line for Acland Street (Carlisle Street to Albert Street) | — |
| missing-geometry | copp-acland-street-from-irwell-street-to-belford-street | No source has a line for Acland Street (Irwell Street to Belford Street) | — |
| missing-geometry | copp-acland-street-from-shakespeare-grove-to-irwell-street | No source has a line for Acland Street (Shakespeare Grove to Irwell Street) | — |
| missing-geometry | copp-addison-street-from-dante-lane-to-glen-huntly-road | No source has a line for Addison Street (Dante Lane to Glen Huntly Road) | — |
| missing-geometry | copp-addison-street-from-dickens-street-to-milton-street | No source has a line for Addison Street (Dickens Street to Milton Street) | — |
| missing-geometry | copp-addison-street-from-elster-creek-to-shelley-street | No source has a line for Addison Street (Elster Creek to Shelley Street) | — |
| missing-geometry | copp-addison-street-from-meredith-street-to-elster-creek | No source has a line for Addison Street (Meredith Street to Elster Creek) | — |
| missing-geometry | copp-addison-street-from-milton-street-to-meredith-street | No source has a line for Addison Street (Milton Street to Meredith Street) | — |
| missing-geometry | copp-addison-street-from-shelley-street-to-dante-lane | No source has a line for Addison Street (Shelley Street to Dante Lane) | — |
| missing-geometry | copp-albert-road-from-kings-to-st-kilda-road-anzac-station-junction | No source has a line for Albert Road (Kings Way to St Kilda Road (Anzac Station junction)) | — |
| missing-geometry | copp-albert-road-from-kings-to-st-kilda-road-reserve-side-junction | No source has a line for Albert Road (Kings Way to St Kilda Road (reserve-side junction)) | — |
| missing-geometry | copp-alma-place-from-alma-road-to-somerset-street | No source has a line for Alma Place (Alma Road to Somerset Street) | — |
| missing-geometry | copp-avoca-court-from-avoca-avenue-to-dead-end | No source has a line for Avoca Court (Avoca Avenue to Dead End) | — |
| missing-geometry | copp-baker-street-from-chaucer-street-to-wordsworth-street | No source has a line for Baker Street (Chaucer Street to Wordsworth Street) | — |
| missing-geometry | copp-baker-street-from-wordsworth-street-to-dickens-street | No source has a line for Baker Street (Wordsworth Street to Dickens Street) | — |
| missing-geometry | copp-barkly-street-from-belford-street-to-smith-street | No source has a line for Barkly Street (Belford Street to Smith Street) | — |
| missing-geometry | copp-barkly-street-from-blessington-street-to-wordsworth-street | No source has a line for Barkly Street (Blessington Street to Wordsworth Street) | — |
| missing-geometry | copp-barkly-street-from-carlisle-street-to-belford-street | No source has a line for Barkly Street (Carlisle Street to Belford Street) | — |
| missing-geometry | copp-barkly-street-from-dickens-street-to-milton-street | No source has a line for Barkly Street (Dickens Street to Milton Street) | — |
| missing-geometry | copp-barkly-street-from-elster-creek-to-shelley-street | No source has a line for Barkly Street (Elster Creek to Shelley Street) | — |
| missing-geometry | copp-barkly-street-from-glen-huntly-road-to-ormond-esplanade | No source has a line for Barkly Street (Glen Huntly Road to Ormond Esplanade) | — |
| missing-geometry | copp-barkly-street-from-lawson-street-to-elster-creek | No source has a line for Barkly Street (Lawson Street to Elster Creek) | — |
| missing-geometry | copp-barkly-street-from-meredith-street-to-lawson-street | No source has a line for Barkly Street (Meredith Street to Lawson Street) | — |
| missing-geometry | copp-barkly-street-from-milton-street-to-pozieres-avenue | No source has a line for Barkly Street (Milton Street to Pozieres Avenue) | — |
| missing-geometry | copp-barkly-street-from-pozieres-avenue-to-thackeray-street | No source has a line for Barkly Street (Pozieres Avenue to Thackeray Street) | — |
| missing-geometry | copp-barkly-street-from-shelley-street-to-glen-huntly-road | No source has a line for Barkly Street (Shelley Street to Glen Huntly Road) | — |
| missing-geometry | copp-barkly-street-from-smith-street-to-blessington-street | No source has a line for Barkly Street (Smith Street to Blessington Street) | — |
| missing-geometry | copp-barkly-street-from-thackeray-street-to-meredith-street | No source has a line for Barkly Street (Thackeray Street to Meredith Street) | — |
| missing-geometry | copp-barkly-street-from-wordsworth-street-to-dickens-street | No source has a line for Barkly Street (Wordsworth Street to Dickens Street) | — |
| missing-geometry | copp-bath-street-from-dead-end-at-jim-duggan-reserve-to-inkerman-street | No source has a line for Bath Street (Dead End at Jim Duggan Reserve to Inkerman Street) | — |
| missing-geometry | copp-bay-view-street-from-dickens-street-to-dead-end | No source has a line for Bay View Street (Dickens Street to Dead End) | — |
| missing-geometry | copp-beach-avenue-from-ormond-esplanade-to-ormond-road | No source has a line for Beach Avenue (Ormond Esplanade to Ormond Road) | — |
| missing-geometry | copp-beach-avenue-from-ormond-road-to-spray-street | No source has a line for Beach Avenue (Ormond Road to Spray Street) | — |
| missing-geometry | copp-beach-avenue-from-spray-street-to-wave-street | No source has a line for Beach Avenue (Spray Street to Wave Street) | — |
| missing-geometry | copp-bendigo-avenue-from-ormond-road-to-ormond-esplanade | No source has a line for Bendigo Avenue (Ormond Road to Ormond Esplanade) | — |
| missing-geometry | copp-blessington-court-from-blessington-street-to-dead-end | No source has a line for Blessington Court (Blessington Street to Dead End) | — |
| missing-geometry | copp-blessington-way-from-carlisle-street-to-blessington-street | No source has a line for Blessington Way (Carlisle Street to Blessington Street) | — |
| missing-geometry | copp-bluff-avenue-from-glen-huntly-road-to-ormond-esplanade | No source has a line for Bluff Avenue (Glen Huntly Road to Ormond Esplanade) | — |
| missing-geometry | copp-bowen-lane-from-kings-to-st-kilda | No source has a line for Bowen Lane (Kings Way to St Kilda Road) | — |
| missing-geometry | copp-broadbent-lane-from-ormond-road-to-ormond-esplanade | No source has a line for Broadbent Lane (Ormond Road to Ormond Esplanade) | — |
| missing-geometry | copp-broadway-from-byron-street-to-elster-creek | No source has a line for Broadway (Byron Street to Elster Creek) | — |
| missing-geometry | copp-broadway-from-dante-lane-to-glen-huntly-road | No source has a line for Broadway (Dante Lane to Glen Huntly Road) | — |
| missing-geometry | copp-broadway-from-elster-creek-to-shelley-street | No source has a line for Broadway (Elster Creek to Shelley Street) | — |
| missing-geometry | copp-broadway-from-goldsmith-street-to-meredith-street | No source has a line for Broadway (Goldsmith Street to Meredith Street) | — |
| missing-geometry | copp-broadway-from-meredith-street-to-byron-street | No source has a line for Broadway (Meredith Street to Byron Street) | — |
| missing-geometry | copp-broadway-from-milton-street-to-goldsmith-street | No source has a line for Broadway (Milton Street to Goldsmith Street) | — |
| missing-geometry | copp-broadway-from-shelley-street-to-dante-lane | No source has a line for Broadway (Shelley Street to Dante Lane) | — |
| missing-geometry | copp-bronte-lane-from-shelley-street-to-north-end-east-of-goldsmith-street | No source has a line for Bronte Lane (Shelley Street to North End east of Goldsmith Street) | — |
| missing-geometry | copp-bronte-lane-from-shelley-street-to-north-end-west-of-addison-street | No source has a line for Bronte Lane (Shelley Street to North End west of Addison Street) | — |
| missing-geometry | copp-browning-street-from-dryden-street-to-milton-street | No source has a line for Browning Street (Dryden Street to Milton Street) | — |
| missing-geometry | copp-byrne-avenue-from-dairy-lane-to-south-end-near-ormond-esplanade | No source has a line for Byrne Avenue (Dairy Lane to South End near Ormond Esplanade) | — |
| missing-geometry | copp-byrne-avenue-from-ormond-road-to-dairy-lane | No source has a line for Byrne Avenue (Ormond Road to Dairy Lane) | — |
| missing-geometry | copp-230508 | No source has a line for Cardigan Place (Moubray Street to Victoria Avenue) | — |
| missing-geometry | copp-cavell-street-from-lower-esplanade-to-marine-parade | No source has a line for Cavell Street (Lower Esplanade to Marine Parade) | — |
| missing-geometry | copp-cavell-street-from-the-esplanade-to-lower-esplanade | No source has a line for Cavell Street (The Esplanade to Lower Esplanade) | — |
| missing-geometry | copp-charnwood-crescent-from-charnwood-grove-to-alma-road | No source has a line for Charnwood Crescent (Charnwood Grove to Alma Road) | — |
| missing-geometry | copp-charnwood-grove-from-charnwood-road-to-charnwood-crescent | No source has a line for Charnwood Grove (Charnwood Road to Charnwood Crescent) | — |
| missing-geometry | copp-chaucer-street-from-blessington-street-to-pumpkin-lane | No source has a line for Chaucer Street (Blessington Street to Pumpkin Lane) | — |
| missing-geometry | copp-chaucer-street-from-pumpkin-lane-to-spenser-street | No source has a line for Chaucer Street (Pumpkin Lane to Spenser Street) | — |
| missing-geometry | copp-chaucer-street-from-shakespeare-grove-to-blessington-street | No source has a line for Chaucer Street (Shakespeare Grove to Blessington Street) | — |
| missing-geometry | copp-230493 | No source has a line for Cobden Street (Kings place to Kings Way) | — |
| missing-geometry | copp-cowper-street-from-wordsworth-street-to-dead-end | No source has a line for Cowper Street (Wordsworth Street to Dead End) | — |
| missing-geometry | copp-crimea-street-from-charnwood-road-to-redan-street | No source has a line for Crimea Street (Charnwood Road to Redan Street) | — |
| missing-geometry | copp-crimea-street-from-octavia-street-to-charnwood-road | No source has a line for Crimea Street (Octavia Street to Charnwood Road) | — |
| missing-geometry | copp-crimea-street-from-redan-street-to-alma-road | No source has a line for Crimea Street (Redan Street to Alma Road) | — |
| missing-geometry | copp-crimea-street-from-wellington-street-to-octavia-street | No source has a line for Crimea Street (Wellington Street to Octavia Street) | — |
| missing-geometry | copp-cyril-street-from-byron-street-to-dead-end | No source has a line for Cyril Street (Byron Street to Dead End) | — |
| missing-geometry | copp-docker-street-from-ormond-road-to-ormond-esplanade | No source has a line for Docker Street (Ormond Road to Ormond Esplanade) | — |
| missing-geometry | copp-rpa25-faussett-street-from-bridport-street-to-dundas-lane | No source has a line for Faussett Street (Bridport Street to Dundas Lane) | — |
| missing-geometry | copp-rpa25-faussett-street-from-dundas-lane-to-ogrady-street | No source has a line for Faussett Street (Dundas Lane to O'Grady Street) | — |
| missing-geometry | copp-florence-lane-from-rainsford-street-to-dead-end | No source has a line for Florence Lane (Rainsford Street to Dead End) | — |
| missing-geometry | copp-foam-street-from-boollam-boollam-lane-to-wave-street | No source has a line for Foam Street (Boollam Boollam Lane to Wave Street) | — |
| missing-geometry | copp-foam-street-from-elster-creek-to-spray-street | No source has a line for Foam Street (Elster Creek to Spray Street) | — |
| missing-geometry | copp-foam-street-from-glen-huntly-road-to-boollam-boollam-lane | No source has a line for Foam Street (Glen Huntly Road to Boollam Boollam Lane) | — |
| missing-geometry | copp-foam-street-from-ormond-road-to-ormond-esplanade | No source has a line for Foam Street (Ormond Road to Ormond Esplanade) | — |
| missing-geometry | copp-foam-street-from-spray-street-to-ormond-road | No source has a line for Foam Street (Spray Street to Ormond Road) | — |
| missing-geometry | copp-foam-street-from-tide-street-to-elster-creek | No source has a line for Foam Street (Tide Street to Elster Creek) | — |
| missing-geometry | copp-foam-street-from-wave-street-to-tide-street | No source has a line for Foam Street (Wave Street to Tide Street) | — |
| missing-geometry | copp-rpa25-foote-street-from-bridport-street-west-to-little-graham-street | No source has a line for Foote Street (Bridport Street West to Little Graham Street) | — |
| missing-geometry | copp-rpa25-foote-street-from-cameron-place-to-beaconsfield-parade | No source has a line for Foote Street (Cameron Place to Beaconsfield Parade) | — |
| missing-geometry | copp-rpa25-foote-street-from-danks-street-to-reed-street | No source has a line for Foote Street (Danks Street to Reed Street) | — |
| missing-geometry | copp-rpa25-foote-street-from-little-graham-street-to-northern-carriageway-end-lemnos-square | No source has a line for Foote Street (Little Graham Street to Northern carriageway end (Lemnos Square)) | — |
| missing-geometry | copp-rpa25-foote-street-from-reed-street-to-cameron-place | No source has a line for Foote Street (Reed Street to Cameron Place) | — |
| missing-geometry | copp-foster-street-from-carlisle-street-to-mitchell-street | No source has a line for Foster Street (Carlisle Street to Mitchell Street) | — |
| missing-geometry | copp-foster-street-from-foster-avenue-to-smith-street | No source has a line for Foster Street (Foster Avenue to Smith Street) | — |
| missing-geometry | copp-foster-street-from-mitchell-street-to-foster-avenue | No source has a line for Foster Street (Mitchell Street to Foster Avenue) | — |
| missing-geometry | copp-foster-street-from-smith-street-to-blessington-street | No source has a line for Foster Street (Smith Street to Blessington Street) | — |
| missing-geometry | copp-frampton-street-from-somerset-street-to-argyle-street | No source has a line for Frampton Street (Somerset Street to Argyle Street) | — |
| missing-geometry | copp-garden-court-from-dickens-street-to-dead-end | No source has a line for Garden Court (Dickens Street to Dead End) | — |
| missing-geometry | copp-rpa25-gatehouse-lane-from-dinsdale-street-to-page-street | No source has a line for Gatehouse Lane (Dinsdale Street to Page Street) | — |
| missing-geometry | copp-rpa25-gatehouse-lane-from-richardson-street-to-dinsdale-street | No source has a line for Gatehouse Lane (Richardson Street to Dinsdale Street) | — |
| missing-geometry | copp-goldsmith-street-from-broadway-to-gordon-avenue | No source has a line for Goldsmith Street (Broadway to Gordon Avenue) | — |
| missing-geometry | copp-goldsmith-street-from-byron-street-to-elster-creek | No source has a line for Goldsmith Street (Byron Street to Elster Creek) | — |
| missing-geometry | copp-goldsmith-street-from-dante-lane-to-glen-huntly-road | No source has a line for Goldsmith Street (Dante Lane to Glen Huntly Road) | — |
| missing-geometry | copp-goldsmith-street-from-elster-creek-to-shelley-street | No source has a line for Goldsmith Street (Elster Creek to Shelley Street) | — |
| missing-geometry | copp-goldsmith-street-from-gordon-avenue-to-byron-street | No source has a line for Goldsmith Street (Gordon Avenue to Byron Street) | — |
| missing-geometry | copp-goldsmith-street-from-shelley-street-to-dante-lane | No source has a line for Goldsmith Street (Shelley Street to Dante Lane) | — |
| missing-geometry | copp-greig-court-from-john-street-to-dead-end | No source has a line for Greig Court (John Street to Dead End) | — |
| missing-geometry | copp-hartpury-avenue-from-alfriston-street-to-tennyson-street | No source has a line for Hartpury Avenue (Alfriston Street to Tennyson Street) | — |
| missing-geometry | copp-hartpury-avenue-from-milton-street-to-alfriston-street | No source has a line for Hartpury Avenue (Milton Street to Alfriston Street) | — |
| missing-geometry | copp-henryville-street-from-steele-avenue-to-inkerman-street | No source has a line for Henryville Street (Steele Avenue to Inkerman Street) | — |
| missing-geometry | copp-herbert-street-from-blessington-street-to-dickens-street | No source has a line for Herbert Street (Blessington Street to Dickens Street) | — |
| missing-geometry | copp-hood-street-from-dickens-street-to-pozieres-avenue | No source has a line for Hood Street (Dickens Street to Pozieres Avenue) | — |
| missing-geometry | copp-hood-street-from-pozieres-avenue-to-thackeray-street | No source has a line for Hood Street (Pozieres Avenue to Thackeray Street) | — |
| missing-geometry | copp-ingles-street-from-crockford-street-to-little-ingles-street | No source has a line for Ingles Street (Crockford Street to Little Ingles Street) | — |
| missing-geometry | copp-ingles-street-from-fennell-reserve-boundary-to-station-street | No source has a line for Ingles Street (Fennell Reserve boundary to Station Street) | — |
| missing-geometry | copp-ingles-street-from-garton-street-to-crockford-street | No source has a line for Ingles Street (Garton Street to Crockford Street) | — |
| missing-geometry | copp-ingles-street-from-heath-street-to-garton-street | No source has a line for Ingles Street (Heath Street to Garton Street) | — |
| missing-geometry | copp-ingles-street-from-little-ingles-street-to-pickles-street | No source has a line for Ingles Street (Little Ingles Street to Pickles Street) | — |
| missing-geometry | copp-ingles-street-from-station-street-to-heath-street | No source has a line for Ingles Street (Station Street to Heath Street) | — |
| missing-geometry | copp-irymple-avenue-from-blessington-street-to-dead-end | No source has a line for Irymple Avenue (Blessington Street to Dead End) | — |
| missing-geometry | copp-james-place-from-kendall-street-to-dead-end | No source has a line for James Place (Kendall Street to Dead End) | — |
| missing-geometry | copp-kings-way-from-bank-to-park | No source has a line for Kings Way (Bank Street to Park Street) | — |
| missing-geometry | copp-kings-way-from-dorcas-to-bank | No source has a line for Kings Way (Dorcas Street to Bank Street) | — |
| missing-geometry | copp-kingsley-street-from-joyce-street-to-ormond-esplanade | No source has a line for Kingsley Street (Joyce Street to Ormond Esplanade) | — |
| missing-geometry | copp-kingsley-street-from-ormond-road-to-phyllis-street | No source has a line for Kingsley Street (Ormond Road to Phyllis Street) | — |
| missing-geometry | copp-kingsley-street-from-phyllis-street-to-joyce-street | No source has a line for Kingsley Street (Phyllis Street to Joyce Street) | — |
| missing-geometry | copp-knight-street-from-rothesay-avenue-to-dead-end | No source has a line for Knight Street (Rothesay Avenue to Dead End) | — |
| missing-geometry | copp-lambeth-place-from-alma-road-to-argyle-street | No source has a line for Lambeth Place (Alma Road to Argyle Street) | — |
| missing-geometry | copp-little-bank-street-from-park-to-little-bank-street-east-west-leg | No source has a line for Little Bank Street (Park Street to Little Bank Street (east–west leg)) | — |
| missing-geometry | copp-lytton-street-from-lawson-street-to-shelley-street | No source has a line for Lytton Street (Lawson Street to Shelley Street) | — |
| missing-geometry | copp-lytton-street-from-meredith-street-to-lawson-street | No source has a line for Lytton Street (Meredith Street to Lawson Street) | — |
| missing-geometry | copp-marine-parade-from-blessington-street-to-wordsworth-street | No source has a line for Marine Parade (Blessington Street to Wordsworth Street) | — |
| missing-geometry | copp-marine-parade-from-cavell-street-to-shakespeare-grove | No source has a line for Marine Parade (Cavell Street to Shakespeare Grove) | — |
| missing-geometry | copp-marine-parade-from-dickens-street-to-thackeray-street | No source has a line for Marine Parade (Dickens Street to Thackeray Street) | — |
| missing-geometry | copp-marine-parade-from-marine-avenue-to-dickens-street | No source has a line for Marine Parade (Marine Avenue to Dickens Street) | — |
| missing-geometry | copp-marine-parade-from-meredith-street-to-shelley-street | No source has a line for Marine Parade (Meredith Street to Shelley Street) | — |
| missing-geometry | copp-marine-parade-from-point-ormond-avenue-to-glen-huntly-road | No source has a line for Marine Parade (Point Ormond Avenue to Glen Huntly Road) | — |
| missing-geometry | copp-marine-parade-from-shakespeare-grove-to-blessington-street | No source has a line for Marine Parade (Shakespeare Grove to Blessington Street) | — |
| missing-geometry | copp-marine-parade-from-shelley-street-to-point-ormond-avenue | No source has a line for Marine Parade (Shelley Street to Point Ormond Avenue) | — |
| missing-geometry | copp-marine-parade-from-thackeray-street-to-meredith-street | No source has a line for Marine Parade (Thackeray Street to Meredith Street) | — |
| missing-geometry | copp-marine-parade-from-wordsworth-street-to-marine-avenue | No source has a line for Marine Parade (Wordsworth Street to Marine Avenue) | — |
| missing-geometry | copp-228948 | No source has a line for Marlborough Street (Woodstock Street to Dead End) | — |
| missing-geometry | copp-marlton-crescent-from-south-east-bend-to-wellington-street-east-junction | No source has a line for Marlton Crescent (South-east Bend to Wellington Street (east junction)) | — |
| missing-geometry | copp-marlton-crescent-from-wellington-street-west-junction-to-south-west-bend | No source has a line for Marlton Crescent (Wellington Street (west junction) to South-west Bend) | — |
| missing-geometry | copp-marriott-street-from-argyle-street-to-fiona-court | No source has a line for Marriott Street (Argyle Street to Fiona Court) | — |
| missing-geometry | copp-marriott-street-from-fiona-court-to-inkerman-street | No source has a line for Marriott Street (Fiona Court to Inkerman Street) | — |
| missing-geometry | copp-may-street-from-north-end-to-rainsford-street | No source has a line for May Street (North End to Rainsford Street) | — |
| missing-geometry | copp-may-street-from-rainsford-street-to-robert-street | No source has a line for May Street (Rainsford Street to Robert Street) | — |
| missing-geometry | copp-may-street-from-robert-street-to-scott-street | No source has a line for May Street (Robert Street to Scott Street) | — |
| missing-geometry | copp-mccrae-street-from-john-street-to-dead-end | No source has a line for McCrae Street (John Street to Dead End) | — |
| missing-geometry | copp-mctaggart-lane-from-dickens-street-to-dead-end | No source has a line for McTaggart Lane (Dickens Street to Dead End) | — |
| missing-geometry | copp-rpa25-merton-street-from-bevan-street-brooke-street-to-bridport-street-cardigan-place | No source has a line for Merton Street (Bevan Street / Brooke Street to Bridport Street / Cardigan Place) | — |
| missing-geometry | copp-rpa25-merton-street-from-bridport-street-cardigan-place-to-ogrady-street | No source has a line for Merton Street (Bridport Street / Cardigan Place to O'Grady Street) | — |
| missing-geometry | copp-rpa25-merton-street-from-finlay-street-to-little-finlay-street | No source has a line for Merton Street (Finlay Street to Little Finlay Street) | — |
| missing-geometry | copp-rpa25-merton-street-from-little-ogrady-street-to-finlay-street | No source has a line for Merton Street (Little O'Grady Street to Finlay Street) | — |
| missing-geometry | copp-rpa25-merton-street-from-ogrady-street-to-little-ogrady-street | No source has a line for Merton Street (O'Grady Street to Little O'Grady Street) | — |
| missing-geometry | copp-middleton-lane-from-dorcas-to-dead-end | No source has a line for Middleton Lane (Dorcas Street to Dead End) | — |
| missing-geometry | copp-millers-lane-from-park-to-kings | No source has a line for Millers Lane (Park Street to Kings Place) | — |
| missing-geometry | copp-mitford-street-from-austin-avenue-to-glen-huntly-road | No source has a line for Mitford Street (Austin Avenue to Glen Huntly Road) | — |
| missing-geometry | copp-mitford-street-from-barkly-street-to-mitford-place | No source has a line for Mitford Street (Barkly Street to Mitford Place) | — |
| missing-geometry | copp-mitford-street-from-byron-street-to-john-street | No source has a line for Mitford Street (Byron Street to John Street) | — |
| missing-geometry | copp-mitford-street-from-clarke-street-to-byron-street | No source has a line for Mitford Street (Clarke Street to Byron Street) | — |
| missing-geometry | copp-mitford-street-from-dickens-street-to-southey-street | No source has a line for Mitford Street (Dickens Street to Southey Street) | — |
| missing-geometry | copp-mitford-street-from-gordon-avenue-to-clarke-street | No source has a line for Mitford Street (Gordon Avenue to Clarke Street) | — |
| missing-geometry | copp-mitford-street-from-john-street-to-keats-street | No source has a line for Mitford Street (John Street to Keats Street) | — |
| missing-geometry | copp-mitford-street-from-keats-street-to-rothesay-avenue | No source has a line for Mitford Street (Keats Street to Rothesay Avenue) | — |
| missing-geometry | copp-mitford-street-from-milton-street-to-gordon-avenue | No source has a line for Mitford Street (Milton Street to Gordon Avenue) | — |
| missing-geometry | copp-mitford-street-from-mitford-place-to-dickens-street | No source has a line for Mitford Street (Mitford Place to Dickens Street) | — |
| missing-geometry | copp-mitford-street-from-poets-grove-to-austin-avenue | No source has a line for Mitford Street (Poets Grove to Austin Avenue) | — |
| missing-geometry | copp-mitford-street-from-rothesay-avenue-to-poets-grove | No source has a line for Mitford Street (Rothesay Avenue to Poets Grove) | — |
| missing-geometry | copp-mitford-street-from-southey-street-to-milton-street | No source has a line for Mitford Street (Southey Street to Milton Street) | — |
| missing-geometry | copp-rpa25-montague-street-from-bevan-street-to-bridport-street | No source has a line for Montague Street (Bevan Street to Bridport Street) | — |
| missing-geometry | copp-rpa25-montague-street-from-bridport-street-to-dundas-place | No source has a line for Montague Street (Bridport Street to Dundas Place) | — |
| missing-geometry | copp-rpa25-montague-street-from-dundas-place-to-ogrady-street | No source has a line for Montague Street (Dundas Place to O'Grady Street) | — |
| missing-geometry | copp-rpa25-montague-street-from-finlay-street-to-kerferd-road | No source has a line for Montague Street (Finlay Street to Kerferd Road) | — |
| missing-geometry | copp-rpa25-montague-street-from-little-ogrady-street-to-finlay-street | No source has a line for Montague Street (Little O'Grady Street to Finlay Street) | — |
| missing-geometry | copp-rpa25-montague-street-from-ogrady-street-to-little-ogrady-street | No source has a line for Montague Street (O'Grady Street to Little O'Grady Street) | — |
| missing-geometry | copp-moodie-place-from-dead-end-to-octavia-street | No source has a line for Moodie Place (Dead End to Octavia Street) | — |
| missing-geometry | copp-moore-street-from-byron-street-to-dead-end | No source has a line for Moore Street (Byron Street to Dead End) | — |
| missing-geometry | copp-rpa25-moubray-street-from-bridport-street-west-to-withers-street | No source has a line for Moubray Street (Bridport Street West to Withers Street) | — |
| missing-geometry | copp-rpa25-moubray-street-from-cardigan-place-to-greig-street | No source has a line for Moubray Street (Cardigan Place to Greig Street) | — |
| missing-geometry | copp-rpa25-moubray-street-from-greig-street-to-bridport-street-west | No source has a line for Moubray Street (Greig Street to Bridport Street West) | — |
| missing-geometry | copp-rpa25-moubray-street-from-little-ogrady-street-to-finlay-street | No source has a line for Moubray Street (Little O'Grady Street to Finlay Street) | — |
| missing-geometry | copp-rpa25-moubray-street-from-ogrady-street-to-little-ogrady-street | No source has a line for Moubray Street (O'Grady Street to Little O'Grady Street) | — |
| missing-geometry | copp-rpa25-moubray-street-from-victoria-avenue-to-ogrady-street | No source has a line for Moubray Street (Victoria Avenue to O'Grady Street) | — |
| missing-geometry | copp-rpa25-moubray-street-from-withers-street-to-victoria-avenue | No source has a line for Moubray Street (Withers Street to Victoria Avenue) | — |
| missing-geometry | copp-normandy-road-from-glen-huntly-road-to-ormond-esplanade | No source has a line for Normandy Road (Glen Huntly Road to Ormond Esplanade) | — |
| missing-geometry | copp-palmerston-crescent-from-kings-to-kings | No source has a line for Palmerston Crescent (Kings Place to Kings Way) | — |
| missing-geometry | copp-palmerston-crescent-from-palmerston-to-kings | No source has a line for Palmerston Crescent (Palmerston Place to Kings Place) | — |
| missing-geometry | copp-palmerston-crescent-from-park-to-palmerston | No source has a line for Palmerston Crescent (Park Street to Palmerston Place) | — |
| missing-geometry | copp-rpa25-philipson-street-from-ashworth-street-to-beaconsfield-parade | No source has a line for Philipson Street (Ashworth Street to Beaconsfield Parade) | — |
| missing-geometry | copp-rpa25-philipson-street-from-danks-street-to-ashworth-street | No source has a line for Philipson Street (Danks Street to Ashworth Street) | — |
| missing-geometry | copp-rpa25-philipson-street-from-little-page-street-to-danks-street | No source has a line for Philipson Street (Little Page Street to Danks Street) | — |
| missing-geometry | copp-rpa25-philipson-street-from-page-street-to-little-page-street | No source has a line for Philipson Street (Page Street to Little Page Street) | — |
| missing-geometry | copp-rpa25-philipson-street-from-richardson-street-to-dinsdale-street | No source has a line for Philipson Street (Richardson Street to Dinsdale Street) | — |
| missing-geometry | copp-rpa25-pickles-street-from-danks-street-to-reed-street | No source has a line for Pickles Street (Danks Street to Reed Street) | — |
| missing-geometry | copp-rpa25-pickles-street-from-graham-street-to-danks-street | No source has a line for Pickles Street (Graham Street to Danks Street) | — |
| missing-geometry | copp-rpa25-pickles-street-from-reed-street-to-cameron-place | No source has a line for Pickles Street (Reed Street to Cameron Place) | — |
| missing-geometry | copp-rpa25-pickles-street-from-rpa-25-northern-boundary-south-of-richardson-street-to-graham-street | No source has a line for Pickles Street (RPA 25 northern boundary (south of Richardson Street) to Graham Street) | — |
| missing-geometry | copp-pine-avenue-from-ormond-road-to-ormond-esplanade | No source has a line for Pine Avenue (Ormond Road to Ormond Esplanade) | — |
| missing-geometry | copp-point-ormond-road-from-point-ormond-avenue-to-south-end | No source has a line for Point Ormond Road (Point Ormond Avenue to South End) | — |
| missing-geometry | copp-post-office-place-from-dead-end-to-inkerman-street | No source has a line for Post Office Place (Dead End to Inkerman Street) | — |
| missing-geometry | copp-pumpkin-lane-from-blessington-street-to-dead-end | No source has a line for Pumpkin Lane (Blessington Street to Dead End) | — |
| missing-geometry | copp-pumpkin-lane-from-chaucer-street-to-blessington-street | No source has a line for Pumpkin Lane (Chaucer Street to Blessington Street) | — |
| missing-geometry | copp-queens-lane-from-arthur-to-leopold | No source has a line for Queens Lane (Arthur Street to Leopold Street) | — |
| missing-geometry | copp-queens-lane-from-bowen-to-kings | No source has a line for Queens Lane (Bowen Crescent to Kings Way) | — |
| missing-geometry | copp-queens-lane-from-kings-to-arthur | No source has a line for Queens Lane (Kings Way to Arthur Street) | — |
| missing-geometry | copp-queens-lane-from-leopold-to-louise | No source has a line for Queens Lane (Leopold Street to Louise Street) | — |
| missing-geometry | copp-queens-lane-from-louise-to-hanna | No source has a line for Queens Lane (Louise Street to Hanna Street) | — |
| missing-geometry | copp-queens-road-from-arthur-to-leopold | No source has a line for Queens Road (Arthur Street to Leopold Street) | — |
| missing-geometry | copp-queens-road-from-bowen-to-kings | No source has a line for Queens Road (Bowen Crescent to Kings Way) | — |
| missing-geometry | copp-queens-road-from-kings-to-arthur | No source has a line for Queens Road (Kings Way to Arthur Street) | — |
| missing-geometry | copp-queens-road-from-leopold-to-louise | No source has a line for Queens Road (Leopold Street to Louise Street) | — |
| missing-geometry | copp-queens-road-from-louise-to-hanna | No source has a line for Queens Road (Louise Street to Hanna Street) | — |
| missing-geometry | copp-robertson-avenue-from-wellington-street-to-octavia-street | No source has a line for Robertson Avenue (Wellington Street to Octavia Street) | — |
| missing-geometry | copp-rosamond-bothwell-woodstock | No source has a line for Rosamond Street (Bothwell Street to Woodstock Street) | — |
| missing-geometry | copp-rosetti-lane-from-shelley-street-to-dante-lane | No source has a line for Rosetti Lane (Shelley Street to Dante Lane) | — |
| missing-geometry | copp-ruskin-street-from-dante-lane-to-glen-huntly-road | No source has a line for Ruskin Street (Dante Lane to Glen Huntly Road) | — |
| missing-geometry | copp-ruskin-street-from-dickens-street-to-milton-street | No source has a line for Ruskin Street (Dickens Street to Milton Street) | — |
| missing-geometry | copp-ruskin-street-from-elster-creek-to-shelley-street | No source has a line for Ruskin Street (Elster Creek to Shelley Street) | — |
| missing-geometry | copp-ruskin-street-from-meredith-street-to-elster-creek | No source has a line for Ruskin Street (Meredith Street to Elster Creek) | — |
| missing-geometry | copp-ruskin-street-from-milton-street-to-meredith-street | No source has a line for Ruskin Street (Milton Street to Meredith Street) | — |
| missing-geometry | copp-ruskin-street-from-shelley-street-to-dante-lane | No source has a line for Ruskin Street (Shelley Street to Dante Lane) | — |
| missing-geometry | copp-selwyn-avenue-from-ormond-road-to-ormond-esplanade | No source has a line for Selwyn Avenue (Ormond Road to Ormond Esplanade) | — |
| missing-geometry | copp-southey-grove-from-southey-street-to-dead-end | No source has a line for Southey Grove (Southey Street to Dead End) | — |
| missing-geometry | copp-southey-street-from-avoca-avenue-to-dryden-street | No source has a line for Southey Street (Avoca Avenue to Dryden Street) | — |
| missing-geometry | copp-southey-street-from-clarke-street-to-byron-street | No source has a line for Southey Street (Clarke Street to Byron Street) | — |
| missing-geometry | copp-southey-street-from-dryden-street-to-milton-street | No source has a line for Southey Street (Dryden Street to Milton Street) | — |
| missing-geometry | copp-southey-street-from-gordon-avenue-to-lindsay-avenue | No source has a line for Southey Street (Gordon Avenue to Lindsay Avenue) | — |
| missing-geometry | copp-southey-street-from-lindsay-avenue-to-clarke-street | No source has a line for Southey Street (Lindsay Avenue to Clarke Street) | — |
| missing-geometry | copp-southey-street-from-milton-street-to-southey-grove | No source has a line for Southey Street (Milton Street to Southey Grove) | — |
| missing-geometry | copp-southey-street-from-mitford-street-to-avoca-avenue | No source has a line for Southey Street (Mitford Street to Avoca Avenue) | — |
| missing-geometry | copp-southey-street-from-southey-court-to-gordon-avenue | No source has a line for Southey Street (Southey Court to Gordon Avenue) | — |
| missing-geometry | copp-southey-street-from-southey-grove-to-southey-court | No source has a line for Southey Street (Southey Grove to Southey Court) | — |
| missing-geometry | copp-spenser-street-from-blessington-street-to-chaucer-street | No source has a line for Spenser Street (Blessington Street to Chaucer Street) | — |
| missing-geometry | copp-spenser-street-from-shakespeare-grove-to-blessington-street | No source has a line for Spenser Street (Shakespeare Grove to Blessington Street) | — |
| missing-geometry | copp-st-kilda-road-from-alma-road-to-somerset-street | No source has a line for St Kilda Road (Alma Road to Somerset Street) | — |
| missing-geometry | copp-st-kilda-road-from-charnwood-crescent-to-alma-road | No source has a line for St Kilda Road (Charnwood Crescent to Alma Road) | — |
| missing-geometry | copp-st-kilda-road-from-charnwood-road-to-charnwood-crescent | No source has a line for St Kilda Road (Charnwood Road to Charnwood Crescent) | — |
| missing-geometry | copp-st-kilda-road-from-farmer-street-to-inkerman-street | No source has a line for St Kilda Road (Farmer Street to Inkerman Street) | — |
| missing-geometry | copp-st-kilda-road-from-octavia-street-to-charnwood-road | No source has a line for St Kilda Road (Octavia Street to Charnwood Road) | — |
| missing-geometry | copp-st-kilda-road-from-phoenix-lane-to-octavia-street | No source has a line for St Kilda Road (Phoenix Lane to Octavia Street) | — |
| missing-geometry | copp-st-kilda-road-from-pummeroy-lane-to-argyle-street | No source has a line for St Kilda Road (Pummeroy Lane to Argyle Street) | — |
| missing-geometry | copp-st-kilda-road-from-seekers-way-to-wellington-street | No source has a line for St Kilda Road (Seekers Way to Wellington Street) | — |
| missing-geometry | copp-st-kilda-road-from-somerset-street-to-pummeroy-lane | No source has a line for St Kilda Road (Somerset Street to Pummeroy Lane) | — |
| missing-geometry | copp-st-kilda-road-from-wellington-street-to-phoenix-lane | No source has a line for St Kilda Road (Wellington Street to Phoenix Lane) | — |
| missing-geometry | copp-st-kilda-street-from-tennyson-street-to-glen-huntly-road | No source has a line for St Kilda Street (Tennyson Street to Glen Huntly Road) | — |
| missing-geometry | copp-steele-avenue-from-argyle-street-to-henryville-street | No source has a line for Steele Avenue (Argyle Street to Henryville Street) | — |
| missing-geometry | copp-tennyson-street-from-austin-avenue-to-coleridge-street | No source has a line for Tennyson Street (Austin Avenue to Coleridge Street) | — |
| missing-geometry | copp-tennyson-street-from-avoca-avenue-to-milton-street | No source has a line for Tennyson Street (Avoca Avenue to Milton Street) | — |
| missing-geometry | copp-tennyson-street-from-blessington-street-to-bundalohn-court | No source has a line for Tennyson Street (Blessington Street to Bundalohn Court) | — |
| missing-geometry | copp-tennyson-street-from-bundalohn-court-to-mozart-street | No source has a line for Tennyson Street (Bundalohn Court to Mozart Street) | — |
| missing-geometry | copp-tennyson-street-from-burns-street-to-st-kilda-street | No source has a line for Tennyson Street (Burns Street to St Kilda Street) | — |
| missing-geometry | copp-tennyson-street-from-byron-street-to-john-street | No source has a line for Tennyson Street (Byron Street to John Street) | — |
| missing-geometry | copp-tennyson-street-from-coleridge-street-to-daley-street | No source has a line for Tennyson Street (Coleridge Street to Daley Street) | — |
| missing-geometry | copp-tennyson-street-from-daley-street-to-burns-street | No source has a line for Tennyson Street (Daley Street to Burns Street) | — |
| missing-geometry | copp-tennyson-street-from-dickens-street-to-hennessy-avenue | No source has a line for Tennyson Street (Dickens Street to Hennessy Avenue) | — |
| missing-geometry | copp-tennyson-street-from-hartpury-avenue-to-mason-avenue | No source has a line for Tennyson Street (Hartpury Avenue to Mason Avenue) | — |
| missing-geometry | copp-tennyson-street-from-hennessy-avenue-to-avoca-avenue | No source has a line for Tennyson Street (Hennessy Avenue to Avoca Avenue) | — |
| missing-geometry | copp-tennyson-street-from-john-street-to-rothesay-avenue | No source has a line for Tennyson Street (John Street to Rothesay Avenue) | — |
| missing-geometry | copp-tennyson-street-from-kendall-street-to-austin-avenue | No source has a line for Tennyson Street (Kendall Street to Austin Avenue) | — |
| missing-geometry | copp-tennyson-street-from-mason-avenue-to-byron-street | No source has a line for Tennyson Street (Mason Avenue to Byron Street) | — |
| missing-geometry | copp-tennyson-street-from-milton-street-to-hartpury-avenue | No source has a line for Tennyson Street (Milton Street to Hartpury Avenue) | — |
| missing-geometry | copp-tennyson-street-from-mozart-street-to-dickens-street | No source has a line for Tennyson Street (Mozart Street to Dickens Street) | — |
| missing-geometry | copp-tennyson-street-from-poets-grove-to-kendall-street | No source has a line for Tennyson Street (Poets Grove to Kendall Street) | — |
| missing-geometry | copp-tennyson-street-from-rothesay-avenue-to-scott-street | No source has a line for Tennyson Street (Rothesay Avenue to Scott Street) | — |
| missing-geometry | copp-tennyson-street-from-scott-street-to-poets-grove | No source has a line for Tennyson Street (Scott Street to Poets Grove) | — |
| missing-geometry | copp-tennyson-street-from-st-kilda-street-to-south-end | No source has a line for Tennyson Street (St Kilda Street to South End) | — |
| missing-geometry | copp-tilly-lane-from-dante-lane-to-glen-huntly-road | No source has a line for Tilly Lane (Dante Lane to Glen Huntly Road) | — |
| missing-geometry | copp-tilly-lane-from-shelley-street-to-dante-lane | No source has a line for Tilly Lane (Shelley Street to Dante Lane) | — |
| missing-geometry | copp-tiuna-grove-from-ormond-road-to-ormond-esplanade | No source has a line for Tiuna Grove (Ormond Road to Ormond Esplanade) | — |
| missing-geometry | copp-upton-road-from-queens-way-to-wellington-street | No source has a line for Upton Road (Queens Way to Wellington Street) | — |
| missing-geometry | copp-rpa25-victoria-avenue-from-barrett-street-dinsdale-street-to-richardson-street | No source has a line for Victoria Avenue (Barrett Street / Dinsdale Street to Richardson Street) | — |
| missing-geometry | copp-rpa25-victoria-avenue-from-beaconsfield-parade-to-reed-street | No source has a line for Victoria Avenue (Beaconsfield Parade to Reed Street) | — |
| missing-geometry | copp-rpa25-victoria-avenue-from-danks-street-to-graham-street-little-page-street | No source has a line for Victoria Avenue (Danks Street to Graham Street / Little Page Street) | — |
| missing-geometry | copp-rpa25-victoria-avenue-from-graham-street-little-page-street-to-little-graham-street-page-street | No source has a line for Victoria Avenue (Graham Street / Little Page Street to Little Graham Street / Page Street) | — |
| missing-geometry | copp-rpa25-victoria-avenue-from-little-graham-street-page-street-to-barrett-street-dinsdale-street | No source has a line for Victoria Avenue (Little Graham Street / Page Street to Barrett Street / Dinsdale Street) | — |
| missing-geometry | copp-rpa25-victoria-avenue-from-moubray-street-to-victoria-lane | No source has a line for Victoria Avenue (Moubray Street to Victoria Lane) | — |
| missing-geometry | copp-rpa25-victoria-avenue-from-ogrady-street-to-moubray-street | No source has a line for Victoria Avenue (O'Grady Street to Moubray Street) | — |
| missing-geometry | copp-rpa25-victoria-avenue-from-reed-street-to-danks-street | No source has a line for Victoria Avenue (Reed Street to Danks Street) | — |
| missing-geometry | copp-rpa25-victoria-avenue-from-victoria-lane-to-cardigan-place-bridport-street | No source has a line for Victoria Avenue (Victoria Lane to Cardigan Place / Bridport Street) | — |
| missing-geometry | copp-wells-street-from-bank-to-little-bank | No source has a line for Wells Street (Bank Street to Little Bank Street) | — |
| missing-geometry | copp-wells-street-from-dorcas-to-bank | No source has a line for Wells Street (Dorcas Street to Bank Street) | — |
| missing-geometry | copp-wells-street-from-little-bank-to-park | No source has a line for Wells Street (Little Bank Street to Park Street) | — |
| missing-geometry | copp-229574 | No source has a line for Whiteman Street (City Road to Cecil Street) | — |
| missing-geometry | copp-230417 | No source has a line for Whiteman Street (Douglas Street to City Road) | — |
| missing-geometry | copp-wilkinson-lane-from-may-street-to-dead-end | No source has a line for Wilkinson Lane (May Street to Dead End) | — |
| missing-geometry | copp-wilton-grove-from-glen-huntly-road-to-taggart-lane | No source has a line for Wilton Grove (Glen Huntly Road to Taggart Lane) | — |
| missing-geometry | copp-wilton-grove-from-taggart-lane-to-south-end | No source has a line for Wilton Grove (Taggart Lane to South End) | — |
| missing-geometry | copp-rpa25-withers-street-from-danks-street-to-graham-street | No source has a line for Withers Street (Danks Street to Graham Street) | — |
| missing-geometry | copp-rpa25-withers-street-from-graham-street-to-little-graham-street | No source has a line for Withers Street (Graham Street to Little Graham Street) | — |
| missing-geometry | copp-rpa25-withers-street-from-little-graham-street-to-barrett-street | No source has a line for Withers Street (Little Graham Street to Barrett Street) | — |
| missing-geometry | copp-rpa25-withers-street-from-reed-street-to-danks-street | No source has a line for Withers Street (Reed Street to Danks Street) | — |
| missing-geometry | copp-rpa25-withers-street-from-richardson-street-to-little-withers-street | No source has a line for Withers Street (Richardson Street to Little Withers Street) | — |
| missing-geometry | copp-albert-street-from-carlisle-street-to-acland-street | No source has a line for Albert Street (Carlisle Street to Acland Street) | — |
| missing-geometry | copp-alfriston-street-from-hartpury-avenue-to-brighton-road | No source has a line for Alfriston Street (Hartpury Avenue to Brighton Road) | — |
| missing-geometry | copp-alma-grove-from-odessa-street-to-dead-end | No source has a line for Alma Grove (Odessa Street to Dead End) | — |
| missing-geometry | copp-alma-road-from-alma-place-to-charnwood-crescent | No source has a line for Alma Road (Alma Place to Charnwood Crescent) | — |
| missing-geometry | copp-alma-road-from-charnwood-crescent-to-lambeth-place | No source has a line for Alma Road (Charnwood Crescent to Lambeth Place) | — |
| missing-geometry | copp-alma-road-from-crimea-street-to-odessa-street | No source has a line for Alma Road (Crimea Street to Odessa Street) | — |
| missing-geometry | copp-alma-road-from-lambeth-place-to-crimea-street | No source has a line for Alma Road (Lambeth Place to Crimea Street) | — |
| missing-geometry | copp-alma-road-from-odessa-street-to-chapel-street | No source has a line for Alma Road (Odessa Street to Chapel Street) | — |
| missing-geometry | copp-alma-road-from-st-kilda-road-to-alma-place | No source has a line for Alma Road (St Kilda Road to Alma Place) | — |
| missing-geometry | copp-argyle-street-from-frampton-street-to-lambeth-place | No source has a line for Argyle Street (Frampton Street to Lambeth Place) | — |
| missing-geometry | copp-argyle-street-from-lambeth-place-to-marriott-street | No source has a line for Argyle Street (Lambeth Place to Marriott Street) | — |
| missing-geometry | copp-argyle-street-from-marriott-street-to-odessa-street | No source has a line for Argyle Street (Marriott Street to Odessa Street) | — |
| missing-geometry | copp-argyle-street-from-odessa-street-to-steele-avenue | No source has a line for Argyle Street (Odessa Street to Steele Avenue) | — |
| missing-geometry | copp-argyle-street-from-st-kilda-road-to-frampton-street | No source has a line for Argyle Street (St Kilda Road to Frampton Street) | — |
| missing-geometry | copp-argyle-street-from-steele-avenue-to-chapel-street | No source has a line for Argyle Street (Steele Avenue to Chapel Street) | — |
| missing-geometry | copp-rpa25-ashworth-street-from-bleakhouse-lane-to-philipson-street | No source has a line for Ashworth Street (Bleakhouse Lane to Philipson Street) | — |
| missing-geometry | copp-rpa25-ashworth-street-from-philipson-street-to-kerferd-road | No source has a line for Ashworth Street (Philipson Street to Kerferd Road) | — |
| missing-geometry | copp-austin-avenue-from-mitford-street-to-tennyson-street | No source has a line for Austin Avenue (Mitford Street to Tennyson Street) | — |
| missing-geometry | copp-avoca-avenue-from-avoca-court-to-tennyson-street | No source has a line for Avoca Avenue (Avoca Court to Tennyson Street) | — |
| missing-geometry | copp-avoca-avenue-from-southey-street-to-avoca-court | No source has a line for Avoca Avenue (Southey Street to Avoca Court) | — |
| missing-geometry | copp-23031 | No source has a line for Bank Street (Kings Way to Wells Street) | — |
| missing-geometry | copp-rpa25-barrett-street-from-foote-street-to-withers-street | No source has a line for Barrett Street (Foote Street to Withers Street) | — |
| missing-geometry | copp-rpa25-barrett-street-from-withers-street-to-victoria-avenue | No source has a line for Barrett Street (Withers Street to Victoria Avenue) | — |
| missing-geometry | copp-rpa25-beaconsfield-parade-from-foote-street-to-withers-street | No source has a line for Beaconsfield Parade (Foote Street to Withers Street) | — |
| missing-geometry | copp-rpa25-beaconsfield-parade-from-philipson-street-to-kerferd-road | No source has a line for Beaconsfield Parade (Philipson Street to Kerferd Road) | — |
| missing-geometry | copp-rpa25-beaconsfield-parade-from-rpa-25-western-boundary-to-foote-street | No source has a line for Beaconsfield Parade (RPA 25 western boundary to Foote Street) | — |
| missing-geometry | copp-rpa25-beaconsfield-parade-from-victoria-avenue-to-philipson-street | No source has a line for Beaconsfield Parade (Victoria Avenue to Philipson Street) | — |
| missing-geometry | copp-rpa25-beaconsfield-parade-from-withers-street-to-victoria-avenue | No source has a line for Beaconsfield Parade (Withers Street to Victoria Avenue) | — |
| missing-geometry | copp-belford-street-from-acland-street-to-barkly-street | No source has a line for Belford Street (Acland Street to Barkly Street) | — |
| missing-geometry | copp-blessington-street-from-barkly-street-to-herbert-street | No source has a line for Blessington Street (Barkly Street to Herbert Street) | — |
| missing-geometry | copp-blessington-street-from-blessington-court-to-spenser-street | No source has a line for Blessington Street (Blessington Court to Spenser Street) | — |
| missing-geometry | copp-blessington-street-from-blessington-way-to-irymple-avenue | No source has a line for Blessington Street (Blessington Way to Irymple Avenue) | — |
| missing-geometry | copp-blessington-street-from-chaucer-street-to-pumpkin-lane | No source has a line for Blessington Street (Chaucer Street to Pumpkin Lane) | — |
| missing-geometry | copp-blessington-street-from-foster-street-to-tennyson-street | No source has a line for Blessington Street (Foster Street to Tennyson Street) | — |
| missing-geometry | copp-blessington-street-from-herbert-street-to-foster-street | No source has a line for Blessington Street (Herbert Street to Foster Street) | — |
| missing-geometry | copp-blessington-street-from-irymple-avenue-to-brighton-road | No source has a line for Blessington Street (Irymple Avenue to Brighton Road) | — |
| missing-geometry | copp-blessington-street-from-marine-parade-to-blessington-court | No source has a line for Blessington Street (Marine Parade to Blessington Court) | — |
| missing-geometry | copp-blessington-street-from-pumpkin-lane-to-barkly-street | No source has a line for Blessington Street (Pumpkin Lane to Barkly Street) | — |
| missing-geometry | copp-blessington-street-from-smith-street-to-blessington-way | No source has a line for Blessington Street (Smith Street to Blessington Way) | — |
| missing-geometry | copp-blessington-street-from-spenser-street-to-chaucer-street | No source has a line for Blessington Street (Spenser Street to Chaucer Street) | — |
| missing-geometry | copp-blessington-street-from-tennyson-street-to-smith-street | No source has a line for Blessington Street (Tennyson Street to Smith Street) | — |
| missing-geometry | copp-boollam-boollam-lane-from-glen-huntly-road-to-foam-street | No source has a line for Boollam Boollam Lane (Glen Huntly Road to Foam Street) | — |
| missing-geometry | copp-bowen-crescent-from-kings-to-queens | No source has a line for Bowen Crescent (Kings Way to Queens Road) | — |
| missing-geometry | copp-bowen-crescent-from-queens-to-st-kilda | No source has a line for Bowen Crescent (Queens Lane to St Kilda Road) | — |
| missing-geometry | copp-bowen-crescent-from-queens-to-queens | No source has a line for Bowen Crescent (Queens Road to Queens Lane) | — |
| missing-geometry | copp-rpa25-bridport-street-from-faussett-street-to-montague-street | No source has a line for Bridport Street (Faussett Street to Montague Street) | — |
| missing-geometry | copp-rpa25-bridport-street-from-madden-street-to-ferrars-street | No source has a line for Bridport Street (Madden Street to Ferrars Street) | — |
| missing-geometry | copp-rpa25-bridport-street-from-montague-street-to-madden-street | No source has a line for Bridport Street (Montague Street to Madden Street) | — |
| missing-geometry | copp-rpa25-bridport-street-from-victoria-avenue-cardigan-place-to-faussett-street | No source has a line for Bridport Street (Victoria Avenue / Cardigan Place to Faussett Street) | — |
| missing-geometry | copp-rpa25-bridport-street-west-from-durham-street-to-smith-street | No source has a line for Bridport Street West (Durham Street to Smith Street) | — |
| missing-geometry | copp-rpa25-bridport-street-west-from-richardson-street-to-durham-street | No source has a line for Bridport Street West (Richardson Street to Durham Street) | — |
| missing-geometry | copp-rpa25-bridport-street-west-from-smith-street-to-moubray-street | No source has a line for Bridport Street West (Smith Street to Moubray Street) | — |
| missing-geometry | copp-bundalohn-court-from-tennyson-street-to-dead-end | No source has a line for Bundalohn Court (Tennyson Street to Dead End) | — |
| missing-geometry | copp-burns-street-from-tennyson-street-to-brighton-road | No source has a line for Burns Street (Tennyson Street to Brighton Road) | — |
| missing-geometry | copp-byron-street-from-broadway-to-goldsmith-street | No source has a line for Byron Street (Broadway to Goldsmith Street) | — |
| missing-geometry | copp-byron-street-from-cyril-street-to-brighton-road | No source has a line for Byron Street (Cyril Street to Brighton Road) | — |
| missing-geometry | copp-byron-street-from-goldsmith-street-to-mitford-street | No source has a line for Byron Street (Goldsmith Street to Mitford Street) | — |
| missing-geometry | copp-byron-street-from-mitford-street-to-southey-street | No source has a line for Byron Street (Mitford Street to Southey Street) | — |
| missing-geometry | copp-byron-street-from-moore-street-to-cyril-street | No source has a line for Byron Street (Moore Street to Cyril Street) | — |
| missing-geometry | copp-byron-street-from-southey-street-to-tennyson-street | No source has a line for Byron Street (Southey Street to Tennyson Street) | — |
| missing-geometry | copp-byron-street-from-tennyson-street-to-moore-street | No source has a line for Byron Street (Tennyson Street to Moore Street) | — |
| missing-geometry | copp-rpa25-cardigan-place-from-moubray-street-to-victoria-avenue-bridport-street | No source has a line for Cardigan Place (Moubray Street to Victoria Avenue / Bridport Street) | — |
| missing-geometry | copp-charlotte-place-from-dead-end-to-chapel-street | No source has a line for Charlotte Place (Dead End to Chapel Street) | — |
| missing-geometry | copp-charnwood-crescent-from-st-kilda-road-to-charnwood-grove | No source has a line for Charnwood Crescent (St Kilda Road to Charnwood Grove) | — |
| missing-geometry | copp-charnwood-road-from-charnwood-grove-to-crimea-street | No source has a line for Charnwood Road (Charnwood Grove to Crimea Street) | — |
| missing-geometry | copp-charnwood-road-from-st-kilda-road-to-charnwood-grove | No source has a line for Charnwood Road (St Kilda Road to Charnwood Grove) | — |
| missing-geometry | copp-cintra-avenue-from-dead-end-to-chapel-street | No source has a line for Cintra Avenue (Dead End to Chapel Street) | — |
| missing-geometry | copp-city-road-from-cecil-street-to-city-of-melbourne-boundary | No source has a line for City Road (Cecil Street to City of Melbourne boundary) | — |
| missing-geometry | copp-city-road-from-ferrars-street-to-whiteman-street | No source has a line for City Road (Ferrars Street to Whiteman Street) | — |
| missing-geometry | copp-city-road-from-whiteman-street-to-cecil-street | No source has a line for City Road (Whiteman Street to Cecil Street) | — |
| missing-geometry | copp-clarke-street-from-mitford-street-to-southey-street | No source has a line for Clarke Street (Mitford Street to Southey Street) | — |
| missing-geometry | copp-coleridge-street-from-tennyson-street-to-brighton-road | No source has a line for Coleridge Street (Tennyson Street to Brighton Road) | — |
| missing-geometry | copp-dairy-lane-from-byrne-avenue-to-west-end | No source has a line for Dairy Lane (Byrne Avenue to West End) | — |
| missing-geometry | copp-daley-street-from-glen-huntly-road-to-tennyson-street | No source has a line for Daley Street (Glen Huntly Road to Tennyson Street) | — |
| missing-geometry | copp-rpa25-danks-street-from-foote-street-to-withers-street | No source has a line for Danks Street (Foote Street to Withers Street) | — |
| missing-geometry | copp-rpa25-danks-street-from-philipson-street-to-kerferd-road | No source has a line for Danks Street (Philipson Street to Kerferd Road) | — |
| missing-geometry | copp-rpa25-danks-street-from-pickles-street-to-foote-street | No source has a line for Danks Street (Pickles Street to Foote Street) | — |
| missing-geometry | copp-rpa25-danks-street-from-victoria-avenue-to-philipson-street | No source has a line for Danks Street (Victoria Avenue to Philipson Street) | — |
| missing-geometry | copp-rpa25-danks-street-from-withers-street-to-victoria-avenue | No source has a line for Danks Street (Withers Street to Victoria Avenue) | — |
| missing-geometry | copp-dante-lane-from-addison-street-to-rosetti-lane | No source has a line for Dante Lane (Addison Street to Rosetti Lane) | — |
| missing-geometry | copp-dante-lane-from-broadway-to-goldsmith-street | No source has a line for Dante Lane (Broadway to Goldsmith Street) | — |
| missing-geometry | copp-dante-lane-from-rosetti-lane-to-ruskin-street | No source has a line for Dante Lane (Rosetti Lane to Ruskin Street) | — |
| missing-geometry | copp-dante-lane-from-ruskin-street-to-broadway | No source has a line for Dante Lane (Ruskin Street to Broadway) | — |
| missing-geometry | copp-dante-lane-from-tilly-lane-to-addison-street | No source has a line for Dante Lane (Tilly Lane to Addison Street) | — |
| missing-geometry | copp-dante-lane-from-west-end-to-tilly-lane | No source has a line for Dante Lane (West End to Tilly Lane) | — |
| missing-geometry | copp-dickens-street-from-addison-street-to-ruskin-street | No source has a line for Dickens Street (Addison Street to Ruskin Street) | — |
| missing-geometry | copp-dickens-street-from-baker-street-to-mctaggart-lane | No source has a line for Dickens Street (Baker Street to McTaggart Lane) | — |
| missing-geometry | copp-dickens-street-from-barkly-street-to-addison-street | No source has a line for Dickens Street (Barkly Street to Addison Street) | — |
| missing-geometry | copp-dickens-street-from-bay-view-street-to-herbert-street | No source has a line for Dickens Street (Bay View Street to Herbert Street) | — |
| missing-geometry | copp-dickens-street-from-garden-court-to-tennyson-street | No source has a line for Dickens Street (Garden Court to Tennyson Street) | — |
| missing-geometry | copp-dickens-street-from-herbert-street-to-garden-court | No source has a line for Dickens Street (Herbert Street to Garden Court) | — |
| missing-geometry | copp-dickens-street-from-hood-street-to-baker-street | No source has a line for Dickens Street (Hood Street to Baker Street) | — |
| missing-geometry | copp-dickens-street-from-marine-parade-to-hood-street | No source has a line for Dickens Street (Marine Parade to Hood Street) | — |
| missing-geometry | copp-dickens-street-from-mctaggart-lane-to-barkly-street | No source has a line for Dickens Street (McTaggart Lane to Barkly Street) | — |
| missing-geometry | copp-dickens-street-from-mitford-street-to-bay-view-street | No source has a line for Dickens Street (Mitford Street to Bay View Street) | — |
| missing-geometry | copp-dickens-street-from-ruskin-street-to-mitford-street | No source has a line for Dickens Street (Ruskin Street to Mitford Street) | — |
| missing-geometry | copp-dickens-street-from-tennyson-street-to-brighton-road | No source has a line for Dickens Street (Tennyson Street to Brighton Road) | — |
| missing-geometry | copp-rpa25-dinsdale-street-from-gatehouse-lane-to-philipson-street | No source has a line for Dinsdale Street (Gatehouse Lane to Philipson Street) | — |
| missing-geometry | copp-rpa25-dinsdale-street-from-philipson-street-to-kerferd-road | No source has a line for Dinsdale Street (Philipson Street to Kerferd Road) | — |
| missing-geometry | copp-rpa25-dinsdale-street-from-victoria-avenue-to-gatehouse-lane | No source has a line for Dinsdale Street (Victoria Avenue to Gatehouse Lane) | — |
| missing-geometry | copp-dorcas-street-from-coote-street-to-ferrars-street | No source has a line for Dorcas Street (Coote Street to Ferrars Street) | — |
| missing-geometry | copp-dorcas-street-from-imla-street-to-montague-street | No source has a line for Dorcas Street (Imla Street to Montague Street) | — |
| missing-geometry | copp-dorcas-street-from-montague-street-to-coote-street | No source has a line for Dorcas Street (Montague Street to Coote Street) | — |
| missing-geometry | copp-dorcas-street-from-pickles-street-to-imla-street | No source has a line for Dorcas Street (Pickles Street to Imla Street) | — |
| missing-geometry | copp-dryden-street-from-southey-street-to-browning-street | No source has a line for Dryden Street (Southey Street to Browning Street) | — |
| missing-geometry | copp-rpa25-dundas-place-from-dundas-lane-to-eastern-end-near-ferrars-street | No source has a line for Dundas Place (Dundas Lane to Eastern end (near Ferrars Street)) | — |
| missing-geometry | copp-rpa25-dundas-place-from-faussett-street-to-montague-street | No source has a line for Dundas Place (Faussett Street to Montague Street) | — |
| missing-geometry | copp-rpa25-dundas-place-from-montague-street-to-dundas-lane | No source has a line for Dundas Place (Montague Street to Dundas Lane) | — |
| missing-geometry | copp-rpa25-finlay-street-from-faussett-lane-to-montague-street | No source has a line for Finlay Street (Faussett Lane to Montague Street) | — |
| missing-geometry | copp-rpa25-finlay-street-from-merton-street-to-faussett-lane | No source has a line for Finlay Street (Merton Street to Faussett Lane) | — |
| missing-geometry | copp-rpa25-finlay-street-from-moubray-street-to-merton-street | No source has a line for Finlay Street (Moubray Street to Merton Street) | — |
| missing-geometry | copp-fiona-court-from-marriott-street-to-dead-end | No source has a line for Fiona Court (Marriott Street to Dead End) | — |
| missing-geometry | copp-foster-avenue-from-foster-street-to-dead-end | No source has a line for Foster Avenue (Foster Street to Dead End) | — |
| missing-geometry | copp-gladstone-street-from-boundary-to-montague | No source has a line for Gladstone Street (Boundary Street to Montague Street) | — |
| missing-geometry | copp-glen-huntly-road-from-addison-street-to-wilton-grove | No source has a line for Glen Huntly Road (Addison Street to Wilton Grove) | — |
| missing-geometry | copp-glen-huntly-road-from-barkly-street-to-tilly-lane | No source has a line for Glen Huntly Road (Barkly Street to Tilly Lane) | — |
| missing-geometry | copp-glen-huntly-road-from-boollam-boollam-lane-to-mitford-street | No source has a line for Glen Huntly Road (Boollam Boollam Lane to Mitford Street) | — |
| missing-geometry | copp-glen-huntly-road-from-broadway-to-ormond-road | No source has a line for Glen Huntly Road (Broadway to Ormond Road) | — |
| missing-geometry | copp-glen-huntly-road-from-daley-street-to-foam-street | No source has a line for Glen Huntly Road (Daley Street to Foam Street) | — |
| missing-geometry | copp-glen-huntly-road-from-elster-creek-to-boollam-boollam-lane | No source has a line for Glen Huntly Road (Elster Creek to Boollam Boollam Lane) | — |
| missing-geometry | copp-glen-huntly-road-from-foam-street-to-st-kilda-street | No source has a line for Glen Huntly Road (Foam Street to St Kilda Street) | — |
| missing-geometry | copp-glen-huntly-road-from-goldsmith-street-to-spray-street | No source has a line for Glen Huntly Road (Goldsmith Street to Spray Street) | — |
| missing-geometry | copp-glen-huntly-road-from-heaton-avenue-to-brighton-road | No source has a line for Glen Huntly Road (Heaton Avenue to Brighton Road) | — |
| missing-geometry | copp-glen-huntly-road-from-marine-parade-to-barkly-street | No source has a line for Glen Huntly Road (Marine Parade to Barkly Street) | — |
| missing-geometry | copp-glen-huntly-road-from-mitford-street-to-daley-street | No source has a line for Glen Huntly Road (Mitford Street to Daley Street) | — |
| missing-geometry | copp-glen-huntly-road-from-normandy-road-to-broadway | No source has a line for Glen Huntly Road (Normandy Road to Broadway) | — |
| missing-geometry | copp-glen-huntly-road-from-ormond-road-to-goldsmith-street | No source has a line for Glen Huntly Road (Ormond Road to Goldsmith Street) | — |
| missing-geometry | copp-glen-huntly-road-from-ruskin-street-to-normandy-road | No source has a line for Glen Huntly Road (Ruskin Street to Normandy Road) | — |
| missing-geometry | copp-glen-huntly-road-from-spray-street-to-elster-creek | No source has a line for Glen Huntly Road (Spray Street to Elster Creek) | — |
| missing-geometry | copp-glen-huntly-road-from-st-kilda-street-to-heaton-avenue | No source has a line for Glen Huntly Road (St Kilda Street to Heaton Avenue) | — |
| missing-geometry | copp-glen-huntly-road-from-tilly-lane-to-addison-street | No source has a line for Glen Huntly Road (Tilly Lane to Addison Street) | — |
| missing-geometry | copp-glen-huntly-road-from-wilton-grove-to-ruskin-street | No source has a line for Glen Huntly Road (Wilton Grove to Ruskin Street) | — |
| missing-geometry | copp-gordon-avenue-from-broadway-to-goldsmith-street | No source has a line for Gordon Avenue (Broadway to Goldsmith Street) | — |
| missing-geometry | copp-gordon-avenue-from-goldsmith-street-to-mitford-street | No source has a line for Gordon Avenue (Goldsmith Street to Mitford Street) | — |
| missing-geometry | copp-gordon-avenue-from-mitford-street-to-southey-street | No source has a line for Gordon Avenue (Mitford Street to Southey Street) | — |
| missing-geometry | copp-rpa25-graham-street-from-eastern-carriageway-end-lemnos-square-to-withers-street | No source has a line for Graham Street (Eastern carriageway end (Lemnos Square) to Withers Street) | — |
| missing-geometry | copp-rpa25-graham-street-from-pickles-street-to-western-carriageway-end-lemnos-square | No source has a line for Graham Street (Pickles Street to Western carriageway end (Lemnos Square)) | — |
| missing-geometry | copp-rpa25-graham-street-from-withers-street-to-victoria-avenue | No source has a line for Graham Street (Withers Street to Victoria Avenue) | — |
| missing-geometry | copp-rpa25-greig-street-from-richardson-street-to-durham-street | No source has a line for Greig Street (Richardson Street to Durham Street) | — |
| missing-geometry | copp-rpa25-greig-street-from-smith-street-to-moubray-street | No source has a line for Greig Street (Smith Street to Moubray Street) | — |
| missing-geometry | copp-hanna-street-from-queens-to-st-kilda | No source has a line for Hanna Street (Queens Lane to St Kilda Road) | — |
| missing-geometry | copp-hanna-street-from-queens-to-queens | No source has a line for Hanna Street (Queens Road to Queens Lane) | — |
| missing-geometry | copp-head-street-from-west-end-to-st-kilda-street | No source has a line for Head Street (West End to St Kilda Street) | — |
| missing-geometry | copp-heaton-avenue-from-glen-huntly-road-to-brighton-road | No source has a line for Heaton Avenue (Glen Huntly Road to Brighton Road) | — |
| missing-geometry | copp-hennessy-avenue-from-tennyson-street-to-wimbledon-avenue | No source has a line for Hennessy Avenue (Tennyson Street to Wimbledon Avenue) | — |
| missing-geometry | copp-hennessy-avenue-from-wimbledon-avenue-to-brighton-road | No source has a line for Hennessy Avenue (Wimbledon Avenue to Brighton Road) | — |
| missing-geometry | copp-horry-peacock-lane-from-vautier-street-to-dead-end | No source has a line for Horry Peacock Lane (Vautier Street to Dead End) | — |
| missing-geometry | copp-inkerman-street-from-bath-street-to-marriott-street | No source has a line for Inkerman Street (Bath Street to Marriott Street) | — |
| missing-geometry | copp-inkerman-street-from-henryville-street-to-chapel-street | No source has a line for Inkerman Street (Henryville Street to Chapel Street) | — |
| missing-geometry | copp-inkerman-street-from-marriott-street-to-henryville-street | No source has a line for Inkerman Street (Marriott Street to Henryville Street) | — |
| missing-geometry | copp-inkerman-street-from-post-office-place-to-bath-street | No source has a line for Inkerman Street (Post Office Place to Bath Street) | — |
| missing-geometry | copp-inkerman-street-from-st-kilda-road-to-post-office-place | No source has a line for Inkerman Street (St Kilda Road to Post Office Place) | — |
| missing-geometry | copp-irwell-street-from-acland-street-to-carlisle-street | No source has a line for Irwell Street (Acland Street to Carlisle Street) | — |
| missing-geometry | copp-john-street-from-greig-court-to-tennyson-street | No source has a line for John Street (Greig Court to Tennyson Street) | — |
| missing-geometry | copp-john-street-from-mccrae-street-to-greig-court | No source has a line for John Street (McCrae Street to Greig Court) | — |
| missing-geometry | copp-john-street-from-mitford-street-to-mccrae-street | No source has a line for John Street (Mitford Street to McCrae Street) | — |
| missing-geometry | copp-john-street-from-west-end-to-mitford-street | No source has a line for John Street (West End to Mitford Street) | — |
| missing-geometry | copp-joyce-street-from-kingsley-street-to-st-kilda-street | No source has a line for Joyce Street (Kingsley Street to St Kilda Street) | — |
| missing-geometry | copp-joyce-street-from-west-end-to-kingsley-street | No source has a line for Joyce Street (West End to Kingsley Street) | — |
| missing-geometry | copp-keats-street-from-mitford-street-to-dead-end | No source has a line for Keats Street (Mitford Street to Dead End) | — |
| missing-geometry | copp-kendall-street-from-james-place-to-brighton-road | No source has a line for Kendall Street (James Place to Brighton Road) | — |
| missing-geometry | copp-kendall-street-from-tennyson-street-to-james-place | No source has a line for Kendall Street (Tennyson Street to James Place) | — |
| missing-geometry | copp-rpa25-kerferd-place-from-kerferd-lane-to-kerferd-road | No source has a line for Kerferd Place (Kerferd Lane to Kerferd Road) | — |
| missing-geometry | copp-rpa25-kerferd-place-from-montague-lane-to-kerferd-lane | No source has a line for Kerferd Place (Montague Lane to Kerferd Lane) | — |
| missing-geometry | copp-rpa25-kerferd-place-from-montague-street-to-montague-lane | No source has a line for Kerferd Place (Montague Street to Montague Lane) | — |
| missing-geometry | copp-kings-place-from-kings-way-to-millers-lane | No source has a line for Kings Place (Kings Way to Millers Lane) | — |
| missing-geometry | copp-kings-way-from-albert-to-bowen | No source has a line for Kings Way (Albert Road to Bowen Crescent) | — |
| missing-geometry | copp-kings-way-from-bowen-to-queens | No source has a line for Kings Way (Bowen Crescent to Queens Road) | — |
| missing-geometry | copp-kings-way-from-cobden-to-palmerston | No source has a line for Kings Way (Cobden Street to Palmerston Crescent) | — |
| missing-geometry | copp-kings-way-from-kings-to-cobden | No source has a line for Kings Way (Kings Place to Cobden Street) | — |
| missing-geometry | copp-kings-way-from-palmerston-to-albert | No source has a line for Kings Way (Palmerston Crescent to Albert Road) | — |
| missing-geometry | copp-kings-way-from-park-to-kings | No source has a line for Kings Way (Park Street to Kings Place) | — |
| missing-geometry | copp-kings-way-from-queens-to-st-kilda | No source has a line for Kings Way (Queens Lane to St Kilda Road) | — |
| missing-geometry | copp-kings-way-from-queens-to-queens | No source has a line for Kings Way (Queens Road to Queens Lane) | — |
| missing-geometry | copp-kipling-street-from-dead-end-to-chapel-street | No source has a line for Kipling Street (Dead End to Chapel Street) | — |
| missing-geometry | copp-lawson-street-from-lytton-street-to-barkly-street | No source has a line for Lawson Street (Lytton Street to Barkly Street) | — |
| missing-geometry | copp-leopold-street-from-queens-to-st-kilda | No source has a line for Leopold Street (Queens Lane to St Kilda Road) | — |
| missing-geometry | copp-leopold-street-from-queens-to-queens | No source has a line for Leopold Street (Queens Road to Queens Lane) | — |
| missing-geometry | copp-lindsay-avenue-from-southey-street-to-dead-end | No source has a line for Lindsay Avenue (Southey Street to Dead End) | — |
| missing-geometry | copp-little-bank-street-from-wells-to-dead-end | No source has a line for Little Bank Street (Wells Street to Dead End) | — |
| missing-geometry | copp-rpa25-little-graham-street-from-withers-street-to-victoria-avenue | No source has a line for Little Graham Street (Withers Street to Victoria Avenue) | — |
| missing-geometry | copp-rpa25-little-ogrady-street-from-faussett-lane-to-montague-street | No source has a line for Little O'Grady Street (Faussett Lane to Montague Street) | — |
| missing-geometry | copp-rpa25-little-ogrady-street-from-merton-street-to-faussett-lane | No source has a line for Little O'Grady Street (Merton Street to Faussett Lane) | — |
| missing-geometry | copp-rpa25-little-ogrady-street-from-moubray-street-to-merton-street | No source has a line for Little O'Grady Street (Moubray Street to Merton Street) | — |
| missing-geometry | copp-rpa25-little-page-street-from-philipson-street-to-kerferd-road | No source has a line for Little Page Street (Philipson Street to Kerferd Road) | — |
| missing-geometry | copp-rpa25-little-page-street-from-victoria-avenue-to-philipson-street | No source has a line for Little Page Street (Victoria Avenue to Philipson Street) | — |
| missing-geometry | copp-louise-street-from-queens-to-st-kilda | No source has a line for Louise Street (Queens Lane to St Kilda Road) | — |
| missing-geometry | copp-louise-street-from-queens-to-queens | No source has a line for Louise Street (Queens Road to Queens Lane) | — |
| missing-geometry | copp-rpa25-madden-street-from-bridport-street-to-ferrars-street | No source has a line for Madden Street (Bridport Street to Ferrars Street) | — |
| missing-geometry | copp-marine-avenue-from-marine-parade-to-dead-end | No source has a line for Marine Avenue (Marine Parade to Dead End) | — |
| missing-geometry | copp-marlton-crescent-from-south-west-bend-to-south-east-bend | No source has a line for Marlton Crescent (South-west Bend to South-east Bend) | — |
| missing-geometry | copp-mason-avenue-from-tennyson-street-to-brighton-road | No source has a line for Mason Avenue (Tennyson Street to Brighton Road) | — |
| missing-geometry | copp-meredith-street-from-addison-street-to-ruskin-street | No source has a line for Meredith Street (Addison Street to Ruskin Street) | — |
| missing-geometry | copp-meredith-street-from-barkly-street-to-addison-street | No source has a line for Meredith Street (Barkly Street to Addison Street) | — |
| missing-geometry | copp-meredith-street-from-lytton-street-to-barkly-street | No source has a line for Meredith Street (Lytton Street to Barkly Street) | — |
| missing-geometry | copp-meredith-street-from-marine-parade-to-lytton-street | No source has a line for Meredith Street (Marine Parade to Lytton Street) | — |
| missing-geometry | copp-meredith-street-from-ruskin-street-to-broadway | No source has a line for Meredith Street (Ruskin Street to Broadway) | — |
| missing-geometry | copp-milton-street-from-addison-street-to-ruskin-street | No source has a line for Milton Street (Addison Street to Ruskin Street) | — |
| missing-geometry | copp-milton-street-from-barkly-street-to-addison-street | No source has a line for Milton Street (Barkly Street to Addison Street) | — |
| missing-geometry | copp-milton-street-from-browning-street-to-tennyson-street | No source has a line for Milton Street (Browning Street to Tennyson Street) | — |
| missing-geometry | copp-milton-street-from-hartpury-avenue-to-brighton-road | No source has a line for Milton Street (Hartpury Avenue to Brighton Road) | — |
| missing-geometry | copp-milton-street-from-mitford-street-to-southey-street | No source has a line for Milton Street (Mitford Street to Southey Street) | — |
| missing-geometry | copp-milton-street-from-ruskin-street-to-mitford-street | No source has a line for Milton Street (Ruskin Street to Mitford Street) | — |
| missing-geometry | copp-milton-street-from-southey-street-to-browning-street | No source has a line for Milton Street (Southey Street to Browning Street) | — |
| missing-geometry | copp-milton-street-from-tennyson-street-to-hartpury-avenue | No source has a line for Milton Street (Tennyson Street to Hartpury Avenue) | — |
| missing-geometry | copp-mitchell-street-from-foster-street-to-carlisle-street | No source has a line for Mitchell Street (Foster Street to Carlisle Street) | — |
| missing-geometry | copp-mitford-place-from-mitford-street-to-dead-end | No source has a line for Mitford Place (Mitford Street to Dead End) | — |
| missing-geometry | copp-mozart-street-from-tennyson-street-to-brighton-road | No source has a line for Mozart Street (Tennyson Street to Brighton Road) | — |
| missing-geometry | copp-rpa25-ogrady-street-from-faussett-street-to-montague-street | No source has a line for O'Grady Street (Faussett Street to Montague Street) | — |
| missing-geometry | copp-rpa25-ogrady-street-from-merton-street-to-faussett-street | No source has a line for O'Grady Street (Merton Street to Faussett Street) | — |
| missing-geometry | copp-rpa25-ogrady-street-from-moubray-street-to-merton-street | No source has a line for O'Grady Street (Moubray Street to Merton Street) | — |
| missing-geometry | copp-rpa25-ogrady-street-from-victoria-avenue-to-moubray-street | No source has a line for O'Grady Street (Victoria Avenue to Moubray Street) | — |
| missing-geometry | copp-octavia-street-from-moodie-place-to-crimea-street | No source has a line for Octavia Street (Moodie Place to Crimea Street) | — |
| missing-geometry | copp-octavia-street-from-robertson-avenue-to-moodie-place | No source has a line for Octavia Street (Robertson Avenue to Moodie Place) | — |
| missing-geometry | copp-octavia-street-from-st-kilda-road-to-robertson-avenue | No source has a line for Octavia Street (St Kilda Road to Robertson Avenue) | — |
| missing-geometry | copp-ormond-esplanade-from-barkly-street-to-bluff-avenue | No source has a line for Ormond Esplanade (Barkly Street to Bluff Avenue) | — |
| missing-geometry | copp-ormond-esplanade-from-beach-avenue-to-broadbent-lane | No source has a line for Ormond Esplanade (Beach Avenue to Broadbent Lane) | — |
| missing-geometry | copp-ormond-esplanade-from-bendigo-avenue-to-selwyn-avenue | No source has a line for Ormond Esplanade (Bendigo Avenue to Selwyn Avenue) | — |
| missing-geometry | copp-ormond-esplanade-from-bluff-avenue-to-normandy-road | No source has a line for Ormond Esplanade (Bluff Avenue to Normandy Road) | — |
| missing-geometry | copp-ormond-esplanade-from-broadbent-lane-to-vautier-street | No source has a line for Ormond Esplanade (Broadbent Lane to Vautier Street) | — |
| missing-geometry | copp-ormond-esplanade-from-docker-street-to-pine-avenue | No source has a line for Ormond Esplanade (Docker Street to Pine Avenue) | — |
| missing-geometry | copp-ormond-esplanade-from-foam-street-to-kingsley-street | No source has a line for Ormond Esplanade (Foam Street to Kingsley Street) | — |
| missing-geometry | copp-ormond-esplanade-from-glen-huntly-road-to-barkly-street | No source has a line for Ormond Esplanade (Glen Huntly Road to Barkly Street) | — |
| missing-geometry | copp-ormond-esplanade-from-kingsley-street-to-st-kilda-street | No source has a line for Ormond Esplanade (Kingsley Street to St Kilda Street) | — |
| missing-geometry | copp-ormond-esplanade-from-normandy-road-to-tiuna-grove | No source has a line for Ormond Esplanade (Normandy Road to Tiuna Grove) | — |
| missing-geometry | copp-ormond-esplanade-from-pine-avenue-to-foam-street | No source has a line for Ormond Esplanade (Pine Avenue to Foam Street) | — |
| missing-geometry | copp-ormond-esplanade-from-selwyn-avenue-to-beach-avenue | No source has a line for Ormond Esplanade (Selwyn Avenue to Beach Avenue) | — |
| missing-geometry | copp-ormond-esplanade-from-tiuna-grove-to-bendigo-avenue | No source has a line for Ormond Esplanade (Tiuna Grove to Bendigo Avenue) | — |
| missing-geometry | copp-ormond-esplanade-from-vautier-street-to-docker-street | No source has a line for Ormond Esplanade (Vautier Street to Docker Street) | — |
| missing-geometry | copp-ormond-road-from-beach-avenue-to-broadbent-lane | No source has a line for Ormond Road (Beach Avenue to Broadbent Lane) | — |
| missing-geometry | copp-ormond-road-from-bendigo-avenue-to-selwyn-avenue | No source has a line for Ormond Road (Bendigo Avenue to Selwyn Avenue) | — |
| missing-geometry | copp-ormond-road-from-broadbent-lane-to-vautier-street | No source has a line for Ormond Road (Broadbent Lane to Vautier Street) | — |
| missing-geometry | copp-ormond-road-from-byrne-avenue-to-tiuna-grove | No source has a line for Ormond Road (Byrne Avenue to Tiuna Grove) | — |
| missing-geometry | copp-ormond-road-from-docker-street-to-pine-avenue | No source has a line for Ormond Road (Docker Street to Pine Avenue) | — |
| missing-geometry | copp-ormond-road-from-foam-street-to-kingsley-street | No source has a line for Ormond Road (Foam Street to Kingsley Street) | — |
| missing-geometry | copp-ormond-road-from-glen-huntly-road-to-byrne-avenue | No source has a line for Ormond Road (Glen Huntly Road to Byrne Avenue) | — |
| missing-geometry | copp-ormond-road-from-kingsley-street-to-st-kilda-street | No source has a line for Ormond Road (Kingsley Street to St Kilda Street) | — |
| missing-geometry | copp-ormond-road-from-pine-avenue-to-foam-street | No source has a line for Ormond Road (Pine Avenue to Foam Street) | — |
| missing-geometry | copp-ormond-road-from-selwyn-avenue-to-beach-avenue | No source has a line for Ormond Road (Selwyn Avenue to Beach Avenue) | — |
| missing-geometry | copp-ormond-road-from-tiuna-grove-to-bendigo-avenue | No source has a line for Ormond Road (Tiuna Grove to Bendigo Avenue) | — |
| missing-geometry | copp-ormond-road-from-vautier-street-to-docker-street | No source has a line for Ormond Road (Vautier Street to Docker Street) | — |
| missing-geometry | copp-rpa25-page-street-from-gatehouse-lane-to-philipson-street | No source has a line for Page Street (Gatehouse Lane to Philipson Street) | — |
| missing-geometry | copp-rpa25-page-street-from-philipson-street-to-kerferd-road | No source has a line for Page Street (Philipson Street to Kerferd Road) | — |
| missing-geometry | copp-rpa25-page-street-from-victoria-avenue-to-gatehouse-lane | No source has a line for Page Street (Victoria Avenue to Gatehouse Lane) | — |
| missing-geometry | copp-palmerston-place-from-palmerston-to-dead-end | No source has a line for Palmerston Place (Palmerston Crescent to Dead End) | — |
| missing-geometry | copp-park-street-from-kings-to-palmerston | No source has a line for Park Street (Kings Way to Palmerston Crescent) | — |
| missing-geometry | copp-park-street-from-palmerston-to-st-kilda | No source has a line for Park Street (Palmerston Crescent to St Kilda Road) | — |
| missing-geometry | copp-phoenix-lane-from-st-kilda-road-to-dead-end | No source has a line for Phoenix Lane (St Kilda Road to Dead End) | — |
| missing-geometry | copp-phyllis-street-from-kingsley-street-to-st-kilda-street | No source has a line for Phyllis Street (Kingsley Street to St Kilda Street) | — |
| missing-geometry | copp-poets-grove-from-mitford-street-to-tennyson-street | No source has a line for Poets Grove (Mitford Street to Tennyson Street) | — |
| missing-geometry | copp-point-ormond-avenue-from-marine-parade-to-point-ormond-road | No source has a line for Point Ormond Avenue (Marine Parade to Point Ormond Road) | — |
| missing-geometry | copp-pozieres-avenue-from-hood-street-to-barkly-street | No source has a line for Pozieres Avenue (Hood Street to Barkly Street) | — |
| missing-geometry | copp-pummeroy-lane-from-st-kilda-road-to-dead-end | No source has a line for Pummeroy Lane (St Kilda Road to Dead End) | — |
| missing-geometry | copp-rainsford-street-from-florence-lane-to-brighton-road | No source has a line for Rainsford Street (Florence Lane to Brighton Road) | — |
| missing-geometry | copp-rainsford-street-from-may-street-to-florence-lane | No source has a line for Rainsford Street (May Street to Florence Lane) | — |
| missing-geometry | copp-redan-street-from-crimea-street-to-chapel-street | No source has a line for Redan Street (Crimea Street to Chapel Street) | — |
| missing-geometry | copp-rpa25-reed-street-from-foote-street-to-withers-street | No source has a line for Reed Street (Foote Street to Withers Street) | — |
| missing-geometry | copp-rpa25-reed-street-from-western-end-to-foote-street | No source has a line for Reed Street (Western end to Foote Street) | — |
| missing-geometry | copp-rpa25-reed-street-from-withers-street-to-victoria-avenue | No source has a line for Reed Street (Withers Street to Victoria Avenue) | — |
| missing-geometry | copp-rpa25-richardson-street-from-bridport-street-west-to-withers-street | No source has a line for Richardson Street (Bridport Street West to Withers Street) | — |
| missing-geometry | copp-rpa25-richardson-street-from-gatehouse-lane-to-merton-place | No source has a line for Richardson Street (Gatehouse Lane to Merton Place) | — |
| missing-geometry | copp-rpa25-richardson-street-from-little-greig-street-to-bridport-street-west | No source has a line for Richardson Street (Little Greig Street to Bridport Street West) | — |
| missing-geometry | copp-rpa25-richardson-street-from-little-st-vincent-street-to-greig-street | No source has a line for Richardson Street (Little St Vincent Street to Greig Street) | — |
| missing-geometry | copp-rpa25-richardson-street-from-victoria-avenue-to-gatehouse-lane | No source has a line for Richardson Street (Victoria Avenue to Gatehouse Lane) | — |
| missing-geometry | copp-rpa25-richardson-street-from-withers-street-to-victoria-avenue | No source has a line for Richardson Street (Withers Street to Victoria Avenue) | — |
| missing-geometry | copp-robert-street-from-tennyson-street-to-may-street | No source has a line for Robert Street (Tennyson Street to May Street) | — |
| missing-geometry | copp-rothesay-avenue-from-knight-street-to-tennyson-street | No source has a line for Rothesay Avenue (Knight Street to Tennyson Street) | — |
| missing-geometry | copp-rothesay-avenue-from-mitford-street-to-knight-street | No source has a line for Rothesay Avenue (Mitford Street to Knight Street) | — |
| missing-geometry | copp-roy-street-from-st-kilda-road-to-queens-lane | No source has a line for Roy Street (St Kilda Road to Queens Lane) | — |
| missing-geometry | copp-scott-street-from-elwood-primary-school-to-tennyson-street | No source has a line for Scott Street (Elwood Primary School to Tennyson Street) | — |
| missing-geometry | copp-scott-street-from-may-street-to-brighton-road | No source has a line for Scott Street (May Street to Brighton Road) | — |
| missing-geometry | copp-scott-street-from-tennyson-street-to-may-street | No source has a line for Scott Street (Tennyson Street to May Street) | — |
| missing-geometry | copp-seekers-way-from-st-kilda-road-to-wellington-street | No source has a line for Seekers Way (St Kilda Road to Wellington Street) | — |
| missing-geometry | copp-shakespeare-grove-from-chaucer-street-to-acland-street | No source has a line for Shakespeare Grove (Chaucer Street to Acland Street) | — |
| missing-geometry | copp-shakespeare-grove-from-marine-parade-to-spenser-street | No source has a line for Shakespeare Grove (Marine Parade to Spenser Street) | — |
| missing-geometry | copp-shakespeare-grove-from-spenser-street-to-chaucer-street | No source has a line for Shakespeare Grove (Spenser Street to Chaucer Street) | — |
| missing-geometry | copp-shelley-street-from-addison-street-to-rosetti-lane | No source has a line for Shelley Street (Addison Street to Rosetti Lane) | — |
| missing-geometry | copp-shelley-street-from-barkly-street-to-bronte-lane | No source has a line for Shelley Street (Barkly Street to Bronte Lane) | — |
| missing-geometry | copp-shelley-street-from-broadway-to-goldsmith-street | No source has a line for Shelley Street (Broadway to Goldsmith Street) | — |
| missing-geometry | copp-shelley-street-from-bronte-lane-to-elwood-college | No source has a line for Shelley Street (Bronte Lane to Elwood College) | — |
| missing-geometry | copp-shelley-street-from-bronte-lane-to-tilly-lane | No source has a line for Shelley Street (Bronte Lane to Tilly Lane) | — |
| missing-geometry | copp-shelley-street-from-goldsmith-street-to-bronte-lane | No source has a line for Shelley Street (Goldsmith Street to Bronte Lane) | — |
| missing-geometry | copp-shelley-street-from-lytton-street-to-barkly-street | No source has a line for Shelley Street (Lytton Street to Barkly Street) | — |
| missing-geometry | copp-shelley-street-from-marine-parade-to-lytton-street | No source has a line for Shelley Street (Marine Parade to Lytton Street) | — |
| missing-geometry | copp-shelley-street-from-rosetti-lane-to-ruskin-street | No source has a line for Shelley Street (Rosetti Lane to Ruskin Street) | — |
| missing-geometry | copp-shelley-street-from-ruskin-street-to-broadway | No source has a line for Shelley Street (Ruskin Street to Broadway) | — |
| missing-geometry | copp-shelley-street-from-tilly-lane-to-addison-street | No source has a line for Shelley Street (Tilly Lane to Addison Street) | — |
| missing-geometry | copp-smith-street-from-barkly-street-to-foster-street | No source has a line for Smith Street (Barkly Street to Foster Street) | — |
| missing-geometry | copp-smith-street-from-foster-street-to-blessington-street | No source has a line for Smith Street (Foster Street to Blessington Street) | — |
| missing-geometry | copp-somerset-street-from-alma-place-to-frampton-street | No source has a line for Somerset Street (Alma Place to Frampton Street) | — |
| missing-geometry | copp-somerset-street-from-st-kilda-road-to-alma-place | No source has a line for Somerset Street (St Kilda Road to Alma Place) | — |
| missing-geometry | copp-southey-court-from-southey-street-to-dead-end | No source has a line for Southey Court (Southey Street to Dead End) | — |
| missing-geometry | copp-spray-street-from-beach-avenue-to-foam-street | No source has a line for Spray Street (Beach Avenue to Foam Street) | — |
| missing-geometry | copp-spray-street-from-foam-street-to-st-kilda-street | No source has a line for Spray Street (Foam Street to St Kilda Street) | — |
| missing-geometry | copp-spray-street-from-glen-huntly-road-to-wave-street | No source has a line for Spray Street (Glen Huntly Road to Wave Street) | — |
| missing-geometry | copp-spray-street-from-wave-street-to-beach-avenue | No source has a line for Spray Street (Wave Street to Beach Avenue) | — |
| missing-geometry | copp-taggart-lane-from-wilton-grove-to-dead-end | No source has a line for Taggart Lane (Wilton Grove to Dead End) | — |
| missing-geometry | copp-thackeray-street-from-hood-street-to-barkly-street | No source has a line for Thackeray Street (Hood Street to Barkly Street) | — |
| missing-geometry | copp-thackeray-street-from-marine-parade-to-hood-street | No source has a line for Thackeray Street (Marine Parade to Hood Street) | — |
| missing-geometry | copp-thistlethwaite-street-from-boundary-to-montague | No source has a line for Thistlethwaite Street (Boundary Street to Montague Street) | — |
| missing-geometry | copp-tide-street-from-west-end-near-wave-street-to-foam-street | No source has a line for Tide Street (West End near Wave Street to Foam Street) | — |
| missing-geometry | copp-wave-street-from-beach-avenue-to-foam-street | No source has a line for Wave Street (Beach Avenue to Foam Street) | — |
| missing-geometry | copp-wave-street-from-spray-street-to-beach-avenue | No source has a line for Wave Street (Spray Street to Beach Avenue) | — |
| missing-geometry | copp-wellington-street-from-crimea-street-to-marlton-crescent-west-junction | No source has a line for Wellington Street (Crimea Street to Marlton Crescent (west junction)) | — |
| missing-geometry | copp-wellington-street-from-marlton-crescent-east-junction-to-chapel-street | No source has a line for Wellington Street (Marlton Crescent (east junction) to Chapel Street) | — |
| missing-geometry | copp-wellington-street-from-marlton-crescent-west-junction-to-marlton-crescent-east-junction | No source has a line for Wellington Street (Marlton Crescent (west junction) to Marlton Crescent (east junction)) | — |
| missing-geometry | copp-wellington-street-from-robertson-avenue-to-upton-road | No source has a line for Wellington Street (Robertson Avenue to Upton Road) | — |
| missing-geometry | copp-wellington-street-from-upton-road-to-crimea-street | No source has a line for Wellington Street (Upton Road to Crimea Street) | — |
| missing-geometry | copp-wimbledon-avenue-from-hennessy-avenue-to-brighton-road | No source has a line for Wimbledon Avenue (Hennessy Avenue to Brighton Road) | — |
| missing-geometry | copp-rpa25-withers-street-from-little-withers-street-to-mcfarlane-lane | No source has a line for Withers Street (Little Withers Street to McFarlane Lane) | — |
| missing-geometry | copp-rpa25-withers-street-from-mcfarlane-lane-to-moubray-street | No source has a line for Withers Street (McFarlane Lane to Moubray Street) | — |
| missing-geometry | copp-wordsworth-street-from-baker-street-to-barkly-street | No source has a line for Wordsworth Street (Baker Street to Barkly Street) | — |
| missing-geometry | copp-wordsworth-street-from-cowper-street-to-baker-street | No source has a line for Wordsworth Street (Cowper Street to Baker Street) | — |
| missing-geometry | copp-wordsworth-street-from-marine-parade-to-cowper-street | No source has a line for Wordsworth Street (Marine Parade to Cowper Street) | — |
| missing-geometry | copp-rpa25-bevan-street-from-brooke-street-merton-street-to-montague-street | No source has a line for Bevan Street (Brooke Street / Merton Street to Montague Street) | — |
| missing-geometry | copp-rpa25-bevan-street-from-montague-street-to-ferrars-street | No source has a line for Bevan Street (Montague Street to Ferrars Street) | — |
| missing-geometry | copp-carlisle-street-from-acland-street-to-albert-street | No source has a line for Carlisle Street (Acland Street to Albert Street) | — |
| missing-geometry | copp-carlisle-street-from-albert-street-to-irwell-street | No source has a line for Carlisle Street (Albert Street to Irwell Street) | — |
| missing-geometry | copp-carlisle-street-from-barkly-street-to-foster-street | No source has a line for Carlisle Street (Barkly Street to Foster Street) | — |
| missing-geometry | copp-carlisle-street-from-blessington-way-to-brighton-road | No source has a line for Carlisle Street (Blessington Way to Brighton Road) | — |
| missing-geometry | copp-carlisle-street-from-foster-street-to-mitchell-street | No source has a line for Carlisle Street (Foster Street to Mitchell Street) | — |
| missing-geometry | copp-carlisle-street-from-irwell-street-to-barkly-street | No source has a line for Carlisle Street (Irwell Street to Barkly Street) | — |
| missing-geometry | copp-carlisle-street-from-mitchell-street-to-blessington-way | No source has a line for Carlisle Street (Mitchell Street to Blessington Way) | — |
| missing-geometry | copp-carlisle-street-from-the-esplanade-to-acland-street | No source has a line for Carlisle Street (The Esplanade to Acland Street) | — |
| missing-geometry | copp-230236 | No source has a line for Dorcas Street (Dodds Street to Wells Street) | — |
| missing-geometry | copp-dorcas-street-from-kings-to-wells | No source has a line for Dorcas Street (Kings Way to Wells Street) | — |
| missing-geometry | copp-dorcas-street-from-middleton-to-st-kilda | No source has a line for Dorcas Street (Middleton Lane to St Kilda Road) | — |
| missing-geometry | copp-dorcas-street-from-wells-to-middleton | No source has a line for Dorcas Street (Wells Street to Middleton Lane) | — |
| missing-geometry | copp-milton-street-from-broadway-to-mitford-street | No source has a line for Milton Street (Broadway to Mitford Street) | — |
| missing-geometry | copp-milton-street-from-ruskin-street-to-broadway | No source has a line for Milton Street (Ruskin Street to Broadway) | — |
| missing-geometry | copp-moroney-street-from-brighton-road-to-right-of-way | No source has a line for Moroney Street (Brighton Road to Right of Way) | — |
| missing-geometry | copp-roy-street-from-queens-road-to-queens-lane | No source has a line for Roy Street (Queens Road to Queens Lane) | — |
| missing-geometry | copp-rpa25-st-vincent-street-from-durham-street-to-smith-street | No source has a line for St Vincent Street (Durham Street to Smith Street) | — |
| missing-geometry | copp-rpa25-st-vincent-street-from-richardson-street-to-durham-street | No source has a line for St Vincent Street (Richardson Street to Durham Street) | — |
| missing-geometry | copp-rpa25-st-vincent-street-from-smith-street-to-brooke-street | No source has a line for St Vincent Street (Smith Street to Brooke Street) | — |
| missing-geometry | copp-the-esplanade-from-cavell-street-to-acland-street | No source has a line for The Esplanade (Cavell Street to Acland Street) | — |
| missing-geometry | copp-woodstock-street-from-grosvenor-street-to-bothwell-street | No source has a line for Woodstock Street (Grosvenor Street to Bothwell Street) | — |
| missing-geometry | copp-bowen-street-from-grosvenor-street-to-bothwell-street | No source has a line for Bowen Street (Grosvenor Street to Bothwell Street) | — |
| missing-geometry | copp-brighton-road-from-alfriston-street-to-mason-avenue | No source has a line for Brighton Road (Alfriston Street to Mason Avenue) | — |
| missing-geometry | copp-brighton-road-from-blessington-street-to-moroney-street | No source has a line for Brighton Road (Blessington Street to Moroney Street) | — |
| missing-geometry | copp-brighton-road-from-burns-street-to-heaton-avenue | No source has a line for Brighton Road (Burns Street to Heaton Avenue) | — |
| missing-geometry | copp-brighton-road-from-byron-street-to-rainsford-street | No source has a line for Brighton Road (Byron Street to Rainsford Street) | — |
| missing-geometry | copp-brighton-road-from-carlisle-street-to-blessington-street | No source has a line for Brighton Road (Carlisle Street to Blessington Street) | — |
| missing-geometry | copp-brighton-road-from-coleridge-street-to-burns-street | No source has a line for Brighton Road (Coleridge Street to Burns Street) | — |
| missing-geometry | copp-brighton-road-from-dickens-street-to-hennessy-avenue | No source has a line for Brighton Road (Dickens Street to Hennessy Avenue) | — |
| missing-geometry | copp-brighton-road-from-heaton-avenue-to-glen-huntly-road | No source has a line for Brighton Road (Heaton Avenue to Glen Huntly Road) | — |
| missing-geometry | copp-brighton-road-from-hennessy-avenue-to-wimbledon-avenue | No source has a line for Brighton Road (Hennessy Avenue to Wimbledon Avenue) | — |
| missing-geometry | copp-brighton-road-from-kendall-street-to-coleridge-street | No source has a line for Brighton Road (Kendall Street to Coleridge Street) | — |
| missing-geometry | copp-brighton-road-from-mason-avenue-to-byron-street | No source has a line for Brighton Road (Mason Avenue to Byron Street) | — |
| missing-geometry | copp-brighton-road-from-milton-street-to-alfriston-street | No source has a line for Brighton Road (Milton Street to Alfriston Street) | — |
| missing-geometry | copp-brighton-road-from-moroney-street-to-mozart-street | No source has a line for Brighton Road (Moroney Street to Mozart Street) | — |
| missing-geometry | copp-brighton-road-from-mozart-street-to-dickens-street | No source has a line for Brighton Road (Mozart Street to Dickens Street) | — |
| missing-geometry | copp-brighton-road-from-rainsford-street-to-scott-street | No source has a line for Brighton Road (Rainsford Street to Scott Street) | — |
| missing-geometry | copp-brighton-road-from-scott-street-to-kendall-street | No source has a line for Brighton Road (Scott Street to Kendall Street) | — |
| missing-geometry | copp-brighton-road-from-wimbledon-avenue-to-milton-street | No source has a line for Brighton Road (Wimbledon Avenue to Milton Street) | — |
| missing-geometry | copp-rpa25-brooke-street-from-st-vincent-street-to-bevan-street-merton-street | No source has a line for Brooke Street (St Vincent Street to Bevan Street / Merton Street) | — |
| missing-geometry | copp-chapel-street-from-alma-road-to-argyle-street | No source has a line for Chapel Street (Alma Road to Argyle Street) | — |
| missing-geometry | copp-chapel-street-from-argyle-street-to-kipling-street | No source has a line for Chapel Street (Argyle Street to Kipling Street) | — |
| missing-geometry | copp-chapel-street-from-charlotte-place-to-cintra-avenue | No source has a line for Chapel Street (Charlotte Place to Cintra Avenue) | — |
| missing-geometry | copp-chapel-street-from-cintra-avenue-to-redan-street | No source has a line for Chapel Street (Cintra Avenue to Redan Street) | — |
| missing-geometry | copp-chapel-street-from-kipling-street-to-inkerman-street | No source has a line for Chapel Street (Kipling Street to Inkerman Street) | — |
| missing-geometry | copp-chapel-street-from-redan-street-to-alma-road | No source has a line for Chapel Street (Redan Street to Alma Road) | — |
| missing-geometry | copp-chapel-street-from-wellington-street-to-charlotte-place | No source has a line for Chapel Street (Wellington Street to Charlotte Place) | — |
| missing-geometry | copp-230091 | No source has a line for Danks Street (Kerferd Road to Philipson Street) | — |
| missing-geometry | copp-rpa25-ferrars-street-from-bevan-street-to-bridport-street | No source has a line for Ferrars Street (Bevan Street to Bridport Street) | — |
| missing-geometry | copp-rpa25-ferrars-street-from-bridport-street-to-madden-street | No source has a line for Ferrars Street (Bridport Street to Madden Street) | — |
| missing-geometry | copp-ferrars-street-from-city-to-york | No source has a line for Ferrars Street (City Road to York Street) | — |
| missing-geometry | copp-ferrars-street-from-coventry-to-dorcas | No source has a line for Ferrars Street (Coventry Street to Dorcas Street) | — |
| missing-geometry | copp-rpa25-ferrars-street-from-madden-street-to-kerferd-road | No source has a line for Ferrars Street (Madden Street to Kerferd Road) | — |
| missing-geometry | copp-ferrars-street-from-york-to-coventry | No source has a line for Ferrars Street (York Street to Coventry Street) | — |
| missing-geometry | copp-rpa25-kerferd-road-from-ashworth-street-to-beaconsfield-parade | No source has a line for Kerferd Road (Ashworth Street to Beaconsfield Parade) | — |
| missing-geometry | copp-rpa25-kerferd-road-from-danks-street-to-ashworth-street | No source has a line for Kerferd Road (Danks Street to Ashworth Street) | — |
| missing-geometry | copp-rpa25-kerferd-road-from-dinsdale-street-to-page-street | No source has a line for Kerferd Road (Dinsdale Street to Page Street) | — |
| missing-geometry | copp-rpa25-kerferd-road-from-ferrars-street-to-kerferd-place | No source has a line for Kerferd Road (Ferrars Street to Kerferd Place) | — |
| missing-geometry | copp-rpa25-kerferd-road-from-kerferd-place-to-montague-street | No source has a line for Kerferd Road (Kerferd Place to Montague Street) | — |
| missing-geometry | copp-rpa25-kerferd-road-from-little-page-street-to-danks-street | No source has a line for Kerferd Road (Little Page Street to Danks Street) | — |
| missing-geometry | copp-rpa25-kerferd-road-from-montague-street-to-richardson-street | No source has a line for Kerferd Road (Montague Street to Richardson Street) | — |
| missing-geometry | copp-rpa25-kerferd-road-from-page-street-to-little-page-street | No source has a line for Kerferd Road (Page Street to Little Page Street) | — |
| missing-geometry | copp-rpa25-kerferd-road-from-richardson-street-to-dinsdale-street | No source has a line for Kerferd Road (Richardson Street to Dinsdale Street) | — |
| missing-geometry | copp-st-kilda-road-from-albert-road-anzac-station-junction-to-albert-road-reserve-side-junction | No source has a line for St Kilda Road (Albert Road (Anzac Station junction) to Albert Road (reserve-side junction)) | — |
| missing-geometry | copp-st-kilda-road-from-albert-road-reserve-side-junction-to-bowen | No source has a line for St Kilda Road (Albert Road (reserve-side junction) to Bowen Lane) | — |
| missing-geometry | copp-st-kilda-road-from-arthur-to-leopold | No source has a line for St Kilda Road (Arthur Street to Leopold Street) | — |
| missing-geometry | copp-st-kilda-road-from-bowen-to-kings | No source has a line for St Kilda Road (Bowen Crescent to Kings Way) | — |
| missing-geometry | copp-st-kilda-road-from-bowen-to-bowen | No source has a line for St Kilda Road (Bowen Lane to Bowen Crescent) | — |
| missing-geometry | copp-st-kilda-road-from-dorcas-to-park | No source has a line for St Kilda Road (Dorcas Street to Park Street) | — |
| missing-geometry | copp-st-kilda-road-from-kings-to-arthur | No source has a line for St Kilda Road (Kings Way to Arthur Street) | — |
| missing-geometry | copp-st-kilda-road-from-leopold-to-louise | No source has a line for St Kilda Road (Leopold Street to Louise Street) | — |
| missing-geometry | copp-229463 | No source has a line for St Kilda Road (Lorne Street to Beatrice Street) | — |
| missing-geometry | copp-st-kilda-road-from-louise-to-hanna | No source has a line for St Kilda Road (Louise Street to Hanna Street) | — |
| missing-geometry | copp-st-kilda-road-from-park-to-albert-road-anzac-station-junction | No source has a line for St Kilda Road (Park Street to Albert Road (Anzac Station junction)) | — |
| missing-geometry | copp-st-kilda-street-from-glen-huntly-road-to-spray-street | No source has a line for St Kilda Street (Glen Huntly Road to Spray Street) | — |
| missing-geometry | copp-st-kilda-street-from-joyce-street-to-ormond-esplanade | No source has a line for St Kilda Street (Joyce Street to Ormond Esplanade) | — |
| missing-geometry | copp-st-kilda-street-from-ormond-esplanade-to-head-street | No source has a line for St Kilda Street (Ormond Esplanade to Head Street) | — |
| missing-geometry | copp-st-kilda-street-from-ormond-road-to-phyllis-street | No source has a line for St Kilda Street (Ormond Road to Phyllis Street) | — |
| missing-geometry | copp-st-kilda-street-from-phyllis-street-to-joyce-street | No source has a line for St Kilda Street (Phyllis Street to Joyce Street) | — |
| missing-geometry | copp-st-kilda-street-from-spray-street-to-ormond-road | No source has a line for St Kilda Street (Spray Street to Ormond Road) | — |
| missing-geometry | copp-albion-street-from-brighton-road-to-somers-street | No source has a line for Albion Street (Brighton Road to Somers Street) | — |
| missing-geometry | copp-albion-street-from-somers-street-to-dead-end-at-railway | No source has a line for Albion Street (Somers Street to Dead End at Railway) | — |
| missing-geometry | copp-alfred-street-from-camden-street-to-nelson-street | No source has a line for Alfred Street (Camden Street to Nelson Street) | — |
| missing-geometry | copp-balston-street-from-inkerman-street-to-carlisle-street | No source has a line for Balston Street (Inkerman Street to Carlisle Street) | — |
| missing-geometry | copp-bell-street-from-hotham-grove-to-dead-end | No source has a line for Bell Street (Hotham Grove to Dead End) | — |
| missing-geometry | copp-blenheim-street-from-inkerman-street-to-carlisle-street | No source has a line for Blenheim Street (Inkerman Street to Carlisle Street) | — |
| missing-geometry | copp-bothwell-street-from-nightingale-street-to-bowen-street | No source has a line for Bothwell Street (Nightingale Street to Bowen Street) | — |
| missing-geometry | copp-bothwell-street-from-bowen-street-to-woodstock-street | No source has a line for Bothwell Street (Bowen Street to Woodstock Street) | — |
| missing-geometry | copp-bothwell-street-from-woodstock-street-to-grosvenor-street | No source has a line for Bothwell Street (Woodstock Street to Grosvenor Street) | — |
| missing-geometry | copp-bowen-street-from-bothwell-street-to-grosvenor-street | No source has a line for Bowen Street (Bothwell Street to Grosvenor Street) | — |
| missing-geometry | copp-brighton-road-from-carlisle-street-to-chapel-street | No source has a line for Brighton Road (Carlisle Street to Chapel Street) | — |
| missing-geometry | copp-brighton-road-from-chapel-street-to-grosvenor-street | No source has a line for Brighton Road (Chapel Street to Grosvenor Street) | — |
| missing-geometry | copp-brighton-road-from-grosvenor-street-to-brunning-street | No source has a line for Brighton Road (Grosvenor Street to Brunning Street) | — |
| missing-geometry | copp-brighton-road-from-brunning-street-to-albion-street | No source has a line for Brighton Road (Brunning Street to Albion Street) | — |
| missing-geometry | copp-brighton-road-from-albion-street-to-parking-area-13-14-boundary | No source has a line for Brighton Road (Albion Street to Parking Area 13–14 Boundary) | — |
| missing-geometry | copp-brighton-road-from-parking-area-13-14-boundary-to-los-angeles-court | No source has a line for Brighton Road (Parking Area 13–14 Boundary to Los Angeles Court) | — |
| missing-geometry | copp-brighton-road-from-los-angeles-court-to-maryville-street | No source has a line for Brighton Road (Los Angeles Court to Maryville Street) | — |
| missing-geometry | copp-brighton-road-from-maryville-street-to-glen-eira-road | No source has a line for Brighton Road (Maryville Street to Glen Eira Road) | — |
| missing-geometry | copp-brighton-road-from-glen-eira-road-to-victoria-avenue | No source has a line for Brighton Road (Glen Eira Road to Victoria Avenue) | — |
| missing-geometry | copp-brighton-road-from-victoria-avenue-to-fuller-road | No source has a line for Brighton Road (Victoria Avenue to Fuller Road) | — |
| missing-geometry | copp-brighton-road-from-fuller-road-to-hotham-grove | No source has a line for Brighton Road (Fuller Road to Hotham Grove) | — |
| missing-geometry | copp-brighton-road-from-hotham-grove-to-hotham-street | No source has a line for Brighton Road (Hotham Grove to Hotham Street) | — |
| missing-geometry | copp-brunning-street-from-brighton-road-to-woodstock-street | No source has a line for Brunning Street (Brighton Road to Woodstock Street) | — |
| missing-geometry | copp-brunning-street-from-woodstock-street-to-somers-street | No source has a line for Brunning Street (Woodstock Street to Somers Street) | — |
| missing-geometry | copp-brunning-street-from-somers-street-to-dead-end-at-railway | No source has a line for Brunning Street (Somers Street to Dead End at Railway) | — |
| missing-geometry | copp-camden-street-from-inkerman-street-to-edward-street | No source has a line for Camden Street (Inkerman Street to Edward Street) | — |
| missing-geometry | copp-camden-street-from-edward-street-to-alfred-street | No source has a line for Camden Street (Edward Street to Alfred Street) | — |
| missing-geometry | copp-camden-street-from-alfred-street-to-carlisle-street | No source has a line for Camden Street (Alfred Street to Carlisle Street) | — |
| missing-geometry | copp-carlisle-avenue-from-carlisle-street-to-dead-end | No source has a line for Carlisle Avenue (Carlisle Street to Dead End) | — |
| missing-geometry | copp-carlisle-street-from-st-kilda-road-to-chapel-street | No source has a line for Carlisle Street (St Kilda Road to Chapel Street) | — |
| missing-geometry | copp-carlisle-street-from-chapel-street-to-camden-street | No source has a line for Carlisle Street (Chapel Street to Camden Street) | — |
| missing-geometry | copp-carlisle-street-from-camden-street-to-woodstock-street | No source has a line for Carlisle Street (Camden Street to Woodstock Street) | — |
| missing-geometry | copp-carlisle-street-from-woodstock-street-to-nelson-street | No source has a line for Carlisle Street (Woodstock Street to Nelson Street) | — |
| missing-geometry | copp-carlisle-street-from-nelson-street-to-blenheim-street | No source has a line for Carlisle Street (Nelson Street to Blenheim Street) | — |
| missing-geometry | copp-carlisle-street-from-blenheim-street-to-westbury-street | No source has a line for Carlisle Street (Blenheim Street to Westbury Street) | — |
| missing-geometry | copp-carlisle-street-from-westbury-street-to-orange-grove | No source has a line for Carlisle Street (Westbury Street to Orange Grove) | — |
| missing-geometry | copp-carlisle-street-from-orange-grove-to-balston-street | No source has a line for Carlisle Street (Orange Grove to Balston Street) | — |
| missing-geometry | copp-carlisle-street-from-balston-street-to-hotham-street | No source has a line for Carlisle Street (Balston Street to Hotham Street) | — |
| missing-geometry | copp-chapel-street-from-inkerman-street-to-pakington-street | No source has a line for Chapel Street (Inkerman Street to Pakington Street) | — |
| missing-geometry | copp-chapel-street-from-pakington-street-to-edward-street | No source has a line for Chapel Street (Pakington Street to Edward Street) | — |
| missing-geometry | copp-chapel-street-from-edward-street-to-duke-street | No source has a line for Chapel Street (Edward Street to Duke Street) | — |
| missing-geometry | copp-chapel-street-from-duke-street-to-carlisle-street | No source has a line for Chapel Street (Duke Street to Carlisle Street) | — |
| missing-geometry | copp-chapel-street-from-carlisle-street-to-marlborough-street | No source has a line for Chapel Street (Carlisle Street to Marlborough Street) | — |
| missing-geometry | copp-chapel-street-from-marlborough-street-to-rosamond-street | No source has a line for Chapel Street (Marlborough Street to Rosamond Street) | — |
| missing-geometry | copp-chapel-street-from-rosamond-street-to-nightingale-street | No source has a line for Chapel Street (Rosamond Street to Nightingale Street) | — |
| missing-geometry | copp-chapel-street-from-nightingale-street-to-brighton-road | No source has a line for Chapel Street (Nightingale Street to Brighton Road) | — |
| missing-geometry | copp-chusan-street-from-inkerman-street-to-dead-end | No source has a line for Chusan Street (Inkerman Street to Dead End) | — |
| missing-geometry | copp-dianella-lane-from-dead-end-to-woodstock-street | No source has a line for Dianella Lane (Dead End to Woodstock Street) | — |
| missing-geometry | copp-duke-street-from-martin-street-to-chapel-street | No source has a line for Duke Street (Martin Street to Chapel Street) | — |
| missing-geometry | copp-edward-street-from-chapel-street-to-camden-street | No source has a line for Edward Street (Chapel Street to Camden Street) | — |
| missing-geometry | copp-elm-grove-from-glen-eira-avenue-to-hotham-street | No source has a line for Elm Grove (Glen Eira Avenue to Hotham Street) | — |
| missing-geometry | copp-erindale-avenue-from-fuller-road-to-lyndon-street | No source has a line for Erindale Avenue (Fuller Road to Lyndon Street) | — |
| missing-geometry | copp-fuller-road-from-brighton-road-to-erindale-avenue | No source has a line for Fuller Road (Brighton Road to Erindale Avenue) | — |
| missing-geometry | copp-fuller-road-from-erindale-avenue-to-lyndon-street | No source has a line for Fuller Road (Erindale Avenue to Lyndon Street) | — |
| missing-geometry | copp-glen-eira-avenue-from-grosvenor-street-to-sycamore-grove | No source has a line for Glen Eira Avenue (Grosvenor Street to Sycamore Grove) | — |
| missing-geometry | copp-glen-eira-avenue-from-sycamore-grove-to-elm-grove | No source has a line for Glen Eira Avenue (Sycamore Grove to Elm Grove) | — |
| missing-geometry | copp-glen-eira-avenue-from-elm-grove-to-oak-grove | No source has a line for Glen Eira Avenue (Elm Grove to Oak Grove) | — |
| missing-geometry | copp-glen-eira-avenue-from-oak-grove-to-glen-eira-road | No source has a line for Glen Eira Avenue (Oak Grove to Glen Eira Road) | — |
| missing-geometry | copp-glen-eira-road-from-brighton-road-to-morres-street | No source has a line for Glen Eira Road (Brighton Road to Morres Street) | — |
| missing-geometry | copp-glen-eira-road-from-morres-street-to-lyndon-street | No source has a line for Glen Eira Road (Morres Street to Lyndon Street) | — |
| missing-geometry | copp-glen-eira-road-from-lyndon-street-to-glen-eira-avenue | No source has a line for Glen Eira Road (Lyndon Street to Glen Eira Avenue) | — |
| missing-geometry | copp-glen-eira-road-from-glen-eira-avenue-to-quat-quatta-avenue | No source has a line for Glen Eira Road (Glen Eira Avenue to Quat Quatta Avenue) | — |
| missing-geometry | copp-glen-eira-road-from-quat-quatta-avenue-to-hotham-street | No source has a line for Glen Eira Road (Quat Quatta Avenue to Hotham Street) | — |
| missing-geometry | copp-goodenia-lane-from-camden-street-to-linton-street | No source has a line for Goodenia Lane (Camden Street to Linton Street) | — |
| missing-geometry | copp-goodenia-lane-from-linton-street-to-dead-end | No source has a line for Goodenia Lane (Linton Street to Dead End) | — |
| missing-geometry | copp-gourlay-street-from-william-street-to-hotham-street | No source has a line for Gourlay Street (William Street to Hotham Street) | — |
| missing-geometry | copp-grosvenor-street-from-brighton-road-to-bowen-street | No source has a line for Grosvenor Street (Brighton Road to Bowen Street) | — |
| missing-geometry | copp-grosvenor-street-from-bowen-street-to-woodstock-street | No source has a line for Grosvenor Street (Bowen Street to Woodstock Street) | — |
| missing-geometry | copp-grosvenor-street-from-woodstock-street-to-bothwell-street | No source has a line for Grosvenor Street (Woodstock Street to Bothwell Street) | — |
| missing-geometry | copp-grosvenor-street-from-bothwell-street-to-william-street | No source has a line for Grosvenor Street (Bothwell Street to William Street) | — |
| missing-geometry | copp-grosvenor-street-from-william-street-to-glen-eira-avenue | No source has a line for Grosvenor Street (William Street to Glen Eira Avenue) | — |
| missing-geometry | copp-grosvenor-street-from-glen-eira-avenue-to-hotham-street | No source has a line for Grosvenor Street (Glen Eira Avenue to Hotham Street) | — |
| missing-geometry | copp-hawsleigh-avenue-from-carlisle-street-to-dead-end | No source has a line for Hawsleigh Avenue (Carlisle Street to Dead End) | — |
| missing-geometry | copp-hotham-grove-from-brighton-road-to-bell-street | No source has a line for Hotham Grove (Brighton Road to Bell Street) | — |
| missing-geometry | copp-hotham-grove-from-bell-street-to-hotham-street | No source has a line for Hotham Grove (Bell Street to Hotham Street) | — |
| missing-geometry | copp-hotham-street-from-inkerman-street-to-carlisle-street | No source has a line for Hotham Street (Inkerman Street to Carlisle Street) | — |
| missing-geometry | copp-hotham-street-from-carlisle-street-to-the-avenue | No source has a line for Hotham Street (Carlisle Street to The Avenue) | — |
| missing-geometry | copp-hotham-street-from-the-avenue-to-gourlay-street | No source has a line for Hotham Street (The Avenue to Gourlay Street) | — |
| missing-geometry | copp-hotham-street-from-gourlay-street-to-grosvenor-street | No source has a line for Hotham Street (Gourlay Street to Grosvenor Street) | — |
| missing-geometry | copp-hotham-street-from-grosvenor-street-to-sycamore-grove | No source has a line for Hotham Street (Grosvenor Street to Sycamore Grove) | — |
| missing-geometry | copp-hotham-street-from-sycamore-grove-to-elm-grove | No source has a line for Hotham Street (Sycamore Grove to Elm Grove) | — |
| missing-geometry | copp-hotham-street-from-elm-grove-to-parking-area-13-14-boundary | No source has a line for Hotham Street (Elm Grove to Parking Area 13–14 Boundary) | — |
| missing-geometry | copp-hotham-street-from-parking-area-13-14-boundary-to-oak-grove | No source has a line for Hotham Street (Parking Area 13–14 Boundary to Oak Grove) | — |
| missing-geometry | copp-hotham-street-from-oak-grove-to-glen-eira-road | No source has a line for Hotham Street (Oak Grove to Glen Eira Road) | — |
| missing-geometry | copp-hotham-street-from-glen-eira-road-to-quat-quatta-avenue | No source has a line for Hotham Street (Glen Eira Road to Quat Quatta Avenue) | — |
| missing-geometry | copp-hotham-street-from-quat-quatta-avenue-to-hotham-grove | No source has a line for Hotham Street (Quat Quatta Avenue to Hotham Grove) | — |
| missing-geometry | copp-hotham-street-from-hotham-grove-to-brighton-road | No source has a line for Hotham Street (Hotham Grove to Brighton Road) | — |
| missing-geometry | copp-inkerman-street-from-chapel-street-to-queen-street | No source has a line for Inkerman Street (Chapel Street to Queen Street) | — |
| missing-geometry | copp-inkerman-street-from-queen-street-to-camden-street | No source has a line for Inkerman Street (Queen Street to Camden Street) | — |
| missing-geometry | copp-inkerman-street-from-camden-street-to-king-street | No source has a line for Inkerman Street (Camden Street to King Street) | — |
| missing-geometry | copp-inkerman-street-from-king-street-to-evelyn-street | No source has a line for Inkerman Street (King Street to Evelyn Street) | — |
| missing-geometry | copp-inkerman-street-from-evelyn-street-to-nelson-street | No source has a line for Inkerman Street (Evelyn Street to Nelson Street) | — |
| missing-geometry | copp-inkerman-street-from-nelson-street-to-raglan-street | No source has a line for Inkerman Street (Nelson Street to Raglan Street) | — |
| missing-geometry | copp-inkerman-street-from-raglan-street-to-young-street | No source has a line for Inkerman Street (Raglan Street to Young Street) | — |
| missing-geometry | copp-inkerman-street-from-young-street-to-blenheim-street | No source has a line for Inkerman Street (Young Street to Blenheim Street) | — |
| missing-geometry | copp-inkerman-street-from-blenheim-street-to-jervois-street | No source has a line for Inkerman Street (Blenheim Street to Jervois Street) | — |
| missing-geometry | copp-inkerman-street-from-jervois-street-to-westbury-street | No source has a line for Inkerman Street (Jervois Street to Westbury Street) | — |
| missing-geometry | copp-inkerman-street-from-westbury-street-to-sebastopol-street | No source has a line for Inkerman Street (Westbury Street to Sebastopol Street) | — |
| missing-geometry | copp-inkerman-street-from-sebastopol-street-to-orange-grove | No source has a line for Inkerman Street (Sebastopol Street to Orange Grove) | — |
| missing-geometry | copp-inkerman-street-from-orange-grove-to-malakoff-street | No source has a line for Inkerman Street (Orange Grove to Malakoff Street) | — |
| missing-geometry | copp-inkerman-street-from-malakoff-street-to-leslie-street | No source has a line for Inkerman Street (Malakoff Street to Leslie Street) | — |
| missing-geometry | copp-inkerman-street-from-leslie-street-to-balston-street | No source has a line for Inkerman Street (Leslie Street to Balston Street) | — |
| missing-geometry | copp-inkerman-street-from-balston-street-to-prentice-street | No source has a line for Inkerman Street (Balston Street to Prentice Street) | — |
| missing-geometry | copp-inkerman-street-from-prentice-street-to-chusan-street | No source has a line for Inkerman Street (Prentice Street to Chusan Street) | — |
| missing-geometry | copp-inkerman-street-from-chusan-street-to-hotham-street | No source has a line for Inkerman Street (Chusan Street to Hotham Street) | — |
| missing-geometry | copp-linton-street-from-inkerman-street-to-goodenia-lane | No source has a line for Linton Street (Inkerman Street to Goodenia Lane) | — |
| missing-geometry | copp-los-angeles-court-from-brighton-road-to-dead-end | No source has a line for Los Angeles Court (Brighton Road to Dead End) | — |
| missing-geometry | copp-lyndon-street-from-glen-eira-road-to-victoria-avenue | No source has a line for Lyndon Street (Glen Eira Road to Victoria Avenue) | — |
| missing-geometry | copp-lyndon-street-from-victoria-avenue-to-fuller-road | No source has a line for Lyndon Street (Victoria Avenue to Fuller Road) | — |
| missing-geometry | copp-lyndon-street-from-fuller-road-to-erindale-avenue | No source has a line for Lyndon Street (Fuller Road to Erindale Avenue) | — |
| missing-geometry | copp-marlborough-street-from-chapel-street-to-woodstock-street | No source has a line for Marlborough Street (Chapel Street to Woodstock Street) | — |
| missing-geometry | copp-martin-street-from-st-kilda-road-to-duke-street | No source has a line for Martin Street (St Kilda Road to Duke Street) | — |
| missing-geometry | copp-maryville-street-from-brighton-road-to-morres-street | No source has a line for Maryville Street (Brighton Road to Morres Street) | — |
| missing-geometry | copp-morres-street-from-maryville-street-to-glen-eira-road | No source has a line for Morres Street (Maryville Street to Glen Eira Road) | — |
| missing-geometry | copp-nelson-street-from-inkerman-street-to-alfred-street | No source has a line for Nelson Street (Inkerman Street to Alfred Street) | — |
| missing-geometry | copp-nelson-street-from-alfred-street-to-carlisle-street | No source has a line for Nelson Street (Alfred Street to Carlisle Street) | — |
| missing-geometry | copp-nightingale-street-from-chapel-street-to-bothwell-street | No source has a line for Nightingale Street (Chapel Street to Bothwell Street) | — |
| missing-geometry | copp-nightingale-street-from-bothwell-street-to-woodstock-street | No source has a line for Nightingale Street (Bothwell Street to Woodstock Street) | — |
| missing-geometry | copp-nightingale-street-from-woodstock-street-to-railway-place | No source has a line for Nightingale Street (Woodstock Street to Railway Place) | — |
| missing-geometry | copp-nightingale-street-from-railway-place-to-william-street | No source has a line for Nightingale Street (Railway Place to William Street) | — |
| missing-geometry | copp-oak-grove-from-glen-eira-avenue-to-glen-eira-avenue | No source has a line for Oak Grove (Glen Eira Avenue to Glen Eira Avenue) | — |
| missing-geometry | copp-oak-grove-from-glen-eira-avenue-to-hotham-street | No source has a line for Oak Grove (Glen Eira Avenue to Hotham Street) | — |
| missing-geometry | copp-orange-grove-from-inkerman-street-to-carlisle-street | No source has a line for Orange Grove (Inkerman Street to Carlisle Street) | — |
| missing-geometry | copp-pakington-street-from-st-kilda-road-to-chapel-street | No source has a line for Pakington Street (St Kilda Road to Chapel Street) | — |
| missing-geometry | copp-quat-quatta-avenue-from-glen-eira-road-to-hotham-street | No source has a line for Quat Quatta Avenue (Glen Eira Road to Hotham Street) | — |
| missing-geometry | copp-railway-place-from-nightingale-street-to-grosvenor-street | No source has a line for Railway Place (Nightingale Street to Grosvenor Street) | — |
| missing-geometry | copp-somers-street-from-brunning-street-to-albion-street | No source has a line for Somers Street (Brunning Street to Albion Street) | — |
| missing-geometry | copp-st-kilda-road-from-inkerman-street-to-pakington-street | No source has a line for St Kilda Road (Inkerman Street to Pakington Street) | — |
| missing-geometry | copp-st-kilda-road-from-pakington-street-to-martin-street | No source has a line for St Kilda Road (Pakington Street to Martin Street) | — |
| missing-geometry | copp-st-kilda-road-from-martin-street-to-carlisle-street | No source has a line for St Kilda Road (Martin Street to Carlisle Street) | — |
| missing-geometry | copp-sycamore-grove-from-dead-end-at-railway-to-glen-eira-avenue | No source has a line for Sycamore Grove (Dead End at Railway to Glen Eira Avenue) | — |
| missing-geometry | copp-sycamore-grove-from-glen-eira-avenue-to-hotham-street | No source has a line for Sycamore Grove (Glen Eira Avenue to Hotham Street) | — |
| missing-geometry | copp-the-avenue-from-william-street-to-hotham-street | No source has a line for The Avenue (William Street to Hotham Street) | — |
| missing-geometry | copp-victoria-avenue-from-brighton-road-to-lyndon-street | No source has a line for Victoria Avenue (Brighton Road to Lyndon Street) | — |
| missing-geometry | copp-westbury-close-from-carlisle-street-to-dead-end | No source has a line for Westbury Close (Carlisle Street to Dead End) | — |
| missing-geometry | copp-westbury-street-from-inkerman-street-to-carlisle-street | No source has a line for Westbury Street (Inkerman Street to Carlisle Street) | — |
| missing-geometry | copp-william-street-from-carlisle-street-to-nightingale-street | No source has a line for William Street (Carlisle Street to Nightingale Street) | — |
| missing-geometry | copp-william-street-from-nightingale-street-to-the-avenue | No source has a line for William Street (Nightingale Street to The Avenue) | — |
| missing-geometry | copp-william-street-from-the-avenue-to-gourlay-street | No source has a line for William Street (The Avenue to Gourlay Street) | — |
| missing-geometry | copp-william-street-from-gourlay-street-to-grosvenor-street | No source has a line for William Street (Gourlay Street to Grosvenor Street) | — |
| missing-geometry | copp-woodstock-street-from-carlisle-street-to-marlborough-street | No source has a line for Woodstock Street (Carlisle Street to Marlborough Street) | — |
| missing-geometry | copp-woodstock-street-from-marlborough-street-to-rosamond-street | No source has a line for Woodstock Street (Marlborough Street to Rosamond Street) | — |
| missing-geometry | copp-woodstock-street-from-rosamond-street-to-nightingale-street | No source has a line for Woodstock Street (Rosamond Street to Nightingale Street) | — |
| missing-geometry | copp-woodstock-street-from-nightingale-street-to-bothwell-street | No source has a line for Woodstock Street (Nightingale Street to Bothwell Street) | — |
| missing-geometry | copp-woodstock-street-from-grosvenor-street-to-brunning-street | No source has a line for Woodstock Street (Grosvenor Street to Brunning Street) | — |
| missing-geometry | copp-alexandra-street-from-alma-road-to-cardigan-street | No source has a line for Alexandra Street (Alma Road to Cardigan Street) | — |
| missing-geometry | copp-alexandra-street-from-cardigan-street-to-inkerman-street | No source has a line for Alexandra Street (Cardigan Street to Inkerman Street) | — |
| missing-geometry | copp-alma-road-from-chapel-street-to-raglan-street | No source has a line for Alma Road (Chapel Street to Raglan Street) | — |
| missing-geometry | copp-alma-road-from-raglan-street-to-hammerdale-avenue | No source has a line for Alma Road (Raglan Street to Hammerdale Avenue) | — |
| missing-geometry | copp-alma-road-from-hammerdale-avenue-to-westbury-street | No source has a line for Alma Road (Hammerdale Avenue to Westbury Street) | — |
| missing-geometry | copp-alma-road-from-westbury-street-to-ravens-grove | No source has a line for Alma Road (Westbury Street to Ravens Grove) | — |
| missing-geometry | copp-alma-road-from-ravens-grove-to-boondara-grove | No source has a line for Alma Road (Ravens Grove to Boondara Grove) | — |
| missing-geometry | copp-alma-road-from-boondara-grove-to-raith-court | No source has a line for Alma Road (Boondara Grove to Raith Court) | — |
| missing-geometry | copp-alma-road-from-raith-court-to-hotham-street | No source has a line for Alma Road (Raith Court to Hotham Street) | — |
| missing-geometry | copp-alma-road-from-hotham-street-to-wavenhoe-avenue | No source has a line for Alma Road (Hotham Street to Wavenhoe Avenue) | — |
| missing-geometry | copp-alma-road-from-wavenhoe-avenue-to-alexandra-street | No source has a line for Alma Road (Wavenhoe Avenue to Alexandra Street) | — |
| missing-geometry | copp-alma-road-from-alexandra-street-to-wilgah-street | No source has a line for Alma Road (Alexandra Street to Wilgah Street) | — |
| missing-geometry | copp-alma-road-from-wilgah-street-to-lansdowne-road | No source has a line for Alma Road (Wilgah Street to Lansdowne Road) | — |
| missing-geometry | copp-alma-road-from-lansdowne-road-to-holroyd-avenue | No source has a line for Alma Road (Lansdowne Road to Holroyd Avenue) | — |
| missing-geometry | copp-alma-road-from-holroyd-avenue-to-orrong-road | No source has a line for Alma Road (Holroyd Avenue to Orrong Road) | — |
| missing-geometry | copp-argyle-street-from-chapel-street-to-queen-street | No source has a line for Argyle Street (Chapel Street to Queen Street) | — |
| missing-geometry | copp-boondara-grove-from-alma-road-to-westbury-grove | No source has a line for Boondara Grove (Alma Road to Westbury Grove) | — |
| missing-geometry | copp-cardigan-street-from-hotham-street-to-alexandra-street | No source has a line for Cardigan Street (Hotham Street to Alexandra Street) | — |
| missing-geometry | copp-crews-street-from-chapel-street-to-queen-street | No source has a line for Crews Street (Chapel Street to Queen Street) | — |
| missing-geometry | copp-dean-avenue-from-holroyd-avenue-to-orrong-road | No source has a line for Dean Avenue (Holroyd Avenue to Orrong Road) | — |
| missing-geometry | copp-evelyn-street-from-dead-end-to-inkerman-street | No source has a line for Evelyn Street (Dead End to Inkerman Street) | — |
| missing-geometry | copp-godfrey-avenue-from-phillips-street-to-raglan-street | No source has a line for Godfrey Avenue (Phillips Street to Raglan Street) | — |
| missing-geometry | copp-graylings-grove-from-west-end-to-phillips-street | No source has a line for Graylings Grove (West End to Phillips Street) | — |
| missing-geometry | copp-graylings-grove-from-phillips-street-to-east-end | No source has a line for Graylings Grove (Phillips Street to East End) | — |
| missing-geometry | copp-hammerdale-avenue-from-alma-road-to-young-street | No source has a line for Hammerdale Avenue (Alma Road to Young Street) | — |
| missing-geometry | copp-holroyd-avenue-from-alma-road-to-dean-avenue | No source has a line for Holroyd Avenue (Alma Road to Dean Avenue) | — |
| missing-geometry | copp-holroyd-avenue-from-dean-avenue-to-montague-avenue-connector | No source has a line for Holroyd Avenue (Dean Avenue to Montague Avenue Connector) | — |
| missing-geometry | copp-hotham-street-from-alma-road-to-wavenhoe-avenue | No source has a line for Hotham Street (Alma Road to Wavenhoe Avenue) | — |
| missing-geometry | copp-hotham-street-from-wavenhoe-avenue-to-mooltan-avenue | No source has a line for Hotham Street (Wavenhoe Avenue to Mooltan Avenue) | — |
| missing-geometry | copp-hotham-street-from-mooltan-avenue-to-cardigan-street | No source has a line for Hotham Street (Mooltan Avenue to Cardigan Street) | — |
| missing-geometry | copp-hotham-street-from-cardigan-street-to-lambert-grove | No source has a line for Hotham Street (Cardigan Street to Lambert Grove) | — |
| missing-geometry | copp-hotham-street-from-lambert-grove-to-inkerman-street | No source has a line for Hotham Street (Lambert Grove to Inkerman Street) | — |
| missing-geometry | copp-inkerman-street-from-hotham-street-to-alexandra-street | No source has a line for Inkerman Street (Hotham Street to Alexandra Street) | — |
| missing-geometry | copp-inkerman-street-from-alexandra-street-to-wilgah-street | No source has a line for Inkerman Street (Alexandra Street to Wilgah Street) | — |
| missing-geometry | copp-inkerman-street-from-wilgah-street-to-kalymna-grove | No source has a line for Inkerman Street (Wilgah Street to Kalymna Grove) | — |
| missing-geometry | copp-inkerman-street-from-kalymna-grove-to-marne-street | No source has a line for Inkerman Street (Kalymna Grove to Marne Street) | — |
| missing-geometry | copp-inkerman-street-from-marne-street-to-orrong-road | No source has a line for Inkerman Street (Marne Street to Orrong Road) | — |
| missing-geometry | copp-jervois-street-from-hammerdale-avenue-to-inkerman-street | No source has a line for Jervois Street (Hammerdale Avenue to Inkerman Street) | — |
| missing-geometry | copp-kalymna-grove-from-kalymna-grove-connector-to-inkerman-street | No source has a line for Kalymna Grove (Kalymna Grove Connector to Inkerman Street) | — |
| missing-geometry | copp-king-street-from-dead-end-to-inkerman-street | No source has a line for King Street (Dead End to Inkerman Street) | — |
| missing-geometry | copp-lambert-grove-from-dead-end-to-hotham-street | No source has a line for Lambert Grove (Dead End to Hotham Street) | — |
| missing-geometry | copp-lansdowne-road-from-alma-road-to-marne-street | No source has a line for Lansdowne Road (Alma Road to Marne Street) | — |
| missing-geometry | copp-leslie-street-from-dead-end-to-inkerman-street | No source has a line for Leslie Street (Dead End to Inkerman Street) | — |
| missing-geometry | copp-malakoff-street-from-dead-end-to-inkerman-street | No source has a line for Malakoff Street (Dead End to Inkerman Street) | — |
| missing-geometry | copp-marne-street-from-montague-avenue-to-lansdowne-road | No source has a line for Marne Street (Montague Avenue to Lansdowne Road) | — |
| missing-geometry | copp-marne-street-from-lansdowne-road-to-inkerman-street | No source has a line for Marne Street (Lansdowne Road to Inkerman Street) | — |
| missing-geometry | copp-montague-avenue-from-montague-avenue-connector-to-marne-street | No source has a line for Montague Avenue (Montague Avenue Connector to Marne Street) | — |
| missing-geometry | copp-montague-avenue-from-marne-street-to-southern-connector | No source has a line for Montague Avenue (Marne Street to Southern Connector) | — |
| missing-geometry | copp-mooltan-avenue-from-hotham-street-to-dead-end | No source has a line for Mooltan Avenue (Hotham Street to Dead End) | — |
| missing-geometry | copp-orrong-road-from-alma-road-to-dean-avenue | No source has a line for Orrong Road (Alma Road to Dean Avenue) | — |
| missing-geometry | copp-orrong-road-from-dean-avenue-to-montague-avenue-connector | No source has a line for Orrong Road (Dean Avenue to Montague Avenue Connector) | — |
| missing-geometry | copp-orrong-road-from-montague-avenue-connector-to-southern-connector | No source has a line for Orrong Road (Montague Avenue Connector to Southern Connector) | — |
| missing-geometry | copp-orrong-road-from-southern-connector-to-inkerman-street | No source has a line for Orrong Road (Southern Connector to Inkerman Street) | — |
| missing-geometry | copp-phillips-street-from-graylings-grove-to-godfrey-avenue | No source has a line for Phillips Street (Graylings Grove to Godfrey Avenue) | — |
| missing-geometry | copp-phillips-street-from-godfrey-avenue-to-argyle-street | No source has a line for Phillips Street (Godfrey Avenue to Argyle Street) | — |
| missing-geometry | copp-prentice-street-from-dead-end-to-inkerman-street | No source has a line for Prentice Street (Dead End to Inkerman Street) | — |
| missing-geometry | copp-queen-street-from-argyle-street-to-crews-street | No source has a line for Queen Street (Argyle Street to Crews Street) | — |
| missing-geometry | copp-queen-street-from-crews-street-to-inkerman-street | No source has a line for Queen Street (Crews Street to Inkerman Street) | — |
| missing-geometry | copp-raglan-street-from-alma-road-to-godfrey-avenue | No source has a line for Raglan Street (Alma Road to Godfrey Avenue) | — |
| missing-geometry | copp-raglan-street-from-godfrey-avenue-to-inkerman-street | No source has a line for Raglan Street (Godfrey Avenue to Inkerman Street) | — |
| missing-geometry | copp-raith-court-from-alma-road-to-dead-end | No source has a line for Raith Court (Alma Road to Dead End) | — |
| missing-geometry | copp-ravens-grove-from-alma-road-to-westbury-grove | No source has a line for Ravens Grove (Alma Road to Westbury Grove) | — |
| missing-geometry | copp-sebastopol-street-from-dead-end-to-inkerman-street | No source has a line for Sebastopol Street (Dead End to Inkerman Street) | — |
| missing-geometry | copp-wavenhoe-avenue-from-hotham-street-to-alma-road | No source has a line for Wavenhoe Avenue (Hotham Street to Alma Road) | — |
| missing-geometry | copp-westbury-grove-from-westbury-street-to-ravens-grove | No source has a line for Westbury Grove (Westbury Street to Ravens Grove) | — |
| missing-geometry | copp-westbury-grove-from-ravens-grove-to-boondara-grove | No source has a line for Westbury Grove (Ravens Grove to Boondara Grove) | — |
| missing-geometry | copp-westbury-grove-from-boondara-grove-to-dead-end | No source has a line for Westbury Grove (Boondara Grove to Dead End) | — |
| missing-geometry | copp-westbury-street-from-alma-road-to-westbury-grove | No source has a line for Westbury Street (Alma Road to Westbury Grove) | — |
| missing-geometry | copp-westbury-street-from-westbury-grove-to-inkerman-street | No source has a line for Westbury Street (Westbury Grove to Inkerman Street) | — |
| missing-geometry | copp-wilgah-street-from-alma-road-to-kalymna-grove-connector | No source has a line for Wilgah Street (Alma Road to Kalymna Grove Connector) | — |
| missing-geometry | copp-wilgah-street-from-kalymna-grove-connector-to-inkerman-street | No source has a line for Wilgah Street (Kalymna Grove Connector to Inkerman Street) | — |
| missing-geometry | copp-young-street-from-hammerdale-avenue-to-inkerman-street | No source has a line for Young Street (Hammerdale Avenue to Inkerman Street) | — |

