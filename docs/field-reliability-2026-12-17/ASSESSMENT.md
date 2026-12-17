# PlateWatch field assessment · 17 December 2026

[Remediation workplan](WORKPLAN.md) · Walking patrol, multi capture · Melbourne time

**Prioritise print recovery and record reconciliation.** Both operational print attempts failed. The alarm log also shows repeated interruptions. Every missed stage had already recorded multiple firings. A delivery failure cannot be diagnosed from the missed count alone.

## Evidence and limits

The private export `2026-12-17T02-49-44-199Z_platewatch-diagnostics.json` covers 2,088 events from 16 December 13:43:35 to 17 December 13:48:31 on an SM-S948B running Android 17, PlateWatch 1.6.6 build 463, commit `37b826a`. This report omits plates, notice numbers, officer details and raw logs. One device and a partial event history cannot establish fleet accuracy, service status or the final server state. Code observations below refer to main at `29d184c`, independently of the field build.

## F1 · Printer availability

Of 20 starts, 19 failed (both operational attempts and 17 of 18 samples). One sample was transmitted and confirmed. All 13 starts on 17 December failed. Pairing each failure with its preceding start gives 18 failures in 1–3 ms and one in 454 ms. Five of six inspections returned unavailable with width zero. The one ready inspection reported width 384 before the successful sample. None identified the printer. The confirmed sample also reported readyAfter false.

Investigate early exits and connection state first. No native exception identifies the cause. A width reading cannot verify layout, legibility or paper output.

## F2 · Infringement history

Two offence 701 workflows ended as issued with sync pending at completion (16 December 13:56:06 and 17 December 13:14:39). Neither has confirmed operational print evidence here. Failed operational jobs occurred at 13:55:20 and 13:44:40 on the respective dates. The latter occurred about 30 minutes after issue. Jobs lack a shared notice identifier, so time alone cannot attribute either failure. Check both records privately before any retry. Issuance, service, printing and server acceptance require separate evidence.

## F3 · Mark-up alarms and timing windows

| Event | Count | Interpretation |
| --- | ---: | --- |
| Timing opened / expired / closed | 138 / 110 / 23 | Events may span different observation cohorts |
| Timing voided | 47 | 39 corrections, 5 dismissals, 3 merges |
| Alarm scheduled | 230 | 18 list IDs, including replanning and separate stages |
| Fired | 83 | 27 distinct combinations of list, stage and expiry |
| Acknowledged | 16 | Includes officer actions |
| Missed | 10 | Four heads-up stages and six return stages |
| Deferred notice | 1 | Referenced a window ending at midnight before the planned afternoon expiry |
| Overstay | 7 | Requires individual vehicle evidence |

Matching earlier or simultaneous firings by list ID, stage and expiry using native event time gives **three firings for each missed heads-up and six for each missed return**. Five missed events were logged together at 12:08:43 on 17 December. The longest gap from native event to log entry was about 888 seconds. This may reflect delayed collection. The log cannot establish whether the officer heard the sound. Six openings with both timestamps had allowance ends beyond the restriction end. Check suppression and deferred notices before classifying these as defects.

[Current planner](../../src/lib/segmentAlarm.ts) selects the greatest allowance end per timed list, breaking ties by start time. [Runtime](../../src/lib/segmentAlarmRuntime.ts) reconciles local state with native events. A list can represent a side, but different lists can produce separate alarms. Each stage has its own key and unanswered alarms can repeat at five-minute intervals. The [return map](../../README.md) describes the earliest allowance per list. Schedule volume alone does not establish one live alarm per vehicle. The requested change makes the last qualifying mark-up on a physical side the common return reference.

## F4 · Reading quality and correction workload

143 sightings included 131 automatic and 12 manual. Among 65 record events, 26/43 patrol and 12/22 ML Kit entries were marked corrected (38/65, 58.5%). Two lacked an original OCR value. Of 63 populated originals, 36 changed. This selected sample measures correction workload. Independent labels are needed to measure exact matches, missed vehicles and false approvals.

There were 126 variant events, 30 deduplication events, six no-read events, 18 auto reviews and 91 retained reviews (83 confidence, eight restored). Candidate text included unrelated words, extra characters and substitutions. Corrections account for 39 of 47 timer voids. Preserve first-read time while repairing provisional observations.

## F5 · Position quality

All 143 sightings had fixes. Reported accuracy ranged from 3.1 to 22.3 m, median 5.4 m, 95th percentile 10.4 m. Eight exceeded 10 m. Median age was 262 ms and the 95th percentile was 4,693 ms. Five automatic sightings used fixes older than five seconds, including one aged 61.018 seconds with reported accuracy 5.3 m. Device accuracy does not measure vehicle location or prove kerb side.

## F6 · Vehicle attributes

One of 80 badge frame events contained a make. Six badge events were logged separately. Make was populated on 16/65 records and colour on 46/65. State was inferred in 97/143 sightings and read by OCR in 46/143. Two officer state changes were logged. Field population mixes possible sources and cannot quantify model accuracy.

## F7 · Permit checks

All seven address checks requested confirmation with `no_address_point` and absent distance and accuracy. Seven record events indicated valid permits. The counts alone cannot link these outcomes or distinguish an absent address from unavailable geometry or a failed lookup.

## F8 · Performance and version baseline

121 real-time checks took 83–274 ms, median 149 ms and 95th percentile 253 ms. The median of 58 non-empty interval OCR averages was 38.3 ms. Across 67 patrol samples there were zero reported drops and a peak thermal level of 2. Paced frames are separate from drops. Six launches and 40 update plans were logged. Retain these measures during changes and verify background recovery and upgrades on device. Camera throughput alone does not explain the correction burden.
