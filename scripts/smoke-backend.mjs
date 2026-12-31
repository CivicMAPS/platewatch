#!/usr/bin/env node
/**
 * End-to-end test of the whole life cycle against the real backend and PostgreSQL, in headless
 * Chrome: the handset app and the CommandMAPS console side by side, served by the backend itself
 * (one origin, production CSP).
 *
 *   npm run build && npm run server:build
 *   PLATEWATCH_TEST_DATABASE_URL=postgres://… npm run smoke:backend   (CHROME_PATH overrides browser)
 *
 * Flow: register the device key (pending) → supervisor approves it in the console → import the
 * field-test pack → 702 with no payment → issue through the four-step wizard (I-N signed on the
 * device) → server accepts → console shows 702 / internal no_payment with the evidence image →
 * void requested on the device → supervisor approves → device shows Voided → second 702 → reissue
 * (no approval; original voided) → the officer's evidence package (note, photo added and removed) → hot-list sighting acknowledged → amber banner in the console,
 * dispatch and coordinator acknowledge → device sees both → paid session from the test provider
 * looked up on the device → no offence.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { mkdtemp as mkdtempP, writeFile as writeFileP, access as accessP } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import pg from 'pg';
import puppeteer from 'puppeteer-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DB = process.env.PLATEWATCH_TEST_DATABASE_URL;
if (!DB) {
  console.error('PLATEWATCH_TEST_DATABASE_URL is required (docs/BACKEND.md, Testing).');
  process.exit(1);
}
const PORT = 4189;
const ORIGIN = `http://localhost:${PORT}`;
const DEVICE_TOKEN = randomBytes(24).toString('base64url');
const CONSOLE_TOKEN = randomBytes(24).toString('base64url');
const GPS = { latitude: -37.8327, longitude: 144.9537, accuracy: 4 };
const shots = process.env.SMOKE_SCREENSHOTS ?? join(root, 'smoke-screenshots', 'backend');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let step = 0;
const log = (msg) => console.log(`  ✓ ${String(++step).padStart(2, '0')} ${msg}`);

async function findChrome() {
  for (const c of [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean)) {
    try {
      await accessP(c);
      return c;
    } catch {
      /* next */
    }
  }
  throw new Error('Chrome not found (set CHROME_PATH)');
}

/** A Y4M fake camera showing a white plate (the plate is typed on the confirm screen). */
async function fakeCamera(dir) {
  const w = 720, hgt = 1280;
  const y = Buffer.alloc(w * hgt, 60);
  for (let r = 560; r < 720; r++) y.fill(235, r * w + 140, r * w + 580);
  const frame = Buffer.concat([Buffer.from('FRAME\n'), y, Buffer.alloc((w * hgt) / 2, 128)]);
  const file = join(dir, 'cam.y4m');
  await writeFileP(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${w} H${hgt} F10:1 Ip A1:1 C420jpeg\n`), ...Array(10).fill(frame)]));
  return file;
}

/** Console API as a roster member (S1 team supervisor A, S2 team supervisor B, D1 dispatch, CL1 compliance lead). */
async function consoleApi(method, path, staffId, body) {
  const res = await fetch(ORIGIN + path, { method, headers: { Authorization: `Bearer ${CONSOLE_TOKEN}`, ...(staffId ? { 'X-Staff-Id': staffId } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${json.message}`);
  return json;
}

async function until(what, fn, timeout = 30000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await sleep(400);
  }
  throw new Error(`timed out waiting for ${what}${last instanceof Error ? `: ${last.message}` : ''}`);
}

/** A fresh database: the server then creates the control schema and the first context (WS4 S1a). */
async function resetDatabase() {
  const c = new pg.Client({ connectionString: DB });
  await c.connect();
  try {
    const schemas = await c.query(`select nspname from pg_namespace where nspname like 'platewatch\\_%'`);
    for (const { nspname } of schemas.rows) await c.query(`drop schema "${nspname}" cascade`);
    await c.query('drop schema if exists public cascade; create schema public');
  } finally {
    await c.end();
  }
}

