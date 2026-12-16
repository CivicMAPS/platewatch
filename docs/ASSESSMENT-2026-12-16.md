# PlateWatch and CivicMAPS position assessment · 16 December 2026

Requested by the owner on 16/12/2026. It covers the PlateWatch field app, the two back-end consoles and
the public portal, and sets out what is needed for parking-session payments and the public infringement
look-up.

Sources, read-only:

- `CivicMAPS/platewatch` `main` @ `95a76e4` (1.6.6; deploy log §12, 16/12/2026).
- `TechCorp25/CivicMaps-rebuild` `main` @ `7540db7` (15/12/2026).

Checks run here: PlateWatch `npm run typecheck` passed. `vitest run` without a database gave
1,435 passed and 103 skipped. The PostgreSQL suite, the browser smokes and the rebuild's own suites were
not run in this session. Live hosts were not contacted. Statements about deployments come from the
deploy logs in the repositories.

## 1. Which app is which

| What the owner calls it | Where it is built | Users |
|---|---|---|
| **Infrastructure management console** | Rebuild `apps/civicmaps-platform` (wireframes S12–S15) | CivicMAPS platform operators: onboard councils, assign domain packs, watch health across councils |
| **Operational management console** | Rebuild `apps/commandmaps` (CommandMAPS). PlateWatch also has its own stand-in console at `platewatch.civicmaps.com.au/console/` | Council dispatch, supervisors, compliance leads |
| **Field officer app** | `CivicMAPS/platewatch` (Android APK + PWA), plus the PlateWatch embedded in EnforcementMAPS web | Parking officers |
| **Public-facing portal** | Rebuild `apps/public-portal` (wireframes S22–S25) | Residents and motorists |

## 2. Summary

| Area | Position |
|---|---|
| PlateWatch field app | **Field-test ready, live issuance blocked.** 1.6.6 is deployed and in controlled field test. The ZQ310 gate stops live issuance until the council approves the notice wording and 20 consecutive printed test notices are verified. |
| PlateWatch stand-in console | **Every page is wired.** Each console call has a matching server route. Two server features have no console page (§4.2). Payments on it are simulated. |
| Infrastructure console (Platform) | **Wired to the API, but its provisioning and telemetry are synthetic.** Every S12–S15 screen works against the API. Provisioning a council prepares synthetic workspace and services, and the health metrics are seeded snapshots, not live telemetry. |
| Operational console (CommandMAPS) | **Mostly complete, not finished.** About 176 wireframe inventory rows are marked wired. The remaining gaps are listed in §6. |
| Public portal | **Started.** Reporting an issue and tracking a report are wired to the real API. Infringement look-up, review requests and payments are built as screens over preview data only. |
| Payments | **Not started as a real service.** No payment provider is chosen (decision D0x, open since November). Card payments do not exist anywhere. Parking-session checks in PlateWatch use a test provider only. |

## 3. PlateWatch field app

### Complete (in field test)

- Plate scanning: native ML Kit patrol camera (walking and vehicle, single and multi capture), Tesseract
  fallback, VIC plate rules, frame vote counting and confidence-based automatic review.
- Timed lists, permit zones, allow lists, hot lists, disability and emergency tags, DRTV and official
  warning dismissals.
- Offences 701, 702, 702e and 728. Infringement wizard, device-signed numbers, hand-off contract
  1.0/1.1/1.2, void and reissue, amendments, offence times.
- Evidence capture with EXIF GPS and time, SHA-256, evidence package (notice, offence, photos, map,
  notes) on the handset and as an A4 PDF in the console.
- Zebra ZQ310 printing with notice layout v2.
- Officer safety: Code 1, soft Code 1, hot-list hits with `safe_clear` and `interaction` responses,
  60 s watchdog, SOS.
- Map (Google Maps with an offline fallback), segment pins, nearby filter by the handset's segment,
  route planner.
- Backend: tenancy (one schema per council branch context), officer accounts and sign-in, duty
  sign-on and sign-off, `/api/safety/*` aliases.
- The 14/12 assessment findings F01–F12 were fixed in PR #64.

### Needs fixes or verification before wider rollout

| Item | Why |
|---|---|
| ZQ310 release gate (open) | Live issuance refused until the council approves the wording matrix and calibrated stock, a production integration review is done and 20 consecutive physical notices are verified. |
| Native changes written but not proven on a handset | Landscape rebind (01e), frame votes (02b), the four-button patrol offence banner and the real-time patrol alerts need an APK build and a handset check. |
| Read-accuracy calibration (02d) | Re-score the next diagnostics export. Corrected reads above the review level must stay at zero. |
| Field qualification (03) | Gradle tests, portrait and landscape patrol, a 30+ plate run, permit capture into CommandMAPS, a 728 issue. |
| Live data move (P11) | `public` → `platewatch_<id>` is rehearsed but not run on the live database. It waits for the owner's timing. |
| Legacy route sunset (Q15) | Old routes stay until the owner sets a period. |
| Retention policy (F08) | No automatic server deletion is approved. The records owner must set expiry and holds. |

### Not started

