# PlateWatch data governance

Three documents, to be used together whenever data is collected, built, checked or published for PlateWatch.

| | Document | Answers |
|---|---|---|
| 1 | [Data overview](1-DATA-OVERVIEW.md) | What data does PlateWatch hold, what is each type for, and who controls it? |
| 2 | [Data schemas](2-DATA-SCHEMAS.md) | How must each type be shaped, structured and formatted? |
| 3 | [Data requirements](3-DATA-REQUIREMENTS.md) | What is non-negotiable when building a data file? |

**Building a file?** Copy the example in document 2, then work through the checklist at the end of document 3.

**Which document wins?** For how a file is read, the code wins: `src/lib/importer.ts`, `src/lib/backup.ts` and
`server/lists.ts`. The CSV and JSON examples in document 2 are run through that code by
`tests/dataGovernance.test.ts`, so an example that stops working fails the build. More detail on each column is in
[IMPORT-TEMPLATES.md](../IMPORT-TEMPLATES.md), and on releases in [KERBSIDE-RELEASE.md](../KERBSIDE-RELEASE.md).

**Changing the rules.** A change to a file format, a permit rule or a requirement here is made in the same pull request
as the code that enforces it. Every plate, permit, address and street in these documents is made up.

Status: first issue, 28 December 2026, for the owner's review. Checked against PlateWatch 1.13.0 and the import checks added
with these documents.
