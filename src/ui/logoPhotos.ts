/**
 * Settings → Data & backup → Logo photos: the one-off export of example photos for the logo reader
 * (docs/superpowers/specs/2026-12-24-logo-reader-design.md). The officer looks through every crop
 * before anything is shared.
 */
import { html, nothing } from 'lit-html';
import { getAllScans, getKvsByPrefix } from '../lib/db';
import { removeCacheFiles, saveFile } from '../lib/files';
import { collectLogoPhotos, logoPhotosZip, type LogoPhotoSet } from '../lib/logoPhotos';
import { openEvidencePhoto } from '../lib/logoPhotoReader';
import type { StoredBundle } from '../lib/signer';
import type { App } from './app';
import { icon, spinner } from './components';

/** Each export has its own file, so one still being written is never mixed with the next (review PW09). */
const EXPORT_NAME = /^platewatch-logo-photos.*\.zip$/;
/** Being written or shared now, also after Settings was left. */
const saves = new Set<string>();
/** The exports handed over earlier, however many: their photos are not left on the handset (review of #155). */
export const removeOldExports = () => removeCacheFiles((name) => EXPORT_NAME.test(name) && !saves.has(name));

export function logoPhotos(app: App) {
  let progress: { done: number; total: number } | null = null;
  let set: LogoPhotoSet | null = null;
  let urls: string[] = [];
  let left = new Set<number>();
  let saving = false;
  /** Each run has its own number: leaving Settings, or Stop, ends the one under way. */
  let run = 0;

  const clear = () => {
    urls.forEach((u) => URL.revokeObjectURL(u));
    urls = [];
    left = new Set();
    set = null;
  };
  const stop = () => { run++; progress = null; };

  const prepare = async () => {
    clear();
    const mine = ++run;
    void removeOldExports();
    progress = { done: 0, total: 0 };
    app.update();
    try {
      const [scans, bundles] = await Promise.all([getAllScans(), getKvsByPrefix<StoredBundle>('inBundle:')]);
      const found = await collectLogoPhotos({
        scans, bundles, open: openEvidencePhoto, stopped: () => mine !== run,
        onProgress: (done, total) => { if (mine === run) { progress = { done, total }; app.update(); } },
      });
      if (mine !== run) return;
      found.photos.sort((a, b) => a.make.localeCompare(b.make));
      set = found;
      urls = found.photos.map((p) => URL.createObjectURL(p.image));
    } catch (e) {
      if (mine === run) app.toast(`Logo photos failed: ${(e as Error).message}`, 'error');
    }
    if (mine === run) progress = null;
    app.update();
  };

  const save = async () => {
    if (!set) return;
    const mine = run;
    saving = true; // the choice of photos is fixed until this ends
    app.update();
    const name = `platewatch-logo-photos-${Date.now()}.zip`;
    saves.add(name);
    try {
      const zip = await logoPhotosZip(set.photos.filter((_, i) => !left.has(i)));
      // Settings left meanwhile: nothing is written or shared.
      await saveFile(zip, name, 'PlateWatch logo photos', () => mine === run);
    } catch (e) {
      app.toast(`Export failed: ${(e as Error).message}`, 'error');
    }
    saves.delete(name);
    saving = false;
    app.update();
  };

  const toggle = (i: number) => {
    if (saving) return;
    if (!left.delete(i)) left.add(i);
    app.update();
  };

  const review = (s: LogoPhotoSet) => {
    const kept = s.photos.filter((_, i) => !left.has(i));
    const counts = new Map<string, number>();
    for (const p of kept) counts.set(p.make, (counts.get(p.make) ?? 0) + 1);
    const skipped = s.unreadable + s.plateNotFound + s.noRoom;
    const notes = [
      skipped && `${skipped} photo(s) not usable`,
      s.repeated && `${s.repeated} repeated photo(s)`,
      s.conflicts && `${s.conflicts} vehicle(s) with two makes or states`,
    ].filter(Boolean);
    return html`
      ${s.photos.length
        ? html`<p class="text-sm">Check each photo. Tap any that shows a plate, a person or the wrong make to leave it out.</p>
          <ul class="grid grid-cols-3 gap-2" data-testid="logo-grid">
            ${s.photos.map((p, i) => html`<li>
              <button type="button" class="block w-full text-left" aria-pressed=${left.has(i) ? 'false' : 'true'} data-testid="logo-photo" ?disabled=${saving} @click=${() => toggle(i)}>
                <img src=${urls[i]!} alt="Area above the plate" loading="lazy" class="h-40 w-full rounded-md bg-neutral-100 object-contain ${left.has(i) ? 'opacity-25' : ''}" />
                <span class="block text-xs font-semibold">${left.has(i) ? 'Left out' : p.make}</span>
              </button>
            </li>`)}
          </ul>
          <p class="text-sm" data-testid="logo-counts">${[...counts].map(([make, n]) => `${make} ${n}`).join(' · ')}</p>`
        : html`<p class="text-sm" data-testid="logo-none">No usable photos. Only vehicles whose make an officer confirmed, or that have a notice (not a test), are used.</p>`}
      ${notes.length
        ? html`<p class="text-xs text-neutral-600" data-testid="logo-skipped">${notes.join(' · ')}</p>`
        : nothing}
      ${s.photos.length ? html`<button type="button" class="btn-primary" data-testid="logo-save" ?disabled=${saving || !kept.length} @click=${() => void save()}>${icon('share')} Save ${kept.length} photo(s)</button>` : nothing}`;
  };

  return {
    /** Leaving Settings: stop the work and let the photos go. */
    close() { stop(); clear(); },
    render: () => html`<section class="card mt-4 grid gap-3" data-testid="logo-photos">
      <h2 class="section-title">Logo photos</h2>
      <p class="text-xs text-neutral-600">Photos of the area above the plate, with the confirmed make, to teach the logo reader. Plates, places, times and officers are not included.</p>
      ${progress
        ? html`<p class="flex items-center gap-2 text-sm" role="status" data-testid="logo-progress">${spinner()} ${progress.total ? `${progress.done} of ${progress.total}` : 'Starting…'}</p>
          <button type="button" class="btn-secondary" data-testid="logo-stop" @click=${() => { stop(); app.update(); }}>Stop</button>`
        : html`${set ? review(set) : nothing}
          <button type="button" class="btn-secondary" data-testid="logo-prepare" ?disabled=${saving} @click=${() => void prepare()}>${set ? 'Prepare again' : 'Prepare logo photos'}</button>`}
    </section>`,
  };
}
