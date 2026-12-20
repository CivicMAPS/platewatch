import { describe, expect, it } from 'vitest';
import { GEOMETRY_CONTRACT } from '../src/lib/geometryImport';
import {
  accuracyRadius, patrolFocus, patrolPosition, assignedZoneId, currentZoneId, frameAround, headingLabel, inZone, orderAlong, PIN_CLASSES, pinState, segmentStatus,
  lineWithin, usableHeading, within, ZONE_STYLES, zonePaths, zonesFromFile, zoneState, zoneStatus,
} from '../src/lib/patrolMap';
import { at, r2P, timed } from './fixtures';

// Synthetic zones near Albert Park (not council data).
const LAT0 = -37.845, LNG0 = 144.95;
const M_LAT = 1 / 111_320, M_LNG = 1 / (111_320 * Math.cos((LAT0 * Math.PI) / 180));
const pt = (x: number, y: number): [number, number] => [LNG0 + x * M_LNG, LAT0 + y * M_LAT];
const box = (x0: number, y0: number, x1: number, y1: number) => [pt(x0, y0), pt(x1, y0), pt(x1, y1), pt(x0, y1), pt(x0, y0)];
const here = (x: number, y: number) => ({ lat: LAT0 + y * M_LAT, lng: LNG0 + x * M_LNG });
const file = (features: unknown[]) => ({
  type: 'FeatureCollection',
  civicmaps: { contract: GEOMETRY_CONTRACT, version: 1, dataset: 'zones', council: 'copp', source: { kind: 'owner-polygons', name: 'Synthetic' } },
  features,
});
const zone = (id: string, code: string, rings: unknown, scheme = 'patrol', displayName?: string) => ({
  type: 'Feature', id, geometry: { type: 'Polygon', coordinates: rings },
  properties: { zoneId: `copp-${scheme}-${code.toLowerCase()}`, scheme, code, ...(displayName ? { displayName } : {}) },
});
const zones = zonesFromFile(file([
  zone('z10', '10', [box(0, 0, 100, 100)], 'patrol', 'South Melbourne'),
  zone('z11', '11', [box(100, 0, 200, 100)]),
  zone('r25', 'RPA-25', [box(0, 100, 100, 200)], 'rpa'),
]), 'copp');

describe('zones (D42, D43)', () => {
  it('uses the preview officer-map values: own zone outline only, selected 0.18, current 0.10, others 0.06', () => {
    expect(ZONE_STYLES.assigned).toMatchObject({ fillOpacity: 0, strokeWeight: 5, strokeOpacity: 1 });
    expect(ZONE_STYLES.selected).toMatchObject({ fillOpacity: 0.18, strokeWeight: 4, strokeOpacity: 0.95 });
    expect(ZONE_STYLES.current).toMatchObject({ fillOpacity: 0.1, strokeWeight: 3, strokeOpacity: 0.95 });
    expect(ZONE_STYLES.other).toMatchObject({ fillOpacity: 0.06, strokeWeight: 2, strokeOpacity: 0.9 });
  });

  it('own zone wins over selected and current; then selected; then current', () => {
    const ids = { assigned: 'z10', selected: 'z10', current: 'z10' };
    expect(zoneState('z10', ids)).toBe('assigned');
    expect(zoneState('z11', { assigned: 'z10', selected: 'z11', current: 'z11' })).toBe('selected');
    expect(zoneState('z11', { assigned: 'z10', current: 'z11' })).toBe('current');
    expect(zoneState('r25', ids)).toBe('other');
  });

  it('loads only a file that passes the contract; anything else shows no zones (dark until the files arrive)', () => {
    expect(zones.map((z) => z.id)).toEqual(['z10', 'z11', 'r25']);
    expect(zonesFromFile(null)).toEqual([]);
    expect(zonesFromFile({ type: 'FeatureCollection', features: [] })).toEqual([]);
    expect(zonesFromFile(file([zone('z10', '10', [box(0, 0, 100, 100)]), zone('bad', '12', [[pt(0, 0), pt(1, 1)]])]))).toEqual([]);
    expect(zonesFromFile(file([zone('z10', '10', [box(0, 0, 100, 100)])]), 'com')).toEqual([]); // another council's file
  });

  it("finds the officer's assigned zone from the patrol area (zone or RPA), and the zone they stand in", () => {
    expect(assignedZoneId(zones, { type: 'patrol_zone', value: ' 10 ' })).toBe('z10');
    expect(assignedZoneId(zones, { type: 'rpa', value: 'rpa-25' })).toBe('r25');
    expect(assignedZoneId(zones, { type: 'rpa', value: '25' })).toBe('r25'); // as the server stores it
    expect(assignedZoneId(zones, { type: 'patrol_zone', value: '25' })).toBeNull();
    expect(assignedZoneId(zones, { type: 'patrol_zone', value: 'RPA-25' })).toBeNull(); // wrong scheme
    expect(assignedZoneId(zones, null)).toBeNull();
    expect(currentZoneId(zones, here(50, 50))).toBe('z10');
    expect(currentZoneId(zones, here(100, 50))).toBeNull(); // on the shared edge: no guess
    expect(currentZoneId(zones, here(500, 500))).toBeNull();
    expect(currentZoneId([], here(50, 50))).toBeNull();
  });

  it('matches a list to an RPA by its RPA and to a patrol zone by its patrol zone', () => {
    const [z10, , r25] = zones;
    expect(inZone({ patrolZone: '10' }, z10!)).toBe(true);
    expect(inZone({ patrolZoneName: 'South Melbourne' }, z10!)).toBe(true);
    expect(inZone({ patrolZone: '25', rpa: '10' }, z10!)).toBe(false); // the RPA is not the patrol zone
    expect(inZone({ rpa: '25' }, r25!)).toBe(true);
    expect(inZone({ rpa: 'RPA 25' }, r25!)).toBe(true);
    expect(inZone({ patrolZone: 'RPA-25' }, r25!)).toBe(false); // a patrol zone with the same code is not the RPA
    expect(inZone({}, r25!)).toBe(false);
  });

  it('resolves within one scheme: an RPA inside a patrol zone is not an overlap', () => {
    const nested = zonesFromFile(file([
      zone('z10', '10', [box(0, 0, 200, 200)]),
      zone('r25', 'RPA-25', [box(50, 50, 150, 150)], 'rpa'),
    ]), 'copp');
    expect(nested).toHaveLength(2);
    expect(currentZoneId(nested, here(100, 100))).toBe('z10');
    expect(currentZoneId(nested, here(100, 100), 'patrol')).toBe('z10');
    expect(currentZoneId(nested, here(100, 100), 'rpa')).toBe('r25');
    expect(currentZoneId(nested, here(20, 20), 'rpa')).toBeNull();
    expect(zoneStatus(nested, assignedZoneId(nested, { type: 'patrol_zone', value: '10' }), currentZoneId(nested, here(100, 100)))).toEqual({ kind: 'assigned', label: 'Assigned zone' });
  });

  it('the zone pill: nothing with no zones; assigned, in another zone, or out of the assigned one', () => {
    expect(zoneStatus([], 'z10', 'z10')).toEqual({ kind: 'none' });
    expect(zoneStatus(zones, 'z10', 'z10')).toEqual({ kind: 'assigned', label: 'Assigned zone' });
    expect(zoneStatus(zones, 'z10', 'z11')).toEqual({ kind: 'in', label: 'In 11' });
    expect(zoneStatus(zones, 'z10', null)).toEqual({ kind: 'out', label: 'Out of South Melbourne' });
    expect(zoneStatus(zones, null, null)).toEqual({ kind: 'none' });
  });

  it('gives Google Maps paths in lat/lng', () => {
    const [ring] = zonePaths(zones[0]!);
    expect(ring).toHaveLength(5);
    expect(ring![0]!.lat).toBeCloseTo(LAT0, 9);
    expect(ring![0]!.lng).toBeCloseTo(LNG0, 9);
  });
});

