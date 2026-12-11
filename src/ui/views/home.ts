import { paymentLines } from '../../lib/payment';
import { html, nothing, type TemplateResult } from 'lit-html';
import { countDismissed, getAllObservations, getFlags, getLists } from '../../lib/db';
import { permitListEntries } from '../../lib/permitList';
import {
  categoryOptions, councilInUse, councilName, councilProvider, groupByZone, listHasOption, pickedRows, hasLoadingZone, isAllTimesPermitZone, patrolZones, SEARCH_CATEGORIES, searchHome, zoneKey, zoneLabel, zoneNames,
  type CategoryOption, type FieldMatch, type HomeResult, type SearchCategory, type SearchResult,
} from '../../lib/listIndex';
import { addRecentSearch, clearRecentSearches, recentSearches } from '../../lib/recentSearches';
import { recentLists } from '../../lib/recentLists';
import { betweenText, compareSegments, controlColour, controlLine, recentSearchLabel, restrictionColour, restrictionLine, segmentName, sideCode, type SignColour } from '../../lib/displayText';
import { geo } from '../../lib/geo';
import { isPlaceholderList } from '../../lib/restrictionReport';
import { nextRestrictionStart, restrictionInForce } from '../../lib/restriction';
import { formatUntil } from '../../lib/time';
import type { ListType, Observation, PermitZoneList, PlateList, StreetSide, TimedList } from '../../lib/types';
import { getScansForObservation, getScansSince } from '../../lib/db';
import { todaySummary } from '../../lib/history';
import type { App, View } from '../app';
import { canImportOnDevice, creatableListTypes, isActiveList, policyContext, temporaryLists } from '../../lib/listPolicy';
import { backendState, onBackendChange } from '../../lib/backend';
import { host } from '../../lib/host';
import { emptyState, header, icon, LIST_TYPE_META, page, statusPill, typeChip } from '../components';

export function segmentLabel(l: Pick<TimedList, 'segment'>): string {
  return `${l.segment.street} — between ${l.segment.fromStreet} & ${l.segment.toStreet}`;
}

const SIDE_SHORT: Record<StreetSide, string> = { both: 'both sides', north: 'N side', south: 'S side', east: 'E side', west: 'W side', centre: 'centre', odd: 'odd nos', even: 'even nos' };

/**
 * Owner 09/12/2026 (replaces the 07/12 three-line title): a Home kerb reads
 *   N                                 side of street, one-side kerbs only
 *   ASHLEY ST                         segment name, capitals
 *   clarendon st & halstead st        between streets, lower case
 *   2P / Mon-Fri / 0800-1800          each restriction, in its AS 2700 sign colour
 * From/to keep their stored order. Home only: the scan and list screens keep `segmentLabel`.
 */
export function kerbTitle(seg: Pick<TimedList['segment'], 'street' | 'fromStreet' | 'toStreet' | 'side'>): { side: string; title: string; between: string } {
  return { side: sideCode(seg.side), title: segmentName(seg.street), between: betweenText(seg.fromStreet, seg.toStreet) };
}

const SIGN_CLASS: Record<SignColour, string> = { green: 'text-sign-green border-sign-green', red: 'text-sign-red border-sign-red', blue: 'text-sign-blue border-sign-blue' };

/** A restriction drawn like its kerb sign: white face, AS 2700 coloured lettering and edge. */
const signLine = (text: string, colour: SignColour | null) => html`<span class="inline-block rounded-sm border-2 bg-sign-face px-1.5 font-plate text-xs font-bold ${colour ? SIGN_CLASS[colour] : 'border-neutral-400 text-plate-ink'}"
  data-testid="kerb-restriction" data-sign=${colour ?? 'none'}>${text}</span>`;

/** The kerb's restrictions and signed controls, one sign line each. */
function kerbSigns(l: Pick<TimedList, 'restrictions' | 'untimedControls'>): TemplateResult | typeof nothing {
  const lines = [
    ...l.restrictions.map((r) => signLine(restrictionLine(r), restrictionColour(r))),
    ...(l.untimedControls ?? []).map((c) => signLine(controlLine(c), controlColour(c))),
  ];
  return lines.length ? html`<div class="mt-1 flex flex-wrap gap-1" data-testid="kerb-restrictions">${lines}</div>` : nothing;
}

