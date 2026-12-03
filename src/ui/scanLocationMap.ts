import { html, nothing } from 'lit-html';
import { createRef, ref } from 'lit-html/directives/ref.js';
import { googleMapsConfigured, historyMapId, loadGoogleMaps, onMapsAuthFailure } from '../lib/googleMaps';
import { nearestPin } from '../lib/mapHit';
import { onSafetyChange, safetyInterruptsModal } from '../lib/safety';
import { formatClock, formatDateTime } from '../lib/time';
import type { GeoFix, ScanRecord } from '../lib/types';
import { icon } from './components';
import { locationMap } from './locationMap';

interface HistoryPin {
  id: string;
  fix: GeoFix;
  label: string;
  alert: boolean;
}

/** A pointer tap opens the pin whose dot is nearest; keyboard activation (no pointer) keeps its own pin. */
function tappedPin(e: MouseEvent): string | undefined {
  const target = e.currentTarget as HTMLElement | null;
  const layer = target?.parentElement?.closest('[role=group]') ?? target?.parentElement;
  if (!e.detail || !layer) return undefined;
  return nearestPin([...layer.querySelectorAll<HTMLElement>('[data-pin-id]')].map((el) => {
    const r = el.getBoundingClientRect();
    return { id: el.dataset.pinId!, x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }), e.clientX, e.clientY);
}

const dotClass = (alert: boolean) =>
  `block h-4 w-4 rounded-full border-2 border-white shadow ${alert ? 'bg-alert' : 'bg-pending'}`;

/** Move the same map canvas into the expanded view so its viewport is preserved. */
export function scanLocationMap(update: () => void, options: { testId: string; pinTestId: string; withDate?: boolean; single?: boolean; select?: (id: string) => void }) {
  const title = options.single ? 'Scan location' : 'Scan locations';
  const dialog = createRef<HTMLDialogElement>();
  const inlineHost = createRef<HTMLDivElement>();
  const expandedHost = createRef<HTMLDivElement>();
  const inlineFallback = locationMap(update);
  const expandedFallback = locationMap(update);
  const canvas = document.createElement('div');
  canvas.className = 'h-full w-full';
  canvas.dataset.testid = options.single ? 'google-scan-map' : 'google-history-map';
  const markers = new Map<string, google.maps.marker.AdvancedMarkerElement>();
  let map: google.maps.Map | undefined;
  let state: 'loading' | 'ready' | 'fallback' = 'fallback';
  let starting = false;
  let disposed = false;
  let expanded = false;
  let unsubscribeSafety: (() => void) | undefined;
  let unsubscribeAuth: (() => void) | undefined;
  let selected: string | undefined;
  let pins: HistoryPin[] = [];
  let count = 0;

  function placeCanvas() {
    const host = (expanded ? expandedHost : inlineHost).value;
    if (host && canvas.parentElement !== host) host.append(canvas);
    map?.setOptions({ gestureHandling: expanded ? 'greedy' : 'cooperative' });
  }

  function finishClose() {
    if (!expanded || dialog.value?.open) return;
    expanded = false;
    unsubscribeSafety?.();
    unsubscribeSafety = undefined;
    placeCanvas();
    if (!disposed) update();
  }

  function closeExpanded() {
    dialog.value?.close();
    finishClose();
  }

  function openExpanded() {
    if (safetyInterruptsModal() || dialog.value?.open) return;
    dialog.value?.showModal();
    if (!dialog.value?.open) return;
    expanded = true;
    placeCanvas();
    update();
    unsubscribeSafety = onSafetyChange(() => { if (safetyInterruptsModal()) closeExpanded(); });
  }

  function select(id: string) {
    if (selected) markers.get(selected)?.setAttribute('aria-pressed', 'false');
    selected = id;
    markers.get(id)?.setAttribute('aria-pressed', 'true');
    closeExpanded();
    options.select?.(id);
  }

  function showFallback() {
    if (disposed) return;
    state = 'fallback';
    update();
  }

  async function startGoogle() {
    if (disposed || starting || !navigator.onLine || !googleMapsConfigured || !pins.length) return;
    if (map) {
      state = 'ready';
      update();
      placeCanvas();
      return;
    }
    starting = true;
    state = 'loading';
    update();
    try {
      const { Map, AdvancedMarkerElement } = await loadGoogleMaps();
      if (disposed || !navigator.onLine) return;
      placeCanvas();
      const first = pins[0]!.fix;
      const center = { lat: first.latitude, lng: first.longitude };
      map = new Map(canvas, {
        center, zoom: 18, mapId: historyMapId, gestureHandling: expanded ? 'greedy' : 'cooperative',
        zoomControl: true, cameraControl: false, mapTypeControl: false, streetViewControl: false,
        fullscreenControl: false, clickableIcons: false,
      });
      const bounds = new google.maps.LatLngBounds();
      let spread = false;
      for (const pin of pins) {
        const position = { lat: pin.fix.latitude, lng: pin.fix.longitude };
        spread ||= position.lat !== center.lat || position.lng !== center.lng;
        bounds.extend(position);
        const marker = new AdvancedMarkerElement({ map, position, title: pin.label, gmpClickable: !!options.select, anchorTop: '-50%' });
        const dot = document.createElement('span');
        dot.className = dotClass(pin.alert);
        marker.append(dot);
        marker.classList.add('rounded-full', 'aria-pressed:ring-2', 'aria-pressed:ring-primary');
        marker.dataset.testid = options.pinTestId;
        if (options.select) {
          marker.setAttribute('aria-pressed', String(pin.id === selected));
          marker.addEventListener('gmp-click', () => select(pin.id));
        }
        markers.set(pin.id, marker);
      }
      if (spread) map.fitBounds(bounds, 32);
      state = 'ready';
      update();
    } catch {
      clearGoogle();
      showFallback();
    } finally {
      starting = false;
    }
  }

  function clearGoogle() {
    for (const marker of markers.values()) marker.map = null;
    markers.clear();
    map = undefined;
    canvas.replaceChildren();
    canvas.remove();
  }

  function fallback(instance: ReturnType<typeof locationMap>, fill: boolean) {
    return instance.render({
      title, testId: fill ? 'expanded-street-map' : options.testId,
      label: options.single ? 'Recorded GPS position, north up' : 'Recorded GPS locations, north up', interactive: !!options.select, fill,
      pins: pins.map((pin) => ({
        ...pin, selected: pin.id === selected,
        marker: options.select ? html`<button type="button" class="flex h-11 w-11 items-center justify-center rounded-full focus-visible:ring-2 aria-pressed:ring-2 aria-pressed:ring-primary"
          data-testid=${options.pinTestId} data-pin-id=${pin.id} aria-label=${pin.label} aria-pressed=${pin.id === selected} @click=${(e: MouseEvent) => select(tappedPin(e) ?? pin.id)}>
          <span class=${dotClass(pin.alert)}></span>
        </button>` : html`<span class=${dotClass(pin.alert)} data-testid=${options.pinTestId}></span>`,
      })),
      summary: fill || options.single ? undefined : html`<p>${pins.length} of ${count} scans with GPS</p>`,
    });
  }

  return {
    setScans(scans: readonly ScanRecord[], alerts?: ReadonlySet<string>) {
      count = scans.length;
      pins = scans.flatMap((scan) => {
        const fix = scan.meta.location;
        if (!fix || !Number.isFinite(fix.latitude) || Math.abs(fix.latitude) > 90
          || !Number.isFinite(fix.longitude) || Math.abs(fix.longitude) > 180) return [];
        const time = (options.withDate ? formatDateTime : formatClock)(scan.meta.capturedAt);
        return [{ id: scan.id, fix, label: options.single ? 'Recorded GPS position' : `${scan.plate} at ${time}`, alert: alerts?.has(scan.id) ?? false }];
      });
      if (disposed || !googleMapsConfigured || !pins.length) return;
      unsubscribeAuth = onMapsAuthFailure(() => {
        clearGoogle();
        showFallback();
      });
      window.addEventListener('online', startGoogle);
      window.addEventListener('offline', showFallback);
      void startGoogle();
    },
    close() {
      disposed = true;
      closeExpanded();
      unsubscribeAuth?.();
      window.removeEventListener('online', startGoogle);
      window.removeEventListener('offline', showFallback);
      inlineFallback.close();
      expandedFallback.close();
      clearGoogle();
    },
    render() {
      if (!pins.length) return count ? html`<p class="card text-sm">No recorded GPS locations.</p>` : nothing;
      const titleId = `${options.testId}-title`;
      return html`<div class="relative min-w-0 self-start">
        ${state === 'fallback'
          ? fallback(inlineFallback, false)
          : html`<section class="card" data-testid=${options.testId}>
              <h2 class="section-title">${title}</h2>
              <div class="relative h-52 overflow-hidden rounded-md border border-neutral-200 bg-surface-raised md:h-72"
                role="region" aria-label=${`Google Maps ${title.toLowerCase()}`}>
                <div class="h-full" ${ref(inlineHost)}></div>
                ${state === 'loading' ? html`<p class="absolute inset-0 grid place-items-center text-sm text-neutral-600" role="status">Loading Google Maps…</p>` : nothing}
              </div>
              ${options.single ? nothing : html`<p class="mt-2 text-xs text-neutral-600">${pins.length} of ${count} scans with GPS</p>`}
            </section>`}
        <button type="button" class="btn-secondary mt-2 w-full" data-testid="expand-history-map" @click=${openExpanded}>Open larger map</button>
        <dialog ${ref(dialog)} aria-labelledby=${titleId} data-testid="history-map-dialog"
          class="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-0 bg-surface p-0 backdrop:bg-black/70"
          @close=${finishClose}>
          <div class="grid h-full grid-rows-[auto_minmax(0,1fr)] pb-[env(safe-area-inset-bottom)]">
            <header class="flex items-center justify-between gap-2 bg-primary pb-2 text-white [padding-inline-end:max(env(safe-area-inset-right),0.75rem)] [padding-inline-start:max(env(safe-area-inset-left),0.75rem)] pt-[calc(env(safe-area-inset-top)+0.5rem)]">
              <h2 id=${titleId} class="min-w-0 text-base font-bold">${title}</h2>
              <button type="button" class="btn-chrome shrink-0 px-2" autofocus data-testid="close-history-map" @click=${closeExpanded}>${icon('x')} Close map</button>
            </header>
            <div class="relative min-h-0 min-w-0 overflow-hidden [padding-inline-end:env(safe-area-inset-right)] [padding-inline-start:env(safe-area-inset-left)]">
              <div class="h-full" ?hidden=${state === 'fallback'} ${ref(expandedHost)}></div>
              ${state === 'loading' ? html`<p class="absolute inset-0 grid place-items-center text-sm text-neutral-600" role="status">Loading Google Maps…</p>` : nothing}
              ${expanded && state === 'fallback' ? fallback(expandedFallback, true) : nothing}
            </div>
          </div>
        </dialog>
      </div>`;
    },
  };
}
