import { describe, expect, it } from 'vitest';
import { getOutbox } from '../src/lib/db';
import { buildMissingListReport, buildReport, isPlaceholderList, missingListReports, reportJson, reportsForList, saveRestrictionReport } from '../src/lib/restrictionReport';
import { timed } from './fixtures';

// WS3 3.2 (OQ26-14): placeholder segments are reported, not scanned.
const placeholder = timed({ id: 'ph-1', restrictions: [], displayId: 'com-20055', roadSegmentId: 'com-20055', segment: { street: 'Little Bourke Street', fromStreet: 'Swanston St', toStreet: 'Elizabeth St', side: 'south', suburb: 'Melbourne' } });
const photo = { image: new Blob([new Uint8Array([1, 2, 3, 250])], { type: 'image/jpeg' }), sha256: 'a'.repeat(64), capturedAt: 1 };

describe('missing-restrictions report (OQ26-14)', () => {
  it('a timed segment with no restrictions or untimed controls is a placeholder', () => {
    expect(isPlaceholderList(placeholder)).toBe(true);
    expect(isPlaceholderList(timed({}))).toBe(false);
    expect(isPlaceholderList({ ...placeholder, untimedControls: [{ code: 'NS' } as never] })).toBe(false);
    // Owner 11/12/2026: checked as having no timed restrictions is not a placeholder.
    expect(isPlaceholderList({ ...placeholder, noTimedRestrictions: true })).toBe(false);
  });

  it('the sign photo is mandatory; the side is as confirmed or corrected', () => {
    expect(buildReport({ list: placeholder, side: 'south', note: '', photo: undefined, location: null, officerNumber: '4471' })).toEqual({ error: 'Photo of the parking sign required.' });
    const r = buildReport({ list: placeholder, side: 'north', note: ' 2P ', photo, location: null, officerNumber: '4471', now: 5 });
    expect(r).toMatchObject({ listId: 'ph-1', displayId: 'com-20055', listedSide: 'south', side: 'north', note: '2P', reportedAt: 5 });
  });

  it('saved and queued together; sent with the photo as base64', async () => {
    const r = buildReport({ list: placeholder, side: 'south', note: '', photo, location: null, officerNumber: '4471' });
    if ('error' in r) throw new Error(r.error);
    await saveRestrictionReport(r);
    expect((await reportsForList('ph-1')).map((x) => x.id)).toEqual([r.id]);
    expect((await getOutbox()).some((o) => o.kind === 'restrictionReport' && o.id === r.id)).toBe(true);
    const json = await reportJson(r);
    expect(json.location).toBeNull();
    expect(json.photo).toEqual({ sha256: photo.sha256, capturedAt: 1, jpegBase64: Buffer.from([1, 2, 3, 250]).toString('base64') });
    expect((await reportJson({
      ...r, location: { latitude: 0, longitude: 144.96, accuracy: 4, altitude: null,
        altitudeAccuracy: null, heading: null, speed: null, timestamp: 1 },
    })).location).toEqual({ lat: 0, lng: 144.96, accuracyM: 4 });
  });
});

describe('missing-list report (decision 3c)', () => {
  const ask = { street: ' Acland Street ', fromStreet: 'Barkly St', toStreet: 'Carlisle St', suburb: 'St Kilda', side: 'east' as const, note: '', photo, location: null, officerNumber: '4471', now: 7 };

  it('needs the street, both cross streets and the sign photo', () => {
    expect(buildMissingListReport({ ...ask, street: ' ' })).toEqual({ error: 'Street required.' });
    expect(buildMissingListReport({ ...ask, toStreet: '' })).toEqual({ error: 'Both cross streets required.' });
    expect(buildMissingListReport({ ...ask, photo: undefined })).toEqual({ error: 'Photo of the parking sign required.' });
    expect(buildMissingListReport(ask)).toMatchObject({ kind: 'missing_list', listId: '', street: 'Acland Street', side: 'east', reportedAt: 7 });
  });

  it('is queued like any report and sent naming no list', async () => {
    const r = buildMissingListReport({ ...ask, note: ' 2P 8-6 ' });
    if ('error' in r) throw new Error(r.error);
    await saveRestrictionReport(r);
    expect((await missingListReports()).map((x) => x.id)).toEqual([r.id]);
    expect((await getOutbox()).some((o) => o.kind === 'restrictionReport' && o.id === r.id)).toBe(true);
    const json = await reportJson(r);
    expect(json).toMatchObject({ kind: 'missing_list', street: 'Acland Street', fromStreet: 'Barkly St', toStreet: 'Carlisle St', side: 'east', note: '2P 8-6' });
    for (const k of ['listId', 'listName', 'listedSide']) expect(json).not.toHaveProperty(k);
  });
});
