import type { KerbSection, RedSign, SpaceType, TimedList, TimedRestriction, UntimedControl, Weekday } from './types';
import { atMinutes, localMidnight, parseHhmm, timingWindowEnd } from './time';
import { NO_PARKING_ISSUE_MINUTES, NO_PARKING_MINUTES } from './offence';

export interface RestrictionInstance {
  restriction: TimedRestriction;
  /** Start of this occurrence of the restriction period (epoch ms). */
  start: number;
  /** End of this occurrence (exclusive, epoch ms). */
  end: number;
}

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function dayShort(d: Weekday): string {
  return DAY_SHORT[d];
}

/**
 * A restriction row coded as a permit zone ("PZ", "P/Z", "Permit zone"), as officers and kerb forms
 * enter it (field report 22/12/2026). It is not a time allowance: while it is in force the kerb is a
 * permit zone, checked by permit (728 when none applies), never timed. Codes such as "2P" or "P15"
 * are not matched; "2P permit zone excepted" written in a description is a timed restriction.
 */
export function isPermitZoneCode(code: string | undefined | null): boolean {
  return /^\s*(PZ|P\/Z|PERMIT\s*ZONE)(?![A-Z])/i.test(code ?? '');
}

/**
 * A red sign typed as a restriction row's code ("NS", "N/S", "No stopping", "CW", "NP"), as officers
 * enter it on a new kerb (field report 03/01/2027). It is a sign without a time limit, not a time
 * allowance: no minutes are asked for, and the row is saved as the kerb's sign (`moveRedSignRows`).
 */
export function redSignOfCode(code: string | undefined | null): { sign: RedSign; code: string; label: string } | undefined {
  const c = (code ?? '').toUpperCase().replace(/[\s./\\_-]+/g, '');
  return c ? RED_SIGNS.find((s) => c === s.code || c === s.label.toUpperCase().replace(/\s+/g, '')) : undefined;
}

/** Infer the allowance in minutes from common Australian signage codes. */
export function minutesFromCode(code: string): number | null {
  const c = code.toUpperCase().replace(/\s+/g, '');
  let m = /^(\d+)\/(\d+)P$/.exec(c);
  if (m) {
    const n = Number(m[1]);
    const d = Number(m[2]);
    return d > 0 ? Math.round((n / d) * 60) : null;
  }
  m = /^(\d+(?:\.\d+)?)P$/.exec(c);
  if (m) return Math.round(Number(m[1]) * 60);
  m = /^P(\d+)$/.exec(c);
  if (m) return Number(m[1]);
  return null;
}

export function summariseDays(days: readonly Weekday[]): string {
  const set = [...new Set(days)].sort((a, b) => a - b);
  if (set.length === 0) return 'No days';
  if (set.length === 7) return 'Every day';
  const key = set.join(',');
  if (key === '1,2,3,4,5') return 'Mon–Fri';
  if (key === '0,6') return 'Sat–Sun';
  if (key === '1,2,3,4,5,6') return 'Mon–Sat';
  // Collapse runs, e.g. Mon–Wed, Fri
  const parts: string[] = [];
  let runStart = set[0]!;
  let prev = set[0]!;
  for (let i = 1; i <= set.length; i++) {
    const cur = set[i];
    if (cur !== undefined && cur === prev + 1) {
      prev = cur;
      continue;
    }
    parts.push(runStart === prev ? dayShort(runStart) : `${dayShort(runStart)}–${dayShort(prev)}`);
    if (cur !== undefined) {
      runStart = cur;
      prev = cur;
    }
  }
  return parts.join(', ');
}

export function describeRestriction(r: TimedRestriction): string {
  const hours = r.allDay ? 'All times' : `${r.startTime}–${r.endTime}`;
  return `${r.code} · ${summariseDays(r.days)} · ${hours}`;
}

