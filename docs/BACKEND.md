---
document_id: PW-BACKEND-01
title: PlateWatch backend — development and field-testing server
version: 1.0.0
status: Built and tested (development / field testing; not a production release)
date: 25/11/2026
owner_decisions_applied:
  - "Offence rules 701 / 702, 702e derived and internal only (25/11/2026)"
  - "I-N generated and signed on the handset; the server verifies and accepts, never creates (17/11/2026)"
  - "Void with reissue: no approval; void without reissue: supervisor approval in CommandMAPS; offline issuing queues and never blocks (23/11/2026)"
  - "Hot-list officer safety: blocking pop-up, CODE 1 or SAFE & CLEAR, soft Code 1 on no answer to dispatch + the officer's team supervisor (fallback: every team supervisor on shift + the compliance lead; superseded 22/12/2026 by review F1, see BE-7), radio response, Code 1 for the whole branch (25/11/2026, supersedes 23/11)"
  - "Officer identity: one handset per officer; council account sign-in at the start of shift, then a 6-digit PIN; the officer number from sign-in is used everywhere (25/11/2026; EnforcementMAPS supplies it, the development build uses Settings)"
stack: [Node.js 22, PostgreSQL 16, pg 8, ajv 8, rolldown (bundle), vanilla JS console]
source: [server/, src/lib/backend.ts, src/lib/signer.ts, src/lib/inNumber.ts, src/lib/issuance.ts, src/ui/infringementWizard.ts]
---

# PlateWatch backend

PlateWatch is offline-first: everything is saved on the device first. Inside EnforcementMAPS the
host supplies the officer identity, the CommandMAPS alert transport and the Issue Infringement
wizard (`src/lib/host.ts`). This backend **stands in for those hosts** so that field testing sees
the whole workflow and life cycle with a real, persistent database:

| Life cycle | Device (PlateWatch) | Backend (PostgreSQL) | Console (CommandMAPS stand-in) |
|---|---|---|---|
| Lists (WS5, owner 07/12) | Every list made, edited, imported, restored or deleted is queued with the change and synced; lists changed elsewhere are pulled at each sync (the overview and Lists reload) | `lists` (whole list, last edit wins by its `updatedAt`, deletions kept) | **Lists**: every shared list; managers publish lists from a PlateWatch backup file and delete them |
| Tags across handsets (WS5) | Tags made on another handset arrive at the next sync | `plate_tags.change_no` | **Tagged vehicles** |
| Sightings | Every scan, timing and hot-list event is queued in an outbox in the same transaction as the change, then synced | `scans`, `observations`, `hot_events` | **Sightings** feed with thumbnails and payment checks |
| Hot-list hit (owner 25/11) | Blocking pop-up: plate, make, type, colour, alert message, More information (history, interactions, known locations, owner description); **CODE 1**, **Confirmed — interaction** (`interaction`) or **Dismiss** (`safe_clear`: logged quietly with time and location; owner 12/12) + optional note; no answer by the deadline → handset raises a **soft Code 1** | `hot_hits`, `alerts`, `alert_events` | Amber soft Code 1 banner for dispatch and the officer's team supervisor (or the fallback); acknowledge = radio requested → **radio OK** or **no response → Code 1** |
| Code 1 | Officer: red bar with its status and a timer (tap it to cancel one raised in error), location every 10 s. Every other handset in the branch: **red alarm with sound** and the location pin until RECEIVED, then a red bar until cleared (tap it for who, where and the map) | `alerts`, `alert_locations`, `alert_receipts` | Red banner (always above), siren until acknowledged, location trail, **clear with an outcome** |
| Roster | — | `staff`, `duty_sessions` | **Roster**: staff, roles, teams, branch, officer numbers, who is on duty (routes the soft Code 1) |
| Payment check (S30) | Every paid-space scan looks up the preceding 24 hours; a manual check is available, and an officer approves disagreement | `paid_sessions` | **Paid sessions (test)**: create sessions as EasyPark / PayStay would |
| Issue infringement (S31) | 4-step wizard (8d-i–8d-iv) on the device; I-N allocated and signed on the device at start; works offline | `statements` (hash chain), `pools`, `infringements`, `infringement_events` | **Infringements** with evidence, notes, signed statements and the life-cycle timeline |
| Void without reissue | Record → *Request void* (reason) | `void_requested` | Supervisor **Approve void** / **Reject** |
| Void + reissue | Record → *Reissue* (reason) → wizard → new I-N | Original `voided` when the reissue is accepted — no approval | Both numbers linked |
| Payment by the customer | Shown on the record (Paid) | `paid` | *Record payment (simulated)* |
| 702 / 702e analytics | Officer only ever sees **702** | `internal_variant` derived and re-derived server-side | **701 / 702**: split by zone, segment, hour, payment source; shortfall minutes |

Nothing here changes the standalone build: with no backend configured the app behaves exactly as
before (no network requests, Issue infringement hidden, alerts queued).

## 1. Run it

### Local (Node + PostgreSQL)

```bash
createdb platewatch                     # or any PostgreSQL 14+ database
cp .env.example .env                    # set DATABASE_URL and the two tokens
npm run build                           # the PWA (served by the backend at /)
npm run server                          # bundles server/ → dist-server/server.mjs and starts it
```

- App: `http://localhost:8787/` — Console: `http://localhost:8787/console/` (the React console in `console-app/`; build it with `npm run console:build`. `/console/next/` redirects there.)
- Migrations run automatically at start (`server/migrations/`, tracked in `schema_migrations`).

### Docker (single host)

```bash
cp .env.example .env                    # set the two tokens
docker compose up --build               # PostgreSQL 16 + the server on :8787
```

### Other hosts

Build the same image with `docker build -f server/Dockerfile -t platewatch .`.

Review R5: the image's runtime dependencies come from `server/runtime-package-lock.json`, which `node scripts/runtime-lock.mjs` writes from `package-lock.json` (the tree CI tests); `tests/runtimeLock.test.ts` fails when the two disagree, so after changing `pg`, `jose` or `@aws-sdk/client-s3`, update `server/runtime-package.json` to the same version and run the script. The Amazon RDS certificate authorities are `server/certs/rds-global-bundle.pem`, copied into the image as `/app/rds-ca.pem`. To refresh it (AWS adds or rotates a CA), download `https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem` over that file, check the test passes, and deploy as usual; the test fails a year before any of its certificates expires. Two `--no-cache` builds of one commit gave the same runtime tree and bundle (22/12/2026). The base image is the `node:22-bookworm-slim` tag, which takes Debian and Node patch updates at each build. Supply a PostgreSQL connection string via `DATABASE_URL`, set the auth mode explicitly, and configure storage. For the local adapter, mount a writable persistent volume at `/app/platewatch-photos`. For an S3-compatible endpoint, choose `s3` and set the region, bucket, endpoint and credentials. Use a private bucket. The API checks the capture SHA-256 when accepting a full image. PostgreSQL stores the object reference and SHA-256, and can still read older database-stored images. Deploy behind HTTPS for connected handset testing.

The CDK recipe under `deploy/aws` deploys this server revision to AWS (README there): RDS PostgreSQL passed as `PGHOST`/`PGUSER`/`PGPASSWORD`/`PGDATABASE` secrets (accepted in place of `DATABASE_URL`) with the RDS CA bundle baked into the image, development auth with generated tokens, photos in a private S3 bucket through the task role, and `PLATEWATCH_LIST_MODE` from the `listMode` context.

### Field testing on phones

