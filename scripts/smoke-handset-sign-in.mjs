#!/usr/bin/env node
/**
 * D51/D52 end to end in headless Chrome: the handset app served by a real backend with accounts on
 * (a fresh database, so the server starts in contexts mode with identity) and PLATEWATCH_HANDSET_SIGN_IN=on.
 *
 *   npm run build && npm run server:build && npm run console:build
 *   PLATEWATCH_TEST_DATABASE_URL=postgres://… npm run smoke:sign-in   (CHROME_PATH overrides browser)
 *
 * Flow: the first compliance lead (create-account) makes an officer → the handset connects → the
 * sign-in screen → temporary password changed → PIN set (typed twice) → "Sign on for duty" → Code 2
 * → the console duty list shows Code 2 from the handset → away 16 minutes → officer number + PIN
 * (one wrong, then right) → Code 26 with a note in Settings › Duty → back to Code 2 → Sign off →
 * sign-in screen → a second officer is refused on this handset → the console's Accounts page as the
 * compliance lead (Reset PIN…, New account, Disable…). Made-up officers only.
 */
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { access } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';
import puppeteer from 'puppeteer-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASE_DB = process.env.PLATEWATCH_TEST_DATABASE_URL;
if (!BASE_DB) {
  console.error('PLATEWATCH_TEST_DATABASE_URL is required (docs/BACKEND.md, Testing).');
  process.exit(1);
}
const PORT = 4193;
const ORIGIN = `http://localhost:${PORT}`;
const DEVICE_TOKEN = randomBytes(24).toString('base64url');
const CONSOLE_TOKEN = randomBytes(24).toString('base64url');
const shots = process.env.SMOKE_SCREENSHOTS ?? join(root, 'smoke-screenshots', 'sign-in');
mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let step = 0;
const log = (msg) => console.log(`  ✓ ${String(++step).padStart(2, '0')} ${msg}`);

async function findChrome() {
  for (const c of [process.env.CHROME_PATH, '/opt/pw-browsers/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean)) {
    try {
      await access(c);
      return c;
    } catch { /* next */ }
  }
  const { chromium } = await import('playwright').catch(() => ({}));
  if (chromium) return chromium.executablePath();
  throw new Error('Chrome not found (set CHROME_PATH)');
}

async function until(what, fn, timeout = 20000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${what}${last instanceof Error ? `: ${last.message}` : ''}`);
}

const api = async (method, path, { session, body } = {}) => {
  const res = await fetch(ORIGIN + path, {
    method,
    headers: { ...(session ? { 'X-PlateWatch-Session': session } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${json.message}`);
  return json;
};

const dbName = `pw_signin_${randomBytes(4).toString('hex')}`;
const admin = new pg.Pool({ connectionString: BASE_DB, max: 1 });
await admin.query(`create database ${dbName}`);
const url = new URL(BASE_DB);
url.pathname = `/${dbName}`;
const DB = url.toString();

