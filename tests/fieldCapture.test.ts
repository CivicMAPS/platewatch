import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { captureToRow, capturesFromKml, streetName, type FieldCapture } from '../src/lib/fieldCapture';
import { parseImportFile, type TimedDraft } from '../src/lib/importer';
import { crc32, unzipEntry, zipStore } from '../src/lib/zip';

const fixture = (f: string) => readFileSync(`datasets/copp-field-capture-2026-12/source/${f}`, 'utf8');
const capture = (description: string, title = 'x'): FieldCapture => ({ line: 2, title, date: '', lat: -37.85, lng: 144.98, description, photos: [] });

describe('field-capture descriptions', () => {
  it('reads segment, permit area, patrol zone, side, PayStay, meter and the sign', () => {
    const { row } = captureToRow(
      capture('RD SEGMENT ID 229426 RPA-8 PEA-4 LORNE STREET          from ST Kilda Rd to Queens Ln MELBOURNE 3004 South side  PayStay 33882220 Meter ID LNP2 2P TICKET / Mon-Fri / 0800-1800   '),
    );
    expect(row).toMatchObject({
      road_segment_id: '229426', rpa: '8', patrol_zone: '4', street: 'Lorne Street', from_street: 'St Kilda Road', to_street: 'Queens Lane', suburb: 'Melbourne',
      side: 'south', paystay_zones: '33882220:LNP2', restrictions_status: 'supplied', control: 'ticket', sign: '2P', days: 'Mon-Fri', start: '08:00', end: '18:00',
    });
    expect(row!.notes).not.toMatch(/Side not recorded/);
  });

  it('leaves an unrecorded side as both, with a note, and takes the PayStay zone from the name', () => {
    const { row } = captureToRow(capture('ROY ST    From St Kilda Rd to Queens Ln  4P TICKET  MON-FRI  0800-1800 ', '33882250-W'));
    expect(row).toMatchObject({ street: 'Roy Street', side: 'both', sign: '4P', days: 'MON-FRI', paystay_zones: '33882250' });
    expect(row!.notes).toMatch(/Side not recorded/);
    expect(row!.notes).toMatch(/PayStay zone 33882250 from the capture's name/);
  });

  it('reads a permit zone and a capture with only a name as a placeholder', () => {
    expect(captureToRow(capture('RPA-9 WELLINGTON       from ROBERTSON AV to St KILDA Rf PERMIT ZONE ')).row).toMatchObject({ rpa: '9', control: 'permit_zone', sign: 'PZ', from_street: 'Robertson Avenue' });
    expect(captureToRow(capture('', 'odessa-st_from_argyle-st_to_alma-rd')).row).toMatchObject({ street: 'Odessa Street', from_street: 'Argyle Street', to_street: 'Alma Road', restrictions_status: 'pending_field_capture' });
  });

  it('stops an all-caps cross street at its street type, before the suburb (review)', () => {
    expect(captureToRow(capture('LORNE STREET FROM ST KILDA ROAD TO QUEENS LANE MELBOURNE 3004 South side 2P TICKET / Mon-Fri / 0800-1800')).row).toMatchObject({
      street: 'Lorne Street', from_street: 'St Kilda Road', to_street: 'Queens Lane', suburb: 'Melbourne', side: 'south',
    });
    expect(captureToRow(capture('ROY ST from Queens Rd to Queens Ln SOUTH MELBOURNE 3205 2P')).row).toMatchObject({ to_street: 'Queens Lane', suburb: 'South Melbourne' });
  });

  it('keeps the whole day expression (review)', () => {
    expect(captureToRow(capture('LORNE ST from St Kilda Rd to Queens Ln 2P TICKET / Mon-Fri,Sat / 0800-1800')).row).toMatchObject({ days: 'Mon-Fri,Sat' });
    expect(captureToRow(capture('LORNE ST from St Kilda Rd to Queens Ln 2P / Mon, Wed & Fri / 0800-1800')).row).toMatchObject({ days: 'Mon, Wed & Fri' });
  });

  it('reports a capture without a street instead of guessing it', () => {
    const r = captureToRow(capture('2P TICKET  MON-FRI  0800-1600', '33882242-SKP7'));
    expect(r.row).toBeNull();
    expect(r.problem).toMatch(/33882242-SKP7: street and cross streets not recorded/);
  });

  it('keeps Saint in street names', () => {
    expect(streetName('ST Kilda Rd')).toBe('St Kilda Road');
    expect(streetName('St')).toBe('St');
  });
});

describe('field-capture files through the importer', () => {
  for (const f of ['AM_Export_1.csv', 'AM_Export_1.kml']) {
    it(`${f}: one list per kerb and sign, repeats merged, gaps reported`, () => {
      const r = parseImportFile(fixture(f), f);
      expect(r.kind).toBe('field-capture');
      const timed = r.drafts.filter((d): d is TimedDraft => d.kind === 'timed');
      expect(timed.map((d) => d.list.name)).toEqual([
        'Lorne St, St Kilda Rd – Queens Lane (S)',
        'Beatrice St, Queens Lane – Queens Rd (N)',
        'Beatrice St, St Kilda Rd – Queens Lane (N)',
        'Roy St, Queens Rd – Queens Lane',
        'Roy St, St Kilda Rd – Queens Lane',
        'Odessa St, Argyle St – Alma Rd',
      ]);
      // Captures at both ends of a zone give one limit, from A to B (owner 27/12/2026).
      expect(timed.map((d) => d.list.restrictions.length)).toEqual([0, 0, 0, 0, 0, 0]);
      expect(timed.map((d) => d.list.untimedControls?.map((c) => [c.control, !!c.section?.a, !!c.section?.b]))).toEqual([...Array(5).fill([['time_limit', true, true]]), undefined]);
      const lorne = timed[0]!.list;
      expect(lorne).toMatchObject({ rpa: '8', patrolZone: '4', roadSegmentId: '229426' });
      expect(lorne.untimedControls![0]).toMatchObject({ signMinutes: 120, days: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '18:00', spaceType: 'ticket', paidBy: { payStay: ['33882220'] } });
      expect(lorne.payment?.meters).toEqual([{ id: 'LNP2', easyPark: [], payStay: ['33882220'] }]);
      expect(timed[5]!.pending).toBe(true);
      // SKP7 has no street; the permit zone has no council in a raw capture.
      expect(r.issues.map((i) => i.message)).toEqual([
        expect.stringMatching(/33882242-SKP7: street/),
        expect.stringMatching(/33882242-SKP7: street/),
        expect.stringMatching(/permit zone needs its council/),
      ]);
      if (f.endsWith('.kml')) expect(lorne.notes).toMatch(/photos 33882220_LORNE-ST\.jpg/);
    });
  }
});

describe('unzipEntry', () => {
  it('reads a stored entry', async () => {
    const zip = zipStore([{ name: 'images/a.jpg', data: 'jpeg' }, { name: 'doc.kml', data: '<kml/>' }]);
    const e = await unzipEntry(await zip.arrayBuffer(), (n) => n.endsWith('.kml'));
    expect(new TextDecoder().decode(e!.data)).toBe('<kml/>');
  });

  it('reads a deflated entry (as KMZ files are written)', async () => {
    const enc = new TextEncoder();
    const name = enc.encode('doc.kml');
    const text = enc.encode(fixture('AM_Export_1.kml'));
    const packed = deflateRawSync(text);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(8, 8, true);
    local.setUint16(26, name.length, true);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(10, 8, true);
    cd.setUint32(16, crc32(text), true);
    cd.setUint32(20, packed.length, true);
    cd.setUint32(24, text.length, true);
    cd.setUint16(28, name.length, true);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, 1, true);
    end.setUint16(10, 1, true);
    end.setUint32(12, 46 + name.length, true);
    end.setUint32(16, 30 + name.length + packed.length, true);
    const buf = await new Blob([new Uint8Array(local.buffer), name, packed, new Uint8Array(cd.buffer), name, new Uint8Array(end.buffer)]).arrayBuffer();
    const e = await unzipEntry(buf, (n) => n.endsWith('.kml'));
    expect(capturesFromKml(new TextDecoder().decode(e!.data))).toHaveLength(16);
  });
});

