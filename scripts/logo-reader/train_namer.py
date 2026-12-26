"""Train the model that names a make from a badge, then test it on the group left out.

usage: python train_namer.py WORK GROUP [--model small|large] [--no-public]
"""
import collections
import json
import random

import torch
import torch.nn.functional as F

from common import NAMER_SIZE, load, name, namer, options, run_name, search_area, tensor, vary_badge

o = options(group=True)
torch.set_num_threads(1)
torch.manual_seed(1)
left_out = -1 if o.group == 'all' else int(o.group)
r = random.Random(left_out + 11)
own, public, classes = load(o.work)
index = {c: i for i, c in enumerate(classes)}
NONE = index['None']


def label(make):
    return index.get(make, index['Other'])


train = [p for p in own if p['group'] != left_out]
ours, theirs = collections.defaultdict(list), collections.defaultdict(list)
for p in train:
    ours[label(p['make'])].append(p['img'])
for p in [] if o.no_public else public:
    theirs[label(p['make'])].append(p['img'])
areas = [search_area(p) for p in train if 'area' in p]
known = [k for k in range(NONE) if ours[k] or theirs[k]]


def not_a_badge():
    a, b = r.choice(areas)
    for _ in range(50):
        w = r.uniform(.08, .45) * a.width
        h = w * r.uniform(.4, 1.2)
        x, y = r.uniform(0, a.width - w), r.uniform(0, max(1, a.height - h))
        iw, ih = min(x + w, b[2]) - max(x, b[0]), min(y + h, b[3]) - max(y, b[1])
        if iw <= 0 or ih <= 0 or iw * ih < .1 * (b[2] - b[0]) * (b[3] - b[1]):
            return a.crop((int(x), int(y), int(x + w), int(y + h)))
    return a.crop((0, 0, 40, 40))


def sample():
    k = r.choice(known + [NONE] * 3)
    if k == NONE:
        im = not_a_badge()
    elif theirs[k] and (not ours[k] or r.random() < .35):
        im = r.choice(theirs[k])
    else:
        im = r.choice(ours[k])
    return tensor(vary_badge(im, NAMER_SIZE, r)), k


model = namer(o.model, classes, pretrained=True)
steps, rates = o.steps or 700, [6e-4, 3e-3]
opt = torch.optim.AdamW([{'params': model.features.parameters(), 'lr': rates[0]},
                         {'params': model.classifier.parameters(), 'lr': rates[1]}], weight_decay=.02)
schedule = torch.optim.lr_scheduler.OneCycleLR(opt, rates, total_steps=steps, pct_start=.15)
model.train()
for step in range(steps):
    x, y = zip(*(sample() for _ in range(32)))
    loss = F.cross_entropy(model(torch.stack(x)), torch.tensor(y), label_smoothing=.05)
    opt.zero_grad()
    loss.backward()
    opt.step()
    schedule.step()
    if step % 100 == 0 or step == steps - 1:
        print(f'group {o.group} step {step} loss {loss.item():.3f}', flush=True)

model.eval()
out = o.work / 'out' / run_name(o, o.group)
torch.save(dict(weights=model.state_dict(), classes=classes), f'{out}.pt')
results = []
for p in own:
    if p['group'] == left_out:
        guess, sure = name(model, p['img'], classes)
        results.append(dict(id=p['id'], car=p['car'], make=p['make'], guess=guess, sure=sure))
with open(f'{out}.json', 'w') as f:
    json.dump(results, f)
