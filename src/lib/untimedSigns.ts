/**
 * Signs without a time limit on the kerb forms (design approved 27/12/2026,
 * docs/superpowers/specs/2026-12-27-untimed-signs-design.md), shared by the handset and the console.
 */
import { saysSection, sectionPlaceName, withoutSectionWords } from './kerbSection';
import { noParkingTimes, redSignOf, redSignOfCode, validateRestriction } from './restriction';
import type { TimedRestriction, UntimedControl } from './types';

export type SignControl = UntimedControl['control'];

/** Stored under "Other": acts on a scan only inside its section of the kerb. */
export const OTHER_SIGNS: Partial<Record<SignControl, string>> = {
  loading_zone: 'Loading zone', time_limit: 'Time limit', bus_zone: 'Bus zone', taxi_zone: 'Taxi zone', works_zone: 'Works zone', accessible: 'Accessible parking', other: 'Other',
};
const LABEL: Record<SignControl, string> = {
  ...(OTHER_SIGNS as Record<SignControl, string>),
  clearway: 'Clearway', no_stopping: 'No Stopping', no_parking: 'No Parking', permit_zone: 'Permit zone', metered: 'Metered', ticket: 'Ticket',
};

/** A sign of another type; its label follows the type, as the label is what the kerb card shows. */
export const withControl = <T extends Pick<UntimedControl, 'control' | 'label'>>(c: T, control: SignControl): T =>
  c.control === control ? c : { ...c, control, label: LABEL[control] };

export const newSign = (): UntimedControl => ({
  control: 'clearway', label: LABEL.clearway, days: [1, 2, 3, 4, 5], allDay: false, startTime: '07:00', endTime: '09:30', description: '', extent: 'whole',
});

/** Signs with a time of their own to enter. A loading zone's and a time limit's applies in its section only. */
export const hasSignMinutes = (control: SignControl, extent: UntimedControl['extent']): boolean =>
  control === 'no_parking' || (extent !== 'whole' && (control === 'loading_zone' || control === 'time_limit'));

/** "Pop-up, 2 min timer, issue from 5 min": what the sign does when a vehicle is scanned. */
export function signEffect(c: Pick<UntimedControl, 'control' | 'extent' | 'signMinutes' | 'section'>): string {
  if (c.extent === 'part' && c.section?.a && c.section.b && !['permit_zone', 'metered', 'ticket'].includes(c.control)) {
    const inside = redSignOf(c.control) ? signEffect({ ...c, extent: 'whole' }).replace(/^P/, 'p')
      : hasSignMinutes(c.control, 'part') && c.signMinutes ? `${c.signMinutes} min timer` : 'named, no timer';
    return `Inside: ${inside}. Near an end: asks`;
  }
  if (c.extent !== 'whole' || !redSignOf(c.control)) return 'Shown on the kerb card only';
  if (c.control !== 'no_parking') return 'Pop-up, no timer';
  const t = noParkingTimes(c.signMinutes);
  return `Pop-up, ${t.limitMinutes} min timer, issue from ${t.limitMinutes + t.graceMinutes} min`;
}

/** What stops a sign from being saved. */
export function signProblems(c: UntimedControl): string[] {
  const errors = validateRestriction({ id: '', code: 'SIGN', limitMinutes: 1, graceMinutes: 0, days: c.days, allDay: c.allDay, startTime: c.startTime, endTime: c.endTime, description: '' });
  const most = c.control === 'no_parking' ? 60 : 1440;
  if (c.signMinutes !== undefined && !(Number.isInteger(c.signMinutes) && c.signMinutes >= 1 && c.signMinutes <= most)) errors.push(`Time on the sign is 1 to ${most} minutes, or blank.`);
  if (c.control === 'time_limit' && c.extent === 'part' && c.section?.a && c.section.b && c.signMinutes === undefined) errors.push('Enter the time on the sign.');
  return errors;
}

