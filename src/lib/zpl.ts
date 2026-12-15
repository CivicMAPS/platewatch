/**
 * The street copy of the infringement notice in ZPL for Zebra ZQ mobile printers (owner 09/12/2026:
 * "Bluetooth mobile printer", "Zebra series"). Pure: the record in, the label out. Sized for 4-inch
 * media at 203 dpi by default for existing callers; compact profiles use fixed-pitch fonts.
 *
 * The penalty amount and how to pay, ask for a review or elect to go to court are the council's
 * wording: until the council supplies it the notice says so plainly (NOTICE_TERMS_PENDING), never a
 * made-up amount.
 */
import { formatInfringementNumber } from './infringement';
import { SERVICE_LABEL } from './issuance';
import { offenceLabel } from './offence';
import type { IssuedRecord, ServiceMethod } from './types';

export const NOTICE_TERMS_PENDING = 'Penalty amount and how to pay, request a review or have the matter heard in court: TO BE CONFIRMED by the council.';

export interface NoticeOptions {
  councilName: string;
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
  const left = compact ? 16 : 24;
  const header = o.preprintedHeaderDots ?? 0;
  const footer = o.preprintedFooterDots ?? 0;
  if (![header, footer].every(n => Number.isInteger(n) && n >= 0 && n <= 4000)) throw new Error('Invalid stationery clearance.');
  const body: string[] = [];
  let y = Math.max(24, header);
  const text = (s: string, size = 26, bold = false) => {
    // D: 18x10 + 2-dot gap; F: 26x13 + 3-dot gap (Zebra font matrices).
    // Use the smaller D font for labels and the full formatted infringement number.
    const small = size <= 22;
    const h = compact ? (small ? 18 : 26) : size;
    const font = compact ? (small ? 'DN,18,10' : 'FN,26,13') : `0N,${size},${bold ? Math.round(size * 1.05) : size}`;
    const cols = Math.floor((width - left * 2) / (compact ? (small ? 12 : 16) : size * 0.55));
    for (const line of wrap(asciiText(s.replace(/\s+/g, ' ')), cols)) {
      body.push(`^FO${left},${y}^A${font}^FH^FD${zplText(line)}^FS`);
      y += h + 6;
    }
  };
  const gap = (n = 10) => (y += n);
  const rule = () => {
    body.push(`^FO${left},${y}^GB${width - left * 2},3,3^FS`);
    y += 14;
  };
  const field = (label: string, value: string) => {
    text(label.toUpperCase(), 20, true);
    text(value || '-', compact && label === 'Infringement number' ? 22 : 28);
    gap(4);
  };

  const loc = (r.handoff.location ?? {}) as Record<string, unknown>;
  const v = r.vehicle as Record<string, unknown>;
  const reg = String(v.registration ?? (r.handoff.vehicle as Record<string, unknown> | undefined)?.registration ?? '');
  const method = o.method ?? r.service?.method;

  if (!header) {
    text(o.councilName, 34, true);
    text('PARKING INFRINGEMENT NOTICE', 30, true);
  }
  rule();
  field('Infringement number', formatInfringementNumber(r.number));
  const digits = r.number.replace(/\D/g, '');
  if (compact) {
    // 20 numeric digits in Code 128 automatic packing: 145 modules at 2 dots,
    // plus two 20-dot quiet zones, fits 384 dots. Text is printed above separately.
    if (!/^\d{20}$/.test(digits)) throw new Error('A 20-digit infringement number is required for compact printing.');
    body.push(`^FO${left + 20},${y}^BY2^BCN,70,N,N,N,A^FD${digits}^FS`);
    y += 84;
  } else {
    body.push(`^FO${left},${y}^BY3^BCN,90,Y,N,N^FD${digits}^FS`);
    y += 90 + 40;
  }
  field('Date and time of issue', noticeTime(r.issuedAt));
  field('Offence', `${r.offenceCode} - ${offenceLabel(r.offenceCode)}`);
  field('Observed', `from ${noticeTime(r.timeFrom)} to ${noticeTime(r.timeTo)}`);
  field('Location', [loc.street, loc.fromStreet && loc.toStreet ? `between ${loc.fromStreet} and ${loc.toStreet}` : '', loc.side ? `(${loc.side} side)` : ''].filter(Boolean).join(' '));
  field('Vehicle', [reg, v.registrationState, v.make, v.type, v.colour].filter(Boolean).join(' / '));
  field('Issuing officer', String(r.officerNumber));
  if (method) field('Served', SERVICE_LABEL[method]);
  rule();
  text(o.terms?.trim() || NOTICE_TERMS_PENDING, 24);
  gap(6);
  text('Keep this notice. Quote the infringement number in any contact with the council.', 22);
  gap(40 + footer);

  return `^XA^CI0^PW${width}^LL${y}^LH0,0\n${body.join('\n')}\n^PQ1^XZ\n`;
}
