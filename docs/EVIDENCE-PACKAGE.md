# Evidence package (owner direction 15/12/2026)

Once an infringement is issued or served, its evidence package can be reviewed in two places:

- **Management, internal review and prosecutions:** the A4 PDF in CommandMAPS
  (`/api/console/infringements/:number/package.pdf`). The backend builds it on request from what it
  holds, so later changes are always included.
- **The issuing officer:** the handset. **Home → Today → Issued** lists every infringement the
  officer issued on that handset, newest first. A voided number stays in the list and links to the
  number that replaced it. Tapping one opens the package, one screen per part of the evidence.

| Screen | Shows | What the officer can do |
|---|---|---|
| Notice | A copy of the notice as printed, read back from the label sent to the printer (`src/lib/noticeCopy.ts`). A notice that was not printed on the street is shown as issued, with the service method used. | Nothing: it is what the driver received. |
| Offence | The legally required details: offence, street, between streets, side, vehicle, times, service. **Locked.** | **Reissue to correct.** The original is voided and permanently linked to the new number. |
| Photos | Every photo kept: scan evidence, photos taken at issue and photos added since. Removed photos are listed separately, with the reason. | Add a photo (camera or upload; officers don't tag what a photo shows: owner, 15/12/2026). Remove a photo while at least three stay; a reason is required. |
| Map | Where the vehicle was (GPS of the scan the notice was issued from). | Open a larger map. |
| Notes | The note made at issue (locked) and the notes added since. | Add a note. |

## Rules

- **Locked details change only by reissue.** An error in the street segment, between streets,
  offence code or vehicle details voids the original (`active = false`) and issues a new number with
  the corrected details (`active = true`). The two are linked permanently (`reissueOf` /
  `reissuedBy`). The customer receives only the new notice, whether the error is caught at the
  kerb or later. The voided original is never printed again and is never sent to the customer.
- **Photos.**
  - At least three must stay.
  - A removed photo is not deleted. The backend keeps its bytes and hash, marked removed with who,
    when and why.
  - It is left out of the package photographs and anything the customer sees, and listed in the
    package's audit trail.
- **Notes** (at issue and added later) are for the council's prosecutions and review teams. They
  support the officer's decision at internal review, at a customer's request for review, or in
  court. They are never on the notice or in customer correspondence.
- Each change is signed on the handset and chained to the infringement (see
  [BACKEND.md](BACKEND.md) §2, "Evidence amendments"). It works offline and is sent on the next
  sync. Only the device that issued the number can change its evidence.

## Deployment

The backend side needs migration `023_infringement_amendments`, so it takes effect only after a
deploy, and the owner approves each deploy. Until the server is updated:

- the handset still records changes, signed and queued;
- it reports that the server must be updated, and sends them once `/api/health` lists
  `evidence-amendments`.
