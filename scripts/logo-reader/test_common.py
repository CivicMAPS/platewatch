"""usage: python scripts/logo-reader/test_common.py"""
import csv
import json
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from common import load


class SameCar(unittest.TestCase):
    def test_a_car_in_both_photo_sources_is_one_car_in_one_group(self):
        with tempfile.TemporaryDirectory() as folder:
            work = Path(folder)
            cut = work / 'out' / 'cut'
            for d in (work / 'badges', work / 'public', cut):
                d.mkdir(parents=True)
            image = Image.new('RGB', (40, 40))
            image.save(work / 'badges' / 'badge.jpg')
            cars = [f'car-{i}' for i in range(7)]
            with open(work / 'badges' / 'manifest.csv', 'w', newline='') as f:
                rows = csv.writer(f)
                rows.writerow(['id', 'group', 'make', 'file'])
                rows.writerows([i, car, 'Kia', 'badge.jpg'] for i, car in enumerate(cars))
                rows.writerow([7, 'only-saab', 'Saab', 'badge.jpg'])
            photos = [dict(id=f'f{i}', car=car, make='Kia', box=[0, 0, 9, 9], offset=0) for i, car in enumerate(cars)]
            photos.append(dict(id='f7', car='only-saab', make='Saab', box=[0, 0, 9, 9], offset=0))
            (cut / 'photos.json').write_text(json.dumps(photos))
            for p in photos:
                image.save(cut / f"{p['id']}-badge.jpg")
                image.save(cut / f"{p['id']}-area.jpg")

            own, _, classes = load(work)

            groups = {}
            for p in own:
                groups.setdefault(p['car'], set()).add(p['group'])
            self.assertEqual(sorted(groups), sorted(cars + ['only-saab']))
            self.assertTrue(all(len(g) == 1 for g in groups.values()))
            # One Saab seen in both sources is still one car, too few to teach the make.
            self.assertIn('Kia', classes)
            self.assertNotIn('Saab', classes)


if __name__ == '__main__':
    unittest.main()
