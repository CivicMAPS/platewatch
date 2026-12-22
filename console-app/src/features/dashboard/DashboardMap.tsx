import { useEffect, useMemo, useRef, useState } from 'react';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { MAP_ID } from '../../components/MapTile';
import { googleMapsConfigured, loadGoogleMaps, onMapsAuthFailure } from '../../../../src/lib/googleMaps';
import { clusterDots, worldPx, type Cluster, type Dot, type MapItem } from './dashboardLogic';

type LatLng = { lat: number; lng: number };
type View = { zoom: number; bounds: google.maps.LatLngBounds | null };
type Marker = { marker: google.maps.marker.AdvancedMarkerElement; sig: string };
type Props = {
  items: MapItem[]; dots: Dot[]; centre: LatLng | null; dark: boolean;
  selected: string | null; onSelect: (id: string) => void; onDot: (d: Dot) => void;
};

const Z = { hit: 20, officer: 30, code26: 30, soft: 50, code1: 60 } as const;
const markClass = (i: MapItem, selected: boolean) => `dash-mark ${i.kind}${i.old ? ' old' : ''}${selected ? ' selected' : ''}`;
const dotTitle = (c: Cluster) => (c.count === 1 ? `Sighting ${c.newest.plate}` : `${c.count} sightings`);

/** Google's own clean-up can throw once it has refused the key; that must not reach the page. */
const quietly = (fn: () => void) => { try { fn(); } catch { /* the map is being thrown away */ } };

/** Any fault in the map leaves the plan in its place: the alerts beside it must stay (Code 1). */
export const DashboardMap = (props: Props) => (
  <ErrorBoundary label="dashboard-map" fallback={() => (
    <div className="absolute inset-0 isolate bg-civic-neutral-100" role="region" aria-label="Live map" data-testid="dash-map" data-map="plan"><Plan {...props} /></div>
  )}>
    <GoogleMap {...props} />
  </ErrorBoundary>
);

/**
 * The dashboard's live map: Google Maps, kept while its marks change, so a refresh never moves what
 * the dispatcher is looking at. It frames everything once, when it opens. Without Google Maps (no
 * key, offline, refused) the marks are drawn on a plain plan instead.
 */
