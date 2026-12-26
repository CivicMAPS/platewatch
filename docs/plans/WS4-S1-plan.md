# WS4 S1 plan: tenancy, officer accounts, duty, safety aliases

**Status: the owner answered the plan's questions on 13/12/2026 (D29–D34).** It builds D5, D13,
D14, D15, D18–D20 and D23–D34 of [`WS4-live-location-map.md`](WS4-live-location-map.md). Where this
plan and the workplan differ, the workplan wins.

**Delivery (D29):** three PRs and three deploys, each after the owner's approval.

| PR | Contents | Sections |
|---|---|---|
| **S1a** | Tenancy: control schema, one app per context, the standalone/hosted split, the data move | §2, §3 (councils, branches, teams, contexts), §7 |
| **S1b** | Identity and duty: accounts, sign-in, sessions, grants, duty, the legacy paths, console pages | §3 (accounts, grants, sessions), §4, §5 |
| **S1c** | Safety aliases | §6 |
| **S1d** | Geometry review tables and console page, after the CoPP files arrive | (D29) |

## 1. What S1 delivers

- **Tenancy** (D19, D20): a shared control schema, one schema per council branch context, and
  context selection only from the signed-in officer's grants.
- **The live data move** (D26): `public` → `platewatch_<id>`, with a rehearsal, snapshot and
  rollback. **It runs only with the owner's approval.**
- **Officer accounts and sign-in** (D5, D13, D18, D23): email or badge number plus password, the
  24-hour rule for badge sign-in, and sessions.
- **Duty sign-on and sign-off** (D14, D24). Duty decides soft Code 1 recipients and which handsets
  count as on shift.
- **The transition for 1.6.0 handsets** (D25): `X-Officer-Number` is still accepted, and each use is
  logged.
- **`/api/safety/*` aliases** in the rebuild's request shape (D27). The old routes are unchanged.
- **Console pages** for compliance leads: accounts, grants and duty (D18).
- **The same server standalone or hosted** in the rebuild (D34).
- The geometry review tables and console page follow later in S1d (D29).

There is **no handset change** in S1: 1.6.0 handsets keep working as they do today. Sign-in on the
handset, the move to the new route names and sharing come in later web-only releases.

## 2. How the code is organised: one app per context

> **S1a as built (13/12/2026)** — differences from this plan, for the owner's review on the PR:
> 1. The legacy context is the `contexts.legacy` flag (at most one), not a `PLATEWATCH_LEGACY_CONTEXT`
>    variable: the move sets it, so the deployment needs no new setting.
> 2. The move script is a server subcommand, `node dist-server/server.mjs move-data`
>    (`server/moveData.ts`), so the one-off ECS task runs the image already deployed.
> 3. Before the move, the S1a server serves the data in `public` as today (with a warning). Deploying
>    S1a and moving the data are then separate steps: deploy, then move in the quiet window (§7).
> 4. The local test moves a random schema (not `public`, which the server tests reset in parallel),
>    then serves the moved data through the app instead of re-running all 63 server tests on it.
> 5. Photos of a context other than the legacy one are stored under `<context id>/`.

The rebuild's hosted build (`apps/platewatch/server/host.ts`) gives each context its own PostgreSQL
pool, created with `search_path=platewatch_<id>`. S1 follows it:

- **One `pg.Pool` per context**, with `options: -c search_path=platewatch_<id>`. The schema is fixed
  for the life of each connection. No query sets it, so no query can forget to.
- **One `createApp(pool, cfg)` per context**, with that context's `council`, time zone and safety
  watchdog. The ~1,600 lines of app and safety code, and migrations 001–017, stay as they are.
  `server/verify.ts` already checks statements against `cfg.council`, so with an app per context it
  checks each statement against its own context's council.
- **A front router** handles `/api/auth/*`, `/api/duty/*` and the console account pages against the
  control schema. For every other request it resolves the context (§4) and hands over to that
  context's app.
- **Migrations:**
  - Per-context migrations (001–017, then **018 onward**) run in each context schema.
  - The control schema has its own list (`C001…`), each with its own `schema_migrations` table.
  - New contexts are created by the server, as the rebuild's host does.
- **Background jobs** (the soft Code 1 watchdog) run once per context app.
- **The lock on `public`** (D26): after the move, `public` is empty and the right to create in it is
  revoked. Any connection without a context schema then fails with an error instead of reading data.

### 2.1 Standalone and hosted (D34)

