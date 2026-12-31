/**
 * The patrol map (WS4 S2, D2, D4, WF-S4 4a/4b/4f, D42–D45). What each layer looks like is decided
 * in src/lib/patrolMap.ts; this view draws it with Google Maps when online, or on the offline
 * street map (Settings → Offline street maps) when there is no network or no Google tiles.
 *
 * Layers: zones (dark until the council's zone file is loaded), the officer's own position with a
 * heading wedge and an accuracy circle, the compass dial, segment lines by live status, and timing
 * pins. Bottom controls: zone status, recentre (follow), map type and layers. The segment alarm
 * overlay (timer alerts) is app-wide and shows over this screen as anywhere else.
 */
import { html, nothing, type TemplateResult } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { createRef, ref } from 'lit-html/directives/ref.js';
import { getAllActiveObservations, getList, getLists, getScan, getSettings } from '../../lib/db';
import { backendState, homeCouncil, onBackendChange } from '../../lib/backend';
import { escalatedCode1, onSafetyChange, raiseCode1, safetyState } from '../../lib/safety';
import { nearbyMode, nearbyRadius, nearbyWork, SIDE_LABEL, streetSide } from '../../lib/patrolProximity';
import { periodInForce } from '../../lib/restriction';
import { MapSharing } from '../../lib/locationSharing';
import { geo } from '../../lib/geo';
import { zoneDirectory, type ZoneDetail } from '../../lib/zoneDirectory';
import type { ZoneFeature } from '../../lib/geometryImport';
import { googleMapsConfigured, historyMapId, loadGoogleMaps, onMapsAuthFailure } from '../../lib/googleMaps';
import { host } from '../../lib/host';
import { councilArea, inCouncil, takeMapMove } from '../../lib/councilFilter';
import { centreFor, loadRoadReference, pointsFor } from '../../lib/kerbPositions';
import {
  accuracyRadius, besideKerb, patrolFocus, patrolPosition, assignedZoneId, currentZoneId, frameAround, inZone, lineWithin, orderAlong, PIN_CLASSES, PIN_LABELS, pinState, SEGMENT_STYLES,
  segmentStatus, within, ZONE_STYLES, zoneName, zonePaths, zonesFromFile, zoneState, zoneStatus, type SegmentStatus, type ZoneMembership,
} from '../../lib/patrolMap';
import { autoSegmentName } from '../../lib/displayText';
import { routePlanner, type ReturnPlan } from '../../lib/patrolRoute';
import { loadRouteGraph } from '../../lib/routeGraph';
import type { TravelMode } from '../../lib/routeCost';
import { sideOf } from '../../lib/sideAlarm';
import { pinStops, pinsChanged, segmentPins, type SegmentPin, type Timing } from '../../lib/patrolPins';
import { distanceToPoints, segmentNameKey, type LatLng } from '../../lib/segmentPosition';
import { nearbyPins } from '../../lib/patrolSelection';
import { listPermissions, policyContext } from '../../lib/listPolicy';
import { isPlaceholderList } from '../../lib/restrictionReport';
import { formatClock, formatUntil } from '../../lib/time';
import type { GeoFix, PermitZoneList, TimedList } from '../../lib/types';
import type { App, View } from '../app';
import { patrolCompass } from '../patrolCompass';
import { patrolControls } from '../patrolControls';
import { icon } from '../components';
import { locationMap, type LocationLine, type LocationPin } from '../locationMap';

type MapType = 'roadmap' | 'satellite' | 'hybrid';
const NEXT_TYPE: Record<MapType, MapType> = { roadmap: 'satellite', satellite: 'hybrid', hybrid: 'roadmap' };
const TYPE_LABEL: Record<MapType, string> = { roadmap: 'Standard', satellite: 'Satellite', hybrid: 'Hybrid' };
/** Offline, lines and pins further than this from the officer are left out (the frame is ~200 m). */
const OFFLINE_REACH_M = 400;
const MODE_KEY = 'platewatch.routeMode';
const minutes = (seconds: number) => seconds < 60 ? 'under 1 min' : `${Math.round(seconds / 60)} min`;

type Kerb = TimedList | PermitZoneList;
function kerbStatus(list: Kerb, now: number): SegmentStatus {
  if (list.type === 'timed') return segmentStatus(list, now);
  return !list.schedule?.length || periodInForce(list.schedule, now) ? 'permit_zone' : 'not_in_force';
}

function paymentLabel(list?: Kerb) {
  const p = list?.type === 'timed' ? list.payment : undefined;
  return [p?.parkingArea && 'PA ' + p.parkingArea, p?.easyPark?.length ? 'EasyPark ' + p.easyPark.join(', ') : '',
    p?.payStay?.length ? 'PayStay ' + p.payStay.map(z => z.zone).join(', ') : ''].filter(Boolean).join(' · ');
}

/** `centre`: the street's centre line (both sides share it; for bay positions, the segment's own line), else null. */
interface Segment { id: string; name: string; points: LatLng[]; status: SegmentStatus; zone: ZoneMembership; block: string; side: string; centre: LatLng[] | null }
/** A route stop: one open timing, placed at its segment's pin. */
type Stop = ReturnType<typeof pinStops>[number];

