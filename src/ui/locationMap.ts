import { html, nothing, svg, type TemplateResult } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { repeat } from 'lit-html/directives/repeat.js';
import { cachedTile, MAX_STREET_MAP_ZOOM } from '../lib/tilePack';
import type { GeoFix } from '../lib/types';

const TILE_SIZE = 256;
const PIN_MARGIN = 24;
const TILE_ORIGIN = import.meta.env.VITE_PLATEWATCH_MAP_TILE_ORIGIN;

export interface LocationPin {
  id: string;
  fix: Pick<GeoFix, 'latitude' | 'longitude'>;
  radiusM?: number;
  marker: TemplateResult;
  selected?: boolean;
  /** Dragged by the officer: called with where it was let go. */
  move?: (point: { lat: number; lng: number }) => void;
}

/** A line drawn on the street map (the patrol map's segment lines, WS4 S2). */
export interface LocationArea {
  colour?: string;
  id: string;
  label: string;
  rings: { lat: number; lng: number }[][];
  fillOpacity: number;
  strokeWeight: number;
  strokeOpacity: number;
  select: () => void;
}

export interface LocationLine {
  select?: () => void;
  id: string;
  points: readonly { lat: number; lng: number }[];
  color: string;
  weight: number;
  opacity?: number;
  label?: string;
}

const project = (latitude: number, longitude: number) => {
  const lat = Math.max(-85.05112878, Math.min(85.05112878, latitude)) * Math.PI / 180;
  return { x: ((longitude + 180) / 360 + 1) % 1, y: (1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2 };
};

/** Pins are fitted into view; `frame` points widen the fit without being drawn (S2: ~200 m around the officer). */
function mapLayout(pins: readonly LocationPin[], width: number, height: number, frame: readonly { lat: number; lng: number }[] = [], lines: readonly LocationLine[] = [], areas: LocationArea[] = []) {
  const tiles = [];
  if (!width || !height || (!pins.length && !frame.length)) return { tiles: [], markers: [], paths: [], polygons: [] };
  const points: { pin: LocationPin | null; x: number; y: number }[] = [
    ...pins.map((pin) => ({ pin, ...project(pin.fix.latitude, pin.fix.longitude) })),
    ...frame.map((f) => ({ pin: null, ...project(f.lat, f.lng) })),
  ];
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
  const markers = points.flatMap(({ pin, x, y }) => (pin ? [{ pin, radius: (pin.radiusM ?? 0) * worldSize / (40075017 * Math.cos(pin.fix.latitude * Math.PI / 180)), left: x * worldSize - left, top: y * worldSize - top }] : []));
  // Lines use the same projection; x is unwrapped next to the fitted west edge.
  const path = (points: LocationLine['points']) => points.map((p, i) => {
    let { x, y } = project(p.lat, p.lng);
    if (x < west - 0.5) x += 1;
    return `${i ? 'L' : 'M'}${(x * worldSize - left).toFixed(1)} ${(y * worldSize - top).toFixed(1)}`;
  }).join(' ');
  const paths = lines.map(line => ({ line, d: path(line.points) }));
  const polygons = areas.map(area => ({ area, d: area.rings.map(r => path(r) + ' Z').join(' ') }));
  const pointAt = (x: number, y: number) => ({
    lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * (top + y) / worldSize))) * 180 / Math.PI,
    lng: ((left + x) / worldSize * 360 + 360) % 360 - 180,
  });
  return { tiles, markers, tileSize, paths, polygons, pointAt };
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
  frame?: readonly { lat: number; lng: number }[];
  areas?: LocationArea[];
  inspectAt?: (point: { lat: number; lng: number }) => void;
  lines?: readonly LocationLine[];
  /** Drawn over the map, under nothing (the patrol map's controls). */
  overlay?: TemplateResult;
  /** The whole screen is the map (S2): no card, no title, no border. */
  bare?: boolean;
}

