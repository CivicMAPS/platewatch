/**
 * The officer's own infringements and, for each, its evidence package on screen (owner 15/12/2026):
 * one screen per part of the evidence, each with its own workflow.
 *  - Notice: a copy of the notice as printed (read back from the label sent to the printer).
 *  - Offence: the legally required details, locked; an error in them is corrected by a reissue.
 *  - Photos: add a photo, or remove one while at least three stay (removed ones stay listed).
 *  - Map: where the vehicle was.
 *  - Notes: the note made at issue (locked) and notes added since, for prosecutions and review only.
 * The PDF package for management, internal review and prosecutions is built by the backend.
 */
import { html, nothing, type TemplateResult } from 'lit-html';
import { getAllScans, getScan } from '../../lib/db';
import { amendmentProblem, applyAmendments, keptPhotos, type AmendmentChange, type PackagePhoto, type PackageState } from '../../lib/evidenceAmend';
import { addEvidencePhoto, evidencePhotoBlob } from '../../lib/evidencePhotos';
import { officerNumber } from '../../lib/host';
import { formatInfringementNumber } from '../../lib/infringement';
import { issuedByOfficer, type IssuedEntry, type IssuedState } from '../../lib/issuedList';
import { MIN_EVIDENCE_IMAGES, SERVICE_LABEL, VOID_REASON_LABEL } from '../../lib/issuance';
import { councilName } from '../../lib/listIndex';
import { zplCopy, type CopyLine } from '../../lib/noticeCopy';
import { offenceLabel } from '../../lib/offence';
import { noticeWording, printedLabel } from '../../lib/printer';
import { getAmendments, getBundle, signAmendment, type StoredAmendment } from '../../lib/signer';
import { backendState, council, isConfigured, noticeJobs, onBackendChange, reissue, syncNow } from '../../lib/backend';
import { NOTICE_TODO_TEXT, type NoticeTodo } from '../../lib/noticeJob';
import { formatDateTime } from '../../lib/time';
import { noticeZpl } from '../../lib/zpl';
import type { IssuedRecord, ScanRecord, VoidReason } from '../../lib/types';
import type { App, View } from '../app';
import { banner, emptyState, header, icon, page, plateBadge, UrlBag } from '../components';
import { evidenceViewer } from '../evidenceViewer';
import { scanLocationMap } from '../scanLocationMap';

const STATE_LABEL: Record<IssuedState, string> = { issued: 'Issued', void_requested: 'Void requested', voided: 'Voided', paid: 'Paid' };
const stateChip = (s: IssuedState) => html`<span class="chip text-xs font-semibold uppercase ${s === 'voided' ? 'border-neutral-400 text-neutral-600' : 'border-issued-border text-issued-strong'}" data-testid="issued-state">${STATE_LABEL[s]}</span>`;
const EV_ROLE: Record<string, string> = { first_sighting: 'First sighting', current_scan: 'Scan at issue', payment_ticket: 'Payment ticket' };
/** Only the system's scan photos carry a caption: officers don't tag photos (owner 15/12/2026). */
const roleLabel = (p: PackagePhoto) => EV_ROLE[p.role] ?? '';

/** Every infringement this officer issued on this handset. */
export function issuedListView(_p: Record<string, string>, app: App): View {
  let entries: IssuedEntry[] | null = null;
  let jobs = new Map<string, NoticeTodo[]>();
  return {
    async mount() {
      entries = issuedByOfficer(await getAllScans(), officerNumber(app.settings.officerNumber));
      app.update();
      // Jobs left pending (a print cut off, service to do or still queued) show again after a restart (P0.3).
      jobs = await noticeJobs(entries).catch(() => new Map());
      app.update();
    },
    render() {
      return html`${header({ title: 'Issued', back: () => app.back() })}
        ${page(!entries
          ? html`<p class="text-neutral-600">Loading…</p>`
          : entries.length
            ? html`${jobs.size ? banner('pending', `${jobs.size} notice${jobs.size === 1 ? '' : 's'} to finish`, undefined, 'issued-jobs') : nothing}
              <ul class="grid gap-2" data-testid="issued-list">${entries.map((e) => html`<li>
                <a href="#/issued/${e.number}" class="card flex items-center gap-3" data-testid="issued-item" data-number=${e.number}>
                  <div class="min-w-0 flex-1">
                    <p class="font-plate text-sm font-bold">${formatInfringementNumber(e.number)}</p>
                    <p class="mt-1 flex flex-wrap items-center gap-2 text-sm">${plateBadge(e.plate, 'sm')}<span class="font-plate">${e.offenceCode}</span><span class="text-neutral-600">${formatDateTime(e.issuedAt)}</span></p>
                    ${jobs.get(e.number)?.length ? html`<p class="mt-1 text-xs font-semibold text-pending-strong" data-testid="issued-todo">${jobs.get(e.number)!.map((t) => NOTICE_TODO_TEXT[t]).join(' · ')}</p>` : nothing}
                  </div>
                  ${stateChip(e.state)}${icon('chevron', 'h-4 w-4 text-neutral-500')}
                </a></li>`)}</ul>`
            : emptyState('None issued', 'Infringements you issue on this handset appear here.'))}`;
    },
  };
}

