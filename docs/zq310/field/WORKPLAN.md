# Outstanding work in priority order

## Restore a repeatable test connection

- [ ] Preserve the shared bond and original settings. After a PinForce test, disconnect that app, inspect in PlateWatch and capture the language, firmware, resolution, width, sensor and readiness. Compare a read-only Zebra utility query on a separate connection. Do not unpair the field handset.
- [ ] Reproduce on 1.6.7 or newer with plain stock and a synthetic calibration job. Collect only redacted printer_inspected and printer_job events including sample, stage, code, reason and outcome. Separate profile, stock, rendering and socket failures. Show the specific recovery step in Settings.
- [ ] On isolated equipment test fresh Android pairing, numeric comparison if prompted, cancellation, bond reuse, permissions and reconnect. Require secure RFCOMM. Never store a PIN or silently change a shared printer.
- [ ] Verify firmware language support against Zebra documentation. Investigate CPCL only with positive compatibility evidence. Keep the ZPL gate. Any authorised configuration change needs explicit consent, readback, reconnect and a shared-printer restoration test.

## Validate layout and records

- [ ] Measure width, repeat, header, footer, reverse marks, tear edge and cumulative drift. Test both orientations with alignment markers. Use measured values in a revisioned stationery profile.
- [ ] Compare the archived layout with the PinForce spacing and typography. Decide heading duplication and mandatory terms with council. Obtain approved wording, penalties and payment reference rules before any Post Billpay integration.
- [ ] Update the dynamic renderer and regenerate fixtures after review. Test centred field terminators, long text, all service methods, offsets, overflow rejection and wider heads. Scan Code 128 as text and compare all 20 digits including leading zeroes against 00001234567890123456.
- [ ] Test offline retry and reprint on synthetic records. Verify unchanged identifier and signature, attempt audit, no automatic resend after uncertain transmission and explicit physical/service confirmation.

## Release gates

- [ ] Run repository checks, native protocol tests and CI. Build a test APK through the existing pipeline, verify native fingerprint, version and signer compatibility. Never uninstall a field build to change signers.
- [ ] Complete the linked field procedure including disconnect and recovery, then record at least 20 consecutive successful representative prints with alignment, tear and scan results. Require council approval and sign-off before operational deployment.
