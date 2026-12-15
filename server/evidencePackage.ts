/**
 * The infringement evidence package: a paginated A4 PDF built from what the backend holds (owner
 * 09/12/2026: "the backend package must be effectively structured in A4 pages format with all
 * relevant information … particularly important if a driver wanted to have the matter heard in
 * court"). Built on request from the stored record, so it always includes later additions (photos
 * uploaded after the issue, service, posting, void decisions, payment).
 *
 * Pure: the caller gathers the data and the photo bytes; this lays them out. Every photo's SHA-256
 * is recomputed here from the bytes being printed and compared with the hash signed on the device.
 * The internal 702 analytics split is not printed: on the notice and in court the offence is 702.
 */
import { createHash } from 'node:crypto';
import { PDFDocument, PDFFont, PDFPage, rgb, StandardFonts } from 'pdf-lib';
import { formatInfringementNumber } from '../src/lib/infringement';
import { SERVICE_LABEL } from '../src/lib/issuance';
import { offenceLabel } from '../src/lib/offence';
import type { IssuedRecord, ServiceMethod } from '../src/lib/types';

export interface PackagePhoto {
  title: string;
  capturedAt?: string | null;
  /** 'shutter': the camera file's own time; 'added': when it reached the device (shutter time not known). */
  /** shutter: a camera file's own time; scan: the scan camera's capture time; added: only when it reached the device. */
  timeSource?: 'shutter' | 'scan' | 'added';
  addedAt?: string | null;
  source?: string;
  location?: { lat: number; lng: number; accuracyM?: number | null } | null;
  /** The hash recorded on the device (signed record, service or scan). */
  sha256: string;
  mime: string;
  /** Null while the photo has not reached the backend. */
  bytes: Buffer | null;
  note?: string;
}

export interface PackageStatement {
  type: string;
  hash: string;
  prevHash: string;
  receivedAt: string;
  signatureValid: boolean;
  /** Issue statements: the stored record hashes to the value the statement signs. */
  recordHashMatches?: boolean;
  /** The previous hash is the device's first (genesis) or a statement the backend holds from the same key. */
  prevKnown: boolean;
}

export interface PackageInput {
  councilName: string;
  /** A test server (PLATEWATCH_TEST_ISSUES=on): every page is marked as not a valid notice. */
  test?: boolean;
  /** IANA zone the council works in, for times the server recorded in UTC. */
  timeZone?: string;
  generatedAt: string;
  generatedBy: string;
  infringement: {
    number: string;
    status: string;
    plate: string;
    offenceCode: string;
    timeFrom: string | null;
    /** Absent or null for records issued before 15/12/2026. */
    offenceAt?: string | null;
    timeTo: string | null;
    issuedAt: string | null;
    officerNumber: string;
    reissueOf?: string | null;
    reissuedBy?: string | null;
    voidRequest?: { reason?: string; note?: string; requestedAt?: unknown; decision?: string; decidedBy?: string; decisionNote?: string } | null;
    paidAt?: string | null;
  };
  record: IssuedRecord;
  sightings: { id: string; capturedAt: string; lat: number | null; lng: number | null; accuracyM: number | null; sha256: string; outcome: string; isIssueScan: boolean }[];
  photos: PackagePhoto[];
  service: (Record<string, unknown> & { method: ServiceMethod; servedAt: string; postedAt?: string | null; postedBy?: string | null }) | null;
  deviceKeyId: string;
  statements: PackageStatement[];
  events: { at: string; actor: string; role: string; action: string; from: string | null; to: string | null; reason: string | null }[];
  /** Notes the officer added after the issue (owner 15/12/2026): for prosecutions and review only. */
  laterNotes?: { at: string; by: string; text: string }[];
  /** Photos removed after the issue: kept by the backend, listed in the audit trail, not printed. */
  removedPhotos?: { title: string; sha256: string; at: string; by: string; reason: string }[];
}

/** Whether the bytes the backend holds are the photo taken on the device. */
/**
 * When a photo was taken, said only as far as it is known: a camera file's own time is the shutter;
 * otherwise only when the photo reached the device (Codex review, PR 27).
 */
