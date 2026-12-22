import { useEffect, useRef, useState } from 'react';
import { googleMapsConfigured, historyMapId, loadGoogleMaps, onMapsAuthFailure } from '../../../src/lib/googleMaps';

/**
 * A Google map with numbered pins and a gold line (WS1 shared part, built for the WS3 sighting
 * drawer). Without Google Maps (no key, offline, or refused), it draws the pins and line on a plain
 * plan instead, so the positions are still there.
 */
export type MapPin = { id: string; n: number; lat: number; lng: number; hi: boolean; title: string };
type LatLng = { lat: number; lng: number };

/** The console's map style (ws3/designs); a build's own VITE_GOOGLE_MAPS_MAP_ID wins. */
export const MAP_ID = historyMapId === 'DEMO_MAP_ID' ? 'aadaf0ce47fb616839a32e81' : historyMapId;
const GOLD = '#D4A843';

const pinClass = (hi: boolean) => (hi
  ? 'flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-civic-accent font-mono text-[13px] font-bold text-civic-primary-dark shadow-md'
  : 'flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-civic-primary font-mono text-[11px] font-bold text-white shadow');

export function MapTile({ pins, path, label, testId, interactive = false }: { pins: MapPin[]; path?: LatLng[]; label: string; testId?: string; interactive?: boolean }) {
  const canvas = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'google' | 'plan'>(googleMapsConfigured && pins.length ? 'loading' : 'plan');
  const key = JSON.stringify([pins, path]);

  useEffect(() => {
    if (!googleMapsConfigured || !pins.length || !canvas.current) { setState('plan'); return; }
    let off = false;
    const shapes: google.maps.Polyline[] = [];
    const markers: google.maps.marker.AdvancedMarkerElement[] = [];
    setState('loading');
    const stop = onMapsAuthFailure(() => { if (!off) setState('plan'); });
    loadGoogleMaps().then(({ Map, AdvancedMarkerElement, Polyline }) => {
      if (off || !canvas.current) return;
      const first = pins[0]!;
      const map = new Map(canvas.current, {
        center: { lat: first.lat, lng: first.lng }, zoom: 18, mapId: MAP_ID, gestureHandling: interactive ? 'greedy' : 'cooperative',
        zoomControl: true, cameraControl: false, mapTypeControl: false, streetViewControl: false, fullscreenControl: false, clickableIcons: false,
      });
      const bounds = new google.maps.LatLngBounds();
      if (path && path.length > 1) {
        shapes.push(new Polyline({ map, path, strokeColor: GOLD, strokeOpacity: 0.9, strokeWeight: 6, clickable: false }));
        for (const p of path) bounds.extend(p);
      }
      // Oldest first, so the most recent pin is drawn on top.
      for (const p of [...pins].reverse()) {
        const dot = document.createElement('span');
        dot.className = pinClass(p.hi);
        dot.textContent = String(p.n);
        dot.dataset.pin = String(p.n);
        markers.push(new AdvancedMarkerElement({ map, position: { lat: p.lat, lng: p.lng }, title: p.title, content: dot, zIndex: p.hi ? 2 : 1 }));
        bounds.extend({ lat: p.lat, lng: p.lng });
      }
      if (pins.length > 1 || (path && path.length > 1)) map.fitBounds(bounds, 40);
      setState('google');
    }).catch(() => { if (!off) setState('plan'); });
    return () => {
      off = true;
      stop();
      for (const s of shapes) s.setMap(null);
      for (const m of markers) m.map = null;
      canvas.current?.replaceChildren();
    };
    // `key` stands for pins and path.
  }, [key, interactive]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-civic-neutral-100" role="region" aria-label={label} data-testid={testId} data-map={state}>
      <div ref={canvas} className={`absolute inset-0 ${state === 'plan' ? 'hidden' : ''}`} />
      {state === 'plan' ? <Plan pins={pins} path={path} /> : null}
      {state === 'loading' ? <span className="absolute inset-0 flex items-center justify-center text-[13px] text-civic-neutral-600">Loading map…</span> : null}
    </div>
  );
}

/** The pins and line on a blank plan, north up, scaled to fit: the map when Google Maps is not there. */
function Plan({ pins, path }: { pins: MapPin[]; path?: LatLng[] }) {
  const all: LatLng[] = [...pins, ...(path ?? [])];
  if (!all.length) return <span className="absolute inset-0 flex items-center justify-center text-[13px] text-civic-neutral-600">No location recorded</span>;
  const lats = all.map((p) => p.lat), lngs = all.map((p) => p.lng);
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const k = Math.cos((midLat * Math.PI) / 180);
  const xs = lngs.map((x) => x * k);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...lats) - Math.min(...lats), 1e-5);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = midLat;
  const at = (p: LatLng) => ({ x: 50 + ((p.lng * k - cx) / span) * 70, y: 50 - ((p.lat - cy) / span) * 70 });
  return (
    <div className="absolute inset-0" data-testid="map-plan">
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        {path && path.length > 1 ? <polyline points={path.map((p) => { const q = at(p); return `${q.x},${q.y}`; }).join(' ')} fill="none" stroke={GOLD} strokeWidth="2.5" strokeLinecap="round" /> : null}
        {[...pins].reverse().map((p) => {
          const q = at(p);
          return (
            <g key={p.id} data-pin={p.n}>
              <circle cx={q.x} cy={q.y} r={p.hi ? 4.2 : 3.2} fill={p.hi ? GOLD : '#1B2A4A'} stroke="#fff" strokeWidth="0.8" />
              <text x={q.x} y={q.y + (p.hi ? 1.5 : 1.2)} textAnchor="middle" fontSize={p.hi ? 4 : 3.2} fontWeight="700" fill={p.hi ? '#1B2A4A' : '#fff'}>{p.n}</text>
            </g>
          );
        })}
      </svg>
      <span className="absolute bottom-1.5 left-2 text-[11px] text-civic-neutral-600">Map unavailable: positions only, north up</span>
    </div>
  );
}
