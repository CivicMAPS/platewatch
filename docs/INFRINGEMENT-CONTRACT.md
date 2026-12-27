# Infringement hand-off contract (1.0, 1.1, 1.2 and 1.3)

Workstream 1 of the CivicMaps integration readiness review (13/12/2026): *infringement contract
compatibility*. This document covers the payload PlateWatch passes to the Issue Infringement wizard
(WF-S31). The wizard sends it back inside the signed issued record.

> **Release gate.** No PlateWatch release containing this contract ships before CivicMaps has
> adopted the 1.1 verifier (step 1 below). See [Release gate](#release-gate).

> **Times (15/12/2026).** `times.timeFrom` is the hand-off's *basis time* (first sighting, or the
> paid to of an expired session). It is not the notice's time from. The notice's four times
> (time from = `times.firstSightingAt`, offence time, time to, issued) are derived from fields
> 1.0 and 1.1 already carry; see [INFRINGEMENT-TIMES.md](INFRINGEMENT-TIMES.md). The contract
> is unchanged.

## Versions

| Version | Schema | Status |
|---|---|---|
| 1.0 | `schemas/platewatch-infringement-handoff.v1.schema.json` | **Frozen.** The contract CivicMaps embeds. Do not edit it. |
| 1.1 | `schemas/platewatch-infringement-handoff.v1.1.schema.json` | **Frozen.** 1.0 plus the five additions below and nothing else. Every 701 and 702 hand-off. |
| 1.2 | `schemas/platewatch-infringement-handoff.v1.2.schema.json` | **Frozen** (owner 15/12/2026). 1.1 plus offence 728 and nothing else. Only 728 hand-offs use it. |
| 1.3 | `schemas/platewatch-infringement-handoff.v1.3.schema.json` | Current (owner 27/12/2026). 1.2 plus offence 621 and nothing else. Only 621 hand-offs use it. |

### Which commits the 1.0 file is pinned to

The test pins the 1.0 file by its SHA-256 `36008e501212354a24f2ce6ee56e248c11c40a87c06f8f5beb8bb7d65e37132b`.
The two commit references describe the same bytes:

