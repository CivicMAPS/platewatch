/**
 * A sign read from a photo (`signText.ts`) as rows of the kerb form, and against a kerb list (reported
 * signs, NOTIFICATIONS-AND-CONSOLE-BRIEF C). What was not read stays empty: the form does not publish
 * a row without days and hours, so a person fills it in from the photo.
 */
import { controlLine, restrictionLine } from './displayText';
import { draftFromList, newRestrictionId, rowLimit, type KerbDraft, type RestrictionDraft, type SignDraft } from './kerbForm';
import { isPermitZoneCode, minutesFromCode, noParkingTimes, spaceTypeOf } from './restriction';
import type { SignReading } from './signText';
import type { PermitZoneList, PermitZonePeriod, TimedList, TimedRestriction, UntimedControl, Weekday } from './types';

/** The fields of a row that came from the photo, as they were read. */
export type ReadFields = Record<string, unknown>;
export interface SignRows {
  restrictions: RestrictionDraft[];
  signs: SignDraft[];
  /** By row id. */
  read: Record<string, ReadFields>;
  /** Panels seen whose kind could not be read: nothing is filled in for them. */
  unread: number;
}

/** A reported sign for the kerb form: being read, or what was read and which of it the list already has. */
export type SignForForm = { state: 'reading' } | { state: 'failed' } | { state: 'read'; rows: SignRows; already: string[]; differs: SignDifference[] };

/** A row the kerb already has for the sign that says something else: one of them is wrong. */
export interface SignDifference {
  /** The list's row, and the change that makes it the sign's. */
  id: string;
  fix: { minutes: string } | { spaceType: 'ticket' | 'meter' };
  /** In words: the list's row, and the sign. */
  was: string;
  sign: string;
}

const ARROW = { left: 'Arrow left', right: 'Arrow right', both: 'Arrows both ways' } as const;

const when = (r: SignReading) => ({ ...(r.days ? { days: r.days } : {}), ...(r.startTime && r.endTime ? { startTime: r.startTime, endTime: r.endTime } : {}) });
const blank = { days: [] as Weekday[], allDay: false, startTime: '', endTime: '' };

/** A row with nothing in it yet, for a form whose sign is being read. */
export const blankRestriction = (id = newRestrictionId()): RestrictionDraft => ({ id, code: '', limit: '', ...blank, grace: '0', spaceType: 'timed', description: '' });

/** One row for each panel whose kind was read. A green panel without its time is a time limit still to be typed. */
export function rowsFromSigns(readings: readonly SignReading[]): SignRows {
  const out: SignRows = { restrictions: [], signs: [], read: {}, unread: 0 };
  for (const r of readings) {
    const id = newRestrictionId();
    const description = ARROW[r.arrow];
    if (r.kind === 'limit' || r.kind === 'permit' || (!r.kind && r.green)) {
      const code = r.kind === 'permit' ? 'PZ' : r.code ?? '';
      const read = {
        ...(code ? { code } : {}), ...(r.kind !== 'permit' && r.minutes && minutesFromCode(code) !== r.minutes ? { limit: String(r.minutes) } : {}),
        ...when(r), ...(r.paid ? { spaceType: r.paid } : {}), description,
      };
      out.restrictions.push({ ...blankRestriction(id), ...read });
      out.read[id] = read;
    } else if (r.kind) {
      // An arrow covers the kerb on one side of the pole: part of it, until its ends are placed.
      const read = { control: r.kind, ...(r.minutes ? { minutes: String(r.minutes) } : {}), ...when(r), description };
      out.signs.push({ id, extent: 'part', minutes: '', ...blank, ...read });
      out.read[id] = read;
    } else out.unread += 1;
  }
  return out;
}

const sameDays = (a: readonly number[], b: readonly number[]) => [...new Set(a)].sort().join() === [...new Set(b)].sort().join();
type Period = { days?: Weekday[]; allDay?: boolean; startTime?: string; endTime?: string };
/** No difference in what was read: a field that was not read does not count against the row. */
const agrees = (p: Period, r: SignReading) =>
  (!r.days || sameDays(p.days ?? [], r.days)) && (!r.startTime || (p.allDay !== true && p.startTime === r.startTime && p.endTime === r.endTime));

type KerbRows = Pick<KerbDraft, 'restrictions' | 'signs'>;
/** The time a sign's row gives: a No Parking sign without one is the standard 2 minutes. */
const effective = (x: SignDraft): number | null => {
  const typed = Number(x.minutes) || undefined;
  return x.control === 'no_parking' ? noParkingTimes(typed).limitMinutes : typed ?? null;
};
/** Whether the row gives the sign's minutes. A whole-kerb loading zone has no time of its own to compare. */
const sameMinutes = (x: SignDraft, r: SignReading) =>
  !r.minutes || effective(x) === r.minutes || (x.control !== 'no_parking' && x.extent === 'whole' && !x.minutes);

/**
 * The kerb's row for this sign when it gives another time or payment type: No Parking for 2 minutes where
 * the sign says 10, or an unpaid 2P where it says ticket. Adding the sign beside it would leave the wrong
 * row in force. Time limits of other lengths are different signs, as a kerb may have both.
 */
