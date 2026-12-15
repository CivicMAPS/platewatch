import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { buildEvidencePackage, handoffPhotoMeta, TEST_MARK, pdfText, photoIntegrity, photoTimes, when, type PackageInput } from '../server/evidencePackage';
import type { IssuedRecord } from '../src/lib/types';

// A 1×1 white PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC', 'base64');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

const record = {
  number: '20260120912345000017', handoffId: 'h', offenceCode: '702', offenceOverridden: false,
  handoff: { location: { street: 'Collins St', fromStreet: 'Swanston St', toStreet: 'Elizabeth St', side: 'north' }, vehicle: { registration: 'ABC123' }, offence: { suggestedCode: '702', basis: 'no_payment_found' }, payment: { status: 'not_found', source: 'easypark', sourceRef: '7514' } },
  timeFrom: '2026-12-09T08:20:05.000+11:00', timeTo: '2026-12-09T10:41:07.000+11:00', issuedAt: '2026-12-09T10:42:30.000+11:00',
  notes: 'Vehicle parked in a paid bay, no valid payment on EasyPark.', vehicle: { registration: 'ABC123', registrationState: 'VIC', make: 'Toyota', type: 'sedan', colour: 'White' },
  officerNumber: '4471', service: { method: 'affix' },
} as unknown as IssuedRecord;

const input = (photos: PackageInput['photos']): PackageInput => ({
  councilName: 'City of Melbourne', generatedAt: '2026-12-09T00:00:00.000Z', generatedBy: 'S1 (supervisor)',
  infringement: { number: record.number, status: 'issued', plate: 'ABC123', offenceCode: '702', timeFrom: record.timeFrom, timeTo: record.timeTo ?? null, issuedAt: record.issuedAt, officerNumber: '4471' },
  record,
  sightings: [{ id: 's1', capturedAt: '2026-12-08T21:20:05.000Z', lat: -37.81, lng: 144.96, accuracyM: 4, sha256: 'a'.repeat(64), outcome: 'hot_sighting', isIssueScan: true }],
  photos,
  service: { method: 'affix', servedAt: '2026-12-09T10:44:00.000+11:00', prints: 1, location: { lat: -37.81, lng: 144.96, accuracyM: 5 } },
  deviceKeyId: 'k1',
  statements: [{ type: 'allocation', hash: 'b'.repeat(64), prevHash: 'c'.repeat(64), receivedAt: '2026-12-08T23:42:00.000Z', signatureValid: true, prevKnown: true },
    { type: 'issue', hash: 'd'.repeat(64), prevHash: 'b'.repeat(64), receivedAt: '2026-12-08T23:43:00.000Z', signatureValid: true, recordHashMatches: true, prevKnown: true }],
  events: [{ at: '2026-12-08T23:43:00.000Z', actor: '4471', role: 'officer', action: 'issued', from: 'allocated', to: 'issued', reason: null }],
});

describe('A4 evidence package (owner 09/12/2026)', () => {
  it('A4 pages: cover, sections and one page per photograph, numbered', async () => {
    const bytes = await buildEvidencePackage(input([
      { title: 'Vehicle (added at issue)', capturedAt: record.issuedAt, source: 'device camera', location: { lat: -37.81, lng: 144.96, accuracyM: 4 }, sha256: sha(PNG), mime: 'image/png', bytes: PNG },
      { title: 'Signage (added at issue)', sha256: 'e'.repeat(64), mime: 'image/jpeg', bytes: null },
    ]));
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getTitle()).toBe('Infringement 20260 120912 345 0000 17 - evidence package');
    // Cover, offence+vehicle, sightings, 2 photos, notes+payment+service, statements, audit.
    expect(pdf.getPageCount()).toBe(8);
    for (const p of pdf.getPages()) {
      expect(Math.round(p.getWidth())).toBe(595);
      expect(Math.round(p.getHeight())).toBe(842);
    }
  });

  it('long officer notes run on to continuation pages, not off the page (Codex review, PR 27)', async () => {
    const notes = Array.from({ length: 160 }, (_, i) => `Note line ${i + 1}: the vehicle remained in the bay.`).join('\n');
    const pdf = await PDFDocument.load(await buildEvidencePackage({ ...input([]), record: { ...record, notes } }));
    const short = await PDFDocument.load(await buildEvidencePackage(input([])));
    // 160 lines at 13 pt need about three A4 pages, so at least two more than with short notes.
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(short.getPageCount() + 2);
  });

  it('a photo whose bytes do not match the hash signed on the device is flagged', () => {
    expect(photoIntegrity({ sha256: sha(PNG), bytes: PNG })).toEqual({ state: 'match', computed: sha(PNG) });
    expect(photoIntegrity({ sha256: 'f'.repeat(64), bytes: PNG }).state).toBe('mismatch');
    expect(photoIntegrity({ sha256: 'f'.repeat(64), bytes: null })).toEqual({ state: 'missing', computed: null });
  });

  it('text is WinAnsi-safe and times keep the device offset', () => {
    expect(pdfText('Café – “x” 车')).toBe('Cafe - "x" ?');
    expect(when('2026-12-09T10:42:30.000+11:00')).toBe('09/12/2026 10:42:30 (UTC+11:00)');
    // Server instants (UTC) in the council's zone.
    expect(when('2026-12-08T23:43:00.000Z', 'Australia/Melbourne')).toBe('09/12/2026 10:43:00 (UTC+11:00)');
    expect(when('2026-12-08T23:43:00.000Z')).toBe('08/12/2026 23:43:00 (UTC)');
  });
});

