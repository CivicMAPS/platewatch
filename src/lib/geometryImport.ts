/**
 * Geometry import contract for patrol zones, RPAs and road segment lines (WS4 S0; owner decisions
 * D10, D17 and D22 in docs/plans/WS4-live-location-map.md).
 *
 * - **The contract** is a GeoJSON FeatureCollection with a `civicmaps` member naming the dataset,
 *   the council and the source. Validation follows the CivicMAPS Rebuild GIS import
 *   (`domains/gis-operations/service-areas.mjs`): WGS84 only; closed, non-degenerate,
 *   non-self-intersecting rings; holes strictly inside; an explicit attribute allowlist; stable,
 *   unique feature IDs. Unlike the Rebuild, problems are collected per feature into a report rather
 *   than failing the whole file, because the report is what a person reviews.
 * - **Conflicts** (D10): segment lines and zones come from three sources (council open data, the
 *   owner's polygon files, a council GIS export). Where they overlap or disagree nothing is picked
 *   automatically: every disagreement is listed for review.
 * - **Resolution** of a point to a zone returns the Rebuild's outcomes: resolved, boundary,
 *   overlap, outside, invalid or stale.
 *
 * Pure TypeScript with no I/O, so the offline script (scripts/import-geometry.ts) and the later
 * console review page share it unchanged.
 */
import { distanceToPoints, segmentNameKey, type LatLng, type RoadAxisRow } from './segmentPosition';

export const GEOMETRY_CONTRACT = 'civicmaps.geometry_import';
export const GEOMETRY_CONTRACT_VERSION = 1;

export const GEOMETRY_DATASETS = ['zones', 'segment-lines'] as const;
export type GeometryDataset = (typeof GEOMETRY_DATASETS)[number];

/** The three sources the owner named (D10). */
export const SOURCE_KINDS = ['council-open-data', 'owner-polygons', 'council-gis'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/** Zone schemes, as in kerbside release zone IDs (`copp-patrol-10`, `copp-rpa-25`). */
export const ZONE_SCHEMES = ['patrol', 'rpa'] as const;
export type ZoneScheme = (typeof ZONE_SCHEMES)[number];

export const STREET_SIDES = ['both', 'north', 'south', 'east', 'west', 'centre', 'odd', 'even'] as const;

/** Per dataset: allowed geometry types, the attribute allowlist and the required attributes. */
export const DATASET_RULES = {
  zones: {
    geometryTypes: ['Polygon', 'MultiPolygon'],
    properties: ['zoneId', 'scheme', 'code', 'displayName'],
    required: ['zoneId', 'scheme', 'code'],
  },
  'segment-lines': {
    geometryTypes: ['LineString', 'MultiLineString'],
    properties: ['segmentId', 'street', 'fromStreet', 'toStreet', 'side', 'roadSegmentId'],
    // street may be absent or empty: unnamed lanes are accepted, stored empty, and reported (D28).
    required: ['segmentId'],
  },
} as const satisfies Record<GeometryDataset, { geometryTypes: readonly string[]; properties: readonly string[]; required: readonly string[] }>;

const META_KEYS = ['contract', 'version', 'dataset', 'council', 'source'];
const SOURCE_KEYS = ['kind', 'name', 'referenceDate', 'licence'];
const MAX_FEATURES = 10_000;

/** [longitude, latitude], GeoJSON order. */
export type Position = [number, number];
export type Ring = Position[];
export type ZoneGeometry = { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] };
export type LineGeometry = { type: 'LineString'; coordinates: Position[] } | { type: 'MultiLineString'; coordinates: Position[][] };

export interface ZoneProperties { zoneId: string; scheme: ZoneScheme; code: string; displayName?: string }
export interface SegmentLineProperties {
  segmentId: string;
  /** Empty for an unnamed lane (D28): never invented here or saved as a display label. */
  street: string;
  fromStreet?: string;
  toStreet?: string;
  side?: (typeof STREET_SIDES)[number];
  roadSegmentId?: string;
}

export interface ZoneFeature { id: string; dataset: 'zones'; geometry: ZoneGeometry; properties: ZoneProperties }
export interface SegmentLineFeature { id: string; dataset: 'segment-lines'; geometry: LineGeometry; properties: SegmentLineProperties }
export type GeometryFeature = ZoneFeature | SegmentLineFeature;

export interface ImportSource { kind: SourceKind; name: string; referenceDate?: string; licence?: string }
export interface ImportMeta { contract: typeof GEOMETRY_CONTRACT; version: number; dataset: GeometryDataset; council: string; source: ImportSource }

export type IssueCode =
  | 'not-a-feature-collection' | 'too-many-features' | 'empty' | 'crs-not-wgs84' | 'metadata' | 'council-mismatch'
  | 'feature' | 'duplicate-id' | 'duplicate-key' | 'geometry-type' | 'invalid-position' | 'ring-too-short' | 'ring-open'
  | 'ring-no-area' | 'ring-self-intersects' | 'hole-outside' | 'holes-overlap' | 'members-overlap' | 'line-too-short'
  | 'line-zero-length' | 'attribute-not-allowed' | 'attribute-missing' | 'attribute-invalid';

/** A problem with one file (featureId and index null) or one feature in it. */
export interface ImportIssue { featureId: string | null; index: number | null; code: IssueCode; message: string }

export interface ValidatedImport {
  /** The file name the report shows. */
  file: string;
  meta: ImportMeta | null;
  /** Features that passed every check. */
  features: GeometryFeature[];
  /** Features left out, and why; plus file-level problems. */
  issues: ImportIssue[];
  /** Features in the file, valid or not. */
  featureCount: number;
}

