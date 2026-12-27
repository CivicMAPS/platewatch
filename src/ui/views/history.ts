/**
 * WF-S35: alerts today (35b), scan history by day with plate search (35c), one day's scans with
 * their positions (35d), plate search results (35e), scans for a plate (35f) and lists for a plate
 * (35g). Every screen is a query over the records on this device (`src/lib/history.ts`).
 */
import { html, nothing, type TemplateResult } from 'lit-html';
import { homeCouncil } from '../../lib/backend';
import { countDismissed, getAllObservations, getAllScans, getLists, getSharedHotLists } from '../../lib/db';
import { alertsFor, dayOf, dayRows, scansOn, searchPlate, type AlertKind, type AlertRow, type ListHit, type PlateSearch } from '../../lib/history';
import { formatInfringementNumber } from '../../lib/infringement';
import { permitValidity } from '../../lib/permit';
import { normalisePlate } from '../../lib/plate';
import { describeVehicle } from '../../lib/vehicle';
import { formatClock, formatDateTime, formatDuration, formatIsoDate } from '../../lib/time';
import { isNoList, NO_LIST } from '../../lib/noList';
import type { Observation, PlateList, ScanRecord, SharedSighting } from '../../lib/types';
import { host } from '../../lib/host';
import type { App, View } from '../app';
import { emptyState, header, icon, page, plateBadge, statusPill, UrlBag } from '../components';
import { scanLocationMap } from '../scanLocationMap';
import { outcomeChip } from './listDetail';
import { sightingExpired } from '../../lib/timingLife';

const ALERT_PILL: Record<AlertKind, () => TemplateResult> = {
  overstay_701: () => statusPill('overstay', 'Overstay · 701'),
  no_parking_621: () => statusPill('overstay', '621 · No Parking'),
  payment_702: () => statusPill('overstay', '702 · No valid payment'),
  hot_list: () => statusPill('hot_sighting', 'Hot list'),
  lookalike: () => statusPill('verify', 'Look-alike'),
  expired_permit: () => statusPill('verify', 'Permit expired'),
  payment_unchecked: () => statusPill('verify', 'Payment not checked'),
};

const issuedPill = (s: ScanRecord) => html`<span class="inline-flex items-center gap-1 rounded-full border border-issued-border bg-surface px-2.5 py-0.5 text-xs font-semibold tracking-[0.04em] text-issued-strong uppercase" data-testid="issued-pill">${icon('check', 'h-3.5 w-3.5', 2.5)}PIN issued${s.infringement ? html` · <span class="font-plate">${s.infringement.offenceCode}</span>` : nothing}</span>`;

/** Load once per view: scans (evidence blobs are references, not read), lists, timings. */
async function loadAll(): Promise<{ scans: ScanRecord[]; lists: PlateList[]; observations: Observation[] }> {
  const [scans, own, shared, observations] = await Promise.all([getAllScans(), getLists(), getSharedHotLists(), getAllObservations()]);
  return { scans, lists: [...own, ...shared], observations };
}

const listName = (lists: readonly PlateList[], id: string) => isNoList(id) ? NO_LIST.name : lists.find((l) => l.id === id)?.name ?? 'Deleted list';

