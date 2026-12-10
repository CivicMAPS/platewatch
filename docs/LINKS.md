# PlateWatch: application and AWS links

As of 10/12/2026. AWS account `597663815195`, region **Asia Pacific (Sydney) `ap-southeast-2`**.
No secret values are recorded here. Open a secret in the console to read its value.

## Application

| What | URL |
|---|---|
| Server (app and API) | https://platewatch.civicmaps.com.au |
| Console (CommandMAPS dashboard: roster, Devices, Tagged vehicles) | https://platewatch.civicmaps.com.au/console/ |
| Health check (version and `features: ["tag-permits"]`) | https://platewatch.civicmaps.com.au/api/health |

Handset settings: **Settings → Backend**. Server URL: `https://platewatch.civicmaps.com.au`. Token: the
device token (see Secrets below). Then tap **Save and verify**.

## Android APK

| Build | URL |
|---|---|
| **Latest main** (merge 4438e38, PR #27) | https://github.com/CivicMAPS/platewatch/actions/runs/48461506721/artifacts/16362550117 |
| Previous main (f42f9ab, PR #25) | https://github.com/CivicMAPS/platewatch/actions/runs/48205822050/artifacts/16239245617 |
| All builds | https://github.com/CivicMAPS/platewatch/actions |

You need to be signed in to GitHub. The download is a zip with the APK inside. A build artifact
expires 90 days after the build; the latest expires 10/03/2027.

## Code

| What | URL |
|---|---|
| Repository | https://github.com/CivicMAPS/platewatch |
| PR #27 (issuance: photos, service, Zebra printing, A4 evidence package; merged) | https://github.com/CivicMAPS/platewatch/pull/27 |
| PR #28 (permits CSV observed_at, backup hint, wording matrix v0.1 draft; open) | https://github.com/CivicMAPS/platewatch/pull/28 |

## AWS console

Sign in: https://console.aws.amazon.com/ (then make sure the region shown at top right is **Sydney**).

### Secrets (tokens)

| Secret | Used for | URL |
|---|---|---|
| `DeviceToken29CDD929-NkppVQzyMapw` | Handset **Settings → Backend** token | https://ap-southeast-2.console.aws.amazon.com/secretsmanager/secret?name=DeviceToken29CDD929-NkppVQzyMapw&region=ap-southeast-2 |
| `ConsoleTokenFDD82994-kEHk6hjit3CP` | Console sign-in (approve devices) | https://ap-southeast-2.console.aws.amazon.com/secretsmanager/secret?name=ConsoleTokenFDD82994-kEHk6hjit3CP&region=ap-southeast-2 |
| `PlateWatchAppDatabaseSecret-7MkyEWMYKJHR` | Database password (used by the server only) | https://ap-southeast-2.console.aws.amazon.com/secretsmanager/secret?name=PlateWatchAppDatabaseSecret-7MkyEWMYKJHR&region=ap-southeast-2 |

On a secret's page: **Retrieve secret value**.

### Running service

| What | Name | URL |
|---|---|---|
| CloudFormation stack | `PlateWatchApp` | https://ap-southeast-2.console.aws.amazon.com/cloudformation/home?region=ap-southeast-2#/stacks?filteringText=PlateWatchApp |
| ECS cluster and server service | `PlateWatchApp-ClusterEB0386A7-QDeysJ1rMwsz` | https://ap-southeast-2.console.aws.amazon.com/ecs/v2/clusters/PlateWatchApp-ClusterEB0386A7-QDeysJ1rMwsz/services?region=ap-southeast-2 |
| Server logs | `PlateWatchApp-ServerTaskDefwebLogGroupAA7F1E8E-3IWvgp5xlGFB` | https://ap-southeast-2.console.aws.amazon.com/cloudwatch/home?region=ap-southeast-2#logsV2:log-groups$3FlogGroupNameFilter$3DPlateWatchApp-Server |
| Database (RDS PostgreSQL) | `platewatchapp-databaseb269d8bb-kykygonsyfp8` | https://ap-southeast-2.console.aws.amazon.com/rds/home?region=ap-southeast-2#database:id=platewatchapp-databaseb269d8bb-kykygonsyfp8 |
| Evidence photos (S3) | `platewatchapp-photosb9552d0d-auoryqreukvm` | https://s3.console.aws.amazon.com/s3/buckets/platewatchapp-photosb9552d0d-auoryqreukvm?region=ap-southeast-2 |
| Load balancer | `PlateW-Serve-Z1W7Lp1oGv7J` | https://ap-southeast-2.console.aws.amazon.com/ec2/home?region=ap-southeast-2#LoadBalancers:search=PlateW-Serve-Z1W7Lp1oGv7J |
| HTTPS certificate (ACM) | `67e82f43-5274-4f6f-afc5-09c0d139d082` | https://ap-southeast-2.console.aws.amazon.com/acm/home?region=ap-southeast-2#/certificates/67e82f43-5274-4f6f-afc5-09c0d139d082 |

The DNS name `platewatch.civicmaps.com.au` points at the load balancer
(`PlateW-Serve-Z1W7Lp1oGv7J-1426416316.ap-southeast-2.elb.amazonaws.com`). It is managed at
civicmaps.com.au's DNS provider, not in AWS.

### Billing and account plan

| What | URL |
|---|---|
| Billing home | https://console.aws.amazon.com/billing/home |
| Bills (this month's charges) | https://console.aws.amazon.com/billing/home#/bills |
| Cost Explorer | https://console.aws.amazon.com/costmanagement/home#/cost-explorer |
| Free Tier and plan | https://console.aws.amazon.com/billing/home#/freetier |

The account is on the **Paid** plan, with a US$59/month spend limit and the "stop new launches" and
"pause idle" controls.

## Approving a new handset (quick steps)

1. Open the console token secret (above) and choose **Retrieve secret value**.
2. Open https://platewatch.civicmaps.com.au/console/ and sign in with it. On an empty roster, the first
   sign-in creates the first manager.
3. Go to **Devices**, find the handset's device key and choose **Approve**.
4. On the handset, go to **Settings → Backend** and tap **Sync now**. The key shows **Approved**.