class Invalid extends Error {
  readonly code: IssueCode;
  // No parameter properties: the offline script runs this file with Node's type stripping.
  constructor(code: IssueCode, message: string) { super(message); this.code = code; }
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const validText = (v: unknown, max = 120): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && v.trim() === v;

/* ───────────────────────────── Geometry validation (after the Rebuild) ───────────────────────────── */

function position(value: unknown): Position {
  if (!Array.isArray(value) || value.length < 2 || value.length > 3 || !value.every((n) => typeof n === 'number' && Number.isFinite(n)))
    throw new Invalid('invalid-position', 'Geometry contains a position that is not [longitude, latitude]');
  const [lng, lat] = value as number[];
  if (lng! < -180 || lng! > 180 || lat! < -90 || lat! > 90) {
    const hint = lng! >= -90 && lng! <= 90 && lat! >= -180 && lat! <= 180 ? ' (latitude and longitude swapped?)' : ' (projected coordinates? WGS84 only)';
    throw new Invalid('invalid-position', `Position [${lng}, ${lat}] is not WGS84 longitude/latitude${hint}`);
  }
  return [lng!, lat!];
}

const orientation = (a: Position, b: Position, c: Position) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const signedArea = (ring: Ring) => ring.reduce((sum, p, i) => { const n = ring[(i + 1) % ring.length]!; return sum + p[0] * n[1] - n[0] * p[1]; }, 0);
const within = (p: Position, a: Position, b: Position) =>
  p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) && p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1]);

/** Segments ab and cd touch or cross. */
function intersects(a: Position, b: Position, c: Position, d: Position): boolean {
  const ab1 = orientation(a, b, c), ab2 = orientation(a, b, d), cd1 = orientation(c, d, a), cd2 = orientation(c, d, b);
  return (ab1 === 0 && within(c, a, b)) || (ab2 === 0 && within(d, a, b)) || (cd1 === 0 && within(a, c, d)) || (cd2 === 0 && within(b, c, d))
    || (ab1 > 0 !== ab2 > 0 && cd1 > 0 !== cd2 > 0);
}

/** Segments ab and cd cross at a point inside both (touching or sharing an edge is not crossing). */
function crossesProperly(a: Position, b: Position, c: Position, d: Position): boolean {
  const ab1 = orientation(a, b, c), ab2 = orientation(a, b, d), cd1 = orientation(c, d, a), cd2 = orientation(c, d, b);
  return ab1 !== 0 && ab2 !== 0 && cd1 !== 0 && cd2 !== 0 && ab1 > 0 !== ab2 > 0 && cd1 > 0 !== cd2 > 0;
}

function ring(value: unknown): Ring {
  if (!Array.isArray(value) || value.length < 4) throw new Invalid('ring-too-short', 'A polygon ring needs at least four positions');
  const points = value.map(position);
  const first = points[0]!, last = points.at(-1)!;
  if (first[0] !== last[0] || first[1] !== last[1]) throw new Invalid('ring-open', 'Polygon rings must be closed (last position equal to the first)');
  if (Math.abs(signedArea(points)) < 1e-12) throw new Invalid('ring-no-area', 'A polygon ring has no area');
  const edges = points.length - 1;
  for (let l = 0; l < edges; l++)
    for (let r = l + 1; r < edges; r++) {
      if (r === l + 1 || (l === 0 && r === edges - 1)) continue;
      if (intersects(points[l]!, points[l + 1]!, points[r]!, points[r + 1]!)) throw new Invalid('ring-self-intersects', 'A polygon ring crosses itself');
    }
  return points;
}

function ringsIntersect(a: Ring, b: Ring): boolean {
  for (let i = 0; i < a.length - 1; i++)
    for (let j = 0; j < b.length - 1; j++) if (intersects(a[i]!, a[i + 1]!, b[j]!, b[j + 1]!)) return true;
  return false;
}

function polygon(value: unknown): Ring[] {
  if (!Array.isArray(value) || value.length === 0) throw new Invalid('ring-too-short', 'A polygon has no rings');
  const rings = value.map(ring);
  const shell = rings[0]!;
  for (let h = 1; h < rings.length; h++) {
    const hole = rings[h]!;
    if (ringsIntersect(shell, hole) || hole.slice(0, -1).some((p) => pointInRing(p, shell) !== 'inside'))
      throw new Invalid('hole-outside', 'A polygon hole must be strictly inside the outer ring');
    for (let k = 1; k < h; k++) {
      const prior = rings[k]!;
      if (ringsIntersect(prior, hole) || hole.slice(0, -1).some((p) => pointInRing(p, prior) === 'inside') || prior.slice(0, -1).some((p) => pointInRing(p, hole) === 'inside'))
        throw new Invalid('holes-overlap', 'Polygon holes must not overlap or contain one another');
    }
  }
  return rings;
}

function line(value: unknown): Position[] {
  if (!Array.isArray(value) || value.length < 2) throw new Invalid('line-too-short', 'A line needs at least two positions');
  const points = value.map(position);
  if (points.every((p) => p[0] === points[0]![0] && p[1] === points[0]![1])) throw new Invalid('line-zero-length', 'A line has no length (all positions are the same)');
  return points;
}

function zoneGeometry(g: Record<string, unknown>): ZoneGeometry {
  if (g.type === 'Polygon') return { type: 'Polygon', coordinates: polygon(g.coordinates) };
  if (!Array.isArray(g.coordinates) || g.coordinates.length === 0) throw new Invalid('ring-too-short', 'A MultiPolygon has no polygons');
  const polygons = g.coordinates.map(polygon);
  for (let c = 0; c < polygons.length; c++)
    for (let p = 0; p < c; p++) {
      const a = polygons[c]!, b = polygons[p]!;
      if (a.some((ra) => b.some((rb) => ringsIntersect(ra, rb))) || inPolygon(a[0]![0]!, b) !== 'outside' || inPolygon(b[0]![0]!, a) !== 'outside')
        throw new Invalid('members-overlap', 'MultiPolygon members must not overlap or touch');
    }
  return { type: 'MultiPolygon', coordinates: polygons };
}

function lineGeometry(g: Record<string, unknown>): LineGeometry {
  if (g.type === 'LineString') return { type: 'LineString', coordinates: line(g.coordinates) };
  if (!Array.isArray(g.coordinates) || g.coordinates.length === 0) throw new Invalid('line-too-short', 'A MultiLineString has no lines');
  return { type: 'MultiLineString', coordinates: g.coordinates.map(line) };
}

