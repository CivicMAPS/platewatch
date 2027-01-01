// The React console is served at /console/ (console switchover, 21/12/2026: it was at /console/next/
// beside the old console during the port). Static files only: no database is touched.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import type { Db } from '../server/db';
import type { SafetyConfig } from '../server/safety';

const SAFETY: SafetyConfig = { timeZone: 'Australia/Melbourne', defaultBranch: 'parking', hotAckSeconds: 60, watchdogGraceSeconds: 20, radioEscalateSeconds: 0 };

describe('/console/', () => {
  let dir: string;
  let server: Server;
  let base: string;
  const serve = async (consoleDir: string | undefined) => {
    const app = createApp({} as Db, { council: 'com', deviceToken: 'device-token-for-tests-0123456789', consoleToken: 'console-token-for-tests-012345678', corsOrigins: [], consoleDir, version: 'test', safety: SAFETY });
    const srv = createServer((req, res) => void app(req, res));
    await new Promise<void>((r) => srv.listen(0, r));
    return { srv, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` };
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'console-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><script type="module" src="/console/assets/index-abc.js" nonce="__PW_CSP_NONCE__"></script><div id="root"></div>');
    writeFileSync(join(dir, 'assets', 'index-abc.js'), 'export {};');
    mkdirSync(join(dir, 'ocr', 'a'.repeat(64)), { recursive: true });
    writeFileSync(join(dir, 'ocr', 'a'.repeat(64), 'worker.min.js'), 'onmessage = null;');
    ({ srv: server, url: base } = await serve(dir));
  });
  afterAll(() => { server?.close(); rmSync(dir, { recursive: true, force: true }); });

  it('serves the app page under the console security policy', async () => {
    const res = await fetch(`${base}/console/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(res.headers.get('content-security-policy')).not.toContain('unsafe-inline');
    expect(await res.text()).toContain('id="root"');
  });

  it('gives each page its own nonce, for its script and for Google Maps (WS3), and sends only the origin as referrer', async () => {
    const nonceOf = (csp: string) => /'nonce-([^']+)'/.exec(csp)?.[1];
    const a = await fetch(`${base}/console/sightings`);
    const b = await fetch(`${base}/console/`);
    const csp = a.headers.get('content-security-policy')!;
    const n = nonceOf(csp)!;
    expect(n).toMatch(/^[A-Za-z0-9+/]{24}$/);
    expect(nonceOf(b.headers.get('content-security-policy')!)).not.toBe(n);
    expect(await a.text()).toContain(`nonce="${n}"`);
    expect(await b.text()).not.toContain('__PW_CSP_NONCE__');
    expect(csp).toContain(`script-src 'self' 'nonce-${n}'`);
    expect(csp).toContain(`style-src 'self' 'nonce-${n}'`);
    expect(csp).toContain('https://*.googleapis.com');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(a.headers.get('referrer-policy')).toBe('strict-origin');
    // Built files keep the narrow policy.
    expect((await fetch(`${base}/console/assets/index-abc.js`)).headers.get('content-security-policy')).not.toContain('google');
  });

  it("answers the app's own page addresses with its page, so a reload keeps the page", async () => {
    const res = await fetch(`${base}/console/infringements/123`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('id="root"');
  });

  it('serves built files, long-cached; a missing file is a 404, not the page', async () => {
    const js = await fetch(`${base}/console/assets/index-abc.js`);
    expect(js.status).toBe(200);
    expect(js.headers.get('content-type')).toContain('javascript');
    expect(js.headers.get('cache-control')).toContain('immutable');
    expect((await fetch(`${base}/console/assets/missing.js`)).status).toBe(404);
    expect((await fetch(`${base}/console/../../package.json`)).status).not.toBe(200);
  });

  it('lets only the sign reader\'s worker compile WebAssembly, and keeps its files cached', async () => {
    const worker = await fetch(`${base}/console/ocr/${'a'.repeat(64)}/worker.min.js`);
    expect(worker.headers.get('content-security-policy')).toBe("default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'");
    expect(worker.headers.get('cache-control')).toContain('immutable');
    expect((await fetch(`${base}/console/assets/index-abc.js`)).headers.get('content-security-policy')).not.toContain('wasm');
    expect((await fetch(`${base}/console/`)).headers.get('content-security-policy')).toContain("worker-src 'self' blob:");
  });

  it('redirects the bare address, and the old /console/next/ addresses to the same page under /console/', async () => {
    const go = async (path: string) => { const r = await fetch(`${base}${path}`, { redirect: 'manual' }); return [r.status, r.headers.get('location')]; };
    expect(await go('/console')).toEqual([301, '/console/']);
    expect(await go('/console/next')).toEqual([301, '/console/']);
    expect(await go('/console/next/')).toEqual([301, '/console/']);
    expect(await go('/console/next/sightings?officer=4471')).toEqual([301, '/console/sightings?officer=4471']);
    expect(await go('/console/next/infringements/123')).toEqual([301, '/console/infringements/123']);
    // The old console's files are gone; the page is the React app.
    expect((await fetch(`${base}/console/console.js`)).status).toBe(404);
    expect(await (await fetch(`${base}/console/`)).text()).toContain('id="root"');
  });

  it('is a 404 when the console is not built', async () => {
    const { srv, url } = await serve(undefined);
    try { expect((await fetch(`${url}/console/`)).status).toBe(404); } finally { srv.close(); }
  });
});
