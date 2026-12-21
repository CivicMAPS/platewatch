import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCsv } from '../src/lib/csv';
import {
  axesToImport, buildReport, catalogueFromSegmentCsv, findConflicts, GEOMETRY_CONTRACT, lineMidpoint, reportMarkdown, resolveZone,
  shapeGapM, validateGeometryImport, zonesOverlap, type CatalogueSegment, type SourceKind, type ValidatedImport, type ZoneFeature, type ZoneGeometry,
} from '../src/lib/geometryImport';
import type { RoadAxisRow } from '../src/lib/segmentPosition';

// Synthetic geometry near Albert Park (not council data). 1 m ≈ 0.00000898° of latitude and
// ≈ 0.0000114° of longitude here.
const LAT0 = -37.845, LNG0 = 144.95;
const M_LAT = 1 / 111_320, M_LNG = 1 / (111_320 * Math.cos((LAT0 * Math.PI) / 180));
/** [lng, lat] at x metres east and y metres north of the origin. */
const at = (x: number, y: number): [number, number] => [LNG0 + x * M_LNG, LAT0 + y * M_LAT];
/** A closed square ring, x0..x1 by y0..y1 metres. */
const box = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)];

const collection = (dataset: string, features: unknown[], kind: SourceKind = 'owner-polygons', extra: Record<string, unknown> = {}) => ({
  type: 'FeatureCollection',
  civicmaps: { contract: GEOMETRY_CONTRACT, version: 1, dataset, council: 'copp', source: { kind, name: `Synthetic ${kind}` } },
  features,
  ...extra,
});
const zone = (id: string, code: string, rings: unknown, scheme = 'patrol', displayName?: string) => ({
  type: 'Feature', id, geometry: { type: 'Polygon', coordinates: rings },
  properties: { zoneId: `copp-${scheme}-${code}`, scheme, code, ...(displayName ? { displayName } : {}) },
});
const seg = (id: string, segmentId: string, coords: unknown, props: Record<string, unknown> = {}) => ({
  type: 'Feature', id, geometry: { type: 'LineString', coordinates: coords },
  properties: { segmentId, street: 'Ashworth Street', fromStreet: 'Bleakhouse Lane', toStreet: 'Philipson Street', ...props },
});

const validate = (c: unknown, file = 'f.geojson') => validateGeometryImport(c, file, { council: 'copp' });
const codes = (c: unknown) => validate(c).issues.map((i) => i.code);

