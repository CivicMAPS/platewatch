"""Add up the five test groups: naming only, and the whole job from the full photo.

usage: python score.py WORK [--model small|large] [--no-public]
"""
import collections
import json

import torch

from common import FILL_AT, GROUPS, Finder, find, load, name, namer, options, run_name, search_area


def filled(x):
    return x['guess'] not in ('Other', 'None') and x['sure'] >= FILL_AT


def summary(title, results):
    f = [x for x in results if filled(x)]
    wrong = [x for x in f if x['guess'] != x['make']]
    print(f'{title}: filled in {len(f)} of {len(results)}, right {len(f) - len(wrong)}, wrong {len(wrong)}')
    for x in wrong:
        print(f"  {x['make']} read as {x['guess']} ({x['sure']:.0%})")


o = options(group=False)
own, _, _ = load(o.work)
out = o.work / 'out'
naming, whole, found = [], [], 0
for g in range(GROUPS):
    naming += json.loads((out / f'{run_name(o, g)}.json').read_text())
    saved = torch.load(out / f'{run_name(o, g)}.pt')
    model = namer(o.model, saved['classes'])
    model.load_state_dict(saved['weights'])
    model.eval()
    finder = Finder()
    finder.load_state_dict(torch.load(out / f'finder-{g}.pt'))
    finder.eval()
    for p in own:
        if p['group'] != g or 'area' not in p:
            continue
        area, box = search_area(p)
        b, _ = find(finder, area, box)
        cx, cy, w, h = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2, (b[2] - b[0]) * .6, (b[3] - b[1]) * .6
        found += box[0] <= cx <= box[2] and box[1] <= cy <= box[3]
        badge = area.crop((int(max(0, cx - w)), int(max(0, cy - h)), int(min(area.width, max(cx + w, 8))), int(min(area.height, max(cy + h, 8)))))
        guess, sure = name(model, badge, saved['classes'])
        whole.append(dict(make=p['make'], guess=guess, sure=sure))

summary('Naming only', naming)
print(f'Badge found: {found} of {len(whole)}')
summary('Whole job', whole)
print('\nNaming only, by make: cars, pictures, right, wrong, blank')
makes = collections.defaultdict(list)
for x in naming:
    makes[x['make']].append(x)
for make, xs in sorted(makes.items(), key=lambda m: (-len({x['car'] for x in m[1]}), m[0])):
    f = [x for x in xs if filled(x)]
    right = sum(x['guess'] == x['make'] for x in f)
    print(f"  {make}: {len({x['car'] for x in xs})}, {len(xs)}, {right}, {len(f) - right}, {len(xs) - len(f)}")
