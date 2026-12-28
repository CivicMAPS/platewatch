# Logo reader: the make from the vehicle's emblem · design

24 December 2026 · **Approved by the owner, 24 December 2026,** with the 95% and 15 MB limits. Step 1 is in [the plan](../plans/2026-12-24-logo-photo-export.md); the first trial for step 2 is [reported below](#first-trial-26-december-2026); step 3 is built, with the phone patrols still to do ([plan](../plans/2026-12-26-logo-reader-phone-test.md)); step 4 is not started.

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
4. Text and logo agree, or only one gives a make: fill it. They disagree: leave it blank, noted on the record (`unclear`) so no later read fills it; only the officer can. It is noted on the sighting whose photo showed it and on those that inherit from it, never on an earlier one. What a timing shares keeps the sighting it came from (`vehicleFrom`), so a corrected plate takes only its own make, colour and state along.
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
- **Where it fits.** During the patrol, for every car, after its plate check. A photo not read by then is read after the badge text, at review or for reads accepted without review. The browser version keeps text only.
- **Log.** Make, confidence, time taken, and the reason when blank. Never the image.

## Example photos

The owner allowed cropped images we already have (24 December).

- **Source.** Full-size patrol photos stay on the handset. A one-off export in Settings finds the plate again in each saved photo, crops the search area above it, and saves the crop with the make the officer confirmed. Photos where the plate is not found again are skipped, and so are repeats of the same picture.
- **Privacy.** The export holds only crops and makes: no plates, locations, times or officer details. The owner looks through it before sharing it. Crops are kept in private storage, never in this repository, and are deleted when the owner asks.
- **Labels.** Only makes set by an officer, or on an issued notice, count as correct. Test notices do not count. Makes the app read by itself are not used to teach it. For the first trial only, the owner also accepted makes labelled by eye (26 December).
- **Public photos.** Checked 26 December:
  - *Not used:* [Car Logos Detection](https://universe.roboflow.com/h-a-sayed-ebrahim-gmail-com/car-logos-detection-roh2o-rzjlp) on Roboflow, 27,354 images listed as CC BY 4.0. The previews include dashcam frames and watermarked car-website photos, and no source is given, so the licence label cannot be relied on.
  - *Used for training only:* [Vehicle Make Image Dataset](https://doi.org/10.17632/8ssr6kptbx.2) by Narong Boonsirisumpun and Olarik Surinta, CC BY 4.0: small badge pictures of 11 makes, [taken by cameras at a Thai university gate](https://pmc.ncbi.nlm.nih.gov/articles/PMC10859268/). It must be credited in the app if a reader trained on it is released.
- **Test set.** About a fifth of our vehicles are set aside before training. All photos of one vehicle stay on the same side.

## First trial (26 December 2026)

**The approach works well enough to continue. It does not yet prove the 95% mark,** because too few cars were tested. The app was not changed.

**Photos.** 137 pictures of about 130 cars: 90 cut-out badges and 47 full photos, 27 makes. The Thai set was added for training only. The two groups of our photos were not compared for the same car appearing in both.

**Method.** Two small models: one finds the badge in the search area, the other names the make or reports none. Instead of setting aside one fifth, the cars were split into five groups and each group was tested by models trained on the other four, so every car was tested once. A make was filled in only at 80% confidence or more. That level and the main set-up were chosen before scoring.

| Test | Filled in | Right | Wrong | Right when filled |
| --- | --- | --- | --- | --- |
| Whole job, from the full photo | 33 of 47 | 32 | 1 | 97% (95% confidence interval starts at 84%) |
| Naming only, badge already cut out | 107 of 137 | 104 | 3 | 97% (interval starts at 92%) |

- **Finding the badge:** right place in 44 of 47 photos. The misses were two Land Rovers, whose badge sits to one side, and one blurred Mercedes-Benz.
- **Wrong makes:** Volvo read as Nissan (both tests), and Renault as Volkswagen and Land Rover as Ford (naming only). None of these three makes was one the reader had been taught to name. No taught make was filled in wrongly.
- **Isuzu:** both badges were named when cut out by hand, but left blank in the whole-job test.
- **Thai pictures:** without them, naming gave 97 right and 3 wrong, against 104 and 3 with them. A small gain from one run of each.
- **Size:** the two models total 7.6 MB before any shrinking. The LiteRT library is not included, so the 15 MB limit is not yet checked.

**A larger model** did slightly better, with the same badge finder:

| Test | Model | Filled in | Right | Wrong |
| --- | --- | --- | --- | --- |
| Whole job, from the full photo | Small | 33 of 47 | 32 | 1 |
| | Larger | 35 of 47 | 35 | 0 |
| Naming only, badge already cut out | Small | 107 of 137 | 104 | 3 |
| | Larger | 116 of 137 | 112 | 4 |

A gap of a few photos, from one run of each, could be chance. The larger model's four wrong makes were again all ones it had not been taught: two Land Rovers, an LDV and a Volvo. With the finder it totals 15.9 MB before any shrinking, over the 15 MB limit. Stay with the small model for now, and compare the two again when there are more photos.

The training and scoring scripts are in [`scripts/logo-reader`](../../../scripts/logo-reader/README.md). The photos and the trial's models are not in the repository. The two converted models the app uses are, with the owner's approval of 26 December 2026.

Naming only, by make, with the small model:

| Make | Cars | Pictures | Right | Wrong | Blank |
| --- | --- | --- | --- | --- | --- |
| Toyota | 14 | 16 | 15 | 0 | 1 |
| Mercedes-Benz | 13 | 13 | 12 | 0 | 1 |
| Hyundai | 11 | 12 | 8 | 0 | 4 |
| BMW | 10 | 10 | 10 | 0 | 0 |
| Mazda | 10 | 11 | 10 | 0 | 1 |
| Volkswagen | 10 | 10 | 10 | 0 | 0 |
| Holden | 9 | 10 | 7 | 0 | 3 |
| Ford | 6 | 7 | 5 | 0 | 2 |
| Lexus | 6 | 6 | 2 | 0 | 4 |
| Audi | 5 | 5 | 5 | 0 | 0 |
| Nissan | 5 | 5 | 4 | 0 | 1 |
| Honda | 4 | 4 | 3 | 0 | 1 |
| Suzuki | 4 | 5 | 4 | 0 | 1 |
| Fiat | 3 | 3 | 2 | 0 | 1 |
| Mitsubishi | 3 | 3 | 2 | 0 | 1 |
| Škoda | 3 | 3 | 3 | 0 | 0 |
| Isuzu | 2 | 2 | 2 | 0 | 0 |
| Land Rover | 2 | 2 | 0 | 1 | 1 |
| Subaru | 2 | 2 | 0 | 0 | 2 |
| Citroën | 1 | 1 | 0 | 0 | 1 |
| GWM | 1 | 1 | 0 | 0 | 1 |
| Kia | 1 | 1 | 0 | 0 | 1 |
| LDV | 1 | 1 | 0 | 0 | 1 |
| Peugeot | 1 | 1 | 0 | 0 | 1 |
| Renault | 1 | 1 | 0 | 1 | 0 |
| Saab | 1 | 1 | 0 | 0 | 1 |
| Volvo | 1 | 1 | 0 | 1 | 0 |

**Limits of this trial**

- Plate positions were marked by hand, and one upside-down photo was turned upright by hand. On the phone both come from the app.
- Labels were made by eye, not taken from officers or notices.
- Not measured: speed and heat on a phone, the LiteRT version of the models, and text and logo together.
- The starting weights are torchvision's MobileNetV3, trained on ImageNet. Their terms for commercial use must be confirmed before a release.

**Before switching on any make:** more cars of each, above all Lexus, Hyundai, Holden and Subaru, which were often left blank, and examples of the makes seen only once, so the reader learns to leave them blank. Full photos are more useful than cut-out badges, because they test the whole job.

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