export function signDifference(d: KerbRows, r: SignReading): SignDifference | null {
  if (r.kind === 'limit') {
    if (!r.paid || !r.minutes) return null;
    const same = d.restrictions.filter((x) => !isPermitZoneCode(x.code) && rowLimit(x) === r.minutes && agrees(x, r));
    if (!same.length || same.some((x) => x.spaceType === r.paid)) return null;
    const x = same[0]!;
    return { id: x.id, fix: { spaceType: r.paid }, was: lineOf(`${x.code || `${r.minutes} min`} ${x.spaceType === 'timed' ? '(no payment)' : x.spaceType}`, x), sign: readingLine(r) };
  }
  if (!r.minutes || (r.kind !== 'no_parking' && r.kind !== 'loading_zone')) return null;
  const same = (d.signs ?? []).filter((x) => x.control === r.kind && agrees(x, r));
  const x = r.kind === 'no_parking'
    // The shortest time on the kerb is the one that counts.
    ? same.find((y) => !sameMinutes(y, r) && (effective(y)! < r.minutes! || !same.some((z) => sameMinutes(z, r))))
    : same.some((y) => sameMinutes(y, r)) ? undefined : same.find((y) => !y.minutes);
  const mins = x && effective(x);
  return x ? { id: x.id, fix: { minutes: String(r.minutes) }, was: lineOf(`${KIND[r.kind]}${mins ? ` ${mins} min` : ' (no time)'}`, x), sign: readingLine(r) } : null;
}
export const listDifference = (l: KerbBody, r: SignReading): SignDifference | null => signDifference(draftFromList(l as Partial<TimedList>), r);

/** Whether a kerb already has the sign, as far as it was read. */
export function kerbHasSign(d: KerbRows, r: SignReading): boolean {
  if (signDifference(d, r)) return false;
  const signs = d.signs ?? [];
  if (r.kind === 'permit') return d.restrictions.some((x) => isPermitZoneCode(x.code) && agrees(x, r));
  if (r.kind === 'limit') {
    return d.restrictions.some((x) => !isPermitZoneCode(x.code) && (!r.minutes || rowLimit(x) === r.minutes) && (!r.paid || x.spaceType === r.paid) && agrees(x, r))
      || signs.some((x) => x.control === 'time_limit' && !r.paid && (!r.minutes || Number(x.minutes) === r.minutes) && agrees(x, r));
  }
  return signs.some((x) => x.control === r.kind && sameMinutes(x, r) && agrees(x, r));
}

/** A published kerb list as it comes: lists from files may leave fields out. */
export type KerbBody = Partial<Pick<TimedList, 'restrictions' | 'untimedControls' | 'segment'>> & Partial<Pick<PermitZoneList, 'schedule'>> & { type?: string };
const ALWAYS: PermitZonePeriod = { days: [0, 1, 2, 3, 4, 5, 6], allDay: true, startTime: '00:00', endTime: '24:00' };
/** When a permit zone list is in force: with no schedule, at all times. */
const zonePeriods = (l: KerbBody): PermitZonePeriod[] => (l.type === 'permit_zone' ? (l.schedule?.length ? l.schedule : [ALWAYS]) : []);

/** Whether a published kerb list (timed kerb or permit zone) already has the sign, as far as it was read. */
export function listHasSign(l: KerbBody, r: SignReading): boolean {
  const zones = [...zonePeriods(l), ...(l.untimedControls ?? []).filter((c) => c.control === 'permit_zone')];
  if (r.kind === 'permit' && zones.some((p) => agrees(p, r))) return true;
  // A time limit on part of the kerb keeps its payment type on the sign; the form's row does not show it.
  if (r.kind === 'limit' && r.paid && (l.untimedControls ?? []).some((c) => c.control === 'time_limit' && (!r.minutes || c.signMinutes === r.minutes)
    && spaceTypeOf({ spaceType: c.spaceType, description: c.description ?? '' }) === r.paid && agrees(c, r))) return true;
  return kerbHasSign(draftFromList(l as Partial<TimedList>), r);
}

const KIND: Partial<Record<NonNullable<SignReading['kind']>, string>> = {
  permit: 'Permit zone', loading_zone: 'Loading zone', bus_zone: 'Bus zone', taxi_zone: 'Taxi zone', works_zone: 'Works zone',
  accessible: 'Accessible parking', no_stopping: 'No Stopping', no_parking: 'No Parking', clearway: 'Clearway',
};
const lineOf = (name: string, p: Period) => {
  const period = { days: p.days ?? [], allDay: p.allDay === true, startTime: p.startTime ?? '', endTime: p.endTime ?? '' };
  return controlLine({ label: name, ...period }).split(' / ').filter((x) => x && x !== '-' && x !== 'No days').join(' / ');
};
/** "LOADING ZONE 15 MIN / Mon-Sat / 0800-1800": only what was read. */
export const readingLine = (r: SignReading): string =>
  lineOf(`${r.kind === 'limit' ? r.code ?? 'Time limit' : r.kind ? KIND[r.kind] ?? r.kind : 'Sign'}${r.minutes && !r.code ? ` ${r.minutes} min` : ''}${r.paid ? ` ${r.paid}` : ''}`, r);

/** What a published kerb list holds, a line for each restriction and sign. */
export function kerbLines(l: KerbBody | null | undefined): string[] {
  const rows = Array.isArray(l?.restrictions) ? (l.restrictions as Partial<TimedRestriction>[]) : [];
  const signs = Array.isArray(l?.untimedControls) ? (l.untimedControls as Partial<UntimedControl>[]) : [];
  return [
    ...(l ? zonePeriods(l) : []).map((p) => lineOf('Permit zone', p)),
    ...rows.map((r) => restrictionLine({ code: r.code ?? '', days: r.days ?? [], allDay: r.allDay === true, startTime: r.startTime ?? '', endTime: r.endTime ?? '' })),
    ...signs.map((c) => lineOf(`${c.label || (c.control ?? 'Sign')}${c.signMinutes ? ` ${c.signMinutes} min` : ''}`, c)),
  ];
}
