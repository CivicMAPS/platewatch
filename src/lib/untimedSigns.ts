/**
 * Signs without a time limit on the kerb forms (design approved 27/12/2026,
 * docs/superpowers/specs/2026-12-27-untimed-signs-design.md), shared by the handset and the console.
 */
import { noParkingTimes, redSignOf, validateRestriction } from './restriction';
import type { UntimedControl } from './types';

export type SignControl = UntimedControl['control'];

/** Stored under "Other": shown on the kerb card, never on a scan. */
export const OTHER_SIGNS: Partial<Record<SignControl, string>> = {
  loading_zone: 'Loading zone', bus_zone: 'Bus zone', taxi_zone: 'Taxi zone', works_zone: 'Works zone', accessible: 'Accessible parking', other: 'Other',
};
const LABEL: Record<SignControl, string> = {
  ...(OTHER_SIGNS as Record<SignControl, string>),
  clearway: 'Clearway', no_stopping: 'No Stopping', no_parking: 'No Parking', permit_zone: 'Permit zone', time_limit: 'Time limit', metered: 'Metered', ticket: 'Ticket',
};

/** A sign of another type; its label follows the type, as the label is what the kerb card shows. */
export const withControl = <T extends Pick<UntimedControl, 'control' | 'label'>>(c: T, control: SignControl): T =>
  c.control === control ? c : { ...c, control, label: LABEL[control] };

export const newSign = (): UntimedControl => ({
  control: 'clearway', label: LABEL.clearway, days: [1, 2, 3, 4, 5], allDay: false, startTime: '07:00', endTime: '09:30', description: '', extent: 'whole',
});

/** "Pop-up, 2 min timer, issue from 5 min": what the sign does when a vehicle is scanned. */
export function signEffect(c: Pick<UntimedControl, 'control' | 'extent' | 'signMinutes'>): string {
  if (c.extent !== 'whole' || !redSignOf(c.control)) return 'Shown on the kerb card only';
  if (c.control !== 'no_parking') return 'Pop-up, no timer';
  const t = noParkingTimes(c.signMinutes);
  return `Pop-up, ${t.limitMinutes} min timer, issue from ${t.limitMinutes + t.graceMinutes} min`;
}

/** What stops a sign from being saved. */
export function signProblems(c: UntimedControl): string[] {
  const errors = validateRestriction({ id: '', code: 'SIGN', limitMinutes: 1, graceMinutes: 0, days: c.days, allDay: c.allDay, startTime: c.startTime, endTime: c.endTime, description: '' });
  if (c.signMinutes !== undefined && !(Number.isInteger(c.signMinutes) && c.signMinutes >= 1 && c.signMinutes <= 60)) errors.push('Time on the sign is 1 to 60 minutes, or blank.');
  return errors;
}

/** As stored: all-day signs hold no hours, and only a No Parking sign holds a time. */
export function cleanSign(c: UntimedControl): UntimedControl {
  const { signMinutes, ...rest } = c;
  return {
    ...rest, days: [...new Set(c.days)].sort((a, b) => a - b), ...(c.allDay ? { startTime: '00:00', endTime: '24:00' } : {}), description: (c.description ?? '').trim(),
    ...(c.control === 'no_parking' && signMinutes !== undefined ? { signMinutes } : {}),
  };
}

const sameSign = (a: UntimedControl, b: UntimedControl) =>
  a.control === b.control && a.allDay === b.allDay && [...a.days].sort().join() === [...b.days].sort().join() && (a.allDay || (a.startTime === b.startTime && a.endTime === b.endTime));

/**
 * A file does not say how much of the kerb a sign covers. The same sign already on the kerb keeps
 * what was entered for it, so importing the file again never switches its pop-up off.
 */
export function keepSignExtent(next: readonly UntimedControl[], was: readonly UntimedControl[]): UntimedControl[] {
  return next.map((c) => {
    if (c.extent) return c;
    const old = was.filter((x) => sameSign(x, c));
    return old.length === 1 ? { ...c, ...(old[0]!.extent ? { extent: old[0]!.extent } : {}), ...(old[0]!.signMinutes ? { signMinutes: old[0]!.signMinutes } : {}) } : c;
  });
}
