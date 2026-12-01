import { html, nothing, type TemplateResult } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { cachedTile, MAX_STREET_MAP_ZOOM } from '../lib/tilePack';
import type { GeoFix } from '../lib/types';

const TILE_SIZE = 256;
const PIN_MARGIN = 24;
const TILE_ORIGIN = import.meta.env.VITE_PLATEWATCH_MAP_TILE_ORIGIN;

export interface LocationPin {
  id: string;
  fix: GeoFix;
  marker: TemplateResult;
  selected?: boolean;
}

function mapLayout(pins: readonly LocationPin[], width: number, height: number) {
  const tiles = [];
  if (!width || !height || !pins.length) return { tiles: [], markers: [] };
  const points = pins.map((pin) => {
    const lat = Math.max(-85.05112878, Math.min(85.05112878, pin.fix.latitude)) * Math.PI / 180;
    const x = ((pin.fix.longitude + 180) / 360 + 1) % 1;
    return { pin, x, y: (1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2 };
  });
  // Start just past the largest longitude gap so scans across the date line fit together.
  const xs = points.map(({ x }) => x).sort((a, b) => a - b);
  let west = xs[0]!;
  let widestGap = west + 1 - xs[xs.length - 1]!;
  for (let i = 1; i < xs.length; i++) {
    const gap = xs[i]! - xs[i - 1]!;
    if (gap > widestGap) {
      west = xs[i]!;
      widestGap = gap;
    }
  }
  let east = west;
  let north = 1;
  let south = 0;
  for (const point of points) {
    if (point.x < west) point.x += 1;
    east = Math.max(east, point.x);
    north = Math.min(north, point.y);
    south = Math.max(south, point.y);
  }
  const fit = Math.min(Math.max(1, width - 2 * PIN_MARGIN) / (east - west), Math.max(1, height - 2 * PIN_MARGIN) / (south - north));
  const zoom = Math.max(0, Math.min(MAX_STREET_MAP_ZOOM, Math.floor(Math.log2(fit / TILE_SIZE))));
  const worldTiles = 2 ** zoom;
  const worldSize = Math.min(fit, TILE_SIZE * worldTiles);
  const tileSize = worldSize / worldTiles;
  const left = (west + east) / 2 * worldSize - width / 2;
  const top = (north + south) / 2 * worldSize - height / 2;
  for (let y = Math.max(0, Math.floor(top / tileSize)); y < Math.min(worldTiles, Math.ceil((top + height) / tileSize)); y++) {
    for (let x = Math.floor(left / tileSize); x < Math.ceil((left + width) / tileSize); x++) {
      const wrappedX = ((x % worldTiles) + worldTiles) % worldTiles;
      tiles.push({ key: `${zoom}/${x}/${y}`, url: `${TILE_ORIGIN}/${zoom}/${wrappedX}/${y}.png`, left: x * tileSize - left, top: y * tileSize - top });
    }
  }
  const markers = points.map(({ pin, x, y }) => ({ pin, left: x * worldSize - left, top: y * worldSize - top }));
  return { tiles, markers, tileSize };
}

interface MapOptions {
  title: string;
  testId: string;
  label: string;
  pins: readonly LocationPin[];
  interactive?: boolean;
  fill?: boolean;
  summary?: TemplateResult;
  action?: TemplateResult;
}

function position(left: number, top: number, size?: number) {
  return ref((element) => {
    if (!(element instanceof HTMLElement)) return;
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
    if (size !== undefined) {
      element.style.width = `${size}px`;
      element.style.height = `${size}px`;
    }
  });
}

export function locationMap(update: () => void) {
  let width = 0;
  let height = 0;
  let retryCount = 0;
  const status = new Map<string, 'loaded' | 'failed'>();
  /** WS3 5.1: tiles the network could not load, drawn from the zone's offline pack. */
  const offline = new Map<string, string>();
  const fallback = async (url: string) => {
    if (offline.has(url)) return mark(url, 'failed');
    const blob = await cachedTile(url);
    if (!blob) return mark(url, 'failed');
    offline.set(url, URL.createObjectURL(blob));
    update();
  };
  const retry = () => {
    if (![...status.values()].includes('failed')) return;
    status.clear();
    retryCount++;
    update();
  };
  const observer = new ResizeObserver(([entry]) => {
    if (!entry) return;
    const { clientWidth, clientHeight } = entry.target;
    if (clientWidth === width && clientHeight === height) return;
    width = clientWidth;
    height = clientHeight;
    update();
  });
  // Keep the callback stable so lit only reconnects when the map enters or leaves the view.
  const attach = (element?: Element) => {
    observer.disconnect();
    window.removeEventListener('online', retry);
    if (element) {
      observer.observe(element);
      window.addEventListener('online', retry);
    }
  };
  const mark = (url: string, state: 'loaded' | 'failed') => {
    if (status.get(url) === state) return;
    status.set(url, state);
    update();
  };

  return {
    close: () => {
      attach();
      for (const u of offline.values()) URL.revokeObjectURL(u);
      offline.clear();
    },
    render({ title, testId, label, pins, interactive, fill, summary, action }: MapOptions) {
      const { tiles, markers, tileSize } = mapLayout(pins, width, height);
      const loaded = tiles.some((tile) => status.get(tile.url) === 'loaded');
      const failed = tiles.some((tile) => status.get(tile.url) === 'failed');
      return html`<section class="card min-w-0 self-start ${fill ? 'flex h-full flex-col' : ''}" data-testid=${testId}>
        <h2 class="section-title">${title}</h2>
        <div ${ref(attach)} class="scan-location-plot relative overflow-hidden rounded-md border border-neutral-200 bg-surface-raised ${fill ? 'min-h-0 flex-1' : 'h-52 md:h-72'}" role=${interactive ? 'group' : 'img'} aria-label=${label}>
          ${repeat(tiles, (tile) => `${retryCount}:${tile.key}`, (tile) => html`<img src=${offline.get(tile.url) ?? tile.url} width="256" height="256" alt="" draggable="false" referrerpolicy="origin"
            class="pointer-events-none absolute max-w-none ${status.get(tile.url) === 'loaded' ? '' : 'invisible'}"
            ${position(tile.left, tile.top, tileSize)}
            @load=${() => mark(tile.url, 'loaded')} @error=${() => void fallback(tile.url)} />`)}
          ${repeat(markers, ({ pin }) => pin.id, ({ pin, left, top }) => html`<div
            class="absolute -translate-x-1/2 -translate-y-1/2 ${pin.selected ? 'z-10' : ''}" ${position(left, top)}>${pin.marker}</div>`)}
          <span class="pointer-events-none absolute top-1 right-1 rounded bg-surface px-1 text-xs text-neutral-700" aria-hidden="true">↑ N</span>
        </div>
        <div class="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs text-neutral-600">
          ${loaded ? html`<a class="link" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>` : nothing}
          ${summary ?? nothing}
          ${action ?? nothing}
        </div>
        ${failed ? html`<p class="mt-2 text-xs text-neutral-600" role="status">${loaded ? 'Some streets are unavailable' : 'Street map unavailable'} · ${interactive ? 'GPS pins shown' : 'GPS position shown'}</p>`
          : loaded ? nothing : html`<p class="mt-2 text-xs text-neutral-600" role="status">Loading street map…</p>`}
      </section>`;
    },
  };
}
