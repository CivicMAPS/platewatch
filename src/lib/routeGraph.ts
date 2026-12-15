/**
 * The street network the route planner travels on: one static file per council
 * (`public/geo/route-graph.json`), built offline by `npm run geo:route-graph` from an OpenStreetMap
 * street extract and an elevation model. Nodes carry elevation so walking times follow the slope.
 *
 * File format (contract `platewatch.route_graph`, version 1):
 * - `nodes`: `[lat, lng, elevation]`, elevation in metres or null where the model has none;
 * - `edges`: `[from, to, flags, kmh, name]`, flags WALK = 1, DRIVE = 2, ONEWAY = 4 (vehicles may
 *   only go from → to), `kmh` the vehicle planning speed, `name` an index into `names` or -1.
 *
 * Nothing here goes to a server: routes are worked out on the handset.
 */
import { driveSeconds, walkSeconds, type TravelMode } from './routeCost';
import type { LatLng } from './segmentPosition';

export const ROUTE_GRAPH_CONTRACT = 'platewatch.route_graph';
export const ROUTE_GRAPH_VERSION = 1;
export const WALK = 1;
export const DRIVE = 2;
export const ONEWAY = 4;

export interface RouteGraphFile {
  civicmaps: {
    contract: typeof ROUTE_GRAPH_CONTRACT;
    version: number;
    council: string;
    builtAt: string;
    source: { streets: string; elevation: string };
  };
  nodes: [number, number, number | null][];
  edges: [number, number, number, number, number][];
  names: string[];
}

/** Metres between two points (equirectangular: accurate to well under 1 % across a council area). */
export function metres(a: LatLng, b: LatLng): number {
  const k = Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
  return Math.hypot((b.lat - a.lat) * 111_320, (b.lng - a.lng) * 111_320 * k);
}

interface Adjacency { start: Int32Array; to: Int32Array; seconds: Float64Array; metres: Float64Array }

export interface RouteGraph {
  council: string;
  source: RouteGraphFile['civicmaps']['source'];
  size: number;
  /** Whether any node has an elevation (walking times then follow the slope). */
  hasElevation: boolean;
  point(node: number): LatLng;
  elevation(node: number): number | null;
  /** The node nearest a point that the mode can travel from, within `reach` metres, with its distance. */
  nearest(p: LatLng, mode: TravelMode, reach?: number): { node: number; metres: number } | null;
  /** Shortest travel times (seconds) from a node to every node, and the tree to rebuild paths. */
  shortest(from: number, mode: TravelMode): { seconds: Float64Array; metres: Float64Array; previous: Int32Array };
}

