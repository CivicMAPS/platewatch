import { describe, expect, it } from 'vitest';
import { parseManifest, registerReleases, releaseResponse } from '../server/releases';
import { Router, type Ctx } from '../server/http';
import type { PhotoStorage } from '../server/photoStorage';
import { nextManifest } from '../scripts/release-manifest.mjs';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const SIGNER = 'bf5ef83e6d17b3dce6b4ebe19634d00c2693aa7b463b3a948438cd96d1e8f508';
const manifest = {
  schema: 1,
  publishedAt: '2026-12-10T21:00:00Z',
  commit: 'abc1234',
  apk: { version: '1.5.0', versionCode: 240, sha256: A, size: 1000, key: `apk/${A}.apk`, signerSha256: SIGNER },
  web: { build: 240, sha256: B, size: 500, key: `web/${B}.zip`, nativeHash: 'f'.repeat(64) },
};

const store = (files: Record<string, string | Buffer>): PhotoStorage => ({
  put: async () => {},
  get: async (key) => {
    const f = files[key];
    if (f === undefined) throw Object.assign(new Error(`ENOENT: ${key}`), { name: 'Error' });
    return Buffer.isBuffer(f) ? f : Buffer.from(f);
  },
});

function serve(files: Record<string, string | Buffer>, defaults = {}) {
  const r = new Router();
  registerReleases((m, p, h) => r.on(m, p, h), store(files), defaults);
  return async (path: string) => {
    const m = r.match('GET', path);
    if (!m || m === 'method') return { status: 404 };
    const sent: { status?: number; headers?: Record<string, string>; body?: Buffer } = {};
    const res = {
      headersSent: false,
      writeHead(status: number, headers: Record<string, string>) { sent.status = status; sent.headers = headers; },
      end(body: Buffer) { sent.body = body; },
    };
    try {
      const out = await m.handler({ params: m.params, res } as unknown as Ctx);
      return out === undefined ? sent : { status: 200, json: out };
    } catch (e) {
      return { status: (e as { status?: number }).status ?? 500 };
    }
  };
}

describe('app releases (in-app updates, owner 10/12/2026)', () => {
  it('accepts the manifest CI writes', () => {
    expect(parseManifest(manifest).apk?.versionCode).toBe(240);
    expect(parseManifest({ ...manifest, apk: null }).apk).toBeNull();
  });

  it('refuses a manifest whose files are not named by their SHA-256, or a bad hash', () => {
    expect(() => parseManifest({ ...manifest, apk: { ...manifest.apk, key: 'apk/latest.apk' } })).toThrow(/apk/);
    expect(() => parseManifest({ ...manifest, web: { ...manifest.web, sha256: 'xyz', key: 'web/xyz.zip' } })).toThrow(/web/);
    expect(() => parseManifest({ ...manifest, web: { ...manifest.web, nativeHash: '../x' } })).toThrow(/web/);
    expect(() => parseManifest({ ...manifest, schema: 2 })).toThrow(/schema/);
  });

  it('serves the manifest without storage keys, with the council defaults', async () => {
    const get = serve({ 'latest.json': JSON.stringify(manifest) }, { apkUpdates: 'managed' });
    const out = (await get('/api/app/release')) as { json: ReturnType<typeof releaseResponse> };
    expect(out.json.apk).toMatchObject({ versionCode: 240, url: `/api/app/release/apk/${A}.apk` });
    expect(out.json.web).toMatchObject({ build: 240, url: `/api/app/release/web/${B}.zip` });
    expect(JSON.stringify(out.json)).not.toContain('"key"');
    expect(out.json.defaults).toEqual({ apkUpdates: 'managed' });
  });

  it('offers nothing when there is no release yet, or the manifest is broken', async () => {
    expect(((await serve({})('/api/app/release')) as { json: { apk: unknown; web: unknown } }).json).toMatchObject({ apk: null, web: null });
    expect(((await serve({ 'latest.json': '{"schema":1,"apk":{"key":"x"}}' })('/api/app/release')) as { json: { apk: unknown } }).json.apk).toBeNull();
  });

  it('serves a release file by its SHA-256 only', async () => {
    const get = serve({ [`apk/${A}.apk`]: Buffer.from('APK'), [`web/${B}.zip`]: Buffer.from('ZIP') });
    const apk = (await get(`/api/app/release/apk/${A}.apk`)) as { status: number; headers: Record<string, string>; body: Buffer };
    expect(apk.status).toBe(200);
    expect(apk.body.toString()).toBe('APK');
    expect(apk.headers['Content-Type']).toBe('application/vnd.android.package-archive');
    expect(apk.headers['X-Content-SHA256']).toBe(A);
    expect(((await get(`/api/app/release/web/${B}.zip`)) as { body: Buffer }).body.toString()).toBe('ZIP');
    expect((await get('/api/app/release/apk/latest.apk')).status).toBe(404);
    expect((await get(`/api/app/release/web/${A}.zip`)).status).toBe(404);
  });
});

describe('release manifest (scripts/release-manifest.mjs)', () => {
  const sha = (c: string) => c.repeat(64);
  const apk = (code: number, c: string) => ({ version: '1.5.0', versionCode: code, sha256: sha(c), size: 9, key: `apk/${sha(c)}.apk`, signerSha256: sha('b') });
  const web = (build: number, c: string, nativeHash: string) => ({ build, sha256: sha(c), size: 2, key: `web/${sha(c)}.zip`, nativeHash });

  it('rejects damaged history and late publishing jobs', () => {
    const release = { commit: 'abc', publishedAt: 't', apk: apk(10, '1'), web: web(10, '2', 'aa'.repeat(8)) };
    expect(() => nextManifest({}, release)).toThrow(/Invalid previous/);
    expect(() => nextManifest(release, release)).toThrow(/increase/);
    expect(() => nextManifest(release, { ...release, web: web(9, '3', 'bb'.repeat(8)) })).toThrow(/increase/);
  });

  it('the first release offers its APK and bundle', () => {
    const m = nextManifest(null, { commit: 'abc', publishedAt: 't', apk: apk(10, '1'), web: web(10, '2', 'aa'.repeat(8)) });
    expect(parseManifest(m).apk?.versionCode).toBe(10);
  });

  it('a web-only release keeps the previous APK, so handsets get a live update rather than an install prompt', () => {
    const prev = nextManifest(null, { commit: 'a', publishedAt: 't', apk: apk(10, '1'), web: web(10, '2', 'aa'.repeat(8)) });
    const m = parseManifest(nextManifest(prev, { commit: 'b', publishedAt: 't2', apk: apk(11, '3'), web: web(11, '4', 'aa'.repeat(8)) }));
    expect(m.apk?.versionCode).toBe(10);
    expect(m.web?.build).toBe(11);
  });

  it('a native change offers the new APK', () => {
    const prev = nextManifest(null, { commit: 'a', publishedAt: 't', apk: apk(10, '1'), web: web(10, '2', 'aa'.repeat(8)) });
    const m = parseManifest(nextManifest(prev, { commit: 'b', publishedAt: 't2', apk: apk(11, '3'), web: web(11, '4', 'bb'.repeat(8)) }));
    expect(m.apk?.versionCode).toBe(11);
    expect(m.web?.nativeHash).toBe('bb'.repeat(8));
  });
});
