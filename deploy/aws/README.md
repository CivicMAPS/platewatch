---
title: PlateWatch backend on AWS (field testing)
status: Field deployment recorded 14/12/2026 in release-gates.json. Verify live health before release.
region: ap-southeast-2 (Sydney)
domain: platewatch.civicmaps.com.au (delegated subdomain)
stacks: [PlateWatchDns, PlateWatchApp]
---

# PlateWatch backend on AWS

One origin serves everything: `https://platewatch.civicmaps.com.au/` (the PlateWatch PWA),
`/api/…` (handsets) and `/console/` (the CommandMAPS stand-in). See `docs/BACKEND.md`.

| Stack | Creates |
|---|---|
| `PlateWatchDns` | Route 53 public hosted zone `platewatch.civicmaps.com.au` |
| `PlateWatchApp` | VPC (2 AZs, public + isolated subnets, **no NAT gateway**, S3 gateway endpoint); RDS PostgreSQL 16 `db.t4g.micro` (isolated subnets, encrypted, 7-day backups, deletion protection, snapshot on delete); ECS Fargate service (0.5 vCPU, 1 GB, 1 task) behind an HTTPS Application Load Balancer (ACM certificate, HTTP → HTTPS); device and console tokens generated in Secrets Manager; evidence photos in a private S3 bucket (encrypted, versioned, TLS only, kept if the stack is destroyed; the server can put and read, not delete); logs in CloudWatch (30 days) |

The server verifies the database's TLS certificate against the Amazon RDS CA bundle baked into
the image. Database credentials and tokens reach the container only as ECS secrets; S3 access
comes from the task role, with no keys in the environment.

**What lives in PostgreSQL** (shared by every handset, survives a lost or reset phone): scans
and sightings, infringements and their signed statements, hot-list hits and Code 1s, the roster,
device keys, tagged vehicles, and — from WS5 — **every scan list** (allow, timed, hot, permit
zone). The handset still keeps its own copy, so it works offline and catches up on the next sync.

## What you need

- An **AWS account** with IAM credentials for the CLI (`aws sts get-caller-identity` works). An
  AWS *Builder ID* on its own is not an AWS account.
- Node.js 22 and **Docker running** (CDK builds the server image locally and pushes it to ECR).
- Access to the DNS for `civicmaps.com.au` — wherever its name servers point (Cloudflare or
  VentraIP). On 25/11/2026 public DNS answered from VentraIP's `ns1–3.nameserver.net.au`; if the
  domain was moved to Cloudflare, add the records there instead.

## Deploy

```bash
cd deploy/aws
npm ci
npx cdk bootstrap aws://$(aws sts get-caller-identity --query Account --output text)/ap-southeast-2   # once per account/region

# 1. The DNS zone; note the four name servers it prints (NameServers output).
npx cdk deploy PlateWatchDns

# 2. At the DNS host of civicmaps.com.au, add four NS records:
#      name: platewatch   type: NS   value: <each name server>   (Cloudflare: DNS only)
#    Check:  nslookup -type=NS platewatch.civicmaps.com.au   → the four AWS name servers

# 3. The console's Google Maps key (see "The console's map" below).
export PLATEWATCH_GOOGLE_MAPS_KEY=$(aws ssm get-parameter --region ap-southeast-2 \
  --name /platewatch/google-maps-console-key --query Parameter.Value --output text)

# 4. Everything else (10–20 min: the certificate validates itself once step 2 is live).
npx cdk deploy PlateWatchApp
```

The outputs give the URL and the two commands that print the **device token** and the
**console token**.

## The console's map

Live and the sighting drawer draw on Google Maps with a **browser key** built into the console image.
Without it they show positions on a plain plan. `cdk diff`, `synth` and `deploy` stop when
`PLATEWATCH_GOOGLE_MAPS_KEY` is not set; `-c googleMaps=off` deploys without the map.

- Anyone who opens the console can read the key, so restrict it in Google Cloud: **Websites**
  `https://platewatch.civicmaps.com.au` and `https://platewatch.civicmaps.com.au/*` (two entries), and
  **API** Maps JavaScript API only. Reopen the key to check that the restriction was kept.
- Its project needs **billing** on; without it the map is dark with an error box. Test a new key from the
  console's address and from another one before a deploy. A changed key needs a new deploy.
- Make it in the Google Cloud project that owns the console's map ID (`console-app/src/components/MapTile.tsx`).
- It is kept in Parameter Store as `/platewatch/google-maps-console-key`, not in the repository.
- The handset APK has its own key (a CI secret), and the web app at `/` has none.

## First use

1. Open `https://platewatch.civicmaps.com.au/console/` → console token → the roster is empty:
   create the first manager (team supervisor or compliance lead).
2. **Roster**: add dispatch, team supervisors, the compliance lead and every officer (officer
   number, team). The roster does not route alerts: the soft Code 1 goes to people **on duty**, so
   each signs on with **Code 2** (on the handset or in the console, or by radio and dispatch logs it).
   Code 26 (unavailable) still counts as on duty. With nobody on duty it goes to every dispatcher and
   the branch's compliance leads, marked as uncovered.
3. Each handset: open `https://platewatch.civicmaps.com.au/` (install the PWA) or the APK →
   **Settings**: officer number; **Backend**: URL `https://platewatch.civicmaps.com.au`, the
   device token → **Test connection**.
