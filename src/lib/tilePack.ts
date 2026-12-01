/**
 * Offline street map per patrol zone (WS3 5.1, owner decision OQ26-11 / OQ34-1, 29/11/2026). The
 * officer downloads the zone's street tiles once (Settings → Offline street maps); the scan record
 * and day maps then draw from them without a connection. Tiles are kept in Cache Storage
 * (`platewatch-tiles`); a tile the network cannot load is drawn from there (web and APK alike), so
 * online maps stay current and only packed zones work offline.
 *
 * Bounds come from what the device knows about the zone: bay positions on its lists and GPS fixes of
 * scans on them, padded by about 150 m. OpenStreetMap's public tile servers do not allow bulk
 * downloads, so packs need the council's own tile server (VITE_PLATEWATCH_MAP_TILE_ORIGIN).
 */
import { zoneKey } from './listIndex';
import type { ScanRecord, TimedList } from './types';

export const TILE_CACHE = 'platewatch-tiles';
export const MAX_STREET_MAP_ZOOM = 18;
export const PACK_ZOOMS = Array.from({ length: MAX_STREET_MAP_ZOOM + 1 }, (_, zoom) => zoom);
/** Upper bound for one zone, so a mistaken zone never pulls a whole city. */
export const MAX_PACK_TILES = 4000;
const PAD_DEG = 0.0015;

export interface Bounds { west: number; south: number; east: number; north: number }
export interface Tile { z: number; x: number; y: number }
export interface PackInfo { zone: string; tiles: number; at: number; origin: string; minZoom?: number }

const PACKS_KEY = 'platewatch-tile-packs';

export function zoneBounds(lists: readonly TimedList[], scans: readonly ScanRecord[], zone: string): Bounds | null {
  const inZone = lists.filter((l) => zoneKey(l) === zone);
  const ids = new Set(inZone.map((l) => l.id));
  const pts: { lat: number; lng: number }[] = [
    ...inZone.flatMap((l) => l.bayPoints ?? []),
    ...scans.filter((s) => ids.has(s.listId) && s.meta.location).map((s) => ({ lat: s.meta.location!.latitude, lng: s.meta.location!.longitude })),
  ].filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (!pts.length) return null;
  return {
    west: Math.min(...pts.map((p) => p.lng)) - PAD_DEG,
    east: Math.max(...pts.map((p) => p.lng)) + PAD_DEG,
    south: Math.min(...pts.map((p) => p.lat)) - PAD_DEG,
    north: Math.max(...pts.map((p) => p.lat)) + PAD_DEG,
  };
}

const tileX = (lng: number, z: number) => Math.floor(((lng + 180) / 360) * 2 ** z);
const tileY = (lat: number, z: number) => {
  const r = (Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI) / 180;
  return Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * 2 ** z);
};

/** Every tile covering the bounds at the pack's zoom levels (slippy-map numbering, as the map uses). */
export function tilesFor(b: Bounds, zooms: readonly number[] = PACK_ZOOMS): Tile[] {
  const out: Tile[] = [];
  for (const z of zooms) {
    for (let x = tileX(b.west, z); x <= tileX(b.east, z); x++) {
      for (let y = tileY(b.north, z); y <= tileY(b.south, z); y++) out.push({ z, x, y });
    }
  }
  return out;
}

export const tileUrl = (origin: string, t: Tile) => `${origin}/${t.z}/${t.x}/${t.y}.png`;

/** OSM's public servers forbid bulk download (tile usage policy). */
export function packAllowed(origin: string | undefined): boolean {
  if (!origin) return false;
  try {
    return !/(^|\.)openstreetmap\.(org|fr)$/i.test(new URL(origin).hostname);
  } catch {
    return false;
  }
}

export function packs(): PackInfo[] {
  try {
    return JSON.parse(localStorage.getItem(PACKS_KEY) ?? '[]') as PackInfo[];
  } catch {
    return [];
  }
}

function savePacks(p: PackInfo[]): void {
  try {
    localStorage.setItem(PACKS_KEY, JSON.stringify(p));
  } catch {
    /* the tiles stay cached; only the list of packs is not kept */
  }
}

/** Download a zone's tiles into the cache, a few at a time. Returns how many are now held. */
export async function downloadPack(args: { zone: string; bounds: Bounds; origin: string; onProgress?: (done: number, total: number) => void; signal?: AbortSignal }): Promise<PackInfo> {
  const tiles = tilesFor(args.bounds);
  if (tiles.length > MAX_PACK_TILES) throw new Error(`Zone too large for one pack (${tiles.length} tiles).`);
  const cache = await caches.open(TILE_CACHE);
  let done = 0;
  let failed = false;
  const queue = [...tiles];
  const worker = async () => {
    try {
      while (!failed) {
        const tile = queue.shift();
        if (!tile) return;
        if (args.signal?.aborted) throw new Error('Download stopped.');
        const url = tileUrl(args.origin, tile);
        if (!(await cache.match(url))) {
          const res = await fetch(url, { mode: 'cors', signal: args.signal });
          if (!res.ok) throw new Error(`Tile server returned HTTP ${res.status}. Retry to finish the download.`);
          await cache.put(url, res);
        }
        args.onProgress?.(++done, tiles.length);
      }
    } catch (error) {
      failed = true;
      throw error;
    }
  };
  // Let in-flight workers settle before a retry. Cached tiles can be reused.
  const results = await Promise.allSettled([worker(), worker(), worker(), worker()]);
  const problem = results.find((result) => result.status === 'rejected');
  if (problem) throw problem.reason;
  if (args.signal?.aborted) throw new Error('Download stopped.');
  const info: PackInfo = { zone: args.zone, tiles: tiles.length, at: Date.now(), origin: args.origin, minZoom: 0 };
  savePacks([...packs().filter((p) => p.zone !== args.zone), info]);
  return info;
}

/** Remove a zone's pack (tiles shared with another pack's area go with it; they reload online). */
export async function removePack(zone: string, bounds: Bounds | null): Promise<void> {
  const info = packs().find((p) => p.zone === zone);
  if (info && bounds) {
    const cache = await caches.open(TILE_CACHE);
    await Promise.all(tilesFor(bounds).map((t) => cache.delete(tileUrl(info.origin, t))));
  }
  savePacks(packs().filter((p) => p.zone !== zone));
}

/** A tile from the offline pack, for the APK (no service worker). */
export async function cachedTile(url: string): Promise<Blob | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const hit = await (await caches.open(TILE_CACHE)).match(url);
    return hit ? await hit.blob() : null;
  } catch {
    return null;
  }
}