export function validateRestriction(r: TimedRestriction): string[] {
  const errors: string[] = [];
  if (!r.code.trim()) errors.push('Restriction code is required (e.g. 2P).');
  if (!Number.isFinite(r.limitMinutes) || r.limitMinutes < 1 || r.limitMinutes > 24 * 60)
    errors.push('Time allowance must be between 1 and 1440 minutes.');
  if (!Number.isFinite(r.graceMinutes) || r.graceMinutes < 0 || r.graceMinutes > 120)
    errors.push('Grace must be between 0 and 120 minutes.');
  if (r.days.length === 0) errors.push('Select at least one day.');
  if (!r.allDay) {
    const s = parseHhmm(r.startTime);
    const e = parseHhmm(r.endTime);
    if (s === null) errors.push('Start time must be HH:MM.');
    if (e === null) errors.push('End time must be HH:MM.');
    if (s !== null && e !== null && s === e) errors.push('Start and end time cannot be the same (use "All times").');
  }
  return errors;
}

function instanceFor(r: TimedRestriction, at: number): RestrictionInstance | null {
  const days = new Set<number>(r.days);
  if (r.allDay) {
    const today = localMidnight(at);
    if (!days.has(today.getDay())) return null;
    // Merge consecutive applicable days so a vehicle chalked at 23:50 is not
    // released at midnight.
    let startOffset = 0;
    while (startOffset > -7 && days.has(localMidnight(at, startOffset - 1).getDay())) startOffset--;
    let endOffset = 1;
    while (endOffset < 8 && days.has(localMidnight(at, endOffset).getDay())) endOffset++;
    return {
      restriction: r,
      start: localMidnight(at, startOffset).getTime(),
      end: localMidnight(at, endOffset).getTime(),
    };
  }
  const s = parseHhmm(r.startTime);
  const e = parseHhmm(r.endTime);
  if (s === null || e === null || s === e) return null;
  const crosses = e < s;
  for (const offset of [0, -1]) {
    const mid = localMidnight(at, offset);
    if (!days.has(mid.getDay())) continue;
    const start = atMinutes(mid, s);
    const end = atMinutes(mid, crosses ? e + 1440 : e);
    if (at >= start && at < end) return { restriction: r, start, end };
  }
  return null;
}

/** Red signs, the strictest first: the code and the words on the sign. */
export const RED_SIGNS: readonly { sign: RedSign; code: string; label: string }[] = [
  { sign: 'clearway', code: 'CW', label: 'Clearway' },
  { sign: 'no_stopping', code: 'NS', label: 'No Stopping' },
  { sign: 'no_parking', code: 'NP', label: 'No Parking' },
];
export const redSignOf = (v: unknown) => RED_SIGNS.find((s) => s.sign === v);

/** A No Parking sign's time: how long a vehicle may stop, and from there to when issuing opens. */
export function noParkingTimes(signMinutes?: number): { limitMinutes: number; graceMinutes: number } {
  const limitMinutes = signMinutes && signMinutes > 0 ? signMinutes : NO_PARKING_MINUTES;
  return { limitMinutes, graceMinutes: Math.max(0, NO_PARKING_ISSUE_MINUTES - limitMinutes) };
}

/** A section's identity: its two ends. Undefined until both are set. */
export const sectionKey = (s: KerbSection | undefined): string | undefined =>
  s?.a && s.b ? [s.a, s.b].map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).sort().join('|') : undefined;

/** The kerb's red signs that act on a scan (whole kerb only), as restrictions: the strictest first, then the shorter time. */
function redSignRestrictions(list: Pick<TimedList, 'restrictions' | 'untimedControls'>): TimedRestriction[] {
  const signs = (list.untimedControls ?? []).flatMap((c): TimedRestriction[] => {
    const sign = c.extent === 'whole' ? redSignOf(c.control) : undefined;
    return sign ? [{
      id: `sign-${sign.sign}`, code: sign.code, redSign: sign.sign, spaceType: 'timed', days: c.days, allDay: c.allDay, startTime: c.startTime, endTime: c.endTime,
      ...(sectionKey(c.section) ? { sectionId: sectionKey(c.section)! } : {}),
      description: c.description ?? '', ...(sign.sign === 'no_parking' ? noParkingTimes(c.signMinutes) : { limitMinutes: 0, graceMinutes: 0 }),
    }] : [];
  });
  // A scan re-checked later carries the sign it was taken under as its restriction (corrections.ts).
  const rank = (r: TimedRestriction) => RED_SIGNS.findIndex((s) => s.sign === r.redSign);
  return [...signs, ...list.restrictions.filter((r) => r.redSign)].sort((a, b) => rank(a) - rank(b) || a.limitMinutes - b.limitMinutes);
}

