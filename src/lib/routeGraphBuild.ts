/**
 * Builds the route planner's street network file (src/lib/routeGraph.ts) from an OpenStreetMap
 * street extract: Overpass JSON (`[out:json]`, ways with their nodes) or OSM XML (an `.osm` file).
 * Used by `npm run geo:route-graph`; kept here, pure and tested, so the rules are in one place.
 *
 * - Walking: any street or path people may walk on (not motorways, and not where foot=no or the
 *   way is private). One-way streets can be walked both ways.
 * - Vehicle: roads a car may use (not footways, paths, steps or private roads); one-way streets
 *   and roundabouts one way only, with `oneway=-1` turned round.
 * - Elevation: a height per node from the elevation model the caller passes in.
 */
import { ROAD_KMH } from './routeCost';
import { DRIVE, metres, ONEWAY, ROUTE_GRAPH_CONTRACT, ROUTE_GRAPH_VERSION, WALK, type RouteGraphFile } from './routeGraph';

export interface OsmWay { id: number; nodes: number[]; tags: Record<string, string> }
export interface OsmData { nodes: Map<number, { lat: number; lng: number }>; ways: OsmWay[] }

/** Read Overpass JSON or OSM XML. */
export function parseOsm(text: string): OsmData {
  const nodes = new Map<number, { lat: number; lng: number }>();
  const ways: OsmWay[] = [];
  const trimmed = text.trimStart();
  if (trimmed.startsWith('{')) {
    const json = JSON.parse(text) as { elements?: { type: string; id: number; lat?: number; lon?: number; nodes?: number[]; tags?: Record<string, string> }[] };
    for (const e of json.elements ?? []) {
      if (e.type === 'node' && typeof e.lat === 'number' && typeof e.lon === 'number') nodes.set(e.id, { lat: e.lat, lng: e.lon });
      else if (e.type === 'way' && Array.isArray(e.nodes)) ways.push({ id: e.id, nodes: e.nodes, tags: e.tags ?? {} });
    }
    return { nodes, ways };
  }
  const attr = (s: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(s)?.[1];
  const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  for (const m of text.matchAll(/<node\s[^>]*?\/?>/g)) {
    const id = Number(attr(m[0], 'id')), lat = Number(attr(m[0], 'lat')), lng = Number(attr(m[0], 'lon'));
    if (Number.isFinite(id) && Number.isFinite(lat) && Number.isFinite(lng)) nodes.set(id, { lat, lng });
  }
  for (const m of text.matchAll(/<way\s([^>]*)>([\s\S]*?)<\/way>/g)) {
    const id = Number(attr(' ' + m[1], 'id'));
    const refs = [...m[2]!.matchAll(/<nd\s+ref="(\d+)"/g)].map(r => Number(r[1]));
    const tags: Record<string, string> = {};
    for (const t of m[2]!.matchAll(/<tag\s+k="([^"]*)"\s+v="([^"]*)"/g)) tags[unescape(t[1]!)] = unescape(t[2]!);
    ways.push({ id, nodes: refs, tags });
  }
  return { nodes, ways };
}

const WALK_ONLY = new Set(['footway', 'path', 'pedestrian', 'steps', 'cycleway', 'bridleway', 'corridor', 'track']);
const NO_WALK = new Set(['motorway', 'motorway_link']);
const NOT_A_WAY = new Set(['proposed', 'construction', 'abandoned', 'platform', 'raceway', 'bus_guideway', 'escape', 'elevator']);
const CLOSED = new Set(['no', 'private']);

/** What a way allows, from its OSM tags: walking, driving, and the vehicle direction. */
export function wayAccess(tags: Record<string, string>): { walk: boolean; drive: boolean; oneway: 0 | 1 | -1; kmh: number } | null {
  const hw = tags.highway;
  if (!hw || NOT_A_WAY.has(hw) || tags.area === 'yes') return null;
  const access = tags.access;
  const walk = !NO_WALK.has(hw) && !CLOSED.has(tags.foot ?? '') && !(CLOSED.has(access ?? '') && !['yes', 'designated', 'permissive'].includes(tags.foot ?? ''));
  const motor = tags.motor_vehicle ?? tags.motorcar ?? tags.vehicle ?? access;
  const drive = (hw in ROAD_KMH) && !WALK_ONLY.has(hw) && !CLOSED.has(motor ?? '') && tags.service !== 'parking_aisle' || hw === 'service' && !CLOSED.has(motor ?? '') && tags.service !== 'parking_aisle';
  const ow = tags.oneway;
  const oneway: 0 | 1 | -1 = ow === '-1' || ow === 'reverse' ? -1 : ow === 'yes' || ow === '1' || ow === 'true' || tags.junction === 'roundabout' || hw === 'motorway' ? 1 : 0;
  if (!walk && !drive) return null;
  return { walk, drive, oneway: drive ? oneway : 0, kmh: ROAD_KMH[hw] ?? 15 };
}

/**
 * The network file for `council`. `elevation(lat, lng)` gives metres above sea level, or null
 * where the model has none. Nodes are kept only where a usable way passes.
 */
export function buildRouteGraph(osm: OsmData, council: string, source: { streets: string; elevation: string },
  elevation: (lat: number, lng: number) => number | null, builtAt = new Date().toISOString(), smoothMetres = 60): RouteGraphFile {
  const index = new Map<number, number>();
  const nodes: RouteGraphFile['nodes'] = [];
  const edges: RouteGraphFile['edges'] = [];
  const names: string[] = [];
  const nameIndex = new Map<string, number>();
  const nodeOf = (id: number) => {
    let i = index.get(id);
    if (i === undefined) {
      const p = osm.nodes.get(id)!;
      const z = elevation(p.lat, p.lng);
      i = nodes.length;
      nodes.push([+p.lat.toFixed(6), +p.lng.toFixed(6), z === null || !Number.isFinite(z) ? null : Math.round(z * 10) / 10]);
      index.set(id, i);
    }
    return i;
  };
  for (const way of osm.ways) {
    const a = wayAccess(way.tags);
    if (!a) continue;
    const refs = way.nodes.filter(id => osm.nodes.has(id));
    if (refs.length < 2) continue;
    const name = way.tags.name?.trim();
    let n = -1;
    if (name) { n = nameIndex.get(name) ?? names.length; if (n === names.length) { names.push(name); nameIndex.set(name, n); } }
    const flags = (a.walk ? WALK : 0) | (a.drive ? DRIVE : 0) | (a.oneway ? ONEWAY : 0);
    const ordered = a.oneway === -1 ? [...refs].reverse() : refs;
    for (let k = 1; k < ordered.length; k++) {
      if (ordered[k] === ordered[k - 1]) continue;
      edges.push([nodeOf(ordered[k - 1]!), nodeOf(ordered[k]!), flags, a.kmh, n]);
    }
  }
  smoothHeights(nodes, edges, smoothMetres);
  return {
    civicmaps: { contract: ROUTE_GRAPH_CONTRACT, version: ROUTE_GRAPH_VERSION, council, builtAt, source },
    nodes, edges, names,
  };
}

/**
 * Coarse elevation models see roofs and trees as well as the ground, which shows up as spikes on
 * city streets. Each node takes the median height of the street within `radius` metres of it (by
 * walking along the network), which keeps real hills and drops most single spikes.
 */
export function smoothHeights(nodes: RouteGraphFile['nodes'], edges: RouteGraphFile['edges'], radius: number) {
  if (!(radius > 0)) return;
  const near: { to: number; m: number }[][] = nodes.map(() => []);
  for (const [a, b] of edges) {
    const m = metres({ lat: nodes[a]![0], lng: nodes[a]![1] }, { lat: nodes[b]![0], lng: nodes[b]![1] });
    near[a]!.push({ to: b, m }); near[b]!.push({ to: a, m });
  }
  const raw = nodes.map(n => n[2]);
  const medians: (number | null)[] = nodes.map(() => null);
  const neighbourhoods: number[][] = [];
  for (let i = 0; i < nodes.length; i++) {
    if (raw[i] === null) continue;
    const seen = new Map<number, number>([[i, 0]]);
    const queue = [i];
    while (queue.length) {
      const u = queue.shift()!;
      for (const { to, m } of near[u]!) {
        const d = seen.get(u)! + m;
        if (d <= radius && d < (seen.get(to) ?? Infinity)) { seen.set(to, d); queue.push(to); }
      }
    }
    neighbourhoods[i] = [...seen.keys()];
    const hs = neighbourhoods[i]!.map(k => raw[k]).filter((h): h is number => h !== null).sort((x, y) => x - y);
    const mid = hs.length >> 1;
    medians[i] = hs.length % 2 ? hs[mid]! : (hs[mid - 1]! + hs[mid]!) / 2;
  }
  // Then average the medians over the same reach, so heights change gradually along a street.
  for (let i = 0; i < nodes.length; i++) {
    const hs = (neighbourhoods[i] ?? []).map(k => medians[k]).filter((h): h is number => h !== null && h !== undefined);
    if (hs.length) nodes[i]![2] = Math.round(hs.reduce((a, b) => a + b, 0) / hs.length * 10) / 10;
  }
}