The rebuild already embeds PlateWatch (`apps/platewatch/server/host.ts`). It opens a pool on
`platewatch_<context id>`, runs `migrate(db)`, calls `createApp`, `txChanges`, `applyVerifiedIssue`
and `send`, and passes in a CivicMAPS principal (user, context, role and tier, officer number, and
staff with an `on_duty` flag). It answers `/api/code1`, `/api/alerts` and `/api/console/alerts` with
"Use the CivicMAPS safety service".

- **One interface** gives the app its principal (officer or staff member, context, role, on duty).
  It has two implementations:
  - **standalone:** PlateWatch's own accounts, sessions, grants and duty (§3–§5);
  - **hosted:** the principal the host passes in, with PlateWatch's stand-in identity, duty and
    safety aliases switched off.
- **The exports the host uses keep their signatures.** The app-per-context design is already how the
  host works.
- **A hosted-mode test** builds a context the way `host.ts` does (pool on `platewatch_<id>`,
  `migrate`, the host's extra tables, a principal with staff and `on_duty`). It runs core routes
  through it in every slice, so no slice can break the embedding.
- New migrations avoid the host's table names (`managed_lists`, `managed_issue_keys`,
  `hosted_objects`).

## 3. Control schema `platewatch_control` (C001)

| Table | Contents |
|---|---|
| `councils` | `id`, `tenant_id` (kept separate from the council ID), `code` (`com`, `copp`), name, time zone |
| `branches` | `id`, `council_id`, `key` (`parking`), name; unique per council, so `parking` in two councils is two branches |
| `teams` | `id`, `branch_id`, name. Labels only: they own no data and grant no access. |
| `contexts` | `id` (UUID), `council_id`, `branch_id` (one context per council branch), `schema_name` (`platewatch_<id without hyphens>`), status |
| `accounts` | `id`, `council_id`, email, badge number (**unique per council**), role `OFFICER` / `SUPERVISOR` / `DISPATCHER` and tier `TEAM_SUPERVISOR` / `COMPLIANCE_LEAD` (D18), password hash, `last_email_sign_in_at`, active, created and disabled by and when |
| `context_grants` | `account_id`, `context_id`, `starts_at`, `ends_at`, `revoked_at`, `revoked_by` |
| `sessions` | token hash (the token is never stored), `account_id`, `context_id`, device key ID, sign-in method, created, expires, ended |
| `audit_log` | shared: sign-ins, failed sign-ins, grants, account changes, context selection refusals, legacy (D25) uses |

**Passwords:** `scrypt` from `node:crypto`, with a random salt, as in the rebuild's
`services/api/passwords.mjs`. No new dependency. Comparisons are timing-safe, and failed sign-ins
are rate-limited per account and device.

**Roles:** an account's role maps onto the existing per-context `staff.role`:

| Account role and tier | `staff.role` |
|---|---|
| `OFFICER` | `officer` |
| `SUPERVISOR` / `TEAM_SUPERVISOR` | `team_supervisor` |
| `SUPERVISOR` / `COMPLIANCE_LEAD` | `compliance_lead` |
| `DISPATCHER` | `dispatch` |

Every existing role check keeps working. Migration 018 adds `staff.account_id`; the badge number is
the `officer_number` (no second roster).

## 4. Sign-in, sessions and choosing a context

> **S1b as built (13/12/2026)** — for the owner's review on the PR:
> 1. Sessions are opaque tokens in `X-PlateWatch-Session` (PlateWatch uses no cookies), SHA-256
>    stored, 14 hours; a handset session is tied to the device key it signed in on. Sign-in takes
>    `{ identifier, password }` (email or badge), as the rebuild does.
> 2. Account management is `/api/accounts/*` on the control schema (compliance leads of the same
>    council). An account must be granted at least one context when it is created.
> 3. Each grant puts the account on that context's roster (`staff.account_id`): an unlinked roster
>    row with the badge number as officer number is adopted, so an officer keeps their history.
>    Revoking the grant or disabling the account deactivates the row.
> 4. Legacy uses are counted per D36 (`legacy_uses`), written every 10 seconds.
> 5. Duty is served standalone only; hosted, the host keeps duty (D34) and `/api/duty/*` answers 404.
>    The host's own `principal` option (`createApp(db, { principal })`) is accepted: staff checks
>    and the officer number come from it, as in the rebuild's vendored app.
> 6. New passwords: 12 to 256 characters, as the rebuild checks new staff passwords.

- `POST /api/auth/login` takes `{ email | badge, password }`.
  - Badge sign-in is refused unless `last_email_sign_in_at` is within 24 hours (D23).
  - On success it returns a session token and the account's current grants.
- `POST /api/auth/logout`, `GET /api/auth/session` and `GET /api/auth/contexts` follow the rebuild.
  So does `POST /api/auth/change-password`.
