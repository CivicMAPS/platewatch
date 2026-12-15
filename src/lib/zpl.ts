/**
 * The street copy of the infringement notice in ZPL for Zebra ZQ mobile printers (owner 09/12/2026:
 * "Bluetooth mobile printer", "Zebra series"). Pure: the record in, the label out. Sized for 4-inch
 * media at 203 dpi by default for existing callers; compact profiles use fixed-pitch fonts.
 *
 * Layout (owner, 15/12/2026: PlateWatch_Infringement_Populated_Example_58mm), top to bottom: the
 * heading and the instrument, the notice rows (number, issue date and time, officer), the council's
 * lead-in, the offence (code and official wording), section, offence date and the times, location
 * (street and suburb), the vehicle (rego, make, type, state), penalty and due date, the barcode,
 * then the council's payment, review and court wording.
 */
import { layout, type Stationery } from './stationery';
import { abbrevStreet } from './displayText';
import { formatInfringementNumber } from './infringement';
import { catalogueOffence, dollars, legislationLines, sectionRef } from './offenceCatalogue';
import { offenceLabel } from './offence';
import type { IssuedRecord } from './types';

/** The council's lead-in until it sets its own (Settings, Notice wording). A line break is kept. */
export const NOTICE_LEAD_IN_DEFAULT = 'NOTICE to the owner:\nIt is alleged that you committed the following offence:';
/** The council's payment, review and court wording until it sets its own (owner's example, 15/12/2026). */
/** Under TEST, at the top and the bottom of a test notice (owner 15/12/2026). */
export const NOTICE_TEST_MARK = 'NOT A VALID NOTICE';
export const NOTICE_TERMS_PENDING = 'For payment, review or court election, refer to the approved council instructions.';