export function photoTimes(ph: Pick<PackagePhoto, 'capturedAt' | 'timeSource' | 'addedAt'>, at: (iso: string) => string = (v) => v): [string, string][] {
  if (!ph.capturedAt) return [['Taken', '-']];
  if (ph.timeSource === 'scan') return [['Taken', `${at(ph.capturedAt)} (scan capture time)`]];
  if (ph.timeSource === 'shutter') {
    return [['Taken', `${at(ph.capturedAt)} (camera file time)`], ...(ph.addedAt ? [['Added on the device', at(ph.addedAt)] as [string, string]] : [])];
  }
  return [['Added on the device', `${at(ph.addedAt ?? ph.capturedAt)} (time taken not recorded)`]];
}

/**
 * Time and place of a photo from the hand-off evidence. A plate scan is taken by the scan camera at
 * the scan's own time and position; a payment ticket is a separate photo added later, with no GPS
 * of its own, so it borrows neither (Codex review, PR 27).
 */
export function handoffPhotoMeta(role: string, capturedAt: string | null, scan: { capturedAt: string; lat: number | null; lng: number | null; accuracyM: number | null } | undefined): Pick<PackagePhoto, 'capturedAt' | 'timeSource' | 'source' | 'location'> {
  if (role === 'payment_ticket') return { capturedAt, timeSource: 'added', source: 'photo of the payment ticket, added on the device', location: null };
  return {
    capturedAt: capturedAt ?? scan?.capturedAt ?? null, timeSource: 'scan', source: 'PlateWatch scan camera',
    location: scan && scan.lat !== null && scan.lng !== null ? { lat: scan.lat, lng: scan.lng, accuracyM: scan.accuracyM } : null,
  };
}

export function photoIntegrity(ph: Pick<PackagePhoto, 'sha256' | 'bytes'>): { state: 'match' | 'mismatch' | 'missing'; computed: string | null } {
  if (!ph.bytes) return { state: 'missing', computed: null };
  const computed = createHash('sha256').update(ph.bytes).digest('hex');
  return { state: computed === ph.sha256 ? 'match' : 'mismatch', computed };
}

/* ───────────── Layout ───────────── */

const A4: [number, number] = [595.28, 841.89];
/** Printed on every page of a test notice's package (owner 15/12/2026). */
export const TEST_MARK = 'TEST - NOT A VALID NOTICE';
const M = 48;
const W = A4[0] - M * 2;
const INK = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.38, 0.38, 0.42);
const RULE = rgb(0.8, 0.8, 0.83);
const OK = rgb(0.05, 0.45, 0.2);
const BAD = rgb(0.7, 0.1, 0.1);

/** Standard PDF fonts encode WinAnsi only. */
export function pdfText(s: unknown): string {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/[^\x20-\x7e\n]/g, '?');
}

/**
 * dd/mm/yyyy hh:mm:ss as written in the ISO string (the device's local time and offset); a UTC
 * instant from the server is shown in the council's time zone.
 */
export function when(iso: unknown, timeZone?: string): string {
  if (typeof iso !== 'string' && typeof iso !== 'number') return '-';
  const s = typeof iso === 'number' ? new Date(iso).toISOString() : iso;
  if (timeZone && /Z$/.test(s) && Number.isFinite(Date.parse(s))) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-AU', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' }).formatToParts(new Date(s)).map((p) => [p.type, p.value]));
    return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}:${parts.second} (${String(parts.timeZoneName).replace('GMT', 'UTC')})`;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}:${m[6]}${m[7] ? ` (UTC${m[7] === 'Z' ? '' : m[7]})` : ''}` : pdfText(s);
}

const where = (l: { lat: number; lng: number; accuracyM?: number | null } | null | undefined) =>
  l && Number.isFinite(l.lat) && Number.isFinite(l.lng) ? `${l.lat.toFixed(6)}, ${l.lng.toFixed(6)}${l.accuracyM != null ? ` (+/- ${Math.round(l.accuracyM)} m)` : ''}` : 'not recorded';

class Doc {
  page!: PDFPage;
  y = 0;
  constructor(readonly pdf: PDFDocument, readonly font: PDFFont, readonly bold: PDFFont, readonly mono: PDFFont) {}

  newPage(title: string): void {
    this.page = this.pdf.addPage(A4);
    this.y = A4[1] - M;
    this.text(title, { size: 16, font: this.bold });
    this.y -= 2;
    this.rule();
  }

  ensure(h: number, title: string): void {
    if (this.y - h < M + 24) this.newPage(`${title} (continued)`);
  }