/** One scan row: thumbnail, plate, outcome as the record now stands, list, time; elapsed for re-sightings (35d.3, 35f.1). */
function scanRow(s: ScanRecord, ctx: { lists: readonly PlateList[]; observations: readonly Observation[]; urls: UrlBag; withDate: boolean; highlight?: boolean }): TemplateResult {
  const obs = s.observationId ? ctx.observations.find((o) => o.id === s.observationId) : undefined;
  const elapsed = obs && obs.firstScanId !== s.id ? s.meta.capturedAt - obs.startedAt : 0;
  const issued = s.infringement && s.infringement.status !== 'cancelled';
  // Field test 2026-12-07 6.1: min-w-0 down the chain (grid item, card) so a long list name is cut
  // with an ellipsis instead of widening the card past the screen.
  return html`<li id=${`scan-${s.id}`} class="min-w-0">
    <a href="#/record/${s.id}" class="card flex w-full min-w-0 gap-3 ${ctx.highlight ? 'ring-2 ring-primary' : ''}" data-testid="history-scan">
      <img src=${ctx.urls.get(s.thumb)} alt="" class="h-14 w-20 flex-none rounded-md object-cover" loading="lazy" />
      <div class="min-w-0 flex-1 text-sm">
        <div class="flex flex-wrap items-center gap-2">${plateBadge(s.plate, 'sm')}${issued ? issuedPill(s) : outcomeChip(s.outcome, s, sightingExpired(s, ctx.observations, Date.now()))}</div>
        <p class="mt-1 truncate text-neutral-700" data-testid="history-list-name">${listName(ctx.lists, s.listId)}</p>
        <p class="text-xs text-neutral-600"><span class="font-plate">${ctx.withDate ? formatDateTime(s.meta.capturedAt) : formatClock(s.meta.capturedAt)}</span>${elapsed > 0 ? html` · ${statusPill('timing', `${formatDuration(elapsed)} since scan 1`)}` : nothing}</p>
      </div>
    </a>
  </li>`;
}

/** 35b: alerts today. */
export function alertsView(_p: Record<string, string>, app: App): View {
  let rows: AlertRow[] = [];
  let lists: PlateList[] = [];
  let loaded = false;
  const urls = new UrlBag();
  const today = dayOf(Date.now());
  const stateNote = (r: AlertRow) =>
    r.state === 'issued' ? issuedPill(r.scan) : r.state === 'dismissed' ? statusPill('dismissed', 'Dismissed') : nothing;
  return {
    async mount() {
      const d = await loadAll();
      lists = d.lists;
      rows = alertsFor(d.scans, today);
      loaded = true;
      app.update();
    },
    unmount: () => urls.revokeAll(),
    render() {
      return html`${header({ title: 'Alerts today', subtitle: formatIsoDate(today), back: () => app.back('/') })}
        ${page(html`
          <a class="link text-sm" href="#/history">Scan history</a>
          ${!loaded
            ? nothing
            : rows.length
              ? html`<ul class="mt-3 grid gap-2" data-testid="alerts-list">${rows.map(
                  // min-w-0 down the chain, as the scan row (6.1): a long list name ends with … .
                  (r) => html`<li class="min-w-0"><a href="#/record/${r.scan.id}" class="card flex w-full min-w-0 gap-3" data-testid="alert-row" data-kinds=${r.kinds.join(' ')} data-state=${r.state}>
                    <img src=${urls.get(r.scan.thumb)} alt="" class="h-14 w-20 flex-none rounded-md object-cover" loading="lazy" />
                    <div class="min-w-0 flex-1 text-sm">
                      <div class="flex flex-wrap items-center gap-2">${plateBadge(r.scan.plate, 'sm')}${r.kinds.map((k) => ALERT_PILL[k]())}${stateNote(r)}</div>
                      <p class="mt-1 truncate text-neutral-700">${listName(lists, r.scan.listId)}</p>
                      <p class="text-xs text-neutral-600 font-plate">${formatClock(r.scan.meta.capturedAt)}</p>
                    </div>
                  </a></li>`,
                )}</ul>`
              : html`<div class="mt-3">${emptyState('No alerts today', '')}</div>`}
        `)}`;
    },
  };
}

