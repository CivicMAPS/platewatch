/**
 * Field captures: placemarks recorded on site with a mapping app (Avenza PDF Maps exports CSV,
 * KML and KMZ), one per sign or meter, with a free-text description typed by the surveyor:
 *
 *   RD SEGMENT ID 229426 RPA-8 PEA-4 LORNE STREET from ST Kilda Rd to Queens Ln MELBOURNE 3004
 *   South side PayStay 33882220 Meter ID LNP2 2P TICKET / Mon-Fri / 0800-1800
 *
 * Each capture becomes one row in the timed-segments template's terms, so the rest of the
 * import works exactly as for that template. Nothing is guessed: a side that was not recorded
 * is left as "both" with a note, a capture without a sign is a placeholder, and a capture
 * without a street is reported, not imported. Captures that repeat the same sign on the same
 * kerb (start and end of a zone) give one row, whose section runs between them (owner 27/12/2026).
 */
import { distanceToPoints } from './segmentPosition';
import type { KerbSection, SectionPoint } from './types';

export interface FieldCapture {
  /** Line in the CSV, or placemark number in a KML file (1-based). */
  line: number;
  title: string;
  date: string;
  lat: number | null;
  lng: number | null;
  description: string;
  photos: string[];
}

/** Row keys as the timed-segments importer names them (after its column aliases). */
export type CaptureRow = Record<string, string>;

export interface CaptureParse {
  row: CaptureRow | null;
  /** Why the capture cannot be imported (row is null). */
  problem?: string;
  /** "Field capture "<title>" <date> at <lat>, <lng>; photos …." */
  source?: string;
}

const STREET_TYPES: Record<string, string> = {
  st: 'Street', rd: 'Road', ln: 'Lane', la: 'Lane', av: 'Avenue', ave: 'Avenue', pde: 'Parade', pl: 'Place', ct: 'Court', cres: 'Crescent',
  cr: 'Crescent', dr: 'Drive', gr: 'Grove', hwy: 'Highway', tce: 'Terrace', bvd: 'Boulevard', blvd: 'Boulevard', cl: 'Close', sq: 'Square', wy: 'Way',
};