describe('photo times in the package (Codex review, PR 27)', () => {
  it('a payment ticket keeps its own added time and no place; a plate scan takes the scan time and position', () => {
    const sc = { capturedAt: '2026-12-08T21:20:05.000Z', lat: -37.81, lng: 144.96, accuracyM: 4 };
    const ticket = handoffPhotoMeta('payment_ticket', '2026-12-09T08:31:00.000+11:00', sc);
    expect(ticket).toMatchObject({ capturedAt: '2026-12-09T08:31:00.000+11:00', timeSource: 'added', location: null });
    expect(photoTimes(ticket)).toEqual([['Added on the device', '2026-12-09T08:31:00.000+11:00 (time taken not recorded)']]);
    expect(handoffPhotoMeta('current_scan', null, sc)).toEqual({ capturedAt: sc.capturedAt, timeSource: 'scan', source: 'PlateWatch scan camera', location: { lat: -37.81, lng: 144.96, accuracyM: 4 } });
  });

  it('a scan photo keeps its scan capture time as the time taken', () => {
    expect(photoTimes({ capturedAt: '2026-12-09T08:20:05.000+11:00', timeSource: 'scan' })).toEqual([['Taken', '2026-12-09T08:20:05.000+11:00 (scan capture time)']]);
  });

  it('a shutter time is "Taken"; otherwise only when it was added, and says so', () => {
    expect(photoTimes({ capturedAt: '2026-12-09T08:20:00+11:00', timeSource: 'shutter', addedAt: '2026-12-09T08:21:00+11:00' }))
      .toEqual([['Taken', '2026-12-09T08:20:00+11:00 (camera file time)'], ['Added on the device', '2026-12-09T08:21:00+11:00']]);
    expect(photoTimes({ capturedAt: '2026-12-09T08:21:00+11:00', timeSource: 'added', addedAt: '2026-12-09T08:21:00+11:00' }))
      .toEqual([['Added on the device', '2026-12-09T08:21:00+11:00 (time taken not recorded)']]);
    expect(photoTimes({ capturedAt: '2026-12-09T08:21:00+11:00' })).toEqual([['Added on the device', '2026-12-09T08:21:00+11:00 (time taken not recorded)']]);
    expect(photoTimes({ capturedAt: null })).toEqual([['Taken', '-']]);
  });
});

/** Times TEST_MARK is drawn: pdf-lib writes standard-font text as hex in compressed page streams. */
async function testMarks(bytes: Uint8Array): Promise<number> {
  const pdf = await PDFDocument.load(bytes);
  const hex = Buffer.from(TEST_MARK, 'latin1').toString('hex').toUpperCase();
  let n = 0;
  for (const [, o] of pdf.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFRawStream)) continue;
    let text: string;
    try { text = inflateSync(Buffer.from(o.contents)).toString('latin1'); } catch { text = Buffer.from(o.contents).toString('latin1'); }
    n += text.toUpperCase().split(`<${hex}>`).length - 1;
  }
  return n;
}

describe('test notices (owner 15/12/2026)', () => {
  it('a test server marks every page, top and bottom, and the cover', async () => {
    const bytes = await buildEvidencePackage({ ...input([]), test: true });
    const pages = (await PDFDocument.load(bytes)).getPageCount();
    expect(await testMarks(bytes)).toBe(pages * 2 + 1);
  });

  it('a record signed as a test notice is marked on any server', async () => {
    const bytes = await buildEvidencePackage({ ...input([]), record: { ...record, test: true } });
    expect(await testMarks(bytes)).toBeGreaterThan(0);
  });

  it('a live notice on a live server carries no marking', async () => {
    expect(await testMarks(await buildEvidencePackage(input([])))).toBe(0);
  });
});
