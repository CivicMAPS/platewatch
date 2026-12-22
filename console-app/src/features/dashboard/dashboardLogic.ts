import { partsIn } from '../../lib/councilTime';
import type { Fix } from '../../lib/fix';
import { OPEN, type Alert, type HotEntry } from '../live/alertModel';
import { patrolLabel, type PatrolArea } from '../roster/rosterLogic';

/** WS4 dashboard (ws4/designs, approved 22/12/2026). Plain TS so Vitest can test it. */
export type DashOfficer = { officerNumber: string; code: 'code2' | 'code26'; patrolArea: PatrolArea | null; position: (Fix & { at: number }) | null };
export type Counts = { onDuty: number; sightings: number; infringements: number; warnings: number; toPost: number; openReviews: number };
export type Dashboard = { day: string; officers: DashOfficer[]; counts: Counts; centre: { lat: number; lng: number } | null };
export type Hit = { id: string; at: number; plate: string; officerNumber: string; response?: string | null; entry?: HotEntry | null; location?: Fix | null };
export type Dot = { id: string; plate: string; at: number; lat: number; lng: number };

export type MapItem = { id: string; kind: 'officer' | 'code26' | 'code1' | 'soft' | 'hit'; lat: number; lng: number; label: string; title: string; old: boolean };

/** A position older than this is drawn faded: the officer has probably moved on. */
export const OLD_POSITION_MS = 15 * 60_000;

/** Open alerts as the banners order them: Code 1 first, newest first. */
export const openAlerts = (alerts: Alert[]): Alert[] =>
  alerts.filter((a) => OPEN.has(a.status)).sort((x, y) => (x.kind === y.kind ? y.raisedAt - x.raisedAt : x.kind === 'code1' ? -1 : 1));

export const officerId = (n: string) => `o:${n}`;
export const hitId = (id: string) => `h:${id}`;

export function agoText(at: number, now: number): string {
  const s = Math.max(0, Math.floor((now - at) / 1000));
  return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`;
}

/** The later of an alert's own fix and the officer's last position. */
function alertPosition(a: Alert, o: DashOfficer | undefined): Fix | null {
  const own = a.location ?? null, last = o?.position ?? null;
  return own && last ? (last.at > (own.at ?? a.raisedAt) ? last : own) : own ?? last;
}

/**
 * What the map marks. Officers by number only; one with an open alert is marked once, as the alert
 * (`open` in openAlerts order, so a Code 1 wins over a soft Code 1).
 */
export function mapItems(officers: DashOfficer[], open: Alert[], hits: Hit[], now: number): MapItem[] {
  const items: MapItem[] = [];
  const done = new Set<string>();
  for (const h of hits) if (h.location) items.push({ id: hitId(h.id), kind: 'hit', lat: h.location.lat, lng: h.location.lng, label: '', title: `Hot-list hit ${h.plate}`, old: false });
  const alerts: MapItem[] = [];
  for (const a of open) {
    const p = alertPosition(a, officers.find((o) => o.officerNumber === a.officerNumber));
    if (!p || done.has(a.officerNumber)) continue;
    done.add(a.officerNumber);
    const code1 = a.kind === 'code1';
    alerts.push({ id: officerId(a.officerNumber), kind: code1 ? 'code1' : 'soft', lat: p.lat, lng: p.lng, label: `${code1 ? 'CODE 1' : 'Soft'} · ${a.officerNumber}`, title: `${code1 ? 'Code 1' : 'Soft Code 1'}, officer ${a.officerNumber}`, old: false });
  }
  for (const o of officers) {
    if (!o.position || done.has(o.officerNumber)) continue;
    items.push({
      id: officerId(o.officerNumber), kind: o.code === 'code26' ? 'code26' : 'officer', lat: o.position.lat, lng: o.position.lng, label: o.officerNumber,
      title: `Officer ${o.officerNumber}${o.code === 'code26' ? ', Code 26' : ''}`, old: now - o.position.at > OLD_POSITION_MS,
    });
  }
  return [...items, ...alerts];
}

/** Hits of the council's day. */
export function hitsToday(hits: Hit[], now: number, tz?: string): Hit[] {
  const day = (v: number) => { const p = partsIn(v, tz); return `${p.y}-${p.mo}-${p.d}`; };
  const today = day(now);
  return hits.filter((h) => day(h.at) === today);
}

/** Officers on duty by patrol area, areas in number order, unassigned last. */
export function byZone(officers: DashOfficer[]): { label: string; officers: DashOfficer[] }[] {
  const groups = new Map<string, DashOfficer[]>();
  for (const o of officers) { const k = patrolLabel(o.patrolArea); groups.set(k, [...(groups.get(k) ?? []), o]); }
  const none = patrolLabel(null);
  return [...groups].map(([label, list]) => ({ label, officers: list }))
    .sort((a, b) => Number(a.label === none) - Number(b.label === none) || a.label.localeCompare(b.label, 'en-AU', { numeric: true }));
}

/** The five tiles; amber only when work is waiting. */
export const tilesOf = (c: Counts) => [
  { key: 'duty', label: 'On duty', n: c.onDuty, amber: false, to: '/duty' },
  { key: 'sightings', label: 'Sightings today', n: c.sightings, amber: false, to: '/sightings?today=1' },
  { key: 'infringements', label: 'Infringements today', n: c.infringements + c.warnings, amber: false, to: '/infringements?today=1' },
  { key: 'posting', label: 'To post', n: c.toPost, amber: c.toPost > 0, to: '/posting' },
  { key: 'reviews', label: 'Open reviews', n: c.openReviews, amber: c.openReviews > 0, to: '/reviews' },
];

type Px = (p: { lat: number; lng: number }) => { x: number; y: number };
/** Web Mercator pixels at a zoom, as Google Maps draws. */
export function worldPx(zoom: number): Px {
  const k = 256 * 2 ** zoom;
  return ({ lat, lng }) => {
    const s = Math.sin((lat * Math.PI) / 180);
    return { x: ((lng + 180) / 360) * k, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * k };
  };
}

export type Cluster = { id: string; lat: number; lng: number; count: number; newest: Dot };
/** Dots in the same square of the map become one numbered cluster at their middle. */
export function clusterDots(dots: Dot[], px: Px, cell = 44): Cluster[] {
  const cells = new Map<string, Cluster>();
  for (const d of dots) {
    const { x, y } = px(d);
    const key = `${Math.floor(x / cell)}:${Math.floor(y / cell)}`;
    const c = cells.get(key);
    if (!c) cells.set(key, { id: key, lat: d.lat, lng: d.lng, count: 1, newest: d });
    else {
      c.lat += (d.lat - c.lat) / (c.count + 1);
      c.lng += (d.lng - c.lng) / (c.count + 1);
      c.count += 1;
      if (d.at > c.newest.at) c.newest = d;
    }
  }
  return [...cells.values()];
}

export type Prefs = { panel: boolean; sightings: boolean };
type Store = Pick<Storage, 'getItem' | 'setItem'>;
const KEY = 'pw-dashboard';
/** The panel and the sightings switch, kept on this computer. */
export function readPrefs(store: Store = localStorage): Prefs {
  try {
    const v = JSON.parse(store.getItem(KEY) ?? '{}') as Partial<Prefs> | null;
    return { panel: v?.panel !== false, sightings: v?.sightings === true };
  } catch { return { panel: true, sightings: false }; }
}
export function writePrefs(p: Prefs, store: Store = localStorage): void {
  try { store.setItem(KEY, JSON.stringify(p)); } catch { /* private browsing */ }
}
