/**
 * The handset map (WS4 S2, D2, D4, WF-S4), as pure functions: what each layer looks like and why.
 * The view (src/ui/views/map.ts) draws them with Google Maps, or on the offline street map.
 *
 * - Zones (D42, D43): the preview's officer maps, not the console's values or the design tokens.
 *   The officer's own assigned zone is outline only; the selected zone 0.18; the zone the officer
 *   is in 0.10; others 0.06. Outlines are solid; shared or split boundaries are listed in the
 *   zone panel, never dashed. Zones stay dark until the council's zone file is loaded (14/12/2026).
 * - Own marker (D44, 4f.2): a dot with a heading wedge and an accuracy circle capped at 60 m,
 *   plus the preview's compass dial while a heading is known.
 * - Segment lines: coloured by the restriction's live status.
 * - Timing pins (4f.4, D45): teal while running, amber once inside the officer's alarm lead time,
 *   a red outline with a white centre once the allowance has passed. Solid red is Code 1 only.
 */
import { FRESH_MS } from './geo';
import { resolveZone, validateGeometryImport, type Position, type ZoneFeature } from './geometryImport';
import { permitZoneInForce, restrictionInForce } from './restriction';
import type { LatLng } from './segmentPosition';
import { timingDisplay } from './timingLife';
import type { Observation, TimedList } from './types';

/* ───────────────────────────── Zones ───────────────────────────── */

export type ZoneState = 'assigned' | 'selected' | 'current' | 'other';

export interface ZoneStyle { fillOpacity: number; strokeWeight: number; strokeOpacity: number; zIndex: number }

/** D43: the preview's officer maps (PatrolMapView, mobile PatrolMap). */
export const ZONE_STYLES: Readonly<Record<ZoneState, ZoneStyle>> = {
  assigned: { fillOpacity: 0, strokeWeight: 5, strokeOpacity: 1, zIndex: 3 },
  selected: { fillOpacity: 0.18, strokeWeight: 4, strokeOpacity: 0.95, zIndex: 4 },
  current: { fillOpacity: 0.1, strokeWeight: 3, strokeOpacity: 0.95, zIndex: 2 },
  other: { fillOpacity: 0.06, strokeWeight: 2, strokeOpacity: 0.9, zIndex: 1 },
};

/** The officer's own zone always reads as theirs; then the tapped one; then the one they stand in. */
export function zoneState(zoneId: string, ids: { assigned?: string | null; selected?: string | null; current?: string | null }): ZoneState {
  if (zoneId === ids.assigned) return 'assigned';
  if (zoneId === ids.selected) return 'selected';
  if (zoneId === ids.current) return 'current';
  return 'other';
}

/** The zone the officer is assigned to, from the device profile's patrol area (zone or RPA code). */
export function assignedZoneId(zones: readonly ZoneFeature[], area: { type: 'patrol_zone' | 'rpa'; value: string } | null | undefined): string | null {
  if (!area?.value) return null;
  const scheme = area.type === 'rpa' ? 'rpa' : 'patrol';
  const key = scheme === 'rpa' ? rpaCode : norm; // the server stores an RPA as "25"; a zone file may say "RPA-25"
  const want = key(area.value);
  return zones.find((z) => z.properties.scheme === scheme && key(z.properties.code) === want)?.id ?? null;
}

const norm = (s: string) => s.trim().toUpperCase().replace(/\s+/g, '');
/** An RPA code without its prefix: "RPA-25", "rpa 25" and "25" are one area. */
const rpaCode = (s: string) => norm(s).replace(/^RPA[-_]?/, '');

/** A list's zone membership, as kept on the device. */
export type ZoneMembership = { patrolZone?: string; patrolZoneName?: string; rpa?: string };

/** Whether a list belongs to a zone: by its RPA for an RPA polygon, by its patrol zone otherwise. */
export function inZone(l: ZoneMembership, z: ZoneFeature): boolean {
  if (z.properties.scheme === 'rpa') return !!l.rpa?.trim() && rpaCode(l.rpa) === rpaCode(z.properties.code);
  const code = norm(z.properties.code);
  const name = z.properties.displayName ? norm(z.properties.displayName) : null;
  if (l.patrolZone?.trim()) return norm(l.patrolZone) === code;
  return !!l.patrolZoneName?.trim() && (norm(l.patrolZoneName) === code || norm(l.patrolZoneName) === name);
}

/**
 * The zone of one scheme the officer stands in, or null on a boundary, in an overlap or outside
 * every zone. Resolved within the scheme: an RPA inside a patrol zone is allowed by the contract
 * and is not an overlap.
 */
export function currentZoneId(zones: readonly ZoneFeature[], here: LatLng | null, scheme: ZoneFeature['properties']['scheme'] = 'patrol'): string | null {
  if (!here || !zones.length) return null;
  const r = resolveZone(zones.filter((z) => z.properties.scheme === scheme), here);
  return r.outcome === 'resolved' ? r.zone!.id : null;
}

