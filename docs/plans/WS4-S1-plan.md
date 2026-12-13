# WS4 S1 plan: tenancy, officer accounts, duty, safety aliases

**Status: proposed, for the owner's review. No code until approved.** It builds D5, D13, D14,
D15, D18–D20 and D23–D27 of [`WS4-live-location-map.md`](WS4-live-location-map.md). Open questions
are in §9.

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
- **The geometry review tables and console page** (D22), reusing `src/lib/geometryImport.ts`.

There is **no handset change** in S1: 1.6.0 handsets keep working as they do today. Sign-in on the
handset, the move to the new route names and sharing come in later web-only releases.

## 2. How the code is organised: one app per context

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
- **Hit IDs (D27, condition 3):** handsets create them with `uid()` (`src/lib/db.ts`), which returns
  a version 4 UUID, either `crypto.randomUUID()` or the same format built from random bytes. They
  already meet the rebuild's UUID rule. **No ID change and no mapping is needed.** The alias
  rejects a non-UUID ID with 400, and the old route keeps accepting any text ID, as today.
- **Before any handset moves to the aliases** (a later release, not S1): the retry and clock-skew
  rules of D27 apply. S1 adds the server-side tests now:
  - Code 1 and soft Code 1 on both route names;
  - a soft Code 1 for a hit that hasn't synced yet: 404, then accepted after the hit;
  - a handset clock 30 s fast: 409 before the deadline, accepted at it.

## 7. The live data move (D26)

1. **Script** (`scripts/move-public-to-context.ts`, run as a one-off ECS task):
   - **Dry run:** lists every table, sequence, view, function and type in `public`, with row counts
     and per-table checksums.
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
   1. A quiet window.
   2. A manual RDS snapshot.
   3. Stop the server task, since handsets queue offline.
   4. Run the move.
   5. Deploy the S1 server.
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

## 9. Questions for the owner before coding

1. **One PR or three?** S1 is large. I recommend three PRs stacked on each other, each a draft with
   CI green:
   - **S1a, tenancy:** control schema, app per context, the move script and its tests.
   - **S1b, identity and duty:** accounts, sign-in, duty, the legacy path and console pages.
   - **S1c, safety aliases.**

   They would deploy together, once, after approval.
2. **Which council and branch is the live data?** The field server runs with `council: com` (City of
   Melbourne) in `deploy/aws/cdk.json`. Is the live data **`com` / `parking`**? The CoPP data is
   only in the repository so far.
3. **Console sign-in:** today console staff present the console token and pick themselves from the
   roster (`X-Staff-Id`). Should console staff move to accounts in S1? Should the current console
   path keep working during the transition, logged and with a sunset like D25?
4. **Session length:** the rebuild's sessions last **8 hours**. Should an officer's handset session
   last 8 hours, or until sign-off with a longer maximum to cover a long shift?
5. **First accounts and password resets:**
   - Who creates the first compliance lead account? I propose a one-off server command run by DTS
     at deploy.
   - How does a compliance lead reset an officer's password? I propose a temporary password that
     must be changed at the next sign-in.
6. **Geometry review page:** D22 moves the review tables and console page into S1. Should they stay
   in S1 (adding to its size), or come in a small S1d after the CoPP files arrive?
