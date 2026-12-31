import { html, nothing, type TemplateResult } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { allowanceEnd, issueLockedMs, offenceFor, type OffenceOffer } from '../lib/offence';
import { canActOnSighting, timingState } from '../lib/recordSummary';
import { spaceTypeOf } from '../lib/restriction';
import { formatClock, formatDuration } from '../lib/time';
import type { Observation, ScanRecord, TimedRestriction } from '../lib/types';
import { icon, plateBadge, statusPill } from './components';

function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function clock(at: number, seconds: boolean) {
  const time = formatClock(at);
  return html`${time.slice(0, 5)}${seconds ? html`<span class="text-xs">:${time.slice(6)}</span>` : nothing}`;
}

function barPart(duration: number, colour: string) {
  if (duration <= 0) return nothing;
  return html`<span class=${`min-w-0 basis-0 ${colour}`} ${ref((el) => {
    if (el instanceof HTMLElement) el.style.flexGrow = String(duration);
  })}></span>`;
}

export function recordSightingCard({ scan, timing, now, restriction, photo, offer, canIssue, needsEvidence, rescan, vehicleLeft, issue, dismiss }: {
  scan: ScanRecord;
  timing: Observation;
  now: number;
  restriction?: TimedRestriction;
  photo?: string;
  offer: OffenceOffer | null;
  canIssue: boolean;
  /** The offer cannot be issued without a photo of the vehicle, or of the expired ticket. */
  needsEvidence: boolean;
  rescan?: () => void;
  vehicleLeft: () => void;
  issue: () => void;
  dismiss: () => void;
}): TemplateResult {
  const limit = timing.paymentOnly ? undefined : timing.allowanceEndsAt;
  const deadline = allowanceEnd(timing);
  const state = timing.status !== 'active' ? timing.status
    : now >= timing.windowEndsAt ? 'expired'
    : timing.paymentOnly ? 'running' : timingState(timing, now);
  const overdue = state === 'overdue' && !timing.paymentOnly;
  const paidTo = offer?.basis === 'paid_to_passed' ? offer.timeFrom : scan.payment?.paidTo ?? timing.payment?.paidTo;
  const unpaid = !overdue && offer?.internalVariant === 'expired_session' && paidTo !== undefined;
  const noPayment = !overdue && offer?.internalVariant === 'no_payment';
  const nowOffer = state === 'running' ? offenceFor(timing, now) : null;
  const checkPayment = !offer && nowOffer?.code === '702' && nowOffer.internalVariant === 'expired_session' && !scan.paymentConflict && !scan.paymentAlertDismissedAt;
  const open = canActOnSighting(scan, timing, now);
  const overstayAction = open && (offer?.code === '701' || offer?.code === '621');
  const locked = issueLockedMs(offer, now) > 0;
  const paymentAction = open && !overdue && offer?.code === '702';
  const paymentTone = 'chip border-alert-border bg-alert-bg text-xs font-bold uppercase text-alert-strong';
  const status = overdue ? statusPill('overdue', `Overdue +${elapsed(now - deadline)}`)
    : scan.infringement?.status === 'issued' ? statusPill('reviewed', 'PIN issued')
    : state === 'dismissed' || scan.paymentAlertDismissedAt ? statusPill('dismissed', 'Alert dismissed')
    : state === 'expired' ? statusPill('not_in_force', 'Expired')
    : state === 'reset' ? statusPill('not_in_force', 'Closed')
    : state === 'issued' ? statusPill('reviewed', 'PIN issued')
    : unpaid ? html`<span class=${paymentTone}>${icon('clock', 'h-4 w-4')} Unpaid +${elapsed(scan.meta.capturedAt - paidTo)}</span>`
    : noPayment ? html`<span class=${paymentTone}>${icon('ban', 'h-4 w-4')} ${scan.payment?.lastValidPayment ? 'No valid payment' : 'No payment'}</span>`
    : scan.paymentConflict ? statusPill('verify', 'Check payment')
    : checkPayment ? statusPill('overdue', 'Payment expired')
    : timing.paymentOnly ? statusPill('reviewed', 'Payment control')
    : statusPill('timing', 'Active');
  const first = timing.startedAt;
  const captured = Math.max(first, scan.meta.capturedAt);
  const showPaidTo = !overdue && paidTo !== undefined && paidTo !== limit;
  const moments = [
    { at: first, label: 'Seen', tone: '' },
    ...(showPaidTo ? [{ at: paidTo, label: 'Paid to', tone: unpaid ? 'text-alert-strong' : '' }] : []),
    ...(limit !== undefined ? [{
      at: overdue && paidTo !== limit ? deadline : limit, label: paidTo === limit ? 'Paid & limit' : overdue ? 'Expired' : 'Limit',
      tone: overdue ? 'text-alert-strong' : 'text-neutral-600',
    }] : []),
  ];
  const end = overdue ? now : Math.max(captured, limit ?? first, paidTo ?? first);
  const base = overdue ? Math.min(end, Math.max(first, deadline)) : unpaid ? Math.min(end, Math.max(first, paidTo)) : captured;
  const progress = overdue ? now : unpaid ? captured : base;
  const space = restriction ? spaceTypeOf(restriction) : scan.payment?.source;
  const rescanLabel = timing.redSign || overstayAction ? 'Re-scan' : overdue ? 'Re-scan for overstay' : 'Re-scan for payment';

  return html`<section class="card my-3 min-w-0 rounded-xl" aria-label="Sighting timing" data-testid="record-sighting-card">
    <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div class="flex min-w-0 items-center gap-3">
        <div class="shrink-0 text-center leading-tight text-active-strong">
          <p class="font-plate text-2xl font-bold">${timing.restrictionCode}</p>
          ${space === 'meter' || space === 'ticket' ? html`<p class="text-xs font-bold uppercase">${space}</p>` : nothing}
        </div>
        <p class="min-w-0 wrap-anywhere font-plate text-lg font-semibold tracking-wide">${scan.plate}</p>
      </div>
      ${status}
    </div>
    <div class="mt-3 flex items-center gap-2.5 sm:gap-4">
      ${photo ? html`<img src=${photo} alt="" class="h-14 w-16 shrink-0 rounded-md object-cover sm:h-20 sm:w-24" />` : nothing}
      <div class="min-w-0 flex-1">
        ${noPayment || moments.length === 1
          ? html`<p class="font-semibold">Seen <span class="font-plate">${clock(first, true)}</span></p>
              ${noPayment ? html`<p class="text-sm text-neutral-600">In bay ${captured === first ? '0m' : formatDuration(captured - first)}</p>` : nothing}`
          : html`<div class="grid gap-x-1 ${moments.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}">
              ${moments.map((item, i) => html`<p class=${`font-plate text-sm font-bold sm:text-lg ${item.tone} ${i === 0 ? '' : i === moments.length - 1 ? 'text-right' : 'text-center'}`}>${clock(item.at, moments.length === 2)}</p>`)}
              <div class="col-span-full my-1.5 flex h-2 overflow-hidden rounded-full bg-surface-sunken" aria-hidden="true">
                ${barPart(base - first, 'bg-neutral-600')}
                ${barPart(progress - base, 'bg-alert-border bg-[repeating-linear-gradient(135deg,transparent_0_5px,var(--status-alert)_5px_10px)]')}
                ${barPart(end - progress, 'bg-surface-sunken')}
              </div>
              ${moments.map((item, i) => html`<p class=${`text-xs ${item.tone || 'text-neutral-600'} ${i === 0 ? '' : i === moments.length - 1 ? 'text-right' : 'text-center'}`}>${item.label}</p>`)}
            </div>`}
      </div>
    </div>
    ${timing.closedReason === 'seen_elsewhere' ? html`<p class="mt-2 text-sm" data-testid="timing-seen-elsewhere">Closed · seen elsewhere${timing.closedByScanId ? html` · <a class="link" href="#/record/${timing.closedByScanId}">View scan</a>` : nothing}</p>` : nothing}
    ${open ? html`<div class="mt-4 flex flex-wrap gap-2">
      ${overstayAction && canIssue
        ? html`<button type="button" class="btn-primary w-full" data-testid=${`record-issue-${offer.code}`} @click=${issue}>${locked ? 'Prepare' : 'Issue'} infringement · ${offer.code} →</button>
          ${locked ? html`<p class="w-full text-sm" data-testid="record-issue-from">Can issue from <span class="font-plate">${formatClock(offer.issueFrom!)}</span></p>` : nothing}`
        : nothing}
      ${overstayAction && needsEvidence ? html`<p class="w-full text-sm">Capture a photo before issuing an infringement.</p>` : nothing}
      ${paymentAction && canIssue
        ? html`<button type="button" class="btn-primary flex-1 px-2 text-sm uppercase" data-testid="record-issue-702" @click=${issue}>${icon('file', 'h-4 w-4 shrink-0')}Issue 702 PIN</button>`
        : (overdue || checkPayment || (paymentAction && needsEvidence)) && rescan
          ? html`<button type="button" class=${`${overstayAction && canIssue ? 'btn-secondary' : 'btn-primary'} flex-1 px-2 text-sm`} data-testid="record-rescan" @click=${rescan}>${icon('scan', 'h-4 w-4 shrink-0')}${rescanLabel}</button>`
          : nothing}
      ${paymentAction
        ? html`<button type="button" class="btn-secondary flex-1 px-2 text-sm" data-testid="record-dismiss-payment" @click=${dismiss}>Dismiss</button>`
        : html`<button type="button" class="btn-secondary flex-1 px-2 text-sm" data-testid="record-vehicle-left" @click=${vehicleLeft}>Vehicle left</button>`}
    </div>` : nothing}
  </section>`;
}