  lines(s: string, size: number, font: PDFFont, width: number): string[] {
    const out: string[] = [];
    for (const para of pdfText(s).split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) <= width) line = next;
        else {
          if (line) out.push(line);
          let w = word;
          while (font.widthOfTextAtSize(w, size) > width) {
            let i = w.length;
            while (i > 1 && font.widthOfTextAtSize(w.slice(0, i), size) > width) i--;
            out.push(w.slice(0, i));
            w = w.slice(i);
          }
          line = w;
        }
      }
      out.push(line);
    }
    return out;
  }

  /** Draws wrapped text. With `flow`, a line that would run off the page starts a continuation page with that title. */
  text(s: string, o: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; x?: number; width?: number; flow?: string } = {}): void {
    const size = o.size ?? 10;
    const font = o.font ?? this.font;
    for (const line of this.lines(s, size, font, o.width ?? W - (o.x ?? 0))) {
      if (o.flow) this.ensure(size + 3, o.flow);
      this.y -= size + 3;
      this.page.drawText(line, { x: M + (o.x ?? 0), y: this.y, size, font, color: o.color ?? INK });
    }
  }

  rule(): void {
    this.y -= 6;
    this.page.drawLine({ start: { x: M, y: this.y }, end: { x: M + W, y: this.y }, thickness: 0.75, color: RULE });
    this.y -= 6;
  }

  /** Label / value rows, two columns. */
  rows(title: string, rows: [string, string, ReturnType<typeof rgb>?][]): void {
    const labelW = 150;
    for (const [label, value, color] of rows) {
      const valueLines = this.lines(value || '-', 10, this.font, W - labelW);
      this.ensure(valueLines.length * 13 + 4, title);
      const top = this.y;
      this.text(label, { size: 9, font: this.bold, color: MUTED, width: labelW - 8 });
      const afterLabel = this.y;
      this.y = top;
      this.text(value || '-', { x: labelW, color });
      this.y = Math.min(this.y, afterLabel) - 4;
    }
  }

  heading(s: string, title: string): void {
    this.ensure(40, title);
    this.y -= 8;
    this.text(s, { size: 12, font: this.bold });
    this.y -= 2;
  }
}

/* ───────────── Package ───────────── */

