import { describe, expect, it } from 'vitest';
import { permitZoneNow } from '../src/lib/listIndex';
import { distanceToPoints, formatDistance, geocodeKey, centrePoints, keepPointsIfSameSegment, kerbPoints, nearestFirst, roadReference, segmentNameKey, type GeocodeEntry, type RoadAxisRow } from '../src/lib/segmentPosition';
import type { PermitZoneList, TimedList, UntimedControl } from '../src/lib/types';

const pzControl = (days: UntimedControl['days'], allDay: boolean, startTime = '00:00', endTime = '24:00'): UntimedControl =>
  ({ control: 'permit_zone', label: 'Permit zone', days, allDay, startTime, endTime, description: '' });

const timed = (id: string, extra: Partial<TimedList> = {}): TimedList => ({
  type: 'timed', id, name: id, notes: '', createdAt: 0, updatedAt: 0, allowListIds: [],
  segment: { street: 'Ashley Street', fromStreet: 'Clarendon Street', toStreet: 'Halstead Street', side: 'north', suburb: 'South Melbourne' },
  restrictions: [{ id: 'r', code: '2P', description: '', limitMinutes: 120, graceMinutes: 0, days: [1, 2, 3, 4, 5], allDay: false, startTime: '08:00', endTime: '18:00' }],
  ...extra,
});

const permitZone = (id: string, extra: Partial<PermitZoneList> = {}): PermitZoneList => ({
  type: 'permit_zone', id, name: id, notes: '', createdAt: 0, updatedAt: 0, councilCode: 'copp', rpa: '12',
  segment: { street: 'Warde Street', fromStreet: 'Hallenstein Street', toStreet: 'Whitehall Street', side: 'east', suburb: 'Port Melbourne' },
  ...extra,
});

/** Local time: Tuesday 15/12/2026 22:00, Friday 11/12/2026 11:00. */
const tue2200 = new Date(2026, 11, 15, 22, 0).getTime();
const fri1100 = new Date(2026, 11, 11, 11, 0).getTime();

describe('PZ in force now (owner 11/12/2026)', () => {
  // "2P Mon-Fri 0800-1800, permit zone at all other times", as imported: weekday nights plus the weekend.
  const allOtherTimes = timed('2p-pz', { untimedControls: [pzControl([1, 2, 3, 4, 5], false, '18:00', '08:00'), pzControl([0, 6], true)] });

  it('shows a timed kerb while its "permit zone at all other times" period is in force (22:00 Tuesday)', () => {
    expect(permitZoneNow(allOtherTimes, tue2200)).toBe(true);
  });
  it('hides it while the timed rule applies instead (11:00 Friday)', () => {
    expect(permitZoneNow(allOtherTimes, fri1100)).toBe(false);
  });
  it('a permit zone at all times is always shown; a scheduled one only within its hours', () => {
    expect(permitZoneNow(permitZone('pz'), fri1100)).toBe(true);
    const scheduled = permitZone('pz-day', { schedule: [{ days: [1, 2, 3, 4, 5], allDay: false, startTime: '08:00', endTime: '18:00' }] });
    expect(permitZoneNow(scheduled, fri1100)).toBe(true);
    expect(permitZoneNow(scheduled, tue2200)).toBe(false);
  });
  it('a timed kerb with no permit zone rule, and other list types, are never shown', () => {
    expect(permitZoneNow(timed('plain'), tue2200)).toBe(false);
    expect(permitZoneNow({ type: 'hot', id: 'h', name: 'h', notes: '', createdAt: 0, updatedAt: 0, entries: [] } as never, tue2200)).toBe(false);
  });
});