describe('own marker (D44, 4f.2)', () => {
  it('caps the accuracy circle at 60 m and draws none without a fix', () => {
    expect(accuracyRadius(8)).toBe(8);
    expect(accuracyRadius(250)).toBe(60);
    expect([accuracyRadius(null), accuracyRadius(Number.NaN), accuracyRadius(0)]).toEqual([0, 0, 0]);
  });

  it('labels the heading in eight directions and ignores a missing heading', () => {
    expect([0, 44, 46, 90, 135, 180, 225, 270, 315, 359, -45, 720].map(headingLabel)).toEqual(['N', 'NE', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NW', 'N']);
    expect([usableHeading(null), usableHeading(Number.NaN), usableHeading(-90), usableHeading(400)]).toEqual([null, null, 270, 40]);
  });
});

describe('segment lines', () => {
  const tue = (h: number, m = 0) => at(2026, 12, 15, h, m);
  it('colours a kerb by what is in force now', () => {
    const l = timed({ restrictions: [r2P()] });
    expect(segmentStatus(l, tue(10))).toBe('in_force');
    expect(segmentStatus(l, tue(20))).toBe('not_in_force');
    const pz = timed({ restrictions: [], untimedControls: [{ control: 'permit_zone', description: 'Permit zone', days: [2], allDay: true, startTime: '', endTime: '' } as never] });
    expect(segmentStatus(pz, tue(20))).toBe('permit_zone');
  });

  it('orders bay points along the street so the line never zigzags', () => {
    const pts = [here(30, 0), here(0, 0), here(90, 1), here(60, 0)];
    expect(orderAlong(pts).map((p) => Math.round((p.lng - LNG0) / M_LNG))).toEqual([0, 30, 60, 90]);
    expect(orderAlong([here(5, 5)])).toHaveLength(1);
  });
});

describe('timing pins (4f.4, D45)', () => {
  const now = at(2026, 12, 15, 10, 0);
  const obs = (patch = {}) => ({ status: 'active' as const, allowanceEndsAt: now + 60 * 60_000, windowEndsAt: now + 8 * 3_600_000, paymentOnly: false, ...patch });
  it('running, urgent inside the alarm lead time, lapsed after the allowance; none once closed or the period ends', () => {
    expect(pinState(obs(), now, 15)).toBe('running');
    expect(pinState(obs({ allowanceEndsAt: now + 15 * 60_000 }), now, 15)).toBe('urgent');
    expect(pinState(obs({ allowanceEndsAt: now + 15 * 60_000 }), now, 10)).toBe('running');
    expect(pinState(obs({ allowanceEndsAt: now - 1 }), now, 15)).toBe('lapsed');
    expect(pinState(obs({ status: 'closed' }), now, 15)).toBeNull();
    expect(pinState(obs({ windowEndsAt: now }), now, 15)).toBeNull();
    expect(pinState(obs({ paymentOnly: true, allowanceEndsAt: now + 60_000 }), now, 15)).toBe('running');
  });

  it('never draws a pin solid red: a lapsed pin is a red outline with a white centre', () => {
    expect(PIN_CLASSES.lapsed).toContain('bg-white');
    expect(PIN_CLASSES.lapsed).toContain('border-emergency');
    expect(Object.values(PIN_CLASSES).some((c) => /bg-emergency/.test(c))).toBe(false);
  });
});

describe('offline frame', () => {
  it('frames about 200 m around the officer and keeps nearby things', () => {
    const [sw, ne] = frameAround(here(0, 0));
    expect((ne.lat - sw.lat) / M_LAT).toBeCloseTo(400, 0);
    expect(within(here(150, 0), here(0, 0), 200)).toBe(true);
    expect(within(here(250, 0), here(0, 0), 200)).toBe(false);
  });

  it('keeps a long line that passes the officer even when both ends are far away', () => {
    const line = [here(-1000, 50), here(1000, 50)];
    expect(line.some((q) => within(q, here(0, 0), 400))).toBe(false);
    expect(lineWithin(line, here(0, 0), 400)).toBe(true);
    expect(lineWithin([here(-1000, 500), here(1000, 500)], here(0, 0), 400)).toBe(false);
    expect(lineWithin([here(600, 0), here(1000, 0)], here(0, 0), 400)).toBe(false); // the nearest point is the end
    expect(lineWithin([here(100, 0)], here(0, 0), 400)).toBe(true);
    expect(lineWithin([], here(0, 0), 400)).toBe(false);
  });
});

describe('patrol location status', () => {
  it('distinguishes last known and future points from live positions', () => {
    const fix = { latitude: LAT0, longitude: LNG0, accuracy: 4.2, altitude: null, altitudeAccuracy: null, speed: null, heading: null, timestamp: 1000 };
    const state = { status: 'fix', fix } as const;
    expect(patrolPosition(state, 16000)).toEqual({ live: true, label: 'GPS ±5 m' });
    expect(patrolPosition(state, 16001).live).toBe(false);
    expect(patrolPosition(state, 999).live).toBe(false);
  });

  it('never treats a failed or pending watch as live', () => {
    for (const status of ['searching', 'denied', 'error', 'unsupported'] as const) {
      expect(patrolPosition({ status, message: '' }, 0).live).toBe(false);
    }
  });
});

it('lets work beyond the incident frame take focus until recentring', () => {
  const alert = here(0, 0);
  const stop = here(800, 0);
  expect(patrolFocus(false, undefined, alert)).toEqual(alert);
  expect(within(stop, alert, 400)).toBe(false);
  const centre = patrolFocus(false, stop, alert);
  expect(centre).toEqual(stop);
  expect(within(stop, centre!, 400)).toBe(true);
  expect(patrolFocus(false, stop, here(10, 0))).toEqual(stop);
  expect(patrolFocus(true, undefined, alert)).toBeUndefined();
});

it('keeps a panned centre on return and releases it when following GPS', () => {
  const panned = here(800, 0);
  const initial = here(0, 0);
  expect(patrolFocus(false, panned, initial)).toEqual(panned);
  expect(patrolFocus(true, panned, initial)).toBeUndefined();
});

// Owner 18/12/2026: both sides of a block placed on the centre line are drawn as two lines.
import { besideKerb, SIDE_OFFSET_M } from '../src/lib/patrolMap';
describe('besideKerb', () => {
  const pts = [{ lat: -37.86, lng: 144.98 }, { lat: -37.86, lng: 144.981 }];
  const metres = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
    Math.hypot((b.lat - a.lat) * 111_320, (b.lng - a.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180));
  it('moves a compass side towards that side, and leaves other sides as given', () => {
    const n = besideKerb(pts, 'north'), s = besideKerb(pts, 'south'), e = besideKerb(pts, 'east');
    expect(n[0]!.lat).toBeGreaterThan(pts[0]!.lat);
    expect(s[0]!.lat).toBeLessThan(pts[0]!.lat);
    expect(e[0]!.lng).toBeGreaterThan(pts[0]!.lng);
    expect(metres(pts[0]!, n[0]!)).toBeCloseTo(SIDE_OFFSET_M, 5);
    expect(metres(pts[0]!, e[0]!)).toBeCloseTo(SIDE_OFFSET_M, 5);
    expect(besideKerb(pts, 'both')).toEqual(pts);
    expect(besideKerb(pts, undefined)).toEqual(pts);
  });
});
