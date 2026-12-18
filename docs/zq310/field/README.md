# ZQ310 Plus field follow-up

## 380-dot handset reproduction (build 533)

Inspection reported ZQ310 Plus-200dpi, firmware V101.21.26Z, hybrid_xml_zpl, 8 dots/mm, continuous media and 380 configured dots. The previous minimum of 384 blocked jobs at profile validation. The physical maximum remains 384. The updated Android build recognises this model and rechecks the configured width before writing.

On an isolated test handset with the new APK, inspect again. Expect Detected, maximum 384 and configured 380. Keep the original printer configuration. On plain continuous stock with zero offsets and default uncalibrated width 352, check that Settings indicates 348 effective content dots. Print calibration once. Measure the 10 mm square, verify both edges, then test representative and stress notices. Scan 00001234567890123456 as text. Stop on raw commands, clipping, uncertainty or incorrect digits. The archived 384-dot PNG/ZPL pairs below are historical references and exceed this configuration. Use the in-app samples.

**P0 · Operational release blocked.** [PR #72](https://github.com/CivicMAPS/platewatch/pull/72) merged on 15 December 2026. The initial checkpoint started from main c1ccd1f (1.6.7). The follow-up requires a new APK.

## Evidence and limits

- The original notice printed literal ZPL including a 784-dot rule on a 384-dot head. The later inspection returned `line_print` and incomplete capabilities. PlateWatch requires verified ZPL and compatible width, resolution and stock. Changing orientation cannot clear these checks.
- One PlateWatch test layout came out upside down. Subsequent attempts with both orientations produced no paper. The supplied export was created on build 506 but the visible non-sample failure was in a build 463 session. It failed within 1 ms and the record later showed issued with sync pending. Local rejection is plausible. The specific check, later sync and physical service are unknown. Preserve the existing record.
- PinForce produced a formatted notice and reportedly prompts for a matching printed PIN during pairing. Its protocol and pairing method remain unknown. [ZebraPrinter.java](../../../android/app/src/main/java/au/com/civicmaps/platewatch/ZebraPrinter.java) lists bonded devices, requires BOND_BONDED and uses secure createRfcommSocketToServiceRecord. Reusing a bond can explain no new PIN prompt. No current link security measurement is available.
- [Printer workflow](../../../src/lib/printer.ts) already logs failure stage, reason and optional code in 1.6.7. Obtain fresh events before changing diagnostics. Keep raw field logs and real notice photos out of source control.

## Synthetic layout checkpoint

| Orientation | Render | Source |
| --- | --- | --- |
| Upright reading view, ^PON | [PNG](upright.png) | [ZPL](upright.zpl) |
| Earlier proposed feed orientation, ^POI | [PNG](layout.png) | [ZPL](layout.zpl) |

![Synthetic upright test notice](upright.png)

These are fresh Labelary renders of the revised example, separate from the app's [continuous fixture](../representative.zpl). The supplied screenshot had different canvas padding. The payloads differ only in orientation. Both reserve 184 dots at each end of a provisional 1680-dot repeat, with 16-dot side margins on a 384-dot head at 8 dots/mm. The estimated 58 × 210 mm stock, feed direction and registration remain unverified. The preprinted areas appear blank in simulation. The example amounts, dates and wording have no council approval here. The Code 128 test identifier is not a payment reference.

To reproduce from this directory, send only these synthetic files to Labelary.

```sh
for name in upright layout; do
  curl -fsS --data-binary "@$name.zpl" \
    https://api.labelary.com/v1/printers/8dpmm/labels/1.893x8.276/0/ -o "$name.png"
done
```

Follow the [workplan](WORKPLAN.md) and [field validation procedure](../../ZQ310-PRINT-VALIDATION.md) before hardware trials. Never send these files directly to an unverified printer.
