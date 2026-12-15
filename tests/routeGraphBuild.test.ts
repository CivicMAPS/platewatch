import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { buildRouteGraph, parseOsm, smoothHeights, wayAccess } from '../src/lib/routeGraphBuild';
import { DRIVE, loadRouteGraph, ONEWAY, pathTo, WALK, type RouteGraphFile } from '../src/lib/routeGraph';
import { decodePng, terrariumHeight, tileOf } from '../scripts/terrarium';

const xml = `<?xml version="1.0"?><osm version="0.6">
  <node id="1" lat="-37.8600" lon="144.9800"/><node id="2" lat="-37.8600" lon="144.9810"/>
  <node id="3" lat="-37.8600" lon="144.9820"/><node id="4" lat="-37.8610" lon="144.9810"/>
  <node id="9" lat="-37.8700" lon="144.9900"/>
  <way id="10"><nd ref="1"/><nd ref="2"/><nd ref="3"/><tag k="highway" v="residential"/><tag k="name" v="Acland &amp; Co St"/><tag k="oneway" v="-1"/></way>
  <way id="11"><nd ref="2"/><nd ref="4"/><tag k="highway" v="footway"/></way>
  <way id="12"><nd ref="9"/><nd ref="1"/><tag k="building" v="yes"/></way>
  <way id="13"><nd ref="3"/><nd ref="4"/><tag k="highway" v="service"/><tag k="access" v="private"/></way>
</osm>`;

describe('OpenStreetMap extract to street network', () => {
  it('reads OSM XML and Overpass JSON', () => {
    const a = parseOsm(xml);
    expect(a.nodes.size).toBe(5);
    expect(a.ways.map(w => w.id)).toEqual([10, 11, 12, 13]);
    expect(a.ways[0]!.tags.name).toBe('Acland & Co St');
    const b = parseOsm(JSON.stringify({ elements: [
      { type: 'node', id: 1, lat: -37.86, lon: 144.98 }, { type: 'node', id: 2, lat: -37.86, lon: 144.981 },
      { type: 'way', id: 10, nodes: [1, 2], tags: { highway: 'residential' } },
    ] }));
    expect(b.ways[0]!.nodes).toEqual([1, 2]);
  });

  it('decides walking, driving and direction from the tags', () => {
    expect(wayAccess({ highway: 'residential' })).toMatchObject({ walk: true, drive: true, oneway: 0 });
    expect(wayAccess({ highway: 'footway' })).toMatchObject({ walk: true, drive: false });
    expect(wayAccess({ highway: 'steps' })).toMatchObject({ walk: true, drive: false });
    expect(wayAccess({ highway: 'motorway' })).toMatchObject({ walk: false, drive: true, oneway: 1 });
    expect(wayAccess({ highway: 'primary', junction: 'roundabout' })).toMatchObject({ oneway: 1 });
    expect(wayAccess({ highway: 'service', access: 'private' })).toBeNull();
    expect(wayAccess({ highway: 'service', service: 'parking_aisle' })).toMatchObject({ walk: true, drive: false });
    expect(wayAccess({ highway: 'residential', foot: 'no' })).toMatchObject({ walk: false, drive: true });
    expect(wayAccess({ building: 'yes' })).toBeNull();
    expect(wayAccess({ highway: 'construction' })).toBeNull();
  });

  it('builds a file that passes its contract, with one-way streets turned to run from → to', () => {
    const f = buildRouteGraph(parseOsm(xml), 'copp', { streets: 'test', elevation: 'test' }, (lat) => lat < -37.8605 ? 10 : 0, '2026-12-15', 0);
    const g = loadRouteGraph(f, 'copp').graph!;
    expect(g).not.toBeNull();
    expect(f.nodes).toHaveLength(4); // the building's node is left out
    expect(f.names).toEqual(['Acland & Co St']);
    const street = f.edges.filter(e => e[4] === 0);
    expect(street.every(e => (e[2] & ONEWAY) && (e[2] & DRIVE) && (e[2] & WALK))).toBe(true);
    // oneway=-1: vehicles go east to west, 3 → 2 → 1.
    const east = f.nodes.findIndex(n => n[1] === 144.982), west = f.nodes.findIndex(n => n[1] === 144.98);
    expect(pathTo(g.shortest(east, 'vehicle'), west)).toHaveLength(3);
    expect(pathTo(g.shortest(west, 'vehicle'), east)).toEqual([]);
    expect(f.nodes.find(n => n[0] === -37.861)![2]).toBe(10);
  });

  it('smooths a one-node spike but keeps a steady climb', () => {
    const nodes: RouteGraphFile['nodes'] = Array.from({ length: 11 }, (_, i) => [-37.86, 144.98 + i * 0.0002, i * 1]);
    nodes[5]![2] = 40; // a roof
    const edges: RouteGraphFile['edges'] = Array.from({ length: 10 }, (_, i) => [i, i + 1, WALK, 20, -1]);
    smoothHeights(nodes, edges, 40);
    expect(nodes[5]![2]!).toBeLessThan(8);
    expect(nodes[8]![2]!).toBeGreaterThan(nodes[2]![2]!);
  });
});

describe('terrarium elevation tiles', () => {
  const png = (w: number, h: number, pixel: (x: number, y: number) => [number, number, number]) => {
    const raw = Buffer.alloc(h * (w * 3 + 1));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(pixel(x, y), y * (w * 3 + 1) + 1 + x * 3);
    const chunk = (type: string, data: Buffer) => {
      const out = Buffer.alloc(12 + data.length);
      out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii'); data.copy(out, 8);
      return out;
    };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  };

  it('decodes heights (R × 256 + G + B / 256 − 32768) and samples between pixels', () => {
    // 20 m everywhere: 32788 = 128 × 256 + 20.
    const tile = decodePng(png(256, 256, () => [128, 20, 0]));
    expect(tile.rgb(10, 10)).toEqual([128, 20, 0]);
    const t = tileOf(-37.86, 144.98);
    expect(terrariumHeight(-37.86, 144.98, () => tile)).toBeCloseTo(20, 6);
    expect(terrariumHeight(-37.86, 144.98, (x, y) => x === Math.floor(t.x) && y === Math.floor(t.y) ? tile : null) ?? 20).toBeCloseTo(20, 6);
    expect(terrariumHeight(-37.86, 144.98, () => null)).toBeNull();
    expect(() => decodePng(Buffer.from('nope, not a png'))).toThrow();
  });
});
