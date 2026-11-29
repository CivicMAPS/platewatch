import { html, nothing } from 'lit-html';
import { getAllHotEvents, getAllObservations, getAllScans, getLists, getOutbox } from '../../lib/db';
import { effectivePayment, offenceFor } from '../../lib/offence';
import { permitValidity } from '../../lib/permit';
import { comparePlates, isValidPlate, plateKey } from '../../lib/plate';
import { formatClock, formatDateTime, formatDuration, localDateString } from '../../lib/time';
import type { HotListEvent, Observation, PlateList, ScanRecord } from '../../lib/types';
import { isConfigured } from '../../lib/backend';
import { canIssueInfringement } from '../../lib/infringement';
import { header, page, plateBadge, statusPill, TONE_PILL, UrlBag } from '../components';
import { locationMap } from '../locationMap';
import type { App, View } from '../app';

type Alert = 'Overstay · 701' | 'Payment · 702' | 'Hot list' | 'Look-alike';

export function scanAlerts(scan: ScanRecord, timing?: Observation): Alert[] {
  const at = scan.meta.capturedAt;
  const offer = timing && offenceFor({ ...timing, payment: scan.payment ? effectivePayment(scan.payment, at) : undefined }, at);
  const alerts: Alert[] = [];
  if (scan.outcome === 'overstay' || scan.alertDismissal || scan.infringement?.offenceCode === '701') alerts.push('Overstay · 701');
  else if (offer?.code === '702' || scan.infringement?.offenceCode === '702') alerts.push('Payment · 702');
  if (scan.outcome === 'hot_sighting') alerts.push('Hot list');
  if (scan.lookalikes?.length) alerts.push('Look-alike');
  return alerts;
}

const dayLabel = (day: string) => day.split('-').reverse().join('/');
const scanOrder = (a: ScanRecord, b: ScanRecord) => b.meta.capturedAt - a.meta.capturedAt || b.createdAt - a.createdAt;

