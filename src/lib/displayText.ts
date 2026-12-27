import { summariseDays } from './restriction';
import type { StreetSegment, StreetSide, TimedRestriction, UntimedControl } from './types';

/**
 * Owner 09/12/2026: one display standard for kerbs across Home, search and the list form.
 *   segment name    ALL CAPS, street type abbreviated   "ASHLEY ST"
 *   between streets all lower case                       "clarendon st & halstead st"
 *   restriction     code in capitals                     "2P / Mon-Fri / 0800-1800"
 *   pay provider    abbreviated in capitals (PS, EP), or the full name (PayStay, EasyPark)
 * The stored names are not changed; this is display only.
 */

/** Australian street types and their short forms (Parade → Pde, Street → St, Lane → Ln …). */
const STREET_TYPES: Record<string, string> = {
  street: 'St', road: 'Rd', avenue: 'Ave', parade: 'Pde', lane: 'Ln', place: 'Pl', highway: 'Hwy',
  crescent: 'Cres', court: 'Ct', drive: 'Dr', terrace: 'Tce', boulevard: 'Bvd', close: 'Cl', grove: 'Gr',
  square: 'Sq', esplanade: 'Esp', circuit: 'Cct', arcade: 'Arc', parkway: 'Pkwy', promenade: 'Prom',
};
/** A direction after the type ("Beaconsfield Parade West") keeps the type abbreviable. */
const DIRECTIONS = new Set(['north', 'south', 'east', 'west', 'upper', 'lower']);

/** "Beaconsfield Parade" → "Beaconsfield Pde"; a one-word name is left as is. */
export function abbrevStreet(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return words.join(' ');
  let i = words.length - 1;
  if (DIRECTIONS.has(words[i]!.toLowerCase()) && words.length > 2) i--;
  const short = STREET_TYPES[words[i]!.toLowerCase()];
  if (short && i > 0) words[i] = short;
  return words.join(' ');
}

/** "Ashley Street" → "ASHLEY ST". */
export const segmentName = (street: string): string => abbrevStreet(street).toUpperCase();

/** "Clarendon Street", "Halstead Street" → "clarendon st & halstead st". */
export const betweenText = (from: string, to: string): string =>
  [from, to].map((s) => abbrevStreet(s)).filter(Boolean).join(' & ').toLowerCase();

const SIDE_CODE: Record<StreetSide, string> = { north: 'N', south: 'S', east: 'E', west: 'W', odd: 'ODD', even: 'EVEN', centre: 'C', both: '' };
/** The kerb side shown above a one-side segment; empty for both sides. */
export const sideCode = (side: StreetSide): string => SIDE_CODE[side] ?? '';

const SIDE_NAME: Record<StreetSide, string> = { north: 'North side', south: 'South side', east: 'East side', west: 'West side', odd: 'Odd side', even: 'Even side', centre: 'Centre', both: 'Both sides' };
/** The kerb side in words, for buttons and headings. */
export const sideName = (side: StreetSide): string => SIDE_NAME[side] ?? '';

/** The part of a side a list covers: "Bay 1 → Bay 10", "From Bay 1", "To Bay 10", or empty for the whole side. */
export function partText(seg: Pick<StreetSegment, 'subFrom' | 'subTo'>): string {
  const from = seg.subFrom?.trim() ?? '', to = seg.subTo?.trim() ?? '';
  return from && to ? `${from} → ${to}` : from ? `From ${from}` : to ? `To ${to}` : '';
}

/** Listing order by side (owner 09/12/2026): one-side kerbs by compass side, both sides last. */
const SIDE_ORDER: StreetSide[] = ['north', 'south', 'east', 'west', 'odd', 'even', 'centre', 'both'];
const collator = new Intl.Collator('en-AU', { numeric: true, sensitivity: 'base' });

/** Side of street, then segment name, then the between streets (then any part range). */
export function compareSegments(a: StreetSegment, b: StreetSegment): number {
  return (
    SIDE_ORDER.indexOf(a.side) - SIDE_ORDER.indexOf(b.side) ||
    collator.compare(segmentName(a.street), segmentName(b.street)) ||
    collator.compare(betweenText(a.fromStreet, a.toStreet), betweenText(b.fromStreet, b.toStreet)) ||
    collator.compare(a.subFrom ?? '', b.subFrom ?? '')
  );
}

/**
 * The list name for a new kerb, filled in from the segment (owner 09/12/2026: read only):
 * "N ASHLEY ST, clarendon st & halstead st". Empty until a street is entered.
 */
export function autoSegmentName(seg: StreetSegment): string {
  const street = segmentName(seg.street);
  if (!street) return '';
  const side = sideCode(seg.side);
  const between = betweenText(seg.fromStreet, seg.toStreet);
  const sub = seg.subFrom?.trim() ? ` · ${seg.subFrom.trim()}${seg.subTo?.trim() ? ` – ${seg.subTo.trim()}` : ''}` : '';
  return `${side ? `${side} ` : ''}${street}${between ? `, ${between}` : ''}${sub}`;
}

