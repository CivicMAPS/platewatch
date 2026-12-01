"""Merge COPP RPA-25 street segments with kerbside restriction observations into one
PlateWatch timed-segments CSV (templates/platewatch-timed-segments-template.csv columns).

Nothing is guessed: days, start and end stay blank and time-limited rows stay
restrictions_status=pending_field_capture until the signs are surveyed. Each kerb
observation keeps its map label as sign_code and its limit in limit_minutes, so a row
becomes enforceable by filling days/start/end and setting restrictions_status=supplied.

PZ kerbs follow the owner direction of 30/11/2026: a permit zone is parking for the
area's permit holders only, at all times unless the signs split it by time period. They
are supplied with blank days (every day, all times) and the area's permit holders as the
exception; the field survey still checks each sign for a time split.

usage: python3 -I scripts/merge-segment-restrictions.py SEGMENTS.csv RESTRICTIONS.csv OUT.csv
"""
import csv
import re
import sys
from collections import defaultdict

seg_path, res_path, out_path = sys.argv[1:4]
segments = list(csv.DictReader(open(seg_path, newline='', encoding='utf-8')))
header = list(segments[0].keys())
restrictions = list(csv.DictReader(open(res_path, newline='', encoding='utf-8')))

by_parent = defaultdict(list)
for r in restrictions:
    by_parent[r['parent_segment_id']].append(r)

OPPOSITE = {'north': 'south', 'south': 'north', 'east': 'west', 'west': 'east'}
# Map label -> PlateWatch sign code (parseSign reads 1P, 1/2P, 2 1/2P, PZ ...).
CONTROL = {'time_limit': 'time_limit', 'permit_zone': 'permit_zone'}


def slug(s):
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


rows, stats = [], defaultdict(int)
for seg in segments:
    obs = by_parent.get(seg['segment_id'], [])
    if not obs:
        rows.append(dict(seg))  # unsurveyed: kept as the whole-segment pending row
        stats['segments_without_observations'] += 1
        continue
    stats['segments_with_observations'] += 1
    sides_seen = set()
    for r in obs:
        num = r['observation_id'].rsplit(':', 1)[-1]
        side = r['kerb_side'] if r['kerb_side'] in OPPOSITE else seg['side']
        sides_seen.add(side)
        label = r['map_label'].strip()
        control = CONTROL.get(r['control_interpreted_from_map'], '')
        notes = [
            f"Map label: {label or 'unreadable'} ({r['control_interpreted_from_map']}); evidence {r['evidence_status']}.",
            f"IntraMaps {r['source_images']}." if r['source_images'] else '',
            '' if r['kerb_side'] in OPPOSITE else f"Kerb side not confirmed on the map (source: {r['kerb_side']}).",
            r['notes'],
            'Days, hours and exceptions not yet supplied.',
        ]
        pz = control == 'permit_zone'
        if pz:
            notes.insert(-1, 'PZ: permit holders only at all times (owner direction 30/11/2026); check the sign for a time split.')
            notes[-1] = 'Days and hours: all times unless the sign splits them.'
        row = dict(seg)
        row.update({
            'part_id': f"{slug(side)}-{num}",
            'side': side,
            'part_from': r['map_start_reference'],
            'part_to': r['map_end_reference'],
            'restrictions_status': 'supplied' if pz else 'pending_field_capture',
            'control': control,
            'sign_code': label if control else '',
            'limit_minutes': r['map_limit_minutes'] if control == 'time_limit' else '',
            'days': r['operating_days'], 'start': r['operating_start'], 'end': r['operating_end'],
            'exceptions': r['permit_exceptions'] or (f"RPA {seg['permit_area']} permit holders" if pz and seg['permit_area'] else ''),
            'paystay_zones': r['payment_area_or_meter'] or seg['paystay_zones'],
            'list_name': f"{seg['list_name']} | {side.capitalize()} {r['map_start_reference']} to {r['map_end_reference']}",
            'notes': ' '.join(n for n in notes if n),
        })
        rows.append(row)
        stats['observation_rows'] += 1
        if not control:
            stats['rows_without_control (' + (label or 'unreadable') + ')'] += 1
    # A kerb the observations do not cover stays as a pending whole-kerb row.
    for side in sorted(sides_seen):
        other = OPPOSITE.get(side)
        if seg['side'] == 'both' and other and other not in sides_seen:
            row = dict(seg)
            row.update({'part_id': 'all', 'side': other, 'list_name': f"{seg['list_name']} | {other.capitalize()} kerb",
                        'notes': f"No map observation for the {other} kerb. " + seg['notes']})
            rows.append(row)
            sides_seen.add(other)
            stats['uncovered_kerb_rows'] += 1

with open(out_path, 'w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=header)
    w.writeheader()
    w.writerows(rows)

print(f'rows written: {len(rows)}')
for k, v in sorted(stats.items()):
    print(f'  {k}: {v}')
