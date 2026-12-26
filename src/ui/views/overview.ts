/**
 * The overview (owner 24/12/2026): the shift at a glance and one tap to start a scan run on the
 * segment the handset is on. Everything about lists is on the Lists page (`lists.ts`).
 */
import { html, nothing, type TemplateResult } from 'lit-html';
import { backendState, homeCouncil, onBackendChange } from '../../lib/backend';
import { getAllActiveObservations, getLists, getScansForObservation, getScansSince } from '../../lib/db';
import { sideName } from '../../lib/displayText';
import { inCouncil } from '../../lib/councilFilter';
import { geo } from '../../lib/geo';
import { todaySummary } from '../../lib/history';
import { officerNumber } from '../../lib/host';
import { issuedByOfficer, issuedSince } from '../../lib/issuedList';
import { centreFor, guessedPosition, placeUnknownKerbs, pointsFor } from '../../lib/kerbPositions';
import { councilName } from '../../lib/listIndex';
import { isActiveList, policyContext } from '../../lib/listPolicy';
import { NO_LIST_ID } from '../../lib/noList';
import { awaitingReview } from '../../lib/patrolReview';
import { getScanPick, pickEnded, scanTarget, setScanPick, type ScanTarget } from '../../lib/scanTarget';
import type { KerbList } from '../../lib/segmentPosition';
import { localDateString } from '../../lib/time';
import type { PlateList } from '../../lib/types';
import type { App, View } from '../app';
import { header, icon, LIST_TYPE_META, page } from '../components';
import { followPosition } from '../followPosition';
import { kerbLabel, kerbStatus, type KerbLabel } from '../kerbCard';

const isKerb = (l: PlateList): l is KerbList => l.type === 'timed' || l.type === 'permit_zone';

