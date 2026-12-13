# Deploy plan: standalone PlateWatch server from main (`60c4146`)

**Status: DRAFT for the owner's review, 13/12/2026. Nothing has been deployed. Every step that
touches AWS needs the owner's approval and instruction.**

| | |
|---|---|
| **Target** | `main` at `60c4146f` (v1.6.1). Its server code is identical to `1bddd55` (#51): #53, the only later merge, changes the client only (`src/lib/safety.ts`). If `main` moves again before the deploy, re-check this plan against the new commit. |
| **Live today** | `https://platewatch.civicmaps.com.au` reports version 1.5.5 and features `["tag-permits"]`. The served `/console/console.js` is byte-identical to `3d808cd` (#45). So the live server is `3d808cd`, which has migrations up to `017_hot_interaction`. |
| **Why** | Release gate `standalone-server-handoff-1.1` (`release-gates.json`) needs a deployed server that lists `handoff-1.1`. Clients from `main` refuse every 1.1 hand-off against the live server. |
| **Not in this plan** | The CivicMaps hosted verifier (TechCorp25/CivicMaps-rebuild#152, under independent review). Client releases. WS4 S1c (safety aliases, not built). |

## 1. What changes on the server (`3d808cd` → `60c4146`)

24 server files, +1,947 / −81 lines. The CDK recipe (`deploy/aws`) is unchanged.

| Change | Source | Live effect before the data move | After the data move |
|---|---|---|---|
| Hand-off contract 1.1 verifier; `/api/health` lists `handoff-1.1` | #51 | Active. 1.1 hand-offs accepted; standalone records labelled 1.0 accepted on the bundle path; position check rules (`docs/INFRINGEMENT-CONTRACT.md`) | Same |
| Control schema `platewatch_control` (C001 tenancy, C002 identity) | #48 S1a, #50 S1b | Created and migrated at start; holds no rows | Councils, branches, the `com` / `parking` context; then accounts, grants, sessions, audit |
| Tenancy: one pool and app per context, front router | #48 | `public` is served as today, with the log warning `data still in schema public` | `com` / `parking` served from `platewatch_<id>` |
| `move-data` and `create-account` server subcommands | #48, #50 | Present, not run | Run as one-off ECS tasks, each with approval |
| Accounts, sign-in, sessions, grants, duty, console Accounts and Duty pages | #50 | **Off.** Identity starts only in contexts mode (`server/main.ts`); every request reaches the existing app, as today | On. 1.6.x handsets keep the legacy path (`X-Officer-Number`), counted in `legacy_uses` |
| Migrations `018_accounts`, `019_duty` | #50 | Run in `public` | Moved with the data |
| Photos of non-legacy contexts under `<context id>/` | #48 | No change (only the legacy context exists) | Legacy context keeps today's keys |

**Owner decision needed (D29).** The WS4 plan set S1a and S1b as separate deploys, each approved.
`main` now holds both, so a deploy of `main` is S1a + S1b + the contract in one image. Options:

1. **One image (recommended).** Before the data move, S1b is dormant: identity and duty start only
   in contexts mode. The deploy then behaves as S1a plus the contract, and the move remains its own
   approved step.
2. **Stepwise:** deploy `4552898` (S1a), then `01a320c` (S1b), then `60c4146`. This gives three
   rollouts but no extra safety before the move. Only `60c4146` lists `handoff-1.1`.

## 2. Migrations: forward and rollback

`migrate()` (`server/db.ts`) holds advisory lock 727101. It runs each missing migration in its own
transaction and records its id in `schema_migrations`. A failure rolls that migration back and stops
the server; the health check then fails and ECS restores the previous image (circuit breaker).

### Forward

| Id | Schema (before the move) | Statements | Locking and impact |
|---|---|---|---|
| `C001_tenancy` | `platewatch_control` (created by the server: it connects as `platewatch`, the RDS master user) | 4 tables, 1 partial unique index | New schema; nothing else touched |
| `C002_identity` | `platewatch_control` | 5 tables, 4 indexes | New schema |
| `018_accounts` | `public` | `staff.account_id uuid unique`; `devices.account_id uuid`; `alerts.version integer not null default 1` | Brief `ACCESS EXCLUSIVE` on each table. On PostgreSQL 16 the defaulted column needs no table rewrite. The unique index on `staff` covers a small table. Expect well under a second. |
| `019_duty` | `public` | `duty_sessions` (FK to `staff`), 2 indexes | New table |

Expected start-up log:
- `migrations applied: 018_accounts, 019_duty`;
- the `data still in schema public` warning.

All four use `if not exists`, so a re-run after a partial rollback is safe.

**The old image tolerates the new schema.** `3d808cd` inserts into `staff`, `devices` and `alerts`
with explicit column lists (`server/app.ts:147`, `:976`; `server/safety.ts:151`). The new columns are
nullable or defaulted, and the old code never reads the control schema or `duty_sessions`. This
matters in three cases:
- **During the rollout:** the old task keeps serving (`minHealthyPercent: 100`) while the new one migrates.
- **Automatic rollback:** the circuit breaker restores the old image.
- **Deliberate rollback:** a rollback can change the image only.

### Rollback, before the data move

**Default: roll back the image only. Leave the schema as it is.**
- Redeploy the previous task definition revision; note it in step P3 below.
- Or run `cdk deploy PlateWatchApp` from a clean checkout of `3d808cd`.

The additive columns and empty tables are inert under 1.5.5. A later redeploy of `main` finds them
already applied.

**Optional: schema rollback,** to restore the exact pre-deploy schema. Only do this with approval,
before the data move, with no account or duty rows written, and with the server stopped or on the
old image:

```sql
-- In public (the live data, before the move). One transaction.
begin;
drop table if exists duty_sessions;
alter table alerts  drop column if exists version;
alter table devices drop column if exists account_id;
alter table staff   drop column if exists account_id;   -- drops its unique index too
delete from schema_migrations where id in ('018_accounts', '019_duty');
commit;

-- The control schema: only if it holds no contexts (no data move has run).
select count(*) from platewatch_control.contexts;        -- must be 0
drop schema platewatch_control cascade;
```

### Rollback, after the data move

1. Stop the server task.
2. Run `node dist-server/server.mjs move-data --rollback` as a one-off task. It refuses if objects were created in the context schema after the move.
3. Redeploy the previous image.
4. Last resort: the manual RDS snapshot taken just before the move.

Accounts and sessions created after the move stay in `platewatch_control` but are unused by 1.5.5.

## 3. Staging

**There is no staging environment today.** `deploy/aws` deploys one stack pair (`PlateWatchDns`,
`PlateWatchApp`) with fixed names. The database sits in isolated subnets with no NAT, so a
handset can reach the server only through the HTTPS load balancer.

**Proposed (owner decision; a separate infrastructure PR, not part of this plan's approval):**
1. Make the CDK app take a stage, `-c stage=staging`. This prefixes stack names, uses the zone
   `staging.platewatch.civicmaps.com.au` (delegated from the production zone), and creates its own
   tokens and its own photo bucket.
2. Create the staging database from a snapshot of production, so migrations run against real data.
   Treat staging as holding production personal data: same region, same encryption, deleted after use.
3. Staging photo keys point at the production bucket's objects, which staging cannot read. Evidence
   images of old records will not load there; new staging uploads work.

**Fallback if no staging stack is approved:** run the rehearsal from `WS4-S1-plan.md` §7 against a
restored snapshot. That checks migrations and the data move, but cannot run a handset smoke.

### Staging run (in order)

| # | Step | Pass when |
|---|---|---|
| S1 | Restore the latest production snapshot into staging; deploy `3d808cd` there first | `/api/health` 1.5.5, `["tag-permits"]` |
| S2 | Deploy `60c4146` | Rollout completes. The log shows `018_accounts, 019_duty`, C001 and C002 applied, and the `public` warning. `/api/health` is version 1.6.1 with `["tag-permits","handoff-1.1"]`. |
| S3 | Handset smoke, before the move (§5) | All checks pass |
| S4 | Rollback rehearsal: redeploy `3d808cd` | 1.5.5 serves the migrated database; a 1.6.1 handset syncs, issues and raises a test Code 1 |
| S5 | Forward again to `60c4146` | No migrations re-run; health as S2 |
| S6 | If the data move is planned soon: `move-data --dry-run`, `--apply`, then the §5 after-move checks, then `--rollback` and `--apply` again | Counts and checksums match each way |
| S7 | Remove staging, or keep it for the move rehearsal (owner) | — |

## 4. Production

| # | Step | Approval |
|---|---|---|
| P1 | Staging S1–S5 passed; CI green on `60c4146` | — |
| P2 | Pick a quiet window. Tell officers that sync may pause for a few minutes. Handsets queue offline. | Owner |
| P3 | Note the current ECS task definition revision, for rollback. Take a manual RDS snapshot (`pre-60c4146-<date>`). | Owner (AWS action) |
| P4 | Make a clean checkout of `60c4146`. Run `cd deploy/aws && npm ci && npx cdk diff PlateWatchApp` and expect only the image change. | — |
| P5 | Run `npx cdk deploy PlateWatchApp`. CDK builds the image from the checkout, so the tree must be clean. | **Owner instruction** |
| P6 | Watch the rollout: new task healthy, old task drained. The log shows the migrations and the `public` warning, and no errors. | — |
| P7 | `curl https://platewatch.civicmaps.com.au/api/health` returns version 1.6.1 with `handoff-1.1` | — |
| P8 | Handset smoke, before the move (§5), on one test handset and the console | — |
| P9 | Close gate `standalone-server-handoff-1.1`: `satisfiedBy: { version: "1.6.1", commit: "60c4146f…" (full hash), approvedBy }`. Then `npm run release:gates` must still fail only on the CivicMaps gate. | Owner |
| P10 | Data move: a separate window and approval, per `WS4-S1-plan.md` §7 and `BACKEND.md` §4a. Then the first compliance lead (`create-account`), then the §5 after-move checks. | Owner, each step |

**Abort and roll back if** any of these happens:
- the rollout fails, which brings an automatic rollback;
- health does not list `handoff-1.1`;
- any §5 check fails;
- error lines appear in the log after start-up.

Roll back by restoring the image (§2). The snapshot is only for data loss.

## 5. Handset smoke checks

Use one test handset on the production release APK (v1.6.1) and one on a build of `60c4146`. That
is the CI debug APK or the PWA, because releases are gated. Use a synthetic officer number and
plate, and a test hot list. Void or cancel every test infringement afterwards.

**Before the data move:**

1. **Health:** version 1.6.1 and `handoff-1.1`.
2. **Connection:** Settings → Backend → Test connection. The existing approved device key is still approved, with no re-registration.
3. **Sync:** lists pull and push; a scan's sighting reaches the console; a photo uploads and opens in the console.
4. **Issue on the main build:** overstay → Same position → Yes → wizard → issue. The host gate allows 1.1. In the console the infringement is `issued`, and the `issued` event has `handoffContract: "1.1"`.
5. **Issue on 1.6.1:** issued. The profile is `1.0-standalone` if the hand-off carries the newer fields, `1.0` otherwise.
6. **Queued bundle:** on 1.6.1, issue while offline before the deploy and reconnect after it. Accepted, chain unbroken.
7. **Moved vehicle:** Same position → No. No wizard, no number used.
8. **Hot list:** a test hit → Confirmed (`interaction`), Dismiss (`safe_clear`), and a test Code 1 → each appears in the console.
9. **Soft Code 1:** leave a hit unanswered past `hotAckSeconds`. The soft Code 1 reaches the on-shift supervisor in the console.
10. **Console:** token plus roster pick still works.
11. **App updates:** the manifest still serves v1.6.1. No change is expected.

**After the data move,** in addition:

12. Health and checks 2 to 11 pass again, served from `com` / `parking`. The `public` warning is gone.
13. `create-account` makes the first compliance lead, who signs in to the console, sees Accounts and creates a test officer.
14. Duty: sign-on and sign-off from the console. A soft Code 1 reaches only signed-on supervisors and dispatch.
15. A 1.6.1 handset with no session still syncs and raises a Code 1 (legacy path), and the use is counted in `legacy_uses`.

## 6. Risks

- **Two tasks during the rollout.** The old and new tasks briefly run side by side, each with its own soft Code 1 watchdog. This is the same as every earlier deploy. Keep the window quiet.
- **Handsets on `main` before the deploy:** they refuse every issue (no `handoff-1.1`). The gate stops any release, and CI on `main` builds only the debug APK.
- **The control schema is created even if a later migration fails.** It is empty and harmless; see §2 for removal.
- **The data move is the risky step,** not this deploy. It keeps its own rehearsal, snapshot and approval.

## 7. Open

- D29: one image or stepwise (§1).
- Staging stack, or the rehearsal-only fallback (§3).
- When to close `standalone-server-handoff-1.1` (P9) and when to run the data move (P10).
- Q15: sunset periods for the legacy paths (unchanged by this plan).
- `docs/BACKEND.md` §Migrations still says "the next is `018_`". It should now say `020_`; this is a documentation fix, left out of this plan.
