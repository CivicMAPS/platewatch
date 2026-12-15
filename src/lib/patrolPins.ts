/**
 * Digital chalking on the patrol map: one pin per segment (list), not one per scan (owner,
 * 15/12/2026). The pin takes the most pressing state of the segment's open timings; tapping it
 * shows the segment's first and last scan time, and the popup opens the list. Each vehicle's
 * scans stay in the list and in Scan history, never as separate map pins.
 */
import { pinState, type PinState } from './patrolMap';
import type { LatLng } from './segmentPosition';
import type { Observation } from './types';

/** One open timing with where and when it was scanned. */
export interface Timing {
  observation: Observation;
  /** Where the first scan was taken, when it had a fix. */
  at: LatLng | null;
  /** When the most recent scan of this timing was taken. */
  lastScanAt: number;
}

export interface SegmentPin {
  listId: string;
  at: LatLng;
  state: PinState;
  /** The segment's open timings, each one still pinned to this segment's position for routing. */
  timings: Timing[];
  /** Earliest first scan of an open timing in this segment. */
  firstScanAt: number;
  /** Most recent scan of an open timing in this segment. */
  lastScanAt: number;
}

const URGENCY: Record<PinState, number> = { running: 0, urgent: 1, lapsed: 2 };

/** The middle of a mapped segment line (the midpoint of its middle edge, or its middle vertex). */
export function lineMiddle(points: readonly LatLng[] | undefined): LatLng | null {
  if (!points?.length) return null;
  const a = points[Math.floor((points.length - 1) / 2)]!;
  const b = points[Math.floor(points.length / 2)]!;
  return { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
}

/**
 * Group open timings into one pin per segment. The pin sits in the middle of the segment's line
 * when the list is mapped, otherwise where the segment's earliest timing was first scanned; a
 * segment with neither has no pin. Closed timings and those past their restriction window are left
 * out, as on the per-scan pins they replace.
 */
export function segmentPins(timings: readonly Timing[], lines: ReadonlyMap<string, readonly LatLng[]>, now: number, leadMinutes: number): SegmentPin[] {
  const groups = new Map<string, { timing: Timing; state: PinState }[]>();
  for (const timing of timings) {
    const state = pinState(timing.observation, now, leadMinutes);
    if (!state) continue;
    const group = groups.get(timing.observation.listId) ?? [];
    group.push({ timing, state });
    groups.set(timing.observation.listId, group);
  }
  const pins: SegmentPin[] = [];
  for (const [listId, group] of groups) {
    group.sort((a, b) => a.timing.observation.startedAt - b.timing.observation.startedAt);
    const at = lineMiddle(lines.get(listId)) ?? group.find(g => g.timing.at)?.timing.at;
    if (!at) continue;
    const state = group.reduce<PinState>((worst, g) => URGENCY[g.state] > URGENCY[worst] ? g.state : worst, 'running');
    pins.push({
      listId, at, state,
      timings: group.map(g => g.timing),
      firstScanAt: group[0]!.timing.observation.startedAt,
      lastScanAt: Math.max(...group.map(g => Math.max(g.timing.lastScanAt, g.timing.observation.startedAt))),
    });
  }
  return pins.sort((a, b) => URGENCY[a.state] - URGENCY[b.state] || a.listId.localeCompare(b.listId));
}

/** Route stops: each open timing at its segment pin's position (the planner keeps one per list). */
export function pinStops(pins: readonly SegmentPin[]) {
  return pins.flatMap(pin => pin.timings.map(t => ({ id: t.observation.id, at: pin.at, observation: t.observation, listId: pin.listId })));
}

/** On clock ticks the same Timing objects are regrouped. Losing a member can move the pin
 * or change the return stop even when another timing keeps the segment the same colour. */
export function pinsChanged(before: readonly SegmentPin[], after: readonly SegmentPin[]): boolean {
  return before.length !== after.length || before.some((pin, i) => {
    const next = after[i]!;
    return pin.listId !== next.listId || pin.state !== next.state ||
      pin.timings.length !== next.timings.length || pin.timings.some((t, j) => t !== next.timings[j]);
  });
}
