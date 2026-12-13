# Infringement hand-off contract (1.0 and 1.1)

Workstream 1 of the CivicMaps integration readiness review (13/12/2026): *infringement contract
compatibility*. This document covers the payload PlateWatch passes to the Issue Infringement wizard
(WF-S31). The wizard sends it back inside the signed issued record.

## Versions

| Version | Schema | Status |
|---|---|---|
| 1.0 | `schemas/platewatch-infringement-handoff.v1.schema.json` | **Frozen.** Byte-identical to the copy CivicMaps embeds (CivicMaps-rebuild `baa741b`, `apps/platewatch/schemas/`, taken from PlateWatch `3d54c39`). Do not edit it. |
| 1.1 | `schemas/platewatch-infringement-handoff.v1.1.schema.json` | Current. 1.0 plus the five additions below and nothing else. |

1.1 adds:

| Path | Purpose |
|---|---|
| `offence.decisionRule` | Time-first offence decision (701 before 702) |
| `payment.method` | Automatic lookup or the officer's own check (WF-S30 rev B) |
| `payment.lastValidPayment` | Latest payment found for another area, segment or side (WF-S30 30i) |
| `evidence[].role = "payment_ticket"` | Photo of an expired dashboard ticket (OQ30-3) |
| `sighting.positionCheck` | "Same position? (tyre/valve)" answer on an overstay (field test 2026-12-07 1.4) |

The list is `V1_1_ADDITIONS` in `src/lib/handoffContract.ts`. A test removes these five additions
from the 1.1 schema and checks that the result equals 1.0. Any other change to 1.1 fails it.

Any further change needs a new version (1.2 and on) and its own schema file. Existing versions are
never edited.

## Labelling (the builder)

`buildHandoff` labels each payload with the **lowest version that describes it**
(`minimumHandoffVersion`):

- A payload that uses none of the 1.1 additions is labelled `1.0`. It validates against the frozen
  CivicMaps schema.
- Otherwise it is labelled `1.1`.

## Acceptance (the verifier)

`server/handoffContract.ts` → `checkHandoff`, called from `server/verify.ts`:

| Label | Content | Result | Profile recorded |
|---|---|---|---|
| `1.1` | valid 1.1 | accepted | `1.1` |
| `1.0` | valid 1.0 | accepted | `1.0` |
| `1.0` | fails 1.0, valid under the 1.1 rules | accepted | `1.0-standalone` |
| `1.0` / `1.1` | anything else | number **rejected** (`invalid_handoff`), statement kept in the chain | — |
| other / missing | — | number **rejected** | — |

`1.0-standalone` covers records that standalone PlateWatch 1.4–1.6 built with 1.1 fields but still
labelled `1.0`, before the versions were split. They are signed and may already be queued on
handsets. They are **never relabelled or rewritten**: the check runs on a relabelled copy, and the
record's signed hash must still match.

The profile is stored on the `issued` event (`infringement_events.data.handoffContract`).

## Host version gate (before a number is allocated)

The host declares what its wizard and verifier accept in `EnforcementMapsHost.handoffVersions`:

- A host that declares nothing predates versioning and is treated as **1.0 only**. CivicMaps
  embedded PlateWatch 1.0.0 is in this group.
- The development backend host declares `['1.0', '1.1']`.

`assertHostAcceptsHandoff` runs on the scan and record screens after the payload is built and
before the wizard opens. A payload the host cannot take is stopped there with a message ("Update
EnforcementMAPS before issuing"). No infringement number is allocated or consumed. This addresses
the review's finding that an officer could finish a newer workflow and only be rejected at
confirmation.

## Authority

The contract does not touch number allocation or signing. CivicMaps remains the infringement-number
and signing authority: EnforcementMAPS handset enrolment, number pools, signed statements, and
confirmation. Nothing in `src/lib/inNumber.ts`, `src/lib/signer.ts` or the chain checks changed.

## Adopting it in CivicMaps (order matters)

1. **Hosted verifier first.** Copy `schemas/platewatch-infringement-handoff.v1.1.schema.json` and
   `server/handoffContract.ts` into `apps/platewatch`. In `server/verify.ts` (`applyVerifiedIssue`),
   replace `validateHandoff(r.handoff)` with `checkHandoff(r.handoff).ok`. The 1.0 schema file is
   already identical and does not change.
2. Deploy the verifier. Payloads already queued (1.0 and standalone-labelled 1.0) stay valid.
3. **Then the hosts.** Set `handoffVersions: ['1.0', '1.1']` on the EnforcementMAPS host only where
   step 2 is live.
4. Then ship the newer PlateWatch client. Until step 3, it keeps issuing 1.0 payloads to that host and
   stops a 1.1 payload before allocation.

## Evidence

| Check | Where |
|---|---|
| 1.0 schema is byte-identical to CivicMaps `baa741b` (SHA-256 `36008e50…`; also compared with a checkout when `CIVICMAPS_REBUILD_DIR` is set) | `tests/handoffContract.test.ts` |
| 1.1 = 1.0 + exactly the five additions | `tests/handoffContract.test.ts` |
| The five review failures are reproduced against 1.0 with the same errors, then accepted (`1.0-standalone` unchanged; `1.1` when relabelled) | `tests/fixtures/handoff/standalone-1.0/`, `tests/handoffContract.test.ts` |
| Payloads from the CivicMaps embedded builder (captured from its own tests at `baa741b`) stay valid as `1.0` | `tests/fixtures/handoff/embedded-1.0/` |
| Every addition, alone, needs 1.1; the detector agrees with the schema | `tests/handoffContract.test.ts` |
| Signed issue of 1.0, standalone 1.0 and 1.1 records through the verifier; stored record hash = signed hash; invalid 1.1 rejected, chain kept | `tests/server.test.ts` (PostgreSQL) |
| Builder labels 1.0 when no addition is used, 1.1 otherwise | `tests/infringement.test.ts` |

## Not yet verified

- The CivicMaps hosted verifier running this contract. CivicMaps was only read, not changed, so
  this needs the adoption steps above and its own CI.
- Signed issue, confirmation, rejection and reissue end to end on an upgraded handset, including
  bundles that were queued before the upgrade.