describe('datasets/copp-field-capture-2026-12', () => {
  it('imports without issues: 5 timed lists, 1 permit zone, 1 placeholder', () => {
    const f = 'copp-field-capture-2026-12-timed-segments.csv';
    const r = parseImportFile(readFileSync(`datasets/copp-field-capture-2026-12/${f}`, 'utf8'), f);
    expect(r.kind).toBe('timed-csv');
    expect(r.issues).toEqual([]);
    expect(r.skipped).toEqual([]);
    const timed = r.drafts.filter((d): d is TimedDraft => d.kind === 'timed');
    expect(timed.filter((d) => !d.pending).map((d) => d.list.restrictions.map((x) => x.code).join())).toEqual(['2P', '2P', '2P', '2P', '4P']);
    expect(timed.filter((d) => d.pending)).toHaveLength(1);
    expect(r.drafts.filter((d) => d.kind === 'permit_zone').map((d) => d.list)).toEqual([expect.objectContaining({ councilCode: 'copp', rpa: '9' })]);
    expect(new Set(timed.map((d) => d.list.externalId)).size).toBe(6);
  });
});

describe('datasets/copp-areas-5-6', () => {
  it('imports without issues: 25 placeholders, 20 in zone 5 and 5 in zone 6', () => {
    const f = 'copp-areas-5-6-timed-segments.csv';
    const r = parseImportFile(readFileSync(`datasets/copp-areas-5-6/${f}`, 'utf8'), f);
    expect(r.kind).toBe('timed-csv');
    expect(r.issues).toEqual([]);
    expect(r.skipped).toEqual([]);
    const timed = r.drafts.filter((d): d is TimedDraft => d.kind === 'timed');
    expect(timed).toHaveLength(25);
    expect(timed.every((d) => d.pending)).toBe(true);
    expect(new Set(timed.map((d) => d.list.externalId)).size).toBe(25);
  });
});

describe('datasets/com-vert-scan-lists-2026-05', () => {
  it('imports without issues: 13 City of Melbourne placeholders', () => {
    const f = 'com-vert-scan-lists-timed-segments.csv';
    const r = parseImportFile(readFileSync(`datasets/com-vert-scan-lists-2026-05/${f}`, 'utf8'), f);
    expect(r.kind).toBe('timed-csv');
    expect(r.issues).toEqual([]);
    expect(r.skipped).toEqual([]);
    const timed = r.drafts.filter((d): d is TimedDraft => d.kind === 'timed');
    expect(timed).toHaveLength(13);
    expect(timed.every((d) => d.pending && d.list.externalId?.startsWith('com-'))).toBe(true);
    expect(new Set(timed.map((d) => d.list.externalId)).size).toBe(13);
    expect(timed.filter((d) => d.list.payment?.easyPark.length).map((d) => d.list.payment!.easyPark)).toEqual([['7519'], ['7518'], ['7571'], ['7754']]);
  });
});

