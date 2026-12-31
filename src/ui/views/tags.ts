/**
 * Disability & PX2 permits (owner direction 09/12/2026), reached from Home and Settings: every
 * disability and PX2 permit on the device, and the officer adds permits the council's data does not
 * hold (interstate disability and PX2 permits). Other tagged vehicles (emergency, resident permit
 * displayed) are listed below.
 *
 * Every officer can view and add. Removing stays a development-build action: in EnforcementMAPS,
 * tags are removed from the CommandMAPS operational dashboard by supervisors and above with parking
 * services branch authority.
 */
import { html, nothing } from 'lit-html';
import { backendState, onBackendChange } from '../../lib/backend';
import { deleteFlag, getFlags, putPermitFlags, PROTECTED_TAG_KINDS } from '../../lib/db';
import { FLAG_LABEL } from '../../lib/dismissal';
import { canRemoveTagsOnDevice, policyContext } from '../../lib/listPolicy';
import { MANUAL_PERMIT_KINDS, manualPermitError, manualPermitFlag, PERMIT_STATES, permitDateInvalid, permitExpired, permitListEntries, type ManualPermitInput } from '../../lib/permitList';
import { normalisePlate, plateKey } from '../../lib/plate';
import { formatDateTime, formatIsoDate, localDateString } from '../../lib/time';
import type { PlateFlag } from '../../lib/types';
import type { App, View } from '../app';
import { banner, emptyState, header, icon, page, plateBadge, statusPill } from '../components';

const EMPTY_FORM = (): ManualPermitInput => ({ plate: '', kind: 'disability', state: '', number: '', expires: '' });

