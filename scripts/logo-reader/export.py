"""Convert a trained finder and namer to the files the Android app runs (LiteRT).

usage: python export.py WORK GROUP OUT     (GROUP: all for the app, or a test group to check the conversion)

Needs litert-torch as well as requirements.txt. Writes finder.tflite, namer.tflite and makes.txt. Both
models take pixels as they are (0 to 255, RGB); the scaling and the final sigmoid, exponent and
softmax are inside. Weights are stored as 16-bit numbers, half the size.
"""
import sys
from pathlib import Path

import litert_torch
import torch
from litert_quantizer import algorithm_manager, qtyping, quantizer
from torch import nn

from common import FINDER_H, FINDER_W, MEAN, NAMER_SIZE, STD, Finder, namer, work_folder


class ForPhone(nn.Module):
    def __init__(self, model, finder):
        super().__init__()
        self.model, self.finder = model, finder
        self.register_buffer('mean', MEAN[None] * 255)
        self.register_buffer('std', STD[None] * 255)

    def forward(self, x):
        p = self.model((x.permute(0, 3, 1, 2) - self.mean) / self.std)
        if not self.finder:
            return p.softmax(1)
        # For each square: the confidence, then the badge's width and height in input pixels.
        return torch.cat([p[:, :1].sigmoid(), p[:, 1:].exp() * 8], 1).permute(0, 2, 3, 1)


def export(model, finder, shape, path):
    pixels = torch.rand(shape) * 255
    full = path.with_suffix('.full')
    litert_torch.convert(ForPhone(model.eval(), finder).eval(), (pixels,)).export(str(full))
    q = quantizer.Quantizer(str(full))
    for op in (qtyping.TFLOperationName.CONV_2D, qtyping.TFLOperationName.DEPTHWISE_CONV_2D, qtyping.TFLOperationName.FULLY_CONNECTED):
        q.add_weight_only_config('.*', op, num_bits=16, algorithm_key=algorithm_manager.AlgorithmName.FLOAT_CASTING)
    q.quantize().export_model(str(path), overwrite=True)
    full.unlink()
    print(f'{path.name}: {path.stat().st_size / 1e6:.2f} MB')


work, group, out = work_folder(sys.argv[1]), sys.argv[2], Path(sys.argv[3])
out.mkdir(parents=True, exist_ok=True)
finder = Finder()
finder.load_state_dict(torch.load(work / 'out' / f'finder-{group}.pt'))
saved = torch.load(work / 'out' / f'namer-small-{group}.pt')
names = namer('small', saved['classes'])
names.load_state_dict(saved['weights'])
export(finder, True, (1, FINDER_H, FINDER_W, 3), out / 'finder.tflite')
export(names, False, (1, NAMER_SIZE, NAMER_SIZE, 3), out / 'namer.tflite')
(out / 'makes.txt').write_text('\n'.join(saved['classes']) + '\n')
