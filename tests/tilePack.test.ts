import { describe, expect, it, vi } from 'vitest';
import { downloadPack, packAllowed, packs, packTileCount, removePack, tilesFor, tileUrl, zoneBounds, MAX_PACK_TILES } from '../src/lib/tilePack';
import { timed } from './fixtures';

// WS3 5.1 (OQ26-11 / OQ34-1): offline street tiles per patrol zone.
describe('offline tile packs', () => {
  const a = timed({ id: 'a', patrolZone: '10', bayPoints: [{ bay: 1, lat: -37.8136, lng: 144.9631 }, { bay: 2, lat: -37.8146, lng: 144.9651 }] });
  const b = timed({ id: 'b', patrolZone: '11', bayPoints: [{ bay: 1, lat: -37.9, lng: 145.1 }] });

  it("bounds from the zone's bay positions and GPS fixes of its scans, padded", () => {
    const bounds = zoneBounds([a, b], [], '10')!;
    expect(bounds.west).toBeLessThan(144.9631);
    expect(bounds.east).toBeGreaterThan(144.9651);
    expect(bounds.north).toBeGreaterThan(-37.8136);
    expect(bounds.south).toBeLessThan(-37.8146);
    expect(zoneBounds([a], [], '12')).toBeNull();
    const scan = { listId: 'c', meta: { location: { latitude: -37.82, longitude: 144.97 } } } as never;
    expect(zoneBounds([timed({ id: 'c', patrolZone: '12' })], [scan], '12')).not.toBeNull();
  });

  it("tiles cover every rendered zoom and stay within one pack's limit for a few streets", () => {
    const tiles = tilesFor(zoneBounds([a], [], '10')!);
    expect(new Set(tiles.map((t) => t.z))).toEqual(new Set(Array.from({ length: 19 }, (_, zoom) => zoom)));
    expect(tiles.length).toBeLessThan(MAX_PACK_TILES);
    // Melbourne CBD at z18: x ≈ 236,477, y ≈ 160,960.
    const z18 = tiles.filter((t) => t.z === 18);
    expect(Math.min(...z18.map((t) => t.x))).toBeGreaterThan(236_000);
    expect(tileUrl('https://tiles.example.org', z18[0]!)).toMatch(/^https:\/\/tiles\.example\.org\/18\/\d+\/\d+\.png$/);
  });

  it('includes zoom 13 for sightings about 3.5 km apart in a patrol zone', () => {
    const wider = { ...a, bayPoints: [{ bay: 1, lat: -37.81, lng: 144.90 }, { bay: 2, lat: -37.81, lng: 144.94 }] };
    const bounds = zoneBounds([wider], [], '10')!;
    const pack = tilesFor(bounds);
    expect(pack.filter((tile) => tile.z === 13)).toEqual(tilesFor(bounds, [13]));
    expect(pack.some((tile) => tile.z === 13)).toBe(true);
    expect(pack.length).toBeLessThan(MAX_PACK_TILES);
    expect(packTileCount(bounds)).toBe(pack.length);
  });

  it('rejects a distant location before opening the cache and can still remove the original tiles', async () => {
    const bounds = { west: 144.96, east: 151.21, north: -33.86, south: -37.81 };
    const count = packTileCount(bounds);
    expect(count).toBeGreaterThan(1_000_000);
    const origin = 'https://tiles.example.org';
    const included = new Request(`${origin}/0/0/0.png`);
    const outside = new Request(`${origin}/18/0/0.png`);
    const otherOrigin = new Request('https://other.example.org/0/0/0.png');
    const remove = vi.fn();
    const open = vi.fn(async () => ({ keys: async () => [included, outside, otherOrigin], delete: remove }));
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify([{ zone: '10', tiles: 19, at: 0, origin }]), setItem });
    vi.stubGlobal('caches', { open });
    try {
      await expect(downloadPack({ zone: '10', bounds, origin })).rejects.toThrow(`Zone too large for one pack (${count} tiles).`);
      expect(open).not.toHaveBeenCalled();
      await removePack('10', bounds);
      expect(remove.mock.calls).toEqual([[included]]);
      expect(setItem).toHaveBeenCalledWith('platewatch-tile-packs', '[]');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("never bulk-downloads from OpenStreetMap's public servers", () => {
    expect(packAllowed('https://tile.openstreetmap.org')).toBe(false);
    expect(packAllowed(undefined)).toBe(false);
    expect(packAllowed('https://tiles.council.example.gov.au')).toBe(true);
  });

  it('rejects failed HTTP tiles and reuses completed tiles on retry', async () => {
    const storage = new Map<string, string>();
    const tiles = new Map<string, Response>();
    let failing = true;
    vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k), setItem: (k: string, v: string) => storage.set(k, v) });
    vi.stubGlobal('caches', { open: async () => ({ match: (url: string) => tiles.get(url), put: (url: string, response: Response) => tiles.set(url, response) }) });
    const fetchTile = vi.fn(async (url: string) => new Response(null, { status: failing && url.endsWith('/0/0/0.png') ? 429 : 200 }));
    vi.stubGlobal('fetch', fetchTile);
    try {
      const point = { west: 144.96, east: 144.96, north: -37.81, south: -37.81 };
      const input = { zone: '10', bounds: point, origin: 'https://tiles.example.org' };
      await expect(downloadPack(input)).rejects.toThrow('HTTP 429');
      expect(packs()).toEqual([]);
      expect(tiles.size).toBeGreaterThan(0);
      const cached = [...tiles.keys()];
      failing = false;
      fetchTile.mockClear();
      await expect(downloadPack(input)).resolves.toMatchObject({ tiles: tilesFor(point).length });
      expect(packs()).toHaveLength(1);
      expect(fetchTile.mock.calls.every(([url]) => !cached.includes(url))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