export type ZoneStatus = { kind: 'assigned'; label: string } | { kind: 'in'; label: string } | { kind: 'out'; label: string } | { kind: 'none' };

/** The bottom bar's zone pill: nothing at all while no zones are loaded (D-glanceable). */
export function zoneStatus(zones: readonly ZoneFeature[], assigned: string | null, current: string | null): ZoneStatus {
  if (!zones.length) return { kind: 'none' };
  const name = (id: string | null) => {
    const z = zones.find((x) => x.id === id);
    return z ? zoneName(z) : '';
  };
  if (assigned && assigned === current) return { kind: 'assigned', label: 'Assigned zone' };
  if (current) return { kind: 'in', label: `In ${name(current)}` };
  if (assigned) return { kind: 'out', label: `Out of ${name(assigned)}` };
  return { kind: 'none' };
}

export const zoneName = (z: ZoneFeature): string => z.properties.displayName?.trim() || z.properties.code;

/** Polygon paths for Google Maps (outer rings and holes, per polygon). */
export function zonePaths(z: ZoneFeature): LatLng[][] {
  const polys = z.geometry.type === 'Polygon' ? [z.geometry.coordinates] : z.geometry.coordinates;
  return polys.flatMap((rings) => rings.map((ring) => ring.map(([lng, lat]: Position) => ({ lat, lng }))));
}

/**
 * The council's zone file (the S0 geometry contract, D17), or no zones. A file that fails the
 * contract shows no zones rather than wrong ones; its features that passed are used only when
 * none failed.
 */
export function zonesFromFile(input: unknown, council?: string): ZoneFeature[] {
  if (input === null || input === undefined) return [];
  const v = validateGeometryImport(input, 'zones', council ? { council } : {});
  if (v.issues.length || v.meta?.dataset !== 'zones') return [];
  return v.features.filter((f): f is ZoneFeature => f.dataset === 'zones');
}

/* ───────────────────────────── Own marker ───────────────────────────── */

export const MAX_ACCURACY_CIRCLE_M = 60;

/** 4f.2: the accuracy circle's radius, capped at 60 m so a poor fix never floods the map. */
export function accuracyRadius(accuracy: number | null | undefined): number {
  if (accuracy === null || accuracy === undefined || !Number.isFinite(accuracy) || accuracy <= 0) return 0;
  return Math.min(accuracy, MAX_ACCURACY_CIRCLE_M);
}

const DIRECTIONS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

/** D44: the compass dial's letters for a heading in degrees (0 = north, clockwise). */
export function headingLabel(heading: number): (typeof DIRECTIONS)[number] {
  const h = ((heading % 360) + 360) % 360;
  return DIRECTIONS[Math.round(h / 45) % 8]!;
}

/** A usable heading in 0–359, or null (no heading, or standing still: browsers report NaN or null). */
export function usableHeading(heading: number | null | undefined): number | null {
  if (heading === null || heading === undefined || !Number.isFinite(heading)) return null;
  return ((heading % 360) + 360) % 360;
}

/* ───────────────────────────── Segment lines ───────────────────────────── */

export type SegmentStatus = 'in_force' | 'permit_zone' | 'not_in_force';

/** A kerb's live status: a time limit in force, a permit zone in force, or neither right now. */
export function segmentStatus(list: Pick<TimedList, 'restrictions' | 'untimedControls'>, at: number): SegmentStatus {
  if (restrictionInForce(list, at)) return 'in_force';
  if (permitZoneInForce(list, at)) return 'permit_zone';
  return 'not_in_force';
}

/** Colours are the design system's status tokens (CSS variables, resolved by the view). */
export const SEGMENT_STYLES: Readonly<Record<SegmentStatus, { token: string; weight: number; opacity: number; label: string }>> = {
  in_force: { token: '--status-pending', weight: 6, opacity: 0.9, label: 'Restriction in force' },
  permit_zone: { token: '--civic-secondary', weight: 5, opacity: 0.85, label: 'Permit zone in force' },
  not_in_force: { token: '--status-inactive', weight: 4, opacity: 0.7, label: 'Not in force now' },
};

/**
 * A kerb's points in order along the street. Bay points come in any order; drawing them as given
 * zigzags, so they are sorted along the line between the two points furthest apart.
 */
export function orderAlong(points: readonly LatLng[]): LatLng[] {
  if (points.length < 3) return [...points];
  const k = Math.cos((points[0]!.lat * Math.PI) / 180);
  const d2 = (a: LatLng, b: LatLng) => ((a.lat - b.lat) ** 2) + (((a.lng - b.lng) * k) ** 2);
  let a = points[0]!, b = points[1]!, best = -1;
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
    const d = d2(points[i]!, points[j]!);
    if (d > best) { best = d; a = points[i]!; b = points[j]!; }
  }
  const dx = (b.lng - a.lng) * k, dy = b.lat - a.lat;
  const t = (p: LatLng) => (p.lng - a.lng) * k * dx + (p.lat - a.lat) * dy;
  return [...points].sort((p, q) => t(p) - t(q));
}

