/**
 * Field reliability workplan 17/12/2026, package 9: why a resident permit's address could not be
 * checked, told apart (the field export had seven checks, all `no_address_point`).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolvePermitAddress, type MelbourneAddressIndex } from '../src/lib/melbourneAddresses';
import type { GeoFix } from '../src/lib/types';
import { timed } from './fixtures';

const index = JSON.parse(readFileSync('public/melbourne/address-index.json', 'utf8')) as MelbourneAddressIndex;
const fix: GeoFix = { latitude: -37.795161, longitude: 144.957768, accuracy: 1, altitude: null, altitudeAccuracy: null, heading: null, speed: null, timestamp: 0 };
const royal = { street: 'Royal Pde.', streetNumber: '61' };
const comKerb = timed({ id: 'k', displayId: 'com-22363', roadSegmentId: '22363' });
const noSegment = timed({ id: 'n', displayId: undefined, externalId: undefined, roadSegmentId: undefined });
const run = (patch: Partial<Parameters<typeof resolvePermitAddress>[0]>) =>
  resolvePermitAddress({ address: royal, council: 'com', list: comKerb, directory: index, fix, ageMs: 1000, ...patch });

describe('package 9: permit address resolution', () => {
  it('matches through the directory on a Melbourne kerb', () => {
    expect(run({})).toMatchObject({ status: 'at_address', path: 'directory' });
  });

  it('tells apart: no address, directory not loaded, no council segment, no point elsewhere', () => {
    expect(run({ address: undefined })).toMatchObject({ status: 'confirm', reason: 'no_address', path: 'none' });
    expect(run({ directory: null })).toMatchObject({ status: 'confirm', reason: 'directory_unavailable', path: 'directory' });
    expect(run({ list: noSegment })).toMatchObject({ status: 'confirm', reason: 'no_segment' });
    expect(run({ council: 'copp' })).toMatchObject({ status: 'confirm', reason: 'no_address_point', path: 'none' });
  });

  it('uses the permit’s own point first, whatever the council', () => {
    const address = { ...royal, location: { lat: fix.latitude, lng: fix.longitude } };
    expect(run({ address, council: 'copp', directory: null })).toMatchObject({ status: 'at_address', path: 'point' });
  });

  it('never decides against the vehicle on missing data: every unresolved check asks the officer', () => {
    for (const r of [run({ address: undefined }), run({ directory: null }), run({ list: noSegment }), run({ fix: null }), run({ ageMs: 60_000 })]) {
      expect(r.status).toBe('confirm');
    }
  });
});
