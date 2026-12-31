import { isNoList, NO_LIST } from '../../lib/noList';
import { comparePlates, normalisePlate, plateKey, PLATE_STATE_CODES } from '../../lib/plate';
import { makeSourceLabel, recordVehicle, sightingVehicle, stateSourceLabel } from '../../lib/vehicleRead';
import { getAllowLists,getHotLists,getObservations,getSharedHotLists } from '../../lib/db';
import { isSharedHotList } from '../../lib/sharedHotLists';
import { correctRecord } from '../../lib/corrections';
import { paymentLines } from '../../lib/payment';
import { html, nothing, type TemplateResult } from 'lit-html';
import { evidenceFileName } from '../../lib/capture';
import { deleteScan, getFlags, getList, getObservation, getScan, getHotEventsForEntry, getLaterSightings, getScansForObservation, putConfirmedFlag, putObservation, savePermitOnScan, saveScan, setTimingMake, setTimingState } from '../../lib/db';
import { allowanceEnd, paidBeyondAllowance, permitZoneOffer, type OffenceOffer } from '../../lib/offence';
import { approve, capturePlace, lookupCapturedPayment, paymentRefs, timingPaymentFromScans, withManual } from '../../lib/paymentLookup';
import { buildManualCheck, emptyPayForm, paymentCheckForm, type PayForm } from '../paymentCheckForm';
import { serialPayment } from '../../lib/paymentQueue';
import { host, officerNumber } from '../../lib/host';
import { readExifSummary } from '../../lib/exif';
import { alertDealtWith, canActOnPermitSighting, canActOnSighting, describeOcr, hasRecordedPaymentEvidence, recordedOffer, recordedPermitCheck, recordedTagCheck, timingAsIssued, type RecordedPaymentOffer } from '../../lib/recordSummary';
import { shareFile } from '../../lib/files';
import { formatLatLng } from '../../lib/geo';
import { sha256Hex } from '../../lib/hash';
import { formatClock, formatDateTime, formatStamp } from '../../lib/time';
import type { LookalikeLink, Observation, PermitZoneList, PlateFlag, PlateList, ScanRecord, ServiceEvent, ServiceMethod } from '../../lib/types';
import { sameVehicleLink } from '../../lib/lookalike';
import { applyInfringementResult, applyPermitZoneResult, notAttached, buildHandoff, buildPermitZoneHandoff, canIssueInfringement, formatInfringementNumber, needsPositionCheck, type InfringementHandoff, type InfringementResult } from '../../lib/infringement';
import { assertHostAcceptsHandoff } from '../../lib/handoffContract';
import { logAudit } from '../../lib/audit';
import { SERVICE_LABEL, VOID_REASON_LABEL } from '../../lib/issuance';
import { getService, isConfigured, onBackendChange, paymentSessions, reissue, requestVoid, serveInfringement, canServe } from '../../lib/backend';
import { getBundle } from '../../lib/signer';
import type { VoidReason } from '../../lib/types';
import type { App, View } from '../app';
import { notices } from '../notices';
import { banner, header, icon, nearMatchSheet, page, plateBadge, statusPill, UrlBag } from '../components';
import { outcomeChip } from './listDetail';
import { sightingExpired } from '../../lib/timingLife';
import { getOutbox, type OutboxItem } from '../../lib/db';
import { evidenceViewer } from '../evidenceViewer';
import { scanLocationMap } from '../scanLocationMap';
import { recordPermitCard, recordSightingCard } from '../recordSightingCard';
import { infringementHandoffSheet } from '../infringementHandoffSheet';
import { positionCheckSheet } from '../positionCheckSheet';
import { comboField } from '../comboField';
import { canonicalOption, handoffVehicleFrom, plateReentry, VEHICLE_MAKES, vehicleComplete, type FromScanKey } from '../../lib/vehicle';
import { isPlaceholderList } from '../../lib/restrictionReport';
import { applyingPermit, permitToSave, permitZoneFlagClosed, scanPermitZone } from '../../lib/permitZoneCheck';
import { fieldPermitBlockedBy, fieldPermitError, fieldPermitFlag, fieldPermitList, readPermitText } from '../../lib/fieldPermit';
import { applyPermitRead, editFieldPermit, emptyFieldPermitForm, fieldPermitSheet, type FieldPermitForm, type FieldPermitPreview } from '../fieldPermitSheet';
import { findPermits, zoneTag } from '../../lib/engine';
import { confirmFlag, DISMISS_LABEL, FLAG_LABEL, zoneTagText } from '../../lib/dismissal';
import { getFlag } from '../../lib/db';
import { recogniseText } from '../../lib/ocr';
import { fileToCanvas } from '../../lib/camera';
import { resizeCanvas } from '../../lib/image';
import { addEvidencePhoto } from '../../lib/evidencePhotos';
import { localDateString } from '../../lib/time';
import { logDiag } from '../../lib/diagnostics';
import type { GeoFix, VehicleDetails } from '../../lib/types';
import { hotWarningAnswered } from '../../lib/hotlist';
import { resolvePermitAddress } from '../../lib/melbourneAddresses';
import { currentOfficer, openHotAlert } from '../../lib/safety';
import { findHotHits } from '../../lib/engine';

const CHOICE_TEXT: Record<LookalikeLink['choice'], string> = {
  same: 'Same vehicle — linked to this timing',
  different: 'Different vehicle — recorded new',
  hot_confirmed: 'Same vehicle — hot list sighting',
  not_hot: 'Not the hot-list vehicle',
  permit_plate: 'Permit plate confirmed — plate edited',
  not_permit: 'Not the permit plate — checked as read',
};
const SOURCE_TEXT: Record<LookalikeLink['source'], string> = { timed: 'timed on this segment', hot: 'hot list', allow: 'permit list' };

/** Neutral dashed chip: a look-alike link is not a status (WF-S28). */
const lookalikeChip = (): TemplateResult =>
  html`<span class="chip border-dashed border-neutral-400 bg-surface text-xs font-semibold tracking-[0.04em] text-neutral-700 uppercase" data-testid="lookalike-chip">${icon('link', 'h-3.5 w-3.5')} Look-alike link</span>`;

/**
 * 28h.2: look-alike decisions on this scan (every candidate shown, with the choice and time), and
 * on a timing's first scan the scans that were linked to it.
 */
function lookalikeCard(s: ScanRecord, linked: ScanRecord[] = []): TemplateResult | typeof nothing {
  const links = s.lookalikes ?? [];
  if (!links.length && !linked.length) return nothing;
  return html`<section class="card mt-3 border-2 border-dashed border-neutral-400 text-sm" data-testid="lookalike-card">
    <h2 class="section-title flex items-center gap-2">${icon('link', 'h-4 w-4')} Look-alike</h2>
    <ul class="grid gap-2">
      ${links.map(
        (l) => html`<li><span class="font-plate">${l.readAs}</span> read · similar to <span class="font-plate">${l.candidatePlate}</span> (${SOURCE_TEXT[l.source]})<br />
          <span class="font-semibold">${CHOICE_TEXT[l.choice]}</span> · <span class="font-plate">${formatStamp(l.decidedAt)}</span></li>`,
      )}
      ${linked.map((t) => html`<li>Linked: <span class="font-plate">${t.plate}</span> at <span class="font-plate">${formatClock(t.meta.capturedAt)}</span></li>`)}
    </ul>
  </section>`;
}

const INF_STATUS: Record<NonNullable<ScanRecord['infringement']>['status'], string> = {
  allocated: 'Allocated', issued: 'Issued', cancelled: 'Cancelled (number consumed)', void_requested: 'Void requested — awaiting supervisor', voided: 'Voided',
};

/** 31h.1: the infringement issued from this scan, its life cycle and earlier numbers. */
function infringementRecord(s: ScanRecord, actions: TemplateResult | typeof nothing): TemplateResult {
  const i = s.infringement!;
  const v = i.voidRequest;
  return html`<section class="card mt-3 border-2 border-issued text-sm" data-testid="record-infringement" data-status=${i.status}>
    <h2 class="section-title">Infringement</h2>
    <p class="font-plate text-md font-bold">${formatInfringementNumber(i.number)}</p>
    <dl class="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
      <dt class="text-neutral-600">Status</dt><dd data-testid="record-infringement-status">${i.paidAt ? 'Paid' : INF_STATUS[i.status]}${i.sync === 'pending' ? ' · sync queued' : i.sync === 'rejected' ? ' · sync rejected' : i.sync === 'synced' ? ' · synced' : ''}</dd>
      <dt class="text-neutral-600">Offence</dt><dd class="font-plate">${i.offenceCode}${i.offenceOverridden ? ' (changed from the suggestion)' : ''}</dd>
      <dt class="text-neutral-600">Time from</dt><dd class="font-plate">${formatClock(i.timeFrom)}</dd>
      ${i.offenceAt !== undefined ? html`<dt class="text-neutral-600">Offence time</dt><dd class="font-plate">${formatClock(i.offenceAt)}</dd>` : nothing}
      ${i.timeTo !== undefined ? html`<dt class="text-neutral-600">Time to</dt><dd class="font-plate">${formatClock(i.timeTo)}</dd>` : nothing}
      ${i.issuedAt ? html`<dt class="text-neutral-600">Issued</dt><dd class="font-plate">${formatStamp(i.issuedAt)}</dd>` : nothing}
      <dt class="text-neutral-600">Officer</dt><dd class="font-plate">${i.officerNumber || '—'}</dd>
      ${i.reissueOf ? html`<dt class="text-neutral-600">Reissue of</dt><dd class="font-plate">${formatInfringementNumber(i.reissueOf)}</dd>` : nothing}
      ${i.paidAt ? html`<dt class="text-neutral-600">Paid</dt><dd class="font-plate">${formatStamp(i.paidAt)}</dd>` : nothing}
      ${v ? html`<dt class="text-neutral-600">Void request</dt><dd>${VOID_REASON_LABEL[v.reason]}${v.note ? ` — ${v.note}` : ''} · <span class="font-plate">${formatStamp(v.requestedAt)}</span>${v.decision ? html` · <strong>${v.decision === 'approved' ? 'approved' : 'rejected'}</strong>${v.decidedBy ? ` by ${v.decidedBy}` : ''}` : nothing}</dd>` : nothing}
    </dl>
    ${i.sync === 'rejected' ? html`<div class="mt-2">${banner('alert', 'The backend refused this infringement', i.syncError ?? 'Unknown reason', 'record-infringement-rejected')}</div>` : nothing}
    ${s.infringementHistory?.length
      ? html`<p class="mt-3 font-semibold text-neutral-900">Earlier numbers on this sighting</p>
          <ul class="mt-1 grid gap-0.5">${s.infringementHistory.map((h) => html`<li><span class="font-plate">${formatInfringementNumber(h.number)}</span> · ${INF_STATUS[h.status]}</li>`)}</ul>`
      : nothing}
    ${actions}
  </section>`;
}

