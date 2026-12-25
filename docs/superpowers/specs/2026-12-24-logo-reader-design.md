# Logo reader: the make from the vehicle's emblem · design

24 December 2026 · **Approved by the owner, 24 December 2026,** with the 95% and 15 MB limits. Step 1 is in [the plan](../plans/2026-12-24-logo-photo-export.md); steps 2 to 4 are not started.

## Why

The owner: logo recognition is a must. Most vehicles carry an emblem in the centre of the bonnet, grille or boot, above the plate. Many have no words, so badge text cannot name the make. In the 17 December [assessment](../../field-reliability-2026-12-17/ASSESSMENT.md) only 16 of 65 records had a make. The [badge audit](../../field-reliability-2026-12-17/BADGE-AUDIT.md) covers text reading; this adds the emblem.

## What the officer sees

- The make is filled in after a plate is saved, from badge text or the logo. No new screen and no extra step.
- An uncertain logo leaves the make blank for the officer to choose, as now.
- The record notes whether the make came from text, the logo or the officer.

## Rules

1. The logo reader runs on the phone. No photo is sent anywhere to be read, and it works without signal.
2. Plate reading, timing and alerts come first. Logos are read from the saved photo, one at a time, and wait while the phone is hot.
3. It looks only in the area centred above this plate, so the next car's emblem is not used.
4. Text and logo agree, or only one gives a make: fill it. They disagree: leave it blank.
5. It never replaces a make already there or one the officer set, and never touches an issued record.
6. It never affects the plate, permits, timing or whether an offence is raised.

## Approaches considered

| Approach | Trade-off |
| --- | --- |
| **Our own small logo reader on the phone** (owner's choice, 24 December) | Offline, private, no cost per photo. Needs example photos and makes the app larger |
| Online recognition service | Quick to start. Sends vehicle photos to an outside company, costs per use, needs signal |
| Recognise the whole vehicle | Works with the emblem hidden. Needs far more photos |

## How it works

- **Search area.** Starting values: one and a half plate widths wide, centred on the plate, reaching two and a half plate widths above it. The trial sets the final values.
- **Model.** A small detector that finds the emblem in that area and names its make, or reports none. It runs with Google's LiteRT, which supports the app's minimum Android version (API 24). Only model code and starting weights whose licences allow commercial use are used.
- **Where it fits.** After the badge text read, for reviewed captures and for reads accepted without review. The browser version keeps text only.
- **Log.** Make, confidence, time taken, and the reason when blank. Never the image.

## Example photos

The owner allowed cropped images we already have (24 December).

- **Source.** Full-size patrol photos stay on the handset. A one-off export in Settings finds the plate again in each saved photo, crops the search area above it, and saves the crop with the make the officer confirmed. Photos where the plate is not found again are skipped, and so are repeats of the same picture.
- **Privacy.** The export holds only crops and makes: no plates, locations, times or officer details. The owner looks through it before sharing it. Crops are kept in private storage, never in this repository, and are deleted when the owner asks.
- **Labels.** Only makes set by an officer, or on an issued notice, count as correct. Test notices do not count. Makes the app read by itself are not used to teach it.
- **Public photos.** A listed CC BY 4.0 set of about 27,000 logo images can add variety, once we check where its images came from. It must be credited.
- **Test set.** About a fifth of our vehicles are set aside before training. All photos of one vehicle stay on the same side.

## Steps, each with a stop for the owner

1. **Export.** Build the crop export, release it, and count usable photos for each make.
2. **Trial.** Train the reader and report results on the set-aside photos. The app is not changed.
3. **Phone test.** Add it to a test build, off by default. Compare matched patrols with it on and off.
4. **Release.** Turn it on for everyone in a new app version.

## Pass marks

- When it fills in a make, it is right at least 95% of the time (proposed: stricter than the workplan's 90%, because a make can end up on a notice).
- Text and logo together reach the workplan's target of at least 90% correct makes on labelled vehicles. How often it leaves a blank is reported beside it.
- A make with too few test photos to judge is not switched on. Results are given for each make.
- Real-time plate checks stay under 280 ms at the 95th percentile, and no worse than 10% against the matched patrol.
- The app grows by no more than 15 MB (proposed).

## Not included

Model names (RAV4, CX-5), body type, recognising a vehicle without its emblem, and matching a make against registration records.

## Risks

- **Too few photos of some makes.** Step 1 shows this before any training. Newer makes such as GWM, BYD, Chery and MG are the likely gaps.
- **Small or blurred emblems** in photos framed for the plate. If the trial shows this is the limit, we return to the owner before changing the camera.
- **Look-alike emblems and dealer stickers.** The trial reports which makes are confused.