/* ───────────────────────────── Point in polygon ───────────────────────────── */

type Where = 'inside' | 'boundary' | 'outside';

function pointOnSegment(p: Position, a: Position, b: Position): boolean {
  if (Math.abs(orientation(a, b, p)) > 1e-10) return false;
  return p[0] >= Math.min(a[0], b[0]) - 1e-10 && p[0] <= Math.max(a[0], b[0]) + 1e-10 && p[1] >= Math.min(a[1], b[1]) - 1e-10 && p[1] <= Math.max(a[1], b[1]) + 1e-10;
}

function pointInRing(p: Position, points: Ring): Where {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i++) {
    const a = points[i]!, b = points[j]!;
    if (pointOnSegment(p, a, b)) return 'boundary';
    if (a[1] > p[1] !== b[1] > p[1]) {
      const x = ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0];
      if (p[0] < x) inside = !inside;
    }
  }
  return inside ? 'inside' : 'outside';
}

function inPolygon(p: Position, rings: Ring[]): Where {
  const shell = pointInRing(p, rings[0]!);
  if (shell !== 'inside') return shell;
  for (const hole of rings.slice(1)) {
    const r = pointInRing(p, hole);
    if (r === 'boundary') return 'boundary';
    if (r === 'inside') return 'outside';
  }
  return 'inside';
}

const polygonsOf = (g: ZoneGeometry): Ring[][] => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);

function inZone(p: Position, g: ZoneGeometry): Where {
  const results = polygonsOf(g).map((rings) => inPolygon(p, rings));
  return results.includes('boundary') ? 'boundary' : results.includes('inside') ? 'inside' : 'outside';
}

/* ───────────────────────────── Validation ───────────────────────────── */

function meta(c: Record<string, unknown>, expectCouncil: string | undefined): ImportMeta {
  const m = c.civicmaps;
  if (!isRecord(m)) throw new Invalid('metadata', `The FeatureCollection needs a "civicmaps" member naming the contract, dataset, council and source`);
  const extra = Object.keys(m).filter((k) => !META_KEYS.includes(k));
  if (extra.length) throw new Invalid('metadata', `"civicmaps" has attributes that are not allowed: ${extra.join(', ')}`);
  if (m.contract !== GEOMETRY_CONTRACT) throw new Invalid('metadata', `"civicmaps.contract" must be "${GEOMETRY_CONTRACT}"`);
  if (m.version !== GEOMETRY_CONTRACT_VERSION) throw new Invalid('metadata', `"civicmaps.version" must be ${GEOMETRY_CONTRACT_VERSION}`);
  if (!GEOMETRY_DATASETS.includes(m.dataset as GeometryDataset)) throw new Invalid('metadata', `"civicmaps.dataset" must be one of ${GEOMETRY_DATASETS.join(', ')}`);
  if (typeof m.council !== 'string' || !/^[a-z][a-z0-9-]{1,15}$/.test(m.council)) throw new Invalid('metadata', `"civicmaps.council" must be a council code such as "copp"`);
  if (expectCouncil && m.council !== expectCouncil) throw new Invalid('council-mismatch', `The file is for council "${m.council}", not "${expectCouncil}"`);
  const s = m.source;
  if (!isRecord(s)) throw new Invalid('metadata', `"civicmaps.source" must name the source kind and name`);
  const extraS = Object.keys(s).filter((k) => !SOURCE_KEYS.includes(k));
  if (extraS.length) throw new Invalid('metadata', `"civicmaps.source" has attributes that are not allowed: ${extraS.join(', ')}`);
  if (!SOURCE_KINDS.includes(s.kind as SourceKind)) throw new Invalid('metadata', `"civicmaps.source.kind" must be one of ${SOURCE_KINDS.join(', ')}`);
  if (!validText(s.name, 200)) throw new Invalid('metadata', `"civicmaps.source.name" is required`);
  if (s.referenceDate !== undefined && (typeof s.referenceDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s.referenceDate)))
    throw new Invalid('metadata', `"civicmaps.source.referenceDate" must be YYYY-MM-DD`);
  if (s.licence !== undefined && !validText(s.licence, 200)) throw new Invalid('metadata', `"civicmaps.source.licence" must be trimmed text`);
  const source: ImportSource = { kind: s.kind as SourceKind, name: s.name };
  if (s.referenceDate !== undefined) source.referenceDate = s.referenceDate as string;
  if (s.licence !== undefined) source.licence = s.licence as string;
  return { contract: GEOMETRY_CONTRACT, version: GEOMETRY_CONTRACT_VERSION, dataset: m.dataset as GeometryDataset, council: m.council, source };
}

/** GeoJSON 2008 named a CRS; RFC 7946 removed it and means WGS84. Accept only WGS84 names. */
function crsIsWgs84(crs: unknown): boolean {
  if (crs === undefined || crs === null) return true;
  const name = isRecord(crs) && isRecord(crs.properties) ? crs.properties.name : undefined;
  return typeof name === 'string' && /^(urn:ogc:def:crs:OGC:1\.3:CRS84|urn:ogc:def:crs:EPSG::4326|EPSG:4326)$/i.test(name);
}

function zoneProperties(p: Record<string, unknown>, council: string): ZoneProperties {
  if (!ZONE_SCHEMES.includes(p.scheme as ZoneScheme)) throw new Invalid('attribute-invalid', `scheme must be one of ${ZONE_SCHEMES.join(', ')}`);
  if (!validText(p.code, 20) || !/^[A-Za-z0-9-]+$/.test(p.code)) throw new Invalid('attribute-invalid', 'code must be a short zone code such as "10" or "25"');
  const expected = `${council}-${p.scheme}-${p.code}`.toLowerCase();
  if (p.zoneId !== expected) throw new Invalid('attribute-invalid', `zoneId must be "${expected}" (council-scheme-code)`);
  const out: ZoneProperties = { zoneId: expected, scheme: p.scheme as ZoneScheme, code: p.code };
  if (p.displayName !== undefined) {
    if (!validText(p.displayName)) throw new Invalid('attribute-invalid', 'displayName must be trimmed text');
    out.displayName = p.displayName;
  }
  return out;
}