type Screen = 'notice' | 'offence' | 'photos' | 'map' | 'notes';
const SCREENS: [Screen, string][] = [['notice', 'Notice'], ['offence', 'Offence'], ['photos', 'Photos'], ['map', 'Map'], ['notes', 'Notes']];

/** One infringement's evidence package, a screen per part. */
export function issuedPackageView(params: Record<string, string>, app: App): View {
  const number = params.number!;
  const urls = new UrlBag();
  const viewer = evidenceViewer(() => app.update());
  const map = scanLocationMap(() => app.update(), { testId: 'package-map', pinTestId: 'package-map-pin', single: true });
  let screen: Screen = (SCREENS.some(([s]) => s === params.screen) ? params.screen : 'notice') as Screen;
  let loaded = false;
  let record: IssuedRecord | undefined;
  let scan: ScanRecord | undefined;
  let entry: IssuedEntry | undefined;
  let amendments: StoredAmendment[] = [];
  let pkg: PackageState = { photos: [], notes: [] };
  let copy: { lines: CopyLine[]; printedAt?: string; confirmed?: boolean } | null = null;
  const blobs = new Map<string, Blob>();
  // Per-screen work in progress.
  let busy = false;
  let error = '';
  let removing: { id: string; reason: string } | null = null;
  let unsubBackend: (() => void) | undefined;
  let note = '';
  let reissuing: { reason: VoidReason | '' } | null = null;

  const mine = () => !!entry;
  const status = () => (entry?.state === 'paid' ? 'paid' : entry?.state ?? 'cancelled');

  const load = async () => {
    const b = await getBundle(number);
    record = b?.record;
    scan = b ? await getScan(b.scanId) : undefined;
    entry = scan ? issuedByOfficer([scan], officerNumber(app.settings.officerNumber)).find((e) => e.number === number) : undefined;
    amendments = await getAmendments(number);
    if (record) {
      pkg = applyAmendments(record, amendments.filter((a) => a.sync?.state !== 'refused').map((a) => a.amendment));
      for (const p of pkg.photos) {
        if (blobs.has(p.id)) continue;
        const blob = p.origin === 'scan'
          ? await getScan(p.scanId!).then((s) => (p.role === 'payment_ticket' ? s?.payment?.ticketPhoto?.image : s?.image))
          : await evidencePhotoBlob(p.id);
        if (blob instanceof Blob && blob.size) blobs.set(p.id, blob);
      }
      if (!copy) {
        const printed = await printedLabel(record);
        // Not printed on the street (posted, or printed before labels were kept): the same notice.
        const authority = record.penalty?.council ?? await council();
        copy = printed
          ? { lines: zplCopy(printed.zpl), printedAt: printed.at, confirmed: printed.confirmed }
          : { lines: zplCopy(noticeZpl(record, { councilName: councilName(authority), ...(await noticeWording(authority)) })) };
      }
      if (scan) map.setScans([scan]);
    }
    loaded = true;
    app.update();
  };

  const amend = async (change: AmendmentChange) => {
    const problem = amendmentProblem(status(), pkg, change);
    if (problem) return void ((error = problem), app.update());
    busy = true;
    error = '';
    app.update();
    try {
      await signAmendment(number, officerNumber(app.settings.officerNumber), change);
      removing = null;
      note = '';
      if (isConfigured()) void syncNow().catch(() => undefined);
    } catch (e) {
      error = (e as Error).message;
    }
    busy = false;
    await load();
  };

  const addPhoto = async (files: FileList | null, source: 'camera' | 'upload') => {
    const f = files?.[0];
    if (!f) return;
    try {
      const photo = await addEvidencePhoto(f, 'other', source);
      await amend({ kind: 'photo_added', photo });
    } catch (e) {
      error = (e as Error).message;
      app.update();
    }
  };

  const go = (s: Screen) => {
    screen = s;
    error = '';
    removing = null;
    reissuing = null;
    history.replaceState(null, '', `#/issued/${number}/${s}`);
    app.update();
  };

  const row = (label: string, value: string | TemplateResult) => html`<dt class="text-neutral-600">${label}</dt><dd class="font-semibold">${value}</dd>`;

  const noticeScreen = () => html`<section class="mx-auto max-w-sm rounded-md border border-neutral-300 bg-white p-4 font-plate text-sm text-black shadow" data-testid="package-notice">
      ${copy!.lines.map((l) => (l.kind === 'rule' ? html`<hr class="my-2 border-t-2 border-black" />` : html`<p class="break-words">${l.text}</p>`))}
    </section>
    <p class="mt-2 text-center text-xs text-neutral-600" data-testid="package-notice-source">${copy!.printedAt ? `Printed ${formatDateTime(Date.parse(copy!.printedAt))}${copy!.confirmed ? '' : ' · unconfirmed'}` : 'Not printed'}</p>`;

  const offenceScreen = () => {
    const r = record!;
    const loc = (r.handoff.location ?? {}) as Record<string, unknown>;
    const v = r.vehicle as Record<string, unknown>;
    const canReissue = entry?.state === 'issued' && isConfigured();
    return html`<section class="card text-sm" data-testid="package-offence">
        <h2 class="section-title flex items-center gap-2">${icon('lock', 'h-4 w-4')} Locked</h2>
        <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          ${row('Offence', `${r.offenceCode} ${offenceLabel(r.offenceCode)}`)}
          ${row('Street', String(loc.street ?? '—'))}
          ${row('Between', [loc.fromStreet, loc.toStreet].filter(Boolean).join(' & ') || '—')}
          ${row('Side', loc.side ? String(loc.side).replace(/^./, (c) => c.toUpperCase()) : '—')}
          ${row('Vehicle', String(v.registration ?? '—'))}
          ${row('State', String(v.registrationState ?? '—'))}
          ${row('Make', String(v.make ?? '—'))}
          ${row('Body', String(v.type ?? '—'))}
          ${row('Colour', String(v.colour ?? '—'))}
          ${row('Time from', formatDateTime(Date.parse(r.timeFrom)))}
          ${r.offenceAt ? row('Offence time', formatDateTime(Date.parse(r.offenceAt))) : nothing}
          ${r.timeTo ? row('Time to', formatDateTime(Date.parse(r.timeTo))) : nothing}
          ${row('Issued', formatDateTime(Date.parse(r.issuedAt)))}
          ${r.service ? row('Service', SERVICE_LABEL[r.service.method]) : nothing}
          ${entry?.reissueOf ? row('Reissue of', html`<a class="link font-plate" href="#/issued/${entry.reissueOf}">${formatInfringementNumber(entry.reissueOf)}</a>`) : nothing}
          ${entry?.replacedBy ? row('Replaced by', html`<a class="link font-plate" href="#/issued/${entry.replacedBy}">${formatInfringementNumber(entry.replacedBy)}</a>`) : nothing}
        </dl>
      </section>
      ${canReissue
        ? reissuing
          ? html`<section class="card mt-3 grid gap-2" data-testid="package-reissue">
              <label class="block"><span class="field-label">Reason</span>
                <select class="field" data-testid="package-reissue-reason" @change=${(e: Event) => { reissuing = { reason: (e.target as HTMLSelectElement).value as VoidReason }; app.update(); }}>
                  <option value="" ?selected=${!reissuing.reason}>Choose…</option>
                  ${(Object.keys(VOID_REASON_LABEL) as VoidReason[]).map((k) => html`<option value=${k} ?selected=${reissuing!.reason === k}>${VOID_REASON_LABEL[k]}</option>`)}
                </select></label>
              <div class="grid grid-cols-2 gap-2">
                <button type="button" class="btn-ghost" @click=${() => { reissuing = null; app.update(); }}>Back</button>
                <button type="button" class="btn-primary" data-testid="package-reissue-go" ?disabled=${!reissuing.reason || busy} @click=${async () => {
                  if (!scan || !reissuing?.reason) return;
                  busy = true;
                  app.update();
                  try {
                    const next = await reissue(scan, reissuing.reason);
                    reissuing = null;
                    const n = next.infringement?.number;
                    if (n && n !== number) return app.navigate(`/issued/${n}`);
                  } catch (e) {
                    error = (e as Error).message;
                  }
                  busy = false;
                  await load();
                }}>Reissue</button>
              </div>
            </section>`
          : html`<button type="button" class="btn-secondary mt-3 w-full" data-testid="package-reissue-start" @click=${() => { reissuing = { reason: '' }; app.update(); }}>${icon('refresh')} Reissue to correct</button>`
        : nothing}`;
  };

  const photoTile = (p: PackagePhoto, removable: boolean) => {
    const url = blobs.get(p.id) ? urls.get(blobs.get(p.id)!) : '';
    return html`<li class="rounded-md border p-1 text-xs ${p.removed ? 'border-dashed border-neutral-400 opacity-70' : 'border-neutral-200'}" data-testid=${p.removed ? 'package-photo-removed' : 'package-photo'} data-photo-id=${p.id}>
      ${url
        ? html`<button type="button" class="block w-full" aria-label=${`Open ${roleLabel(p) || 'photo'}`} @click=${() => viewer.open(url, roleLabel(p) || 'Photo')}><img src=${url} alt="" class="aspect-[4/3] w-full rounded object-cover" /></button>`
        : html`<div class="grid aspect-[4/3] w-full place-items-center rounded bg-neutral-100 text-neutral-500">${icon('camera')}</div>`}
      ${roleLabel(p) || removable
        ? html`<div class="mt-1 flex items-center gap-1">
            <span class="min-w-0 flex-1 truncate font-semibold">${roleLabel(p)}</span>
            ${removable ? html`<button type="button" class="btn-ghost min-h-11 px-2" aria-label=${`Remove ${roleLabel(p) || 'photo'}`} data-testid="package-photo-remove" @click=${() => { removing = { id: p.id, reason: '' }; error = ''; app.update(); }}>${icon('trash', 'h-4 w-4')}</button>` : nothing}
          </div>`
        : nothing}
      ${p.removed ? html`<p class="text-neutral-700">Removed · ${p.removed.reason}</p>` : nothing}
    </li>`;
  };

  const photosScreen = () => {
    const kept = keptPhotos(pkg);
    const removed = pkg.photos.filter((p) => p.removed);
    const open = mine() && !amendmentProblem(status(), pkg, { kind: 'note', text: 'x' });
    const canRemove = open && kept.length > MIN_EVIDENCE_IMAGES;
    return html`<p class="mb-2 font-semibold" data-testid="package-photo-count">${kept.length} photos${canRemove || !open ? '' : ` · ${MIN_EVIDENCE_IMAGES} minimum`}</p>
      ${removing
        ? html`<section class="card mb-3 grid gap-2" data-testid="package-remove-form">
            <label class="block"><span class="field-label">Reason</span>
              <input class="field" data-testid="package-remove-reason" .value=${removing.reason} @input=${(e: Event) => (removing!.reason = (e.target as HTMLInputElement).value)} /></label>
            <div class="grid grid-cols-2 gap-2">
              <button type="button" class="btn-ghost" @click=${() => { removing = null; app.update(); }}>Back</button>
              <button type="button" class="btn-primary" data-testid="package-remove-go" ?disabled=${busy} @click=${() => void amend({ kind: 'photo_removed', photoId: removing!.id, reason: removing!.reason })}>Remove</button>
            </div>
          </section>`
        : nothing}
      <ul class="grid grid-cols-2 gap-2" data-testid="package-photos">${kept.map((p) => photoTile(p, canRemove))}</ul>
      ${open
        ? html`<section class="card mt-3" aria-label="Add a photo" data-testid="package-add-photo">
            <div class="grid grid-cols-2 gap-2">
              <label class="btn-primary cursor-pointer text-center ${busy ? 'pointer-events-none opacity-60' : ''}">${icon('camera', 'h-4 w-4 inline')} Camera
                <input type="file" accept="image/*" capture="environment" class="sr-only" data-testid="package-photo-camera" @change=${(e: Event) => { const i = e.target as HTMLInputElement; void addPhoto(i.files, 'camera').then(() => { i.value = ''; }); }} /></label>
              <label class="btn-secondary cursor-pointer text-center ${busy ? 'pointer-events-none opacity-60' : ''}">${icon('upload', 'h-4 w-4 inline')} Upload
                <input type="file" accept="image/*" class="sr-only" data-testid="package-photo-upload" @change=${(e: Event) => { const i = e.target as HTMLInputElement; void addPhoto(i.files, 'upload').then(() => { i.value = ''; }); }} /></label>
            </div>
          </section>`
        : nothing}
      ${removed.length ? html`<h2 class="section-title mt-4">Removed</h2><ul class="grid grid-cols-2 gap-2" data-testid="package-removed">${removed.map((p) => photoTile(p, false))}</ul>` : nothing}`;
  };

  const notesScreen = () => {
    const open = mine() && !amendmentProblem(status(), pkg, { kind: 'note', text: 'x' });
    return html`<section class="card text-sm" data-testid="package-issue-note">
        <h2 class="section-title flex items-center gap-2">${icon('lock', 'h-4 w-4')} At issue</h2>
        <p class="whitespace-pre-wrap">${record!.notes || '—'}</p>
      </section>
      ${pkg.notes.length
        ? html`<ul class="mt-3 grid gap-2" data-testid="package-notes">${pkg.notes.map((n) => html`<li class="card text-sm" data-testid="package-note">
            <p class="text-xs text-neutral-600">${formatDateTime(Date.parse(n.at))}</p>
            <p class="whitespace-pre-wrap">${n.text}</p></li>`)}</ul>`
        : nothing}
      ${open
        ? html`<section class="card mt-3 grid gap-2">
            <textarea class="field" rows="3" aria-label="New note" data-testid="package-note-text" .value=${note} @input=${(e: Event) => (note = (e.target as HTMLTextAreaElement).value)}></textarea>
            <button type="button" class="btn-primary" data-testid="package-note-add" ?disabled=${busy} @click=${() => void amend({ kind: 'note', text: note })}>${icon('plus', 'h-4 w-4 inline')} Add note</button>
          </section>`
        : nothing}`;
  };

  const pending = () => amendments.filter((a) => !a.sync).length;
  const refused = () => amendments.filter((a) => a.sync?.state === 'refused');

  return {
    async mount() {
      // A sync answers amendments and may change the status (Codex review, PR 79): reload when one ends.
      // Subscribed before the first load awaits, so an unmount during it always removes the listener (PR 81).
      let wasSyncing = backendState().syncing;
      unsubBackend = onBackendChange(() => {
        const syncing = backendState().syncing;
        if (wasSyncing && !syncing) void load();
        wasSyncing = syncing;
      });
      await load();
    },
    unmount() {
      unsubBackend?.();
      map.close();
      viewer.close();
      urls.revokeAll();
    },
    render() {
      const title = formatInfringementNumber(number);
      if (!loaded) return html`${header({ title, back: () => app.back() })}${page(html`<p class="text-neutral-600">Loading…</p>`)}`;
      if (!record || !entry) return html`${header({ title, back: () => app.back() })}${page(emptyState('Not available', 'Only infringements you issued on this handset open here.'))}`;
      return html`${header({ title, back: () => app.back() })}
        <nav class="sticky top-[calc(env(safe-area-inset-top)+3.5rem)] z-20 bg-surface shadow-sm" aria-label="Package">
          <div class="mx-auto flex max-w-3xl">${SCREENS.map(([s, label]) => html`<button type="button" class="min-h-11 flex-1 border-b-2 px-1 text-sm font-semibold ${screen === s ? 'border-primary text-primary' : 'border-transparent text-neutral-600'}"
            aria-current=${screen === s ? 'page' : 'false'} data-testid=${`package-tab-${s}`} @click=${() => go(s)}>${label}</button>`)}</div>
        </nav>
        ${page(html`<div class="mb-3 flex flex-wrap items-center gap-2" data-testid="package-head">${plateBadge(scan?.plate ?? '', 'sm')}${stateChip(entry.state)}${pending() ? html`<span class="text-xs text-neutral-600" data-testid="package-pending">${pending()} to send</span>` : nothing}</div>
          ${refused().map((a) => banner('alert', 'Not accepted', a.sync?.state === 'refused' ? a.sync.refusal : ''))}
          ${error ? html`<div class="mb-3">${banner('alert', error, undefined, 'package-error')}</div>` : nothing}
          <div data-testid=${`package-screen-${screen}`}>
            ${screen === 'notice' ? noticeScreen() : screen === 'offence' ? offenceScreen() : screen === 'photos' ? photosScreen() : screen === 'map' ? map.render() : notesScreen()}
          </div>`)}
        ${viewer.render()}`;
    },
  };
}
