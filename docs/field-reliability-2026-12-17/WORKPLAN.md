# Field reliability workplan · 17 December 2026

[Assessment and evidence](ASSESSMENT.md) · Baseline main `29d184c` · Planning only

Deliver each numbered work package as a reviewable change with tests. Start P0 packages in parallel after the private record check. Priorities and thresholds below are proposed acceptance criteria. The requested behaviour is a shared mark-up alarm based on the last scan on each street side within a segment.

## P0 · Immediate operational check and printing (F1–F2)

1. **Operations and backend** — Compare both issued 701 records privately against device history, outbox, server acknowledgements, physical print and service evidence. Record unresolved cases for officer review. Avoid speculative reissue, silent status changes and duplicate numbers. Retain an audit trail. Close when both records have documented dispositions or named follow-up owners.
2. **Android printing** — Trace the rapid failures from job entry through selection, Bluetooth permission, pairing, connection, readiness, width negotiation, write and response. Record stage, duration, sanitised native error, job ID and attempt ID. Persist the selected printer, reconnect on resume and use bounded retries before transmission. Treat unknown identity and width zero explicitly. Check 384-dot output against the approved 58 mm template on the actual Zebra. Confirm long text, margins, contrast and clipping on paper.
3. **Notice and sync workflow** — Persist issue status, print attempts, officer confirmation, service evidence and server acknowledgement independently. Queue by original notice ID with idempotent sync. Distinguish transmission from confirmed output. An interrupted write requires operator reconciliation before reprint. Show pending jobs after restart, retain original number and audit each reprint. Keep sample jobs separate.

**Exit tests** — Run 100 consecutive confirmed test prints on a ready printer. Separately disconnect before and during write, revoke permissions, exhaust paper, switch devices, kill the app, restore connectivity and replay acknowledgements. Require clear recoverable states, no duplicate issue or silent loss, and no automatic second copy after uncertain transmission.

## P0 · Shared street-side mark-up alarms (F3, F4, F5)

### 4. Define one return per side and patrol pass

**Proposed interpretation of last scan** — Use the most recent original scan that starts a valid timed observation during this mark-up pass. A rescan of an existing vehicle cannot postpone the whole side. Preserve all individual allowances, extensions, positions and original evidence. A return reminder never determines whether an offence occurred.

| Decision | Implementation |
| --- | --- |
| Group identity | Scope by council, patrol session, stable road segment ID, canonical kerb side and pass ID. Use a durable local pass identifier across restart. Merge equivalent imported lists. Keep opposite sides, adjoining segments and different councils separate. |
| Unresolved geography | Show an unresolved side in the review queue. Offer explicit segment and side selection or a saved officer-defined local side. Never merge by street name, travel direction or proximity alone. Preserve individual timers and show that no shared alarm is armed until resolved. |
| Eligible member | Active first mark-up in force, automatic or manual. Exclude duplicates, within-allowance rescans, invalid or exempt observations, payment-only checks and closed windows. Provisional reads may update the preview. Reconcile against accepted observations before alerting. |
| Anchor | Select the maximum original startedAt among eligible members, with stable observation ID as tie-breaker. Use that member’s calculated allowanceEndsAt, including applicable extensions and restriction rules. Never use review time, sync time or the maximum expiry across vehicles. |
| Mixed limits | Keep one side reminder. Show earliest and latest individual expiries, due count and later vehicles. Warn when a shorter allowance expires before the shared return or a restriction closes first. Keep individual due states visible without extra audible alarms. |
| Pass lifecycle | Create on first mark-up. Allow explicit Finish side and Start new pass. Leaving the screen or switching sides preserves the pass. Freeze membership at finish or first due alert. Later new mark-ups start a new pass. Existing vehicle rescans retain their original clocks. |
| Replanning | Replace the pending schedule atomically on changes. A correction retains original capture time. Remove voided, dismissed, merged, reassigned or exempt members and recompute affected sides. Fall back to the preceding eligible scan or cancel when empty. Never resurrect a confirmed pass. |
| Alert behaviour | One audible “Rescan now” per side/pass by default. Retain the configurable lead as an optional silent heads-up. Disable automatic five-minute repeats for these reminders. Explicit Snooze schedules one replacement after five minutes within the window. Confirm closes only the reminder. Keep unanswered returns visible. Leave safety, hot-list and real-time offence alerts unchanged. |
| Restriction boundary | Recheck eligibility before delivery. Suppress sound at or after window close. Show one silent explanation for an unreachable return, with the affected vehicles. Never roll an old reminder into the next restriction period. |

**Example** — On the north side of segment A, 1P first scans at 09:00, 09:04 and 09:08 give one return at 10:08. A repeat at 09:12 changes nothing. The first car remains individually due at 10:00. Removing the 09:08 observation before delivery moves the return to 10:04. A south-side 09:05 first scan produces its own 10:05 return. If the 09:00 vehicle instead has 2P, its 11:00 expiry does not move the north-side 10:08 alarm or make it due early.

### 5. Implement and migrate

