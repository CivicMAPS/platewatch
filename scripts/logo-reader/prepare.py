"""Cut the search area and the badge out of each full photo listed in WORK/photos/photos.csv.

usage: python prepare.py WORK
"""
import csv
import json
import sys
from concurrent.futures import ThreadPoolExecutor

from PIL import Image, ImageOps

from common import work_folder

work = work_folder(sys.argv[1])
cut = work / 'out' / 'cut'
cut.mkdir(parents=True, exist_ok=True)


def prepare(row):
    im = ImageOps.exif_transpose(Image.open(work / 'photos' / row['file'])).convert('RGB')
    bx, by, bw, bh, px, py, pw = (float(row[k]) for k in ('badge_x', 'badge_y', 'badge_w', 'badge_h', 'plate_x', 'plate_y', 'plate_w'))
    if row['rotate'] == '180':
        im = im.rotate(180)
        bx, by, px, py = im.width - bx, im.height - by, im.width - px, im.height - py
    # Two plate widths wide, wider than the design's search area, so the width can be tuned later.
    x0, x1, y0, y1 = px - pw, px + pw, py - 2.5 * pw, py + 0.25 * pw
    area = im.crop((int(x0), int(y0), int(x1), int(y1)))
    s = min(1400, area.width) / area.width
    area.resize((int(area.width * s), int(area.height * s))).save(cut / f"{row['id']}-area.jpg", quality=95)
    badge = im.crop((int(bx - bw * .6), int(by - bh * .6), int(bx + bw * .6), int(by + bh * .6)))
    badge.save(cut / f"{row['id']}-badge.jpg", quality=95)
    box = [(bx - bw / 2 - x0) * s, (by - bh / 2 - y0) * s, (bx + bw / 2 - x0) * s, (by + bh / 2 - y0) * s]
    return dict(id=row['id'], car=row['car'], make=row['make'], box=box, offset=(bx - px) / pw)


with open(work / 'photos' / 'photos.csv', newline='') as f:
    rows = list(csv.DictReader(f))
with ThreadPoolExecutor(4) as pool:
    done = list(pool.map(prepare, rows))
(cut / 'photos.json').write_text(json.dumps(done))
print(f'{len(done)} photos prepared')
