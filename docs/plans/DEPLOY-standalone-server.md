# Deploy plan: standalone PlateWatch server

## Checklist for every deploy (current)

The workflow is in [`AGENTS.md`](../../AGENTS.md); this is its detail. The plan from "First deploy" on is
the record of 14/12/2026: its commits, versions, tags and approvals were for that deploy only. For
worked examples see the latest deploy logs at the end of this file.

`<commit>` is the full SHA of the `main` commit to deploy, `<version>` the version in its `package.json`.

| # | Step | Pass when |
|---|---|---|
| Approval | The owner asks for this deploy | An approval in an earlier log never carries over |
| P1 | CI on `<commit>` | `test`, `backend`, `infrastructure` and `apk` are all green |
| P2 | Pick a quiet window and tell the testers that sync may pause (handsets queue offline) | Told |
| P3 | Note the live task definition and its image; take a manual snapshot `pre-<tag>-<yyyymmdd>` | Snapshot available |
| P4 | Clean checkout of `<commit>`: `cd deploy/aws && npm ci && npx cdk diff PlateWatchApp` | Only the image (and its task definition) changes. **Stop on anything else** |
| R1 | Restore that snapshot to a temporary instance, same subnet and security groups, no public access | Available |
| R2 | One-off task with the **new** image against the copy | Migrations apply, `listening`, no errors |
| R3 | One-off task with the **live** image from P3 against the same copy | `listening`, no errors: rollback works |
| R4 | Delete the copy and the rehearsal task definitions | Gone |
| P5 | `npx cdk deploy PlateWatchApp --exclusively` | Stack `UPDATE_COMPLETE` |
| P6 | Watch the rollout | New task healthy, old one drained, its image is the one from P4, no error lines |
| P7 | `/api/health` | `ok`, `<version>`, the expected features, `watchdog.stale: false` |
| P8 | Handset smoke checks (§5) and the console | Passed, or listed as open in the log |
| Log | Add a deploy log section to this file | Written, with the rollback task definition |
| Gates | `npm run release:gates` against the live server | Passes |
| Tag | For an app release only: the owner pushes `v<version>` on `<commit>`, the commit now live | CI signs and publishes |

If a step fails, stop, set the service back to the task definition noted in P3, and report. Do not tag.

## First deploy: `e3342b8` (v1.6.2), 14/12/2026 — historical

**Status (14/12/2026):** the owner has approved two things:
- deploying `main` for field testing;
- tagging the new release once the release gates are closed.

**The owner chose option A (rehearsal on a restored snapshot) on 14/12/2026.** Run R1–R4 (§3) and
pass all four before P5. The executing agent's checklist is
[`HANDOFF-field-test-release-1.6.2.md`](HANDOFF-field-test-release-1.6.2.md).

