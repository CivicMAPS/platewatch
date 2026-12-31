/**
 * Bulk import: pick CSV templates or CivicMAPS-preview JSON files, review what will be created,
 * updated and skipped, then save in one transaction. Templates can be downloaded from here.
 */
import { html, nothing, type TemplateResult } from 'lit-html';
import { createRef, ref } from 'lit-html/directives/ref.js';
import { getFlags, getLists, getTimedLists, putPermitFlags } from '../../lib/db';
import { manualPermitFlag, observedPermitKeys } from '../../lib/permitList';
import { plateKey, normalisePlate } from '../../lib/plate';
import { releaseToCsv } from '../../lib/kerbsideRelease';
import { councilCode, listsToRelease } from '../../lib/releaseAdapters';
import { unzipEntry, zipStore } from '../../lib/zip';
import { deviceTimeZone } from '../../lib/time';
import { saveFile } from '../../lib/files';
import { CSV_TEMPLATES, describeSegment, parseImportFile, planImport, templateCsv, type ImportedSection, type ImportPlan, type ImportResult } from '../../lib/importer';
import type { PlateFlag, PlateList } from '../../lib/types';
import type { App, View } from '../app';
import { banner, header, icon, page, spinner, statusPill } from '../components';
import { sectionMap } from '../sectionMap';
import { canImportOnDevice, canRemoveTagsOnDevice, policyContext } from '../../lib/listPolicy';

const KIND_LABEL: Record<ImportResult['kind'], string> = {
  'timed-csv': 'Timed segments (CSV)',
  'allow-csv': 'Allow list (CSV)',
  'hot-csv': 'Hot list (CSV)',
  'bays-csv': 'Numbered bays (CSV)',
  'permits-csv': 'Disability & PX2 permits (CSV)',
  'civicmaps-kerbside': 'CivicMAPS kerbside segment',
  'civicmaps-road-segment': 'CivicMAPS road segment',
  'civicmaps-survey': 'CivicMAPS field survey',
  'civicmaps-parking-areas': 'CivicMAPS parking areas',
  'civicmaps-mixed': 'CivicMAPS (several kinds)',
  'civicmaps-release': 'civicmaps.kerbside_release',
  'melbourne-system-lists': 'City of Melbourne system lists',
  'area-dataset': 'Area dataset (street segments)',
  'permits-json': 'Residential parking permits (JSON)',
  'field-capture': 'Field captures (CSV / KML / KMZ)',
  unknown: 'Not recognised',
};

const ISSUES_SHOWN = 50;

/** A file's text; for a KMZ, its KML document (the photos stay in the archive). */
async function importText(f: File): Promise<string> {
  if (!/\.kmz$/i.test(f.name)) return f.text();
  const kml = await unzipEntry(await f.arrayBuffer(), (n) => /\.kml$/i.test(n));
  if (!kml) throw new Error(`${f.name} holds no KML document.`);
  return new TextDecoder().decode(kml.data);
}

