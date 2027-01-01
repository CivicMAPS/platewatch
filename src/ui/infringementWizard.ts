/**
 * Issue Infringement wizard for the development host (WF-S8 8d-i–8d-iv, WF-S31 31b–31e). Inside
 * EnforcementMAPS the host's own wizard is used; with the PlateWatch backend configured this one
 * runs on the device so testers see the whole life cycle. The I-N is allocated (and signed) when
 * the wizard opens; Cancel consumes it (owner, 16–23/11/2026).
 */
import { html, nothing, render, type TemplateResult } from 'lit-html';
import { formatInfringementNumber, type InfringementHandoff } from '../lib/infringement';
import { evidenceCount, issueOpensFor, issueProblems, MIN_EVIDENCE_IMAGES, offenceAtFor, offenceChoices, SERVICE_LABEL, timeFromFor, variantFor, type WizardValues } from '../lib/issuance';
import { offenceChipText, type OffenceCode } from '../lib/offence';
import { formatCountdown } from '../lib/time';
import type { WizardOutcome } from '../lib/backend';
import type { CouncilWarning } from '../lib/councilFilter';
import { councilName } from '../lib/listIndex';
import { banner, plateBadge } from './components';
import { addEvidencePhoto, discardEvidencePhotos, evidencePhotoBlob } from '../lib/evidencePhotos';
import type { EvidencePhoto, ServiceMethod } from '../lib/types';

const STEPS = ['Location & vehicle', 'Evidence & notes', 'Offence & time', 'Service', 'Review & issue'] as const;