**Deployed 14/12/2026, 06:15–06:18 UTC:** `main` at `036e4da17cb305f38aafe32397062ac8cc268749`
(server code unchanged since `e3342b8`; #60–#62 changed only the client, scripts and tests). R1–R4
and P1–P7 passed; P8 waits for the handsets. The commands, results and how it was run (from AWS
CodeBuild, because no machine with Docker was available) are in §8.

| | |
|---|---|
| **Target** | The server code of `main` at `e3342b816ead3be0f45842ec6c24444bd276d94f` (package 1.6.2; retargeted from `3f1e16a` on 14/12/2026 after #58). Deploy `main` as it is after the release-prep PRs (handoff T1, T1b), which change no `server/`, `deploy/` or migration file. If any other `server/`, `deploy/` or migration change lands first, stop and re-check §1 and §2 against the new commit. |
| **Live today** | `https://platewatch.civicmaps.com.au` reports version 1.5.5 and features `["tag-permits"]`. Its `/console/console.js` is byte-identical to `3d808cd` (#45), so the live server is `3d808cd`, with migrations up to `017_hot_interaction`. |
| **Why** | Release gate `standalone-server-handoff-1.1` (`release-gates.json`) needs a deployed server that lists `handoff-1.1`. Every new hand-off from a 1.6.2 client is 1.1, and the live server would refuse every one of them. |
| **Already done** | The CivicMaps hosted verifier: TechCorp25/CivicMaps-rebuild#152, merged as `0cdcdfba49db13c8addf6cbb17d37c5c5c463561`, with CI green. Its `server/handoffContract.ts` is identical to this commit's. |
| **Not in this plan** | The WS4 data move (D26). It has its own approval, rehearsal and window; see §4, P11. Field testing does not need it. |

## 1. What changes on the server (`3d808cd` → `e3342b8`)

| Change | Source | Effect before the data move | Effect after the data move |
|---|---|---|---|
| Hand-off contract 1.1 verifier; `/api/health` lists `handoff-1.1` | #51 | **Active.** 1.1 hand-offs are accepted. Standalone records labelled 1.0 are accepted on the bundle path. The position-check rules apply (`docs/INFRINGEMENT-CONTRACT.md`). | Same |
| Control schema `platewatch_control` (C001, C002) | #48, #50 | Created and migrated at start; it holds no rows. | Councils, branches and the `com` / `parking` context; then accounts, grants, sessions and audit |
| Tenancy: a pool and an app per context, behind a front router | #48 | `public` is served as today. The log shows the warning `data still in schema public`. | `com` / `parking` is served from `platewatch_<id>` |
| `move-data` and `create-account` subcommands | #48, #50 | Present, not run | Run as one-off ECS tasks, each with approval |
| Accounts, sign-in, sessions, grants, duty, and the console Accounts and Duty pages | #50 | **Off.** Identity starts only in contexts mode, so every request reaches the existing app. | On. 1.6.x handsets keep the legacy path (`X-Officer-Number`), counted in `legacy_uses`. |
| `/api/safety/*` aliases in the rebuild's request shape | #55 (S1c) | **Active**, standalone only. No 1.6.x client calls them; the old routes are unchanged. | Same |
| Alert IDs (D38) | #55 | Every alert the server creates gets a random UUID, replacing `sc1-<hit>` and `c1-sc1-<hit>`. Older alerts keep their IDs. Migration 020 now stops duplicate alarms. | Same |
| Officer CODE 1 closes an open soft Code 1 for the same hit (D39); a repeat duress press returns the open Code 1 (D40) | #55 | Active | Same |
| Own-alert and console-visibility rules (BE-19, D41) | #58 | **Active**, on the old and the alias routes. The officer an alert is about cannot acknowledge, resolve, escalate or clear it from the console (403 `own_alert`); they may cancel their own Code 1 as raised in error. Dispatch sees every alert; a supervisor or compliance lead sees every Code 1, alerts about themselves and the soft Code 1s addressed to them. **Supervisors see fewer alerts than on 1.5.5: tell them before the deploy.** No migration (`staff.officer_number` exists since 002). | Same |
| Migrations 018, 019, 020 | #50, #55 | Run in `public` | Moved with the data |

The client changes up to 1.6.2 (#53, #56, #57) are client-only. **A 1.6.2 handset needs no server
route that 1.5.5 lacks.** It still needs `handoff-1.1` before it can issue, because of the release
gate and the host version gate.

**D29.** The WS4 plan set out separate deploys for S1a, S1b and S1c. The owner's approval on
14/12/2026 is to deploy `main`, which holds all three in one image. Before the data move, S1b is
dormant, so this deploy behaves as S1a + S1c + the contract.

## 2. Migrations: forward and rollback

`migrate()` (`server/db.ts`) holds advisory lock 727101. It runs each missing migration in its own
transaction and records the id in `schema_migrations`. If a migration fails, that migration is
rolled back and the server stops. The health check then fails and ECS restores the previous image
(`circuitBreaker: { rollback: true }`).

### Forward

| Id | Schema (before the move) | Statements | Locking and impact |
|---|---|---|---|
| `C001_tenancy` | `platewatch_control`. The server creates it; it connects as `platewatch`, the RDS master user. | 4 tables, 1 partial unique index | New schema |
| `C002_identity` | `platewatch_control` | 5 tables, 4 indexes | New schema |
| `018_accounts` | `public` | `staff.account_id uuid unique`, `devices.account_id uuid`, `alerts.version integer not null default 1` | Brief `ACCESS EXCLUSIVE` on each table. On PostgreSQL 16 the defaulted column needs no rewrite. Under a second. |
| `019_duty` | `public` | New table `duty_sessions` (FK to `staff`), 2 indexes | New table |
| `020_alert_hit_rules` | `public` | Drops `alerts_hit_kind`. Creates partial unique indexes `alerts_hit_soft_code1` (one soft Code 1 per hit) and `alerts_hit_open_code1` (one open Code 1 per hit). | Non-concurrent index builds lock writes to `alerts` for the build; it is a small table, so well under a second. Existing rows already satisfy both rules, because the old index enforced one alert per hit and kind. |

**Expected start-up log:**
- `migrations applied: 018_accounts, 019_duty, 020_alert_hit_rules`;
- C001 and C002 applied in the control schema. **These are not logged** (`openControl` in
  `server/tenancy.ts` discards the applied list); check `platewatch_control.schema_migrations`;
- the warning `data still in schema public`.

**The old image tolerates the migrated schema.** This matters during the rollout (the old task keeps
serving, `minHealthyPercent: 100`), for the automatic rollback, and for a deliberate one.
- **018/019:** `3d808cd` inserts into `staff`, `devices` and `alerts` with explicit column lists
  (`server/app.ts:147`, `:976`; `server/safety.ts:151`). The new columns are nullable or defaulted.
  The old image never reads the control schema or `duty_sessions`.
- **020:** `3d808cd` checks for an existing alert of the same hit and kind before it inserts
  (`server/safety.ts:140`). The dropped index was only a backstop. The old code never makes a second
  alert per hit and kind, so it cannot break the narrower new indexes.

### Rollback, before the data move

**Default: roll back the image only. Leave the schema as it is.**
- Redeploy the task definition revision noted at P3, or run `cdk deploy PlateWatchApp` from a clean
  checkout of `3d808cd`.
- Under 1.5.5 the additive columns and empty tables are unused, and so are the index changes.
- A later redeploy of `main` finds the migrations already applied.

**Do not reverse 020 with SQL once the new image has served traffic.** The new rules allow a second
Code 1 for a hit after the first has closed. Recreating `alerts_hit_kind` would then fail.

**Optional schema rollback** for 018/019 and the control schema. Use it only with approval, before
the data move, with no account or duty rows written, and with the server on the old image:

```sql
begin;                                                   -- in public
drop table if exists duty_sessions;
alter table alerts  drop column if exists version;
alter table devices drop column if exists account_id;
alter table staff   drop column if exists account_id;
delete from schema_migrations where id in ('018_accounts', '019_duty');
commit;
select count(*) from platewatch_control.contexts;        -- must be 0, then:
drop schema platewatch_control cascade;
```

### Rollback, after the data move

1. Stop the server task.
2. Run `node dist-server/server.mjs move-data --rollback` as a one-off task. It refuses if objects
   were created in the context schema after the move.
3. Redeploy the previous image.
4. As a last resort, restore the pre-move manual RDS snapshot.

## 3. Staging and rehearsal

**There is no staging environment today.** `deploy/aws` deploys one pair of stacks with fixed names.
The database sits in isolated subnets with no NAT, so a handset can reach a server only through the
HTTPS load balancer.

| Option | What it proves | Cost |
|---|---|---|
| **A. Rehearsal on a restored snapshot** (recommended for this field-test deploy) | 018–020 and C001/C002 apply cleanly to a copy of the live data, and the 1.5.5 image starts on the migrated copy. | A temporary RDS instance restored from the latest automated snapshot. Run the target image as a one-off ECS task against it, then the `3d808cd` image, reading the logs. Then delete the instance. No infrastructure code. |
| B. A staging stack (`-c stage=staging`, zone `staging.platewatch.civicmaps.com.au`) | Everything in A, plus a handset smoke before production | An infrastructure PR first: stage-prefixed stacks, own tokens and bucket. It holds production personal data, so it needs the same controls and must be deleted after use. |
| C. Straight to production | Nothing in advance | The fallback is the image rollback in §2, which keeps the migrated schema. |

**The owner chose A on 14/12/2026.** Run R1–R4 before P5; stop and report if any fails:

| # | Step | Pass when |
|---|---|---|
| R1 | Restore the latest automated snapshot to a temporary instance in the same VPC and isolated subnets | Available |
| R2 | Run a one-off task from the target image (built from the commit you will deploy) against it, with the server command and a 3-minute timeout | The log shows C001, C002 and `018_accounts, 019_duty, 020_alert_hit_rules` applied, the `public` warning, and `listening`. No errors. |
| R3 | Run a one-off task from the current (`3d808cd`) image against the same instance | It starts; no migration errors |
| R4 | Delete the temporary instance | Gone |

## 4. Production

*Historical (14/12/2026). For a new deploy use the checklist at the top.*

| # | Step | Approval |
|---|---|---|
| P1 | CI green (test and apk) on the commit to deploy: `main` after T1 and T1b. R1–R4 passed. | Option A chosen 14/12/2026 |
| P2 | Pick a quiet window and tell the field testers that sync may pause for a few minutes (handsets queue offline) | Owner approved the deploy on 14/12/2026 |
| P3 | Note the current ECS task definition revision. Take a manual RDS snapshot `pre-<short commit>-<yyyymmdd>`. | Covered by the deploy approval |
| P4 | In a clean checkout of the commit to deploy, run `cd deploy/aws && npm ci && npx cdk diff PlateWatchApp`. Expect only the image asset (and its task definition) to change. **Stop if anything else changes.** | — |
| P5 | `npx cdk deploy PlateWatchApp`. CDK builds the image from the checkout, so the tree must be clean. | Owner approved the deploy on 14/12/2026; only after R1–R4 and P1–P4 pass |
| P6 | Watch the rollout: the new task becomes healthy and the old one drains. The log matches §2 Forward, with no errors. | — |
| P7 | `curl https://platewatch.civicmaps.com.au/api/health` shows `"version":"1.6.2"` and `"handoff-1.1"` in features | — |
| P8 | Handset smoke checks (§5) on one test handset and the console | — |
| P9 | Close `standalone-server-handoff-1.1`: `satisfiedBy: { "version": "1.6.2", "commit": "<the full commit deployed in P5>", "approvedBy": … }`. `npm run release:gates` must then pass. The CivicMaps gate was closed earlier, in handoff T1. | Owner |
| P10 | Tag `v1.6.2` on the commit that closes the gates. CI signs, checks the signer, and publishes for in-app updates. | Owner approved tagging on 14/12/2026 |
| P11 | The data move: **not part of field testing.** It needs its own window and approval (`WS4-S1-plan.md` §7, `BACKEND.md` §4a). After it: `create-account` for the first compliance lead, then the §5 after-move checks. | Owner, each step |

**Abort and roll back** (image, §2) if any of these happens:
- the rollout fails;
- `/api/health` does not list `handoff-1.1`;
- any §5 check fails;
- the log shows error lines after start-up.

**Do not close the server gate or tag after a rollback.**

## 5. Handset smoke checks

**Set-up:**
- One test handset on the current release APK (v1.6.1).
- One on a build of the deployed commit: the CI debug APK from `main`, or the PWA. Releases are gated until P10.
- A synthetic officer number and plate, and a test hot list.
- Void or cancel every test infringement afterwards.

**Before the data move:**
1. **Health:** version 1.6.2, with `handoff-1.1`.
2. **Connection:** Settings → Backend → Test connection. The approved device key stays approved, with no re-registration.
3. **Sync:**
   - lists pull and push;
   - a sighting reaches the console;
   - a photo uploads and opens in the console.
4. **Issue on the 1.6.2 build:**
   - overstay → *Same position?* Yes → wizard → issue;
   - the host gate allows 1.1;
   - the console shows `issued`, and the `issued` event has `handoffContract: "1.1"`.
5. **Issue on 1.6.1:** it is issued with profile `1.0-standalone` (newer fields under the 1.0 label) or `1.0`.
6. **Queued bundle:** on 1.6.1, issue while offline before the deploy, then reconnect after it. The bundle is accepted and the chain is unbroken.
7. **Moved vehicle:** *Same position?* No. No wizard opens and no number is used.
8. **Hot list:** a test hit, then Confirmed (`interaction`), Dismiss (`safe_clear`) and a test CODE 1. Each appears in the console. New alerts have UUID IDs.
9. **Soft Code 1:** leave a hit unanswered past `hotAckSeconds`. The soft Code 1 reaches the on-shift supervisor. If the officer then presses CODE 1, the soft Code 1 closes as escalated (D39) and only one Code 1 appears.
10. **Repeat duress:** press CODE 1 twice. One open Code 1 remains (D40).
11. **Console:** sign-in with the token plus roster pick still works. Acknowledge and resolve a test alert.
12. **Safety rules (BE-19, #58):**
    - a supervisor with an officer number raises a test Code 1 from a handset; from the console they get 403 `own_alert` on acknowledge or resolve, and can cancel it as raised in error with a reason; dispatch can act on it;
    - a supervisor who is not a recipient does not see another team's soft Code 1 (list or detail); dispatch does.
13. **App updates:** the manifest still serves v1.6.1 until P10, then v1.6.2.

**After the data move (P11), in addition:**

14. Checks 1–13 pass again, served from `com` / `parking`. The `public` warning is gone.
15. `create-account` creates the first compliance lead. They sign in to the console, see Accounts, and create a test officer.
16. **Duty:** sign on and sign off from the console. A soft Code 1 reaches only signed-on supervisors and dispatch.
17. A 1.6.x handset with no session still syncs and raises a Code 1 on the legacy path, and the use is counted in `legacy_uses`.

## 6. Risks

- **Two tasks during the rollout.** Each runs a soft Code 1 watchdog. With 020 and the UUID rules,
  both converge on one soft Code 1 per hit. Since review R2 (22/12/2026) only one pass runs at a time
  across tasks (a database advisory lock), so the second task skips.
- **A 1.6.2 handset before P10** (a CI debug build) refuses every issue until P7. After P7 it issues normally.
- **The control schema is created even if a later migration fails.** It is empty and harmless.
- **The data move is the risky step,** not this deploy. It keeps its own rehearsal, snapshot and approval.

## 6a. Operations (review R3 and R4, 22/12/2026)

What the field-test stack does and does not cover, and the owner decisions still open.

- **Topology.** One Fargate task and a single-zone `db.t4g.micro`. A task failure is replaced by ECS
  (about two minutes, the circuit breaker rolls back a bad image); a zone or database failure means
  an outage until AWS recovers it or a snapshot is restored. While the server is down, handsets keep
  their queue and Code 1 falls back to the radio (the handset says so), and nothing raises the soft
  Code 1 for an unanswered hot-list hit.
- **Restore.** Every deploy since 14/12/2026 restores the latest manual snapshot to a rehearsal
  instance and runs the new and the old image on it (R1–R4 in each deploy log), so restoring and
  migrating a snapshot is exercised each time. Backups: seven days of automated snapshots plus the
  `pre-<tag>-<date>` manual ones. Rollback: the previous task definition (each log names it).
- **Monitoring (built, off by default).** `/api/health` reports the watchdog's last pass and
  `watchdog.stale` (R3). `cdk deploy -c alarmEmail=<address>` adds email alarms: no healthy server
  task for two minutes, the watchdog logging `[watchdog] error` or `[watchdog] stale`, database CPU
  over 80% for 15 minutes, free storage under 2 GB. AWS emails the address once to confirm the
  subscription. Without the flag the template is unchanged (checked 22/12/2026).
- **Standby database (built, off by default).** `-c dbMultiAz=true` turns on RDS Multi-AZ (a
  standby in a second zone, automatic failover in one to two minutes). It roughly doubles the
  database cost. Turning it on takes effect without downtime but is a change beyond the image, so it
  goes through P4 as an infrastructure change.
- **Owner decisions:** (1) the alarm address, (2) Multi-AZ now or at live issuance, (3) a second
  server task. The watchdog is safe with two since R2, but the server keeps some state in memory per
  task: live duty and consented locations (`server/dutyLocations.ts`, `server/locationConsent.ts`),
  sign-in and look-up rate limits (`server/identity.ts`, `server/publicNotices.ts`,
  `server/pay/portal.ts`). With two tasks behind the load balancer a console would see only the
  locations sent to the task it reached, and each limit would be per task. Those move to the database
  before a second task is turned on.
- **Handset performance (R4).** Size budgets are checked in CI (`npm run bundle:budget`: handset
  entry 1,080 kB, console entry 600 kB, handset precache 6,400 KiB). Field timings (cold start,
  scan-to-result, precache install on a slow link) need the handsets: add them to the P8 checks.
  `src/ui/views/scan.ts` (4,092 lines) is the largest view; splitting it is a refactor to plan, not a fix.

## 7. Open

1. ~~Rehearsal or staging before P5~~ **Decided 14/12/2026: option A** (§3, R1–R4).
2. ~~BE-19~~ **Answered (owner, 13/12/2026, D41) and built in #58** (merged as `e3342b8`). In this
   deploy; check 12 in §5.
3. **Q15:** sunset periods for the legacy paths. Unchanged by this plan.
4. **The data move (P11):** when, after field testing starts.
5. ~~Release prep (handoff T1, T1b)~~ **Done:** #61 (`b205e87`) and #62 (`036e4da`, fixes #52).

## 8. Deploy log, 14/12/2026

Agent-run (Claude Code) on the owner's approvals of 14/12/2026 (deploy `main`; option A; "we need to
complete this another way" when no desktop terminal was available). All AWS calls in account
597663815195, `ap-southeast-2`.

**How it was run.** `cdk deploy` builds the image with Docker. Neither the agent's container nor the
owner had Docker, so a temporary CodeBuild project (`platewatch-deploy`, Amazon Linux standard 5.0,
privileged, Node 22) ran the CDK commands from a `git archive` zip of the commit. Its service role
`PlateWatchDeployBuild` could only write its own logs, read the zip, and assume the account's CDK
bootstrap roles. The project, the role and the zip were deleted after P7; the build logs stay in
CloudWatch log group `/aws/codebuild/platewatch-deploy`.

| Step | What was done | Result |
|---|---|---|
| P4 | Build `14b97867-5004-4448-83a6-ca81bed29c72`: `cdk diff PlateWatchApp`, then `cdk deploy --method=prepare-change-set` (publishes the image, executes nothing) | `PlateWatchDns`: no differences. `PlateWatchApp`: task definition replaced and service updated. The whole template differs from the live one in one value: the image, `154e07b6…` → `99af8578c597fe7a99b0257f1c25faae9e307251b6a351c00121ea9a39ece615`. Change set deleted after inspection |
| R1 | Restored `rds:platewatchapp-databaseb269d8bb-kykygonsyfp8-2026-12-13-18-50` to `platewatch-rehearsal-036e4da` (same subnet group and security group, no public access) | Available |
| R2 | One-off Fargate task, image `99af8578…`, live task configuration with `PGHOST` pointed at the copy | `data still in schema public` warning; `migrations applied: 018_accounts, 019_duty, 020_alert_hit_rules`; `listening`. A read-only query on the copy: `platewatch_control.schema_migrations` = `C001_tenancy`, `C002_identity`; `public` latest = `020_alert_hit_rules` |
| R3 | One-off task, live image `154e07b6…` (`3d808cd`), against the migrated copy | `listening`; no errors |
| R4 | Deleted the instance (no final snapshot) and the two rehearsal task definitions | Gone |
| P1 | CI on `036e4da` (test, apk) | Green on #62 before merge |
| P2 | Quiet window | Synthetic field-test data only; no field testers active |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:10`; manual snapshot `pre-036e4da-20261214` | Available before P5 |
| P5 | Build `916aa50b-a0ac-460c-a359-2a63498bce59`: `cdk deploy PlateWatchApp --exclusively`, after a check that the image is the rehearsed `99af8578…` | Stack `UPDATE_COMPLETE`; service on task definition `:11` |
| P6 | Rollout | New task `88f1bbc2…` healthy, old task drained; its log matches §2 Forward, with no errors |
| P7 | `GET /api/health` | `{"ok":true,"council":"com","version":"1.6.2","features":["tag-permits","handoff-1.1"]}`; `/console/` and `/` 200 |
| P8 | Handset smoke checks (§5) | **Open:** needs the owner's handsets |

**Rollback.** Set the service back to task definition `:10` (the old image runs on the migrated
schema, R3), or restore `pre-036e4da-20261214` as §2 describes.

## 9. Deploy log, 15/12/2026: `10fdf53` (1.6.5)

Agent-run (Claude Code) on the owner's approval of 15/12/2026 ("Deploy the migration package"; "One
deploy, rehearsed"). It deploys `main` at `10fdf5372753cc495308928c5ffc9e578a8db36a`, which carries
migrations `021_offence_time`, `022_offence_728` and `023_infringement_amendments`. All AWS calls ran
in account 597663815195, `ap-southeast-2`.

**How it was run.** This time the organisation's service control policy refused
`codebuild:CreateProject`, so the build project from §8 could not be used. The CDK commands ran in
the agent's container instead, from a clean worktree of the commit. Podman stood in for Docker
(`CDK_DOCKER`). A small wrapper built the image with `--format docker` and passed the proxy CA
bundle as the Dockerfile's optional `ca` build secret. That secret is not kept in the image. The
temporary IAM role and source bucket made for CodeBuild were deleted unused. A spend-budget
restriction first refused the snapshot restore; the owner had it lifted.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `10fdf53` (test, apk, backend, infrastructure) | Green |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `cdk deploy --method=prepare-change-set` (publishes the image, executes nothing) | `PlateWatchDns`: no differences. `PlateWatchApp`: change set `pw-10fdf53` with two changes: task definition replaced, service modified. A template comparison with the live stack found only the image (`99af8578…` → `40d077562a0e02d22a8d07b9fb55d83515705ea222caa56a8fe54e313522016e`) and three new outputs (`ClusterName`, `ServiceName`, `RunTaskCommand`). Two `→` characters were mangled to `?` by the CLI's text encoding. Change set deleted after inspection |
| R1 | Restored `rds:platewatchapp-databaseb269d8bb-kykygonsyfp8-2026-12-15-18-50` to `platewatch-rehearsal-10fdf53` (same subnet group and security group, no public access) | Available |
| R2 | One-off Fargate task, image `40d07756…`, live task configuration with `PGHOST` pointed at the copy | `data still in schema public` warning; `migrations applied: 021_offence_time, 022_offence_728, 023_infringement_amendments`; `listening`. No errors |
| R3 | One-off task, live image `99af8578…` (`036e4da`, 1.6.2), against the migrated copy | `listening`; no errors |
| R4 | Deleted the instance (no final snapshot) and the two rehearsal task definitions | Gone |
| P2 | Quiet window | Synthetic field-test data only |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:11`; manual snapshot `pre-10fdf53-20261215` | Available before P5 |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after a check that the synthesised image is the rehearsed `40d07756…` | Stack updated; service on task definition `:12` |
| P6 | Rollout | New task `b8ee2fcf…` running, old task drained, service stable; its log shows the three migrations and `listening`, with no error lines |
| P7 | `GET /api/health` | `{"ok":true,"council":"com","version":"1.6.5","features":["tag-permits","handoff-1.1","handoff-1.2","field-permits","infringement-times","evidence-amendments"]}`; `/console/` and `/` 200 |
| P8 | Handset smoke checks (§5) | **Open:** needs the owner's handsets |

**Rollback.** Set the service back to task definition `:11` (the 1.6.2 image runs on the migrated
schema, R3), or restore `pre-10fdf53-20261215` as §2 describes.

## 10. Deploy log, 15/12/2026: `52d25cc` (1.6.6)

Agent-run (Claude Code) on the owner's approval of 15/12/2026 ("Approved to proceed", after the
owner chose server test mode so the signed release can test scan to print end to end). It deploys
`main` at `52d25ccb7f80ef2ab6bef0aafaf31b6a65fb672c`: #85 (server test issue mode,
`PLATEWATCH_TEST_ISSUES=on`, 1.6.6) and #86 (a time-of-day fix to the map smoke test). There is no
migration. It was run as in §9: CDK from a clean worktree, Podman for Docker.

**Paused once.** The first candidate, `bbb871d` (#85 only), failed main's `backend` CI at
22:10 UTC: the map smoke's 2P fixtures run past local midnight after 22:00 and are rightly left
out of the return plan (timings end at midnight, owner 11/12/2026). Its change set was deleted
unexecuted; #86 fixed the test and the deploy restarted from `52d25cc`.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `52d25cc` (test, apk, backend, infrastructure) | Green |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `--method=prepare-change-set` (`pw-52d25cc`) | `PlateWatchDns`: no differences. `PlateWatchApp`: task definition replaced (image `40d07756…` → `afc4a248773bf6d2e6a25643b75b50d5d03cff7581426f1dd6ecb3455ded887d`, new `PLATEWATCH_TEST_ISSUES=on`), service modified, new output `TestIssues`. Change set deleted after inspection |
| R1 | Restored `rds:platewatchapp-databaseb269d8bb-kykygonsyfp8-2026-12-15-18-50` to `platewatch-rehearsal-52d25cc` | Available |
| R2 | One-off task, image `afc4a248…`, live configuration with `PGHOST` pointed at the copy and test issues on | `migrations applied: 021_offence_time, 022_offence_728, 023_infringement_amendments` (the snapshot predates the 1.6.5 deploy; live already has them, 1.6.6 adds none); `listening`. No errors |
| R3 | One-off task, live image `40d07756…` (1.6.5), against the same copy | `listening`; no errors |
| R4 | Deleted the instance (no final snapshot) and both rehearsal task definitions | Gone |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:12`; manual snapshot `pre-52d25cc-20261215` | Available before P5 |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the synthesised image is the rehearsed `afc4a248…` | Stack updated; `TestIssues = on` |
| P6 | Rollout | The AWS sign-in expired straight after P5, so the ECS rollout and the new task's log were not read. From outside: 12 of 12 health requests answered by 1.6.6 |
| P7 | `GET /api/health` | `{"ok":true,"council":"com","version":"1.6.6",…,"features":["tag-permits","handoff-1.1","handoff-1.2","field-permits","infringement-times","evidence-amendments","test-issues"]}`; `/` and `/console/` 200; `release:gates` (live): all 4 satisfied |
| P8 | Handset smoke checks (§5), now including issue and print of a test notice | **Open:** needs the owner's handsets and the signed `v1.6.6` |

**Tag.** `v1.6.6` on `52d25cc` (owner).

**Rollback.** Set the service back to task definition `:12` (1.6.5; R3), or restore
`pre-52d25cc-20261215`. To end test issue mode without a rollback, deploy with `-c testIssues=off`.

## 11. Deploy log, 16/12/2026: `2363ca0` (server and console only)

Agent-run (Claude Code) on the owner's approval of 16/12/2026 (handoff "deploy PlateWatch server
from main (2363ca0)"). It deploys `main` at `2363ca083196abd08ccfb3ccc5457d077bd95563`: #88 (CoPP
field-capture datasets) and #89 (console Lists page: search, filters, pagination, bulk delete with a
preview check, select from a removal file; `GET /api/console/lists` returns each list's kerb summary;
new `POST /api/console/lists/delete`, managers, at most 2000 IDs, `checkOnly`, audited
`lists_deleted`). No migration, no handset change, so no OTA and no tag; `/api/health` still reads
1.6.6. Run as in §9 and §10.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `2363ca0` (test, apk, backend, infrastructure) | Green |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `--method=prepare-change-set` (`pw-2363ca0`) | `PlateWatchDns`: no differences. `PlateWatchApp`: task definition replaced (image `afc4a248…` → `3579c9643770df7b1727cca2a7104ed4c47010da0f0551b37b98a4999d31a56d`, nothing else), service modified. Change set had those 2 changes; deleted after inspection |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:13` (image `afc4a248…`, rollout `COMPLETED`); manual snapshot `pre-2363ca0-20261216` (03:12 UTC) | Available. Taken before the rehearsal: the newest automated snapshot (15/12 18:50 UTC) predates 1.6.5's migrations, so this one is the rehearsal source |
| R1 | Restored `pre-2363ca0-20261216` to `platewatch-rehearsal-2363ca0` | Available |
| R2 | One-off task, image `3579c964…`, live configuration with `PGHOST` pointed at the copy | No migrations applied; `listening`. No errors |
| R3 | One-off task, live image `afc4a248…` (1.6.6), against the same copy | `listening`; no errors |
| R4 | Deleted the instance (no final snapshot) and both rehearsal task definitions | Gone |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the synthesised image is the rehearsed `3579c964…` | Stack updated; `TestIssues = on` |
| P6 | Rollout | Task definition `:14`, rollout `COMPLETED`, 1 of 1 running; `:13` drained. Task log: `listening on :8787`, no errors |
| P7 | Live checks | `GET /api/health` ok, version 1.6.6, features unchanged (incl. `test-issues`); `/console/` 200; `GET /api/console/lists` 200 with `segment` (on each list that has one), `payStay`, `meters` and `codes` |

**Not done by the agent** (owner, in the console, with the private v7 files, which hold permit
holders' details and are not in the repo): publish `20261216T033000Z_copp_system-lists.json`;
Lists → Select from removal file → `20261216T033000Z_copp_list-removal.json` (387 lists) → review →
Delete selected, outside an active patrol; then Show → Duplicates should read 0.

**Corrections to §10.** P6: the 1.6.6 rollout (`:13`) was read as `COMPLETED` at P3 above. Tag:
`v1.6.6` is on `37b826a` (§10's log merge), not `52d25cc`; the two differ only in this file.

**Rollback.** Set the service back to task definition `:13` (1.6.6; R3). The list deletions are
not undone by that: restore `pre-2363ca0-20261216` only if the data must come back as it was
before this deploy (later writes are lost).

## 12. Deploy log, 16/12/2026: `87809fb` (server and console only)

Agent-run (Claude Code) on the owner's approval of 16/12/2026 ("merge PR #92 and deploy once CI is
green"). It deploys `main` at `87809fb68bd9146328bc93db167ea2c2d7103471`: #91 (print failure reasons
in diagnostics; the console's delete check counts lists scanned since local midnight and the delete
confirmations warn about them) and #92 (Home's Nearby filter follows the handset's segment; the
registration state on its own line on an issued infringement's Offence tab). No migration. #92 and
#91's print logging are handset changes: they reach handsets with the next app release or web
update, not with this deploy. `/api/health` still reads 1.6.6. Run as in §9 to §11: CDK from a
clean worktree, Docker this time (the image build gets the proxy CA as the Dockerfile's optional
`ca` secret). AWS sign-in by `aws login --remote`.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `87809fb` (test, apk, backend, infrastructure) | Green |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `--method=prepare-change-set` (`pw-87809fb`) | `PlateWatchDns`: no differences. `PlateWatchApp`: task definition replaced (image `3579c964…` → `a83cc82a99b9cedfc26fb9c19b16b594286a7cd9709de6107e713533c32b0266`, nothing else), service modified. Change set had those 2 changes; deleted after inspection |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:14` (image `3579c964…`, rollout `COMPLETED`); manual snapshot `pre-87809fb-20261216` | Available |
| R1 | Restored `pre-87809fb-20261216` to `platewatch-rehearsal-87809fb` | Available |
| R2 | One-off task, image `a83cc82a…`, live configuration with `PGHOST` pointed at the copy | No migrations; `listening`. No errors |
| R3 | One-off task, live image `3579c964…`, against the same copy | `listening`; no errors |
| R4 | Deleted the instance (no final snapshot) and both rehearsal task definitions | Deleting |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the synthesised image is the rehearsed `a83cc82a…` | `UPDATE_COMPLETE`; `TestIssues = on` |
| P6 | Rollout | Task definition `:15`, rollout `COMPLETED`, 1 of 1 running; `:14` drained. Task log: `listening on :8787`, no errors |
| P7 | Live checks | `GET /api/health` ok, version 1.6.6, features unchanged (incl. `test-issues`); `/` and `/console/` 200; the console bundle carries the "scanned today" delete warning |

**Rollback.** Set the service back to task definition `:14` (R3), or restore `pre-87809fb-20261216`
(later writes are lost).

## 13. Deploy log, 17/12/2026: `c1ccd1f` (1.6.7)

Agent-run (Claude Code) on the owner's approval of 17/12/2026 ("yes deploy the server then tag
v1.6.7"). It deploys `main` at `c1ccd1f61bcbd11c0a1afe77d913cca5d713cffd`: #95 (payments, public
notice look-up, Stripe Connect), #94 (review R01–R13: capture officer, case classes, Code 1
grouping), #97 (PayID pay portal) and #96 (field reliability workplan; version 1.6.7). It carries
migrations `024_public_notices`, `025_capture_officer_case_class` and `026_pay`. Each was numbered
024 on its own branch and renumbered when the three met on `main`; none had been deployed. Run as in
§9 to §12: CDK from a clean worktree, Docker with the proxy CA as the Dockerfile's optional `ca`
build secret (not kept in the image). AWS sign-in by `aws login --remote`.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `c1ccd1f` (test, apk, backend, infrastructure) | Green. Before merging, the combined branches also passed Vitest with PostgreSQL 16 (1,681), `smoke` (60) and `smoke:backend` (20) |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:15` (image `a83cc82a…`, rollout `COMPLETED`); manual snapshot `pre-c1ccd1f-20261217` | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, a field-by-field template comparison, then `--method=prepare-change-set` (`pw-c1ccd1f`) | `PlateWatchDns`: no differences. `PlateWatchApp`: image `a83cc82a…` → `981fedc045ff4abec87e4afd2a076806f049dd61fba928cf63fd79ac31f6488c` and one new variable, `PLATEWATCH_TRUST_PROXY=on` (#97: the pay portal's rate limit reads the load balancer's last `X-Forwarded-For` hop). Otherwise only three description texts whose `→` and `…` the live stack holds as `?`. Change set: task definition replaced, service modified; deleted unexecuted |
| R1 | Restored `pre-c1ccd1f-20261217` to `platewatch-rehearsal-c1ccd1f` (same subnet group and security group, no public access) | Available |
| R2 | One-off task, image `981fedc0…`, live configuration with `PGHOST` pointed at the copy | `data still in schema public`; `migrations applied: 024_public_notices, 025_capture_officer_case_class, 026_pay`; `listening`. No errors |
| R3 | One-off task, live image `a83cc82a…` (1.6.6), against the migrated copy | `listening`; no errors |
| R4 | Deleted the instance (no final snapshot) and both rehearsal task definitions | Deleting |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the synthesised image is the rehearsed `981fedc0…` | Stack updated; `TestIssues = on` |
| P6 | Rollout | Task definition `:16`, rollout `COMPLETED`, 1 of 1 running; `:15` drained. Task log: the three migrations and `listening on :8787`, no error lines |
| P7 | Live checks | `GET /api/health` ok, version 1.6.7, features add `permit-dates`; `/` and `/console/` 200. The public look-up and Stripe are off (`PLATEWATCH_PUBLIC_LOOKUP` unset: `/api/public/…` 404); the pay portal's routes stay off until switched on |
| P8 | Handset smoke checks (§5) | **Open:** needs the owner's handsets |
| P10 | Tag `v1.6.7` on `c1ccd1f` (release gates: all 4 satisfied against the live 1.6.7) | Done 17/12/2026: the owner pushed the tag (the agent's git proxy refused it). Run 50001191925 green: release APK signed, signer checked, published for in-app updates |

**Rollback.** Set the service back to task definition `:15` (the 1.6.6 image runs on the migrated
schema, R3), or restore `pre-c1ccd1f-20261217` (later writes are lost).

## 14. Deploy log, 17/12/2026: `73dff78` (1.6.8)

Agent-run (Claude Code) on the owner's approval of 17/12/2026 ("yes take #100 through to deploy and
1.6.8"). It deploys `main` at `73dff78528826a6084a80d48e043d37a86d0186b`: #100 (review 95a76e4
rounds 14–18: Code 1 ownership and expiry, hot-hit double-tap guard, queue bound to a registered
server, late classing of rolling-deploy notices) and the 1.6.8 version bump. It carries migration
`027_case_class_indexes` (two indexes). Run as in §13.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `c23f37d` (#100 head: test, apk, backend, infrastructure); Codex review with no findings; CodeRabbit approved | Green |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:16` (image `981fedc0…`, rollout `COMPLETED`); manual snapshot `pre-v168-20261217` | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `--method=prepare-change-set` (`pw-73dff78`) | `PlateWatchDns`: no differences. `PlateWatchApp`: image `981fedc0…` → `d303a6b04e80daadbe85565ccf68d876388f8cbddf6b91aa9314913cb9e22fbd` only. Change set deleted unexecuted |
| R1 | Restored `pre-v168-20261217` to `platewatch-rehearsal-v168` | Available |
| R2 | Read-only counts, then a one-off task (image `d303a6b0…`) against the copy, then the counts again | Before: legacy issued 4, legacy cancelled 1, test issued 3; none unclassed and signed as a test; first classing recorded `testServer: true`. Server: `migrations applied: 027_case_class_indexes`; `listening`. After: no notice changed class; one new audit row `case_class_test_mode` (test issue mode is on); both indexes present |
| R3 | One-off task, live image `981fedc0…` (1.6.7), against the migrated copy | `listening`; no errors |
| R4 | Deleted the instance (no final snapshot) and both rehearsal task definitions | Deleting |
| P5 | `cdk deploy PlateWatchApp --exclusively` (synthesised image checked as the rehearsed `d303a6b0…`) | Stack updated; `TestIssues = on` |
| P6 | Rollout | Task definition `:17`, rollout `COMPLETED`, 1 of 1 running. Task log: `027_case_class_indexes` and `listening`, no error lines |
| P7 | Live checks | `GET /api/health` ok, version 1.6.8; `/` and `/console/` 200; `/api/public/…` 404 (public look-up off). Release gates: all 4 satisfied |
| P8 | Handset smoke checks (§5) | **Open:** needs the owner's handsets |
| P10 | Tag `v1.6.8` on `73dff78` | **Open:** pushed by the owner (the agent's git proxy refuses tag pushes) |

**Rollback.** Set the service back to task definition `:16` (the 1.6.7 image runs on the migrated
schema, R3), or restore `pre-v168-20261217` (later writes are lost).

## 15. Deploy log, 18/12/2026: `177beb1` (1.6.9)

Agent-run (Claude Code) on the owner's approval of 18/12/2026 ("Merge once all green then start the
build tag deploy workflow for latest version of main"). It deploys `main` at
`177beb1cf0ea72bc7df7a316e4515486a25de337`: #102 and #104 (print reliability, border permits), #103,
#105 (thermal and time-of-day camera pacing), #106 and #107 (console list editing: one list per
name, one entry per plate), #108 (Codex fixes to the list editor and the add-only duplicate check,
`AGENTS.md`, version 1.6.9). It carries no migrations. Run as in §13: CDK from a clean worktree,
Docker with the proxy CA as the Dockerfile's optional `ca` build secret (not kept in the image).
AWS sign-in by `aws login --remote`.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `177beb1` (test, apk, backend, infrastructure); Codex review of #108's head `3ac6cc9` with no findings | Green |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:17` (image `d303a6b0…`, rollout `COMPLETED`); manual snapshot `pre-v169-20261218` | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, a template comparison with the live stack, then `--method=prepare-change-set` (`pw-177beb1`) | `PlateWatchDns`: no differences. `PlateWatchApp`: image `d303a6b0…` → `1a4f632fc70eca0702b3421d4d414624081f989ae523da6392c1d7cab06058b5`; the only other differences are three `→`/`…` characters the live template holds as `?`. Change set (task definition replaced, service modified) deleted unexecuted |
| R1 | Restored `pre-v169-20261218` to `platewatch-rehearsal-v169` (same subnet group and security group, no public access) | Available |
| R2 | One-off task, image `1a4f632f…`, live configuration with `PGHOST` pointed at the copy | `data still in schema public` warning; no migrations pending; `listening`. No error lines |
| R3 | One-off task, live image `d303a6b0…` (1.6.8), against the same copy | `listening`; no errors |
| R4 | Deleted the instance (no final snapshot) and both rehearsal task definitions | Deleting |
| P5 | `cdk deploy PlateWatchApp --exclusively` (synthesised image checked as the rehearsed `1a4f632f…`) | Stack updated; `TestIssues = on` |
| P6 | Rollout | Task definition `:18`, rollout `COMPLETED`, 1 of 1 running on `1a4f632f…`. Task log: `listening`, no error lines |
| P7 | Live checks | `GET /api/health` ok, version 1.6.9, features unchanged; `/` and `/console/` 200. Release gates: all 4 satisfied |
| P8 | Handset smoke checks (§5) | **Open:** needs the owner's handsets |
| P10 | Tag `v1.6.9` on `177beb1`, pushed by the owner | Tag build green (test, backend, infrastructure, apk); APK signed with the release key and published for in-app updates: `latest.json` 1.6.9, version code 533, commit `177beb1` |

**Rollback.** Set the service back to task definition `:17` (the 1.6.8 image runs on this schema,
R3), or restore `pre-v169-20261218` (later writes are lost).

## 16. Deploy log, 20/12/2026: `7af3407` (1.7.0)

Agent-run (Claude Code) on the owner's approval of 20/12/2026 ("If all come back clear … complete
tag and release phase on latest main"). It deploys `main` at
`7af3407b77602d530f0906836144844460cb8f9b`.

**What it contains:**
- #112: console WS1 at `/console/next/`, including Lists › Reports and the console kerb list form. The old `/console/` is unchanged; the switchover comes later.
- #110 and #111: manual entry.
- #117 and #118: kerb lists, side of street.
- #101: ZQ310 380-dot printing, shipped switched on.
- #119 and #120: handset sign-in. `PLATEWATCH_HANDSET_SIGN_IN` stays off, and the live server is still in tenancy mode `unmoved`.

**Migrations:** `028_system_list_author`, `029_duty_code2`, `030_missing_list_reports`,
`031_report_resolution` and `control/C003_handset_sign_in`.

**How it was run:** as in §13. CDK ran from a clean worktree, with Docker (`dockerd` in the agent's container). The proxy CA was passed as the Dockerfile's optional `ca` build secret through a `CDK_DOCKER` wrapper, and is not kept in the image. AWS sign-in by `aws login --remote`.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `7af3407` (test, backend, infrastructure, apk). Codex review of #112's head `ea82434`: no findings, after five rounds whose findings were all fixed | Green |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:18` (image `1a4f632f…`, rollout `COMPLETED`, 1.6.9); manual snapshot `pre-v170-20261220` | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `--method=prepare-change-set` (`pw-7af3407`) to publish the image | `PlateWatchDns`: no differences. `PlateWatchApp`: image `1a4f632f…` → `7d0e42f6fa4552b5ceb6a629208775c53d18ec185f3be02a6a98a30afa8b7614` and nothing else; 3 changes omitted as mangled non-ASCII text, as before. Change set (task definition replaced, service modified) deleted unexecuted |
| R1 | Restored `pre-v170-20261220` to `platewatch-rehearsal-v170` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `7d0e42f6…`, live configuration with `PGHOST` pointed at the copy | `data still in schema public`; `migrations applied: 028_system_list_author, 029_duty_code2, 030_missing_list_reports, 031_report_resolution`; `listening`. No error lines. A second one-off query confirmed `platewatch_control.schema_migrations` holds `C003_handset_sign_in`: the server applies control migrations without logging them |
| R3 | One-off task, live image `1a4f632f…` (1.6.9), against the migrated copy | `listening`; no errors |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleting |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking that the synthesised template holds the rehearsed image `7d0e42f6…` | Stack updated; `TestIssues = on` |
| P6 | Rollout | Task definition `:19`, rollout `COMPLETED`, 1 of 1 running on `7d0e42f6…`. Task log: the four migrations and `listening on :8787`, no error lines |
| P7 | Live checks | `GET /api/health` ok, version 1.7.0, features unchanged; `/`, `/console/` and `/console/next/` 200. Release gates: all 4 satisfied |
| P8 | Handset smoke checks (§5) | **Open:** needs the owner's handsets |
| P10 | Tag `v1.7.0` on `7af3407` | Done 20/12/2026: the owner pushed the tag and published the GitHub release "PlateWatch 1.7.0". Tag build (run 50577711716) green (test, backend, infrastructure, apk): APK signed with the release key and published for in-app updates (`latest.json` 1.7.0, version code 647, commit `7af3407`, published 03:56 UTC) |

**Rollback.** Set the service back to task definition `:18`: the 1.6.9 image runs on this schema (R3). Or restore `pre-v170-20261220`, losing later writes.

## 17. Deploy log, 21/12/2026: `6b7ba15` (1.7.1)

Agent-run (Claude Code) on the owner's approval of 21/12/2026 ("Merge #128 once apk is green, then
start the 1.7.1 server deploy and notify when the latest version of main is ready to tag"). It deploys
`main` at `6b7ba152cbd1e2d94fc335fd5f6670db6802ac03`.

**What it contains:**
- #113 and #125: console WS2, the Sightings page (paged and filtered scans) and governance across branches.
- #124: officers by number only in the Sightings filters.
- #114: console WS3, the sighting drawer.
- #126: WS7, the CoPP permit table and kerbs that accept other permit areas.
- #128: version 1.7.1.

**Migrations:** `032_sightings_indexes` (indexes only) and `control/C004_governance` (`governance_grants`).

**How it was run:** as in §16. CDK from a clean worktree, Docker with the proxy CA as the Dockerfile's optional `ca` build secret (not kept in the image). AWS sign-in by `aws login --remote`.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `6b7ba15` (test, backend, infrastructure, apk). #128's head `dc5e11a`: Codex completed with no findings | Green |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:19` (image `7d0e42f6…`, rollout `COMPLETED`, 1.7.0); manual snapshot `pre-v171-20261221` | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `--method=prepare-change-set` (`pw-6b7ba15`) to publish the image | `PlateWatchDns`: no differences. `PlateWatchApp`: image `7d0e42f6…` → `2c33340e1f7667a96a1c5c4fa74c38f1663457804b3cd5826cff102ae5d007c5` and nothing else; 3 changes omitted as mangled non-ASCII text, as before. Change set (task definition replaced, service modified) deleted unexecuted |
| R1 | Restored `pre-v171-20261221` to `platewatch-rehearsal-v171` (same subnet group and security group, `db.t4g.micro`, no public access). The first attempt was refused by an explicit deny in an organisation service control policy (`p-l3asvt9b`); the owner had it lifted and the retry succeeded | Available |
| R2 | One-off task, image `2c33340e…`, live configuration with `PGHOST` pointed at the copy | `data still in schema public`; `migrations applied: 032_sightings_indexes`; `listening`. No error lines. A one-off query confirmed `platewatch_control.schema_migrations` holds `C004_governance` and `platewatch_control.governance_grants` exists |
| R3 | One-off task, live image `7d0e42f6…` (1.7.0), against the migrated copy | `listening`; no errors |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking that the synthesised template holds the rehearsed image `2c33340e…`. The local command was stopped mid-run by the app; CloudFormation had already taken the update and finished it | Stack `UPDATE_COMPLETE` |
| P6 | Rollout | Task definition `:20`, rollout `COMPLETED`, 1 of 1 running on `2c33340e…`; `:19` drained. Task log: `032_sightings_indexes` and `listening on :8787`, no error lines |
| P7 | Live checks | `GET /api/health` ok, version 1.7.1, features unchanged; `/`, `/console/` and `/console/next/` 200; `/api/console/scans` and `/api/console/sightings/filters` 401 without sign-in (routes present). Release gates: all 4 satisfied |
| P8 | Handset smoke checks (§5) | **Open:** needs the owner's handsets |
| P10 | Tag `v1.7.1` on `6b7ba15` | Done 21/12/2026: the owner pushed the tag and published the GitHub release "PlateWatch 1.7.1". Tag build (run 50790299779) green (test, backend, infrastructure, apk): APK signed with the release key and published for in-app updates (`latest.json` 1.7.1, version code 687, commit `6b7ba15`, published 11:33 UTC) |

**Rollback.** Set the service back to task definition `:19`: the 1.7.0 image runs on this schema (R3). Or restore `pre-v171-20261221`, losing later writes.

## 18. Deploy log, 21/12/2026: `3efd6a2` (console switchover, server only)

Agent-run (Claude Code) on the owner's word of 21/12/2026 ("Merge #130, now is a good time to deploy"). It deploys
`main` at `3efd6a2ddc5920e312ab7256a76f1720625d8bf0`. Server-only deploy: no version bump and no tag (SWITCHOVER.md Q5); `/api/health` still reports 1.7.1.

**What it contains:** #130, the console switchover. `/console/` serves the React console and `/console/next/…` redirects (301) there; the old `server/console/` is gone. Soft Code 1 recipients follow duty sessions only (the Roster tick no longer counts). The console keeps polling alerts with its tab in the background.

**Migrations:** none.

**How it was run:** as in §17 (clean worktree, Docker with the proxy CA as the optional `ca` build secret, `aws login --remote`).

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `3efd6a2` (test, backend, infrastructure, apk). #130's head `67bd448`: CI green, Codex completed with no findings | Green |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:20` (image `2c33340e…`, rollout `COMPLETED`, 1.7.1); manual snapshot `pre-console-switchover-20261221` | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `--method=prepare-change-set` (`pw-3efd6a2`) to publish the image | `PlateWatchDns`: no differences. `PlateWatchApp`: image `2c33340e…` → `41466ebeee5c410dfe1b224344410a81503c68fbc9616dff2631cee3ee8bd6a0` and nothing else; 3 changes omitted as mangled non-ASCII text, as before. Change set (task definition replaced, service modified) deleted unexecuted |
| R1 | Restored `pre-console-switchover-20261221` to `platewatch-rehearsal-switch` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `41466ebe…`, live configuration with `PGHOST` pointed at the copy. A first attempt without a public IP could not reach Secrets Manager; the live service assigns one, and the rerun with it worked | `listening on :8787 (console /console/ …)`; no migrations pending; no error lines |
| R3 | One-off task, live image `2c33340e…` (1.7.1), against the copy | `listening`; no errors |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively` | Stack `UPDATE_COMPLETE` |
| P6 | Rollout | Task definition `:21`, rollout `COMPLETED`, 1 of 1 running on `41466ebe…`. Task log: `listening on :8787 (console /console/ …)`, no error lines |
| P7 | Live checks | `GET /api/health` ok, 1.7.1; `/`, `/console/`, `/console/live`, `/console/sightings` 200 (the React console); `/console` and `/console/next/…` 301 to `/console/…` with the query kept; `/console/console.js` 404; `/api/console/staff` 401 without sign-in. Release gates: all 4 satisfied |
| P8 | Handset smoke checks (§5) | **Open:** needs the owner's handsets. Also check a soft Code 1 reaches dispatch signed on by Code 2 |

**Rollback.** Set the service back to task definition `:20`: the 1.7.1 image runs on this schema (R3), and serves the old console. Staff on Code 2 stay on duty; the Roster tick would count again. Or restore `pre-console-switchover-20261221`, losing later writes.

## 19. Deploy log, 22/12/2026: `bdf77c1` (review fixes, server only)

Agent-run (Claude Code) on the owner's word of 22/12/2026 ("Merge and deploy" for #133). It deploys
`main` at `bdf77c1acb08c6f28f9bec03f9fed092c3ab2394`. Server-only deploy: no version bump and no tag; `/api/health` still reports 1.7.1.

**What it contains:** #131 (smoke and console fixes after the switchover) and #133: the smoke's midnight fix and review fixes F2–F8 (every open alert reaches the console; one receipt event per Code 1 receipt; the handset service worker leaves `/pay` and `/notices` to the server; console page state cleared at sign-out; the lists summary says when it is cut at 5,000; release-gates summary; duty times in the council's zone).

**Migrations:** none.

**How it was run:** as in §17. Docker Hub refused the base image pull (`429 Too Many Requests`), so the Docker daemon ran with `--registry-mirror https://mirror.gcr.io` (Google's mirror of the official `node:22-bookworm-slim`).

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `bdf77c1` (test, backend, infrastructure, apk). #133's head `7b77c3b`: CI green, Codex completed with no unresolved findings | Green |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:21` (image `41466ebe…`, rollout `COMPLETED`, 1.7.1); manual snapshot `pre-review-fixes-20261222` | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `--method=prepare-change-set` (`pw-bdf77c1`) to publish the image | `PlateWatchDns`: no differences. `PlateWatchApp`: image `41466ebe…` → `b85bb4e7c52f09f17e21093542e3a97ae5785cf0eae6597dab7e684007713a0e` and nothing else; 3 changes omitted as mangled non-ASCII text, as before. Change set (task definition replaced, service modified) deleted unexecuted |
| R1 | Restored `pre-review-fixes-20261222` to `platewatch-rehearsal-review` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `b85bb4e7…`, live configuration with `PGHOST` pointed at the copy, public IP as the live service | `listening on :8787 (console /console/ …)`; no migrations pending; no error lines |
| R3 | One-off task, live image `41466ebe…`, against the copy | `listening`; no errors |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking that the synthesised template holds the rehearsed image `b85bb4e7…` | Stack `UPDATE_COMPLETE` |
| P6 | Rollout | Task definition `:22`, rollout `COMPLETED`, 1 of 1 running on `b85bb4e7…`. Task log: `listening on :8787 (console /console/ …)`, no error lines |
| P7 | Live checks | `GET /api/health` ok, 1.7.1; `/`, `/console/`, `/console/live`, `/notices/`, `/notices?council=com` 200; `/api/console/staff` 401 without sign-in; live `sw.js` carries the `([/?]|$)` navigation denylist. Release gates: the release may go (3 of 4 satisfied); live issuance stays blocked by `zq310-field-validation`, as before (the new summary says so) |
| P8 | Handset smoke checks (§5) | **Open:** needs the owner's handsets |

**Rollback.** Set the service back to task definition `:21`: that image runs on this schema (R3). Or restore `pre-review-fixes-20261222`, losing later writes.

## 20. Deploy log, 22/12/2026: `759b054` (soft Code 1 to staff on duty, server only)

Agent-run (Claude Code) on the owner's word of 22/12/2026 ("Merge #134 and deploy"). It deploys
`main` at `759b054a763a6b5b7a24acf8953cca2c8becb39b`. Server-only deploy: no version bump and no tag; `/api/health` still reports 1.7.1.

**What it contains:** #134, review F1: a soft Code 1 notifies only staff on duty (every dispatcher and team supervisor of the branch on duty; no supervisor on duty → the compliance lead on duty; nobody on duty → every dispatcher signed in and the compliance lead, marked "no one was on duty"). Staff coming on duty see open soft Code 1s without a new chime. Full Code 1 unchanged.

**Migrations:** none.

**How it was run:** as in §19 (Docker daemon with the `mirror.gcr.io` registry mirror).

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `759b054` (test, backend, infrastructure, apk). #134's head `c6487a9`: CI green, Codex completed with no findings | Green |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:22` (image `b85bb4e7…`, rollout `COMPLETED`); manual snapshot `pre-f1-routing-20261222` | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `--method=prepare-change-set` (`pw-759b054`) | `PlateWatchDns`: no differences. `PlateWatchApp`: image `b85bb4e7…` → `41a63c13d23a1dcbcc349cc8aca3a0a306a20cc21520b3181838e0fb62404efe` and nothing else; 3 changes omitted as mangled non-ASCII text. Change set (task definition replaced, service modified) deleted unexecuted |
| R1 | Restored `pre-f1-routing-20261222` to `platewatch-rehearsal-f1` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `41a63c13…`, against the copy | `listening`; no migrations pending; no error lines |
| R3 | One-off task, previous image `b85bb4e7…`, against the copy | `listening`; no errors |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the synthesised template holds `41a63c13…` | Stack `UPDATE_COMPLETE` |
| P6 | Rollout | Task definition `:23`, rollout `COMPLETED`, 1 of 1 running. Task log: `listening on :8787`, no error lines |
| P7 | Live checks | `GET /api/health` ok, 1.7.1; `/`, `/console/`, `/console/live` 200; `/api/console/alerts` 401 without sign-in; the live console bundle carries the new recipients text. Release gates: may go (3 of 4); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5) | **Open:** needs the owner's handsets. Check a soft Code 1 reaches a dispatcher on Code 2, and not one signed off |

**Rollback.** Set the service back to task definition `:22`: that image runs on this schema (R3). Or restore `pre-f1-routing-20261222`, losing later writes.

## 21. Deploy log, 22/12/2026: `7937355` (review remainder, server only)

Agent-run (Claude Code) on the owner's word of 22/12/2026 ("Approved to proceed", then "Yes, proceed
with the deploy"). It deploys `main` at `7937355d6be05e37a09305cd1f3310b2a0ce868f`. Server-only deploy:
no version bump and no tag; `/api/health` still reports 1.7.1.

**What it contains:** #137, the rest of the 22/12/2026 review: R1 the console says on every page when
the alert feed stops updating; R2 one watchdog pass at a time per context, rechecked under lock; R3
`watchdog` in `/api/health` and the `[watchdog] error` / `[watchdog] stale` log lines (the CDK alarm and
Multi-AZ options stay off); R4 size budgets in CI; R5 runtime packages from
`server/runtime-package-lock.json` and the RDS CA bundle kept in `server/certs`; F5 the console fetches
every list page; F6 the handset resends a branch Code 1 receipt; F8 console times in the council zone.

**Migrations:** none.

**How it was run:** as in §19 (Docker daemon with the `mirror.gcr.io` registry mirror). The AWS session
was renewed by the owner (`aws login --remote`).

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `7937355` (test, backend, infrastructure, apk). #137's head `a41b803`: CI green, Codex completed with no findings | Green |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:23` (image `41a63c13…`, rollout `COMPLETED`); manual snapshot `pre-review-remainder-20261222` | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `cdk deploy --method=prepare-change-set` (`pw-7937355`) to publish the image | `PlateWatchDns`: no differences. `PlateWatchApp`: image `41a63c13…` → `a9a7ec0f54e07719ac04d050615c9a9dd29e46b54ee307dba4a6a2236c2a0fc4` and nothing else; 3 changes omitted as mangled non-ASCII text. Change set (task definition replaced, service modified) deleted unexecuted |
| R1 | Restored `pre-review-remainder-20261222` to `platewatch-rehearsal-remainder` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `a9a7ec0f…`, against the copy (the database CA from the kept bundle) | `listening`; no migrations pending; no error lines |
| R3 | One-off task, previous image `41a63c13…`, against the copy | `listening`; no errors |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the synthesised template holds `a9a7ec0f…` | Stack `UPDATE_COMPLETE` |
| P6 | Rollout | Task definition `:24`, rollout `COMPLETED`, 1 of 1 running. Task log: `listening on :8787`, no error lines |
| P7 | Live checks | `GET /api/health` ok, 1.7.1, `watchdog.stale: false` with a pass seconds old; `/`, `/console/`, `/console/live`, `/console/lists` 200; `/api/console/alerts` 401 without sign-in; the live console bundle carries the alert feed warning. Release gates: may go (3 of 4); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5) | **Open:** needs the owner's handsets. Also: a branch Code 1 "received" with the handset offline shows the pending note and reaches dispatch once back online; field timings for R4 |

**Rollback.** Set the service back to task definition `:23`: that image runs on this schema (R3). Or restore `pre-review-remainder-20261222`, losing later writes.

## 22. Deploy log, 22/12/2026: `d29abc7` (1.7.2)

Agent-run (Claude Code) on the owner's word of 22/12/2026 ("merge #145 once CI is green, then deploy the
server and notify when ready to tag release", then "deploy 1.7.2 now, map to follow in a server-only
deploy"). It deploys `main` at `d29abc790e4b6195b75d92da47f73f2273466428`.

**What it contains (server and console):** #115, the Live dashboard (map area, operations panel and the
`/api/console/dashboard` routes; the old Live page is at `/console/live/history`), and #145, version 1.7.2.
The other changes since `7937355` are for the handset and reach it with the tag: #132, #136, #138, #139, #140,
#141, #143, #144.

**Migrations:** none.

**Known limit:** the image is built without `VITE_GOOGLE_MAPS_API_KEY`, as before, so Live shows its marks on a
plain plan ("Map unavailable: positions only"). The owner chose to add the map in a later server-only deploy.
It needs a build argument in `deploy/aws` and a Maps key allowed on `platewatch.civicmaps.com.au`.

**How it was run:** as in §19 (Docker daemon with the `mirror.gcr.io` registry mirror; `aws login --remote`).

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `d29abc7` (test, backend, infrastructure, apk). #145's head `6b8b9b2`: CI green, Codex completed with no findings | Green |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:24` (image `a9a7ec0f…`, rollout `COMPLETED`, 1.7.1); manual snapshot `pre-v172-20261222` | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `cdk deploy --method=prepare-change-set` (`pw-d29abc7`) to publish the image | `PlateWatchDns`: no differences. `PlateWatchApp`: image `a9a7ec0f…` → `c7fcacd7387b94558bbd4d8b9aa486fce16176f13fa70e1af42a3feaad6b4807` and CDK's own analytics metadata, nothing else; 3 changes omitted as mangled non-ASCII text. Change set (task definition replaced, service modified) deleted unexecuted |
| R1 | Restored `pre-v172-20261222` to `platewatch-rehearsal-v172` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `c7fcacd7…`, against the copy | `listening`; no migrations pending; no error lines |
| R3 | One-off task, previous image `a9a7ec0f…`, against the copy | `listening`; no errors |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the synthesised template holds `c7fcacd7…` | Stack `UPDATE_COMPLETE` |
| P6 | Rollout | Task definition `:25`, rollout `COMPLETED`, 1 of 1 running. Task log: `listening on :8787`, no error lines |
| P7 | Live checks | `GET /api/health` ok, 1.7.2, features unchanged, `watchdog.stale: false`; `/`, `/console/`, `/console/live`, `/console/live/history`, `/console/lists`, `/console/sightings`, `/notices/` 200; the live console bundle carries the dashboard. The dashboard, alerts and staff routes refuse a call that names no staff member (400). 401 without a credential was checked on the same image run locally, because the agent's proxy adds a credential to live calls. Release gates: may go (3 of 4); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5) | Passed: reported by the owner 24/12/2026, on the server as redeployed in §24. Asked for: the handset checks, Live on a desktop and a phone with an officer signed on, and a Code 1 acknowledged from the panel |
| P10 | Tag `v1.7.2` on `d29abc7` | Done 22/12/2026: the owner pushed the tag and published the GitHub release "PlateWatch 1.7.2". Tag build (run 51008693080) green (test, backend, infrastructure, apk): APK signed with the release key and published for in-app updates (`latest.json` 1.7.2, version code 747, commit `d29abc7`, published 08:23 UTC) |

**Rollback.** Set the service back to task definition `:24`: that image runs on this schema (R3). Or restore `pre-v172-20261222`, losing later writes.

## 23. Deploy log, 23/12/2026: `19090c3` (console Google Maps key, server only)

Agent-run (Claude Code) on the owner's word of 23/12/2026 ("Merge #147 and run the server deploy"). It deploys
`main` at `19090c33f5d37c86fbbe4c02959f74ccfa4d5950`, still version 1.7.2, so there is no tag.

**What it contains:** #147. The console image is now built with the Google Maps browser key from Parameter
Store (`/platewatch/google-maps-console-key`), so Live and the sighting drawer can draw the map. This closes
the known limit in §22.

**Migrations:** none.

**How it was run:** as in §19, with `PLATEWATCH_GOOGLE_MAPS_KEY` exported from Parameter Store.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `19090c3` (test, backend, infrastructure, apk). #147's head `6064da6`: CI green, Codex completed with no findings | Green |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:25` (rollout `COMPLETED`); manual snapshot `pre-mapskey-20261223` | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `cdk deploy --method=prepare-change-set` (`pw-19090c3`) to publish the image | Image `c7fcacd7…` → `bde8e84274314339751710aa8aa4c9dbea088dbb0749cf1dfdd9699693710817` (3 changes omitted as mangled non-ASCII text). Change set (task definition replaced, service modified, CDK metadata) deleted unexecuted |
| P4a | The key searched for in the built image | In the console's script only; not in the handset web app |
| R1 | Restored `pre-mapskey-20261223` to `platewatch-rehearsal-mapskey` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `bde8e842…`, against the copy | `listening`; no error lines |
| R3 | One-off task, previous image `c7fcacd7…`, against the copy | `listening`; no error lines |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the synthesised template holds `bde8e842…` | Deployed |
| P6 | Rollout | Task definition `:26`, rollout `COMPLETED`, 1 of 1 running; no error lines in the task log |
| P7 | Live checks | `GET /api/health` ok, 1.7.2, `watchdog.stale: false`; `/`, `/console/`, `/console/live`, `/console/live/history`, `/console/lists`, `/console/sightings`, `/notices/` 200; the live console script carries the key and the security policy allows the Google Maps hosts. Release gates: may go (3 of 4); live issuance stays blocked by `zq310-field-validation` |
| P8 | Signed-in check that the map draws on Live and in the sighting drawer, plus the handset checks in §22 | Replaced by the check in §24: this deploy's key had no billing |

**Rollback.** Set the service back to task definition `:25`: that image runs on this schema (R3).

## 24. Deploy log, 23/12/2026: `19090c3` again, with a working Maps key (server only)

Agent-run (Claude Code) on the owner's word ("start the server-only deploy for the Google map", 22/12/2026;
"key fixed" and "Complete", 23/12/2026). Same commit as §23, `19090c33f5d37c86fbbe4c02959f74ccfa4d5950`, still
version 1.7.2, so there is no tag.

**Why:** §23 was built with a key whose Google Cloud project had no billing (`BillingNotEnabledMapError`: a dark
map with an error box). The owner saved a new key in Parameter Store (version 2) and restricted it. The deploy
waited until the restriction worked.

**Migrations:** none.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `19090c3` (test, backend, infrastructure, apk) | Green |
| Key | Opened a map with the saved key in a browser, before the deploy | Draws without an error from the console's address; `RefererNotAllowedMapError` from another address; refused for geocoding |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:26` (image `bde8e842…`, rollout `COMPLETED`); manual snapshot `pre-mapskey2-20261223` | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `cdk deploy --method=prepare-change-set` (`pw-19090c3-key2`) to publish the image | `PlateWatchDns`: no differences. `PlateWatchApp`: image `bde8e842…` → `3cd4ceb0a34a811c113037caad9c153843bbce7236a5d19c2071d144000e1a98`, nothing else; 3 changes omitted as mangled non-ASCII text. Change set (task definition replaced, service modified, CDK metadata) deleted unexecuted |
| P4a | The saved key searched for in the built image | In the console's script only; not in the handset web app |
| R1 | Restored `pre-mapskey2-20261223` to `platewatch-rehearsal-mapskey2` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `3cd4ceb0…`, against the copy | `listening`; no error lines |
| R3 | One-off task, previous image `bde8e842…`, against the copy | `listening`; no error lines |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the synthesised template holds `3cd4ceb0…` | Stack `UPDATE_COMPLETE` |
| P6 | Rollout | Task definition `:27`, rollout `COMPLETED`, 1 of 1 running; no error lines in the task log |
| P7 | Live checks | `GET /api/health` ok, 1.7.2, `watchdog.stale: false`; `/`, `/console/`, `/console/live`, `/console/live/history`, `/console/lists`, `/console/sightings`, `/notices/` 200; the live console script carries the saved key. The live `/console/live` page draws the Google map with an officer marker (its API calls answered in the browser with made-up data, so no live record was read). Release gates: may go (3 of 4); live issuance stays blocked by `zq310-field-validation` |
| P8 | Signed-in check of Live on a desktop and a phone, the map in the sighting drawer, plus the handset checks in §22 | Passed: reported by the owner 24/12/2026 |

**Rollback.** Set the service back to task definition `:26` (it runs on this schema, R3; its map shows the billing
error) or `:25` (no map).

## 25. Deploy log, 24/12/2026: `f3f3b4a` (1.8.0)

Agent-run (Claude Code) on the owner's word of 24/12/2026 ("we are in a good position to deploy the bumped
version", "I think this warrants 1.8.0", then "merge #156 once CI is green / Then send AWS link"). It deploys
`main` at `f3f3b4a0a1383128fad0717833081076eb5c39a7`.

**What it contains (server):** #155, the shared record of the last completed watchdog pass, so that every server
task reports a stuck watchdog, and #156, version 1.8.0. The other changes since `19090c3` are for the handset
and reach it with the tag: #148, #152, #153, #154 and the rest of #155.

**Migrations:** `033_watchdog_passes` (one new table with one row; additive only).

**How it was run:** as in §24, with the console's Maps key read from Parameter Store.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `f3f3b4a` (test, backend, infrastructure, apk). #156's head `fbf05dd`: CI green, Codex completed with no findings | Green |
| P2 | Quiet window and notice to the testers | Not done: the agent did not ask the owner to tell the testers first |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:27` (image `3cd4ceb0…`, rollout `COMPLETED`, 1.7.2); manual snapshot `pre-v180-20261224` | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `cdk deploy --method=prepare-change-set` (`pw-f3f3b4a-v180`) to publish the image | `PlateWatchDns`: no differences. `PlateWatchApp`: image `3cd4ceb0…` → `d897f92dc6272dee514cd2010d7b5cd0aab251cf097e8599ec2a51bc59e455f1`, nothing else; 3 changes omitted as mangled non-ASCII text. Change set (task definition replaced, service modified) deleted unexecuted |
| R1 | Restored `pre-v180-20261224` to `platewatch-rehearsal-v180` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `d897f92d…`, against the copy | `migrations applied: 033_watchdog_passes`, `listening`; no error lines |
| R3 | One-off task, previous image `3cd4ceb0…`, against the migrated copy | `listening`; no error lines |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the synthesised template holds `d897f92d…` | Stack `UPDATE_COMPLETE` |
| P6 | Rollout | Task definition `:28`, rollout `COMPLETED`, 1 of 1 running on `d897f92d…`. Task log: migration 033 applied, `listening on :8787`, no error lines |
| P7 | Live checks | `GET /api/health` ok, 1.8.0, features unchanged, `watchdog.stale: false`; `/`, `/console/`, `/console/live`, `/console/live/history`, `/console/lists`, `/console/sightings`, `/notices/` 200; the live console script carries the saved Maps key |
| Gates | `npm run release:gates` against the live server | May go (3 of 4 satisfied); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5), plus plate reading, patrol alerts, the screen staying on during a patrol, badge makes and the logo photo export | Passed: reported by the owner 24/12/2026, after the release was tagged |
| P10 | Tag `v1.8.0` on `f3f3b4a` | Done 24/12/2026, before P8: the owner pushed the tag and published the GitHub release "PlateWatch 1.8.0". Tag build (run 51501659043) green (test, backend, infrastructure, apk): APK signed with the release key and published for in-app updates (`latest.json` 1.8.0, version code 782, commit `f3f3b4a`, published 03:42 UTC) |

**Rollback.** Set the service back to task definition `:27`: that image runs on this schema (R3). Or restore
`pre-v180-20261224`, losing later writes.

## 26. Deploy log, 24/12/2026: `4f744fc` (1.9.0)

Agent-run (Claude Code) on the owner's word of 24/12/2026 ("Merge #162 and start the 1.9.0 server deploy", then,
after the rehearsal, "Testers have been told, put 1.9.0 live"). It deploys `main` at
`4f744fc9d003f3adb00e67ab6372a3c801cd304c`. #160 (one line of this file) was merged during the deploy and is not in it.

**What it contains:** the handset web app and the version only: #158 and #159 (the Overview page and its
follow-up fixes), #161 (the map compass) and #162 (version 1.9.0). Nothing under `server/`, `deploy/`,
`migrations/` or `console/` changed since `f3f3b4a`. Handsets get the changes with the tag.

**Migrations:** none.

**How it was run:** as in §25. The agent's container sets placeholder `AWS_ACCESS_KEY_ID` and
`AWS_SECRET_ACCESS_KEY` variables that take precedence over the owner's `aws login`; unset them first.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `4f744fc` (test, backend, infrastructure, apk). #162's head `1dac3d2`: CI green, Codex completed with no findings | Green |
| P2 | Notice to the testers that sync may pause | Told: confirmed by the owner before P5 |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:28` (image `d897f92d…`, rollout `COMPLETED`, 1.8.0); manual snapshot `pre-v190-20261224` | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `cdk deploy --method=prepare-change-set` (`pw-4f744fc-v190`) to publish the image | `PlateWatchDns`: no differences. `PlateWatchApp`: image `d897f92d…` → `7e3ebd3868822a2b089d8e027dbbba52caaa629cd0d4ca213bcea2dc479bdca7`, nothing else; 3 changes omitted as mangled non-ASCII text. Change set (task definition replaced, service modified) deleted unexecuted |
| R1 | Restored `pre-v190-20261224` to `platewatch-rehearsal-v190` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `7e3ebd38…`, live configuration with `PGHOST` pointed at the copy | No migrations; `listening`; no error lines |
| R3 | One-off task, previous image `d897f92d…`, against the same copy | `listening`; no error lines |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the synthesised template holds `7e3ebd38…` | Stack `UPDATE_COMPLETE` (13:40 UTC) |
| P6 | Rollout | Task definition `:29`, rollout `COMPLETED`, 1 of 1 running on `7e3ebd38…`, no failed tasks. Task log: `listening on :8787`, no error lines |
| P7 | Live checks | `GET /api/health` ok, 1.9.0, features unchanged, `watchdog.stale: false`; `/`, `/console/`, `/console/live`, `/console/live/history`, `/console/lists`, `/console/sightings`, `/notices/` 200; the live console script carries the saved Maps key |
| Gates | `npm run release:gates` against the live server | May go (3 of 4 satisfied); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5), plus the new Overview, scanning a street and side with real GPS, and the compass over Google Maps | Open: the release was tagged before these checks were reported |
| P10 | Tag `v1.9.0` on `4f744fc` | Done 24/12/2026: the owner published the GitHub release "PlateWatch 1.9.0", which created the tag. Tag build (run 51606277023) green (test, backend, infrastructure, apk): APK signed with the release key and published for in-app updates (`latest.json` 1.9.0, version code 798, published 14:43 UTC); the live server offers it |

**Rollback.** Set the service back to task definition `:28`: that image runs on this schema (R3). Or restore
`pre-v190-20261224`, losing later writes.

## 27. Deploy log, 25/12/2026: `42387ce` (1.9.1)

Agent-run (Claude Code) on the owner's word of 25/12/2026 (approval to merge #165 and deploy 1.9.1, then, after
the rehearsal, "Memo sent / Approval to proceed"). It deploys `main` at
`42387cec0448094cd42212d2834b5d3dd9023521`.

**What it contains:** the handset web app and the version only: #164 (SOS always whole on the scan screen, the
scan screen's second line, even filter buttons, patrol zone names shown once) and #165 (version 1.9.1). Nothing
under `server/`, `deploy/`, `migrations/` or `console/` changed since `4f744fc`. Handsets get the changes with
the tag.

**Migrations:** none.

**How it was run:** as in §26.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `42387ce` (test, backend, infrastructure, apk). #165's head `84c18dd`: CI green, Codex completed with no findings | Green |
| P2 | Notice to the testers that sync may pause | Told: confirmed by the owner before P5 |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:29` (image `7e3ebd38…`, rollout `COMPLETED`, 1.9.0); manual snapshot `pre-v191-20261225` | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `cdk deploy --method=prepare-change-set` (`pw-42387ce-v191`) to publish the image | `PlateWatchDns`: no differences. `PlateWatchApp`: image `7e3ebd38…` → `92bed58e74090b03e50b6f23d76062d4996cc5018e7f745ca01ef01a9513eb3c`, nothing else; 3 changes omitted as mangled non-ASCII text. Change set (task definition replaced, service modified) deleted unexecuted |
| R1 | Restored `pre-v191-20261225` to `platewatch-rehearsal-v191` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `92bed58e…`, live configuration with `PGHOST` pointed at the copy | No migrations; `listening`; no error lines |
| R3 | One-off task, previous image `7e3ebd38…`, against the same copy | `listening`; no error lines |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the synthesised template holds `92bed58e…` | Stack `UPDATE_COMPLETE` (05:02 UTC) |
| P6 | Rollout | Task definition `:30`, rollout `COMPLETED`, 1 of 1 running on `92bed58e…`, no failed tasks. Task log: `listening on :8787`, no error lines |
| P7 | Live checks | `GET /api/health` ok, 1.9.1, features unchanged, `watchdog.stale: false`; `/`, `/console/`, `/console/live`, `/console/live/history`, `/console/lists`, `/console/sightings`, `/notices/` 200; the live console script carries the saved Maps key |
| Gates | `npm run release:gates` against the live server | May go (3 of 4 satisfied); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5), plus SOS and the second line on the scan screen, the bay number at a known bay, and, still open from §26, scanning a street and side with real GPS and the compass over Google Maps | Open: the release was tagged before these checks were reported |
| P10 | Tag `v1.9.1` on `42387ce` | Done 25/12/2026: the owner published the GitHub release "PlateWatch 1.9.1", which created the tag. Tag build (run 51730689432) green (test, backend, infrastructure, apk): APK signed with the release key and published for in-app updates (`latest.json` 1.9.1, version code 808, published 05:24 UTC); the live server offers it |

**Rollback.** Set the service back to task definition `:29`: that image runs on this schema (R3). Or restore
`pre-v191-20261225`, losing later writes.

## 28. Deploy log, 26/12/2026: `27864a8` (1.9.2)

Agent-run (Claude Code) on the owner's word (25/12/2026: approval to merge #169 and a sign-in for the deploy; then,
after the rehearsal, asked whether the testers had been told and whether to go live: "yes proceed"). It deploys
`main` at `27864a898335a3bb023304b4fdc9f07f9386fb37`. #170 (logo photo export, handset code only) was merged before P5
and **is not in it**.

**What it contains:** the handset web app, the version and release tooling: #167 (scan bar, Change button and map
controls), #168 (payment numbers on ticket-only signs, dismissed captures) and #169 (version 1.9.2, and the version
label left out of the native fingerprint). Nothing under `server/`, `deploy/`, `migrations/` or `console/` changed
since `42387ce`; the server also uses the shared `src/lib` code that #168 changed, so console list edits now keep the
payment numbers of ticket-only signs. Handsets get the changes with the tag.

**Migrations:** none.

**How it was run:** as in §27.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `27864a8` (test, backend, infrastructure, apk). #169's head `ef384c6`: CI green, Codex completed with no findings | Green |
| P2 | Notice to the testers that sync may pause | Confirmed by the owner before P5 |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:30` (image `92bed58e…`, rollout `COMPLETED`, 1.9.1); manual snapshot `pre-v192-20261225` (25/12/2026, 22:27 UTC, about 3 hours before P5) | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `cdk deploy --method=prepare-change-set` (`pw-27864a8-v192`) to publish the image | `PlateWatchDns`: no differences. `PlateWatchApp`: image `92bed58e…` → `579f266061b901fe0312fa17e249d79c66daad369ec9dc88a0e3c36cbb05d8e9`, nothing else; 3 changes omitted as mangled non-ASCII text. Change set (task definition replaced, service modified) deleted unexecuted |
| R1 | Restored `pre-v192-20261225` to `platewatch-rehearsal-v192` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `579f2660…`, live configuration with `PGHOST` pointed at the copy | No migrations; `listening`; no error lines |
| R3 | One-off task, previous image `92bed58e…`, against the same copy | `listening`; no error lines |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the live task definition was still `:30` and the synthesised template holds `579f2660…` | Stack `UPDATE_COMPLETE` (01:38 UTC) |
| P6 | Rollout | Task definition `:31`, rollout `COMPLETED`, 1 of 1 running on `579f2660…`, no failed tasks. Task log: `listening on :8787`, no error lines |
| P7 | Live checks | `GET /api/health` ok, 1.9.2, features unchanged, `watchdog.stale: false`; `/`, `/console/`, `/console/live`, `/console/live/history`, `/console/lists`, `/console/sightings`, `/notices/` 200; the live console script carries the saved Maps key |
| Gates | `npm run release:gates` against the live server | May go (3 of 4 satisfied); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5), plus the scan bar, Change button and map controls, a ticket-only sign's payment number (its list imported again), that a 1.9.1 handset gets 1.9.2 as a live update, and, still open from §26 and §27, a street and side with real GPS, the bay number at a known bay and the compass over Google Maps | Open: the release was tagged before these checks were reported. Passed since: the live update (one handset's diagnostics, 02:19 UTC 26/12/2026: 1.9.1 downloaded web build 827, applied it from the button and started it) |
| P10 | Tag `v1.9.2`. **Not on `27864a8`:** from 26/12/2026 its tests fail (a server test with notices dated 21/11/2026 meets the 35-day limit), so the tag build would publish nothing. `46a2271` is `27864a8` plus that test's fix and nothing else, so its app and server code are the deployed ones | Done 26/12/2026: #171 put `46a2271` in `main` and the owner published the GitHub release "PlateWatch 1.9.2", which created the tag on it. Tag build (run 51880514772) green (test, backend, infrastructure, apk). Published for in-app updates 02:02 UTC as a **live update**: web build 827, native fingerprint `b46f98d7…` as in the 1.9.1 APK, which stays the APK offered (version code 808). The live server offers it and the bundle matches its SHA-256 |