/** As stored: all-day signs hold no hours, only signs with a time of their own hold one, and only a part of the kerb has ends. */
export function cleanSign(c: UntimedControl): UntimedControl {
  const { signMinutes, section, ...rest } = c;
  const label = section?.label?.trim();
  const kept = c.extent === 'part' && (section?.a || section?.b || label)
    ? { ...(section?.a ? { a: section.a } : {}), ...(section?.b ? { b: section.b } : {}), ...(label ? { label } : {}) } : undefined;
  return {
    ...rest, days: [...new Set(c.days)].sort((a, b) => a - b), ...(c.allDay ? { startTime: '00:00', endTime: '24:00' } : {}), description: (c.description ?? '').trim(),
    ...(hasSignMinutes(c.control, c.extent) && signMinutes !== undefined ? { signMinutes } : {}),
    ...(kept ? { section: kept } : {}),
  };
}

const sameSign = (a: UntimedControl, b: UntimedControl) =>
  a.control === b.control && a.allDay === b.allDay && [...a.days].sort().join() === [...b.days].sort().join() && (a.allDay || (a.startTime === b.startTime && a.endTime === b.endTime));

/**
 * A restriction row coded as a red sign ("NS", "CW", "NP"; `redSignOfCode`), as the whole-kerb sign it is
 * (field report 03/01/2027): its days, hours and notes. On a No Parking row the minutes entered are the
 * time on the sign; none entered (the form clears them when the code becomes NP) is the road rule's
 * 2 minutes. Clearway and No Stopping have no time. Undefined for any other code.
 */
export function signOfRedRow(r: Pick<TimedRestriction, 'code' | 'limitMinutes' | 'days' | 'allDay' | 'startTime' | 'endTime' | 'description'>): UntimedControl | undefined {
  const sign = redSignOfCode(r.code);
  return sign ? cleanSign({
    control: sign.sign, label: LABEL[sign.sign], days: r.days, allDay: r.allDay, startTime: r.startTime, endTime: r.endTime, description: r.description ?? '', extent: 'whole',
    ...(sign.sign === 'no_parking' && Number.isFinite(r.limitMinutes) ? { signMinutes: r.limitMinutes } : {}),
  }) : undefined;
}

/**
 * The handset's "Time on sign" box on an NP row, as stored on the row (`limitMinutes`): blank is none
 * (the road rule's 2 minutes); anything else as typed, unrounded, so `signProblems` refuses 10.4 or 120
 * rather than saving 10 or 60 (PR #215 review).
 */
export const signMinutesInput = (typed: string): number => (typed.trim() ? Number(typed.trim()) : Number.NaN);

/** Both notes, once each: a sign entered twice keeps what the officer wrote on either. */
const bothNotes = (a: string, b: string) => {
  const x = a.trim();
  const y = b.trim();
  return !x ? y : !y || x === y ? x : `${x} · ${y}`;
};

/**
 * The restriction rows coded as red signs, moved to the kerb's signs before the list is saved: the rows
 * left are time limits (and PZ), each needing its allowance. A sign the kerb already has on the whole
 * kerb at the same days and hours (and, for No Parking, no other time on the sign) is not added twice;
 * it takes the row's notes and time where it has none of its own (PR #215 review).
 */
export function moveRedSignRows<R extends TimedRestriction>(restrictions: readonly R[], signs: readonly UntimedControl[] | undefined): { restrictions: R[]; untimedControls: UntimedControl[] | undefined } {
  const out = [...(signs ?? [])];
  const kept: R[] = [];
  for (const r of restrictions) {
    const sign = signOfRedRow(r);
    if (!sign) { kept.push(r); continue; }
    const i = out.findIndex((c) => c.extent === 'whole' && !c.section && sameSign(c, sign)
      && (c.signMinutes === undefined || sign.signMinutes === undefined || c.signMinutes === sign.signMinutes));
    if (i < 0) { out.push(sign); continue; }
    const was = out[i]!;
    out[i] = { ...was, description: bothNotes(was.description ?? '', sign.description), ...(was.signMinutes === undefined && sign.signMinutes !== undefined ? { signMinutes: sign.signMinutes } : {}) };
  }
  return { restrictions: kept, untimedControls: out.length || signs ? out : undefined };
}