export function historyView(mode: 'days' | 'alerts' | 'day' | 'plate' | 'scans' | 'lists' | 'issues') {
  return (params: Record<string, string>, app: App): View => {
    let scans: ScanRecord[] = [];
    let lists: PlateList[] = [];
    let timings = new Map<string, Observation>();
    let hotEvents: HotListEvent[] = [];
    let pending = new Map<string, string>();
    let selected: string | null = null;
    let query = '';
    let ready = false;
    const today = localDateString(Date.now());
    const day = params.day || today;
    const key = plateKey(params.plate ?? '');
    const alert = (s: ScanRecord) => scanAlerts(s, timings.get(s.observationId ?? ''));
    const exact = () => scans.filter((s) => s.key === key);
    const plateLists = () => lists.filter((list) => list.type === 'hot' || list.type === 'allow'
      ? list.entries.some((entry) => entry.key === key)
      : list.type === 'timed' && [...timings.values()].some((timing) => timing.listId === list.id && timing.key === key && localDateString(timing.startedAt) === today));
    const issues = () => exact().filter((s) => s.infringement || s.infringementHistory?.length);
    const dayMap = mode === 'day' ? locationMap(() => app.update()) : undefined;
    const scanLocations = (items: readonly ScanRecord[]) => {
      const pins = items.flatMap((scan) => scan.meta.location ? [{
        id: scan.id, fix: scan.meta.location, selected: scan.id === selected,
        marker: html`<button type="button" class="flex h-11 w-11 items-center justify-center rounded-full focus-visible:ring-2 aria-pressed:ring-2 aria-pressed:ring-primary"
          aria-label=${`${scan.plate} at ${formatClock(scan.meta.capturedAt)}`} aria-pressed=${scan.id === selected}
          @click=${() => {
            selected = scan.id;
            app.update();
            document.getElementById(`history-${scan.id}`)?.scrollIntoView({ block: 'nearest' });
          }}>
          <span class="h-4 w-4 rounded-full border-2 border-white shadow ${alert(scan).length ? 'bg-alert' : 'bg-pending'}"></span>
        </button>`,
      }] : []);
      if (!pins.length) return html`<div class="card self-start text-sm text-neutral-600">No recorded GPS locations.</div>`;
      return dayMap?.render({
        title: 'Scan locations', testId: 'day-location-map', label: 'Recorded GPS locations, north up', interactive: true, pins,
        summary: html`<p>${pins.length} of ${items.length} scans with GPS</p>`,
      });
    };
    const row = (scan: ScanRecord) => {
      const name = lists.find((list) => list.id === scan.listId)?.name ?? scan.meta.segment?.street ?? 'Patrol scan';
      const labels = alert(scan);
      const state = scan.infringement;
      const at = scan.meta.capturedAt;
      const timing = timings.get(scan.observationId ?? '');
      const response = hotEvents.find((event) => event.scanId === scan.id && event.response)?.response;
      return html`<li id=${`history-${scan.id}`} class="scroll-mt-20 ${selected === scan.id ? 'bg-pending-bg' : ''}">
        <a class="flex min-h-16 items-center gap-3 rounded-md px-2 py-3 focus-visible:ring-2" href=${`#/record/${scan.id}`}>
          ${scan.thumb.size ? html`<img class="h-12 w-16 flex-none rounded object-cover" alt="" src=${urls.get(scan.thumb)} loading="lazy" />` : nothing}
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">${plateBadge(scan.plate)}
              ${state && ['issued', 'void_requested'].includes(state.status) ? html`<span class="rounded border px-2 py-0.5 text-xs font-bold ${TONE_PILL.issued}">PIN issued</span>`
                : scan.alertDismissal ? statusPill('dismissed') : labels.length ? labels.map((label) => statusPill('verify', label)) : statusPill(scan.outcome === 'recorded' ? 'timing' : scan.outcome === 'within_allowance' ? 'within_allowance' : scan.outcome === 'permit_valid' ? 'permit_valid' : 'reviewed', scan.outcome === 'recorded' ? 'First sighting' : undefined)}
            </div>
            <p class="mt-1 text-xs text-neutral-600">${name} · ${mode === 'day' || mode === 'alerts' ? formatClock(at) : formatDateTime(at)}
              ${timing && timing.firstScanId !== scan.id ? ` · ${formatDuration(Math.max(0, at - timing.startedAt))}` : ''}</p>
            ${response ? html`<p class="text-xs font-semibold">${response === 'code1' ? 'Code 1 raised' : 'Safe & clear'}</p>` : nothing}
            ${pending.has(scan.id) && isConfigured() ? html`<p class="text-xs text-alert-strong">${pending.get(scan.id)}</p>` : nothing}
            ${state?.sync && state.sync !== 'synced' ? html`<p class="text-xs text-alert-strong">Infringement ${state.sync}</p>` : nothing}
          </div>
        </a>
      </li>`;
    };
    const urls = new UrlBag();
    const rows = (items: ScanRecord[]) => items.length ? html`<ul class="card divide-y divide-neutral-200 py-0">${items.map(row)}</ul>` : html`<p class="card text-sm text-neutral-600">No scans to show.</p>`;
    const tile = (label: string, count: number, path: string) => html`<a class="card flex min-h-14 items-center justify-between font-semibold" href=${`#${path}`}><span>${label}</span><span class="font-plate">${count} →</span></a>`;
    const renderDays = () => {
      const groups = new Map<string, ScanRecord[]>();
      for (const scan of scans) {
        const d = localDateString(scan.meta.capturedAt);
        const group = groups.get(d) ?? [];
        group.push(scan);
        groups.set(d, group);
      }
      return html`<form class="card mb-4 grid grid-cols-[1fr_auto] items-end gap-2" @submit=${(e: Event) => {
        e.preventDefault();
        if (isValidPlate(query)) app.navigate(`/history/plate/${plateKey(query)}`);
      }}>
        <label><span class="field-label">Search plate</span><input type="search" class="field font-plate uppercase" maxlength="16" required autocomplete="off" .value=${query} @input=${(e: Event) => { query = (e.target as HTMLInputElement).value; app.update(); }} /></label>
        <button class="btn-primary" ?disabled=${!isValidPlate(query)}>Search</button>
      </form>
      <div class="grid gap-2">${[...groups.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([d, group]) =>
        tile(`${dayLabel(d)} · ${group.filter((scan) => alert(scan).length).length} alerts`, group.length, `/history/day/${d}`))}
        ${groups.size ? nothing : html`<p class="card text-sm text-neutral-600">No scan history on this device.</p>`}
      </div>`;
    };
    const renderPlate = () => {
      const similar = [...new Set(scans.filter((scan) => comparePlates(key, scan.key) === 'possible').map((scan) => scan.key))].sort();
      return html`<div class="grid gap-2">
        ${similar.length ? html`<p class="card text-sm">Did you mean ${similar.map((k) => html`<a class="link mr-2 font-plate" href=${`#/history/plate/${k}`}>${k}</a>`)}?</p>` : nothing}
        ${tile('Lists', plateLists().length, `/history/plate/${key}/lists`)}
        ${canIssueInfringement() || issues().length ? tile('Infringements', issues().length, `/history/plate/${key}/issues`) : nothing}
        ${tile('Scans', exact().length, `/history/plate/${key}/scans`)}
      </div>`;
    };
    const renderLists = () => {
      const matches = plateLists();
      return html`<div class="grid gap-2">${matches.length ? matches.map((list) => html`<a class="card block" href=${`#/list/${list.id}`}>
        <p class="font-semibold">${list.name}</p>
        ${list.type === 'allow' ? list.entries.filter((entry) => entry.key === key).map((entry) => {
          const validity = permitValidity(entry, Date.now()).status;
          return html`<div class="mt-2 text-sm">${statusPill(validity === 'valid' ? 'permit_valid' : 'not_valid', validity)} ${entry.permitNo ?? ''}
            <p class="mt-1 text-neutral-600">${[entry.rpa ? `RPA ${entry.rpa}` : '', entry.address?.street, entry.validTo ? `Until ${dayLabel(entry.validTo)}` : ''].filter(Boolean).join(' · ')}</p></div>`;
        }) : list.type === 'hot' ? statusPill('hot_sighting', 'Hot list') : statusPill(
          [...timings.values()].some((timing) => timing.listId === list.id && timing.key === key && timing.status === 'active' && timing.windowEndsAt > Date.now()) ? 'timing' : 'not_in_force')}
      </a>`) : html`<p class="card text-sm text-neutral-600">No matching lists on this device.</p>`}</div>`;
    };
    return {
      async mount() {
        const [records, allLists, allTimings, events, outbox] = await Promise.all([getAllScans(), getLists(), getAllObservations(), getAllHotEvents(), getOutbox()]);
        scans = records.sort(scanOrder);
        lists = allLists;
        timings = new Map(allTimings.map((timing) => [timing.id, timing]));
        hotEvents = events;
        pending = new Map(outbox.filter((item) => item.kind === 'scan').map((item) => [item.id, item.rejected ? `Rejected · ${item.lastError}` : item.lastError ? `Waiting to sync · ${item.lastError}` : 'Pending sync']));
        ready = true;
        app.update();
      },
      unmount() {
        dayMap?.close();
        urls.revokeAll();
      },
      render() {
        const items = scans.filter((s) => localDateString(s.meta.capturedAt) === day);
        const title = ({ days: 'Scan history', day: dayLabel(day), alerts: 'Alerts today', plate: `Search results · ${key}`, scans: `Scans · ${key}`, lists: `Lists · ${key}`, issues: `Infringements · ${key}` })[mode];
        const back = mode === 'alerts' || mode === 'days' ? '/' : mode === 'plate' || mode === 'day' ? '/history' : `/history/plate/${key}`;
        return html`${header({ title, subtitle: mode === 'day' ? `${items.length} scans` : undefined, back: () => app.navigate(back) })}
          ${page(!ready ? html`<p>Loading…</p>` : mode === 'days' ? renderDays() : mode === 'plate' ? renderPlate() : mode === 'lists' ? renderLists() :
            mode === 'day' ? html`<div class="grid min-w-0 gap-4 md:grid-cols-2">
              ${scanLocations(items)}
              ${rows(items)}
            </div>` : rows(mode === 'alerts' ? items.filter((scan) => alert(scan).length) : mode === 'issues' ? issues() : exact()))}`;
      },
    };
  };
}
