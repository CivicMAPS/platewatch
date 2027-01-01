/**
 * What the words on a parking sign panel mean (reported signs, NOTIFICATIONS-AND-CONSOLE-BRIEF C).
 * A field is returned only when it is plainly on the sign. A wrong value looks as sure as a right one
 * to the person checking, so anything in doubt is left out for them to fill in.
 */
import type { UntimedControl, Weekday } from './types';
import { parseDays } from './importer';

/** One line of a panel, as read at two sizes. */
export interface ReadLine { text: string; again: string; confidence: number; fraction?: boolean; heading?: boolean }
export interface PanelText {
  /** "2P" or "1/2P": a time limit sign. */
  code?: string;
  control?: UntimedControl['control'];
  permitZone?: boolean;
  minutes?: number;
  days?: Weekday[];
  startTime?: string;
  endTime?: string;
  paid?: 'ticket' | 'meter';
  /** The word ONLY, as under the wheelchair of a disabled bay. */
  only?: boolean;
}

const squash = (s: string) => s.toUpperCase().replace(/[—–_=~]/g, '-').replace(/[|\\)\]](?=\s*$)/g, 'I').replace(/[^A-Z0-9/½¼¾:.&, -]/g, ' ').replace(/\s+/g, ' ').trim();
const num = (s: string) => Number(s.replace(/[OQD]/g, '0').replace(/B/g, '8').replace(/S/g, '5').replace(/[IL]/g, '1'));
const N = '[0-9OQDBSIL]{1,2}';
// The M is often misread; what comes before it says which half of the day.
const AM = '(A|P|F)[FPMNWH]{0,3}';
const TIME = new RegExp(`(?:^|[^A-Z0-9])(${N})(?:[:.]?([0-5][0-9]))?\\s?${AM}\\s?-+\\s?(${N})(?:[:.]?([0-5][0-9]))?\\s?${AM}(?![A-Z0-9])`);

function clock(h: string, m: string | undefined, half: string): string | null {
  // An S is an 8 as often as a 5.
  if (h.includes('S')) return null;
  const hour = num(h);
  if (!(hour >= 1 && hour <= 12)) return null;
  const at = (hour % 12) + (half === 'A' ? 0 : 12);
  return `${String(at).padStart(2, '0')}:${m ?? '00'}`;
}

export function readTimes(line: string): { startTime: string; endTime: string } | null {
  const s = squash(line).replace(/'/g, '');
  const m = TIME.exec(s);
  if (!m) return null;
  // A second period on the line: one of them alone is not when the sign applies.
  if (/[0-9]\s?[AP]M|&/.test(s.replace(m[0], ' '))) return null;
  const startTime = clock(m[1]!, m[2], m[3]!), endTime = clock(m[4]!, m[5], m[6]!);
  // No sign starts at 1 to 5 am: that is an 8 misread.
  if (/^0[1-5]/.test(startTime ?? '')) return null;
  return startTime && endTime && startTime !== endTime ? { startTime, endTime } : null;
}

const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
/** A day with at most one letter misread, and only when no other day is as close. */
function dayOf(w: string): string | null {
  if (w.length < 3 || w.length > 4) return null;
  const off = DAYS.map((d) => [...d].filter((c, i) => w[i] !== c).length + (w.length > 3 && !/^(TUES|THUR)/.test(w) ? 1 : 0));
  const best = Math.min(...off);
  return best <= 1 && off.filter((n) => n === best).length === 1 ? DAYS[off.indexOf(best)]! : null;
}

const RANGE = /(?:^|[^A-Z0-9])([A-Z0-9]{3,4})\s?-+\s?([A-Z0-9]{3,4})(?![A-Z0-9])/;
const isDay = (w: string) => (DAYS as readonly string[]).includes(w);

/** Every day on the line ("MON-FRI & SUN"), or null: part of a schedule would pass for all of it. */
export function readDays(line: string): Weekday[] | null {
  // The hours may share the line.
  const s = squash(line).replace(TIME, ' ').trim();
  const groups = s.split(/\s*(?:&|,|\bAND\b)\s*/).map((w) => w.trim());
  const out: Weekday[] = [];
  for (const g of groups) {
    const range = RANGE.exec(g);
    const a = range && dayOf(range[1]!), b = range && dayOf(range[2]!);
    // Specks beside a lone range are read as single marks; any word or second day is not ignored.
    const rest = range ? g.replace(range[0], ' ').split(/[^A-Z0-9]+/).filter(Boolean) : [];
    const days = range ? (a && b && a !== b && (groups.length > 1 ? !rest.length : rest.every((w) => w.length === 1)) ? parseDays(`${a}-${b}`) : null)
      // Whole words only: one misread letter in a lone day is not worth the risk.
      : isDay(g) ? parseDays(g) : null;
    if (!days) return null;
    out.push(...days);
  }
  return out.length ? [...new Set(out)].sort((x, y) => x - y) : null;
}
/** Says something about days, read or not: "& SUN" under "MON-FRI", or "SCHOOL DAYS". */
const aboutDays = (l: ReadLine) => [l.text, l.again].some((t) => /\b(?:SUN|MON|TUES?|WED|THUR?S?|FRI|SAT|DAYS?|HOLIDAYS?|EXCEPT|EXCLUDING)\b/.test(squash(t)));

/** The minutes that signs carry: any other number is a misreading. */
const SIGN_MINUTES = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90, 120];

