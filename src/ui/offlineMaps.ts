/**
 * Settings → Offline street maps (WS3 5.1): one pack per patrol zone, downloaded once, so the scan
 * record and day maps draw without a connection.
 */
import { html, nothing } from 'lit-html';
import { getAllScans, getTimedLists } from '../lib/db';
import { patrolZones, zoneLabel, zoneNames } from '../lib/listIndex';
import { downloadPack, MAX_PACK_TILES, packAllowed, packs, packTileCount, removePack, zoneBounds, type Bounds, type PackInfo } from '../lib/tilePack';
import { formatStamp } from '../lib/time';
import type { App } from './app';
import { banner, icon } from './components';

const ORIGIN = import.meta.env.VITE_PLATEWATCH_MAP_TILE_ORIGIN as string | undefined;

interface ZoneRow { zone: string; label: string; bounds: Bounds | null; tiles: number; pack?: PackInfo }

export function offlineMaps(app: App) {
  let rows: ZoneRow[] | null = null;
  let progress: { zone: string; done: number; total: number } | null = null;
  let error = '';
  const allowed = packAllowed(ORIGIN);

  const load = async () => {
    if (!allowed) return;
    const [lists, scans] = await Promise.all([getTimedLists(), getAllScans()]);
    const names = zoneNames(lists);
    const held = packs();
    rows = patrolZones(lists).map((zone) => {
      const bounds = zoneBounds(lists, scans, zone);
      return { zone, label: zoneLabel(zone, names.get(zone)), bounds, tiles: bounds ? packTileCount(bounds) : 0, pack: held.find((p) => p.zone === zone) };
    });
    app.update();
  };

  const download = async (r: ZoneRow) => {
    if (!r.bounds || !ORIGIN || progress) return;
    progress = { zone: r.zone, done: 0, total: r.tiles };
    error = '';
    app.update();
    try {
      const info = await downloadPack({ zone: r.zone, bounds: r.bounds, origin: ORIGIN, onProgress: (done, total) => { progress = { zone: r.zone, done, total }; app.update(); } });
      app.toast(`${r.label}: ${info.tiles} map tiles saved for offline use`, 'success');
    } catch (e) {
      error = `${r.label}: ${(e as Error).message}`;
    }
    progress = null;
    await load();
  };

  const remove = async (r: ZoneRow) => {
    await removePack(r.zone, r.bounds);
    await load();
  };

  return {
    load,
    render: () => html`<section class="card mt-4 grid gap-3" data-testid="offline-maps">
      <h2 class="section-title">Offline street maps</h2>
      ${!allowed
        ? banner('pending', 'Needs the council tile server', 'OpenStreetMap’s public servers do not allow downloading maps for offline use. Set the council tile server for this build; street maps still load online.', 'offline-maps-unavailable')
        : !rows
          ? html`<p class="text-sm text-neutral-600">Loading…</p>`
          : !rows.length
            ? html`<p class="text-sm text-neutral-600">No patrol zones on this device.</p>`
            : html`<ul class="divide-y divide-neutral-200" data-testid="offline-zones">${rows.map((r) => html`<li class="flex flex-wrap items-center gap-2 py-2" data-testid="offline-zone">
                <div class="min-w-0 flex-1"><p class="font-semibold">${r.label}</p>
                  <p class="text-xs text-neutral-600">${r.pack ? `${r.pack.tiles} tiles · saved ${formatStamp(r.pack.at)}${r.pack.minZoom !== 0 ? ' · update for overview maps' : ''}` : r.bounds ? `${r.tiles} tiles` : 'No positions yet: import bay positions or scan here with GPS.'}</p>
                  ${progress?.zone === r.zone ? html`<progress class="mt-1 w-full" max=${progress.total} .value=${progress.done}></progress>` : nothing}</div>
                ${r.pack ? html`<button type="button" class="btn-ghost" data-testid="offline-remove" ?disabled=${!!progress} @click=${() => void remove(r)}>${icon('trash')} Remove</button>` : nothing}
                <button type="button" class="btn-secondary" data-testid="offline-download" ?disabled=${!r.bounds || !!progress || r.tiles > MAX_PACK_TILES} @click=${() => void download(r)}>${icon('upload')} ${r.pack ? 'Update' : 'Download'}</button>
              </li>`)}</ul>`}
      ${error ? banner('alert', 'Download failed', error) : nothing}
    </section>`,
  };
}
