import { allowanceEnd } from '../../lib/offence';
import { partText } from '../../lib/displayText';
import { paymentLines, restrictionPaymentLabel } from '../../lib/payment';
import { zoneLabel } from '../../lib/listIndex';
import { markListUsed } from '../../lib/recentLists';
import { formatBays } from '../../lib/segmentText';
import { html, nothing, type TemplateResult } from 'lit-html';
import { createRef, ref } from 'lit-html/directives/ref.js';
import { PERMIT_TYPE_LABEL, permitTypesOf, permitValidity } from '../../lib/permit';
import { onSafetyChange, safetyInterruptsModal } from '../../lib/safety';
import {
  deleteList,
  expireObservations,
  getAllowLists,
  getList,
  getObservations,
  getScan,
  getScansForList,
} from '../../lib/db';
import { redSignOf, describeRestriction, nextRestrictionStart, restrictionInForce, summariseDays } from '../../lib/restriction';
import { formatClock, formatDateTime, formatDuration, formatIsoDate, formatUntil, localDateString } from '../../lib/time';
import {
  RISK_LEVEL_LABELS,
  RISK_TAG_LABELS,
  type AllowEntry,
  type AllowList,
  type Observation,
  type PlateList,
  type ScanRecord,
  type TimedList,
} from '../../lib/types';
import type { App, View } from '../app';
import { listPermissions, policyContext } from '../../lib/listPolicy';
import { DISMISS_LABEL, FLAG_LABEL } from '../../lib/dismissal';
import { describeVehicle } from '../../lib/vehicle';
import { banner, header, icon, inlineItems, LIST_TYPE_META, page, plateBadge, riskPill, statusPill, typeChip, UrlBag, type StatusKind } from '../components';
import { segmentLabel } from '../kerbCard';
import { sectionLength } from '../../lib/kerbSection';
import { segmentPoints } from '../../lib/segmentPosition';
import { isPlaceholderList, reportsForList, type RestrictionReport } from '../../lib/restrictionReport';
import { getOutbox } from '../../lib/db';
import { listsLocal } from '../../lib/backend';
import { sightingExpired, timingDisplay } from '../../lib/timingLife';
import { useListToday } from './temporaryLists';

/** Scan outcome → CivicMAPS status (assessment §3): colour + icon + text, no red. */
const OUTCOME_STATUS: Record<ScanRecord['outcome'], { kind: StatusKind; text: string }> = {
  permit_unconfirmed: { kind: 'verify', text: 'Permit unconfirmed' },
  reviewed: { kind: 'reviewed', text: 'Reviewed' },
  recorded: { kind: 'timing', text: 'First sighting' },
  within_allowance: { kind: 'within_allowance', text: 'Within allowance' },
  overstay: { kind: 'overstay', text: 'Overstay' },
  hot_sighting: { kind: 'hot_sighting', text: 'Hot-list sighting' },
  permit_valid: { kind: 'permit_valid', text: 'Permit valid' },
  flag_confirmed: { kind: 'permit_valid', text: 'Vehicle confirmed' },
};

/** Outcome pill; a dismissed overstay alert adds a grey "Dismissed · reason" pill (history keeps both). */
export function outcomeChip(o: ScanRecord['outcome'], scan?: Pick<ScanRecord, 'alertDismissal' | 'flagCheck' | 'exemption' | 'meta'>, expired = false): TemplateResult {
  const ex = scan?.exemption;
  const sign = redSignOf(scan?.meta?.restriction?.redSign);
  const main =
    // Field test 2026-12-07 1.3: the sighting's timing is past its allowance (or period): EXPIRED.
    expired ? html`<span data-testid="expired-chip">${statusPill('overdue', 'Expired')}</span>`
    : ex?.by === 'dismissed_earlier'
      ? statusPill('permit_valid', `Exempt · ${DISMISS_LABEL[ex.reason]}`)
      // Owner 27/12/2026: a scan under a red sign says which sign.
      : sign && o === 'reviewed' ? statusPill('overstay', sign.label)
      : sign && o === 'overstay' ? statusPill('overstay', `${sign.label} · time ended`)
      : statusPill(OUTCOME_STATUS[o].kind, OUTCOME_STATUS[o].text);
  const dismissal = scan?.alertDismissal;
  return dismissal
    ? html`${main}<span data-testid="dismissal-chip">${statusPill('dismissed', `${dismissal.reason === 'warning' ? 'Warning' : 'Dismissed'} · ${dismissal.offenceCode ? `${dismissal.offenceCode} · ` : ''}${DISMISS_LABEL[dismissal.reason]}`)}</span>`
    : scan?.flagCheck
      ? html`${main}${statusPill(scan.flagCheck.result === 'confirmed' ? 'reviewed' : 'not_on_list', scan.flagCheck.result === 'confirmed' ? FLAG_LABEL[scan.flagCheck.kind] : 'Tag removed')}`
      : main;
}

