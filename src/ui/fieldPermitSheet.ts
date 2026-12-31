/**
 * Add the permit displayed in the vehicle (owner direction 15/12/2026): photograph it, text
 * recognition on the device fills in the form, the officer checks every field against the permit.
 * Rendering only; the scan screen keeps the state and saves (src/ui/views/scan.ts).
 */
import { html, nothing, type TemplateResult } from 'lit-html';
import { FIELD_PERMIT_TYPES, fieldPermitTypes, type FieldPermitInput, type PermitRead } from '../lib/fieldPermit';
import { PERMIT_TYPE_LABEL } from '../lib/permit';
import type { PermitType } from '../lib/types';
import { banner, decisionSheet, icon, plateBadge, spinner, statusPill } from './components';

export type FieldPermitKey = 'permitNo' | 'types' | 'area' | 'street' | 'validFrom' | 'validTo';

export interface FieldPermitForm {
  input: FieldPermitInput;
  photo?: { file: File; url: string };
  /** Text recognition running on the photo. */
  reading: boolean;
  /** Progress line from the recogniser while it loads or reads. */
  status?: string;
  read?: PermitRead;
  /** Fields text recognition filled in, and which of those the officer then changed. */
  filled: FieldPermitKey[];
  changed: FieldPermitKey[];
  error: string;
  saving: boolean;
}

/** What the permit as entered means here, worked out by the scan screen before saving. */
export type FieldPermitPreview = { kind: 'applies' } | { kind: 'not_here'; why: string } | { kind: 'incomplete'; why: string };

export function emptyFieldPermitForm(plate: string, zone: { councilCode: string; rpa: string }): FieldPermitForm {
  return {
    input: { plate, permitNo: '', types: [], council: zone.councilCode, area: zone.rpa, street: '', validFrom: '', validTo: '' },
    reading: false,
    filled: [],
    changed: [],
    error: '',
    saving: false,
  };
}

/** Apply a read to the form: only fields the officer has not typed in are filled. */
export function applyPermitRead(f: FieldPermitForm, read: PermitRead): FieldPermitForm {
  const input = { ...f.input };
  const filled = new Set(f.filled);
  const typed = (k: FieldPermitKey) => f.changed.includes(k) || (!f.filled.includes(k) && !!(k === 'types' ? input.types.length : input[k]));
  const take = (k: Exclude<FieldPermitKey, 'types'>, v: string | undefined) => {
    if (!v || typed(k)) return;
    input[k] = v;
    filled.add(k);
  };
  take('permitNo', read.permitNo);
  take('area', read.area);
  take('validFrom', read.validFrom);
  take('validTo', read.validTo);
  if (read.types?.length && !typed('types')) {
    input.types = [...read.types];
    filled.add('types');
  }
  return { ...f, input, read, filled: [...filled] };
}

/** An officer's edit: recorded as a change when it alters a field text recognition filled in. */
export function editFieldPermit(f: FieldPermitForm, patch: Partial<FieldPermitInput>): FieldPermitForm {
  const changed = new Set(f.changed);
  for (const k of Object.keys(patch) as (keyof FieldPermitInput)[]) {
    if (k === 'plate' || k === 'council') continue;
    if (f.filled.includes(k) && JSON.stringify(patch[k]) !== JSON.stringify(f.input[k])) changed.add(k);
  }
  return { ...f, input: { ...f.input, ...patch }, changed: [...changed], error: '' };
}

const PLATE_TEXT: Record<PermitRead['plate'], { tone: 'ok' | 'warn' | 'alert' | 'none'; text: (plate: string, others: string[]) => string }> = {
  match: { tone: 'ok', text: (p) => `${p} is printed on the permit.` },
  similar: { tone: 'warn', text: (p) => `A plate like ${p} was read on the permit: check it is ${p}.` },
  other: { tone: 'alert', text: (p, o) => `The permit shows ${o.join(', ')}, not ${p}. A permit for another vehicle does not count.` },
  not_found: { tone: 'none', text: (p) => `${p} was not read on the permit: check the plate on it.` },
};

