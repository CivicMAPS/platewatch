import { describe, expect, it } from 'vitest';
import { describeUpdatePolicy, mayLiveUpdate, mayOfferApk, resolveUpdatePolicy } from '../src/lib/updatePolicy';

describe('update policy (owner 10/12/2026: in-app updates, switchable to Intune)', () => {
  it('an unmanaged device offers APKs in the app and takes live updates', () => {
    const p = resolveUpdatePolicy({ managed: false }, null);
    expect(p).toEqual({ managed: false, apkUpdates: 'in_app', apkUpdatesFrom: 'default', webUpdates: true, webUpdatesFrom: 'default' });
    expect(mayOfferApk(p, true)).toBe(true);
    expect(mayLiveUpdate(p, true)).toBe(true);
  });

  it('device management (Intune) set to managed: the app never offers an APK', () => {
    const p = resolveUpdatePolicy({ managed: true, apkUpdates: 'managed' }, { apkUpdates: 'in_app' });
    expect(p.apkUpdates).toBe('managed');
    expect(p.apkUpdatesFrom).toBe('device-management');
    expect(mayOfferApk(p, true)).toBe(false);
    expect(p.webUpdates).toBe(true);
  });

  it('device management can turn live updates off', () => {
    const p = resolveUpdatePolicy({ managed: true, webUpdates: false }, { webUpdates: true });
    expect(p.webUpdates).toBe(false);
    expect(p.webUpdatesFrom).toBe('device-management');
    expect(mayLiveUpdate(p, true)).toBe(false);
  });

  it("the server's council default applies when device management set nothing", () => {
    const p = resolveUpdatePolicy({ managed: false }, { apkUpdates: 'managed', webUpdates: false });
    expect(p).toMatchObject({ apkUpdates: 'managed', apkUpdatesFrom: 'server', webUpdates: false, webUpdatesFrom: 'server' });
  });

  it('values from an unmanaged device are ignored, and unknown values fall through', () => {
    expect(resolveUpdatePolicy({ managed: false, apkUpdates: 'managed', webUpdates: false }).apkUpdates).toBe('in_app');
    const p = resolveUpdatePolicy({ managed: true, apkUpdates: 'play-store' }, { apkUpdates: 'sideload' });
    expect(p.apkUpdates).toBe('in_app');
    expect(p.apkUpdatesFrom).toBe('default');
  });

  it('the browser app neither offers APKs nor live-updates (it updates from the web)', () => {
    const p = resolveUpdatePolicy(null, null);
    expect(mayOfferApk(p, false)).toBe(false);
    expect(mayLiveUpdate(p, false)).toBe(false);
  });

  it('describes where each setting came from', () => {
    const d = describeUpdatePolicy(resolveUpdatePolicy({ managed: true, apkUpdates: 'managed' }));
    expect(d.apk).toMatch(/device management.*set by your organisation/);
    expect(d.web).toBe('On (default)');
  });
});
