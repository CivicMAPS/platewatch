/**
 * The visiting order for timing returns. A return is only useful once the allowance has run out
 * (`ready`) and before the restriction period ends (`closes`); the longer after `ready` the officer
 * arrives, the likelier the vehicle has gone. So the plan minimises, in seconds:
 *
 *   Σ (check time − ready)  +  time to finish the round  +  a large penalty per missed return
 *
 * where arriving early means waiting until `ready`, and a return checked after `closes` is missed.
 * The order starts from a greedy "earliest possible check next" and is then improved by moving
 * single stops and reversing runs of stops (or-opt and 2-opt) until no move helps. Travel times
 * come from the street network for the chosen mode (src/lib/routeGraph.ts), or from straight lines.
 */

export interface PlanStop {
  /** When the allowance runs out, epoch ms. */
  ready: number;
  /** When the restriction period ends (after this the return is pointless), epoch ms. */
  closes: number;
  /** Seconds spent at the stop. */
  dwell: number;
}

export interface Schedule {
  /** Stop indexes (into the `stops` passed in) in visiting order. */
  order: number[];
  /** Arrival time at each stop in `order`, epoch ms. */
  arrive: number[];
  /** When each stop in `order` can be checked (arrival, or `ready` if earlier), epoch ms. */
  check: number[];
  /** Travel seconds of each leg (from the officer, then from the previous stop). */
  legs: number[];
  /** Stops in `order` that would be checked after their restriction period ends. */
  missed: number[];
  /** When the round finishes, epoch ms. */
  finish: number;
  cost: number;
}

const MISSED_PENALTY = 6 * 3600;

/**
 * Score an order. `travel(from, to)` is seconds between stop indexes, with -1 for the officer's
 * position; Infinity where a stop cannot be reached.
 */
export function schedule(order: readonly number[], stops: readonly PlanStop[], travel: (from: number, to: number) => number, now: number): Schedule {
  let t = now, from = -1, cost = 0;
  const arrive: number[] = [], check: number[] = [], legs: number[] = [], missed: number[] = [];
  for (const i of order) {
    const s = stops[i]!;
    const leg = travel(from, i);
    const reach = Number.isFinite(leg) ? leg : MISSED_PENALTY;
    legs.push(leg);
    t += reach * 1000;
    arrive.push(t);
    const at = Math.max(t, s.ready);
    check.push(at);
    cost += (at - s.ready) / 1000;
    if (!Number.isFinite(leg) || at > s.closes) { missed.push(i); cost += MISSED_PENALTY; }
    t = at + s.dwell * 1000;
    from = i;
  }
  cost += (t - now) / 1000;
  return { order: [...order], arrive, check, legs, missed, finish: t, cost };
}

/** The best order found for the stops: greedy start, then or-opt and 2-opt moves. */
export function optimiseOrder(stops: readonly PlanStop[], travel: (from: number, to: number) => number, now: number, maxRounds = 50): Schedule {
  const n = stops.length;
  // Greedy: the stop that can be checked soonest, then the shortest leg.
  const left = new Set(stops.keys());
  const order: number[] = [];
  let t = now, from = -1;
  while (left.size) {
    let best = -1, bestAt = Infinity, bestLeg = Infinity;
    for (const i of left) {
      const leg = travel(from, i);
      const at = Math.max(t + (Number.isFinite(leg) ? leg : MISSED_PENALTY) * 1000, stops[i]!.ready);
      if (at < bestAt || (at === bestAt && leg < bestLeg)) { best = i; bestAt = at; bestLeg = leg; }
    }
    order.push(best);
    left.delete(best);
    t = bestAt + stops[best]!.dwell * 1000;
    from = best;
  }
  let current = schedule(order, stops, travel, now);
  for (let round = 0; round < maxRounds && n > 1; round++) {
    let improved = false;
    // Or-opt: move one stop elsewhere.
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const next = [...current.order];
      const [moved] = next.splice(i, 1);
      next.splice(j, 0, moved!);
      const s = schedule(next, stops, travel, now);
      if (s.cost < current.cost - 1e-6) { current = s; improved = true; }
    }
    // 2-opt: reverse a run of stops.
    for (let i = 0; i < n - 1; i++) for (let j = i + 1; j < n; j++) {
      const next = [...current.order.slice(0, i), ...current.order.slice(i, j + 1).reverse(), ...current.order.slice(j + 1)];
      const s = schedule(next, stops, travel, now);
      if (s.cost < current.cost - 1e-6) { current = s; improved = true; }
    }
    if (!improved) break;
  }
  return current;
}
