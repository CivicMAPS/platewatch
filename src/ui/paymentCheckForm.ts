/**
 * The officer's manual payment check (WF-S30 30g), shared by the result screen and the scan record
 * (WS3 2.6, 30h.1). Paid session found / No payment found, where it was checked, paid from / to, and
 * for an expired dashboard ticket the mandatory photo (OQ30-3).
 */
import { html, nothing, type TemplateResult } from 'lit-html';
import { sha256Hex } from '../lib/hash';
import { canvasToBlob } from '../lib/image';
import { manualPaidWindow } from '../lib/payment';
import { ticketPhotoRequired } from '../lib/paymentLookup';
import type { PaymentAreas, PaymentCheck, PaymentSource } from '../lib/types';
import { banner, icon } from './components';

export interface PayForm {
  status: 'paid' | 'not_found' | null;
  source: { kind: PaymentSource; ref?: string } | null;
  paidFrom: string;
  paidTo: string;
  endsTomorrow: boolean;
  error: string;
  /** OQ30-3: photo of an expired dashboard ticket. */
  ticketPhoto?: { image: Blob; sha256: string; capturedAt: number; url: string };
}

export const emptyPayForm = (): PayForm => ({ status: null, source: null, paidFrom: '', paidTo: '', endsTomorrow: false, error: '' });

const hm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** A ticket photo as a JPEG (the evidence package carries image/jpeg only), with its SHA-256. */
export async function ticketPhotoOf(file: File): Promise<NonNullable<PayForm['ticketPhoto']>> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const image = await canvasToBlob(c, 'image/jpeg', 0.88);
  return { image, sha256: await sha256Hex(image), capturedAt: Date.now(), url: URL.createObjectURL(image) };
}

/** The check the form stands for at `scanAt`, or what the officer still has to put right. */
export function buildManualCheck(f: PayForm, scanAt: number, officer: string): PaymentCheck | { error: string } {
  if (!f.status) return { error: 'Choose Paid session found or No payment found.' };
  if (!f.source) return { error: 'Choose where you checked.' };
  let paidFrom: number | undefined;
  let paidTo: number | undefined;
  if (f.status === 'paid') {
    // Typed times: paid to moves to tomorrow only when the officer ticks it (never inferred).
    const w = manualPaidWindow({ scanAt, paidFrom: f.paidFrom || hm(scanAt), paidTo: f.paidTo, endsTomorrow: f.endsTomorrow, fromIsDefault: !f.paidFrom || f.paidFrom === hm(scanAt) });
    if ('error' in w) return { error: w.error };
    ({ paidFrom, paidTo } = w);
  }
  const check: PaymentCheck = {
    status: f.status,
    method: 'manual',
    source: f.source.kind,
    ...(f.source.ref ? { sourceRef: f.source.ref } : {}),
    ...(paidFrom !== undefined ? { paidFrom } : {}),
    ...(paidTo !== undefined ? { paidTo } : {}),
    checkedAt: Date.now(),
    checkedBy: officer,
    ...(f.source.kind === 'ticket' && f.status === 'paid' && f.ticketPhoto ? { ticketPhoto: { image: f.ticketPhoto.image, sha256: f.ticketPhoto.sha256, capturedAt: f.ticketPhoto.capturedAt } } : {}),
  };
  // OQ30-3: an expired displayed ticket needs its photo in the evidence package.
  if (ticketPhotoRequired(check, scanAt) && !check.ticketPhoto) return { error: 'Photo of the expired ticket required.' };
  return check;
}

