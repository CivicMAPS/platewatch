# Logo reader training scripts

These train and test the two small models from the [logo reader design](../../docs/superpowers/specs/2026-12-24-logo-reader-design.md): one finds the badge above the plate, the other names the make. They are the scripts behind the trial of 26 December 2026. The app does not use them.

**Photos, plates, badge positions and trained models never go in this repository.** Keep them in a private work folder. The scripts stop if that folder is inside a Git checkout.

## Work folder

| Path | Contents |
| --- | --- |
| `photos/photos.csv` | One row per full photo: `id,car,make,file,rotate,badge_x,badge_y,badge_w,badge_h,plate_x,plate_y,plate_w`. Positions are centres and sizes in pixels, on the photo as a viewer shows it. `rotate` is 180 for a photo that is still upside down, otherwise 0 |
| `photos/<file>` | The full photos |
| `badges/manifest.csv` | One row per cut-out badge: `id,group,make,file`. A blank `file` is skipped. Pictures of the same car share a `group` |
| `badges/<file>` | The cut-out badges |
| `public/` | The unzipped [Vehicle Make Image Dataset](https://doi.org/10.17632/8ssr6kptbx.2) (Boonsirisumpun and Surinta, CC BY 4.0), used for training only |
| `out/` | Trained models and scores, written by the scripts |

`car` and `group` are the same thing: one name for each real car, used in both files. Every picture of a car must have that name, or the car can be both trained on and tested, and the scores will be too high. Never use the same name for two different cars.

## Run

Python 3.13, no graphics card needed.

```bash
python3 -m venv ~/logo-venv && ~/logo-venv/bin/pip install -r scripts/logo-reader/requirements.txt
PY=~/logo-venv/bin/python; WORK=~/logo-work

$PY scripts/logo-reader/prepare.py $WORK
for g in 0 1 2 3 4; do
  $PY scripts/logo-reader/train_finder.py $WORK $g
  $PY scripts/logo-reader/train_namer.py $WORK $g            # add --model large or --no-public to compare
done
$PY scripts/logo-reader/score.py $WORK                       # same options as train_namer.py
```

The cars are split into five groups. Each run trains on four and tests on the fifth, so every car is tested once by models that never saw it. On four processor cores each run took about 5 to 17 minutes. Runs are independent, so up to three or four can go at once.

After changing `common.py`, run `$PY scripts/logo-reader/test_common.py`. CI does not run it.

A make counts as filled in at 80% confidence or more. Choose that level before scoring, not after.
