import { kerbIdLines, paymentLines, type IdLine } from '../../lib/payment';
import { html, nothing, type TemplateResult } from 'lit-html';
import { countDismissed, getAllObservations, getFlags, getLists } from '../../lib/db';
import { awaitingReview } from '../../lib/patrolReview';
import { permitListEntries } from '../../lib/permitList';
import {
  categoryOptions, councilInUse, councilProvider, groupByZone, listHasOption, pickedRows, hasLoadingZone, permitZoneNow, patrolZones, SEARCH_CATEGORIES, searchHome, zoneKey, zoneLabel, zoneNames,
  type CategoryOption, type FieldMatch, type HomeResult, type SearchCategory, type SearchResult,
} from '../../lib/listIndex';
import { addRecentSearch, clearRecentSearches, recentSearches } from '../../lib/recentSearches';
import { betweenText, compareSegments, controlColour, controlLine, recentSearchLabel, restrictionColour, restrictionLine, segmentName, sideCode, type SignColour } from '../../lib/displayText';
import { FRESH_MS, geo } from '../../lib/geo';
import { nearbyMode, nearbySegments, SIDE_LABEL, type NearbySegments, type SideReading } from '../../lib/patrolProximity';
import { centreFor, loadRoadReference, placeUnknownKerbs, pointsFor } from '../../lib/kerbPositions';
import { formatDistance, nearestFirst, type LatLng } from '../../lib/segmentPosition';
import { isPlaceholderList } from '../../lib/restrictionReport';
import { isAllOtherTimes, nextRestrictionStart, restrictionInForce } from '../../lib/restriction';
import { formatUntil } from '../../lib/time';
import type { ListType, Observation, PermitZoneList, PlateList, TimedList } from '../../lib/types';
import { getScansForObservation, getScansSince } from '../../lib/db';
import { todaySummary } from '../../lib/history';
import type { App, View } from '../app';
import { canImportOnDevice, creatableListTypes, isActiveList, policyContext, temporaryLists } from '../../lib/listPolicy';
import { backendState, onBackendChange } from '../../lib/backend';
import { host, officerNumber } from '../../lib/host';
import { issuedByOfficer, issuedSince } from '../../lib/issuedList';
import { emptyState, header, icon, inlineItems, LIST_TYPE_META, page, statusPill, typeChip, type IconName } from '../components';

export function segmentLabel(l: Pick<TimedList, 'segment'>): string {
  return `${l.segment.street} — between ${l.segment.fromStreet} & ${l.segment.toStreet}`;
}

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

/** Search-match fields the card already shows (kerb lines and identifier lines). */
const SHOWN_ON_CARD = new Set(['Road segment', 'Between', 'And', 'Part from', 'Part to', 'RPA', 'Parking area', 'EasyPark area', 'PayStay zone', 'Meter ID']);

/** Provider names in their brand colour; every number, and the other labels, in black. */
const ID_LABEL_CLASS: Record<IdLine['label'], string> = {
  EasyPark: 'text-easypark', PayStay: 'text-secondary', 'Meter ID': 'text-neutral-900', ParkingArea: 'text-neutral-900', RPA: 'text-neutral-900',
};

/**
 * Owner 11/12/2026: the kerb's identifiers one per line, label then number, at a glance:
 * "PayStay 338851200001 / Meter ID GLP1 / RPA 25".
 */
function idBlock(lines: readonly IdLine[]): TemplateResult | typeof nothing {
  if (!lines.length) return nothing;
  return html`<dl class="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 font-plate text-xs" data-testid="kerb-ids">
    ${lines.map((l) => html`<dt class="whitespace-nowrap ${ID_LABEL_CLASS[l.label]}" data-testid="kerb-id-label">${l.label}</dt><dd class="text-neutral-900 wrap-anywhere" data-testid="kerb-id-value">${l.value}</dd>`)}
  </dl>`;
}

/** The kerb's restrictions and signed controls, one sign line each. */
function kerbSigns(l: Pick<TimedList, 'restrictions' | 'untimedControls'>): TemplateResult | typeof nothing {
  const lines = [
    ...l.restrictions.map((r) => signLine(restrictionLine(r), restrictionColour(r))),
    ...(l.untimedControls ?? []).filter((c) => !isAllOtherTimes(c)).map((c) => signLine(controlLine(c), controlColour(c))),
    // Owner 11/12/2026: the worked-out "all other times" periods read as the one sign line they are.
    ...((l.untimedControls ?? []).some(isAllOtherTimes) ? [signLine('PERMIT ZONE / ALL OTHER TIMES', 'red')] : []),
  ];
  return lines.length ? html`<div class="mt-1 flex flex-wrap gap-1" data-testid="kerb-restrictions">${lines}</div>` : nothing;
}