/** Neutral provenance tag for a system list (WF-S26 26b.1): not a status, so grey with an icon. */
const systemTag = (): TemplateResult =>
  html`<span class="chip border-neutral-300 bg-surface-sunken text-xs font-semibold tracking-[0.04em] text-neutral-700 uppercase" data-testid="system-tag">${icon('lock', 'h-3.5 w-3.5', 2.5)}System</span>`;

/** Decision 3c: an officer's own list once lists are published from the console only. */
const handsetOnlyTag = (): TemplateResult =>
  html`<span class="chip border-neutral-300 bg-surface-sunken text-xs font-semibold text-neutral-700" data-testid="handset-only-tag">${icon('phone', 'h-3.5 w-3.5', 2.5)}This handset only</span>`;

/** "Imported from file · date" for system lists; "Created for date" for officer lists. */
function provenance(l: PlateList): TemplateResult | typeof nothing {
  const src = l.source;
  if (!src) return nothing;
  const text =
    src.origin === 'system'
      ? [src.importedFrom ? `Imported from ${src.importedFrom}` : 'Imported', src.importedAt ? formatIsoDate(localDateString(src.importedAt)) : ''].filter(Boolean).join(' · ')
      : src.serviceDay
        ? `Officer list · created ${formatIsoDate(src.serviceDay)}`
        : '';
  return text ? html`<p class="mt-1 truncate text-xs text-neutral-600" data-testid="list-provenance">${text}</p>` : nothing;
}

