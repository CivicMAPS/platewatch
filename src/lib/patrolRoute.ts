/**
 * Timing returns: which kerbs to go back to, in what order, and how long it takes, walking or in a
 * vehicle (owner, 15/12/2026). One stop per street side (workplan 17/12/2026: the side's return,
 * the allowance end of its last first scan, as the return alarm), or per list when no side is
 * given (each list's earliest allowance). With the council's
 * street network loaded (src/lib/routeGraph.ts) travel follows the streets, one-way streets for
 * vehicles and the slope for walking; without it, straight lines stand in and the plan says so.
 * The order comes from src/lib/routeOptimise.ts.
 */
import { pathTo, type RouteGraph } from './routeGraph';
import { STOP_SECONDS, straightLineSeconds, walkSeconds, type TravelMode } from './routeCost';
import { optimiseOrder, type PlanStop } from './routeOptimise';
import { distanceToPoints, type LatLng } from './segmentPosition';

export interface TimingStop {
  id: string;
  at: LatLng;
  observation: { listId: string; paymentOnly?: boolean; allowanceEndsAt: number; windowEndsAt: number; status: string; startedAt?: number; id?: string };
}

export interface ReturnPlan<T extends TimingStop> {
  mode: TravelMode;
  ordered: T[];
  /** Metres of each leg (from the officer, then from the previous stop). */
  legs: number[];
  /** Travel seconds of each leg. */
  seconds: number[];
  /** When each stop can be checked: arrival, or when its allowance runs out if that is later. */
  check: number[];
  /** Stops that would be reached after their restriction period ends. */
  missed: Set<string>;
  metres: number;
  /** Seconds from now until the last check is done. */
  totalSeconds: number;
  /** The way to go: along streets when `streets`, otherwise straight between stops. */
  path: LatLng[];
  /** Travel follows the street network (false: straight-line estimates). */
  streets: boolean;
  /** Walking times allow for the slope of each street. */
  hills: boolean;
}

/**
 * One return per street side when `sideOf` names each list's side: the side's last first scan (the
 * return alarm's anchor, sideAlarm.ts). Without it, one per list at its earliest allowance.
 * Payments, closed timings and those past the window are left out.
 */
export function returnStops<T extends TimingStop>(pins: readonly T[], now: number, sideOf?: (listId: string) => string): T[] {
  const first = new Map<string, T>();
  for (const pin of pins) {
    const o = pin.observation;
    if (o.paymentOnly || o.status !== 'active' || o.windowEndsAt <= now || o.allowanceEndsAt >= o.windowEndsAt) continue;
    const key = sideOf ? sideOf(o.listId) : o.listId;
    const held = first.get(key)?.observation;
    const better = !held || (sideOf
      ? (o.startedAt ?? 0) > (held.startedAt ?? 0) || ((o.startedAt ?? 0) === (held.startedAt ?? 0) && (o.id ?? pin.id) > (held.id ?? ''))
      : held.allowanceEndsAt > o.allowanceEndsAt);
    if (better) first.set(key, pin);
  }
  return [...first.values()].sort((a, b) => a.observation.allowanceEndsAt - b.observation.allowanceEndsAt || a.id.localeCompare(b.id));
}

type Search = ReturnType<RouteGraph['shortest']>;

/**
 * A planner over one street network. Searches from each stop are kept between plans, so a new GPS
 * fix only repeats the search from the officer's position, and only when it moves to another node.
 */
export function routePlanner(graph: RouteGraph | null) {
  const searches = new Map<string, Search>();
  const search = (node: number, mode: TravelMode) => {
    const key = `${mode}:${node}`;
    let s = searches.get(key);
    if (!s) {
      if (searches.size > 80) searches.clear();
      s = graph!.shortest(node, mode);
      searches.set(key, s);
    }
    return s;
  };

  return {
    graph,
    plan<T extends TimingStop>(origin: LatLng, pins: readonly T[], now: number, mode: TravelMode, sideOf?: (listId: string) => string): ReturnPlan<T> {
      const stops = returnStops(pins, now, sideOf);
      const points = [origin, ...stops.map(s => s.at)];
      // Snap each point to the street network (the walk to and from the kerb is on the flat).
      const snaps = points.map(p => graph?.nearest(p, mode) ?? null);
      const useStreets = !!graph && snaps.every(Boolean);
      const connect = (i: number) => walkSeconds(snaps[i]!.metres, 0);
      const between = (i: number, j: number): { seconds: number; metres: number } => {
        if (useStreets) {
          const s = search(snaps[i]!.node, mode);
          const sec = s.seconds[snaps[j]!.node]!;
          if (Number.isFinite(sec)) return { seconds: connect(i) + sec + connect(j), metres: snaps[i]!.metres + s.metres[snaps[j]!.node]! + snaps[j]!.metres };
        }
        const m = distanceToPoints(points[i]!, [points[j]!]);
        return { seconds: straightLineSeconds(m, mode), metres: m };
      };
      const memo = new Map<string, { seconds: number; metres: number }>();
      const leg = (i: number, j: number) => {
        const key = `${i}>${j}`;
        return memo.get(key) ?? memo.set(key, between(i, j)).get(key)!;
      };
      const planStops: PlanStop[] = stops.map(s => ({ ready: s.observation.allowanceEndsAt, closes: s.observation.windowEndsAt, dwell: STOP_SECONDS[mode] }));
      const best = optimiseOrder(planStops, (from, to) => leg(from + 1, to + 1).seconds, now);
      const ordered = best.order.map(i => stops[i]!);
      const legs: number[] = [], seconds: number[] = [];
      const path: LatLng[] = [origin];
      let previous = 0;
      for (const i of best.order) {
        const l = leg(previous, i + 1);
        legs.push(l.metres);
        seconds.push(l.seconds);
        if (useStreets) {
          const s = search(snaps[previous]!.node, mode);
          for (const node of pathTo(s, snaps[i + 1]!.node)) path.push(graph!.point(node));
        }
        path.push(points[i + 1]!);
        previous = i + 1;
      }
      return {
        mode, ordered, legs, seconds, check: best.check,
        missed: new Set(best.missed.map(i => stops[i]!.id)),
        metres: legs.reduce((a, b) => a + b, 0),
        totalSeconds: Math.max(0, (best.finish - now) / 1000),
        path, streets: useStreets, hills: useStreets && mode === 'walking' && graph!.hasElevation,
      };
    },
  };
}
