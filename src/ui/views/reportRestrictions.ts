/**
 * Report missing restrictions (WS3 3.2, owner decision OQ26-14). For a segment imported without its
 * parking restrictions: a photo of the sign (mandatory) and the side of the street, confirmed or
 * corrected, are queued for the backend / CommandMAPS. Then the officer may create their own list
 * for the shift from the same segment.
 */
import { html, nothing } from 'lit-html';
import { getList } from '../../lib/db';
import { geo } from '../../lib/geo';
import { officerNumber } from '../../lib/host';
import { buildReport, isPlaceholderList, saveRestrictionReport } from '../../lib/restrictionReport';
import { requestSync } from '../../lib/backend';
import type { StreetSide, TimedList } from '../../lib/types';
import type { App, View } from '../app';
import { banner, header, icon, page } from '../components';
import { ticketPhotoOf } from '../paymentCheckForm';
import { SIDES } from './listForm';

export function reportRestrictionsView(params: Record<string, string>, app: App): View {
  let list: TimedList | null = null;
  let side: StreetSide = 'both';
  let note = '';
  let photo: Awaited<ReturnType<typeof ticketPhotoOf>> | undefined;
  let error = '';
  let saving = false;

  const submit = async () => {
    if (!list || saving) return;
    const built = buildReport({
      list,
      side,
      note,
      photo: photo && { image: photo.image, sha256: photo.sha256, capturedAt: photo.capturedAt },
      location: await geo.fixForCapture(Date.now()),
      officerNumber: officerNumber(app.settings.officerNumber),
    });
    if ('error' in built) {
      error = built.error;
      app.update();
      return;
    }
    saving = true;
    app.update();
    try {
      await saveRestrictionReport(built);
      requestSync(100);
      app.toast('Missing restrictions reported', 'info');
      app.navigate(`/list/${list.id}`, true);
    } catch (e) {
      error = `Not saved: ${(e as Error).message}`;
      saving = false;
      app.update();
    }
  };

  return {
    async mount() {
      const l = await getList(params.id!);
      if (!isPlaceholderList(l)) {
        app.navigate(l ? `/list/${l.id}` : '/', true);
        return;
      }
      list = l;
      side = l.segment.side;
    },
    unmount() {
      if (photo) URL.revokeObjectURL(photo.url);
    },
    render() {
      if (!list) return html`${header({ title: 'Loading…', back: () => app.back() })}`;
      const l = list;
      return html`${header({ title: 'Report missing restrictions', subtitle: l.name, back: () => app.back() })}
        ${page(html`<form class="card" data-testid="report-restrictions" @submit=${(e: Event) => { e.preventDefault(); void submit(); }}>
          <p class="text-sm text-neutral-700">${l.displayId ? html`<span class="font-plate">${l.displayId}</span> · ` : nothing}${l.segment.street}, ${l.segment.fromStreet} – ${l.segment.toStreet}</p>
          <label class="mt-4 block"><span class="field-label">Parking sign photo (required)</span>
            <input type="file" accept="image/*" capture="environment" class="field" data-testid="report-photo"
              @change=${async (e: Event) => {
                const file = (e.target as HTMLInputElement).files?.[0];
                if (!file) return;
                try {
                  if (photo) URL.revokeObjectURL(photo.url);
                  photo = await ticketPhotoOf(file);
                  error = '';
                } catch (err) {
                  error = `Photo not read: ${(err as Error).message}`;
                }
                app.update();
              }} /></label>
          ${photo ? html`<img src=${photo.url} alt="Sign photo" class="mt-2 max-h-48 rounded-md border border-neutral-200" data-testid="report-photo-preview" />` : nothing}
          <label class="mt-4 block"><span class="field-label">Side of street — confirm or correct</span>
            <select class="field" data-testid="report-side" .value=${side} @change=${(e: Event) => { side = (e.target as HTMLSelectElement).value as StreetSide; app.update(); }}>
              ${SIDES.map((s) => html`<option value=${s.value} ?selected=${s.value === side}>${s.label}${s.value === l.segment.side ? ' (as listed)' : ''}</option>`)}
            </select></label>
          <label class="mt-4 block"><span class="field-label">Note (optional)</span>
            <textarea class="field" rows="2" maxlength="500" data-testid="report-note" .value=${note} @input=${(e: Event) => (note = (e.target as HTMLTextAreaElement).value)}></textarea></label>
          ${error ? html`<div class="mt-3">${banner('alert', error)}</div>` : nothing}
          <button type="submit" class="btn-primary mt-4 w-full" data-testid="report-submit" ?disabled=${saving || !photo}>${icon('check')} Send report</button>
        </form>`)}`;
    },
  };
}