/** Side (one-side kerbs only), name, between streets, any bay or address part, then the signs. */
function kerbHead(seg: TimedList['segment'], size: 'row' | 'preview' = 'row'): TemplateResult {
  const k = kerbTitle(seg);
  return html`${k.side ? html`<p class="font-plate text-xs font-bold text-neutral-700" data-testid="kerb-side">${k.side}</p>` : nothing}
    <p class="wrap-anywhere ${size === 'preview' ? 'text-lg font-bold' : 'text-sm font-semibold'}" data-testid="kerb-title">${k.title}</p>`;
}

function kerbRest(seg: TimedList['segment'], signs?: Pick<TimedList, 'restrictions' | 'untimedControls'>): TemplateResult {
  const k = kerbTitle(seg);
  return html`${k.between ? html`<p class="wrap-anywhere text-sm text-neutral-800" data-testid="kerb-between">${k.between}</p>` : nothing}
    ${seg.subFrom ? html`<p class="wrap-anywhere text-xs text-neutral-700" data-testid="kerb-sub">${seg.subFrom}${seg.subTo ? ` → ${seg.subTo}` : ''}</p>` : nothing}
    ${signs ? kerbSigns(signs) : nothing}`;
}

function kerbLines(seg: TimedList['segment'], size: 'row' | 'preview' = 'row', signs?: Pick<TimedList, 'restrictions' | 'untimedControls'>): TemplateResult {
  return html`${kerbHead(seg, size)}${kerbRest(seg, signs)}`;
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
  /** WS3 3.3: officer lists from earlier days, kept for reuse. */
  let temporaryCount = 0;
  let today = { scans: 0, alerts: 0 };
  /** Infringements this officer issued today (owner 15/12/2026: the officer's own list). */
  let issuedToday = 0;
  /** Owner 13/12/2026: patrol plates whose review never happened (app closed), oldest list first. */
  let toReview: { count: number; listId: string } | null = null;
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
  let nearbyExpiry: number | undefined;
  function scheduleNearbyExpiry() {
    clearTimeout(nearbyExpiry);
    if (!nearbyMode.has(app) || geo.state.status !== 'fix') return;
    const age = Date.now() - geo.state.fix.timestamp;
    if (age >= 0 && age <= FRESH_MS) {
      nearbyExpiry = window.setTimeout(() => app.update(), FRESH_MS - age + 1);
    }
  }
  let manualArea: { assignment: string; zone: string | null; rpa: string | null } | undefined;
  /**
   * Owner 11/12/2026: the filters sit in menus under the search (Filter, PEA, RPA) instead of tick
   * boxes and chips. "Show only" narrows to permit zones in force now and/or loading zones.
   */
  let menu: 'filter' | 'pea' | 'rpa' | null = null;
  const showOnly = new Set<'pz' | 'lz'>();
  /** Where the officer is, for nearest first; moved on only after 25 m so rows don't jump. */
  let here: LatLng | null = null;
  let geoStarted = false;
  let unsubGeo: (() => void) | undefined;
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
    const waiting = (await awaitingReview().catch(() => [])).filter((e) => e.observationId === null || active.some((o) => o.id === e.observationId && o.lastScanId === e.scanId)).sort((a, b) => a.at - b.at);
    toReview = waiting.length ? { count: waiting.length, listId: waiting[0]!.listId } : null;
    dismissedCount = await countDismissed();
    // Today's scans plus the earlier scans of their timings (a timing can start before midnight), so a
    // 702 is judged on the timing's payment as on Alerts today; only today's scans are counted.
    const todays = await getScansSince(new Date().setHours(0, 0, 0, 0));
    const obsIds = [...new Set(todays.map((s) => s.observationId).filter((x): x is string => !!x))];
    const earlier = (await Promise.all(obsIds.map((id) => getScansForObservation(id)))).flat().filter((s) => !todays.some((t) => t.id === s.id));
    today = todaySummary([...todays, ...earlier], Date.now());
    issuedToday = issuedSince(issuedByOfficer([...todays, ...earlier], officerNumber(app.settings.officerNumber)), new Date().setHours(0, 0, 0, 0));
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

  /** Distance from the officer, on rows ordered nearest first. */
  const distanceTag = (m: number | null | undefined, yours = false) => m == null ? nothing
    : html`<p class="font-plate text-xs font-bold text-secondary" data-testid="kerb-distance">${formatDistance(m)}${yours ? html` · <span class="text-primary" data-testid="kerb-your-side">your side</span>` : nothing}</p>`;

  /** Nearest first when the officer's position is known (owner 11/12/2026); otherwise as given. */
  const nearest = <T extends PlateList>(ls: readonly T[]) => nearestFirst(ls, here, (l) => (l.type === 'timed' || l.type === 'permit_zone' ? pointsFor(l) : null));

  const timedRow = (l: TimedList, now: number, matches: FieldMatch[], flat = false, distanceM?: number | null, yours = false): TemplateResult => {
    const c = counts(l, now);
    const ids = kerbIdLines(l.payment, l.rpa);
    // A search match already shown on the card (street, cross streets, a number below) is not repeated.
    const extra = [...new Set(matches.filter((m) => !SHOWN_ON_CARD.has(m.label)).map((m) => `${m.label} ${m.value}`))];
    const open = () => {
      if (flat || !matchMedia('(min-width: 768px)').matches) openResult(l);
      else { previewId = l.id; app.update(); }
    };
    // Owner 11/12/2026: the status pill sits top right, on the street-name line; on a narrow screen
    // it drops to its own line, still on the right, rather than squeezing the street name.
    return html`<li class="py-2 ${yours ? 'border-l-4 border-primary pl-2' : ''}" data-testid="timed-row" data-list-id=${l.id} data-your-side=${yours ? 'true' : 'false'}>
      <div class="flex flex-wrap items-end justify-between gap-x-2 gap-y-1">
        <button type="button" class="min-w-0 flex-[1_1_8rem] text-left" data-testid="kerb-open" @click=${open}>${distanceTag(distanceM, yours)}${kerbHead(l.segment)}</button>
        <span class="ml-auto flex-none" data-testid="kerb-status">${(l.restrictions.length || l.untimedControls?.length || l.noTimedRestrictions) ? statusChip(l, now) : statusPill('restrictions_to_enter')}</span>
      </div>
      <div class="flex items-center gap-2">
        <div class="min-w-0 flex-1 cursor-pointer" @click=${open}>
          ${kerbRest(l.segment, l)}
          ${c.tracked || c.overdue ? html`<div class="mt-1 flex flex-wrap items-center gap-1.5">
            ${c.tracked ? html`<span class="text-xs text-neutral-700">${c.tracked} tracked</span>` : nothing}
            ${c.overdue ? statusPill('overdue', `${c.overdue} overdue`) : nothing}
          </div>` : nothing}
          ${idBlock(ids)}
          ${extra.length ? inlineItems(extra, 'mt-0.5 text-xs font-medium text-secondary') : nothing}
        </div>
        ${scanButton(l)}
      </div>
    </li>`;
  };

  const timedSection = (now: number, results: readonly SearchResult[]): TemplateResult | typeof nothing => {
    if (!results.length) return nothing;
    const matchesById = new Map(results.map((r) => [r.list.id, r.matches]));
    // Owner 11/12/2026: one list, nearest first, distance on each row; grouping returns without a fix
    // (or when none of these kerbs has a position yet).
    const ranked = here ? nearest(results.map((r) => r.list)) : [];
    if (ranked.some((r) => r.distanceM !== null)) {
      return html`<section class="mb-6 min-w-0" data-testid="timed-section" data-order="nearest">
        <h2 class="section-title">Timed lists · nearest first</h2>
        <ul class="card divide-y divide-neutral-200 py-1" data-testid="nearest-results">${ranked.map(({ item, distanceM }) => timedRow(item, now, query.trim() ? matchesById.get(item.id) ?? [] : [], false, distanceM))}</ul>
      </section>`;
    }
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

  /** Owner 16/12/2026: a visible sign that Nearby is filtering, and which segment it takes the handset to be on. */
  const nearbyStatus = (f: NearbySegments<TimedList | PermitZoneList> | null, q: string) => html`<p role="status"
      class="mb-2 rounded-md border-2 px-3 py-2 text-sm ${f && f.side?.side !== null ? 'border-primary bg-primary/10' : 'border-alert'}" data-testid="nearby-status" data-active=${f ? 'true' : 'false'}>
      ${f
        ? html`<span class="font-semibold">Nearby filter on</span> · on <span class="font-semibold">${segmentName(f.on.segment.street)}</span>
            ${betweenText(f.on.segment.fromStreet, f.on.segment.toStreet)}${sideTag(f.side)} · ${f.ids.size} list${f.ids.size === 1 ? '' : 's'}`
        : html`<span class="font-semibold">Nearby filter paused</span> · ${q ? 'clear the search to filter by location'
            : geo.state.status === 'fix' ? 'no listed segment within reach, or GPS not precise enough' : 'waiting for a GPS fix'}. Showing all lists.`}
    </p>`;

  /** Owner 18/12/2026 (EnforcementMAPS street bar): the side the handset is on, or that it is not clear. */
  const sideTag = (r: SideReading | null) => !r ? nothing : r.side
    ? html` · <span class="whitespace-nowrap rounded bg-primary px-1.5 font-semibold text-white" data-testid="nearby-side" data-side=${r.side}>${SIDE_LABEL[r.side]}</span>`
    : html` · <span class="whitespace-nowrap" data-testid="nearby-side" data-side="unclear">side not clear (GPS ±${r.accuracy} m)</span>`;

  /** Nearby: the segment the handset is on first, then its from, to and adjoining segments, each nearest first. */
  const nearbySection = (now: number, f: NearbySegments<TimedList | PermitZoneList>, results: readonly SearchResult[]): TemplateResult | typeof nothing => {
    const byId = new Map(results.map((r) => [r.list.id, r.list]));
    const rows = (ids: string[]) => ids.flatMap((id) => { const l = byId.get(id); return l ? [timedRow(l, now, [], false, f.metres.get(id), f.mine.has(id))] : []; });
    const onRows = rows(f.order.filter((id) => f.onIds.has(id)));
    const nextRows = rows(f.order.filter((id) => f.relatedIds.has(id)));
    if (!onRows.length && !nextRows.length) return nothing;
    return html`<section class="mb-6 min-w-0" data-testid="timed-section" data-order="nearby">
      ${onRows.length ? html`<h2 class="section-title">On this segment</h2>
        <ul class="card mb-3 divide-y divide-neutral-200 py-1" data-testid="nearby-on">${onRows}</ul>` : nothing}
      ${nextRows.length ? html`<h2 class="section-title">From, to and adjoining segments</h2>
        <ul class="card divide-y divide-neutral-200 py-1" data-testid="nearby-next">${nextRows}</ul>` : nothing}
    </section>`;
  };

  /** With a query: results in the search's order (matches, then similar segments), not regrouped. */
  const rankedSection = (now: number, results: HomeResult[]): TemplateResult | typeof nothing => {
    if (!results.length) return nothing;
    const matches = results.filter((r) => r.kind === 'match');
    const similar = results.filter((r) => r.kind === 'similar');
    const byList = new Map(results.map((r) => [r.list, r]));
    const ranked = (rs: HomeResult[]) => nearest(rs.map((r) => r.list)).map(({ item, distanceM }) => ({ r: byList.get(item)!, distanceM }));
    return html`<section class="mb-6 min-w-0" data-testid="timed-section">
      <h2 class="section-title">Timed lists</h2>
      ${matches.length ? html`<ul class="card divide-y divide-neutral-200 py-1" data-testid="search-results">${ranked(matches).map(({ r, distanceM }) => timedRow(r.list, now, r.matches, true, distanceM))}</ul>` : nothing}
      ${similar.length ? html`<h3 class="section-title mt-4">Similar</h3>
        <ul class="card divide-y divide-neutral-200 py-1" data-testid="similar-results">${ranked(similar).map(({ r, distanceM }) => timedRow(r.list, now, r.matches, true, distanceM))}</ul>` : nothing}
    </section>`;
  };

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

  /** A tick box row in the Filter menu. */
  const tick = (on: boolean, label: string, name: string, testid: string, attrs: Record<string, string>, change: (on: boolean) => void, n?: number) => html`<label
      class="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold text-neutral-800" data-testid=${testid} data-category=${attrs.category ?? nothing} data-kind=${attrs.kind ?? nothing}>
      <input type="checkbox" class="peer sr-only" aria-label=${name} .checked=${on} @change=${(e: Event) => change((e.target as HTMLInputElement).checked)} />
      <span class="grid h-5 w-5 flex-none place-items-center rounded-sm border-2 ${on ? 'border-primary bg-primary text-white' : 'border-neutral-400 bg-surface'} peer-focus-visible:outline-2 peer-focus-visible:outline-primary" aria-hidden="true">${on ? icon('check', 'h-3.5 w-3.5', 3) : nothing}</span>
      ${label}${n === undefined ? nothing : html` <span class="font-plate text-xs text-neutral-600">${n}</span>`}
    </label>`;

  /** The three menu buttons under the search: Filter, PEA (patrol zone) and RPA (owner 11/12/2026). */
  const menuButton = (id: 'filter' | 'pea' | 'rpa', iconName: IconName, label: string, active: boolean) => html`<button type="button"
      class="chip-button group flex-none whitespace-nowrap" aria-haspopup="true" aria-expanded=${String(menu === id)} aria-controls=${`home-menu-${id}`}
      aria-pressed=${active} data-testid="home-menu-button" data-menu=${id} @click=${() => { menu = menu === id ? null : id; app.update(); }}>
      ${icon(iconName, 'h-4 w-4')} ${label} <span aria-hidden="true">▾</span></button>`;

  const menuPanel = (id: 'filter' | 'pea' | 'rpa', label: string, body: TemplateResult) => html`<div id=${`home-menu-${id}`} role="group" aria-label=${label}
      class="mt-2 max-h-72 overflow-y-auto overscroll-contain rounded-md border border-neutral-300 bg-surface p-3" data-testid="home-menu" data-menu=${id}>${body}</div>`;

  const optionRow = (label: string, n: number, pressed: boolean, pick: () => void, value: string) => html`<li><button type="button" class="flex w-full min-h-11 items-center justify-between gap-3 rounded px-2 text-left hover:bg-neutral-100 focus-visible:bg-neutral-100 aria-pressed:bg-primary aria-pressed:text-white"
      aria-pressed=${pressed} data-testid="area-option" data-value=${value} @click=${pick}><span class="min-w-0 truncate font-semibold">${label}</span><span class="flex-none font-plate text-xs">${n}</span></button></li>`;

  const filterBar = (kerbs: (TimedList | PermitZoneList)[], scope: PlateList[], now: number, zone: string | null, rpa: string | null, assignedZone: string | null, assignedRpa: string | null) => {
    const names = zoneNames(kerbs);
    const zoneCounts = new Map<string, number>();
    for (const l of kerbs) { const z = zoneKey(l); if (z) zoneCounts.set(z, (zoneCounts.get(z) ?? 0) + 1); }
    const filterCount = categories.size + showOnly.size;
    const pick = (z: string | null, r: string | null) => { query = ''; picked = null; menu = null; setArea(z, r); };
    const rpas = [...rpaCounts.keys()].sort((a, b) => a.localeCompare(b, 'en-AU', { numeric: true }));
    return html`<div class="mt-2 flex flex-wrap gap-2" data-testid="home-menus">
        ${menuButton('filter', 'filter', filterCount ? `Filter · ${filterCount}` : 'Filter', filterCount > 0)}
        ${menuButton('pea', 'zone', zone ? `PEA ${zone}` : 'PEA', !!zone)}
        ${menuButton('rpa', 'house', rpa ? `RPA ${rpa}` : 'RPA', !!rpa)}
      </div>
      ${menu === 'filter' ? menuPanel('filter', 'Filter', html`
        <p class="text-xs font-semibold text-neutral-600">Search in</p>
        <div class="flex flex-wrap gap-x-4" data-testid="search-categories">${SEARCH_CATEGORIES.map(({ id, label, name }) => tick(categories.has(id), label, name, 'search-category', { category: id },
          (on) => { if (on) categories.add(id); else categories.delete(id); optionsOpen = categories.size > 0; app.update(); }))}</div>
        <p class="mt-2 text-xs font-semibold text-neutral-600">Show only</p>
        <div class="grid" data-testid="show-only">
          ${tick(showOnly.has('pz'), 'PZ in force now', 'Permit zones in force now', 'show-only', { kind: 'pz' }, (on) => { if (on) showOnly.add('pz'); else showOnly.delete('pz'); app.update(); }, scope.filter((l) => permitZoneNow(l, now)).length)}
          ${tick(showOnly.has('lz'), 'Loading zones', 'Loading zones', 'show-only', { kind: 'lz' }, (on) => { if (on) showOnly.add('lz'); else showOnly.delete('lz'); app.update(); }, scope.filter(hasLoadingZone).length)}
        </div>`) : nothing}
      ${menu === 'pea' ? menuPanel('pea', 'Patrol zone (PEA)', html`<ul class="grid gap-0.5">
        ${optionRow('Unassigned', unassigned.size, !zone && !rpa, () => pick(null, null), '')}
        ${patrolZones(kerbs).filter(Boolean).map((z) => optionRow(`${zoneLabel(z, names.get(z))}${z === assignedZone ? ' · assigned' : ''}`, zoneCounts.get(z) ?? 0, zone === z, () => pick(z, null), z))}
      </ul>`) : nothing}
      ${menu === 'rpa' ? menuPanel('rpa', 'Residential parking area (RPA)', rpas.length ? html`<ul class="grid gap-0.5">
        ${rpas.map((r) => optionRow(`RPA ${r}${r === assignedRpa ? ' · assigned' : ''}`, rpaCounts.get(r) ?? 0, rpa === r, () => pick(null, r), r))}
      </ul>` : html`<p class="text-sm text-neutral-600">No lists name an RPA.</p>`) : nothing}`;
  };

  const otherSection = (type: 'hot' | 'allow' | 'permit_zone', matches: PlateList[]): TemplateResult | typeof nothing => {
    const items = nearest(matches.filter((l) => l.type === type));
    if (!items.length) return nothing;
    return html`<section class="mb-6">
      <h2 class="section-title">${LIST_TYPE_META[type].label}s</h2>
      <ul class="card divide-y divide-neutral-200 py-1">
        ${items.map(
          ({ item: l, distanceM }) => html`<li class="flex items-center gap-2 py-2" data-testid=${l.type === 'permit_zone' ? 'permit-zone-row' : nothing} data-list-id=${l.id}>
            <button type="button" class="min-w-0 flex-1 text-left" @click=${() => app.navigate(`/list/${l.id}`)}>
              ${l.type === 'permit_zone'
                ? html`${distanceTag(distanceM)}${kerbLines(l.segment)}<p class="mt-0.5 font-plate text-xs text-neutral-600">${l.councilCode} RPA ${l.rpa}</p>`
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
    <div class="mt-2 grid grid-cols-3 gap-2">
      <a href="#/history/today" class="rounded-md border border-neutral-200 p-3" data-testid="today-scans"><span class="block font-plate text-2xl font-bold">${today.scans}</span><span class="text-sm text-neutral-700">scan${today.scans === 1 ? '' : 's'} · view →</span></a>
      <a href="#/alerts" class="rounded-md border p-3 ${today.alerts ? 'border-2 border-alert' : 'border-neutral-200'}" data-testid="today-alerts"><span class="block font-plate text-2xl font-bold">${today.alerts}</span><span class="text-sm text-neutral-700">alert${today.alerts === 1 ? '' : 's'} · view →</span></a>
      <a href="#/issued" class="rounded-md border border-neutral-200 p-3" data-testid="today-issued"><span class="block font-plate text-2xl font-bold">${issuedToday}</span><span class="text-sm text-neutral-700">issued · view →</span></a>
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
      // Nearest first (owner 11/12/2026): keep a position while Home is open.
      unsubGeo = geo.subscribe((st) => {
        scheduleNearbyExpiry();
        const nearby = nearbyMode.has(app);
        if (st.status !== 'fix') {
          if (nearby) app.update();
          return;
        }
        const p = { lat: st.fix.latitude, lng: st.fix.longitude };
        const moved = !here || Math.hypot((p.lat - here.lat) * 111_320, (p.lng - here.lng) * 111_320 * Math.cos((p.lat * Math.PI) / 180)) >= 25;
        // Throttle row ordering only. Small movements and accuracy changes affect proximity.
        if (moved) here = p;
        if (moved || nearby) app.update();
      });
      if (!geo.watching) { geo.start(); geoStarted = true; }
      void loadRoadReference().then(() => app.update());
      await load();
      void placeUnknownKerbs(lists.filter((l): l is TimedList | PermitZoneList => l.type === 'timed' || l.type === 'permit_zone'), () => app.update());
      timer = window.setInterval(() => app.update(), 30_000);
    },
    unmount() {
      unsubGeo?.();
      if (geoStarted) { geo.stop(); geoStarted = false; }
      unsubscribe?.();
      clearInterval(timer);
      clearTimeout(nearbyExpiry);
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
      const shown = (l: PlateList) => !showOnly.size || (showOnly.has('pz') && permitZoneNow(l, now)) || (showOnly.has('lz') && hasLoadingZone(l));
      const nearby = nearbyMode.has(app);
      const near = nearby && !q && geo.state.status === 'fix'
        ? nearbySegments(kerbs, pointsFor, geo.state.fix, now, app.settings.accuracyWarnMetres, centreFor) : null;
      const filter = near && kerbs.some(l => near.ids.has(l.id) && shown(l)) ? near : null;
      // Owner 16/12/2026: Nearby follows the handset over every kerb list, whatever area is chosen.
      const kinded = filter
        ? [...scope.filter(l => shown(l) && l.type !== 'timed' && l.type !== 'permit_zone'), ...kerbs.filter(l => filter.ids.has(l.id) && shown(l))]
        : scope.filter(shown);
      const timedAll = lists.filter((list): list is TimedList => list.type === 'timed');
      // Council in use (owner): Settings, then the loaded lists' council, then GPS.
      const council = councilInUse(app.settings.council, timedAll, geo.bestRecent());
      const provider = councilProvider(council?.code, timedAll);
      const searched = searchHome(kinded.filter((list): list is TimedList => list.type === 'timed'), query, { categories, provider });
      // A value picked from the browser (and not since edited): only the lists that carry it exactly, whatever the row kind.
      const pick = picked && query === picked.query ? picked : null;
      const timedMatches = pickedRows(searched, pick);
      // The browser lists values across the area chosen, else across every list (search reaches assigned lists).
      const browsable = (zone || rpa ? kinded : lists.filter(shown))
        .filter((list): list is TimedList | PermitZoneList => list.type === 'timed' || list.type === 'permit_zone');
      const options = categories.size && optionsOpen ? categoryOptions(browsable, categories, query, provider) : [];
      const otherMatches = kinded.filter((list) => list.type !== 'timed' && (pick ? list.type === 'permit_zone' && listHasOption(list, pick) : !q || [list.name,
        ...(rpasByList.get(list.id) ?? []).map((area) => `RPA ${area}`),
        ...(list.type === 'permit_zone' ? [segmentLabel(list), list.segment.suburb, list.councilCode] : []),
      ].join(' ').toLowerCase().includes(q)));
      return html`${header({
          title: 'PlateWatch',
          hideTitle: true,
          actions: html`
            ${loaded && (lists.length || !canCreate) ? html`<button type="button" class="btn-chrome" aria-label="Add list" data-testid="header-new-list" @click=${() => app.navigate('/new')}>${icon('plus')}</button>` : nothing}
            ${canImport ? html`<button type="button" class="btn-chrome" aria-label="Import lists" data-testid="header-import" @click=${() => app.navigate('/import')}>${icon('upload')}</button>` : nothing}
            <button type="button" class="btn-chrome" aria-label="Map" data-testid="header-map" @click=${() => app.navigate('/map')}>${icon('map')}</button>
            <button type="button" class="btn-chrome" aria-label="Text reader" @click=${() => app.navigate('/text')}>${icon('text')}</button>
            <button type="button" class="btn-chrome" aria-label="Settings" @click=${() => app.navigate('/settings')}>${icon('settings')}</button>
          `,
        })}
        ${page(html`
          ${loaded && toReview
            ? html`<section class="card mb-3 flex items-center gap-3 border-2 border-alert" data-testid="patrol-review-waiting">
                <span class="min-w-0 flex-1 text-sm font-semibold">${toReview.count === 1 ? '1 plate' : `${toReview.count} plates`} from your last patrol to review</span>
                <button type="button" class="btn-primary" data-testid="patrol-review-open" @click=${() => app.navigate(`/scan/${toReview!.listId}`)}>Review</button>
              </section>`
            : nothing}
          ${loaded ? todayCard() : nothing}
          ${loaded && kerbs.length ? html`<button type="button" data-testid="home-nearby" class="${nearby ? 'btn-primary' : 'btn-secondary'} mb-2 min-h-11 w-full"
            aria-pressed=${nearby} @click=${() => {
              if (nearby) nearbyMode.delete(app); else nearbyMode.add(app);
              scheduleNearbyExpiry();
              app.update();
            }}>${nearby ? filter ? 'Clear nearby filter' : 'Nearby paused · Clear filter' : 'Nearby · my segment'}</button>
            ${nearby ? nearbyStatus(filter, q) : nothing}` : nothing}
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
                    ${filterBar(kerbs, scope, now, zone, rpa, defaultZone, assignedRpa)}${optionBrowser(options)}${recentRow()}
                    <p id="search-help" class="sr-only">Searches patrol zone, RPA, road segment, EasyPark area, PayStay zone and meter ID. Start with rpa, meter, zone, easypark or paystay to search only that field.</p>
                  </div>
                  ${timedMatches.length || otherMatches.length ? html`
                    <div class="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">${q ? rankedSection(now, timedMatches) : filter ? nearbySection(now, filter, timedMatches) : timedSection(now, timedMatches)}${segmentPreview(now, timedMatches)}</div>
                    ${otherSection('permit_zone', otherMatches)}${otherSection('hot', otherMatches)}${otherSection('allow', otherMatches)}`
                    : html`<p class="card text-sm text-neutral-600" data-testid="no-results">${showOnly.size ? `No ${[showOnly.has('pz') ? 'permit zones in force now' : '', showOnly.has('lz') ? 'loading zones' : ''].filter(Boolean).join(' or ')} here.` : q ? 'No lists match your search.' : zone || rpa ? 'No lists in this area.' : referenceRoads ? `Search ${referenceRoads.toLocaleString('en-AU')} Melbourne road lists by street, segment ID or bay plate.` : 'No unassigned lists. Search to find a list.'}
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
  /** Owner 11/12/2026: disability and PX2 permits moved here from Home, to keep Home uncluttered. */
  let permitCount: number | null = null;
  const option = (type: ListType) => html`<li>
    <button type="button" class="card block w-full text-left transition hover:border-primary" @click=${() => app.navigate(`/new/${type}`)}>
      <div class="flex items-center gap-2">${typeChip(type)}<span class="text-md font-bold">${LIST_TYPE_META[type].label}</span></div>
      <p class="mt-2 text-neutral-600">${LIST_TYPE_META[type].description}</p>
    </button>
  </li>`;
  return {
    async mount() {
      permitCount = permitListEntries(await getFlags()).length;
      app.update();
    },
    render: () =>
      html`${header({ title: 'Add list', subtitle: 'Select list type', back: () => app.back() })}
      ${page(html`<ul class="grid gap-3">${creatableListTypes(policy).map(option)}
        <li><button type="button" class="card flex w-full items-center justify-between gap-3 text-left transition hover:border-primary" data-testid="permits-link" @click=${() => app.navigate('/tags')}>
          <span><span class="flex items-center gap-2"><span class="text-primary">${icon('vehicle')}</span><span class="text-md font-bold">Disability & PX2 permits</span></span>
          <span class="mt-2 block text-neutral-600">View the permit list and add interstate permits.</span></span>
          <span class="flex shrink-0 items-center gap-2"><span class="font-plate font-semibold" data-testid="permits-count">${permitCount ?? ''}</span><span class="text-neutral-500">${icon('chevron')}</span></span>
        </button></li>
        <li><button type="button" class="card block w-full text-left transition hover:border-primary" data-testid="type-report-missing" @click=${() => app.navigate('/report-list')}>
          <div class="flex items-center gap-2"><span class="text-primary">${icon('camera')}</span><span class="text-md font-bold">Report a missing list</span></div>
          <p class="mt-2 text-neutral-600">Not on this handset? Send the sign for the console to publish.</p>
        </button></li>
        ${canImportOnDevice(policy) ? html`<li><button type="button" class="card block w-full text-left transition hover:border-primary" data-testid="type-import" @click=${() => app.navigate('/import')}>
          <div class="flex items-center gap-2"><span class="text-primary">${icon('upload')}</span><span class="text-md font-bold">Import from file</span></div>
          <p class="mt-2 text-neutral-600">Many segments, permits or hot-list plates at once, from the CSV templates or CivicMAPS data files.</p>
        </button></li>` : nothing}</ul>`)}`,
  };
}