async function main() {
  await resetDatabase();
  const dir = await mkdtempP(join(tmpdir(), 'platewatch-backend-smoke-'));
  const server = spawn(process.execPath, [join(root, 'dist-server', 'server.mjs')], {
    // The handset issues test notices against a loopback server (noticeApproval.ts): the server is in
    // test issue mode so that it acts on them (review R07: only the server's mode class is acted on).
    cwd: root,
    env: { ...process.env, DATABASE_URL: DB, PLATEWATCH_DEVICE_TOKEN: DEVICE_TOKEN, PLATEWATCH_CONSOLE_TOKEN: CONSOLE_TOKEN, PORT: String(PORT), PLATEWATCH_AUTH_MODE: 'development', PLATEWATCH_PAYMENT_PROVIDER: 'test', PLATEWATCH_PHOTO_DIR: join(dir, 'photos'), PLATEWATCH_COUNCIL: 'com', PLATEWATCH_HOT_ACK_SECONDS: '10', PLATEWATCH_TEST_ISSUES: 'on' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', (d) => (serverLog += d));
  server.stderr.on('data', (d) => (serverLog += d));
  process.on('exit', () => server.kill('SIGTERM'));
  await until('the backend', async () => (await fetch(`${ORIGIN}/api/health`)).ok, 20000).catch((e) => {
    console.error(serverLog);
    throw e;
  });

  // Roster: the first manager bootstraps with the console token; then the rest.
  const roster = [
    { id: 'S1', name: 'Demo Supervisor A', role: 'team_supervisor', team: 'A' },
    { id: 'S2', name: 'Demo Supervisor B', role: 'team_supervisor', team: 'B' },
    { id: 'D1', name: 'Demo Dispatcher', role: 'dispatch' },
    { id: 'CL1', name: 'Demo Compliance Lead', role: 'compliance_lead' },
    { id: 'O4471', name: 'Demo Officer A', role: 'officer', officerNumber: '4471', team: 'A' },
    { id: 'O5123', name: 'Demo Officer B', role: 'officer', officerNumber: '5123', team: 'B' },
  ];
  for (const [i, st] of roster.entries()) await consoleApi('POST', '/api/console/staff', i ? 'S1' : null, st);
  // Since the switchover only a duty session counts (D52): supervisors and dispatch sign on by radio (Code 2).
  for (const id of ['S1', 'S2', 'D1']) await consoleApi('POST', `/api/duty/officers/${id}/sign-on`, 'S1', {});

  const executablePath = await findChrome();
  const browser = await puppeteer.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${await fakeCamera(dir)}`, '--autoplay-policy=no-user-gesture-required'],
  });
  await browser.defaultBrowserContext().overridePermissions(ORIGIN, ['geolocation', 'camera']);
  const problems = [];
  // Requests the server is expected to refuse once, by path (see the step that adds each).
  const expectedRefusals = new Set();
  // Map tiles come from a local fixture, as in smoke-test.mjs: no dependency on a public tile server.
  const tile = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#ebeddc"/></svg>').toString('base64');
  const refusedKey = Buffer.from('window.gm_authFailure?.();').toString('base64');
  const watch = async (p, name) => {
    const cdp = await p.createCDPSession();
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: 'https://tile.openstreetmap.org/*' }, { urlPattern: 'https://maps.googleapis.com/maps/api/js?*' }] });
    cdp.on('Fetch.requestPaused', ({ requestId, request }) => void cdp.send('Fetch.fulfillRequest', {
      // CI's console has a stand-in Google Maps key: the refusal comes from here, not from Google, and
      // the Live dashboard draws its plain plan (the map itself is checked in smoke-console-next.mjs).
      requestId, responseCode: 200, body: request.url.includes('maps.googleapis.com') ? refusedKey : tile,
      responseHeaders: [{ name: 'Content-Type', value: request.url.includes('maps.googleapis.com') ? 'application/javascript' : 'image/svg+xml' }, { name: 'Cache-Control', value: 'no-store' }],
    }).catch((error) => {
      // Navigation can cancel a paused request before Chrome accepts the response.
      if (!error.message.includes('Invalid InterceptionId')) problems.push(`[${name} tiles] ${error.message}`);
    }));
    p.on('console', (m) => {
      const t = m.text();
      // Accounts start only after the data move (WS4 S1b): until then the console's probe of the
      // sign-in mode answers 404 and the console offers the token login, as this smoke expects.
      if (/status of 404/.test(t) && m.location()?.url?.endsWith('/api/auth/mode')) return;
      const path = m.location()?.url?.replace(ORIGIN, '');
      if (/status of 409/.test(t) && path && expectedRefusals.has(path)) { expectedRefusals.delete(path); return; }
      if (m.type() === 'error' || /Content Security Policy|Refused to/i.test(t)) problems.push(`[${name} console.${m.type()}] ${t}`);
    });
    p.on('pageerror', (e) => problems.push(`[${name} pageerror] ${e.message}`));
    p.on('response', (r) => { if (r.status() >= 400) trace(`${name} HTTP ${r.status()} ${r.request().method()} ${r.url().replace(ORIGIN, '')}`); });
  };
  // WS4 item 4: a short timing (the pack's P5 kerbs) is already inside the pre-expiry alarm's lead, so
  // its full-screen alarm can open at any moment over the flow under test. The officer confirms it and
  // carries on; the alarm itself is checked in smoke-test.mjs.
  // Within a restriction's last hour (on a 1P kerb, 23:00 to midnight on an all-day sign) a scan's
  // return falls after the restriction ends, and the handset says so in a notice over the bottom of
  // the scanner ("No alarm sounds. OK"), where the shutter is. The officer taps OK; so does the smoke.
  // Without this the smoke failed at step 17 every night from 23:00 AEDT (review F8, 22/12/2026).
  const confirmAlarms = (p) => p.evaluateOnNewDocument(() => {
    setInterval(() => {
      document.querySelector('[data-testid=alarm-confirm]')?.click();
      for (const ok of document.querySelectorAll('[data-testid=alarm-notice-ok]')) ok.click();
    }, 150);
  });
  const app = await browser.newPage();
  await confirmAlarms(app);
  await app.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await app.setGeolocation(GPS);
  await app.emulateTimezone('Australia/Melbourne');
  await watch(app, 'app');
  const cons = await browser.newPage();
  await cons.setViewport({ width: 1366, height: 900, deviceScaleFactor: 1 });
  await cons.emulateTimezone('Australia/Melbourne');
  await watch(cons, 'console');
  for (const p of [app, cons]) await p.evaluateOnNewDocument(() => document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`)));
  // The wizard asks before consuming a number on Cancel.
  app.on('dialog', (d) => void d.accept());

  mkdirSync(shots, { recursive: true });
  const shot = (p, name) => p.screenshot({ path: join(shots, `${String(step).padStart(2, '0')}-${name}.png`) });
  const trace = (...a) => process.env.SMOKE_TRACE && console.log('    ·', ...a);
  // Headless Chrome stalls pages that are not in front: front the page before driving it.
  let front = null;
  const focus = async (p) => {
    if (front !== p) {
      await p.bringToFront();
      front = p;
    }
  };
  const type = async (p, sel, value) => {
    trace('type', sel);
    await focus(p);
    await p.waitForSelector(sel, { visible: true });
    await p.click(sel, { count: 3 });
    await p.type(sel, value);
  };
  const change = async (p, sel, value) => (trace('change', sel), await focus(p), p.$eval(sel, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, value));
  const text = async (p, t, timeout = 30000) => (await focus(p), p.waitForSelector(`::-p-text(${t})`, { visible: true, timeout }));
  // Choose an option once the select is on screen (a panel opened by a tap renders a moment later).
  const pick = async (p, sel, value) => {
    trace('pick', sel);
    await p.waitForSelector(sel, { visible: true, timeout: 30000 });
    await p.select(sel, value);
  };
  const tap = async (p, sel) => {
    trace('tap', sel);
    await focus(p);
    // Pages settle while images and maps load, and a click aimed at a button that is still moving
    // lands beside it. The locator waits until the target is visible, enabled and still, then clicks.
    await p.locator(sel).setTimeout(30000).click();
    await sleep(120);
  };
  /** Console pages redraw every few seconds: find and click in one step, retrying. */
  /** Console pages sit in sections (Live, Enforcement, Payments, Lists, Staff, Audit); a section's other pages are tabs. */
  const SECTION_OF = { live: 'live', devices: 'staff', roster: 'staff', infringements: 'enforcement', analytics: 'enforcement', lists: 'lists', tags: 'lists', payments: 'payments' };
  const openTab = async (p, key) => {
    trace('openTab', key);
    await focus(p);
    // Find and click in one step: a handle found earlier can be replaced by a redraw before the click.
    const clickNow = (sel, what) => until(what, () => p.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el || el.disabled) return false;
      el.click();
      return true;
    }, sel), 20000);
    await clickNow(`[data-section=${SECTION_OF[key]}]`, `the ${SECTION_OF[key]} section`);
    if (key !== 'live') await clickNow(`[data-tab=${key}]`, `the ${key} tab`);
    await until(`the ${key} page`, () => p.evaluate((k) => location.pathname === `/console/${k}`, key), 20000);
  };
  const clickText = async (p, t, tags = 'button') => {
    trace('clickText', t);
    await focus(p);
    await until(`"${t}" in the console`, () => p.evaluate((txt, sel) => {
      const el = [...document.querySelectorAll(sel)].find((e) => e.textContent.trim() === txt) ?? [...document.querySelectorAll(sel)].find((e) => e.textContent.includes(txt));
      if (!el || el.disabled) return false;
      el.click();
      return true;
    }, t, tags), 20000);
    await sleep(300);
  };
  /** An action on an open alert in the Live dashboard's panel (WS4: it stands in for the banner there). */
  const panelAct = async (p, kind, act) => {
    trace('panelAct', `${kind} ${act}`);
    await focus(p);
    await until(`${act} on the ${kind} in the panel`, () => p.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el || el.disabled) return false;
      el.click();
      return true;
    }, `[data-panel-alert][data-kind=${kind}] [data-act=${act}]`), 20000);
    await sleep(300);
  };
  const consoleLogin = async (p, staffId) => {
    p.on('dialog', (d) => void d.accept(d.type() === 'prompt' ? (/Outcome/.test(d.message()) ? 'Units attended, officer safe' : 'Officer answered') : undefined));
    trace('consoleLogin', staffId);
    await focus(p);
    await p.goto(`${ORIGIN}/console/`);
    // Accounts are on (WS4 S1b); the roster pick is the legacy path this smoke drives (D31).
    await until('the sign-in page', () => p.evaluate(() => !!document.querySelector('[data-testid=token-login], [data-testid=account-login]')), 20000);
    if (await p.$('[data-testid=account-login]')) {
      trace('legacy login');
      await p.click('[data-testid=legacy-login]');
    }
    await type(p, '[data-testid=token-login] input[type=password]', CONSOLE_TOKEN);
    await p.click('[data-testid=token-login] button[type=submit]');
    trace('roster pick');
    await p.waitForSelector('[data-testid=roster-pick] select', { visible: true });
    await p.select('[data-testid=roster-pick] select', staffId);
    await p.click('[data-testid=roster-pick] button[type=submit]');
    await p.waitForSelector('[data-testid=who]', { visible: true });
  };
  const deviceSync = async () => {
    await app.goto(`${ORIGIN}/#/settings/connection`);
    await tap(app, '[data-testid=backend-sync]');
    await until('device outbox to drain', async () => (await app.$eval('[data-testid=backend-pending]', (e) => e.textContent?.trim())) === '0' && !(await app.$('[data-testid=backend-error]')));
  };

  console.log('PlateWatch backend smoke test');

  // 1. Device: officer number, backend URL and token; the key registers as pending.
  await app.goto(ORIGIN, { waitUntil: 'networkidle0' });
  // Owner 11/12/2026: the officer number and the connection are separate Settings pages.
  await app.goto(`${ORIGIN}/#/settings/patrol`);
  await type(app, '[data-testid=officer-number]', '4471');
  await app.$eval('[data-testid=officer-number]', (el) => el.dispatchEvent(new Event('change')));
  await app.goto(`${ORIGIN}/#/settings/connection`);
  // A wrong token is refused at Save and verify; the right one saves, registers and connects.
  // The browser logs the refused requests (401) of this step: expected, so they are not problems.
  const beforeWrongToken = problems.length;
  await change(app, '[data-testid=backend-url]', ORIGIN);
  await change(app, '[data-testid=backend-token]', 'not-the-device-token');
  await text(app, 'Not saved yet');
  await tap(app, '[data-testid=backend-save]');
  await text(app, 'did not accept this token');
  // Refused details hold sync: nothing is sent with them until Save and verify succeeds.
  await text(app, 'Sync is paused until Save and verify succeeds');
  await change(app, '[data-testid=backend-token]', DEVICE_TOKEN);
  await tap(app, '[data-testid=backend-save]');
  await app.waitForSelector('[data-testid=backend-test-result]', { visible: true });
  await until('the connection check passed', () => app.$eval('[data-testid=backend-test-result]', (e) => /Connected · awaiting approval/.test(e.textContent)));
  const refused = problems.splice(beforeWrongToken).filter((x) => !/^\[app console\.error\] Failed to load resource: the server responded with a status of 401/.test(x));
  problems.push(...refused);
  if (!/waiting for approval/.test(await app.$eval('[data-testid=backend-test-result]', (e) => e.textContent))) throw new Error('device key should be pending');
  await text(app, 'Awaiting approval');
  await shot(app, 'device-pending');
  log('device signing key registered with the backend: awaiting approval');

  // 2. Console: supervisor approves the key.
  await consoleLogin(cons, 'S1');
  await openTab(cons, 'devices');
  await tap(cons, '[data-testid=device-approve]');
  await until('the key shown approved', () => cons.evaluate(() => !document.querySelector('[data-testid=device-approve]') && document.querySelector('[data-testid=devices-table]')?.textContent.includes('Approved')), 20000);
  await shot(cons, 'console-device-approved');
  await deviceSync();
  await text(app, 'Approved');
  log('supervisor approved the key in the console; the device sees Approved');

  // 3. Field-test pack: timed lists and the hot list.
  await app.goto(`${ORIGIN}/#/import`);
  await text(app, 'Choose files');
  await (await app.$('[data-testid=import-file]')).uploadFile(join(root, 'datasets/field-test/01-timed-segments.csv'), join(root, 'datasets/field-test/03-hot-list.csv'));
  await app.waitForSelector('[data-testid=import-save]', { visible: true });
  await app.click('[data-testid=import-save]');
  await text(app, 'Imported');
  log('field-test pack imported (9 timed lists, hot list)');

  // An assignment set in the roster becomes the handset's default area on sync.
  const areaForm = '[data-patrol-area=O4471]';
  await openTab(cons, 'roster');
  await cons.waitForSelector(`${areaForm} select`, { visible: true });
  await cons.select(`${areaForm} select`, 'patrol_zone');
  await type(cons, `${areaForm} input`, '10');
  await tap(cons, `${areaForm} button`);
  await text(cons, 'Patrol area saved.');
  await deviceSync();
  await app.goto(`${ORIGIN}/#/lists`);
  await app.waitForSelector('[aria-label^="Scan FT Gladstone St N"]', { visible: true });
  const activeArea = await app.$eval('[data-testid=home-menu-button][data-menu=pea]', (b) => b.textContent.replace(/\s+/g, ' ').trim());
  if (!activeArea.includes('PEA 10')) throw new Error(`Expected assigned patrol zone, got ${activeArea}`);
  await consoleApi('POST', '/api/console/staff/O4471/patrol-area', 'S1', { patrolArea: null });
  await deviceSync();
  await app.goto(`${ORIGIN}/#/lists`);
  await app.waitForSelector('[data-testid=home-menu-button][data-menu=pea]');
  await app.waitForFunction(() => document.querySelector('[data-testid=home-menu-button][data-menu=pea]')?.getAttribute('aria-pressed') === 'false');
  if (await app.$('[aria-label^="Scan FT Gladstone St N"]')) throw new Error('Cleared patrol area still visible by default');
  log('roster assignment opens the correct zone on the handset and clearing restores Unassigned');

  const scanOn = async (listPrefix, plate) => {
    await app.goto(`${ORIGIN}/#/lists`);
    await type(app, '[data-testid=list-search]', listPrefix.split(' ').slice(1, 3).join(' '));
    await tap(app, `[aria-label^="Scan ${listPrefix}"]`);
    await app.waitForSelector('[data-testid=shutter]:not([disabled])', { timeout: 30000 });
    // Emulated GPS reports once and then goes quiet; a phone keeps reporting. Re-emit, so the
    // capture has a fix no older than 15 s (the app never uses a stale fix as evidence).
    await app.setGeolocation(GPS);
    await app.waitForSelector('[data-gps=good]', { timeout: 30000 });
    await app.click('[data-testid=shutter]');
    await app.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
    await type(app, '[data-testid=plate-input]', plate);
    await app.click('[data-testid=check]');
  };
  const handoffAndWizard = async (plate) => {
    await tap(app, '[data-testid=issue-infringement]');
    await app.waitForSelector('[data-testid=handoff-sheet]', { visible: true });
    await app.select('#handoff-registrationType', 'private');
    await type(app, '#handoff-make', 'Holden');
    await app.select('#handoff-bodyType', 'hatchback');
    await type(app, '#handoff-colour', 'White');
    await type(app, '[data-testid=handoff-plate-again]', plate);
    await app.waitForSelector('[data-testid=handoff-plate-match]', { visible: true });
    await tap(app, '[data-testid=handoff-start]');
    // The WS4 segment alarm can come up over the hand-off sheet as Start is tapped, and take the tap
    // (confirmAlarms clears it within 150 ms). The officer taps Start again once it is cleared.
    if (!(await app.waitForSelector('[data-testid=infringement-wizard]', { visible: true, timeout: 5000 }).catch(() => null))) {
      if (await app.$('[data-testid=handoff-start]')) await tap(app, '[data-testid=handoff-start]');
      await app.waitForSelector('[data-testid=infringement-wizard]', { visible: true });
    }
  };
  const wizardIssue = async (name, photo = false) => {
    await shot(app, `${name}-step1`);
    await tap(app, '[data-testid=wiz-next]');
    if (photo) {
      // While a photo is being saved the wizard cannot move on or issue: it would miss the signed record (Codex review, PR 27).
      await app.waitForSelector('[data-testid=wiz-photo-upload]');
      await app.evaluate(() => {
        window.__busy = { saving: 0, open: 0 };
        const check = () => {
          if (!document.querySelector('[data-testid=infringement-wizard] [role=status]')) return;
          window.__busy.saving++;
          for (const id of ['wiz-next', 'wiz-back', 'wiz-cancel', 'wiz-issue']) {
            const b = document.querySelector(`[data-testid=${id}]`);
            if (b && !b.disabled) window.__busy.open++;
          }
        };
        new MutationObserver(check).observe(document.body, { subtree: true, childList: true, attributes: true });
      });
      await (await app.$('[data-testid=wiz-photo-upload]')).uploadFile(join(root, 'public/brand/easypark.png'));
      await app.waitForFunction(() => window.__busy.saving > 0 && !document.querySelector('[data-testid=infringement-wizard] [role=status]'), { timeout: 15000 });
      const busy = await app.evaluate(() => window.__busy);
      if (busy.open) throw new Error(`wizard controls enabled while a photo was saving: ${JSON.stringify(busy)}`);
    }
    await tap(app, '[data-testid=wiz-override]');
    await type(app, '[data-testid=wiz-override-reason]', 'Driver returned and left after the first photo');
    await tap(app, '[data-testid=wiz-next]');
    await app.waitForSelector('[data-testid=wiz-time-from]', { visible: true });
    await shot(app, `${name}-step3`);
    await tap(app, '[data-testid=wiz-next]');
    await tap(app, '[data-testid=wiz-service-post]');
    await tap(app, '[data-testid=wiz-next]');
    await app.waitForSelector('[data-testid=wiz-review]', { visible: true });
    if (!(await app.$eval('[data-testid=wiz-issue]', (b) => b.disabled))) throw new Error('Issue enabled before the confirmation');
    await tap(app, '[data-testid=wiz-confirm]');
    await shot(app, `${name}-review`);
    const number = (await app.$eval('[data-testid=wiz-number]', (e) => e.textContent)).replace(/\s/g, '');
    await tap(app, '[data-testid=wiz-issue]');
    await app.waitForSelector('[data-testid=pin-issued]', { visible: true });
    return number;
  };

  // 4. 702 with no payment at the first scan → issue through the wizard.
  // WF-S30 rev B: the test provider is looked up automatically; nothing found → 702 at once.
  await scanOn('FT Buckhurst St S P5', 'PWT702');
  await app.waitForSelector('[data-testid=payment-lookup][data-state=not_found]', { visible: true, timeout: 20000 });
  await app.waitForSelector('[data-testid=offence-offer][data-code="702"]', { visible: true });
  const chip = await app.$eval('[data-testid=offence-chip]', (e) => e.textContent);
  if (chip !== '702 · No valid payment' || /\b702e\b/i.test(await app.evaluate(() => document.body.innerText))) throw new Error(`officer must only see 702: ${chip}`);
  await shot(app, '702-offer');
  await handoffAndWizard('PWT702');
  const n1 = await wizardIssue('wizard', true);
  if (!/^\d{20}$/.test(n1) || !n1.startsWith('04471')) throw new Error(`unexpected I-N ${n1}`);
  await shot(app, '702-pin-issued');
  log(`702 (no valid payment) issued through the four-step wizard: I-N ${n1} allocated and signed on the device`);

  // 5. The server verified and accepted it; console shows 702 / internal no_payment with evidence.
  const i1 = await until('server to accept the infringement', async () => {
    const d = await consoleApi('GET', `/api/console/infringements/${n1}`, 'S1');
    return d.infringement.status === 'issued' && d.evidence.every((e) => e.uploaded) ? d : null;
  });
  if (i1.infringement.offenceCode !== '702' || i1.infringement.internalVariant !== 'no_payment' || i1.infringement.variantSource !== 'derived') throw new Error(`server record ${JSON.stringify(i1.infringement)}`);
  if (i1.statements.map((s) => s.type).join() !== 'allocation,issue') throw new Error('statements missing');
  await openTab(cons, 'infringements');
  await clickText(cons, `${n1.slice(0, 5)} ${n1.slice(5, 11)} ${n1.slice(11, 14)} ${n1.slice(14, 18)} ${n1.slice(18)}`, 'td');
  await text(cons, 'No valid payment');
  await focus(cons);
  await cons.waitForFunction(() => [...document.querySelectorAll('.thumbs img')].some((i) => i.complete && i.naturalWidth > 0), { timeout: 20000 });
  await shot(cons, 'console-infringement');
  // The A4 evidence package is downloaded from the infringement's own detail (Codex review, PR 27).
  await cons.waitForSelector('[data-testid=evidence-package]', { visible: true });
  log('backend verified the signed statements; console shows 702 · internal no_payment (derived) with the evidence image');

  // 6. Void without reissue: requested on the device, approved by the supervisor.
  await app.goto(`${ORIGIN}/#/record/${i1.infringement.scanId}`);
  await tap(app, '[data-testid=record-void]');
  await pick(app, '[data-testid=record-lifecycle-reason]', 'permit_displayed');
  await type(app, '[data-testid=record-lifecycle-note]', 'RPA permit found on the dashboard');
  await tap(app, '[data-testid=record-lifecycle-go]');
  await text(app, 'Void requested');
  await until('void request at the server', async () => (await consoleApi('GET', `/api/console/infringements/${n1}`, 'S1')).infringement.status === 'void_requested');
  await cons.reload();
  await cons.waitForSelector('[data-testid=who]', { visible: true });
  await openTab(cons, 'infringements');
  await clickText(cons, `${n1.slice(0, 5)} ${n1.slice(5, 11)} ${n1.slice(11, 14)} ${n1.slice(14, 18)} ${n1.slice(18)}`, 'td');
  await clickText(cons, 'Approve void');
  await until('void approved', async () => (await consoleApi('GET', `/api/console/infringements/${n1}`, 'S1')).infringement.status === 'voided');
  await deviceSync();
  await app.goto(`${ORIGIN}/#/record/${i1.infringement.scanId}`);
  await app.waitForSelector('[data-testid=record-infringement][data-status=voided]', { visible: true });
  await text(app, 'approved');
  await shot(app, 'record-voided');
  log('void without reissue: requested on the device → approved by the supervisor → device shows Voided');

  // 7. Second 702, then void + reissue (no approval).
  await scanOn('FT Buckhurst St S P5', 'PWT703');
  await app.waitForSelector('[data-testid=payment-lookup][data-state=not_found]', { visible: true, timeout: 20000 });
  await app.waitForSelector('[data-testid=offence-offer][data-code="702"]', { visible: true });
  await handoffAndWizard('PWT703');
  const n2 = await wizardIssue('wizard2');
  // This notice is voided by its reissue below. Its service (post) may still be queued then: the
  // server refuses it once (409 state) and the handset keeps it as refused, not retrying it (#52).
  expectedRefusals.add(`/api/infringements/${n2}/service`);
  const i2 = await until('second infringement accepted', async () => {
    const d = await consoleApi('GET', `/api/console/infringements/${n2}`, 'S1');
    return d.infringement.status === 'issued' ? d : null;
  });
  await app.goto(`${ORIGIN}/#/record/${i2.infringement.scanId}`);
  await tap(app, '[data-testid=record-reissue]');
  await pick(app, '[data-testid=record-lifecycle-reason]', 'incorrect_vehicle_details');
  await tap(app, '[data-testid=record-lifecycle-go]');
  await app.waitForSelector('[data-testid=infringement-wizard]', { visible: true });
  await change(app, '[data-testid=wiz-colour]', 'Silver');
  await tap(app, '[data-testid=wiz-next]');
  await tap(app, '[data-testid=wiz-next]');
  await tap(app, '[data-testid=wiz-next]');
  // The reissue is to be affixed; the notice cannot be printed in the browser, so it goes by post instead.
  await tap(app, '[data-testid=wiz-service-affix]');
  await tap(app, '[data-testid=wiz-next]');
  await tap(app, '[data-testid=wiz-confirm]');
  const n3 = (await app.$eval('[data-testid=wiz-number]', (e) => e.textContent)).replace(/\s/g, '');
  await tap(app, '[data-testid=wiz-issue]');
  await app.waitForSelector('[data-testid=service-sheet]', { visible: true });
  // While the photo of the affixed notice is saving the sheet cannot be closed (Codex review, PR 27).
  await app.evaluate(() => {
    window.__svc = { saving: 0, open: 0 };
    new MutationObserver(() => {
      if (!document.querySelector('[data-testid=service-photo-saving]')) return;
      window.__svc.saving++;
      for (const id of ['service-done', 'service-later', 'service-change-post']) if (!document.querySelector(`[data-testid=${id}]`)?.disabled) window.__svc.open++;
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  await (await app.$('[data-testid=service-affix-photo]')).uploadFile(join(root, 'public/brand/paystay.png'));
  await app.waitForFunction(() => window.__svc.saving > 0 && !document.querySelector('[data-testid=service-photo-saving]'), { timeout: 15000 });
  const svc = await app.evaluate(() => window.__svc);
  if (svc.open) throw new Error(`service sheet closable while the affix photo was saving: ${JSON.stringify(svc)}`);
  await tap(app, '[data-testid=service-change-post]');
  await tap(app, '[data-testid=service-done]');
  await app.waitForSelector('[data-testid=service-sheet]', { hidden: true });
  await until('reissue accepted and original voided', async () => {
    const o = await consoleApi('GET', `/api/console/infringements/${n2}`, 'S1');
    const r = await consoleApi('GET', `/api/console/infringements/${n3}`, 'S1');
    return o.infringement.status === 'voided' && o.infringement.reissuedBy === n3 && r.infringement.status === 'issued' && r.infringement.vehicle.colour === 'Silver'
      && r.service?.method === 'post' && r.service?.plannedMethod === 'affix';
  });
  await app.goto(`${ORIGIN}/#/record/${i2.infringement.scanId}`);
  await text(app, 'Earlier numbers on this sighting');
  await shot(app, 'record-reissued');
  log(`void + reissue without approval: ${n3} replaces ${n2}, which the backend voided`);

  // 7b. The officer's own infringements and the evidence package on screen (owner 15/12/2026):
  // the voided original is listed, linked to its reissue; legally required details are locked; a
  // note and a photo are added and a photo removed (at least three stay), each signed and sent.
  await app.goto(`${ORIGIN}/#/issued`);
  await app.waitForSelector(`[data-testid=issued-item][data-number="${n3}"]`, { visible: true });
  const states = await app.$$eval('[data-testid=issued-item]', (els) => Object.fromEntries(els.map((e) => [e.dataset.number, e.querySelector('[data-testid=issued-state]').textContent.trim()])));
  if (states[n3] !== 'Issued' || states[n2] !== 'Voided' || states[n1] !== 'Voided') throw new Error(`issued list ${JSON.stringify(states)}`);
  await shot(app, 'issued-list');
  await tap(app, `[data-testid=issued-item][data-number="${n3}"]`);
  await app.waitForSelector('[data-testid=package-notice]', { visible: true });
  const notice = await app.$eval('[data-testid=package-notice]', (e) => e.innerText);
  if (!notice.includes(`${n3.slice(0, 5)} ${n3.slice(5, 11)}`)) throw new Error(`notice copy without the number: ${notice}`);
  await shot(app, 'package-notice');
  await tap(app, '[data-testid=package-tab-offence]');
  await text(app, 'Silver');
  await shot(app, 'package-offence');
  await tap(app, '[data-testid=package-tab-notes]');
  await type(app, '[data-testid=package-note-text]', 'Driver returned after service and disputed the sign.');
  await tap(app, '[data-testid=package-note-add]');
  await app.waitForSelector('[data-testid=package-note]', { visible: true });
  await tap(app, '[data-testid=package-tab-photos]');
  const kept = async () => (await app.$$('[data-testid=package-photo]')).length;
  for (let guard = 0; (await kept()) < 4 && guard < 4; guard++) {
    const before = await kept();
    await (await app.$('[data-testid=package-photo-upload]')).uploadFile(join(root, 'public/brand/paystay.png'));
    await app.waitForFunction((n) => document.querySelectorAll('[data-testid=package-photo]').length > n, { timeout: 15000 }, before);
  }
  const keptBefore = await kept();
  await tap(app, '[data-testid=package-photo-remove]');
  await type(app, '[data-testid=package-remove-reason]', 'Duplicate of the plate photo');
  await tap(app, '[data-testid=package-remove-go]');
  await app.waitForSelector('[data-testid=package-photo-removed]', { visible: true });
  if ((await kept()) !== keptBefore - 1) throw new Error('photo not removed');
  await shot(app, 'package-photos');
  await deviceSync();
  await until('evidence amendments at the server', async () => {
    const d = await consoleApi('GET', `/api/console/infringements/${n3}`, 'S1');
    const accepted = d.amendments.filter((a) => !a.refusal).map((a) => a.kind);
    const removed = [...d.evidence, ...d.photos].filter((x) => x.removed).length;
    return d.notesAfterIssue.length === 1 && accepted.includes('note') && accepted.includes('photo_removed') && removed === 1
      && d.photos.filter((x) => x.addedAfterIssue).every((x) => x.uploaded);
  });
  log(`evidence package on the handset: ${n3} with its printed copy, locked details, a note, a photo added and one removed (kept, marked); the voided ${n2} listed and linked`);

  // 8a. Hot-list hit → blocking pop-up → SAFE & CLEAR with a note → logged for every officer.
  await scanOn('FT Munro St P10', 'PWH801');
  await app.waitForSelector('[data-testid=hot-popup]', { visible: true, timeout: 20000 });
  await text(app, 'Do not approach');
  await tap(app, '[data-testid=hot-more]');
  await text(app, 'FIELD TEST: male, 30s, shaved head');
  await shot(app, 'hot-popup');
  await type(app, '[data-testid=hot-note]', 'Driver sat in the car, I left the segment');
  await tap(app, '[data-testid=hot-safe-clear]');
  await app.waitForSelector('[data-testid=hot-acked][data-response=safe_clear]', { visible: true, timeout: 20000 });
  await until('hit and answer at the server', async () => {
    const h = (await consoleApi('GET', '/api/console/hits', 'D1')).hits.find((x) => x.plate === 'PWH801' && x.response === 'safe_clear');
    return h?.note === 'Driver sat in the car, I left the segment' && h.officerNumber === '4471';
  });
  log('hot-list hit: blocking pop-up with alert message and owner description → SAFE & CLEAR with a note → logged at the server with officer and location');

  // 8b. A second officer (team B) on another handset, to receive a branch Code 1.
  const ctx2 = await browser.createBrowserContext();
  await ctx2.overridePermissions(ORIGIN, ['geolocation', 'camera']);
  const field2 = await ctx2.newPage();
  await confirmAlarms(field2);
  await field2.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await field2.setGeolocation({ latitude: -37.8330, longitude: 144.9540, accuracy: 6 });
  await watch(field2, 'officer-5123');
  await field2.goto(`${ORIGIN}/#/settings/patrol`, { waitUntil: 'networkidle0' });
  await type(field2, '[data-testid=officer-number]', '5123');
  await field2.$eval('[data-testid=officer-number]', (el) => el.dispatchEvent(new Event('change')));
  await field2.goto(`${ORIGIN}/#/settings/connection`, { waitUntil: 'networkidle0' });
  await change(field2, '[data-testid=backend-url]', ORIGIN);
  await change(field2, '[data-testid=backend-token]', DEVICE_TOKEN);
  await tap(field2, '[data-testid=backend-save]');
  await field2.waitForSelector('[data-testid=backend-test-result]', { visible: true });
  // Waiting for approval it receives nothing of the council's; approved, it does.
  await text(field2, 'Awaiting approval');
  await field2.goto(`${ORIGIN}/#/lists`);
  if (await field2.evaluate(() => document.body.innerText.includes('Buckhurst'))) throw new Error('a handset waiting for approval received lists');
  const waiting = (await consoleApi('GET', '/api/console/devices', 'S1')).devices.find((d) => d.officerNumber === '5123');
  await consoleApi('POST', `/api/console/devices/${waiting.keyId}/decision`, 'S1', { approve: true });
  await field2.goto(`${ORIGIN}/#/settings/connection`);
  await tap(field2, '[data-testid=backend-sync]');

  // WS5 (owner, 2026-12-07): the lists imported on officer 4471's handset reach officer 5123's handset
  // through PostgreSQL, and the console lists them.
  await field2.goto(`${ORIGIN}/#/lists`);
  await type(field2, '[data-testid=list-search]', 'Buckhurst');
  await field2.waitForSelector('[aria-label^="Scan FT Buckhurst St S P5"]', { visible: true, timeout: 45000 });
  await shot(field2, 'second-handset-lists');
  await openTab(cons, 'lists');
  await until('the imported pack in the console Lists', () => cons.evaluate(() => document.querySelector('main')?.innerText.includes('FT Buckhurst St S P5')));
  await shot(cons, 'console-lists');
  log('lists imported on one handset reach the second handset through the backend; the console lists them');

  // WS5: a list changed in the console while a scanner is open on it: the open scanner takes the new
  // version on its next sync, without leaving the camera.
  await tap(field2, '[aria-label^="Scan FT Buckhurst St S P5"]');
  await field2.waitForSelector('[data-testid=shutter]', { timeout: 30000 });
  const buckhurst = await field2.evaluate(() => new Promise((res, rej) => {
    const open = indexedDB.open('platewatch');
    open.onerror = () => rej(open.error);
    open.onsuccess = () => {
      const all = open.result.transaction('lists').objectStore('lists').getAll();
      all.onsuccess = () => { res(all.result.find((l) => l.name.startsWith('FT Buckhurst St S P5'))); open.result.close(); };
    };
  }));
  if (!buckhurst) throw new Error('Buckhurst list not found on the second handset');
  // The camera names the segment, not the list (owner 25/12/2026), so the change it shows is a cross street.
  const changed = (n) => ({ ...buckhurst, name: `${buckhurst.name} (console ${n})`, segment: { ...buckhurst.segment, toStreet: `Console Test ${n}` } });
  const onCamera = (n) => field2.waitForFunction((t) => document.querySelector('[data-testid=camera-between]')?.textContent.includes(t), { timeout: 45000 }, `Console Test ${n}`);
  const renamed = changed(1).name;
  await consoleApi('POST', '/api/console/lists/publish', 'S1', { lists: [changed(1)] });
  await field2.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await onCamera(1);
  if (!field2.url().includes(`#/scan/${buckhurst.id}`)) throw new Error(`Scanner left after a remote change: ${field2.url()}`);
  // A change that arrives while a capture is being confirmed waits: that capture is decided against
  // the list it was taken against. The scanner takes the change once it is back to live.
  await field2.setGeolocation({ latitude: -37.8330, longitude: 144.9540, accuracy: 6 });
  await field2.waitForSelector('[data-testid=shutter]:not([disabled])', { timeout: 30000 });
  await field2.click('[data-testid=shutter]');
  await field2.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  const renamedAgain = changed(2).name;
  await consoleApi('POST', '/api/console/lists/publish', 'S1', { lists: [changed(2)] });
  await field2.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await until('the change on the second handset', () => field2.evaluate((id) => new Promise((res) => {
    const open = indexedDB.open('platewatch');
    open.onsuccess = () => {
      const got = open.result.transaction('lists').objectStore('lists').get(id);
      got.onsuccess = () => { res(got.result?.name); open.result.close(); };
    };
  }), buckhurst.id).then((n) => n === renamedAgain), 45000);
  await sleep(1000);
  // Not the line that reads new notifications aloud: that does name the update.
  const shown = await field2.evaluate(() => document.body.innerText.replace(document.querySelector('p[aria-live=polite]')?.innerText || '\0', ''));
  if (shown.includes(renamedAgain) || !shown.includes(renamed)) throw new Error('A remote change replaced the list of a capture being confirmed');
  await field2.click('[aria-label=Back]');
  // The arrow asks before it drops an unsaved capture (owner 31/12/2026).
  await field2.waitForSelector('[data-testid=confirm-ok]', { visible: true, timeout: 10000 });
  await field2.click('[data-testid=confirm-ok]');
  await onCamera(2);
  log('a list changed in the console reaches the scanner that is open on it, without leaving the camera; a capture being confirmed keeps its list');
  await field2.goto(`${ORIGIN}/#/`);
  // Owner 31/12/2026: each update from the console waits behind the bell, one message per sync, and never pops up.
  const told = await field2.$$eval('[data-testid=notice-log] li', (els) => els.map((e) => `${e.dataset.tone}: ${e.textContent}`));
  for (const name of [renamed, renamedAgain]) if (told.filter((t) => t === `info: ${name} updated.`).length !== 1) throw new Error(`the bell does not say once that ${name} was updated: ${told.slice(0, 6).join(' | ')}`);

  // Dispatch is typing in a console form when the alert comes in: it must still see the banner.
  const disp = await browser.newPage();
  await disp.setViewport({ width: 1366, height: 900 });
  await watch(disp, 'dispatch');
  await consoleLogin(disp, 'D1');
  await openTab(disp, 'payments');
  await disp.waitForSelector('main input', { visible: true });
  // bringToFront is asynchronous: a focus() before the page has the focus does not stick, and the
  // console then (rightly) redraws as if no one were typing. Wait until the field really has it.
  await until('the console form to have the focus', async () => {
    await disp.focus('main input');
    return disp.evaluate(() => document.hasFocus() && document.activeElement?.tagName === 'INPUT' && !!document.activeElement.closest('main'));
  }, 10000);

  // 8c. No answer: the handset raises the soft Code 1 at the deadline (10 s in this test).
  await scanOn('FT Munro St P10', 'PWH801');
  await app.waitForSelector('[data-testid=hot-popup]', { visible: true, timeout: 20000 });
  await focus(app);
  await app.waitForSelector('[data-testid=hot-soft-status][data-status=sent]', { timeout: 30000 }).catch(async (e) => {
    console.error('soft Code 1 state:', await app.$eval('[data-testid=hot-soft-status]', (el) => `${el.dataset.status}: ${el.textContent}`).catch(() => 'no pop-up'), problems.join('\n'));
    throw e;
  });
  await shot(app, 'hot-popup-soft-code1-sent');
  // The console is a background tab here (Puppeteer's visibility polling needs the foreground): poll the DOM.
  await until('soft Code 1 banner on the focused console', () => disp.evaluate(() => !!document.querySelector('.hot-banner[data-kind=soft_code1]')));
  if (!(await disp.evaluate(() => document.activeElement?.tagName === 'INPUT' && !!document.activeElement.closest('main'))))
    throw new Error('the console form lost its focus: the banner should appear without redrawing the form');
  await openTab(disp, 'live');
  const soft = (await consoleApi('GET', '/api/console/alerts', 'D1')).alerts.find((x) => x.kind === 'soft_code1' && x.status === 'active');
  // Review F1 (owner 22/12/2026): every dispatcher and team supervisor on duty, whatever their team.
  if (soft.recipients.staffIds.join() !== 'D1,S1,S2' || soft.recipients.fallback) throw new Error(`soft Code 1 should go to the staff on duty D1, S1 and S2: ${JSON.stringify(soft.recipients)}`);
  // BE-19 (D41, #58): staff off duty and not addressed do not see it: the compliance lead is off duty here.
  if ((await consoleApi('GET', '/api/console/alerts', 'CL1')).alerts.some((x) => x.id === soft.id)) throw new Error('the compliance lead, off duty, should not see the soft Code 1');
  await shot(disp, 'console-soft-code1');
  log('no answer in time: handset raised the soft Code 1 → amber banner for the dispatcher and team supervisors on duty only');

  // 8d. Dispatch requests a radio response; none → Code 1 for the whole branch.
  await panelAct(disp, 'soft_code1', 'acknowledge');
  await disp.waitForSelector('[data-panel-alert][data-status=radio_requested]', { visible: true, timeout: 10000 });
  await panelAct(disp, 'soft_code1', 'escalate');
  await disp.waitForSelector('[data-panel-alert][data-kind=code1]', { visible: true, timeout: 10000 });
  await shot(disp, 'console-code1');
  await focus(field2);
  await field2.waitForSelector('[data-testid=code1-alarm]', { visible: true, timeout: 20000 });
  await text(field2, 'Demo Officer A');
  await shot(field2, 'branch-code1-alarm');
  // The location pin: the officer's handset shares its location every 10 s while the Code 1 is open.
  await focus(app); // geolocation runs only in the foreground page (as on a phone: see docs/BACKEND.md)
  const pinned = await until('Code 1 location pin', async () => {
    await app.setGeolocation(GPS);
    const a = (await consoleApi('GET', '/api/console/alerts', 'D1')).alerts.find((x) => x.kind === 'code1');
    return a?.location ? a : null;
  }, 40000);
  if (Math.abs(pinned.location.lat - GPS.latitude) > 0.001) throw new Error(`unexpected pin ${JSON.stringify(pinned.location)}`);
  await focus(field2);
  await field2.waitForSelector('[data-testid=code1-alarm] a', { visible: true, timeout: 15000 });
  await shot(field2, 'branch-code1-alarm-pin');
  await tap(field2, '[data-testid=code1-received]');
  // Owner 26/12/2026: a colleague's Code 1 is a bar like the officer's own; it covers nothing, and a tap says where.
  await field2.waitForSelector('[data-testid=code1-branch-banner]', { visible: true, timeout: 10000 });
  await shot(field2, 'branch-code1-bar');
  const under = await field2.evaluate(() => { const bar = document.querySelector('[data-testid=code1-branch-banner]').getBoundingClientRect(); const line = document.querySelector('[data-testid=code1-branch-line]'); const head = document.querySelector('#app header')?.firstElementChild?.getBoundingClientRect(); return { bar: bar.bottom, head: head?.top ?? null, line: line.textContent, whole: line.scrollHeight <= line.clientHeight + 1 }; });
  if (!under.whole || (under.head !== null && under.head < under.bar)) throw new Error(`colleague's Code 1 bar: ${JSON.stringify(under)}`);
  await tap(field2, '[data-testid=code1-branch-banner]');
  await field2.waitForSelector('[data-testid=code1-branch-map]', { visible: true, timeout: 10000 });
  await shot(field2, 'branch-code1-card');
  await tap(field2, '[data-testid=code1-back]');
  await focus(app);
  await app.waitForSelector('[data-testid=hot-soft-status][data-status=code1]', { timeout: 20000 });
  log('dispatch requested a radio response; none → Code 1: alarm with location on officer 5123 (team B) → received; officer 4471 told help is coming');

  // 8e. The officer answers late; Code 1 acknowledged by dispatch and cleared with an outcome.
  await tap(app, '[data-testid=hot-safe-clear]');
  await app.waitForSelector('[data-testid=code1-bar][data-kind=escalated][data-acknowledged=false]', { visible: true, timeout: 10000 });
  await shot(app, 'own-code1-banner');
  await panelAct(disp, 'code1', 'acknowledge');
  await until('Code 1 acknowledged', async () => (await consoleApi('GET', '/api/console/alerts', 'D1')).alerts.some((x) => x.kind === 'code1' && x.status === 'acknowledged'));
  await focus(app);
  await app.waitForSelector('[data-testid=code1-bar][data-acknowledged=true]', { visible: true, timeout: 20000 });
  await shot(app, 'own-code1-acknowledged');
  await openTab(cons, 'live');
  // An alert's detail opens whole: officer, location and life cycle, no script error (Codex review, PR 27).
  await panelAct(cons, 'code1', 'open');
  await text(cons, 'Life cycle');
  {
    await cons.waitForSelector('[data-testid=life-cycle] li', { visible: true });
    if (await cons.$('[data-testid=evidence-package]')) throw new Error('evidence package offered on an alert');
  }
  await clickText(cons, 'CLEAR');
  const c1 = await until('Code 1 cleared', async () => (await consoleApi('GET', '/api/console/alerts?scope=all', 'D1')).alerts.find((x) => x.kind === 'code1' && x.status === 'cleared'));
  if (c1.outcome !== 'Units attended, officer safe') throw new Error(`outcome ${c1.outcome}`);
  await focus(field2);
  await field2.waitForFunction(() => !document.querySelector('[data-testid=code1-branch-banner]'), { timeout: 20000 });

  // A configured handset can be disconnected: the details are cleared and stay cleared.
  await field2.goto(`${ORIGIN}/#/settings/connection`, { waitUntil: 'networkidle0' });
  await tap(field2, '[data-testid=backend-disconnect]');
  await tap(field2, '[data-testid=confirm-ok]');
  // Owner 11/12/2026: a confirmation goes to the bell's list, not the screen.
  await field2.waitForFunction(() => [...document.querySelectorAll('[data-testid=notice-log] li')].some((li) => li.textContent === 'Disconnected · sync off.'));
  await field2.reload({ waitUntil: 'networkidle0' });
  await field2.waitForSelector('[data-testid=backend-url]', { visible: true });
  const after = await field2.$eval('[data-testid=backend-url]', (e) => e.value + '|' + document.querySelector('[data-testid=backend-token]').value);
  if (after !== '|') throw new Error(`backend details after disconnect: ${after}`);
  if (await field2.$('[data-testid=backend-disconnect]')) throw new Error('disconnect still offered after disconnecting');
  log('a configured handset disconnects: URL and token cleared, still cleared after reopening');
  await focus(app);
  await app.waitForFunction(() => !document.querySelector('[data-testid=code1-bar]'), { timeout: 20000 });
  const detail = await consoleApi('GET', `/api/console/alerts/${c1.id}`, 'CL1');
  const actions = detail.events.map((e) => e.action);
  for (const want of ['code1_raised', 'alarm_received', 'code1_acknowledged', 'code1_cleared']) if (!actions.includes(want)) throw new Error(`Code 1 life cycle missing ${want}: ${actions}`);
  if (!detail.receipts.some((r) => r.officerNumber === '5123')) throw new Error('receipt by officer 5123 not recorded');
  await openTab(cons, 'roster');
  await text(cons, 'Demo Officer B');
  await shot(cons, 'console-roster');
  log('officer answered late; Code 1 acknowledged by dispatch, cleared by the supervisor with an outcome; both handsets updated');

  // 9. Paid session from the test provider: looked up automatically (WF-S30 rev B), no offence.
  const now = Date.now();
  await consoleApi('POST', '/api/console/paid-sessions', 'D1', { plate: 'PWT704', source: 'easypark', sourceRef: '7001', paidFrom: now - 600_000, paidTo: now + 3_600_000 });
  await scanOn('FT Buckhurst St N 1P', 'PWT704');
  await app.waitForSelector('[data-testid=payment-lookup][data-state=paid]', { visible: true, timeout: 20000 });
  await text(app, 'Lookup automatic');
  if (await app.$('[data-testid=offence-offer]')) throw new Error('no offence expected with a current paid session');
  if (await app.$eval('[data-testid=next-scan]', (b) => b.disabled)) throw new Error('Next scan must stay enabled');
  await shot(app, 'paid-session-lookup');
  // 30i: paid, but for another parking area → no valid payment here, last valid payment kept, 702.
  await consoleApi('POST', '/api/console/paid-sessions', 'D1', { plate: 'PWT705', source: 'easypark', sourceRef: '7520', segmentId: 'com-99999', side: 'south', paidFrom: now - 600_000, paidTo: now + 3_600_000 });
  await scanOn('FT Buckhurst St N 1P', 'PWT705');
  await app.waitForSelector('[data-testid=payment-lookup][data-state=no_valid_here]', { visible: true, timeout: 20000 });
  await app.waitForSelector('[data-testid=last-valid-payment]', { visible: true });
  await app.waitForSelector('[data-testid=offence-offer][data-code="702"]', { visible: true });
  await shot(app, 'payment-elsewhere');
  log('test payment provider looked up automatically: paid session → no offence; payment for another area → no valid payment, last valid payment kept, 702');

  // 10. Analytics: 702 split by the derived internal classification.
  const a = await consoleApi('GET', '/api/console/analytics/offences', 'S1');
  if (!a.byCode.some((x) => x.offence_code === '702' && x.variant === 'no_payment')) throw new Error('analytics missing the 702 split');
  await openTab(cons, 'analytics');
  await text(cons, 'Offences issued');
  await shot(cons, 'console-analytics');
  log('702 analytics split by the derived internal classification');

  // WS3 4.3: a tag from a handset, removed in the console with a reason; the removal is pulled.
  const { smokeSigner } = await createJiti(import.meta.url).import('./smoke-seed-infringement.ts');
  const dev = await smokeSigner(ORIGIN, DEVICE_TOKEN, '4471', 'Smoke tag handset');
  await consoleApi('POST', `/api/console/devices/${dev.keyId}/decision`, 'S1', { approve: true });
  const put = await dev.send('PUT', '/api/tags/TAG777', { plate: 'TAG777', kind: 'emergency', createdAt: Date.now() - 60_000, sourceScanId: 'smoke' });
  if (!put.ok) throw new Error(`tag upload failed: ${put.status}`);
  await openTab(cons, 'tags');
  await cons.waitForSelector('[data-testid=tag-remove]', { visible: true, timeout: 15000 });
  await cons.click('[data-testid=tag-remove]');
  await pick(cons, '[data-testid=tag-reason]', 'tagged_in_error');
  await cons.click('[data-testid=tag-remove-confirm]');
  await until('the tag gone from Active', () => cons.evaluate(() => !document.querySelector('[data-testid=tag-remove-form]') && !document.querySelector('[data-testid=tag-remove]')), 15000);
  await pick(cons, '[data-testid=tags-show]', 'removed');
  await until('the removal with its reason', () => cons.evaluate(() => [...document.querySelectorAll('[data-testid=tag-removal]')].some((e) => e.textContent.includes('Tagged in error'))), 15000);
  await shot(cons, 'console-tags');
  const pulled = await (await dev.send('GET', '/api/tags/removals?since=0')).json();
  if (!pulled.removals.some((x) => x.key === 'TAG777')) throw new Error('tag removal not offered to handsets');
  log('tagged vehicle removed in the console with a reason (audited); handsets receive the removal');

  if (problems.length) throw new Error(`console errors / CSP violations:\n${problems.join('\n')}`);
  log('no CSP violations or console errors in the app or the console');
  await browser.close();
  server.kill('SIGTERM');
  console.log(`Backend smoke test passed (${step} checks). Screenshots: ${shots}`);
}

main().catch((e) => {
  console.error(`✗ ${e.stack ?? e}`);
  process.exit(1);
});
