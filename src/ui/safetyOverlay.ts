/**
 * Officer-safety overlay (owner direction 25/11/2026), above every screen:
 * - Hot-list pop-up: blocks the app until the officer answers CODE 1 or SAFE & CLEAR. Amber.
 * - Own Code 1: a red bar with its status and timer until dispatch clears it; a tap opens a card where
 *   the officer can cancel one raised in error.
 * - Branch Code 1 (another officer): red flashing alarm with sound until RECEIVED, then the same bar
 *   until cleared; a tap opens a card with who, where and the patrol map.
 * Colour + icon + text throughout; red only for Code 1.
 */
import { html, nothing, render, type TemplateResult } from 'lit-html';
import { homeCouncil } from '../lib/backend';
import { branchBar, code1Bar, elapsed, type BranchBar, type Code1Bar } from '../lib/code1Bar';
import { getHotEventsForEntry } from '../lib/db';
import { CONFIRMED_HELP, CONFIRMED_LABEL, HOT_DISMISS_HELP, HOT_DISMISS_LABEL, responseLabel } from '../lib/hotlist';
import type { HotHitResponse } from '../lib/types';
import type { HotProfile, LiveAlert } from '../lib/host';
import { cancelCode1Unlocked, currentOfficer, earlierCode1, escalatedCode1, hotProfile, onSafetyChange, receiveCode1, respond, ringingBranchCode1, safetyState, type PendingHit } from '../lib/safety';
import { setStatusIcons, statusIconsFor } from '../lib/statusBar';
import { formatStamp } from '../lib/time';
import { RISK_LEVEL_LABELS, RISK_TAG_LABELS, type HotListEvent, type RiskLevel, type RiskTag } from '../lib/types';
import type { App } from './app';
import { icon, plateBadge, riskPill } from './components';

const OPEN = new Set(['active', 'radio_requested', 'acknowledged']);
const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const mapLink = (l: { lat: number; lng: number } | null | undefined) =>
  l ? html`<a class="font-semibold underline" target="_blank" rel="noopener noreferrer" href=${`https://www.google.com/maps/search/?api=1&query=${l.lat.toFixed(6)},${l.lng.toFixed(6)}`}>Open map pin</a>` : nothing;
const where = (l: { lat: number; lng: number; accuracyM?: number | null } | null | undefined) =>
  l ? html`<span class="font-plate">${l.lat.toFixed(5)}, ${l.lng.toFixed(5)}${l.accuracyM ? ` ±${Math.round(l.accuracyM)} m` : ''}</span>` : html`no location`;

/** How long a hit is on screen before Confirmed or Dismiss answers it (a double tap on the one before). */
const SHOWN_GUARD_MS = 1000;