/** Paid parking with no time limit (a meter or ticket control), as restrictions. */
const paidOnlyRestrictions = (list: Pick<TimedList, 'untimedControls'>): TimedRestriction[] =>
  (list.untimedControls ?? []).flatMap((control, index) => (control.control !== 'metered' && control.control !== 'ticket' ? []
    : [{ ...control, spaceType: spaceTypeOfRule(control.control), id: `paid-only-${index}`, code: control.label, paymentOnly: true, limitMinutes: 1440, graceMinutes: 0 } as TimedRestriction]));

/**
 * The restriction in force on a segment at `at`. A red sign (Clearway, No Stopping, No Parking) wins
 * over a time limit (owner 27/12/2026). When several time limits overlap, the most restrictive
 * (shortest allowance) wins.
 */
export function restrictionInForce(list: Pick<TimedList, 'restrictions' | 'untimedControls'>, at: number): RestrictionInstance | null {
  for (const r of redSignRestrictions(list)) {
    const inst = instanceFor(r, at);
    if (inst) return inst;
  }
  let best: RestrictionInstance | null = null;
  for (const r of list.restrictions) {
    if (r.redSign) continue;
    // A PZ row is a permit zone, not a time limit (permitZoneInForce).
    if (isPermitZoneCode(r.code)) continue;
    const inst = instanceFor(r, at);
    if (!inst) continue;
    if (!best || inst.restriction.limitMinutes < best.restriction.limitMinutes) best = inst;
  }
  if (best) return best;
  for (const restriction of paidOnlyRestrictions(list)) {
    const instance = instanceFor(restriction, at);
    if (instance) {
      const nextTimed = nextRestrictionStart(list, at);
      return nextTimed ? { ...instance, end: Math.min(instance.end, nextTimed.start) } : instance;
    }
  }
  return null;
}

/**
 * True when one of the periods is in force at `at` (a permit zone's signed days and hours).
 * Periods without days never apply.
 */
export function periodInForce(periods: readonly Pick<UntimedControl, 'days' | 'allDay' | 'startTime' | 'endTime'>[], at: number): boolean {
  return periods.some((p, i) => !!instanceFor({ ...p, id: `period-${i}`, code: 'PZ', limitMinutes: 1440, graceMinutes: 0, description: '' } as TimedRestriction, at));
}

/** When the periods in force at `at` end (the latest of them), or null when none is. */
export function periodsEnd(periods: readonly Pick<UntimedControl, 'days' | 'allDay' | 'startTime' | 'endTime'>[], at: number): number | null {
  const ends = periods.flatMap((p, i) => instanceFor({ ...p, id: `period-${i}`, code: 'PZ', limitMinutes: 1440, graceMinutes: 0, description: '' } as TimedRestriction, at)?.end ?? []);
  return ends.length ? Math.max(...ends) : null;
}

/** When a timed kerb stops being the permit zone it is at `at`: its PZ hours end, or a time limit, red sign or paid parking starts. */
export function permitZoneEnd(list: Pick<TimedList, 'restrictions' | 'untimedControls'>, at: number): number | null {
  const end = periodsEnd([...(list.untimedControls ?? []).filter((c) => c.control === 'permit_zone'), ...list.restrictions.filter((r) => isPermitZoneCode(r.code))], at);
  return end === null ? null : Math.min(end, nextRestrictionStart(list, at)?.start ?? end, nextStart(paidOnlyRestrictions(list), at)?.start ?? end);
}

/** The end kept on a timed kerb's permit check when it is captured (`meta.permitZone.endsAt`): as above, or midnight if sooner. */
export function permitCheckEnd(list: Pick<TimedList, 'restrictions' | 'untimedControls'>, at: number): number {
  return timingWindowEnd(at, permitZoneEnd(list, at) ?? at);
}

/**
 * The PZ rules on a timed kerb in force at `at`: "PZ at all other times" beside a 2P sign, permit
 * zone hours, or a restriction row coded PZ (field report 22/12/2026).
 */
