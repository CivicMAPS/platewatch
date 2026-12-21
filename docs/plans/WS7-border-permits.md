# WS7: Border permits on boundary streets (CoPP RPA 23 / 24, Armstrong Street)

Council data (plates, permit numbers, addresses) is never committed. Tests use made-up entries.

## Owner decisions

Locked 21/12/2026 (from the WS7 brief):

1. Armstrong St is the boundary: east-side kerbs are RPA 23, west-side kerbs are RPA 24.
2. Both sides accept permits for 23, 23B, 24 and 24B.
3. A border permit (nnB) counts on the kerbs of its street(s), in both areas it borders, and not on other streets.
4. Kerferd Rd east is RPA 24; the west side (RPA 25) is out of scope.
5. Pending kerbs stay timed placeholders; list names stay as in the source files.

Q4, answered 21/12/2026 with the owner's CoPP permit code table. It replaces the 9/12/2026 rule that a resident permit applies at its address street only:

| Prefix | Counts |
| --- | --- |
| PKRP | anywhere in its parking area |
| PKRC | its parking area + foreshore parking |
| PKCB | its parking area + foreshore parking |
| PKCC | its parking area + foreshore parking (still time-limited) |
| PKFS | foreshore parking only |

Owner's words: "area permits are applicable anywhere within the applicable area except outside commercial properties".

Q1, answered 21/12/2026 ("build acceptedAreas"):

- a kerb keeps `rpa` as its own area and lists the other areas it accepts in `acceptedAreas`;
- a border permit (23B) then counts only on kerbs that list 23B, which gives decision 3 without a street check;
- this makes Q2 unnecessary.

## Open

- Q3: whether the other border areas are done now. It's a data job: the `permit_area` column or the kerb editor.
- Commercial-frontage exception: not modelled yet (no kerb flag exists).
- Publishing the Armstrong St republish file (owner), see below.

## Log

### 21/12/2026 · Prefix map follows the owner's table

- `COPP_PERMIT_PREFIXES`:
  - PKRP → RPA;
  - PKRC → RPA + FS;
  - PKCB → RPA + FS.
- The `RP` (address street) type stays for other councils.
- Side effects:
  - CoPP resident permits no longer go through the GPS address match;
  - a PKRP, PKRC or PKCB record now needs `parkingAreaCode` to pass `validatePermitRecord`.

### 21/12/2026 · `acceptedAreas` on kerbs

- **Engine:** `kerbAreas()` gives a kerb's own area and its other accepted areas. `findPermits`, `zoneScope` (through `kerbPermitZone`, and permit-zone lists) and `flagApplies` all use it.
- **Importer:** `permit_area` = `23;24;23B;24B`. The first value is `rpa`; the rest become `acceptedAreas`. A bad code is reported and left out. A re-import that gives `permit_area` replaces the list or clears it. The geometry importer takes the first value as the zone.
- **Backup:** keeps area codes only, in upper case, without repeats or the kerb's own area.
- **Kerb form:** the console editor has an "Also accepts" field, which needs the kerb's own RPA. "No residential permit restrictions" clears the list, on the handset form too.
- **Console:** the list summary includes `acceptedAreas`. The RPA filter, its choices, the search and the row text all show the other areas, e.g. `RPA 23 (+24, 23B, 24B)`. The handset search index includes them too.

### 21/12/2026 · Armstrong St republish file

The owner runs this outside the repository, on the lists exported from the server:

```
npm run border:kerbs -- ~/ws7/armstrong-street.backup.json ~/ws7/copp-lists.backup.json [~/ws7/permit-lists.backup.json]
```

- **What the script writes:** only the copp kerbs on Armstrong St. Each keeps its ID, external ID and own RPA.
- **Accepted areas:** RPA 23 kerbs get 24, 23B and 24B; RPA 24 kerbs get 23, 23B and 24B.
- **Permit lists:** each kerb is linked to COPP-RPA-23, -23B, -24 and -24B, using the list IDs found by name in the input.
- **The script stops when:**
  - a permit list is missing or two lists share its name;
  - a kerb has another RPA or is marked "no residential permit restrictions";
  - the count isn't 17 (`--expect N` changes it).
- **Before writing,** it checks that the file restores through `parseBackup` with the same kerbs.

### 21/12/2026 · Codex P2 on #126: release export kept only `rpa`

- **Problem:** the handset's Release (JSON) and Tables (CSV) exports wrote only the kerb's own RPA. A re-import therefore turned a boundary kerb into a single-area one.
- **Fix:** the export now assigns the kerb's own RPA zone first, then one zone per accepted area. The import reads the first RPA as `rpa` and the rest as `acceptedAreas`. A split by RPA keeps them too.
- **Test:** `tests/kerbsideRelease.test.ts` (fails without the fix).

### 21/12/2026 · Codex P2 on #126: onboarded kerbs missed by the republish script

- **Problem:** the script read the council from `externalId` first. On an onboarded kerb that ID starts with the linking ID (`482771930-…`), so the kerb was skipped.
- **Fix:** the script now reads `displayId` first, as the engine does.
- **Test:** `tests/borderKerbs.test.ts` (fails without the fix).