| Item | Notes |
|---|---|
| Live payment provider for parking sessions (EasyPark, PayStay) | Only the test provider exists (`server/paymentProvider.ts`). The interface is ready for a live adapter. |
| WS4 S3–S5 handset features | Live location sharing, the pulse request flow, peer positions, Code 21 route bar and the zone layer. The server pieces are a draft (PR #75) with no public route. |
| Zone polygons for Port Phillip | Waiting for the council's zone files (D46). |
| Settings split into officer and admin sections with an admin lock | Owner direction of 11/12/2026. |
| Move into EnforcementMAPS as a module | Planned after field testing (`docs/EMAPS-INTEGRATION-ASSESSMENT.md`). |

## 4. PlateWatch stand-in console

### 4.1 Wiring check

Every API call in `server/console/console.js` was matched to a server route in `server/app.ts`,
`identity.ts`, `duty.ts`, `lists.ts` and `safety.ts`. Every call resolves to a route. The 13 tabs are Live,
Infringements, To post, Sightings, 701/702, Paid sessions (test), Roster, Lists, Tagged vehicles,
Devices, Duty, Accounts and Audit.

### 4.2 Gaps

| Gap | Effect |
|---|---|
| No page for officers' restriction (sign) reports | `GET /api/console/restriction-reports` and its photo route exist but nothing shows them. Officers' missing-sign reports are not visible to supervisors. |
| Hot-list profile route unused | `GET /api/console/hot-profile` exists with no page. |
| Payment is a button | "Record payment" simulates the council system. No real payment source. |
| Paid sessions are typed in | The tab is a test data form, not a provider feed. |
| No geometry review page | WS4 S1d waits for the CoPP files. |

## 5. Infrastructure management console (Platform)

All S12–S15 rows in the rebuild inventory are wired to the platform API and covered by
`tests/browser-platform.mjs`: operator sign-in, municipality directory, council overview, four-step
onboarding, domain-pack assignment and removal, cross-council dashboard and health drill-in.

What it does not do yet:

- **Real provisioning.** The provisioning steps (`prepare_workspace`, `prepare_services`) create
  synthetic effects. Onboarding a council does not create its database schema, hosts, DNS or
  merchant account.
- **Live telemetry.** Health metrics are seeded snapshots marked "Synthetic signal".
- **Admin activation delivery.** The first council admin's activation link is delivered through a
  synthetic channel. Email delivery (item F) is not built.
- **PlateWatch contexts.** A council onboarded here does not create a PlateWatch context. PlateWatch
  contexts are created by its own CLI (`server/contextCli.ts`).

## 6. Operational management console (CommandMAPS)

Wired: dispatch (Code 21 requests, assignment, attendance, closure), map-first dashboard, zone
assignments, directory and staff, invitations, handsets, organisation and council settings, public
map publication, intake queues and branch intake, permits and licences, reviews queue and decisions
(WF-S24 24e–24h), move-on notices, audit, realtime change signals (migration 047) and evidence
objects (049–050).

Not finished:

| Item | State |
|---|---|
| Live officer positions on the dashboard | Shown from council records, not a live GPS feed (preview notice on the page). |
| Dispatch lifecycle (6k, 6l) | The eleven states run in council records. The live dispatch API keeps its own states. Owner decision on slice 5 open. |
| Duty status in Settings (11b) | Unreachable for officers in CommandMAPS until owner decision 2c. |
| Post-login role routing (2c) | Owner decision open. |
| Infringement records from the field | CommandMAPS has no infringement list or evidence view for PlateWatch notices. Those live only in the PlateWatch stand-in console. |
| Email and SMS delivery (item F) | Not built. Notifications are queued to an outbox only. |

## 7. Public portal

| Screen | State |
|---|---|
| S22 report an issue, S23 track a report, S1 1a council entry | **Wired** to the host-scoped public API with tests. Photo upload sends only a count. |
| S24 24a–24d find a notice, request an internal review | **Built, not wired.** The look-up matches notice number and registration against preview data in the browser (`main.tsx` `NoticeLookup`). |
| S25 25a–25h pay an infringement or permit fee | **Built, blocked on the payment provider decision D0x.** Test-mode outcomes only. No card field exists, by design. |

## 8. What the owner asked for: payments and infringement look-up

### 8.1 Infringement look-up (number plate + infringement number)

Required result: the public enters the registration and the infringement number and sees the photos,
the infringement notice and a map tile of where the offence happened, with two options: **Pay now** and
**Review**.

| Part | What exists | What is missing |
|---|---|---|
| Look-up screen with both fields | Portal 24a/25b screens | Server look-up. Today it is a browser filter over preview data. |
| Matching rule | Recommended in rebuild phase 3 item D: `public_find_notice(slug, number, plate)`. Both must match inside the host's council. A wrong pair gets the same "not found" as an unknown number. Rate limited. | Not built. |
| Notice data | PlateWatch holds the notice, offence, times, location and status (`infringements` table) and a copy of the printed notice (`noticeCopy.ts`) | A path from PlateWatch to the public. The portal reads the rebuild's council records; PlateWatch notices are not projected there. |
| Photos | PlateWatch stores evidence and issue photos (S3), with removed photos kept and marked | A public-safe photo route. It must show only photos released for the public, never removed ones, through short-lived signed URLs. |
| Map tile | The evidence package has the scan GPS and a map | A static map tile for the portal. Coordinates only for the offence location, never the officer's track. |
| Pay now | S25 screens | Payment service (§8.2). |
| Review | S24 form and the CommandMAPS review queue (wired) | `public_request_review`, linking the review to the PlateWatch notice and moving it to Under review. |

### 8.2 Payment services

Two kinds of payment are in scope. Please confirm both are meant (question 1 below).

| Payment | Today | Needed |
|---|---|---|
| **A. Infringement and permit fee payments on the portal** | Screens only, test outcomes | A provider-neutral payment seam with provider-hosted card fields (PCI SAQ-A). Recommended in rebuild phase 3 item E: `payment_intents`, an amount taken from the server record only, a signed webhook as the only way to mark a payment paid, nightly reconciliation per council, refunds and chargebacks from provider events, no card surcharge. Proposed provider: Stripe Connect direct charges, each council its own merchant of record. |
| **B. Parking sessions** | PlateWatch checks a paid session on every scan in a paid space, against the test provider | Either (i) live EasyPark and PayStay adapters behind `PaymentProvider.history()` so officers see real sessions, or (ii) CivicMAPS selling parking sessions itself (motorist starts and pays for a session). (ii) is a new product: zone tariffs, session start, extend and stop, receipts, and the same payment seam as A. |

### 8.3 Proposed delivery order

Each step is one PR with tests and owner approval before merge, as for earlier workstreams.

1. **Owner decisions** (below).
2. **Notice projection:** PlateWatch sends each issued, voided, reissued and paid notice to the
   council's records in the rebuild (offence, penalty, due date, plate, location, status, public photo
   IDs). Tenant isolation test.
