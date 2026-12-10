# City of Melbourne system lists and offline addresses

The [shared CivicMAPS catalogue](https://github.com/TechCorp25/CivicMaps-rebuild/blob/a96604163c6ba4fd23a43b3c8b88f2d6835922c1/data/catalog/city-of-melbourne/README.md) records the pinned Pin Force and CivicMaps-preview sources for these files.

## Install the system lists

- In standalone PlateWatch, open **Import lists**, choose **City of Melbourne system lists**, review the import and press **Import**. Search Home by street, council segment ID such as `com-21649`, or an exact bay plate such as `bay 67857`.
- In EnforcementMAPS mode, a manager can choose [`system-lists.json`](../../public/melbourne/system-lists.json) from the Console **Lists** page and publish it to handsets. The console adds new rows and preserves lists already held by ID or release extent. An interrupted publication can be retried with the same file.

The package contains 3,236 lists covering 3,234 named road segments. Some segments have separate kerb-side lists. The source parking-zone identifiers and 89 bay links are searchable references. System lists imported from this package start with **Restrictions to enter**. Record or verify the current signed controls before scanning on those kerbs. Historical signs, observations, bay positions where supplied, all 3,974 road records and their intersection endpoints, and unassigned street-address records are in [`reference.json`](reference.json). Source road polygons and original extracts are in the CivicMAPS catalogue.

## Use GPS for permits

When a timed scan finds a valid RP permit on a City of Melbourne segment, PlateWatch can use the offline directory if the permit arrived with a street and street number without coordinates. It compares the GPS fix at capture to the closest address point and checks the exact street number, street type and council segment. It asks for visual confirmation when the fix is stale, inaccurate, near competing addresses or outside the directory. Imported permit coordinates take precedence. The result remains a cue for officer review and does not change permit scope or automatically decide an outcome.

The device index includes 62,333 numbered address points assigned by the inherited directory. It excludes the 1,029 unassigned source rows and assigned rows without usable number labels. A street number shared across segments cannot produce an automatic match when the correct segment is unresolved. The data is bundled with Android and cached by the PWA. The lookup runs on the device without sending the GPS fix or permit address to a geocoder. Council address and road sources are attributed as CC BY 4.0 in the upstream catalogue.

## Regenerate

From PlateWatch, run `npm run melbourne:import -- /path/to/CivicMaps-rebuild` with the shared-data checkout. Append `--check` to compare the generated files without rewriting them. The separate older archives identified in ChatGPT Library are still pending retrieval upstream.