- **Handset requests** carry, alongside today's headers:
  - the device token (still the transport credential);
  - `X-Device-Key`;
  - the session in `X-PlateWatch-Session`;
  - `X-CivicMAPS-Context`.
- **The context** must be one of the session's current grants, or the request is refused with 403
  and audited. With only one grant, the header may be left out. Nothing in a body or header can
  select a schema the session isn't granted.
- **The officer comes from the session**, not from `X-Officer-Number` (D13).
- **Session length (D32):** until duty sign-off, 14 hours at most. An expired or missing session
  **never blocks a Code 1**: it goes to the council the device key belongs to, never to another
  (owner, 26/12/2026; `docs/BACKEND.md` §4b). It no longer falls back to the legacy context.
- **Console (D31):** console staff sign in with accounts. Today's console token plus roster pick
  (`X-Staff-Id`) keeps working in the legacy context, each use logged, until its sunset.
- **First accounts and resets (D33):** a one-off server command, run by DTS as an ECS task, creates
  the first compliance lead. Compliance leads reset an officer's password with a temporary password
  that must be changed at the next sign-in. Every step is audited.
- **Legacy, D25.** A device request with no session (a 1.6.0 handset) goes to the one configured
  legacy context (`PLATEWATCH_LEGACY_CONTEXT`, the context the live data moves into). It uses
  `X-Officer-Number` as today, and each use is written to the audit log with the device key, route
  and officer number. A legacy request can never reach any other context. The legacy path is
  retired when the owner sets the period (Q15).
- **Devices:** an approved device key in a context is linked to the account that signs in on it
  (`devices.account_id`, migration 018). A key signed in to by a different account is audited.

## 5. Duty (D14, D24)

- **Migration 019** adds `duty_sessions` to each context, shaped on the rebuild's: `staff_id`,
  `device_key_id`, status `on` / `off`, `signed_on_at`, `declared_end_at`, `signed_off_at`,
  `signed_off_by`.
- **Routes** follow the rebuild's names:
  - `GET /api/duty/me`, `POST /api/duty/me/sign-on` and `POST /api/duty/me/sign-off`;
  - `POST /api/duty/officers/:officerId/sign-on` and `/sign-off` for supervisors.
- **Soft Code 1 recipients** (`server/safety.ts`, the `shifts` join at line 59) now come from
  `duty_sessions` with status `on` (D24). The `shifts` roster stays as the plan.
- **Code 1 to "every on-shift handset in the branch"** (D6) counts signed-on officers. Handsets
  still on the legacy path (D25) have no duty state, so during the transition they keep receiving
  Code 1 exactly as today.
- **Signing off** ends the session's sharing and any pulse token. In S1 that is a hook; S4 fills it.
- **Hosted (D34):** duty comes from the CivicMAPS principal (`on_duty`), not from `duty_sessions`.

## 6. Safety aliases (D27)

- The aliases are routes only. Their one schema change, `alerts.version`, goes in migration 018.
- Each alias takes the rebuild's request shape and calls the existing handler:
  - `POST /api/safety/hot-list-hits` and `/:id/response`;
  - `/:id/soft-code1`, with the hit in the path. It refuses with 409 before the deadline (5 s
    tolerance) and with 404 if the hit is unknown.
  - `POST /api/safety/code1`, `/:id/location` and `/:id/cancel`;
  - `GET /api/safety/alerts`;
  - `POST /api/safety/alerts/:id/actions`, taking `{ action, version, … }` with an optimistic version
    check. `alerts` gains a `version` column in **migration 018**.
- **`POST /api/alerts/:id/receipt`** stays PlateWatch-only and is documented as an extension.
- **Standalone only (D34):** hosted, the rebuild answers these routes with its own safety service.
- **Hit IDs (D27, condition 3):** handsets create them with `uid()` (`src/lib/db.ts`), which returns
  a version 4 UUID, either `crypto.randomUUID()` or the same format built from random bytes. They
  already meet the rebuild's UUID rule. **No ID change and no mapping is needed.** The alias
  rejects a non-UUID ID with 400, and the old route keeps accepting any text ID, as today.
- **Before any handset moves to the aliases** (a later release, not S1): the retry and clock-skew
  rules of D27 apply. S1 adds the server-side tests now:
  - Code 1 and soft Code 1 on both route names;
  - a soft Code 1 for a hit that hasn't synced yet: 404, then accepted after the hit;
  - a handset clock 30 s fast: 409 before the deadline, accepted at it.