/** The form. `onChange` replaces the form state and re-renders; nothing is saved until `onSave`. */
export function paymentCheckForm(args: {
  form: PayForm;
  payment?: PaymentAreas;
  code?: string;
  busy: boolean;
  onChange: (f: PayForm) => void;
  onSave: () => void;
  onCancel: () => void;
}): TemplateResult {
  const { form: f, payment: pay } = args;
  const chips: { kind: PaymentSource; ref?: string; label: string }[] = [
    ...(pay?.easyPark ?? []).filter(Boolean).map((ref) => ({ kind: 'easypark' as const, ref, label: `EasyPark ${ref}` })),
    ...[...new Set((pay?.payStay ?? []).map((z) => z.zone).filter(Boolean))].map((ref) => ({ kind: 'paystay' as const, ref, label: `PayStay ${ref}` })),
    ...(pay?.meters ?? []).filter((m) => m.id).map((m) => ({ kind: 'meter' as const, ref: m.id, label: `Meter ${m.id}` })),
    { kind: 'meter', label: 'Meter' },
    { kind: 'ticket', label: 'Ticket' },
    { kind: 'other', label: 'Other' },
  ];
  const set = (patch: Partial<PayForm>) => args.onChange({ ...f, ...patch, error: '' });
  return html`<section class="rounded-md border-2 border-alert bg-surface p-4" data-testid="payment-check-form">
    <div class="flex flex-wrap items-center gap-2"><h2 class="font-semibold text-neutral-900">Manual payment check${args.code ? html` · <span class="inline-block max-w-full font-plate [overflow-wrap:anywhere]">${args.code}</span>` : nothing}</h2></div>
    <div class="mt-3 grid grid-cols-2 gap-2" role="group" aria-label="Payment found">
      <button type="button" class="chip-button justify-center" aria-pressed=${f.status === 'paid'} data-testid="pay-found" @click=${() => set({ status: 'paid' })}>Paid session found</button>
      <button type="button" class="chip-button justify-center" aria-pressed=${f.status === 'not_found'} data-testid="pay-not-found" @click=${() => set({ status: 'not_found' })}>No payment found</button>
    </div>
    <p class="mt-3 field-label">Checked in</p>
    <div class="flex flex-wrap gap-2">${chips.map((c) => html`<button type="button" class="chip-button" aria-pressed=${f.source?.kind === c.kind && f.source?.ref === c.ref} data-testid="pay-source" @click=${() => set({ source: { kind: c.kind, ref: c.ref } })}>${c.label}</button>`)}</div>
    ${f.status === 'paid'
      ? html`<div class="mt-3 grid grid-cols-2 gap-3">
          <label><span class="field-label">Paid from</span><input type="time" class="field font-plate" data-testid="pay-from" .value=${f.paidFrom} @input=${(e: Event) => (f.paidFrom = (e.target as HTMLInputElement).value)} /></label>
          <label><span class="field-label">Paid to</span><input type="time" class="field font-plate" data-testid="pay-to" required .value=${f.paidTo} @input=${(e: Event) => (f.paidTo = (e.target as HTMLInputElement).value)} /></label>
        </div>
        <label class="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" data-testid="pay-ends-tomorrow" .checked=${f.endsTomorrow} @change=${(e: Event) => (f.endsTomorrow = (e.target as HTMLInputElement).checked)} /> Ends tomorrow (session runs past midnight)</label>`
      : nothing}
    ${f.status === 'paid' && f.source?.kind === 'ticket'
      ? html`<label class="mt-3 block"><span class="field-label">Ticket photo — required if expired</span>
          <input type="file" accept="image/*" capture="environment" class="field" data-testid="pay-ticket-photo"
            @change=${async (e: Event) => {
              const file = (e.target as HTMLInputElement).files?.[0];
              if (!file) return;
              try {
                args.onChange({ ...f, ticketPhoto: await ticketPhotoOf(file), error: '' });
              } catch (err) {
                args.onChange({ ...f, error: `Photo not read: ${(err as Error).message}` });
              }
            }} /></label>
        ${f.ticketPhoto ? html`<img src=${f.ticketPhoto.url} alt="Ticket photo" class="mt-2 max-h-40 rounded-md border border-neutral-200" data-testid="pay-ticket-preview" />` : nothing}`
      : nothing}
    ${f.error ? html`<div class="mt-3">${banner('alert', f.error)}</div>` : nothing}
    <div class="mt-3 grid grid-cols-[auto_1fr] gap-2">
      <button type="button" class="btn-ghost" @click=${args.onCancel}>Cancel</button>
      <button type="button" class="btn-primary" data-testid="pay-save" ?disabled=${args.busy} @click=${args.onSave}>${icon('check')} Save manual check</button>
    </div>
  </section>`;
}
