"""Shared by the logo reader training scripts: the photos, the test groups, picture changes and the two models."""
import argparse
import collections
import csv
import json
import math
import random
import sys
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image, ImageEnhance, ImageFilter
from torchvision.models import (MobileNet_V3_Large_Weights, MobileNet_V3_Small_Weights,
                                mobilenet_v3_large, mobilenet_v3_small)

GROUPS = 5
FILL_AT = .8              # the confidence at which a make is filled in
NAMER_SIZE = 128
FINDER_W, FINDER_H = 320, 576
GREY = (124, 116, 104)
# Badges outside the centred search area: not taught as a make of their own.
NOT_TAUGHT = {'Land Rover'}
MEAN = torch.tensor([.485, .456, .406])[:, None, None]
STD = torch.tensor([.229, .224, .225])[:, None, None]


def work_folder(path):
    work = Path(path).resolve()
    if any((p / '.git').exists() for p in (work, *work.parents)):
        sys.exit('The work folder holds photos of real vehicles. Keep it outside any Git checkout.')
    return work


def options(group):
    p = argparse.ArgumentParser()
    p.add_argument('work', type=work_folder)
    if group:
        p.add_argument('group', choices=[*map(str, range(GROUPS)), 'all'], help='the test group, left out of training; all: train on every car, for the app')
    p.add_argument('--model', choices=('small', 'large'), default='small')
    p.add_argument('--no-public', action='store_true', help='train without the public set')
    p.add_argument('--steps', type=int, help='training steps, for a quick check that the scripts run')
    return p.parse_args()


def run_name(o, group):
    return f"namer-{o.model}{'-no-public' if o.no_public else ''}-{group}"


def tensor(im):
    return (torch.from_numpy(np.asarray(im, dtype=np.float32).copy() / 255).permute(2, 0, 1) - MEAN) / STD


def load(work):
    """Our photos with their test group, the public pictures, and the classes the namer learns."""
    own = []
    with open(work / 'badges' / 'manifest.csv', newline='') as f:
        for r in csv.DictReader(f):
            if r['file']:
                own.append(dict(id='b' + r['id'], car=r['group'], make=r['make'],
                                img=Image.open(work / 'badges' / r['file']).convert('RGB')))
    cut = work / 'out' / 'cut'
    for r in json.loads((cut / 'photos.json').read_text()):
        own.append(dict(r, img=Image.open(cut / f"{r['id']}-badge.jpg").convert('RGB'),
                        area=Image.open(cut / f"{r['id']}-area.jpg").convert('RGB')))
    cars = collections.defaultdict(set)
    for o in own:
        o['img'].thumbnail((320, 320))
        cars[o['make']].add(o['car'])
    public = []
    for f in sorted((work / 'public').rglob('*')):
        if f.suffix.lower() in ('.png', '.jpg', '.jpeg'):
            make = 'Mercedes-Benz' if f.parent.name == 'Benz' else f.parent.name
            public.append(dict(make=make, img=Image.open(f).convert('RGB')))
    taught = {m for m, c in cars.items() if len(c) >= 2} - NOT_TAUGHT | {p['make'] for p in public}
    classes = sorted(taught) + ['Other', 'None']
    # Whole cars go into one group, spread evenly within each make.
    group, shuffle, k = {}, random.Random(7), 0
    for make in sorted(cars):
        ids = sorted(cars[make])
        shuffle.shuffle(ids)
        for car in ids:
            group[car] = k % GROUPS
            k += 1
    for o in own:
        o['group'] = group[o['car']]
    return own, public, classes


