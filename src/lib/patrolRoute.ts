import { distanceToPoints, type LatLng } from './segmentPosition';

export interface TimingStop {
  id: string;
  at: LatLng;
  observation: { listId: string; paymentOnly?: boolean; allowanceEndsAt: number; windowEndsAt: number; status: string };
}

/** One return per kerb. Visit imminent allowances first and then the nearest remaining kerb. */
export function planReturns<T extends TimingStop>(origin: LatLng, pins: readonly T[], now: number, lead: number) {
  const first = new Map<string, T>();
  for (const pin of pins) {
    const o = pin.observation;
    if (o.paymentOnly || o.status !== 'active' || o.windowEndsAt <= now || o.allowanceEndsAt >= o.windowEndsAt) continue;
    const earlier = first.get(o.listId);
    if (!earlier || earlier.observation.allowanceEndsAt > o.allowanceEndsAt) first.set(o.listId, pin);
  }
  const stops = [...first.values()].sort((a, b) => a.observation.allowanceEndsAt - b.observation.allowanceEndsAt);
  const ordered: T[] = [];
  const legs: number[] = [];
  let metres = 0;
  let from = origin;
  while (stops.length) {
    let index = 0;
    if (stops[0]!.observation.allowanceEndsAt > now + lead * 60000) {
      let best = Infinity;
      for (const [i, stop] of stops.entries()) {
        const d = distanceToPoints(from, [stop.at]);
        if (d < best) { index = i; best = d; }
      }
    }
    const stop = stops.splice(index, 1)[0]!;
    const leg = distanceToPoints(from, [stop.at]);
    legs.push(leg);
    metres += leg;
    ordered.push(stop);
    from = stop.at;
  }
  return { ordered, legs, metres, path: [origin, ...ordered.map(p => p.at)] };
}