describe('validateGeometryImport: the file', () => {
  it('accepts a valid zones file', () => {
    const v = validate(collection('zones', [zone('z10', '10', [box(0, 0, 100, 100)], 'patrol', 'South Melbourne')]));
    expect(v.issues).toEqual([]);
    expect(v.meta).toMatchObject({ dataset: 'zones', council: 'copp', source: { kind: 'owner-polygons' } });
    expect(v.features[0]).toMatchObject({ id: 'z10', dataset: 'zones', properties: { zoneId: 'copp-patrol-10', displayName: 'South Melbourne' } });
  });

  it('rejects files that are not a contract FeatureCollection', () => {
    expect(codes({ type: 'Feature' })).toEqual(['not-a-feature-collection']);
    expect(codes({ type: 'FeatureCollection', features: [] })).toEqual(['metadata']);
    const c = collection('zones', [zone('z', '10', [box(0, 0, 10, 10)])]);
    expect(codes({ ...c, civicmaps: { ...c.civicmaps, contract: 'other' } })).toEqual(['metadata']);
    expect(codes({ ...c, civicmaps: { ...c.civicmaps, dataset: 'roads' } })).toEqual(['metadata']);
    expect(codes({ ...c, civicmaps: { ...c.civicmaps, source: { kind: 'internet', name: 'x' } } })).toEqual(['metadata']);
    expect(codes({ ...c, civicmaps: { ...c.civicmaps, secret: 1 } })).toEqual(['metadata']);
    expect(codes(collection('zones', []))).toEqual(['empty']);
  });

  it('rejects a file for another council', () => {
    const c = collection('zones', [zone('z', '10', [box(0, 0, 10, 10)])]);
    expect(codes({ ...c, civicmaps: { ...c.civicmaps, council: 'com' } })).toEqual(['council-mismatch']);
  });

  it('accepts only WGS84', () => {
    const z = [zone('z', '10', [box(0, 0, 10, 10)])];
    expect(codes(collection('zones', z, 'council-gis', { crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } } }))).toEqual([]);
    expect(codes(collection('zones', z, 'council-gis', { crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::28355' } } }))).toEqual(['crs-not-wgs84']);
  });
});

describe('validateGeometryImport: features', () => {
  const one = (f: unknown) => validate(collection('zones', [f])).issues.map((i) => i.code);

  it('rejects swapped or projected coordinates with a hint', () => {
    const swapped = validate(collection('zones', [zone('z', '10', [box(0, 0, 10, 10).map(([x, y]) => [y, x])])]));
    expect(swapped.issues[0]).toMatchObject({ code: 'invalid-position', featureId: 'z' });
    expect(swapped.issues[0]!.message).toMatch(/swapped/);
    const projected = validate(collection('zones', [zone('z', '10', [[[320000, 5810000], [320100, 5810000], [320100, 5810100], [320000, 5810000]]])]));
    expect(projected.issues[0]!.message).toMatch(/projected/);
  });

  it('checks rings as the Rebuild does', () => {
    const ring = box(0, 0, 10, 10);
    expect(one(zone('z', '10', [ring.slice(0, -1)]))).toEqual(['ring-open']);
    expect(one(zone('z', '10', [[at(0, 0), at(1, 1), at(0, 0)]]))).toEqual(['ring-too-short']);
    expect(one(zone('z', '10', [[at(0, 0), at(5, 0), at(10, 0), at(0, 0)]]))).toEqual(['ring-no-area']);
    expect(one(zone('z', '10', [[at(0, 0), at(10, 10), at(10, 0), at(0, 20), at(0, 0)]]))).toEqual(['ring-self-intersects']);
    expect(one(zone('z', '10', [ring, box(2, 2, 4, 4)]))).toEqual([]);
    expect(one(zone('z', '10', [ring, box(5, 5, 20, 20)]))).toEqual(['hole-outside']);
    expect(one(zone('z', '10', [box(0, 0, 100, 100), box(10, 10, 50, 50), box(20, 20, 30, 30)]))).toEqual(['holes-overlap']);
  });

  it('rejects MultiPolygon members that overlap or touch', () => {
    const multi = (a: unknown, b: unknown) => ({ ...zone('z', '10', []), geometry: { type: 'MultiPolygon', coordinates: [[a], [b]] } });
    expect(one(multi(box(0, 0, 10, 10), box(20, 0, 30, 10)))).toEqual([]);
    expect(one(multi(box(0, 0, 10, 10), box(5, 5, 30, 10)))).toEqual(['members-overlap']);
    expect(one(multi(box(0, 0, 10, 10), box(10, 0, 30, 10)))).toEqual(['members-overlap']);
  });

  it('enforces the attribute allowlist and the zone ID pattern', () => {
    const z = zone('z', '10', [box(0, 0, 10, 10)]);
    expect(one({ ...z, properties: { ...z.properties, owner: 'x' } })).toEqual(['attribute-not-allowed']);
    expect(one({ ...z, properties: { scheme: 'patrol', code: '10' } })).toEqual(['attribute-missing']);
    expect(one({ ...z, properties: { ...z.properties, zoneId: 'copp-patrol-11' } })).toEqual(['attribute-invalid']);
    expect(one({ ...z, properties: { ...z.properties, scheme: 'meter' } })).toEqual(['attribute-invalid']);
    expect(one({ ...z, properties: { ...z.properties, displayName: ' padded ' } })).toEqual(['attribute-invalid']);
    expect(one({ ...z, geometry: { type: 'LineString', coordinates: [at(0, 0), at(1, 1)] } })).toEqual(['geometry-type']);
    expect(one({ ...z, id: 7 })).toEqual(['feature']);
  });

  it('rejects repeated IDs and keys, and keeps the other features', () => {
    const v = validate(collection('zones', [
      zone('a', '10', [box(0, 0, 10, 10)]),
      zone('a', '11', [box(20, 0, 30, 10)]),
      zone('b', '10', [box(40, 0, 50, 10)]),
      zone('c', '12', [box(60, 0, 70, 10)]),
    ]));
    expect(v.issues.map((i) => [i.index, i.code])).toEqual([[1, 'duplicate-id'], [2, 'duplicate-key']]);
    expect(v.features.map((f) => f.id)).toEqual(['a', 'c']);
    expect(v.featureCount).toBe(4);
  });

  it('checks segment lines', () => {
    const lines = (f: unknown) => validate(collection('segment-lines', [f], 'council-open-data')).issues.map((i) => i.code);
    expect(lines(seg('s', 'copp-1', [at(0, 0), at(100, 0)], { side: 'north', roadSegmentId: '881' }))).toEqual([]);
    expect(lines(seg('s', 'copp-1', [at(0, 0)]))).toEqual(['line-too-short']);
    expect(lines(seg('s', 'copp-1', [at(0, 0), at(0, 0)]))).toEqual(['line-zero-length']);
    expect(lines(seg('s', 'copp-1', [at(0, 0), at(9, 0)], { side: 'up' }))).toEqual(['attribute-invalid']);
    expect(lines(seg('s', 'copp-1', [at(0, 0), at(9, 0)], { patrolZone: '13' }))).toEqual(['attribute-not-allowed']);
    // Unnamed lanes are accepted with the name stored empty (D28); padded text is still invalid.
    const lane = validate(collection('segment-lines', [seg('l', 'copp-lane', [at(0, 0), at(9, 0)], { street: undefined }), seg('m', 'copp-lane2', [at(0, 5), at(9, 5)], { street: '' })], 'council-open-data'));
    expect(lane.issues).toEqual([]);
    expect(lane.features.map((f) => f.properties)).toMatchObject([{ segmentId: 'copp-lane', street: '' }, { segmentId: 'copp-lane2', street: '' }]);
    expect(lines(seg('s', 'copp-1', [at(0, 0), at(9, 0)], { street: ' Lane ' }))).toEqual(['attribute-invalid']);
    // Two sides of one segment are two keys; the same side twice is a duplicate.
    const both = validate(collection('segment-lines', [
      seg('n', 'copp-1', [at(0, 1), at(100, 1)], { side: 'north' }),
      seg('s', 'copp-1', [at(0, -1), at(100, -1)], { side: 'south' }),
      seg('s2', 'copp-1', [at(0, -2), at(100, -2)], { side: 'south' }),
    ], 'council-open-data'));
    expect(both.issues.map((i) => i.code)).toEqual(['duplicate-key']);
  });
});

describe('resolveZone', () => {
  const zones = validate(collection('zones', [
    zone('a', '10', [box(0, 0, 100, 100), box(40, 40, 60, 60)]),
    zone('b', '11', [box(100, 0, 200, 100)]),
    zone('c', '12', [box(150, 50, 300, 300)]),
  ])).features as ZoneFeature[];
  const p = (x: number, y: number) => { const [lng, lat] = at(x, y); return { lat, lng }; };

  it('gives the Rebuild outcomes', () => {
    expect(resolveZone(zones, p(20, 20))).toMatchObject({ outcome: 'resolved', zone: { id: 'a' } });
    expect(resolveZone(zones, p(50, 50)).outcome).toBe('outside'); // in a's hole
    expect(resolveZone(zones, p(200, 20)).outcome).toBe('boundary');
    // On the edge two zones share: both match, so (as in the Rebuild) it is an overlap, not a guess.
    expect(resolveZone(zones, p(100, 20)).outcome).toBe('overlap');
    expect(resolveZone(zones, p(170, 70)).outcome).toBe('overlap');
    expect(resolveZone(zones, p(-50, -50)).outcome).toBe('outside');
    expect(resolveZone(zones, { lat: 95, lng: 0 }).outcome).toBe('invalid');
    expect(resolveZone(zones, p(20, 20), { activeVersion: 'v2', expectedVersion: 'v1' })).toEqual({ outcome: 'stale', zone: null, version: 'v2' });
    expect(resolveZone(zones, p(20, 20), { activeVersion: 'v2', expectedVersion: 'v2' }).version).toBe('v2');
  });
});

describe('geometry helpers', () => {
  const poly = (r: [number, number][]): ZoneGeometry => ({ type: 'Polygon', coordinates: [r] });

  it('measures the gap between two shapes in metres', () => {
    expect(shapeGapM({ type: 'LineString', coordinates: [at(0, 0), at(100, 0)] }, { type: 'LineString', coordinates: [at(0, 0), at(100, 0)] })).toBeLessThan(0.01);
    expect(shapeGapM({ type: 'LineString', coordinates: [at(0, 0), at(100, 0)] }, { type: 'LineString', coordinates: [at(0, 12), at(100, 12)] })).toBeCloseTo(12, 0);
    // One line longer than the other: the gap is the overhang, measured both ways.
    expect(shapeGapM({ type: 'LineString', coordinates: [at(0, 0), at(100, 0)] }, { type: 'LineString', coordinates: [at(0, 0), at(130, 0)] })).toBeCloseTo(30, 0);
  });

  it('tells overlapping zones from touching ones', () => {
    expect(zonesOverlap(poly(box(0, 0, 10, 10)), poly(box(5, 5, 15, 15)))).toBe(true);
    expect(zonesOverlap(poly(box(0, 0, 10, 10)), poly(box(10, 0, 20, 10)))).toBe(false); // shared edge
    expect(zonesOverlap(poly(box(0, 0, 10, 10)), poly(box(10, 10, 20, 20)))).toBe(false); // shared corner
    expect(zonesOverlap(poly(box(0, 0, 10, 10)), poly(box(0, 0, 10, 10)))).toBe(true); // identical
    expect(zonesOverlap(poly(box(0, 0, 100, 100)), poly(box(10, 10, 20, 20)))).toBe(true); // contained
    expect(zonesOverlap(poly(box(0, 4, 10, 6)), poly(box(4, 0, 6, 10)))).toBe(true); // a cross, no vertex inside
    expect(zonesOverlap(poly(box(0, 0, 10, 10)), poly(box(30, 30, 40, 40)))).toBe(false);
    // Identical triangles: every vertex, edge midpoint and chord is on the other's boundary (Codex P2).
    const tri: [number, number][] = [at(0, 0), at(20, 0), at(0, 20), at(0, 0)];
    expect(zonesOverlap(poly(tri), poly([...tri]))).toBe(true);
    // A zone with a hole and another zone filling exactly that hole don't overlap.
    expect(zonesOverlap({ type: 'Polygon', coordinates: [box(0, 0, 30, 30), box(10, 10, 20, 20)] }, poly(box(10, 10, 20, 20)))).toBe(false);
  });

  it('finds the midpoint along a line', () => {
    const [lng, lat] = lineMidpoint({ type: 'LineString', coordinates: [at(0, 0), at(100, 0), at(100, 100)] });
    expect(lng).toBeCloseTo(at(100, 0)[0], 6);
    expect(lat).toBeCloseTo(at(100, 0)[1], 6);
  });
});

describe('findConflicts (D10: flag, never pick)', () => {
  const zones = (kind: SourceKind, file: string, ...features: unknown[]) => validateGeometryImport(collection('zones', features, kind), file);
  const lines = (kind: SourceKind, file: string, ...features: unknown[]) => validateGeometryImport(collection('segment-lines', features, kind), file);

  it('raises nothing when sources agree within the tolerance', () => {
    const f = findConflicts([
      zones('owner-polygons', 'owner.geojson', zone('o10', '10', [box(0, 0, 100, 100)])),
      zones('council-gis', 'gis.geojson', zone('g10', '10', [box(0, 0, 102, 100)])),
    ]);
    expect(f).toEqual([]);
  });

  it('flags the same zone drawn differently, naming every source', () => {
    const f = findConflicts([
      zones('owner-polygons', 'owner.geojson', zone('o10', '10', [box(0, 0, 100, 100)], 'patrol', 'South Melbourne')),
      zones('council-gis', 'gis.geojson', zone('g10', '10', [box(0, 0, 120, 100)], 'patrol', 'Sth Melbourne')),
    ]);
    expect(f.map((x) => x.kind)).toEqual(['geometry-mismatch', 'attribute-mismatch']);
    expect(f[0]).toMatchObject({ severity: 'conflict', key: 'copp-patrol-10', refs: [{ file: 'owner.geojson', sourceKind: 'owner-polygons', featureId: 'o10' }, { file: 'gis.geojson', sourceKind: 'council-gis', featureId: 'g10' }] });
    expect(f[0]!.distanceM).toBeCloseTo(20, 0);
    expect(f[1]!.detail).toContain('South Melbourne / Sth Melbourne');
  });

  it('flags two zones of one scheme on the same ground, but not an RPA inside a patrol zone', () => {
    const f = findConflicts([
      zones('owner-polygons', 'owner.geojson',
        zone('p13', '13', [box(0, 0, 100, 100)]),
        zone('p10', '10', [box(90, 0, 200, 100)]),
        zone('p11', '11', [box(200, 0, 300, 100)]),
        zone('r25', '25', [box(10, 10, 50, 50)], 'rpa')),
    ]);
    expect(f.map((x) => [x.kind, x.key])).toEqual([['zone-overlap', 'copp-patrol-13 + copp-patrol-10']]);
  });

  it('flags the same segment drawn differently or named differently, and two IDs for one segment', () => {
    const f = findConflicts([
      lines('council-open-data', 'open.geojson', seg('o1', 'copp-a', [at(0, 0), at(100, 0)]), seg('o2', 'copp-b', [at(0, 50), at(100, 50)], { street: 'Kerferd Road' })),
      lines('council-gis', 'gis.geojson', seg('g1', 'copp-a', [at(0, 9), at(100, 9)], { toStreet: 'Phillipson Street' }), seg('g2', 'copp-c', [at(0, 50), at(100, 50)], { street: 'Kerferd Road' })),
    ]);
    expect(f.map((x) => [x.kind, x.key])).toEqual([
      ['geometry-mismatch', 'copp-a|both'],
      ['attribute-mismatch', 'copp-a|both'],
      ['name-collision', 'copp-b + copp-c'],
    ]);
  });

  it('lists unnamed lanes as notices with their source IDs, and never names them', () => {
    const f = findConflicts([
      lines('council-open-data', 'open.geojson', seg('o-lane', 'copp-lane', [at(0, 0), at(50, 0)], { street: undefined, fromStreet: 'Clarendon Street', toStreet: undefined, roadSegmentId: '881' })),
      lines('council-gis', 'gis.geojson', seg('g-lane', 'copp-lane', [at(0, 1), at(50, 1)], { street: undefined, fromStreet: 'Clarendon Street', toStreet: undefined, roadSegmentId: '881' }), seg('g-lane2', 'copp-lane2', [at(0, 30), at(50, 30)], { street: undefined, fromStreet: undefined, toStreet: undefined })),
    ]);
    expect(f.map((x) => [x.kind, x.severity, x.key, x.refs.map((r) => r.featureId), x.detail])).toEqual([
      ['unnamed-segment', 'notice', 'copp-lane|both', ['o-lane', 'g-lane'], 'copp-lane has no street name (road segment 881, Clarendon Street to ?)'],
      ['unnamed-segment', 'notice', 'copp-lane2|both', ['g-lane2'], 'copp-lane2 has no street name'],
    ]);
  });

  it('checks lines against the segment list and the zones', () => {
    const catalogue: CatalogueSegment[] = [
      { segmentId: 'copp-in', street: 'Ashworth Street', fromStreet: 'Bleakhouse Lane', toStreet: 'Philipson Street', zoneIds: ['copp-patrol-13'] },
      { segmentId: 'copp-wrong', street: 'Kerferd Road', fromStreet: 'A', toStreet: 'B', zoneIds: ['copp-patrol-13'] },
      { segmentId: 'copp-edge', street: 'Edge Street', fromStreet: 'A', toStreet: 'B', zoneIds: ['copp-patrol-13'] },
      { segmentId: 'copp-noline', street: 'Page Street', fromStreet: 'A', toStreet: 'B', zoneIds: ['copp-patrol-13'] },
      { segmentId: 'copp-nozone', street: 'Other Street', fromStreet: 'A', toStreet: 'B', zoneIds: [] },
    ];
    const f = findConflicts([
      zones('owner-polygons', 'owner.geojson', zone('p13', '13', [box(0, 0, 100, 100)]), zone('p10', '10', [box(100, 0, 200, 100)])),
      lines('council-gis', 'gis.geojson',
        seg('1', 'copp-in', [at(10, 50), at(90, 50)]),
        seg('2', 'copp-wrong', [at(110, 50), at(190, 50)], { street: 'Kerferd Road', fromStreet: 'A', toStreet: 'B' }),
        seg('3', 'copp-edge', [at(100, 10), at(100, 90)], { street: 'Edge Street', fromStreet: 'A', toStreet: 'B' }),
        seg('4', 'copp-extra', [at(10, 20), at(90, 20)], { street: 'New Street', fromStreet: 'A', toStreet: 'B' }),
        seg('5', 'copp-nozone', [at(110, 20), at(190, 20)], { street: 'Other Street', fromStreet: 'A', toStreet: 'B' })),
    ], { catalogue });
    expect(f.map((x) => [x.kind, x.severity, x.key])).toEqual([
      ['missing-geometry', 'notice', 'copp-noline'],
      ['zone-mismatch', 'conflict', 'copp-wrong|both'],
      ['zone-boundary', 'notice', 'copp-edge|both'],
      ['unknown-segment', 'notice', 'copp-extra|both'],
    ]);
    expect(f[1]!.detail).toBe('Kerferd Road (A to B) lies in copp-patrol-10; the segment list gives copp-patrol-13');
  });
});

describe('findConflicts: order of the files', () => {
  it('checks every source version against the segment list, whatever the file order (Codex P2)', () => {
    const catalogue: CatalogueSegment[] = [{ segmentId: 'copp-a', street: 'Ashworth Street', fromStreet: 'Bleakhouse Lane', toStreet: 'Philipson Street', zoneIds: ['copp-patrol-13'] }];
    const owner = validateGeometryImport(collection('zones', [zone('p13', '13', [box(0, 0, 100, 100)]), zone('p10', '10', [box(100, 0, 200, 100)])]), 'owner.geojson');
    const open = validateGeometryImport(collection('segment-lines', [seg('o', 'copp-a', [at(10, 50), at(90, 50)])], 'council-open-data'), 'open.geojson');
    const gis = validateGeometryImport(collection('segment-lines', [seg('g', 'copp-a', [at(110, 50), at(190, 50)])], 'council-gis'), 'gis.geojson');
    const mismatch = (imports: ValidatedImport[]) => findConflicts(imports, { catalogue }).filter((f) => f.kind === 'zone-mismatch').map((f) => [f.detail, f.refs.map((r) => r.featureId)]);
    const expected = [['Ashworth Street (Bleakhouse Lane to Philipson Street) lies in copp-patrol-10; the segment list gives copp-patrol-13', ['g']]];
    expect(mismatch([owner, open, gis])).toEqual(expected);
    expect(mismatch([owner, gis, open])).toEqual(expected);
  });
});

describe('adapters', () => {
  it('reads the CoPP segment list CSV into a catalogue with zone IDs', () => {
    const rows = parseCsv(readFileSync('datasets/copp-road-segments-2026-12/copp-road-segments.csv', 'utf8'));
    const cat = catalogueFromSegmentCsv(rows, 'copp');
    expect(cat).toHaveLength(322);
    const ashworth = cat.find((s) => s.segmentId === 'copp-rpa25-ashworth-street-from-bleakhouse-lane-to-philipson-street')!;
    expect(ashworth).toMatchObject({ street: 'Ashworth Street', fromStreet: 'Bleakhouse Lane', toStreet: 'Philipson Street' });
    expect(ashworth.zoneIds.sort()).toEqual(['copp-patrol-13', 'copp-rpa-25']);
  });

  it('turns the CoM road axes into a valid contract file', () => {
    const rows: RoadAxisRow[] = [
      ['20567', 'Collins Street', 'Swanston Street', 'Russell Street', -37.8150, 144.9667, -37.8143, 144.9690],
      ['1', 'Lane', '', '', -37.81, 144.96, -37.81, 144.96],
      ['20002', null as unknown as string, 'Flinders Lane', '', -37.8160, 144.9650, -37.8158, 144.9660],
    ];
    const v = validateGeometryImport(axesToImport(rows, { kind: 'council-open-data', name: 'CoM road reference' }), 'com.json', { council: 'com' });
    expect(v.features).toHaveLength(2);
    expect(v.features[0]).toMatchObject({ id: 'com-20567', properties: { segmentId: 'com-20567', roadSegmentId: '20567', fromStreet: 'Swanston Street' } });
    expect(v.features[1]!.properties).toEqual({ segmentId: 'com-20002', street: '', roadSegmentId: '20002', fromStreet: 'Flinders Lane' });
    expect(v.issues).toMatchObject([{ featureId: 'com-1', code: 'line-zero-length' }]);
  });
});

describe('report', () => {
  it('summarises files, rejected features and conflicts', () => {
    const imports = [
      validateGeometryImport(collection('zones', [zone('o10', '10', [box(0, 0, 100, 100)]), zone('bad', '11', [box(0, 0, 10, 10).slice(0, -1)])]), 'owner.geojson'),
      validateGeometryImport(collection('zones', [zone('g10', '10', [box(0, 0, 150, 100)])], 'council-gis'), 'gis.geojson'),
    ];
    const r = buildReport(imports, findConflicts(imports), { council: 'copp', toleranceM: 5, generatedAt: '2026-12-13T00:00:00Z' });
    expect(r.clean).toBe(false);
    expect(r.files).toEqual([
      { file: 'owner.geojson', dataset: 'zones', sourceKind: 'owner-polygons', sourceName: 'Synthetic owner-polygons', features: 2, valid: 1, invalid: 1 },
      { file: 'gis.geojson', dataset: 'zones', sourceKind: 'council-gis', sourceName: 'Synthetic council-gis', features: 1, valid: 1, invalid: 0 },
    ]);
    expect(r.issues).toMatchObject([{ file: 'owner.geojson', featureId: 'bad', code: 'ring-open' }]);
    expect(r.conflicts.map((c) => c.kind)).toEqual(['geometry-mismatch']);
    const md = reportMarkdown(r);
    expect(md).toContain('**Needs review:** 1 invalid or rejected item(s), 1 conflict(s). Nothing was picked automatically.');
    expect(md).toContain('| owner.geojson | bad | ring-open:');
    expect(md).toContain('## Conflicts for review');
    const clean = buildReport([imports[1]!], [], { council: 'copp', toleranceM: 5, generatedAt: 'x' });
    expect(clean.clean).toBe(true);
    expect(reportMarkdown(clean)).toContain('**Clean:**');
  });
});

describe('WS7: permit_area with other accepted areas', () => {
  it('the zone is the kerb\'s own area (the first value)', () => {
    const rows = [['segment_id', 'road', 'between_from', 'between_to', 'patrol_zone', 'permit_area'], ['copp-x', 'Armstrong Street', 'A', 'B', '13', '23;24;23B;24B']];
    expect(catalogueFromSegmentCsv(rows, 'copp')[0]!.zoneIds.sort()).toEqual(['copp-patrol-13', 'copp-rpa-23']);
  });
});