const PAY_SOURCE: Record<NonNullable<ScanRecord['payment']>['source'], string> = { easypark: 'EasyPark', paystay: 'PayStay', meter: 'Meter', ticket: 'Ticket', other: 'Other' };

/** 30g.2: the officer's payment check, with earlier paid-to values (top-ups) as history. */
const hm = (ms: number) => formatClock(ms).slice(0, 5);
const payWhere = (p: { source: NonNullable<ScanRecord['payment']>['source']; sourceRef?: string }) => html`${PAY_SOURCE[p.source]}${p.sourceRef ? html` <span class="font-plate">${p.sourceRef}</span>` : nothing}`;

/** One scan's payment result (WF-S30 30h.1): result, number, paid from → to and how it was obtained. */
function paymentRow(sc: ScanRecord, current: boolean, urls: UrlBag, obs?: Observation): TemplateResult {
  const p = sc.payment;
  const l = sc.paymentLookup;
  const pill = sc.paymentConflict
    ? statusPill('verify', 'Approval required')
    : p
      ? p.status === 'paid'
        ? l?.state === 'expired' && p.method === 'lookup' ? statusPill('overstay', 'Paid session expired') : statusPill('permit_valid', 'Paid')
        : p.lastValidPayment ? statusPill('overstay', 'No valid payment') : statusPill('overstay', 'No payment found')
      : l?.state === 'unchecked'
        ? statusPill('not_in_force', 'Unchecked')
        : statusPill('not_in_force', 'No check');
  const how = p
    ? p.method === 'lookup' ? html`Lookup automatic · <span class="font-plate">${hm(p.checkedAt)}</span>` : html`Manual · officer <span class="font-plate">${p.checkedBy || '—'}</span> · <span class="font-plate">${hm(p.checkedAt)}</span>`
    : l?.state === 'unchecked' ? html`Payment API offline at <span class="font-plate">${hm(l.at)}</span>` : 'Not a paid check';
  return html`<li class="rounded-md border p-3 ${current ? 'border-primary' : 'border-neutral-200'}" data-testid="record-payment-row">
    <div class="flex flex-wrap items-center justify-between gap-2"><span class="font-plate text-sm">${formatClock(sc.meta.capturedAt)}${current ? ' · this scan' : ''}</span>${pill}</div>
    ${p ? html`<p class="mt-1 text-sm">${payWhere(p)}${p.paidTo !== undefined ? html` · <span class="font-plate">${p.paidFrom !== undefined ? hm(p.paidFrom) : '—'} → ${hm(p.paidTo)}</span>` : nothing}</p>` : nothing}
    ${p?.lastValidPayment
      ? html`<p class="mt-1 text-sm text-neutral-700" data-testid="record-last-valid">Last valid payment: ${payWhere(p.lastValidPayment)}${p.lastValidPayment.segmentId ? html` · segment <span class="font-plate">${p.lastValidPayment.segmentId}</span>` : nothing}${p.lastValidPayment.side ? ` · ${p.lastValidPayment.side}` : ''} · <span class="font-plate">${hm(p.lastValidPayment.paidFrom)} → ${hm(p.lastValidPayment.paidTo)}</span></p>`
      : nothing}
    ${p?.ticketPhoto?.image instanceof Blob ? html`<a href=${urls.get(p.ticketPhoto.image)} target="_blank" rel="noopener" class="mt-2 block" data-testid="record-ticket-photo"><img src=${urls.get(p.ticketPhoto.image)} alt="Ticket photo" class="max-h-32 rounded-md border border-neutral-200" /></a><p class="text-xs text-neutral-600">Ticket photo · SHA-256 <span class="font-plate">${p.ticketPhoto.sha256.slice(0, 12)}…</span></p>` : nothing}
    ${obs && p?.status === 'paid' && paidBeyondAllowance(obs, p.paidTo) ? html`<p class="mt-1 text-xs font-semibold text-alert-strong" data-testid="record-paid-beyond-allowance">Paid past the time limit · 701 from <span class="font-plate">${hm(allowanceEnd(obs))}</span></p>` : nothing}
    <p class="mt-1 text-xs text-neutral-600">${how}</p>
    ${p?.approved ? html`<p class="mt-1 text-xs text-neutral-600">Approved: ${p.approved.method === 'lookup' ? 'automatic lookup' : 'manual check'} · officer <span class="font-plate">${p.approved.by || '—'}</span></p>` : nothing}
    ${sc.paymentAlt && !sc.paymentConflict
      ? html`<p class="mt-1 text-xs text-neutral-600">Also on the record: ${sc.paymentAlt.method === 'lookup' ? 'automatic lookup' : 'manual check'} — ${sc.paymentAlt.status === 'paid' ? `paid to ${sc.paymentAlt.paidTo !== undefined ? hm(sc.paymentAlt.paidTo) : '—'}` : 'no payment found'}</p>`
      : nothing}
    ${(p?.history ?? []).map((h) => html`<p class="mt-1 text-xs text-neutral-600">Earlier paid to <span class="font-plate">${formatStamp(h.paidTo)}</span> · <span class="font-plate">${h.checkedBy || '—'}</span></p>`)}
  </li>`;
}

/** 30h: payment results for every scan of the timing (or this scan alone). */
function paymentRecord(rows: ScanRecord[], currentId: string, urls: UrlBag, obs?: Observation): TemplateResult | typeof nothing {
  const withPay = rows.filter((r) => r.payment || r.paymentLookup);
  if (!withPay.length) return nothing;
  return html`<details class="card mt-3 text-sm" data-testid="record-payment">
    <summary class="cursor-pointer font-semibold">Payment details</summary>
    <ul class="mt-2 grid gap-2">${withPay.map((r) => paymentRow(r, r.id === currentId, urls, obs))}</ul>
  </details>`;
}

const googleMapUrl = (fix: GeoFix) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${fix.latitude},${fix.longitude}`)}`;