function segmentProperties(p: Record<string, unknown>): SegmentLineProperties {
  if (!validText(p.segmentId, 200)) throw new Invalid('attribute-invalid', 'segmentId must be trimmed text');
  const unnamed = p.street === undefined || p.street === null || p.street === '';
  if (!unnamed && !validText(p.street)) throw new Invalid('attribute-invalid', 'street must be trimmed text');
  const out: SegmentLineProperties = { segmentId: p.segmentId, street: unnamed ? '' : (p.street as string) };
  for (const k of ['fromStreet', 'toStreet', 'roadSegmentId'] as const) {
    if (p[k] === undefined) continue;
    if (!validText(p[k])) throw new Invalid('attribute-invalid', `${k} must be trimmed text`);
    out[k] = p[k];
  }
  if (p.side !== undefined) {
    if (!STREET_SIDES.includes(p.side as (typeof STREET_SIDES)[number])) throw new Invalid('attribute-invalid', `side must be one of ${STREET_SIDES.join(', ')}`);
    out.side = p.side as (typeof STREET_SIDES)[number];
  }
  return out;
}

/** The key two sources must agree on: a zone ID, or a segment ID and side. */
export function featureKey(f: GeometryFeature): string {
  return f.dataset === 'zones' ? f.properties.zoneId : `${f.properties.segmentId}|${f.properties.side ?? 'both'}`;
}

/**
 * Check one file against the contract. Never throws: a file-level problem leaves no features; a
 * feature-level problem leaves that feature out. Both go into `issues`.
 */
export function validateGeometryImport(input: unknown, file: string, opts: { council?: string } = {}): ValidatedImport {
  const out: ValidatedImport = { file, meta: null, features: [], issues: [], featureCount: 0 };
  const fileIssue = (code: IssueCode, message: string) => { out.issues.push({ featureId: null, index: null, code, message }); return out; };
  if (!isRecord(input) || input.type !== 'FeatureCollection' || !Array.isArray(input.features))
    return fileIssue('not-a-feature-collection', 'The file is not a GeoJSON FeatureCollection');
  out.featureCount = input.features.length;
  if (!crsIsWgs84(input.crs)) return fileIssue('crs-not-wgs84', 'The file names a coordinate system other than WGS84; reproject it to WGS84 (EPSG:4326) first');
  try { out.meta = meta(input, opts.council); } catch (e) {
    if (e instanceof Invalid) return fileIssue(e.code, e.message);
    throw e;
  }
  if (input.features.length === 0) return fileIssue('empty', 'The file has no features');
  if (input.features.length > MAX_FEATURES) return fileIssue('too-many-features', `A file may hold at most ${MAX_FEATURES.toLocaleString('en-AU')} features`);
  const { dataset, council } = out.meta;
  const rules = DATASET_RULES[dataset];
  const ids = new Set<string>();
  const keys = new Map<string, string>();
  input.features.forEach((raw, index) => {
    const featureId = isRecord(raw) && validText(raw.id, 200) ? raw.id : null;
    try {
      if (!isRecord(raw) || raw.type !== 'Feature') throw new Invalid('feature', 'Not a GeoJSON Feature');
      if (featureId === null) throw new Invalid('feature', 'Each feature needs a stable string "id"');
      if (ids.has(featureId)) throw new Invalid('duplicate-id', `Feature ID "${featureId}" is used more than once in this file`);
      ids.add(featureId);
      const props = raw.properties;
      if (!isRecord(props)) throw new Invalid('feature', 'Feature properties must be an object');
      const extra = Object.keys(props).filter((k) => !(rules.properties as readonly string[]).includes(k));
      if (extra.length) throw new Invalid('attribute-not-allowed', `Attributes not in the allowlist: ${extra.join(', ')}`);
      const missing = rules.required.filter((k) => props[k] === undefined || props[k] === null || props[k] === '');
      if (missing.length) throw new Invalid('attribute-missing', `Missing ${missing.join(', ')}`);
      const g = raw.geometry;
      if (!isRecord(g) || !(rules.geometryTypes as readonly string[]).includes(g.type as string))
        throw new Invalid('geometry-type', `Geometry must be ${rules.geometryTypes.join(' or ')}`);
      const feature: GeometryFeature = dataset === 'zones'
        ? { id: featureId, dataset, geometry: zoneGeometry(g), properties: zoneProperties(props, council) }
        : { id: featureId, dataset, geometry: lineGeometry(g), properties: segmentProperties(props) };
      const key = featureKey(feature);
      const first = keys.get(key);
      if (first !== undefined) throw new Invalid('duplicate-key', `Same ${dataset === 'zones' ? 'zone' : 'segment and side'} as feature "${first}"`);
      keys.set(key, featureId);
      out.features.push(feature);
    } catch (e) {
      if (!(e instanceof Invalid)) throw e;
      out.issues.push({ featureId, index, code: e.code, message: e.message });
    }
  });
  return out;
}

/* ───────────────────────────── Zone resolution (Rebuild outcomes) ───────────────────────────── */

export type ZoneOutcome = 'resolved' | 'boundary' | 'overlap' | 'outside' | 'invalid' | 'stale';
export interface ZoneResolution { outcome: ZoneOutcome; zone: ZoneFeature | null; version: string | null }

/**
 * Which zone a point is in. `boundary` (on an edge) and `overlap` (in two zones) name no zone, as
 * in the Rebuild's resolveServiceArea: the caller must not guess. `stale` when the caller's
 * expected dataset version is not the active one.
 */