**S1c as built (13/12/2026).** `server/safetyAliases.ts` serves the `/api/safety/*` routes in the
rebuild's request and response shape, standalone only, on PlateWatch's rules in `server/safety.ts`
(the console actions are one shared set). The owner's S1c answers (D37–D40) added to the plan above:
`officer.id` is the linked account with `officerNumber` alongside (D37); **every alert the server
makes now has a random UUID**, duplicates being stopped by migration **020** (one soft Code 1 per
hit, one open Code 1 per hit), and an escalated Code 1 carries its hit (D38); the officer's CODE 1
closes an open soft Code 1 as escalated, on both route names (D39); one open Code 1 per officer on
`POST /api/safety/code1` (D40). Every alert change moves `alerts.version` (migration 018). The
front router never refuses the alias raise paths for an ended session (D32). `Idempotency-Key` is
allowed by CORS. Tests: `tests/safetyAliases.test.ts`, and the D32 case in `tests/identity.test.ts`.
BE-19 (own-alert and visibility rules) answered 13/12/2026 as D41: the rebuild's rules, on both route names.

## 7. The live data move (D26)

1. **Script** (`scripts/move-public-to-context.ts`, run as a one-off ECS task):
   - **Dry run:** lists every table, sequence, view, function and type in `public`, with row counts
     and per-table checksums.
   - **The first context is `com` / `parking`** (D30): City of Melbourne, as the server's council
     code and every statement signed so far.
   - **Move:** one transaction that runs `ALTER … SET SCHEMA platewatch_<id>` on each object. No row
     is copied, and owned sequences move with their tables.
   - It creates the first council, branch and context rows, checks the counts and checksums again,
     then revokes `CREATE` on `public`.
   - **Rollback:** the reverse `SET SCHEMA`, in one transaction.
2. **Local test:** a test builds today's schema in `public` on the local PostgreSQL, runs the move,
   compares counts and checksums, runs the server tests against the moved schema, then rolls back
   and checks the result.
3. **Rehearsal (needs the owner's approval: an AWS action):** restore the latest RDS snapshot to a
   temporary instance, run the dry run, the move, the comparison and the server smoke against it,
   then delete the instance.
4. **The live move (needs the owner's approval):**
   0. (S1a as built) Deploy S1a first, with approval: it keeps serving `public` until the move.
   1. A quiet window.
   2. A manual RDS snapshot.
   3. Stop the server task, since handsets queue offline.
   4. Run the move (`move-data --dry-run`, then `--apply`, as a one-off task).
   5. Start the server task: it now opens `com` / `parking`.
   6. Smoke: a handset sync, a test hot-list hit, a test Code 1 to the console.
   7. Rollback: the reverse move and the previous server image, with the snapshot as the last
      resort.

## 8. Tests (in addition to the existing 63 server tests, which run per context)

- **Isolation (required):** two councils, each with a branch called `parking`. A Code 1, a soft
  Code 1, a hot-list hit and a receipt in one context never appear in the other's
  `/api/alerts/live`, console feeds or watchdog.
- **Context selection:**
  - a context header for an ungranted, expired or revoked grant gets 403 and an audit row;
  - a legacy request can't reach any context but the legacy one.
- **Sign-in:**
  - email and badge sign-in;
  - the 24-hour badge rule, including the boundary;
  - wrong passwords and the rate limit;
  - a disabled account;
  - session expiry and sign-out.
- **Duty:**
  - sign-on and sign-off;
  - soft Code 1 reaches only signed-on supervisors and dispatch;
  - legacy handsets still get Code 1.
- **Verification:** each context checks statements against its own council. Statements signed under
  today's `com` stay valid after the move.
- **Aliases:** Code 1 and the soft Code 1 path on both names, including a hit not yet synced and
  clock skew (§6).
- **Data move:** the local move-and-rollback test (§7).
- **Hosted mode:** the `host.ts`-style test (§2.1).
- **Code 1 without a session:** an expired session still raises a Code 1 (D32).

## 9. The owner's answers (13/12/2026)

| Question | Decision |
|---|---|
| One PR or three? | Three PRs, three deploys (D29). |
| Which council and branch is the live data? | `com` / `parking` (D30). |
| Console sign-in | Accounts, with today's sign-in logged until its sunset (D31). |
| Session length | Until duty sign-off, 14 h at most; never blocks a Code 1 (D32). |
| First accounts and resets | A DTS command; temporary passwords (D33). |
| Geometry review page | A small S1d after the CoPP files arrive (D29). |
| Standalone and hosted (new) | Both, behind one interface, with a hosted-mode test (D34). |

Still open: the sunset periods (Q15) for the old safety route names, `X-Officer-Number` and the
console's roster pick.
