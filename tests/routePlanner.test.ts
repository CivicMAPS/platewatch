import { describe, expect, it } from 'vitest';
import { DETOUR_FACTOR, driveSeconds, STOP_SECONDS, straightLineSeconds, walkingKmh, walkSeconds, WALK_KMH } from '../src/lib/routeCost';
import { DRIVE, loadRouteGraph, ONEWAY, pathTo, ROUTE_GRAPH_CONTRACT, WALK, type RouteGraphFile } from '../src/lib/routeGraph';
import { optimiseOrder, schedule, type PlanStop } from '../src/lib/routeOptimise';
import { returnStops, routePlanner } from '../src/lib/patrolRoute';

const MIN = 60_000;
// Synthetic streets near St Kilda (not council data): x metres east, y metres north of an origin.
const LAT0 = -37.865, LNG0 = 144.98;
const at = (x: number, y: number) => ({ lat: LAT0 + y / 111_320, lng: LNG0 + x / (111_320 * Math.cos(LAT0 * Math.PI / 180)) });
const node = (x: number, y: number, z: number | null): [number, number, number | null] => { const p = at(x, y); return [p.lat, p.lng, z]; };
const file = (nodes: RouteGraphFile['nodes'], edges: RouteGraphFile['edges'], names: string[] = []): RouteGraphFile => ({
  civicmaps: { contract: ROUTE_GRAPH_CONTRACT, version: 1, council: 'copp', builtAt: '2026-12-15', source: { streets: 'Synthetic', elevation: 'Synthetic' } },
  nodes, edges, names,
});

describe('travel cost (walking follows the slope)', () => {
  it('walks at the base pace on the flat, slower uphill, fastest on a gentle descent, slower on a steep one', () => {
    expect(walkingKmh(0)).toBeCloseTo(WALK_KMH, 6);
    expect(walkingKmh(0.1)).toBeLessThan(walkingKmh(0) * 0.75);
    expect(walkingKmh(-0.05)).toBeGreaterThan(walkingKmh(0));
    expect(walkingKmh(-0.25)).toBeLessThan(walkingKmh(0));
    expect(walkingKmh(5)).toBeCloseTo(walkingKmh(0.3), 9); // steps and spikes are capped
  });
  it('times 400 m on the flat, up a 8 % hill and down it', () => {
    const flat = walkSeconds(400, 0);
    expect(flat).toBeCloseTo(400 / (WALK_KMH / 3.6), 6);
    expect(walkSeconds(400, 32)).toBeGreaterThan(flat * 1.3);
    expect(walkSeconds(400, -32)).toBeLessThan(walkSeconds(400, 32));
    expect(walkSeconds(0, 5)).toBe(0);
  });
  it('drives at the road speed and pads straight lines when there are no streets', () => {
    expect(driveSeconds(1000, 36)).toBeCloseTo(100, 6);
    expect(straightLineSeconds(100, 'walking')).toBeCloseTo(walkSeconds(100 * DETOUR_FACTOR, 0), 6);
    expect(STOP_SECONDS.vehicle).toBeGreaterThan(STOP_SECONDS.walking);
  });
});

describe('street network file', () => {
  it('refuses anything that is not a valid route graph for this council', () => {
    expect(loadRouteGraph(null).graph).toBeNull();
    expect(loadRouteGraph({ type: 'FeatureCollection' }).issues).toEqual(['not a route graph file']);
    expect(loadRouteGraph(file([node(0, 0, 0)], []), 'com').issues[0]).toMatch(/council copp/);
    expect(loadRouteGraph(file([node(0, 0, 0)], [[0, 5, WALK, 20, -1]])).issues[0]).toMatch(/edge 0/);
    expect(loadRouteGraph(file([[999, 0, 0]], [])).issues[0]).toMatch(/node 0/);
  });

  it('walks around a hill when going over it costs more time, and drives with one-way streets', () => {
    // West (0) to east (2): 200 m straight over a 25 m hill (node 1), or 300 m around on the flat (3, 4).
    const g = loadRouteGraph(file(
      [node(0, 0, 0), node(100, 0, 25), node(200, 0, 0), node(0, -50, 0), node(200, -50, 0)],
      [[0, 1, WALK | DRIVE, 30, 0], [1, 2, WALK | DRIVE, 30, 0], [0, 3, WALK | DRIVE | ONEWAY, 30, 1], [3, 4, WALK | DRIVE | ONEWAY, 30, 1], [4, 2, WALK | DRIVE | ONEWAY, 30, 1]],
      ['Hill St', 'Flat St'],
    ), 'copp').graph!;
    expect(g.hasElevation).toBe(true);
    const walk = g.shortest(0, 'walking');
    expect(pathTo(walk, 2)).toEqual([0, 3, 4, 2]); // 300 m on the flat beats 200 m over a 25 % climb and descent
    const drive = g.shortest(0, 'vehicle');
    expect(pathTo(drive, 2)).toEqual([0, 1, 2]); // vehicles ignore the hill
    const back = g.shortest(2, 'vehicle');
    expect(pathTo(back, 3)).toEqual([2, 1, 0, 3]); // Flat St is one way, west to east
    const walkBack = g.shortest(2, 'walking');
    expect(pathTo(walkBack, 3)).toEqual([2, 4, 3]); // walking ignores one-way
    expect(g.nearest(at(5, 3), 'walking')?.node).toBe(0);
    expect(g.nearest(at(5000, 5000), 'walking')).toBeNull();
  });
});