**Rollback.** Set the service back to task definition `:30`: that image runs on this schema (R3). Or restore
`pre-v192-20261225`, losing later writes.

## 29. Deploy log, 26/12/2026: `3237126` (1.10.0)

Agent-run (Claude Code) on the owner's word (26/12/2026: "Approved to deploy once ready" and a sign-in for the deploy;
then, asked whether the testers had been told and whether to go live once the rehearsal passed: "Yes all ready to go").
It deploys `main` at `3237126b8e7b4102715f77eefa17250e1ee93c38`.

**What it contains:** signed handset requests and a Code 1 only to the handset's own council (#179), the council in use
narrowing lists, scan and map (#175), shorter Settings text (#174), bay, road and payment list fixes (#177), the logo
reader phone test, off by default (#178), and version 1.10.0 (#180). Nothing under `deploy/` or `migrations/` changed.

**The changeover cuts off older handsets.** From P5 the server refuses unsigned requests, so a 1.9.2 handset cannot use
it, **Code 1 included**, until it runs 1.10.0. The testers were told to use radios. The logo reader is native code, so
1.10.0 is a **new APK** and not a live update. The update check needs no signature or sign-in. A handset awaiting
approval sees only the alerts it raised: approve the genuine ones in the console.

**Migrations:** none.

**How it was run:** as in §27.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `3237126` (test, backend, infrastructure, apk). #180's head `c6b9b90`: CI green, Codex completed with no findings | Green |
| P2 | Notice to the testers: 1.9.2 stops working with the server until 1.10.0 is installed | Confirmed by the owner before P5 |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:31` (image `579f2660…`, rollout `COMPLETED`, 1.9.2); manual snapshot `pre-v1100-20261226` (07:15 UTC) | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `cdk deploy --method=prepare-change-set` (`pw-3237126-v1100`) to publish the image, and a field-by-field template comparison | `PlateWatchDns`: no differences. `PlateWatchApp`: image `579f2660…` → `885f02853718dc3f15a3066f25739a9747d2c62ada319ba54572f07d0f14be3b`; the 3 omitted changes are non-ASCII characters in descriptions. Change set deleted unexecuted |
| R1 | Restored `pre-v1100-20261226` to `platewatch-rehearsal-v1100` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `885f0285…`, live configuration with `PGHOST` pointed at the copy | No migrations; `listening`; no error lines |
| R3 | One-off task, previous image `579f2660…`, against the same copy | `listening`; no error lines |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the live task definition was still `:31` and the synthesised template holds `885f0285…` | Stack `UPDATE_COMPLETE` (07:34 UTC) |
| P6 | Rollout | Task definition `:32`, rollout `COMPLETED`, 1 of 1 running on `885f0285…`, no failed tasks. Task log: `listening on :8787`, no error lines |
| P7 | Live checks | `GET /api/health` ok, 1.10.0, features unchanged, `watchdog.stale: false`; `/`, `/console/`, `/console/live`, `/console/live/history`, `/console/lists`, `/console/sightings`, `/notices/`, `/api/app/release` 200 |
| Gates | `npm run release:gates` against the live server | May go (3 of 4 satisfied); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5), plus: 1.9.2 installs the 1.10.0 APK, a Code 1 between two approved handsets, **Council in use**, the logo reader's speed, heat and battery, and the checks still open in §28 | Open. Signed requests and Code 1 have not been tried from a handset against the live server. Passed: one handset was offered the 1.10.0 APK, installed it and started it (diagnostics, 08:58 UTC 26/12/2026). It came from the unreleased `main` build 850, not from the released 1.9.2 |
| P10 | Tag `v1.10.0` on `3237126`, by the owner's GitHub release "PlateWatch 1.10.0" | Done 26/12/2026. Tag build (run 51919434331) green. Published for in-app updates 08:13 UTC as an APK: version code 858, signed with the same key as 1.9.1 (`bf5ef83e…`). The APK and web bundle downloaded from the live server match their SHA-256 |

**Rollback.** Set the service back to task definition `:31`: that image runs on this schema (R3). It also accepts
unsigned requests again, so it brings 1.9.2 handsets back. Or restore `pre-v1100-20261226`, losing later writes.

## 30. Deploy log, 26/12/2026: `5356911` (1.11.0)

Agent-run (Claude Code) on the owner's word (26/12/2026: "yes, mark #189 ready, merge once clear, then deploy 1.11.0",
"yes, the testers have been told", then "go live once the rehearsal and apk both pass"). It deploys `main` at
`5356911636f14dc09ce47b357bb21574758dffed`.

**What it contains:** everything merged since 1.10.0: the Code 1 bar, diagnostics, console siren and patrol camera start
(#182), a stray leading L, I, 1, E or T dropped before a VIC plate (#183), shared hot lists across councils (#184),
confident plate reads accepted on a fix of up to 10 m and 2 s (#186), the O and Q readings offered at review (#187), the
silent Q tail check (#188) and version 1.11.0 (#189). #181 and #185 changed documents and tests. The server change is
#184. Nothing under `deploy/` or `migrations/` changed. The camera work is native code, so 1.11.0 is a **new APK**.

**Migrations:** none.

**How it was run:** as in §29.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `5356911` (test, backend, infrastructure, apk). #189's head `9459bd6`: CI green, Codex completed with no findings | Green |
| P2 | Notice to the testers that sync may pause | Confirmed by the owner before P5 |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:32` (image `885f0285…`, rollout `COMPLETED`, 1.10.0); manual snapshot `pre-v1110-20261226` (20:14 UTC) | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `cdk deploy --method=prepare-change-set` (`pw-5356911-v1110`) to publish the image, and a field-by-field template comparison | `PlateWatchDns`: no differences. `PlateWatchApp`: image `885f0285…` → `752d5f9478fbb8fe858d884605bb7e46fd5270ee398fa99fda5b6b0b3f81de29` and CDK's own analytics metadata, nothing else; 3 changes omitted as mangled non-ASCII text. Change set deleted unexecuted |
| R1 | Restored `pre-v1110-20261226` to `platewatch-rehearsal-v1110` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `752d5f94…`, live configuration with `PGHOST` pointed at the copy | No migrations; `listening`; no error lines |
| R3 | One-off task, previous image `885f0285…`, against the same copy | `listening`; no error lines |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the live task definition was still `:32` and the synthesised template holds `752d5f94…` | Stack `UPDATE_COMPLETE` (20:31 UTC) |
| P6 | Rollout | Task definition `:33`, rollout `COMPLETED`, 1 of 1 running on `752d5f94…`, no failed tasks. Task log: `listening on :8787`, no error lines |
| P7 | Live checks | `GET /api/health` ok, 1.11.0, features unchanged, `watchdog.stale: false`; `/`, `/console/`, `/console/live`, `/console/live/history`, `/console/lists`, `/console/sightings`, `/notices/`, `/api/app/release` 200 |
| Gates | `npm run release:gates` against the live server | May go (3 of 4 satisfied); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5), plus: 1.10.0 installs the 1.11.0 APK, a shared hot list warns another council's officer, the Code 1 bar and console siren, patrol camera start, automatic reads at up to 10 m, both O and Q readings at review, `tails` in a diagnostics export, and the checks still open in §29 | Open |
| P10 | Tag `v1.11.0` on `5356911`, by the owner's GitHub release "PlateWatch 1.11.0" | Done 26/12/2026. Tag build (run 52006639548) green. Published for in-app updates 20:55 UTC as an APK: version code 888, signed with the same key as 1.10.0 (`bf5ef83e…`). The APK and web bundle downloaded from the live server match their SHA-256 |

**Rollback.** Set the service back to task definition `:32`: that image runs on this schema (R3). Or restore
`pre-v1110-20261226`, losing later writes.

## 31. Deploy log, 27/12/2026: `2c1ae43` (1.12.0)

Agent-run (Claude Code) on the owner's word (27/12/2026: "yes, mark #192 ready, merge once clear, then deploy 1.12.0", then
"yes, the testers have been told"). It deploys `main` at `2c1ae43baf22f8cbbe48bbc46bb1e7d53a791850`.

