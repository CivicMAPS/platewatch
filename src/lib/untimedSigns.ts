/**
 * Signs without a time limit on the kerb forms (design approved 27/12/2026,
 * docs/superpowers/specs/2026-12-27-untimed-signs-design.md), shared by the handset and the console.
 */
import { sectionPlaceName } from './kerbSection';
import { noParkingTimes, redSignOf, validateRestriction } from './restriction';
import type { UntimedControl } from './types';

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
 * A file does not say how much of the kerb a sign covers. The same sign already on the kerb keeps
 * what was entered for it, so importing the file again never switches its pop-up off.
 */
export function keepSignExtent(next: readonly UntimedControl[], was: readonly UntimedControl[]): UntimedControl[] {
  return next.flatMap((c) => {
    if (c.extent) return c;
    // A release names a time limit on part of the kerb in words: it is the one already here.
    const told = c.control === 'other' ? was.filter((x) => x.control === 'time_limit' && x.extent === 'part' && c.label === sectionPlaceName(x) && sameSign({ ...x, control: 'other' }, c)) : [];
    if (told.length) return told;
    const minutes = c.signMinutes;
    const alone = next.filter((x) => sameSign(x, c)).length === 1;
    const old = was.filter((x) => sameSign(x, c) && (alone || minutes === undefined || x.signMinutes === minutes));
    // One row for a sign the kerb has in several places: each keeps its ends.
    if (old.length > 1 && old.every((x) => x.section) && alone) {
      return minutes === undefined || old.some((x) => x.signMinutes === minutes) ? old : old.map((x) => ({ ...x, signMinutes: minutes }));
    }
    // A time given in the file is the sign's; one it leaves out stays.
    return old.length === 1 ? { ...c, ...(old[0]!.extent ? { extent: old[0]!.extent } : {}), ...(minutes === undefined && old[0]!.signMinutes ? { signMinutes: old[0]!.signMinutes } : {}), ...(old[0]!.section ? { section: old[0]!.section } : {}) } : c;
  });
}