export function recordView(params: Record<string, string>, app: App): View {
  const id = params.id ?? '';
  let scan: ScanRecord | null = null;
  let list: PlateList | undefined;
  let observation: Observation | undefined;
  let timeline: ScanRecord[] = [];
  /** Scans saved since this permit-zone scan: a later one of the plate replaces it. */
  let since: ScanRecord[] = [];
  let integrity: 'unchecked' | 'checking' | 'ok' | 'mismatch' = 'unchecked';
  let exif: ReturnType<typeof readExifSummary> | null = null;
  const urls = new UrlBag();
  const viewer = evidenceViewer(() => app.update());
  const scanMap = scanLocationMap(() => app.update(), { testId: 'record-location-map', pinTestId: 'record-location-pin', single: true });
  let handoff: { offer: OffenceOffer; plate: string; vehicle: VehicleDetails; second: string; fromScan: FromScanKey[]; checkedAt: number; limitMinutes?: number } | null = null;
  let issuing = false;
  /** The overstay waiting for "Same position?" before its hand-off. */
  let positionAsk: OffenceOffer | null = null;
  let disposed = false;
  let ticker: number | undefined;
  let loadVersion = 0;

  let near: string[] = [];
  /** Void / reissue (development host with the backend; owner 23/11/2026). */
  let lifecycle: { mode: 'void' | 'reissue'; reason: VoidReason | ''; note: string; error: string } | null = null;
  let hasBundle = false;
  /** How the notice is served (owner 09/12/2026): the method chosen at issue, and what was done. */
  let service: { planned: ServiceMethod; done?: ServiceEvent; busy?: boolean; error?: string } | null = null;
  const loadService = async (number: string) => {
    const planned = (await getBundle(number))?.record?.service?.method;
    service = planned ? { planned, done: await getService(number) } : null;
  };
  const serviceBlock = (s: ScanRecord): TemplateResult | typeof nothing => {
    const i = s.infringement;
    if (!i || i.status === 'cancelled' || !service) return nothing;
    const sv = service;
    const d = sv.done;
    if (!d && !canServe(i)) return nothing;
    if (d)
      return html`<p class="mt-2 text-sm" data-testid="record-service">Served: <strong>${SERVICE_LABEL[d.method]}</strong>${d.plannedMethod ? ` (instead of ${SERVICE_LABEL[d.plannedMethod].toLowerCase()}: ${d.changeReason})` : ''} · <span class="font-plate">${formatStamp(Date.parse(d.servedAt))}</span>${d.prints ? ` · printed ${d.prints}×` : ''}${d.affixPhoto ? ' · photo of the affixed notice' : ''}</p>`;
    return html`<div class="mt-2 grid gap-2" data-testid="record-service-todo">
      <p class="text-sm">Service to do: <strong>${SERVICE_LABEL[sv.planned]}</strong></p>
      ${sv.error ? banner('alert', sv.error) : nothing}
      <button type="button" class="btn-primary" data-testid="record-serve" ?disabled=${!!sv.busy} @click=${async () => {
        service = { ...sv, busy: true, error: undefined };
        app.update();
        try {
          await serveInfringement(i.number, true);
          await loadService(i.number);
        } catch (e) {
          service = { ...sv, busy: false, error: (e as Error).message };
        }
        app.update();
      }}>Serve the notice</button>
    </div>`;
  };
  let unsubBackend: (() => void) | null = null;

  const runLifecycle = async () => {
    const l = lifecycle;
    if (!scan || !l) return;
    if (!l.reason) return void ((lifecycle = { ...l, error: 'Choose a reason.' }), app.update());
    try {
      scan = l.mode === 'void' ? await requestVoid(scan, l.reason, l.note) : await reissue(scan, l.reason);
      lifecycle = null;
      if (scan.infringement) await loadService(scan.infringement.number);
    } catch (e) {
      lifecycle = { ...l, error: (e as Error).message };
    }
    app.update();
  };

  /** State of registration on the sighting, with an edit for a wrong OCR or assumed state (field report 09/12/2026). */
  const stateCard = (s: ScanRecord, first: ScanRecord, locked: boolean): TemplateResult => {
    const read = recordVehicle(s, first.id === s.id ? undefined : first, locked);
    const state = read.registrationState ?? '';
    const assumed = !!state && read.stateSource !== 'ocr' && read.stateSource !== 'officer';
    if (stateDraft === null)
      return html`<section class="card mt-3 flex items-center justify-between gap-3" data-testid="record-state">
        <div class="min-w-0">
          <p class="field-label">State of registration</p>
          <p class="font-plate text-lg font-semibold" data-testid="record-state-value">${state || '—'}</p>
          <p class="text-xs ${assumed || !state ? 'text-alert-strong' : 'text-neutral-600'}" data-testid="record-state-source">${stateSourceLabel(read)}</p>
        </div>
        ${locked ? nothing : html`<button type="button" class="btn-secondary" data-testid="record-state-edit" @click=${() => { stateDraft = state || app.settings.defaultState || 'VIC'; app.update(); }}>${icon('edit')} Edit state</button>`}
      </section>`;
    return html`<form class="card mt-3" data-testid="record-state-form" @submit=${(event: Event) => { event.preventDefault(); void saveState(); }}>
      <label class="block"><span class="field-label">State of registration</span>
        <select class="field" data-testid="record-state-select" .value=${stateDraft} @change=${(e: Event) => { stateDraft = (e.target as HTMLSelectElement).value; app.update(); }}>
          ${PLATE_STATE_CODES.map((c) => html`<option value=${c} ?selected=${c === stateDraft}>${c}</option>`)}
        </select></label>
      <p class="mt-1 text-xs text-neutral-600">Applies to every sighting of this vehicle in this timing. Issued evidence is not changed.</p>
      <div class="mt-3 grid grid-cols-2 gap-3">
        <button type="button" class="btn-secondary" @click=${() => { stateDraft = null; app.update(); }}>Cancel</button>
        <button type="submit" class="btn-primary" data-testid="record-state-save">${icon('check')} Save state</button>
      </div>
    </form>`;
  };

  /** The make on the sighting and where it came from, with an edit (owner 28/12/2026). An issued notice shows its own. */
  const makeCard = (s: ScanRecord, first: ScanRecord): TemplateResult => {
    const from = first.id === s.id ? undefined : first;
    const make = sightingVehicle(s, from).make ?? '';
    if (makeDraft === null)
      return html`<section class="card mt-3 flex items-center justify-between gap-3" data-testid="record-make">
        <div class="min-w-0">
          <p class="field-label">Make</p>
          <p class="text-lg font-semibold" data-testid="record-make-value">${make || '—'}</p>
          <p class="text-xs text-neutral-600" data-testid="record-make-source">${makeSourceLabel(s, from)}</p>
        </div>
        <button type="button" class="btn-secondary" data-testid="record-make-edit" @click=${() => { makeDraft = make; app.update(); }}>${icon('edit')} Edit make</button>
      </section>`;
    return html`<form class="card mt-3" data-testid="record-make-form" @submit=${(event: Event) => { event.preventDefault(); void saveMake(make, makeSourceLabel(s, from)); }}>
      ${comboField({ id: 'record-make-input', label: 'Make', value: makeDraft, options: VEHICLE_MAKES, placeholder: 'e.g. Toyota', onChange: (v) => { makeDraft = v; app.update(); } })}
      <p class="mt-1 text-xs text-neutral-600">Applies to every sighting of this vehicle in this timing. Issued evidence is not changed.</p>
      <div class="mt-3 grid grid-cols-2 gap-3">
        <button type="button" class="btn-secondary" @click=${() => { makeDraft = null; app.update(); }}>Cancel</button>
        <button type="submit" class="btn-primary" data-testid="record-make-save">${icon('check')} Save make</button>
      </div>
    </form>`;
  };

  const lifecycleActions = (s: ScanRecord): TemplateResult | typeof nothing => {
    const i = s.infringement;
    if (!i || i.status !== 'issued' || i.paidAt || !hasBundle || !isConfigured()) return nothing;
    if (!lifecycle)
      return html`<div class="mt-3 grid grid-cols-2 gap-2">
        <button type="button" class="btn-secondary" data-testid="record-reissue" @click=${() => { lifecycle = { mode: 'reissue', reason: '', note: '', error: '' }; app.update(); }}>Reissue</button>
        <button type="button" class="btn-secondary" data-testid="record-void" @click=${() => { lifecycle = { mode: 'void', reason: '', note: '', error: '' }; app.update(); }}>Request void</button>
      </div>`;
    const l = lifecycle;
    return html`<div class="mt-3 grid gap-2 rounded-md border border-neutral-200 p-3" data-testid="record-lifecycle">
      <p class="font-semibold">${l.mode === 'void' ? 'Request a void (no reissue)' : 'Void and reissue'}</p>
      <p class="text-xs text-neutral-700">${l.mode === 'void' ? 'A supervisor approves or rejects the void in CommandMAPS. The infringement stays in force until then.' : 'A new number is issued for this sighting; the original is voided when the backend accepts it, with no approval. Cancelling the reissue consumes the new number and keeps the original.'}</p>
      <label class="block"><span class="field-label">Reason</span>
        <select class="field" data-testid="record-lifecycle-reason" @change=${(e: Event) => { lifecycle = { ...l, reason: (e.target as HTMLSelectElement).value as VoidReason, error: '' }; app.update(); }}>
          <option value="" ?selected=${!l.reason}>Choose…</option>
          ${(Object.keys(VOID_REASON_LABEL) as VoidReason[]).map((r) => html`<option value=${r} ?selected=${l.reason === r}>${VOID_REASON_LABEL[r]}</option>`)}
        </select></label>
      ${l.mode === 'void' ? html`<label class="block"><span class="field-label">Note for the supervisor</span><textarea class="field" rows="2" data-testid="record-lifecycle-note" .value=${l.note} @input=${(e: Event) => (l.note = (e.target as HTMLTextAreaElement).value)}></textarea></label>` : nothing}
      ${l.error ? banner('alert', l.error) : nothing}
      <div class="grid grid-cols-2 gap-2">
        <button type="button" class="btn-ghost" @click=${() => { lifecycle = null; app.update(); }}>Back</button>
        <button type="button" class="btn-primary" data-testid="record-lifecycle-go" @click=${() => void runLifecycle()}>${l.mode === 'void' ? 'Request void' : 'Start reissue'}</button>
      </div>
    </div>`;
  };
  /** Persistent error for the edit-plate form (assessment D6). */
  let draftError = '';
  const saveDraft = async (dismiss = false) => {
    if (!scan || draft === null || !list) return;
    draftError = '';
    try {
      if (!dismiss) {
        const lists = [...await getHotLists(), ...((await getAllowLists()).filter(a =>
          list?.type === 'timed' ? list.allowListIds.includes(a.id) : list?.type === 'permit_zone' || a.id === list?.id))];
        const entries = lists.flatMap(l => l.entries.map(e => ({plate:e.plate,source:l.name})));
        if (list.type === 'timed') {
          const at = scan.meta.capturedAt;
          for (const o of await getObservations(list.id)) {
            if (o.firstScanId !== scan.id && o.startedAt <= at && o.windowEndsAt > at && (!o.closedAt || o.closedAt > at)) entries.push({plate:o.plate,source:list.name});
          }
        }
        near = entries.filter(e => comparePlates(draft!,e.plate) === 'possible').map(e => e.plate+' · '+e.source);
        if (near.length) {app.update();return;}
      }
      const plate = normalisePlate(draft);
      if (plate !== scan.plate) {
        const correctedScan = scan;
        const hits = findHotHits(plate, await getHotLists()).filter((hit) => hit.strength === 'exact');
        const fix = scan.meta.location;
        if (hits.length) void openHotAlert({
          hits: hits.map((hit) => ({ list: hit.list, entry: hit.entry, scanId: correctedScan.id })),
          at: scan.meta.capturedAt,
          location: fix ? { lat: fix.latitude, lng: fix.longitude, accuracyM: fix.accuracy } : null,
          where: { listId: list.id, listName: list.name },
        });
        const payment = await lookupCapturedPayment(scan.meta, plate, paymentSessions, officerNumber(app.settings.officerNumber));
        await serialPayment(() => correctRecord(id, plate, correctedScan.plate, payment));
      }
      near=[]; draft=null; await load();
    } catch (error) {
      near = [];
      draftError = (error as Error).message;
      app.update();
    }
  };
  let draft: string | null = null;
  /** State of registration being corrected on the record (a wrong OCR or assumed state). */
  let stateDraft: string | null = null;
  const saveState = async () => {
    const state = stateDraft;
    if (!scan || !state || !(PLATE_STATE_CODES as readonly string[]).includes(state)) return;
    const { plate, observationId } = scan;
    try {
      // One vehicle: every sighting in the timing takes the officer's state, except issued evidence,
      // in one transaction.
      const changed = await serialPayment(() => setTimingState(id, plate, state, observationId ?? null));
      stateDraft = null;
      app.toast(`State set to ${state}${changed > 1 ? ` on ${changed} sightings` : ''}.`, 'success');
    } catch (error) {
      app.toast(`Not saved: ${(error as Error).message}`, 'error');
    }
    await load();
  };
  /** The make being corrected on the record; '' clears it. */
  let makeDraft: string | null = null;
  const saveMake = async (was: string, wasFrom: string) => {
    if (!scan || makeDraft === null) return;
    const make = canonicalOption(VEHICLE_MAKES, makeDraft.trim());
    const { plate, observationId } = scan;
    try {
      const changed = await serialPayment(() => setTimingMake(id, plate, make, observationId ?? null));
      void logDiag('make_set', { plate, scanId: id, from: was, source: wasFrom, to: make });
      makeDraft = null;
      app.toast(`${make ? `Make set to ${make}` : 'Make cleared'}${changed > 1 ? ` on ${changed} sightings` : ''}.`, 'success');
    } catch (error) {
      app.toast(`Not saved: ${(error as Error).message}`, 'error');
    }
    await load();
  };
  let delivery: OutboxItem[] = [];
  const load = async () => {
    const version = ++loadVersion;
    const s = await getScan(id);
    if (disposed || version !== loadVersion) return;
    if (!s) {
      app.toast('Record not found.', 'error');
      app.navigate('/', true);
      return;
    }
    const [currentList, timing, sightings, outbox, later] = await Promise.all([
      isNoList(s.listId) ? NO_LIST : isSharedHotList(s.listId) ? getSharedHotLists().then((all) => all.find((l) => l.id === s.listId)) : getList(s.listId),
      s.observationId ? getObservation(s.observationId) : undefined,
      s.observationId ? getScansForObservation(s.observationId) : [],
      getOutbox(),
      s.outcome === 'permit_unconfirmed' ? getLaterSightings(s) : [],
    ]);
    if (disposed || version !== loadVersion) return;
    // A corrected plate can join another car's timing: a make or state being typed was not for that one (review of #201).
    if (scan && (scan.plate !== s.plate || (scan.observationId ?? null) !== (s.observationId ?? null))) makeDraft = stateDraft = null;
    scan = s;
    if (alertDealtWith(s)) notices.drop(`alert:${s.id}`);
    list = currentList;
    observation = timing;
    timeline = sightings;
    since = later;
    delivery = outbox.filter((item) => (item.kind === 'scan' && item.id === s.id) ||
      (item.kind === 'observation' && item.id === s.observationId));
    app.update();
  };

  const verify = async () => {
    if (!scan) return;
    integrity = 'checking';
    app.update();
    const [hash, bin] = await Promise.all([
      sha256Hex(scan.image),
      scan.image.arrayBuffer().then((b) => {
        let s = '';
        const u = new Uint8Array(b);
        for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
        return s;
      }),
    ]);
    integrity = hash === scan.sha256 ? 'ok' : 'mismatch';
    try {
      exif = readExifSummary(bin);
    } catch {
      exif = null;
    }
    app.update();
  };

  const share = async () => {
    if (!scan) return;
    try {
      await shareFile(scan.image, evidenceFileName(scan.plate, scan.meta.capturedAt), `Evidence ${scan.plate}`);
    } catch (e) {
      app.toast(`Share failed: ${(e as Error).message}`, 'error');
    }
  };

  const remove = async () => {
    if (!scan) return;
    const isAnchor = observation?.firstScanId === scan.id;
    const ok = await app.confirm({
      title: 'Delete scan record?',
      body: isAnchor
        ? 'This is the first sighting for an active timing. Deleting it also closes that timing. This cannot be undone.'
        : 'The evidence image and metadata will be permanently deleted.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try { await deleteScan(scan.id); }
    catch (e) { return app.toast((e as Error).message, 'error'); }
    app.toast('Record deleted.', 'success');
    app.navigate(isNoList(scan.listId) || isSharedHotList(scan.listId) ? '/history' : `/list/${scan.listId}`, true);
  };

  /** WS3 2.6 (30h.1): manual payment check from the record, for any scan of an open timing. */
  let manualForm: PayForm | null = null;

  /* ───── Field report 22/12/2026: a permit added to a plate already scanned (permit-zone checks) ───── */
  let permitForm: FieldPermitForm | null = null;

  const hasPermitEvidence = (s: ScanRecord): boolean => s.image.size > 0 && s.captureMethod !== 'typed';
  /** A 728 can still be issued from this record: the zone's list is here and the scan is still current. */
  const permitSightingOpen = (s: ScanRecord): boolean => !s.observationId
    && (list?.type === 'permit_zone' || list?.type === 'timed') && canActOnPermitSighting(s, since, Date.now());

  /** A permit can be added here: a permit-zone check whose 728 flag is still open. */
  const canAddPermit = (s: ScanRecord): boolean => !!scanPermitZone(s, list) && !permitZoneFlagClosed(s);

  const closePermitForm = () => {
    if (permitForm?.photo) URL.revokeObjectURL(permitForm.photo.url);
    permitForm = null;
  };

  const openPermitForm = () => {
    const zone = scan ? scanPermitZone(scan, list) : null;
    if (!scan || !zone) return;
    closePermitForm();
    permitForm = emptyFieldPermitForm(scan.plate, { councilCode: zone.councilCode, rpa: zone.rpa });
    app.update();
  };

  const readPermitPhoto = async (file: File) => {
    const f = permitForm;
    if (!f || f.reading) return;
    if (f.photo) URL.revokeObjectURL(f.photo.url);
    permitForm = { ...f, photo: { file, url: URL.createObjectURL(file) }, reading: true, error: '' };
    app.update();
    try {
      const r = await recogniseText(resizeCanvas(await fileToCanvas(file), 2400));
      if (permitForm) permitForm = applyPermitRead(permitForm, readPermitText(r.text, permitForm.input.plate));
      if (!r.text.trim()) app.toast('No text found on the photo. Retake it closer, or fill in the form.', 'warn');
    } catch (e) {
      app.toast(`The permit could not be read: ${(e as Error).message}. Fill in the form.`, 'warn');
    } finally {
      if (permitForm) permitForm = { ...permitForm, reading: false, status: undefined };
      app.update();
    }
  };

  /** What the permit as entered means for this scan, at the scan's time. */
  const permitPreview = (f: FieldPermitForm): FieldPermitPreview => {
    const zone = scan ? scanPermitZone(scan, list) : null;
    if (!scan || !zone) return { kind: 'incomplete', why: 'This scan was not a permit-zone check.' };
    // Checked as at the scan, with the engine's expiry grace: a permit that has expired since can still cover it.
    const err = fieldPermitError(f.input, localDateString(Date.now()), { checkExpiry: false });
    if (err) return { kind: 'incomplete', why: err };
    const hit = findPermits(scan.plate, zone, fieldPermitList([fieldPermitFlag(f.input, Date.now(), scan.id)]), scan.meta.capturedAt)[0];
    if (hit && hit.validity === 'valid' && !hit.notYetValid && hit.scope === 'applies') return { kind: 'applies' };
    return { kind: 'not_here', why: hit?.notYetValid ? 'This permit had not started at the scan time: the vehicle stays unconfirmed.'
      : hit?.validity === 'expired' ? 'This permit had expired at the scan time: the vehicle stays unconfirmed.'
        : 'This permit does not cover this zone: the vehicle stays unconfirmed.' };
  };

  /** Save the permit for the plate and check this scan's zone status again with it held. */
  const savePermit = async () => {
    const f = permitForm;
    const cur = scan;
    const zone = cur ? scanPermitZone(cur, list) : null;
    if (!f || f.saving || f.reading || !cur || !zone) return;
    if (f.read?.plate === 'other') {
      permitForm = { ...f, error: `The permit shows ${f.read.otherPlates.join(', ')}, not ${f.input.plate}. A permit for another vehicle cannot be added to this one.` };
      app.update();
      return;
    }
    const existingTag = await getFlag(cur.key);
    const blocked = fieldPermitBlockedBy(existingTag);
    if (blocked) {
      permitForm = { ...f, error: `${cur.plate} is tagged as ${FLAG_LABEL[blocked].toLowerCase()}. That tag is changed in CommandMAPS; this permit cannot be added on the handset.` };
      app.update();
      return;
    }
    permitForm = { ...f, saving: true, error: '' };
    app.update();
    try {
      const at = Date.now();
      const photo = f.photo ? await addEvidencePhoto(f.photo.file, 'other', 'camera', at) : undefined;
      const { added: flag, hit, scan: saved } = await savePermitOnScan(cur, (fresh, tag) => permitToSave(tag, localDateString(at), {
        scan: fresh, zone, input: f.input, at, today: localDateString(at), officerNumber: officerNumber(app.settings.officerNumber), afterScan: true,
        extra: { ...(photo ? { photo } : {}), read: { filled: [...f.filled], changed: [...f.changed] }, plateOnPermit: f.read?.plate ?? 'not_read' },
      }));
      void logDiag('field_permit_saved', { plate: saved.plate, listId: saved.listId, scanId: saved.id, permitNo: saved.fieldPermit?.permitNo, types: flag.permit?.types ?? [], appliesHere: !!hit, afterScan: true, photo: !!photo });
      scan = saved;
      closePermitForm();
      app.toast(hit ? 'Permit added · this scan is now recorded as valid here.' : 'Permit added. It does not cover this zone at the scan time: the flag stands.', hit ? 'success' : 'warn');
    } catch (e) {
      if (permitForm) permitForm = { ...permitForm, error: `Not saved: ${(e as Error).message}` };
    } finally {
      if (permitForm) permitForm = { ...permitForm, saving: false };
      app.update();
    }
  };

  /** The permit-zone flag's dismissal or the permit added, with who and when (field report 22/12/2026). */
  const permitZoneNote = (s: ScanRecord): TemplateResult | typeof nothing => {
    const d = s.alertDismissal;
    const zoneDismissal = d && (d.reason === 'visitor_permit' || d.reason === 'rpa_displayed') ? d : null;
    const fp = s.fieldPermit;
    if (!zoneDismissal && !fp) return nothing;
    return html`<section class="card mt-3 text-sm" data-testid="record-permit-zone-note">
      ${zoneDismissal ? html`<p><span class="font-semibold">728 flag dismissed</span> · ${DISMISS_LABEL[zoneDismissal.reason]} · ${formatDateTime(zoneDismissal.at)}${zoneDismissal.officerNumber ? html` · officer <span class="font-plate">${zoneDismissal.officerNumber}</span>` : nothing}</p>
        ${zoneDismissal.permit?.permitNo ? html`<p class="mt-1">RPA <span class="font-plate">${zoneDismissal.permit.permitNo}</span>${zoneDismissal.permit.area ? html` · area <span class="font-plate">${zoneDismissal.permit.area}</span>` : nothing}${zoneDismissal.permit.validTo ? html` · valid to ${zoneDismissal.permit.validTo}` : nothing}</p>` : nothing}` : nothing}
      ${fp && !zoneDismissal ? html`<p><span class="font-semibold">Permit added</span> <span class="font-plate">${fp.permitNo}</span> · ${fp.afterScan ? 'after the scan' : 'at the vehicle'} · ${formatDateTime(fp.addedAt)}${fp.officerNumber ? html` · officer <span class="font-plate">${fp.officerNumber}</span>` : nothing}</p>` : nothing}
      ${fp?.details ? html`<p class="mt-1 text-neutral-700" data-testid="record-permit-details">${fp.details.types.join(' + ')}${fp.details.area ? html` · area <span class="font-plate">${fp.details.area}</span>` : nothing}${fp.details.street ? ` · ${fp.details.street}` : ''} · ${fp.details.council} · valid ${fp.details.validFrom ?? 'any time'} to ${fp.details.validTo}</p>` : nothing}
    </section>`;
  };
  let manualBusy = false;
  const canRecordManual = (s: ScanRecord): boolean =>
    !!observation && observation.status === 'active' && (!s.infringement || s.infringement.status === 'cancelled')
    && (observation.paymentOnly === true || paymentRefs(s.meta.payment).length > 0);

  const saveManual = async () => {
    if (!scan || !manualForm || manualBusy) return;
    const cur = scan;
    const built = buildManualCheck(manualForm, cur.meta.capturedAt, officerNumber(app.settings.officerNumber));
    if ('error' in built) { manualForm = { ...manualForm, error: built.error }; app.update(); return; }
    manualBusy = true;
    app.update();
    try {
      const out = await serialPayment(async () => {
        const stored = (await getScan(cur.id)) ?? cur;
        if (stored.key !== cur.key) throw new Error('the plate on this record was changed.');
        const next: ScanRecord = { ...stored, ...withManual(stored, built, capturePlace(stored.meta)) };
        const o = stored.observationId ? await getObservation(stored.observationId) : undefined;
        const others = o ? (await getScansForObservation(o.id)).filter((x) => x.id !== next.id) : [];
        const obs = o ? { ...o, payment: timingPaymentFromScans([...others, next], o.firstScanId) } : undefined;
        await saveScan(next, obs);
        return { next, obs };
      });
      scan = out.next;
      if (out.obs) observation = out.obs;
      timeline = timeline.map((t) => (t.id === out.next.id ? out.next : t));
      manualForm = null;
      app.toast(out.next.paymentConflict ? 'Results disagree · choose one.' : 'Manual check saved.', out.next.paymentConflict ? 'warn' : 'success');
    } catch (e) {
      app.toast(`Save failed: ${(e as Error).message}`, 'error');
    }
    manualBusy = false;
    app.update();
  };

  /** 30j.4 from the record: approve one of two disagreeing payment results. */
  const approvePayment = async (method: 'lookup' | 'manual') => {
    if (!scan) return;
    try {
      const cur = scan;
      const { next, obs } = await serialPayment(async () => {
        const stored = (await getScan(cur.id)) ?? cur;
        const next: ScanRecord = { ...stored, ...approve(stored, method, officerNumber(app.settings.officerNumber), Date.now()) };
        const o = stored.observationId ? await getObservation(stored.observationId) : undefined;
        const others = o ? (await getScansForObservation(o.id)).filter((x) => x.id !== next.id) : [];
        const obs = o ? { ...o, payment: timingPaymentFromScans([...others, next], o.firstScanId) } : undefined;
        await saveScan(next, obs);
        return { next, obs };
      });
      scan = next;
      if (obs) observation = obs;
      timeline = timeline.map((t) => (t.id === next.id ? next : t));
      app.toast('Payment result approved.', 'success');
    } catch (e) {
      app.toast(`Save failed: ${(e as Error).message}`, 'error');
    }
    app.update();
  };

  const endTiming = async () => {
    const timingId = observation?.id;
    if (!timingId || observation?.status !== 'active') return;
    const ok = await app.confirm({
      title: 'Stop timing this vehicle?',
      body: 'Use when the vehicle has left or moved. Scan records are kept.',
      confirmLabel: 'Stop timing',
    });
    if (!ok) return;
    const closed = await serialPayment(async () => {
      const timing = await getObservation(timingId);
      if (!timing || timing.status !== 'active' || timing.lastScanId !== id) return false;
      await putObservation({ ...timing, status: 'reset', closedAt: Date.now() });
      return true;
    });
    await load();
    if (!closed) return;
    app.toast('Timing stopped.', 'success');
  };

  /**
   * The stored sighting and the infringement it can still be issued for now, read afresh: 701, 702 or
   * 621 on its timing, 728 on the permit-zone scan itself.
   */
  type Current = { sighting: ScanRecord; offer: RecordedPaymentOffer; evidence: boolean } & (
    | { kind: 'timing'; timing: Observation; first?: ScanRecord; permits: ReturnType<typeof recordedPermitCheck>; tag: Pick<ReturnType<typeof recordedTagCheck>, 'stop' | 'ask'> }
    | { kind: 'permit'; tag: PlateFlag | undefined; zone: PermitZoneList; held: ReturnType<typeof findPermits> });
  const currentSighting = async (): Promise<Current | undefined> => {
    const sighting = await getScan(id);
    if (!sighting) return;
    const now = Date.now();
    if (!sighting.observationId) {
      const [kerb, later, allow, flags] = await Promise.all([getList(sighting.listId), getLaterSightings(sighting), getAllowLists(), getFlags()]);
      const zone = scanPermitZone(sighting, kerb);
      if (!zone || !canActOnPermitSighting(sighting, later, now)) return;
      return {
        kind: 'permit', sighting, zone, tag: zoneTag(flags, sighting.key, zone, sighting.meta.capturedAt), offer: permitZoneOffer(sighting.meta.capturedAt), evidence: hasPermitEvidence(sighting),
        held: findPermits(sighting.plate, zone, [...allow, ...fieldPermitList(flags)], sighting.meta.capturedAt),
      };
    }
    const [stored, sightings, kerb, allow, flags] = await Promise.all([
      getObservation(sighting.observationId), getScansForObservation(sighting.observationId), getList(sighting.listId), getAllowLists(), getFlags(),
    ]);
    if (!stored || !canActOnSighting(sighting, stored, now)) return;
    const recorded = recordedOffer(sighting, stored, sightings);
    if (!recorded) return;
    const first = sightings.find((row) => row.id === stored.firstScanId);
    const { timing, offer, ...tag } = kerb?.type !== 'timed' ? { timing: stored, offer: recorded }
      : recordedTagCheck({ scan: sighting, timing: stored, list: kerb, flags, offer: recorded, sightings, ...(first ? { first } : {}) });
    // Past the time limit a payment offence gives way to the overstay, which needs a scan of its own.
    if (offer.code === '702' && !timing.paymentOnly && now >= allowanceEnd(timing)) return;
    const permits = kerb?.type !== 'timed' ? { ask: [] } : recordedPermitCheck({
      scan: sighting, timing, list: kerb, allowLists: [...allow, ...fieldPermitList(flags)], offence: offer.code, ...(first ? { first } : {}),
      // Without the street directory an address with no point of its own is the officer's to check.
      atAddress: (h) => resolvePermitAddress({ address: h.entry.address, council: h.entry.council?.code, list: kerb, directory: null, fix: sighting.meta.location, ageMs: sighting.meta.locationAgeMs }).status === 'at_address',
    });
    return { kind: 'timing', sighting, timing, permits, tag, offer, evidence: hasRecordedPaymentEvidence(sighting, offer, first), ...(first ? { first } : {}) };
  };

  /** Hot-list entries, as they read then, answered on this page: should the log not have been written. */
  const hotAnswered = new Set<string>();
  /**
   * An exact hot-list entry this officer has not answered since the sighting (it can arrive after the
   * scan): the blocking safety pop-up opens and the issue stops there. Going on is a new tap, as SAFE
   * & CLEAR means the officer has left the vehicle.
   */
  const hotWarning = async (sighting: ScanRecord): Promise<boolean> => {
    const { capturedAt, location: fix } = sighting.meta;
    const hits = findHotHits(sighting.plate, await getHotLists()).filter((hit) => hit.strength === 'exact' && !hotAnswered.has(JSON.stringify(hit.entry)));
    const log = await Promise.all(hits.map((hit) => getHotEventsForEntry(hit.entry.id).catch(() => [])));
    const fresh = hits.filter((hit, i) => !hotWarningAnswered(hit.entry, log[i]!, capturedAt, currentOfficer()));
    if (!fresh.length) return false;
    void openHotAlert({
      hits: fresh.map((hit) => ({ list: hit.list, entry: hit.entry, scanId: sighting.id })), at: capturedAt,
      location: fix ? { lat: fix.latitude, lng: fix.longitude, accuracyM: fix.accuracy } : null,
      where: { listId: sighting.listId, listName: list?.name ?? '' },
    }).then(() => { for (const hit of fresh) hotAnswered.add(JSON.stringify(hit.entry)); });
    return true;
  };

  const permitKey = (h: ReturnType<typeof findPermits>[number]) => JSON.stringify([h.list.id, h.entry]);
  /** Permits the officer has said do not exempt this sighting. */
  const permitsDeclined = new Set<string>();
  /** Tags the officer has checked the vehicle for, as they read then. */
  const tagsAnswered = new Set<string>();
  const tagKey = (f: PlateFlag) => JSON.stringify([f.kind, f.createdAt, f.confirmedDay]);

  const openHandoff = async () => {
    if (issuing || handoff || positionAsk || !canIssueInfringement()) return;
    const current = await currentSighting();
    if (!current?.evidence) { await load(); return; }
    if (disposed || await hotWarning(current.sighting) || disposed) return;
    let checkedAt = 0;
    if (current.kind === 'timing') {
      const { stop, ask } = current.tag;
      if (stop) { app.toast(`${FLAG_LABEL[stop.kind]} · confirmed that day. Check the vehicle.`, 'warn'); return; }
      if (ask && !tagsAnswered.has(tagKey(ask.flag))) {
        const emergency = ask.flag.kind === 'emergency';
        const displayed = ask.stands && ask.longer;
        const answer = await app.choose({
          title: `Tagged: ${FLAG_LABEL[ask.flag.kind]}`,
          body: displayed ? 'Is the permit displayed? It doubles the time allowed; the offence stands either way.' : ask.stands ? 'The offence stands even with the permit displayed.' : emergency ? 'Check whether it is one.' : 'Check the vehicle for a displayed permit.',
          confirmLabel: displayed ? 'Not displayed' : ask.stands ? 'Continue' : emergency ? 'Not an emergency vehicle' : 'No permit displayed',
          ...(displayed ? { otherLabel: 'Displayed' } : {}),
        });
        if (!answer || disposed) return;
        if (answer === 'other') {
          await answerDisplayed(ask.flag, current.sighting.plate, current.offer.code);
          return;
        }
        tagsAnswered.add(tagKey(ask.flag));
      }
      if (current.permits.exempt) { app.toast('A valid permit is now held for this plate · check the vehicle.', 'warn'); return; }
      // Each one is put to the officer: turning one down says nothing about the next.
      for (const h of current.permits.ask) {
        if (permitsDeclined.has(permitKey(h))) continue;
        const what = [h.basis, h.entry.permitNo].filter(Boolean).join(' ') || 'Permit';
        if (!await app.confirm({ title: 'Permit on record', body: `${what} · ${h.list.name}. Check whether it covers this vehicle here.`, confirmLabel: 'Not exempt here' })) return;
        permitsDeclined.add(permitKey(h));
        if (disposed) return;
      }
    }
    if (current.kind === 'permit') {
      // A permit put on the lists or added since the scan settles it.
      if (applyingPermit(current.held)) { app.toast('A valid permit is now held for this plate · check the vehicle.', 'warn'); return; }
      // Away from the alert, the officer says the vehicle was looked at: the time goes on the hand-off.
      if (!await app.confirm({ title: 'No permit displayed?', body: current.tag ? zoneTagText(current.tag) : 'Check the windscreen for a resident or visitor permit first.', confirmLabel: 'No permit displayed' })) return;
      checkedAt = Date.now();
      if (current.tag) tagsAnswered.add(tagKey(current.tag));
      if (disposed) return;
    }
    // As on the scan screen: an overstay goes on only after "Same position?" → Yes.
    if (current.kind === 'timing' && needsPositionCheck(current.sighting)) {
      positionAsk = current.offer;
      app.update();
      return;
    }
    const key = plateKey(current.sighting.plate);
    const [hotLists, permits] = await Promise.all([getHotLists(), getAllowLists()]);
    if (disposed || issuing || handoff) return;
    const exact = hotLists.flatMap((row) => row.entries).find((entry) => entry.key === key)
      ?? permits.flatMap((row) => row.entries).find((entry) => entry.key === key);
    // As on the scan screen (owner 09/12/2026): an exact entry wins, the sighting's read make,
    // colour and state fill the gaps, a blank registration type starts as Private.
    const start = handoffVehicleFrom(exact as Partial<VehicleDetails> | undefined, sightingVehicle(current.sighting, current.kind === 'timing' ? current.first : undefined));
    handoff = { offer: current.offer, plate: current.sighting.plate, vehicle: start.vehicle, second: '', fromScan: start.fromScan, checkedAt, ...(current.kind === 'timing' ? { limitMinutes: current.timing.limitMinutes } : {}) };
    void logAudit('infringement_offer', { view: 'record', plate: current.sighting.plate, scanId: current.sighting.id, observationId: current.kind === 'timing' ? current.timing.id : undefined, listId: current.sighting.listId, offence: current.offer.code, basis: current.offer.basis, variant: current.offer.internalVariant, fromScan: handoff.fromScan });
    app.update();
  };

  /**
   * The tag's permit is displayed: as on the scan screen the answer is kept on the sighting and the tag
   * confirmed for the day, then the offence is worked out again on the longer time.
   */
  const answerDisplayed = async (flag: PlateFlag, plate: string, code: string) => {
    try {
      const saved = await serialPayment(async () => {
        const current = await currentSighting();
        if (current?.kind !== 'timing' || current.offer.code !== code || current.sighting.plate !== plate) return false;
        await saveScan({ ...current.sighting, flagCheck: { kind: flag.kind, result: 'confirmed' } });
        await putConfirmedFlag(confirmFlag(flag, current.sighting.meta.capturedAt));
        return true;
      });
      await load();
      if (saved) await openHandoff();
      else app.toast('Sighting changed · review card.', 'warn');
    } catch (e) {
      app.toast(`Not saved: ${(e as Error).message}`, 'error');
    }
  };

  /** The answer is kept on the overstay record (evidence and hand-off), as on the scan screen. */
  const answerPosition = async (same: boolean) => {
    const offer = positionAsk;
    positionAsk = null;
    app.update();
    if (!offer) return;
    try {
      const saved = await serialPayment(async () => {
        const current = await currentSighting();
        if (current?.offer.code !== offer.code) return false;
        await saveScan({ ...current.sighting, positionCheck: { answer: same ? 'same' : 'moved', at: Date.now() } });
        void logDiag('position_check', { view: 'record', plate: current.sighting.plate, listId: current.sighting.listId, scanId: id, samePosition: same, offence: offer.code });
        return true;
      });
      await load();
      if (!saved) app.toast('Sighting changed · review card.', 'warn');
      else if (same) await openHandoff();
      else app.toast('Moved position · no infringement.', 'info');
    } catch (e) {
      app.toast(`Not saved: ${(e as Error).message}`, 'error');
    }
  };

  const startInfringement = async () => {
    const entry = handoff;
    const start = host()?.startInfringement;
    if (issuing || !start || !entry || !vehicleComplete(entry.vehicle) || plateReentry(entry.plate, entry.second) !== 'match') {
      const missing = Object.entries({ busy: issuing, host: !start, offer: !entry, vehicle: !!entry && !vehicleComplete(entry.vehicle), plateSecond: !!entry && plateReentry(entry.plate, entry.second) !== 'match' }).filter(([, m]) => m).map(([k]) => k);
      void logAudit('infringement_error', { view: 'record', plate: entry?.plate, scanId: id, stage: 'prepare', message: 'not ready', missing });
      return;
    }
    issuing = true;
    handoff = null;
    app.update();
    const ids = { view: 'record', plate: entry.plate, scanId: id };
    let handoffId: string | undefined;
    let issuedNumber: string | undefined;
    let stage: 'prepare' | 'wizard' | 'store' = 'prepare';
    try {
      const current = await serialPayment(currentSighting);
      if (!current || current.sighting.plate !== entry.plate || current.offer.code !== entry.offer.code || current.offer.timeFrom !== entry.offer.timeFrom
        || current.offer.internalVariant !== entry.offer.internalVariant || current.offer.basis !== entry.offer.basis
        || (current.kind === 'timing' && current.timing.limitMinutes !== entry.limitMinutes)
        || !current.evidence) {
        void logAudit('infringement_error', { ...ids, stage, message: 'sighting changed' });
        app.toast('Sighting changed · review card.', 'warn');
        return;
      }
      if (await hotWarning(current.sighting)) return;
      // A tag that arrived while the form was open has not been checked at the vehicle.
      const unchecked = current.kind === 'permit' ? current.tag : current.tag.ask?.flag;
      if (unchecked && !tagsAnswered.has(tagKey(unchecked))) { app.toast('Vehicle now tagged · review card.', 'warn'); return; }
      if (current.kind === 'timing') {
        if (current.tag.stop) throw new Error(`${FLAG_LABEL[current.tag.stop.kind]} · confirmed that day. Check the vehicle again.`);
        if (current.permits.exempt) throw new Error('A valid permit is now held for this plate. Check the vehicle again.');
        if (current.permits.ask.some((h) => !permitsDeclined.has(permitKey(h)))) { app.toast('Sighting changed · review card.', 'warn'); return; }
      }
      const currentList = await getList(current.sighting.listId);
      if (disposed) return;
      const shared = {
        handoffId: crypto.randomUUID(), scan: current.sighting, officerNumber: officerNumber(app.settings.officerNumber),
        device: navigator.userAgent, vehicle: entry.vehicle, plateSecondEntry: { plate: entry.second, at: Date.now() },
      };
      let payload: InfringementHandoff;
      if (current.kind === 'permit') {
        if (applyingPermit(current.held)) throw new Error('A valid permit for this zone is now held for this plate. Check the vehicle again.');
        if (currentList?.type !== 'permit_zone' && currentList?.type !== 'timed') return;
        payload = buildPermitZoneHandoff({
          ...shared, list: currentList, zone: { councilCode: current.zone.councilCode, rpa: current.zone.rpa },
          permitsOnRecord: current.held.length, checkedAt: entry.checkedAt,
        });
      } else {
        if (currentList?.type !== 'timed') return;
        payload = buildHandoff({
          ...shared, list: currentList, observation: current.timing, firstScan: current.first,
          offer: current.offer, paymentEvidence: current.offer.paymentEvidence,
        });
      }
      handoffId = payload.handoffId;
      // Before the wizard: no number is allocated for a hand-off the host would reject.
      await assertHostAcceptsHandoff(host(), payload);
      void logAudit('infringement_start', { ...ids, handoffId, observationId: current.kind === 'timing' ? current.timing.id : undefined, listId: current.sighting.listId, offence: current.offer.code, basis: current.offer.basis, variant: current.offer.internalVariant, officerNumber: payload.officerNumber, vehicle: entry.vehicle });
      stage = 'wizard';
      const startedAt = Date.now();
      const result: InfringementResult = await start(payload);
      void logAudit('infringement_result', { ...ids, handoffId, status: result.status, number: result.number, offenceCode: result.offenceCode, offenceOverridden: !!result.offenceCode && result.offenceCode !== current.offer.code, sync: result.sync, ms: Date.now() - startedAt });
      if (!result.number) return;
      issuedNumber = result.number;
      stage = 'store';
      await serialPayment(async () => {
        const fresh = await getScan(id);
        if (fresh?.infringement?.number === result.number) return;
        if (!fresh || fresh.plate !== entry.plate || (fresh.infringement && fresh.infringement.status !== 'cancelled')) throw new Error(notAttached(result.number!));
        if (current.kind === 'permit') { await saveScan(applyPermitZoneResult(fresh, payload, result)); return; }
        const timing = await getObservation(current.timing.id);
        const out = applyInfringementResult({ scan: fresh, observation: timing ? timingAsIssued(timing, current.timing) : current.timing, handoff: payload, result });
        await saveScan(out.scan, result.status === 'issued' && timing?.status === 'active' && timing.lastScanId === id ? out.observation : undefined);
      });
      hasBundle = !!(await getBundle(result.number))?.record;
      await loadService(result.number);
    } catch (error) {
      void logAudit('infringement_error', { ...ids, handoffId, number: issuedNumber, stage, message: (error as Error).message });
      app.toast(`${stage === 'store' ? 'Infringement result not saved to this sighting' : 'Infringement not started'}: ${(error as Error).message}`, 'error');
    } finally {
      issuing = false;
      await load();
    }
  };

  const dismissPayment = async () => {
    if (issuing || handoff) return;
    const ok = await app.confirm({ title: 'Dismiss payment alert?', body: 'Parking timing will continue.', confirmLabel: 'Dismiss' });
    if (!ok) return;
    await serialPayment(async () => {
      const current = await currentSighting();
      if (current?.offer.code === '702') await saveScan({ ...current.sighting, paymentAlertDismissedAt: Date.now() });
    });
    await load();
  };

  const row = (label: string, value: TemplateResult | string) => html`<dt class="text-neutral-600">${label}</dt><dd class="min-w-0 wrap-anywhere">${value}</dd>`;

  return {
    async mount() {
      await load();
      if (disposed) return;
      if (scan) scanMap.setScans([scan]);
      ticker = window.setInterval(() => {
        if ((observation?.status === 'active' || (scan && permitSightingOpen(scan))) && !document.hidden) app.update();
      }, 1000);
      hasBundle = !!(scan?.infringement && (await getBundle(scan.infringement.number))?.record);
      if (scan?.infringement) await loadService(scan.infringement.number);
      if (disposed) return;
      // A late payment lookup can change the card's offer and timing.
      unsubBackend = onBackendChange(() => {
        if (!lifecycle && !issuing) void load();
      });
      app.update();
    },
    unmount: () => {
      disposed = true;
      window.clearInterval(ticker);
      unsubBackend?.();
      viewer.close();
      scanMap.close();
      urls.revokeAll();
    },
    render() {
      if (!scan) return html`${header({ title: 'Loading…', back: () => app.back() })}`;
      const s = scan;
      const loc = s.meta.location;
      const related = timeline.flatMap((record, index) => record.id !== s.id ? [{ record, number: index + 1 }] : []);
      const first = timeline.find((record) => record.id === observation?.firstScanId) ?? s;
      const offer = observation ? recordedOffer(s, observation, timeline) : null;
      /** 31h.2: a scan with an issued infringement cannot be edited or deleted (IR-23). */
      const locked = !!s.infringement && s.infringement.status !== 'cancelled';
      const evidence = !!offer && hasRecordedPaymentEvidence(s, offer, first);
      // Owner 31/12/2026: a card with something to do comes first, its button in view without scrolling.
      const actionFirst = !!observation && canActOnSighting(s, observation, Date.now());
      const sightingCard = observation ? recordSightingCard({
            scan: s, timing: observation, now: Date.now(),
            restriction: first.meta.restriction ?? (list?.type === 'timed' ? list.restrictions.find((row) => row.id === observation?.restrictionId) : undefined),
            photo: first.thumb.size ? urls.get(first.thumb) : undefined,
            offer,
            canIssue: !issuing && list?.type === 'timed' && canIssueInfringement() && evidence,
            needsEvidence: !!offer && !evidence,
            rescan: list?.type === 'timed' && !isPlaceholderList(list) ? () => app.navigate(`/scan/${s.listId}`) : undefined,
            vehicleLeft: () => void endTiming(), issue: () => void openHandoff(), dismiss: () => void dismissPayment(),
          }) : nothing;
      const permitOpen = permitSightingOpen(s);
      const permitCard = permitOpen ? recordPermitCard({
        scan: s, offer: permitZoneOffer(s.meta.capturedAt), canIssue: !issuing && canIssueInfringement() && hasPermitEvidence(s), needsEvidence: !hasPermitEvidence(s),
        issue: () => void openHandoff(), addPermit: () => openPermitForm(),
      }) : nothing;
      return html`${header({
          title: s.plate,
          subtitle: list ? list.name : 'Scan record',
          back: () => app.back(isNoList(s.listId) || isSharedHotList(s.listId) ? '/history' : `/list/${s.listId}`),
          actions: s.image.size ? html`<button type="button" class="btn-chrome" aria-label="Share evidence" @click=${share}>${icon('share')}</button>` : undefined,
        })}
        ${page(html`
          ${actionFirst ? sightingCard : nothing}
          ${permitCard}
          <div class="grid items-start gap-3 md:grid-cols-2">
            ${s.image.size ? html`<button type="button" class="block min-w-0 rounded-md focus-visible:outline-2 focus-visible:outline-primary" aria-label="Open evidence image" aria-haspopup="dialog"
                data-testid="open-evidence-viewer" @click=${() => viewer.open(urls.get(s.image), `Evidence photo for ${s.plate}`)}>
                <img src=${urls.get(s.image)} alt="" class="w-full rounded-md border border-neutral-200 bg-black" />
              </button>`
              : html`<p class="card text-sm text-neutral-600">Typed sighting · no photo captured</p>`}
            ${loc ? scanMap.render() : nothing}
          </div>
          <div class="mt-3 flex flex-wrap items-center gap-2">${observation || permitOpen ? nothing : plateBadge(s.plate, 'lg')}${outcomeChip(s.outcome, s, sightingExpired(s, observation, Date.now()))}<time class="text-xs text-neutral-600">${formatStamp(s.meta.capturedAt)}</time>${s.corrected ? html`<span class="chip border-neutral-300 bg-surface text-xs text-neutral-700">${icon('edit', 'h-3.5 w-3.5')} OCR corrected</span>` : nothing}</div>
          ${actionFirst ? nothing : sightingCard}
          ${isConfigured() && delivery.length ? html`<section class="card mt-3 text-sm" aria-label="Delivery status"><ul class="grid gap-1">
            ${delivery.map((item) => html`<li>${item.kind === 'scan' ? 'Scan' : 'Timing'} · ${item.rejected ? 'Rejected' : 'Pending sync'}${item.lastError ? ` · ${item.lastError}` : ''}</li>`)}
          </ul></section>` : nothing}
          ${paymentRecord(timeline.length ? timeline : [s], s.id, urls, observation)}
          ${s.paymentConflict && s.payment && s.paymentAlt && !locked
            ? html`<section class="card mt-3 text-sm" data-testid="record-payment-approval">
                ${banner('alert', 'Payment results disagree', html`Check plate <span class="font-plate">${s.plate}</span>, then choose.`)}
                <div class="mt-2 grid grid-cols-2 gap-2">
                  ${[s.payment, s.paymentAlt].map((p) => html`<button type="button" class="btn-secondary" data-testid="record-pay-approve" data-method=${p.method ?? 'manual'} @click=${() => void approvePayment(p.method ?? 'manual')}>Use ${p.method === 'lookup' ? 'lookup' : 'manual check'}: ${p.status === 'paid' ? `paid to ${p.paidTo !== undefined ? hm(p.paidTo) : '—'}` : 'no payment'}</button>`)}
                </div>
              </section>`
            : nothing}
          ${canRecordManual(s)
            ? manualForm
              ? html`<div class="mt-3">${paymentCheckForm({ form: manualForm, payment: s.meta.payment, code: observation?.restrictionCode, busy: manualBusy, onChange: (f) => { manualForm = f; app.update(); }, onSave: () => void saveManual(), onCancel: () => { manualForm = null; app.update(); } })}</div>`
              : html`<button type="button" class="btn-secondary mt-3 w-full" data-testid="record-manual-open" @click=${() => { manualForm = emptyPayForm(); app.update(); }}>${icon('edit')} Record manual check</button>`
            : nothing}
          ${lookalikeCard(s, observation?.firstScanId === s.id ? timeline.filter((t) => observation?.linkedScanIds?.includes(t.id)) : [])}
          ${s.infringement ? infringementRecord(s, html`${serviceBlock(s)}${lifecycleActions(s)}`) : nothing}
          ${stateCard(s, first, locked)}
          ${locked ? nothing : makeCard(s, first)}
          ${permitZoneNote(s)}
          ${!locked && !permitOpen && canAddPermit(s)
            ? html`<button type="button" class="btn-secondary mt-3 w-full" data-testid="record-add-permit" @click=${() => openPermitForm()}>${icon('plus')} Add permit</button>`
            : nothing}
          ${permitForm ? fieldPermitSheet({
            form: permitForm, preview: permitPreview(permitForm), heading: { pill: 'Add permit after scan', title: 'Add the permit' },
            onPhoto: (file) => void readPermitPhoto(file),
            onEdit: (patch) => { if (permitForm) { permitForm = editFieldPermit(permitForm, patch); app.update(); } },
            onSave: () => void savePermit(),
            onCancel: () => { closePermitForm(); app.update(); },
          }) : nothing}
          ${locked
            ? html`<p class="mt-3 text-sm text-neutral-700" data-testid="record-locked">${icon('lock', 'h-4 w-4 inline')} Evidence locked: an infringement was issued from this scan, so the plate cannot be edited or the record deleted.</p>`
            : draft === null
            ? html`<button type="button" class="btn-secondary mt-3 w-full" @click=${() => { draft = s.plate; draftError = ''; app.update(); }}>${icon('edit')} Edit plate</button>`
            : html`<form class="card mt-3" @submit=${async (event: Event) => { event.preventDefault(); await saveDraft(); }}>
                <label for="edit-plate" class="field-label">Corrected plate</label>
                <input id="edit-plate" class="field text-center font-plate text-2xl font-bold tracking-[0.2em] uppercase" maxlength="10" autocomplete="off" autocapitalize="characters" spellcheck="false"
                  .value=${draft} @input=${(e: Event) => (draft = (e.target as HTMLInputElement).value)} />
                ${draftError ? html`<div class="mt-3">${banner('alert', 'Could not save the corrected plate', draftError)}</div>` : nothing}
                <div class="mt-3 grid grid-cols-2 gap-3">
                  <button type="button" class="btn-secondary" @click=${() => { draft = null; draftError = ''; app.update(); }}>Cancel</button>
                  <button type="submit" class="btn-primary">${icon('check')} Save and recheck</button>
                </div>
              </form>`}
          ${near.length
            ? nearMatchSheet({
                imageUrl: urls.get(s.thumb),
                plate: normalisePlate(draft ?? ''),
                suggestions: near,
                onEdit: () => { near = []; app.update(); },
                onNotMatch: () => void saveDraft(true),
              })
            : nothing}
          ${s.amendmentResult
            ? html`<div class="mt-3">${banner('pending', 'Rechecked after plate correction', html`${s.amendmentResult.replaceAll('_', ' ')}${s.amendmentMatches?.length ? html` · <span class="font-plate">${s.amendmentMatches.join(', ')}</span>` : nothing}`)}</div>`
            : nothing}
          ${s.plateCorrections?.length || s.revisions?.length ? html`<section class="card mt-3">
            <h2 class="section-title">Plate correction history</h2>
            <ul class="grid gap-1 text-sm">${s.plateCorrections?.map((r) => html`<li><span class="font-plate font-semibold">${r.from} → ${r.to}</span> · ${formatDateTime(r.at)}</li>`)
              ?? s.revisions?.map((r) => html`<li><span class="font-plate font-semibold">${r.plate}</span> · ${r.outcome.replaceAll('_', ' ')} · ${formatDateTime(r.at)}</li>`)}</ul>
          </section>` : nothing}

          ${related.length ? html`<details class="card mt-3">
            <summary class="cursor-pointer font-semibold">Other sightings (${related.length})</summary>
                <ol class="mt-3 grid grid-cols-1 gap-2">
                  ${related.map(
                    ({ record: t, number }) => html`<li>
                      <a href="#/record/${t.id}" class="flex items-center gap-3 rounded-md p-2">
                        <img src=${urls.get(t.thumb)} alt="" class="h-12 w-16 rounded-md object-cover" />
                        <div class="min-w-0 flex-1 text-sm">
                          <p class="font-semibold">Scan ${number} · <span class="font-plate">${formatClock(t.meta.capturedAt)}</span></p>
                          <div class="mt-1 flex flex-wrap gap-1">${outcomeChip(t.outcome, t, sightingExpired(t, observation, Date.now()))}${sameVehicleLink(t.lookalikes) ? lookalikeChip() : nothing}</div>
                        </div>
                      </a>
                    </li>`,
                  )}
                </ol>
          </details>` : nothing}

          <section class="card mt-4">
            <details>
            <summary class="cursor-pointer font-semibold">Capture metadata</summary>
            <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              ${paymentLines(s.meta.payment).map(line => row('Paid parking', line))}
              ${row('Device time', html`<span class="font-plate">${formatStamp(s.meta.capturedAt)}</span>`)}
              ${row('ISO 8601', html`<span class="font-plate text-xs">${s.meta.capturedAtLocal}</span>`)}
              ${row('UTC', html`<span class="font-plate">${new Date(s.meta.capturedAt).toISOString()}</span>`)}
              ${row('Time zone', s.meta.timeZone)}
              ${s.meta.section ? row('Part of kerb', `${s.meta.section.inside ? 'In' : 'Outside'}: ${s.meta.section.name} · ${s.meta.section.by === 'officer' ? 'confirmed by officer' : 'by GPS'}`) : nothing}
              ${loc
                ? html`${row('Lat, lng', html`<a class="link font-plate" href=${googleMapUrl(loc)} target="_blank" rel="noopener noreferrer">${formatLatLng(loc)}</a>`)}
                  ${row('Accuracy', `±${loc.accuracy.toFixed(1)} m`)}
                  ${loc.altitude !== null ? row('Altitude', `${loc.altitude.toFixed(1)} m${loc.altitudeAccuracy !== null ? ` ±${loc.altitudeAccuracy.toFixed(1)}` : ''}`) : nothing}
                  ${loc.heading !== null ? row('Heading', `${loc.heading.toFixed(0)}°`) : nothing}
                  ${loc.speed !== null ? row('Speed', `${(loc.speed * 3.6).toFixed(1)} km/h`) : nothing}
                  ${row('Fix age', s.meta.locationAgeMs !== null ? `${(s.meta.locationAgeMs / 1000).toFixed(1)} s` : '—')}`
                : row('Location', html`<span class="inline-flex items-center gap-1 font-semibold text-alert-strong">${icon('alert', 'h-4 w-4')} Unavailable</span>`)}
              ${row('OCR', describeOcr(s))}
              ${row('SHA-256', html`<span class="font-plate text-xs">${s.sha256}</span>`)}
            </dl>
            </details>
            <button type="button" class="btn-secondary mt-3 w-full" @click=${verify} ?disabled=${integrity === 'checking'}>${icon('shield')} Verify image integrity & EXIF</button>
            ${integrity === 'ok'
              ? html`<div class="mt-3">${banner('active', 'Image hash matches the value recorded at capture.', undefined, 'integrity-ok')}</div>`
              : integrity === 'mismatch'
                ? html`<div class="mt-3">${banner('alert', 'Hash mismatch — image differs from capture.', 'Do not rely on this image as evidence.', 'integrity-mismatch')}</div>`
                : nothing}
            ${exif
              ? html`<p class="mt-1 text-xs text-neutral-600">EXIF: DateTimeOriginal ${exif.dateTimeOriginal ?? '—'} ${exif.offset ?? ''} · GPS ${exif.lat !== undefined ? `${exif.lat.toFixed(6)}, ${exif.lng?.toFixed(6)}` : 'none'}${exif.accuracy !== undefined ? ` ±${exif.accuracy} m` : ''}</p>`
              : nothing}
          </section>

          <div class="mt-4 grid grid-cols-2 gap-3">
            <button type="button" class="btn-secondary" @click=${share}>${icon('share')} Share / save</button>
            <button type="button" class="btn-secondary" ?disabled=${locked} @click=${remove}>${icon('trash')} Delete</button>
          </div>
        `)}
        ${viewer.render()}
        ${positionAsk ? positionCheckSheet({ offer: positionAsk, onAnswer: (same) => void answerPosition(same), onClose: () => { positionAsk = null; app.update(); } }) : nothing}
        ${handoff ? infringementHandoffSheet({
          first: handoff.plate, offer: handoff.offer, handoffVehicle: handoff.vehicle, plateSecond: handoff.second, fromScan: handoff.fromScan,
          onVehicle: (patch) => { if (handoff) handoff.vehicle = { ...handoff.vehicle, ...patch }; app.update(); },
          onPlate: (plate) => { if (handoff) handoff.second = plate; app.update(); },
          onStart: () => void startInfringement(),
          onCancel: () => {
            void logAudit('infringement_declined', { view: 'record', plate: handoff?.plate, scanId: id, offence: handoff?.offer.code });
            handoff = null;
            app.update();
          },
        }) : nothing}`;
    },
  };
}
