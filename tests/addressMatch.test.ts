import { describe, expect, it } from 'vitest';
import { ADDRESS_MATCH, addressMatch } from '../src/lib/addressMatch';
import { parseBackup, BACKUP_SCHEMA } from '../src/lib/backup';
import { parseImportFile } from '../src/lib/importer';
import type { AllowDraft } from '../src/lib/importer';
import { allow } from './fixtures';

// Synthetic address point and offsets; no real permit holder data.
const point = { lat: -37.85, lng: 144.95 };
const north = (m: number) => point.lat + m / 111_320;
const fix = (metresNorth: number, accuracy = 5) => ({ latitude: north(metresNorth), longitude: point.lng, accuracy });

describe('resident permit address match (owner direction 9/12/2026)', () => {
  it('cues dismissal when a fresh, accurate fix is at the address', () => {
    expect(addressMatch(point, fix(10), 2_000)).toEqual({ status: 'at_address', distanceM: 10, accuracyM: 5 });
    expect(addressMatch(point, fix(ADDRESS_MATCH.maxDistanceM), 0).status).toBe('at_address');
  });

  it('asks for visual confirmation, with the reason, when confidence is not met', () => {
    expect(addressMatch(undefined, fix(0), 0)).toEqual({ status: 'confirm', reason: 'no_address_point' });
    expect(addressMatch(point, null, null)).toEqual({ status: 'confirm', reason: 'no_fix' });
    expect(addressMatch(point, fix(5), ADDRESS_MATCH.maxFixAgeMs + 1)).toMatchObject({ status: 'confirm', reason: 'stale_fix' });
    expect(addressMatch(point, fix(5, 40), 0)).toMatchObject({ status: 'confirm', reason: 'poor_accuracy', accuracyM: 40 });
    expect(addressMatch(point, fix(5, Number.NaN), 0)).toMatchObject({ status: 'confirm', reason: 'poor_accuracy' });
    expect(addressMatch(point, fix(60), 0)).toEqual({ status: 'confirm', reason: 'too_far', distanceM: 60, accuracyM: 5 });
  });

  it('compares the measured distance, rounding only what it reports (PR 26 review)', () => {
    expect(addressMatch(point, fix(24.6), 0)).toEqual({ status: 'at_address', distanceM: 25, accuracyM: 5 });
    expect(addressMatch(point, fix(25.4), 0)).toEqual({ status: 'confirm', reason: 'too_far', distanceM: 25, accuracyM: 5 });
  });

  it('treats an unknown fix age as fresh', () => {
    expect(addressMatch(point, fix(3), undefined).status).toBe('at_address');
  });
});

describe('address point columns', () => {
  const head = 'list_name,plate,permit_no,street_number,street,address_lat,address_lng';
  const entries = (rows: string[]) => {
    const r = parseImportFile([head, ...rows].join('\n'), 'permits.csv');
    return { issues: r.issues, entries: r.drafts.flatMap((d) => (d as AllowDraft).list.entries) };
  };

  it('stores the address point with the registered address', () => {
    const { issues, entries: [e] } = entries(['Test,TEST01,RP-2026-0001,1,Test Street,-37.85,144.95']);
    expect(issues).toEqual([]);
    expect(e!.address).toEqual({ streetNumber: '1', street: 'Test Street', location: { lat: -37.85, lng: 144.95 } });
  });

  it('leaves the point out when both columns are blank', () => {
    const { entries: [e] } = entries(['Test,TEST01,RP-2026-0001,1,Test Street,,']);
    expect(e!.address).toEqual({ streetNumber: '1', street: 'Test Street' });
  });

  it('rejects a half-given or invalid point', () => {
    const { issues, entries: es } = entries(['Test,TEST01,RP-2026-0001,1,Test Street,-37.85,', 'Test,TEST02,RP-2026-0002,2,Test Street,abc,144.95', 'Test,TEST03,RP-2026-0003,3,Test Street,95,144.95']);
    expect(issues.map((i) => i.row)).toEqual([2, 3, 4]);
    expect(es).toEqual([]);
  });

  it('survives a backup round trip and drops a malformed point', () => {
    const file = (address: unknown) => JSON.stringify({ schema: BACKUP_SCHEMA, version: 1, lists: [allow(['TEST01'], { entries: [{ plate: 'TEST01', key: 'TEST01', address } as never] })], observations: [], scans: [] });
    const read = (address: unknown) => { const l = parseBackup(file(address)).lists[0]; return l?.type === 'allow' ? l.entries[0]?.address : undefined; };
    expect(read({ streetNumber: '1', street: 'Test Street', location: { lat: -37.85, lng: 144.95 } })).toEqual({ streetNumber: '1', street: 'Test Street', location: { lat: -37.85, lng: 144.95 } });
    expect(read({ streetNumber: '1', street: 'Test Street', location: { lat: '-37.85', lng: 144.95 } })).toEqual({ streetNumber: '1', street: 'Test Street' });
  });
});