export function importView(_p: Record<string, string>, app: App): View {
  const fileRef = createRef<HTMLInputElement>();
  let results: ImportResult[] = [];
  let existing: PlateList[] = [];
  /** Plates already on the permit list or tagged (a permits CSV row for one replaces its tag). */
  let taggedKeys = new Set<string>();
  let updateExisting = true;
  /** Pins in doubt that the officer has confirmed. */
  const confirmed = new Set<string>();
  const maps = new Map<string, ReturnType<typeof sectionMap>>();
  const closeMaps = () => { for (const m of maps.values()) m.close(); maps.clear(); };
  let busy = false;
  let showAllIssues = false;
  /** Blocking failure (assessment D6: a persistent banner, never a toast). */
  let failure: { title: string; body: string } | null = null;
  /** Export: the council the lists belong to, and its linking ID once onboarded (optional). */
  let municipality = '';
  let linkingId = '';

  const plan = (): ImportPlan => planImport(results.flatMap((r) => r.drafts), existing, { updateExisting, confirmed });

  const readResults = async (load: () => Promise<ImportResult[]>) => {
    busy = true;
    failure = null;
    app.update();
    try {
      existing = await getLists();
      taggedKeys = new Set((await getFlags()).map((f) => f.key));
      const read = await load();
      // Picking more files adds to the selection; the same file name replaces its earlier reading.
      const names = new Set(read.map((r) => r.file));
      results = [...results.filter((r) => !names.has(r.file)), ...read];
    } catch (e) {
      failure = { title: 'Could not read the file', body: (e as Error).message };
    } finally {
      busy = false;
      if (fileRef.value) fileRef.value.value = '';
      app.update();
    }
  };

  const read = (files: FileList | null) => {
    if (files?.length) void readResults(() => Promise.all([...files].map(async (f) => parseImportFile(await importText(f), f.name))));
  };

  const readMelbourne = () => readResults(async () => {
    const response = await fetch(`${import.meta.env.BASE_URL}melbourne/system-lists.json`);
    if (!response.ok) throw new Error('The City of Melbourne system list file is unavailable.');
    return [parseImportFile(await response.text(), 'City of Melbourne system lists')];
  });

  const permits = () => {
    // The same plate in two files: the later file wins, as within a file.
    const byKey = new Map(results.flatMap((r) => r.permits ?? []).map((x) => [plateKey(normalisePlate(x.plate)), x] as const));
    return [...byKey.values()];
  };

  const save = async () => {
    const p = plan();
    const lists = [...p.created, ...p.updated];
    const ps = permits();
    if (!lists.length && !ps.length) return;
    busy = true;
    failure = null;
    app.update();
    try {
      const now = Date.now();
      // Lists and permits in one transaction: if anything fails, nothing is saved.
      const removed: PlateFlag[] = [];
      const kept = await putPermitFlags(ps.map((x) => manualPermitFlag(x, now)), {
        keepProtected: !canRemoveTagsOnDevice(policyContext()), lists,
        observed: observedPermitKeys(ps), onRemoved: (f) => removed.push(f),
      });
      const added = ps.length - kept.length - removed.length;
      const done = [
        ...(lists.length || !ps.length ? [`${p.created.length} list(s) new, ${p.updated.length} updated`] : []),
        ...(ps.length ? [`${added} permit(s)`] : []),
        ...(kept.length ? [`kept as tagged: ${kept.map((f) => f.plate).join(', ')}`] : []),
        ...(removed.length ? [`not re-added: ${removed.map((f) => f.plate).join(', ')}`] : []),
      ];
      app.toast(`Imported: ${done.join('; ')}.`, kept.length || removed.length ? 'warn' : 'success',
        lists.length ? { lists: lists.map((l) => l.id) } : { to: '/tags' });
      app.navigate('/lists', true);
    } catch (e) {
      failure = { title: 'Import failed — nothing was saved', body: (e as Error).message };
      busy = false;
      app.update();
    }
  };

  const download = (kind: keyof typeof CSV_TEMPLATES) =>
    void saveFile(new Blob([templateCsv(kind)], { type: 'text/csv' }), CSV_TEMPLATES[kind].fileName, 'PlateWatch import template').catch((e: Error) =>
      app.toast(`Could not save the template: ${e.message}`, 'error'),
    );

  const exportRelease = async (as: 'json' | 'csv') => {
    const timed = await getTimedLists();
    if (!timed.length) {
      app.toast('There are no timed lists to export.', 'warn');
      return;
    }
    if (linkingId.trim() && !/^[A-Za-z0-9]+$/.test(linkingId.trim())) {
      app.toast('A linking ID is letters and digits only.', 'error');
      return;
    }
    const name = municipality.trim() || 'Unspecified council';
    const release = listsToRelease(timed, { municipality: name, linkingId: linkingId.trim() || null, timezone: deviceTimeZone() });
    const base = release.release[0]!.release_id;
    const file =
      as === 'json'
        ? { blob: new Blob([JSON.stringify(release, null, 2)], { type: 'application/json' }), name: `${base}.release.json` }
        : { blob: zipStore(Object.entries(releaseToCsv(release)).map(([t, csv]) => ({ name: `${base}/${t}.csv`, data: csv }))), name: `${base}.csv.zip` };
    await saveFile(file.blob, file.name, 'PlateWatch release').catch((e: Error) => app.toast(`Could not save the export: ${e.message}`, 'error'));
  };

  const counts = (p: ImportPlan) => {
    const by = (type: PlateList['type'], ls: PlateList[]) => ls.filter((l) => l.type === type).length;
    const entries = [...p.created, ...p.updated].reduce((n, l) => n + ('entries' in l ? l.entries.length : 0), 0);
    return { timedNew: by('timed', p.created), timedUpd: by('timed', p.updated), otherNew: p.created.length - by('timed', p.created), otherUpd: p.updated.length - by('timed', p.updated), entries };
  };

  /** A sign the pins place on part of a kerb (board 5 of the approved design), or pins in doubt. */
  const sectionCard = (s: ImportedSection): TemplateResult => {
    const { a, b } = s.section;
    if (!maps.has(s.id)) maps.set(s.id, sectionMap(() => app.update()));
    const pins = b ? 'Pins are' : 'Pin is';
    const text = s.held
      ? [s.road, s.farM === undefined ? '' : `${pins} ${s.farM} m from this kerb.`, s.overlaps ? 'The same sign is already on this kerb close by, and the pins do not tell whether this is another one.' : '', 'Not used until you confirm.'].filter(Boolean).join(' ')
      : s.road ? 'Used for this kerb.'
      : !s.part ? 'Used for the whole kerb.'
      : s.kept ? 'Already on this kerb. Its ends stay as they were set.'
      : !b ? 'Only one end recorded. Kept as A; set B on the map or on site.'
      : `A and B from the file, taken as ±10 m.${s.short ? ' Short zone: scans will ask until A and B are recorded on site.' : ''}`;
    const confirm = s.road ? 'It is this kerb: use the pins' : s.farM !== undefined ? 'The street is right: use the pins' : 'It is another one: add it';
    return html`<section class="card mt-4" data-testid="import-section">
      <div class="flex items-start justify-between gap-2"><h2 class="text-lg font-semibold">${s.name}</h2>
        ${s.held ? statusPill('verify', 'Check') : s.road ? nothing : statusPill(b || !s.part ? 'reviewed' : 'verify', b ? '2 pins' : '1 pin')}</div>
      <p class="text-sm text-neutral-600">${describeSegment(s.segment)}</p>
      ${a && b && s.part && !s.held ? html`<div class="mt-2">${maps.get(s.id)!.render({ section: s.section, line: s.line, name: s.place, testId: 'import-section-map' })}</div>` : nothing}
      <p class="mt-2 text-sm text-neutral-700">${text}</p>
      ${s.farM === undefined && !s.overlaps && !s.road ? nothing : html`<button type="button" class="btn-secondary mt-2 w-full" data-testid="import-section-confirm" @click=${() => { if (!confirmed.delete(s.id)) confirmed.add(s.id); app.update(); }}>${s.held ? confirm : 'Do not use these pins'}</button>`}
    </section>`;
  };

  const summary = (): TemplateResult => {
    const p = plan();
    const c = counts(p);
    const ps = permits();
    const replacing = ps.filter((x) => taggedKeys.has(plateKey(normalisePlate(x.plate)))).length;
    const issues = results.flatMap((r) => r.issues);
    const skipped = results.flatMap((r) => r.skipped.map((s) => `${r.file}: ${s}`));
    const unused = results.filter((r) => r.unusedColumns?.length);
    const shown = showAllIssues ? issues : issues.slice(0, ISSUES_SHOWN);
    return html`<section class="card mt-4" data-testid="import-summary">
        <h2 class="section-title">Files</h2>
        <ul class="divide-y divide-neutral-200 text-sm">
          ${results.map(
            (r) => html`<li class="flex items-center justify-between gap-2 py-2">
              <span class="min-w-0"><span class="block truncate font-semibold">${r.file}</span><span class="text-xs ${r.kind === 'unknown' ? 'font-semibold text-alert-strong' : 'text-neutral-600'}">${r.kind === 'unknown' ? html`<span class="inline-flex items-center gap-1">${icon('alert', 'h-3.5 w-3.5')}${KIND_LABEL[r.kind]}</span>` : KIND_LABEL[r.kind]}</span></span>
              <span class="flex flex-none items-center gap-1.5 text-xs text-neutral-600">${r.kind === 'permits-csv' ? `${r.permits?.length ?? 0} permit${r.permits?.length === 1 ? '' : 's'}` : `${r.drafts.length} list${r.drafts.length === 1 ? '' : 's'}`}${r.issues.length ? statusPill('verify', `${r.issues.length} issue${r.issues.length === 1 ? '' : 's'}`) : nothing}</span>
            </li>`,
          )}
        </ul>
      </section>
      ${p.sections.map(sectionCard)}
      <section class="card mt-4" data-testid="import-plan">
        <h2 class="section-title">What will happen</h2>
        <ul class="grid gap-1 text-sm">
          ${ps.length && !results.some((r) => r.drafts.length) ? nothing : html`<li><strong>${c.timedNew}</strong> timed list${c.timedNew === 1 ? '' : 's'} created${p.placeholders ? html` ${statusPill('restrictions_to_enter', `${p.placeholders} without restrictions yet`)}` : nothing}</li>
          <li><strong>${c.timedUpd}</strong> timed list${c.timedUpd === 1 ? '' : 's'} updated</li>`}
          ${c.otherNew || c.otherUpd ? html`<li><strong>${c.otherNew}</strong> allow/hot list(s) created, <strong>${c.otherUpd}</strong> updated · ${c.entries} plate${c.entries === 1 ? '' : 's'}</li>` : nothing}
          ${ps.length ? html`<li data-testid="import-permits"><strong>${ps.length}</strong> disability/PX2 permit${ps.length === 1 ? '' : 's'} added to the permit list${replacing ? html` <span class="text-neutral-600">(${replacing} replace${replacing === 1 ? 's' : ''} a plate already listed or tagged)</span>` : nothing}</li>` : nothing}
          ${p.unchanged ? html`<li class="text-neutral-600">${p.unchanged} matching list(s) left as they are</li>` : nothing}
          ${p.unmatchedBays.length
            ? html`<li class="mt-1 flex gap-1.5 text-alert-strong"><span class="mt-0.5">${icon('alert', 'h-4 w-4')}</span><span><span class="font-semibold">${p.unmatchedBays.length} set(s) of bays have no matching timed list and will not be imported:</span>
                <ul class="mt-1 grid gap-0.5 text-xs font-normal text-neutral-700">${p.unmatchedBays.map((u) => html`<li>${u}</li>`)}</ul></span></li>`
            : nothing}
        </ul>
        <label class="mt-3 flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" class="h-5 w-5 accent-primary" .checked=${updateExisting} @change=${(e: Event) => { updateExisting = (e.target as HTMLInputElement).checked; app.update(); }} />
          <span>Update lists already on this device that match (same segment and side, or same list name)</span>
        </label>
        <p class="mt-1 text-xs text-neutral-600">A matching list keeps its name, linked allow lists and scan history; restrictions already entered are kept when the import has none.</p>
        <div class="mt-4 grid grid-cols-2 gap-3">
          <button type="button" class="btn-secondary" ?disabled=${busy} @click=${() => { results = []; confirmed.clear(); closeMaps(); app.update(); }}>Clear</button>
          <button type="button" class="btn-primary" data-testid="import-save" ?disabled=${busy || !(p.created.length + p.updated.length + ps.length)} @click=${() => void save()}>
            ${busy ? spinner() : icon('check')} ${p.sections.length ? `Import ${p.created.length + p.updated.length}${p.sections.some((s) => s.held) ? ` · review ${p.sections.filter((s) => s.held).length}` : ''}` : 'Import'}
          </button>
        </div>
      </section>
      ${issues.length
        ? html`<section class="card mt-4">
            <h2 class="section-title flex items-center gap-1.5 text-alert-strong">${icon('alert', 'h-4 w-4')} Not imported (${issues.length})</h2>
            <ul class="grid gap-1 text-sm" data-testid="import-issues">
              ${shown.map((i) => html`<li><span class="font-plate text-xs text-neutral-600">${i.file}${i.row ? ` row ${i.row}` : ''}:</span> ${i.message}</li>`)}
            </ul>
            ${issues.length > shown.length ? html`<button type="button" class="btn-ghost mt-2" @click=${() => { showAllIssues = true; app.update(); }}>Show all ${issues.length}</button>` : nothing}
          </section>`
        : nothing}
      ${unused.length
        ? html`<section class="card mt-4" data-testid="import-unused">
            <h2 class="section-title flex items-center gap-1.5">${icon('alert', 'h-4 w-4')} Columns not used</h2>
            <p class="text-sm">PlateWatch does not know these columns, so nothing in them was imported. Check each one for a mistake in its name.</p>
            <ul class="mt-2 grid gap-1 text-sm">
              ${unused.map((r) => html`<li><span class="font-plate text-xs text-neutral-600">${r.file}:</span> ${r.unusedColumns!.join(', ')}</li>`)}
            </ul>
          </section>`
        : nothing}
      ${skipped.length
        ? html`<details class="card mt-4">
            <summary class="cursor-pointer text-sm font-semibold">Left out: nothing to time (${skipped.length})</summary>
            <ul class="mt-2 grid gap-1 text-xs text-neutral-600">${skipped.map((s) => html`<li>${s}</li>`)}</ul>
          </details>`
        : nothing}`;
  };

  return {
    unmount: closeMaps,
    render() {
      // Inside EnforcementMAPS lists are imported in CommandMAPS, never on the officer's device.
      if (!canImportOnDevice(policyContext()))
        return html`${header({ title: 'Import lists', back: () => app.back() })}
          ${page(banner('pending', 'Lists are imported in CommandMAPS', 'Team leaders and parking services management with import authorisation load lists from the CommandMAPS dashboard. They appear on this device as read-only system lists.', 'import-not-available'))}`;
      return html`${header({ title: 'Import lists', subtitle: 'CSV templates or CivicMAPS data files', back: () => app.back() })}
        ${page(html`
          <div class="mb-4">${banner('pending', 'Imported lists are system lists', 'In this development build they can still be edited here. Inside EnforcementMAPS, importing is done in CommandMAPS and these lists are read-only on the device.', 'import-dev-note')}</div>
          <section class="card">
            <h2 class="section-title">Choose files</h2>
            <p class="text-sm text-neutral-700">Select one or more files: civicmaps.kerbside_release JSON (the CivicMAPS release format), area datasets (street_segments), CSV files made from the templates below (a disability &amp; PX2 permits CSV adds to the permit list), or CivicMAPS-preview data files. Nothing is saved until you press Import.</p>
            <input ${ref(fileRef)} type="file" accept=".csv,.json,.kml,.kmz,text/csv,application/json,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz" multiple class="hidden" data-testid="import-file"
              @change=${(e: Event) => void read((e.target as HTMLInputElement).files)} />
            <button type="button" class="btn-primary mt-3 w-full" ?disabled=${busy} @click=${() => fileRef.value?.click()}>
              ${busy ? spinner() : icon('upload')} ${results.length ? 'Add more files' : 'Choose files'}
            </button>
            <button type="button" class="btn-secondary mt-2 w-full" data-testid="import-melbourne" ?disabled=${busy} @click=${() => void readMelbourne()}>
              ${icon('pin')} City of Melbourne system lists
            </button>
          </section>
          ${failure ? html`<div class="mt-4">${banner('alert', failure.title, failure.body, 'import-failure')}</div>` : nothing}
          ${results.length ? summary() : nothing}
          <section class="card mt-4">
            <h2 class="section-title">Templates</h2>
            <p class="text-sm text-neutral-700">Fill in with Excel or any spreadsheet and save as CSV. One row per sign; rows for the same street, cross streets and side become one timed list.</p>
            <div class="mt-3 grid gap-2">
              <button type="button" class="btn-secondary" @click=${() => download('timed')}>${icon('download')} Timed segments template</button>
              <button type="button" class="btn-secondary" @click=${() => download('allow')}>${icon('download')} Allow list template</button>
              <button type="button" class="btn-secondary" @click=${() => download('bays')}>${icon('download')} Numbered bays template (positions)</button>
              <button type="button" class="btn-secondary" @click=${() => download('hot')}>${icon('download')} Hot list template</button>
              <button type="button" class="btn-secondary" data-testid="template-permits" @click=${() => download('permits')}>${icon('download')} Disability &amp; PX2 permits template</button>
            </div>
          </section>
          <section class="card mt-4">
            <h2 class="section-title">Export</h2>
            <p class="text-sm text-neutral-700">All timed lists as a candidate civicmaps.kerbside_release: one JSON file for devices, or one CSV per table (zip) for the council to inspect.</p>
            <label class="mt-3 block"><span class="field-label">Council</span>
              <input class="field" placeholder="e.g. City of Port Phillip" .value=${municipality} @input=${(e: Event) => { municipality = (e.target as HTMLInputElement).value; app.update(); }} /></label>
            <p class="mt-1 text-xs text-neutral-600">Council code: <span class="font-plate">${councilCode(municipality.trim() || 'Unspecified council')}</span></p>
            <label class="mt-3 block"><span class="field-label">Linking ID (once the council is onboarded)</span>
              <input class="field" inputmode="numeric" placeholder="Blank: keys use the council code" .value=${linkingId} @input=${(e: Event) => (linkingId = (e.target as HTMLInputElement).value)} /></label>
            <div class="mt-3 grid grid-cols-2 gap-3">
              <button type="button" class="btn-secondary" data-testid="export-release" @click=${() => void exportRelease('json')}>${icon('share')} Release (JSON)</button>
              <button type="button" class="btn-secondary" data-testid="export-csv" @click=${() => void exportRelease('csv')}>${icon('share')} Tables (CSV)</button>
            </div>
          </section>
        `)}`;
    },
  };
}