let server;
let browser;
try {
  const env = { ...process.env, DATABASE_URL: DB, PLATEWATCH_DEVICE_TOKEN: DEVICE_TOKEN, PLATEWATCH_CONSOLE_TOKEN: CONSOLE_TOKEN, PORT: String(PORT), PLATEWATCH_AUTH_MODE: 'development', PLATEWATCH_COUNCIL: 'com', PLATEWATCH_HANDSET_SIGN_IN: 'on', PLATEWATCH_PHOTO_DIR: join(shots, '.photos') };
  delete env.STRIPE_SECRET_KEY;
  server = spawn(process.execPath, [join(root, 'dist-server', 'server.mjs')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverLog = '';
  server.stdout.on('data', (d) => (serverLog += d));
  server.stderr.on('data', (d) => (serverLog += d));
  await until('the backend', async () => (await fetch(`${ORIGIN}/api/health`)).ok).catch((e) => {
    console.error(serverLog);
    throw e;
  });
  const accounts = await fetch(`${ORIGIN}/api/auth/accounts`).then((r) => r.json()).catch(() => ({}));
  if (!accounts.enabled || !accounts.handsetSignIn) throw new Error('accounts or handset sign-in are not on (expected a fresh database in contexts mode)');
  log('backend with accounts');

  // The first compliance lead, then an officer with a temporary password.
  const { stdout } = await promisify(execFile)(process.execPath, [join(root, 'dist-server', 'server.mjs'), 'create-account', '--council', 'com', '--email', 'lead@example.test', '--name', 'Demo Lead'], { env });
  const made = JSON.parse(stdout.slice(stdout.indexOf('{')));
  let lead = (await api('POST', '/api/auth/login', { body: { identifier: 'lead@example.test', password: made.temporaryPassword } })).token;
  await api('POST', '/api/auth/change-password', { session: lead, body: { currentPassword: made.temporaryPassword, newPassword: 'lead-password-0001' } });
  const signedIn = await api('POST', '/api/auth/login', { body: { identifier: 'lead@example.test', password: 'lead-password-0001' } });
  lead = signedIn.token;
  const ctx = signedIn.contexts[0].id;
  const officer = await api('POST', '/api/accounts', { session: lead, body: { email: 'demo.officer@example.test', name: 'Demo Officer', role: 'OFFICER', badgeNumber: '4471', team: 'A', contextIds: [ctx] } });
  const second = await api('POST', '/api/accounts', { session: lead, body: { email: 'demo.two@example.test', name: 'Demo Officer Two', role: 'OFFICER', badgeNumber: '4472', team: 'B', contextIds: [ctx] } });
  log('lead and two officers created');

  browser = await puppeteer.launch({ executablePath: await findChrome(), args: ['--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 412, height: 860, deviceScaleFactor: 2 });
  const problems = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) });
  const tap = async (sel) => {
    await page.waitForSelector(sel, { visible: true, timeout: 15000 });
    await page.click(sel);
  };
  const type = async (sel, value) => {
    await page.waitForSelector(sel, { visible: true, timeout: 15000 });
    await page.$eval(sel, (el) => { el.value = ''; });
    await page.type(sel, value);
  };
  const shown = (sel) => page.waitForSelector(sel, { visible: true, timeout: 15000 });
  const text = (sel) => page.$eval(sel, (el) => el.textContent.replace(/\s+/g, ' ').trim());
  const pin = async (digits) => {
    for (const d of digits) await tap(`[data-testid=pin-pad] [data-key="${d}"]`);
  };
  const phase = () => page.$eval('[data-testid=sign-in-gate]', (el) => el.dataset.phase).catch(() => null);

  // A clock the test can move: the handset's own Date.now, shifted.
  await page.evaluateOnNewDocument(() => {
    const real = Date.now.bind(Date);
    window.__skew = 0;
    Date.now = () => real() + window.__skew;
  });

  await page.goto(`${ORIGIN}/#/settings/connection`);
  await type('[data-testid=backend-url]', ORIGIN);
  await type('[data-testid=backend-token]', DEVICE_TOKEN);
  await tap('[data-testid=backend-save]');
  await page.goto(`${ORIGIN}/#/`);
  await until('the sign-in screen', async () => (await phase()) === 'signedOut');
  await shot('A-sign-in');
  log('sign-in screen once the server has accounts');

  await type('[data-testid=gate-email]', 'demo.officer@example.test');
  await type('[data-testid=gate-password]', officer.temporaryPassword);
  await tap('[data-testid=gate-sign-in]');
  await until('the new-password screen', async () => (await phase()) === 'changePassword');
  await type('[data-testid=gate-new-password]', 'officer-password-01');
  await type('[data-testid=gate-new-password-2]', 'officer-password-01');
  await tap('[data-testid=gate-save-password]');
  await until('the PIN screen', async () => (await phase()) === 'setPin');
  log('temporary password changed');

  // Restarted before the PIN is set: the password that setup needs is gone, so email sign-in again.
  await page.reload();
  await until('email sign-in again', async () => (await phase()) === 'signedOut');
  if (!(await text('[data-testid=gate-notice]')).includes('finish setting up')) throw new Error(`notice: ${await text('[data-testid=gate-notice]')}`);
  await type('[data-testid=gate-email]', 'demo.officer@example.test');
  await type('[data-testid=gate-password]', 'officer-password-01');
  await tap('[data-testid=gate-sign-in]');
  await until('the PIN screen again', async () => (await phase()) === 'setPin');
  log('a restart before the PIN is set asks for email sign-in again');

  await pin('123456');
  await until('the PIN rule', async () => (await text('[data-testid=gate-error]')).includes('run'));
  await pin('582039');
  await until('the second entry', async () => (await text('[data-testid=pin-step]')) === 'Enter it again');
  await shot('B-set-pin');
  await pin('582039');
  await shown('[data-testid=code2-sheet]');
  await shot('1-sign-on-for-duty');
  log('PIN set, typed twice; easy PIN refused');

  if ((await text('[data-testid=duty-chip]')) !== 'OFF DUTY') throw new Error('chip should read OFF DUTY before Code 2');
  await type('[data-testid=code2-note]', 'Fitzroy St');
  await tap('[data-testid=code2-sign-on]');
  await shown('[data-testid=code2-logged]');
  await until('the Code 2 chip', async () => /^CODE 2 · \d\d:\d\d$/.test(await text('[data-testid=duty-chip]')));
  await shot('2-code2-logged');
  const row = async () => (await api('GET', '/api/console/duty', { session: lead })).staff.find((s) => s.officerNumber === '4471');
  const r1 = await row();
  if (r1.code !== 'code2' || r1.source !== 'handset' || r1.note !== 'Fitzroy St') throw new Error(`console duty row: ${JSON.stringify(r1)}`);
  log('Code 2 from the handset; the console sees it with the note');

  // Away from the app for 16 minutes: officer number and PIN.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    window.__skew += 16 * 60_000;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await until('the PIN lock', async () => (await phase()) === 'locked' && !!(await page.$('[data-testid=gate-badge]')));
  if ((await page.$eval('[data-testid=gate-badge]', (el) => el.value)) !== '4471') throw new Error('officer number not filled in');
  if (!(await page.$('[data-testid=lock-sos]'))) throw new Error('SOS missing on the lock screen');
  // Under the lock nothing is reachable by keyboard: the app is inert and focus is in the gate.
  {
    const under = await page.evaluate(() => ({
      app: document.getElementById('app')?.inert === true,
      safety: document.getElementById('safety-overlay')?.inert === true,
      focus: !!document.getElementById('sign-in-gate')?.contains(document.activeElement),
    }));
    if (!under.app || under.safety || !under.focus) throw new Error(`under the lock: ${JSON.stringify(under)}`);
  }
  await pin('582030');
  await until('the wrong-PIN message', async () => (await text('[data-testid=gate-error]')).includes('4 tries left'));
  await shot('D-pin-unlock');
  await pin('582039');
  await until('unlocked', async () => (await phase()) === null);
  if (await page.evaluate(() => document.getElementById('app')?.inert)) throw new Error('the app stayed inert after unlocking');
  log('locked after 16 minutes away; wrong PIN counted; right PIN unlocks');

  // On the scan screen with no patrol camera running (here: no camera at all), 15 minutes without a
  // touch still locks. A made-up hot list to scan against, written straight to the handset's store.
  await page.evaluate(() => new Promise((ok, fail) => {
    const open = indexedDB.open('platewatch');
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('lists', 'readwrite');
      tx.objectStore('lists').put({ id: 'smoke-hot', type: 'hot', name: 'Smoke hot list', notes: '', createdAt: 0, updatedAt: 0, entries: [] });
      tx.oncomplete = () => { open.result.close(); ok(); };
      tx.onerror = () => fail(tx.error);
    };
  }));
  await page.evaluate(() => { location.hash = '#/scan/smoke-hot'; });
  await new Promise((ok) => setTimeout(ok, 1500));
  if (!(await page.evaluate(() => location.hash)).startsWith('#/scan/smoke-hot')) throw new Error(`not on the scan screen: ${await page.evaluate(() => location.hash)}`);
  await page.evaluate(() => {
    window.__skew += 16 * 60_000;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await until('the idle lock on the scan screen', async () => (await phase()) === 'locked' && !!(await page.$('[data-testid=gate-badge]')));
  await pin('582039');
  await until('unlocked again', async () => (await phase()) === null);
  await page.evaluate(() => { location.hash = '#/'; });
  log('idle on the scan screen without a patrol running locks too');

  // Settings › Duty: Code 26 with a note, then back to Code 2.
  await tap('[data-testid=duty-chip]');
  await shown('[data-testid=settings-duty]');
  await tap('[data-testid=duty-code26]');
  await type('[data-testid=duty-code26-note]', 'meal');
  await tap('[data-testid=duty-code26-start]');
  await until('Code 26', async () => /^CODE 26 · /.test(await text('[data-testid=duty-chip]')));
  await until('the Code 26 line', async () => (await text('[data-testid=duty-code26-state]')).includes('meal'));
  await shot('3-settings-duty');
  if ((await row()).code !== 'code26') throw new Error('console should show Code 26');
  await tap('[data-testid=duty-code26]');
  await until('Code 2 again', async () => /^CODE 2 · /.test(await text('[data-testid=duty-chip]')));
  log('Code 26 with a note and back to Code 2, from Settings › Duty');

  await tap('[data-testid=duty-sign-off]');
  await tap('[data-testid=confirm-ok]');
  await until('the sign-in screen after sign-off', async () => (await phase()) === 'signedOut');
  if (!(await text('[data-testid=gate-notice]')).includes('Signed off')) throw new Error('sign-off notice missing');
  if (!(await text('[data-testid=gate-assigned]')).includes('4471')) throw new Error('assigned officer missing');
  if ((await row()).code !== 'off') throw new Error('console should show off duty');
  log('sign off ends duty and the session');

  // Officer 4472 on officer 4471's handset: refused (first email sign-in, so no password change asked first).
  await type('[data-testid=gate-email]', 'demo.two@example.test');
  await type('[data-testid=gate-password]', second.temporaryPassword);
  await tap('[data-testid=gate-sign-in]');
  await until('the refusal', async () => (await text('[data-testid=gate-error]')).includes('assigned to another officer'));
  await shot('A-refused');
  const handsets = (await api('GET', '/api/accounts/handsets', { session: lead })).assignments;
  if (handsets.length !== 1 || handsets[0].badgeNumber !== '4471') throw new Error(`handset assignment: ${JSON.stringify(handsets)}`);
  log('another officer refused on this handset');

  // The console's Accounts page (D18, D51), as the compliance lead: the CommandMAPS directory layout.
  const four72 = (await api('GET', '/api/console/duty', { session: lead })).staff.find((x) => x.officerNumber === '4472');
  await api('POST', `/api/duty/officers/${four72.id}/sign-on`, { session: lead, body: { note: 'radio' } });
  const desk = await browser.newPage();
  await desk.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
  desk.on('pageerror', (e) => problems.push(`console page error: ${e.message}`));
  const dshown = (sel) => desk.waitForSelector(sel, { visible: true, timeout: 15000 });
  const dtap = async (sel) => { await dshown(sel); await desk.click(sel); };
  const dtype = async (sel, value) => { await dshown(sel); await desk.$eval(sel, (el) => { el.value = ''; }); await desk.type(sel, value); };
  const dtext = (sel) => desk.$eval(sel, (el) => el.textContent.replace(/\s+/g, ' ').trim());
  await desk.goto(`${ORIGIN}/console/next/`);
  await dtype('[data-testid=account-login] input[name=identifier]', 'lead@example.test');
  await dtype('[data-testid=account-login] input[name=password]', 'lead-password-0001');
  await desk.click('[data-testid=account-login] button[type=submit]');
  await dshown('[data-testid=app-shell], nav');
  await desk.goto(`${ORIGIN}/console/next/accounts`);
  await dshown('[data-testid=page-accounts]');
  await dshown('[data-account-card="4471"]');
  const groupsSeen = await desk.$$eval('[data-testid=page-accounts] p.uppercase', (els) => els.map((e) => e.textContent.trim()));
  if (groupsSeen.join(',') !== 'Management,Officers') throw new Error(`directory groups: ${groupsSeen}`);
  await until('4472 on Code 2 in the directory', async () => (await desk.$eval('[data-account-card="4472"]', (el) => el.textContent)).includes('Code 2'));
  await dtap('[data-account-card="4471"]');
  if ((await dtext('[data-testid=account-headline]')) !== 'OFFICER 4471 / Demo Officer') throw new Error(`headline: ${await dtext('[data-testid=account-headline]')}`);
  if ((await dtext('[data-testid=account-pin]')) !== 'Set') throw new Error('4471 should have a PIN');
  await desk.screenshot({ path: join(shots, 'console-accounts.png') });
  await dtap('[data-testid=account-reset-pin]');
  await dtap('[data-testid=account-confirm-yes]');
  await until('the PIN cleared', async () => (await dtext('[data-testid=account-pin]')) === 'Not set');
  const after = (await api('GET', '/api/accounts', { session: lead })).accounts.find((a) => a.badgeNumber === '4471');
  if (after.pinSet) throw new Error('reset PIN did not clear it on the server');
  // The account's own trail (CommandMAPS Directory "Audit trail (N)"): the PIN reset just made, and their sign-ins and duty.
  await until('the trail shows the PIN reset', async () => {
    if (!(await desk.$('[data-testid=person-trail-toggle][aria-expanded=true]'))) await desk.click('[data-testid=person-trail-toggle]').catch(() => {});
    const acts = await desk.$$eval('[data-testid=person-trail-list] [data-trail-action]', (r) => r.map((x) => x.dataset.trailAction)).catch(() => []);
    return acts[0] === 'pin.reset' && ['login.email', 'device.claimed', 'duty_sign_on'].every((a) => acts.includes(a));
  });
  await desk.screenshot({ path: join(shots, 'console-account-trail.png') });
  log('console Accounts: directory groups, live Code 2, Reset PIN…, the account\'s audit trail');

  await dtap('[data-testid=account-new-open]');
  await dtype('[data-testid=account-name]', 'Demo Officer Three');
  await dtype('[data-testid=account-email]', 'demo.three@example.test');
  await dtap('[data-testid=account-create]');
  await until('the officer number rule', async () => (await dtext('[data-testid=account-new] [role=alert]')).includes('officer number'));
  await dtype('[data-testid=account-badge]', '4473');
  await dtap('[data-testid=account-create]');
  await dshown('[data-testid=account-temp-password]');
  const temp3 = await dtext('[data-testid=account-temp-password]');
  await desk.screenshot({ path: join(shots, 'console-accounts-created.png') });
  const three = await api('POST', '/api/auth/login', { body: { identifier: 'demo.three@example.test', password: temp3 } });
  if (!three.account.mustChangePassword) throw new Error('a new account must change its temporary password');
  await dtap('[data-testid=account-new-done]');
  await until('the new account shown', async () => (await dtext('[data-testid=account-headline]')) === 'OFFICER 4473 / Demo Officer Three');
  await dtap('[data-testid=account-disable]');
  await dtap('[data-testid=account-confirm-yes]');
  await until('disabled', async () => (await dtext('[data-testid=account-status]')) === 'Disabled');
  const refused = await fetch(`${ORIGIN}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'demo.three@example.test', password: temp3 }) });
  if (refused.ok) throw new Error('a disabled account signed in');
  await dtype('[data-testid=accounts-search]', '4472');
  await until('the search', async () => (await desk.$$('[data-account-card]')).length === 1);
  log('console Accounts: New account with its temporary password, Disable…, search');

  // Audit (owner decision 3g, 19/12/2026): the page opens blank; a trail shows only for a person picked
  // on purpose. Each officer's council account events are in their own trail (About them).
  await desk.goto(`${ORIGIN}/console/next/audit`);
  await dshown('[data-testid=audit-search]');
  if (await desk.$('[data-trail-action], [data-testid=audit-matches]')) throw new Error('Audit must open blank');
  const trailOf = async (officer, want) => {
    if (await desk.$('[data-testid=audit-clear]')) await dtap('[data-testid=audit-clear]');
    await dtype('[data-testid=audit-search]', officer);
    await until(`${officer} in the matches`, async () => (await desk.$$('[data-testid=audit-pick]')).length === 1);
    await dtap('[data-testid=audit-pick]');
    await until(`${want.join(', ')} on ${officer}'s trail`, async () => {
      const acts = await desk.$$eval('[data-testid=person-trail-list] [data-trail-action]', (r) => r.map((x) => x.dataset.trailAction)).catch(() => []);
      return want.every((a) => acts.includes(a));
    });
  };
  await trailOf('4471', ['pin.reset', 'login.email', 'device.claimed']);
  await desk.screenshot({ path: join(shots, 'console-audit.png') });
  await trailOf('4472', ['login.device_refused']);
  await trailOf('4473', ['account.disabled']);
  log("console Audit opens blank; a picked officer's trail shows PIN reset, handset claim, refusal and disable");

  if (problems.length) throw new Error(problems.join('\n'));
  console.log(`\nHandset sign-in smoke passed. Screenshots: ${shots}`);
} finally {
  await browser?.close().catch(() => undefined);
  server?.kill('SIGTERM');
  await sleep(300);
  await admin.query(`drop database if exists ${dbName} with (force)`).catch((e) => console.error(e.message));
  await admin.end();
}
