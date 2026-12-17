/**
 * Serving the notice after the issue (owner 09/12/2026): print it on the Zebra printer and hand it to
 * the driver, or print it and affix it to the vehicle and photograph it in place. A notice that cannot
 * be served on the street (the driver left, the printer failed) is changed to post, with the reason.
 * "Later" leaves service to do; the record offers it again.
 */
import { html, nothing, render } from 'lit-html';
import { addEvidencePhoto, discardEvidencePhotos } from '../lib/evidencePhotos';
import { geo } from '../lib/geo';
import { formatInfringementNumber } from '../lib/infringement';
import { SERVICE_LABEL } from '../lib/issuance';
import { PRINT_STATE_TEXT, type PrintSummary } from '../lib/noticeJob';
import { canPrint, chosenPrinter, copies, printNotice, reconcilePrint } from '../lib/printer';
import { toLocalIso } from '../lib/time';
import type { EvidencePhoto, IssuedRecord, ServiceEvent, ServiceMethod } from '../lib/types';
import { banner } from './components';

const CHANGE_REASONS = ['The driver left before the notice was served', 'The printer is not working', 'Other'] as const;

export function openServiceSheet(args: { record: IssuedRecord; council: string; allowStreet: boolean; resume?: boolean }): Promise<ServiceEvent | null> {
  const r = args.record;
  const planned = r.service?.method ?? 'hand';
  let method: ServiceMethod = planned;
  let prints = 0;
  let printedAt: string | undefined;
  let printing = true;
  let previous = false;
  let printError = '';
  /** The last print's outcome is unknown (cut off, uncertain, never answered): checked before any reprint (P0.3). */
  let check: PrintSummary | undefined;
  let printerName = '';
  let affixPhoto: EvidencePhoto | undefined;
  let affixUrl = '';
  let photoError = '';
  /** An affix photo is being saved: Served and Later wait, or the event could name a photo this deletes (Codex review, PR 27). */
  let photoBusy = false;
  let closed = false;
  let driver = r.service?.driverDescription ?? '';
  let changing = false;
  let changeReason: string = CHANGE_REASONS[0];
  let changeOther = '';

  const host = document.createElement('div');
  document.body.appendChild(host);

  return new Promise<ServiceEvent | null>((resolve) => {
    const finish = (e: ServiceEvent | null) => {
      if (photoBusy || printing) return;
      closed = true;
      render(nothing, host);
      host.remove();
      if (affixUrl) URL.revokeObjectURL(affixUrl);
      if (!e && affixPhoto) void discardEvidencePhotos([affixPhoto.id]);
      resolve(e);
    };
    const settle = (history: Awaited<ReturnType<typeof copies>>) => {
      ({ prints, printedAt } = history);
      previous = !!history.previous;
      check = history.status.needsReconcile ? history.status : undefined;
    };
    void Promise.all([chosenPrinter(), copies(r)]).then(([p, history]) => {
      settle(history);
      printing = false;
      if (previous && !check && history.previous !== 'confirmed') printError = PRINT_STATE_TEXT[history.status.state] + ' Check paper and queue before retrying.';
      printerName = p?.name ?? '';
      draw();
    }).catch(() => {
      printing = false;
      previous = true;
      printError = 'Cannot retrieve print history. Check the physical copies before retrying.';
      draw();
    });

    const reconcile = async (printed: boolean) => {
      if (printing) return;
      printing = true;
      printError = '';
      draw();
      try {
        await reconcilePrint(r, printed);
        settle(await copies(r));
      } catch (e) {
        printError = (e as Error).message;
      }
      printing = false;
      draw();
    };
    const print = async () => {
      if (!args.allowStreet || printing || check || (previous && !window.confirm('Check the paper and printer queue. Send another copy of this same notice?'))) return;
      previous = true;
      printing = true;
      printError = '';
      draw();
      try {
        if (!await printNotice(r, args.council)) printError = 'Physical copy unconfirmed. Check the printer.';
      } catch (e) {
        printError = (e as Error).message;
      }
      try {
        settle(await copies(r));
      } catch { /* the log is read again when the sheet reopens */ }
      printing = false;
      draw();
    };
    const takeAffixPhoto = async (files: FileList | null) => {
      const f = files?.[0];
      if (!f) return;
      photoError = '';
      photoBusy = true;
      draw();
      try {
        const p = await addEvidencePhoto(f, 'notice_affixed', 'camera');
        if (closed) { void discardEvidencePhotos([p.id]); return; }
        if (affixPhoto) void discardEvidencePhotos([affixPhoto.id]);
        if (affixUrl) URL.revokeObjectURL(affixUrl);
        affixPhoto = p;
        affixUrl = URL.createObjectURL(f);
      } catch (e) {
        photoError = (e as Error).message;
      } finally {
        photoBusy = false;
      }
      if (!closed) draw();
    };
    const reasonText = () => (changeReason === 'Other' ? changeOther.trim() : changeReason);
    const problems = (): string[] => {
      if (method === 'post') return changing && !reasonText() ? ['Give the reason for changing to post.'] : [];
      const out: string[] = [];
      if (!args.allowStreet) return ['Street printing awaits council approval. Choose Later or change to post.'];
      if (check) out.push('Check the last print.');
      else if (!prints) out.push('Print the notice.');
      if (method === 'affix' && !affixPhoto) out.push('Photograph the notice on the windscreen.');
      return out;
    };
    const done = () => {
      const fix = geo.bestRecent();
      finish({
        number: r.number,
        method,
        ...(method !== planned ? { plannedMethod: planned, changeReason: reasonText() } : {}),
        servedAt: toLocalIso(Date.now()),
        ...(fix ? { location: { lat: fix.latitude, lng: fix.longitude, accuracyM: Math.round(fix.accuracy) } } : {}),
        prints,
        ...(printedAt ? { printedAt } : {}),
        ...(method === 'affix' && affixPhoto ? { affixPhoto } : {}),
        ...(method === 'hand' && driver.trim() ? { driverDescription: driver.trim() } : {}),
      });
    };

    const draw = () => {
      const p = problems();
      render(
        html`<div class="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="svc-title" data-testid="service-sheet">
          <section class="flex max-h-[94vh] w-full max-w-lg flex-col rounded-t-xl border border-neutral-200 bg-surface shadow-xl sm:rounded-xl">
            <header class="border-b border-neutral-200 p-4">
              <p class="text-xs font-semibold tracking-[0.04em] text-neutral-600 uppercase">${args.resume ? 'Serve the notice' : 'Issued · serve the notice'}</p>
              <h2 id="svc-title" class="mt-1 text-lg font-bold text-neutral-900" data-testid="service-method">${SERVICE_LABEL[method]}</h2>
              <p class="mt-1 font-plate text-sm text-neutral-700">I-N ${formatInfringementNumber(r.number)}</p>
            </header>
            <div class="min-h-0 flex-1 overflow-auto p-4 text-sm text-neutral-800">
              ${method === 'post'
                ? html`<p data-testid="service-post">No notice on the street: the office posts it to the registered owner. It appears in the console's posting queue.</p>`
                : !args.allowStreet ? nothing : html`<div class="grid gap-2">
                      <p class="text-neutral-700">Synthetic test only · Printer: <span class="font-semibold" data-testid="service-printer">${canPrint() ? printerName || 'not chosen (Settings → Printer)' : 'printing needs the Android app'}</span></p>
                      ${check
                        ? html`<div class="grid gap-2 rounded border border-alert-border p-3" role="alert" data-testid="service-print-check">
                            <p class="font-semibold">${PRINT_STATE_TEXT[check.state]}</p>
                            <p class="text-xs text-neutral-700">Check the paper and the printer. Did a complete, legible copy with this number print?</p>
                            <div class="grid grid-cols-2 gap-2">
                              <button type="button" class="btn-secondary" data-testid="service-print-found" ?disabled=${printing} @click=${() => void reconcile(true)}>Copy printed</button>
                              <button type="button" class="btn-secondary" data-testid="service-print-missing" ?disabled=${printing} @click=${() => void reconcile(false)}>No copy</button>
                            </div>
                          </div>`
                        : html`<button type="button" class="btn-primary" data-testid="service-print" ?disabled=${printing} @click=${() => void print()}>${printing ? 'Printing…' : prints ? 'Reprint notice' : 'Print notice'}</button>`}
                      ${prints ? html`<p class="text-xs text-neutral-700" data-testid="service-prints">Printed ${prints} time${prints === 1 ? '' : 's'}.</p>` : nothing}
                      ${printError ? banner('alert', 'Check print outcome', printError, 'service-print-error') : nothing}
                    </div>
                    ${method === 'affix'
                      ? html`<div class="mt-4 grid gap-2">
                          <p class="field-label">Notice on the windscreen (required)</p>
                          ${affixUrl ? html`<img src=${affixUrl} alt="Notice on the windscreen" class="aspect-[4/3] w-full rounded object-cover" />` : nothing}
                          <label class="btn-secondary cursor-pointer text-center ${photoBusy ? 'pointer-events-none opacity-60' : ''}">${affixPhoto ? 'Retake photo' : 'Take photo'}
                            <input type="file" accept="image/*" capture="environment" class="sr-only" data-testid="service-affix-photo" @change=${(e: Event) => { const i = e.target as HTMLInputElement; void takeAffixPhoto(i.files).then(() => { i.value = ''; }); }} /></label>
                          ${photoBusy ? html`<p class="text-xs text-neutral-600" role="status" data-testid="service-photo-saving">Saving photo…</p>` : nothing}
                          ${photoError ? html`<p class="text-xs font-semibold text-alert-strong" role="alert">${photoError}</p>` : nothing}
                        </div>`
                      : html`<label class="mt-4 block"><span class="field-label">Driver description (optional)</span><textarea class="field" rows="3" data-testid="service-driver" .value=${driver} @input=${(e: Event) => { driver = (e.target as HTMLTextAreaElement).value; }}></textarea></label>`}`}
              ${planned !== 'post'
                ? html`<div class="mt-4 border-t border-neutral-200 pt-3">
                    ${method === 'post'
                      ? html`<label class="block"><span class="field-label">Why post instead of ${SERVICE_LABEL[planned].toLowerCase()}?</span>
                            <select class="field" data-testid="service-change-reason" .value=${changeReason} @change=${(e: Event) => { changeReason = (e.target as HTMLSelectElement).value; draw(); }}>${CHANGE_REASONS.map((x) => html`<option .value=${x} ?selected=${x === changeReason}>${x}</option>`)}</select></label>
                          ${changeReason === 'Other' ? html`<textarea class="field mt-2" rows="2" data-testid="service-change-other" .value=${changeOther} @input=${(e: Event) => { changeOther = (e.target as HTMLTextAreaElement).value; draw(); }}></textarea>` : nothing}
                          <button type="button" class="btn-ghost mt-2" data-testid="service-change-back" @click=${() => { method = planned; changing = false; draw(); }}>Back to ${SERVICE_LABEL[planned].toLowerCase()}</button>`
                      : html`<button type="button" class="btn-ghost" data-testid="service-change-post" ?disabled=${photoBusy || printing} @click=${() => { method = 'post'; changing = true; draw(); }}>Cannot serve it here: post it instead</button>`}
                  </div>`
                : nothing}
              ${p.length ? html`<ul class="mt-3 list-disc pl-4 text-xs text-neutral-700" data-testid="service-todo">${p.map((x) => html`<li>${x}</li>`)}</ul>` : nothing}
            </div>
            <footer class="grid grid-cols-2 gap-2 border-t border-neutral-200 p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
              <button type="button" class="btn-secondary" data-testid="service-later" ?disabled=${photoBusy || printing} @click=${() => finish(null)}>Later</button>
              <button type="button" class="btn-primary" data-testid="service-done" ?disabled=${p.length > 0 || photoBusy || printing} @click=${done}>${method === 'post' ? 'Queue for posting' : 'Served'}</button>
            </footer>
          </section>
        </div>`,
        host,
      );
    };
    draw();
  });
}
