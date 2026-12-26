"""Train the model that finds the badge above the plate, leaving one group out.

usage: python train_finder.py WORK GROUP
"""
import math
import random

import torch
import torch.nn.functional as F
from PIL import Image, ImageDraw, ImageFilter

from common import FINDER_H, FINDER_W, GREY, Finder, load, options, place, search_area, tensor, vary_photo

o = options(group=True)
torch.set_num_threads(1)
torch.manual_seed(2)
left_out = -1 if o.group == 'all' else int(o.group)
r = random.Random(left_out + 31)
own, _, _ = load(o.work)
train = [p for p in own if p['group'] != left_out]
areas = [search_area(p) for p in train if 'area' in p and abs(p['offset']) < .7]
badges = [p['img'] for p in train]
H, W = FINDER_H // 8, FINDER_W // 8


def swap_badge(im, b):
    """Paste another training badge over this one, so the finder does not learn particular cars."""
    g, bw, bh = r.choice(badges), b[2] - b[0], b[3] - b[1]
    k = max(r.uniform(.9, 1.3) * math.sqrt(bw * bh / (g.width * g.height)), 14 / min(g.size))
    g = vary_photo(g.resize((max(12, int(g.width * k)), max(12, int(g.height * k))), Image.BILINEAR), r)
    cx, cy = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
    mask = Image.new('L', g.size, 0)
    ImageDraw.Draw(mask).ellipse([1, 1, g.width - 2, g.height - 2], fill=255)
    im.paste(g, (int(cx - g.width / 2), int(cy - g.height / 2)), mask.filter(ImageFilter.GaussianBlur(1.5)))
    return [cx - g.width * .45, cy - g.height * .45, cx + g.width * .45, cy + g.height * .45]


def sample():
    a, b = r.choice(areas)
    im, b, *_ = place(a, b, FINDER_W / a.width * r.uniform(.8, 1.25), r.uniform(-30, 30), r.uniform(-40, 25))
    if r.random() < .5:
        b = swap_badge(im, b)
    angle = r.uniform(-9, 9)
    im = vary_photo(im.rotate(angle, Image.BILINEAR, fillcolor=GREY), r)
    t = math.radians(angle)
    dx, dy = (b[0] + b[2]) / 2 - FINDER_W / 2, (b[1] + b[3]) / 2 - FINDER_H / 2
    cx, cy = dx * math.cos(t) + dy * math.sin(t) + FINDER_W / 2, -dx * math.sin(t) + dy * math.cos(t) + FINDER_H / 2
    w, h = b[2] - b[0], b[3] - b[1]
    heat = torch.zeros(H, W)
    if 0 <= cx < FINDER_W and 0 <= cy < FINDER_H:
        yy, xx = torch.meshgrid(torch.arange(H), torch.arange(W), indexing='ij')
        spread = max(.8, min(w, h) / 8 / 5)
        heat = torch.exp(-((xx - int(cx / 8)) ** 2 + (yy - int(cy / 8)) ** 2) / (2 * spread * spread))
    return tensor(im), heat, torch.tensor([math.log(w / 8), math.log(h / 8)])


def heat_loss(guess, heat):
    p = guess.sigmoid().clamp(1e-4, 1 - 1e-4)
    centre = (heat > .999).float()
    return -(centre * (1 - p) ** 2 * p.log() + (1 - centre) * (1 - heat) ** 4 * p ** 2 * (1 - p).log()).sum() / max(1, centre.sum())


model = Finder(pretrained=True)
steps = o.steps or 330
opt = torch.optim.AdamW(model.parameters(), lr=1.5e-3, weight_decay=.01)
schedule = torch.optim.lr_scheduler.OneCycleLR(opt, 1.5e-3, total_steps=steps, pct_start=.15)
model.train()
for step in range(steps):
    x, heat, size = (torch.stack(k) for k in zip(*(sample() for _ in range(8))))
    guess = model(x)
    centre = heat > .999
    loss = heat_loss(guess[:, 0], heat)
    if centre.any():
        loss = loss + F.l1_loss(guess[:, 1:].permute(0, 2, 3, 1)[centre], size[:, None, None].expand(-1, H, W, -1)[centre])
    opt.zero_grad()
    loss.backward()
    opt.step()
    schedule.step()
    if step % 50 == 0 or step == steps - 1:
        print(f'group {o.group} step {step} loss {loss.item():.2f}', flush=True)
torch.save(model.state_dict(), o.work / 'out' / f'finder-{o.group}.pt')