export async function buildEvidencePackage(p: PackageInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const at = (v: unknown) => when(v, p.timeZone);
  const d = new Doc(pdf, await pdf.embedFont(StandardFonts.Helvetica), await pdf.embedFont(StandardFonts.HelveticaBold), await pdf.embedFont(StandardFonts.Courier));
  const i = p.infringement;
  const r = p.record;
  const n = formatInfringementNumber(i.number);
  const loc = (r.handoff.location ?? {}) as Record<string, unknown>;
  const veh = r.vehicle as Record<string, unknown>;
  const handoffVeh = (r.handoff.vehicle ?? {}) as Record<string, unknown>;
  const pay = r.handoff.payment as Record<string, unknown> | undefined;
  const offence = r.handoff.offence as Record<string, unknown> | undefined;

  pdf.setTitle(`Infringement ${n} - evidence package`);
  pdf.setSubject(`${p.councilName} parking infringement ${n}`);
  pdf.setAuthor(p.councilName);
  pdf.setCreator('PlateWatch backend');
  pdf.setProducer('PlateWatch backend');
  pdf.setCreationDate(new Date(p.generatedAt));

  // A test notice (owner 15/12/2026): issued on a test server or signed as a test record.
  const test = !!p.test || r.test === true;

  // 1. Cover.
  d.newPage(p.councilName);
  if (test) d.text(TEST_MARK, { size: 14, font: d.bold });
  d.text('PARKING INFRINGEMENT - EVIDENCE PACKAGE', { size: 14, font: d.bold });
  d.y -= 10;
  d.rows('Summary', [
    ['Infringement number', n],
    ['Status', i.paidAt ? `paid ${at(i.paidAt)}` : i.status],
    ['Offence', `${r.offenceCode} - ${offenceLabel(r.offenceCode)}`],
    ['Vehicle', [i.plate, veh.registrationState].filter(Boolean).join(' ')],
    ['Issued', at(r.issuedAt)],
    ['Issuing officer', r.officerNumber],
    ['Service', p.service ? `${SERVICE_LABEL[p.service.method]} - ${at(p.service.servedAt)}` : r.service ? `${SERVICE_LABEL[r.service.method]} (not yet recorded)` : 'not recorded'],
    ...(i.reissueOf ? [['Reissue of', formatInfringementNumber(i.reissueOf)] as [string, string]] : []),
    ...(i.reissuedBy ? [['Replaced by', formatInfringementNumber(i.reissuedBy)] as [string, string]] : []),
    ['Package generated', `${at(p.generatedAt)} by ${p.generatedBy}`],
  ]);
  d.y -= 12;
  d.text('Contents', { size: 12, font: d.bold });
  for (const [k, s] of [
    ['1', 'Offence, location and times'],
    ['2', 'Vehicle'],
    ['3', 'Sightings timeline'],
    ['4', 'Photographs (one per page, with time, place and SHA-256)'],
    ['5', 'Officer notes'],
    ['6', 'Payment check'],
    ['7', 'Service of the notice'],
    ['8', 'Signed statements and chain check'],
    ['9', 'Audit trail (including photographs removed after the issue)'],
  ]) d.text(`${k}.  ${s}`, { x: 10 });
  d.y -= 12;
  d.text(
    'This package is generated from the records held by the council backend at the time shown. The infringement number and the issue record were signed on the issuing officer\'s device; the backend verified each signature and the chain of statements on receipt. Each photograph\'s SHA-256 was computed on the device when it was taken and is recomputed below from the image printed.',
    { size: 9, color: MUTED },
  );

  // 2. Offence, location and times.
  const T1 = '1. Offence, location and times';
  d.newPage(T1);
  d.rows(T1, [
    ['Offence', `${r.offenceCode} - ${offenceLabel(r.offenceCode)}`],
    ['Suggested by PlateWatch', offence?.suggestedCode ? `${offence.suggestedCode}${r.offenceOverridden ? ' (the officer changed it; the change is recorded)' : ''}` : '-'],
    ['Basis', String(offence?.basis ?? '-').replace(/_/g, ' ')],
    ['Time from (first seen)', at(r.timeFrom)],
    ...(r.offenceAt
      ? ([['Offence time', at(r.offenceAt)], ...(r.timeTo ? [['Time to', at(r.timeTo)]] : [])] as [string, string][])
      : ([['Time to (entered by the officer; issued before 15/12/2026)', at(r.timeTo ?? '')]] as [string, string][])),
    ['Issued (finalised and printed)', at(r.issuedAt)],
    ['Street', String(loc.street ?? '-')],
    ['Between', [loc.fromStreet, loc.toStreet].filter(Boolean).join(' and ') || '-'],
    ['Side of street', String(loc.side ?? '-')],
    ...(loc.parkingArea ? [['Parking area', String(loc.parkingArea)] as [string, string]] : []),
    ...(loc.displayId ? [['Kerbside segment', String(loc.displayId)] as [string, string]] : []),
    ...(loc.restriction ? [['Restriction', String(typeof loc.restriction === 'object' ? JSON.stringify(loc.restriction) : loc.restriction)] as [string, string]] : []),
  ]);

  // 3. Vehicle.
  const T2 = '2. Vehicle';
  d.heading(T2, T2);
  d.rows(T2, [
    ['Registration', String(veh.registration ?? handoffVeh.registration ?? i.plate)],
    ['State', String(veh.registrationState ?? '-')],
    ['Registration type', String(veh.registrationType ?? '-')],
    ['Make', String(veh.make ?? '-')],
    ['Body type', String(veh.type ?? '-')],
    ['Colour', String(veh.colour ?? '-')],
    ['Plate check', 'Entered twice and checked on the device before the issue; locked in the issue wizard.'],
  ]);

  // 4. Sightings timeline.
  const T3 = '3. Sightings timeline';
  d.newPage(T3);
  if (!p.sightings.length) d.text('No sightings synced to the backend.', { color: MUTED });
  for (const [k, s] of p.sightings.entries()) {
    d.ensure(60, T3);
    d.text(`${k + 1}. ${at(s.capturedAt)}${s.isIssueScan ? '  (scan the infringement was issued from)' : ''}`, { font: d.bold });
    d.text(`GPS ${where(s.lat === null || s.lng === null ? null : { lat: s.lat, lng: s.lng, accuracyM: s.accuracyM })} - outcome ${s.outcome.replace(/_/g, ' ')}`, { x: 14 });
    d.text(`SHA-256 ${s.sha256}`, { x: 14, size: 8, font: d.mono, color: MUTED });
    d.y -= 4;
  }

  // 5. Photographs.
  const T4 = '4. Photographs';
  if (!p.photos.length) {
    d.newPage(T4);
    d.text('No photographs on this infringement.', { color: MUTED });
  }
  for (const [k, ph] of p.photos.entries()) {
    d.newPage(`${T4} - ${k + 1} of ${p.photos.length}: ${ph.title}`);
    const { computed } = photoIntegrity(ph);
    d.rows(T4, [
      ...photoTimes(ph, at),
      ['Source', ph.source ?? '-'],
      ['GPS', where(ph.location)],
      ['SHA-256 (device)', ph.sha256],
      ['SHA-256 (this image)', computed ?? 'not received by the backend yet', computed ? (computed === ph.sha256 ? OK : BAD) : MUTED],
      ['Integrity', computed ? (computed === ph.sha256 ? 'Matches: this is the image taken on the device.' : 'DOES NOT MATCH the hash recorded on the device.') : '-', computed ? (computed === ph.sha256 ? OK : BAD) : MUTED],
      ...(ph.note ? [['Note', ph.note] as [string, string]] : []),
    ]);
    if (ph.bytes) {
      let img;
      try {
        img = ph.mime === 'image/png' ? await pdf.embedPng(ph.bytes) : ph.mime === 'image/jpeg' ? await pdf.embedJpg(ph.bytes) : null;
      } catch {
        img = null;
      }
      if (img) {
        const maxH = d.y - M - 30;
        const s = Math.min(W / img.width, maxH / img.height, 1.5);
        const w = img.width * s;
        const h = img.height * s;
        d.page.drawImage(img, { x: M + (W - w) / 2, y: d.y - 10 - h, width: w, height: h });
        d.y -= h + 10;
      } else d.text(`The image (${ph.mime}) cannot be shown in a PDF; the original is kept by the backend with the hash above.`, { color: MUTED });
    }
  }

  // 6. Notes.
  const T5 = '5. Officer notes';
  d.newPage(T5);
  d.text(r.notes || 'No notes.', { flow: T5 });
  for (const note of p.laterNotes ?? []) {
    d.y -= 8;
    d.ensure(40, T5);
    d.text(`Added after the issue - ${at(note.at)} - officer ${note.by}`, { font: d.bold });
    d.text(note.text, { flow: T5 });
  }
  if (r.evidenceOverride) {
    d.y -= 8;
    d.rows(T5, [['Fewer than three photos', r.evidenceOverride.reason]]);
  }

  // 7. Payment check.
  const T6 = '6. Payment check';
  d.heading(T6, T6);
  d.rows(T6, pay
    ? [
        ['Result', pay.status === 'paid' ? 'paid session found' : pay.status === 'not_found' ? 'no valid payment found' : String(pay.status ?? '-')],
        ['Checked with', [pay.source, pay.sourceRef].filter(Boolean).join(' ') || '-'],
        ['Paid from', pay.paidFrom ? at(pay.paidFrom) : '-'],
        ['Paid to', pay.paidTo ? at(pay.paidTo) : '-'],
      ]
    : [['Result', 'No payment check on this sighting.']]);

  // 8. Service.
  const T7 = '7. Service of the notice';
  d.heading(T7, T7);
  const sv = p.service;
  d.rows(T7, sv
    ? [
        ['Method', SERVICE_LABEL[sv.method]],
        ...(sv.plannedMethod ? [['Chosen at issue', `${SERVICE_LABEL[sv.plannedMethod as ServiceMethod]} - changed: ${String(sv.changeReason ?? '')}`] as [string, string]] : []),
        ['Served / queued', at(sv.servedAt)],
        ['Where', where(sv.location as PackagePhoto['location'])],
        ['Printed on the street', sv.prints ? `${String(sv.prints)} time(s)${sv.printedAt ? `, first ${at(sv.printedAt)}` : ''}` : 'no'],
        ...(sv.driverDescription ? [['Driver', String(sv.driverDescription)] as [string, string]] : []),
        ...(sv.method === 'affix' ? [['Notice on the vehicle', 'Photographed in place: see section 4.'] as [string, string]] : []),
        ...(sv.method === 'post' ? [['Posted', sv.postedAt ? `${at(sv.postedAt)} by ${sv.postedBy ?? '-'}` : 'not posted yet']] as [string, string][] : []),
      ]
    : [['Method', r.service ? `${SERVICE_LABEL[r.service.method]} chosen at issue; service not recorded yet.` : 'Not recorded.']]);
  if (i.voidRequest) {
    d.heading('Void request', T7);
    const v = i.voidRequest;
    d.rows(T7, [
      ['Reason', String(v.reason ?? '-').replace(/_/g, ' ')],
      ['Note', String(v.note ?? '-')],
      ['Decision', v.decision ? `${v.decision} by ${v.decidedBy ?? '-'}${v.decisionNote ? ` - ${v.decisionNote}` : ''}` : 'awaiting a supervisor'],
    ]);
  }

  // 9. Statements and chain.
  const T8 = '8. Signed statements and chain check';
  d.newPage(T8);
  d.text(`Signing key ${p.deviceKeyId} (the issuing device). Each statement names the hash of the one before it from the same key, so a statement cannot be removed or reordered without breaking the chain.`, { size: 9, color: MUTED });
  d.y -= 6;
  for (const s of p.statements) {
    d.ensure(70, T8);
    d.text(`${s.type.toUpperCase()} - received ${at(s.receivedAt)}`, { font: d.bold });
    d.text(`hash      ${s.hash}`, { x: 14, size: 8, font: d.mono });
    d.text(`previous  ${s.prevHash}`, { x: 14, size: 8, font: d.mono });
    d.text(s.prevKnown ? 'Chain: follows a statement the backend holds from this device (or the device\'s first).' : 'Chain: the previous statement is NOT held by the backend.', { x: 14, size: 9, color: s.prevKnown ? OK : BAD });
    d.text(`Signature ${s.signatureValid ? 'verifies with the device key' : 'DOES NOT VERIFY'}${s.recordHashMatches === undefined ? '' : s.recordHashMatches ? '; the issue record matches the hash it signs' : '; the issue record DOES NOT match the hash it signs'}`, { x: 14, color: s.signatureValid && s.recordHashMatches !== false ? OK : BAD });
    d.y -= 4;
  }

  // 10. Audit trail.
  const T9 = '9. Audit trail';
  d.newPage(T9);
  for (const e of p.events) {
    d.ensure(30, T9);
    d.text(`${at(e.at)}  ${e.action.replace(/_/g, ' ')}`, { font: d.bold });
    d.text(`${e.actor} (${e.role})${e.from || e.to ? ` - ${e.from ?? '-'} -> ${e.to ?? '-'}` : ''}${e.reason ? ` - ${e.reason}` : ''}`, { x: 14, color: MUTED });
  }
  if (p.removedPhotos?.length) {
    d.heading('Photographs removed after the issue', T9);
    d.text('Removed by the issuing officer; each image is kept by the backend with the hash below and is not shown to the customer.', { size: 9, color: MUTED });
    for (const ph of p.removedPhotos) {
      d.ensure(44, T9);
      d.text(`${ph.title} - removed ${at(ph.at)} by officer ${ph.by}`, { font: d.bold });
      d.text(`Reason: ${ph.reason}`, { x: 14 });
      d.text(`SHA-256 ${ph.sha256}`, { x: 14, size: 8, font: d.mono, color: MUTED });
    }
  }

  // Footer on every page, with the page count.
  const pages = pdf.getPages();
  for (const [k, pg] of pages.entries()) {
    pg.drawLine({ start: { x: M, y: M - 6 }, end: { x: M + W, y: M - 6 }, thickness: 0.5, color: RULE });
    pg.drawText(pdfText(`${p.councilName} - Infringement ${n}`), { x: M, y: M - 20, size: 8, font: d.font, color: MUTED });
    const label = `Page ${k + 1} of ${pages.length}`;
    pg.drawText(label, { x: M + W - d.font.widthOfTextAtSize(label, 8), y: M - 20, size: 8, font: d.font, color: MUTED });
    if (test) {
      pg.drawText(TEST_MARK, { x: M, y: A4[1] - M + 18, size: 10, font: d.bold, color: INK });
      pg.drawText(TEST_MARK, { x: M + W - d.bold.widthOfTextAtSize(TEST_MARK, 8), y: M - 32, size: 8, font: d.bold, color: INK });
    }
  }
  return pdf.save();
}
