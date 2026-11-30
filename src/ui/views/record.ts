import { comparePlates, normalisePlate } from '../../lib/plate';
import { getAllowLists,getHotLists,getObservations } from '../../lib/db';
import { correctRecord } from '../../lib/corrections';
import { paymentLines } from '../../lib/payment';
import { html, nothing, type TemplateResult } from 'lit-html';
import { evidenceFileName } from '../../lib/capture';
import { deleteScan, getList, getObservation, getScan, getScansForObservation, putObservation, saveScan } from '../../lib/db';
import { allowanceEnd, paidBeyondAllowance } from '../../lib/offence';
import { approve, capturePlace, lookupCapturedPayment, paymentRefs, timingPaymentFromScans, withManual } from '../../lib/paymentLookup';
import { buildManualCheck, emptyPayForm, paymentCheckForm, type PayForm } from '../paymentCheckForm';
import { serialPayment } from '../../lib/paymentQueue';
import { officerNumber } from '../../lib/host';
import { readExifSummary } from '../../lib/exif';
import { describeOcr, timingState } from '../../lib/recordSummary';
import { shareFile } from '../../lib/files';
import { formatLatLng, mapUrl } from '../../lib/geo';
import { sha256Hex } from '../../lib/hash';
import { formatClock, formatDateTime, formatDuration, formatMinutes, formatStamp } from '../../lib/time';
import type { LookalikeLink, Observation, PlateList, ScanRecord } from '../../lib/types';
import { sameVehicleLink } from '../../lib/lookalike';
import { formatInfringementNumber } from '../../lib/infringement';
import { VOID_REASON_LABEL } from '../../lib/issuance';
import { isConfigured, onBackendChange, paymentSessions, reissue, requestVoid } from '../../lib/backend';
import { getBundle } from '../../lib/signer';
import type { VoidReason } from '../../lib/types';
import type { App, View } from '../app';
import { banner, header, icon, nearMatchSheet, page, plateBadge, statusPill, UrlBag } from '../components';
import { outcomeChip } from './listDetail';
import { DISMISS_LABEL } from '../../lib/dismissal';
import { getOutbox, type OutboxItem } from '../../lib/db';
import { evidenceViewer } from '../evidenceViewer';
import { locationMap } from '../locationMap';
import { openHotAlert } from '../../lib/safety';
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
      <dt class="text-neutral-600">Time</dt><dd class="font-plate">${formatClock(i.timeFrom)} → ${formatClock(i.timeTo)}</dd>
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
function paymentRow(sc: ScanRecord, current: boolean, obs?: Observation): TemplateResult {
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
    ${p?.ticketPhoto?.image instanceof Blob ? html`<a href=${URL.createObjectURL(p.ticketPhoto.image)} target="_blank" rel="noopener" class="mt-2 block" data-testid="record-ticket-photo"><img src=${URL.createObjectURL(p.ticketPhoto.image)} alt="Ticket photo" class="max-h-32 rounded-md border border-neutral-200" /></a><p class="text-xs text-neutral-600">Ticket photo · SHA-256 <span class="font-plate">${p.ticketPhoto.sha256.slice(0, 12)}…</span></p>` : nothing}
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
function paymentRecord(rows: ScanRecord[], currentId: string, obs?: Observation): TemplateResult | typeof nothing {
  const withPay = rows.filter((r) => r.payment || r.paymentLookup);
  if (!withPay.length) return nothing;
  return html`<section class="card mt-3 text-sm" data-testid="record-payment">
    <h2 class="section-title">Payment</h2>
    <ul class="mt-2 grid gap-2">${withPay.map((r) => paymentRow(r, r.id === currentId, obs))}</ul>
  </section>`;
}

/** Timing status; "overdue" matches OVERDUE on the list once allowance + grace has run out. */
function timingLine(o: Observation): TemplateResult {
  const now = Date.now();
  if (o.paymentOnly) return statusPill('reviewed', 'Payment control');
  const state = timingState(o, now);
  const started = `started ${formatDateTime(o.startedAt)}`;
  if (state === 'overdue') {
    const endedAt = o.allowanceEndsAt + o.graceMinutes * 60_000;
    return html`<p class="text-sm text-neutral-700">${statusPill('overdue')} ${started} · allowance ended <span class="font-plate">${formatClock(endedAt)}</span> (${formatDuration(now - endedAt)} ago). Re-scan the vehicle to record an overstay.</p>`;
  }
  if (state === 'dismissed')
    return html`<p class="text-sm text-neutral-700">${statusPill('dismissed', 'Alert dismissed')} ${started}${o.dismissReason ? ` · ${DISMISS_LABEL[o.dismissReason]}` : ''}</p>`;
  if (o.closedReason === 'seen_elsewhere')
    return html`<p class="text-sm text-neutral-700" data-testid="timing-seen-elsewhere">${statusPill('not_in_force', 'Closed — seen elsewhere')} ${started} · closed <span class="font-plate">${o.closedAt ? formatClock(o.closedAt) : '—'}</span> when the plate was scanned in another location${o.closedByScanId ? html` (<a class="link" href="#/record/${o.closedByScanId}">that scan</a>)` : nothing}.</p>`;
  const pill = state === 'running' ? statusPill('timing', 'Active') : statusPill('not_in_force', state);
  return html`<p class="text-sm text-neutral-700">${pill} ${started} · allowance ends <span class="font-plate">${formatClock(o.allowanceEndsAt)}</span></p>`;
}

export function recordView(params: Record<string, string>, app: App): View {
  const id = params.id ?? '';
  let scan: ScanRecord | null = null;
  let list: PlateList | undefined;
  let observation: Observation | undefined;
  let timeline: ScanRecord[] = [];
  let integrity: 'unchecked' | 'checking' | 'ok' | 'mismatch' = 'unchecked';
  let exif: ReturnType<typeof readExifSummary> | null = null;
  const urls = new UrlBag();
  const viewer = evidenceViewer(() => app.update());
  const scanMap = locationMap(() => app.update());

  let near: string[] = [];
  /** Void / reissue (development host with the backend; owner 23/11/2026). */
  let lifecycle: { mode: 'void' | 'reissue'; reason: VoidReason | ''; note: string; error: string } | null = null;
  let hasBundle = false;
  let unsubBackend: (() => void) | null = null;

  const runLifecycle = async () => {
    const l = lifecycle;
    if (!scan || !l) return;
    if (!l.reason) return void ((lifecycle = { ...l, error: 'Choose a reason.' }), app.update());
    try {
      scan = l.mode === 'void' ? await requestVoid(scan, l.reason, l.note) : await reissue(scan, l.reason);
      lifecycle = null;
    } catch (e) {
      lifecycle = { ...l, error: (e as Error).message };
    }
    app.update();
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
  let delivery: OutboxItem[] = [];
  const load = async () => {
    const s = await getScan(id);
    if (!s) {
      app.toast('Record not found.', 'error');
      app.navigate('/', true);
      return;
    }
    scan = s;
    list = await getList(s.listId);
    observation = s.observationId ? await getObservation(s.observationId) : undefined;
    timeline = observation ? await getScansForObservation(observation.id) : [];
    delivery = (await getOutbox()).filter((item) => (item.kind === 'scan' && item.id === s.id) ||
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
    if (observation) {
      const remaining = timeline.filter((t) => t.id !== scan!.id);
      if (isAnchor || remaining.length === 0) {
        await putObservation({ ...observation, status: 'reset', closedAt: Date.now() });
      } else if (observation.lastScanId === scan.id) {
        await putObservation({ ...observation, lastScanId: remaining[remaining.length - 1]!.id, scanCount: remaining.length });
      } else {
        await putObservation({ ...observation, scanCount: remaining.length });
      }
    }
    await deleteScan(scan.id);
    app.toast('Record deleted.', 'success');
    app.navigate(`/list/${scan.listId}`, true);
  };

  /** WS3 2.6 (30h.1): manual payment check from the record, for any scan of an open timing. */
  let manualForm: PayForm | null = null;
  let manualBusy = false;
  const canRecordManual = (s: ScanRecord): boolean =>
    !!observation && observation.status === 'active' && !observation.paymentOnly && !(s.infringement && s.infringement.status !== 'cancelled') && paymentRefs(s.meta.payment).length > 0;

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
      app.toast(out.next.paymentConflict ? 'Saved · results disagree, choose one below.' : 'Manual check saved.', 'success');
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
    if (!observation || observation.status !== 'active') return;
    const ok = await app.confirm({
      title: 'Stop timing this vehicle?',
      body: 'Use when the vehicle has left or moved. Scan records are kept.',
      confirmLabel: 'Stop timing',
    });
    if (!ok) return;
    observation = { ...observation, status: 'reset', closedAt: Date.now() };
    await putObservation(observation);
    app.toast('Timing stopped.', 'success');
    app.update();
  };

  const row = (label: string, value: TemplateResult | string) => html`<dt class="text-neutral-600">${label}</dt><dd class="min-w-0 wrap-anywhere">${value}</dd>`;

  return {
    async mount() {
      await load();
      hasBundle = !!(scan?.infringement && (await getBundle(scan.infringement.number))?.record);
      // Server decisions (void approved, payment) arrive by sync: reload the record when they do.
      unsubBackend = onBackendChange(() => void getScan(id).then((fresh) => { if (fresh && scan && !lifecycle) { scan = fresh; app.update(); } }));
      app.update();
    },
    unmount: () => {
      unsubBackend?.();
      viewer.close();
      scanMap.close();
      urls.revokeAll();
    },
    render() {
      if (!scan) return html`${header({ title: 'Loading…', back: () => app.back() })}`;
      const s = scan;
      const loc = s.meta.location;
      /** 31h.2: a scan with an issued infringement cannot be edited or deleted (IR-23). */
      const locked = !!s.infringement && s.infringement.status !== 'cancelled';
      return html`${header({
          title: s.plate,
          subtitle: list ? list.name : 'Scan record',
          back: () => app.back(`/list/${s.listId}`),
          actions: s.image.size ? html`<button type="button" class="btn-chrome" aria-label="Share evidence" @click=${share}>${icon('share')}</button>` : undefined,
        })}
        ${page(html`
          <div class="grid items-start gap-3 md:grid-cols-2">
            ${s.image.size ? html`<button type="button" class="block min-w-0 rounded-md focus-visible:outline-2 focus-visible:outline-primary" aria-label="Open evidence image" aria-haspopup="dialog"
                data-testid="open-evidence-viewer" @click=${() => viewer.open(urls.get(s.image), `Evidence photo for ${s.plate}`)}>
                <img src=${urls.get(s.image)} alt="" class="w-full rounded-md border border-neutral-200 bg-black" />
              </button>`
              : html`<p class="card text-sm text-neutral-600">Typed sighting · no photo captured</p>`}
            ${loc ? scanMap.render({
              title: 'Scan location', testId: 'record-location-map', label: 'Recorded GPS position at the centre of the map, north up',
              pins: [{ id: s.id, fix: loc, marker: html`<span class="block h-4 w-4 rounded-full border-2 border-white bg-pending shadow" data-testid="record-location-pin"></span>` }],
              action: html`<a class="link ml-auto inline-flex min-h-11 items-center" href=${mapUrl(loc)} target="_blank" rel="noopener noreferrer">Open in Maps</a>`,
            }) : nothing}
          </div>
          <div class="mt-3 flex flex-wrap items-center gap-2">${plateBadge(s.plate, 'lg')}${outcomeChip(s.outcome, s)}${s.corrected ? html`<span class="chip border-neutral-300 bg-surface text-xs text-neutral-700">${icon('edit', 'h-3.5 w-3.5')} OCR corrected</span>` : nothing}</div>
          ${isConfigured() && delivery.length ? html`<section class="card mt-3 text-sm" aria-label="Delivery status"><ul class="grid gap-1">
            ${delivery.map((item) => html`<li>${item.kind === 'scan' ? 'Scan' : 'Timing'} · ${item.rejected ? 'Rejected' : 'Pending sync'}${item.lastError ? ` · ${item.lastError}` : ''}</li>`)}
          </ul></section>` : nothing}
          ${paymentRecord(timeline.length ? timeline : [s], s.id, observation ?? undefined)}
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
          ${s.infringement ? infringementRecord(s, lifecycleActions(s)) : nothing}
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

          ${observation
            ? html`<section class="card mt-4">
                <h2 class="section-title">Timing (${observation.restrictionCode}${observation.paymentOnly ? '' : ` · ${formatMinutes(observation.limitMinutes)}`}${observation.graceMinutes ? ` + ${observation.graceMinutes}m grace` : ''})</h2>
                ${timingLine(observation)}
                <ol class="mt-3 grid grid-cols-1 gap-2">
                  ${timeline.map(
                    (t, i) => html`<li>
                      <a href="#/record/${t.id}" class="flex items-center gap-3 rounded-md p-2 ${t.id === s.id ? 'bg-surface-sunken' : ''}">
                        <img src=${urls.get(t.thumb)} alt="" class="h-12 w-16 rounded-md object-cover" />
                        <div class="min-w-0 flex-1 text-sm">
                          <p class="font-semibold">Scan ${i + 1} · <span class="font-plate">${formatClock(t.meta.capturedAt)}</span> · <span class="font-plate">${t.plate}</span></p>
                          <p class="text-xs text-neutral-600">${i === 0 ? 'First sighting' : `+${formatDuration(t.meta.capturedAt - observation!.startedAt)} after scan 1`}</p>
                          <div class="mt-1 flex flex-wrap gap-1">${outcomeChip(t.outcome, t)}${sameVehicleLink(t.lookalikes) ? lookalikeChip() : nothing}</div>
                        </div>
                      </a>
                    </li>`,
                  )}
                </ol>
                ${observation.status === 'active'
                  ? html`<button type="button" class="btn-secondary mt-3 w-full" @click=${endTiming}>Stop timing (vehicle left)</button>`
                  : nothing}
              </section>`
            : nothing}

          <section class="card mt-4">
            <h2 class="section-title">Capture metadata</h2>
            <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              ${paymentLines(s.meta.payment).map(line => row('Paid parking', line))}
              ${row('Device time', html`<span class="font-plate">${formatStamp(s.meta.capturedAt)}</span>`)}
              ${row('ISO 8601', html`<span class="font-plate text-xs">${s.meta.capturedAtLocal}</span>`)}
              ${row('UTC', html`<span class="font-plate">${new Date(s.meta.capturedAt).toISOString()}</span>`)}
              ${row('Time zone', s.meta.timeZone)}
              ${loc
                ? html`${row('Lat, lng', html`<a class="link font-plate" href=${mapUrl(loc)} target="_blank" rel="noopener noreferrer">${formatLatLng(loc)}</a>`)}
                  ${row('Accuracy', `±${loc.accuracy.toFixed(1)} m`)}
                  ${loc.altitude !== null ? row('Altitude', `${loc.altitude.toFixed(1)} m${loc.altitudeAccuracy !== null ? ` ±${loc.altitudeAccuracy.toFixed(1)}` : ''}`) : nothing}
                  ${loc.heading !== null ? row('Heading', `${loc.heading.toFixed(0)}°`) : nothing}
                  ${loc.speed !== null ? row('Speed', `${(loc.speed * 3.6).toFixed(1)} km/h`) : nothing}
                  ${row('Fix age', s.meta.locationAgeMs !== null ? `${(s.meta.locationAgeMs / 1000).toFixed(1)} s` : '—')}`
                : row('Location', html`<span class="inline-flex items-center gap-1 font-semibold text-alert-strong">${icon('alert', 'h-4 w-4')} Unavailable</span>`)}
              ${row('OCR', describeOcr(s))}
              ${row('SHA-256', html`<span class="font-plate text-xs">${s.sha256}</span>`)}
            </dl>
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
        ${viewer.render()}`;
    },
  };
}