export function listDetailView(params: Record<string, string>, app: App): View {
  const policy = policyContext();
  const id = params.id ?? '';
  let list: PlateList | null = null;
  let local = false;
  /** WS3 3.2: missing-restrictions reports for a placeholder segment, and which are still to send. */
  let reports: { r: RestrictionReport; waiting: boolean }[] = [];
  let allowLists: AllowList[] = [];
  let observations: Observation[] = [];
  /** Every timing of the list (any status), for the EXPIRED state of recent records. */
  let listTimings: Observation[] = [];
  let firstScans = new Map<string, ScanRecord>();
  let recent: ScanRecord[] = [];
  let tick: number | undefined;
  let selectedPermit: AllowEntry | null = null;
  let unsubscribeSafety: (() => void) | undefined;
  const permitDialog = createRef<HTMLDialogElement>();
  const urls = new UrlBag();

  const load = async () => {
    const found = await getList(id);
    if (!found) {
      app.toast('List not found.', 'error');
      app.navigate('/lists', true);
      return;
    }
    list = found;
    markListUsed(found.id);
    local = await listsLocal().catch(() => false);
    if (isPlaceholderList(found)) {
      const waiting = new Set((await getOutbox()).filter((o) => o.kind === 'restrictionReport').map((o) => o.id));
      reports = (await reportsForList(found.id)).map((r) => ({ r, waiting: waiting.has(r.id) }));
    }
    if (found.type === 'timed') {
      allowLists = (await getAllowLists()).filter((a) => found.allowListIds.includes(a.id));
      const now = Date.now();
      const all = await getObservations(id);
      const stale = all.filter((o) => o.status === 'active' && o.windowEndsAt <= now).map((o) => o.id);
      await expireObservations(stale, now);
      listTimings = all;
      observations = all
        .filter((o) => o.status === 'active' && !stale.includes(o.id))
        .sort((a, b) => a.startedAt - b.startedAt);
      firstScans = new Map();
      for (const o of observations) {
        const s = await getScan(o.firstScanId);
        if (s) firstScans.set(o.id, s);
      }
    }
    recent = await getScansForList(id, 50);
    app.update();
  };

  const remove = async () => {
    if (!list) return;
    const ok = await app.confirm({
      title: `Delete “${list.name}”?`,
      body:
        list.type === 'allow'
          ? 'The list will be removed and unlinked from any timed lists. This cannot be undone.'
          : 'The list and all scan records and evidence images captured against it will be permanently deleted.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok || !listPermissions(list, policy).delete) return;
    try { await deleteList(list.id); }
    catch (e) { return app.toast((e as Error).message, 'error'); }
    app.toast('List deleted.', 'success');
    app.navigate('/lists', true);
  };

  const observationRow = (o: Observation, now: number): TemplateResult => {
    const elapsed = now - o.startedAt;
    const over = now >= allowanceEnd(o);
    const expired = timingDisplay(o, now) === 'expired';
    const first = firstScans.get(o.id);
    return html`<li>
      <button type="button" class="flex w-full items-center gap-3 py-3 text-left" @click=${() => app.navigate(`/record/${o.lastScanId}`)}>
        ${first
          ? html`<img src=${urls.get(first.thumb)} alt="" class="h-14 w-20 flex-none rounded-md object-cover" loading="lazy" />`
          : html`<div class="h-14 w-20 flex-none rounded-md bg-surface-sunken"></div>`}
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">${plateBadge(o.plate, 'sm')}<span class="font-plate text-xs text-neutral-600">${o.restrictionCode}</span></div>
          <p class="mt-1 text-xs text-neutral-600">First seen ${formatClock(o.startedAt)} · ${o.scanCount} scan${o.scanCount === 1 ? '' : 's'}</p>
        </div>
        <div class="flex flex-col items-end gap-1 text-right">
          <p class="font-plate text-base font-bold ${over ? 'text-alert-strong' : 'text-neutral-900'}">${formatDuration(elapsed)}</p>
          ${expired ? html`<span data-testid="expired-chip">${statusPill('overdue', over ? 'Expired · overdue' : 'Expired')}</span>` : html`<p class="text-xs text-neutral-600">ends <span class="font-plate">${formatClock(o.allowanceEndsAt).slice(0, 5)}</span></p>`}
        </div>
      </button>
    </li>`;
  };

  const timedSection = (l: TimedList, now: number): TemplateResult => {
    const inst = restrictionInForce(l, now);
    const next = inst ? null : nextRestrictionStart(l, now);
    return html`<section class="card mt-4">
        <h2 class="section-title">Segment</h2>
        <p class="font-semibold">${segmentLabel(l)}</p>
        ${paymentLines(l.payment).length ? html`<div class="mt-1 flex flex-wrap gap-1.5">${paymentLines(l.payment).map((line) => html`<span class="chip max-w-full border-neutral-300 bg-surface-sunken font-plate text-xs text-neutral-800">${line}</span>`)}</div>` : nothing}
        ${partText(l.segment) ? html`<p class="text-sm text-neutral-800">Part of side: ${partText(l.segment)}</p>` : nothing}
        ${inlineItems([l.patrolZone || l.patrolZoneName ? zoneLabel(l.patrolZone?.trim() || l.patrolZoneName!.trim(), l.patrolZoneName?.trim()) : '', l.rpa ? `RPA ${l.rpa}` : '', l.segment.suburb, l.segment.side !== 'both' ? `${l.segment.side} side` : 'both sides', l.displayId ? `Segment ${l.displayId}` : l.roadSegmentId ? `Segment ID ${l.roadSegmentId}` : ''].filter(Boolean), 'text-sm text-neutral-600')}
        ${l.bays?.length ? html`<p class="text-sm text-neutral-600">Bays <span class="font-plate">${formatBays(l.bays)}</span>${l.bayPoints?.length ? ` · ${l.bayPoints.length} with a position` : ''}</p>` : nothing}
        ${l.roadReference?.bayPlates?.length ? html`<p class="text-sm text-neutral-600">Source bay plates <span class="font-plate">${l.roadReference.bayPlates.join(', ')}</span></p>` : nothing}
        ${l.roadReference?.parkingZones?.length ? html`<p class="text-sm text-neutral-600">Source parking zones <span class="font-plate">${l.roadReference.parkingZones.join(', ')}</span></p>` : nothing}
        ${l.untimedControls?.length
          ? html`<p class="mt-2 text-xs font-semibold text-neutral-600">Other signs (not timed)</p>
              <ul class="grid gap-0.5 text-sm text-neutral-700" data-testid="untimed-controls">
                ${l.untimedControls.map((u) => html`<li>${u.label} · ${summariseDays(u.days)} ${u.allDay ? 'all times' : `${u.startTime}–${u.endTime}`}${redSignOf(u.control) || u.extent ? ` · ${u.extent === 'whole' ? 'whole kerb' : ['part of kerb', sectionLength(u.section ?? {}, segmentPoints(l.segment)) === null ? '' : `${Math.round(sectionLength(u.section!, segmentPoints(l.segment))!)} m`, u.section?.label ?? ''].filter(Boolean).join(', ')}` : ''}${u.description ? html` <span class="text-neutral-500">— ${u.description}</span>` : nothing}</li>`)}
              </ul>`
          : nothing}
        ${l.noTimedRestrictions || l.noPermitRestrictions
          ? html`<p class="mt-2 text-sm text-neutral-700" data-testid="no-restrictions">${[l.noTimedRestrictions ? 'No timed restrictions' : '', l.noPermitRestrictions ? 'No residential permit restrictions' : ''].filter(Boolean).join(' · ')}</p>`
          : nothing}
        ${isPlaceholderList(l) ? html`<div class="mt-2">${banner('alert', 'Restrictions to enter', 'Imported without restrictions. Add them with Edit before scanning here.', 'pending-note')}</div>` : nothing}
        <ul class="mt-3 grid gap-1 text-sm" data-testid="restriction-lines">
          ${l.restrictions.map(
            (r) => html`<li class="flex flex-wrap items-center gap-2">
              ${inst?.restriction.id === r.id ? statusPill('in_force', `In force until ${formatUntil(inst.end, now)}`) : nothing}
              <span class=${inst?.restriction.id === r.id ? 'font-semibold text-neutral-900' : 'text-neutral-700'}>${describeRestriction(r)}${r.graceMinutes ? ` (+${r.graceMinutes}m grace)` : ''}</span>
              ${r.description ? html`<span class="text-neutral-500">— ${r.description}</span>` : nothing}
              ${restrictionPaymentLabel(l.payment, r) ? html`<span class="font-plate text-xs text-secondary-dark" data-testid="restriction-paid-by">· ${restrictionPaymentLabel(l.payment, r)}</span>` : nothing}
            </li>`,
          )}
        </ul>
        ${/* Owner 11/12/2026: "in force" once, on the restriction that is; the summary only when none is. */ ''}
        ${inst && l.restrictions.some((r) => r.id === inst.restriction.id)
          ? nothing
          : html`<p class="mt-3 text-sm">${inst
            ? statusPill('in_force', `In force: ${inst.restriction.code} until ${formatUntil(inst.end, now)}`)
            : statusPill('not_in_force', `Not in force${next ? ` · next ${formatDateTime(next.start)}` : ''}`)}</p>`}
        ${allowLists.length
          ? html`<p class="mt-2 text-sm text-neutral-700">Exempt: ${allowLists.map((a) => html`<a class="link" href="#/list/${a.id}">${a.name}</a> `)}</p>`
          : html`<p class="mt-2 text-sm text-neutral-500">No linked allow lists.</p>`}
      </section>
      <section class="card mt-4">
        <h2 class="section-title">Tracked vehicles (${observations.length})</h2>
        ${observations.length
          ? html`<ul class="divide-y divide-neutral-200">${observations.map((o) => observationRow(o, now))}</ul>`
          : html`<p class="text-sm text-neutral-600">No vehicles being timed. Scan to record first sightings.</p>`}
      </section>`;
  };

  const recentSection = (): TemplateResult => html`<section class="card mt-4">
    <h2 class="section-title">Recent scan records</h2>
    ${recent.length
      ? html`<ul class="divide-y divide-neutral-200">
          ${recent.map(
            (s) => html`<li>
              <button type="button" class="flex w-full items-center gap-3 py-2 text-left" @click=${() => app.navigate(`/record/${s.id}`)}>
                <img src=${urls.get(s.thumb)} alt="" class="h-12 w-16 flex-none rounded-md object-cover" loading="lazy" />
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2">${plateBadge(s.plate, 'sm')}${outcomeChip(s.outcome, s, sightingExpired(s, listTimings, Date.now()))}</div>
                  <p class="mt-1 text-xs text-neutral-600">${formatDateTime(s.meta.capturedAt)}${s.meta.location ? ` · ±${Math.round(s.meta.location.accuracy)} m` : ' · no GPS'}</p>
                </div>
              </button>
            </li>`,
          )}
        </ul>`
      : html`<p class="text-sm text-neutral-600">No scan records yet.</p>`}
  </section>`;

  const closePermit = () => {
    unsubscribeSafety?.();
    unsubscribeSafety = undefined;
    permitDialog.value?.close();
  };
  const openPermit = (entry: AllowEntry) => {
    if (safetyInterruptsModal()) return;
    unsubscribeSafety?.();
    selectedPermit = entry;
    app.update();
    permitDialog.value?.showModal();
    unsubscribeSafety = onSafetyChange(() => {
      if (safetyInterruptsModal()) closePermit();
    });
  };

  const permitDetails = (entry: AllowEntry, listName: string, now: number): TemplateResult => {
    const address = entry.address ? [entry.address.streetNumber, entry.address.street].filter(Boolean).join(' ') : '';
    const { status, notYetValid, inGrace } = permitValidity(entry, now);
    const hasDates = !!(entry.validFrom || entry.validTo);
    const fields = [
      ['Permit type', permitTypesOf(entry).map((type) => PERMIT_TYPE_LABEL[type]).join(' + ')],
      ['Label', entry.label],
      ['Permit number', entry.permitNo],
      ['Permit area', entry.rpa],
      ['Registered address', address],
      ['Applicable streets', entry.streets?.join(', ')],
      ['Valid from', entry.validFrom ? formatIsoDate(entry.validFrom) : ''],
      ['Valid to', entry.validTo ? formatIsoDate(entry.validTo) : ''],
      ['Issuing council', entry.council?.code.toUpperCase()],
      ['Council reference', entry.council?.linkingId],
      ['Vehicle', describeVehicle({ ...entry, registrationState: undefined })],
      ['Registration state', entry.registrationState],
      ['List', listName],
    ];
    return html`<dialog ${ref(permitDialog)} aria-labelledby="permit-details-title" data-testid="permit-details"
      class="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[85dvh] w-full max-w-none overflow-auto rounded-t-xl border border-neutral-200 bg-surface text-neutral-900 shadow-xl backdrop:bg-black/40 sm:inset-0 sm:m-auto sm:w-[calc(100%_-_2rem)] sm:max-w-md sm:rounded-xl"
      @close=${() => {
        if (permitDialog.value?.open) return;
        unsubscribeSafety?.();
        unsubscribeSafety = undefined;
        selectedPermit = null;
        app.update();
      }}>
      <header class="sticky top-0 flex items-center justify-between gap-2 border-b border-neutral-200 bg-surface px-4 py-2">
        <h2 id="permit-details-title" class="min-w-0 text-lg font-bold">Permit details</h2>
        <button type="button" class="btn-ghost shrink-0 px-2" aria-label="Close permit details" autofocus
          @click=${closePermit}>${icon('x')}</button>
      </header>
      <div class="px-4 pt-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-sm font-semibold">Registration</span>
          ${plateBadge(entry.plate, 'md')}
          ${hasDates ? statusPill(status === 'valid' ? 'permit_valid' : 'not_valid', notYetValid ? 'Not yet valid' : inGrace ? 'In grace' : status === 'valid' ? 'Valid' : 'Expired') : nothing}
        </div>
        <dl class="mt-3 grid grid-cols-[minmax(0,35%)_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
          ${fields.filter(([, value]) => value).map(([label, value]) => html`
            <dt class="wrap-anywhere font-medium text-neutral-600">${label}</dt>
            <dd class="wrap-anywhere ${label === 'Permit number' ? 'font-plate' : ''}">${value}</dd>
          `)}
        </dl>
      </div>
    </dialog>`;
  };

  const entriesSection = (l: PlateList): TemplateResult => {
    if (l.type === 'permit_zone')
      return html`<section class="card mt-4">
        <h2 class="section-title">Permit zone segment</h2>
        <p class="font-semibold">${segmentLabel(l)}</p>
        <p>${l.segment.side === 'both' ? 'Both sides' : `${l.segment.side} side`}${l.segment.suburb ? ` · ${l.segment.suburb}` : ''}</p>
        <p class="mt-2">Residential area ${l.rpa} · ${l.councilCode.toUpperCase()}</p>
        <p class="text-sm">A current area permit or a residential street permit for ${l.segment.street} can apply here.</p>
      </section>`;
    if (l.type === 'hot')
      return html`<section class="card mt-4">
        <h2 class="section-title">High-risk vehicles (${l.entries.length})</h2>
        ${l.entries.length
          ? html`<ul class="divide-y divide-neutral-200">
              ${l.entries.map(
                (e) => html`<li class="py-3">
                  <div class="flex flex-wrap items-center gap-2">${plateBadge(e.plate, 'sm')}${riskPill(e.riskLevel, RISK_LEVEL_LABELS[e.riskLevel])}</div>
                  <p class="mt-1 text-sm text-neutral-700">${describeVehicle(e) || 'No vehicle details'}</p>
                  <p class="mt-1 text-xs font-medium text-alert-strong">${e.risks.map((r) => RISK_TAG_LABELS[r]).join(' · ')}</p>
                  ${e.notes ? html`<p class="mt-1 text-xs whitespace-pre-line text-neutral-600">${e.notes}</p>` : nothing}
                </li>`,
              )}
            </ul>`
          : html`<p class="text-sm text-neutral-600">No vehicles yet — edit the list to add some.</p>`}
      </section>`;
    if (l.type === 'allow')
      return html`<section class="card mt-4">
        <h2 class="section-title">Allowed plates (${l.entries.length})</h2>
        ${l.entries.length
          ? html`<ul class="divide-y divide-neutral-200">
              ${l.entries.map(
                (e) => html`<li>
                  <button type="button" class="flex min-h-12 w-full items-center gap-2.5 rounded-md py-2 text-left hover:bg-surface-sunken focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                    aria-haspopup="dialog" aria-label=${`View permit details for ${e.plate}${e.permitNo ? `, ${e.permitNo}` : ''}`}
                    data-testid="permit-preview" @click=${() => openPermit(e)}>
                    ${plateBadge(e.plate, 'sm')}
                    <span class="min-w-0 flex-1 text-sm">
                      <span class="block truncate">${e.label || '—'}${e.permitNo ? html` <span class="font-plate text-neutral-600">#${e.permitNo}</span>` : nothing}</span>
                      ${e.validFrom || e.validTo ? html`<span class="block text-xs text-neutral-600">Valid ${e.validFrom ? formatIsoDate(e.validFrom) : 'any time'} to ${e.validTo ? formatIsoDate(e.validTo) : 'no end date'}</span>` : nothing}
                    </span>
                    ${icon('chevron', 'h-4 w-4 text-neutral-600')}
                  </button>
                </li>`,
              )}
            </ul>`
          : html`<p class="text-sm text-neutral-600">No plates yet — edit the list to add some.</p>`}
      </section>`;
    return html``;
  };

  return {
    async mount() {
      await load();
      tick = window.setInterval(() => {
        if (list?.type === 'timed' && observations.length) app.update();
      }, 1000);
    },
    unmount() {
      clearInterval(tick);
      closePermit();
      urls.revokeAll();
    },
    render() {
      if (!list) return html`${header({ title: 'Loading…', back: () => app.navigate('/lists') })}`;
      const l = list;
      const now = Date.now();
      const perm = listPermissions(l, policy, now);
      return html`${header({
          title: l.name,
          subtitle: LIST_TYPE_META[l.type].label,
          back: () => location.hash.endsWith('?from=map') ? app.back('/map') : app.navigate('/lists'),
          actions: html`${l.type === 'timed' || l.type === 'permit_zone' ? html`<button class="btn-chrome" aria-label="Show on map" data-testid="list-map" @click=${() => app.navigate(`/map?list=${encodeURIComponent(l.id)}`)}>${icon('map')}</button>` : nothing}
          ${perm.edit ? html`<button type="button" class="btn-chrome" aria-label="Edit list" data-testid="edit-list" @click=${() => app.navigate(`/list/${l.id}/edit`)}>${icon('edit')}</button>` : nothing}`,
        })}
        ${page(html`
          <div class="flex flex-wrap items-center gap-2">${typeChip(l.type)}${perm.origin === 'system' ? systemTag() : local ? handsetOnlyTag() : nothing}${l.notes ? html`<p class="text-sm text-neutral-600">${l.notes}</p>` : nothing}</div>
          ${provenance(l)}
          ${perm.locked === 'system'
            ? html`<div class="mt-3">${banner('pending', 'Read-only system list', 'This list was imported or created in CommandMAPS. Its settings cannot be changed on this device.', 'system-locked')}</div>`
            : perm.locked === 'expired'
              ? html`<div class="mt-3">${banner('pending', 'Temporary list', `From ${l.source?.serviceDay ? formatIsoDate(l.source.serviceDay) : 'an earlier shift'}.`, 'officer-expired')}
                  <button type="button" class="btn-secondary mt-3 w-full" data-testid="use-today" @click=${() => void useListToday(app, l)}>${icon('refresh')} Use today</button></div>`
              : nothing}
          ${isPlaceholderList(l)
            ? html`<div class="mt-4" data-testid="placeholder-segment">${banner('alert', 'Restrictions not entered', 'Scanning is off for this segment.')}
                <button type="button" class="btn-primary mt-3 w-full py-4 text-md" disabled data-testid="scan-disabled">${icon('camera', 'h-6 w-6', 1.75)} Scan number plate</button>
                <button type="button" class="btn-secondary mt-3 w-full" data-testid="report-missing" @click=${() => app.navigate(`/list/${l.id}/report`)}>${icon('camera')} Report missing restrictions</button>
                ${reports.length
                  ? html`<ul class="mt-3 grid gap-1 text-sm" data-testid="reports">${reports.map(({ r, waiting }) => html`<li>Reported <span class="font-plate">${formatClock(r.reportedAt)}</span> · ${waiting ? 'Waiting to send' : 'Sent'}</li>`)}</ul>
                    <button type="button" class="btn-primary mt-3 w-full" data-testid="create-shift-list" @click=${() => app.navigate(`/new/timed?from=${encodeURIComponent(l.id)}&side=${encodeURIComponent(reports[0]!.r.side)}`)}>${icon('plus')} Create officer list for this shift</button>`
                  : nothing}</div>`
            : perm.locked === 'expired' ? nothing
            : html`<button type="button" class="btn-primary mt-4 w-full py-4 text-md" @click=${() => app.navigate(`/scan/${l.id}`)}>${icon('camera', 'h-6 w-6', 1.75)} Scan number plate</button>`}
          ${l.type === 'timed' ? timedSection(l, now) : entriesSection(l)}
          ${l.type !== 'allow' ? recentSection() : nothing}
          ${perm.delete ? html`<button type="button" class="btn-secondary mt-8 w-full" data-testid="delete-list" @click=${remove}>${icon('trash')} Delete list</button>` : nothing}
        `)}
        ${selectedPermit ? permitDetails(selectedPermit, l.name, now) : nothing}`;
    },
  };
}