/** "2P", "1/2P", "15 MINUTE". A small digit before the P is the lower half of a fraction. */
export function readLimit(line: string, fraction = false): { code?: string; minutes: number } | null {
  const s = squash(line).replace(/\s/g, '');
  const min = /^([0-9OSIL]{1,3})M[I1L]N(?:UTES?|S)?$/.exec(s);
  if (min) {
    const minutes = [min[1]!, min[1]!.replace(/S$/, '')].map(num).find((n) => SIGN_MINUTES.includes(n));
    return minutes ? { minutes } : null;
  }
  const half = /^(?:1?[/I1]?)([24])P$/.exec(s.replace('½', '1/2').replace('¼', '1/4'));
  if (half && (fraction || /^1?\//.test(s) || /^[½¼]/.test(s))) return half[1] === '2' ? { code: '1/2P', minutes: 30 } : { code: '1/4P', minutes: 15 };
  if (fraction) return null;
  const whole = /^([1-9]|10)P$/.exec(s.replace(/^[IL]P$/, '1P'));
  return whole ? { code: `${whole[1]}P`, minutes: Number(whole[1]) * 60 } : null;
}

const close = (a: string, b: string) => {
  // Edit distance, for words of a heading.
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]! <= Math.floor(b.length / 5);
};
const HEADINGS: [string[], UntimedControl['control'] | 'permit'][] = [
  [['LOADING', 'ZONE'], 'loading_zone'], [['PERMIT', 'ZONE'], 'permit'], [['BUS', 'ZONE'], 'bus_zone'], [['TAXI', 'ZONE'], 'taxi_zone'],
  [['WORKS', 'ZONE'], 'works_zone'], [['WORK', 'ZONE'], 'works_zone'], [['NO', 'STOPPING'], 'no_stopping'], [['NO', 'PARKING'], 'no_parking'], [['CLEARWAY'], 'clearway'],
];
export function readHeading(text: string): UntimedControl['control'] | 'permit' | null {
  const words = squash(text).split(/[^A-Z0-9]+/).filter(Boolean);
  const found = HEADINGS.filter(([need]) => words.some((_, i) => need.every((w, k) => words[i + k] !== undefined && close(words[i + k]!, w))));
  return found.length === 1 ? found[0]![1] : null;
}

/** Both readings agree; or only one could be read, and the reader was sure of it. */
function agreed<T>(l: ReadLine, read: (s: string) => T | null): T | null {
  const a = read(l.text), b = read(l.again);
  if (a && b) return JSON.stringify(a) === JSON.stringify(b) ? a : null;
  return l.confidence >= 75 ? a ?? null : null;
}

/** The lines of one panel, top to bottom. Two different values for a field: neither. */
export function readPanelText(lines: readonly ReadLine[]): PanelText {
  const once = <T>(xs: (T | null)[]): T | undefined => {
    const all = [...new Map(xs.filter((x): x is T => x !== null).map((x) => [JSON.stringify(x), x])).values()];
    return all.length === 1 ? all[0] : undefined;
  };
  const out: PanelText = {};
  // A heading may be on two lines ("LOADING" over "ZONE").
  const joined = { text: lines.map((l) => l.text).join(' '), again: lines.map((l) => l.again).join(' '), confidence: 0 };
  const head = once(lines.map((l) => agreed(l, readHeading))) ?? agreed(joined, readHeading) ?? undefined;
  if (head === 'permit') out.permitZone = true; else if (head) out.control = head;
  const times = once(lines.map((l) => agreed(l, readTimes)));
  if (times) Object.assign(out, times);
  const dayLines = lines.map((l) => agreed(l, readDays));
  const days = once(dayLines);
  if (days && lines.every((l, i) => dayLines[i] || !aboutDays(l))) out.days = days;
  const limits = lines.map((l) => agreed(l, (s) => readLimit(s, l.fraction))).filter((x) => !!x);
  const minutes = [...new Set(limits.map((x) => x.minutes))];
  if (minutes.length === 1) {
    out.minutes = minutes[0]!;
    // "¼P" over "15 MINUTE" is one limit.
    const code = limits.find((x) => x.code)?.code;
    if (code) out.code = code;
  }
  const paid = once(lines.map((l) => agreed(l, (s) => { const w = squash(s).replace(/[^A-Z]/g, ''); return close(w, 'TICKET') ? 'ticket' as const : close(w, 'METER') ? 'meter' as const : null; })));
  if (paid) out.paid = paid;
  if (lines.some((l) => agreed(l, (s) => squash(s) === 'ONLY'))) out.only = true;
  return out;
}

/** One restriction as the sign shows it. Every field left out could not be read for certain. */
export interface SignReading {
  /** `limit`: a time limit (`code`, `minutes`); `permit`: a permit zone; otherwise a sign's control. */
  kind?: 'limit' | 'permit' | UntimedControl['control'];
  code?: string;
  minutes?: number;
  days?: Weekday[];
  startTime?: string;
  endTime?: string;
  paid?: 'ticket' | 'meter';
  /** A green sign: one that permits parking, for a time or to some. */
  green?: boolean;
  arrow: 'left' | 'right' | 'both';
}

/** A panel's symbol, colour and words as one restriction; null when it says nothing about parking. */
export function readingOf(p: { arrow: SignReading['arrow']; ink: string; symbol?: string; wheelchair?: boolean }, t: PanelText): SignReading | null {
  const kinds = new Set<NonNullable<SignReading['kind']>>();
  if (p.symbol === 'no_stopping' || p.symbol === 'no_parking') kinds.add(p.symbol);
  if (t.control) kinds.add(t.control);
  if (t.permitZone) kinds.add('permit');
  // A blue square alone may be anything: the sign also says ONLY.
  if (p.wheelchair && t.only) kinds.add('accessible');
  // Minutes alone are a time limit only on a green sign: in red they belong to a zone whose name was not read.
  if (!kinds.size && p.symbol !== 'unclear' && (t.code || (t.minutes && p.ink === 'green'))) kinds.add('limit');
  const kind = kinds.size === 1 ? [...kinds][0] : undefined;
  const { control: _c, permitZone: _p, only: _o, code, paid, ...rest } = t;
  // "Ticket machine" with an arrow says where the machine is.
  if (!kind && !code && !rest.minutes && !rest.days && !rest.startTime) return null;
  return { ...(kind ? { kind } : {}), ...rest, ...(kind === 'limit' && code ? { code } : {}), ...(kind === 'limit' && paid ? { paid } : {}), ...(p.ink === 'green' ? { green: true } : {}), arrow: p.arrow };
}
