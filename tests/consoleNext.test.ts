// The new React console is served at /console/next/ beside the current console during the port
// (docs/plans/console-2027/ws1/WORKPLAN.md step 1). Static files only: no database is touched.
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

describe('/console/next/', () => {
  let dir: string;
  let server: Server;
  let base: string;
  const serve = async (consoleNextDir: string | undefined) => {
    const app = createApp({} as Db, { council: 'com', deviceToken: 'device-token-for-tests-0123456789', consoleToken: 'console-token-for-tests-012345678', corsOrigins: [], consoleDir: 'server/console', consoleNextDir, version: 'test', safety: SAFETY });
    const srv = createServer((req, res) => void app(req, res));
    await new Promise<void>((r) => srv.listen(0, r));
    return { srv, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` };
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'console-next-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><script type="module" src="/console/next/assets/index-abc.js" nonce="__PW_CSP_NONCE__"></script><div id="root"></div>');
    writeFileSync(join(dir, 'assets', 'index-abc.js'), 'export {};');
    ({ srv: server, url: base } = await serve(dir));
  });
  afterAll(() => { server?.close(); rmSync(dir, { recursive: true, force: true }); });

  it('serves the app page under the console security policy', async () => {
    const res = await fetch(`${base}/console/next/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(res.headers.get('content-security-policy')).not.toContain('unsafe-inline');
    expect(await res.text()).toContain('id="root"');
  });

  it('gives each page its own nonce, for its script and for Google Maps (WS3), and sends only the origin as referrer', async () => {
    const nonceOf = (csp: string) => /'nonce-([^']+)'/.exec(csp)?.[1];
    const a = await fetch(`${base}/console/next/sightings`);
    const b = await fetch(`${base}/console/next/`);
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
    // Built files and the current console keep the narrow policy.
    expect((await fetch(`${base}/console/next/assets/index-abc.js`)).headers.get('content-security-policy')).not.toContain('google');
    expect((await fetch(`${base}/console/`)).headers.get('content-security-policy')).not.toContain('google');
  });

  it("answers the app's own page addresses with its page, so a reload keeps the page", async () => {
    const res = await fetch(`${base}/console/next/infringements/123`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('id="root"');
  });

  it('serves built files, long-cached; a missing file is a 404, not the page', async () => {
    const js = await fetch(`${base}/console/next/assets/index-abc.js`);
    expect(js.status).toBe(200);
    expect(js.headers.get('content-type')).toContain('javascript');
    expect(js.headers.get('cache-control')).toContain('immutable');
    expect((await fetch(`${base}/console/next/assets/missing.js`)).status).toBe(404);
    expect((await fetch(`${base}/console/next/../../package.json`)).status).not.toBe(200);
  });

  it('redirects the bare address and leaves the current console where it is', async () => {
    const bare = await fetch(`${base}/console/next`, { redirect: 'manual' });
    expect(bare.status).toBe(301);
    expect(bare.headers.get('location')).toBe('/console/next/');
    const current = await fetch(`${base}/console/`);
    expect(current.status).toBe(200);
    expect(await current.text()).toContain('console.js');
  });

  it('is a 404 when the new console is not built', async () => {
    const { srv, url } = await serve(undefined);
    try { expect((await fetch(`${url}/console/next/`)).status).toBe(404); } finally { srv.close(); }
  });
});
