import { describe, expect, it } from 'vitest';
import { lineMiddle, pinStops, pinsChanged, segmentPins, type Timing } from '../src/lib/patrolPins';
import type { Observation } from '../src/lib/types';

const MIN = 60_000;
const now = 1_000 * MIN;
const obs = (id: string, listId: string, startedMin: number, allowanceMin: number, extra: Partial<Observation> = {}): Observation => ({
  id, listId, plate: id.toUpperCase(), key: id, firstScanId: id, lastScanId: id, startedAt: now + startedMin * MIN,
  restrictionId: 'r', restrictionCode: '2P', limitMinutes: 120, graceMinutes: 0,
  allowanceEndsAt: now + allowanceMin * MIN, windowEndsAt: now + 600 * MIN, status: 'active',
  overstayFlaggedAt: null, closedAt: null, scanCount: 1, ...extra,
});
const timing = (o: Observation, at: { lat: number; lng: number } | null = { lat: -37.9, lng: 144.95 }, lastMin?: number): Timing =>
  ({ observation: o, at, lastScanAt: lastMin === undefined ? o.startedAt : now + lastMin * MIN });

describe('one pin per segment (owner, 15/12/2026)', () => {
  it('groups every open timing in a segment into one pin with its first and last scan', () => {
    const pins = segmentPins([
      timing(obs('a', 'kerb', -90, 30), undefined, -10),
      timing(obs('b', 'kerb', -60, 60), undefined, -5),
      timing(obs('c', 'kerb', -30, 90)),
      timing(obs('d', 'other', -20, 100)),
    ], new Map(), now, 15);
    expect(pins.map(p => p.listId).sort()).toEqual(['kerb', 'other']);
    const kerb = pins.find(p => p.listId === 'kerb')!;
    expect(kerb.timings).toHaveLength(3);
    expect(kerb.firstScanAt).toBe(now - 90 * MIN);
    expect(kerb.lastScanAt).toBe(now - 5 * MIN);
  });

  it('takes the most pressing state: lapsed over urgent over running', () => {
    const pins = segmentPins([
      timing(obs('a', 'kerb', -60, 60)),
      timing(obs('b', 'kerb', -60, 10)),
    ], new Map(), now, 15);
    expect(pins[0]!.state).toBe('urgent');
    const lapsed = segmentPins([timing(obs('a', 'kerb', -60, 60)), timing(obs('b', 'kerb', -200, -5))], new Map(), now, 15);
    expect(lapsed[0]!.state).toBe('lapsed');
  });

  it('leaves out closed timings and those past the restriction window', () => {
    expect(segmentPins([
      timing(obs('a', 'kerb', -60, 60, { status: 'dismissed' })),
      timing(obs('b', 'kerb', -60, 60, { windowEndsAt: now - 1 })),
    ], new Map(), now, 15)).toEqual([]);
  });

  it("sits in the middle of the segment's line when mapped, else at the first located scan", () => {
    const line = [{ lat: -37.9, lng: 144.95 }, { lat: -37.9, lng: 144.96 }];
    const mapped = segmentPins([timing(obs('a', 'kerb', -60, 60), { lat: -37.8, lng: 144.9 })], new Map([['kerb', line]]), now, 15);
    expect(mapped[0]!.at.lat).toBe(-37.9);
    expect(mapped[0]!.at.lng).toBeCloseTo(144.955, 9);
    const unmapped = segmentPins([
      timing(obs('late', 'kerb', -10, 60), { lat: -37.7, lng: 144.7 }),
      timing(obs('early', 'kerb', -60, 60), null),
      timing(obs('mid', 'kerb', -30, 60), { lat: -37.8, lng: 144.8 }),
    ], new Map(), now, 15);
    expect(unmapped[0]!.at).toEqual({ lat: -37.8, lng: 144.8 });
    expect(segmentPins([timing(obs('a', 'kerb', -60, 60), null)], new Map(), now, 15)).toEqual([]);
  });

  it('gives the route planner every timing at its segment pin', () => {
    const line = [{ lat: -37.9, lng: 144.95 }, { lat: -37.9, lng: 144.96 }];
    const stops = pinStops(segmentPins([timing(obs('a', 'kerb', -60, 60)), timing(obs('b', 'kerb', -60, 20))], new Map([['kerb', line]]), now, 15));
    expect(stops.map(s => s.id).sort()).toEqual(['a', 'b']);
    expect(new Set(stops.map(s => JSON.stringify(s.at))).size).toBe(1);
  });

  it('refreshes the route when the first of two lapsed timings expires without changing colour', () => {
    const timings = [
      timing(obs('a', 'kerb', -200, -80, { windowEndsAt: now + MIN }), { lat: -37.8, lng: 144.8 }),
      timing(obs('b', 'kerb', -180, -60)),
    ];
    const at = (time: number) => segmentPins(timings, new Map(), time, 15);
    const before = at(now);
    expect(pinsChanged(before, at(now + 1))).toBe(false);
    const after = at(now + MIN);
    expect(after[0]!.state).toBe(before[0]!.state);
    expect(after[0]!.at).not.toEqual(before[0]!.at);
    expect(pinsChanged(before, after)).toBe(true);
    expect(pinStops(after).map(s => s.id)).toEqual(['b']);
  });

  it('finds the middle of a line', () => {
    expect(lineMiddle(undefined)).toBeNull();
    expect(lineMiddle([{ lat: 1, lng: 1 }])).toEqual({ lat: 1, lng: 1 });
    expect(lineMiddle([{ lat: 0, lng: 0 }, { lat: 0, lng: 2 }, { lat: 0, lng: 4 }])).toEqual({ lat: 0, lng: 2 });
  });
});
