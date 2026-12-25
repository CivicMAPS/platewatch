import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { nativeHash } from '../scripts/native-hash.mjs';
import { nextManifest } from '../scripts/release-manifest.mjs';
import { planUpdate, type ReleaseInfo } from '../src/lib/appUpdate';
import { resolveUpdatePolicy } from '../src/lib/updatePolicy';

const root = mkdtempSync(join(tmpdir(), 'platewatch-native-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const gradle = (version: string, minSdk = 24) => `android {\n    defaultConfig {\n        minSdkVersion ${minSdk}\n        versionName "${version}"\n    }\n}\n`;
/** The fingerprint of a small app with this build.gradle. */
function hashOf(text: string): string {
  mkdirSync(join(root, 'android/app'), { recursive: true });
  writeFileSync(join(root, 'android/app/build.gradle'), text);
  writeFileSync(join(root, 'capacitor.config.ts'), 'export default {};\n');
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/@capacitor/core': { version: '7.0.0' } } }));
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  return nativeHash(root);
}

/** What a handset on `from` is offered once `to` is published. */
function offered(from: string, to: string, apkUpdates: 'in_app' | 'managed') {
  const sha = (c: string) => c.repeat(64);
  const release = (build: number, c: string, native: string) => ({
    commit: c, publishedAt: 't',
    apk: { version: c, versionCode: build, sha256: sha(c), size: 1, signerSha256: sha('b'), url: '' },
    web: { build, sha256: sha(c), size: 1, nativeHash: native, url: '' },
  });
  const m = nextManifest(nextManifest(null, release(10, '1', from)), release(11, '2', to));
  const info: ReleaseInfo = { ...m, defaults: { apkUpdates, webUpdates: true } };
  const plan = planUpdate(info, { versionCode: 10, webBuild: 10, nativeHash: from, signerSha256: sha('b') }, resolveUpdatePolicy(null, info.defaults));
  return { apk: plan.apk?.versionCode ?? null, web: plan.web?.build ?? null };
}

// Review of PR 169: the versionName bump of every release changed the fingerprint, so a web-only
// release reached handsets as an APK, and managed handsets not at all.
describe('native fingerprint (scripts/native-hash.mjs)', () => {
  it('a new version label alone reaches every handset as a live update', () => {
    const [from, to] = [hashOf(gradle('1.9.1')), hashOf(gradle('1.9.2'))];
    expect(to).toBe(from);
    for (const policy of ['in_app', 'managed'] as const) expect(offered(from, to, policy)).toEqual({ apk: null, web: 11 });
  });

  it('a native change still needs the new APK, with or without a new label', () => {
    const from = hashOf(gradle('1.9.1'));
    for (const version of ['1.9.1', '1.9.2']) {
      const to = hashOf(gradle(version, 26));
      expect(to).not.toBe(from);
      expect(offered(from, to, 'in_app')).toEqual({ apk: 11, web: null });
      expect(offered(from, to, 'managed')).toEqual({ apk: null, web: null });
    }
  });

  it('stops when the version label is missing or not a single plain one', () => {
    expect(() => hashOf('android {}\n')).toThrow(/versionName/);
    expect(() => hashOf(gradle('1.9.1') + gradle('1.9.2'))).toThrow(/versionName/);
  });
});