export function permitZoneInForce(list: Pick<TimedList, 'untimedControls'> & { restrictions?: readonly TimedRestriction[] }, at: number): boolean {
  return periodInForce((list.untimedControls ?? []).filter((c) => c.control === 'permit_zone'), at) || permitZoneRowInForce(list, at);
}

/** A restriction row coded PZ is in force at `at`. */
export function permitZoneRowInForce(list: { restrictions?: readonly TimedRestriction[] }, at: number): boolean {
  return (list.restrictions ?? []).some((r) => isPermitZoneCode(r.code) && !!instanceFor(r, at));
}

/** Next time (within 8 days) any restriction on the segment, or a red sign on the whole kerb, comes into force. */
export function nextRestrictionStart(list: Pick<TimedList, 'restrictions' | 'untimedControls'>, from: number): RestrictionInstance | null {
  return nextStart([...redSignRestrictions(list), ...list.restrictions.filter((x) => !x.redSign && !isPermitZoneCode(x.code))], from);
}

function nextStart(rows: readonly TimedRestriction[], from: number): RestrictionInstance | null {
  let best: RestrictionInstance | null = null;
  for (const r of rows) {
    const days = new Set<number>(r.days);
    const s = r.allDay ? 0 : parseHhmm(r.startTime);
    if (s === null) continue;
    for (let offset = 0; offset < 8; offset++) {
      const mid = localMidnight(from, offset);
      if (!days.has(mid.getDay())) continue;
      const start = atMinutes(mid, s);
      if (start <= from) continue;
      const inst = instanceFor(r, start);
      if (inst && (!best || inst.start < best.start)) best = inst;
      break;
    }
  }
  return best;
}

/** Labels for the space type (OQ30-7). */
export const SPACE_TYPE_LABEL: Record<SpaceType, string> = { timed: 'Time limit only', meter: 'Meter', ticket: 'Ticket' };

/**
 * A restriction's space type (OQ30-7): the explicit field; for lists saved before it existed, read
 * from the old "Meter" / "Ticket" wording in the description.
 */
export function spaceTypeOf(r: Pick<TimedRestriction, 'spaceType' | 'description'>): SpaceType {
  if (r.spaceType) return r.spaceType;
  return /\bticket\b/i.test(r.description) ? 'ticket' : /\bmeter\b/i.test(r.description) ? 'meter' : 'timed';
}

/** A release / CSV rule type as a space type. */
export const spaceTypeOfRule = (type: string | undefined | null): SpaceType => (type === 'metered' ? 'meter' : type === 'ticket' ? 'ticket' : 'timed');

/**
 * Owner 11/12/2026: "permit zone at all other times" on a timed kerb (e.g. 2P Mon–Fri 08:00–18:00,
 * PZ at all other times). The officer ticks one box; the PZ periods are the week minus every
 * restriction's period, worked out here so nothing has to be typed.
 */
export const ALL_OTHER_TIMES = 'All other times';

const DAY = 1440;
const WEEK = 7 * DAY;

/** Minutes of the week (Sunday 00:00 = 0) taken by the restrictions. */
function takenMinutes(restrictions: readonly TimedRestriction[]): Uint8Array {
  const taken = new Uint8Array(WEEK);
  const mark = (from: number, to: number) => { for (let m = from; m < to; m++) taken[((m % WEEK) + WEEK) % WEEK] = 1; };
  for (const r of restrictions) {
    // A PZ row is a permit zone already: it takes no time from "all other times". A red sign typed as a
    // row is saved as a sign, and signs take none either.
    if (isPermitZoneCode(r.code) || redSignOfCode(r.code)) continue;
    for (const d of r.days) {
      const base = d * DAY;
      if (r.allDay) { mark(base, base + DAY); continue; }
      const s = parseHhmm(r.startTime);
      const e = parseHhmm(r.endTime);
      if (s === null || e === null || s === e) continue;
      mark(base + s, e > s ? base + e : base + DAY + e);
    }
  }
  return taken;
}

const hhmmOf = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * The "all other times" hours in a few words, e.g. "Mon–Thu 18:00–08:00 · Fri 18:00–Mon 08:00"
 * for 2P Mon–Fri 08:00–18:00; '' when the restrictions cover the whole week.
 */