export function resolveZone(zones: readonly ZoneFeature[], point: LatLng, opts: { activeVersion?: string; expectedVersion?: string } = {}): ZoneResolution {
  const version = opts.activeVersion ?? null;
  const { lat, lng } = point ?? ({} as LatLng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) return { outcome: 'invalid', zone: null, version };
  if (opts.expectedVersion !== undefined && opts.expectedVersion !== opts.activeVersion) return { outcome: 'stale', zone: null, version };
  const p: Position = [lng, lat];
  const hits: { zone: ZoneFeature; boundary: boolean }[] = [];
  for (const zone of zones) {
    const w = inZone(p, zone.geometry);
    if (w !== 'outside') hits.push({ zone, boundary: w === 'boundary' });
  }
  if (hits.length === 0) return { outcome: 'outside', zone: null, version };
  if (hits.length > 1) return { outcome: 'overlap', zone: null, version };
  if (hits[0]!.boundary) return { outcome: 'boundary', zone: null, version };
  return { outcome: 'resolved', zone: hits[0]!.zone, version };
}

/* ───────────────────────────── Conflicts between sources ───────────────────────────── */

export type FindingKind =
  /** Two sources give the same zone or segment different shapes (beyond the tolerance). */
  | 'geometry-mismatch'
  /** Two sources give the same zone or segment different names or IDs. */
  | 'attribute-mismatch'
  /** Two different zones of one scheme cover the same ground. */
  | 'zone-overlap'
  /** Two different segment IDs have the same street, cross streets and side. */
  | 'name-collision'
  /** A line's midpoint falls in a different zone from the one the segment list gives it. */
  | 'zone-mismatch'
  /** Notice: a line's midpoint is within the tolerance of a zone edge, so its zone can't be checked. */
  | 'zone-boundary'
  /** Notice: a catalogue segment has no line from any source. */
  | 'missing-geometry'
  /** Notice: a line names a segment the catalogue doesn't have. */
  | 'unknown-segment'
  /** Notice: a line has no street name (D28: accepted, stored empty, never given an invented name). */
  | 'unnamed-segment';

/** Conflicts need a person's decision (D10); notices are coverage information. */
export const NOTICE_KINDS: readonly FindingKind[] = ['zone-boundary', 'missing-geometry', 'unknown-segment', 'unnamed-segment'];

export interface FindingRef { file: string; sourceKind: SourceKind | null; featureId: string | null }
export interface Finding {
  kind: FindingKind;
  severity: 'conflict' | 'notice';
  dataset: GeometryDataset;
  /** The zone ID, or segment ID and side, the finding is about. */
  key: string;
  refs: FindingRef[];
  detail: string;
  /** For geometry-mismatch: the largest gap between the shapes, in metres. */
  distanceM?: number;
}

/** A segment as PlateWatch's segment lists know it, for the coverage and zone checks. */
export interface CatalogueSegment { segmentId: string; street: string; fromStreet: string; toStreet: string; zoneIds: string[] }

export const DEFAULT_TOLERANCE_M = 5;

const toLatLng = (p: Position): LatLng => ({ lat: p[1], lng: p[0] });
const M_PER_DEG = 111_320;

function metres(a: Position, b: Position): number {
  const kx = M_PER_DEG * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * M_PER_DEG);
}

/** Every line or ring of a geometry, as polylines. */
function polylines(g: ZoneGeometry | LineGeometry): Position[][] {
  if (g.type === 'LineString') return [g.coordinates];
  if (g.type === 'MultiLineString') return g.coordinates;
  return polygonsOf(g).flat();
}

/** Vertices plus points along each edge at most `step` metres apart. */
function samples(lines: Position[][], step: number): Position[] {
  const out: Position[] = [];
  for (const l of lines)
    for (let i = 0; i < l.length; i++) {
      out.push(l[i]!);
      const next = l[i + 1];
      if (!next) continue;
      const n = Math.min(200, Math.ceil(metres(l[i]!, next) / step));
      for (let k = 1; k < n; k++) out.push([l[i]![0] + ((next[0] - l[i]![0]) * k) / n, l[i]![1] + ((next[1] - l[i]![1]) * k) / n]);
    }
  return out;
}

/** The largest distance from any point of one shape to the other (both ways), in metres. */
export function shapeGapM(a: ZoneGeometry | LineGeometry, b: ZoneGeometry | LineGeometry, step = 2): number {
  const la = polylines(a), lb = polylines(b);
  const oneWay = (from: Position[][], to: Position[][]) => {
    const targets = to.map((l) => l.map(toLatLng));
    let worst = 0;
    for (const p of samples(from, step)) worst = Math.max(worst, Math.min(...targets.map((t) => distanceToPoints(toLatLng(p), t))));
    return worst;
  };
  return Math.max(oneWay(la, lb), oneWay(lb, la));
}

type Box = [number, number, number, number];
function bbox(g: ZoneGeometry | LineGeometry): Box {
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const l of polylines(g)) for (const [x, y] of l) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  return b;
}
const boxesMeet = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/** The interiors of two zones share ground (touching along an edge or at a corner does not count). */
export function zonesOverlap(a: ZoneGeometry, b: ZoneGeometry): boolean {
  if (!boxesMeet(bbox(a), bbox(b))) return false;
  const pa = polygonsOf(a), pb = polygonsOf(b);
  for (const x of pa) for (const y of pb) {
    for (const rx of x) for (const ry of y)
      for (let i = 0; i < rx.length - 1; i++) for (let j = 0; j < ry.length - 1; j++)
        if (crossesProperly(rx[i]!, rx[i + 1]!, ry[j]!, ry[j + 1]!)) return true;
    if (probeInside(x, y) || probeInside(y, x)) return true;
  }
  return false;
}

/** Some point strictly inside `x` (a vertex, an edge midpoint or an interior sample) is strictly inside `y`. */
function probeInside(x: Ring[], y: Ring[]): boolean {
  for (const r of x)
    for (let i = 0; i < r.length - 1; i++) {
      const v = r[i]!, w = r[i + 1]!;
      if (inPolygon(v, y) === 'inside' || inPolygon([(v[0] + w[0]) / 2, (v[1] + w[1]) / 2], y) === 'inside') return true;
    }
  // With no crossing and no vertex or edge midpoint inside, the zones are disjoint, or one lies
  // within the other (identical shapes included): a genuine interior point of x settles it.
  const p = interiorPoint(x);
  return p !== null && inPolygon(p, y) === 'inside';
}

