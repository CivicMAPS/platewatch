import { describe, expect, it } from 'vitest';
import { packAllowed, tilesFor, tileUrl, zoneBounds, MAX_PACK_TILES } from '../src/lib/tilePack';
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

  it("tiles cover the bounds at zooms 14–18 and stay within one pack's limit for a few streets", () => {
    const tiles = tilesFor(zoneBounds([a], [], '10')!);
    expect(new Set(tiles.map((t) => t.z))).toEqual(new Set([14, 15, 16, 17, 18]));
    expect(tiles.length).toBeLessThan(MAX_PACK_TILES);
    // Melbourne CBD at z18: x ≈ 236,477, y ≈ 160,960.
    const z18 = tiles.filter((t) => t.z === 18);
    expect(Math.min(...z18.map((t) => t.x))).toBeGreaterThan(236_000);
    expect(tileUrl('https://tiles.example.org', z18[0]!)).toMatch(/^https:\/\/tiles\.example\.org\/18\/\d+\/\d+\.png$/);
  });

  it("never bulk-downloads from OpenStreetMap's public servers", () => {
    expect(packAllowed('https://tile.openstreetmap.org')).toBe(false);
    expect(packAllowed(undefined)).toBe(false);
    expect(packAllowed('https://tiles.council.example.gov.au')).toBe(true);
  });
});