Handsets need to reach the server over **HTTPS** (camera and GPS need a secure context for the
PWA; the APK's CSP allows any `https:` backend). Put the container behind any TLS-terminating
host (a cloud VM with Caddy, Fly.io, Render, Railway, …) — the server is one Node process plus
PostgreSQL. For a LAN `http://` address, build the app with
`VITE_PLATEWATCH_CONNECT_SRC="http://192.168.1.20:8787" npm run build` (adds it to the CSP).

### Configuration

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `DATABASE_URL` | yes, unless `PGHOST`, `PGUSER`, `PGDATABASE` (and `PGPASSWORD`, `PGPORT`) are set | — | Standard PostgreSQL connection string, e.g. `postgres://user:pass@host:5432/db` |
| `PLATEWATCH_DB_CA_FILE` | no | — | Verify the database's TLS certificate against this mounted CA bundle |
| `PLATEWATCH_AUTH_MODE` | yes | — | `development` or `oidc` |
| `PLATEWATCH_DEVICE_TOKEN` | development only (≥ 24 chars) | — | Bearer token handsets present |
| `PLATEWATCH_CONSOLE_TOKEN` | development only (≥ 24 chars, ≠ device token) | — | Bearer token for the console |
| `PLATEWATCH_COUNCIL` | no | `com` | Council code for the first context of a new database, and for the data move (§4a). After that each context's council comes from the control schema |
| `PLATEWATCH_CORS_ORIGINS` | no | `*` | Comma-separated origins (bearer tokens, no cookies) |
| `PLATEWATCH_APP_DIR` | no | `./dist` if present | Built PWA served at `/` |
| `PLATEWATCH_TIMEZONE` | no | `Australia/Melbourne` | Council day (daily I-N sequence, reports): the first council's time zone (§4a); after that each council's own |
| `PLATEWATCH_DEFAULT_BRANCH` | no | `parking` | Branch for an officer not in the roster |
| `PLATEWATCH_HOT_ACK_SECONDS` | no | `60` | Time to answer the hot-list pop-up before the soft Code 1 (min 10) |
| `PLATEWATCH_WATCHDOG_GRACE_SECONDS` | no | `20` | Extra wait before the server raises a soft Code 1 the handset did not |
| `PLATEWATCH_RADIO_ESCALATE_SECONDS` | no | `0` | Auto-escalate a soft Code 1 with no radio response (0 = manual) |
| `PLATEWATCH_LIST_MODE` | no | `development` | How lists sync (WS5). `development`: every list both ways between all handsets. `enforcementmaps`: system lists only from the console (handsets read-only); each officer's own lists kept for that officer |
| `PLATEWATCH_DURESS_SETUP_SHA256` | no | — | SHA-256 of the Duress Alarm server's set-up key (§1b). Unset: no link can be made over the network |
| `PLATEWATCH_TEST_ISSUES` | no | `off` | `on`: a test server (owner 15/12/2026). `/api/health` lists `test-issues`; the signed app then issues and prints against it, every notice signed as a test record and printed TEST - NOT A VALID NOTICE at the top and the bottom, and every evidence package page marked. `off`: the app refuses live issues until the ZQ310 gate closes |
| `PLATEWATCH_PAYMENT_PROVIDER` | no | `off` | `off`, `test` (console-entered sessions) or `live` (the gateways in `PLATEWATCH_PAYMENT_PROVIDERS`; see `docs/PAYMENT-PROVIDERS.md`) |
| `PLATEWATCH_PAYMENT_PROVIDERS` | with `live` | — | JSON `[{ source: easypark\|paystay\|council, url (https), tokenEnv, timeoutMs? }]`; each token is read from the variable `tokenEnv` names |
| `PLATEWATCH_PUBLIC_LOOKUP` | no | `off` | `on` serves the customer look-up at `/notices/` and `/api/public/*` |
| `PLATEWATCH_PUBLIC_LINK_SECRET` | no (≥ 32 chars) | random per start | Signs the 15-minute photo links; set it when more than one instance serves the look-up |
| `STRIPE_SECRET_KEY` · `STRIPE_WEBHOOK_SECRET` · `PLATEWATCH_STRIPE_ACCOUNTS` · `PLATEWATCH_PUBLIC_URL` · `PLATEWATCH_STRIPE_LIVE` | for Pay now | — | Stripe Connect direct charges; see `docs/PAYMENT-PROVIDERS.md` §2 |
| `PLATEWATCH_CONTROL_SCHEMA` | no | `platewatch_control` | Schema holding councils, branches and contexts (§4a) |
| `PLATEWATCH_PAYID_DOMAIN` | no | none | Pay portal: each council's default PayID is `<council code>@<this domain>`. Without it, the compliance lead enters the council's PayID |
| `PLATEWATCH_TRUST_PROXY` | no | `off` | `on` behind a load balancer: the pay portal takes the payer's address from the last `X-Forwarded-For` hop to limit failed look-ups |
| `PORT` | no | `8787` | Listen port |

### Authentication and storage

- **Development sign-in.** Configure different device and console tokens, use a synthetic officer number on the handset, and choose a synthetic roster identity in the console. Use this mode for demos and tests.
- **OIDC.** The server validates JWT access tokens against the configured issuer and JWKS URL, requires a subject and expiry, and verifies separate audiences for device and console routes. Configure the officer claim for device access. Match the console roster ID to the token subject and provision the first roster manager in PostgreSQL before switching from development mode. The handset accepts a bearer access token through Settings and the console accepts one at sign-in. Interactive authentication and token renewal belong to the host identity integration. A registered signing key is tied to the authenticated officer and subject.
- **Storage.** `PLATEWATCH_PHOTO_STORAGE=local` uses `PLATEWATCH_PHOTO_DIR`. `s3` uses `S3_REGION` and `S3_BUCKET`. Set `S3_ENDPOINT` and `S3_PATH_STYLE=true` for services that require an explicit path-style endpoint. Supply credentials through the documented environment variables or the SDK's standard credential chain.
- **Pay-your-fine portal** (owner 17/12/2026; `server/pay`). One page for every branch, each at its own link: `/pay/<council code>/<branch key>/`, routed by the link without a session. The payer enters the infringement number and the number plate and sees the notice, a copy of it and the photos taken at issue (never photos added later, removed ones, the payment ticket or the affixed-notice photo). Failed look-ups are limited to 10 per address in 15 minutes, per server. The compliance lead switches payment routes on or off per branch in the console (Operational, Online payments). **PayID**: the payer pays the council's PayID (an email PayID registered by the council's bank to the council's account) from their banking app, with the infringement number as the reference; team supervisors or the compliance lead confirm each payment from the bank statement, and only then is the notice paid. **PayTo** waits for a PayTo provider. **Test** (`PLATEWATCH_PAYMENT_PROVIDER=test` only) simulates a provider's confirmation. Money never passes through PlateWatch.
- **Payments.** Providers default to off. To exercise automatic lookup, set `PLATEWATCH_PAYMENT_PROVIDER=test` in development mode and create synthetic sessions in the console with their parking area, segment and side. The provider contract returns 24-hour history. The handset selects the latest applicable session using the capture snapshot. Offline lookup leaves Next scan available. Officers approve conflicting checks on the handset.

### Connect a handset

1. **Settings → Officer number** (digits, up to 5: it becomes the I-N officer id).
2. **Settings → Backend**: server URL and the device token → **Save and verify**. It saves both,
   checks the server answers and accepts the token (a refused token says so), and the device's
   signing key registers as **Awaiting approval**. Typed changes are not used until saved. Nothing
   syncs with new details until they are verified. If the server refuses them (wrong token, not a
   PlateWatch server, a revoked device key), sync stays paused until Save and verify succeeds.
   **Disconnect from this backend** clears the URL and token; records waiting to be sent stay on
   the device.
3. Console → **Roster**: add the officer (staff number, name, officer number, team). The team
   supervisor and dispatch sign on to duty (Code 2) from the console's top bar, or by radio on
   **Duty**. Then **Devices** (team supervisor or compliance
   lead) → **Approve**. Until then the device still issues offline
   and can raise a Code 1, but receives and sends nothing else; its records go once the key is approved.

In **Roster**, a team supervisor or compliance lead can set an officer's patrol zone or RPA and choose **Save area**. Use the zone identifier from the lists imported on the handset. The assignment remains in effect until changed or cleared. The finder opens to that area after sync and keeps the last synced assignment available offline for the same sign-in.

## 1a. Hot-list officer safety (owner direction 25/11/2026)

```text
hit (scanned or typed plate) ─▶ pop-up blocks the handset (survives a reload)
   ├─ CODE 1 ────────────▶ Code 1 (red) for the whole branch
   ├─ SAFE & CLEAR (+note) ▶ logged on the plate's history (time, location, officer)
   └─ no answer by the deadline (PLATEWATCH_HOT_ACK_SECONDS, default 60)
        ─▶ soft Code 1 (amber): every dispatcher and team supervisor of the branch on duty
           (no supervisor on duty → the compliance lead on duty; nobody on duty → every
           dispatcher signed in + the compliance lead, marked "no one was on duty")
           ─ acknowledge = radio response requested ─▶ RADIO OK (resolved)
                                                    └─ NO RESPONSE ─▶ Code 1 (red)
Code 1: every officer handset and console in the branch: alarm + location pin; dispatch
acknowledges; cleared with an outcome (or cancelled as raised in error).
```

- The handset raises the soft Code 1 at the deadline. If it cannot (no signal, damaged), the
  server's watchdog raises it after `PLATEWATCH_WATCHDOG_GRACE_SECONDS` (default 20).
- The watchdog passes every 5 s. One pass runs at a time per context (council schema), also across server tasks
  (an advisory lock: a second pass skips). Each candidate is checked again under its row lock, so one
  resolved meanwhile is skipped and the rest of the pass carries on; an unexpected error on one is
  logged (review R2). `/api/health` reports `watchdog.lastPassAt` and `watchdog.stale` (no pass for
  60 s) for monitoring (review R3). A skipped pass counts the last one any task
  completed (`watchdog_passes`), so a stuck pass shows as stale on every task; `watchdog.lastError` says only `watchdog_error`, and the log has the detail (review PW12).
- A late SAFE & CLEAR is shown on the open soft Code 1; dispatch still confirms by radio.
- `PLATEWATCH_RADIO_ESCALATE_SECONDS` (default 0 = manual) escalates automatically when no radio
  response is recorded in that time.
- **CODE 1 is never blocked** on the handset or refused by the server.
- Location: the handset shares its position every 10 s while a Code 1 about its officer is open.
  **A PWA in the background (screen locked, phone in a pocket) stops receiving GPS**: reliable
  tracking needs the native app's background location (Android foreground service) — see BE-9.
- The officer number on every surface comes from the EnforcementMAPS sign-in (council account +
  password at the start of shift, then a 6-digit PIN; one handset per officer). The development
  build uses the number in Settings as a stand-in.

## 1b. The Duress Alarm link (owner 1/1/2027)

A client licensed for both has one Code 1 in both apps. `server/duressLink.ts`.

- **Off until a branch has a key.** The Duress Alarm server makes the key and shows only its SHA-256.
  CivicMAPS then runs `node dist-server/server.mjs duress-link --council <code> --branch <key>
  --key-sha256 <hex>` (`--off` ends it; no option says whether it is on). No restart is needed.
  Before the data move (D26) `list-contexts` is empty; the command then takes the server's own council
  and branch (`PLATEWATCH_COUNCIL`, `PLATEWATCH_DEFAULT_BRANCH`).
- **From CivicMAPS Platform** (owner 2/1/2027), through the Duress Alarm server; the commands stay as the
  backup. `PUT …/<council>/<branch>/key` with the set-up key makes the link and never replaces one;
  `DELETE` with the link key removes it. Contract: `docs/contracts/platewatch-link-control.md` in the
  Duress Alarm repository. Each link made or removed is in `audit_log` (`duress_link`), without the key.
- **Removing never cuts off an alarm:** refused (`409 alarm_open`) while a shared Code 1 is open. `--off`
  is refused then too; `--off --now` is for a key that leaked. Nothing else is deleted, and PlateWatch's
  own Code 1 works the same with or without a link.
- **The Duress Alarm server does all the talking:** every 2 seconds, and at once on a change, it sends
  its active and ended alarms and reads the open Code 1s. Sending again changes nothing.
- An alarm raised there is a Code 1 here with cause `duress_alarm`. The officer's Code 1 that is already
  open is joined instead, and CODE 1 on a hot-list pop-up adds its hit to it. Closing it on either side closes both. A soft Code 1 never crosses.
- **Position:** dispatch sees the newest one while the Code 1 is open. No trail is kept, and the database
  deletes it when the Code 1 closes (migration 035). No position is added to a Code 1 raised here.
- **Cancelling:** the officer unlocks the phone first, on every Code 1 (a phone with no screen lock has
  nothing to ask, and cancels with the reason alone, as in Duress Alarm). The server refuses an unproven cancel of a linked one: `409 unlock_required`. An older
  app, or a browser, therefore cannot cancel a linked Code 1; the officer cancels in Duress Alarm.

## 2. Infringement numbers (I-N)

`OOOOO YYMMDD SSS TTTT CC` — officer id, allocation date (council local), daily sequence
001–999, signature tag, ISO 7064 MOD 97-10 check digits (`src/lib/inNumber.ts`).

```text
allocation statement (signed, ECDSA P-256, IEEE P1363, canonical JSON)
{ v: 1, type: "allocation", council, officer: "04471", keyId, date: "261125",
  sequence: 1, timestamp: "2026-11-25T19:16:56.000+11:00", prevHash }
tag   = first 8 bytes of SHA-256(signature) mod 10000
check = 98 − (first 18 digits × 100 mod 97)

issue / cancel statement (signed)
{ v: 1, type: "issue" | "cancel", number, keyId, allocationHash, recordHash?, timestamp, prevHash }
recordHash = SHA-256(canonical(issued record))
```

- The device key is generated with WebCrypto, **non-extractable**, kept in IndexedDB
  (`src/lib/signer.ts`). Production uses the managed handset's hardware keystore with attestation
  and two-person approval; this backend takes one supervisor's approval.
- Every statement chains to the previous one signed by the same key (`prevHash`). Allocation is
  queued for the server the moment it is signed, so the chain never has a gap; a number left open
  (app closed mid-wizard) is closed with a signed **cancel** on the next sync.
- The server (`server/verify.ts`) checks, in one transaction: key approved · signature · chain
  head · next sequence in the officer's daily pool · date plausible against receipt · number =
  what the statement commits to · uniqueness · record hash · hand-off validates against its
  contract version (1.0, 1.1, or a standalone record labelled 1.0; `server/handoffContract.ts`,
  [INFRINGEMENT-CONTRACT.md](INFRINGEMENT-CONTRACT.md)) · locked time from and the internal 702
  classification **re-derived** (a client that sends a different one is refused). The `issued`
  event records the contract profile (`data.handoffContract`).
- **Refused statement vs rejected number.** A statement that fails who-signed-it or chain checks
  (unknown or unapproved key, signature, chain head, number, uniqueness, a record that is not the
  signed one) is refused: it is not part of the key's chain, and the handset stops sending
  infringements at that point, keeping it and every later number queued, with the error shown, until
  it is resolved (a device that has truly lost its chain needs a new key and approval). A
  statement that is authentic and chains but breaks a **business rule** (sequence, date, council,
  record checks, or a reissue of an infringement that is no longer issued — e.g. reissued offline
  after the original was paid) is **kept in the chain** and the number is marked `rejected` with the
  reason (`infringements.rejection`, shown on the record and in the console). The handset's later
  statements, already chained onto it, are then accepted as normal.
- **One chain per backend.** The development handset keeps its signing key, chain, registration and
  update cursor per backend URL. Pointing Settings at another backend makes a new key (approved
  there) with a fresh chain; numbers signed for the first backend stay queued for it.
- **Update cursor.** Every transaction that changes infringements takes one advisory lock first, so
  `change_no` values commit in order and a handset's `/api/updates` cursor never passes a change
  that is still being written.

### Evidence amendments after the issue (owner 15/12/2026)

The legally required details are locked in the signed record. Correcting one (street segment,
between streets, offence, vehicle) is a **reissue**: the original is voided and linked, and a new
number is issued. What the issuing officer may still change is the evidence around the
infringement. See [EVIDENCE-PACKAGE.md](EVIDENCE-PACKAGE.md).

```text
amend statement (signed with the device key)
{ v: 1, type: "amend", number, keyId, amendmentHash, timestamp, prevHash }
amendmentHash = SHA-256(canonical(amendment))
amendment = { id, number, officerNumber, at } + one of
  { kind: "photo_added", photo }              photo: as in the issue record (id, role, sha256, mime, …)
  { kind: "photo_removed", photoId, reason }  photoId: a wizard photo's id or "scan:<scanId>:<role>"
  { kind: "note", text }
```

- **Chained per infringement**, not in the key's number chain. The first amendment signs over the
  issue statement's hash; each later one signs over the amendment before it. Amendments therefore
  never hold up, or wait for, other numbers.
- `server/amendments.ts` refuses an amendment outright when any of these fail: the key is approved
  and is the issuing key, the signature, the amendment matches its hash, or the chain. The
  business rules are checked against the amendments already accepted:
  - the number is issued, void requested or paid;
  - at least three photos stay;
  - a removal gives a reason.

  An amendment that breaks a business rule is **kept in the chain**, marked `refusal` and has no
  effect.
- Nothing is deleted. A removed photo keeps its bytes. The console detail lists it with
  `removed: { at, by, reason }`. The PDF package leaves it out of the photographs and lists it in the
  audit trail with its hash.
- Notes (at issue and later) are for prosecutions and review only. They appear in the PDF package
  and the console, never on the notice or in anything the customer receives.

## 3. Offence rules on the device (25/11/2026)

Time first, then payment (`src/lib/offence.ts`):

| Space | Payment state | Within allowance? | Offered | Internal (analytics only) |
|---|---|---|---|---|
| `nP Meter` / `nP Ticket` | Paid session current | Yes | — (timing, blue) | — |
| same | Paid to + 5 min grace passed | Yes | **702** · Paid session expired | `expired_session` (702e) |
| same | No payment found | Yes | **702** · No valid payment | `no_payment` |
| same | Paid session found but already ended at the first scan (OQ30-2) | Yes | **702** · Paid session expired | `expired_session` |
| same | Any | **No** | **701** | — |
| Timed, not paid | — | No | **701** | — |
| Disability permit displayed / FS permit in a foreshore space | No payment required | No (2 × allowance for disability) | **701**; never 702 | — |

701 and 702 are never offered together; a 702 at one scan can be followed by a 701 at a later
scan. The officer is never offered or shown "702e"; the wizard's offence chips read
`702 · No valid payment` / `702 · Paid session expired`. The notice code is `702` either way.

## 4. Data model (PostgreSQL)

`server/migrations/001_init.sql`. Main tables:

| Table | Key | Holds |
|---|---|---|
| `devices` | `key_id` | Public JWK, label, officer, `pending` / `approved` / `revoked`, who decided |
| `statements` | `hash` | Every signed statement, unique per `(key_id, prev_hash)` (no forks) |
| `chain_heads` | `key_id` | Last accepted statement per key |
| `pools` | `(officer, day)` | Last accepted sequence |
| `infringements` | `number` | Status, offence, `internal_variant`, `variant_source`, shortfall, times (`time_from`, `offence_at`, `time_to` for 701 only, `issued_at`: [INFRINGEMENT-TIMES.md](INFRINGEMENT-TIMES.md)), location, full issued record, reissue links, void request, `change_no` |
| `infringement_events` | `id` | Life-cycle audit: allocated, issued, cancelled, void_requested, void_approved / rejected, voided_by_reissue, rejected (business rule; statements kept in the chain), payment_recorded |
| `scans` / `evidence` | `id` / `scan_id` | Scan metadata (+ thumbnail) / evidence JPEG, SHA-256 checked against the capture hash |
| `observations`, `hot_events` | `id` | Timings and hot-list entry-log events |
| `staff` / `shifts` | `id` / `(staff_id, day)` | Roster: role (officer, dispatch, team supervisor, compliance lead), team, branch, officer number; `shifts` is the old Roster tick, kept as history (no longer read since the switchover) |
| `hot_hits` | `id` | Each hot-list hit: plate, entry details shown on the pop-up, officer, location, deadline, answer, note |
| `alerts` | `id` | Soft Code 1 and Code 1: recipients, status life cycle, who acknowledged / closed, outcome, escalation links |
| `alert_locations` / `alert_receipts` / `alert_events` | — | Location trail; handsets that silenced a branch alarm; the alert's audit trail |
| `paid_sessions` | `id` | Test payment provider |
| `lists` | `id` | WS5: every shared list (`body` jsonb), `source` system / officer, `owner_officer`, `updated_at` (the list's own), `deleted_at`, `change_no` (`012_lists.sql`) |
| `audit_log` | `id` | Console actions |

## 4a. Tenancy: control schema and contexts (WS4 S1a)

Every table above lives once per **context** (one council branch, e.g. `com` / `parking`), in that
context's own schema `platewatch_<context id without hyphens>` (WS4 D19, D20). The shared control
schema `platewatch_control` lists councils, branches, teams and contexts
(`server/migrations/control/C001_tenancy.sql`); accounts, grants and sessions join it in S1b.

- **One pool, one app, one watchdog per context.** Each pool fixes `search_path` to its context's
  schema for the life of every connection (`server/tenancy.ts`), exactly as the CivicMAPS host does
  when it embeds PlateWatch, so the same code runs standalone and hosted (D34). Migrations 001 onward
  run in each context schema; the control schema has its own `C…` list.
- **Front router** (`server/front.ts`). Until S1b, every request reaches the **legacy context** (the
  one `contexts.legacy` marks: today's council branch, used by 1.6.0 handsets and the console). A
  request whose `X-CivicMAPS-Context` header names any other context gets 403.
- **Starting the server:**
  - contexts registered → opens each;
  - none, and `public` empty (a new database) → creates council `PLATEWATCH_COUNCIL`, branch
    `PLATEWATCH_DEFAULT_BRANCH` and the legacy context, then opens it;
  - none, and the data still in `public` (before the move) → serves `public` as before S1a, with a
    warning, until the move runs.
- **Photos** of the legacy context keep their keys; any other context's are stored under
  `<context id>/`.

### The data move (WS4 D26)

```bash
node dist-server/server.mjs move-data --dry-run     # what would move, row counts, checksums; changes nothing
node dist-server/server.mjs move-data --apply       # move public → platewatch_<id>, register com / parking
node dist-server/server.mjs move-data --rollback    # reverse the recorded move
```

Same connection settings as the server. Run with the service stopped, in a quiet window, after a
manual snapshot, and **only with the owner's approval** (a rehearsal on a restored snapshot first).
`--apply` moves every table (with its indexes, constraints, triggers and owned sequences), view,
sequence, function and type from `public` with `ALTER … SET SCHEMA` in one transaction: no row is
copied. It takes row counts and an order-independent checksum of every table, and every sequence's
position, before and after inside that transaction, and aborts on any difference. It registers the
context, records the move on it (`contexts.move_record`), and revokes `CREATE` on `public` from
`PUBLIC` (already the default on PostgreSQL 15+; reported, not fatal, if the role does not own
`public`). `--rollback` refuses if anything was created in the context schema after the move. Options:
`--council`, `--council-name`, `--branch` (default `parking`), `--source` (default `public`),
`--context`. The report holds names, counts and checksums only.

## 4b. Accounts, sessions and duty (WS4 S1b)

Control tables (`server/migrations/control/C002_identity.sql`, `C003_handset_sign_in.sql`): `accounts` (email, badge number
unique per council, role `OFFICER` / `SUPERVISOR` / `DISPATCHER` and tier `TEAM_SUPERVISOR` /
`COMPLIANCE_LEAD`, scrypt password hash), `context_grants`, `sessions` (token hash only),
`audit_log`, `legacy_uses`. Per context: migration 018 links `staff` and `devices` to accounts (and
adds `alerts.version` for S1c); 019 adds `duty_sessions`; 029 adds Code 2 / Code 26 and the source.

- **Sign-in:** `POST /api/auth/login` `{ identifier: email | badge, password }` returns a session
  token, sent as `X-PlateWatch-Session`; `X-CivicMAPS-Context` picks the context (optional with one
  grant). A badge works only within 24 hours of an email sign-in (D23). Also `logout`, `session`,
  `contexts`, `change-password`. A temporary password must be changed before anything else.
- **Handsets** still send the device token and `X-Device-Key`, and sign every request (§5); with a session the officer is the
  account's badge number (never `X-Officer-Number`), and the session works only with the key it
  signed in on. A Code 1 or soft Code 1 is never refused for an ended or missing session (D32).
- **A handset always belongs to a council, signed in or not** (owner, 26/12/2026): the council its key
  is assigned to (`device_assignments`), else the one it is registered with, last used first. Its
  Code 1 only ever reaches that council; from a handset waiting for approval or revoked it still
  does, and the console says so. A key no council knows gets 403 `unknown_device` and the officer is
  told to use the radio (a server with one council takes it as that council's). Without a session, a
  handset of any other council follows and cancels its own Code 1 and answers its own hits there, and
  otherwise reads and registers nothing: 401 `sign_in`.
- **Console:** account sign-in, then the context; **Duty** tab for everyone, **Accounts** tab for
  compliance leads (create, reset password, disable, grants). The token plus roster pick still works
  in the legacy context (D31), each use counted.
- **First compliance lead (D33):** `node dist-server/server.mjs create-account --council com
  --email … --name …` (DTS, as an ECS task) prints a temporary password once.
- **Handset sign-in (D51, control migration C003):** a handset belongs to one person. The first
  account to sign in with a device key claims it (`device_assignments`); anyone else is refused
  with `403 device_assigned`, audited as `login.device_refused`. Compliance leads list handsets with
  `GET /api/accounts/handsets` and reassign or release one with
  `POST /api/accounts/handsets/:keyId/assign` `{ accountId | null }`, which ends that handset's
  sessions. After email sign-in the officer sets a 6-digit PIN, `POST /api/auth/pin`
  `{ pin, password }` (no single digit repeated, no run, no repeated pair or triple, not the
  officer number). After 15 minutes idle the handset asks for officer number and PIN,
  `POST /api/auth/unlock` `{ badge, pin }`, on the session and key it signed in with; five wrong
  tries end that session (`401 email_login_required`). Under 15 minutes the device's own unlock is
  enough (handset only). `POST /api/accounts/:id/reset-pin` (compliance lead) clears a PIN and ends
  the account's sessions. The session still ends at duty sign-off, or after 14 hours.
  Roll-out: handsets ask officers to sign in only when `PLATEWATCH_HANDSET_SIGN_IN=on`
  (`GET /api/auth/accounts` reports `handsetSignIn`); turn it on once every officer has an account.
- **Duty (Code 2, D52; migration 029):** `GET /api/duty/me`, `POST /api/duty/me/sign-on`
  `{ note? }` / `sign-off` / `code26` `{ on, note? }`. On duty is Code 2 (available) or Code 26
  (unavailable: still alerted for Code 1 and the hot list, not given service requests); views carry
  `code` (`off`, `code2`, `code26`). By radio, dispatch and supervisors use
  `POST /api/duty/officers/:staffId/sign-on` / `code26` / `sign-off` with a note; each session keeps
  its source (`handset`, `console`, `radio`), who signed it on and the notes, and every change is
  audited. Signing off ends the session. `GET /api/console/duty` lists the code, source, notes and
  last sign-off. Soft Code 1 recipients are the staff on duty only (since the console switchover,
  21/12/2026); the old Roster tick (`shifts`, D35) no longer counts and is kept as history.

- **Peer directory (standalone, provisional)** — `GET /api/duty/peers` returns
  `{ peers: [{ id, name, officerNumber }] }` with the context's staff IDs. On-duty supervisors
  and dispatch can use their console sessions. Officers need a device token and a session bound
  to an approved handset linked to their account. The caller and listed officers must be active,
  on duty, in the configured branch and currently granted the context. The caller is omitted.
  A listing conveys no location permission. See [live location](LIVE-LOCATION.md).

## 4c. Adding a council branch, and which lists it takes

- **`create-context --council <code>`** (`server/contextCli.ts`; DTS, as an ECS task, see
  `deploy/aws/README.md` → Adding a council): registers the council (name from
  `src/lib/listIndex.ts` or `--council-name`; `--time-zone`, default `Australia/Melbourne`), its
  branch (`--branch`, default `parking`) and the context, under the tenancy lock, then creates the
  context's schema and runs every migration in it. It never changes another context or which one
  is legacy. A second run (or two at once) reports the existing context and changes nothing.
  `--dry-run` prints what it would make. It refuses while no context exists (start the server, or
  run `move-data --apply`, first). Audited in the control `audit_log` as `context.created`.
- **`list-contexts`** prints every active context (id, schema, council, branch, legacy).
- **Restart** the server after `create-context`: contexts open at start. Then `create-account
  --council <code>` makes the council's first compliance lead, who grants the rest (§4b).
- **Council guard on `POST /api/console/lists/publish`** (`src/lib/listCouncil.ts`): a list names
  its council by a timed kerb's display ID (`copp-230493`) or extent ID with a known council code
  (`copp-…:west:all`), a permit zone's `councilCode`, or every allow-list permit's `council.code`
  (`stonnington` reads as `cos`); hot lists and unmarked lists name none. With
  `PLATEWATCH_LIST_MODE=enforcementmaps`, a batch holding any list for another council than the
  context's is refused, 422 `council` with `details { council, count, lists[≤20] }`, and nothing is
  written. In `development` (one shared field-test context) it is published and the answer carries
  `warning` with the same details (audited as `otherCouncil`). `checkOnly: true` validates a batch
  and writes nothing; the console checks every batch of a file before it publishes the first.
  `GET /api/console/lists` returns `council`. Handset `PUT /api/lists/:id` is not guarded (an
  outbox retry would never clear); officer lists stay with their officer.
- **Console Lists page** (owner 16/12/2026): search as on the handset's Lists page (street, cross
  streets, suburb, IDs, PayStay, meters, sign codes, plates and permit numbers; every word must
  match), filters for type, source, PEA and RPA, *Show* duplicates (two or more lists on one kerb:
  street, cross streets in either order, side and part, street types abbreviated), kerbs with no
  signs, or the selection; pages of 25–200. Managers tick lists, *Select all matching* or *Select
  from removal file* (`{ "schema": "platewatch.list_removal.v1", "lists": [{ "id", "name" }] }` or
  an array of IDs), then *Delete selected*, which checks first and asks to confirm with the count
  and names.
- **Handsets** reach a context other than the legacy one only with an account session
  (`X-PlateWatch-Session`, §4b). The app does not send one yet, so a non-legacy context's lists
  reach handsets once it does.

Infringement status: `allocated → issued → (paid | void_requested → voided | issued) | voided (by reissue)`,
or `allocated → cancelled` (number consumed).

### Migrations

`server/db.ts` runs the scripts in `server/migrations/` in the order listed there and records each
**id** (the file name without `.sql`) in `schema_migrations`. A recorded id never runs again, so:

- **Never rename or renumber a migration that has been applied anywhere.** A new id is a new
  migration: it would run a second time against a database that already has its changes.
- **Two scripts share the number 005**, `005_paid_session_place` and `005_portable_boundaries`. Both
  are applied under those ids and keep them. They run in that order (also their file-name order).
- **Every new migration takes the next unused number** (the next is `024_`). Numbers are not reused.
- `001_init` to `004_hit_responder` have the same ids in the CivicMaps embedded backend
  (CivicMaps-rebuild `apps/platewatch/server/migrations`). Reconcile `005`–`017` with the tables
  CivicMaps creates outside those four before running them against a hosted schema.

`tests/migrations.test.ts` checks these rules.

## 5. API

Device endpoints: `Authorization: Bearer <device token>`, `X-Device-Key: <key id>`, `X-Officer-Number`
and the handset's signature (below). The token alone opens nothing.

**Signed requests** (owner, 26/12/2026; `src/lib/requestSignature.ts`, `server/signedRequest.ts`). Each
handset signs every request with its own key, which never leaves it (ECDSA P-256). The signature
covers the method, path and query, time, a one-time number, the body's SHA-256, the key id, the officer
number, the session, the council branch and any idempotency key. Headers: `X-Device-Public-Key`,
`X-Signature-Time`, `X-Signature-Nonce`, `X-Signature-Body`, `X-Signature`.

- Unsigned: `401 signature_required` (an app before this change: it must be updated). Altered, or signed
  by another key: `401 signature`. More than 5 minutes from the server's time: `401 clock` with
  `details.serverTime`; the app corrects itself and sends once more. Seen before: `401 replayed`.
- Raising a Code 1 or soft Code 1 must be signed, but is never refused for the clock or as a repeat.
- A session made on a handset works only in requests signed by that handset, and a sign-in claims a key
  only when signed with it.
- Used one-time numbers are remembered by each server process for the 5 minutes, so a restart or a second
  task forgets them. Writes are idempotent, so a repeat within that time changes nothing new.

**What a handset may do** (each council branch approves its own handsets):

| Handset | May |
|---|---|
| Approved (and signed in, where handset sign-in is on) | Everything |
| Awaiting approval, revoked or signed out | Raise a Code 1 or soft Code 1; follow, move and cancel its own; report and answer its own hot-list hits. No lists, tags, plate history, sync or colleagues' alerts: `403 device_not_approved` or `401 sign_in`; its records wait on the handset |
| Not registered | Register: `403 unknown_device` otherwise |

Only the handset that raised an alert or hit, or the same officer signed in on another, may move, cancel
or answer it. A closed Code 1 stores no further positions.

Console endpoints: `Authorization: Bearer <console token>` and `X-Staff-Id` (a roster member:
dispatch, team supervisor or compliance lead). With an empty roster the first manager is created
with the token alone.
Errors: `{ error: <code>, message, details? }`.

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/api/health` | anyone | `{ ok, council, version, time }` |
| POST | `/api/devices/register` | device | `{ publicJwk, label, officerNumber }` → `{ keyId, status, council }` |
| GET | `/api/devices/me` | device | Key status and the officer's patrol-area assignment |
| POST | `/api/sync` | device | `{ scans[], observations[], hotEvents[] }` (≤ 200 each) → `{ accepted, rejected }` |
| POST | `/api/hot-hits` · `/api/hot-hits/:id/response` | device | Report a hit at once; answer it (`safe_clear` = Dismiss / `interaction` = Confirmed / `code1`, note). Hits and answers also arrive through `/api/sync` |
| POST | `/api/alerts/soft-code1` | device | `{ hit, at, location }` at the deadline (idempotent per hit) |
| POST | `/api/code1` · `/:id/location` · `/:id/cancel` | device | Raise a Code 1; share the location; cancel one raised in error (own only): `{ reason, unlocked }` (§1b) |
| POST | `/api/duress-link/<council>/<branch>` | the branch's link key | The Duress Alarm server's whole state → `{ linked, open, closed, failed }` (§1b) |
| GET | `/api/alerts/live` | device | This officer's open alerts and the branch's Code 1s (`received` per handset) |
| POST | `/api/alerts/:id/receipt` | device | Alarm received (silenced). A PlateWatch extension: no `/api/safety` alias (D27) |
| GET | `/api/hot-profile?plate=&entryId=` | device / console | Match history, interactions, known locations |
| POST | `/api/infringements/statements` | device | `{ keyId, scanId, allocation, closing?, record? }` → `{ number, status }` (idempotent) |
| POST | `/api/infringements/:number/void-request` | issuing device | `{ reason, note?, requestedAt, officerNumber }` |
| PUT | `/api/evidence/:scanId` | device | JPEG body, `X-Content-SHA256` |
| PUT | `/api/infringements/:number/photos/:photoId` | issuing device | Issue-wizard or affixed-notice photo; bytes must hash to the SHA-256 in the signed record or the service |
| POST | `/api/infringements/:number/amendments` | issuing device | `{ amendment, signed }` → `{ id, seq, status: accepted\|refused, refusal? }` (idempotent); photo or note change after the issue (§2) |
| POST | `/api/infringements/:number/service` | issuing device | `{ method: hand\|affix\|post, servedAt, prints, printedAt?, location?, affixPhoto?, driverDescription?, changeReason? }`, once per infringement |
| PUT | `/api/tags/:key` · POST `/api/tags/:key/remove` · GET `/api/tags/removals?since=` | device | Known-vehicle tags (`disability`, `px2`, `emergency`, `permit`, `visitor` (feature `visitor-tags`; never replaces another kind still in use, which comes back as `kept`); disability / PX2 carry `permit: { number, state, expires }` and `source: manual` when added from the permit list): upsert (`removed: true` if CommandMAPS removed it after this tag was made), removal on the handset (`not_confirmed`), removals since the cursor (WS3 4.3) |
| PUT | `/api/lists/:id` | device | WS5: `{ list }` or `{ deleted: { at } }` → `{ status: applied }`, or `{ status: stale, current }` when the backend has a later edit. EnforcementMAPS mode: 403 `system_list` for a system list, `not_yours` for another officer's |
| GET | `/api/lists?after=` | device | Lists changed since the cursor `{ lists: [{ id, deleted, updatedAt, list? }], cursor, more }`: all lists in development; system lists and the officer's own in EnforcementMAPS mode |
| GET | `/api/hot-lists/shared?rev=` | device | Every other context's hot lists, `{ rev, groups?: [{ council, entries }] }`: plate, vehicle, risk level, risk tags and alert message only, read from each context when asked. `groups` is left out when `rev` is current. EnforcementMAPS mode: system lists only |
| GET | `/api/console/hot-lists/shared` | staff | The same entries for the console; `ours: { id, name }` names this council's list that already has the plate |
| POST | `/api/console/hot-lists/branch` | supervisor | `{ from, entry, listId? }`: saves this council's own version of another council's entry in its own hot list (made when it has none; the plate stays). The original is never written. 409 `already_ours`, 404 when the original has gone |
| — | `/api/health` → `features: ['tag-permits']` | — | A handset sends PX2 tags and tags with permit details only to a server listing `tag-permits`, and only counts one as sent when the PUT answers `permits: true` (a server from before PX2 dropped the details and said nothing); until then they wait in its outbox |
| GET | `/api/tags?after=&kinds=px2,visitor` | device | Every tag change since the cursor (new, re-confirmed, removed) `{ tags, cursor, more }`. PX2 and visitor tags only when `kinds` names them: a handset from before PX2 would read the kind as a full exemption |
| GET | `/api/plate-history?plate=` | device | Every officer's sightings of a plate, newest first, no images (`mine` = this device). 404 `shared_history_off` unless `PLATEWATCH_SHARED_HISTORY=on` (WS3 4.2) |
| GET | `/api/offences` | device | Council offence labels `{ offences: [{ code, label }] }` from `PLATEWATCH_OFFENCES` (OQ30-8) |
| PUT | `/api/restriction-reports/:id` | device | Missing restrictions on a placeholder segment: segment, listed and confirmed side, note, location, `photo: { sha256, jpegBase64 }` (idempotent, OQ26-14) |
| GET | `/api/updates?since=` | device | Infringement status and alert acknowledgements since the cursor |
| GET | `/api/payments/lookup?plate=&at=&ref=` | device | Paid sessions from the test provider or every live gateway (`PLATEWATCH_PAYMENT_PROVIDER`); `503 payment_offline` when any live provider fails |
| GET | `/api/console/directory` | token | Who can sign in (bootstrap flag when the roster is empty) |
| GET/POST | `/api/console/staff` | staff / managers | Roster, with who is on duty (`onShift`) |
| POST | `/api/console/staff/:id/patrol-area` | managers | Set `{ patrolArea: { type, value } }` or clear with `{ patrolArea: null }`. The type is `patrol_zone` or `rpa`. |
| GET | `/api/console/summary` · `/alerts` · `/alerts/:id` · `/hits` | staff | Live counts, banners (`forMe`), alert detail with trail, receipts, profile; hits feed |
| GET | `/api/console/dashboard` · `/dashboard/sightings` | staff | The Live dashboard: officers on duty by number with the last position in their records since sign-on, the council day's counts and all its hot-list hits, and that day's located sightings for the map (newest 5,000, with the total). `/api/console/infringements?today=1` lists the notices the tile counts |
| POST | `/api/console/alerts/:id/acknowledge` · `/radio-ok` · `/escalate` · `/clear` · `/cancel` | dispatch / recipients / staff | Soft Code 1: request radio, resolve, escalate. Code 1: acknowledge, clear with an outcome, cancel as raised in error |
| GET | `/api/console/infringements` · `/:number` | staff | List; detail with events, statements, evidence, amendments, notes added after the issue and removed photos (marked) |
| POST | `/api/console/infringements/:number/void-decision` | supervisor | `{ approve, note? }` |
| POST | `/api/console/infringements/:number/payment` | staff | Simulated customer payment |
| GET | `/api/console/infringements/:number/photos/:photoId` | staff | Photo added at issue or service |
| GET | `/api/console/infringements/:number/package.pdf` | staff | A4 evidence package, built on request (cover, offence/location/times, vehicle, sightings with GPS, one page per photo with SHA-256 check, notes, payment check, service, signed statements and chain check, audit trail) |
| GET | `/api/console/posting-queue` | staff | Notices to be served by post, not yet posted |
| POST | `/api/console/infringements/:number/posted` | staff | Mark a notice posted |
| GET/POST | `/api/console/devices` · `/:keyId/decision` | staff / supervisor | Key approval |
| GET | `/api/console/scans` · `/scans/:id/thumb` · `/evidence/:scanId` | staff | Sightings and images |
| GET / POST | `/api/console/tags` · `/tags/:key/remove` | staff / managers | Tagged vehicles, each with its officer and `hasSighting` (the scan it came from is held under its plate); `/scans?plate=` lists a plate's sightings. Remove with `{ reason: permit_invalid \| vehicle_sold \| tagged_in_error \| other, note }` (note required for other; audited) |
| GET | `/api/console/restriction-reports` · `/:id/photo` | staff | Missing-restrictions reports for CommandMAPS, with the sign photo |
| GET/POST | `/api/console/paid-sessions` | staff | Test provider |
| GET | `/api/console/review-requests` | staff | Customer review requests, open first |
| POST | `/api/console/review-requests/:id/close` | managers | `{ outcome }`; recorded on the notice as `review_closed` |
| GET | `/api/console/online-payments` | staff | Stripe payments, refund-required first |
| POST | `/api/public/:council/notices/:number/lookup` | public | `{ plate }` → the customer pack (both must match; same 404 for every miss; rate limited) |
| GET | `/api/public/:council/notices/:number/photos/:photoId?t=` | public | A pack photo through a signed 15-minute link |
| POST | `/api/public/:council/notices/:number/checkout` | public | `{ plate }` → `{ url }` of a Stripe Checkout on the council's account |
| POST | `/api/public/:council/notices/:number/review` | public | `{ plate, grounds, explanation, name, email, phone? }` → `{ reference }` |
| POST | `/api/payments/stripe/webhook` | Stripe (signed) | Settles online payments; the only way a notice is marked paid online |
| GET | `/api/console/lists` | staff | WS5: shared lists (name, type, source, owner, entries, updated) with a summary for the console's search, filters and duplicate check: `segment` (street, cross streets, side, suburb, part), `externalId`, `displayId`, `patrolZone`, `rpa`, `payStay`, `meters`, `codes` (sign codes and untimed controls), and for permit and hot lists `plates` and `permitNos`. Review F5: pages of up to 5,000 by id; `next` names the last id when more follow (`?after=<id>` for the next page, `truncated: true` on every page but the last); the first page also carries `total` and `nameDuplicates` over every list. The console fetches every page |
| POST | `/api/console/lists/publish` · `/lists/:id/delete` | managers | Publish `{ lists, from, mergeDuplicates? }` as system lists to every handset (the console's version wins); delete one everywhere. Audited. A permit or hot list whose name matches a list already held, or another list in the batch (`listNameKey`: case, punctuation and leading zeros ignored, so COPP-RPA-9 = COPP-RPA-09), is never published as a second list (owner 18/12/2026): `checkOnly` reports `duplicates { count, groups[{ type, incoming, held }] }`; a publish is refused with 409 `duplicate_names` unless `mergeDuplicates`, which merges each group into one list (a held ID is kept; one entry per plate, the file's entry wins where they disagree) and answers `mergedDuplicates` |
| GET | `/api/console/lists/:id` | staff | Owner 18/12/2026: one list in full (`list` with its entries), `editable` (managers; permit and hot lists; in EnforcementMAPS mode system lists only), `repeated` (plates entered more than once) |
| PUT | `/api/console/lists/:id` | managers | Owner 18/12/2026: save a permit or hot list edited in the console `{ baseUpdatedAt, list: { name, notes, entries }, dedupe? }`. Plates and keys are normalised and dates checked. 409 `changed` when the list changed after it was opened; 409 `duplicate_entries` when a plate is entered twice (`dedupe` keeps one entry per plate: the latest added, blanks filled from the others); 409 `duplicate_name` when another list has the same name (merge them instead). Answers `{ entries, added, changed, removed, merged }`; audited as `list_edited`; handsets get it at their next sync |
| POST | `/api/console/lists/merge` | managers | Owner 18/12/2026: merge permit or hot lists of one type `{ keepId, ids, checkOnly? }` into the one kept: one entry per plate (the latest added kept, blanks filled from the others), notes combined, the others deleted everywhere. `checkOnly` returns the result (`entries`, `duplicatesRemoved`, `repeated`, `conflicts`, `scannedToday`) and changes nothing. Audited as `lists_merged` with the merged lists in full, so a merge can be undone by publishing them again. `GET /api/console/lists` reports `nameDuplicates` (groups of lists with the same name) for the console's warning |
| POST | `/api/console/lists/delete` | managers | Delete many lists `{ ids[≤2000], reason?, checkOnly? }` everywhere (console clean-up). `checkOnly` returns `{ found, missing, lists[≤50], scannedToday, lastScanAt? }` and deletes nothing (`scannedToday`: how many of the lists have scans since local midnight, so officers may have timings running on them; the console warns before deleting those); otherwise `{ deleted, missing }`, audited as `lists_deleted` when anything was deleted |
| GET | `/api/console/analytics/offences` | staff | 701 / 702 with the derived split |
| GET | `/api/console/audit` | supervisor | Console audit log |

### Safety aliases: `/api/safety/*` (WS4 S1c, D27, D37–D40)

The officer-safety routes in the CivicMAPS rebuild's request and response shape
(`services/api/safety-routes.mjs` there), so a handset or console can use one API standalone and
hosted. They run PlateWatch's own safety rules (`server/safety.ts`, `server/safetyAliases.ts`); the
old routes above are unchanged and 1.6.0 handsets keep using them. **Standalone only (D34):** hosted,
CivicMAPS answers these routes itself, and PlateWatch does not register them.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/safety/hot-list-hits` | device | `{ id (UUID), plate, registrationState?, hotListEntryId, listName?, riskLevel, alertMessage, vehicle?, location?, seenAt? }` → 201 `{ hitId, ackDeadline, ackSeconds }`. `seenAt` must be within 10 minutes before and 60 s after the server's clock. An ID another officer used: 409. `registrationState` is checked but not stored |
| POST | `/api/safety/hot-list-hits/:id/response` | device | `{ response: safe_clear \| code1, note? }` → `{ response, recorded, alert? }`. The first answer stands. CODE 1 raises the Code 1 for the hit and closes an open soft Code 1 as escalated (D39) |
| POST | `/api/safety/hot-list-hits/:id/soft-code1` | device | `{ location? }` → `{ status: raised, alert }` or `{ status: not_needed, response }`. 404 until the hit has been sent; 409 more than 5 s before the deadline (a handset clock running fast retries at the deadline) |
| POST | `/api/safety/code1` | device | `{ location?, note? }` → 201 `{ alert, created: true }`, or 200 `{ alert, created: false }` with the officer's open Code 1 (one open Code 1 per officer, D40) |
| POST | `/api/safety/code1/:id/location` · `/:id/cancel` | device | `{ location }` · `{ reason }` (required) → `{ alert }`. The raising officer's own Code 1 only (404 otherwise) |
| GET | `/api/safety/alerts` | device / staff | `{ alerts, recent, watchdogDue? }`. Handsets: their own open alerts and the branch's open Code 1s (`received` per handset); their own closed in the last 12 h. Consoles: every open alert; closed in the last 12 h |
| POST | `/api/safety/alerts/:id/actions` | dispatch / recipients / staff | `{ action: acknowledge \| radio_ok \| escalate \| clear \| cancel, version, note?, outcome?, reason? }` → `{ alert, escalatedTo? }`. 409 when `version` is not the alert's current one, or the action does not apply |

- **Locations** are `{ latitude, longitude, accuracyMeters }`; times are ISO 8601.
- **Alerts** carry `version` (moved on by every change, on the old routes too), the `actions` the
  caller may take, and `officer: { id, name }`, where `id` is the account linked to the officer
  number, or null (D37); `officerNumber` is a PlateWatch extension.
- **IDs are UUIDs (D38).** The aliases refuse any other hit or alert ID with 400. From S1c every
  alert the server makes has a random UUID (before, `sc1-<hit>` and `c1-sc1-<hit>`); those older
  alerts keep their IDs and stay on the console's current routes. An `Idempotency-Key` that is a UUID
  names the Code 1 it raises, so a retry is the same alert.
- **Duplicates** are stopped by the database (migration 020): one soft Code 1 per hit, and one open
  Code 1 per hit. The handset, the watchdog, the officer's CODE 1 and a console escalation converge
  on the same alert; a CODE 1 pressed after the hit's Code 1 closed is a new alarm. An escalated
  Code 1 carries its hit.
- **Never refused for an ended session:** the raise paths (`code1`, its location, `hot-list-hits`
  and their `response` and `soft-code1`) take the device path when the session has ended, as the old
  Code 1 routes do (D32).
- Differences from the rebuild, kept from PlateWatch: console visibility (every console role sees
  every open alert, as on the console's current routes) and who may act (dispatch and the
  designated supervisors on a soft Code 1; any console role on a Code 1). See §8.

## 6. Testing

```bash
npm test                                           # unit tests (Postgres tests skip without a database)
PLATEWATCH_TEST_DATABASE_URL=postgres://… npm run test:server     # API against a real database (wipes it)
npm run build && npm run server:build
PLATEWATCH_TEST_DATABASE_URL=postgres://… npm run smoke:backend   # browser E2E: handset + console
```

`smoke:backend` bootstraps the first supervisor with the console token, which only works on an empty
roster, so it resets the test database first (drops the `platewatch_*` schemas and `public`): the
server then starts as on a new database (§4a). `tests/tenancy.test.ts` covers the control schema,
the data move and its rollback, hosted mode and isolation between two councils, in schemas with
random names, so it runs beside `test:server`. Both smoke tests serve OpenStreetMap tiles from
a local fixture, so they need no access to a tile server.

`smoke:backend` drives the whole life cycle in headless Chrome against the real server: key
approval, a 702 issued through the wizard, server verification, evidence upload, void request and
approval, void + reissue, the hot-list pop-up (SAFE & CLEAR with a note), a missed deadline →
soft Code 1 to dispatch and the right supervisor → no radio response → Code 1 alarm with the
location pin on a second officer's handset → cleared with an outcome, a paid-session lookup and
the analytics (14 checks, two officer handsets, production CSP, no console errors).

## 7. Security and privacy

- Two separate bearer tokens, compared in constant time; the server refuses to start without
  them. Console staff choose who they are from the roster after presenting the console token —
  a development stand-in; production identity comes from CivicMAPS sign-in (owner decisions Q1–Q4).
- Scan records carry plates, locations and thumbnails; evidence images are uploaded only for
  issued infringements and hot-list hits. A hit carries what the pop-up shows, including the
  registered owner description (personal information); the entry's free-text notes stay on the device.
- The console has its own strict CSP (no inline script or style) and renders device data with
  `textContent` only.
- Use a dedicated database per council and test cycle; there is no retention job yet
  (hot-list log retention is an open question, OQ29).

## 8. Open questions and deviations (log as OQ / DECISION REQUIRED)

| # | Item | As built |
|---|---|---|
| BE-1 | Hosting for field tests | AWS (owner suggestion): `deploy/aws` CDK, `platewatch.civicmaps.com.au` |
| BE-2 | Who closes a soft Code 1 | **Resolved 25/11**: either dispatch or the designated supervisor acknowledges (one is enough) |
| BE-3 | Officer told about the escalation | Yes: the pop-up and a red banner show "Code 1 raised for you" |
| BE-4 | Deadline before the soft Code 1 | **DECISION REQUIRED**: 60 s default (`PLATEWATCH_HOT_ACK_SECONDS`) |
| BE-5 | Device key approval | One manager (production: attestation + two-person approval) |
| BE-6 | Customer payment status | Simulated from the console (no council infringement system) |
| BE-7 | Soft Code 1 recipients | **Resolved 25/11**: dispatch + the officer's team supervisor on shift; otherwise every team supervisor on shift + the compliance lead. Since 21/12/2026 "on shift" means on duty (a Code 2/26 session), not the Roster tick. **Changed 22/12/2026 (owner, review F1):** only staff on duty are notified: every dispatcher on duty and every team supervisor on duty in the officer's branch, whatever their team; with no supervisor on duty, the compliance leads on duty in the branch. With nobody on duty it falls back to every dispatcher signed in and the branch's compliance leads, marked `uncovered`. Recipients are kept as notified at the time; staff who come on duty in the branch see an open soft Code 1 without a new chime. Who may act on it is unchanged (dispatch, or a recipient). Full Code 1 is unchanged |
| BE-8 | Grace after paid to | 5 minutes (as built; OQ30 open) |
| BE-9 | Background location for Code 1 | PWA stops GPS in the background: native background location needed (**DECISION REQUIRED** for the APK) |
| BE-10 | Name of the safe answer | **OWNER VALIDATION REQUIRED**: "SAFE & CLEAR" (alternatives: "Code 4", "OSC — officer safe & clear") |
| BE-11 | Radio response wait | Manual by default; optional auto-escalation (`PLATEWATCH_RADIO_ESCALATE_SECONDS`) — **DECISION REQUIRED** |
| BE-12 | Officer cancels own Code 1 | Allowed from the handset as "raised in error" (logged); **OWNER VALIDATION REQUIRED** |
| BE-13 | Hot-list hit retention (personal data) | No retention job yet (OQ29-5) |
| BE-15 | Same lists imported on two handsets (WS5) | An import gives each new list its own id, so the same CSV imported on two handsets makes two copies of each kerb on the backend. Import once (on one handset, or publish from the console) and let the others pull. **DECISION REQUIRED**: derive the id from the kerb's extent ID so copies merge |
| BE-16 | A list deleted elsewhere (WS5) | Applied on each handset as if deleted there (its sightings on that list go too, as on a local delete), but only once those sightings have been sent; a later local edit keeps the list |
| BE-17 | Publishing system lists in EnforcementMAPS mode (WS5) | Console **Lists** publishes the lists in a PlateWatch backup file. A CSV / CivicMAPS import in the console itself is not built yet |
| BE-18 | Shared handsets in EnforcementMAPS mode (WS5) | The list cursor is kept per officer, so an officer who signs in on a handset another officer used receives all of their own lists. The previous officer's lists stay on the handset (the server refuses changes to them: `not_yours`). **DECISION REQUIRED**: on a change of officer, should the handset hide or remove the previous officer's lists once they are sent? |
| BE-19 | Safety rules where PlateWatch and the rebuild differed (WS4 S1c) | **ANSWERED (owner, 13/12/2026, WS4 D41): adopt the rebuild's rules on both route names.** (1) **Own alert:** the officer an alert is about (a staff member whose officer number is the alert's) never acknowledges, resolves, escalates or clears it from the console; they may only cancel their own Code 1 as raised in error (403 `own_alert` otherwise), so a coerced officer cannot make the alarm go away. (2) **Console visibility:** dispatch sees every alert; a supervisor or compliance lead sees every Code 1, alerts about themselves and the soft Code 1s addressed to them (and, since 22/12/2026, an open soft Code 1 of their branch while they are on duty), on `/api/safety/alerts` (open and recent), `/api/console/alerts` and its detail (404 otherwise). `forMe` stays on the old list. |
| BE-14 | Handset swapped mid-shift | The new handset continues the officer's daily I-N sequence from the backend on its first sync; one that issues **before** that sync (offline) can collide with the old handset's numbers and is refused (`sequence`) |