/** "ST Kilda Rd" → "St Kilda Road", "LORNE STREET" → "Lorne Street", "argyle-st" → "Argyle Street". */
export function streetName(input: string): string {
  const words = input.replace(/[-_]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  return words
    .map((w, i) => {
      const lower = w.toLowerCase();
      // A street type only as the last word: "St Kilda" keeps its Saint.
      if (i === words.length - 1 && i > 0 && STREET_TYPES[lower]) return STREET_TYPES[lower];
      return lower.replace(/^./, (c) => c.toUpperCase());
    })
    .join(' ');
}

/** "2P", "1/2P TICKET", "P10"; or "P TICKET", paid parking with no time limit (owner 28/12/2026). */
const SIGN = /\b(\d+\/\d+P|\d+(?:\.\d+)?P|P\d+)\b(?:\s+(TICKET|METER))?|\bP\s+(TICKET|METER)\b/i;
const signCode = (m: RegExpExecArray): string => m[1]?.toUpperCase() ?? `P ${m[3]!.toLowerCase().replace(/^./, (c) => c.toUpperCase())}`;
const PERMIT_ZONE = /\bPERMIT\s+ZONE\b/i;
const DAY = '(?:MON|TUE|WED|THU|FRI|SAT|SUN)[A-Z]*';
const DAY_ITEM = `${DAY}(?:\\s*(?:-|–|to)\\s*${DAY})?`;
/** The whole day expression: "Mon-Fri", "Mon-Fri,Sat", "Mon, Wed & Fri". */
const DAYS = new RegExp(`\\b(${DAY_ITEM}(?:\\s*(?:,|&|\\band\\b)\\s*${DAY_ITEM})*)\\b`, 'i');
/** Full street types too, to find where an all-caps cross street ends and its suburb begins. */
const STREET_TYPE_WORDS = new Set([...Object.keys(STREET_TYPES), ...Object.values(STREET_TYPES).map((t) => t.toLowerCase())]);

/**
 * "QUEENS LANE MELBOURNE 3004" → to "QUEENS LANE", locality "MELBOURNE". The cross street ends at
 * its first street-type word; without one, the locality is the trailing all-caps words, leaving
 * the cross street at least one word.
 */
function splitLocality(to: string): { to: string; locality: string } {
  const m = /^(.*?)[\s,]+(?:VIC\s+)?(3\d{3})$/i.exec(to.trim());
  if (!m) return { to: to.trim(), locality: '' };
  const words = m[1]!.split(/[\s,]+/);
  let end = -1;
  // Not the first word: "ST KILDA" is Saint; nor a later one: "Godfrey Av ST KILDA EAST".
  for (let i = 1; i < words.length - 1 && end < 0; i++) if (STREET_TYPE_WORDS.has(words[i]!.toLowerCase())) end = i;
  if (end < 0) {
    end = words.length - 1;
    while (end > 0 && /^[A-Z]{3,}$/.test(words[end]!)) end--;
  }
  return { to: words.slice(0, end + 1).join(' '), locality: words.slice(end + 1).join(' ') };
}
const SIDE = /\b(north|south|east|west)(?:ern)?\s+side\b/i;

/** Zones and signs surveyors name in words or codes, in the capture's text or its name ("LZ15", "TAXI ZONE"). */
const ZONES: readonly (readonly [RegExp, string, string])[] = [
  [/\b(?:LOADING\s+ZONE|LZ)(?![A-Z])/i, 'loading_zone', 'Loading zone'],
  [/\bBUS\s+(?:ZONE|STOP)\b/i, 'bus_zone', 'Bus zone'],
  [/\bTAXI\s+ZONE\b/i, 'taxi_zone', 'Taxi zone'],
  [/\bWORKS?\s+ZONE\b/i, 'works_zone', 'Works zone'],
  [/\bMAIL\s+ZONE\b/i, 'other', 'Mail zone'],
  [/\b(?:(\d+(?:\/\d+)?P)\s+)?(?:DISAB(?:LED|ILITY)|DISBALED|ACCESSIBLE)(?:\s+(?:PARKING|P))?(?:\s+ONLY)?\b/i, 'accessible', 'Disabled parking'],
  [/\bNO\s+STOPPING\b/i, 'no_stopping', 'No Stopping'],
  [/\bNO\s+PARKING\b/i, 'no_parking', 'No Parking'],
  [/\bCLEARWAY\b/i, 'clearway', 'Clearway'],
];
/** A time in words: "10 MIN", "1 HOUR", "1/2 HOUR", "1 1/2 HOURS", "1 HOUR 30M", "7M". Not the end of a longer number or range. */
const DURATION = /(?<![\d/.,]|\d:|\d\s?[-–]\s?)(\d{1,3}(?:\.\d+)?|(?:\d\s+)?[1-3]\/[2-4])\s*(?:(H(?:OURS?|RS?)?)(?:\s*(?:AND\s+)?(\d{1,2})\s*(?:MINUTES?|MINS?|M)\b)?|MINUTES?|MINS?|M)\b/i;
function durationMinutes(m: RegExpExecArray): number {
  const n = m[1]!.split(/\s+/).reduce((sum, x) => { const [a, b] = x.split('/').map(Number); return sum + a! / (b || 1); }, 0);
  return Math.round(n * (m[2] ? 60 : 1)) + Number(m[3] ?? 0);
}
/** From one clock time to another: "0800-1800 HRS", "08:00 to 18:00", "8AM-6PM", "8-6". Not "5-10 MIN". */
const CLOCKS = /\b\d{1,2}[:.]?\d{2}\s*(?:[AP]M)?\s*(?:-|–|to)\s*\d{1,2}[:.]?\d{2}\s*(?:[AP]M\b)?(?:\s*H(?:OURS|RS)?\b)?|\b\d{1,2}(?:[:.]?\d{2})?\s*(?:[AP]M)?\s*(?:-|–|to)\s*\d{1,2}(?:[:.]?\d{2})?\s*(?:[AP]M)?\b(?!\s*(?:M(?:IN(?:UTE)?S?)?|H(?:OURS?|RS?)?)\b|[\d/.:])/gi;
/** One range of CLOCKS, its two times apart. */
const RANGE = /^(\d{1,2}?)(?:[:.]?(\d{2}))?\s*([AP]M)?\s*(?:-|–|to)\s*(\d{1,2}?)(?:[:.]?(\d{2}))?\s*([AP]M)?(?:\s*H(?:OURS|RS)?)?$/i;
/** A clock time that is no part of a range that was read: "8AM", "8:30", "NOON". */
const CLOCK = /\b\d{1,2}(?:[:.]?\d{2})?\s*(?:[AP]M\b|A\s*(?:[-–]|to\s+\d))|\b\d{1,2}[:.]\d{2}\b|\b(?:NOON|MIDDAY|MIDNIGHT)\b/i;

/** A range as 24-hour times; null when it can be read more than one way ("8-6", "8-6PM", "9:30-4:30"). */
function clockRange(said: string): { start: string; end: string } | null {
  const m = RANGE.exec(said.trim());
  if (!m) return null;
  const at = (h: string, min: string | undefined, half: string | undefined): number | null => {
    const hour = Number(h);
    const mins = Number(min ?? 0);
    if (mins > 59 || hour > 24 || (hour === 24 && mins)) return null;
    if (!half) return hour * 60 + mins;
    if (hour > 12) return /p/i.test(half) && hour < 24 ? hour * 60 + mins : null;
    if (!hour) return /a/i.test(half) ? mins : null;
    return ((hour % 12) + (/p/i.test(half) ? 12 : 0)) * 60 + mins;
  };
  const a = at(m[1]!, m[2], m[3]);
  const b = at(m[4]!, m[5], m[6]);
  if (a === null || b === null) return null;
  // Without AM or PM, a time is by the 24-hour clock only where it is written so.
  const by24 = (h: string) => h.length === 2 && (h[0] === '0' || Number(h) > 12);
  const minutesGiven = !!m[2] && !!m[5];
  if (!!m[3] !== !!m[6] && !by24(m[3] ? m[4]! : m[1]!)) return null;
  if (!m[3] && !m[6] && !by24(m[4]!) && !(minutesGiven && (by24(m[1]!) || b > a))) return null;
  const text = (t: number) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  return { start: text(a), end: text(b) };
}

/** The hours in `s`, or `unclear` when a time is given that cannot be read. `more`: other hours are given too. `counter`: "1-2" can only count pins. */
function hoursIn(s: string): { hours: { start: string; end: string } | null; unclear: boolean; more: boolean; counter: boolean } {
  const said = s.match(CLOCKS) ?? [];
  const read = said.map(clockRange);
  const hours = read.find((x) => x !== null) ?? null;
  const others = s.replace(CLOCKS, ' ');
  // Beside days, any number of three or four digits is a time ("MON-FRI 0800 1800").
  const dated = s.search(DAY_NAMES) >= 0 || EVERY_DAY.test(s);
  const single = CLOCK.test(others) || (dated && /\b\d{3,4}\b/.test(others));
  const more = !!hours && (single || read.some((x) => x?.start !== hours.start || x.end !== hours.end));
  return { hours, unclear: !hours && (said.length > 0 || single), more, counter: !single && !dated && said.every((x) => { const m = /^(\d)\s*[-–]\s*(\d)$/.exec(x); return !!m && m[1]! < m[2]! && Number(m[2]) <= 5; }) };
}
/** A time without a colon where the address is: "Example Pde 0800 1800". */
const CLOCK_LIKE = /\b(?:[01]\d|2[0-4])[0-5]\d\b/;
const TIME_WORD = /(?<![A-Z])(?:HOURS?|HRS?|MINUTES?|MINS?)\b|\d\s*M\b/i;
/** A number straight after a sign's name is its minutes when it is joined to it ("LZ15"), or a multiple of 5 with nothing else it could count ("5 BAYS", "8 AM"). */
const JOINED = /^(\d{1,3})(?![\d:./])(?:\s*M\b)?/i;
const ALONE = /^\s*:?\s*(\d{1,3})(?!\d|[:./]\d|\s*(?:-|–|to\b)\s*\d)(?:\s*M\b)?(?=\s*(?:$|[#,;/()·\d]|(?:MON|TUE|WED|THU|FRI|SAT|SUN|ALL|EVERY|AT|NORTH|SOUTH|EAST|WEST|START|END|MAX)))/i;
/** Fractions as typed or as one character ("1½", "1 / 2") in one form: "1 1/2", "1/2". */
const plainFractions = (s: string) => s
  .replace(/[\u00BC-\u00BE\u2150-\u215E]/g, (c) => ` ${c.normalize('NFKD').replace('\u2044', '/')}`)
  .replace(/(?<![\d.:/–-])([1-3])\s*[/\u2044]\s*([2-4])(?!\d)/g, (all, a: string, b: string) => (a < b ? `${a}/${b}` : all));

/**
 * The time a sign gives in `s`, whose name ends at `after` (null: the name is not here). `cut` is
 * where it is written. `unclear`: a time is given that is not read whole, so no number of it is used.
 */
function timeOnSign(s: string, after: number | null, inName = false): { minutes: number; said: string; unclear: boolean; cut: [number, number][] } {
  const hide = (t: string, from: number, to: number) => t.slice(0, from) + '#'.repeat(to - from) + t.slice(to);
  let rest = s.replace(CLOCKS, (x) => '#'.repeat(x.length));
  const cut: [number, number][] = [];
  const long = DURATION.exec(rest);
  if (long) {
    cut.push([long.index, long.index + long[0].length]);
    rest = hide(rest, ...cut[0]!);
  }
  const next = after === null ? '' : rest.slice(after);
  const joined = JOINED.exec(next);
  const short = joined ?? ALONE.exec(next);
  const n = short && (joined || Number(short[1]) % 5 === 0) ? Number(short[1]) : 0;
  if (short) cut.push([after!, after! + short[0].length]);
  // Another number after the name is not explained; a capture's name can end by counting pins ("LOADING ZONE 2").
  const odd = !long && !!short && !n && !(inName && /^\s*(?:START|END)?\s*$/i.test(next.slice(short[0].length)));
  // Nor is one straight after the time ("1 HOUR 30X").
  const over = long && /^\s*(?:AND\s+)?\d{1,3}(?!\d|[:./]\d|\s*(?:BAYS?|SPACES?|CARS?|VEHICLES?|P|[AP]M?)\b)(.*)/i.exec(rest.slice(long.index + long[0].length));
  const minutes = long ? durationMinutes(long) : n;
  return { minutes, said: long?.[0] ?? '', unclear: odd || (!!over && !(inName && !over[1]!.trim())) || TIME_WORD.test(rest) || (!!long && n > 0 && n !== minutes) || minutes > 240, cut };
}
/** Whole day names, as a capture's name can hold a street ("Montague"). */
const DAY_NAME = '(?:MON|TUES?|WED|THU|THURS?|FRI|SAT|SUN)(?:DAY|SDAY|NESDAY|URDAY)?S?';
const DAY_NAMES = new RegExp(`\\b(${DAY_NAME}(?:\\s*(?:-|–|\\bto\\b|,|&|\\band\\b)\\s*${DAY_NAME})*)\\b`, 'gi');
const EVERY_DAY = /\b(?:ALL|EVERY)\s+DAYS?\b/i;
const ALL_TIMES = /\b(?:AT\s+)?ALL\s+TIMES\b/i;
/** One set of days in one form: "Monday to Friday" is "MON-FRI". */
const daysKey = (s: string) => s.toUpperCase().replace(new RegExp(`\\b${DAY_NAME}\\b`, 'g'), (d) => d.slice(0, 3)).replace(/\s*(?:–|-|\bTO\b)\s*/g, '-').replace(/\s*(?:,|&|\bAND\b)\s*/g, ',').trim();

interface Schedule { days: string; hours: { start: string; end: string } | null; always: boolean; unclear: boolean; many: boolean; given: boolean }

/** The days and hours in `s`: a sign's own text, or a capture's name. `many`: more than the one period a row holds. */
function scheduleIn(s: string, inName: boolean): Schedule {
  const h = hoursIn(s);
  const always = ALL_TIMES.test(s);
  const names = s.match(DAY_NAMES) ?? [];
  const every = EVERY_DAY.test(s);
  const unclear = h.unclear && !(inName && h.counter);
  return {
    days: names[0] ?? (every ? 'All days' : inName ? '' : DAYS.exec(s)?.[1] ?? ''), hours: h.hours, always, unclear,
    many: h.more || new Set(names.map(daysKey)).size + (every ? 1 : 0) > 1 || (always && (!!h.hours || unclear)),
    given: !!h.hours || unclear || names.length > 0 || every || always,
  };
}

/** Numbers beside a sign that are not its times. */
const COUNTS = /\b\d+\s*(?:BAYS?|SPACES?|CARS?|VEHICLES?|DEG(?:REES?)?)\b|\b(?:BAYS?|AREAS?|PERMITS?|RPA|PEA|EASY\s*PARK|PHOTOS?)\s*:?\s*\d+[A-Z]?(?:\s*-\s*\d+)?\b/gi;
/** Something of a sign's days or hours that was not read: a number, or words that limit them. */
const notRead = (own: string): boolean => /\d|\b(?:OTHER\s+TIMES?|UNTIL|TILL?|AFTER|BEFORE|NIGHTS?|SCHOOL)\b/i.test(
  own.replace(CLOCKS, ' ').replace(COUNTS, ' ').replace(DURATION, ' ').replace(new RegExp(SIGN.source, 'gi'), ' '));
/** Where the sign's days or hours start; whole day names only, as "Montague" is a street. */
const SCHEDULE = /\b(?:(?:MON|TUES?|WED|THU|THURS?|FRI|SAT|SUN)(?:(?:DAY|SDAY|NESDAY|URDAY)S?)?|(?:ALL|EVERY)\s+DAYS?|(?:AT\s+)?ALL\s+TIMES|\d{1,2}[:.]?\d{2}\s*(?:-|–|to)\s*\d{1,2}[:.]?\d{2}|\d{1,2}(?:[:.]?\d{2})?\s*(?:[AP]M|A(?=\s*(?:-|–|to)\s*\d))|\d{1,2}[:.]\d{2}|NOON|MIDDAY|MIDNIGHT)\b/i;
/** Bare hours after the address ("Sample Rd 8-6"): not house numbers, which a street follows. */
const BARE_HOURS = /(?<=[A-Z\d]\s)\d{1,2}\s*(?:-|–|to)\s*\d{1,2}(?=\s*(?:$|[/,;]|(?:MON|TUE|WED|THU|FRI|SAT|SUN|ALL|EVERY|AT)))/i;

/** The street and its two cross streets, however the surveyor joined them. Null when they are not all there. */
function placeOf(address: string): [string, string, string] | null {
  const m = /^(.+?)\s+from\s+(.+?)\s+to\s+(.+)$/i.exec(address)
    ?? /^(.+?)\s+between\s+(.+?)\s*(?:\+|&|\band\b|\bto\b)\s*(.+)$/i.exec(address)
    // As PlateWatch names a kerb: "E St Kilda Rd · Argyle St to Farmer St".
    ?? /^(?:[NSEW]\s+)?(.+?)\s+·\s+(.+?)\s+to\s+(.+)$/i.exec(address);
  if (m) return [m[1]!, m[2]!, m[3]!];
  // "YORK STREET Cecil St to Clarendon St": the street ends at its street type.
  const words = address.split(' ');
  const end = words.findIndex((w, i) => i > 0 && STREET_TYPE_WORDS.has(w.toLowerCase()));
  const cross = end > 0 ? /^(.+?)\s+to\s+(.+)$/i.exec(words.slice(end + 1).join(' ')) : null;
  return cross ? [words.slice(0, end + 1).join(' '), cross[1]!, cross[2]!] : null;
}

interface Mark { from: number; to: number; zone: string }

/** Every sign named in `s`, in order. `zone` tells zones and signs in words apart; it is empty for a time sign or permit zone. */
function signsIn(s: string): Mark[] {
  const all = (re: RegExp, zone: string): Mark[] => [...s.matchAll(new RegExp(re.source, 'gi'))].map((m) => ({ from: m.index, to: m.index + m[0].length, zone }));
  const zones = ZONES.flatMap(([re, control, label]) => all(re, `${control}|${label}`));
  const others = [...all(SIGN, ''), ...all(PERMIT_ZONE, ''), ...all(/\bPZ\b/, '')].filter((x) => !zones.some((z) => x.from < z.to && z.from < x.to));
  return [...zones, ...others].sort((x, y) => x.from - y.from);
}

/** One capture in the timed-segments template's terms. */
export function captureToRow(c: FieldCapture): CaptureParse {
  let text = c.description.replace(/\s+/g, ' ').trim();
  const take = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(text);
    if (m) text = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`.replace(/\s+/g, ' ').trim();
    return m;
  };
  const roadSegmentId = take(/\b(?:(?:RD|ROAD)\s+)?S?EGMENT\s+ID\s*[.:]?\s*(\d+)/i)?.[1] ?? '';
  const rpa = take(/\bRPA\s*-?\s*(\d{1,2}[A-Z]?)\b/i)?.[1]?.toUpperCase() ?? '';
  const pea = take(/\bPEA\s*-?\s*(\d+)\b/i)?.[1] ?? '';
  // The PayStay zone; surveyors also name captures after it ("33882250-W", "E-33882246-RYP1").
  const payStayTyped = take(/\bPay\s*Stay\s*:?\s*(\d{6,})/i)?.[1] ?? '';
  const payStayTitle = payStayTyped ? '' : (/(?:^|[^\d])(\d{8,12})(?![\d])/.exec(c.title)?.[1] ?? '');
  const payStay = payStayTyped || payStayTitle;
  const meter = take(/\bMeter\s+ID\s*[:=-]?\s*([A-Z0-9]+)\b/i)?.[1]?.toUpperCase() ?? '';
  const side = take(SIDE)?.[1]?.toLowerCase() ?? '';
  // Which pin of the zone this is, and the bay it stands at: not part of the address.
  take(/\b(?:START|END)\s+(?:OF\s+)?RESTRICTIONS?\b/i);
  take(/\b(?:NORTH|SOUTH|EAST|WEST)(?:ERN)?\s+END\b/i);
  take(/\bBAY\s+\d+\b/i);
  const spaced = (s: string) => plainFractions(s).replace(/\bWEEKDAYS?\b|\bM\s*[-–]\s*F\b/gi, 'MON–FRI').replace(/\bWEEKENDS?\b/gi, 'SAT–SUN').replace(/(\d\s*[AP])\.\s?M\b\.?/gi, '$1M').replace(/(\d\s*(?:[AP]M)?)\s*\b(?:UNTIL|TILL?|THRU|THROUGH)\s+(?=\d)/gi, '$1–').replace(/\b(\d{1,2}(?:\/\d)?)\s+P\b/gi, '$1P').replace(/\s+/g, ' ').trim();
  text = spaced(text);
  // Between numbers a dash stays: it can be a time range.
  const title = spaced(c.title.replace(/(\d(?:\s*[AP]\.?M\.?)?)\s*[-–]\s*(?=\d)/gi, '$1–').replace(new RegExp(`\\b(${DAY_NAME}|M)\\s*-\\s*(?=(?:${DAY_NAME}|F)\\b)`, 'gi'), '$1–').replace(/[_-]+/g, ' '));

  // A zone by name: in the text first, else what the capture is called.
  const zoneIn = (s: string) => {
    // The one written first.
    const found = ZONES.flatMap(([re, control, label]) => {
      const m = re.exec(s);
      const n = m?.[1]?.toUpperCase() ?? '';
      return m ? [{ control, label, sign: control === 'accessible' && n ? `${n} ${label.toLowerCase()}` : label, from: m.index, to: m.index + m[0].length }] : [];
    });
    return found.sort((x, y) => x.from - y.from)[0] ?? null;
  };
  const inText = zoneIn(text);
  const inTitle = zoneIn(title);
  const zone = inText ?? (SIGN.test(text) || PERMIT_ZONE.test(text) ? null : inTitle);
  // With more than one sign in the text, only what is written from this one to the next is its own.
  const marks = signsIn(text);
  const mine = inText ? marks.find((x) => x.zone === `${inText.control}|${inText.label}`) : marks.find((x) => SIGN.test(text.slice(x.from, x.to)));
  const after = mine && marks.find((x) => x.from > mine.from && (!mine.zone || x.zone !== mine.zone));
  const several = !!mine && (!!after || marks[0] !== mine);
  const part = several ? { from: mine.from, to: after?.from ?? text.length } : null;
  const partText = part ? text.slice(part.from, part.to) : '';
  const rest = part ? [text.slice(marks[0]!.from, part.from), text.slice(part.to)].map((x) => x.trim()).filter(Boolean).join(' ') : '';
  // The capture's name gives what the description leaves out, unless it names another sign.
  const signTyped = zone ? null : SIGN.exec(text);
  const namesOurs = (m: Mark) => (zone ? m.zone === `${zone.control}|${zone.label}` : !m.zone && signCode(SIGN.exec(title.slice(m.from, m.to)) ?? signTyped!) === (signTyped ? signCode(signTyped) : ''));
  const inName = signTyped || zone ? signsIn(title) : [];
  const sameSign = inName.every(namesOurs);
  // The time on the zone's sign: No Parking and loading zones run by it; on any other sign it is told of.
  let minutes = 0;
  let lasts = '';
  if (zone) {
    const typed = timeOnSign(part ? text.slice(0, marks[0]!.from) + ' '.repeat(part.from - marks[0]!.from) + partText : text, inText ? inText.to : null);
    const named = sameSign ? timeOnSign(title, inTitle ? inTitle.to : null, true) : null;
    // The name has this sign and another: whose time it gives is not clear.
    const mixed = !sameSign && !typed.minutes && inName.some(namesOurs) && timeOnSign(title, inName.find(namesOurs)!.to, true).minutes > 0;
    // Neither the name nor its time is part of the address.
    const out = [...(inText ? [[inText.from, inText.to] as [number, number]] : []), ...typed.cut].sort((x, y) => y[0] - x[0]);
    for (const [from, to] of out) text = `${text.slice(0, from)} ${text.slice(to)}`;
    text = text.replace(/\s+/g, ' ').trim();
    minutes = typed.minutes || named?.minutes || 0;
    lasts = typed.said || named?.said || '';
    if (zone.control === 'loading_zone' || zone.control === 'no_parking') {
      if (typed.unclear || named?.unclear || mixed) return { row: null, problem: `${c.title}: the time on the ${zone.label} sign is not clear. Not imported: check the sign.` };
      if (named?.minutes && typed.minutes && named.minutes !== typed.minutes) return { row: null, problem: `${c.title}: the name says ${named.minutes} minutes and the description ${typed.minutes}. Not imported: check the sign.` };
    }
    if (zone.control === 'loading_zone' && minutes) zone.sign = `LZ${minutes}`;
  }

  // The sign: the rest of the text from the first sign code (or PERMIT ZONE), days or hours.
  const signAt = [SIGN, PERMIT_ZONE, SCHEDULE, BARE_HOURS, ...ZONES.map(([re]) => re)].map((re) => re.exec(text)?.index).filter((i): i is number => i !== undefined);
  const cut = signAt.length ? Math.min(...signAt) : text.length;
  const address = text.slice(0, cut).replace(/\s+/g, ' ').replace(/^[\s/,.-]+|[\s/,.-]+$/g, '');
  const signText = text.slice(cut).trim();

  // "LORNE STREET from ST Kilda Rd to Queens Ln", else the title ("odessa-st_from_argyle-st_to_alma-rd").
  const streetInTitle = /^(.+?)[\s_]+from[\s_]+(.+?)[\s_]+to[\s_]+(.+)$/i.exec(c.title.trim());
  const where = placeOf(address) ?? (streetInTitle ? [streetInTitle[1]!, streetInTitle[2]!, streetInTitle[3]!] as const : null);
  if (!where) return { row: null, problem: `${c.title}: street and cross streets not recorded ("<street> from <street> to <street>").` };

  const place = splitLocality(where[2]);
  const source = `Field capture "${c.title}"${c.date ? ` ${c.date}` : ''}${c.lat !== null && c.lng !== null ? ` at ${c.lat.toFixed(6)}, ${c.lng.toFixed(6)}` : ''}${c.photos.length ? `; photos ${c.photos.join(', ')}` : ''}.`;
  const notes = [source];
  if (payStayTitle) notes.push(`PayStay zone ${payStayTitle} from the capture's name.`);
  if (!side) notes.push('Side not recorded: check on site.');
  if (zone && lasts && zone.control !== 'no_parking' && zone.control !== 'loading_zone') notes.push(`Also on the sign, not imported: ${lasts}.`);
  const row: CaptureRow = {
    road_segment_id: roadSegmentId,
    patrol_zone: pea,
    street: streetName(where[0]),
    from_street: streetName(where[1]),
    to_street: streetName(place.to),
    suburb: place.locality ? streetName(place.locality) : '',
    side: side || 'both',
    rpa,
    paystay_zones: payStay ? (meter ? `${payStay}:${meter}` : payStay) : '',
    meter_ids: !payStay && meter ? meter : '',
  };

  const sign = zone ? null : SIGN.exec(signText);
  if (!zone && !sign && (PERMIT_ZONE.test(signText) || (!signText && /^\s*(?:RPA\s*\d+[A-Z]?\s+)?PZ\s*$/i.test(title)))) {
    Object.assign(row, { restrictions_status: 'supplied', control: 'permit_zone', sign: 'PZ', ...(rpa ? { exceptions: `Permit Area ${rpa}` } : {}) });
  } else if (zone || sign) {
    // Only this sign's own days and hours; a second sign on the pole is told of, not mixed in.
    // A sign named first has the address after it, whose street can look like a day ("Montague").
    const starts = [SCHEDULE, BARE_HOURS].map((re) => partText.search(re)).filter((i) => i >= 0);
    const own = !part ? signText : starts.length ? partText.slice(Math.min(...starts)) : '';
    if (rest) notes.push(`Also on the sign, not imported: ${rest}.`);
    const signName = zone ? zone.label : signCode(sign!);
    const held = (why: string): CaptureParse => ({ row: null, problem: `${c.title}: ${why}` });
    const typed = scheduleIn(own, false);
    const named = scheduleIn(streetInTitle ? '' : title, true);
    // One row holds one period: a second one ("0700-0900 & 1600-1800", "MON-FRI 0800-1800 SAT ALL TIMES") is never dropped without a word.
    if (typed.many || (sameSign && named.many)) return held(`the ${signName} sign has more than one period. Not imported: enter its days and hours on the kerb.`);
    // Never all day, nor other hours, because something on the sign could not be read.
    if ((typed.unclear && !typed.hours) || notRead(own) || CLOCK_LIKE.test(address)) return held(`the days or hours on the ${signName} sign are not clear. Not imported: check the sign, and give them as MON-FRI 0800-1800 or 8AM-6PM.`);
    const whole = typed.always || (!!typed.days && !!typed.hours);
    if (sameSign) {
      if (!typed.always && !typed.hours && named.unclear) return held(`the hours on the ${signName} sign are not clear. Not imported: check the sign, and give them as 0800-1800 or 8AM-6PM.`);
      const when = (x: Schedule) => (x.always ? 'all' : x.hours ? `${x.hours.start}-${x.hours.end}` : '');
      const on = (x: Schedule) => daysKey(x.days || (x.always ? 'All days' : ''));
      const differ = (a: string, b: string) => !!a && !!b && a !== b;
      if (differ(when(typed), when(named)) || differ(on(typed), on(named))) return held(`the name and the description give different days or hours for the ${signName} sign. Not imported: check the sign.`);
    } else if (named.given && !whole) return held(`the name has another sign, and the days and hours of the ${signName} sign are not clear. Not imported: check the sign.`);
    const always = typed.always || (sameSign && named.always);
    const days = typed.days || (sameSign ? named.days : '');
    const t = always ? null : typed.hours ?? (sameSign ? named.hours : null);
    // Days or hours written for another sign are never this one's, nor does it apply at all times without them.
    if (part && !always && (!days || !t) && (SCHEDULE.test(rest) || BARE_HOURS.test(rest))) return held(`more than one sign, and the days and hours of the ${signName} sign are not clear. Not imported: check the sign.`);
    const kind = (sign?.[2] ?? sign?.[3])?.toLowerCase();
    Object.assign(row, {
      restrictions_status: 'supplied',
      control: zone ? zone.control : kind === 'ticket' ? 'ticket' : kind === 'meter' ? 'metered' : 'time_limit',
      sign: zone ? zone.sign : signCode(sign!),
      ...(zone?.control === 'no_parking' && minutes ? { minutes: String(minutes) } : {}),
      days: days.replace(/–/g, '-').replace(/\s+/g, ' ').trim(),
      start: t?.start ?? '',
      end: t?.end ?? '',
    });
    if (!days || (!t && !always)) notes.push('Days or hours not recorded: the sign applies at all times until they are entered.');
  } else {
    row.restrictions_status = 'pending_field_capture';
    notes.push('No sign recorded.');
  }
  row.notes = notes.join(' ');
  return { row, source };
}

/** Two pins closer than this are the same place recorded twice, not two ends. */
const SAME_PLACE_M = 3;

/**
 * A sign's pins as a section: the two furthest apart are A and B (A is the one recorded first); one
 * place alone is A. The file holds no accuracy, so none is given.
 */
export function pinsToSection(captures: readonly FieldCapture[]): KerbSection | undefined {
  const pins = captures.flatMap((c) => {
    if (c.lat === null || c.lng === null || !Number.isFinite(c.lat) || !Number.isFinite(c.lng) || (c.lat === 0 && c.lng === 0)) return [];
    const at = Date.parse(c.date);
    return [{ lat: c.lat, lng: c.lng, source: 'avenza' as const, ...(Number.isFinite(at) ? { at } : {}) }];
  });
  if (!pins.length) return undefined;
  let ends: [SectionPoint, SectionPoint] | null = null;
  let most = SAME_PLACE_M;
  pins.forEach((p, i) => {
    for (const q of pins.slice(i + 1)) {
      const d = distanceToPoints(p, [q]);
      if (d > most) { most = d; ends = (q.at ?? 0) < (p.at ?? 0) ? [q, p] : [p, q]; }
    }
  });
  return ends ? { a: ends[0], b: ends[1] } : { a: pins[0]! };
}

/** The kerb as captured: its street, cross streets in either order, and side. */
function captureKerb(r: CaptureRow): string {
  const a = r.from_street!.toLowerCase();
  const b = r.to_street!.toLowerCase();
  return [r.street!.toLowerCase(), a < b ? `${a}|${b}` : `${b}|${a}`, r.side].join('::');
}

/** The same sign on the same kerb: captures at the start and end of a zone give one row. */
export const captureKey = (r: CaptureRow): string =>
  [captureKerb(r), r.restrictions_status, r.control ?? '', r.sign ?? '', r.minutes ?? '', r.days ?? '', r.start ?? '', r.end ?? '', r.paystay_zones, r.meter_ids].join('::');

/** Said of a capture that does not record which of two roads of the same name it is on. */
export const UNCLEAR_ROAD = '?';

/**
 * Two roads can have the same street, cross streets and side. Captures there are told apart by road
 * segment ID, else by suburb: '' when there is one road, else which one.
 */
export function captureRoads(rows: readonly CaptureRow[]): string[] {
  const kerbs = new Map<string, CaptureRow[]>();
  for (const r of rows) kerbs.set(captureKerb(r), [...(kerbs.get(captureKerb(r)) ?? []), r]);
  const several = (on: readonly CaptureRow[], field: string) => new Set(on.map((r) => r[field]?.toLowerCase()).filter(Boolean)).size > 1;
  return rows.map((r) => {
    const on = kerbs.get(captureKerb(r))!;
    const field = several(on, 'road_segment_id') ? 'road_segment_id' : on.every((x) => x.road_segment_id) || !several(on, 'suburb') ? null : 'suburb';
    return field ? r[field]?.toLowerCase() || UNCLEAR_ROAD : '';
  });
}

/* ───────────────────────────── Readers ───────────────────────────── */

/** Is this CSV header (lower-cased, aliased) a field-capture export? */
export const isCaptureHeader = (header: readonly string[]) => header.includes('title') && header.includes('description') && header.includes('lat') && header.includes('lng');

export function capturesFromCsvRows(rows: readonly { line: number; row: Record<string, string> }[]): FieldCapture[] {
  return rows.map(({ line, row }) => ({
    line,
    title: row.title ?? '',
    date: row.date_created ?? '',
    lat: row.lat ? Number(row.lat) : null,
    lng: row.lng ? Number(row.lng) : null,
    description: row.description ?? '',
    photos: [],
  }));
}

const unxml = (s: string) =>
  s
    .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');

export const isKml = (text: string) => /^\s*(?:<\?xml[^>]*>\s*)?<kml[\s>]/i.test(text);

/** Placemarks with a point, from a KML document (as in a KMZ's doc.kml). */
export function capturesFromKml(text: string): FieldCapture[] {
  const out: FieldCapture[] = [];
  let n = 0;
  for (const m of text.matchAll(/<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/gi)) {
    n++;
    const pm = m[1]!;
    const tag = (name: string) => {
      const t = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i').exec(pm);
      return t ? unxml(t[1]!).trim() : '';
    };
    const data = (name: string) => {
      const d = new RegExp(`<(?:SimpleData|Data)\\s+name="${name}"[^>]*>(?:\\s*<value>)?([\\s\\S]*?)(?:</value>\\s*)?</(?:SimpleData|Data)>`, 'i').exec(pm);
      return d ? unxml(d[1]!).trim() : '';
    };
    const [lng, lat] = tag('coordinates').split(',').map((v) => Number(v.trim()));
    const photos = [...data('pdfmaps_photos').matchAll(/src="([^"]+)"/g)].map((p) => p[1]!.replace(/^images\//, ''));
    out.push({
      line: n,
      title: tag('name'),
      date: tag('when'),
      lat: Number.isFinite(lat) ? lat! : null,
      lng: Number.isFinite(lng) ? lng! : null,
      description: data('Description') || tag('description'),
      photos,
    });
  }
  return out;
}
