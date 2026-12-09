# City of Port Phillip road segments (December 2026)

`copp-road-segments.csv` is the CoPP road segment import supplied by the owner on 09/12/2026, in
the timed-segments template (`docs/IMPORT-TEMPLATES.md`). It has 458 rows covering 322 segments:
patrol zone 13 / RPA 25 (Albert Park), zone 10 (South Melbourne), and a few kerbs in Balaclava,
Elwood and Southbank.

- 20 rows have signs supplied. The other 438 are `pending_field_capture` placeholders. Map labels
  read from IntraMaps (e.g. `1P (time_limit)`) are kept in the notes until the signs are
  checked in the field.
- It imports with no issues and makes 457 lists (453 timed, 4 permit zones).

**Data classification (owner, 09/12/2026):** road segments and kerbside restrictions are public
reference data. They can be obtained by anyone without restriction and are not a security risk.
This kind of data is to form globally available, searchable content across CivicMAPS tenants,
users and branches, while staying maintained by the council it applies to (here `copp`).
Operational records stay isolated per council. The development server is single-council, so a
shared catalogue across tenants is not built yet.