- **PlateWatch `3d54c390c2e3c0ae0e1614be993b51f5145a1368`** (PR #10) is where the file came from.
  CivicMaps-rebuild `apps/platewatch/HOST-INTEGRATION.md` names this commit as the source of the
  embedded copy.
- **CivicMaps-rebuild `baa741b0b58888a7898cc93a996610a5ee5abef1`** (main on 13/12/2026) is the commit
  the check was made against. Its `apps/platewatch/schemas/platewatch-infringement-handoff.v1.schema.json`
  has this hash.

The hash is the same at both commits: the CivicMaps copy is still byte-identical to its source. The
pin in `tests/handoffContract.test.ts` is the CivicMaps-rebuild `baa741b` file. With
`CIVICMAPS_REBUILD_DIR` set, the test also compares bytes against that checkout.

### What 1.1 adds

| Path | Purpose | How often the current client sets it |
|---|---|---|
| `offence.decisionRule` | Time-first offence decision (701 before 702) | **On every new hand-off.** It is set whenever the scan has `meta.timingLocation`, and every scan on a timed list gets one (`src/ui/views/scan.ts`, scan metadata). Infringements are only offered on timed lists. Only scans captured before `timingLocation` existed lack it. |
| `sighting.positionCheck` | "Same position? (tyre/valve)" (field test 2026-12-07 1.4) | **On every 701 from an overstay.** The builder refuses an overstay without it. Absent on a 702 at the first sighting. |
| `payment.method` | Automatic lookup or the officer's own check (WF-S30 rev B) | **Whenever the hand-off carries a payment check made by the current client.** Lookups and manual checks both set it (`src/lib/paymentLookup.ts`). |
| `payment.lastValidPayment` | Latest payment for another area, segment or side (WF-S30 30i) | Only when the lookup found payments elsewhere and none here. |
| `evidence[].role = "payment_ticket"` | Photo of an expired dashboard ticket (OQ30-3) | Only for an expired ticket with its photo. |

**In practice every hand-off from the current client is 1.1**, because of `decisionRule` alone.
The browser smoke test checks this: the scan-screen 702 hand-off is 1.1 with `decisionRule` and
`payment.method`, and the record-screen 702 hand-off is 1.1 with `decisionRule` and `payment_ticket`.
Labelling payloads with the lowest version does not keep these at 1.0. It only matters for records
captured before `timingLocation` existed.

`V1_1_ADDITIONS` in `src/lib/handoffContract.ts` lists the five additions. A test removes them from
1.1 and checks that what is left equals 1.0. Any other change to 1.1 fails it. A further change
needs a new version (1.2 and on) and its own schema file; existing versions are never edited.

### What 1.2 adds (owner 15/12/2026)

Offence **728**: parked in a permit zone without a valid permit (Road Safety Road Rules 2017
r 185(1)). It is offered on a permit-zone check (a permit-zone list, or a timed kerb that is a permit
zone at the time) when no permit held for the plate counts there and the officer has checked the
vehicle for a displayed permit (`src/lib/infringement.ts` → `buildPermitZoneHandoff`).

| Path | Purpose |
|---|---|
| `offence.suggestedCode = 728` | The offence. The wizard offers 728 only, and a 701 or 702 hand-off can never be issued as 728 (`offenceLocked`, client and verifier). |
| `offence.basis = no_valid_permit` | Why: no permit counting here. |
| `offence.spaceType = permit_zone` | Where. |
| `offence.permitCheck` | `permitsOnRecord` (held for the plate, none counting here), `checkedAt` (the officer's vehicle check), `zone` (council and area). Required for 728, refused on any other code. |
| `sighting.observationId = null` | A permit-zone check starts no timing. 701 and 702 still require a timing. |

A 728 has no timing and no payment: time from and time to are the scan; there is no 702
classification and no position check. `V1_2_ADDITIONS` in `src/lib/handoffContract.ts` lists them; a
test removes them from 1.2 and checks that what is left equals 1.1, as for 1.1 and 1.0.

The verifier (`server/verify.ts`) accepts offence 728 only from a hand-off that validates as 1.2.
The standalone server lists `handoff-1.2` on `/api/health`, and migration `022_offence_728` adds 728
to the `infringements.offence_code` check.

### What 1.3 adds (owner 27/12/2026)

Offence **621**: stopped contrary to a no parking sign (Road Safety Road Rules 2017 r 168(1)). It is
offered on a kerb whose No Parking sign is entered for the whole kerb, when a second scan shows the
vehicle after the time allowed to stop.

| Path | Purpose |
|---|---|
| `offence.suggestedCode = 621` | The offence. The wizard offers 621 only, and no other hand-off can be issued as 621. |
| `offence.basis = no_parking` | Why: still there after the time allowed to stop. |
| `offence.spaceType = no_parking` | Where. |

`offence.limitMinutes` is the time allowed to stop: 2 minutes, the time on the sign when it shows one,
or 5 with a disability permit on record. A 621 has no payment and no 702 classification, and it needs
the position check, as a 701 does.

**A host must not finalise a 621 before 5 minutes from `times.firstSightingAt`,** or `limitMinutes`
when that is longer (`issueOpensFor` in `src/lib/issuance.ts`). The hand-off can arrive earlier, from
2 minutes, so the officer can prepare it. The verifier refuses an early one with `too_early`, and a
621 whose second scan is not past the allowance. The same wait applies to an official warning, on the
handset.

The verifier accepts 621 only from a hand-off that validates as 1.3. The standalone server lists
`handoff-1.3` on `/api/health`, and migration `034_offence_621` adds 621 to the
`infringements.offence_code` check. As for 1.2, there is no new release gate: a host without 1.3 stops
a 621 before its wizard opens, with no number used, and keeps issuing the rest.

## Labelling (the builder)

`buildHandoff` labels each payload with the **lowest version that describes it**
(`minimumHandoffVersion`): `1.0` when it uses none of the additions, `1.2` when it uses a 1.2 addition
(a 728), `1.3` when it uses a 1.3 addition (a 621), otherwise `1.1`.

## Acceptance (the verifier)

`server/handoffContract.ts` → `checkHandoff`, called from `server/verify.ts`:

| Label | Content | Result | Profile recorded |
|---|---|---|---|
| `1.1` | valid 1.1 | accepted | `1.1` |
| `1.0` | valid 1.0 | accepted | `1.0` |
| `1.0` | fails 1.0, valid under the 1.1 rules, **signed-bundle path only** | accepted | `1.0-standalone` |
| `1.0` | fails 1.0, any other path (CivicMaps `confirmIssued`) | number **rejected** (`invalid_handoff`) | — |
| `1.0` / `1.1` | anything else | number **rejected** (`invalid_handoff`); the statement is kept in the chain | — |
| other / missing | — | number **rejected** | — |

After a hand-off passes the contract, the verifier applies the position check rules
(`positionCheckRefusal`; owner decisions 13/12/2026). Each refusal is `position_check`: the number is
rejected and the chain is kept, as for any business rule.

| Hand-off | Position check | Result |
|---|---|---|
| any label, any offence | answered "moved" (`samePosition` not `true`) | refused |
| `1.1`, offence 701 | missing | refused |
| `1.1`, offence 701 | "same" | accepted |
| `1.0-standalone` (bundle path), 701 | missing | accepted: some were signed before the check existed |
| `1.1` or `1.0-standalone`, offence 702 | missing | accepted |
| plain `1.0` | never carries one | accepted |

The schema allows `false`, but the client never opens the wizard on that answer, and the verifier
does not trust the client. A genuine 1.1 701 always carries the check: 701 is offered only on an
overstay scan, and the client asks "Same position?" before the wizard (`needsPositionCheck`,
`buildHandoff`).

A rejection lists the first three schema errors. For a `1.0` record that fails both checks they are
labelled `as 1.0:` (its own contract) and `as standalone 1.0 (1.1 rules):`, interleaved.

`1.0-standalone` covers records that standalone PlateWatch built with 1.1 fields while still
labelling them `1.0` (Nov–Dec 2026, before the split). The verifier accepts them only on the
signed-bundle path (`POST /api/infringements/statements`), which standalone handsets use
(`checkHandoff(h, { allowStandalone1_0: true })`). CivicMaps' embedded `confirmIssued` path only
ever receives plain 1.0 from its own builder, so there 1.0 means strict 1.0.

**When the bundle path stops accepting `1.0-standalone`** (owner decision 13/12/2026): once
**every** standalone handset runs a client with this contract (which labels these records 1.1)
**and** has no queued bundles left, **and** a fixed cut-off date set by the owner has passed. From
then on, 1.0 means strict 1.0 on every path. **The cut-off date is an open owner decision; none is
set.** Until it is, `allowStandalone1_0` stays on for the bundle path. They are signed and may already be queued on
handsets. They are **never relabelled or rewritten**: the check runs on a relabelled copy, and the
record's signed hash must still match. The profile is stored on the `issued` event
(`infringement_events.data.handoffContract`).

## Host version gate (before a number is allocated)

A host declares the versions it accepts in `EnforcementMapsHost.handoffVersions`, as a list or an
async lookup:

- **No declaration, or a lookup that fails:** 1.0 only. CivicMaps embedded PlateWatch 1.0.0 is in
  this group.
- **The development backend host** asks its server. A server whose `/api/health` lists
  `handoff-1.1` takes 1.0 and 1.1. Any other server takes 1.0 only, which includes the deployed
  standalone server: on 13/12/2026 `https://platewatch.civicmaps.com.au/api/health` reports
  version 1.5.5 with features `["tag-permits"]`. The last answer is kept per server on the device, so an officer can
  still issue offline. A server never heard from takes 1.0 only.

`assertHostAcceptsHandoff` runs on the scan and record screens after the payload is built and
before the wizard opens. A payload the host cannot take is stopped there, with "the infringement
service cannot take hand-off 1.1 yet … No number was used". No infringement number is allocated or
consumed.

The gate stops new issues; it does not make them work. Because every current hand-off is 1.1, an
upgraded client paired with a 1.0-only host **cannot issue at all**. That is why the release gate
below exists.

## Release gate

`release-gates.json` holds two gates. A release waits for both:

| Gate | Kind | Satisfied when |
|---|---|---|
| `civicmaps-verifier-handoff-1.1` | `civicmaps-pr` | The CivicMaps-rebuild verifier PR (adoption step 1) is merged, and the owner records it |
| `standalone-server-handoff-1.1` | `server-feature` | A standalone PlateWatch server release that lists `handoff-1.1` is deployed at `https://platewatch.civicmaps.com.au`, the owner records it, **and** the live `/api/health` lists `handoff-1.1` when the checker runs |

Later gates follow the same pattern: `standalone-server-infringement-times` (a `server-feature` gate, closed when 1.6.5 was deployed on 15/12/2026) and `zq310-field-validation` (`notice-approval`).

**Live issuance versus release (owner, 15/12/2026).** A gate marked `"blocks": "live-issuance"` does not hold up a release while it is open. `zq310-field-validation` is marked this way: tagged releases still build, are signed and are published for field testing. The app refuses every live issue until the gate closes: issuing and street service work only against a test server (`src/lib/noticeApproval.ts`, `requireTestBackend`). A test server is an isolated loopback one, or one whose `/api/health` lists `test-issues` (`PLATEWATCH_TEST_ISSUES=on`; owner 15/12/2026), so the signed release can test the whole workflow, scan to print to evidence package. Every notice issued there is signed with `test: true`: it prints TEST - NOT A VALID NOTICE at the top and the bottom, reprints included, and every page of its evidence package is marked. A record that closes the gate is still checked in full. Closing it is the decision to allow live issuance, and that check changes with it. Every other gate blocks the release, as before.

The second gate exists because every new hand-off is 1.1 and the deployed standalone server (1.5.5)
does not list `handoff-1.1`. A client released before that server is upgraded would refuse every
issue against it. The checker asks the live server each time it runs; a server that does not list
the feature, answers with an error or cannot be reached keeps the gate closed, even with a
deployment recorded. So a rollback of the server closes the gate again.

While either gate is open:

- CI (`.github/workflows/android-apk.yml`) **fails a `v*` tag** before anything is published, and on
  `main` builds the debug APK only. No release APK is signed and nothing is published for in-app
  updates.
- `npm run android:release` stops at `npm run release:gates`.
- `tests/releaseGates.test.ts` checks both gates are recorded, the checker's rules (including the
  live check against a local server: missing feature, error, unreachable), and that every signing
  and publish step in the workflow depends on the gate step.

**To close them** (owner approval required for each):

- `civicmaps-verifier-handoff-1.1`, once the CivicMaps-rebuild PR for step 1 is merged to its main:

  ```json
  "satisfiedBy": { "pr": "https://github.com/TechCorp25/CivicMaps-rebuild/pull/<n>", "mergeCommit": "<40-character merge commit>", "approvedBy": "<owner>" }
  ```

- `standalone-server-handoff-1.1`, once the server is deployed and its `/api/health` lists
  `handoff-1.1`:

  ```json
  "satisfiedBy": { "version": "<server version>", "commit": "<40-character commit deployed>", "approvedBy": "<owner>" }
  ```

`npm run release:gates` must then pass. `node scripts/check-release-gates.mjs --offline` checks the
records without asking the server; releases never use it.

The first gate is conservative. The standalone server is its own verifier, and an updated standalone
server accepts 1.1. The gate still holds every release until CivicMaps is ready, as the owner
directed.

### 1.2 needs no new release gate (field testing, owner 15/12/2026)

The 1.1 gates exist because *every* hand-off became 1.1, so a host without 1.1 would have stopped all
issuing. 1.2 is different: only a 728 uses it, and 728 could not be issued at all before. 701 and 702
stay 1.1. A host that has not adopted 1.2 therefore loses nothing: the host version gate stops a 728
before its wizard opens, with "the infringement service cannot take hand-off 1.2 yet … No number was
used". No release gate is added, so field testing in standalone PlateWatch is not held up. The order
for a field test:

1. Deploy the standalone server from this release. Its migrations add 728; its `/api/health` then
   lists `handoff-1.2` and `field-permits`.
2. Release the client (APK or in-app web update). The existing gates are already satisfied.
3. Handsets learn the server's versions from `/api/health` (asked again every 5 minutes) and can
   issue 728. Before step 1 they keep issuing 701 and 702, and a 728 is stopped with no number used.

Inside EnforcementMAPS a 728 issues once CivicMaps-rebuild declares `1.2` in
`EnforcementMapsHost.handoffVersions` and its verifier accepts it. Until then the embedded app shows
the same message and uses no number.

## Records queued before step 1

**On CivicMaps (EnforcementMAPS) handsets.** The embedded PlateWatch 1.0.0 builder (from `3d54c39`, as adapted in
CivicMaps) never sets any of the five additions (none appear in CivicMaps-rebuild `apps/platewatch/src`). Its
queued records are therefore plain 1.0. They pass CivicMaps' current verifier, and they pass the 1.1
verifier as profile `1.0`. There are no `1.0-standalone` records in CivicMaps queues, and nothing
needs to be done for them before or after step 1.

**On standalone PlateWatch handsets.** Each queued bundle carries the server it was signed for
(`StoredBundle.scope`, `src/lib/signer.ts`); signing keys are per server too. These bundles go only
to that standalone PlateWatch server, never to CivicMaps' verifier:

| Standalone server | Queued `1.0-standalone` record | New 1.1 hand-off from an upgraded client |
|---|---|---|
| Deployed 1.5.5 (`e2bac3c` or `3d808cd`, both version 1.5.5 with the same 1.0 schema, which already has all five fields) | Accepted | Stopped before the wizard: 1.5.5 does not list `handoff-1.1`, so 1.0 only. **No issue is possible**, which is why the second release gate exists |
| This change or later | Accepted as `1.0-standalone`, record unchanged | Accepted as `1.1` |

Upgrading the client does not touch queued bundles. They are signed, kept as they are, and sent
unchanged.

**If a `1.0-standalone` record ever reached CivicMaps' current verifier** (only possible if a
standalone queue were moved to CivicMaps, which nothing does): it fails schema validation. That is
a business-rule failure, not a chain failure. The statement joins the chain, later statements from
the handset continue, and the number is marked `rejected` (`invalid_handoff`) with the record kept.
The number is consumed. It cannot be reissued, because reissue needs an issued infringement, so a
new infringement would be needed. Step 1 removes this case, because the 1.1 verifier accepts these
records.

