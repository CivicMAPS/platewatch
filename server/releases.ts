/**
 * App releases for in-app updates (owner 10/12/2026). CI publishes a release from a v* tag to the
 * release store (S3 in AWS) in this order: the signed APK, the web bundle, then latest.json. The
 * server serves the manifest and the files. They are public, as the web app already is: the APK
 * and the bundle hold nothing the browser app does not.
 *
 * The web bundle is offered only to an APK whose native layer matches (nativeHash), so a bundle
 * never calls native code the installed APK lacks. A device whose native layer is older is offered
 * the APK instead.
 */
import { HttpError, send, type Ctx } from './http';
import type { PhotoStorage } from './photoStorage';

const SHA256 = /^[0-9a-f]{64}$/;
const NATIVE_HASH = /^[0-9a-f]{16,64}$/;

export interface ReleaseManifest {
  schema: 1;
  publishedAt: string;
  commit: string;
  apk: { version: string; versionCode: number; sha256: string; size: number; key: string; signerSha256: string } | null;
  web: { build: number; sha256: string; size: number; key: string; nativeHash: string } | null;
}

/** The council's update defaults (PLATEWATCH_APK_UPDATES, PLATEWATCH_WEB_UPDATES). Device management overrides them. */
export interface UpdateDefaults {
  apkUpdates?: 'in_app' | 'managed';
  webUpdates?: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const posInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;

/** Checks latest.json as CI wrote it. Anything unexpected is refused rather than offered to devices. */
export function parseManifest(raw: unknown): ReleaseManifest {
  if (!isObj(raw) || raw.schema !== 1) throw new Error('latest.json: schema 1 expected');
  const apk = raw.apk === null || raw.apk === undefined ? null : raw.apk;
  const web = raw.web === null || raw.web === undefined ? null : raw.web;
  if (apk !== null) {
    if (!isObj(apk) || typeof apk.version !== 'string' || !posInt(apk.versionCode) || typeof apk.sha256 !== 'string' || !SHA256.test(apk.sha256) || !posInt(apk.size)
      || apk.key !== `apk/${apk.sha256}.apk` || typeof apk.signerSha256 !== 'string' || !SHA256.test(apk.signerSha256)) {
      throw new Error('latest.json: invalid apk entry');
    }
  }
  if (web !== null) {
    if (!isObj(web) || !posInt(web.build) || typeof web.sha256 !== 'string' || !SHA256.test(web.sha256) || !posInt(web.size)
      || web.key !== `web/${web.sha256}.zip` || typeof web.nativeHash !== 'string' || !NATIVE_HASH.test(web.nativeHash)) {
      throw new Error('latest.json: invalid web entry');
    }
  }
  return {
    schema: 1,
    publishedAt: typeof raw.publishedAt === 'string' ? raw.publishedAt : '',
    commit: typeof raw.commit === 'string' ? raw.commit.slice(0, 40) : '',
    apk: apk as ReleaseManifest['apk'],
    web: web as ReleaseManifest['web'],
  };
}

/** What a device sees: the manifest without storage keys, with download paths on this server. */
export function releaseResponse(m: ReleaseManifest | null, defaults: UpdateDefaults) {
  return {
    apk: m?.apk ? { version: m.apk.version, versionCode: m.apk.versionCode, sha256: m.apk.sha256, size: m.apk.size, signerSha256: m.apk.signerSha256, url: `/api/app/release/apk/${m.apk.sha256}.apk` } : null,
    web: m?.web ? { build: m.web.build, sha256: m.web.sha256, size: m.web.size, nativeHash: m.web.nativeHash, url: `/api/app/release/web/${m.web.sha256}.zip` } : null,
    publishedAt: m?.publishedAt ?? null,
    defaults,
  };
}

type On = (method: string, path: string, handler: (c: Ctx) => Promise<unknown>) => unknown;

export function registerReleases(on: On, store: PhotoStorage | undefined, defaults: UpdateDefaults, now: () => number = Date.now): void {
  let cached: { at: number; manifest: ReleaseManifest | null } | undefined;
  const manifest = async (): Promise<ReleaseManifest | null> => {
    if (!store) return null;
    if (cached && now() - cached.at < 60_000) return cached.manifest;
    let m: ReleaseManifest | null = null;
    try {
      m = parseManifest(JSON.parse((await store.get('latest.json')).toString('utf8')));
    } catch (e) {
      // No release yet, or a broken one: offer nothing rather than something wrong.
      if (!/ENOENT|NoSuchKey|not found/i.test(String((e as Error).name) + String((e as Error).message))) console.error('[platewatch-server] release manifest:', (e as Error).message);
    }
    cached = { at: now(), manifest: m };
    return m;
  };

  on('GET', '/api/app/release', async () => releaseResponse(await manifest(), defaults));

  const file = (kind: 'apk' | 'web', ext: string, type: string) => async (c: Ctx) => {
    const name = c.params.file ?? '';
    const sha = name.endsWith(ext) ? name.slice(0, -ext.length) : '';
    if (!store || !SHA256.test(sha)) throw new HttpError(404, 'not_found', 'No such release file.');
    let bytes: Buffer;
    try {
      bytes = await store.get(`${kind}/${sha}${ext}`);
    } catch {
      throw new HttpError(404, 'not_found', 'No such release file.');
    }
    // Content-addressed: the name is the SHA-256 of the bytes, so it never changes.
    send(c.res, 200, bytes, { 'Content-Type': type, 'X-Content-SHA256': sha, 'Cache-Control': 'public, max-age=31536000, immutable' });
  };
  on('GET', '/api/app/release/apk/:file', file('apk', '.apk', 'application/vnd.android.package-archive'));
  on('GET', '/api/app/release/web/:file', file('web', '.zip', 'application/zip'));
}