export function tagsView(_p: Record<string, string>, app: App): View {
  let tags: PlateFlag[] = [];
  let loaded = false;
  let query = '';
  let form: ManualPermitInput | null = null;
  let formError = '';
  let saving = false;
  let unsubscribe: (() => void) | undefined;
  const allowed = canRemoveTagsOnDevice(policyContext());

  const load = async () => {
    tags = (await getFlags()).sort((a, b) => b.createdAt - a.createdAt);
    loaded = true;
    app.update();
  };

  const remove = async (t: PlateFlag) => {
    const ok = await app.confirm({
      title: t.kind === 'disability' || t.kind === 'px2' ? 'Remove permit' : 'Remove tag',
      body: `${t.plate} will no longer raise the known-vehicle check and will be timed as usual.`,
      confirmLabel: t.kind === 'disability' || t.kind === 'px2' ? 'Remove permit' : 'Remove tag',
      danger: true,
    });
    if (!ok) return;
    if (await deleteFlag(t.key, 'removed_on_device', t)) app.toast(`${t.plate} removed.`, 'success');
    else app.toast('Tag changed · check again.', 'warn');
    await load();
  };

  const save = async () => {
    if (!form || saving) return;
    const now = Date.now();
    formError = manualPermitError(form, localDateString(now)) ?? '';
    if (formError) return app.update();
    const plate = normalisePlate(form.plate);
    const existing = tags.find((t) => t.key === plateKey(plate));
    const keepProtected = !canRemoveTagsOnDevice(policyContext());
    if (existing && keepProtected && PROTECTED_TAG_KINDS.includes(existing.kind)) {
      formError = `${plate} is tagged as ${FLAG_LABEL[existing.kind]}. That tag is changed in CommandMAPS, not on this device.`;
      return app.update();
    }
    if (existing) {
      const ok = await app.confirm({
        title: 'Plate already listed',
        body: `${plate} is already listed as ${FLAG_LABEL[existing.kind]}. Replace it with this ${form.kind === 'px2' ? 'PX2' : 'disability'} permit?`,
        confirmLabel: 'Replace',
      });
      if (!ok) return;
    }
    saving = true;
    app.update();
    try {
      // The write checks again (a tag can arrive from the backend while the form is open).
      const [kept] = await putPermitFlags([manualPermitFlag(form, now)], { keepProtected });
      if (kept) {
        formError = `${plate} is now tagged as an emergency or resident-permit vehicle. That tag is changed in CommandMAPS, not on this device.`;
        await load();
        return;
      }
      app.toast(`${plate} added${backendState().configured ? '' : ' · this device only'}.`, 'success', { to: '/tags' });
      form = null;
      formError = '';
      await load();
    } catch (e) {
      formError = (e as Error).message || 'The permit could not be saved.';
    } finally {
      saving = false;
      app.update();
    }
  };

  const field = (k: keyof ManualPermitInput) => (e: Event) => {
    if (!form) return;
    form = { ...form, [k]: (e.target as HTMLInputElement | HTMLSelectElement).value } as ManualPermitInput;
    formError = '';
  };

  const addForm = (f: ManualPermitInput) => html`<form class="card mb-4 grid gap-3" data-testid="permit-form" novalidate @submit=${(e: Event) => { e.preventDefault(); void save(); }}>
    <h2 class="section-title">Add permit</h2>
    <label class="block"><span class="field-label">Number plate</span>
      <input class="field font-plate uppercase" data-testid="permit-plate" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12"
        .value=${f.plate} @input=${field('plate')} /></label>
    <fieldset class="grid gap-2"><legend class="field-label">Permit type</legend>
      ${MANUAL_PERMIT_KINDS.map((k) => html`<label class="flex items-start gap-3 rounded-md border border-neutral-200 p-3">
        <input type="radio" name="permit-kind" class="mt-1 h-5 w-5 accent-primary" data-testid=${`permit-kind-${k.kind}`} .checked=${f.kind === k.kind}
          @change=${() => { if (form) form = { ...form, kind: k.kind }; app.update(); }} />
        <span><span class="block font-medium">${k.label}</span><span class="text-sm text-neutral-600">${k.hint}</span></span>
      </label>`)}
    </fieldset>
    <label class="block"><span class="field-label">Issuing state or territory</span>
      <select class="field" data-testid="permit-state" @change=${field('state')}>
        <option value="" ?selected=${!f.state}>Not recorded</option>
        ${PERMIT_STATES.map((s) => html`<option value=${s} ?selected=${f.state === s}>${s}</option>`)}
      </select></label>
    <label class="block"><span class="field-label">Permit number (optional)</span>
      <input class="field font-plate" data-testid="permit-number" autocomplete="off" spellcheck="false" maxlength="40" .value=${f.number ?? ''} @input=${field('number')} /></label>
    <label class="block"><span class="field-label">Expiry date (optional)</span>
      <input class="field" type="date" data-testid="permit-expires" min=${localDateString(Date.now())} .value=${f.expires ?? ''} @input=${field('expires')} @change=${field('expires')} /></label>
    ${formError ? banner('alert', 'Cannot add permit', formError, 'permit-error') : nothing}
    <p class="text-xs text-neutral-600">The first scan of this plate each day asks you to check the vehicle for the displayed permit. Confirmed: double time in timed spaces${f.kind === 'px2' ? ' (paid and not paid); no access to disability spaces' : ''}. Statutory restrictions are never exempt.</p>
    <div class="grid grid-cols-2 gap-2">
      <button type="button" class="btn-secondary" data-testid="permit-cancel" @click=${() => { form = null; formError = ''; app.update(); }}>Cancel</button>
      <button type="submit" class="btn-primary" data-testid="permit-save" ?disabled=${saving}>${icon('check')} Save permit</button>
    </div>
  </form>`;

  const row = (t: PlateFlag, now: number) => {
    const p = t.permit;
    const expired = permitExpired(t, now);
    const invalid = permitDateInvalid(t);
    const details = [p?.state, p?.number, p?.expires ? `expires ${formatIsoDate(p.expires)}` : '', invalid ? 'date not valid: not applied, add the permit again' : ''].filter(Boolean).join(' · ');
    return html`<li class="flex items-center gap-3 py-3" data-testid="tag-row">
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-2">${plateBadge(t.plate, 'sm')}${statusPill('reviewed', FLAG_LABEL[t.kind])}${expired ? statusPill('not_valid', 'Expired') : nothing}${invalid ? html`<span data-testid="permit-invalid-date">${statusPill('not_valid', 'Date not valid')}</span>` : nothing}</div>
        ${details ? html`<p class="mt-1 text-sm text-neutral-800" data-testid="permit-details">${details}</p>` : nothing}
        <p class="mt-1 text-xs text-neutral-600">${t.source === 'manual' ? 'Added' : 'Tagged'} ${formatDateTime(t.createdAt)}${t.confirmedDay ? ` · last confirmed ${formatIsoDate(t.confirmedDay)}` : ''}</p>
      </div>
      ${allowed ? html`<button type="button" class="btn-ghost min-h-11 px-2" aria-label="Remove ${t.plate}" data-testid="tag-remove" @click=${() => void remove(t)}>${icon('trash', 'h-4 w-4')}</button>` : nothing}
    </li>`;
  };

  return {
    async mount() {
      let lastRemote = backendState().remoteChanges;
      unsubscribe = onBackendChange(() => {
        const remote = backendState().remoteChanges;
        if (remote === lastRemote) return;
        lastRemote = remote;
        void load();
      });
      await load();
    },
    unmount() {
      unsubscribe?.();
    },
    render() {
      const now = Date.now();
      const q = normalisePlate(query);
      const match = (t: PlateFlag) => !q || t.key.includes(plateKey(q)) || (t.permit?.number ?? '').toUpperCase().includes(query.trim().toUpperCase());
      const permits = permitListEntries(tags).filter(match);
      const others = tags.filter((t) => t.kind !== 'disability' && t.kind !== 'px2').filter(match);
      return html`${header({ title: 'Disability & PX2 permits', subtitle: 'Permit list and tagged vehicles', back: () => app.back() })}
        ${page(html`
          <p class="mb-3 text-sm text-neutral-700">Council data holds only the disability and PX2 permits its state issued. Add interstate disability and PX2 permits here, by plate.</p>
          ${form
            ? addForm(form)
            : html`<button type="button" class="btn-primary mb-4 w-full" data-testid="permit-add" @click=${() => { form = EMPTY_FORM(); formError = ''; app.update(); }}>${icon('plus')} Add permit</button>`}
          ${!allowed ? html`<div class="mb-4">${banner('pending', 'Removals are made in CommandMAPS', 'Supervisors and above with parking services branch authority remove permits and tags from the operational dashboard.', 'tags-not-available')}</div>` : nothing}
          ${!loaded
            ? html`<p class="text-neutral-600">Loading…</p>`
            : html`
              ${tags.length > 5 || query.trim()
                ? html`<label class="relative mb-3 block"><span class="sr-only">Search plates</span>
                    <span class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-neutral-500">${icon('search')}</span>
                    <input type="search" class="field pl-10" data-testid="permit-search" placeholder="Plate or permit number" autocomplete="off" spellcheck="false"
                      .value=${query} @input=${(e: Event) => { query = (e.target as HTMLInputElement).value; app.update(); }} /></label>`
                : nothing}
              <h2 class="section-title mb-2">Permits <span class="font-plate text-neutral-600" data-testid="permit-count">${permits.length}</span></h2>
              ${permits.length === 0
                ? emptyState(q ? 'No permits match' : 'No permits listed', q ? 'Try another plate or permit number.' : 'Add a disability or PX2 permit above. A plate is also listed when an overstay is dismissed for a disability permit.')
                : html`<ul class="card divide-y divide-neutral-200 py-1" data-testid="permit-list">${permits.map((t) => row(t, now))}</ul>`}
              ${others.length
                ? html`<h2 class="section-title mt-6 mb-2">Other tagged vehicles</h2>
                    <ul class="card divide-y divide-neutral-200 py-1" data-testid="tag-list">${others.map((t) => row(t, now))}</ul>`
                : nothing}
              ${allowed ? html`<p class="mt-4 text-xs text-neutral-500" data-testid="tags-dev-note">Development build: removing here is for testing. Inside EnforcementMAPS, removals are made in CommandMAPS.</p>` : nothing}`}
        `)}`;
    },
  };
}
