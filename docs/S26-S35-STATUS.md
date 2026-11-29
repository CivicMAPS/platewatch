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

## Not built — decision, another codebase, or native work

| Item | Why |
|---|---|
| 30b.3 automatic retry of an offline lookup | OQ30-12 owner validation required. Today the lookup runs again at the next scan of the vehicle. |
| Record → *Record manual check* for any scan of an open timing (30h.1) | Manual check is on the result screen only; follow-up. |
| 30f all-day paid parking | OQ30-10 model change still open. |
| 32i CommandMAPS tagged vehicles, tag sync | Other codebase; OQ32-3 decision required (tags are device-only). |
| 33a.6 / 26c.3 SOS on the camera and patrol overlay | OQ33-2 / OQ26-4 decision required; native overlay change. |
| 33b capture-mode explainer | OQ33-1 decision required; native (`PatrolCamera.java`). |
| 34a.2 location map, 35d map tiles | OQ34-1 / OQ26-11 map source not chosen. |
| 34f.2 Android permission health | OQ34-2 decision required. |
| 26a.8 placeholder scan disabled + *Report missing restrictions*, 26g.4 Check disabled | Proposed; OQ26-14 path to the data owner not decided. |
| 35 history from other handsets | OQ35-5: device-only until a synced history exists. |