## Authority

The contract does not touch number allocation or signing. CivicMaps remains the infringement-number
and signing authority: EnforcementMAPS handset enrolment, number pools, signed statements, and
confirmation. Nothing in `src/lib/inNumber.ts`, `src/lib/signer.ts` or the chain checks changed.

## Adopting it in CivicMaps (order matters)

1. **Hosted verifier first.** In CivicMaps-rebuild `apps/platewatch`:
   - Copy in `schemas/platewatch-infringement-handoff.v1.1.schema.json` and `server/handoffContract.ts`.
   - In `server/verify.ts` (`applyVerifiedIssue`), replace `validateHandoff(r.handoff)` with
     `checkHandoff(r.handoff)`, and record its profile on the `issued` event.
   - The 1.0 schema file is already identical and does not change.
2. Deploy that verifier. Queued records (plain 1.0) stay valid.
3. **Then the hosts.** Set `handoffVersions: ['1.0', '1.1']` on the EnforcementMAPS host only where
   step 2 is live.
4. **Deploy the standalone PlateWatch server** that lists `handoff-1.1` (this change or later) to
   `https://platewatch.civicmaps.com.au`, on the owner's instruction. It accepts queued
   `1.0-standalone` records and new 1.1 hand-offs, so it is safe to deploy before any client.
   Confirm `/api/health` lists `handoff-1.1`.