describe('visiting order', () => {
  const now = 1000 * MIN;
  const line = (xs: number[]) => (from: number, to: number) => Math.abs((from < 0 ? 0 : xs[from]!) - xs[to]!) / 1.3; // seconds

  it('checks each kerb as soon after its allowance runs out as it can, then finishes the round', () => {
    // Ready now: a kerb 600 m east. Ready in 10 min: one 300 m east. Waiting at the near one would waste the far one.
    const stops: PlanStop[] = [
      { ready: now + 10 * MIN, closes: now + 300 * MIN, dwell: 30 },
      { ready: now, closes: now + 300 * MIN, dwell: 30 },
    ];
    const best = optimiseOrder(stops, line([300, 600]), now);
    expect(best.order).toEqual([1, 0]);
    expect(best.missed).toEqual([]);
    expect(best.check[0]).toBeCloseTo(now + (600 / 1.3) * 1000, -1);
  });

  it('improves on nearest-first when a long detour comes back past other kerbs', () => {
    const xs = [100, -100, 200, -200, 300];
    const stops: PlanStop[] = xs.map(() => ({ ready: now, closes: now + 600 * MIN, dwell: 0 }));
    const greedy = schedule([0, 1, 2, 3, 4], stops, line(xs), now);
    const best = optimiseOrder(stops, line(xs), now);
    expect(best.cost).toBeLessThan(greedy.cost);
  });

  it('flags a return that cannot be reached before its restriction period ends', () => {
    const stops: PlanStop[] = [{ ready: now - 30 * MIN, closes: now + 1 * MIN, dwell: 0 }];
    expect(optimiseOrder(stops, () => 600, now).missed).toEqual([0]);
    expect(optimiseOrder(stops, () => Infinity, now).missed).toEqual([0]);
  });
});

describe('timing returns plan', () => {
  const now = 1000 * MIN;
  const stop = (id: string, x: number, readyMin: number, listId = id) => ({
    id, at: at(x, 0),
    observation: { listId, allowanceEndsAt: now + readyMin * MIN, windowEndsAt: now + 600 * MIN, status: 'active' },
  });

  it('keeps one return per list, at its earliest allowance, and leaves out payments and closed timings', () => {
    const s = stop('a', 10, 10);
    const kept = returnStops([stop('late', 50, 40, 'x'), stop('early', 60, 5, 'x'), { ...s, observation: { ...s.observation, paymentOnly: true } },
      { ...s, observation: { ...s.observation, status: 'dismissed' } }, stop('b', 20, 20)], now);
    expect(kept.map(k => k.id)).toEqual(['early', 'b']);
  });

  it('one stop per street side: the last first scan on the side, across lists (workplan 17/12/2026)', () => {
    const now = 0;
    const o = (id: string, listId: string, startedAt: number) => ({ id, at: { lat: 0, lng: 0 }, observation: { id, listId, startedAt, allowanceEndsAt: startedAt + 60 * MIN, windowEndsAt: 600 * MIN, status: 'active' } });
    const side = (listId: string) => (listId === 'south' ? 'S' : 'N');
    const kept = returnStops([o('a', 'n1', 0), o('b', 'n2', 8 * MIN), o('c', 'n1', 4 * MIN), o('d', 'south', 5 * MIN)], now, side);
    expect(kept.map(k => k.id)).toEqual(['d', 'b']);
  });

  it('without street data, plans on straight lines and says so', () => {
    const plan = routePlanner(null).plan(at(0, 0), [stop('far', 600, 0), stop('near', 300, 10)], now, 'walking');
    expect(plan.streets).toBe(false);
    expect(plan.hills).toBe(false);
    expect(plan.ordered.map(s => s.id)).toEqual(['far', 'near']);
    expect(plan.legs.map(Math.round)).toEqual([600, 300]);
    expect(plan.path).toHaveLength(3);
  });

  it('with street data, follows the streets, allows for hills on foot, and times a vehicle round', () => {
    const graph = loadRouteGraph(file(
      [node(0, 0, 0), node(100, 0, 25), node(200, 0, 0), node(0, -50, 0), node(200, -50, 0)],
      [[0, 1, WALK | DRIVE, 30, 0], [1, 2, WALK | DRIVE, 30, 0], [0, 3, WALK | DRIVE, 30, 1], [3, 4, WALK | DRIVE, 30, 1], [4, 2, WALK | DRIVE, 30, 1]],
      ['Hill St', 'Flat St'],
    )).graph!;
    const planner = routePlanner(graph);
    const walk = planner.plan(at(0, 0), [stop('east', 200, 0)], now, 'walking');
    expect(walk.streets).toBe(true);
    expect(walk.hills).toBe(true);
    expect(Math.round(walk.metres)).toBe(300); // around the hill
    expect(walk.path.length).toBeGreaterThan(4);
    const drive = planner.plan(at(0, 0), [stop('east', 200, 0)], now, 'vehicle');
    expect(drive.hills).toBe(false);
    expect(Math.round(drive.metres)).toBe(200); // straight over the hill
    expect(drive.totalSeconds).toBeGreaterThan(STOP_SECONDS.vehicle);
  });
});