/**
 * A point strictly inside a polygon (outside its holes): scan horizontal lines between the ring
 * vertices' heights and take the middle of the first span that is inside.
 */
export function interiorPoint(rings: Ring[]): Position | null {
  const ys = [...new Set(rings[0]!.map((q) => q[1]))].sort((a, b) => a - b);
  for (let k = 0; k < ys.length - 1; k++) {
    const y = (ys[k]! + ys[k + 1]!) / 2;
    const xs: number[] = [];
    for (const r of rings)
      for (let i = 0; i < r.length - 1; i++) {
        const a = r[i]!, b = r[i + 1]!;
        if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
      }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const m: Position = [(xs[i]! + xs[i + 1]!) / 2, y];
      if (xs[i + 1]! > xs[i]! && inPolygon(m, rings) === 'inside') return m;
    }
  }
  return null;
}

/** The point half way along a line (along its first part for a MultiLineString's longest part). */
export function lineMidpoint(g: LineGeometry): Position {
  const parts = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
  const len = (l: Position[]) => l.slice(1).reduce((s, p, i) => s + metres(l[i]!, p), 0);
  const l = parts.reduce((best, p) => (len(p) > len(best) ? p : best), parts[0]!);
  let left = len(l) / 2;
  for (let i = 0; i < l.length - 1; i++) {
    const d = metres(l[i]!, l[i + 1]!);
    if (left <= d) { const t = d ? left / d : 0; return [l[i]![0] + (l[i + 1]![0] - l[i]![0]) * t, l[i]![1] + (l[i + 1]![1] - l[i]![1]) * t]; }
    left -= d;
  }
  return l.at(-1)!;
}

interface Tagged { f: GeometryFeature; ref: FindingRef }

const refOf = (imp: ValidatedImport, f: GeometryFeature): FindingRef => ({ file: imp.file, sourceKind: imp.meta?.source.kind ?? null, featureId: f.id });

/**
 * Compare every valid feature from every file. Nothing is picked: each disagreement becomes a
 * finding that names all the sources involved.
 */
export function findConflicts(imports: readonly ValidatedImport[], opts: { toleranceM?: number; catalogue?: readonly CatalogueSegment[] } = {}): Finding[] {
  const tol = opts.toleranceM ?? DEFAULT_TOLERANCE_M;
  const findings: Finding[] = [];
  const add = (f: Omit<Finding, 'severity'>) => findings.push({ ...f, severity: NOTICE_KINDS.includes(f.kind) ? 'notice' : 'conflict' });

  const byKey = new Map<string, Tagged[]>();
  for (const imp of imports) for (const f of imp.features) {
    const k = `${f.dataset}\0${featureKey(f)}`;
    byKey.set(k, [...(byKey.get(k) ?? []), { f, ref: refOf(imp, f) }]);
  }

  // Same zone or segment from more than one file.
  for (const group of byKey.values()) {
    if (group.length < 2) continue;
    const { f } = group[0]!;
    const key = featureKey(f);
    let gap = 0;
    for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) gap = Math.max(gap, shapeGapM(group[i]!.f.geometry, group[j]!.f.geometry));
    if (gap > tol)
      add({ kind: 'geometry-mismatch', dataset: f.dataset, key, refs: group.map((g) => g.ref), detail: `Shapes differ by up to ${Math.round(gap)} m (tolerance ${tol} m)`, distanceM: Math.round(gap * 10) / 10 });
    const labels = group.map(({ f: x }) => attributeLabel(x));
    const distinct = [...new Set(labels.map((l) => l.compare))];
    if (distinct.length > 1)
      add({ kind: 'attribute-mismatch', dataset: f.dataset, key, refs: group.map((g) => g.ref), detail: `Sources disagree: ${[...new Set(labels.map((l) => l.show))].join(' / ')}` });
  }

  // One representative per key for the checks between different zones and segments.
  const reps = [...byKey.values()].map((g) => g[0]!);
  const zones = reps.filter((t): t is Tagged & { f: ZoneFeature } => t.f.dataset === 'zones');
  const lines = reps.filter((t): t is Tagged & { f: SegmentLineFeature } => t.f.dataset === 'segment-lines');

  // Different zones of one scheme on the same ground: every source's version is compared, and a
  // finding names only the versions that actually overlap.
  for (let i = 0; i < zones.length; i++) for (let j = i + 1; j < zones.length; j++) {
    const a = zones[i]!.f.properties, b = zones[j]!.f.properties;
    if (a.scheme !== b.scheme) continue;
    const va = byKey.get(`zones\0${a.zoneId}`)!, vb = byKey.get(`zones\0${b.zoneId}`)!;
    const refs = new Map<Tagged, FindingRef>();
    for (const x of va) for (const y of vb)
      if (zonesOverlap(x.f.geometry as ZoneGeometry, y.f.geometry as ZoneGeometry)) { refs.set(x, x.ref); refs.set(y, y.ref); }
    if (refs.size) add({ kind: 'zone-overlap', dataset: 'zones', key: `${a.zoneId} + ${b.zoneId}`, refs: [...refs.values()], detail: `${a.zoneId} and ${b.zoneId} cover the same ground` });
  }

  // Unnamed lines are listed, with their source IDs and from/to labels (D28).
  for (const group of byKey.values()) {
    const unnamed = group.filter((t): t is Tagged & { f: SegmentLineFeature } => t.f.dataset === 'segment-lines' && t.f.properties.street === '');
    if (!unnamed.length) continue;
    const p = unnamed[0]!.f.properties;
    const ends = p.fromStreet || p.toStreet ? `, ${p.fromStreet ?? '?'} to ${p.toStreet ?? '?'}` : '';
    add({ kind: 'unnamed-segment', dataset: 'segment-lines', key: featureKey(unnamed[0]!.f), refs: unnamed.map((t) => t.ref), detail: `${p.segmentId} has no street name${p.roadSegmentId ? ` (road segment ${p.roadSegmentId}${ends})` : ends ? ` (${ends.slice(2)})` : ''}` });
  }

  const byName = new Map<string, (Tagged & { f: SegmentLineFeature })[]>();
  for (const t of lines) {
    const p = t.f.properties;
    if (!p.street || !p.fromStreet || !p.toStreet) continue;
    const k = `${segmentNameKey(p.street, p.fromStreet, p.toStreet)}|${p.side ?? 'both'}`;
    byName.set(k, [...(byName.get(k) ?? []), t]);
  }
  for (const group of byName.values()) {
    const ids = [...new Set(group.map((t) => t.f.properties.segmentId))];
    if (ids.length < 2) continue;
    const p = group[0]!.f.properties;
    add({ kind: 'name-collision', dataset: 'segment-lines', key: ids.join(' + '), refs: group.flatMap((t) => byKey.get(`segment-lines\0${featureKey(t.f)}`)!.map((x) => x.ref)), detail: `${ids.length} segment IDs for ${p.street} between ${p.fromStreet} and ${p.toStreet}` });
  }

  if (opts.catalogue) catalogueChecks(opts.catalogue, imports, tol, add);
  return findings;
}