export interface NoticeOptions {
  councilName: string;
  stock?: Stationery;
  test?: 'calibration' | 'representative' | 'stress' | 'workflow';
  /** Payment, review and court wording from the council; NOTICE_TERMS_PENDING until supplied. */
  terms?: string;
  /** The lead-in before the offence; NOTICE_LEAD_IN_DEFAULT until the council sets its own. */
  leadIn?: string;
  /** Print width in dots (832 = 104 mm at 203 dpi). */
  widthDots?: number;
  /** Measured blank-space reservation for preprinted stationery; omit for plain stock. */
  preprintedHeaderDots?: number;
  preprintedFooterDots?: number;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** dd/mm/yyyy hh:mm in the record's own offset (the local time written into the ISO string). */
export function noticeTime(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  if (m) return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}`;
  const d = new Date(iso);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const local = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  if (m) return { y: m[1]!, mo: m[2]!, d: m[3]!, h: Number(m[4]), mi: m[5]! };
  const t = new Date(iso);
  return { y: String(t.getFullYear()), mo: pad(t.getMonth() + 1), d: pad(t.getDate()), h: t.getHours(), mi: pad(t.getMinutes()) };
};
/** dd/mm/yy, in the record's own offset (owner's example: "15/12/26"). */
export function noticeDate(iso: string): string {
  const t = local(iso);
  return `${t.d}/${t.mo}/${t.y.slice(2)}`;
}
/** hh:mm am/pm with a two-digit hour (owner's example: "08:59 am", "11:31 am"). */
export function noticeClock(iso: string): string {
  const t = local(iso);
  return `${pad(t.h % 12 || 12)}:${t.mi} ${t.h < 12 ? 'am' : 'pm'}`;
}
/** A yyyy-mm-dd date as dd/mm/yy. */
const shortDate = (ymd: string) => noticeDate(`${ymd}T00:00`);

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
/**
 * The location as printed (owner 15/12/2026): the street, then the suburb, each on its own line in
 * capitals. A line with nothing to say is left out.
 */
export function locationLines(loc: Record<string, unknown>, short = false): string[] {
  // Short form, used only when a line would not otherwise fit: Street → St, Road → Rd (displayText).
  const street = short ? abbrevStreet(str(loc.street)) : str(loc.street);
  return [street || '-', ...(str(loc.suburb) ? [str(loc.suburb)] : [])].map((l) => l.toUpperCase());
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

/** Zebra resident fonts: [^A spec, dots a character, dots high]. D: 18x10 + 2-dot gap; F: 26x13 + 3-dot gap. */
type Font = readonly [string, number, number];
const F: Font = ['FN,26,13', 16, 26];
const D: Font = ['DN,18,10', 12, 18];
const A: Font = ['AN,18,5', 6, 18];
/** F at twice the size, for the heading on wide media. */
const F2: Font = ['FN,52,26', 32, 52];

/** Every row label, so that all values start in one column (owner's example). */
const ROW_LABELS = ['Infringement No', 'Issue Date', 'Issue Time', 'Officer ID', 'Section', 'Offence Date', 'Offence Time',
  'Time From', 'Time To', 'Rego', 'Make', 'Type', 'State', 'Penalty', 'Due Date'] as const;
type RowLabel = (typeof ROW_LABELS)[number];

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function noticeZpl(r: IssuedRecord, o: NoticeOptions): string {
  const width = o.widthDots ?? 832;
  if (!Number.isInteger(width) || width < 384 || width > 832) throw new Error('Unsupported print width.');
  if (!/^\d{20}$/.test(r.number)) throw new Error('A 20-digit infringement number is required.');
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
  const W = stock.content;
  // 58 mm: labels and running text in D, values in F (the example's bold values); 104 mm: all F.
  const LABEL = compact ? D : F;
  const TEXT = compact ? D : F;
  const body: string[] = [];
  let y = top;
  const gap = (n: number) => (y += n);
  const put = (font: Font, t: string, x = left) => body.push(`^FO${x},${y}^A${font[0]}^FH^FD${zplText(t)}^FS`);
  /** Running text, word-wrapped to the paper. */
  const para = (s: string, font: Font) => {
    for (const line of wrap(printable(s), Math.floor(W / font[1]))) {
      put(font, line);
      y += font[2] + 6;
    }
  };
  /** Centred lines (heading, council, instrument). */
  const centred = (s: string, font: Font) => {
    for (const line of wrap(printable(s), Math.floor(W / font[1]))) {
      body.push(`^FO${left},${y}^A${font[0]}^FB${W},1,0,C^FH^FD${zplText(line)}^FS`);
      y += font[2] + 6;
    }
  };
  /**
   * Lines that never wrap (owner 15/12/2026: the street and the suburb each stay whole on their own
   * line). All take one font: the full F font when the longest fits, then the smaller D font, then
   * the narrow A font. Failing that, street types are shortened (Street → St). A line that still
   * does not fit is condensed in the scalable font so that it prints whole: the notice is already
   * signed, so it must always print.
   */
  const fontFor = (ts: string[]) => {
    const longest = Math.max(0, ...ts.map((t) => t.length));
    return [F, D, A].find(([, w]) => longest * w <= W);
  };
  const wholeLines = (full: string[], short: string[]) => {
    const fitting = [full, short].map((ls) => ls.map(printable)).map((ts) => ({ ts, font: fontFor(ts) })).find((c) => c.font);
    if (fitting) {
      for (const t of fitting.ts) {
        put(fitting.font!, t);
        y += fitting.font![2] + 6;
      }
      return;
    }
    // Scalable font 0, one line in a field block the width of the paper: a glyph is at most about
    // the width given, so `width` dots a character keeps the longest line within the paper.
    const ts = short.map(printable);
    const w = Math.max(1, Math.floor(W / Math.max(...ts.map((t) => t.length))));
    for (const t of ts) {
      body.push(`^FO${left},${y}^A0N,18,${w}^FB${W},1,0,L^FH^FD${zplText(t)}^FS`);
      y += 24;
    }
  };
  /**
   * "Label: value", the values in one column one character past the longest label (owner's example,
   * 15/12/2026). Label and value share one ^FO y, so a reader of the label sees them as one line. A
   * value too long for the column goes whole on the next line (e.g. the full infringement number on
   * 58 mm), wrapping only if it is longer than the paper.
   */
  const labelDots = (Math.max(...ROW_LABELS.map((l) => l.length)) + 2) * LABEL[1];
  const row = (label: RowLabel, value: string) => {
    const v = printable(value || '-');
    put(LABEL, `${label}:`);
    const inColumn = [F, D].find(([, w]) => v.length * w <= W - labelDots);
    if (inColumn) {
      put(inColumn, v, left + labelDots);
      y += Math.max(inColumn[2], LABEL[2]) + 6;
      return;
    }
    y += LABEL[2] + 6;
    const whole = [F, D].find(([, w]) => v.length * w <= W);
    if (whole) {
      put(whole, v);
      y += whole[2] + 6;
    } else para(v, D);
  };

  const loc = (r.handoff.location ?? {}) as Record<string, unknown>;
  const v = r.vehicle as Record<string, unknown>;
  const val = (x: unknown) => (typeof x === 'string' || typeof x === 'number' ? String(x).trim() : '');
  const reg = val(v.registration) || val((r.handoff.vehicle as Record<string, unknown> | undefined)?.registration);
  const offence = catalogueOffence(r.offenceCode);

  if (o.test) {
    // Draw the em dash, unavailable in Zebra's resident ASCII font.
    body.push(`^FO${left + 170},${y + 12}^GB26,2,2^FS`);
    para('TEST PRINT', F);
    para('NOT A VALID INFRINGEMENT', D);
    if (o.test === 'calibration') {
      para('10 mm square', D);
      body.push(`^FO${left},${y}^GB80,80,2^FS`, `^FO${left + W - 3},${y}^GB3,80,3^FS`);
      gap(90);
    }
  }
  // A test notice (owner 15/12/2026): marked at the top and the bottom, so neither end of the
  // printout can be mistaken for a real infringement.
  const testMark = () => {
    centred('TEST', compact ? F : F2);
    centred(NOTICE_TEST_MARK, compact ? D : F);
  };
  if (r.test) {
    testMark();
    gap(10);
  }
  // Plain stock: the council's name stands in for the preprinted letterhead.
  if (!stock.branding) centred(o.councilName, F);
  gap(10);
  centred('INFRINGEMENT NOTICE', compact ? F : F2);
  for (const line of legislationLines(offence?.legislation ?? 'Road Safety Road Rules 2017 (Vic)')) centred(line, TEXT);
  gap(18);
  row('Infringement No', formatInfringementNumber(r.number));
  row('Issue Date', noticeDate(r.issuedAt));
  row('Issue Time', noticeClock(r.issuedAt));
  row('Officer ID', val(r.officerNumber));
  gap(18);
  for (const part of (o.leadIn?.trim() || NOTICE_LEAD_IN_DEFAULT).split(/\r?\n/)) if (part.trim()) para(part, TEXT);
  gap(12);
  // The code without its leading zero and the official wording (owner 15/12/2026).
  para(`${offence?.code ?? r.offenceCode} ${offence?.wording ?? offenceLabel(r.offenceCode)}`, F);
  gap(12);
  row('Section', offence ? sectionRef(offence) : '-');
  gap(12);
  // Four different times (owner, 15/12/2026); time to is printed for an overstay only. A time on
  // another day than the offence carries its date.
  const day = noticeDate(r.offenceAt ?? r.timeFrom);
  const at = (iso: string) => (noticeDate(iso) === day ? noticeClock(iso) : `${noticeDate(iso)} ${noticeClock(iso)}`);
  row('Offence Date', day);
  if (r.offenceAt) row('Offence Time', noticeClock(r.offenceAt));
  row('Time From', at(r.timeFrom));
  if (r.timeTo || !r.offenceAt) row('Time To', at(r.timeTo ?? r.issuedAt)); // issued before 15/12/2026: from and to
  gap(12);
  put(LABEL, 'Location:');
  y += LABEL[2] + 6;
  wholeLines(locationLines(loc), locationLines(loc, true));
  gap(12);
  row('Rego', reg);
  row('Make', val(v.make));
  row('Type', capitalise(val(v.type)));
  row('State', val(v.registrationState));
  gap(12);
  // Printed as signed with the record, never recalculated (owner 15/12/2026).
  if (r.penalty) row('Penalty', dollars(r.penalty.cents));
  if (r.dueDate) row('Due Date', shortDate(r.dueDate));
  gap(24);
  const height = compact ? 70 : 90;
  body.push(`^FO${barcodeX},${y}^BY${module}^BCN,${height},${compact ? 'N' : 'Y'},N,N,N^FD>;${r.number}^FS`);
  y += height + (compact ? 20 : 44);
  if (!stock.statutory) para(o.terms?.trim() || NOTICE_TERMS_PENDING, TEXT);
  if (r.test) {
    gap(12);
    testMark();
  }
  gap(40 + stock.footer);
  if (y > (stock.length || 32000)) throw new Error('Notice exceeds the printable region. Check length and footer clearance.');

  return `^XA^CI0^PW${width}^LL${stock.length || y}^LH0,0^PO${stock.orientation}^LS0^LT0\n${body.join('\n')}\n^PQ1^XZ\n`;
}