- **Domain and storage** — Replace list-based planning in `src/lib/segmentAlarm.ts` and list iteration in `src/lib/segmentAlarmRuntime.ts`. Persist group membership, anchor, schedule revision, due time, window, response and delivery state. Ensure replay and out-of-order events converge. Repair membership alongside observation edits in `src/lib/corrections.ts` and storage in `src/lib/db.ts`.
- **Android and PWA** — Update native SegmentAlarm scheduling, event bridge, browser fallback and overlay together. Use stable group IDs and revision checks to reject stale callbacks. Reconcile after restart, reboot, time changes, permissions changes and app resume. Keep one delivery owner. Surface unavailable exact alarm or notification access. Explain that the browser must be open for in-app delivery.
- **Migration** — Snapshot existing state, map active observations to sides, preserve acknowledged and snoozed outcomes, then cancel obsolete list and list#2 alarms and reconcile the new schedule. Journal progress so interrupted upgrades resume safely. Quarantine ambiguous mappings visibly. Never run both schedulers audibly. Reverting must cancel new jobs before rebuilding legacy state without replaying completed alerts.
- **Officer interface** — Use the same grouped return time in the map, queue, overlay and Android notification. Show street, cross streets, side, last mark-up, return time, total, due and remaining counts. Keep individual deadlines available in detail. Update README and settings copy.
- **Diagnostics** — Separate planned, replaced, cancelled, native fired, displayed, acknowledged, snoozed, unanswered, blocked, suppressed and collected events. Record scheduled, native and ingestion timestamps plus opaque group, revision and reason. Compare actual firing with target time independently of collection delay.

### 6. Prove the alarm change

Use a fake clock for deterministic tests and repeat on the field handset with screen locked, app backgrounded, process recreated, offline and after reboot.

| Scenario | Required result |
| --- | --- |
| 50 eligible scans across two lists on one side | One active return and one audible delivery at the last qualifying scan’s expiry |
| Two sides, adjacent block, different council, second pass | Independent keys and counts, no cross-cancellation |
| Duplicate, earlier offline scan, edit, merge, last member removed | Correct anchor, zero orphan alarms, immutable original times |
| Mixed limits, disability extension, payment only, exemption, overnight and daylight-saving change | Correct member eligibility and absolute deadline, no early vehicle verdict |
| Window closes before or at due time, snooze crosses close | No late sound or stale next-day alert |
| Old native callback after replacement, simultaneous returns, double confirmation | Ignore stale revision, queue each distinct return once, idempotent acknowledgement |
| No response, explicit snooze, denied permissions, delayed collection | No automatic repeats, one valid snooze delivery, visible failures and separate timestamps |
| Upgrade interrupted at every migration step, rollback | No lost observations, duplicate alerts or reactivated completed passes |

**Exit** — Run 100 controlled eligible returns under supported permissions. Require zero unexplained missed deliveries, duplicates or wrong-side alerts. Record actual timing deviations and investigate any over 30 seconds. Confirm safety alerts still interrupt normally. Compare old and new planners silently before enabling the new one.

## P1 · Capture, positioning and permits

### 7. Recognition and provisional timing (F4)

Capture team to label a held-out walking set with at least 1,000 vehicle encounters across glare, angles, motion, low light, states, customised plates and adjacent cars. Include unread vehicles and automatic approvals. Benchmark the existing multi-frame vote and variant handling first. Test plate localisation, perspective correction, cropped OCR, multi-frame agreement and state-aware ranking against the same set. Preserve raw readings and avoid forcing ambiguous text into a format.

Keep the current review threshold of 90 during evaluation. Make provisional starts reversible and idempotent. Exercise correction, merge, dismissal, queue restoration and resighting with package 5. Require zero orphaned timers, at least 95% exact plate matches across labelled encounters and 99.5% precision across at least 1,000 independently checked automatic approvals. Report coverage, misses, correction rates and confidence intervals by condition.

### 8. Location quality (F5)

Mobile team to bind fixes to capture time, refresh continuously during walking capture and show fix age and reported accuracy. Apply the poorer grade across both measures. Excellent requires ≤3 m and ≤1 s, acceptable ≤5 m and ≤2 s, review ≤10 m and ≤5 s. Refresh outside those bounds or when missing. Preserve the scan while awaiting location and require explicit resolution if refresh fails.

Replay 26, 42 and 61 second stale fixes and survey both kerbs near intersections. Require zero automatic acceptance above five seconds or ten metres and no silent side assignment when ambiguous. Measure actual vehicle and side errors separately from device uncertainty. Consider an RTK trial only after measuring handset-to-vehicle offset against surveyed references.

### 9. Permit resolution (F7)

Data and rules teams to trace import, address normalisation, geocoding, geometry availability, segment joins and offline lookup. Distinguish missing point, lookup failure, stale release and ambiguous match. Support area, street, property, validity dates and many-to-many border permissions. Test an Armstrong Street permit covering both RPA23 and RPA24, an unrelated street, expiry and absent geometry. Require explicit review on unresolved spatial checks and no automatic adverse decision from missing location data. Retain release and decision provenance.

## P2 · Vehicle attributes and performance

### 10. Vehicle identification (F6)

After packages 7–8, associate a vehicle crop with each tracked plate. Audit badge frame selection and result propagation first. Run make/model, badge, paint and state recognition alongside plate processing with a bounded queue. Drop optional work before delaying critical alerts. Record source, confidence, unknown values and officer changes separately. Test adjacent vehicles, missing badges, reflections and interstate plates. On labelled encounters target ≥90% make, ≥95% colour and ≥95% state accuracy. Report abstentions, coverage and per-class errors separately. Keep uncertain results editable.

### 11. Regression checks and release (F8 and all packages)

QA to run `npm run typecheck`, `npm test` and `npm run build` for application changes, plus server integration tests for sync changes and native device tests for Android work. Compare matched 30-minute walking runs on the same device, with optional models on and off. Track latency percentiles, OCR interval averages, paced and dropped frames, thermal state, battery drain, crashes, update consistency and restored queues. Investigate a real-time p95 above 280 ms or a sustained regression above 10% against a matched baseline.

Release P0 independently of model work. Pilot with one device and a supervised walking route, then expand after operations and QA review redacted evidence. Stop rollout for lost records, duplicate issuance, incorrect side, unsafe automatic decisions or unexplained delivery failures. Preserve the outbox and observation history through rollback. Attach test counts, failures, device/build, unresolved cases and owner sign-off to each implementation PR. Keep raw patrol data outside the public repository.
