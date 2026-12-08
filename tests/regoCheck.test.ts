import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import checks from '../src/data/registration-checks.json';
import { isEmptyManualCapture, noReadEvent, regoCheckFor } from '../src/lib/regoCheck';

describe('No plate read (field test 2026-12-08 item 4)', () => {
  it('VIN in a Victorian area opens the VicRoads registration enquiry', () => {
    expect(regoCheckFor('VIC')).toEqual({ url: 'https://www.vicroads.vic.gov.au/registration/buy-sell-or-transfer-a-vehicle/check-vehicle-registration/vehicle-registration-enquiry' });
    expect(regoCheckFor(' vic ')?.url).toContain('vicroads.vic.gov.au');
  });

  it('QLD opens the Check Rego app when installed, else its Play page', () => {
    expect(regoCheckFor('QLD')).toEqual({ url: 'https://play.google.com/store/apps/details?id=com.tmr.checkrego', androidPackage: 'com.tmr.checkrego' });
  });

  it('every configured check is https; ACT and TAS wait for the owner; no state, no check', () => {
    for (const st of ['VIC', 'QLD', 'NSW', 'SA', 'WA', 'NT']) expect(regoCheckFor(st)?.url).toMatch(/^https:\/\//);
    expect(regoCheckFor('ACT')).toBeNull();
    expect(regoCheckFor('TAS')).toBeNull();
    expect(regoCheckFor('')).toBeNull();
    expect(regoCheckFor(undefined)).toBeNull();
  });

  it('an app opened by VIN is declared under <queries> in the manifest', () => {
    const manifest = readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
    for (const c of Object.values(checks.states)) {
      const pkg = (c as { androidPackage?: string } | null)?.androidPackage;
      if (pkg) expect(manifest).toContain(`<package android:name="${pkg}" />`);
    }
  });

  it('only an empty shutter capture is held back from the queue', () => {
    expect(isEmptyManualCapture({ manual: true, plate: '' })).toBe(true);
    expect(isEmptyManualCapture({ manual: true, plate: '  ' })).toBe(true);
    expect(isEmptyManualCapture({ manual: true, plate: '1PJ5OD' })).toBe(false);
    expect(isEmptyManualCapture({ manual: false, plate: '' })).toBe(false);
  });

  it('logs no_read with the choice and the state', () => {
    expect(noReadEvent('vin', 'vic')).toEqual({ choice: 'vin', state: 'VIC' });
    expect(noReadEvent('dismiss', undefined)).toEqual({ choice: 'dismiss', state: '' });
  });
});