function GoogleMap(props: Props) {
  const { items, dots, centre, dark, selected } = props;
  const canvas = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<google.maps.Map | null>(null);
  const [lib, setLib] = useState<Awaited<ReturnType<typeof loadGoogleMaps>> | null>(null);
  const [failed, setFailed] = useState(!googleMapsConfigured);
  const [view, setView] = useState<View>({ zoom: 14, bounds: null });
  const markers = useRef(new Map<string, Marker>());
  const now = useRef(props);
  now.current = props;
  const camera = useRef<{ center: LatLng; zoom: number } | null>(null);
  const start: LatLng | null = items[0] ?? centre;
  const ready = !!start;

  useEffect(() => {
    if (!googleMapsConfigured) return;
    let off = false;
    const stop = onMapsAuthFailure(() => { if (!off) setFailed(true); });
    loadGoogleMaps().then((l) => { if (!off) setLib(l); }).catch(() => { if (!off) setFailed(true); });
    return () => { off = true; stop(); };
  }, []);

  // One map; a new one only when the theme changes (its colours are fixed when it is made).
  useEffect(() => {
    const el = canvas.current;
    if (!lib || failed || !ready || !el) return;
    const { items: first, centre: c } = now.current;
    const at = first[0] ?? c!;
    // Its own element each time: Google keeps hold of the one it was given.
    const host = document.createElement('div');
    host.className = 'absolute inset-0';
    el.append(host);
    const m = new lib.Map(host, {
      center: camera.current?.center ?? { lat: at.lat, lng: at.lng }, zoom: camera.current?.zoom ?? (first.length ? 16 : 14), mapId: MAP_ID,
      colorScheme: dark ? 'DARK' : 'LIGHT', gestureHandling: 'greedy', zoomControl: true, cameraControl: false, mapTypeControl: false,
      streetViewControl: false, fullscreenControl: false, clickableIcons: false,
    });
    if (!camera.current && first.length > 1) {
      const b = new google.maps.LatLngBounds();
      for (const i of first) b.extend({ lat: i.lat, lng: i.lng });
      m.fitBounds(b, 60);
    }
    const idle = m.addListener('idle', () => {
      const zoom = m.getZoom() ?? 14, center = m.getCenter()?.toJSON();
      if (center) camera.current = { center, zoom };
      setView({ zoom, bounds: m.getBounds() ?? null });
    });
    setMap(m);
    const held = markers.current;
    return () => {
      quietly(() => idle.remove());
      for (const { marker } of held.values()) quietly(() => { marker.map = null; });
      held.clear();
      host.remove();
      setMap(null);
    };
  }, [lib, failed, ready, dark]);

  const clusters = useMemo(() => {
    const seen = view.bounds ? dots.filter((d) => view.bounds!.contains({ lat: d.lat, lng: d.lng })) : dots;
    return clusterDots(seen, worldPx(view.zoom));
  }, [dots, view]);

  useEffect(() => {
    if (!map || !lib) return;
    const keep = new Set<string>();
    const put = (id: string, sig: string, at: LatLng, o: { className: string; text: string; title: string; zIndex: number; click: () => void }) => {
      keep.add(id);
      const old = markers.current.get(id);
      if (old?.sig === sig) return;
      if (old) quietly(() => { old.marker.map = null; });
      const el = document.createElement('span');
      el.className = o.className;
      el.textContent = o.text;
      el.dataset.mark = id;
      const marker = new lib.AdvancedMarkerElement({ map, position: at, title: o.title, content: el, zIndex: o.zIndex, gmpClickable: true });
      marker.addEventListener('gmp-click', o.click);
      markers.current.set(id, { marker, sig });
    };
    for (const i of items) {
      const sel = i.id === selected;
      put(i.id, JSON.stringify([i, sel]), { lat: i.lat, lng: i.lng }, { className: markClass(i, sel), text: i.label, title: i.title, zIndex: Z[i.kind] + (sel ? 5 : 0), click: () => now.current.onSelect(i.id) });
    }
    for (const c of clusters) {
      put(`s:${c.id}`, JSON.stringify([view.zoom, c]), { lat: c.lat, lng: c.lng }, {
        className: `dash-mark ${c.count === 1 ? 'dot' : 'cluster'}`, text: c.count === 1 ? '' : String(c.count), title: dotTitle(c), zIndex: 10,
        // Zoom in on a group; one still together at the closest zoom opens its newest sighting.
        click: () => { if (c.count === 1 || view.zoom >= 20) now.current.onDot(c.newest); else { map.setCenter({ lat: c.lat, lng: c.lng }); map.setZoom(Math.min(20, view.zoom + 2)); } },
      });
    }
    for (const [id, { marker }] of markers.current) if (!keep.has(id)) { quietly(() => { marker.map = null; }); markers.current.delete(id); }
  }, [map, lib, items, clusters, selected, view.zoom]);

  // Choosing an item brings it into view; later refreshes leave the map where it is.
  useEffect(() => {
    const i = selected ? now.current.items.find((x) => x.id === selected) : undefined;
    if (map && i) map.panTo({ lat: i.lat, lng: i.lng });
  }, [map, selected]);

  const state = failed ? 'plan' : map ? 'google' : 'loading';
  return (
    <div className="absolute inset-0 isolate bg-civic-neutral-100" role="region" aria-label="Live map" data-testid="dash-map" data-map={state}>
      <div ref={canvas} className={`absolute inset-0 ${failed ? 'hidden' : ''}`} />
      {failed ? <Plan {...props} /> : null}
      {!failed && !map ? <span className="absolute inset-0 flex items-center justify-center text-[13px] text-civic-neutral-600">{lib && !ready ? 'No positions yet' : 'Loading map…'}</span> : null}
    </div>
  );
}

/** The marks on a blank plan, north up, scaled to fit. */
function Plan({ items, dots, selected, onSelect, onDot }: Props) {
  const all: LatLng[] = [...items, ...dots];
  if (!all.length) return <span className="absolute inset-0 flex items-center justify-center text-[13px] text-civic-neutral-600">No positions yet</span>;
  const px = worldPx(20);
  const pts = all.map(px);
  const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x)), y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
  const span = Math.max(x1 - x0, y1 - y0, 1);
  const at = (p: LatLng) => { const q = px(p); return { left: `${50 + ((q.x - (x0 + x1) / 2) / span) * 76}%`, top: `${50 + ((q.y - (y0 + y1) / 2) / span) * 70}%` }; };
  return (
    <div className="absolute inset-0" data-testid="map-plan">
      {clusterDots(dots, px, span / 18).map((c) => (
        <button key={`s:${c.id}`} type="button" title={dotTitle(c)} aria-label={dotTitle(c)} data-mark={`s:${c.id}`} style={at(c)} onClick={() => onDot(c.newest)} className="absolute z-10 -translate-x-1/2 -translate-y-1/2">
          <span className={`dash-mark ${c.count === 1 ? 'dot' : 'cluster'}`}>{c.count === 1 ? '' : c.count}</span>
        </button>
      ))}
      {items.map((i) => (
        <button key={i.id} type="button" title={i.title} aria-label={i.title} data-mark={i.id} style={at(i)} onClick={() => onSelect(i.id)} className={`absolute -translate-x-1/2 -translate-y-1/2 ${i.kind === 'code1' ? 'z-30' : 'z-20'}`}>
          <span className={markClass(i, i.id === selected)}>{i.label}</span>
        </button>
      ))}
      <span className="absolute right-2 top-2 text-[11px] text-civic-neutral-600">Map unavailable: positions only, north up</span>
    </div>
  );
}