function attributeLabel(f: GeometryFeature): { compare: string; show: string } {
  if (f.dataset === 'zones') return { compare: (f.properties.displayName ?? '').toLowerCase(), show: f.properties.displayName ?? '(no name)' };
  const p = f.properties;
  const name = segmentNameKey(p.street, p.fromStreet ?? '', p.toStreet ?? '');
  return {
    compare: `${name}|${p.roadSegmentId ?? ''}`,
    show: `${p.street || '(no street name)'} (${p.fromStreet ?? '?'} to ${p.toStreet ?? '?'})${p.roadSegmentId ? ` road segment ${p.roadSegmentId}` : ''}`,
  };
}

/**
 * Coverage and zone checks against the segment list. Every source's version of every line and zone
 * is used, so the result doesn't depend on the order of the files: a finding names the versions
 * that produced it.
 */
function catalogueChecks(catalogue: readonly CatalogueSegment[], imports: readonly ValidatedImport[], tol: number, add: (f: Omit<Finding, 'severity'>) => void) {
  const known = new Map(catalogue.map((s) => [s.segmentId, s]));
  const lines: (Tagged & { f: SegmentLineFeature })[] = [];
  const schemes = new Map<ZoneScheme, ZoneFeature[]>();
  for (const imp of imports) for (const f of imp.features) {
    if (f.dataset === 'segment-lines') lines.push({ f, ref: refOf(imp, f) });
    else schemes.set(f.properties.scheme, [...(schemes.get(f.properties.scheme) ?? []), f]);
  }
  const withLines = new Set(lines.map((t) => t.f.properties.segmentId));
  for (const s of catalogue)
    if (!withLines.has(s.segmentId))
      add({ kind: 'missing-geometry', dataset: 'segment-lines', key: s.segmentId, refs: [], detail: `No source has a line for ${s.street} (${s.fromStreet} to ${s.toStreet})` });

  // Group results by line key and outcome, so agreeing versions share one finding.
  const grouped = new Map<string, { kind: FindingKind; key: string; detail: string; refs: FindingRef[] }>();
  const note = (kind: FindingKind, key: string, detail: string, ref: FindingRef) => {
    const k = `${kind}\0${key}\0${detail}`;
    const g = grouped.get(k) ?? { kind, key, detail, refs: [] };
    g.refs.push(ref);
    grouped.set(k, g);
  };
  for (const t of lines) {
    const p = t.f.properties;
    const key = featureKey(t.f);
    const seg = known.get(p.segmentId);
    if (!seg) { note('unknown-segment', key, `${p.segmentId} is not in the segment list`, t.ref); continue; }
    const mid = lineMidpoint(t.f.geometry);
    const label = `${p.street || p.segmentId} (${p.fromStreet ?? '?'} to ${p.toStreet ?? '?'})`;
    for (const [scheme, zs] of schemes) {
      const listedHere = seg.zoneIds.filter((id) => id.includes(`-${scheme}-`));
      if (listedHere.length === 0) continue;
      // Every version of every zone: near any version's edge is a boundary; inside any version counts.
      const nearEdge = zs.some((z) => inZone(mid, z.geometry) === 'boundary' || polylines(z.geometry).some((r) => distanceToPoints(toLatLng(mid), r.map(toLatLng)) <= tol));
      if (nearEdge) { note('zone-boundary', key, `${label} runs along a ${scheme} zone edge; listed in ${listedHere.join(', ')}`, t.ref); continue; }
      const inside = [...new Set(zs.filter((z) => inZone(mid, z.geometry) === 'inside').map((z) => z.properties.zoneId))].sort();
      if (inside.length === 1 && listedHere.includes(inside[0]!)) continue;
      const found = inside.length === 0 ? `is outside every ${scheme} zone` : inside.length === 1 ? `lies in ${inside[0]}` : `lies in more than one zone (${inside.join(', ')})`;
      note('zone-mismatch', key, `${label} ${found}; the segment list gives ${listedHere.join(', ')}`, t.ref);
    }
  }
  for (const g of grouped.values()) add({ kind: g.kind, dataset: 'segment-lines', key: g.key, refs: g.refs, detail: g.detail });
}

/* ───────────────────────────── Adapters ───────────────────────────── */

/**
 * The bundled City of Melbourne road reference (public/geo/com-road-axes.json) as a contract file
 * of segment lines. Each line is the segment's straight start→end axis, not the street's shape
 * (D10), so it suits checks and tests, not side-of-street work.
 */