/**
 * A file does not say how much of the kerb a sign covers. The same sign already on the kerb keeps
 * what was entered for it, so importing the file again never switches its pop-up off. Each row is one
 * of the kerb's signs at most: the one whose ends a release names in words, else the one with its
 * minutes, else the only one left. Where the file does not tell which is which, the kerb's own stay.
 */
export function keepSignExtent(next: readonly UntimedControl[], was: readonly UntimedControl[]): UntimedControl[] {
  // A release names a time limit on part of the kerb in words ("1P section").
  const toldLimit = (c: UntimedControl, x: UntimedControl) => c.control === 'other' && x.control === 'time_limit' && x.extent === 'part' && c.label === sectionPlaceName(x);
  const isSign = (c: UntimedControl, x: UntimedControl) => toldLimit(c, x) || (c.control === x.control && (c.control !== 'other' || c.label === x.label));
  const same = (c: UntimedControl, x: UntimedControl) => isSign(c, x) && sameSign({ ...x, control: c.control }, c);
  const join = (c: UntimedControl, x: UntimedControl): UntimedControl => {
    if (toldLimit(c, x)) return { ...x, days: c.days, allDay: c.allDay, startTime: c.startTime, endTime: c.endTime };
    // A time given in the file is the sign's; one it leaves out stays.
    const minutes = c.signMinutes ?? x.signMinutes;
    return {
      ...c, description: x.extent === 'part' ? withoutSectionWords(c.description ?? '') : c.description, ...(saysSection(c.description ?? '', x.section) ? { label: x.label } : {}),
      ...(x.extent ? { extent: x.extent } : {}), ...(minutes ? { signMinutes: minutes } : {}), ...(x.section ? { section: x.section } : {}),
    };
  };
  const rows = next.flatMap((c, i) => (c.extent ? [] : [i]));
  const out = next.map((c): UntimedControl[] => [c]);
  const free = new Set(was.keys());
  const open = new Set(rows);
  const pair = (i: number, k: number) => { out[i] = [join(next[i]!, was[k]!)]; free.delete(k); open.delete(i); };

  for (const i of rows) {
    const k = [...free].find((x) => isSign(next[i]!, was[x]!) && saysSection(next[i]!.description ?? '', was[x]!.section));
    if (k !== undefined) pair(i, k);
  }
  for (const first of rows) {
    const like = rows.filter((i) => same(next[i]!, next[first]!));
    if (like[0] !== first) continue;
    const olds = () => [...free].filter((k) => same(next[first]!, was[k]!));
    if (like.length > 1) {
      for (const i of like.filter((x) => open.has(x) && next[x]!.signMinutes !== undefined)) {
        const its = olds().filter((k) => was[k]!.signMinutes === next[i]!.signMinutes);
        if (its.length === 1) pair(i, its[0]!);
      }
    }
    const left = like.filter((i) => open.has(i));
    const old = olds();
    if (left.length === 1 && old.length === 1) { pair(left[0]!, old[0]!); continue; }
    const own = old.filter((k) => was[k]!.extent);
    if (!own.length) continue;
    // One row for a sign in several places gives its time to all of them, unless one of them has it.
    const minutes = like.length === 1 && left.length === 1 ? next[first]!.signMinutes : undefined;
    const kept = own.map((k) => (minutes === undefined || own.some((x) => was[x]!.signMinutes === minutes) ? was[k]! : { ...was[k]!, signMinutes: minutes }));
    for (const i of left.slice(0, own.length)) { out[i] = []; open.delete(i); }
    for (const k of own) free.delete(k);
    out[first] = [...out[first]!, ...kept];
  }
  return out.flat();
}