/** Side (one-side kerbs only), name, between streets, any bay or address part, then the signs. */
function kerbLines(seg: TimedList['segment'], size: 'row' | 'preview' = 'row', signs?: Pick<TimedList, 'restrictions' | 'untimedControls'>): TemplateResult {
  const k = kerbTitle(seg);
  return html`${k.side ? html`<p class="font-plate text-xs font-bold text-neutral-700" data-testid="kerb-side">${k.side}</p>` : nothing}
    <p class="wrap-anywhere ${size === 'preview' ? 'text-lg font-bold' : 'text-sm font-semibold'}" data-testid="kerb-title">${k.title}</p>
    ${k.between ? html`<p class="wrap-anywhere text-sm text-neutral-800" data-testid="kerb-between">${k.between}</p>` : nothing}
    ${seg.subFrom ? html`<p class="wrap-anywhere text-xs text-neutral-700" data-testid="kerb-sub">${seg.subFrom}${seg.subTo ? ` → ${seg.subTo}` : ''}</p>` : nothing}
    ${signs ? kerbSigns(signs) : nothing}`;
}

function listRpas(list: PlateList): string[] {
  if (list.type === 'hot') return [];
  const values = list.type === 'allow' ? list.entries.map((entry) => entry.rpa) : [list.rpa];
  return [...new Set(values.flatMap((value) => value?.trim() ? [value.trim().toUpperCase()] : []))];
}

function assignedToArea(list: PlateList, rpas: string[]): boolean {
  if (list.type === 'allow') return list.entries.length > 0 && list.entries.every((entry) => !!entry.rpa?.trim());
  return ((list.type === 'timed' || list.type === 'permit_zone') && !!zoneKey(list)) || rpas.length > 0;
}

/**
 * Home starts with unassigned lists. Selecting an area or searching brings assigned lists into
 * the finder. Timed lists are grouped by patrol zone and road segment.
 */