export function fieldPermitSheet(args: {
  form: FieldPermitForm;
  preview: FieldPermitPreview;
  onPhoto: (file: File) => void;
  onEdit: (patch: Partial<FieldPermitInput>) => void;
  onSave: () => void;
  onCancel: () => void;
  /** Field report 22/12/2026: "Physical RPA displayed", or a permit added from the record after the scan. */
  heading?: { pill: string; title: string };
}): TemplateResult {
  const { form: f, preview } = args;
  const i = f.input;
  const derived = fieldPermitTypes(i.permitNo, []);
  const types = derived.length ? derived : i.types;
  const auto = (k: FieldPermitKey) => (f.filled.includes(k) && !f.changed.includes(k)
    ? html` <span class="ml-1 rounded-full border border-pending-border bg-pending-bg px-2 py-0.5 text-[11px] font-semibold text-pending-strong" data-testid=${`fp-auto-${k}`}>Read from photo</span>`
    : nothing);
  const plateCheck = f.read ? PLATE_TEXT[f.read.plate] : null;
  const showStreet = types.includes('RSP') || types.includes('RP');
  const toggleType = (t: PermitType) => args.onEdit({ types: i.types.includes(t) ? i.types.filter((x) => x !== t) : [...i.types, t] });
  const busy = f.reading || f.saving;
  return decisionSheet({
    testid: 'field-permit-sheet',
    pill: statusPill('verify', args.heading?.pill ?? 'Add displayed permit'),
    title: args.heading?.title ?? 'Photograph the permit',
    onClose: busy ? undefined : args.onCancel,
    // A permit already read or typed is not dropped by the Back button; X and Cancel still close it.
    holdBack: !!(f.read || f.changed.length || i.permitNo || i.validFrom || i.validTo),
    body: html`<p>The photo is read on this device to fill in the form. Check every field against the permit before saving.</p>
      <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-3 text-sm"><dt class="text-neutral-600">Vehicle</dt><dd>${plateBadge(i.plate, 'sm')}</dd>
        <dt class="text-neutral-600">Council</dt><dd class="font-plate">${i.council || '—'}</dd></dl>
      <label class="mt-3 block">
        <span class=${f.photo ? 'btn-secondary w-full' : 'btn-primary w-full'} role="button" data-testid="fp-photo-button">${icon('camera')} ${f.photo ? 'Retake photo' : 'Photograph permit'}</span>
        <input type="file" accept="image/*" capture="environment" class="sr-only" data-testid="fp-photo" ?disabled=${busy}
          @change=${(e: Event) => {
            const input = e.target as HTMLInputElement;
            const file = input.files?.[0];
            input.value = '';
            if (file) args.onPhoto(file);
          }} />
      </label>
      ${f.photo ? html`<img src=${f.photo.url} alt="Permit photo" class="mt-2 max-h-48 w-full rounded-md border border-neutral-300 bg-black object-contain" data-testid="fp-preview" />` : nothing}
      ${f.reading ? html`<p class="mt-2 flex items-center gap-2 text-neutral-700" data-testid="fp-reading">${spinner()} ${f.status || 'Reading the permit…'}</p>` : nothing}
      ${plateCheck && !f.reading
        ? html`<p class="mt-2 rounded-md border p-2 text-sm font-semibold ${plateCheck.tone === 'ok' ? 'border-active-border bg-active-bg text-active-strong' : plateCheck.tone === 'alert' ? 'border-alert-border bg-alert-bg text-alert-strong' : plateCheck.tone === 'warn' ? 'border-pending-border bg-pending-bg text-pending-strong' : 'border-neutral-300 text-neutral-700'}"
            data-testid="fp-plate-check" data-result=${f.read!.plate}>${plateCheck.text(i.plate, f.read!.otherPlates)}</p>`
        : nothing}
      <div class="mt-3 grid gap-3">
        <label class="block"><span class="field-label">Permit number${auto('permitNo')}</span>
          <input class="field font-plate uppercase" data-testid="fp-number" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="40" ?disabled=${busy}
            .value=${i.permitNo} @input=${(e: Event) => args.onEdit({ permitNo: (e.target as HTMLInputElement).value.toUpperCase() })} /></label>
        <div><span class="field-label">Permit type${auto('types')}</span>
          ${derived.length
            ? html`<p class="text-sm" data-testid="fp-types-derived">${derived.map((t) => `${t} · ${PERMIT_TYPE_LABEL[t]}`).join(' + ')} <span class="text-neutral-600">(from the number)</span></p>`
            : html`<div class="flex flex-wrap gap-2" role="group" aria-label="Permit type">${FIELD_PERMIT_TYPES.map((t) => html`<button type="button" class="chip-button" aria-pressed=${i.types.includes(t)} data-testid=${`fp-type-${t}`} ?disabled=${busy} @click=${() => toggleType(t)}>${t} · ${PERMIT_TYPE_LABEL[t]}</button>`)}</div>`}
        </div>
        <label class="block"><span class="field-label">Parking area${auto('area')}</span>
          <input class="field font-plate uppercase" data-testid="fp-area" autocomplete="off" maxlength="8" ?disabled=${busy} .value=${i.area}
            @input=${(e: Event) => args.onEdit({ area: (e.target as HTMLInputElement).value.toUpperCase() })} /></label>
        ${showStreet
          ? html`<label class="block"><span class="field-label">Street on the permit</span>
              <input class="field" data-testid="fp-street" autocomplete="off" maxlength="80" ?disabled=${busy} .value=${i.street}
                @input=${(e: Event) => args.onEdit({ street: (e.target as HTMLInputElement).value })} /></label>`
          : nothing}
        <div class="grid grid-cols-2 gap-3">
          <label class="block"><span class="field-label">Valid from${auto('validFrom')}</span>
            <input type="date" class="field font-plate" data-testid="fp-from" ?disabled=${busy} .value=${i.validFrom} @input=${(e: Event) => args.onEdit({ validFrom: (e.target as HTMLInputElement).value })} /></label>
          <label class="block"><span class="field-label">Valid to${auto('validTo')}</span>
            <input type="date" class="field font-plate" data-testid="fp-to" required ?disabled=${busy} .value=${i.validTo} @input=${(e: Event) => args.onEdit({ validTo: (e.target as HTMLInputElement).value })} /></label>
        </div>
      </div>
      ${preview.kind === 'applies'
        ? html`<p class="mt-3 rounded-md border border-active-border bg-active-bg p-2 text-sm font-semibold text-active-strong" data-testid="fp-preview-result" data-result="applies">${icon('check', 'inline h-4 w-4')} Valid here: the vehicle is recorded as exempt.</p>`
        : preview.kind === 'not_here'
          ? html`<p class="mt-3 rounded-md border border-alert-border bg-alert-bg p-2 text-sm font-semibold text-alert-strong" data-testid="fp-preview-result" data-result="not_here">${preview.why}</p>`
          : nothing}
      ${f.error ? html`<div class="mt-3">${banner('alert', f.error, undefined, 'fp-error')}</div>` : nothing}
      <p class="mt-3 text-xs text-neutral-600">The permit is kept and sent to CommandMAPS, where a supervisor can remove it.</p>`,
    actions: html`<button type="button" class="btn-primary" data-testid="fp-save" ?disabled=${busy || preview.kind === 'incomplete'} @click=${args.onSave}>
        ${f.saving ? spinner() : icon('check')} ${preview.kind === 'not_here' ? 'Save permit · still unconfirmed here' : 'Save permit'}</button>
      ${preview.kind === 'incomplete' ? html`<p class="text-center text-sm text-neutral-700" data-testid="fp-incomplete">${preview.why}</p>` : nothing}
      <button type="button" class="btn-ghost" ?disabled=${busy} @click=${args.onCancel}>Cancel</button>`,
  });
}