4. Console → **Devices** → **Approve** each handset key (team supervisor or compliance lead).

## List sharing (WS5)

`listMode` sets `PLATEWATCH_LIST_MODE`:

| Value | Behaviour |
|---|---|
| `development` (default) | Every list syncs both ways between all handsets; the latest edit wins. A list deleted on one handset is deleted on the others once their sightings for it are sent. |
| `enforcementmaps` | **System lists** (hot lists, tagged-vehicle and zone lists) are published from the console (**Lists → Publish to all handsets**, managers only) and are read-only on handsets. **Officer lists** are kept per officer number and follow the officer to any handset. |

Switch without touching anything else: `npx cdk deploy PlateWatchApp -c listMode=enforcementmaps`
(the service rolls; handsets pick the mode up on their next sync). Lists already on the server
stay; in `enforcementmaps` an officer sees the system lists and their own.

## Adding a council (City of Port Phillip)

Each council branch is a **context** with its own schema, so CoPP data never mixes with City of
Melbourne data (docs/BACKEND.md §4c). The server opens contexts when it starts.

> **Handsets.** Handsets up to the current release send no account session, so they reach only
> the **legacy context** (the first council, `com` here). Lists published in a CoPP context reach
> handsets once the app signs officers in to their context (WS4 S1b, handset side), or on a
> separate deployment whose first council is `copp` (`-c council=copp`, its own domain).
> Until then, CoPP field testing publishes into the development server as before; the console
> warns that the lists name another council.

The stack prints `RunTaskCommand` (a one-off task of the server's own definition, in its subnets
and security group), `ClusterName` and `ServiceName`. With the new image deployed:

```bash
# 1. Register CoPP (council, parking branch, context schema and migrations). Safe to run twice.
#    Use RunTaskCommand with this override:
--overrides '{"containerOverrides":[{"name":"web","command":["node","dist-server/server.mjs","create-context","--council","copp","--council-name","City of Port Phillip"]}]}'
#    The task log (CloudWatch, stream prefix platewatch) prints the context id and schema.

# 2. Restart so the server opens it.
aws ecs update-service --cluster <ClusterName> --service <ServiceName> --force-new-deployment

# 3. The first CoPP compliance lead (prints a temporary password once, in the task log).
--overrides '{"containerOverrides":[{"name":"web","command":["node","dist-server/server.mjs","create-account","--council","copp","--email","<email>","--name","<name>"]}]}'

# 4. Check: list-contexts (the RunTaskCommand as printed) shows com (legacy) and copp.
```

Then sign in to the console with that account (not the console token: the token reaches the legacy
context only), choose **City of Port Phillip · Parking**, and **Lists → Publish** the CoPP system
lists file. The Lists page names the council a publish reaches. With `listMode=enforcementmaps` a
list naming another council is refused and nothing in the file is published; in `development` it
is published with a warning you confirm.

## Settings

`cdk.json` context (or `-c key=value` on deploy):

| Key | Default | Meaning |
|---|---|---|
| `region` | `ap-southeast-2` | AWS region (`ap-southeast-4` is Melbourne) |
| `zoneName` | `platewatch.civicmaps.com.au` | The delegated subdomain |
| `council` | `com` | Council code the infringement numbers must name |
| `timeZone` | `Australia/Melbourne` | Council day for shifts |
| `hotAckSeconds` | `60` | Seconds to answer the hot-list pop-up before the soft Code 1 (BE-4) |
| `radioEscalateSeconds` | `0` | Auto-escalate to Code 1 with no radio response (0 = manual) |
| `listMode` | `development` | List sharing, above |
| `duressSetupSha256` | empty | SHA-256 of the Duress Alarm server's set-up key. Empty: CivicMAPS Platform cannot make a link, only remove one |
| `sharedHistory` | `off` | `on`: officers see every officer's sightings of a plate (WS3 4.2) |
| `testIssues` | `off` (`on` in `cdk.json`) | `on`: a test server. The signed app issues and prints test notices against it, each marked TEST - NOT A VALID NOTICE (owner 15/12/2026). Set `off` when live issuance is approved |

## Update, inspect, remove

```bash
npx cdk diff PlateWatchApp       # what would change
npx cdk deploy PlateWatchApp     # rebuilds the image from this checkout and rolls the service
npm test                         # infrastructure assertions (no AWS access needed)
```

Logs: CloudWatch → log group containing `PlateWatchApp-Server`. Removal: the database has
deletion protection; turn it off in RDS first, then `npx cdk destroy --all` (a final snapshot is
kept). Rotate a token in Secrets Manager, then force a new deployment of the ECS service.

## Cost (rough guide, check the AWS Pricing Calculator)

Load balancer, one small Fargate task, `db.t4g.micro` with 20 GB, a Route 53 zone, three secrets,
S3 for photos (cents per GB) and logs: in the order of **US$50–70 a month** in Sydney with light field-test traffic. There is
deliberately no NAT gateway (the largest avoidable cost).

## Not covered

- No WAF, IP allow-listing of the console, or custom alarms — add before wider use.
- Console staff identity is chosen from the roster after the console token (development
  stand-in for CivicMAPS sign-in).
- Single task and single-AZ database: fine for field testing, not for production.
- Removing the stack keeps the photo bucket; empty and delete it in S3 if it is no longer needed.