**What it contains:** everything merged since 1.11.0: signs without a time limit, the red-sign pop-up, No Parking 621, the
visitor permit option and "Permit valid here" (#191), and version 1.12.0 (#192). #190 changed documents only. Nothing under
`deploy/` changed. #191 changes `PatrolCamera.java`, so 1.12.0 is a **new APK**.

**Migrations:** `034_offence_621` allows offence code 621 on `infringements`. It only widens a check, so the previous image
still runs on the new schema (R3).

**How it was run:** as in §30.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `2c1ae43` (test, backend, infrastructure, apk). #192's head `d41f9e9`: CI green, Codex completed with no findings | Green |
| P2 | Notice to the testers that sync may pause | Confirmed by the owner before P5 |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:33` (image `752d5f94…`, rollout `COMPLETED`, 1.11.0); manual snapshot `pre-v1120-20261227` (05:37 UTC) | Available |
| P4 | `cdk diff PlateWatchApp PlateWatchDns`, then `cdk deploy --method=prepare-change-set` (`pw-2c1ae43-v1120`) to publish the image, and a field-by-field template comparison | `PlateWatchDns`: no differences. `PlateWatchApp`: image `752d5f94…` → `8fb6b5f8918b1689d35fc5a21449be91af712343a2c704c511eb4201bdffc9a6`, nothing else; `cdk diff` omitted 3 changes as mangled non-ASCII text. Change set deleted unexecuted |
| R1 | Restored `pre-v1120-20261227` to `platewatch-rehearsal-v1120` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `8fb6b5f8…`, live configuration with `PGHOST` pointed at the copy | `migrations applied: 034_offence_621`; `listening`; no error lines |
| R3 | One-off task, previous image `752d5f94…`, against the same copy | `listening`; no error lines |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the live task definition was still `:33` and the synthesised template holds `8fb6b5f8…` | Stack `UPDATE_COMPLETE` (05:57 UTC) |
| P6 | Rollout | Task definition `:34`, rollout `COMPLETED`, 1 of 1 running on `8fb6b5f8…`, no failed tasks. Task log: `migrations applied: 034_offence_621`, `listening on :8787`, no error lines |
| P7 | Live checks | `GET /api/health` ok, 1.12.0, `handoff-1.3` added to the features, `watchdog.stale: false`; `/`, `/console/`, `/console/live`, `/console/live/history`, `/console/lists`, `/console/sightings`, `/notices/`, `/api/app/release` 200 |
| Gates | `npm run release:gates` against the live server | May go (3 of 4 satisfied); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5), plus: 1.11.0 installs the 1.12.0 APK, the red-sign pop-up at a Clearway and a No Stopping sign, the No Parking timer (621 prepared after 2 minutes, issued from 5), a visitor permit at an unconfirmed result, "Permit valid here", a border permit on a border kerb, and the checks still open in §30 | Open |
| P10 | Tag `v1.12.0` on `2c1ae43`, by the owner's GitHub release "PlateWatch 1.12.0" | Done 27/12/2026. Tag build (run 52067434733) green. Published for in-app updates 06:20 UTC as an APK: version code 901, signed with the same key as 1.11.0 (`bf5ef83e…`). The APK and web bundle downloaded from the live server match their SHA-256 |

**Still blocked:** EnforcementMAPS must accept hand-off contract 1.3 before a 621 can be issued through it.

**Rollback.** Set the service back to task definition `:33`: that image runs on this schema (R3). Or restore
`pre-v1120-20261227`, losing later writes.

## 32. Deploy log, 27/12/2026: `b75da98` (1.12.1)

Agent-run (Claude Code) on the owner's word (27/12/2026: "yes, mark #195 ready, merge once clear, then deploy 1.12.1", then
"yes, the testers have been told"). It deploys `main` at `b75da98c41e968b41b4c1baced7c46c79a2c9020`.

**What it contains:** ZOOM-ZOOM and a misread VICTORIA are no longer captured as plates (#194), and version 1.12.1 (#195).
#193 changed documents only. Nothing under `server/` or `deploy/` changed. #194 changes `PlateRules.java`, so 1.12.1 is a
**new APK**.

**Migrations:** none.

**How it was run:** as in §31.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `b75da98` (test, backend, infrastructure, apk). #195's head `b0fb98e`: CI green, Codex completed with no findings | Green |
| P2 | Notice to the testers that sync may pause | Confirmed by the owner before P5 |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:34` (image `8fb6b5f8…`, rollout `COMPLETED`, 1.12.0); manual snapshot `pre-v1121-20261227` | Available |
| P4 | `cdk deploy --method=prepare-change-set` (`pw-b75da98-v1121`) to publish the image, a field-by-field template comparison, and `cdk diff PlateWatchApp PlateWatchDns` | `PlateWatchApp`: image `8fb6b5f8…` → `dce6d7de295e53a87875ea8775bbb05fb4a2e45be416b1564bb9fed5bfd2fda8`, nothing else; `cdk diff` counted 1 stack with differences and omitted 3 changes as mangled non-ASCII text. Change set deleted unexecuted |
| R1 | Restored `pre-v1121-20261227` to `platewatch-rehearsal-v1121` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `dce6d7de…`, live configuration with `PGHOST` pointed at the copy | `listening`; no migrations to apply, no error lines |
| R3 | One-off task, previous image `8fb6b5f8…`, against the same copy | `listening`; no error lines |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the live task definition was still `:34` and the synthesised template holds `dce6d7de…` | Stack `UPDATE_COMPLETE` |
| P6 | Rollout | Task definition `:35`, rollout `COMPLETED`, 1 of 1 running on `dce6d7de…`, no failed tasks. Task log: `listening on :8787`, no error lines |
| P7 | Live checks (09:26 UTC) | `GET /api/health` ok, 1.12.1, `watchdog.stale: false`; `/`, `/console/`, `/console/live`, `/console/live/history`, `/console/lists`, `/console/sightings`, `/notices/`, `/api/app/release` 200 |
| Gates | `npm run release:gates` against the live server | May go (3 of 4 satisfied); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5), plus: 1.12.0 installs the 1.12.1 APK, ZOOM-ZOOM and VICTORIA are not captured on patrol while the plate beside them is, and the checks still open in §31 | Open |
| P10 | Tag `v1.12.1` on `b75da98`, by the owner's GitHub release "PlateWatch 1.12.1" | Done 27/12/2026. Tag build (run 52099277012) green. Published for in-app updates 11:13 UTC as an APK: version code 911, signed with the same key as 1.12.0 (`bf5ef83e…`). The APK and web bundle downloaded from the live server match their SHA-256 |