5. **Close both release gates** (owner approval): `civicmaps-verifier-handoff-1.1` after step 1,
   `standalone-server-handoff-1.1` after step 4.
6. **Only then release the client** (`v*` tag, or a signed release APK). Until step 3, a CivicMaps
   host stops 1.1 payloads before allocation.

Server before client, always. A client released ahead of its server sees only 1.0, refuses every
1.1 hand-off, and so cannot issue. The release checker enforces this by asking the live server.

## Evidence

| Check | Where |
|---|---|
| 1.0 schema pinned by SHA-256 to CivicMaps-rebuild `baa741b` (same bytes as PlateWatch `3d54c39`); byte comparison with a checkout when `CIVICMAPS_REBUILD_DIR` is set | `tests/handoffContract.test.ts` |
| 1.1 = 1.0 + exactly the five additions | `tests/handoffContract.test.ts` |
| The five review failures reproduced against 1.0 with the same errors, then accepted (`1.0-standalone` unchanged; `1.1` when relabelled) | `tests/fixtures/handoff/standalone-1.0/`, `tests/handoffContract.test.ts` |
| Payloads from the CivicMaps embedded builder (captured from its own tests at `baa741b`) stay valid as `1.0` | `tests/fixtures/handoff/embedded-1.0/` |
| Signed issue of 1.0, standalone 1.0 and 1.1 records through the verifier; stored record hash = signed hash; invalid 1.1 rejected with the chain kept | `tests/server.test.ts` (PostgreSQL) |
| Hosts that declare nothing, or only 1.0, refuse 1.1 before the wizard; a failing lookup counts as 1.0 | `tests/handoffContract.test.ts` |
| The development host follows its server (`handoff-1.1`), keeps the answer offline, and takes 1.0 only from a server never heard from | `tests/handoffHostVersions.test.ts` |
| In the app: a host that declares nothing (scan screen) and one that declares only 1.0 (record screen) refuse the 1.1 hand-off. The wizard is never opened, no number is shown, and the record is not locked. | `scripts/smoke-test.mjs` checks 35 and 39 |
| Real hand-offs are 1.1 (`decisionRule` on both; `payment.method` / `payment_ticket`) | `scripts/smoke-test.mjs` checks 35 and 39 |
| Release gate recorded, enforced in CI and `android:release` | `release-gates.json`, `tests/releaseGates.test.ts` |

## Not yet verified

- The CivicMaps hosted verifier running this contract (step 1 has not been merged in CivicMaps-rebuild).
- Signed issue, confirmation, rejection and reissue end to end on an upgraded handset, including
  bundles queued before the upgrade.
- `npm run smoke:backend` (browser, real backend). It stops at device-key approval, before any
  infringement step, on this branch and on the baseline `ab564c1` alike. That failure is
  pre-existing and unrelated to this change.
