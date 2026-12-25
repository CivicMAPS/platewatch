# Android releases: signing, distribution and updates

Owner decisions, 10/12/2026:
- The app ID is **`au.com.civicmaps.platewatch`**. It was `au.techcorp.platewatch`.
- Updates are offered **in the app**.
- A council can switch to its own **device management (e.g. Microsoft Intune)** at any time.

## Two kinds of update

| | How it updates | Covers |
|---|---|---|
| Browser app | Updates itself from the web each time it is opened online (`vite-plugin-pwa`, `registerType: 'autoUpdate'`) | Everything |
| Android app: live update | The app downloads a new web bundle from the PlateWatch server, checks it and rolls back if it fails to start (`src/lib/appUpdate.ts`) | Screens, wording, layout, and the TypeScript logic (offence rules, timing, imports) |
| Android app: new APK | A new **signed** APK, offered in the app or installed by device management | Native code: Zebra Bluetooth printing, ML Kit, the camera, segment alarms and background work, permissions, Capacitor and plugin upgrades |

Each web bundle carries the **native fingerprint** of the APK it was built with
(`scripts/native-hash.mjs`: every tracked file under `android/`, `capacitor.config.ts`, and the
Capacitor and Capgo package versions). The `versionName` label is left out (it is always read as
`1.9.1`), so the version bump of a release does not by itself call for a new APK. A handset is
offered a bundle only if its APK has the same fingerprint. An APK with another fingerprint is
offered the new APK instead, so a bundle never calls native code that the installed APK does not
have.

## Signing

Android installs an update only if it is signed with the **same key** as the installed app.

Until 10/12/2026 the release key was never configured. Officers therefore installed the **debug**
APK, which each CI runner signs with a throwaway key made seconds before the build. Two examples:
- `f42f9ab`: "Android Debug" certificate, fingerprint `47:BC:36…`.
- `4438e38`: "Android Debug" certificate, fingerprint `3F:2D:44…`.

No build could be installed over another, and uninstalling **wipes the app's data on the device**.

### Release key backups

**If the key is lost, no device can be updated again without an uninstall.** Keep two copies: AWS
Secrets Manager (Sydney) and one offline copy, with the passwords stored apart from the file. The
private key must never be pasted into a chat, an issue or a sandbox.

### The PlateWatch release key (created 10/12/2026)

The owner created the key in AWS CloudShell. It is stored only in AWS Secrets Manager (Sydney), plus
the owner's own offline copy, if they kept one.

| | |
|---|---|
| Keystore (binary) | `platewatch/android-release-keystore` |
| Passwords and alias (`storePassword`, `keyPassword`, `alias` = `platewatch`) | `platewatch/android-release-passwords` |
| Certificate SHA-256 | `BF:5E:F8:3E:6D:17:B3:DC:E6:B4:EB:E1:96:34:D0:0C:26:93:AA:7B:46:3B:3A:94:84:38:CD:96:D1:E8:F5:08` |

The fingerprint is public: compare it with a release APK's signer (`apksigner verify --print-certs`).

CI reads the key from Secrets Manager through the AWS role `PlateWatchReleaseCi`
(`deploy/aws/lib/stacks.ts`). GitHub signs in to it with OIDC, so GitHub holds no AWS keys and no
keystore. The role trusts only `main` and `v*` tags of `CivicMAPS/platewatch`, whether GitHub names the
repository plainly or with its immutable IDs (`repo:CivicMAPS@272728341/platewatch@1464882755:…`,
the form GitHub sends since December 2026; context `releaseRepoIds`). It can read only the
`platewatch/android-release-*` secrets and the releases bucket, and write only to that bucket.

One GitHub setting turns it on: the repository **variable** `AWS_RELEASE_ROLE_ARN` (GitHub →
Settings → Secrets and variables → Actions → Variables), set to the `ReleaseCiRoleArn` output of the
`PlateWatchApp` stack. Without it, CI builds only the debug APK.

### What CI signs