const hhmm = (t: string) => t.replace(':', '');
const daysText = (days: TimedRestriction['days']) => summariseDays(days).replace(/–/g, '-');
const hoursText = (p: { allDay: boolean; startTime: string; endTime: string }) => (p.allDay ? 'ALL TIMES' : `${hhmm(p.startTime)}-${hhmm(p.endTime)}`);

/** "2P / Mon-Fri / 0800-1800". */
export const restrictionLine = (r: Pick<TimedRestriction, 'code' | 'days' | 'allDay' | 'startTime' | 'endTime'>): string =>
  `${r.code.trim().toUpperCase()} / ${daysText(r.days)} / ${hoursText(r)}`;

/** The second line on a red sign: "MON-FRI 7:00-9:30". */
export const signHours = (c: Pick<TimedRestriction, 'days' | 'allDay' | 'startTime' | 'endTime'>): string =>
  `${daysText(c.days).toUpperCase()} ${c.allDay ? 'ALL TIMES' : `${c.startTime.replace(/^0/, '')}-${c.endTime.replace(/^0/, '')}`}`;

/** "NO STOPPING / Mon-Fri / 0700-0930". */
export const controlLine = (c: Pick<UntimedControl, 'label' | 'days' | 'allDay' | 'startTime' | 'endTime'>): string =>
  `${c.label.trim().toUpperCase()} / ${daysText(c.days)} / ${hoursText(c)}`;

/**
 * AS 2700 sign colour, by the R5-series plate it stands for (docs/PARKING-SIGN-CODES.md):
 *   green  permissive time limits R5-1 … R5-17 (with METER, TICKET, PERMIT ZONE or HOLDERS EXCEPTED)
 *   red    special-purpose zones R5-20 … R5-26 (bus, taxi, permit, loading, truck, works, mail)
 *          and prohibitions R5-35 … R5-51 (No Stopping, No Parking, Clearway)
 *   blue   accessible / disability parking R5-31
 */
export type SignColour = 'green' | 'red' | 'blue';

const RED = /\b(no\s*stopping|no\s*parking|clearway)\b/i;
const BLUE = /\b(disab\w*|accessible|wheelchair)\b/i;
/** A zone plate (R5-20 … R5-26): "Loading Zone", "LZ30", "Bus Zone", "Permit Zone"… */
const ZONE = /^\s*lz\s*\d|\b(bus|taxi|permit|loading|truck|works|mail)\s*zone\b/i;
const ZONE_CONTROLS: readonly UntimedControl['control'][] = ['bus_zone', 'taxi_zone', 'permit_zone', 'loading_zone', 'works_zone'];

/**
 * A timed restriction's plate. The zone is read from the sign code only: a description such as
 * "Permit zone 12 excepted" is supplementary text on a green time-limit plate.
 */
export function restrictionColour(r: Pick<TimedRestriction, 'code' | 'description'>): SignColour {
  if (RED.test(`${r.code} ${r.description}`)) return 'red';
  if (BLUE.test(`${r.code} ${r.description}`)) return 'blue';
  if (ZONE.test(r.code)) return 'red';
  return 'green';
}

export function controlColour(c: Pick<UntimedControl, 'control' | 'label'>): SignColour | null {
  if (c.control === 'no_stopping' || c.control === 'no_parking' || c.control === 'clearway' || RED.test(c.label)) return 'red';
  if (c.control === 'accessible' || BLUE.test(c.label)) return 'blue';
  if (ZONE_CONTROLS.includes(c.control) || ZONE.test(c.label)) return 'red';
  if (c.control === 'time_limit' || c.control === 'metered' || c.control === 'ticket') return 'green';
  return null;
}

/** Pay providers: full name, and the capitals used when abbreviated. */
export const PROVIDER_NAME = { payStay: 'PayStay', easyPark: 'EasyPark' } as const;
export const PROVIDER_SHORT = { payStay: 'PS', easyPark: 'EP' } as const;

const PAYSTAY = /^(?:pay\s*stay|ps)(?:\s+(?:parking\s*zone|zone))?\s*[:#-]?\s*(\d[\w-]*)$/i;
const EASYPARK = /^(?:easy\s*park|ep)(?:\s+(?:area\s*number|area))?\s*[:#-]?\s*(\d[\w-]*)$/i;

/**
 * A recent search as shown (owner 09/12/2026): "paystay 33883190" → "PS33883190",
 * "easypark 7514" → "EP7514", "Beaconsfield Parade" → "Beaconsfield Pde". The search itself is kept as typed.
 */
export function recentSearchLabel(query: string): string {
  const q = query.trim().replace(/\s+/g, ' ');
  const ps = PAYSTAY.exec(q);
  if (ps) return `${PROVIDER_SHORT.payStay}${ps[1]!.toUpperCase()}`;
  const ep = EASYPARK.exec(q);
  if (ep) return `${PROVIDER_SHORT.easyPark}${ep[1]!.toUpperCase()}`;
  return abbrevStreet(q);
}
