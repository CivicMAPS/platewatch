# Push-to-talk decision and pilot

**Recommendation for evaluation — Zello Work with the current embedded Android SDK.** Start with two managed test handsets and a dispatcher on an isolated network using synthetic calls. Preserve the existing radio procedure. The first prototype should answer whether a dispatcher can reach the intended on-duty officer while PlateWatch is capturing, offline or handling an alarm. No provider has been commissioned.

## Decision evidence

| Option | Fit and decision |
| --- | --- |
| Current Zello SDK | The [official Android example](https://github.com/zelloptt/zello-android-sdk-example) describes a Work network, login, direct contacts and channels. Prefer a direct contact for a welfare check. Validate licensing, session provisioning and dispatcher interoperability before writing the production adapter. |
| Zello Work as a separate app | Use as the baseline for audio quality and operational effort. It avoids embedding voice but app switching can interrupt capture and move hardware input away from PlateWatch. Test with the same roster. |
| Legacy Android client SDK or Channel API | The [client SDK](https://github.com/zelloptt/zello-android-client-sdk) explicitly deprecates itself in favour of [the current SDK](https://sdk.zello.com/). The [Channel API](https://github.com/zelloptt/zello-channel-api) labels itself beta. Neither is a safe assumption for a new Work integration. |
| Microsoft Teams Walkie Talkie | Evaluate as a separate-app alternative if the council already manages Teams identities and devices. Verify direct welfare calls, dispatch workflows, hardware and channel boundaries in a demonstration. No embedded control assumed. |
| Managed WebRTC such as LiveKit | Consider only if embedded control or hosting constraints disqualify managed PTT. Budget for floor arbitration, identity, reconnect, dispatch UI, audio routing and operations. Compare total support cost, not only media minutes. |

The [sample Gradle file](https://github.com/zelloptt/zello-android-sdk-example/blob/HEAD/app/build.gradle.kts) uses minimum API 27 and targets 37. PlateWatch android/variables.gradle uses 24 and 36. Sample settings do not establish SDK minimums. Inspect the selected artifact, merged manifest, transitive dependencies, native libraries and licence. Obtain the fleet OS distribution before raising any minimum. The sample asks for recording, notifications and location. Verify whether location can be disabled entirely. Do not repurpose duty-location consent for a voice provider.

### Questions for procurement and operations

1. Confirm Work SDK entitlement, private contacts, dispatch seats, concurrent sessions, sandbox access, supported Android versions, service levels, outage escalation and annual cost per active officer plus dispatch, support and accessories.
2. Demonstrate individual provisioning, MFA or SSO support, revocation latency, shared-device sign-out, managed configuration and recovery without putting a password in the WebView. The example's username/password flow does not establish token support.
3. Obtain written terms for audio history, queued or delayed voice, transcripts, location, subprocessors, regional processing and storage, deletion, access logs, export and retention. Require council privacy and records approval before real speech. Reject unapproved recording or replay.
4. Demonstrate approved headsets, dedicated buttons, locked-screen behaviour and dispatch reachability. Document whether the dispatcher needs a separate client. Verify support for disabling volume-key capture.

## Proposed integration boundary

- Start disabled by council and device. Prototype in a separate debug APK. Use a Capacitor plugin registered beside HardwareSos in MainActivity.java and a typed adapter beside src/lib/hardwareSos.ts. The browser, unsupported builds and embedded EnforcementMAPS stay on the existing radio workflow unless a capability is explicitly supplied by the host. Never ship a native dependency via web update alone. Verify scripts/native-hash.mjs and the old APK fallback.
- Resolve the officer, council, branch and duty session from authenticated server context. Maintain an admin-approved mapping to opaque provider identities. server/safety.ts:57 determines soft-alert recipients. Do not turn supervisor fallback or branch alert visibility into automatic voice membership. Use a designated dispatch contact for one-to-one checks. Explicitly approve any group channel. Show the intended recipient before pressing.
- Keep credentials in a vendor-supported native session with OS protection. Keep administrative secrets server-side. No shared login, hardcoded keys, tokens in Settings, arbitrary channel strings from JavaScript or automatic transmission on an alert. Revoke and clear selection on sign-out, off-duty, account change, context change or expiry. Ignore callbacks from older session generations.
- Proposed adapter methods are capabilities(), connect(sessionRef), select(targetRef), press(pressId), release(pressId), disconnect() and a state listener. References are short-lived local handles. These are proposed PlateWatch interfaces, not vendor API names. Model disconnected, ready, requesting, transmitting, receiving, busy and unavailable. Only show transmitting after provider confirmation. Release is idempotent. A release before grant invalidates that press. A late grant must immediately stop. Reconnection requires a fresh press.
- Start foreground-only. End transmit on pointer up, cancel, lost capture, pause, lock, audio-focus loss, headset removal, permission loss, disconnect, timeout or SOS. Enforce a native maximum hold time and test WebView death. Check Android microphone and foreground-service requirements separately before any background variant. Denial disables voice only. Never cache voice for later automatic send.
- Preserve MainActivity.dispatchKeyEvent volume-down three times in two seconds. Do not assign that key to PTT. Give Code 1 and segment alarms priority over voice. Exercise src/lib/feedback.ts, src/ui/safetyOverlay.ts, native SegmentAlarm and Bluetooth printer operation together. No SDK call may block raiseCode1, location updates or cancellation.
- Keep audio outside scans, evidence packages, local backups and server logs. Collect only approved minimum metadata such as pseudonymous session, event time, result and latency with a defined deletion schedule. Do not copy plate, hit details, incident notes or GPS to the provider.

## Dispatch walkthrough

1. Dispatch acknowledges the soft alert through server/console/console.js:255 and server/safety.ts:320–326. The existing radio_requested transition and watchdog keep running.
2. Present a separate contact action with verified target and availability. Until a supported console integration is demonstrated, dispatch uses the approved external client. Missing mapping, no service or busy channel immediately surfaces the radio fallback.
3. A trained operator confirms the officer's reply before choosing radio_ok. No response follows the existing escalate action. Connection, delivery, speech and playback never acknowledge, clear, silence or extend an alert. Leave the watchdog and alert receipts independent.
4. A hard Code 1 preempts voice locally. If voice fails, continue the alert path and display existing radio instructions. No assumption that two services on the same cellular network provide independent coverage.

## Pilot work and evidence sheet

| Stage | Proposed lead | Required evidence | State |
| --- | --- | --- | --- |
| V1 Vendor review | Procurement and privacy | Signed-off data flow, costs, fleet compatibility, retention and revocation answers | Open |
| V2 Lab baseline | Dispatch and Android | Two test officers and dispatch. Compare separate client with embedded sample. Verify identities, floor control and sign-out | Open |
| V3 Adapter | Android and web | Fake-provider state tests, debug build, disabled fallback and lifecycle matrix below | Open |
| V4 Joint drill | Safety and operations | Resolve R01, R02, R03, R05 and R06 before field pilot. Record independent radio fallback drill and supervisor decision | Open |

Use one row per run with build SHA, OS, headset, connectivity, scenario, expected outcome, measured press-to-grant and first audible latency, release-to-silence, result and reviewer. Record p50 and p95 over repeated runs and compare against the separate client. Agree latency and battery targets with dispatch before scoring.

| Scenario | Pass condition |
| --- | --- |
| Two simultaneous presses, early release, late grant, repeated release | One speaker at a time, clear busy indication, zero stuck or unsolicited transmissions |
| Wi-Fi to mobile, signal loss, server outage, app restart | Visible unavailable state, working radio fallback, no stale transmit or misleading success |
| Denied permissions, revoked session, new officer and cross-council switch | No unauthorised contact, residual audio or old selection. Capture still works |
| Active camera, Bluetooth headset and printer, incoming call, locked screen | Correct audio route, reliable stop, no lost capture or unintended background recording |
| SOS during transmit, missed soft response, alarm while receiving | Every SOS and alarm still works, no automatic state transitions from voice, normal watchdog escalation |

Stop on any wrong recipient, stuck microphone, muted alarm or delayed SOS. Disable the feature, terminate native sessions, revoke pilot grants and confirm the existing radio and alert flows on every pilot device. Roll back the APK through the established signed release process if native behaviour persists. Preserve local evidence.