export type GraphCheck = { graph: RouteGraph; issues: [] } | { graph: null; issues: string[] };

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Check a route graph file against the contract and load it; a file with any problem loads nothing. */
export function loadRouteGraph(input: unknown, council?: string): GraphCheck {
  const issues: string[] = [];
  const f = input as Partial<RouteGraphFile> | null;
  const meta = f?.civicmaps;
  if (!f || typeof f !== 'object' || !meta || meta.contract !== ROUTE_GRAPH_CONTRACT) return { graph: null, issues: ['not a route graph file'] };
  if (meta.version !== ROUTE_GRAPH_VERSION) issues.push(`unsupported version ${String(meta.version)}`);
  if (council && meta.council !== council) issues.push(`council ${String(meta.council)}, expected ${council}`);
  if (!Array.isArray(f.nodes) || !Array.isArray(f.edges) || !Array.isArray(f.names)) issues.push('nodes, edges and names must be arrays');
  if (issues.length) return { graph: null, issues };
  const nodes = f.nodes!;
  const n = nodes.length;
  const lat = new Float64Array(n), lng = new Float64Array(n), elev = new Float64Array(n);
  let hasElevation = false;
  for (let i = 0; i < n; i++) {
    const row = nodes[i];
    if (!Array.isArray(row) || !isNum(row[0]) || !isNum(row[1]) || Math.abs(row[0]) > 90 || Math.abs(row[1]) > 180 || (row[2] !== null && !isNum(row[2]))) {
      issues.push(`node ${i} is not [lat, lng, elevation]`);
      if (issues.length > 20) break;
      continue;
    }
    lat[i] = row[0]; lng[i] = row[1]; elev[i] = row[2] === null ? NaN : row[2];
    if (row[2] !== null) hasElevation = true;
  }
  for (const [i, e] of f.edges!.entries()) {
    if (!Array.isArray(e) || ![0, 1, 2, 3, 4].every(k => isNum(e[k])) || e[0]! < 0 || e[0]! >= n || e[1]! < 0 || e[1]! >= n
      || e[4]! < -1 || e[4]! >= f.names!.length) {
      issues.push(`edge ${i} is not [from, to, flags, kmh, name]`);
      if (issues.length > 20) break;
    }
  }
  if (issues.length) return { graph: null, issues };

  const point = (i: number): LatLng => ({ lat: lat[i]!, lng: lng[i]! });
  const rise = (a: number, b: number) => Number.isFinite(elev[a]!) && Number.isFinite(elev[b]!) ? elev[b]! - elev[a]! : 0;

  function build(mode: TravelMode): Adjacency {
    const arcs: [number, number, number, number][] = [];
    for (const [a, b, flags, kmh] of f!.edges!) {
      const m = metres(point(a), point(b));
      if (mode === 'walking') {
        if (!(flags & WALK)) continue;
        arcs.push([a, b, walkSeconds(m, rise(a, b)), m], [b, a, walkSeconds(m, rise(b, a)), m]);
      } else {
        if (!(flags & DRIVE)) continue;
        arcs.push([a, b, driveSeconds(m, kmh), m]);
        if (!(flags & ONEWAY)) arcs.push([b, a, driveSeconds(m, kmh), m]);
      }
    }
    const start = new Int32Array(n + 1);
    for (const [a] of arcs) start[a + 1]!++;
    for (let i = 0; i < n; i++) start[i + 1]! += start[i]!;
    const fill = start.slice(0, n);
    const to = new Int32Array(arcs.length), seconds = new Float64Array(arcs.length), len = new Float64Array(arcs.length);
    for (const [a, b, s, m] of arcs) { const k = fill[a]!++; to[k] = b; seconds[k] = s; len[k] = m; }
    return { start, to, seconds, metres: len };
  }
  const adjacency: Partial<Record<TravelMode, Adjacency>> = {};
  const adj = (mode: TravelMode) => adjacency[mode] ??= build(mode);

  // A coarse grid (about 110 m cells) to find the nearest node quickly.
  const CELL = 0.001;
  const grid = new Map<string, number[]>();
  const cell = (la: number, ln: number) => `${Math.floor(la / CELL)},${Math.floor(ln / CELL)}`;
  for (let i = 0; i < n; i++) {
    const key = cell(lat[i]!, lng[i]!);
    (grid.get(key) ?? grid.set(key, []).get(key)!).push(i);
  }

  const graph: RouteGraph = {
    council: meta.council,
    source: meta.source,
    size: n,
    hasElevation,
    point,
    elevation: (i) => Number.isFinite(elev[i]!) ? elev[i]! : null,
    nearest(p, mode, reach = 250) {
      const a = adj(mode);
      const ci = Math.floor(p.lat / CELL), cj = Math.floor(p.lng / CELL);
      const rings = Math.ceil(reach / 80);
      let best: { node: number; metres: number } | null = null;
      for (let r = 0; r <= rings; r++) {
        for (let di = -r; di <= r; di++) for (let dj = -r; dj <= r; dj++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          for (const i of grid.get(`${ci + di},${cj + dj}`) ?? []) {
            if (a.start[i + 1] === a.start[i]) continue; // no way out of this node in this mode
            const d = metres(p, point(i));
            if (d <= reach && (!best || d < best.metres)) best = { node: i, metres: d };
          }
        }
        // Anything in a further ring is at least r cells away (a cell is at least 80 m across here).
        if (best && best.metres <= r * 80) break;
      }
      return best;
    },
    shortest(from, mode) {
      const a = adj(mode);
      const seconds = new Float64Array(n).fill(Infinity);
      const dist = new Float64Array(n).fill(Infinity);
      const previous = new Int32Array(n).fill(-1);
      const heap = new MinHeap();
      seconds[from] = 0; dist[from] = 0;
      heap.push(from, 0);
      while (heap.size) {
        const [u, s] = heap.pop();
        if (s > seconds[u]!) continue;
        for (let k = a.start[u]!; k < a.start[u + 1]!; k++) {
          const v = a.to[k]!, t = s + a.seconds[k]!;
          if (t < seconds[v]!) { seconds[v] = t; dist[v] = dist[u]! + a.metres[k]!; previous[v] = u; heap.push(v, t); }
        }
      }
      return { seconds, metres: dist, previous };
    },
  };
  return { graph, issues: [] };
}

/** The nodes from the search's source to `to`, or [] when `to` cannot be reached. */
export function pathTo(search: { seconds: Float64Array; previous: Int32Array }, to: number): number[] {
  if (!Number.isFinite(search.seconds[to]!)) return [];
  const previous = search.previous;
  const nodes: number[] = [];
  for (let v = to; v !== -1; v = previous[v]!) {
    nodes.push(v);
    if (nodes.length > previous.length) return [];
  }
  return nodes.reverse();
}

class MinHeap {
  private ids: number[] = [];
  private keys: number[] = [];
  get size() { return this.ids.length; }
  push(id: number, key: number) {
    const ids = this.ids, keys = this.keys;
    let i = ids.length;
    ids.push(id); keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p]! <= key) break;
      ids[i] = ids[p]!; keys[i] = keys[p]!; i = p;
    }
    ids[i] = id; keys[i] = key;
  }
  pop(): [number, number] {
    const ids = this.ids, keys = this.keys;
    const top: [number, number] = [ids[0]!, keys[0]!];
    const lastId = ids.pop()!, lastKey = keys.pop()!;
    if (ids.length) {
      let i = 0;
      const n = ids.length;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mk = lastKey;
        if (l < n && keys[l]! < mk) { m = l; mk = keys[l]!; }
        if (r < n && keys[r]! < mk) { m = r; mk = keys[r]!; }
        if (m === i) break;
        ids[i] = ids[m]!; keys[i] = keys[m]!; i = m;
      }
      ids[i] = lastId; keys[i] = lastKey;
    }
    return top;
  }
}
