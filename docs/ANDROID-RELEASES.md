# Android releases: signing, distribution and updates

Owner decisions, 10/12/2026:
- The app ID is **`au.com.civicmaps.platewatch`**. It was `au.techcorp.platewatch`.
- Updates are offered **in the app**.
- A council can switch to its own **device management (e.g. Microsoft Intune)** at any time.

## Two kinds of update

| | How it updates | Covers |
|---|---|---|
| Browser app | Updates itself from the web each time it is opened online (`vite-plugin-pwa`, `registerType: 'autoUpdate'`) | Everything |
| Android app: live update | The app downloads a new web bundle from the PlateWatch server, checks it and rolls back if it fails to start (to be built next) | Screens, wording, layout, and the TypeScript logic (offence rules, timing, imports) |
| Android app: new APK | A new **signed** APK, offered in the app or installed by device management | Native code: Zebra Bluetooth printing, ML Kit, the camera, segment alarms and background work, permissions, Capacitor and plugin upgrades |

Each web bundle states the lowest APK version it needs. An older APK is not offered a bundle that
calls native code it does not have.

## Signing

Android installs an update only if it is signed with the **same key** as the installed app.

Until 10/12/2026 the release key was never configured. Officers therefore installed the **debug**
APK, which each CI runner signs with a throwaway key made seconds before the build. Two examples:
- `f42f9ab`: "Android Debug" certificate, fingerprint `47:BC:36…`.
- `4438e38`: "Android Debug" certificate, fingerprint `3F:2D:44…`.

No build could be installed over another, and uninstalling **wipes the app's data on the device**.

### Create the release key (once, by the owner, on your own computer)

The private key must never be pasted into a chat, an issue or a sandbox.

```sh
keytool -genkeypair -v -keystore platewatch-release.jks -alias platewatch \
  -keyalg RSA -keysize 4096 -validity 10000 \
  -dname "CN=PlateWatch, O=CivicMAPS, C=AU"
base64 -w0 platewatch-release.jks > platewatch-release.jks.b64   # macOS: base64 -i platewatch-release.jks
keytool -list -v -keystore platewatch-release.jks -alias platewatch | grep SHA256   # note the fingerprint
```

Add four repository secrets (GitHub → Settings → Secrets and variables → Actions):

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Contents of `platewatch-release.jks.b64` |
| `ANDROID_KEYSTORE_PASSWORD` | The keystore password |
| `ANDROID_KEY_ALIAS` | `platewatch` |
| `ANDROID_KEY_PASSWORD` | The key password (often the same) |

**Keep two backups:** AWS Secrets Manager (Sydney) and one offline copy, with the passwords stored
apart from the file. **If the key is lost, no device can be updated again without an uninstall.**
Delete the `.b64` file afterwards.

### The PlateWatch release key (created 10/12/2026)

The owner created the key in AWS CloudShell. It is stored only in AWS Secrets Manager (Sydney), plus
the owner's own offline copy, if they kept one.

| | |
|---|---|
| Keystore (binary) | `platewatch/android-release-keystore` |
| Passwords and alias (`storePassword`, `keyPassword`, `alias` = `platewatch`) | `platewatch/android-release-passwords` |
| Certificate SHA-256 | `BF:5E:F8:3E:6D:17:B3:DC:E6:B4:EB:E1:96:34:D0:0C:26:93:AA:7B:46:3B:3A:94:84:38:CD:96:D1:E8:F5:08` |

The fingerprint is public: compare it with a release APK's signer (`apksigner verify --print-certs`).
CI is to read the key from Secrets Manager through a narrowly scoped AWS role, for `main` and `v*`
builds only (next PR). Until then, the GitHub secrets route above still works.

### What CI signs

The `apk` job builds a debug APK for every run. It builds `…_platewatch-release.apk`, signed with
the release key, **only for `main` and `v*` tags**. A pull request is never signed as a release.
The `versionCode` is the workflow's run number, so every build is higher than the last.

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