export function allOtherTimesText(restrictions: readonly TimedRestriction[]): string {
  const taken = takenMinutes(restrictions);
  const firstTaken = taken.indexOf(1);
  if (firstTaken < 0) return 'All times';
  // Free stretches, walking the week once from a taken minute so none is split at Sunday 00:00.
  const stretches: { from: number; len: number }[] = [];
  let from = -1;
  for (let i = 1; i <= WEEK; i++) {
    const m = (firstTaken + i) % WEEK;
    const free = i < WEEK && !taken[m];
    if (free && from < 0) from = m;
    if (!free && from >= 0) { stretches.push({ from, len: (m - from + WEEK) % WEEK || WEEK }); from = -1; }
  }
  const nightly = new Map<string, Weekday[]>();
  const spans: string[] = [];
  for (const { from: f, len } of stretches) {
    const day = Math.floor(f / DAY) as Weekday;
    const end = (f + len) % WEEK;
    // Under a day (an evening, a night, a morning): grouped by its hours across days.
    if (len < DAY) {
      const key = `${hhmmOf(f % DAY)}–${end % DAY === 0 ? '24:00' : hhmmOf(end % DAY)}`;
      nightly.set(key, [...(nightly.get(key) ?? []), day]);
    } else if (f % DAY === 0 && end % DAY === 0) {
      // Whole days: "Sat–Sun all day".
      const days: Weekday[] = [];
      for (let d = 0; d < len / DAY; d++) days.push(((day + d) % 7) as Weekday);
      spans.push(`${summariseDays(days)} all day`);
    } else spans.push(`${DAY_SHORT[day]} ${hhmmOf(f % DAY)}–${DAY_SHORT[Math.floor(end / DAY)]} ${hhmmOf(end % DAY)}`);
  }
  return [...[...nightly].map(([hours, days]) => `${summariseDays(days)} ${hours}`), ...spans].join(' · ');
}

export function allOtherTimes(restrictions: readonly TimedRestriction[]): UntimedControl[] {
  const taken = takenMinutes(restrictions);
  // Free stretches inside each day, as [start, end) minutes of that day.
  const pieces: { day: Weekday; s: number; e: number }[] = [];
  for (let d = 0; d < 7; d++) {
    let s = -1;
    for (let m = 0; m <= DAY; m++) {
      const free = m < DAY && !taken[d * DAY + m];
      if (free && s < 0) s = m;
      if (!free && s >= 0) { pieces.push({ day: d as Weekday, s, e: m }); s = -1; }
    }
  }
  // A stretch to midnight that runs on into the next morning reads as one overnight period (18:00–08:00).
  const periods: { day: Weekday; s: number; e: number; allDay: boolean }[] = [];
  const used = new Set<number>();
  pieces.forEach((p, i) => {
    if (used.has(i)) return;
    const allDay = p.s === 0 && p.e === DAY;
    if (!allDay && p.e === DAY) {
      const next = pieces.findIndex((q, j) => !used.has(j) && j !== i && q.day === (p.day + 1) % 7 && q.s === 0 && q.e < DAY);
      if (next >= 0) { used.add(next); periods.push({ day: p.day, s: p.s, e: pieces[next]!.e, allDay: false }); return; }
    }
    periods.push({ ...p, allDay });
  });
  const hhmm = (m: number) => m === DAY ? '24:00' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const grouped = new Map<string, UntimedControl>();
  for (const p of periods) {
    const key = p.allDay ? 'all' : `${p.s}-${p.e}`;
    const g = grouped.get(key);
    if (g) g.days.push(p.day);
    else grouped.set(key, { control: 'permit_zone', label: 'Permit zone', days: [p.day], allDay: p.allDay, startTime: p.allDay ? '00:00' : hhmm(p.s), endTime: p.allDay ? '24:00' : hhmm(p.e), description: ALL_OTHER_TIMES });
  }
  return [...grouped.values()];
}

/** True for PZ periods made by the "All other times" box (shown as one sign line). */
export const isAllOtherTimes = (c: Pick<UntimedControl, 'control' | 'description'>): boolean => c.control === 'permit_zone' && c.description === ALL_OTHER_TIMES;