export function axesToImport(rows: readonly RoadAxisRow[], source: ImportSource, council = 'com') {
  return {
    type: 'FeatureCollection',
    civicmaps: { contract: GEOMETRY_CONTRACT, version: GEOMETRY_CONTRACT_VERSION, dataset: 'segment-lines', council, source },
    features: rows.map(([id, street, from, to, sLat, sLng, eLat, eLng]) => ({
      type: 'Feature',
      id: `${council}-${id}`,
      geometry: { type: 'LineString', coordinates: [[sLng, sLat], [eLng, eLat]] },
      // The road reference has null for an unnamed lane: kept empty, never named here (D28).
      properties: { segmentId: `${council}-${id}`, street: (street ?? '').trim(), roadSegmentId: id, ...(from?.trim() ? { fromStreet: from.trim() } : {}), ...(to?.trim() ? { toStreet: to.trim() } : {}) },
    })),
  };
}

/**
 * The segments of a timed-segments CSV (docs/IMPORT-TEMPLATES.md; e.g.
 * datasets/copp-road-segments-2026-12) for the coverage and zone checks. One entry per segment_id;
 * patrol_zone and permit_area become zone IDs (`copp-patrol-13`, `copp-rpa-25`).
 */
export function catalogueFromSegmentCsv(rows: readonly (readonly string[])[], council: string): CatalogueSegment[] {
  const [header, ...body] = rows;
  if (!header) return [];
  const col = (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name);
  const c = { id: col('segment_id'), road: col('road'), from: col('between_from'), to: col('between_to'), zone: col('patrol_zone'), rpa: col('permit_area') };
  if (c.id < 0 || c.road < 0) throw new Error('The CSV needs segment_id and road columns');
  const out = new Map<string, CatalogueSegment>();
  for (const r of body) {
    const id = r[c.id]?.trim();
    if (!id) continue;
    const s = out.get(id) ?? { segmentId: id, street: r[c.road]?.trim() ?? '', fromStreet: r[c.from]?.trim() ?? '', toStreet: r[c.to]?.trim() ?? '', zoneIds: [] };
    for (const [i, scheme] of [[c.zone, 'patrol'], [c.rpa, 'rpa']] as const) {
      // permit_area may list other accepted areas after the kerb's own (WS7: "23;24;23B"): the zone is the first.
      const code = i >= 0 ? (r[i]?.split(/[;,|]/)[0] ?? '').trim().toLowerCase() : '';
      if (code && /^[a-z0-9-]+$/.test(code)) { const z = `${council}-${scheme}-${code}`; if (!s.zoneIds.includes(z)) s.zoneIds.push(z); }
    }
    out.set(id, s);
  }
  return [...out.values()];
}

/* ───────────────────────────── Report ───────────────────────────── */

export interface GeometryReport {
  contract: typeof GEOMETRY_CONTRACT;
  version: number;
  generatedAt: string;
  council: string;
  toleranceM: number;
  files: { file: string; dataset: GeometryDataset | null; sourceKind: SourceKind | null; sourceName: string | null; features: number; valid: number; invalid: number }[];
  issues: (ImportIssue & { file: string })[];
  conflicts: Finding[];
  notices: Finding[];
  /** True when every feature was valid and no conflict needs review. */
  clean: boolean;
}

export function buildReport(imports: readonly ValidatedImport[], findings: readonly Finding[], opts: { council: string; toleranceM: number; generatedAt: string }): GeometryReport {
  const issues = imports.flatMap((i) => i.issues.map((x) => ({ ...x, file: i.file })));
  const conflicts = findings.filter((f) => f.severity === 'conflict');
  return {
    contract: GEOMETRY_CONTRACT,
    version: GEOMETRY_CONTRACT_VERSION,
    generatedAt: opts.generatedAt,
    council: opts.council,
    toleranceM: opts.toleranceM,
    files: imports.map((i) => ({
      file: i.file, dataset: i.meta?.dataset ?? null, sourceKind: i.meta?.source.kind ?? null, sourceName: i.meta?.source.name ?? null,
      features: i.featureCount, valid: i.features.length, invalid: i.featureCount - i.features.length,
    })),
    issues,
    conflicts,
    notices: findings.filter((f) => f.severity === 'notice'),
    clean: issues.length === 0 && conflicts.length === 0,
  };
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** The report for a person: what was read, what was left out, and what needs a decision. */
export function reportMarkdown(r: GeometryReport): string {
  const out: string[] = [];
  out.push(`# Geometry import report: ${r.council}`, '');
  out.push(`Generated ${r.generatedAt}. Contract \`${r.contract}\` v${r.version}. Shapes may differ by up to ${r.toleranceM} m before they count as a mismatch.`, '');
  out.push(r.clean ? '**Clean:** every feature is valid and no source disagrees.' : `**Needs review:** ${r.issues.length} invalid or rejected item(s), ${r.conflicts.length} conflict(s). Nothing was picked automatically.`, '');
  out.push('## Files', '', '| File | Dataset | Source | Features | Valid | Left out |', '|---|---|---|---|---|---|');
  for (const f of r.files) out.push(`| ${cell(f.file)} | ${f.dataset ?? '—'} | ${f.sourceKind ? `${f.sourceKind}: ${cell(f.sourceName ?? '')}` : '—'} | ${f.features} | ${f.valid} | ${f.invalid} |`);
  out.push('');
  if (r.issues.length) {
    out.push('## Invalid or rejected', '', '| File | Feature | Problem |', '|---|---|---|');
    for (const i of r.issues) out.push(`| ${cell(i.file)} | ${i.featureId ? cell(i.featureId) : i.index === null ? '(file)' : `#${i.index + 1}`} | ${i.code}: ${cell(i.message)} |`);
    out.push('');
  }
  const findingTable = (title: string, list: readonly Finding[]) => {
    if (!list.length) return;
    out.push(`## ${title}`, '', '| Kind | Key | Detail | Sources |', '|---|---|---|---|');
    for (const f of list) out.push(`| ${f.kind} | ${cell(f.key)} | ${cell(f.detail)} | ${f.refs.map((x) => `${cell(x.file)}${x.featureId ? ` (${cell(x.featureId)})` : ''}`).join('<br>') || '—'} |`);
    out.push('');
  };
  findingTable('Conflicts for review', r.conflicts);
  findingTable('Notices', r.notices);
  return out.join('\n');
}