**Rollback.** Set the service back to task definition `:34`: that image runs on this schema (R3). Or restore
`pre-v1121-20261227`, losing later writes.

## 33. Deploy log, 27/12/2026: `bc5cae0` (1.13.0)

Agent-run (Claude Code) on the owner's word ("yes, mark #198 ready, merge once clear, then deploy 1.13.0", then
"yes, the testers have been told, go live with 1.13.0"). It deploys `main` at
`bc5cae0f778e78500f0fc52b589ec955e3ce7d5e`.

**What it contains:** signs that cover part of a kerb, with A and B ends, from GeoCapture and Avenza files (#197), and
version 1.13.0 (#198). Nothing under `deploy/` and no native code changed, so 1.13.0 reaches handsets on 1.12.1 as a
**web update**, with no new APK to install.

**Migrations:** none.

**How it was run:** as in §32.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `bc5cae0` (test, backend, infrastructure, apk). #198's head `e87b1b1`: CI green, Codex completed with no findings | Green |
| P2 | Notice to the testers that sync may pause | Confirmed by the owner before P5 |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:35` (image `dce6d7de…`, rollout `COMPLETED`, 1.12.1); manual snapshot `pre-v1130-20261227` | Available |
| P4 | `cdk deploy --method=prepare-change-set` (`pw-bc5cae0-v1130`) to publish the image, a field-by-field template comparison, and `cdk diff PlateWatchApp PlateWatchDns` | `PlateWatchApp`: image `dce6d7de…` → `b2a886a7b2ece3b370ea5391e87e3e1b1f280084e0301cafb26eb5783b6d223f`, nothing else; `cdk diff` counted 1 stack with differences and omitted 3 changes as mangled non-ASCII text. Change set deleted unexecuted |
| R1 | Restored `pre-v1130-20261227` to `platewatch-rehearsal-v1130` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `b2a886a7…`, live configuration with `PGHOST` pointed at the copy | `listening`; no migrations to apply, no error lines |
| R3 | One-off task, previous image `dce6d7de…`, against the same copy | `listening`; no error lines |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the live task definition was still `:35` and the synthesised template holds `b2a886a7…` | Stack `UPDATE_COMPLETE` |
| P6 | Rollout | Task definition `:36`, rollout `COMPLETED` (20:53 UTC), 1 of 1 running on `b2a886a7…`, no failed tasks. Task log: `listening on :8787`, no error lines |
| P7 | Live checks (20:53 UTC) | `GET /api/health` ok, 1.13.0, `watchdog.stale: false`; `/`, `/console/`, `/console/live`, `/console/live/history`, `/console/lists`, `/console/sightings`, `/notices/`, `/api/app/release` 200 |
| Gates | `npm run release:gates` against the live server | May go (3 of 4 satisfied); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5), plus: 1.12.1 takes the 1.13.0 web update and shows 1.13.0, a sign that covers part of a kerb applies only between its A and B ends, and the checks still open in §32 | Open |
| P10 | Tag `v1.13.0` on `bc5cae0`, by the owner's GitHub release "PlateWatch 1.13.0" | Done 27/12/2026. Tag build (run 52172160333) green. Published for in-app updates 21:18 UTC as a web bundle, build 930 (`9f58c716…`), with the same native fingerprint as before (`ced359c3…`), so the listed APK stays 1.12.1 (version code 911, signer `bf5ef83e…`). The APK and web bundle downloaded from the live server match their SHA-256 |

**Rollback.** Set the service back to task definition `:35`: that image runs on this schema (R3). Or restore
`pre-v1130-20261227`, losing later writes.

## 34. Deploy log, 29/12/2026: `35c9068` (1.14.0)

Agent-run (Claude Code) on the owner's word (29/12/2026: "Yes apply all updates required now", in answer to adding three
fixes to #204, merging it and deploying 1.14.0 once CI and Codex were clear). It deploys `main` at
`35c9068d05f500df7e3ad6e6f4353e76cd048191`.

**What it contains:** the make of every car on the patrol camera (#201, #202); imports that report impossible dates,
overlong plates and misspelt column names, and the data documents (#203); logos read on a hot phone, MODEL 3 as a badge and
no make from a frame naming several (#204, with version 1.14.0); #199 and #200. Nothing under `deploy/` changed. The
native code changed, so 1.14.0 is a **new APK**.

**Migrations:** none.

**How it was run:** as in §33.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `35c9068` (test, backend, infrastructure, apk). #204's head `9d7cf60`: CI green, Codex completed with no findings | Green |
| P2 | The owner was told that sync may pause and to stay off patrol, then signed in for the deploy | Told before P5; no separate confirmation asked |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:36` (image `b2a886a7…`, rollout `COMPLETED`, 1.13.0); manual snapshot `pre-v1140-20261229` | Available |
| P4 | `cdk deploy --method=prepare-change-set` (`pw-35c9068-v1140`) to publish the image, a field-by-field template comparison, and `cdk diff PlateWatchApp PlateWatchDns` | `PlateWatchApp`: image `b2a886a7…` → `cd394a469e622bad538c8b72e9e19aa123efde3b6054f6ac5dff4b0ffaef59d9` and CDK's own analytics metadata, nothing else; `cdk diff` counted 1 stack with differences and omitted 3 changes as mangled non-ASCII text. Change set deleted unexecuted |
| R1 | Restored `pre-v1140-20261229` to `platewatch-rehearsal-v1140` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `cd394a46…`, live configuration with `PGHOST` pointed at the copy | `listening`; no migrations to apply, no error lines |
| R3 | One-off task, previous image `b2a886a7…`, against the same copy | `listening`; no error lines |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the live task definition was still `:36` and the synthesised template holds `cd394a46…` | Stack `UPDATE_COMPLETE` |
| P6 | Rollout | Task definition `:37`, rollout `COMPLETED`, 1 of 1 running on `cd394a46…`, no failed tasks. Task log: `listening on :8787`, no error lines |
| P7 | Live checks (00:18 UTC) | `GET /api/health` ok, 1.14.0, `watchdog.stale: false`; `/`, `/console/`, `/console/live`, `/console/live/history`, `/console/lists`, `/console/sightings`, `/notices/`, `/api/app/release` 200 |
| Gates | `npm run release:gates` against the live server | May go (3 of 4 satisfied); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5), plus: the 1.14.0 APK installs over the version on the handset, logos are read on a warm phone, MODEL 3 starts no timer, and the checks still open in §33 | Open |
| P10 | Tag `v1.14.0` on `35c9068`, by the owner's GitHub release "PlateWatch 1.14.0" | Done 29/12/2026. Tag build (run 52417635415) green. Published for in-app updates 00:40 UTC as an APK: version code 961, signed with the same key as before (`bf5ef83e…`). The APK and web bundle downloaded from the live server match their SHA-256 |

**Rollback.** Set the service back to task definition `:36`: that image runs on this schema (R3). Or restore
`pre-v1140-20261229`, losing later writes.

## 35. Deploy log, 01/01/2027: `7aeca77` (1.15.0)

Agent-run (Claude Code) on the owner's word (01/01/2027: "Approved to proceed", in answer to merging #207 and deploying
1.15.0 to the live server). It deploys `main` at `7aeca778f63355bf33b4092223a5d3b362b9113a`.

