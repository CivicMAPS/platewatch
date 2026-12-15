# ZQ310 Plus notice printing — field-test gate

Status: proposed correction, not approved for live infringement issuance.

Evidence: field print displayed raw ZPL and a 784-dot rule. The ZQ310 Plus prints 384 dots at 203 dpi. The existing renderer targeted four-inch stock. The native Bluetooth serial transport previously did not query the printer language.

## Setup
- Pair the printer in Android Bluetooth settings; choose it in PlateWatch Settings > Printer.
- On an authorised printer, use Zebra Printer Setup Utility to query `! U1 getvar "device.languages"`. If required, configure `! U1 setvar "device.languages" "zpl"` and query again. ZPL may be reported as hybrid_xml_zpl. PlateWatch deliberately does not change shared printer settings automatically.
- The Android plugin must reject non-ZPL or unverified language before sending notice data. Test this in line_print mode, with the printer unavailable, then in ZPL mode.
- Use a newly built APK: the native plugin changed, so a web-only update cannot provide the complete fix.

## Physical acceptance
- Test synthetic records only, marked as test in the approved test workflow. Do not issue or serve a live notice during this validation.
- Use 58 mm stock or the actual approved stationery. The printable area is 48 mm, not the full paper width.
- The compact format uses fixed-pitch fonts, 16-dot margins and a 2-dot module Code 128 barcode with automatic numeric packing. Scan the barcode and verify all 20 digits against the record.
- Printer width selection uses the saved Bluetooth name, with a conservative 384-dot fallback. Test serial-only names, explicitly named models and renamed devices. Hardware identification and actual configured media width are not independently verified by this patch.
- Test long location/offence wording, multi-line terms, all service methods, offline operation, disconnect, retry and print count. A successful serial write does not prove a physical print; confirm the printed copy.
- Measure preprinted header, footer, repeat length, mark/sensor position and tear offset using the actual council stock. The renderer accepts header/footer reservations, but these are not yet configured or exposed by the application settings. The default remains plain stock. Fixed-length stock may require a separate layout with overflow rejection; variable label length is not a substitute for calibration.
- Confirm no dynamic content overlaps any preprinted text, and no content is clipped at the end of a fixed notice.
- Complete twenty consecutive successful test notices. Confirm approved penalty amount, statutory wording and payment/review/court instructions before live use. Existing placeholder wording is deliberately unchanged.
- Run npm test, npm run typecheck, npm run build, and Android APK CI. Retain physical test results and do not merge/deploy for operational use until the above checks pass.

References: https://www.zebra.com/us/en/products/spec-sheets/printers/mobile/zq300-series.html ; https://docs.zebra.com/us/en/printers/software/zpl-pg/c-sgd-printer-commands/r-sgd-device-languages.html ; https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands/r-zpl-bc.html