3. **Public look-up (item D):** `public_find_notice` with the plate + number rule, rate limiting,
   notice copy, released photos through signed URLs and a static map tile. Portal 24a/24b wired.
4. **Review request:** `public_request_review`, review linked to the notice, Under review status sent
   back to PlateWatch, decision email (needs item F, email delivery).
5. **Payment seam (item E)** in provider test mode: payment intents, hosted checkout, signed webhook,
   receipt, the infringement marked paid in PlateWatch, reconciliation job. Portal S25 wired.
6. **Parking sessions:** the live EasyPark/PayStay adapters, or the session product, as decided.
7. **Production gates:** council merchant account and KYC, fee schedule, PCI and security review,
   finance and legal sign-off, and the ZQ310 gate for live notices.

## 9. Decisions needed from the owner

1. **Parking sessions:** live checks against EasyPark and PayStay, CivicMAPS selling parking sessions
   itself, or both?
2. **Payment provider (D0x):** approve Stripe Connect direct charges with each council as merchant of
   record, or name another provider (for example a bank gateway the council already uses).
3. **Which photos the public sees:** all kept photos, or only photos the officer or office marks for
   release.
4. **Map tile source** for the portal: Google Static Maps (needs a key and terms check) or OpenStreetMap
   tiles.
5. **Where the notice lives:** keep PlateWatch's server as the record and have the portal read it, or
   project every notice into the rebuild's council records (recommended, so CommandMAPS also gets an
   infringement view).
6. **Due date during review:** paused or not (the wireframe says not paused).

## 10. Owner decisions, 16 December 2026, and what was built

| Question | Decision | Built on this branch |
|---|---|---|
| 1. Parking sessions | Live checks with EasyPark, PayStay and the council's own pay system on the first scan | Gateway providers behind `/api/payments/lookup`; all must answer or the lookup is offline. Needs partner credentials from each provider (`docs/PAYMENT-PROVIDERS.md` §1) |
| 2. Payment provider | Stripe Connect approved | Direct charges, hosted Checkout, signed webhook, refund-required handling; test keys only until the production gates |
| 3. Which photos the public sees | Only the photos attached to the notice and a copy of the notice; extra photos and notes only if the customer elects to go to court | The customer pack: issue photos less removed ones; never added photos, the affixed-notice photo, the ticket photo or notes |
| 4. Map tile | Not decided | OpenStreetMap tiles, centred on the offence point, with attribution |
| 5. Where the notice lives | Not decided | The look-up is served by the PlateWatch server (`/notices/`) so it works now; the rebuild portal can call the same API later |
| 6. Due date during review | Not decided | Payment stays open during a review; the due date is not paused |

Still open:

- whether the affixed-notice photo belongs in the customer pack (excluded for now);
- whether a notice can be paid online after its due date (refused for now: "contact the council");
- council wording on the customer copy (the server uses the default wording, because council wording
  is set on the handset);
- the map tile provider for production volume (the OpenStreetMap tile policy limits heavy use);
- the name and vendor of the council's own pay system;
- partner agreements with EasyPark and PayStay;
- automated emails for review decisions and payment receipts (needs the email service).