export function overviewView(_p: Record<string, string>, app: App): View {
  let lists: PlateList[] = [];
  let today = { scans: 0, alerts: 0 };
  /** Infringements this officer issued today (owner 15/12/2026: the officer's own list). */
  let issuedToday = 0;
  /** Owner 13/12/2026: patrol plates whose review never happened (app closed), oldest list first. */
  let toReview: { count: number; listId: string } | null = null;
  let loaded = false;
  let timer: number | undefined;
  let stopFollowing: (() => void) | undefined;
  let unsubscribe: (() => void) | undefined;
  /** The local day the lists and today's counts were loaded for: an officer's list lasts one day. */
  let day = '';

  const load = async () => {
    day = localDateString(Date.now());
    const policy = policyContext();
    lists = (await getLists()).filter((l) => isActiveList(l, policy));
    const pick = getScanPick();
    if (pick && pick.kind !== 'none' && !lists.some((l) => l.id === pick.id)) setScanPick(null);
    const active = await getAllActiveObservations();
    const waiting = (await awaitingReview().catch(() => [])).filter((e) => e.observationId === null || active.some((o) => o.id === e.observationId && o.lastScanId === e.scanId)).sort((a, b) => a.at - b.at);
    toReview = waiting.length ? { count: waiting.length, listId: waiting[0]!.listId } : null;
    // Today's scans plus the earlier scans of their timings (a timing can start before midnight), so a
    // 702 is judged on the timing's payment as on Alerts today; only today's scans are counted.
    const midnight = new Date(Date.now()).setHours(0, 0, 0, 0);
    const todays = await getScansSince(midnight);
    const obsIds = [...new Set(todays.map((s) => s.observationId).filter((x): x is string => !!x))];
    const earlier = (await Promise.all(obsIds.map((id) => getScansForObservation(id)))).flat().filter((s) => !todays.some((t) => t.id === s.id));
    today = todaySummary([...todays, ...earlier], Date.now());
    issuedToday = issuedSince(issuedByOfficer([...todays, ...earlier], officerNumber(app.settings.officerNumber)), midnight);
    loaded = true;
    app.update();
  };

  const readTarget = (now: number): ScanTarget => {
    const pick = getScanPick();
    // A council chosen in Settings limits what GPS picks; a list the officer picked themselves stands.
    const council = app.settings.council;
    const target = scanTarget({
      lists: council ? lists.filter((l) => inCouncil(l, council, homeCouncil()) || (pick?.kind === 'list' && pick.id === l.id)) : lists, points: pointsFor, centre: centreFor, guessed: guessedPosition, now, pick,
      fix: geo.state.status === 'fix' ? geo.state.fix : null, accuracyLimit: app.settings.accuracyWarnMetres,
    });
    if (pickEnded(target, pick)) setScanPick(null);
    return target;
  };

  /** Redraw, reloading first when midnight has passed (PR 158 review). */
  const refresh = () => {
    if (loaded && localDateString(Date.now()) !== day) void load();
    else app.update();
  };
  const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };

  const open = (id: string) => app.navigate(`/scan/${id}?from=home`);
  /** Start a run: never on a list that expired since the card was drawn. */
  const scan = (id: string) => {
    const list = lists.find((l) => l.id === id);
    if (list && !isActiveList(list, policyContext())) {
      app.toast('That list was for one day only.', 'warn');
      void load();
      return;
    }
    open(id);
  };
  const change = () => app.navigate('/choose');

  const tile = (href: string, n: number, label: string, testid: string, alert = false) => html`<a href=${href} data-testid=${testid}
      class="min-w-0 rounded-md border bg-surface p-3 shadow-sm ${alert ? 'border-2 border-alert' : 'border-neutral-200'}">
      <span class="block font-plate text-2xl font-bold">${n}</span>
      <span class="flex items-center gap-1 text-sm text-neutral-700">${alert ? html`<span class="text-alert-strong">${icon('alert', 'h-4 w-4')}</span>` : nothing}${label}</span>
    </a>`;

  const cardHead = (label: string) => html`<h2 class="text-sm font-semibold text-neutral-600" data-testid="scan-card-head">${label}</h2>`;

  /** The card's last row: Change at the bottom right (owner 25/12/2026), clear of the segment name. */
  const cardFoot = (canUseLocation = false) => html`<div class="mt-3 flex flex-wrap items-center justify-between gap-2" data-testid="scan-card-foot">
      ${canUseLocation ? useLocation() : nothing}
      <button type="button" class="chip-button ml-auto flex-none" data-testid="scan-change" @click=${change}>Change</button>
    </div>`;

  const segmentLines = (k: KerbLabel, own = true) => html`<p class="text-xl font-bold wrap-anywhere" data-testid="scan-card-title">${k.title}</p>
    <p class="text-sm text-neutral-800 wrap-anywhere">${k.between}</p>
    ${own ? [k.part, k.name].filter(Boolean).map((x) => html`<p class="text-sm text-neutral-700 wrap-anywhere">${x}</p>`) : nothing}`;

  const useLocation = () => html`<button type="button" class="btn-ghost min-h-11 px-0 py-2" data-testid="scan-use-location"
      @click=${() => { setScanPick(null); app.update(); }}>${icon('locate')} Use my location</button>`;

  /** One button per list the officer may mean: its side, or its street where they are on different streets. */
  const chooseCard = (t: Extract<ScanTarget, { kind: 'choose' }>, now: number) => {
    const labels = t.lists.map((l) => kerbLabel(l, t.lists));
    const one = new Set(labels.map((k) => `${k.title}|${k.between}`)).size === 1;
    const sides = t.lists.map((l) => l.segment.side);
    const sameSide = new Set(sides).size < sides.length;
    return html`${cardHead(!one ? 'Which segment?' : sameSide ? 'Which list?' : 'Which side?')}
      ${one ? segmentLines(labels[0]!, false) : nothing}
      <div class="mt-3 grid gap-2">${t.lists.map((l, i) => { const k = labels[i]!; return html`<button type="button" class="flex min-h-12 w-full flex-wrap items-center justify-between gap-2 rounded-md border-2 border-primary bg-surface px-3 py-2 text-left"
          data-testid="scan-choice" data-list-id=${l.id} @click=${() => { setScanPick({ kind: 'here', id: l.id }); app.update(); }}>
          <span class="min-w-0"><span class="block font-semibold">${one ? k.side : `${k.title} · ${k.side}`}</span>
            ${[one ? '' : k.between, k.part, k.name].filter(Boolean).map((x) => html`<span class="block text-sm text-neutral-700 wrap-anywhere">${x}</span>`)}</span>
          ${kerbStatus(l, now)}
        </button>`; })}</div>
      ${cardFoot()}`;
  };

  const scanCard = (t: ScanTarget, now: number): TemplateResult => {
    switch (t.kind) {
      case 'ready':
      case 'blocked': {
        const l = t.list;
        const mine = t.by === 'gps' || getScanPick()?.kind === 'here';
        const label = mine ? 'Your segment' : 'Chosen list';
        return html`${cardHead(isKerb(l) ? `${label} · ${sideName(l.segment.side)}` : label)}
          ${isKerb(l)
            ? html`${segmentLines(kerbLabel(l, lists.filter(isKerb)))}<div class="mt-2">${kerbStatus(l, now)}</div>`
            : html`<p class="text-xl font-bold wrap-anywhere" data-testid="scan-card-title">${l.name}</p><p class="text-sm text-neutral-700">${LIST_TYPE_META[l.type].label}</p>`}
          ${t.kind === 'blocked' ? html`<a class="link mt-2 inline-flex min-h-11 items-center text-sm" href=${`#/list/${l.id}`} data-testid="scan-open-list">Report the restrictions</a>` : nothing}
          ${cardFoot(t.by === 'officer')}`;
      }
      case 'choose':
        return chooseCard(t, now);
      case 'no_list':
        return html`${cardHead('No list')}
          <p class="text-xl font-bold" data-testid="scan-card-title">Check only</p>
          <p class="text-sm text-neutral-700">Hot lists and open timings. No timer.</p>
          ${cardFoot(true)}`;
      case 'no_gps': {
        const s = geo.state.status;
        return html`${cardHead('Your segment')}
          <p class="text-md font-semibold" data-testid="scan-card-title">${s === 'denied' ? 'Location is off' : s === 'unsupported' || s === 'error' ? 'No GPS' : s === 'fix' ? 'GPS not precise enough' : 'Finding your segment…'}</p>`;
      }
      case 'no_segment':
        return html`${cardHead('Your segment')}
          <p class="text-md font-semibold" data-testid="scan-card-title">No listed segment here</p>
          ${app.settings.council ? html`<p class="text-sm text-neutral-700" data-testid="scan-council">${councilName(app.settings.council)} only</p>` : nothing}`;
    }
  };

  /** The action bar: Scan, or with nothing to apply the two ways to start anyway. */
  const actions = (t: ScanTarget | null): TemplateResult => {
    const noList = html`<button type="button" class="btn-secondary w-full" data-testid="scan-no-list" @click=${() => scan(NO_LIST_ID)}>Scan with no list</button>`;
    if (!t) return html`<button type="button" class="btn-primary w-full" data-testid="overview-add-list" @click=${() => app.navigate('/lists')}>${icon('plus')} Add a list</button>${noList}`;
    if (t.kind === 'no_gps' || t.kind === 'no_segment')
      return html`<button type="button" class="btn-primary w-full" data-testid="scan-choose" @click=${change}>Choose list</button>${noList}`;
    const id = t.kind === 'ready' ? t.list.id : t.kind === 'no_list' ? NO_LIST_ID : null;
    return html`<button type="button" class="btn-primary w-full py-4 text-lg" data-testid="overview-scan" ?disabled=${id === null} @click=${() => { if (id) scan(id); }}>${icon('camera', 'h-6 w-6', 1.75)} Scan</button>`;
  };

  return {
    async mount() {
      let lastRemote = backendState().remoteChanges;
      unsubscribe = onBackendChange(() => {
        // WS5: lists or tags changed on another handset or in CommandMAPS: reload them.
        const remote = backendState().remoteChanges;
        if (remote === lastRemote) return;
        lastRemote = remote;
        void load();
      });
      stopFollowing = followPosition(() => { if (loaded) app.update(); });
      timer = window.setInterval(refresh, 30_000);
      document.addEventListener('visibilitychange', onVisible);
      await load();
      void placeUnknownKerbs(lists.filter(isKerb), () => app.update());
    },
    unmount() {
      stopFollowing?.();
      unsubscribe?.();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    },
    render() {
      const now = Date.now();
      const target = loaded && lists.length ? readTarget(now) : null;
      return html`${header({
          title: 'PlateWatch',
          hideTitle: true,
          actions: html`
            <button type="button" class="btn-chrome" aria-label="Map" data-testid="header-map" @click=${() => app.navigate('/map')}>${icon('map')}</button>
            <button type="button" class="btn-chrome" aria-label="Settings" @click=${() => app.navigate('/settings')}>${icon('settings')}</button>
          `,
        })}
        ${page(!loaded ? html`<p class="text-neutral-600">Loading…</p>` : html`<div class="grid gap-3">
          ${toReview ? html`<section class="card flex items-center gap-3 border-2 border-alert" data-testid="patrol-review-waiting">
              <span class="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold"><span class="text-alert-strong">${icon('alert')}</span>${toReview.count === 1 ? '1 plate' : `${toReview.count} plates`} to review</span>
              <button type="button" class="btn-primary" data-testid="patrol-review-open" @click=${() => open(toReview!.listId)}>Review</button>
            </section>` : nothing}
          <section class="grid grid-cols-3 gap-2" aria-label="Today" data-testid="today-summary" data-scans=${today.scans} data-alerts=${today.alerts}>
            ${tile('#/history', today.scans, 'Scans', 'today-scans')}
            ${tile('#/alerts', today.alerts, 'Alerts', 'today-alerts', today.alerts > 0)}
            ${tile('#/issued', issuedToday, 'Issued', 'today-issued')}
          </section>
          <a href="#/lists" class="card flex min-h-14 items-center justify-between gap-3 py-3" data-testid="overview-lists">
            <span class="text-md font-semibold">Lists</span>
            <span class="flex items-center gap-2"><span class="font-plate font-semibold">${lists.filter((l) => inCouncil(l, app.settings.council, homeCouncil())).length.toLocaleString('en-AU')}</span><span class="text-neutral-500">${icon('chevron')}</span></span>
          </a>
          <section class="card" data-testid="scan-card" data-kind=${target?.kind ?? 'empty'} data-list-id=${target && 'list' in target ? target.list.id : nothing}>
            ${target ? scanCard(target, now) : html`<p class="text-md font-semibold">No lists yet</p>`}
          </section>
        </div>`)}
        ${loaded ? html`<div class="fixed inset-x-0 bottom-0 z-30 border-t border-neutral-200 bg-surface px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] shadow-lg">
          <div class="mx-auto grid w-full max-w-xl gap-2">${actions(target)}</div>
        </div>` : nothing}`;
    },
  };
}
