import { describe, expect, it } from 'vitest';
import { planUpdate, releaseUrl, skipReason, withTimeout, type ReleaseInfo } from '../src/lib/appUpdate';
import { resolveUpdatePolicy } from '../src/lib/updatePolicy';

const SIGNER = 'bf5ef83e6d17b3dce6b4eb e19634d00c2693aa7b463b3a948438cd96d1e8f508'.replace(/ /g, '');
const release = (o: Partial<ReleaseInfo> = {}): ReleaseInfo => ({
  apk: { version: '1.5.0', versionCode: 120, sha256: 'a'.repeat(64), size: 9e6, signerSha256: SIGNER, url: '/api/app/release/apk/x.apk' },
  web: { build: 121, sha256: 'b'.repeat(64), size: 2e6, nativeHash: 'aa5ea2b0aa5ea2b0', url: '/api/app/release/web/y.zip' },
  publishedAt: '2026-12-10T00:00:00Z',
  defaults: {},
  ...o,
});
const installed = { versionCode: 110, nativeHash: 'aa5ea2b0aa5ea2b0', webBuild: 110, signerSha256: 'BF:5E:F8:3E:6D:17:B3:DC:E6:B4:EB:E1:96:34:D0:0C:26:93:AA:7B:46:3B:3A:94:84:38:CD:96:D1:E8:F5:08' };
const open = resolveUpdatePolicy({ managed: false }, null);

describe('planUpdate (Android app updates)', () => {
  it('a newer APK is offered, and no live bundle is downloaded alongside it', () => {
    const p = planUpdate(release(), installed, open);
    expect(p.apk?.versionCode).toBe(120);
    expect(p.web).toBeNull();
  });

  it('with the APK current, a newer web build for the same native layer is downloaded', () => {
    const p = planUpdate(release(), { ...installed, versionCode: 120 }, open);
    expect(p.apk).toBeNull();
    expect(p.web?.build).toBe(121);
  });

  it('a web build for another native layer is never offered', () => {
    expect(planUpdate(release(), { ...installed, versionCode: 120, nativeHash: 'ffffffffffffffff' }, open).web).toBeNull();
    // A local developer build has no native fingerprint.
    expect(planUpdate(release(), { ...installed, versionCode: 120, nativeHash: 'dev' }, open).web).toBeNull();
  });

  it('a web build no newer than the running one is not downloaded again', () => {
    expect(planUpdate(release(), { ...installed, versionCode: 120, webBuild: 121 }, open).web).toBeNull();
  });

  it('device management (Intune) managing APKs: no prompt, live updates still apply', () => {
    const managed = resolveUpdatePolicy({ managed: true, apkUpdates: 'managed' }, null);
    const p = planUpdate(release(), { ...installed, webBuild: 110 }, managed);
    expect(p.apk).toBeNull();
    // Without the APK, the live bundle for this native layer still applies.
    expect(p.web?.build).toBe(121);
  });

  it('live updates turned off by the council or device management', () => {
    const off = resolveUpdatePolicy(null, { webUpdates: false });
    expect(planUpdate(release(), { ...installed, versionCode: 120 }, off).web).toBeNull();
  });

  it('an APK signed with another key is not offered (it could not install over this one)', () => {
    expect(planUpdate(release(), { ...installed, signerSha256: '47BC36' + '0'.repeat(58) }, open).apk).toBeNull();
  });

  it('nothing outside the Android app, and nothing when the server published nothing', () => {
    expect(planUpdate(release(), installed, open, false)).toEqual({ apk: null, web: null });
    expect(planUpdate(null, installed, open)).toEqual({ apk: null, web: null });
    expect(planUpdate(release({ apk: null, web: null }), installed, open)).toEqual({ apk: null, web: null });
  });
});

describe('releaseUrl', () => {
  it('resolves server paths against the backend URL, https only', () => {
    expect(releaseUrl('https://api.example.au/', '/api/app/release')).toBe('https://api.example.au/api/app/release');
    expect(releaseUrl('https://api.example.au/base', '/api/app/release/apk/x.apk')).toBe('https://api.example.au/api/app/release/apk/x.apk');
    expect(() => releaseUrl('http://api.example.au', '/api/app/release')).toThrow(/https/);
  });
});

// Owner 12/12/2026: a check never hangs silently, and a skipped live update says why.
describe('update check feedback', () => {
  it('withTimeout passes a result through and names the stalled step', async () => {
    await expect(withTimeout(Promise.resolve(7), 50, 'Reading this device')).resolves.toBe(7);
    await expect(withTimeout(new Promise(() => {}), 20, 'Asking the PlateWatch server')).rejects.toThrow('Asking the PlateWatch server: no answer after 0 s.');
  });

  it('skipReason explains why a published live update was not applied', () => {
    const current = { ...installed, versionCode: 120 };
    const why = (inst: typeof installed, policy = open) => skipReason(release(), inst, policy, planUpdate(release(), inst, policy));
    expect(why(current)).toBeUndefined(); // offered
    expect(why({ ...current, webBuild: 121 })).toBeUndefined(); // already current
    expect(why({ ...current, nativeHash: 'ffffffffffffffff' })).toMatch(/another Android version/);
    expect(why({ ...current, nativeHash: 'dev' })).toMatch(/development build/);
    expect(why(installed)).toMatch(/new Android version/);
    expect(why(current, resolveUpdatePolicy({ managed: true, webUpdates: false }, null))).toMatch(/off for this device/);
  });
});

describe('shouldApplyAtLaunch (staged live update)', () => {
  it('applies a newer staged bundle that has not failed', async () => {
    const { shouldApplyAtLaunch } = await import('../src/lib/appUpdate');
    expect(shouldApplyAtLaunch({ id: 'a', version: '301', status: 'pending' }, 'builtin', 298)).toBe(true);
  });
  it('never applies a failed, current, older or non-numeric bundle', async () => {
    const { shouldApplyAtLaunch } = await import('../src/lib/appUpdate');
    expect(shouldApplyAtLaunch(null, 'builtin', 298)).toBe(false);
    expect(shouldApplyAtLaunch({ id: 'a', version: '301', status: 'error' }, 'builtin', 298)).toBe(false);
    expect(shouldApplyAtLaunch({ id: 'a', version: '301', status: 'success' }, 'a', 298)).toBe(false);
    expect(shouldApplyAtLaunch({ id: 'a', version: '298', status: 'pending' }, 'builtin', 298)).toBe(false);
    expect(shouldApplyAtLaunch({ id: 'a', version: '1.4.0', status: 'pending' }, 'builtin', 298)).toBe(false);
  });
});