const SERVICE_HELP: Record<ServiceMethod, string> = {
  hand: 'Print the notice and hand it to the driver. You can describe the driver.',
  affix: 'Print the notice and fix it to the windscreen, then photograph it in place.',
  post: 'No notice on the street: the office posts it to the registered owner.',
};

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (iso: string | number) => {
  const d = new Date(iso);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const ROLE: Record<string, string> = { first_sighting: 'First sighting', current_scan: 'This scan' };

export function openInfringementWizard(args: { handoff: InfringementHandoff; number: string; initial?: Partial<WizardValues>; reissueOf?: string; councilWarning?: CouncilWarning | null }): Promise<WizardOutcome> {
  const h = args.handoff;
  const loc = h.location as Record<string, unknown>;
  const veh = h.vehicle as Record<string, unknown>;
  const ev = (h.evidence as { scanId: string; role: string; capturedAt: string; sha256: string }[]) ?? [];
  const pay = h.payment as { status?: string; source?: string; sourceRef?: string; paidFrom?: string; paidTo?: string } | undefined;

  let step = 0;
  let confirmed = false;
  let overrideOn = !!args.initial?.evidenceOverride;
  let v: WizardValues = {
    offenceCode: args.initial?.offenceCode ?? h.offence.suggestedCode,
    notes: args.initial?.notes ?? String((h as { notesTemplate?: string }).notesTemplate ?? ''),
    vehicle: { registrationType: veh.registrationType ?? '', make: veh.make ?? '', type: veh.type ?? '', colour: veh.colour ?? '', registrationState: veh.registrationState ?? 'VIC', ...(args.initial?.vehicle ?? {}) },
    evidenceOverride: args.initial?.evidenceOverride ?? '',
    photos: [...(args.initial?.photos ?? [])],
    ...(args.initial?.service ? { service: { ...args.initial.service } } : {}),
  };
  // Photos carried over (a reissue) belong to the original record: never discarded here.
  const carried = new Set((args.initial?.photos ?? []).map((p) => p.id));
  const thumbs = new Map<string, string>();
  let photoBusy = false;
  let photoError = '';

  const host = document.createElement('div');
  document.body.appendChild(host);

  return new Promise<WizardOutcome>((resolve) => {
    let closed = false;
    let opening: ReturnType<typeof setTimeout> | undefined;
    /** No Parking: how long until the notice can be issued (owner 27/12/2026). */
    const lockedMs = () => Math.max(0, (issueOpensFor(h, v.offenceCode) ?? 0) - Date.now());
    const finish = (o: WizardOutcome) => {
      // Photos still being saved would miss the signed record: the controls wait for them (Codex review, PR 27).
      if (photoBusy) return;
      closed = true;
      clearTimeout(opening);
      render(nothing, host);
      host.remove();
      for (const url of thumbs.values()) URL.revokeObjectURL(url);
      if (o.action === 'cancel') void discardEvidencePhotos((v.photos ?? []).filter((p) => !carried.has(p.id)).map((p) => p.id));
      resolve(o);
    };
    const photos = () => v.photos ?? [];
    const count = () => evidenceCount(h, photos());
    const addPhotos = async (files: FileList | null, source: 'camera' | 'upload') => {
      if (!files?.length) return;
      photoBusy = true;
      photoError = '';
      draw();
      for (const f of Array.from(files)) {
        try {
          const p = await addEvidencePhoto(f, 'other', source) // officers don't tag photos (owner, 15/12/2026);
          if (closed) { void discardEvidencePhotos([p.id]); continue; }
          thumbs.set(p.id, URL.createObjectURL(f));
          v = { ...v, photos: [...photos(), p] };
        } catch (e) {
          photoError = (e as Error).message;
        }
      }
      photoBusy = false;
      if (count() >= MIN_EVIDENCE_IMAGES) overrideOn = false;
      draw();
    };
    const removePhoto = (p: EvidencePhoto) => {
      v = { ...v, photos: photos().filter((x) => x.id !== p.id) };
      const url = thumbs.get(p.id);
      if (url) URL.revokeObjectURL(url);
      thumbs.delete(p.id);
      if (!carried.has(p.id)) void discardEvidencePhotos([p.id]);
      draw();
    };
    // Thumbnails of carried-over photos load from the device store.
    void Promise.all(photos().map(async (p) => {
      const b = await evidencePhotoBlob(p.id);
      if (b) thumbs.set(p.id, URL.createObjectURL(b));
    })).then(() => draw());
    const set = (patch: Partial<WizardValues>) => {
      v = { ...v, ...patch };
      draw();
    };
    const setVehicle = (k: string, value: string) => set({ vehicle: { ...v.vehicle, [k]: value } });
    const row = (label: string, value: TemplateResult | string, badge = false) => html`<dt class="text-neutral-600">${label}</dt><dd class="min-w-0 break-words">${value}${badge ? html` <span class="ml-1 rounded-full border border-pending-border bg-pending-bg px-2 py-0.5 text-[11px] font-semibold text-pending-strong">Auto-filled</span>` : nothing}</dd>`;
    const field = (label: string, key: string, testid: string) => html`<label class="block"><span class="field-label">${label}</span>
      <input class="field" data-testid=${testid} .value=${String(v.vehicle[key] ?? '')} @input=${(e: Event) => setVehicle(key, (e.target as HTMLInputElement).value)} /></label>`;

    const problems = () => [...issueProblems(h, { ...v, evidenceOverride: overrideOn ? v.evidenceOverride : '' }), ...(v.service ? [] : ['Choose how the notice is served: hand, affix or post.'])];
    const timeFrom = () => timeFromFor(h);
    const offenceAt = () => offenceAtFor(h, v.offenceCode);
    const chip = (code: OffenceCode) => offenceChipText({ code, internalVariant: variantFor(h, code) === 'expired_session' ? 'expired_session' : 'no_payment' });

    const body = (): TemplateResult => {
      if (step === 0)
        return html`<dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            ${row('Street segment', String(loc.street ?? ''), true)}
            ${row('Between', String(loc.fromStreet ?? ''), true)}
            ${row('And', String(loc.toStreet ?? ''), true)}
            ${row('Side of street', String(loc.side ?? ''), true)}
            ${loc.parkingArea ? row('Parking area', html`<span class="font-plate">${loc.parkingArea}</span>`, true) : nothing}
            ${(loc.easyPark as string[] | undefined)?.length ? row('EasyPark', html`<span class="font-plate">${(loc.easyPark as string[]).join(', ')}</span>`, true) : nothing}
            ${(loc.payStay as string[] | undefined)?.length ? row('PayStay', html`<span class="font-plate">${(loc.payStay as string[]).join(', ')}</span>`, true) : nothing}
            ${row('Licence plate', plateBadge(String(veh.registration ?? ''), 'sm'))}
          </dl>
          <p class="mt-1 text-xs text-neutral-600">The licence plate is locked: it was entered twice and checked. To change it, cancel and correct the plate in PlateWatch, which re-runs the check.</p>
          <div class="mt-3 grid grid-cols-2 gap-3">
            ${field('Registration state', 'registrationState', 'wiz-state')}${field('Registration type', 'registrationType', 'wiz-regtype')}
            ${field('Make', 'make', 'wiz-make')}${field('Type', 'type', 'wiz-type')}
            ${field('Colour', 'colour', 'wiz-colour')}
          </div>`;
      if (step === 1)
        return html`<p class="font-semibold text-neutral-900">Evidence <span class="font-plate" data-testid="wiz-evidence-count">${count()}/${MIN_EVIDENCE_IMAGES}</span></p>
          <ul class="mt-1 grid gap-1 text-sm">${ev.map((e) => html`<li><span class="font-semibold">${ROLE[e.role] ?? e.role}</span> · <span class="font-plate">${stamp(e.capturedAt)}</span> · SHA-256 <span class="font-plate">${e.sha256.slice(0, 12)}…</span></li>`)}</ul>
          <section class="mt-3 rounded-lg border border-neutral-200 p-3" aria-label="Add photos" data-testid="wiz-photos">
            <div class="grid grid-cols-2 gap-2">
              <label class="btn-primary cursor-pointer text-center ${photoBusy ? 'pointer-events-none opacity-60' : ''}">Take photo
                <input type="file" accept="image/*" capture="environment" class="sr-only" data-testid="wiz-photo-camera" @change=${(e: Event) => { const i = e.target as HTMLInputElement; void addPhotos(i.files, 'camera').then(() => { i.value = ''; }); }} /></label>
              <label class="btn-secondary cursor-pointer text-center ${photoBusy ? 'pointer-events-none opacity-60' : ''}">Upload
                <input type="file" accept="image/*" multiple class="sr-only" data-testid="wiz-photo-upload" @change=${(e: Event) => { const i = e.target as HTMLInputElement; void addPhotos(i.files, 'upload').then(() => { i.value = ''; }); }} /></label>
            </div>
            ${photoBusy ? html`<p class="mt-2 text-xs text-neutral-600" role="status">Saving photo…</p>` : nothing}
            ${photoError ? html`<p class="mt-2 text-xs font-semibold text-alert-strong" role="alert" data-testid="wiz-photo-error">${photoError}</p>` : nothing}
            ${photos().length
              ? html`<ul class="mt-3 grid grid-cols-2 gap-2" data-testid="wiz-photo-list">${photos().map(
                  (p) => html`<li class="rounded-md border border-neutral-200 p-1 text-xs" data-testid="wiz-photo">
                    ${thumbs.get(p.id) ? html`<img src=${thumbs.get(p.id)!} alt="" class="aspect-[4/3] w-full rounded object-cover" />` : nothing}
                    <p class="mt-1 font-semibold">${p.source === 'camera' ? 'Camera' : 'Uploaded'}</p>
                    <p class="font-plate">${stamp(p.capturedAt)}${p.location ? ` · ±${p.location.accuracyM} m` : p.source === 'camera' ? ' · no GPS' : ''}</p>
                    <p class="font-plate text-neutral-600">SHA-256 ${p.sha256.slice(0, 12)}…</p>
                    ${carried.has(p.id) ? nothing : html`<button type="button" class="btn-ghost mt-1 w-full" data-testid="wiz-photo-remove" @click=${() => removePhoto(p)}>Remove</button>`}
                  </li>`,
                )}</ul>`
              : nothing}
            <p class="mt-2 text-xs text-neutral-600">Camera photos record the time and GPS at the shutter. Uploaded photos keep their file time; their place is not known. Each photo's SHA-256 is signed into the infringement.</p>
          </section>
          ${count() < MIN_EVIDENCE_IMAGES
            ? html`<label class="mt-3 flex min-h-11 items-center gap-2"><input type="checkbox" class="h-5 w-5" data-testid="wiz-override" .checked=${overrideOn} @change=${(e: Event) => { overrideOn = (e.target as HTMLInputElement).checked; draw(); }} /> Fewer than ${MIN_EVIDENCE_IMAGES} photos — override</label>
              ${overrideOn ? html`<label class="block"><span class="field-label">Override reason (required)</span><textarea class="field" rows="2" data-testid="wiz-override-reason" .value=${v.evidenceOverride ?? ''} @input=${(e: Event) => set({ evidenceOverride: (e.target as HTMLTextAreaElement).value })}></textarea></label>` : nothing}`
            : nothing}
          <label class="mt-3 block"><span class="field-label">Officer notes</span><textarea class="field" rows="5" data-testid="wiz-notes" .value=${v.notes} @input=${(e: Event) => set({ notes: (e.target as HTMLTextAreaElement).value })}></textarea></label>
          <p class="text-xs text-neutral-600">After issue, notes and evidence can only be added to, never changed.</p>`;
      if (step === 2)
        return html`<p class="field-label">Offence</p>
          <div class="grid gap-2" role="group" aria-label="Offence">${offenceChoices(h).map(
            (code) => html`<button type="button" class="chip-button justify-start font-plate" aria-pressed=${v.offenceCode === code} data-testid=${`wiz-code-${code}`} @click=${() => set({ offenceCode: code })}>${chip(code)}${code === h.offence.suggestedCode ? ' · suggested' : ''}</button>`,
          )}</div>
          ${v.offenceCode !== h.offence.suggestedCode ? html`<div class="mt-2">${banner('alert', `Changed from the suggested ${h.offence.suggestedCode}`, 'The change is recorded on the infringement.')}</div>` : nothing}
          ${pay ? html`<p class="mt-2 text-xs text-neutral-700">Payment check: ${pay.status === 'paid' ? 'paid session' : 'no payment found'} (${pay.source}${pay.sourceRef ? ` ${pay.sourceRef}` : ''})${pay.paidTo ? html`, paid to <span class="font-plate">${stamp(pay.paidTo)}</span>` : nothing}.</p>` : nothing}
          <dl class="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            ${row('Time from (locked)', html`<span class="font-plate" data-testid="wiz-time-from">${stamp(timeFrom())}</span>`)}
            ${row('Offence time (locked)', html`<span class="font-plate" data-testid="wiz-offence-at">${stamp(offenceAt())}</span>`)}
            ${row(v.offenceCode === '701' ? 'Time to and issue time' : 'Issue time', 'captured when the notice is finalised')}
          </dl>
          <p class="mt-1 text-sm text-neutral-700">Time from is when the vehicle was first seen. ${v.offenceCode === '621' ? 'Offence time is when the time allowed to stop ended.' : v.offenceCode === '701' ? 'Offence time is when the time allowance expired.' : 'Offence time is when payment expired or non-payment was observed.'}</p>`;
      if (step === 3)
        return html`<p class="field-label">How will the notice be served?</p>
          <div class="grid gap-2" role="group" aria-label="Service">${(['hand', 'affix', 'post'] as const).map(
            (m) => html`<button type="button" class="chip-button flex-col items-start text-left" aria-pressed=${v.service?.method === m} data-testid=${`wiz-service-${m}`} @click=${() => set({ service: { method: m, driverDescription: v.service?.driverDescription } })}>
              <span class="font-semibold">${SERVICE_LABEL[m]}</span><span class="text-xs font-normal text-neutral-700">${SERVICE_HELP[m]}</span></button>`,
          )}</div>
          ${v.service?.method === 'hand'
            ? html`<label class="mt-3 block"><span class="field-label">Driver description (optional)</span><textarea class="field" rows="3" data-testid="wiz-driver" placeholder="e.g. male, about 40, grey hoodie" .value=${v.service.driverDescription ?? ''} @input=${(e: Event) => set({ service: { method: 'hand', driverDescription: (e.target as HTMLTextAreaElement).value } })}></textarea></label>`
            : nothing}
          <p class="mt-2 text-xs text-neutral-600">The method, time and place of service are recorded on the infringement and in the evidence package.</p>`;
      const p = problems();
      return html`<dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm" data-testid="wiz-review">
          ${row('Infringement number', html`<span class="font-plate font-bold" data-testid="wiz-number">${formatInfringementNumber(args.number)}</span>`)}
          ${args.reissueOf ? row('Reissue of', html`<span class="font-plate">${formatInfringementNumber(args.reissueOf)}</span>`) : nothing}
          ${row('Location', `${loc.street}, ${loc.fromStreet} – ${loc.toStreet} (${loc.side})`)}
          ${row('Vehicle', `${veh.registration} · ${v.vehicle.registrationState} · ${v.vehicle.make} ${v.vehicle.type} · ${v.vehicle.colour}`)}
          ${row('Offence', html`<span class="font-plate">${chip(v.offenceCode)}</span>`)}
          ${row('Time from', html`<span class="font-plate">${stamp(timeFrom())}</span> (locked)`)}
          ${row('Offence time', html`<span class="font-plate">${stamp(offenceAt())}</span> (locked)`)}
          ${v.offenceCode === '701' ? row('Time to', 'the issue time') : nothing}
          ${row('Issue time', 'captured when the notice is finalised')}
          ${row('Evidence', `${count()} image(s)${photos().length ? ` (${photos().length} added here)` : ''}${overrideOn && v.evidenceOverride ? ` · override: ${v.evidenceOverride}` : ''}`)}
          ${row('Notes', v.notes || '—')}
          ${row('Service', v.service ? `${SERVICE_LABEL[v.service.method]}${v.service.method === 'hand' && v.service.driverDescription?.trim() ? ` · driver: ${v.service.driverDescription.trim()}` : ''}` : '—')}
        </dl>
        ${p.length ? html`<div class="mt-3">${banner('alert', 'Cannot issue yet', html`<ul class="list-disc pl-4">${p.map((x) => html`<li>${x}</li>`)}</ul>`, 'wiz-problems')}</div>` : nothing}
        <label class="mt-3 flex min-h-11 items-center gap-2 font-semibold"><input type="checkbox" class="h-5 w-5" data-testid="wiz-confirm" .checked=${confirmed} @change=${(e: Event) => { confirmed = (e.target as HTMLInputElement).checked; draw(); }} /> I confirm these details are correct</label>`;
    };

    const draw = () => {
      const last = step === STEPS.length - 1;
      const locked = lockedMs();
      const canIssue = confirmed && problems().length === 0 && !photoBusy && !locked;
      clearTimeout(opening);
      if (locked && last) opening = setTimeout(draw, 1000);
      render(
        html`<div class="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="wiz-title" data-testid="infringement-wizard">
          <section class="flex max-h-[94vh] w-full max-w-lg flex-col rounded-t-xl border border-neutral-200 bg-surface shadow-xl sm:rounded-xl">
            <header class="border-b border-neutral-200 p-4">
              <p class="text-xs font-semibold tracking-[0.04em] text-neutral-600 uppercase">Issue infringement · step ${step + 1} of ${STEPS.length}</p>
              <h2 id="wiz-title" class="mt-1 text-lg font-bold text-neutral-900">${STEPS[step]}</h2>
              <p class="mt-1 font-plate text-sm text-neutral-700">I-N ${formatInfringementNumber(args.number)}</p>
            </header>
            <div class="min-h-0 flex-1 overflow-auto p-4 text-sm text-neutral-800">${args.councilWarning && (step === 0 || last)
              ? html`<div class="mb-3">${banner('alert', `This notice is from ${councilName(args.councilWarning.issuing)}`, `The council in use here is ${councilName(args.councilWarning.inUse)}.`, 'wiz-council')}</div>` : nothing}${body()}</div>
            <footer class="grid grid-cols-[auto_1fr_1fr] gap-2 border-t border-neutral-200 p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
              <button type="button" class="btn-ghost" data-testid="wiz-cancel" ?disabled=${photoBusy} @click=${() => { if (window.confirm(`Cancel this infringement? Number ${formatInfringementNumber(args.number)} is consumed and cannot be used again.`)) finish({ action: 'cancel' }); }}>Cancel</button>
              <button type="button" class="btn-secondary" data-testid="wiz-back" data-back ?disabled=${step === 0 || photoBusy} @click=${() => { step -= 1; draw(); }}>Back</button>
              ${last
                ? html`<button type="button" class="btn-primary" data-testid="wiz-issue" ?disabled=${!canIssue} @click=${() => finish({ action: 'issue', values: { ...v, evidenceOverride: overrideOn && count() < MIN_EVIDENCE_IMAGES ? v.evidenceOverride : undefined } })}>${locked ? html`Issue opens in <span class="font-plate">${formatCountdown(locked)}</span>` : 'Issue'}</button>`
                : html`<button type="button" class="btn-primary" data-testid="wiz-next" ?disabled=${photoBusy} @click=${() => { step += 1; draw(); }}>Next</button>`}
            </footer>
          </section>
        </div>`,
        host,
      );
    };
    draw();
  });
}