The `apk` job builds a debug APK for every run. It builds `…_platewatch-release.apk`, signed with
the release key, **only for `main` and `v*` tags**. A pull request is never signed as a release.
CI then checks the signer against the fingerprint above and fails the build if it differs.
The `versionCode` is the workflow's run number, so every build is higher than the last.

### Publishing a release (v* tags)

**Release gates first.** `release-gates.json` lists conditions a release waits for. Check them with
`npm run release:gates`. While a gate is open, a `v*` tag fails before anything is published, and
`main` builds the debug APK only (no release signing). The current gates
([INFRINGEMENT-CONTRACT.md](INFRINGEMENT-CONTRACT.md#release-gate)):

1. `civicmaps-verifier-handoff-1.1`: the CivicMaps-rebuild verifier PR is merged.
2. `standalone-server-handoff-1.1`: a standalone server release that lists `handoff-1.1` is
   **deployed** to `https://platewatch.civicmaps.com.au`. The checker asks the live `/api/health`
   on every run and fails closed if the server is unreachable or does not list it.

So the order for this release is: CivicMaps verifier merged, standalone server deployed, gates
closed with owner approval, then the `v*` tag. Never tag a client release before its server is
live.

Push a tag such as `v1.5.0` from `main`. The `apk` job then publishes to the bucket
`platewatch-releases-<account>`, in this order:
1. The signed APK, as `apk/<sha256>.apk`.
2. The web bundle (`dist` zipped), as `web/<sha256>.zip`.
3. `latest.json` (`scripts/release-manifest.mjs`).

The web bundle is always the new one. The APK in `latest.json` changes **only if the native
fingerprint changed**. A release that changes only web code therefore reaches handsets as a live
update, and none of them is asked to install an APK. Android's own app info then keeps showing the
version of the installed APK.

The server serves `GET /api/app/release` and the files (`server/releases.ts`). Each file is named by
its SHA-256, and the app checks that hash before using the file.

### What the app does

On launch, on return to the foreground (at most every 30 minutes) and from *Settings → App updates
→ Check for updates*:
- **Live update:** downloaded and checked, then applied the next time PlateWatch is restarted. If
  the new bundle does not start within 10 seconds, the app rolls back to the previous one.
- **New APK:** a notice, and an *Install update* button in Settings. The app downloads the APK,
  checks its SHA-256, package name and signer, then opens Android's installer. The first time,
  Android asks the officer to allow PlateWatch to install apps; the button opens that setting.

The server can set the council's default with `PLATEWATCH_APK_UPDATES` (`in_app` | `managed`) and
`PLATEWATCH_WEB_UPDATES` (`on` | `off`). Device management overrides both.

### Moving each device to the release key (once)

The first release-signed APK, which also has the new app ID, installs **beside** the old debug app
rather than over it. On each device:

1. In the old app, sync everything (Settings → Backend → Send every record on this device), then
   Settings → Backup → export lists + scan records.
2. Install the release APK, open it, restore the backup (Settings → Backup → Import backup → Merge),
   and set up Settings → Backend again.
3. In the console, approve the new device (Devices). The new app has a new device key for signing
   infringements.
4. Uninstall the old `au.techcorp.platewatch` app.

From then on, every release installs over the top and keeps the data.

## Device management (Microsoft Intune or another Android Enterprise EMM)

PlateWatch publishes a managed configuration (`android/app/src/main/res/xml/app_restrictions.xml`).
Intune shows it under *Apps → App configuration policies → Managed devices → Android Enterprise*.

| Key | Type | Default | Meaning |
|---|---|---|---|
| `apk_updates` | choice: `in_app`, `managed` | `in_app` | `managed`: device management installs new APKs, and PlateWatch never offers one |
| `web_updates` | bool | `true` | `false`: no live updates; the app changes only with a new APK |

The policy resolves in this order: device management, then the council's default on the server,
then the built-in default (`src/lib/updatePolicy.ts`). The app reads it at start and on resume, and
listens for changes while it is open. *Settings → App updates* shows the current policy and where
it came from.

To distribute through Intune:
1. Upload the release APK as a line-of-business app, or publish it to a private managed Google
   Play app.
2. Set `apk_updates = managed`.

The APK must still be signed with the release key above.
