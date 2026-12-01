# PlateWatch — wireframes S26–S35: build status

Source: `CivicMAPS_wireframes_PlateWatch_S26-S35.zip` (annotations dated up to 29/11/2026), audited
against `main` @ `02be1ef`. S28–S31 detail stays in [S28-S31-STATUS.md](S28-S31-STATUS.md); this
page records what the 29/11/2026 revisions (S27 rev B, S30 rev B) and the new sequences S32–S35
needed, and what was built.

## Built in this round

| Wireframe | What | Code |
|---|---|---|
| **S30 rev B** 30a–30e, 30i (owner 29/11/2026) | Payment looked up **automatically on every scan** in a paid space (first and later scans). Non-blocking: Next scan stays enabled (OQ30-9). Provider returns every payment in the 24 h before the scan with its road segment and side (OQ30-11); a payment for another area, segment or side is **NO VALID PAYMENT** here and the latest one is saved to the scan as the last valid payment. States: PAID, PAID SESSION EXPIRED (from → to), NO PAYMENT FOUND, NO VALID PAYMENT, PAYMENT API OFFLINE (cause recorded internally as `not_configured` / `offline` / `provider_unavailable`, never shown, OQ30-14). No 702 without a result. | `paymentLookup.ts`, `backend.ts` `paymentSessions`, `scan.ts` `autoLookup` / `lookupCard` |
| **S30** 30g | Manual check is the fallback (*Record manual check*), kept beside any lookup result, never overwriting it. | `scan.ts` `paymentForm`, `paymentLookup.ts` `withManual` |
| **S30** 30j (OQ30-13, OQ30-15) | Manual check and lookup disagree for the same scan → **approval required**: no 702 and no infringement until the officer chooses one on the handset (result screen or record); the other stays on the record. | `paymentLookup.ts` `approve`, `scan.ts`, `record.ts` |
| **S30** 30h | Record shows one payment row per scan of the timing: result, number, from → to, *Lookup automatic* or *Manual · officer*, *Unchecked* when the API was offline, last valid payment, approval. | `record.ts` `paymentRecord` |
| Test provider | `paid_sessions` gain `segment_id`, `side` (migration 005); `/api/payments/lookup` returns `sessions[]` (plus `session` for older handsets); console form takes segment and side. Hand-off schema: optional `payment.method`, `payment.lastValidPayment`. | `server/`, `schemas/` |
| **S27 rev B** 27h (owner 29/11/2026) | A scan recorded on another timed or permit-zone list **closes the plate's running timings elsewhere** (`reset`, `closedReason: 'seen_elsewhere'`, at the shutter time): no overstay or 702 from them. Grey *Earlier timing closed* card with a plate-history link; the record's timing line says why. | `engine.ts` `seenElsewhere`, `scan.ts` `closeElsewhere` |
| **S35** 35a | Home: today's scans and alerts on this device, links to the day's scans, alerts and scan history. | `home.ts` |
| **S35** 35b | Alerts today: 701, 702, hot-list sightings, look-alike decisions (as drawn, OQ35-4), with dismissed / issued state; derived from records. | `history.ts`, `views/history.ts` `alertsView` |
| **S35** 35c, 35d | Scan history by day (back to the retention limit) and one day's scans. 35d's map is an offline relative-position plot (amber = alert) until a map source is chosen (OQ26-11). | `dayView`, `historyView` |
| **S35** 35e–35g | Plate search: lists, infringements, scans; look-alikes offered as *Did you mean*, never counted. Lists for a plate show permits valid / expired as in the permit pop-up; timed lists show being timed / not now. | `plateView` |
| **S32** 32g.2 (OQ32-2) | Known-vehicle *Confirmed* line: disability → "timed at 2 ×"; emergency → "no timer". | `scan.ts` `flagSheet` |
| **S33** 33e (OQ33-3) | Hot-list dismiss confirm in patrol review carries an amber HOT LIST pill. | `app.ts` `confirm({ status })` |
| **S34** 34d.1 (OQ34-4) | Officer-list notice on a new timed list in the EnforcementMAPS build (copy as drawn, proposed). | `listForm.ts` |
| Fix | A hot-list answer is merged into the current result instead of being dropped when a later update (the payment lookup) replaces it. | `scan.ts` |

## Already in code (verified, no change)

S26 26a–26g, S27 27a–27g, S28, S29, S31 (see S28-S31-STATUS.md), S32 32a–32h, S33 33a/33c/33d/33f,
S34 34a–34c, 34e–34h. 31i–31l void / reissue run against the development backend.

## Owner decisions 29/11/2026 — to build in workstream WS3

All items that were open here were decided by the owner on 29/11/2026 and are recorded as decisions in
Empirical (CivicMAPS-rebuild). The build plan, order and acceptance checks are in
[plans/WS3-owner-decisions-2026-11-29.md](plans/WS3-owner-decisions-2026-11-29.md).

| Item | Decision (29/11/2026) |
|---|---|
| 33a.6 / 26c.3 SOS during capture (OQ26-4, OQ33-2) | SOS button on the web camera and the native patrol overlay, plus a hardware-button shortcut (pattern to be specified). |
| 34a.2 / 35d maps (OQ26-11, OQ34-1) | OpenStreetMap tiles (MapLibre / Leaflet) with an offline tile pack per patrol zone. |
| 30f all-day paid parking (OQ30-10) | Paid-only restriction type: no allowance clock, 702 only, never 701. Data-standard change. |
| 32i tagged vehicles (OQ32-3) | Tags synced; CommandMAPS screen for supervisors+ to remove with a reason (permit no longer valid, vehicle sold / plate transferred, tagged in error, other with note); audit; propagates to handsets. |
| 30b.3 offline lookup retry (OQ30-12) | Queue with the shutter time, re-send on reconnect, write the late result to the record. |
| 30h.1 manual check from the record | Add *Record manual check* on the record for any scan of an open timing; locked once issued. |
| 33b capture-mode explainer (OQ33-1) | One-time card per mode, one line, *Don't show again*. |
| 34f.2 Android permission health (OQ34-2) | Settings shows notifications and *Manage app if unused* (amber when wrong) with a link to app info. |
| 26a.8 placeholder segments (OQ26-14) | Scan disabled → *Report missing restrictions* (mandatory sign photo + side-of-street confirmation) → create an officer list for the shift and continue. |
| 26g.4 confirm screen | Check disabled while a blocking condition stands; new *Dismiss* button to abort and go to the next scan. |
| 35b alerts (OQ35-4) | Add expired-permit sightings and scans waiting for a payment result. History placement and separate plate search as built (OQ35-1, OQ35-3). |
| 35 history scope (OQ35-2, OQ35-5) | Device-only for the field test; build cross-officer history sync behind a switch, off by default. |
| Officer lists (OQ34-3) | At day end move to a *temporary lists* tab on the device for reuse; records sync to the council's plate history. |
| Top-up (OQ30-1) | Newer paid to wins only within the allowance; past the allowance it is 701 (meter feeding does not extend time). |
| Space type (OQ30-7) | Explicit space type on each restriction (meter / ticket / time limit only / free); no more parsing the description. |
| Ticket (OQ30-3) | No ticket number; a photo of an expired dashboard ticket is mandatory evidence. |
| Offence labels (OQ30-8) | From the council's offence table in EnforcementMAPS; built-in labels as fallback. |
| S32 drawings (OQ32-4) | Draw the foreshore (FS) and non-timed permit-zone pop-up variants. |
| Copy sign-off | OQ32-2, OQ33-3, OQ34-4 approved as built. |