def pad(im, n):
    s = n / max(im.size)
    im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.BILINEAR)
    out = Image.new('RGB', (n, n), GREY)
    out.paste(im, ((n - im.width) // 2, (n - im.height) // 2))
    return out


def vary_photo(im, r):
    """Low resolution, blur, light and colour."""
    if r.random() < .35:
        q = r.uniform(.12, .6)
        w, h = im.size
        im = im.resize((max(8, int(w * q)), max(8, int(h * q))), Image.BILINEAR).resize((w, h), Image.BILINEAR)
    if r.random() < .25:
        im = im.filter(ImageFilter.GaussianBlur(r.uniform(.3, 2)))
    for enhance, a in ((ImageEnhance.Brightness, .45), (ImageEnhance.Contrast, .45), (ImageEnhance.Color, .7)):
        im = enhance(im).enhance(r.uniform(1 - a, 1 + a))
    return im


def vary_badge(im, n, r):
    """A new viewing angle, zoom and tilt. Never mirrored: many badges are letters."""
    im = pad(im, n)
    d, z = n * .14, r.uniform(-.16, .14) * n

    def j():
        return r.uniform(-d, d)
    src = [(z + j(), z + j()), (n - z + j(), z + j()), (n - z + j(), n - z + j()), (z + j(), n - z + j())]
    a, b = [], []
    for (x, y), (u, v) in zip([(0, 0), (n, 0), (n, n), (0, n)], src):
        a += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]
        b += [u, v]
    im = im.transform((n, n), Image.PERSPECTIVE, list(np.linalg.solve(np.array(a), np.array(b))), Image.BILINEAR, fillcolor=GREY)
    return vary_photo(im.rotate(r.uniform(-14, 14), Image.BILINEAR, fillcolor=GREY), r)


def search_area(o):
    """The design's search area, 1.5 plate widths wide and centred, with the badge's box inside it."""
    a, b = o['area'], o['box']
    x0 = a.width * .125
    return a.crop((int(x0), 0, int(a.width - x0), a.height)), [b[0] - x0, b[1], b[2] - x0, b[3]]


def place(area, box, s=None, dx=0, dy=0):
    """Fit a search area to the finder's input: plate end at the bottom, grey where the photo ends."""
    s = s or FINDER_W / area.width
    im = area.resize((int(area.width * s), int(area.height * s)), Image.BILINEAR)
    out = Image.new('RGB', (FINDER_W, FINDER_H), GREY)
    x, y = int((FINDER_W - im.width) / 2 + dx), int(FINDER_H - im.height + dy)
    out.paste(im, (x, y))
    return out, [box[0] * s + x, box[1] * s + y, box[2] * s + x, box[3] * s + y], s, x, y


def namer(model, classes, pretrained=False):
    if model == 'small':
        m = mobilenet_v3_small(weights=MobileNet_V3_Small_Weights.DEFAULT if pretrained else None)
    else:
        m = mobilenet_v3_large(weights=MobileNet_V3_Large_Weights.DEFAULT if pretrained else None)
    m.classifier = nn.Sequential(nn.Dropout(.3), nn.Linear(m.classifier[0].in_features, len(classes)))
    return m


class Finder(nn.Module):
    """For each 8-pixel square: how likely it is the badge's centre, and the badge's width and height."""

    def __init__(self, pretrained=False):
        super().__init__()
        f = mobilenet_v3_small(weights=MobileNet_V3_Small_Weights.DEFAULT if pretrained else None).features
        self.a, self.b, self.c = f[:4], f[4:9], f[9:12]
        self.p8, self.p16, self.p32 = nn.Conv2d(24, 48, 1), nn.Conv2d(48, 48, 1), nn.Conv2d(96, 48, 1)
        self.h = nn.Sequential(nn.Conv2d(48, 48, 3, padding=1), nn.BatchNorm2d(48), nn.ReLU(), nn.Conv2d(48, 3, 1))
        self.h[-1].bias.data[0] = -4

    def forward(self, x):
        a = self.a(x)
        b = self.b(a)
        c = self.c(b)
        q = self.p16(b) + F.interpolate(self.p32(c), size=b.shape[2:], mode='nearest')
        return self.h(self.p8(a) + F.interpolate(q, size=a.shape[2:], mode='nearest'))


def find(finder, area, box):
    """The best badge box in a search area, in the area's own pixels, and its confidence."""
    im, _, s, x, y = place(area, box)
    with torch.no_grad():
        p = finder(tensor(im)[None])[0]
    score = p[0].sigmoid()
    row, col = divmod(int(score.argmax()), FINDER_W // 8)
    w, h = (p[1:, row, col].exp() * 8).tolist()
    cx, cy = (col + .5) * 8, (row + .5) * 8
    return [(cx - w / 2 - x) / s, (cy - h / 2 - y) / s, (cx + w / 2 - x) / s, (cy + h / 2 - y) / s], float(score.max())


def name(model, im, classes):
    with torch.no_grad():
        p = model(tensor(pad(im, NAMER_SIZE))[None]).softmax(1)[0]
    return classes[int(p.argmax())], float(p.max())