/** Follow the pointer with the pin, then hand over where it was let go. A tap moves nothing. */
function drag(e: PointerEvent, move: NonNullable<LocationPin['move']>, pointAt: (x: number, y: number) => { lat: number; lng: number }) {
  const pin = e.currentTarget as HTMLElement;
  const box = pin.parentElement!.getBoundingClientRect();
  const [left, top] = [parseFloat(pin.style.left), parseFloat(pin.style.top)];
  let to: { x: number; y: number } | null = null;
  const follow = (ev: PointerEvent) => {
    const [dx, dy] = [ev.clientX - e.clientX, ev.clientY - e.clientY];
    if (!to && Math.hypot(dx, dy) < 4) return;
    to = { x: Math.max(0, Math.min(box.width, left + dx)), y: Math.max(0, Math.min(box.height, top + dy)) };
    pin.style.left = `${to.x}px`;
    pin.style.top = `${to.y}px`;
  };
  const end = (ev: PointerEvent) => {
    pin.removeEventListener('pointermove', follow);
    pin.removeEventListener('pointerup', end);
    pin.removeEventListener('pointercancel', end);
    if (to && ev.type === 'pointerup') move(pointAt(to.x, to.y));
    else { pin.style.left = `${left}px`; pin.style.top = `${top}px`; }
  };
  pin.setPointerCapture(e.pointerId);
  pin.addEventListener('pointermove', follow);
  pin.addEventListener('pointerup', end);
  pin.addEventListener('pointercancel', end);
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
    render({ title, testId, label, pins, interactive, fill, summary, action, frame, lines, areas, inspectAt, overlay, bare }: MapOptions) {
      const { tiles, markers, tileSize, paths, polygons, pointAt } = mapLayout(pins, width, height, frame, lines, areas);
      const loaded = tiles.some((tile) => status.get(tile.url) === 'loaded');
      const failed = tiles.some((tile) => status.get(tile.url) === 'failed');
      return html`<section class=${bare ? 'relative flex h-full min-w-0 flex-col bg-surface' : `card min-w-0 self-start ${fill ? 'flex h-full flex-col' : ''}`} data-testid=${testId}>
        ${bare ? nothing : html`<h2 class="section-title">${title}</h2>`}
        <div ${ref(attach)} @contextmenu=${(event: MouseEvent) => {
          if (!inspectAt || !pointAt) return;
          event.preventDefault();
          const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
          inspectAt(pointAt(event.clientX - rect.left, event.clientY - rect.top));
        }} class="scan-location-plot relative overflow-hidden bg-surface-raised ${bare ? 'min-h-0 flex-1' : `rounded-md border border-neutral-200 ${fill ? 'min-h-0 flex-1' : 'h-52 md:h-72'}`}" role=${interactive ? 'group' : 'img'} aria-label=${label}>
          ${repeat(tiles, (tile) => `${retryCount}:${tile.key}`, (tile) => html`<img src=${offline.get(tile.url) ?? tile.url} width="256" height="256" alt="" draggable="false" referrerpolicy="origin"
            class="pointer-events-none absolute max-w-none ${status.get(tile.url) === 'loaded' ? '' : 'invisible'}"
            ${position(tile.left, tile.top, tileSize)}
            @load=${() => mark(tile.url, 'loaded')} @error=${() => void fallback(tile.url)} />`)}
          ${polygons.length || markers.some(m => m.radius) ? html`<svg class="pointer-events-none absolute inset-0 h-full w-full">
            ${polygons.map(({ area, d }) => svg`<path data-zone=${area.id} d=${d} fill-rule="evenodd"
              fill=${area.colour ?? 'var(--civic-secondary)'} fill-opacity=${area.fillOpacity} stroke=${area.colour ?? 'var(--civic-secondary)'}
              stroke-opacity=${area.strokeOpacity} stroke-width=${area.strokeWeight} class="pointer-events-auto cursor-pointer"
              role="button" tabindex="0" aria-label=${area.label} @click=${area.select}
              @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); area.select(); } }} />`)}
            ${markers.map(m => m.radius ? svg`<circle data-testid="accuracy-circle" cx=${m.left} cy=${m.top} r=${m.radius}
              fill="var(--status-pending)" fill-opacity="0.12" stroke="var(--status-pending)" stroke-opacity="0.4" />` : nothing)}
          </svg>` : nothing}
          ${paths.length ? html`<svg class="pointer-events-none absolute inset-0 h-full w-full" aria-hidden=${interactive ? "false" : "true"} data-testid="street-map-lines">
            ${paths.map(({ line, d }) => svg`<path d=${d} fill="none" stroke=${line.color} stroke-width=${line.weight} stroke-opacity=${line.opacity ?? 1} stroke-linecap="round" stroke-linejoin="round" data-line-id=${line.id}><title>${line.label ?? ''}</title></path>
            ${line.select ? svg`<path d=${d} fill="none" stroke="transparent" stroke-width="24" class="pointer-events-auto cursor-pointer"
              role="button" tabindex="0" aria-label=${line.label} @click=${line.select}
              @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); line.select?.(); } }} />` : nothing}`)}
          </svg>` : nothing}
          ${repeat(markers, ({ pin }) => pin.id, ({ pin, left, top }) => html`<div
            @pointerdown=${(e: PointerEvent) => { if (pin.move && pointAt) drag(e, pin.move, pointAt); }}
            class="absolute ${pin.move ? 'cursor-grab touch-none' : ''} -translate-x-1/2 -translate-y-1/2 ${bare && pin.id === 'own' ? 'pointer-events-none z-10' : pin.selected ? 'z-10' : ''}" ${position(left, top)}>${pin.marker}</div>`)}
          ${bare ? nothing : html`<span class="pointer-events-none absolute top-1 right-1 rounded bg-surface px-1 text-xs text-neutral-700" aria-hidden="true">↑ N</span>`}
          ${overlay ?? nothing}
        </div>
        <div class="${bare ? 'px-3 py-1' : 'mt-2'} flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs text-neutral-600">
          ${loaded ? html`<a class="link" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>` : nothing}
          ${summary ?? nothing}
          ${action ?? nothing}
        </div>
        ${failed ? html`<p class="${bare ? 'px-3 pb-1' : 'mt-2'} text-xs text-neutral-600" role="status">${loaded ? 'Some streets are unavailable' : 'Street map unavailable'} · ${interactive ? 'GPS pins shown' : 'GPS position shown'}</p>`
          : loaded ? nothing : html`<p class="${bare ? 'px-3 pb-1' : 'mt-2'} text-xs text-neutral-600" role="status">Loading street map…</p>`}
      </section>`;
    },
  };
}
