/**
 * The street copy of the infringement notice in ZPL for Zebra ZQ mobile printers (owner 09/12/2026:
 * "Bluetooth mobile printer", "Zebra series"). Pure: the record in, the label out. Sized for 4-inch
 * media at 203 dpi by default for existing callers; compact profiles use fixed-pitch fonts.
 *
 * The penalty amount and how to pay, ask for a review or elect to go to court are the council's
 * wording: until the council supplies it the notice says so plainly (NOTICE_TERMS_PENDING), never a
 * made-up amount.
 */
import { layout, type Stationery } from './stationery';
import { abbrevStreet } from './displayText';
import { formatInfringementNumber } from './infringement';
import { SERVICE_LABEL } from './issuance';
import { offenceLabel } from './offence';
import type { IssuedRecord, ServiceMethod } from './types';

export const NOTICE_TERMS_PENDING = 'Penalty amount and how to pay, request a review or have the matter heard in court: TO BE CONFIRMED by the council.';

export interface NoticeOptions {
  councilName: string;
  stock?: Stationery;
  test?: 'calibration' | 'representative' | 'stress' | 'workflow';
  /** Penalty and payment / review / court wording from the council; NOTICE_TERMS_PENDING until supplied. */
  terms?: string;
  /** Print width in dots (832 = 104 mm at 203 dpi). */
  widthDots?: number;
  /** Measured blank-space reservation for preprinted stationery; omit for plain stock. */
  preprintedHeaderDots?: number;
  preprintedFooterDots?: number;
  /** The method actually used at service (it can change from the wizard's choice, e.g. to post). */
  method?: ServiceMethod;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** dd/mm/yyyy hh:mm in the record's own offset (the local time written into the ISO string). */
export function noticeTime(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  if (m) return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}`;
  const d = new Date(iso);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Field data for ^FH: printable ASCII only, with the ZPL control characters hex-escaped. */
function asciiText(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[^\x20-\x7e]/g, '?');
}

export function zplText(s: string): string {
  return asciiText(s)
    .replace(/_/g, '_5F')
    .replace(/\^/g, '_5E')
    .replace(/~/g, '_7E');
}

/** Notice text in the printer's resident ASCII font: typographic quotes and dashes made plain. */
function printable(s: string): string {
  const normalized = s.replace(/\s+/g, ' ').trim().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-');
  if (/[^ -~]/.test(normalized)) throw new Error('Unsupported notice character. Check council wording and printer font.');
  return normalized;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const strs = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const SIDE_LABEL: Record<string, string> = { north: 'North', south: 'South', east: 'East', west: 'West', centre: 'Centre', odd: 'Odd numbers', even: 'Even numbers', both: 'Both sides' };

/**
 * The location as four separate lines (owner 15/12/2026), each printed whole: street, side of
 * street, between streets, and the parking numbers (EP EasyPark area, PS PayStay zone, PA parking
 * area). A line with nothing to say is left out.
 */
export function locationLines(loc: Record<string, unknown>, short = false): string[] {
  // Short form, used only when a line would not otherwise fit: Street → St, Road → Rd (displayText).
  const name = (v: unknown) => (short ? abbrevStreet(str(v)) : str(v));
  const from = name(loc.fromStreet), to = name(loc.toStreet);
  const side = SIDE_LABEL[str(loc.side)] ?? str(loc.side);
  const numbers = [...strs(loc.easyPark).map((n) => `EP ${n}`), ...strs(loc.payStay).map((n) => `PS ${n}`),
    ...(str(loc.parkingArea) ? [`PA ${str(loc.parkingArea)}`] : [])];
  return [
    `Street: ${name(loc.street) || '-'}`,
    ...(side ? [`Side: ${side}`] : []),
    ...(from || to ? [`Between: ${from && to ? `${from} and ${to}` : from || to}`] : []),
    ...(numbers.length ? [`Parking no.: ${numbers.join(' / ')}`] : []),
  ];
}

/** Greedy word wrap to `width` characters. */
export function wrap(s: string, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of s.split(/\s+/).filter(Boolean)) {
    if (!line) line = word;
    else if (line.length + 1 + word.length <= width) line += ` ${word}`;
    else {
      out.push(line);
      line = word;
    }
    while (line.length > width) {
      out.push(line.slice(0, width));
      line = line.slice(width);
    }
  }
  if (line) out.push(line);
  return out;
}

export function noticeZpl(r: IssuedRecord, o: NoticeOptions): string {
  const width = o.widthDots ?? 832;
  if (!Number.isInteger(width) || width < 384 || width > 832) throw new Error('Unsupported print width.');
  const compact = width <= 576;
  const margin = compact ? 16 : 24;
  const header = o.preprintedHeaderDots ?? 0;
  const footer = o.preprintedFooterDots ?? 0;
  if (![header, footer].every(n => Number.isInteger(n) && n >= 0 && n <= 4000)) throw new Error('Invalid stationery clearance.');
  const stock: Stationery = o.stock ?? {
    council: '', id: 'legacy', revision: 1, mediaMm: Math.ceil(width / 8), content: width - margin * 2,
    orientation: 'N', header, footer, x: 0, y: 0, sensor: 'continuous', length: 0, tear: 0, quiet: 20,
    branding: !!header, statutory: false, fields: 'all', overflow: 'reject',
  };
  const { left, top, module, barcodeX } = layout(stock, width);
  const body: string[] = [];
  let y = top;
  const text = (s: string, size = 26) => {
    // D: 18x10 + 2-dot gap; F: 26x13 + 3-dot gap (Zebra font matrices).
    // Use the smaller D font for labels and the full formatted infringement number.
    const small = size <= 22;
    const h = small ? 18 : 26;
    const font = small ? 'DN,18,10' : 'FN,26,13';
    const cols = Math.floor(stock.content / (small ? 12 : 16));
    for (const line of wrap(printable(s), cols)) {
      body.push(`^FO${left},${y}^A${font}^FH^FD${zplText(line)}^FS`);
      y += h + 6;
    }
  };
  /**
   * Lines that never wrap (owner 15/12/2026: street, side, between streets and the parking numbers
   * each stay whole on their own line). All take one font: the full F font when the longest fits,
   * then the smaller D font, then the narrow A font. Failing that, street types are shortened
   * (Street → St). A line that still does not fit is condensed in the scalable font so that it
   * prints whole: the notice is already signed, so it must always print.
   */
  const FONTS = [['FN,26,13', 16, 26], ['DN,18,10', 12, 18], ['AN,18,5', 6, 18]] as const;
  const fontFor = (ts: string[]) => {
    const longest = Math.max(0, ...ts.map((t) => t.length));
    return FONTS.find(([, w]) => longest * w <= stock.content);
  };
  const wholeLines = (full: string[], short: string[]) => {
    const fitting = [full, short].map((ls) => ls.map(printable)).map((ts) => ({ ts, font: fontFor(ts) })).find((c) => c.font);
    if (fitting) {
      const [font, , h] = fitting.font!;
      for (const t of fitting.ts) {
        body.push(`^FO${left},${y}^A${font}^FH^FD${zplText(t)}^FS`);
        y += h + 6;
      }
      return;
    }
    // Scalable font 0, one line in a field block the width of the paper: a glyph is at most about
    // the width given, so `width` dots a character keeps the longest line within the paper.
    const ts = short.map(printable);
    const width = Math.max(1, Math.floor(stock.content / Math.max(...ts.map((t) => t.length))));
    for (const t of ts) {
      body.push(`^FO${left},${y}^A0N,18,${width}^FB${stock.content},1,0,L^FH^FD${zplText(t)}^FS`);
      y += 24;
    }
  };
  const gap = (n = 10) => (y += n);
  const rule = () => {
    body.push(`^FO${left},${y}^GB${stock.content},3,3^FS`);
    y += 14;
  };
  /**
   * Label and value on one line, the value in a column to the right (owner's test print,
   * 15/12/2026: "Rego: TX0449" / "Make: TOYOTA" / "Type: Wagon" / "State: VIC", one to a line).
   * A label and its value share one ^FO y, so a reader of the label sees them as one line.
   */
  const rows = (pairs: [string, string][]) => {
    // The value column starts one character past the longest label in the block.
    const labelDots = (Math.max(...pairs.map(([l]) => l.length)) + 2) * 16;
    const cols = Math.floor((stock.content - labelDots) / 16);
    for (const [label, value] of pairs) {
      body.push(`^FO${left},${y}^AFN,26,13^FH^FD${zplText(printable(`${label}:`))}^FS`);
      for (const line of wrap(printable(value || '-'), cols)) {
        body.push(`^FO${left + labelDots},${y}^AFN,26,13^FH^FD${zplText(line)}^FS`);
        y += 32;
      }
    }
  };
  const field = (label: string, value: string) => {
    text(label.toUpperCase(), 20);
    text(value || '-', compact && label === 'Infringement number' ? 22 : 28);
    gap(4);
  };

  const loc = (r.handoff.location ?? {}) as Record<string, unknown>;
  const v = r.vehicle as Record<string, unknown>;
  const reg = String(v.registration ?? (r.handoff.vehicle as Record<string, unknown> | undefined)?.registration ?? '');
  const method = o.method ?? r.service?.method;

  if (o.test) {
    // Draw the em dash, unavailable in Zebra's resident ASCII font.
    body.push(`^FO${left + 170},${y + 12}^GB26,2,2^FS`);
    text('TEST PRINT');
    text('NOT A VALID INFRINGEMENT', 20);
    if (o.test === 'calibration') {
      text('10 mm square', 20);
      body.push(`^FO${left},${y}^GB80,80,2^FS`, `^FO${left + stock.content - 3},${y}^GB3,80,3^FS`);
      gap(90);
    }
  }
  if (!stock.branding) {
    text(o.councilName, 34);
    text('PARKING INFRINGEMENT NOTICE', 30);
  }
  rule();
  field('Infringement number', formatInfringementNumber(r.number));
  if (!/^\d{20}$/.test(r.number)) throw new Error('A 20-digit infringement number is required.');
  const height = compact ? 70 : 90;
  body.push(`^FO${barcodeX},${y}^BY${module}^BCN,${height},${compact ? 'N' : 'Y'},N,N,N^FD>;${r.number}^FS`);
  y += height + (compact ? 14 : 40);
  field('Date and time of issue', noticeTime(r.issuedAt));
  field('Offence', `${r.offenceCode} - ${offenceLabel(r.offenceCode)}`);
  if (r.offenceAt) {
    // Four different times (owner, 15/12/2026); time to is printed for an overstay only.
    field('Time from', noticeTime(r.timeFrom));
    field('Offence time', noticeTime(r.offenceAt));
    if (r.timeTo) field('Time to', noticeTime(r.timeTo));
  } else field('Observed', `from ${noticeTime(r.timeFrom)} to ${noticeTime(r.timeTo ?? r.issuedAt)}`); // issued before 15/12/2026
  text('LOCATION', 20);
  wholeLines(locationLines(loc), locationLines(loc, true));
  gap(4);
  // Owner's test print order; colour, registration type and model follow on their own rows when known.
  rows([['Rego', reg], ...([['Make', v.make], ['Type', v.type], ['State', v.registrationState], ['Colour', v.colour], ['Reg type', v.registrationType], ['Model', v.model]] as const)
    .filter(([, value]) => value).map(([label, value]): [string, string] => [label, String(value)])]);
  gap(4);
  field('Issuing officer', String(r.officerNumber));
  if (method) field('Service method', SERVICE_LABEL[method]);
  rule();
  if (!stock.statutory) {
    const terms = o.terms?.trim();
    if (terms) text(terms);
    else for (const line of NOTICE_TERMS_PENDING.split(/(?=TO BE CONFIRMED)/)) text(line);
  }
  gap(6);
  text('Keep this notice. Quote the infringement number in any contact with the council.', 22);
  gap(40 + stock.footer);
  if (y > (stock.length || 32000)) throw new Error('Notice exceeds the printable region. Check length and footer clearance.');

  return `^XA^CI0^PW${width}^LL${stock.length || y}^LH0,0^PO${stock.orientation}^LS0^LT0\n${body.join('\n')}\n^PQ1^XZ\n`;
}