export function homeView(_p: Record<string, string>, app: App): View {
  let lists: PlateList[] = [];
  const rpasByList = new Map<string, string[]>();
  const rpaCounts = new Map<string, number>();
  const unassigned = new Set<string>();
  let referenceRoads = 0;
  let active: Observation[] = [];
  let dismissedCount = 0;
  /** Owner direction 09/12/2026: disability and PX2 permits on the permit list. */
  let permitCount = 0;
  /** WS3 3.3: officer lists from earlier days, kept for reuse. */
  let temporaryCount = 0;
  let today = { scans: 0, alerts: 0 };
  let loaded = false;
  let query = '';
  /** Field test 2026-12-07 item 5: tick boxes under the search (none = all four) and recent searches. */
  const categories = new Set<SearchCategory>();
  /**
   * Owner 09/12/2026: with a tick box on, the values under it (zones, streets, areas, meters) are
   * listed below the search, narrowed as the officer types, for officers new to the naming. A pick
   * fills the search and shows only the lists that carry that value exactly.
   */
  let optionsOpen = false;
  let picked: CategoryOption | null = null;
  let recent = recentSearches();
  let previewId: string | undefined;
  let timer: number | undefined;
  let manualArea: { assignment: string; zone: string | null; rpa: string | null } | undefined;
  /** Kind of kerb shown within the area or search: all, permit zones at all times, or loading zones. */
  let kerbKind: 'all' | 'pz' | 'lz' = 'all';
  let unsubscribe: (() => void) | undefined;
  const policy = policyContext();
  const canImport = canImportOnDevice(policy);
  const canCreate = creatableListTypes(policy).length > 0;

  const load = async () => {
    // In EnforcementMAPS an officer list lasts for its day only (OQ26-5).
    const all = await getLists();
    lists = all.filter((l) => isActiveList(l, policy));
    temporaryCount = temporaryLists(all, policy).length;
    rpasByList.clear();
    rpaCounts.clear();
    unassigned.clear();
    referenceRoads = 0;
    for (const list of lists) {
      const rpas = listRpas(list);
      rpasByList.set(list.id, rpas);
      for (const rpa of rpas) rpaCounts.set(rpa, (rpaCounts.get(rpa) ?? 0) + 1);
      if (list.type === 'timed' && list.roadReference && isPlaceholderList(list)) referenceRoads++;
      else if (!assignedToArea(list, rpas)) unassigned.add(list.id);
    }
    const observations = await getAllObservations();
    active = observations.filter((o) => o.status === 'active');
    dismissedCount = await countDismissed();
    permitCount = permitListEntries(await getFlags()).length;
    // Today's scans plus the earlier scans of their timings (a timing can start before midnight), so a
    // 702 is judged on the timing's payment as on Alerts today; only today's scans are counted.
    const todays = await getScansSince(new Date().setHours(0, 0, 0, 0));
    const obsIds = [...new Set(todays.map((s) => s.observationId).filter((x): x is string => !!x))];
    const earlier = (await Promise.all(obsIds.map((id) => getScansForObservation(id)))).flat().filter((s) => !todays.some((t) => t.id === s.id));
    today = todaySummary([...todays, ...earlier], Date.now());
    loaded = true;
    app.update();
  };

  const assignmentKey = () => {
    const context = host();
    return JSON.stringify([context?.officerNumber, context?.patrolArea]);
  };
  const setArea = (zone: string | null, rpa: string | null) => {
    manualArea = { assignment: assignmentKey(), zone, rpa };
    app.update();
  };

  /** A recent list's pill: the kerb (street, between, side), short, or the list's name; the full kerb is read aloud. */
  const recentLabel = (l: PlateList) => {
    if (l.type !== 'timed' && l.type !== 'permit_zone') return l.name;
    const side = sideCode(l.segment.side);
    return `${side ? `${side} ` : ''}${segmentName(l.segment.street)} ${betweenText(l.segment.fromStreet, l.segment.toStreet)}`;
  };
  const recentName = (l: PlateList) => l.type === 'timed' || l.type === 'permit_zone' ? `${segmentLabel(l)}, ${SIDE_SHORT[l.segment.side] ?? l.segment.side}` : l.name;

  /**
   * Owner, 2026-12-07: below the tick boxes, Unassigned and the 4 lists last used on this phone
   * (tap opens the list). Other zones and RPAs are found through search. The area the host assigns,
   * if any, keeps its pill so the officer can return to it.
   */
  const areaFilters = (kerbs: (TimedList | PermitZoneList)[], assignedZone: string | null, assignedRpa: string | null, zone: string | null, rpa: string | null) => {
    const recent = recentLists(lists);
    const names = zoneNames(kerbs);
    const chip = (label: string, n: number, pressed: boolean, pick: () => void) => html`<button type="button" class="chip-button group flex-none whitespace-nowrap"
      aria-pressed=${pressed} data-testid="zone-chip" @click=${pick}>${label} <span class="font-plate text-neutral-600 group-aria-pressed:text-white/80">${n}</span></button>`;
    if (!recent.length && !assignedZone && !assignedRpa && !unassigned.size) return nothing;
    return html`<div class="mb-3 flex max-w-full gap-2 overflow-x-auto pb-1" role="group" aria-label="Unassigned and recent lists">
      ${chip('Unassigned', unassigned.size, !zone && !rpa && !query.trim(), () => { query = ''; setArea(null, null); })}
      ${assignedZone ? chip(zoneLabel(assignedZone, names.get(assignedZone)).replace(/^Patrol zone/, 'Zone'), kerbs.filter((l) => zoneKey(l) === assignedZone).length, zone === assignedZone, () => setArea(assignedZone, null)) : nothing}
      ${assignedRpa ? chip(`RPA ${assignedRpa}`, rpaCounts.get(assignedRpa) ?? 0, rpa === assignedRpa, () => setArea(null, assignedRpa)) : nothing}
      ${recent.map((l) => html`<button type="button" class="chip-button max-w-[13rem] flex-none" data-testid="recent-list" data-list-id=${l.id}
        title=${recentName(l)} aria-label=${`Open ${recentName(l)}`} @click=${() => app.navigate(`/list/${l.id}`)}><span class="truncate">${recentLabel(l)}</span></button>`)}
    </div>`;
  };

  const statusChip = (l: TimedList, now: number): TemplateResult => {
    const inst = restrictionInForce(l, now);
    if (inst) return statusPill('in_force', `${inst.restriction.code} until ${formatUntil(inst.end, now)}`);
    const next = nextRestrictionStart(l, now);
    if (!next && l.noTimedRestrictions) return statusPill('not_in_force', 'No time limit');
    return statusPill('not_in_force', `Not in force${next ? ` · from ${new Intl.DateTimeFormat('en-AU', { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(next.start)}` : ''}`);
  };

  const counts = (l: TimedList, now: number) => {
    const obs = active.filter((o) => o.listId === l.id && o.windowEndsAt > now);
    return { tracked: obs.length, overdue: obs.filter((o) => !o.paymentOnly && now - o.startedAt >= (o.limitMinutes + o.graceMinutes) * 60_000).length };
  };

  const scanButton = (l: PlateList) => html`<button type="button" class="btn-primary min-h-11 flex-none px-3" aria-label=${`Scan ${l.name}`} data-testid="row-scan" @click=${() => app.navigate(`/scan/${l.id}`)}>${icon('camera')}</button>`;

  /** Tapping a result opens the segment's list detail; the search is kept as a recent one. */
  const openResult = (l: TimedList) => {
    if (query.trim()) recent = addRecentSearch(query);
    app.navigate(`/list/${l.id}`);
  };

  const timedRow = (l: TimedList, now: number, matches: FieldMatch[], flat = false): TemplateResult => {
    const c = counts(l, now);
    const ids = [l.displayId ?? '', l.rpa ? `RPA ${l.rpa}` : '', ...paymentLines(l.payment).map((p) => p.replace('Parking area', 'Area').replace('AreaNumber ', '').replace('ParkingZone ', ''))].filter(Boolean);
    return html`<li class="flex items-center gap-2 py-2" data-testid="timed-row" data-list-id=${l.id}>
      <button type="button" class="min-w-0 flex-1 text-left" @click=${() => {
        if (flat || !matchMedia('(min-width: 768px)').matches) openResult(l);
        else { previewId = l.id; app.update(); }
      }}>
        ${kerbLines(l.segment, 'row', l)}
        <div class="mt-1 flex flex-wrap items-center gap-1.5">
          ${(l.restrictions.length || l.untimedControls?.length || l.noTimedRestrictions) ? statusChip(l, now) : statusPill('restrictions_to_enter')}
          ${c.tracked ? html`<span class="text-xs text-neutral-700">${c.tracked} tracked</span>` : nothing}
          ${c.overdue ? statusPill('overdue', `${c.overdue} overdue`) : nothing}
          ${ids.length ? html`<span class="min-w-0 max-w-full font-plate text-xs wrap-anywhere text-neutral-600">${ids.join(' · ')}</span>` : nothing}
        </div>
        ${matches.length ? html`<p class="mt-0.5 text-xs font-medium wrap-anywhere text-secondary">${matches.map((m) => `${m.label} ${m.value}`).join(' · ')}</p>` : nothing}
      </button>
      ${scanButton(l)}
    </li>`;
  };

  const timedSection = (now: number, results: readonly SearchResult[]): TemplateResult | typeof nothing => {
    if (!results.length) return nothing;
    const matchesById = new Map(results.map((r) => [r.list.id, r.matches]));
    const groups = groupByZone(results.map((r) => r.list));
    return html`<section class="mb-6 min-w-0" data-testid="timed-section">
      <h2 class="section-title">Timed lists</h2>
      ${groups.map((g) => {
            const zoneLists = g.streets.flatMap((st) => st.lists);
            const overdue = zoneLists.reduce((n, l) => n + counts(l, now).overdue, 0);
            return html`<section class="card mb-3 py-2" data-testid="zone-group">
              <div class="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 border-b border-neutral-200 pb-2">
                <h3 class="min-w-0 truncate font-bold">${zoneLabel(g.zone, g.name)}</h3>
                <p class="flex min-w-0 flex-wrap items-center gap-1 text-xs text-neutral-600">${zoneLists.length} segment${zoneLists.length === 1 ? '' : 's'}${overdue ? statusPill('overdue', `${overdue} overdue`) : nothing}</p>
              </div>
              <ul class="divide-y divide-neutral-200" data-testid="zone-segments">${[...zoneLists].sort((a, b) => compareSegments(a.segment, b.segment)).map((l) => timedRow(l, now, query.trim() ? matchesById.get(l.id) ?? [] : []))}</ul>
            </section>`;
          })}
    </section>`;
  };

  /** With a query: results in the search's order (matches, then similar segments), not regrouped. */
  const rankedSection = (now: number, results: HomeResult[]): TemplateResult | typeof nothing => {
    if (!results.length) return nothing;
    const matches = results.filter((r) => r.kind === 'match');
    const similar = results.filter((r) => r.kind === 'similar');
    return html`<section class="mb-6 min-w-0" data-testid="timed-section">
      <h2 class="section-title">Timed lists</h2>
      ${matches.length ? html`<ul class="card divide-y divide-neutral-200 py-1" data-testid="search-results">${matches.map((r) => timedRow(r.list, now, r.matches, true))}</ul>` : nothing}
      ${similar.length ? html`<h3 class="section-title mt-4">Similar</h3>
        <ul class="card divide-y divide-neutral-200 py-1" data-testid="similar-results">${similar.map((r) => timedRow(r.list, now, r.matches, true))}</ul>` : nothing}
    </section>`;
  };

  /** Tick boxes (not the pills): a square box with a tick, short labels on one line. */
  const categoryBoxes = () => html`<div class="mt-2 flex flex-wrap gap-x-4 gap-y-1" role="group" aria-label="Search in" data-testid="search-categories">
    ${SEARCH_CATEGORIES.map(({ id, label, name }) => {
      const on = categories.has(id);
      return html`<label class="inline-flex min-h-9 cursor-pointer items-center gap-1.5 text-xs font-bold tracking-[0.06em] text-neutral-800" data-testid="search-category" data-category=${id}>
        <input type="checkbox" class="peer sr-only" aria-label=${name} .checked=${on} @change=${(e: Event) => { if ((e.target as HTMLInputElement).checked) categories.add(id); else categories.delete(id); optionsOpen = categories.size > 0; app.update(); }} />
        <span class="grid h-5 w-5 place-items-center rounded-sm border-2 ${on ? 'border-primary bg-primary text-white' : 'border-neutral-400 bg-surface'} peer-focus-visible:outline-2 peer-focus-visible:outline-primary" aria-hidden="true">${on ? icon('check', 'h-3.5 w-3.5', 3) : nothing}</span>
        ${label}
      </label>`;
    })}
  </div>`;

  /** The values under the ticked boxes: scrollable, narrowed as the officer types. */
  const optionBrowser = (options: readonly CategoryOption[]) => {
    if (!categories.size || !optionsOpen) return nothing;
    const shown = options.slice(0, 200);
    return html`<div class="mt-2 rounded-md border border-neutral-300 bg-surface" data-testid="search-options">
      <div class="flex items-center justify-between gap-2 border-b border-neutral-200 px-3 py-1.5 text-xs text-neutral-700">
        <span data-testid="search-options-count">${options.length} ${options.length === 1 ? 'match' : 'matches'}${options.length > shown.length ? ` · first ${shown.length} shown, keep typing` : ''}</span>
        <button type="button" class="link text-xs" data-testid="search-options-close" @click=${() => { optionsOpen = false; app.update(); }}>Hide</button>
      </div>
      ${shown.length
        ? html`<ul id="search-options" class="max-h-60 overflow-y-auto overscroll-contain py-1" aria-label="Values to search">
            ${shown.map((o) => html`<li><button type="button" class="flex w-full min-h-11 items-center justify-between gap-3 px-3 py-1.5 text-left hover:bg-neutral-100 focus-visible:bg-neutral-100"
                data-testid="search-option" data-value=${o.value} @click=${() => { picked = o; query = o.query; optionsOpen = false; app.update(); }}>
              <span class="min-w-0"><span class="block text-xs text-neutral-600">${o.label}</span><span class="block truncate font-semibold">${o.value}${o.name ? html` <span class="font-normal text-neutral-700">· ${o.name}</span>` : nothing}</span></span>
              <span class="flex-none text-xs text-neutral-600">${o.count} ${o.count === 1 ? 'list' : 'lists'}</span>
            </button></li>`)}
          </ul>`
        : html`<p class="px-3 py-2 text-sm text-neutral-600" data-testid="search-options-empty">Nothing under the ticked boxes matches. Untick to search everything.</p>`}
    </div>`;
  };

  const recentRow = () => recent.length
    ? html`<div class="mt-2 flex flex-wrap items-center gap-2 text-sm" data-testid="recent-searches">
        <span class="text-xs font-semibold text-neutral-600">Recent</span>
        ${recent.map((r) => html`<button type="button" class="chip-button flex-none whitespace-nowrap" data-testid="recent-search" aria-label=${`Search ${r}`} @click=${() => { query = r; app.update(); }}>${icon('clock', 'h-4 w-4')} ${recentSearchLabel(r)}</button>`)}
        <button type="button" class="link text-xs" data-testid="recent-clear" @click=${() => { clearRecentSearches(); recent = []; app.update(); }}>Clear</button>
      </div>`
    : nothing;

  const segmentPreview = (now: number, candidates: readonly SearchResult[]) => {
    const selected = candidates.find(({ list }) => list.id === previewId)?.list ?? candidates[0]?.list;
    if (!selected) return nothing;
    const tracking = counts(selected, now);
    return html`<aside class="card hidden self-start md:sticky md:top-32 md:block" aria-label="Selected segment">
      ${kerbLines(selected.segment, 'preview', selected)}
      <div class="mt-3">${statusChip(selected, now)}</div>
      ${paymentLines(selected.payment).length ? html`<ul class="mt-3 grid gap-1 text-sm">${paymentLines(selected.payment).map((line) => html`<li>${line}</li>`)}</ul>` : nothing}
      <p class="mt-3 text-sm">${tracking.tracked} tracked · ${tracking.overdue} overdue</p>
      <div class="mt-4 grid grid-cols-2 gap-2">
        <a class="btn-secondary" href=${`#/list/${selected.id}`}>Open segment</a>
        <a class="btn-primary" href=${`#/scan/${selected.id}`}>${icon('camera')} Scan</a>
      </div>
    </aside>`;
  };

  /** Kerb kinds within the current area or search, with counts (only offered where present). */
  const kindFilters = (scope: PlateList[]) => {
    const pz = scope.filter(isAllTimesPermitZone).length;
    const lz = scope.filter(hasLoadingZone).length;
    if (!pz && !lz && kerbKind === 'all') return nothing;
    const chip = (kind: typeof kerbKind, label: string, n: number | null) => html`<button type="button" class="chip-button group flex-none whitespace-nowrap"
      aria-pressed=${kerbKind === kind} data-testid="kind-chip" data-kind=${kind} @click=${() => { kerbKind = kind; app.update(); }}>${label}${n === null ? nothing : html` <span class="font-plate text-neutral-600 group-aria-pressed:text-white/80">${n}</span>`}</button>`;
    return html`<div class="mb-3 flex max-w-full gap-2 overflow-x-auto pb-1" role="group" aria-label="Filter kerbs by kind">
      ${chip('all', 'All kerbs', null)}${chip('pz', 'PZ all times', pz)}${chip('lz', 'Loading zones', lz)}
    </div>`;
  };

  const otherSection = (type: 'hot' | 'allow' | 'permit_zone', matches: PlateList[]): TemplateResult | typeof nothing => {
    const items = matches.filter((l) => l.type === type);
    if (!items.length) return nothing;
    return html`<section class="mb-6">
      <h2 class="section-title">${LIST_TYPE_META[type].label}s</h2>
      <ul class="card divide-y divide-neutral-200 py-1">
        ${items.map(
          (l) => html`<li class="flex items-center gap-2 py-2" data-testid=${l.type === 'permit_zone' ? 'permit-zone-row' : nothing} data-list-id=${l.id}>
            <button type="button" class="min-w-0 flex-1 text-left" @click=${() => app.navigate(`/list/${l.id}`)}>
              ${l.type === 'permit_zone'
                ? html`${kerbLines(l.segment)}<p class="mt-0.5 font-plate text-xs text-neutral-600">${l.councilCode} RPA ${l.rpa}</p>`
                : html`<p class="truncate text-sm font-semibold">${l.name}</p>
                  <p class="text-xs text-neutral-600">${l.type !== 'timed' ? `${l.entries.length} plate${l.entries.length === 1 ? '' : 's'}` : ''}</p>`}
            </button>
            ${scanButton(l)}
          </li>`,
        )}
      </ul>
    </section>`;
  };

  /** WF-S35 35a: today's counts on this device, with scan history (35c). */
  const todayCard = (): TemplateResult => html`<section class="card mb-3" data-testid="today-summary" data-scans=${today.scans} data-alerts=${today.alerts}>
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="font-semibold text-neutral-900">Today</h2>
      <a class="link text-sm" href="#/history" data-testid="history-link">${icon('clock', 'h-4 w-4 inline')} Scan history</a>
    </div>
    <div class="mt-2 grid grid-cols-2 gap-2">
      <a href="#/history/today" class="rounded-md border border-neutral-200 p-3" data-testid="today-scans"><span class="block font-plate text-2xl font-bold">${today.scans}</span><span class="text-sm text-neutral-700">scan${today.scans === 1 ? '' : 's'} · view →</span></a>
      <a href="#/alerts" class="rounded-md border p-3 ${today.alerts ? 'border-2 border-alert' : 'border-neutral-200'}" data-testid="today-alerts"><span class="block font-plate text-2xl font-bold">${today.alerts}</span><span class="text-sm text-neutral-700">alert${today.alerts === 1 ? '' : 's'} · view →</span></a>
    </div>
  </section>`;

  return {
    async mount() {
      let lastAssignment = assignmentKey();
      let lastRemote = backendState().remoteChanges;
      unsubscribe = onBackendChange(() => {
        // WS5: lists or tags changed on another handset or in CommandMAPS: reload them.
        const remote = backendState().remoteChanges;
        if (remote !== lastRemote) {
          lastRemote = remote;
          void load();
        }
        const next = assignmentKey();
        if (next === lastAssignment) return;
        lastAssignment = next;
        app.update();
      });
      await load();
      timer = window.setInterval(() => app.update(), 30_000);
    },
    unmount() {
      unsubscribe?.();
      clearInterval(timer);
    },
    render() {
      const now = Date.now();
      // Imported permit zones carry their kerb's patrol zone too (an RPA's PZ kerbs).
      const kerbs = lists.filter((list): list is TimedList | PermitZoneList => list.type === 'timed' || list.type === 'permit_zone');
      const zones = patrolZones(kerbs);
      const assignment = host()?.patrolArea;
      const assignedZone = assignment?.type === 'patrol_zone' ? assignment.value.trim() : null;
      const assignedRpa = assignment?.type === 'rpa' ? assignment.value.trim().toUpperCase() : null;
      const names = zoneNames(kerbs);
      const defaultZone = assignedZone && (zones.find((value) => value === assignedZone) ?? zones.find((value) =>
        [value, names.get(value)].some((label) => label?.toLowerCase() === assignedZone.toLowerCase())) ?? assignedZone);
      const manual = manualArea?.assignment === assignmentKey() ? manualArea : undefined;
      const zone = manual ? manual.zone : defaultZone;
      const rpa = manual ? manual.rpa : assignedRpa;
      const q = query.trim().toLowerCase();
      const scope = lists.filter((list) => zone ? (list.type === 'timed' || list.type === 'permit_zone') && zoneKey(list) === zone
        : rpa ? rpasByList.get(list.id)?.includes(rpa) : !!q || unassigned.has(list.id));
      const kinded = kerbKind === 'pz' ? scope.filter(isAllTimesPermitZone) : kerbKind === 'lz' ? scope.filter(hasLoadingZone) : scope;
      const timedAll = lists.filter((list): list is TimedList => list.type === 'timed');
      // Council in use (owner): Settings, then the loaded lists' council, then GPS.
      const council = councilInUse(app.settings.council, timedAll, geo.bestRecent());
      const provider = councilProvider(council?.code, timedAll);
      const searched = searchHome(kinded.filter((list): list is TimedList => list.type === 'timed'), query, { categories, provider });
      // A value picked from the browser (and not since edited): only the lists that carry it exactly, whatever the row kind.
      const pick = picked && query === picked.query ? picked : null;
      const timedMatches = pickedRows(searched, pick);
      // The browser lists values across the area chosen, else across every list (search reaches assigned lists).
      const browsable = (zone || rpa ? kinded : kerbKind === 'pz' ? lists.filter(isAllTimesPermitZone) : kerbKind === 'lz' ? lists.filter(hasLoadingZone) : lists)
        .filter((list): list is TimedList | PermitZoneList => list.type === 'timed' || list.type === 'permit_zone');
      const options = categories.size && optionsOpen ? categoryOptions(browsable, categories, query, provider) : [];
      const otherMatches = kinded.filter((list) => list.type !== 'timed' && (pick ? list.type === 'permit_zone' && listHasOption(list, pick) : !q || [list.name,
        ...(rpasByList.get(list.id) ?? []).map((area) => `RPA ${area}`),
        ...(list.type === 'permit_zone' ? [segmentLabel(list), list.segment.suburb, list.councilCode] : []),
      ].join(' ').toLowerCase().includes(q)));
      return html`${header({
          title: 'PlateWatch',
          subtitle: council ? `Number plate scanning · ${councilName(council.code)}` : 'Number plate scanning',
          actions: html`
            ${loaded && lists.length && canCreate ? html`<button type="button" class="btn-chrome" aria-label="New list" data-testid="header-new-list" @click=${() => app.navigate('/new')}>${icon('plus')}</button>` : nothing}
            ${canImport ? html`<button type="button" class="btn-chrome" aria-label="Import lists" data-testid="header-import" @click=${() => app.navigate('/import')}>${icon('upload')}</button>` : nothing}
            <button type="button" class="btn-chrome" aria-label="Text reader" @click=${() => app.navigate('/text')}>${icon('text')}</button>
            <button type="button" class="btn-chrome" aria-label="Settings" @click=${() => app.navigate('/settings')}>${icon('settings')}</button>
          `,
        })}
        ${page(html`
          ${loaded ? todayCard() : nothing}
          ${loaded
            ? html`<button type="button" class="card mb-3 flex w-full items-center justify-between text-left" data-testid="permits-link" @click=${() => app.navigate('/tags')}>
                <span><span class="font-semibold">Disability & PX2 permits</span><span class="block text-sm text-neutral-600">View the permit list and add interstate permits</span></span>
                <span class="flex items-center gap-2"><span class="font-plate font-semibold" data-testid="permits-count">${permitCount}</span><span class="text-neutral-500">${icon('chevron')}</span></span>
              </button>`
            : nothing}
          ${!loaded
            ? html`<p class="text-neutral-600">Loading…</p>`
            : lists.length === 0
              ? emptyState(
                  'No lists yet',
                  canImport ? 'Import lists from a file, or create a timed list, permit zone, hot list or allow list to start scanning number plates.' : 'Lists applied from CommandMAPS appear here. You can also create a timed list for today.',
                  html`<div class="grid w-full gap-2">
                    ${canImport ? html`<button type="button" class="btn-primary" data-testid="empty-import" @click=${() => app.navigate('/import')}>${icon('upload')} Import lists from a file</button>` : nothing}
                    ${canCreate ? html`<button type="button" class=${canImport ? 'btn-secondary' : 'btn-primary'} @click=${() => app.navigate('/new')}>${icon('plus')} Create list</button>` : nothing}</div>`,
                )
              : html`<div class="sticky top-[calc(env(safe-area-inset-top)+4rem)] z-20 -mx-4 mb-3 border-b border-neutral-200 bg-surface-raised px-4 py-2">
                    <label class="relative block">
                      <span class="sr-only">Search lists</span>
                      <span class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-neutral-500">${icon('search')}</span>
                      <input type="search" class="field pl-10" data-testid="list-search" placeholder="Street, zone, RPA, meter, area…" aria-describedby="search-help"
                        autocomplete="off" spellcheck="false" .value=${query}
                        aria-controls=${categories.size && optionsOpen ? 'search-options' : nothing} aria-expanded=${categories.size ? String(optionsOpen) : nothing}
                        @focus=${() => { if (categories.size && !optionsOpen && !(picked && query === picked.query)) { optionsOpen = true; app.update(); } }}
                        @input=${(e: Event) => { query = (e.target as HTMLInputElement).value; optionsOpen = categories.size > 0; app.update(); }} />
                    </label>
                    ${categoryBoxes()}${optionBrowser(options)}${recentRow()}
                    <p id="search-help" class="sr-only">Searches patrol zone, RPA, road segment, EasyPark area, PayStay zone and meter ID. Start with rpa, meter, zone, easypark or paystay to search only that field.</p>
                  </div>
                  ${areaFilters(kerbs, defaultZone, assignedRpa, zone, rpa)}${kindFilters(scope)}
                  ${timedMatches.length || otherMatches.length ? html`
                    <div class="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">${q ? rankedSection(now, timedMatches) : timedSection(now, timedMatches)}${segmentPreview(now, timedMatches)}</div>
                    ${otherSection('permit_zone', otherMatches)}${otherSection('hot', otherMatches)}${otherSection('allow', otherMatches)}`
                    : html`<p class="card text-sm text-neutral-600" data-testid="no-results">${kerbKind !== 'all' ? (kerbKind === 'pz' ? 'No all-times permit zones here.' : 'No loading zones here.') : q ? 'No lists match your search.' : zone || rpa ? 'No lists in this area.' : referenceRoads ? `Search ${referenceRoads.toLocaleString('en-AU')} Melbourne road lists by street, segment ID or bay plate.` : 'No unassigned lists. Search to find a list.'}
                      ${q && (zone || rpa) ? html`<button type="button" class="link" @click=${() => setArea(null, null)}>Search all areas</button>` : nothing}</p>`}`}
          ${loaded && temporaryCount
            ? html`<button type="button" class="card mb-3 flex w-full items-center justify-between text-left" data-testid="temporary-link" @click=${() => app.navigate('/temporary')}>
                <span><span class="font-semibold">Temporary lists</span><span class="block text-sm text-neutral-600">Your lists from earlier shifts, to use again</span></span>
                <span class="flex items-center gap-2"><span class="font-plate font-semibold">${temporaryCount}</span><span class="text-neutral-500">${icon('chevron')}</span></span>
              </button>`
            : nothing}
          ${loaded && dismissedCount
            ? html`<button type="button" class="card flex w-full items-center justify-between text-left" data-testid="dismissed-link" @click=${() => app.navigate('/dismissed')}>
                <span><span class="font-semibold">Dismissed captures</span><span class="block text-sm text-neutral-600">Patrol captures dismissed at review, kept apart from every list</span></span>
                <span class="flex items-center gap-2">${statusPill('dismissed', String(dismissedCount))}<span class="text-neutral-500">${icon('chevron')}</span></span>
              </button>`
            : nothing}
        `)}
`;
    },
  };
}

export function newListTypeView(_p: Record<string, string>, app: App): View {
  const policy = policyContext();
  const option = (type: ListType) => html`<li>
    <button type="button" class="card block w-full text-left transition hover:border-primary" @click=${() => app.navigate(`/new/${type}`)}>
      <div class="flex items-center gap-2">${typeChip(type)}<span class="text-md font-bold">${LIST_TYPE_META[type].label}</span></div>
      <p class="mt-2 text-neutral-600">${LIST_TYPE_META[type].description}</p>
    </button>
  </li>`;
  return {
    render: () =>
      html`${header({ title: 'Create list', subtitle: 'Select list type', back: () => app.back() })}
      ${page(html`<ul class="grid gap-3">${creatableListTypes(policy).map(option)}
        ${canImportOnDevice(policy) ? html`<li><button type="button" class="card block w-full text-left transition hover:border-primary" data-testid="type-import" @click=${() => app.navigate('/import')}>
          <div class="flex items-center gap-2"><span class="text-primary">${icon('upload')}</span><span class="text-md font-bold">Import from file</span></div>
          <p class="mt-2 text-neutral-600">Many segments, permits or hot-list plates at once, from the CSV templates or CivicMAPS data files.</p>
        </button></li>` : nothing}</ul>`)}`,
  };
}