/** A permit-zone scan with no valid permit that can still be acted on (728). There is no timing to show. */
export function recordPermitCard({ scan, offer, canIssue, needsEvidence, issue, addPermit }: {
  scan: ScanRecord;
  offer: OffenceOffer;
  canIssue: boolean;
  needsEvidence: boolean;
  issue: () => void;
  addPermit: () => void;
}): TemplateResult {
  const area = scan.meta.permitZone?.rpa;
  return html`<section class="card my-3 min-w-0 rounded-xl" aria-label="Permit check" data-testid="record-permit-card">
    <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      ${plateBadge(scan.plate, 'lg')}
      <p class="text-sm">Permit zone${area ? html` <span class="font-plate">${area}</span>` : nothing} · seen <span class="font-plate">${formatClock(scan.meta.capturedAt)}</span></p>
    </div>
    <div class="mt-4 grid gap-2">
      ${canIssue ? html`<button type="button" class="btn-primary w-full" data-testid="record-issue-728" @click=${issue}>Issue infringement · ${offer.code} →</button>` : nothing}
      ${needsEvidence ? html`<p class="text-sm">Capture a photo before issuing an infringement.</p>` : nothing}
      <button type="button" class="btn-secondary w-full" data-testid="record-add-permit" @click=${addPermit}>${icon('plus')} Add permit</button>
    </div>
  </section>`;
}
