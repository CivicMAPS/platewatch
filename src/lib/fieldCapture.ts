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
 * kerb (start and end of a zone) give one row.
 */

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
 * its last street-type word; without one, the locality is the trailing all-caps words, leaving
 * the cross street at least one word.
 */
function splitLocality(to: string): { to: string; locality: string } {
  const m = /^(.*?)\s+(3\d{3})$/.exec(to.trim());
  if (!m) return { to: to.trim(), locality: '' };
  const words = m[1]!.split(/\s+/);
  let end = -1;
  // Not the first word: "ST KILDA" is Saint.
  for (let i = words.length - 2; i > 0; i--) {
    if (STREET_TYPE_WORDS.has(words[i]!.toLowerCase())) {
      end = i;
      break;
    }
  }
  if (end < 0) {
    end = words.length - 1;
    while (end > 0 && /^[A-Z]{3,}$/.test(words[end]!)) end--;
  }
  return { to: words.slice(0, end + 1).join(' '), locality: words.slice(end + 1).join(' ') };
}
const SIDE = /\b(north|south|east|west)(?:ern)?\s+side\b/i;

const pad = (h: string, m: string) => `${h.padStart(2, '0')}:${m}`;

/** One capture in the timed-segments template's terms. */
export function captureToRow(c: FieldCapture): CaptureParse {
  let text = c.description.replace(/\s+/g, ' ').trim();
  const take = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(text);
    if (m) text = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`.replace(/\s+/g, ' ').trim();
    return m;
  };
  const roadSegmentId = take(/\bRD\s+SEGMENT\s+ID\s*:?\s*(\d+)/i)?.[1] ?? '';
  const rpa = take(/\bRPA\s*-?\s*(\d{1,2}[A-Z]?)\b/i)?.[1]?.toUpperCase() ?? '';
  const pea = take(/\bPEA\s*-?\s*(\d+)\b/i)?.[1] ?? '';
  // The PayStay zone; surveyors also name captures after it ("33882250-W", "E-33882246-RYP1").
  const payStayTyped = take(/\bPay\s*Stay\s*:?\s*(\d{6,})/i)?.[1] ?? '';
  const payStayTitle = payStayTyped ? '' : (/(?:^|[^\d])(\d{8,12})(?![\d])/.exec(c.title)?.[1] ?? '');
  const payStay = payStayTyped || payStayTitle;
  const meter = take(/\bMeter\s+ID\s*[:=-]?\s*([A-Z0-9]+)\b/i)?.[1]?.toUpperCase() ?? '';
  const side = take(SIDE)?.[1]?.toLowerCase() ?? '';

  // The sign: the rest of the text from the first sign code (or PERMIT ZONE).
  const signAt = [SIGN.exec(text)?.index, PERMIT_ZONE.exec(text)?.index].filter((i): i is number => i !== undefined);
  const cut = signAt.length ? Math.min(...signAt) : text.length;
  const address = text.slice(0, cut).replace(/\s+/g, ' ').trim();
  const signText = text.slice(cut).trim();

  // "LORNE STREET from ST Kilda Rd to Queens Ln", else the title ("odessa-st_from_argyle-st_to_alma-rd").
  const where = /^(.+?)\s+from\s+(.+?)\s+to\s+(.+)$/i.exec(address) ?? /^(.+?)[\s_]+from[\s_]+(.+?)[\s_]+to[\s_]+(.+)$/i.exec(c.title.trim());
  if (!where) return { row: null, problem: `${c.title}: street and cross streets not recorded ("<street> from <street> to <street>").` };

  const place = splitLocality(where[3]!);
  const source = `Field capture "${c.title}"${c.date ? ` ${c.date}` : ''}${c.lat !== null && c.lng !== null ? ` at ${c.lat.toFixed(6)}, ${c.lng.toFixed(6)}` : ''}${c.photos.length ? `; photos ${c.photos.join(', ')}` : ''}.`;
  const notes = [source];
  if (payStayTitle) notes.push(`PayStay zone ${payStayTitle} from the capture's name.`);
  if (!side) notes.push('Side not recorded: check on site.');
  const row: CaptureRow = {
    road_segment_id: roadSegmentId,
    patrol_zone: pea,
    street: streetName(where[1]!),
    from_street: streetName(where[2]!),
    to_street: streetName(place.to),
    suburb: place.locality ? streetName(place.locality) : '',
    side: side || 'both',
    rpa,
    paystay_zones: payStay ? (meter ? `${payStay}:${meter}` : payStay) : '',
    meter_ids: !payStay && meter ? meter : '',
  };

  const sign = SIGN.exec(signText);
  if (PERMIT_ZONE.test(signText) && !sign) {
    Object.assign(row, { restrictions_status: 'supplied', control: 'permit_zone', sign: 'PZ', ...(rpa ? { exceptions: `Permit Area ${rpa}` } : {}) });
  } else if (sign) {
    const days = DAYS.exec(signText)?.[1] ?? '';
    const t = TIMES.exec(signText);
    const kind = sign[2]?.toLowerCase();
    Object.assign(row, {
      restrictions_status: 'supplied',
      control: kind === 'ticket' ? 'ticket' : kind === 'meter' ? 'metered' : 'time_limit',
      sign: sign[1]!.toUpperCase(),
      days: days.replace(/\s+/g, ' ').trim(),
      start: t ? pad(t[1]!, t[2]!) : '',
      end: t ? pad(t[3]!, t[4]!) : '',
    });
    if (!days || !t) notes.push('Days or hours not recorded: the sign applies at all times until they are entered.');
  } else {
    row.restrictions_status = 'pending_field_capture';
    notes.push('No sign recorded.');
  }
  row.notes = notes.join(' ');
  return { row, source };
}

/** The same sign on the same kerb: captures at the start and end of a zone give one row. */
export function captureKey(r: CaptureRow): string {
  const a = r.from_street!.toLowerCase();
  const b = r.to_street!.toLowerCase();
  return [r.street!.toLowerCase(), a < b ? `${a}|${b}` : `${b}|${a}`, r.side, r.restrictions_status, r.control ?? '', r.sign ?? '', r.days ?? '', r.start ?? '', r.end ?? '', r.paystay_zones, r.meter_ids].join('::');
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