/** How far each side's line is drawn from the street's centre line, so both sides show. */
export const SIDE_OFFSET_M = 3;

/**
 * Owner 18/12/2026: a kerb placed on the street's centre line (its two junctions) is drawn a few metres
 * towards its own side, so the two sides of a block are two lines, not one. Other sides are drawn as given.
 */
export function besideKerb(points: readonly LatLng[], side: string | undefined, metres = SIDE_OFFSET_M): LatLng[] {
  const dir = { north: [0, 1], south: [0, -1], east: [1, 0], west: [-1, 0] }[side ?? ''] as [number, number] | undefined;
  if (!dir || !points.length) return [...points];
  const k = 111_320 * Math.cos((points[0]!.lat * Math.PI) / 180);
  return points.map((p) => ({ lat: p.lat + (dir[1] * metres) / 111_320, lng: p.lng + (dir[0] * metres) / k }));
}

/* ───────────────────────────── Timing pins ───────────────────────────── */

export type PinState = 'running' | 'urgent' | 'lapsed';

/**
 * 4f.4 with D45. Urgent = within the officer's alarm lead time of the allowance end (Settings →
 * Alarms, 15 min by default), the same moment the segment alarm's heads-up rings. A closed timing,
 * or one whose restriction period has ended, has no pin.
 */
export function pinState(o: Pick<Observation, 'status' | 'allowanceEndsAt' | 'windowEndsAt' | 'paymentOnly'>, now: number, leadMinutes: number): PinState | null {
  const d = timingDisplay(o, now);
  if (d === 'closed' || now >= o.windowEndsAt) return null;
  if (d === 'expired') return 'lapsed';
  if (!o.paymentOnly && o.allowanceEndsAt - now <= leadMinutes * 60_000) return 'urgent';
  return 'running';
}

/** Tailwind classes for each pin: never solid red (Code 1 only, D45). */
export const PIN_CLASSES: Readonly<Record<PinState, string>> = {
  running: 'bg-secondary border-white',
  urgent: 'bg-alert border-white',
  lapsed: 'bg-white border-emergency',
};

export const PIN_LABELS: Readonly<Record<PinState, string>> = {
  running: 'Timing running',
  urgent: 'Timing nearly up',
  lapsed: 'Allowance passed',
};

/* ───────────────────────────── Offline frame ───────────────────────────── */

/** Two corners about `metres` around a point, so the offline street map opens at street level. */
export function frameAround(p: LatLng, metres = 200): [LatLng, LatLng] {
  const dLat = metres / 111_320;
  const dLng = metres / (111_320 * Math.cos((p.lat * Math.PI) / 180));
  return [{ lat: p.lat - dLat, lng: p.lng - dLng }, { lat: p.lat + dLat, lng: p.lng + dLng }];
}

/** Whether a point is within `metres` of another (to keep offline lines and pins near the officer). */
export function within(p: LatLng, centre: LatLng, metres: number): boolean {
  const k = Math.cos((centre.lat * Math.PI) / 180);
  return Math.hypot((p.lat - centre.lat) * 111_320, (p.lng - centre.lng) * 111_320 * k) <= metres;
}

/** Whether any part of a line passes within `metres` of a point, not only its stored vertices. */
export function lineWithin(points: readonly LatLng[], centre: LatLng, metres: number): boolean {
  const k = Math.cos((centre.lat * Math.PI) / 180);
  const xy = points.map((q) => [(q.lng - centre.lng) * 111_320 * k, (q.lat - centre.lat) * 111_320] as const);
  if (xy.length === 1) return Math.hypot(xy[0]![0], xy[0]![1]) <= metres;
  for (let i = 1; i < xy.length; i++) {
    const [ax, ay] = xy[i - 1]!;
    const [bx, by] = xy[i]!;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    if (Math.hypot(ax + t * dx, ay + t * dy) <= metres) return true;
  }
  return false;
}

/** A cached point can frame the map, but must not imply current zone membership. */
export function patrolPosition(state: import('./geo').GeoState, now: number) {
  switch (state.status) {
    case 'fix': {
      const age = now - state.fix.timestamp;
      if (age >= 0 && age <= FRESH_MS) {
        return { live: true, label: `GPS ±${Math.ceil(state.fix.accuracy)} m` };
      }
      return { live: false, label: 'Last known position · waiting for GPS' };
    }
    case 'denied': return { live: false, label: 'Allow location access, then retry' };
    case 'unsupported': return { live: false, label: 'Location unavailable on this device' };
    case 'error': return { live: false, label: 'GPS unavailable' };
    default: return { live: false, label: 'Finding your position…' };
  }
}

/** Resolve a manual map centre before filtering the offline frame or creating a Google map. */
export function patrolFocus(follow: boolean, work?: LatLng, incident?: LatLng): LatLng | undefined {
  return follow ? undefined : work ?? incident;
}