export function mountSafetyOverlay(app: App): void {
  const host = document.createElement('div');
  host.id = 'safety-overlay';
  document.body.appendChild(host);

  let note = '';
  let officerDraft = '';
  let moreOpen = false;
  let busy = false;
  /** The Code 1 bar whose card is open. */
  let cardOpen: 'own' | 'branch' | null = null;
  let profiles: Record<string, HotProfile | null | 'loading'> = {};
  let localLog: Record<string, HotListEvent[]> = {};
  let lastPendingKey = '';
  /** The group on screen and when it appeared: a tap meant for the one before never answers it. */
  let shownId = '';
  let shownAt = 0;
  /** The group on screen before the one that replaced it: a tap that lands just after is for it. */
  let previousId = '';
  /** When the officer last answered: a hit that appears soon after, even with none between, is held. */
  let answeredAt = 0;
  const settling = () => Date.now() - shownAt < SHOWN_GUARD_MS;

  const loadProfile = async (h: PendingHit) => {
    if (profiles[h.hit.id] !== undefined) return;
    profiles = { ...profiles, [h.hit.id]: 'loading' };
    draw();
    const [p, local] = await Promise.all([hotProfile(h.hit.plate, h.hit.hotListEntryId), getHotEventsForEntry(h.hit.hotListEntryId).catch(() => [])]);
    profiles = { ...profiles, [h.hit.id]: p };
    localLog = { ...localLog, [h.hit.id]: local.filter((e) => e.kind === 'acknowledged') };
    draw();
  };

  const answer = async (response: HotHitResponse) => {
    if (busy) return;
    // CODE 1 is never held back; the others wait until the officer can have seen this hit.
    if (response !== 'code1' && settling()) return;
    // A CODE 1 tap that lands as the next hit appears was meant for the one answered: it raises the
    // alert (if none is open) without answering a hit the officer has not seen.
    const shown = settling() ? previousId : shownId;
    const officer = currentOfficer() || officerDraft.trim();
    // CODE 1 is never blocked; Confirmed and Dismiss need the officer number for the log.
    if (!officer && response !== 'code1') return;
    busy = true;
    answeredAt = Date.now();
    draw();
    try {
      const typed = !currentOfficer() && officerDraft.trim();
      // The answer (CODE 1 above all) goes first, with the typed number passed straight through;
      // keeping the number in Settings is best-effort and never blocks the emergency.
      await respond(response, note, officer, undefined, shown || undefined);
      if (typed) void app.updateSettings({ officerNumber: typed }).catch(() => undefined);
      note = '';
      moreOpen = false;
    } finally {
      busy = false;
      draw();
    }
  };

  const profileView = (h: PendingHit): TemplateResult => {
    const p = profiles[h.hit.id];
    const e = h.hit.entry;
    const local = localLog[h.hit.id] ?? [];
    return html`<section class="mt-3 grid gap-3 rounded-md border border-neutral-200 bg-surface p-3 text-sm" data-testid="hot-profile">
      <div><p class="font-semibold text-neutral-900">Registered owner</p><p>${e.ownerDescription || (e.reportedBy ? 'Held by the reporting council.' : 'No description held.')}</p></div>
      ${h.notes ? html`<div><p class="font-semibold text-neutral-900">Notes</p><p>${h.notes}</p></div>` : nothing}
      ${p === 'loading'
        ? html`<p class="text-neutral-600">Loading history…</p>`
        : p
          ? html`<div><p class="font-semibold text-neutral-900">Hot-list match history (${p.history.length})</p>
                <ul class="mt-1 grid gap-1" data-testid="hot-profile-history">${p.history.slice(0, 10).map((x) => html`<li><span class="font-plate">${formatStamp(x.at)}</span> · <span class="font-plate">${homeCouncil().toUpperCase()}</span>${x.where ? ` · ${x.where}` : ''}${x.response ? ` · ${responseLabel(x.response)}` : ' · no answer'}${x.alerts.length ? ` · ${x.alerts.map((a) => `${a.kind === 'code1' ? 'Code 1' : 'soft Code 1'} ${a.status}`).join(', ')}` : ''}</li>`)}</ul></div>
              <div><p class="font-semibold text-neutral-900">Interaction details</p>
                ${p.interactions.length ? html`<ul class="mt-1 grid gap-1">${p.interactions.slice(0, 10).map((x) => html`<li><span class="font-plate">${formatStamp(x.at)}</span> · <span class="font-plate">${homeCouncil().toUpperCase()}</span>: ${x.note}</li>`)}</ul>` : html`<p class="text-neutral-600">No officer notes yet.</p>`}</div>
              <div><p class="font-semibold text-neutral-900">Known locations</p>
                ${p.knownLocations.length ? html`<ul class="mt-1 grid gap-1">${p.knownLocations.slice(0, 8).map((x) => html`<li>${x.label} · ${x.count}× · last <span class="font-plate">${formatStamp(x.lastAt)}</span></li>`)}</ul>` : html`<p class="text-neutral-600">None recorded.</p>`}</div>`
          : html`<div><p class="font-semibold text-neutral-900">History on this device (${local.length})</p>
              ${local.length ? html`<ul class="mt-1 grid gap-1">${local.slice(0, 10).map((x) => html`<li><span class="font-plate">${formatStamp(x.at)}</span> · ${responseLabel(x.response)}${x.note ? ` — ${x.note}` : ''}</li>`)}</ul>` : html`<p class="text-neutral-600">No earlier interactions on this device. All officers' history needs the CommandMAPS connection.</p>`}</div>`}
    </section>`;
  };

  const pendingModal = (): TemplateResult | typeof nothing => {
    const p = safetyState().pending;
    if (!p) return nothing;
    const now = Date.now();
    const sc = p.softCode1;
    // The EnforcementMAPS sign-in identity counts; only the development build asks for a number.
    const officerSet = !!currentOfficer();
    const escalated = escalatedCode1()[0];
    const status = escalated
      ? html`<strong>CODE 1 raised for you</strong> (no radio response): your branch is alerted and help is coming.`
      : !sc
        ? html`Soft Code 1 to dispatch and your supervisor in <span class="font-plate" data-testid="hot-countdown">${mmss(p.deadline - now)}</span> unless you answer.`
        : sc.status === 'sent'
          ? html`<strong>Soft Code 1 sent.</strong> Dispatch or your supervisor will call you on the radio — answer them.`
          : sc.status === 'sending'
            ? html`Sending soft Code 1…`
            : sc.status === 'unavailable'
              ? html`<strong>No connection to dispatch on this device.</strong> Call dispatch on the radio now.`
              : html`<strong>Soft Code 1 not sent yet (retrying).</strong> Call dispatch on the radio.`;
    return html`<div class="fixed inset-0 z-[80] flex flex-col overflow-auto bg-black/70" role="alertdialog" aria-modal="true" aria-labelledby="hot-pop-title" data-testid="hot-popup">
      <header class="flash-amber flex items-center gap-3 px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-3 text-alert-text">
        ${icon('alert', 'h-7 w-7', 2.5)}
        <div class="min-w-0 flex-1"><p id="hot-pop-title" class="text-lg font-extrabold tracking-[0.06em] uppercase">Hot list · officer safety</p>
          <p class="text-sm font-semibold" data-testid="hot-soft-status" data-status=${escalated ? 'code1' : (sc?.status ?? 'counting')}>${status}</p>
          ${safetyState().waiting.length ? html`<p class="text-sm font-semibold" data-testid="hot-waiting">${safetyState().waiting.length} more hot-list ${safetyState().waiting.length === 1 ? 'hit' : 'hits'} after this one.</p>` : nothing}</div>
      </header>
      <div class="mx-auto w-full max-w-xl flex-1 bg-surface p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
        ${p.hits.map((h) => {
          const e = h.hit.entry;
          return html`<section class="mb-4" data-testid="hot-popup-hit">
            <div class="flex flex-wrap items-center gap-2">${plateBadge(h.hit.plate, 'xl')}${riskPill(e.riskLevel as RiskLevel, RISK_LEVEL_LABELS[e.riskLevel as RiskLevel] ?? e.riskLevel)}</div>
            <p class="mt-2 text-md font-semibold text-neutral-900" data-testid="hot-popup-vehicle">${[e.make, e.type, e.colour].filter(Boolean).join(' · ') || 'Vehicle details not held'}</p>
            ${e.reportedBy ? html`<p class="mt-1 text-sm text-neutral-700" data-testid="hot-popup-council">Reported by <span class="font-plate">${e.reportedBy.toUpperCase()}</span></p>` : nothing}
            <p class="mt-3 rounded-md border-2 border-alert bg-alert-bg p-3 text-lg font-bold text-alert-text" data-testid="hot-popup-message">${e.alertMessage || `Officer safety: ${e.risks.map((r) => RISK_TAG_LABELS[r as RiskTag] ?? r).join(', ') || (e.reportedBy ? 'take care' : 'see the hot list')}`}</p>
            ${e.alertMessage && e.risks.length ? html`<p class="mt-1 text-sm text-neutral-700">Risks: ${e.risks.map((r) => RISK_TAG_LABELS[r as RiskTag] ?? r).join(' · ')}</p>` : nothing}
            <button type="button" class="btn-ghost mt-2 w-full" data-testid="hot-more" aria-expanded=${moreOpen} @click=${() => { moreOpen = !moreOpen; if (moreOpen) void loadProfile(h); draw(); }}>${icon('info')} ${moreOpen ? 'Hide information' : 'More information'}</button>
            ${moreOpen ? profileView(h) : nothing}
          </section>`;
        })}
        ${officerSet
          ? nothing
          : html`<label class="mb-3 block"><span class="field-label">Your officer number (required for Confirmed or Dismiss)</span>
              <input class="field font-plate" data-testid="hot-officer" inputmode="numeric" maxlength="12" .value=${officerDraft} @input=${(ev: Event) => { officerDraft = (ev.target as HTMLInputElement).value; draw(); }} /></label>`}
        <label class="block"><span class="field-label">Note (optional) — kept on this plate’s history</span>
          <textarea class="field" rows="2" maxlength="1000" data-testid="hot-note" .value=${note} @input=${(ev: Event) => (note = (ev.target as HTMLTextAreaElement).value)}></textarea></label>
        <div class="mt-4 grid gap-3">
          <button type="button" class="flex min-h-16 w-full items-center justify-center gap-2 rounded-md bg-emergency px-4 text-lg font-extrabold tracking-[0.06em] text-white uppercase shadow-lg disabled:opacity-50" data-testid="hot-code1"
            ?disabled=${busy} @click=${() => void answer('code1')}>${icon('alert', 'h-6 w-6', 2.5)} Code 1 — I need help</button>
          <button type="button" class="btn-secondary min-h-16 w-full flex-col gap-0 py-3 text-lg" data-testid="hot-interaction" ?disabled=${busy || settling() || (!officerSet && !officerDraft.trim())} @click=${() => void answer('interaction')}>
            <span class="flex items-center gap-2 font-extrabold tracking-[0.06em]">${icon('walking', 'h-6 w-6', 2.5)} ${CONFIRMED_LABEL}</span>
            <span class="text-sm font-normal">${CONFIRMED_HELP}</span></button>
          <button type="button" class="btn-primary min-h-16 w-full flex-col gap-0 py-3 text-lg" data-testid="hot-safe-clear" ?disabled=${busy || settling() || (!officerSet && !officerDraft.trim())} @click=${() => void answer('safe_clear')}>
            <span class="flex items-center gap-2 font-extrabold tracking-[0.06em]">${icon('check', 'h-6 w-6', 2.5)} ${HOT_DISMISS_LABEL}</span>
            <span class="text-sm font-normal">${HOT_DISMISS_HELP}</span></button>
        </div>
        <p class="mt-3 text-center text-xs text-neutral-600">Nothing else can be done in PlateWatch until you answer. Time, location and officer number are logged with your answer.</p>
      </div>
    </div>`;
  };

  const branchAlarm = (a: LiveAlert): TemplateResult => html`<div class="fixed inset-0 z-[90] flex flex-col items-center justify-center gap-4 p-6 text-center text-white flash-red" role="alertdialog" aria-modal="true" data-testid="code1-alarm" data-alert=${a.id}>
    <span class="text-white">${icon('alert', 'h-16 w-16', 2.5)}</span>
    <p class="text-3xl font-extrabold tracking-[0.08em] text-white uppercase">Code 1</p>
    <p class="text-lg font-bold text-white">${a.officerName ?? 'Officer'} · <span class="font-plate">${a.officerNumber}</span>${a.team ? ` · team ${a.team}` : ''} needs help</p>
    <p class="text-md text-white">Raised <span class="font-plate">${formatStamp(a.raisedAt)}</span>${a.hit ? html` · hot-list vehicle <span class="font-plate">${a.hit.plate}</span>` : nothing}</p>
    <p class="text-md text-white">${a.location ? html`${where(a.location)} · ${mapLink(a.location)}` : 'Location not received yet — it updates every 10 s'}</p>
    <button type="button" class="min-h-16 w-full max-w-sm rounded-md bg-white px-6 text-lg font-extrabold tracking-[0.06em] text-emergency-text uppercase" data-testid="code1-received" @click=${() => void receiveCode1(a.id)}>Received — silence alarm</button>
  </div>`;

  const currentBar = (): Code1Bar | null => {
    const s = safetyState();
    return code1Bar({ own: s.code1, ownLive: s.own.find((a) => a.id === s.code1?.id), escalated: escalatedCode1(), earlier: earlierCode1() });
  };

  const currentBranchBar = (): BranchBar | null => branchBar(safetyState().branch.filter((a) => OPEN.has(a.status) && a.received));

  const openCard = (which: 'own' | 'branch') => { cardOpen = which; draw(); host.querySelector<HTMLElement>('[data-testid=code1-back]')?.focus(); };
  const closeCard = () => { cardOpen = null; draw(); };

  /** One bar: icon (pulsing until dispatch has it), title, line and timer. */
  const barFace = (b: { title: string; line: string; since: number | null; acknowledged: boolean }, id: string): TemplateResult => html`<span class="flex h-16 items-center gap-3 px-4">
    <span class="grid h-8 w-8 flex-none place-items-center rounded-full bg-white text-emergency ${b.acknowledged ? '' : 'code1-pulse'}">${icon(b.acknowledged ? 'check' : 'alert', 'h-5 w-5', 2.5)}</span>
    <span class="min-w-0 flex-1" role="alert">
      <span class="block truncate text-md leading-tight font-extrabold tracking-[0.06em] uppercase">${b.title}</span>
      <span class="line-clamp-2 text-sm leading-tight" data-testid=${`${id}-line`}>${b.line}</span>
    </span>
    ${b.since === null ? nothing : html`<span class="flex-none font-plate text-lg font-bold" aria-hidden="true" data-testid=${`${id}-elapsed`}>${elapsed(b.since, Date.now())}</span>`}
  </span>`;

  const cardShell = (acknowledged: boolean, title: string, body: TemplateResult, actions: TemplateResult | typeof nothing): TemplateResult => html`<div class="fixed inset-0 z-[76] grid place-items-center overflow-auto bg-black/70 p-5" role="dialog" aria-modal="true" aria-labelledby="code1-card-title" data-testid="code1-card" @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') closeCard(); }}>
    <div class="w-full max-w-sm rounded-xl border-4 border-emergency bg-surface p-5 text-center text-neutral-900 shadow-xl">
      <span class="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emergency text-white">${icon(acknowledged ? 'check' : 'alert', 'h-8 w-8', 2.5)}</span>
      <h2 id="code1-card-title" class="mt-3 text-xl font-extrabold tracking-[0.06em] text-emergency-text uppercase">${title}</h2>
      ${body}
      <div class="mt-5 grid gap-3">
        ${actions}
        <button type="button" class="btn-secondary min-h-14 w-full" data-testid="code1-back" @click=${closeCard}>Back</button>
      </div>
    </div>
  </div>`;
  const cardTimer = (since: number | null) => (since === null ? nothing : html`<p class="mt-1 font-plate text-3xl font-bold" aria-hidden="true">${elapsed(since, Date.now())}</p>`);

  /** The officer's own: what is happening, and cancelling one raised in error. */
  const code1Card = (b: Code1Bar): TemplateResult => cardShell(b.acknowledged, b.title,
    html`${cardTimer(b.since)}<p class="mt-2 font-bold">${b.line}</p><p>${b.detail}</p>`,
    b.canCancel ? html`<button type="button" class="btn min-h-14 w-full bg-emergency font-bold text-white" data-testid="code1-cancel" @click=${() => void cancelCode1Unlocked('raised in error').then((done) => { if (done) closeCard(); })}>Cancel: raised in error</button>` : nothing);

  /** A colleague's: who, where and the way there. */
  const branchCard = (b: BranchBar): TemplateResult => cardShell(b.acknowledged, b.title, html`${cardTimer(b.since)}
    ${b.receiptPending ? html`<p class="mt-2 font-bold" data-testid="code1-receipt-pending">Your Received has not reached dispatch. Confirm by radio.</p>` : nothing}
    ${b.alerts.map((a) => html`<div class="mt-3 grid gap-1 border-t border-neutral-200 pt-3" data-testid="code1-branch-alert" data-alert=${a.id}>
      <p class="font-bold">${a.officerName ?? 'Officer'}${b.alerts.length > 1 ? html` · <span class="font-plate">${a.officerNumber}</span>` : nothing}${a.team ? ` · team ${a.team}` : ''}</p>
      <p>${a.acknowledgedBy ? 'Dispatch acknowledged' : 'Waiting for dispatch'}</p>
      ${a.location
        ? html`<p>${where(a.location)}</p>
          <button type="button" class="btn mt-2 min-h-14 w-full bg-emergency font-bold text-white" data-testid="code1-branch-map" @click=${() => { closeCard(); app.navigate(`/map?incident=${encodeURIComponent(a.id)}`); }}>Show on patrol map</button>
          <p class="mt-1">${mapLink(a.location)}</p>`
        : html`<p>Location not received yet</p>`}
    </div>`)}`, nothing);

  const banners = (bar: Code1Bar | null, branch: BranchBar | null): TemplateResult => {
    const ownSoft = safetyState().own.filter((a) => a.kind === 'soft_code1' && OPEN.has(a.status));
    const inset = 'pt-[env(safe-area-inset-top)]';
    return html`<div class="fixed inset-x-0 top-0 z-[75]" data-testid="safety-banners">
      ${bar ? html`<button type="button" class="block w-full bg-emergency ${inset} text-left text-white shadow-lg" aria-haspopup="dialog" data-testid="code1-bar" data-kind=${bar.kind} data-status=${bar.status} data-acknowledged=${bar.acknowledged ? 'true' : 'false'} @click=${() => openCard('own')}>${barFace(bar, 'code1')}</button>` : nothing}
      ${branch ? html`<button type="button" class="block w-full bg-emergency ${bar ? 'border-t border-white/60' : inset} text-left text-white shadow-lg" aria-haspopup="dialog" data-testid="code1-branch-banner" data-acknowledged=${branch.acknowledged ? 'true' : 'false'} @click=${() => openCard('branch')}>${barFace(branch, 'code1-branch')}</button>` : nothing}
      <div class="grid gap-1 px-2 ${bar || branch ? '' : inset}">
      ${ownSoft.map((a) => html`<div class="rounded-b-md border-2 border-alert bg-alert-bg px-3 py-2 text-sm text-alert-text shadow" role="status" data-testid="soft-code1-own" data-status=${a.status}>
          <strong>Soft Code 1 open.</strong> ${a.status === 'radio_requested' ? `${a.acknowledgedBy ?? 'Dispatch'} is calling you on the radio — answer now.` : 'Dispatch and your supervisor have been alerted — answer the radio.'}</div>`)}
      </div>
    </div>`;
  };

  const draw = () => {
    const s = safetyState();
    const key = s.pending?.hits.map((h) => h.hit.id).join() ?? '';
    if (key !== lastPendingKey) {
      // Held when this hit takes the place of another on screen, or appears soon after an answer
      // with the screen empty in between: either way a second tap was meant for the one before.
      const replaced = key !== '' && (lastPendingKey !== '' || Date.now() - answeredAt < SHOWN_GUARD_MS);
      lastPendingKey = key;
      note = '';
      moreOpen = false;
      if (shownId) previousId = shownId;
      shownId = s.pending?.id ?? '';
      shownAt = replaced ? Date.now() : 0;
      if (replaced) setTimeout(draw, SHOWN_GUARD_MS + 50);
    }
    const ringing = ringingBranchCode1();
    const bar = currentBar();
    const branch = currentBranchBar();
    if (cardOpen === 'own' ? !bar : !branch) cardOpen = null;
    // Every screen starts below the bars (styles.css, --safe-top).
    const bars = (bar ? 1 : 0) + (branch ? 1 : 0);
    if (bars) document.documentElement.dataset.code1 = String(bars);
    else delete document.documentElement.dataset.code1;
    // A colleague's Code 1 alarm is red and covers the amber pop-up.
    setStatusIcons(statusIconsFor(!!s.pending && !ringing, app.settings.theme));
    render(html`${banners(bar, branch)}${bar && cardOpen === 'own' ? code1Card(bar) : branch && cardOpen === 'branch' ? branchCard(branch) : nothing}${pendingModal()}${ringing ? branchAlarm(ringing) : nothing}`, host);
  };

  onSafetyChange(draw);
  // The pop-up's countdown and the Code 1 bar's timer.
  setInterval(() => { if (safetyState().pending || currentBar() || currentBranchBar()) draw(); }, 1000);
  draw();
}