describe('kerb positions and nearest first (owner 11/12/2026)', () => {
  const rows: RoadAxisRow[] = [
    ['20055', 'Collins Street', 'Swanston Street', 'Elizabeth Street', -37.8160, 144.9650, -37.8170, 144.9620],
    ['20056', 'Collins Street', 'Elizabeth Street', 'Queen Street', -37.8170, 144.9620, -37.8180, 144.9590],
  ];
  const ref = roadReference(rows);
  const none = new Map<string, GeocodeEntry>();

  it('bay positions win, then the road reference by segment ID, then by street and cross streets in either order', () => {
    const bays = timed('bays', { bayPoints: [{ bay: 1, lat: -37.9, lng: 144.9 }], roadSegmentId: '20055' });
    expect(kerbPoints(bays, ref, none)).toEqual([{ lat: -37.9, lng: 144.9 }]);
    // The centre line for the side of the street skips bay positions (Codex, PR 118).
    expect(centrePoints(bays, ref, none)).toEqual(kerbPoints(timed('axis', { roadSegmentId: '20055' }), ref, none));
    expect(centrePoints(bays, ref, none)).not.toEqual(kerbPoints(bays, ref, none));
    expect(kerbPoints(timed('id', { roadSegmentId: '20056' }), ref, none)).toEqual([{ lat: -37.817, lng: 144.962 }, { lat: -37.818, lng: 144.959 }]);
    const byName = timed('name', { segment: { street: 'Collins St', fromStreet: 'Elizabeth St', toStreet: 'Swanston St', side: 'south', suburb: 'Melbourne' } });
    expect(kerbPoints(byName, ref, none)?.[0]).toEqual({ lat: -37.816, lng: 144.965 });
    const imported = permitZone('com-pz', { externalId: 'com-20055:north:all' });
    expect(kerbPoints(imported, ref, none)?.[0]).toEqual({ lat: -37.816, lng: 144.965 });
  });

  it("a segment's published points (owner 18/12/2026) come after bay positions and before the road reference and geocodes", () => {
    const pts = [{ lat: -37.8312, lng: 144.9581 }, { lat: -37.8318, lng: 144.9562 }];
    const placed = timed('placed', { roadSegmentId: '20055', segment: { ...timed('x').segment, points: pts } });
    const cache = new Map<string, GeocodeEntry>([[geocodeKey(placed.segment), { points: [{ lat: -37.9, lng: 145 }], at: 0 }]]);
    expect(kerbPoints(placed, ref, cache)).toEqual(pts);
    expect(kerbPoints(permitZone('pz-placed', { segment: { ...permitZone('y').segment, points: [pts[0]!] } }), null, none)).toEqual([pts[0]]);
    expect(kerbPoints({ ...placed, bayPoints: [{ bay: 1, lat: -37.7, lng: 144.9 }] }, ref, none)).toEqual([{ lat: -37.7, lng: 144.9 }]);
    // Malformed points are ignored, so the kerb falls back as before.
    const broken = timed('broken', { segment: { ...timed('z').segment, points: [{ lat: Number.NaN, lng: 144.9 }, { lat: 0, lng: 0 }] } });
    expect(kerbPoints(broken, ref, none)).toBeNull();
  });

  it('an edit that changes the street or a cross street drops the points; other edits keep them', () => {
    const seg = { ...timed('e').segment, points: [{ lat: -37.83, lng: 144.95 }] };
    const placed = segmentNameKey(seg.street, seg.fromStreet, seg.toStreet);
    expect(keepPointsIfSameSegment({ ...seg, side: 'south' as const }, placed).points).toEqual(seg.points);
    expect(keepPointsIfSameSegment({ ...seg, fromStreet: 'Halstead St', toStreet: 'Clarendon St' }, placed).points).toEqual(seg.points);
    expect('points' in keepPointsIfSameSegment({ ...seg, toStreet: 'Moray Street' }, placed)).toBe(false);
  });

  it('with published points, a whole council orders nearest first with no lookups', () => {
    const at = (id: string, lat: number, lng: number) => timed(id, { segment: { ...timed(id).segment, points: [{ lat, lng }] } });
    const lists = [at('far', -37.86, 144.98), at('near', -37.8315, 144.957), at('mid', -37.84, 144.96)];
    const ranked = nearestFirst(lists, { lat: -37.8314, lng: 144.9571 }, (l) => kerbPoints(l, null, none));
    expect(ranked.map((r) => r.item.id)).toEqual(['near', 'mid', 'far']);
    expect(ranked[0]!.distanceM).toBeLessThan(20);
  });

  it('falls back to a cached geocode; a miss or nothing cached leaves the kerb without a position', () => {
    const l = timed('geo');
    expect(kerbPoints(l, ref, none)).toBeNull();
    const cache = new Map<string, GeocodeEntry>([[geocodeKey(l.segment), { points: [{ lat: -37.83, lng: 144.95 }], at: 0 }]]);
    expect(kerbPoints(l, ref, cache)).toEqual([{ lat: -37.83, lng: 144.95 }]);
    expect(kerbPoints(l, ref, new Map([[geocodeKey(l.segment), { miss: true, at: 0 }]]))).toBeNull();
  });

  it('names match with abbreviations and either order of cross streets', () => {
    expect(segmentNameKey('Collins St', 'Swanston St', 'Elizabeth St')).toBe(segmentNameKey('collins street', 'Elizabeth Street', 'Swanston Street'));
  });

  it('distance is to the nearest point of the segment line, not its ends', () => {
    const line = [{ lat: -37.816, lng: 144.960 }, { lat: -37.816, lng: 144.970 }];
    expect(distanceToPoints({ lat: -37.8169, lng: 144.965 }, line)).toBeCloseTo(100, -1);
    expect(distanceToPoints({ lat: -37.816, lng: 144.975 }, line)).toBeCloseTo(440, -1);
  });

  it('orders nearest first; kerbs without a position keep their order at the end; no fix changes nothing', () => {
    const pts: Record<string, { lat: number; lng: number }[] | null> = { far: [{ lat: -37.83, lng: 144.96 }], near: [{ lat: -37.8161, lng: 144.9651 }], unknown: null, mid: [{ lat: -37.82, lng: 144.96 }] };
    const items = ['far', 'unknown', 'near', 'mid'];
    const here = { lat: -37.816, lng: 144.965 };
    expect(nearestFirst(items, here, (k) => pts[k]!).map((r) => r.item)).toEqual(['near', 'mid', 'far', 'unknown']);
    expect(nearestFirst(items, here, (k) => pts[k]!).find((r) => r.item === 'unknown')!.distanceM).toBeNull();
    expect(nearestFirst(items, null, (k) => pts[k]!).map((r) => r.item)).toEqual(items);
  });

  it('formats distance for a row', () => {
    expect([formatDistance(4), formatDistance(118), formatDistance(1234), formatDistance(15_600)]).toEqual(['10 m', '120 m', '1.2 km', '16 km']);
  });

  it('the bundled City of Melbourne road reference has every segment with an axis', async () => {
    const { readFileSync } = await import('node:fs');
    const j = JSON.parse(readFileSync('public/geo/com-road-axes.json', 'utf8')) as { segments: RoadAxisRow[] };
    expect(j.segments.length).toBe(3974);
    expect(roadReference(j.segments).byId.get('10714')?.street).toBe('Banana Alley');
  });
});