/** A design-system colour (CSS variable) as Google Maps needs it. */
const cssColour = (token: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(token).trim() || fallback;

function ownMarkerElement(): HTMLElement {
  const el = document.createElement('div');
  el.className = 'relative h-10 w-10';
  el.dataset.testid = 'own-marker';
  el.innerHTML = `<svg class="absolute inset-0 h-10 w-10" viewBox="0 0 40 40" aria-hidden="true"><path d="M20 2 L27 17 L13 17 Z" fill="var(--status-pending)" fill-opacity="0.85"/></svg>
    <span class="absolute top-1/2 left-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-pending shadow"></span>`;
  return el;
}

function pinElement(p: SegmentPin): HTMLElement {
  const el = document.createElement('span');
  el.className = `block h-4 w-4 rounded-full border-[3px] shadow ${PIN_CLASSES[p.state]}`;
  el.dataset.testid = 'timing-pin';
  el.dataset.state = p.state;
  el.dataset.patrolPin = p.listId;
  return el;
}

// Keep coordinates in memory only. A history entry contains only a random lookup key.
interface PatrolReturn {
  key: string;
  owner: string;
  choice: { listId: string; pinId?: string };
  layers: { zones: boolean; timings: boolean; segments: boolean };
  follow: boolean;
  planning: boolean;
  mapType: MapType;
  focus?: LatLng;
  zoom?: number;
}
const returns = new WeakMap<App, PatrolReturn>();

export function mapView(_params: Record<string, string>, app: App): View {
  const owner = () => JSON.stringify([app.settings.backendUrl, host()?.officerNumber ?? app.settings.officerNumber, host()?.patrolArea]);
  const saved = returns.get(app);
  const restored = saved && saved.key === history.state?.patrolKey && saved.owner === owner() ? saved : undefined;
  returns.delete(app);
  let requested = restored ? null : new URLSearchParams(location.hash.split('?')[1]).get('list');
  let focus: LatLng | undefined = restored?.focus;
  let zones: ZoneFeature[] = [];
  let directory = new Map<string, ZoneDetail>();
  const zoneColour = (z: ZoneFeature) => directory.get(z.properties.zoneId)?.colour;
  let streetMode = false;
  /** Every mapped list; `segments` is what the council chosen in Settings leaves, plus open timings. */
  let allSegments: Segment[] = [];
  let segments: Segment[] = [];
  /** Open timings, and one pin per segment drawn from them (owner, 15/12/2026). */
  let timings: Timing[] = [];
  let pins: SegmentPin[] = [];
  let listsById = new Map<string, Kerb>();
  /** The return alarm's street side of a timed list (workplan 17/12/2026): one return stop per side. */
  const returnSide = (listId: string): string => {
    const l = listsById.get(listId);
    return l?.type === 'timed' ? sideOf(l).key : listId;
  };
  let choice: { listId: string; pinId?: string } | null = restored?.choice ?? null;
  let candidates: string[] = [];
  let fix: GeoFix | null = null;
  let position = patrolPosition(geo.state, Date.now());
  let clock: number | undefined;
  let selectedZone: string | null = null;
  let follow = restored?.follow ?? true;
  let mapType: MapType = restored?.mapType ?? 'roadmap';
  let layers = restored?.layers ?? { zones: true, segments: true, timings: true };
  let layersOpen = false;
  let leadMinutes = 15;
  let planning = restored?.planning ?? false;
  let showStops = false;
  let workLoaded = false;
  let route: ReturnPlan<Stop> | undefined;
  // Walking or vehicle (owner, 15/12/2026): kept on this device between patrols.
  let travelMode: TravelMode = localStorage.getItem(MODE_KEY) === 'vehicle' ? 'vehicle' : 'walking';
  let planner = routePlanner(null);
  let streetsTried = false;

  function replan() {
    const origin = here();
    route = workLoaded && planning && origin && position.live ? planner.plan(origin, pinStops(pins), Date.now(), travelMode, returnSide) : undefined;
    if (route && !route.ordered.length) {
      planning = false;
      route = undefined;
    }
  }

  function inspectReturn(stop: Stop) {
    showStops = false;
    follow = false;
    focus = stop.at;
    gmap?.panTo(stop.at);
    selectWork(stop.listId, stop.listId);
  }

  function setMode(mode: TravelMode) {
    if (mode === travelMode) return;
    travelMode = mode;
    localStorage.setItem(MODE_KEY, mode);
    replan();
    drawGoogle();
    app.update();
  }

  function routeBar() {
    if (!planning || layersOpen || choice || selectedZone || candidates.length) return nothing;
    const plan = route;
    const next = plan?.ordered[0];
    const name = (stop: Stop) => listsById.get(stop.listId)?.name;
    // Check time only; ≈ marks a straight-line estimate (no street network loaded).
    const at = (stop: Stop, index: number) => plan!.missed.has(stop.id) ? 'Too late' : formatUntil(plan!.check[index]!, Date.now());
    const count = plan?.ordered.length;
    const toggle = () => { showStops = !showStops; app.update(); };
    const modeButton = (mode: TravelMode, label: string, glyph: 'walking' | 'vehicle') => html`<button type="button"
      class="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg px-2 text-xs font-bold ${travelMode === mode ? 'bg-white text-primary-dark' : 'text-white'}"
      aria-pressed=${travelMode === mode} data-testid=${`route-mode-${mode}`} @click=${() => setMode(mode)}>${icon(glyph, 'h-4 w-4')} ${label}</button>`;
    const stopRow = (stop: Stop, index: number) => html`
      <span class="grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 border-accent bg-primary-dark text-xs font-bold text-white">${index + 1}</span>
      <strong class="min-w-0 flex-1 break-words">${name(stop)}</strong>
      <span class="shrink-0 text-xs font-bold">${at(stop, index)}</span>`;
    // Panels clear the compass reading; sideways they sit beside it instead. Never taller than the map, so their top is always reachable.
    return html`<section aria-label="Timing returns"
      class="absolute inset-x-3 bottom-32 z-30 mx-auto max-h-[min(55%,calc(100%_-_8.5rem))] landscape:bottom-24 landscape:max-h-[min(55%,calc(100%_-_6.5rem))] max-w-md overflow-auto rounded-xl bg-surface text-sm shadow-lg landscape:mx-0 landscape:max-w-[55%]">
      <div class="sticky top-0 bg-primary-dark px-3 text-white">
        <div class="flex items-center gap-2">
          ${next && plan ? html`<button class="min-h-11 min-w-0 flex-1 text-left font-bold" data-testid="return-list"
            data-metres=${Math.round(plan.metres)} aria-expanded=${showStops} @click=${toggle}>
            ${count} ${count === 1 ? 'return' : 'returns'} · ${plan.streets ? '' : '≈'}${minutes(plan.totalSeconds)} ${showStops ? '▾' : '▴'}
          </button>` : html`<span class="flex-1">Waiting for GPS</span>`}
          <button class="min-h-11 px-2 text-xs font-bold underline" data-testid="clear-returns"
            @click=${() => { planning = false; showStops = false; replan(); drawGoogle(); app.update(); }}>Clear</button>
        </div>
        <div class="flex gap-1 pb-2" role="group" aria-label="Travel mode">
          ${modeButton('walking', 'Walking', 'walking')}${modeButton('vehicle', 'Vehicle', 'vehicle')}
        </div>
      </div>
      ${next && plan ? showStops ? html`
        <ol>${repeat(plan.ordered, stop => stop.id, (stop, index) => html`
          <li class="border-t border-neutral-200 first:border-t-0">
            <button class="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left" data-testid="return-stop"
              @click=${() => inspectReturn(stop)}>${stopRow(stop, index)}</button>
          </li>`)}
        </ol>` : html`
        <button class="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left" data-testid="next-return"
          @click=${() => inspectReturn(next)}>${stopRow(next, 0)}</button>` : nothing}
    </section>`;
  }
  let state: 'loading' | 'ready' | 'fallback' = 'fallback';
  let disposed = false;
  let unsubSafety: (() => void) | undefined;
  const incidentId = new URLSearchParams(location.hash.split('?')[1]).get('incident');
  const beacons = () => safetyState().branch.flatMap(a => {
    const loc = a.location;
    if (a.kind !== 'code1' || !['active', 'radio_requested', 'acknowledged'].includes(a.status)
      || !loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng) || Math.abs(loc.lat) > 90 || Math.abs(loc.lng) > 180) return [];
    return [{ id: a.id, at: { lat: loc.lat, lng: loc.lng }, label: `Code 1 · Officer #${a.officerNumber} · ${loc.at ? formatClock(loc.at) : 'time unknown'}` }];
  });
  const incident = () => beacons().find(a => a.id === incidentId);
  const beaconStyle = 'block rounded-full border-2 border-white bg-emergency px-2 py-1 text-xs font-bold text-white shadow-lg';
  let unsubGeo: (() => void) | undefined;
  let unsubBackend: (() => void) | undefined;
  let unsubAuth: (() => void) | undefined;
  let geoStarted = false;
  let timer: number | undefined;

  const googleDots = new Map<string, HTMLElement>();
  const canvasHost = createRef<HTMLDivElement>();
  const canvas = document.createElement('div');
  canvas.className = 'h-full w-full';
  canvas.dataset.testid = 'google-patrol-map';
  const offline = locationMap(() => app.update());
  let gmap: google.maps.Map | undefined;
  let lib: Awaited<ReturnType<typeof loadGoogleMaps>> | undefined;
  let own: google.maps.marker.AdvancedMarkerElement | undefined;
  let circle: google.maps.Circle | undefined;
  let drawn: { remove(): void }[] = [];

  const here = (): LatLng | null => (fix ? { lat: fix.latitude, lng: fix.longitude } : null);
  const segmentLines = () => new Map(allSegments.map(seg => [seg.id, seg.points]));
  const segmentLabel = (listId: string) => {
    const list = listsById.get(listId);
    return list ? autoSegmentName(list.segment) || list.name : 'Segment';
  };
  const pinTitle = (p: SegmentPin) => `${segmentLabel(p.listId)} · ${PIN_LABELS[p.state]}`;
  const scanTimes = (p: SegmentPin) => p.firstScanAt === p.lastScanAt
    ? `Scanned ${formatClock(p.firstScanAt)}`
    : `First scan ${formatClock(p.firstScanAt)} · Last scan ${formatClock(p.lastScanAt)}`;
  const assigned = () => assignedZoneId(zones, host()?.patrolArea);
  const current = () => currentZoneId(zones, position.live ? here() : null, zones.find((z) => z.id === assigned())?.properties.scheme ?? 'patrol');

  const nearby = () => nearbyWork(segments, s => s.points, fix, Date.now(), app.settings.accuracyWarnMetres);
  /**
   * Owner 18/12/2026 (EnforcementMAPS street bar): the side of the nearest block the handset is on, from
   * the fix against the block's centre line; that side's list, and the other side's lines to grey out.
   */
  function sideNow() {
    const n = fix ? nearby()?.nearest : undefined;
    if (!fix || !n?.item.centre) return null;
    const block = segments.filter((s) => s.block === n.item.block && s.centre);
    const reading = streetSide(fix, n.item.centre, block.map((s) => s.side));
    if (!reading) return null;
    const side = reading.side;
    const mine = side ? block.find((s) => s.side === side) : undefined;
    const other = new Set(side ? block.filter((s) => s.side !== side && s.side in SIDE_LABEL).map((s) => s.id) : []);
    return { reading, mine, other };
  }
  let sideKey = '';
  const sideKeyNow = () => { const s = sideNow(); return s ? `${s.reading.side}|${[...s.other].join(',')}` : ''; };
  const MUTED = { color: '#94A3B8', opacity: 0.55 };
  function visibleSegments() {
    const ids = nearbyMode.has(app) && follow ? nearby()?.ids : null;
    return ids?.size ? segments.filter(s => ids.has(s.id)) : segments;
  }

  let loading = false;
  let reloadPending = false;
  let zoneNote = 'loading';
  async function load() {
    if (disposed) return;
    if (loading) { reloadPending = true; return; }
    loading = true;
    try {
      do {
        reloadPending = false;
        await refresh();
      } while (reloadPending && !disposed);
    } finally {
      loading = false;
    }
  }

  async function refresh() {
    const [lists, observations, settings] = await Promise.all([getLists(), getAllActiveObservations(), getSettings(), loadRoadReference()]);
    leadMinutes = settings.alarmLeadMinutes ?? 15;
    const now = Date.now();
    const timed = lists.filter((l): l is Kerb => l.type === 'timed' || l.type === 'permit_zone');
    const nextLists = new Map(timed.map(l => [l.id, l]));
    const nextSegments = timed.flatMap((l) => {
      const pts = pointsFor(l);
      if (!pts || pts.length < 2) return [];
      const along = orderAlong(pts);
      // Bay positions are drawn where they are; the side still comes from the street's centre line.
      const bays = l.type === 'timed' && !!l.bayPoints?.length;
      const axis = bays ? centreFor(l) : along;
      const centre = axis && axis.length >= 2 ? (bays ? orderAlong(axis) : axis) : null;
      return [{
        id: l.id, name: autoSegmentName(l.segment), points: bays ? along : besideKerb(along, l.segment.side), status: kerbStatus(l, now),
        zone: { patrolZone: l.patrolZone, patrolZoneName: l.patrolZoneName, rpa: l.rpa },
        block: segmentNameKey(l.segment.street, l.segment.fromStreet, l.segment.toStreet), side: l.segment.side, centre,
      }];
    });
    const nextTimings = (await Promise.all(observations.map(async (o): Promise<Timing | null> => {
      if (!pinState(o, now, leadMinutes) || !nextLists.has(o.listId)) return null;
      const [first, last] = await Promise.all([getScan(o.firstScanId), o.lastScanId === o.firstScanId ? undefined : getScan(o.lastScanId)]);
      const loc = first?.meta?.location;
      const lastScan = last ?? first;
      return {
        observation: o,
        at: loc ? { lat: loc.latitude, lng: loc.longitude } : null,
        lastScanAt: lastScan?.meta?.capturedAt ?? lastScan?.createdAt ?? o.startedAt,
      };
    }))).filter((t): t is Timing => !!t);
    if (disposed || reloadPending) return;
    listsById = nextLists;
    allSegments = nextSegments;
    timings = nextTimings;
    const keep = new Set([...timings.map((t) => t.observation.listId), requested, choice?.listId]);
    const inUse = (id: string) => { const l = listsById.get(id); return !l || inCouncil(l, settings.council, homeCouncil()); };
    segments = allSegments.filter((s) => inUse(s.id) || keep.has(s.id));
    pins = segmentPins(timings, segmentLines(), now, leadMinutes);
    workLoaded = true;
    if (requested) {
      if (listsById.has(requested)) focusList(requested);
      else app.toast('List no longer available', 'info');
      requested = null;
    }
    // A council just chosen in Settings, and the handset is elsewhere: open on that council's streets.
    if (takeMapMove() && follow && settings.council) {
      const at = councilArea(segments.filter((s) => inUse(s.id)), here());
      if (at) { focus = at; follow = false; gmap?.panTo(at); }
    }
    if (!planner.graph && !streetsTried) await loadStreets(settings.council || undefined);
    if (disposed || reloadPending) return;
    updateTimings(Date.now());
    replan();
    if (choice && !listsById.has(choice.listId)) closeWork();
    drawGoogle();
    app.update();
    // D17: the council's zone file, when it has been loaded; otherwise zones stay dark.
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}geo/zones.json`, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('No zone file');
      const data = await response.json();
      zones = zonesFromFile(data, settings.council || undefined);
      directory.clear();
      if (zones.length) {
        const detail = await fetch(`${import.meta.env.BASE_URL}geo/zone-directory.json`, { signal: AbortSignal.timeout(4000) })
          .then(r => r.ok ? r.json() : null).catch(() => null);
        if (disposed) return;
        directory = zoneDirectory(detail, data.civicmaps.council, data.civicmaps.source.name, zones);
      }
      zoneNote = zones.length ? '' : 'not loaded · invalid or empty file';
    } catch (error) {
      zoneNote = zones.length ? 'last loaded' : error instanceof SyntaxError ? 'not loaded · invalid file' : 'not loaded';
    }
    if (!zones.some((z) => z.id === selectedZone)) selectedZone = null;
    if (!disposed) { drawGoogle(); app.update(); }
  }

  /** The council's street network for the route planner (src/lib/routeGraph.ts); without it, straight lines. */
  async function loadStreets(council?: string) {
    streetsTried = true;
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}geo/route-graph.json`, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('No street network');
      const check = loadRouteGraph(await response.json(), council);
      if (check.graph) planner = routePlanner(check.graph);
    } catch {
      // No network file: the planner keeps to straight lines.
    }
  }

  /* ── Google Maps ── */

  async function startGoogle() {
    if (streetMode || disposed || gmap || !navigator.onLine || !googleMapsConfigured) return;
    state = 'loading';
    app.update();
    try {
      lib = await loadGoogleMaps();
      if (streetMode || disposed || !navigator.onLine) return;
      canvasHost.value?.append(canvas);
      const p = here() ?? { lat: -37.8456, lng: 144.9589 };
      gmap = new lib.Map(canvas, {
        center: patrolFocus(follow, focus, incident()?.at) ?? p, zoom: restored?.zoom ?? 17, mapId: historyMapId, mapTypeId: mapType, heading: 0, tilt: 0, headingInteractionEnabled: false, tiltInteractionEnabled: false,
        gestureHandling: 'greedy', disableDefaultUI: true, clickableIcons: false,
      });
      gmap.addListener('contextmenu', (event: google.maps.MapMouseEvent) => {
        if (event.latLng) inspectAt(event.latLng.toJSON());
      });
      gmap.addListener('dragstart', () => { if (follow) { follow = false; if (nearbyMode.has(app)) drawGoogle(); app.update(); } });
      state = 'ready';
      drawGoogle();
      app.update();
    } catch {
      clearGoogle();
      state = 'fallback';
      app.update();
    }
  }

  const currentFocus = () => patrolFocus(follow, gmap?.getCenter?.()?.toJSON() ?? focus);

  function clearGoogle() {
    if (!disposed && gmap) focus = currentFocus();
    for (const d of drawn) d.remove();
    drawn = [];
    if (own) own.map = null;
    circle?.setMap(null);
    own = undefined;
    compass.googleMarker();
    circle = undefined;
    gmap = undefined;
    canvas.replaceChildren();
    canvas.remove();
  }

  /** Redraw zones, lines and pins (they change on load, on a tap and once a minute). */
  function drawGoogle() {
    if (!gmap || !lib) return;
    for (const d of drawn) d.remove();
    drawn = [];
    const ids = { assigned: assigned(), selected: selectedZone, current: current() };
    if (layers.zones) for (const z of zones) {
      const s = ZONE_STYLES[zoneState(z.id, ids)];
      const colour = zoneColour(z) ?? cssColour('--civic-secondary', '#0E7C86');
      const poly = new google.maps.Polygon({ map: gmap, paths: zonePaths(z), strokeColor: colour, fillColor: colour, ...s, clickable: true });
      poly.addListener('click', () => { closeWork(); layersOpen = false; selectedZone = selectedZone === z.id ? null : z.id; drawGoogle(); app.update(); });
      drawn.push({ remove: () => poly.setMap(null) });
    }
    const muted = sideNow()?.other ?? new Set<string>();
    sideKey = sideKeyNow();
    if (layers.segments) for (const seg of visibleSegments()) {
      const st = SEGMENT_STYLES[seg.status];
      const grey = muted.has(seg.id);
      const line = new google.maps.Polyline({ map: gmap, path: seg.points, strokeColor: grey ? MUTED.color : cssColour(st.token, '#64748B'), strokeWeight: st.weight, strokeOpacity: grey ? MUTED.opacity : st.opacity, clickable: true, zIndex: grey ? 4 : 5 });
      line.addListener('click', () => selectWork(seg.id));
      drawn.push({ remove: () => line.setMap(null) });
    }
    if (route?.streets) {
      const line = new google.maps.Polyline({ map: gmap, path: route.path, strokeColor: cssColour('--civic-primary', '#1B2A4A'), strokeWeight: 4, strokeOpacity: 0.75, clickable: false, zIndex: 8 });
      drawn.push({ remove: () => line.setMap(null) });
    }
    const stopOrder = new Map(route?.ordered.map((stop, index) => [stop.listId, index]));
    if (layers.timings) for (const p of pins) {
      const dot = pinElement(p);
      const order = stopOrder.get(p.listId) ?? -1;
      if (order >= 0) {
        dot.textContent = String(order + 1);
        dot.className = 'grid h-7 w-7 place-items-center rounded-full border-2 border-accent bg-primary-dark text-xs font-bold text-white';
      }
      highlight(dot, choice?.pinId === p.listId);
      googleDots.set(p.listId, dot);
      const m = new lib.AdvancedMarkerElement({ map: gmap, position: p.at, gmpClickable: true, title: pinTitle(p), content: dot, zIndex: order >= 0 ? 40 : p.state === 'lapsed' ? 30 : 20 });
      m.addEventListener('gmp-click', () => choosePin(p));
      drawn.push({ remove: () => { googleDots.delete(p.listId); m.map = null; } });
    }
    for (const a of beacons()) {
      const el = document.createElement('span');
      el.className = beaconStyle;
      el.textContent = a.label;
      const marker = new lib.AdvancedMarkerElement({ map: gmap, position: a.at, title: a.label, content: el, zIndex: 100 });
      drawn.push({ remove: () => { marker.map = null; } });
    }
    drawOwn();
  }

  function drawOwn() {
    if (!gmap || !lib) return;
    const p = here();
    if (!p) return;
    if (!own) {
      const content = ownMarkerElement();
      compass.googleMarker(content.querySelector('svg')!);
      own = new lib.AdvancedMarkerElement({ map: gmap, position: p, title: 'Your position', zIndex: 50, content });
    } else own.position = p;
    const radius = accuracyRadius(fix?.accuracy);
    const colour = cssColour('--status-pending', '#2563EB');
    if (!circle) circle = new google.maps.Circle({ map: gmap, center: p, radius, strokeColor: colour, strokeOpacity: 0.4, strokeWeight: 1, fillColor: colour, fillOpacity: 0.12, clickable: false });
    else { circle.setCenter(p); circle.setRadius(radius); }
    if (follow && position.live) gmap.panTo(p);
  }

  /* ── Controls ── */

  const recentre = () => {
    focus = undefined;
    follow = true;
    const p = here();
    if (nearbyMode.has(app)) drawGoogle();
    if (gmap && p) { gmap.panTo(p); if ((gmap.getZoom() ?? 0) < 16) gmap.setZoom(17); }
    app.update();
  };
  const cycleType = () => { mapType = NEXT_TYPE[mapType]; gmap?.setMapTypeId(mapType); app.update(); };
  const toggleLayer = (k: keyof typeof layers) => {
    layers = { ...layers, [k]: !layers[k] };
    if (!layers.timings && planning) { planning = false; replan(); }
    drawGoogle(); app.update();
  };

  const compass = patrolCompass(message => app.toast(message));

  function controls(online: boolean): TemplateResult {
    const active = !!safetyState().code1 || !!escalatedCode1().length;
    const zs = zoneStatus(zones, position.live ? assigned() : null, current());
    const pill = zs.kind === 'none' ? nothing : html`<div role="status" data-testid="zone-status"
      class="pointer-events-auto flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl border px-3 py-3 text-xs font-bold uppercase tracking-wider shadow-lg
        portrait:absolute portrait:bottom-full portrait:left-0 portrait:mb-1 portrait:max-w-[calc(100%-6rem)] portrait:py-1.5
        ${zs.kind === 'assigned' ? 'border-active bg-active-bg text-active-strong' : zs.kind === 'in' ? 'border-secondary bg-surface text-secondary' : 'border-alert bg-alert-bg text-alert-strong'}">
      ${icon(zs.kind === 'assigned' ? 'check' : 'zone', 'h-4 w-4')}<span class="truncate">${zs.label}</span></div>`;
    // Large text on a narrow phone tightens the row first: Duress is never pushed off the screen.
    const btn = 'pointer-events-auto inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-primary-light/60 bg-primary-dark text-white shadow-lg disabled:opacity-50';
    return html`<div class="pointer-events-none absolute inset-x-3 bottom-8 z-20 flex items-center justify-end gap-[max(4px,min(0.625rem,100vw-18rem))]">
      <button type="button" class="pointer-events-auto mr-auto h-12 shrink-0 rounded-xl bg-emergency px-[max(6px,min(0.75rem,100vw-18rem))] text-xs font-extrabold text-white shadow-lg"
        aria-label="Raise Code 1" data-testid="map-duress" ?disabled=${active}
        @click=${() => { if (!safetyState().code1 && !escalatedCode1().length) void raiseCode1({ cause: 'duress' }); }}>
        ${active ? 'CODE 1' : 'DURESS'}
      </button>
      ${pill}
      ${online ? html`<button type="button" class=${btn} aria-label=${`Map type: ${TYPE_LABEL[mapType]}`} data-testid="map-type" @click=${cycleType}>${icon(mapType === 'roadmap' ? 'map' : 'globe')}</button>` : nothing}
      <button type="button" class=${btn} aria-label="Layers" aria-expanded=${layersOpen} data-back=${layersOpen ? 'menu' : nothing} data-testid="map-layers" @click=${() => { closeWork(); layersOpen = !layersOpen; selectedZone = null; drawGoogle(); app.update(); }}>${icon('layers')}</button>
      ${compass.button()}
    </div>
    ${layersOpen ? html`<fieldset class="absolute right-3 bottom-32 z-30 max-h-[min(52%,calc(100%_-_8.5rem))] landscape:bottom-24 landscape:max-h-[min(52%,calc(100%_-_6.5rem))] w-56 landscape:right-28 overflow-auto rounded-xl border border-neutral-200 bg-surface p-3 shadow-lg" data-testid="layers-panel">
      <legend class="sr-only">Layers</legend>
      ${googleMapsConfigured && navigator.onLine ? html`<button class="btn-secondary min-h-11 w-full" @click=${() => {
        streetMode = online;
        layersOpen = false;
        if (streetMode) goOffline(); else void startGoogle();
      }}>${online ? 'Use street map' : 'Retry Google Maps'}</button>` : nothing}
      <label class="flex min-h-11 items-center gap-3 text-sm"><input class="h-5 w-5" type="checkbox"
        .checked=${nearbyMode.has(app)} @change=${() => {
          if (nearbyMode.has(app)) nearbyMode.delete(app); else nearbyMode.add(app);
          drawGoogle(); app.update();
        }} />Nearby lines · ${nearbyRadius} m</label>
      ${nearbyMode.has(app) && (!follow || !nearby()?.ids.size) ? html`<p class="text-xs">Showing all lines until following near mapped work with good GPS.</p>` : nothing}
      ${([['segments', 'Segment lines'], ['timings', 'Timings'], ['zones', 'Zones']] as const).map(([k, label]) => {
        const none = k === 'zones' && !zones.length;
        const note = k === 'zones'
          ? zoneNote
          : k === 'segments' ? (!segments.length ? 'no mapped lists' : '')
          : !pins.length ? 'no located timings' : '';
        return html`<label class="flex min-h-11 items-center gap-3 text-sm ${none ? 'text-neutral-500' : ''}">
          <input type="checkbox" class="h-5 w-5" .checked=${layers[k] && !none} ?disabled=${none} @change=${() => toggleLayer(k)} />
          ${label}${note ? html` <span class="text-xs">· ${note}</span>` : nothing}</label>`;
      })}
      ${pins.length ? html`<button class="btn-secondary min-h-11 w-full" data-testid="plan-returns"
        ?disabled=${!position.live} @click=${() => {
          planning = true;
          showStops = true;
          replan();
          if (!route) { app.toast('No eligible timing returns', 'info'); return; }
          layers.timings = true;
          layersOpen = false;
          drawGoogle(); app.update();
        }}>${planning ? 'View timing returns' : 'Plan timing returns'}</button>` : nothing}
    </fieldset>` : nothing}`;
  }

  // Keep markers and the open panel in sync without reading IndexedDB every second.
  function updateTimings(now: number) {
    const before = pins;
    pins = segmentPins(timings, segmentLines(), now, leadMinutes);
    let changed = pinsChanged(before, pins);
    const selected = choice;
    if (selected?.pinId && !pins.some(p => p.listId === selected.pinId)) {
      closeWork();
      changed = true;
    }
    return changed;
  }

  let lastTap: { id: string; at: number } | undefined;
  function highlight(dot: HTMLElement, selected: boolean) {
    for (const token of ['scale-125', 'ring-2', 'ring-primary-dark']) dot.classList.toggle(token, selected);
  }
  function resetTap() {
    lastTap = undefined;
    for (const dot of googleDots.values()) highlight(dot, false);
  }

  function closeWork() {
    resetTap();
    choice = null;
    candidates = [];
  }

  function focusList(listId: string) {
    const points = allSegments.find(s => s.id === listId)?.points;
    const a = points?.[Math.floor((points.length - 1) / 2)];
    const b = points?.[Math.floor(points.length / 2)];
    focus = a && b ? { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 } : pins.find(p => p.listId === listId)?.at;
    if (focus) {
      follow = false;
      layers.segments = true;
      gmap?.panTo(focus);
    }
    selectWork(listId);
    drawGoogle();
  }

  function selectWork(listId: string, pinId?: string) {
    layersOpen = false;
    selectedZone = null;
    candidates = [];
    resetTap();
    const dot = pinId && googleDots.get(pinId);
    if (dot) highlight(dot, true);
    choice = { listId, pinId };
    app.update();
  }

  function inspectAt(point: LatLng) {
    if (!layers.timings) return;
    const hits = pins.map(pin => ({ pin, d: distanceToPoints(point, [pin.at]) }))
      .filter(hit => hit.d <= 40).sort((a, b) => a.d - b.d);
    const nearest = hits[0]?.pin;
    if (nearest) choosePin(nearest, false);
  }

  function choosePin(pin: SegmentPin, tap = true) {
    // A 44px touch target can cover very different distances as the map zooms.
    const markers = gmap ? [...googleDots.values()] : [...document.querySelectorAll<HTMLElement>('[data-patrol-pin]')];
    const dots = markers.filter(el => el.isConnected).map(el => {
      const rect = el.getBoundingClientRect();
      return { id: el.dataset.patrolPin!, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    const nearby = nearbyPins(dots, pin.listId);
    if (nearby.length <= 1) {
      const at = performance.now();
      if (tap && lastTap?.id === pin.listId && choice?.pinId === pin.listId && at - lastTap.at < 350) {
        lastTap = undefined;
        void openWork(pin.listId, false);
        return;
      }
      selectWork(pin.listId, pin.listId);
      if (tap) lastTap = { id: pin.listId, at };
      return;
    }
    resetTap();
    layersOpen = false;
    selectedZone = null;
    choice = null;
    candidates = nearby.map(p => p.id);
    app.update();
  }

  const canScan = (list: Kerb): boolean => !isPlaceholderList(list) && listPermissions(list, policyContext()).locked !== 'expired';

  async function openWork(id: string, scan: boolean) {
    const selected = choice;
    if (selected?.listId !== id) return;
    const [list, open] = await Promise.all([getList(id), selected.pinId ? getAllActiveObservations() : undefined]);
    if (disposed || selected !== choice) return;
    // Another workflow may have closed the segment's last timing while its popup was open.
    const stale = selected.pinId && !open?.some(o => o.listId === id && pinState(o, Date.now(), leadMinutes));
    if (stale || !list || (list.type !== 'timed' && list.type !== 'permit_zone') || (scan && !canScan(list))) {
      closeWork();
      app.update();
      await load();
      return;
    }
    const key = crypto.randomUUID();
    returns.set(app, {
      key, owner: owner(), choice, layers, follow, planning, mapType,
      // A pan after opening a list supersedes its original focus, including on offline return.
      focus: currentFocus(),
      zoom: gmap?.getZoom(),
    });
    history.replaceState({ ...history.state, patrolKey: key }, '');
    app.navigate(`/${scan ? 'scan' : 'list'}/${id}?from=map`);
  }

  function workPanel() {
    const list = choice && listsById.get(choice.listId);
    const now = Date.now();
    const pin = choice?.pinId ? pins.find(p => p.listId === choice?.pinId) : undefined;
    const options = candidates.map(id => pins.find(p => p.listId === id)).filter((p): p is SegmentPin => !!p);
    if ((!list && !options.length) || (choice?.pinId && !pin)) return nothing;
    const panel = 'absolute inset-x-3 bottom-32 z-30 max-h-[min(50%,calc(100%_-_8.5rem))] landscape:bottom-24 landscape:max-h-[min(50%,calc(100%_-_6.5rem))] max-w-md landscape:max-w-[45vw] overflow-auto rounded-xl border border-neutral-200 bg-surface text-sm shadow-lg';
    const close = html`<button class="h-11 w-11 shrink-0" aria-label="Close patrol details" data-back="menu" @click=${() => { closeWork(); app.update(); }}>${icon('x')}</button>`;
    // A segment pin: its first and last scan; the popup itself opens the list (owner, 15/12/2026).
    if (pin && list) return html`<section data-testid="map-work" aria-label="Patrol details" class=${panel}>
      <div class="flex items-stretch">
        <button class="flex min-h-11 min-w-0 flex-1 items-center gap-3 p-3 text-left" data-testid="map-open-list" @click=${() => openWork(list.id, false)}>
          <span class="block h-4 w-4 shrink-0 rounded-full border-[3px] shadow ${PIN_CLASSES[pin.state]}" aria-hidden="true"></span>
          <span class="min-w-0 flex-1"><strong class="block break-words">${segmentLabel(list.id)}</strong>
            <span class="block" data-testid="pin-scan-times">${pin.firstScanAt === pin.lastScanAt ? scanTimes(pin)
              : html`<span class="block">First scan ${formatClock(pin.firstScanAt)}</span><span class="block">Last scan ${formatClock(pin.lastScanAt)}</span>`}</span></span>
          ${icon('chevron', 'h-5 w-5 shrink-0')}
        </button>
        ${close}
      </div>
    </section>`;
    return html`<section data-testid="map-work" aria-label="Patrol details" class=${`${panel} p-3`}>
      <div class="flex items-center justify-between gap-2">
        <h2 class="font-bold">${list ? segmentLabel(list.id) : 'Choose a segment'}</h2>
        ${close}
      </div>
      ${options.map(p => html`<button class="block min-h-11 w-full border-t border-neutral-200 text-left"
        @click=${() => selectWork(p.listId, p.listId)}><strong>${segmentLabel(p.listId)}</strong> · ${scanTimes(p)}</button>`)}
      ${list ? html`<p>${SEGMENT_STYLES[kerbStatus(list, now)].label}</p>
        ${paymentLabel(list) ? html`<p>${paymentLabel(list)}</p>` : nothing}
        ${!segments.some(s => s.id === list.id) && !pins.some(p => p.listId === list.id)
          ? html`<p role="status">No mapped location for this list.</p>` : nothing}
        <div class="mt-3 flex gap-2">
          <button class="btn-secondary min-h-11 flex-1" data-testid="map-open-list" @click=${() => openWork(list.id, false)}>Open list</button>
          ${canScan(list) ? html`<button class="btn-primary min-h-11 flex-1" data-testid="map-scan" @click=${() => openWork(list.id, true)}>Scan</button>` : nothing}
        </div>` : nothing}
    </section>`;
  }

  function zonePanel(): TemplateResult | typeof nothing {
    const z = zones.find((x) => x.id === selectedZone);
    if (!z) return nothing;
    const detail = directory.get(z.properties.zoneId);
    const inThisZone = [...listsById.values()].filter(l => inZone(l, z) && inCouncil(l, app.settings.council, homeCouncil()));
    return html`<section class="absolute left-3 right-20 bottom-32 z-30 max-w-sm max-h-[min(45%,calc(100%_-_8.5rem))] landscape:bottom-24 landscape:max-h-[min(45%,calc(100%_-_6.5rem))] overflow-auto rounded-xl border border-neutral-200 bg-surface shadow-lg" data-testid="zone-panel" aria-label=${`Zone ${zoneName(z)}`}>
      <header class="flex items-center justify-between gap-2 bg-secondary px-3 py-2 text-white">
        <h2 class="truncate text-base font-bold">${zoneName(z)}</h2>
        <button type="button" class="btn-chrome px-2" aria-label="Close zone" data-back="menu" @click=${() => { selectedZone = null; drawGoogle(); app.update(); }}>${icon('x')}</button>
      </header>
      <div class="grid gap-2 px-3 py-2 text-sm">
        <span class="font-bold">${[assigned() === z.id && 'Assigned', current() === z.id && 'Current'].filter(Boolean).join(' · ')}</span>
        ${detail ? html`<details open>
          <summary class="cursor-pointer font-bold">Boundaries (${detail.boundaries.length})</summary>
          <table class="w-full text-left text-xs"><tbody>
            ${detail.boundaries.map(b => html`<tr class="border-b border-neutral-200">
              <th class="pr-2">${b.compass}</th><td class="py-2">${b.street}<br/>${b.between}</td>
              <td>${b.included ? 'Included' : 'Excluded'}</td></tr>`)}
          </tbody></table></details>
          <details><summary class="cursor-pointer font-bold">Streets (${detail.streets.length}) and lanes (${detail.lanes.length})</summary>
          <ul>${detail.streets.map(name => html`<li>${name}</li>`)}${detail.lanes.map(name => html`<li>Lane · ${name}</li>`)}</ul></details>`
          : html`<p>Boundary and street directory unavailable.</p>`}
        <strong>On this device (${inThisZone.length})</strong>
      </div>
      <ul class="divide-y divide-neutral-200 text-sm">
        ${inThisZone.length ? inThisZone.map((s) => html`<li><button class="min-h-11 w-full px-3 text-left" @click=${() => focusList(s.id)}>${s.name}</button></li>`) : html`<li class="px-3 py-2 text-neutral-600">No segments in this zone on this device.</li>`}
      </ul>
    </section>`;
  }

  /* ── Offline street map ── */

  function offlineMap(): TemplateResult {
    const p = patrolFocus(follow, focus, incident()?.at) ?? here();
    if (!p) return html`<p class="grid h-full place-items-center p-6 text-center text-sm text-neutral-600" data-testid="map-waiting">Waiting for a map centre</p>`;
    const near = (q: LatLng) => within(q, p, OFFLINE_REACH_M);
    const ids = { assigned: assigned(), current: current(), selected: selectedZone };
    const areas = layers.zones ? zones.map(z => ({
      id: z.id, label: zoneName(z), colour: zoneColour(z), rings: zonePaths(z), ...ZONE_STYLES[zoneState(z.id, ids)],
      select: () => { closeWork(); layersOpen = false; selectedZone = selectedZone === z.id ? null : z.id; app.update(); },
    })).sort((a, b) => a.zIndex - b.zIndex) : [];
    const stopOrder = new Map(route?.ordered.map((stop, index) => [stop.listId, index + 1]));
    const mapPins: LocationPin[] = [
      ...(fix && near(here()!) ? [{ id: 'own', fix, selected: true, radiusM: position.live ? accuracyRadius(fix.accuracy) : 0,
        marker: html`<svg ${ref(compass.marker)} class="absolute -inset-2 h-10 w-10" viewBox="0 0 40 40" aria-hidden="true" data-testid="heading-wedge"><path d="M20 0 L26 9 L14 9 Z" fill="var(--status-pending)"/></svg><span data-testid="own-marker" class="pointer-events-none block h-6 w-6 rounded-full border-4 border-pending ring-2 ring-white shadow"></span>` }] : []),
      ...beacons().filter(a => near(a.at)).map(a => ({
        id: 'incident-' + a.id, fix: { latitude: a.at.lat, longitude: a.at.lng }, selected: true,
        marker: html`<span class=${beaconStyle}>${a.label}</span>`,
      })),
      ...(layers.timings ? pins.filter((x) => near(x.at) || (follow && stopOrder.has(x.listId))).map((x) => ({
        id: 'pin-' + x.listId, fix: { latitude: x.at.lat, longitude: x.at.lng },
        marker: html`<button class="grid h-11 w-11 place-items-center" aria-label=${pinTitle(x)} @click=${() => choosePin(x)}><span class="block h-4 w-4 rounded-full border-[3px] shadow ${PIN_CLASSES[x.state]} ${choice?.pinId === x.listId ? 'scale-125 ring-2 ring-primary-dark' : ''}" data-testid="timing-pin" data-patrol-pin=${x.listId} data-state=${x.state} title=${pinTitle(x)}></span>
          ${stopOrder.has(x.listId) ? html`<span class="absolute top-0 right-0 rounded-full bg-primary-dark px-1 text-xs text-white">${stopOrder.get(x.listId)}</span>` : nothing}</button>`,
      })) : []),
    ];
    const muted = sideNow()?.other ?? new Set<string>();
    const lines: LocationLine[] = layers.segments ? visibleSegments().filter((s) => lineWithin(s.points, p, OFFLINE_REACH_M)).map((s) => {
      const st = SEGMENT_STYLES[s.status];
      const grey = muted.has(s.id);
      return { id: s.id, select: () => selectWork(s.id), points: s.points, color: grey ? MUTED.color : `var(${st.token})`, weight: st.weight, opacity: grey ? MUTED.opacity : st.opacity, label: `${s.name} · ${st.label}` };
    }) : [];
    // The way to go, along the streets (only when the street network is loaded).
    if (route?.streets) lines.push({ id: 'timing-route', points: route.path, color: 'var(--civic-primary)', weight: 4, opacity: 0.75, label: 'Route for timing returns' });
    return offline.render({
      title: 'Map', testId: 'offline-patrol-map', label: 'Street map around your position, north up', fill: true, bare: true,
      interactive: true, inspectAt, pins: mapPins, frame: route && follow ? [...frameAround(p), ...route.path] : frameAround(p), lines, areas,
    });
  }

  function startWatch() {
    if (!geo.watching) { geo.start(); geoStarted = geo.watching; }
  }

  function updatePosition() {
    const before = current();
    const previousRoute = route;
    position = patrolPosition(geo.state, Date.now());
    fix = geo.state.status === 'fix' ? geo.state.fix : null;
    compass.position(position.live ? fix : null);
    if (!fix) {
      if (own) own.map = null;
      own = undefined;
      compass.googleMarker();
      circle?.setMap(null);
      circle = undefined;
    }
    replan();
    // GPS changes the distances on every fix. Only rebuild numbered markers if the order changed.
    const orderChanged = previousRoute?.ordered.length !== route?.ordered.length ||
      route?.ordered.some((stop, index) => previousRoute?.ordered[index]?.id !== stop.id);
    if (orderChanged || current() !== before || nearbyMode.has(app) || sideKeyNow() !== sideKey) drawGoogle(); else drawOwn();
    app.update();
  }

  function navigation() {
    const z = zones.find((item) => item.id === current());
    const assignment = zones.find(item => item.id === assigned());
    const point = position.live ? here() : null;
    const distances = point && !z ? zones.filter(item => item.properties.scheme === (assignment?.properties.scheme ?? 'patrol'))
      .map(item => ({ item, metres: Math.min(...zonePaths(item).map(ring => distanceToPoints(point, ring))) }))
      .sort((a, b) => a.metres - b.metres) : [];
    const distanceLabels: string[] = [];
    const appendDistance = (item: ZoneFeature) => {
      if (!point) return;
      const metres = Math.min(...zonePaths(item).map(ring => distanceToPoints(point, ring)));
      distanceLabels.push(`${Math.round(metres)} m from ${zoneName(item)}`);
    };
    if (assignment && assignment !== z) appendDistance(assignment);
    if (distances[0] && distances[0].item !== assignment) appendDistance(distances[0].item);
    const local = nearby();
    const nearest = local?.nearest;
    const side = sideNow();
    const shown = side?.mine ?? nearest?.item;
    return patrolControls({
      street: nearest && shown && !layersOpen && !selectedZone && !choice && !candidates.length ? {
        heading: side?.reading.side ? `You are here · ${SIDE_LABEL[side.reading.side]}` : `Nearest · ${Math.round(nearest.metres)} m`,
        side: side?.reading.side ?? (side ? 'unclear' : undefined),
        name: shown.name || 'Unnamed segment',
        detail: side?.mine || local?.unique ? paymentLabel(listsById.get(shown.id))
          : side && !side.reading.side ? `Side not clear (GPS ±${side.reading.accuracy} m)` : 'Confirm street and side',
        open: () => focusList(shown.id),
      } : undefined,
      zone: z && zoneName(z),
      assigned: !!z && z.id === assigned(),
      status: [position.label, ...distanceLabels].join(' · '),
      retry: geo.state.status === 'denied' || (geo.state.status === 'error' && geoStarted)
        ? () => { if (geoStarted) geo.stop(); startWatch(); } : undefined,
      recentre: { following: follow, ready: !!fix, run: recentre },
      navigate: (path) => app.navigate(path),
      back: () => app.back('/'),
      inspect: () => { closeWork(); selectedZone = z?.id ?? null; layersOpen = false; drawGoogle(); app.update(); },
    });
  }

  // Transport stays disabled until the session and consent UI are available.
  const sharing = new MapSharing(document);
  function resume() {
    sharing.visibilityChanged();
    if (document.hidden) return;
    updatePosition();
    void load();
  }

  return {
    async mount() {
      window.addEventListener('pagehide', sharing.stop);
      document.addEventListener('visibilitychange', resume);
      let remote = backendState().remoteChanges;
      unsubBackend = onBackendChange(() => {
        if (remote === backendState().remoteChanges) return;
        remote = backendState().remoteChanges;
        void load();
      });
      if (!restored && incident()) follow = false;
      unsubSafety = onSafetyChange(() => {
        if (disposed) return;
        const target = incident();
        if (!follow && !focus && target) gmap?.panTo(target.at);
        drawGoogle();
        app.update();
      });
      compass.start();
      unsubGeo = geo.subscribe(updatePosition);
      startWatch();
      clock = window.setInterval(() => {
        const now = Date.now();
        const changed = updateTimings(now);
        if (changed) { replan(); drawGoogle(); }
        if (position.live && !patrolPosition(geo.state, now).live) updatePosition();
        else if (changed || choice || candidates.length) app.update();
      }, 1000);
      unsubAuth = onMapsAuthFailure(() => { clearGoogle(); state = 'fallback'; app.update(); });
      window.addEventListener('online', startGoogle);
      window.addEventListener('offline', goOffline);
      // Live status and pin states move with the clock.
      timer = window.setInterval(() => void load(), 60_000);
      await load();
      void startGoogle();
    },
    unmount() {
      disposed = true;
      sharing.close();
      window.removeEventListener('pagehide', sharing.stop);
      document.removeEventListener('visibilitychange', resume);
      unsubBackend?.();
      unsubSafety?.();
      compass.close();
      unsubGeo?.();
      unsubAuth?.();
      if (geoStarted) geo.stop();
      window.removeEventListener('online', startGoogle);
      window.removeEventListener('offline', goOffline);
      clearInterval(timer);
      clearInterval(clock);
      offline.close();
      clearGoogle();
    },
    render() {
      const online = state !== 'fallback';
      return html`<div class="flex h-[calc(100dvh-env(safe-area-inset-bottom))] flex-col bg-primary-dark pt-[var(--safe-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
        <main class="relative min-h-0 flex-1 overflow-hidden" data-testid="patrol-map">
          ${online
            ? html`<div class="h-full" role="region" aria-label="Google Maps patrol map" ${ref(canvasHost)}></div>
                ${state === 'loading' ? html`<p class="absolute inset-0 grid place-items-center text-sm text-neutral-600" role="status">Loading Google Maps…</p>` : nothing}
                `
            : offlineMap()}
          ${navigation()}${controls(online)}
          ${routeBar()}${zonePanel()}${workPanel()}
        </main>
      </div>`;
    },
  };

  function goOffline() {
    clearGoogle();
    state = 'fallback';
    app.update();
  }
}
