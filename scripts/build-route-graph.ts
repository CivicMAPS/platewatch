/**
 * Build the route planner's street network (public/geo/route-graph.json) for one council.
 *
 *   npm run geo:route-graph -- --streets <extract.json|extract.osm> --council copp \
 *     [--elevation terrarium|none] [--out public/geo/route-graph.json] [--cache .cache/terrain]
 *
 * --streets   An OpenStreetMap extract of the council's streets: Overpass JSON (`[out:json]`, ways
 *             with `out geom` or with their nodes) or an OSM XML file. Data © OpenStreetMap
 *             contributors (ODbL); the app already credits them on the map.
 * --elevation `terrarium` (default): heights from the open AWS Terrain Tiles (zoom 15), sampled
 *             bilinearly; downloaded tiles are kept in --cache. `none`: no heights (walking times
 *             then ignore slope). A finer model (e.g. a 1 m bare-earth DEM) can replace this later.
 *
 * The rules for which ways count for walking and driving are in src/lib/routeGraphBuild.ts.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildRouteGraph, parseOsm } from '../src/lib/routeGraphBuild.ts';
import { loadRouteGraph } from '../src/lib/routeGraph.ts';
import { decodePng, terrariumHeight, TERRARIUM_ZOOM, tileOf } from './terrarium.ts';

const { values } = parseArgs({
  options: {
    streets: { type: 'string' },
    council: { type: 'string' },
    elevation: { type: 'string', default: 'terrarium' },
    out: { type: 'string', default: 'public/geo/route-graph.json' },
    cache: { type: 'string', default: '.cache/terrain' },
  },
});
if (!values.streets || !values.council) {
  console.error('Usage: npm run geo:route-graph -- --streets <extract> --council <code> [--elevation terrarium|none] [--out file]');
  process.exit(2);
}

const osm = parseOsm(readFileSync(values.streets, 'utf8'));
console.log(`Read ${osm.nodes.size} nodes and ${osm.ways.length} ways from ${values.streets}`);

type Tile = { width: number; height: number; rgb: (x: number, y: number) => [number, number, number] };
const tiles = new Map<string, Tile | null>();

async function tile(x: number, y: number): Promise<Tile | null> {
  const key = `${x}/${y}`;
  if (tiles.has(key)) return tiles.get(key)!;
  const file = join(values.cache!, `${TERRARIUM_ZOOM}-${x}-${y}.png`);
  let bytes: Buffer | null = existsSync(file) ? readFileSync(file) : null;
  if (!bytes) {
    const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${TERRARIUM_ZOOM}/${x}/${y}.png`;
    const response = await fetch(url);
    if (response.ok) {
      bytes = Buffer.from(await response.arrayBuffer());
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    } else console.warn(`No elevation tile ${url} (${response.status})`);
  }
  const t = bytes ? decodePng(bytes) : null;
  tiles.set(key, t);
  return t;
}

let elevationSource = 'none';
const heights = new Map<string, number | null>();
if (values.elevation === 'terrarium') {
  elevationSource = `AWS Terrain Tiles (terrarium, zoom ${TERRARIUM_ZOOM})`;
  // Fetch every tile the extract touches first, then sample synchronously.
  const needed = new Set<string>();
  for (const p of osm.nodes.values()) {
    const t = tileOf(p.lat, p.lng);
    const px = t.x * 256 - 0.5, py = t.y * 256 - 0.5;
    for (const gx of [px, px + 1]) for (const gy of [py, py + 1]) needed.add(`${Math.floor(Math.floor(gx) / 256)}/${Math.floor(Math.floor(gy) / 256)}`);
  }
  console.log(`Elevation: ${needed.size} tiles`);
  for (const key of needed) { const [x, y] = key.split('/').map(Number); await tile(x!, y!); }
  for (const p of osm.nodes.values()) heights.set(`${p.lat},${p.lng}`, terrariumHeight(p.lat, p.lng, (x, y) => tiles.get(`${x}/${y}`) ?? null));
} else if (values.elevation !== 'none') {
  console.error(`Unknown --elevation ${values.elevation}`);
  process.exit(2);
}

const graph = buildRouteGraph(osm, values.council, { streets: `OpenStreetMap contributors (${values.streets.split('/').pop()})`, elevation: elevationSource },
  (lat, lng) => heights.get(`${lat},${lng}`) ?? null);
const check = loadRouteGraph(graph, values.council);
if (!check.graph) { console.error('The built file fails its own contract:', check.issues); process.exit(1); }
mkdirSync(dirname(values.out!), { recursive: true });
writeFileSync(values.out!, JSON.stringify(graph));
const withHeight = graph.nodes.filter(n => n[2] !== null).length;
console.log(`Wrote ${values.out}: ${graph.nodes.length} nodes (${withHeight} with a height), ${graph.edges.length} edges, ${graph.names.length} street names`);