**What it contains (#207):** an overstay, a 621 or a 728 issued from its record; list search, filters, one-step Back and
swipes; tags that prompt a check in permit zones, with visitor permit tags; notifications that open what they are about; the
console's Tagged vehicles page; reported signs read from the photo in the manager's browser. Nothing under `deploy/` changed.
The native code changed (Capacitor's App plugin), so 1.15.0 is a **new APK**.

**Migrations:** none.

**How it was run:** as in §33.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `7aeca77` (test, backend, infrastructure, apk). #207's head `53c029f`: CI green, Codex completed with no findings, no open threads | Green |
| P2 | The owner was told that sync may pause and to stay off patrol, then signed in for the deploy | Told before P5; no separate confirmation asked |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:37` (image `cd394a46…`, rollout `COMPLETED`, 1.14.0); manual snapshot `pre-v1150-20270101` | Available |
| P4 | `cdk deploy --method=prepare-change-set` (`pw-7aeca77-v1150`) to publish the image, a field-by-field template comparison, and `cdk diff PlateWatchApp PlateWatchDns` | `PlateWatchApp`: image `cd394a46…` → `ed86586670ba0fc808ca4b2bc8cba68ac250e4274771143cb70c6c980b6133c1`, nothing else; `cdk diff` counted 1 stack with differences and omitted 3 changes as mangled non-ASCII text. Change set deleted unexecuted |
| R1 | Restored `pre-v1150-20270101` to `platewatch-rehearsal-v1150` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `ed865866…`, live configuration with `PGHOST` pointed at the copy | `listening`; no migrations to apply, no error lines |
| R3 | One-off task, previous image `cd394a46…`, against the same copy, at the same time as R2 (there is no migration for it to follow) | `listening`; no error lines |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the live task definition was still `:37` and the synthesised template holds `ed865866…` | Stack updated |
| P6 | Rollout | Task definition `:38`, rollout `COMPLETED`, 1 of 1 running on `ed865866…`, no failed tasks. Task log: `listening on :8787`, no error lines |
| P7 | Live checks (11:27 UTC) | `GET /api/health` ok, 1.15.0, new feature `visitor-tags`, `watchdog.stale: false`; `/`, `/console/`, `/console/live`, `/console/live/history`, `/console/lists`, `/console/sightings`, `/console/reports`, `/console/tags`, `/notices/`, `/api/app/release` 200; list summaries carry road segment IDs |
| Gates | `npm run release:gates` against the live server | May go (3 of 4 satisfied); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5), plus: the 1.15.0 APK installs over the version on the handset; an overstay is issued from its record; Back, swipes and the list search; a notification opens its list or record; a visitor permit tag prompts at the next 728; a reported sign is read and published from the console; and the checks still open in §34 | Open |
| P10 | Tag `v1.15.0` on `7aeca77`, by the owner's GitHub release "PlateWatch 1.15.0" | Done 01/01/2027. Tag build (run 53134610329) green. Published for in-app updates 12:01 UTC as an APK: version code 996, signed with the same key as before (`bf5ef83e…`). The APK and web bundle downloaded from the live server match their SHA-256 |

**Rollback.** Set the service back to task definition `:37`: that image runs on this schema (R3). Or restore
`pre-v1150-20270101`, losing later writes.

## 36. Deploy log, 02/01/2027: `4be95a2` (1.16.0)

Agent-run (Claude Code) on the owner's word (01/01/2027: "take over the final stages to deployment", then the AWS sign-in on
02/01/2027). It deploys `main` at `4be95a2ee9231fdef279579c81c13b95d6703487`.

**What it contains (#208–#211):** the Duress Alarm link, off until a branch has a key (`docs/BACKEND.md` §1b); the phone's own
unlock before an officer cancels a Code 1; white status bar icons. Nothing under `deploy/` changed. The native code did not
change, so phones on 1.15.0 get 1.16.0 as a **live update**, not a new APK.

**Migrations:** `035_duress_link` (additive: `duress_link`, `duress_ended`, and a trigger on alerts).

**How it was run:** as in §35, except that R3 follows R2, as there is a migration.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `4be95a2` (test, backend, infrastructure, apk). #211's head `0d2111f`: CI green, Codex completed with no findings, no open threads | Green |
| P2 | The owner was told to finish the patrol first and to stay off patrol, then signed in | Acknowledged before P5 |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:38` (image `ed865866…`, 1.15.0); manual snapshot `pre-v1160-20270102` | Available |
| P4 | `cdk deploy --method=prepare-change-set` (`pw-4be95a2-v1160`) to publish the image, a field-by-field template comparison, and `cdk diff PlateWatchApp PlateWatchDns` | `PlateWatchApp`: image `ed865866…` → `86416049febff973dc8a81091d0a336955e5a6d0bc14070c747fe3d3558fd3dd`, nothing else; `cdk diff` counted 1 stack with differences and omitted 3 changes as mangled non-ASCII text. Change set deleted unexecuted |
| R1 | Restored `pre-v1160-20270102` to `platewatch-rehearsal-v1160` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `86416049…`, live configuration with `PGHOST` pointed at the copy | Applied `035_duress_link`; `listening`; no error lines |
| R3 | One-off task, previous image `ed865866…`, on the migrated copy, after R2 | `listening`; no error lines |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the live task definition was still `:38` and the synthesised template holds `86416049…` | Stack updated 02:17 UTC |
| P6 | Rollout | Task definition `:39`, rollout `COMPLETED`, 1 of 1 running on `86416049…`, no failed tasks. Task log: applied `035_duress_link`, `listening on :8787`, no error lines |
| P7 | Live checks (02:17 UTC) | `GET /api/health` ok, 1.16.0, `watchdog.stale: false`; `/`, `/console/`, `/console/live`, `/console/live/history`, `/console/lists`, `/console/sightings`, `/console/reports`, `/console/tags`, `/notices/`, `/api/app/release` 200. The link endpoint was not called |
| Gates | `npm run release:gates` against the live server | May go (3 of 4 satisfied); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5), plus: status bar icons are readable; with a screen lock set, cancelling a test Code 1 asks for the fingerprint or PIN, and refusing it leaves the Code 1 open; and the checks still open in §35 | Status bar icons readable (owner's screenshot, 03:31 UTC); the rest open |
| P10 | Tag `v1.16.0` on `4be95a2` by the owner; release build 53237088701 | Passed, 4 of 4 jobs. Web build 1015 published 02:49 UTC for the same native code (`6c0efccb…`), so no new APK. The owner reports the handsets updated by themselves |

**Rollback.** Set the service back to task definition `:38`: that image runs on the migrated schema (R3). Or restore
`pre-v1160-20270102`, losing later writes.

**Found after the deploy:** the `duress-link` command answers "No context for com/parking" on the live data, which has not had
the D26 move, so the link cannot be turned on with 1.16.0. Nothing else is affected. Fixed in #212, for the next server deploy.

## 37. Deploy log, 02/01/2027: `d3d1e70` (1.17.0)

Agent-run (Claude Code) on the owner's word (02/01/2027: "merge #213 once CI is green, then deploy the server"). It deploys
`main` at `d3d1e70666f55d73773f30c5d157e8768e9864a1`.

**What it contains (#212, #213):** fewer cars held for review at the end of a patrol (handset); the `duress-link` command working
before the D26 data move (server). Nothing under `deploy/` changed. The native code changed, so phones need the **new APK**.

**Migrations:** none.

**How it was run:** as in §36, except that R2 and R3 ran side by side, as there is no migration.

| Step | What was done | Result |
|---|---|---|
| P1 | CI on `d3d1e70` (test, backend, infrastructure, apk). #213's head `4c5f85f`: CI green, Codex completed with no findings, no open threads | Green |
| P2 | The owner's patrol had ended (export at 03:31 UTC) before P5 | Quiet |
| P3 | Live task definition `PlateWatchAppServerTaskDefFE9767E5:39` (image `86416049…`, 1.16.0); manual snapshot `pre-v1170-20270102` | Available |
| P4 | `cdk deploy --method=prepare-change-set` (`pw-d3d1e70-v1170`) to publish the image, a field-by-field template comparison, and `cdk diff PlateWatchApp PlateWatchDns` | `PlateWatchApp`: image `86416049…` → `ed5261604f0766f6d7f4b49cb480a5691907743fd8c223b72c960584f47a68f3`, nothing else; `cdk diff` counted 1 stack with differences and omitted 3 changes as mangled non-ASCII text. Change set deleted unexecuted |
| R1 | Restored `pre-v1170-20270102` to `platewatch-rehearsal-v1170` (same subnet group and security group, `db.t4g.micro`, no public access) | Available |
| R2 | One-off task, image `ed526160…`, live configuration with `PGHOST` pointed at the copy | `listening`; no error lines |
| R3 | One-off task, previous image `86416049…`, on the same copy | `listening`; no error lines |
| R4 | Deleted the instance (no final snapshot, automated backups deleted) and both rehearsal task definitions | Deleted |
| P5 | `cdk deploy PlateWatchApp --exclusively`, after checking the live task definition was still `:39` and the synthesised template holds `ed526160…` | Stack updated 03:43 UTC |
| P6 | Rollout | Task definition `:40`, rollout `COMPLETED`, 1 of 1 running on `ed526160…`, no failed tasks. Task log: `listening on :8787`, no error lines |
| P7 | Live checks (03:44 UTC) | `GET /api/health` ok, 1.17.0, `watchdog.stale: false`; the nine pages of §36 and `/api/app/release` 200. The link endpoint was not called and the `duress-link` command was not run on the live data |
| Gates | `npm run release:gates` against the live server | May go (3 of 4 satisfied); live issuance stays blocked by `zq310-field-validation` |
| P8 | Handset smoke checks (§5) on the new APK, plus: a patrol in Multi mode ends with fewer reviews; and the checks still open in §35 and §36 | Open |
| P10 | Tag `v1.17.0` on `d3d1e70`, by the owner's GitHub release "PlateWatch 1.17.0" | Done 02/01/2027. Tag build (run 53264185923) green, 4 of 4 jobs. Published for in-app updates 07:16 UTC as an APK: version code 1023, signed with the same key as before (`bf5ef83e…`). The APK and web bundle downloaded from the live server match their SHA-256 |

**Duress Alarm link.** Turned on for `com/parking` on the owner's word, with the `duress-link` command in a one-off task, at 03:56 UTC. The owner's end-to-end test passed.

**Rollback.** Set the service back to task definition `:39` (R3). The database schema did not change.
