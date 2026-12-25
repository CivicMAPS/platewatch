import { abbrevStreet, partText, sideCode } from './displayText';
import { accuracyTone } from './geo';
import { permitZoneNow } from './listIndex';
import { isPaidBy, normalisePayment, paymentFor } from './payment';
import { restrictionInForce, spaceTypeOf } from './restriction';
import { isPlaceholderList } from './restrictionReport';
import type { KerbList } from './segmentPosition';
import { distanceM } from './sightingDedup';
import type { GeoFix, TimedList, TimedRestriction } from './types';

/**
 * Owner 25/12/2026: the scan screen's second line, under the list name:
 *   N 33885214 2P TICK      a paid kerb: side, PayStay or EasyPark number, restriction
 *   N PA654 B12 1/4P        no payment: side, parking area, the bay the officer is at, restriction
 * Each part stays whole; one that is not known is left out.
 */
export function scanLine(l: KerbList, at: number, fix: GeoFix | null, warnMetres: number): string[] {
  const side = sideCode(l.segment.side);
  if (l.type === 'permit_zone') return [side, permitZoneNow(l, at) ? `PZ RPA ${l.rpa}` : 'Not in force'].filter(Boolean);
  const r = restrictionInForce(l, at)?.restriction;
  const numbers = payNumbers(l, r);
  const bay = numbers.length ? null : bayAt(l, fix, warnMetres);
  const area = l.payment?.parkingArea?.trim();
  return [side, ...(numbers.length ? numbers : [area ? `PA${area}` : '', bay === null ? '' : `B${bay}`]), restrictionText(l, r, at)].filter(Boolean);
}

/**
 * The scan screen's first line (owner 25/12/2026): the segment, then its between streets, shown
 * lighter, and the part of the side the list covers. The side is not repeated here: it starts the second line.
 */
export function scanTitle(l: KerbList): { street: string; between: string; part: string } {
  const s = l.segment;
  const street = abbrevStreet(s.street);
  if (!street) return { street: l.name, between: '', part: '' };
  const ends = [s.fromStreet, s.toStreet].map(abbrevStreet).filter(Boolean).join(' to ');
  return { street, between: ends, part: partText(s) };
}

/** The numbers that pay for the restriction in force; none while nobody has to pay. */
function payNumbers(l: TimedList, r: TimedRestriction | undefined): string[] {
  if (!r || !l.payment) return [];
  // Numbers tied to another period's restriction do not pay for a plain time limit.
  if (!isPaidBy(r) && !r.paymentOnly && spaceTypeOf(r) === 'timed' && l.restrictions.some((o) => isPaidBy(o))) return [];
  const p = paymentFor(normalisePayment(l.payment), r);
  return p ? [...p.payStay.map((z) => z.zone), ...p.easyPark] : [];
}

/** "2P TICK", "1/4P", "P MTR": the sign code, with ticket and meter shortened. */
export function shortRestriction(r: Pick<TimedRestriction, 'code' | 'spaceType' | 'description' | 'paymentOnly'>): string {
  if (r.paymentOnly) return /ticket/i.test(r.code) ? 'P TICK' : 'P MTR';
  const code = r.code.trim().toUpperCase().replace(/¼/g, '1/4').replace(/½/g, '1/2').replace(/\bTICKET\b/g, 'TICK').replace(/\bMETER\b/g, 'MTR');
  if (/\b(TICK|MTR)\b/.test(code)) return code;
  const type = spaceTypeOf(r);
  return type === 'ticket' ? `${code} TICK` : type === 'meter' ? `${code} MTR` : code;
}

function restrictionText(l: TimedList, r: TimedRestriction | undefined, at: number): string {
  if (r) return shortRestriction(r);
  if (permitZoneNow(l, at)) return l.rpa ? `PZ RPA ${l.rpa}` : 'PZ';
  if (l.noTimedRestrictions && !l.restrictions.length) return 'No time limit';
  return isPlaceholderList(l) ? 'Restrictions to enter' : 'Not in force';
}

/** Furthest a bay's recorded point can be from the officer standing at it. */
const BAY_REACH_M = 10;

/** The nearest numbered bay, only on a good GPS fix: a wrong bay number is worse than none. */
export function bayAt(l: Pick<TimedList, 'bayPoints'>, fix: GeoFix | null, warnMetres: number): number | null {
  if (!fix || accuracyTone(fix.accuracy, warnMetres) !== 'good') return null;
  let best: { bay: number; d: number } | null = null;
  for (const p of l.bayPoints ?? []) {
    const d = distanceM(fix, { latitude: p.lat, longitude: p.lng });
    if (d <= BAY_REACH_M && (!best || d < best.d)) best = { bay: p.bay, d };
  }
  return best?.bay ?? null;
}