/** 35c: scan history by day, with plate search. */
export function historyView(_p: Record<string, string>, app: App): View {
  let days: ReturnType<typeof dayRows> = [];
  let dismissedCount = 0;
  let loaded = false;
  let plate = '';
  const map = scanLocationMap(() => app.update(), {
    testId: 'history-location-map', pinTestId: 'history-pin', withDate: true,
    select: (id) => app.navigate(`/record/${id}`),
  });
  const go = () => {
    const p = normalisePlate(plate);
    if (p) app.navigate(`/plate/${encodeURIComponent(p)}`);
  };
  return {
    async mount() {
      const scans = await getAllScans();
      dismissedCount = await countDismissed();
      days = dayRows(scans);
      loaded = true;
      map.setScans(scans);
      app.update();
    },
    unmount: () => map.close(),
    render() {
      const retention = app.settings.retentionDays;
      return html`${header({ title: 'Scan history', subtitle: 'This device', back: () => app.back('/') })}
        ${page(html`
          <form class="card" @submit=${(e: Event) => { e.preventDefault(); go(); }} data-testid="plate-search-form">
            <label for="plate-search" class="field-label">Search plate</label>
            <div class="grid grid-cols-[1fr_auto] gap-2">
              <input id="plate-search" class="field font-plate text-lg tracking-widest uppercase" data-testid="plate-search" maxlength="10" autocomplete="off" autocapitalize="characters" spellcheck="false"
                .value=${plate} @input=${(e: Event) => (plate = (e.target as HTMLInputElement).value)} />
              <button type="submit" class="btn-primary">${icon('search')} Search</button>
            </div>
          </form>
          ${loaded ? html`<div class="mt-4 empty:hidden">${map.render()}</div>` : nothing}
          <h2 class="section-title mt-4">Days</h2>
          ${!loaded
            ? nothing
            : days.length
              ? html`<ul class="mt-2 grid gap-2" data-testid="history-days">${days.map(
                  (d) => html`<li><a href="#/history/${d.day}" class="card flex items-center justify-between gap-3" data-testid="history-day" data-day=${d.day}>
                    <span class="font-plate font-semibold">${formatIsoDate(d.day)}</span>
                    <span class="flex flex-wrap items-center gap-2 text-sm">${d.scans} scan${d.scans === 1 ? '' : 's'}${d.alerts ? statusPill('overstay', `${d.alerts} alert${d.alerts === 1 ? '' : 's'}`) : nothing}${icon('chevron', 'h-4 w-4 text-neutral-500')}</span>
                  </a></li>`,
                )}</ul>`
              : html`<div class="mt-2">${emptyState('No scans yet', '')}</div>`}
          ${loaded && dismissedCount
            ? html`<a href="#/dismissed" class="card mt-4 flex items-center justify-between gap-3" data-testid="dismissed-link">
                <span class="font-semibold">Dismissed captures</span>
                <span class="flex items-center gap-2">${statusPill('dismissed', String(dismissedCount))}<span class="text-neutral-500">${icon('chevron')}</span></span>
              </a>`
            : nothing}
          <p class="mt-3 text-xs text-neutral-600">This device${retention ? ` · kept ${retention} days` : ''}</p>
        `)}`;
    },
  };
}

