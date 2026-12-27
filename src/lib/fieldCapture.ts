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

const SIGN = /\b(\d+\/\d+P|\d+(?:\.\d+)?P|P\d+)\b(?:\s+(TICKET|METER))?/i;
const PERMIT_ZONE = /\bPERMIT\s+ZONE\b/i;
const DAY = '(?:MON|TUE|WED|THU|FRI|SAT|SUN)[A-Z]*';
const DAY_ITEM = `${DAY}(?:\\s*(?:-|–|to)\\s*${DAY})?`;
/** The whole day expression: "Mon-Fri", "Mon-Fri,Sat", "Mon, Wed & Fri". */
const DAYS = new RegExp(`\\b(${DAY_ITEM}(?:\\s*(?:,|&|\\band\\b)\\s*${DAY_ITEM})*)\\b`, 'i');
const TIMES = /\b(\d{1,2}):?(\d{2})\s*(?:-|–|to)\s*(\d{1,2}):?(\d{2})\b/;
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

const pad = (h: string, m: string) => `${h.padStart(2, '0')}:${m}`;

/** Zones and signs surveyors name in words or codes, in the capture's text or its name ("LZ15", "TAXI ZONE"). */
const ZONES: readonly (readonly [RegExp, string, string])[] = [
  // A number that opens a time range ("LOADING ZONE 0800-1800"), a fraction or a number of hours is not its minutes.
  [/\b(?:LOADING\s+ZONE|LZ)\s*(?:(?!\d{1,2}:?\d{2}\s+\d{3,4}\b|\d+(?::\d{2})?\s*(?:-|–|to|\/)\s*\d|[\d.]+(?:\s+\d\/\d)?\s*H(?:OURS?|RS?)?\b|\d+\.\d)(\d{1,3})\s*(?:MINUTES?|MINS?|M)?\b)?/i, 'loading_zone', 'LZ'],
  [/\bBUS\s+(?:ZONE|STOP)\b/i, 'bus_zone', 'Bus zone'],
  [/\bTAXI\s+ZONE\b/i, 'taxi_zone', 'Taxi zone'],
  [/\bWORKS?\s+ZONE\b/i, 'works_zone', 'Works zone'],
  [/\bMAIL\s+ZONE\b/i, 'other', 'Mail zone'],
  [/\b(?:(\d+(?:\/\d+)?P)\s+)?(?:DISAB(?:LED|ILITY)|DISBALED|ACCESSIBLE)(?:\s+(?:PARKING|P))?(?:\s+ONLY)?\b/i, 'accessible', 'Disabled parking'],
  [/\bNO\s+STOPPING\b/i, 'no_stopping', 'No Stopping'],
  [/\bNO\s+PARKING\b/i, 'no_parking', 'No Parking'],
  [/\bCLEARWAY\b/i, 'clearway', 'Clearway'],
];
/** A time in words: "10 MIN", "1 HOUR", "1/2 HOUR", "1 HOUR 30 MIN". */
const DURATION = /(?<![\d/.:])(\d{1,3}(?:\.\d+)?|(?:\d\s+)?\d\/\d)\s*(?:(H(?:OURS?|RS?)?)(?:\s*(?:AND\s+)?(\d{1,2})\s*(?:MINUTES?|MINS?))?|MINUTES?|MINS?)\b/i;
function durationMinutes(m: RegExpExecArray): number {
  const n = m[1]!.split(/\s+/).reduce((sum, x) => { const [a, b] = x.split('/').map(Number); return sum + a! / (b || 1); }, 0);
  return Math.round(n * (m[2] ? 60 : 1)) + Number(m[3] ?? 0);
}
const EVERY_DAY = /\b(?:ALL|EVERY)\s+DAYS?\b/i;
const ALL_TIMES = /\b(?:AT\s+)?ALL\s+TIMES\b/i;
/** Where the sign's days or hours start; whole day names only, as "Montague" is a street. */
const SCHEDULE = /\b(?:(?:MON|TUES?|WED|THU|THURS?|FRI|SAT|SUN)(?:(?:DAY|SDAY|NESDAY|URDAY)S?)?|(?:ALL|EVERY)\s+DAYS?|\d{1,2}:?\d{2}\s*(?:-|–|to)\s*\d{1,2}:?\d{2})\b/i;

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
  const spaced = (s: string) => s.replace(/\b(\d{1,2}(?:\/\d)?)\s+P\b/gi, '$1P');
  text = spaced(text);
  const title = spaced(c.title.replace(/[_-]+/g, ' '));

  // A zone by name: in the text first, else what the capture is called.
  const zoneIn = (find: (re: RegExp) => RegExpExecArray | null) => {
    for (const [re, control, label] of ZONES) {
      const m = find(re);
      if (!m) continue;
      const n = m[1]?.toUpperCase() ?? '';
      return { control, label, sign: control === 'accessible' && n ? `${n} ${label.toLowerCase()}` : control === 'loading_zone' ? 'Loading zone' : label, minutes: control === 'loading_zone' ? Number(n) : 0 };
    }
    return null;
  };
  const inText = zoneIn(take);
  const inTitle = zoneIn((re) => re.exec(title));
  const zone = inText ?? (SIGN.test(text) || PERMIT_ZONE.test(text) ? null : inTitle);
  // The time on the zone's sign: No Parking and loading zones run by it; on any other sign it is told of.
  // The capture's name gives it too, unless it names another sign.
  let minutes = 0;
  let lasts = '';
  if (zone) {
    const typed = take(DURATION);
    const named = inTitle && (inTitle.control !== zone.control || inTitle.label !== zone.label) ? null : DURATION.exec(title);
    const own = inText?.minutes || (typed ? durationMinutes(typed) : 0);
    const byName = inTitle?.control === zone.control && inTitle.minutes || (named ? durationMinutes(named) : 0);
    minutes = own || byName;
    lasts = (typed ?? named)?.[0] ?? '';
    if ((zone.control === 'loading_zone' || zone.control === 'no_parking') && own && byName && own !== byName) {
      return { row: null, problem: `${c.title}: the name says ${byName} minutes and the description ${own}. Not imported: check the sign.` };
    }
    if (zone.control === 'loading_zone' && minutes) zone.sign = `LZ${minutes}`;
  }

  // The sign: the rest of the text from the first sign code (or PERMIT ZONE), days or hours.
  const signAt = [SIGN, PERMIT_ZONE, SCHEDULE, /\bP\s+(?:TICKET|METER)\b/i].map((re) => re.exec(text)?.index).filter((i): i is number => i !== undefined);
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
    const from = sign ? sign.index + sign[0].length : 0;
    const next = SIGN.exec(signText.slice(from));
    const own = next ? signText.slice(0, from + next.index) : signText;
    if (next) notes.push(`Also on the sign, not imported: ${signText.slice(from + next.index)}.`);
    const days = DAYS.exec(own)?.[1] ?? (EVERY_DAY.test(own) ? 'All days' : '');
    const t = TIMES.exec(own);
    const kind = sign?.[2]?.toLowerCase();
    Object.assign(row, {
      restrictions_status: 'supplied',
      control: zone ? zone.control : kind === 'ticket' ? 'ticket' : kind === 'meter' ? 'metered' : 'time_limit',
      sign: zone ? zone.sign : sign![1]!.toUpperCase(),
      ...(zone?.control === 'no_parking' && minutes ? { minutes: String(minutes) } : {}),
      days: days.replace(/\s+/g, ' ').trim(),
      start: t ? pad(t[1]!, t[2]!) : '',
      end: t ? pad(t[3]!, t[4]!) : '',
    });
    if (!days || (!t && !ALL_TIMES.test(own))) notes.push('Days or hours not recorded: the sign applies at all times until they are entered.');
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