/** 35d: one day's scans with their positions. */
export function dayView(p: Record<string, string>, app: App): View {
  const day = p.day === 'today' ? dayOf(Date.now()) : (p.day ?? '');
  let scans: ScanRecord[] = [];
  let lists: PlateList[] = [];
  let observations: Observation[] = [];
  let loaded = false;
  let selected: string | null = null;
  const urls = new UrlBag();
  const select = (id: string) => {
    selected = id;
    app.update();
    document.getElementById(`scan-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const dayMap = scanLocationMap(() => app.update(), { testId: 'day-location-map', pinTestId: 'day-pin', select });
  return {
    async mount() {
      const d = await loadAll();
      lists = d.lists;
      observations = d.observations;
      scans = scansOn(d.scans, day);
      loaded = true;
      dayMap.setScans(scans, new Set(alertsFor(d.scans, day).map(({ scan }) => scan.id)));
      app.update();
    },
    unmount() { dayMap.close(); urls.revokeAll(); },
    render() {
      return html`${header({ title: formatIsoDate(day), subtitle: loaded ? `${scans.length} scan${scans.length === 1 ? '' : 's'}` : undefined, back: () => app.back('/history') })}
        ${page(html`
          <div class="grid items-start gap-3 md:grid-cols-2">
          ${dayMap.render()}
          ${!loaded
            ? nothing
            : scans.length
              ? html`<ul class="mt-3 grid gap-2" data-testid="day-scans">${scans.map((s) => scanRow(s, { lists, observations, urls, withDate: false, highlight: selected === s.id }))}</ul>`
              : html`<div class="mt-3">${emptyState('No scans on this day', '')}</div>`}
          </div>
        `)}`;
    },
  };
}

/** Permit facts as in the permit pop-up (S32 32a), with validity; no "applies here" without a segment (35g.1). */
function allowCard(hit: Extract<ListHit, { kind: 'allow' }>): TemplateResult {
  const v = permitValidity(hit.entry, Date.now());
  const e = hit.entry;
  return html`<li class="card text-sm ${v.status === 'valid' ? 'border-2 border-active' : 'border-2 border-alert'}" data-testid="plate-list-allow" data-validity=${v.status}>
    <div class="flex flex-wrap items-center gap-2">${v.status === 'valid' ? statusPill('permit_valid', 'Valid') : statusPill('overstay', v.notYetValid ? 'Not started' : 'Expired')}<span class="font-semibold">${hit.list.name}</span></div>
    <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
      ${e.permitNo ? html`<dt class="text-neutral-600">Permit</dt><dd class="font-plate">${e.permitNo}</dd>` : nothing}
      ${e.label ? html`<dt class="text-neutral-600">Holder</dt><dd>${e.label}</dd>` : nothing}
      ${e.validFrom || e.validTo ? html`<dt class="text-neutral-600">Valid</dt><dd class="font-plate">${e.validFrom ? formatIsoDate(e.validFrom) : '—'} → ${e.validTo ? formatIsoDate(e.validTo) : '—'}</dd>` : nothing}
      ${describeVehicle(e) ? html`<dt class="text-neutral-600">Vehicle</dt><dd>${describeVehicle(e)}</dd>` : nothing}
    </dl>
  </li>`;
}

function listCard(hit: ListHit): TemplateResult {
  if (hit.kind === 'allow') return allowCard(hit);
  if (hit.kind === 'hot')
    return html`<li class="card text-sm border-2 border-alert" data-testid="plate-list-hot">
      <div class="flex flex-wrap items-center gap-2">${statusPill('hot_sighting', 'Hot list')}<span class="font-semibold">${hit.list.name}</span></div>
      ${hit.entry.alertMessage ? html`<p class="mt-1 font-semibold">${hit.entry.alertMessage}</p>` : nothing}
    </li>`;
  const o = hit.observation;
  const running = o?.status === 'active';
  return html`<li><a href="#/list/${hit.list.id}" class="card block text-sm" data-testid="plate-list-timed" data-state=${running ? 'timing' : 'not_now'}>
    <div class="flex flex-wrap items-center gap-2">${running ? statusPill('timing', 'Being timed') : statusPill('not_in_force', 'Not now')}<span class="font-semibold">${hit.list.name}</span></div>
    ${o ? html`<p class="mt-1 text-neutral-700">First sighting today <span class="font-plate">${formatClock(o.startedAt)}</span>${o.closedReason === 'seen_elsewhere' ? ' · closed: seen in another location' : ''}</p>` : html`<p class="mt-1 text-neutral-700">Scanned here today.</p>`}
  </a></li>`;
}

/** 35e / 35f / 35g: plate search results, its scans and its lists. */
export function plateView(p: Record<string, string>, app: App, tab: 'summary' | 'scans' | 'lists' = 'summary'): View {
  const plate = normalisePlate(decodeURIComponent(p.plate ?? ''));
  let res: PlateSearch | null = null;
  let lists: PlateList[] = [];
  let observations: Observation[] = [];
  /** WS3 4.2: the council's history from every officer, when switched on (off by default). */
  let shared: { state: 'off' } | { state: 'loading' } | { state: 'error'; message: string } | { state: 'ok'; rows: SharedSighting[] } = { state: 'off' };
  const urls = new UrlBag();
  const base = `/plate/${encodeURIComponent(plate)}`;
  const loadShared = async () => {
    const h = host();
    if (!app.settings.sharedHistory || !h?.plateHistory) return;
    shared = { state: 'loading' };
    app.update();
    try {
      shared = { state: 'ok', rows: (await h.plateHistory(plate)).filter((x) => !x.mine) };
    } catch (e) {
      shared = { state: 'error', message: (e as Error).message };
    }
    app.update();
  };
  const sharedSection = () =>
    shared.state === 'off'
      ? nothing
      : html`<section class="mt-4" data-testid="shared-history">
          <h2 class="section-title">Other officers</h2>
          ${shared.state === 'loading'
            ? html`<p class="text-sm text-neutral-600">Loading…</p>`
            : shared.state === 'error'
              ? html`<p class="text-sm text-neutral-600" data-testid="shared-history-error">Not available: ${shared.message}</p>`
              : shared.rows.length
                ? html`<ul class="card divide-y divide-neutral-200 py-1">${shared.rows.map((x) => html`<li class="flex flex-wrap items-center gap-2 py-2 text-sm" data-testid="shared-sighting">
                    <span class="font-plate">${formatDateTime(x.capturedAt)}</span><span class="text-neutral-700">${x.outcome.replace(/_/g, ' ')}</span><span class="font-plate text-neutral-600">${homeCouncil().toUpperCase()}</span></li>`)}</ul>`
                : html`<p class="text-sm text-neutral-600">No sightings by other officers.</p>`}
        </section>`;
  const didYouMean = () =>
    res?.lookalikes.length
      ? html`<p class="mt-2 text-sm" data-testid="plate-lookalikes">Did you mean ${res.lookalikes.map((x, i) => html`${i ? ', ' : ''}<a class="link font-plate" href="#/plate/${encodeURIComponent(x)}">${x}</a>`)}?</p>`
      : nothing;
  const summaryCard = (title: string, n: number, href: string | null, testid: string, note?: string) => html`<li>
    ${href && n
      ? html`<a href=${href} class="card flex items-center justify-between gap-3" data-testid=${testid} data-count=${n}><span class="font-semibold">${title}</span><span class="flex items-center gap-2"><span class="font-plate text-lg">${n}</span>${icon('chevron', 'h-4 w-4 text-neutral-500')}</span></a>`
      : html`<div class="card flex items-center justify-between gap-3" data-testid=${testid} data-count=${n}><span class="font-semibold">${title}</span><span class="font-plate text-lg">${n}</span></div>`}
    ${note ? html`<p class="mt-1 px-1 text-xs text-neutral-600">${note}</p>` : nothing}
  </li>`;
  const summary = (r: PlateSearch) => html`<ul class="mt-3 grid gap-2">
      ${summaryCard('Lists', r.lists.length, `#${base}/lists`, 'plate-lists-count')}
      ${summaryCard('Infringements', r.infringements.length, null, 'plate-infringements-count')}
      ${r.infringements.map((s) => html`<li><a href="#/record/${s.id}" class="card flex flex-wrap items-center gap-2 text-sm" data-testid="plate-infringement">${issuedPill(s)}<span class="font-plate">${formatInfringementNumber(s.infringement!.number)}</span><span class="text-neutral-600">${formatDateTime(s.meta.capturedAt)}</span></a></li>`)}
      ${summaryCard('Scans', r.scans.length, `#${base}/scans`, 'plate-scans-count')}
    </ul>`;
  return {
    async mount() {
      const d = await loadAll();
      lists = d.lists;
      observations = d.observations;
      res = searchPlate(plate, { ...d, now: Date.now() });
      app.update();
      if (tab === 'summary') void loadShared();
    },
    unmount: () => urls.revokeAll(),
    render() {
      const title = tab === 'scans' ? `Scans · ${plate}` : tab === 'lists' ? `Lists · ${plate}` : plate;
      return html`${header({ title, subtitle: tab === 'summary' ? 'Search results on this device' : undefined, back: () => app.back(tab === 'summary' ? '/history' : base) })}
        ${page(html`
          ${tab === 'summary' ? html`<div class="flex items-center gap-2">${plateBadge(plate, 'lg')}</div>${didYouMean()}` : nothing}
          ${!res
            ? nothing
            : tab === 'summary'
              ? html`${summary(res)}${sharedSection()}`
              : tab === 'scans'
                ? res.scans.length
                  ? html`<ul class="mt-1 grid gap-2" data-testid="plate-scans">${res.scans.map((s) => scanRow(s, { lists, observations, urls, withDate: true }))}</ul>`
                  : emptyState('No scans', '')
                : res.lists.length
                  ? html`<ul class="mt-1 grid gap-2" data-testid="plate-lists">${res.lists.map(listCard)}</ul>`
                  : emptyState('Not on any list', '')}
        `)}`;
    },
  };
}
