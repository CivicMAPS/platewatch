#!/usr/bin/env node
/**
 * The new React console (docs/plans/console-2027/ws1/WORKPLAN.md) at /console/: sign-in,
 * the shell and nav, every page's address, menus, reload, theme, phone menu, the sighting drawer
 * (WS3), sign-out, and no CSP violations. Needs a built server (npm run server:build) and console (npm run console:build),
 * PostgreSQL (PLATEWATCH_TEST_DATABASE_URL, whose PlateWatch schemas it drops) and Chrome
 * (CHROME_PATH). Uses made-up staff only.
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { access, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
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
const PORT = 4192;
const ORIGIN = `http://localhost:${PORT}`;
const TOKEN = randomBytes(24).toString('base64url');
const DEVICE = randomBytes(24).toString('base64url');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findChrome() {
  for (const c of [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean)) {
    try {
      await access(c);
      return c;
    } catch {
      /* next */
    }
  }
  throw new Error('Chrome not found (set CHROME_PATH)');
}

/**
 * The console redraws as its data arrives, so a node found a moment ago can be gone: click whatever
 * matches now, until `done` holds (or, without it, once the click lands).
 */
async function clickUntil(p, sel, done, timeout = 15000) {
  const end = Date.now() + timeout;
  for (;;) {
    const clicked = await p.evaluate((s) => { const el = document.querySelector(s); if (!el) return false; el.click(); return true; }, sel).catch(() => false);
    if (clicked) {
      if (!done) return;
      const deadline = Date.now() + 1500;
      while (Date.now() < deadline) {
        if (await p.evaluate(done).catch(() => false)) return;
        await sleep(100);
      }
    }
    if (Date.now() > end) throw new Error(`timed out clicking ${sel}`);
    await sleep(200);
  }
}
const shown = (sel) => new Function(`const e = document.querySelector(${JSON.stringify(sel)}); return !!e && e.offsetParent !== null;`);
// A fixed panel has no offsetParent: whether it is there at all.
const there = (sel) => new Function(`return !!document.querySelector(${JSON.stringify(sel)});`);
const gone = (sel) => new Function(`return !document.querySelector(${JSON.stringify(sel)});`);

async function until(fn, what, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return;
    await sleep(200);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** A made-up plate crop (48 × 18 JPEG), for the sighting drawer's crops and original. */
const CROP = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAASADADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDlq6rRfB39q6VDff2h5Xm7vk8ndjDEddw9K5WvSvCWp6fb+GrSK4v7WKRd+UeZVI+dj0JqmIzf+Fe/9RX/AMl//sqP+Fe/9RX/AMl//sq6r+2dJ/6Cdl/4EJ/jR/bOk/8AQTsv/AhP8am7A46+8C/ZLC4uv7S3+TE0m3yMZwCcZ3e1cdXq2s6tpkmi30ceo2ju1vIqqs6kklTgAZrymqQMKKKKYgooooAKKKKAP//Z', 'base64');

/**
 * A stand-in for the Google Maps JavaScript API (served at its address, so the console's CSP is
 * tested): a map that counts its pins and lines on its canvas.
 */
function googleMapsFixture() {
  class LatLngBounds { points = []; extend(p) { this.points.push(p); } }
  class Map {
    constructor(canvas, o) { this.canvas = canvas; this.zoom = o.zoom; this.center = o.center; canvas.dataset.mapId = o.mapId; canvas.dataset.gestures = o.gestureHandling; canvas.dataset.scheme = o.colorScheme ?? ''; }
    fitBounds(b) { this.canvas.dataset.fitted = String(b.points.length); }
    // The dashboard's map: its zoom, centre and one "idle" once drawn.
    addListener(name, fn) { if (name === 'idle') { this.idle = fn; setTimeout(fn, 0); } return { remove: () => { this.idle = null; } }; }
    getZoom() { return this.zoom; }
    setZoom(z) { this.zoom = z; this.canvas.dataset.zoom = String(z); setTimeout(() => this.idle?.(), 0); }
    getCenter() { return { toJSON: () => this.center }; }
    setCenter(c) { this.center = c; }
    panTo(c) { this.center = c; this.canvas.dataset.panned = `${c.lat},${c.lng}`; }
    getBounds() { return { contains: () => true }; }
  }
  class Polyline {
    constructor(o) { this.map = null; this.setMap(o.map); }
    setMap(m) {
      if (this.map) this.map.canvas.dataset.lines = String(Number(this.map.canvas.dataset.lines) - 1);
      this.map = m;
      if (m) m.canvas.dataset.lines = String(Number(m.canvas.dataset.lines ?? 0) + 1);
    }
  }
  class Marker extends HTMLElement {
    constructor({ map, title, content }) { super(); this.setAttribute('title', title); if (content) this.append(content); this.map = map; this.addEventListener('click', () => this.dispatchEvent(new Event('gmp-click'))); }
    set map(m) { if (m) m.canvas.append(this); else this.remove(); }
  }
  customElements.define('fixture-map-marker', Marker);
  window.google = { maps: { LatLngBounds, importLibrary: async (n) => (n === 'maps' ? { Map, Polyline } : { AdvancedMarkerElement: Marker }) } };
  window.plateWatchGoogleMapsReady();
}

function check(ok, what, got) {
  if (!ok) throw new Error(`${what}: got ${JSON.stringify(got)}`);
  console.log(`  ✓ ${what}`);
}


async function main() {
  try { await access(join(root, 'dist-console', 'index.html')); } catch { throw new Error('Build the new console first: npm run console:build'); }
  const c = new pg.Client({ connectionString: DB });
  await c.connect();
  try {
    for (const { nspname } of (await c.query(`select nspname from pg_namespace where nspname like 'platewatch\\_%'`)).rows) await c.query(`drop schema "${nspname}" cascade`);
    await c.query('drop schema if exists public cascade; create schema public');
  } finally {
    await c.end();
  }
  const dir = await mkdtemp(join(tmpdir(), 'platewatch-console-next-'));
  const server = spawn(process.execPath, [join(root, 'dist-server', 'server.mjs')], {
    cwd: root,
    env: { ...process.env, DATABASE_URL: DB, PLATEWATCH_DEVICE_TOKEN: DEVICE, PLATEWATCH_CONSOLE_TOKEN: TOKEN, PORT: String(PORT), PLATEWATCH_AUTH_MODE: 'development', PLATEWATCH_PHOTO_DIR: join(dir, 'photos'), PLATEWATCH_COUNCIL: 'com', PLATEWATCH_PUBLIC_LOOKUP: 'on', STRIPE_SECRET_KEY: '', PLATEWATCH_PAYMENT_PROVIDER: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  process.on('exit', () => server.kill('SIGTERM'));
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(`${ORIGIN}/api/health`)).ok) break;
    } catch {
      /* starting */
    }
    if (i > 60) throw new Error(`the backend did not start\n${log}`);
    await sleep(300);
  }
  const api = async (path, staff, body) => {
    const r = await fetch(ORIGIN + path, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, ...(staff ? { 'X-Staff-Id': staff } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(`${path}: ${j.message}`);
    return j;
  };
  await api('/api/console/staff', null, { id: 'S1', name: 'Demo Supervisor A', role: 'team_supervisor', team: 'A' });
  await api('/api/console/staff', 'S1', { id: 'O1', name: 'Demo Officer', role: 'officer', officerNumber: '4471', team: 'A' });
  // A handset: its signing key registered and approved (the server takes the officer from it).
  const { smokeHandset, smokeSigner } = await createJiti(import.meta.url).import('./smoke-seed-infringement.ts');
  const reg = await smokeSigner(ORIGIN, DEVICE, '4471', 'Smoke handset');
  await api(`/api/console/devices/${reg.keyId}/decision`, 'S1', { approve: true });
  // A third handset key, left pending, for the Devices page to approve and revoke.
  const pending = await smokeSigner(ORIGIN, DEVICE, '4471', 'Smoke spare handset');
  /** The handset raising a Code 1 (officer duress), as the field app does. */
  const code1 = async (id) => {
    const r = await reg.send('POST', '/api/code1', { id, cause: 'officer_duress', at: Date.now(), location: { lat: -37.8136, lng: 144.9631, accuracyM: 5 } });
    if (!r.ok) throw new Error(`code1: ${r.status} ${await r.text()}`);
  };
  // Tagged vehicles (made-up plates): two tags from the handset, one then removed on the handset.
  const tagUp = async (key, body) => {
    const r = await reg.send('PUT', `/api/tags/${key}`, { plate: key, createdAt: Date.now() - 60_000, ...body });
    if (!r.ok) throw new Error(`tag ${key}: ${r.status} ${await r.text()}`);
  };
  await tagUp('SMKTAG1', { kind: 'permit', source: 'manual', where: { council: 'Smoke Council', rpa: '9' }, permit: { number: 'RP77', state: 'VIC', expires: '2027-06-30' } });
  await tagUp('SMKTAG2', { kind: 'emergency', sourceScanId: 'smk-tag2' });
  await tagUp('SMKTAG3', { kind: 'disability', permit: { number: 'D55', state: 'NSW' }, source: 'manual' });
  const offTag = await reg.send('POST', `/api/tags/SMKTAG3/remove`, { reason: 'not_confirmed', at: Date.now() });
  if (!offTag.ok) throw new Error(`tag remove: ${offTag.status} ${await offTag.text()}`);
  // Restriction reports (made-up streets): a missing list, and later a wrong-restrictions report on a kerb list.
  const reportUp = async (id, body, photo = Buffer.from(`smoke sign photo ${id}`)) => {
    const r = await reg.send('PUT', `/api/restriction-reports/${id}`, {
      side: 'north', officerNumber: '4471', reportedAt: Date.now() - 120_000, photo: { sha256: createHash('sha256').update(photo).digest('hex'), jpegBase64: photo.toString('base64') }, ...body });
    if (!r.ok) throw new Error(`report ${id}: ${r.status} ${await r.text()}`);
  };
  await reportUp('smk-missing', { kind: 'missing_list', street: 'Smoke Street', fromStreet: 'First Road', toStreet: 'End Lane', suburb: 'Testville', note: 'New 2P sign (smoke)' });
  // A second handset issues a 702 through the signed statements API, as the field app does.
  const handset = await smokeHandset(ORIGIN, DEVICE, '4471');
  await api(`/api/console/devices/${handset.keyId}/decision`, 'S1', { approve: true });
  const n1 = await handset.issue702('SMK702');
  const n2 = await handset.issue702('SMKPOST');
  await handset.serve(n2, 'post');
  // A customer asks for a review of the first notice from the public look-up (made-up person).
  const rr = await fetch(`${ORIGIN}/api/public/com/notices/${n1}/review`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ plate: 'SMK702', grounds: 'not_an_offence', explanation: 'I paid by app before I left (smoke test).', name: 'Test Customer', email: 'customer@example.com' }) }).then((r) => r.json());
  if (!rr.reference) throw new Error(`review request: ${JSON.stringify(rr)}`);
  // Lists (made-up): two kerbs on one kerb (cross streets in the other order), a kerb with no map position,
  // and two permit lists whose names match (COPP-RPA-9 / COPP-RPA-09).
  { const now = Date.now();
    const base = (id, type, name, extra) => ({ id, type, name, notes: '', createdAt: now - 1000, updatedAt: now, source: { origin: 'system', importedFrom: 'smoke.json', importedAt: now }, ...extra });
    const kerb = (id, name, from, to, points) => base(id, 'timed', name, { allowListIds: [], restrictions: [{ code: '2P' }], patrolZone: '12',
      segment: { street: 'Smoke Street', fromStreet: from, toStreet: to, side: 'north', suburb: 'Testville', ...(points ? { points } : {}) } });
    const pts = [{ lat: -37.83, lng: 144.95 }, { lat: -37.831, lng: 144.952 }];
    await api('/api/console/lists/publish', 'S1', { lists: [
      kerb('kerb-a', 'Smoke St A', 'First Road', 'End Lane', pts), kerb('kerb-b', 'Smoke St B', 'End Lane', 'First Rd', pts),
      { ...kerb('kerb-u', 'Smoke St U', 'Other Road', 'End Lane', null), patrolZone: undefined }] });
    await api('/api/console/lists/publish', 'S1', { lists: [base('rpa-9', 'allow', 'COPP-RPA-9', { entries: [{ id: 'e1', plate: 'SMKAAA', key: 'SMKAAA', permitNo: 'P-1' }] })] });
    // A list held from before repeated plates were refused: AAA111 twice, BBB222 once (the editor's Combine).
    await api('/api/console/lists/publish', 'S1', { lists: [base('repeat-smoke', 'allow', 'Repeat smoke', { entries: [
      { id: 'a1', plate: 'AAA111', key: 'AAA111', label: 'first' }, { id: 'a2', plate: 'AAA111', key: 'AAA111', label: 'second' }, { id: 'b1', plate: 'BBB222', key: 'BBB222', label: 'unique' }] })] });
  }

  // An online payment that arrived for a notice to be posted (test mode), as the Stripe webhook leaves it.
  { const db = new pg.Client({ connectionString: DB }); await db.connect();
    // The council's data is in its own schema (platewatch_<context>), the one holding infringements.
    const { table_schema: schema } = (await db.query("select table_schema from information_schema.tables where table_name = 'infringements' and table_schema like 'platewatch\\_%'")).rows[0];
    await db.query(`set search_path to "${schema}"`);
    await db.query("insert into notice_payments (id, number, provider, account, session_id, amount_cents, livemode, status, problem, settled_at) values (gen_random_uuid(), $1, 'stripe', 'acct_smoke', 'cs_test_smoke', 9900, false, 'refund_required', 'Notice already paid (smoke test)', now())", [n2]);
    // A PayID payment the payer started for the first notice, awaiting the bank (made-up reference).
    await db.query("insert into payments (id, number, provider, amount_cents, reference, status, instructions) values (gen_random_uuid(), $1, 'payid', 9900, 'PWSMOKE1', 'awaiting_payment', '{}')", [n1]);
    // A second permit list named like the first, held from before such names were refused (publish refuses it now).
    await db.query(`insert into lists (id, type, source, owner_officer, body, updated_at, updated_by, change_no)
      select 'rpa-09', type, source, owner_officer, body || '{"id": "rpa-09", "name": "COPP-RPA-09", "entries": []}'::jsonb, updated_at, updated_by, nextval('list_change_no') from lists where id = 'rpa-9'`);
    // Sightings to page and filter (WS2 part B): 60 made-up scans over the last hour, on two kerb lists.
    await db.query(`insert into lists (id, type, source, body, updated_at, change_no) values
      ('smk-l1', 'timed', 'system', '{"name": "Sample St", "patrolZone": "09", "patrolZoneName": "Sample Central", "rpa": "09", "segment": {"street": "Sample St", "suburb": "Testville", "side": "N", "points": [{"lat": -37.84, "lng": 144.96}, {"lat": -37.841, "lng": 144.962}]}}', now(), nextval('list_change_no')),
      ('smk-l2', 'timed', 'system', '{"name": "Demo Rd", "patrolZone": "4", "rpa": "12", "segment": {"street": "Demo Rd", "suburb": "Testville", "side": "S", "points": [{"lat": -37.84, "lng": 144.96}, {"lat": -37.841, "lng": 144.962}]}}', now(), nextval('list_change_no'))`);
    await db.query(`insert into scans (id, plate, plate_key, outcome, captured_at, sha256, data, officer_number, list_id)
      select 'smk-s' || lpad(g::text, 2, '0'), 'SMS' || lpad(g::text, 3, '0'), 'SMS' || lpad(g::text, 3, '0'),
        (array['recorded', 'overstay', 'permit_valid', 'within_allowance'])[1 + (g / 2) % 4], now() - (g || ' minutes')::interval - interval '30 seconds', 'x', '{}',
        case when g % 3 = 0 then '5123' else '4471' end, case when g % 2 = 0 then 'smk-l1' else 'smk-l2' end
      from generate_series(1, 60) g`);
    // The sighting behind one tag, and another of the plate whose tag was added by hand.
    await db.query(`insert into scans (id, plate, plate_key, outcome, captured_at, sha256, data, officer_number) values
      ('smk-tag2', 'SMKTAG2', 'SMKTAG2', 'reviewed', now() - interval '90 minutes', 'x', '{}', '4471'), ('smk-tag1', 'SMKTAG1', 'SMKTAG1', 'recorded', now() - interval '95 minutes', 'x', '{}', '4471')`);
    // Duty is for staff with an account: give the made-up officer one (development auth has no accounts).
    await db.query("update staff set account_id = gen_random_uuid() where id = 'O1'");
    await db.end(); }

  const shots = process.env.SMOKE_SCREENSHOTS ?? join(root, 'smoke-screenshots');
  await mkdir(shots, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: await findChrome(), args: ['--no-sandbox'] });
  try {
    const p = await browser.newPage();
    await p.setViewport({ width: 1440, height: 900 });
    const problems = [];
    p.on('pageerror', (e) => problems.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') problems.push(`${m.text()} ${m.location()?.url ?? ''}`); });
    const path = () => p.evaluate(() => location.pathname);
    let answer = '';
    p.on('dialog', (d) => void d.accept(answer));
    const dialogs = [];
    p.on('dialog', (d) => dialogs.push(d.message()));
    console.log('New console (React) smoke test');

    // Google Maps, from its own address, through the console's CSP (a build with a Maps key). Served from
    // the first page on, and never stored: a real script fetched earlier, which refuses the stand-in key,
    // stays in Chrome's memory cache and is then used without a request to answer.
    let mapsUp = true;
    const mapsCdp = await p.createCDPSession();
    await mapsCdp.send('Fetch.enable', { patterns: [{ urlPattern: 'https://maps.googleapis.com/maps/api/js?*' }] });
    mapsCdp.on('Fetch.requestPaused', ({ requestId }) => void (mapsUp
      ? mapsCdp.send('Fetch.fulfillRequest', {
        requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }, { name: 'Cache-Control', value: 'no-store' }], body: Buffer.from(`(${googleMapsFixture})();`).toString('base64'),
      })
      : mapsCdp.send('Fetch.failRequest', { requestId, errorReason: 'Failed' })).catch(() => undefined));

    let kerbListId = '';
    // Sign-in: the legacy console token, then who you are from the roster (development mode).
    await p.goto(`${ORIGIN}/console/`);
    await until(() => p.evaluate(() => !!document.querySelector('[data-testid=token-login], [data-testid=account-login]')), 'the sign-in page');
    if (await p.$('[data-testid=account-login]')) await clickUntil(p, '[data-testid=legacy-login]', shown('[data-testid=token-login]'));
    await p.screenshot({ path: join(shots, 'console-next-sign-in.png') });
    await p.type('[data-testid=token-login] input[type=password]', TOKEN);
    await clickUntil(p, '[data-testid=token-login] button[type=submit]', shown('[data-testid=roster-pick]'));
    await p.select('[data-testid=roster-pick] select', 'S1');
    await clickUntil(p, '[data-testid=roster-pick] button[type=submit]', shown('[data-testid=who]'));
    const who = await p.$eval('[data-testid=who]', (e) => e.textContent);
    check(who === 'Team supervisor · Demo Supervisor A · team A', 'signs in with the console token and the roster', who);
    await until(async () => (await path()) === '/console/live', 'the Live page');
    check(true, 'opens on Live', await path());

    // Live (officer safety): a Code 1 from a handset shows on every page with its siren; Open shows its
    // detail; Acknowledge stops the siren; Clear (with an outcome) closes it.
    await p.goto(`${ORIGIN}/console/lists`);
    await until(() => p.evaluate(shown('[data-testid=who]')), 'the console');
    await code1('c1-smoke');
    await until(() => p.evaluate(shown('.hot-banner[data-kind=code1][data-status=active]')), 'the Code 1 banner');
    check((await p.evaluate(() => document.documentElement.dataset.siren)) === 'code1', 'a Code 1 from a handset shows its red banner on another page, with the siren', 'code1');
    await p.screenshot({ path: join(shots, 'console-next-code1.png') });
    await clickUntil(p, '.hot-banner[data-kind=code1] button.act', shown('[data-testid=alert-detail-body][data-alert=c1-smoke]'));
    check((await path()) === '/console/live/c1-smoke', 'Open shows the alert on Live, at its own address', await path());
    const row = await p.$eval('[data-alert-row=c1-smoke]', (r) => r.textContent);
    check(row.includes('Code 1') && row.includes('4471'), 'the alert is listed on Live with the officer', row);
    await clickUntil(p, '.hot-banner[data-kind=code1] button.act.ack', () => document.querySelector('.hot-banner[data-kind=code1]')?.dataset.status === 'acknowledged');
    await until(() => p.evaluate(() => !document.documentElement.dataset.siren), 'the siren to stop');
    check(true, 'Acknowledge stops the siren and the banner stays until cleared', 'acknowledged');
    // Review R1: when the alert feed stops updating, every page says so and the known alert stays.
    await p.setRequestInterception(true);
    const failFeed = (r) => (r.url().includes('/api/console/alerts') && r.method() === 'GET' && !r.url().includes('/api/console/alerts/') ? r.abort('failed') : r.continue());
    p.on('request', failFeed);
    await until(() => p.evaluate(shown('[data-testid=alert-feed-status][data-state=failing]')), 'the alert feed warning');
    const feedNote = await p.$eval('[data-testid=alert-feed-status]', (e) => e.textContent);
    check(/Alerts not updating since \d\d:\d\d/.test(feedNote) && !!(await p.$('.hot-banner[data-kind=code1][data-status=acknowledged]')), 'a failing alert feed is shown on every page; the known Code 1 stays', feedNote);
    p.off('request', failFeed);
    await p.setRequestInterception(false);
    await until(() => p.evaluate(gone('[data-testid=alert-feed-status]')), 'the alert feed warning to clear');
    check(true, 'the warning clears when the feed recovers', 'ok');
    for (let i = problems.length - 1; i >= 0; i--) if (/Failed to load resource|ERR_FAILED|\/api\/console\/alerts/.test(problems[i])) problems.splice(i, 1);
    answer = 'Officer safe (smoke test)';
    await clickUntil(p, '.hot-banner[data-kind=code1] button.act.ack', gone('.hot-banner[data-kind=code1]'));
    await until(() => p.$eval('[data-testid=life-cycle]', (l) => l.textContent.includes('code1 cleared')), 'the life cycle to show the clearing');
    const cycle = await p.$eval('[data-testid=life-cycle]', (l) => l.textContent);
    check(cycle.includes('Officer safe (smoke test)'), 'Clear with an outcome closes the banner; the life cycle records it', cycle);
    await p.screenshot({ path: join(shots, 'console-next-live.png') });

    // WS4 dashboard: the map, the operations panel and the Code 1 flow from it. The panel stands in for
    // the banner while it is open; collapsing it or opening a sighting over it brings the banner back.
    await p.goto(`${ORIGIN}/console/live`);
    await until(() => p.evaluate(shown('[data-testid=safety-clear]')), 'the dashboard');
    check(true, 'with nothing open, the dashboard says so', await p.$eval('[data-testid=safety-clear]', (e) => e.textContent));
    await api('/api/duty/officers/O1/sign-on', 'S1', { note: 'smoke' });
    await until(() => p.evaluate(shown('[data-testid=dash-roster] [data-officer="4471"]')), 'the officer on duty');
    const tiles = await p.$$eval('[data-tile]', (t) => t.map((x) => ({ k: x.dataset.tile, n: Number(x.querySelector('b').textContent), amber: x.dataset.amber, to: x.getAttribute('href') })));
    check(tiles.length === 5 && tiles.find((t) => t.k === 'duty').n === 1 && tiles.find((t) => t.k === 'posting').amber === 'true' && tiles.find((t) => t.k === 'sightings').amber === 'false', 'five tiles, amber only for work waiting', tiles);
    await code1('c1-dash');
    await until(() => p.evaluate(shown('[data-panel-alert=c1-dash][data-status=active]')), 'the Code 1 in the panel');
    await until(() => p.evaluate(there('[data-mark="o:4471"]')), 'the Code 1 on the map');
    const seen = await p.evaluate(() => ({ siren: document.documentElement.dataset.siren, banner: !!document.querySelector('.hot-banner'), mark: document.querySelector('[data-mark="o:4471"]').textContent, map: document.querySelector('[data-testid=dash-map]').dataset.map, panel: document.querySelector('[data-testid=dash-panel]').textContent }));
    check(seen.siren === 'code1' && !seen.banner && seen.mark === 'CODE 1 · 4471', 'a Code 1 shows once, in the panel and on the map, with the siren', seen);
    check(!/Demo Officer/.test(seen.panel), 'the panel shows the officer by number, never by name', seen.panel);
    if (process.env.PLATEWATCH_SMOKE_GOOGLE_MAPS) check(seen.map === 'google', 'the dashboard map is Google Maps', seen.map);
    await p.screenshot({ path: join(shots, 'console-next-dashboard-code1.png') });
    await clickUntil(p, '[data-testid=dash-handle]', shown('.hot-banner[data-alert=c1-dash]'));
    check((await p.$eval('[data-testid=handle-count]', (e) => e.textContent)) === '1', 'collapsed, the banner returns and the handle counts the open alert', '1');
    await p.screenshot({ path: join(shots, 'console-next-dashboard-collapsed.png') });
    await p.reload();
    await until(() => p.evaluate(shown('.hot-banner[data-alert=c1-dash]')), 'the banner after a reload');
    check((await p.$eval('[data-testid=dash-panel]', (e) => e.dataset.open)) === 'false', 'the panel stays as it was left on this computer', 'collapsed');
    // Owner's field test 26/12/2026: a console reloaded and not clicked was silent for a Code 1 and did not
    // say so. A page of its own, read over CDP without a user gesture (puppeteer's evaluate counts as one).
    const quiet = await browser.newPage();
    const quietCdp = await quiet.createCDPSession();
    const look = async (expression) => (await quietCdp.send('Runtime.evaluate', { expression, userGesture: false })).result.value;
    // The sign-in is kept per tab (sessionStorage): hand it over, so nobody touches this page.
    const signedIn = await p.evaluate(() => JSON.stringify({ ...sessionStorage }));
    await quiet.evaluateOnNewDocument((kept) => { for (const [k, v] of Object.entries(JSON.parse(kept))) sessionStorage.setItem(k, v); }, signedIn);
    await quiet.goto(`${ORIGIN}/console/lists`);
    await until(() => look("document.documentElement.dataset.siren === 'code1' && !!document.querySelector('[data-testid=sound-off]')"), 'the sound warning on an untouched console');
    await quiet.screenshot({ path: join(shots, 'console-next-sound-off.png') });
    check(true, 'an untouched console with an open Code 1 says its sound is off', 'shown');
    await quiet.mouse.click(700, 700);
    await until(() => look("!document.querySelector('[data-testid=sound-off]')"), 'the sound to turn on');
    check((await look('document.documentElement.dataset.siren')) === 'code1', 'one click anywhere turns the siren on', 'on');
    await quiet.close();
    await p.bringToFront();
    await clickUntil(p, '[data-testid=dash-handle]', gone('.hot-banner'));
    await p.setRequestInterception(true);
    p.on('request', failFeed);
    await until(() => p.evaluate(shown('[data-testid=alert-feed-status][data-state=failing]')), 'the alert feed warning on the dashboard');
    check(!!(await p.$('[data-panel-alert=c1-dash]')), 'a failing alert feed is shown on the dashboard too; the known Code 1 stays', 'shown');
    p.off('request', failFeed);
    await p.setRequestInterception(false);
    await until(() => p.evaluate(gone('[data-testid=alert-feed-status]')), 'the dashboard feed warning to clear');
    for (let i = problems.length - 1; i >= 0; i--) if (/Failed to load resource|ERR_FAILED|\/api\/console\/alerts/.test(problems[i])) problems.splice(i, 1);
    await clickUntil(p, '[data-panel-alert=c1-dash] [data-act=acknowledge]', shown('[data-panel-alert=c1-dash][data-status=acknowledged]'));
    await until(() => p.evaluate(() => !document.documentElement.dataset.siren), 'the siren to stop from the dashboard');
    check(true, 'Acknowledge from the panel stops the siren', 'acknowledged');
    // The notices' scans are dated 20 minutes before issue, which is yesterday just after midnight in Melbourne.
    { const db = new pg.Client({ connectionString: DB }); await db.connect();
      const { table_schema: schema } = (await db.query("select table_schema from information_schema.tables where table_name = 'scans' and table_schema like 'platewatch\\_%'")).rows[0];
      await db.query(`update "${schema}".scans set captured_at = now() where id like 'smoke-scan-%'`);
      await db.end(); }
    await clickUntil(p, '[data-testid=toggle-sightings]', there('[data-mark^="s:"]'));
    await p.screenshot({ path: join(shots, 'console-next-dashboard-sightings.png') });
    // A group zooms in until it is one dot (or the closest zoom), which opens the sighting drawer.
    await clickUntil(p, '[data-mark^="s:"]', there('[data-testid=sighting-recent], [data-testid=sighting-loading], [role=dialog]'), 40000);
    await until(() => p.evaluate(shown('.hot-banner[data-alert=c1-dash]')), 'the banner while a sighting covers the panel');
    check(true, 'a dot opens its sighting; the open Code 1 returns to the banner while the drawer covers the panel', 'banner');
    await clickUntil(p, '[data-testid=drawer-close]', gone('.hot-banner'));
    await clickUntil(p, '[data-testid=toggle-sightings]', gone('[data-mark^="s:"]'));
    await p.setViewport({ width: 412, height: 860 });
    await until(() => p.evaluate(shown('[data-panel-alert=c1-dash]')), 'the phone dashboard');
    const sheet = await p.evaluate(() => { const m = document.querySelector('[data-testid=dash-map]').getBoundingClientRect(), a = document.querySelector('[data-testid=dash-panel]').getBoundingClientRect(); return { below: a.top > m.top + 150, inView: a.bottom <= innerHeight + 1, wide: document.documentElement.scrollWidth <= innerWidth }; });
    check(sheet.below && sheet.inView && sheet.wide, 'on a phone the panel is a sheet below the map', sheet);
    await p.screenshot({ path: join(shots, 'console-next-dashboard-phone.png') });
    await p.setViewport({ width: 1440, height: 900 });
    answer = 'Officer safe (dashboard smoke)';
    await clickUntil(p, '[data-panel-alert=c1-dash] [data-act=clear]', gone('[data-panel-alert=c1-dash]'));
    check(await p.evaluate(gone('.hot-banner')), 'Clear with an outcome closes it from the panel', 'cleared');
    // A soft Code 1: request the radio, then radio OK, from the panel.
    const hotHit = async (id) => {
      const location = { lat: -37.8126, lng: 144.9641, accuracyM: 5 };
      const hit = { id, plate: 'SMKHOT', hotListEntryId: 'hot-1', officerNumber: '4471', at: Date.now() - 5000, location, where: { listName: 'HOT-SMOKE' } };
      const r = await reg.send('POST', `/api/alerts/soft-code1`, { hit, at: Date.now(), location });
      if (!r.ok) throw new Error(`soft code 1: ${r.status} ${await r.text()}`);
    };
    // Only staff on duty are sent a soft Code 1 (review F1): the supervisor signs on for it.
    await api('/api/duty/officers/S1/sign-on', 'S1', {});
    await hotHit('hit-dash');
    await until(() => p.evaluate(shown('[data-panel-alert][data-kind=soft_code1][data-status=active]')), 'the soft Code 1 in the panel');
    await clickUntil(p, '[data-kind=soft_code1] [data-act=acknowledge]', shown('[data-panel-alert][data-kind=soft_code1][data-status=radio_requested]'));
    await until(() => p.evaluate(shown('[data-hit=hit-dash]')), 'the hit in the panel');
    await p.click('[data-hit=hit-dash]');
    await until(() => p.evaluate(shown('[data-testid=dash-selected]')), 'the chosen hit on the map');
    check((await p.$eval('[data-testid=dash-selected]', (e) => e.textContent)).startsWith('Hit SMKHOT') && !!(await p.$('.dash-mark.hit.selected')), 'choosing a hit marks it on the map', 'marked');
    await p.screenshot({ path: join(shots, 'console-next-dashboard-soft.png') });
    // Google refusing the key makes its own clean-up throw (seen with the real script): the plan takes
    // over and the alerts stay. It once took the whole console down.
    if (process.env.PLATEWATCH_SMOKE_GOOGLE_MAPS) {
      await p.evaluate(() => {
        for (const m of document.querySelectorAll('fixture-map-marker')) Object.defineProperty(m, 'map', { set() { throw new TypeError('getRootNode'); } });
        window.gm_authFailure();
      });
      await until(() => p.evaluate(shown('[data-testid=dash-map][data-map=plan]')), 'the plan once Google refuses the key');
      check(await p.evaluate(shown('[data-panel-alert][data-kind=soft_code1]')), 'Google refusing the key leaves the plan and the open alert, not an error page', 'shown');
    }
    // Without Google Maps the marks are still there, on a plain plan.
    mapsUp = false;
    await p.reload();
    await until(() => p.evaluate(shown('[data-testid=dash-map][data-map=plan] [data-mark="o:4471"]')), 'the plan without Google Maps');
    await until(() => p.evaluate(shown('[data-mark="h:hit-dash"]')), 'the hit on the plan');
    check(true, 'without Google Maps the dashboard draws its marks on a plain plan', 'plan');
    await p.screenshot({ path: join(shots, 'console-next-dashboard-plan.png') });
    for (let i = problems.length - 1; i >= 0; i--) if (/maps\.googleapis\.com/.test(problems[i])) problems.splice(i, 1);
    await clickUntil(p, '[data-kind=soft_code1] [data-act=radio-ok]', gone('[data-panel-alert]'));
    check(true, 'a soft Code 1 goes from request radio to radio OK in the panel', 'resolved');
    await clickUntil(p, '[data-tile=infringements]', shown('[data-testid=inf-today]'));
    check((await p.$$('[data-inf-row]')).length === tiles.find((t) => t.k === 'infringements').n, 'Infringements today opens the notices it counted', await p.$eval('[data-testid=inf-today]', (e) => e.textContent));
    for (const who of ['O1', 'S1']) await api(`/api/duty/officers/${who}/sign-off`, 'S1', { note: 'smoke' });
    mapsUp = true;
    answer = '';

    // Infringements: the list, a notice's detail at its own address, and its evidence package.
    await p.goto(`${ORIGIN}/console/infringements`);
    await until(() => p.evaluate((n) => !!document.querySelector(`[data-inf-row="${n}"]`), n1), 'the notice in the list');
    const infRow = await p.$eval(`[data-inf-row="${n1}"]`, (r) => r.textContent);
    check(infRow.includes('SMK702') && infRow.includes('702') && /issued/i.test(infRow), 'a notice issued on a handset is listed with its plate, offence and status', infRow);
    await clickUntil(p, `[data-inf-row="${n1}"]`, shown(`[data-testid=inf-detail-body][data-number="${n1}"]`));
    check((await path()) === `/console/infringements/${n1}`, 'a notice opens at its own address', await path());
    const kv = await p.$eval('[data-testid=inf-detail-body] dl.kv', (d) => d.textContent);
    check(kv.includes('Little Bourke Street') && kv.includes('4471') && kv.includes('Smoke test notice') && kv.includes('Vehicle drove off'), 'the detail shows the location, officer, notes and evidence override', kv.slice(0, 160));
    check((await p.$eval('[data-testid=inf-life-cycle]', (l) => l.textContent)).includes('issued'), 'the life cycle shows the issue', 'issued');
    await p.reload();
    await until(() => p.evaluate(shown(`[data-testid=inf-detail-body][data-number="${n1}"]`)), 'the notice after a reload');
    const pdf = await p.evaluate(async (n) => {
      const a = JSON.parse(sessionStorage.getItem('pw-console'));
      const r = await fetch(`/api/console/infringements/${n}/package.pdf`, { headers: { Authorization: `Bearer ${a.token}`, 'X-Staff-Id': a.staffId } });
      return `${r.status} ${r.headers.get('content-type')}`;
    }, n1);
    check(pdf === '200 application/pdf', 'the evidence package is built for the signed-in supervisor', pdf);
    await clickUntil(p, '[data-testid=evidence-package]', () => true);
    await sleep(800);
    check(!(await p.evaluate(() => document.querySelector('[data-testid=toast]')?.textContent ?? '')).includes('not built'), 'the evidence package button downloads without an error', 'downloaded');
    await p.screenshot({ path: join(shots, 'console-next-infringement.png') });

    // Sightings: scans synced from handsets, newest first, with the payment check and officer.
    await p.goto(`${ORIGIN}/console/sightings`);
    await until(() => p.evaluate(() => !!document.querySelector('[data-scan-row="smoke-scan-SMK702"]')), 'the synced scan');
    const scanRow = await p.$eval('[data-scan-row="smoke-scan-SMK702"]', (r) => r.textContent);
    check(scanRow.includes('SMK702') && scanRow.includes('4471') && scanRow.includes('Not found · easypark') && scanRow.includes('Map'), 'a synced scan is listed with its officer, payment check and map link', scanRow);
    await p.screenshot({ path: join(shots, 'console-next-sightings.png') });

    // Sightings filters and paging (WS2 part B, ws2/designs): each control, the address, reload,
    // back and forward, the new-sightings bar on page 2, and the phone's filter sheet.
    const qs = () => p.evaluate(() => new URLSearchParams(location.search).toString());
    const rowsText = () => p.$$eval('[data-scan-row]', (r) => r.map((x) => x.textContent));
    const heads = () => p.$$eval('[data-testid=sightings-table] th', (h) => h.map((x) => x.textContent));
    const pick = async (ctl, typed, value, shot) => {
      await clickUntil(p, `[data-testid=${ctl}] > span > button`, () => !!document.querySelector('[role=dialog] [role=combobox]'));
      await p.type('[role=dialog] [role=combobox]', typed);
      if (shot) await p.screenshot({ path: join(shots, shot) });
      await clickUntil(p, `[role=dialog] [role=option][data-value="${value}"]`, () => !document.querySelector('[role=dialog] [role=combobox]'));
    };
    const range = () => p.$eval('[data-testid=page-range]', (e) => e.textContent);
    await until(async () => (await range()).startsWith('1–50 of '), 'the pager');
    const all = Number((await range()).split(' of ')[1].replace(/,/g, ''));
    check(all >= 61 && (await rowsText()).length === 50, 'Sightings shows 50 a page, newest first, with the total', await range());
    check(!(await p.$('[data-testid=filter-branch]')), 'no branch control without a governance grant', 'none');

    await pick('filter-area', '09', 'rp:09', 'console-next-sightings-area.png');
    check((await qs()) === 'area=rp%3A09', 'Area: typing 09 finds RPA-09, and the address keeps it', await qs());
    await until(async () => (await rowsText()).length > 0 && (await rowsText()).every((t) => t.includes('Sample St')), 'the area rows');
    check((await p.$eval('[data-testid=filter-area]', (e) => e.textContent)).includes('RPA-09'), 'the set control shows RPA-09', 'RPA-09');

    await pick('filter-type', 'over', 'overstay');
    await until(async () => (await rowsText()).length > 0 && (await rowsText()).every((t) => t.includes('Overstay')), 'the overstay rows');
    check((await qs()) === 'area=rp%3A09&type=overstay', 'Type: Overstay, with the area, meets both', await qs());

    // Officer by keyboard: type, then Enter on the first match; the Officer column hides.
    await clickUntil(p, '[data-testid=filter-officer] > span > button', () => !!document.querySelector('[role=dialog] [role=combobox]'));
    await p.type('[role=dialog] [role=combobox]', '447');
    const officerOpts = await p.$$eval('[role=dialog] [role=option]', (o) => o.map((x) => x.textContent));
    check(officerOpts.length === 1 && officerOpts[0] === '4471', 'officers are offered by number only', officerOpts);
    await p.keyboard.press('Enter');
    await until(async () => (await qs()).includes('officer=4471'), 'the officer filter');
    await until(async () => !(await heads()).includes('Officer'), 'the Officer column hidden');
    check(!(await heads()).includes('Officer'), 'with one officer chosen, the Officer column is hidden', await heads());

    await clickUntil(p, '[data-testid=filter-date] > span > button', shown('[data-testid=date-today]'));
    await clickUntil(p, '[data-testid=date-today]', () => new URLSearchParams(location.search).get('today') === '1');
    await p.keyboard.press('Escape');
    await until(async () => (await heads())[0] === 'Time', 'the Time column');
    check((await heads())[0] === 'Time', 'Today only: the first column shows the time only', await heads());
    const filtered = await rowsText();
    await p.screenshot({ path: join(shots, 'console-next-sightings-filtered.png') });

    await p.reload();
    await until(async () => (await rowsText()).length === filtered.length && (await heads())[0] === 'Time', 'the reloaded view');
    check(JSON.stringify(await rowsText()) === JSON.stringify(filtered) && (await p.$eval('[data-testid=filters-clear]', (e) => e.textContent)) === 'Clear 4',
      'reload keeps the four filters and their rows', await qs());

    await clickUntil(p, '[data-testid=filter-type-remove]', () => !new URLSearchParams(location.search).has('type'));
    check(!(await qs()).includes('type'), '× removes one filter', await qs());
    await clickUntil(p, '[data-testid=filters-clear]', () => location.search === '');
    await until(async () => (await rowsText()).length === 50, 'every sighting again');
    check((await qs()) === '', 'Clear removes them all', await qs());

    await clickUntil(p, '[data-testid=page-2]', () => new URLSearchParams(location.search).get('page') === '2');
    await until(async () => (await range()).startsWith('51–'), 'page 2');
    check((await range()).startsWith('51–'), 'page 2 shows the next 50', await range());
    { const db = new pg.Client({ connectionString: DB }); await db.connect();
      const { table_schema: schema } = (await db.query("select table_schema from information_schema.tables where table_name = 'scans' and table_schema like 'platewatch\\_%'")).rows[0];
      await db.query(`insert into "${schema}".scans (id, plate, plate_key, outcome, captured_at, sha256, data, officer_number) values ('smk-new', 'SMSNEW', 'SMSNEW', 'recorded', now(), 'x', '{}', '4471')`);
      await db.end(); }
    await until(() => p.evaluate(shown('[data-testid=sightings-new]')), 'the new sightings bar', 20000);
    check((await p.$eval('[data-testid=sightings-new]', (e) => e.textContent)).startsWith('1 new sighting since this page opened') && (await range()).startsWith('51–'),
      'on page 2 a new scan shows a bar, and the rows stay put', await p.$eval('[data-testid=sightings-new]', (e) => e.textContent));
    await p.screenshot({ path: join(shots, 'console-next-sightings-new.png') });
    // Returning to the window does not refresh a later page (Codex P2 on #125): wait until its rows are
    // stale, then focus the window; the rows and the bar stay.
    const firstRow = await p.$eval('[data-scan-row]', (r) => r.dataset.scanRow);
    await sleep(11000);
    await p.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
    await sleep(2500);
    check((await p.$eval('[data-scan-row]', (r) => r.dataset.scanRow)) === firstRow && (await p.evaluate(shown('[data-testid=sightings-new]'))),
      'returning to the window keeps page 2 and its new-sightings bar', firstRow);
    await p.goBack();
    await until(async () => (await qs()) === '', 'back to page 1');
    check((await range()).startsWith('1–50'), 'Back returns to page 1', await range());
    await p.goForward();
    await until(async () => (await qs()) === 'page=2', 'forward to page 2');
    check(true, 'Forward returns to page 2', await qs());
    await p.select('[data-testid=page-size]', '100');
    await until(async () => (await range()).startsWith(`1–${Math.min(100, all + 1)} `), '100 a page');
    check((await qs()) === 'size=100', 'a larger page size starts again at page 1', await qs());

    // Phone: cards, the Filters button, and the sheet's Show N.
    await p.setViewport({ width: 390, height: 844 });
    await p.goto(`${ORIGIN}/console/sightings`);
    await until(() => p.evaluate(shown('[data-testid=sightings-cards]')), 'the phone cards');
    // An address with 100 a page opens on a phone at 50 a page (Codex P2 on #125).
    await p.goto(`${ORIGIN}/console/sightings?size=100`);
    await until(async () => (await range()).startsWith('1–50 of'), 'the phone range');
    check((await p.$$eval('[data-scan-row]', (r) => r.length)) === 50, 'a phone shows 50 a page, as its pager counts, whatever the address says', await range());
    await p.goto(`${ORIGIN}/console/sightings`);
    await until(() => p.evaluate(shown('[data-testid=sightings-cards]')), 'the phone cards');
    await clickUntil(p, '[data-testid=filters-open]', shown('[data-testid=filters-sheet] [role=dialog]'));
    await p.screenshot({ path: join(shots, 'console-next-sightings-phone-filters.png') });
    await pick('filter-type', 'valid', 'permit_valid');
    await until(async () => /^Show \d/.test(await p.$eval('[data-testid=filters-show]', (e) => e.textContent)), 'the count');
    check((await qs()) === '', 'the sheet waits for Show', await qs());
    await clickUntil(p, '[data-testid=filters-show]', gone('[data-testid=filters-sheet]'));
    await until(async () => (await rowsText()).length > 0 && (await rowsText()).every((t) => t.includes('Valid permit')), 'the valid permit cards');
    check((await qs()) === 'type=permit_valid', 'Show applies the sheet\'s filters', await qs());
    const sideways = await p.evaluate(() => document.documentElement.scrollWidth);
    check(sideways <= 390, 'on a phone the cards fit, with no sideways scroll', sideways);
    await p.screenshot({ path: join(shots, 'console-next-sightings-phone.png') });
    await p.setViewport({ width: 1440, height: 900 });

    // The sighting drawer (WS3, ws3/designs approved 21/12/2026): a set of five scans of one plate on
    // one segment, one with no location and one whose original is not uploaded yet; and a one-scan sighting.
    { const db = new pg.Client({ connectionString: DB }); await db.connect();
      const { table_schema: schema } = (await db.query("select table_schema from information_schema.tables where table_name = 'scans' and table_schema like 'platewatch\\_%'")).rows[0];
      await db.query(`set search_path to "${schema}"`);
      await db.query(`insert into observations (id, list_id, plate, status, started_at, data) values ('smk-obs', 'smk-l1', 'SMKSET', 'open', now() - interval '3 hours', '{"restrictionCode": "2P", "limitMinutes": 120}')`);
      const fixes = [[-37.8401, 144.9605, 6], [-37.8403, 144.9608, 9], null, [-37.8405, 144.9612, 5], [-37.8406, 144.9614, 12]];
      for (const [i, f] of fixes.entries()) {
        await db.query(`insert into scans (id, plate, plate_key, outcome, captured_at, sha256, data, officer_number, list_id, observation_id, lat, lng, accuracy_m, thumb_jpeg)
          values ($1, 'SMKSET', 'SMKSET', $2, now() - make_interval(mins => $3) - interval '5 seconds', 'x', $4, $5, 'smk-l1', 'smk-obs', $6, $7, $8, $9)`,
          [`smk-set-${i + 1}`, i ? 'recorded' : 'overstay', i * 40, i ? '{}' : '{"payment": {"status": "not_found", "source": "easypark"}}', i % 2 ? '5123' : '4471', f?.[0] ?? null, f?.[1] ?? null, f?.[2] ?? null, CROP]);
      }
      await db.query("insert into evidence (scan_id, sha256, mime, bytes) values ('smk-set-1', $1, 'image/jpeg', $2)", [createHash('sha256').update(CROP).digest('hex'), CROP]);
      await db.query(`insert into scans (id, plate, plate_key, outcome, captured_at, sha256, data, officer_number, lat, lng, accuracy_m, thumb_jpeg)
        values ('smk-one', 'SMKONE', 'SMKONE', 'recorded', now() - interval '3 seconds', 'x', '{}', '4471', -37.84, 144.96, 4, $1)`, [CROP]);
      await db.end(); }
    const drawer = '[data-testid=sighting-drawer]';
    const drawerText = () => p.$eval(drawer, (e) => e.textContent);
    await p.goto(`${ORIGIN}/console/sightings`);
    await until(() => p.evaluate(() => !!document.querySelector('[data-scan-row="smk-set-2"]')), 'the sighting rows');
    // The row's Map link keeps its own Enter and click: the drawer does not open (Codex P2 on #114).
    // The link opens a new tab: close any that opened.
    await p.focus('[data-scan-row="smk-set-1"] a');
    await p.keyboard.press('Enter');
    await p.evaluate(() => document.querySelector('[data-scan-row="smk-set-1"] a').click());
    await sleep(600);
    for (const t of (await browser.pages()).filter((x) => x !== p)) await t.close();
    await p.bringToFront();
    check(await p.evaluate(gone(drawer)), 'Enter or a click on a row\'s Map link follows the link and does not open the drawer', 'closed');
    // A real click (it focuses the row, which the drawer gives the focus back to).
    await p.click('[data-scan-row="smk-set-2"]');
    await until(() => p.evaluate(shown(drawer)), 'the drawer');
    await until(() => p.evaluate(shown('[data-testid=sighting-earlier]')), 'the drawer cards');
    check((await p.$eval('[data-scan-row="smk-set-2"]', (r) => r.getAttribute('aria-selected'))) === 'true', 'one click on a row opens the drawer, and the row stays marked', 'marked');
    const fields = await p.$eval('[data-testid=sighting-fields]', (e) => e.textContent);
    check((await p.$eval(`${drawer} h2`, (e) => e.textContent)).includes('SMKSET') && fields.includes('Overstay') && fields.includes('Officer4471') && fields.includes('Sample St, Testville')
      && fields.includes('Restriction2P') && /On segment2 h 40 m since \d\d:\d\d/.test(fields) && fields.includes('GPS±6 m') && fields.includes('Not found · easypark'),
      'an earlier row opens the sighting at its most recent scan: captured, result, officer number, segment, restriction, time on segment, GPS and payment', fields);
    check(!(await drawerText()).includes('Demo Officer'), 'the drawer shows officers by number only', 'numbers');
    check(await p.evaluate(() => !!document.querySelector('style[nonce]')), 'the page has the nonced <style> that Google Maps takes its nonce from', 'style[nonce]');
    const mapState = await p.$eval('[data-testid=sighting-map]', (e) => e.dataset.map);
    if (process.env.PLATEWATCH_SMOKE_GOOGLE_MAPS) check(mapState === 'google', 'the map is Google Maps', mapState);
    await until(() => p.$$eval('[data-testid=sighting-map] [data-pin]', (x) => x.length === 4), 'the pins');
    const pins = await p.$$eval('[data-testid=sighting-map] [data-pin]', (x) => x.map((e) => e.dataset.pin).sort());
    check(JSON.stringify(pins) === '["1","2","4","5"]' && (await p.$eval('[data-testid=map-no-location]', (e) => e.textContent)) === '1 of 5 with no location',
      `the map card (${mapState}): a numbered pin for each scan with a location, and how many have none`, pins);
    if (mapState === 'google') check((await p.$eval('[data-testid=sighting-map] [data-lines]', (e) => e.dataset.lines)) === '1', 'the segment is drawn on the map', 'line');
    const earlier = await p.$eval('[data-testid=sighting-earlier]', (e) => e.textContent);
    check(earlier.includes('Earlier on this segment · 3') && earlier.includes('No location') && earlier.includes('pin 4') && earlier.includes('pin 5') && earlier.includes('5123'),
      'the earlier scans from the third, each with its officer and pin or No location', earlier);
    await until(() => p.$eval('[data-testid=crop-latest] img', (i) => i.complete && i.naturalWidth > 0), 'the latest crop');
    check((await p.$eval('[data-testid=crop-previous]', (e) => e.textContent)).includes('Last seen for segment') && !!(await p.$('[data-testid=crop-previous] [data-testid=crop-pending]')),
      'two crops; the one whose original is not uploaded is marked', 'pending');
    await p.screenshot({ path: join(shots, 'console-next-sighting-drawer.png') });

    await clickUntil(p, '[data-testid=crop-latest]', there('[data-testid=image-viewer]'));
    await until(() => p.$eval('[data-testid=image-original]', (i) => i.complete && i.naturalWidth === 48), 'the original');
    check((await p.$eval('[data-testid=image-viewer]', (e) => e.textContent)).includes('Shown as stored'), 'a crop opens the stored original, as stored', 'original');
    await p.screenshot({ path: join(shots, 'console-next-sighting-image.png') });
    await p.keyboard.press('Escape');
    await until(() => p.evaluate(gone('[data-testid=image-viewer]')), 'the viewer to close');
    check(await p.evaluate(shown(drawer)), 'Escape closes the viewer and leaves the drawer open', 'open');
    await clickUntil(p, '[data-testid=crop-previous]', shown('[data-testid=image-pending]'));
    check((await p.$eval('[data-testid=image-pending]', (e) => e.textContent)).includes('The handset still holds this image'), 'an original not yet uploaded: the viewer says the handset holds it', 'pending');
    await clickUntil(p, '[data-testid=image-close]', gone('[data-testid=image-viewer]'));

    // By keyboard, so the focus can be seen to come back to the control.
    await p.focus('[data-testid=map-enlarge]');
    await p.keyboard.press('Enter');
    await until(() => p.evaluate(there('[data-testid=map-big]')), 'the enlarged map');
    await until(() => p.$$eval('[data-testid=map-big-tile] [data-pin]', (x) => x.length === 4), 'the enlarged pins');
    const key = await p.$$eval('[data-testid=map-key] li', (x) => x.map((e) => e.textContent));
    const box = await p.$eval('[data-testid=map-big] [role=dialog]', (e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), w: Math.round(r.width) }; });
    check(key.length === 5 && key[2].includes('no location') && box.x === 720 && box.w < 1440, 'the map enlarges to the middle of the screen, with a key to its pins', { key, box });
    await p.screenshot({ path: join(shots, 'console-next-sighting-map.png') });
    await p.keyboard.press('Escape');
    await until(() => p.evaluate(gone('[data-testid=map-big]')), 'the map to return');
    check(await p.evaluate(shown(drawer)) && (await p.evaluate(() => document.activeElement?.dataset.testid)) === 'map-enlarge', 'Escape returns the map to the card; the drawer stays', 'restored');
    await clickUntil(p, '[data-testid=map-enlarge]', there('[data-testid=map-big]'));
    await clickUntil(p, '[data-testid=map-restore]', gone('[data-testid=map-big]'));
    check(true, 'its corner control returns it too', 'restored');

    await p.keyboard.press('Escape');
    await until(() => p.evaluate(gone(drawer)), 'the drawer to close');
    check((await p.evaluate(() => document.activeElement?.dataset.scanRow)) === 'smk-set-2', 'Escape closes the drawer and the focus returns to the row', 'row');

    // One scan: the second crop is "Not available", no time on segment and no earlier card; the backdrop closes it.
    // Rows and drawer both show the council's time (owner 21/12/2026), though this browser runs in UTC.
    const oneRow = await p.$eval('[data-scan-row="smk-one"] td', (e) => e.textContent.trim());
    await p.focus('[data-scan-row="smk-one"]');
    await p.keyboard.press('Enter');
    await until(() => p.evaluate(shown('[data-testid=crop-none]')), 'the one-scan drawer');
    const one = await drawerText();
    check(one.includes('Last seen for segment:Not available') && !one.includes('On segment') && !(await p.$('[data-testid=sighting-earlier]')) && !(await p.$('[data-testid=map-no-location]')),
      'with one scan: "Not available", no time on segment and no earlier scans (Enter opens a row)', one.slice(0, 120));
    const captured = await p.$eval('[data-testid=sighting-fields] dd', (e) => e.textContent);
    check(captured.slice(0, 5) === oneRow.slice(0, 5) && captured.slice(11, 16) === oneRow.slice(6, 11), 'the row shows the council\'s time, as the drawer does', { oneRow, captured });
    await p.screenshot({ path: join(shots, 'console-next-sighting-one.png') });
    await p.mouse.click(200, 450);
    await until(() => p.evaluate(gone(drawer)), 'the drawer to close');
    check((await p.evaluate(() => document.activeElement?.dataset.scanRow)) === 'smk-one', 'the shaded page closes the drawer; the focus returns to the row', 'row');

    // An infringement issued from the sighting: its only action opens the notice.
    await p.click('[data-scan-row="smoke-scan-SMK702"]');
    await until(() => p.evaluate(shown('[data-testid=open-infringement]')), 'Open infringement');
    check((await p.$eval(`${drawer} footer`, (e) => e.textContent)).includes(n1), 'an infringement issued from it: Open infringement, with its number', n1);
    await clickUntil(p, '[data-testid=drawer-close]', gone(drawer));
    check((await p.evaluate(() => document.activeElement?.dataset.scanRow)) === 'smoke-scan-SMK702', 'the close button closes it; the focus returns to the row', 'row');
    await clickUntil(p, '[data-scan-row="smoke-scan-SMK702"]', shown('[data-testid=open-infringement]'));
    await clickUntil(p, '[data-testid=open-infringement]', shown(`[data-testid=inf-detail-body][data-number="${n1}"]`));
    check((await path()) === `/console/infringements/${n1}`, 'Open infringement opens its page', await path());

    // Phone: the drawer fills the screen, and so does the enlarged map.
    await p.setViewport({ width: 390, height: 844 });
    await p.goto(`${ORIGIN}/console/sightings`);
    await until(() => p.evaluate(() => !!document.querySelector('[data-scan-row="smk-set-1"]')), 'the phone cards');
    await clickUntil(p, '[data-scan-row="smk-set-1"]', shown(drawer));
    await until(() => p.evaluate(shown('[data-testid=sighting-earlier]')), 'the phone drawer');
    const wide = await p.$eval(drawer, (e) => Math.round(e.getBoundingClientRect().width));
    check(wide === 390, 'on a phone the drawer fills the screen', wide);
    await p.screenshot({ path: join(shots, 'console-next-sighting-phone.png') });
    await clickUntil(p, '[data-testid=map-enlarge]', there('[data-testid=map-big]'));
    const full = await p.$eval('[data-testid=map-big] [role=dialog]', (e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.width)}×${Math.round(r.height)}`; });
    check(full === '390×844', 'on a phone the enlarged map fills the screen', full);
    await p.screenshot({ path: join(shots, 'console-next-sighting-phone-map.png') });
    await p.keyboard.press('Escape');
    await p.keyboard.press('Escape');
    await until(() => p.evaluate(gone(drawer)), 'the phone drawer to close');
    await p.setViewport({ width: 1440, height: 900 });

    // Review requests: a customer's request is open; a supervisor closes it with an outcome.
    await p.goto(`${ORIGIN}/console/reviews`);
    await until(() => p.evaluate(shown('[data-testid=review-card]')), 'the review request');
    const card = await p.$eval('[data-testid=review-card]', (c) => c.textContent);
    check(card.includes(rr.reference) && card.includes('Open') && card.includes('Test Customer') && (await p.$eval('[data-testid=page-reviews] h2', (h) => h.textContent)).includes('1 open'), 'a customer review request is listed as open with the customer and reference', rr.reference);
    await p.type('[data-testid=review-card] textarea', 'Upheld: notice stands (smoke test)');
    await clickUntil(p, '[data-testid=close-review]', () => !document.querySelector('[data-testid=close-review]'));
    await until(() => p.$eval('[data-testid=review-card]', (c) => c.textContent.includes('Upheld: notice stands')), 'the closed request');
    check((await p.$eval('[data-testid=review-card]', (c) => c.textContent)).includes('Closed'), 'Close request records the outcome and closes it', 'closed');
    await p.screenshot({ path: join(shots, 'console-next-reviews.png') });

    // Online payments: refunds needed first, linked to the notice.
    await p.goto(`${ORIGIN}/console/online`);
    await until(() => p.evaluate(() => !!document.querySelector('[data-online-row=cs_test_smoke]')), 'the online payment');
    const pay = await p.$eval('[data-online-row=cs_test_smoke]', (r) => r.textContent);
    check(pay.includes('$99.00') && /refund required \(test\)/i.test(pay) && pay.includes('Notice already paid'), 'an online payment shows its amount, Refund required (test) and the note', pay);
    await clickUntil(p, '[data-online-row=cs_test_smoke] a', () => location.pathname.includes('/infringements/'));
    check((await path()) === `/console/infringements/${n2}`, 'its notice opens from the row', await path());
    await p.goto(`${ORIGIN}/console/online`);
    await until(() => p.evaluate(() => !!document.querySelector('[data-online-row=cs_test_smoke]')), 'the online payment');
    await p.screenshot({ path: join(shots, 'console-next-online.png') });

    // Pay portal: the branch's link and routes; a supervisor confirms a PayID payment from the bank statement.
    await p.goto(`${ORIGIN}/console/pay`);
    await until(() => p.evaluate(() => !!document.querySelector('[data-pay-row=PWSMOKE1]')), 'the PayID payment');
    check((await p.$eval('[data-testid=portal-link]', (a) => a.textContent)).startsWith(ORIGIN) && !!(await p.$('[data-route=payid]')) && !(await p.$('[data-testid=route-switch]')),
      'the pay portal shows the branch link and its routes; only the compliance lead may switch them', await p.$eval('[data-testid=portal-link]', (a) => a.textContent));
    answer = 'BANK-SMOKE-1';
    await clickUntil(p, '[data-pay-row=PWSMOKE1] [data-testid=confirm-pay]', () => !document.querySelector('[data-pay-row=PWSMOKE1]'));
    await clickUntil(p, '[data-testid=pay-filter]', () => !!document.querySelector('[data-pay-row=PWSMOKE1]'));
    const conf = await p.$eval('[data-pay-row=PWSMOKE1]', (r) => r.textContent);
    check(conf.includes('Confirmed') && conf.includes('BANK-SMOKE-1'), 'Confirm received with the bank reference confirms it (shown under Show all)', conf);
    await p.screenshot({ path: join(shots, 'console-next-pay.png') });

    // Paid sessions (test provider): a supervisor creates one and it is listed.
    await p.goto(`${ORIGIN}/console/payments`);
    await until(() => p.evaluate(shown('[data-testid=paid-form] input[name=plate]')), 'the paid session form');
    await p.type('[data-testid=paid-form] input[name=plate]', 'smk123');
    await p.type('[data-testid=paid-form] input[name=sourceRef]', '7514');
    await p.select('[data-testid=paid-form] select[name=side]', 'south');
    await p.click('[data-testid=paid-form] button[type=submit]');
    await until(() => p.evaluate(() => [...document.querySelectorAll('[data-testid=page-payments] table.data tbody tr')].some((r) => r.textContent.includes('SMK123'))), 'the paid session');
    const paidRow = await p.evaluate(() => [...document.querySelectorAll('[data-testid=page-payments] table.data tbody tr')].find((r) => r.textContent.includes('SMK123')).textContent);
    check(paidRow.includes('easypark') && paidRow.includes('7514') && paidRow.includes('south') && paidRow.includes('Demo Supervisor A'), 'a paid session (test provider) is created and listed with its source, side and author', paidRow);
    await p.screenshot({ path: join(shots, 'console-next-paid-sessions.png') });

    // Tagged vehicles: active tags with where they apply; a supervisor removes one with a reason (Other needs a note).
    await p.goto(`${ORIGIN}/console/tags`);
    const tagRows = () => p.$$eval('[data-testid=tags-table] tbody tr', (rs) => rs.map((r) => r.querySelector('[data-testid=tag-plate]')?.textContent));
    await until(async () => (await tagRows()).length === 2, 'the two active tags');
    const showText = await p.$eval('[data-testid=tags-show]', (s) => [...s.options].map((o) => o.textContent).join('|'));
    const tag1 = await p.evaluate(() => [...document.querySelectorAll('[data-testid=tags-table] tbody tr')].find((r) => r.textContent.includes('SMKTAG1'))?.querySelector('[data-testid=tag-line]')?.textContent);
    check(showText === 'Active (2)|Removed (1)|All (3)' && tag1 === 'Resident permit · Smoke Council RPA 9 · VIC · RP77 · exp 2027-06-30 · added at the vehicle',
      'Tagged vehicles shows active tags with where a permit applies, and counts removed ones', `${showText} / ${tag1}`);
    await p.type('[data-testid=tags-search]', 'smk tag 2');
    await until(async () => (await tagRows()).join() === 'SMKTAG2', 'the plate search');
    await p.$eval('[data-testid=tags-search]', (e) => { e.focus(); e.select(); });
    await p.keyboard.press('Backspace');
    await until(async () => (await tagRows()).length === 2, 'the search cleared');
    // A plate opens the sighting its tag came from; with none, the tag and the plate's other sightings.
    const focused = () => p.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    await p.focus('[data-testid=tag-plate][aria-label="Open SMKTAG2"]');
    await p.keyboard.press('Enter');
    await until(() => p.evaluate(shown('[data-testid=sighting-fields]')), 'the sighting behind the tag');
    check((await p.$eval('[data-testid=sighting-drawer]', (e) => e.textContent)).includes('SMKTAG2'), 'a tagged plate opens the sighting its tag came from');
    await p.keyboard.press('Escape');
    await until(async () => (await focused()) === 'Open SMKTAG2', 'the focus back on the plate');
    await p.click('[data-testid=tag-plate][aria-label="Open SMKTAG1"]');
    await until(() => p.evaluate(shown('[data-tag-sighting=smk-tag1]')), 'the other sighting of the plate');
    const byHand = await p.$eval('[data-testid=tag-drawer]', (e) => e.textContent);
    check(byHand.includes('Added by hand at the vehicle') && byHand.includes('RP77') && byHand.includes('4471') && byHand.split('at the vehicle').length === 2, 'a tag with no sighting says how it was added, with its permit and officer', byHand);
    await p.screenshot({ path: join(shots, 'console-next-tag-no-sighting.png') });
    await p.click('[data-tag-sighting=smk-tag1]');
    await until(() => p.evaluate(shown('[data-testid=sighting-fields]')), 'the other sighting opened');
    await p.keyboard.press('Escape');
    await until(() => p.evaluate(shown('[data-testid=tag-drawer]')), 'the tag again');
    await p.keyboard.press('Escape');
    await until(async () => (await focused()) === 'Open SMKTAG1', 'the focus back on the first plate');
    // A tag type lists only that type; its date opens that council day, and Back keeps the list as it was.
    await p.evaluate(() => [...document.querySelectorAll('[data-testid=tag-kind]')].find((b) => b.textContent === 'Emergency services').click());
    await until(async () => (await tagRows()).join() === 'SMKTAG2', 'one tag type');
    check(await p.$eval('[data-testid=tags-kind]', (e) => e.textContent) === 'Emergency services', 'a tag type lists only that type, with a chip to clear it');
    await p.screenshot({ path: join(shots, 'console-next-tags-kind.png') });
    const tagDay = await p.$eval('[data-testid=tag-day]', (e) => e.textContent.slice(0, 10).split('/').reverse().join('-'));
    await p.click('[data-testid=tag-day]');
    await until(() => p.evaluate(shown('[data-testid=page-sightings]')), 'Sightings');
    check(await p.evaluate(() => location.search) === `?from=${tagDay}&to=${tagDay}`, 'a tag date opens every sighting of that council day', await p.evaluate(() => location.search));
    await p.goBack();
    await until(async () => (await tagRows()).join() === 'SMKTAG2', 'Back to the one type');
    await p.click('[data-testid=tags-kind]');
    await until(async () => (await tagRows()).length === 2, 'every type again');
    const rowOf = (plate) => p.evaluateHandle((pl) => [...document.querySelectorAll('[data-testid=tags-table] tbody tr')].find((r) => r.textContent.includes(pl)), plate);
    await (await (await rowOf('SMKTAG2')).asElement().$('[data-testid=tag-remove]')).click();
    await until(() => p.evaluate(shown('[data-testid=tag-remove-form]')), 'the removal form');
    await p.select('[data-testid=tag-reason]', 'other');
    await p.click('[data-testid=tag-remove-confirm]');
    await until(() => p.$eval('[data-testid=toast]', (t) => t.textContent === 'A note is required for Other.').catch(() => false), 'the note required');
    await p.type('[data-testid=tag-note]', 'smoke removal');
    await p.click('[data-testid=tag-remove-confirm]');
    await until(async () => (await tagRows()).join() === 'SMKTAG1', 'the removed tag gone from Active');
    await p.select('[data-testid=tags-show]', 'removed');
    await until(async () => (await tagRows()).length === 2, 'the removed tags');
    const removals = await p.$$eval('[data-testid=tag-removal]', (e) => e.map((x) => x.textContent).join(' | '));
    check(removals.includes('Other — smoke removal · Demo Supervisor A (S1)') && removals.includes('Not confirmed at a vehicle check · officer'),
      'a supervisor removes a tag with a reason and note (Other needs one); handset removals read as such', removals);
    await p.screenshot({ path: join(shots, 'console-next-tags.png') });
    await p.select('[data-testid=tags-show]', 'active');
    // The scan's plate is corrected after the list was loaded: its record is another vehicle's, never shown as this one's (review on #207).
    {
      const db = new pg.Client({ connectionString: DB }); await db.connect();
      const { table_schema: schema } = (await db.query("select table_schema from information_schema.tables where table_name = 'scans' and table_schema like 'platewatch\\_%'")).rows[0];
      const scans = `"${schema}".scans`;
      await db.query(`insert into ${scans} (id, plate, plate_key, outcome, captured_at, sha256, data, officer_number) values ('smk-tag5', 'SMKTAG5', 'SMKTAG5', 'reviewed', now() - interval '80 minutes', 'x', '{}', '9012')`);
      await tagUp('SMKTAG5', { kind: 'emergency', sourceScanId: 'smk-tag5' });
      await until(async () => (await tagRows()).includes('SMKTAG5'), 'the new tag');
      await db.query(`update ${scans} set plate = 'SMKTAG6', plate_key = 'SMKTAG6' where id = 'smk-tag5'`);
      await p.click('[data-testid=tag-plate][aria-label="Open SMKTAG5"]');
      await until(() => p.evaluate(shown('[data-testid=tag-no-sighting]')), 'the tag without the corrected scan');
      const text = await p.evaluate(() => [...document.querySelectorAll('[role=dialog]')].map((e) => e.textContent).join(' '));
      check(text.includes('SMKTAG5') && text.includes('no longer held under this plate') && !(await p.$('[data-testid=sighting-fields]')), 'a tag whose scan was corrected since shows the tag, never the other vehicle', text);
      await p.keyboard.press('Escape');
      await db.query(`delete from ${scans} where id = 'smk-tag5'`);
      await db.query(`delete from "${schema}".plate_tags where key = 'SMKTAG5'`);
      await db.end();
    }

    // A sign drawn here, not a photo of a real one: white panels on a grey street, lettering, and an arrow.
    const drawSign = async (panels, blur = 0) => Buffer.from(await p.evaluate((ps, b) => {
      const c = document.createElement('canvas'); c.width = 1000; c.height = 300 + ps.length * 560;
      const g = c.getContext('2d');
      g.fillStyle = '#5a605c'; g.fillRect(0, 0, c.width, c.height);
      g.textAlign = 'center'; g.textBaseline = 'middle';
      ps.forEach(({ lines, arrow, colour }, i) => {
        const y = 150 + i * 560;
        g.fillStyle = '#fff'; g.fillRect(260, y, 480, 530);
        g.fillStyle = colour;
        lines.forEach(([text, size], n) => { g.font = `bold ${size}px "Liberation Sans", Arial, sans-serif`; g.fillText(text, 500, y + 75 + n * 95); });
        const left = arrow === 'left'; const tip = left ? 380 : 620; const d = left ? 1 : -1;
        g.beginPath(); g.moveTo(tip, y + 470); g.lineTo(tip + d * 50, y + 438); g.lineTo(tip + d * 50, y + 502); g.fill();
        g.fillRect(left ? tip + 50 : tip - 240, y + 461, 190, 18);
      });
      if (b) { const o = document.createElement('canvas'); o.width = c.width; o.height = c.height; const q = o.getContext('2d'); q.filter = `blur(${b}px)`; q.drawImage(c, 0, 0); return o.toDataURL('image/jpeg', 0.9).split(',')[1]; }
      return c.toDataURL('image/jpeg', 0.92).split(',')[1];
    }, panels, blur), 'base64');
    const LOADING = { colour: '#c42026', arrow: 'left', lines: [['LOADING ZONE', 58], ['15 MINUTE', 62], ['8AM - 6PM', 62], ['MON - SAT', 62]] };
    const LIMIT = (code) => ({ colour: '#00784a', arrow: 'right', lines: [[code, 130], ['', 10], ['8AM - 6PM', 62], ['MON - FRI', 62]] });
    const text = (sel) => p.$eval(sel, (e) => e.textContent);
    await reportUp('smk-wrong', { listId: 'kerb-a', listedSide: 'north', street: 'Other Street', fromStreet: 'Low Road', toStreet: 'High Road', suburb: 'Testville' }, await drawSign([LOADING]));

    // Reports (Lists › Reports, decision 3c/3d): open reports from handsets; a manager links one to its
    // published list and closes another with a reason (Other needs a note). Each report keeps its own trail.
    await p.goto(`${ORIGIN}/console/reports`);
    const reportRows = () => p.$$eval('[data-testid=reports-table] table tbody tr', (rs) => rs.map((r) => r.querySelector('[data-testid=report-open]')?.textContent).filter(Boolean));
    await until(async () => (await reportRows()).length === 2, 'the two open reports');
    const openReport = async (street) => {
      await p.evaluate((st) => [...document.querySelectorAll('[data-testid=reports-table] table [data-testid=report-open]')].find((b) => b.textContent === st).click(), street);
      await until(() => p.evaluate(shown('[data-testid=report-drawer]')), `the ${street} report`);
    };
    await openReport('Smoke Street');
    await clickUntil(p, '[data-testid=report-close]', shown('[data-testid=report-close-form]'));
    await p.select('[data-testid=report-reason]', 'other');
    await p.click('[data-testid=report-close-confirm]');
    await until(() => p.$eval('[data-testid=toast]', (t) => t.textContent === 'A note is required for "Other".').catch(() => false), 'the report note required');
    await p.type('[data-testid=report-close-note]', 'smoke close');
    await p.click('[data-testid=report-close-confirm]');
    await until(() => p.evaluate(() => document.querySelector('[data-testid=report-outcome]')?.textContent === 'Closed · Other · smoke close'), 'the report closed');
    await p.keyboard.press('Escape');
    await until(async () => (await reportRows()).join() === 'Other Street', 'the closed report gone from Open');
    await openReport('Other Street');
    await clickUntil(p, '[data-testid=report-link]', shown('[data-testid=report-link-form]'));
    await until(() => p.evaluate(() => [...document.querySelectorAll('[data-testid=report-link-list] option')].some((o) => o.value === 'kerb-a')), 'the published lists');
    const linkable = await p.$$eval('[data-testid=report-link-list] option', (os) => os.map((o) => o.value));
    check(!linkable.includes('rpa-9') && !linkable.includes('repeat-smoke'), 'only kerb lists can answer a report, not lists of vehicles', `${linkable.length} lists`);
    // The sign in the photo is compared with the list first.
    const linkKerbA = async () => {
      await p.select('[data-testid=report-link-list]', 'kerb-a');
      await until(() => p.evaluate(shown('[data-testid=report-link-warning]')), 'the warning that the list lacks the sign', 60_000);
    };
    await linkKerbA();
    const warned = await text('[data-testid=report-link-warning]');
    check(/does not have: LOADING ZONE/i.test(warned) && (await text('[data-testid=report-link-confirm]')) === 'Link anyway', 'linking a list without the sign in the photo warns first', warned);
    await p.screenshot({ path: join(shots, 'console-next-report-link-warning.png') });
    const linked = () => until(() => p.evaluate(() => document.querySelector('[data-testid=report-outcome]')?.textContent === 'Published · Smoke St A'), 'the report linked');
    await p.click('[data-testid=report-link-confirm]');
    await linked();
    // A settled report shows what the list holds, opens it, and can be opened again.
    const held = await text('[data-testid=report-signs]');
    check(/2P/.test(held) && !!(await p.$('[data-testid=report-open-list]')), 'a published report shows the restrictions on its list, with a button to open it', held);
    await p.screenshot({ path: join(shots, 'console-next-report-settled.png') });
    await clickUntil(p, '[data-testid=report-reopen]', shown('[data-testid=report-link]'));
    check(true, 'a manager reopens a settled report', 'Other Street');
    await clickUntil(p, '[data-testid=report-link]', shown('[data-testid=report-link-form]'));
    await until(() => p.evaluate(() => [...document.querySelectorAll('[data-testid=report-link-list] option')].some((o) => o.value === 'kerb-a')), 'the published lists again');
    await linkKerbA();
    await p.click('[data-testid=report-link-confirm]');
    await linked();
    await p.screenshot({ path: join(shots, 'console-next-reports.png') });
    await p.keyboard.press('Escape');
    await p.click('[data-testid=reports-show-all]');
    await until(async () => (await reportRows()).length === 2, 'all reports');
    const statuses = await p.$$eval('[data-testid=reports-table] table tbody tr', (rs) => rs.map((r) => r.lastElementChild?.textContent).sort().join());
    check(statuses === 'closed,published', 'a manager closes a report with a reason (Other needs a note) and links another to its published list; each shows under All', statuses);

    // Publish list… (decisions 3e/3f, design kerb-form-publish): the kerb form prefilled from a report
    // (gold outline), the report beside it; publishing marks the report published and the list
    // starts at the report's location. The published list then opens in the same form to edit.
    await reportUp('smk-new', { kind: 'missing_list', street: 'Trial Street', fromStreet: 'Demo Road', toStreet: 'Example Parade', suburb: 'Testville', note: '2P 8am-6pm Mon-Sat (smoke)', location: { lat: -37.835, lng: 144.955, accuracyM: 6 } }, await drawSign([LOADING, LIMIT('2P')]));
    await p.click('[data-testid=reports-show-open]');
    await until(async () => (await reportRows()).join() === 'Trial Street', 'the new open report');
    await openReport('Trial Street');
    await clickUntil(p, '[data-testid=report-publish]', shown('[data-testid=kerb-form][data-mode=publish]'));
    const pre = await p.$$eval('[data-prefilled=true]', (e) => e.map((x) => x.dataset.testid).sort().join());
    check(pre === 'kerb-fromStreet,kerb-side-select,kerb-street,kerb-suburb,kerb-toStreet', 'Publish list… opens the kerb form prefilled from the report, outlined in gold', pre);
    check((await p.$eval('[data-testid=kerb-report-note]', (e) => e.textContent)) === '2P 8am-6pm Mon-Sat (smoke)', 'the report\'s note and photo sit beside the form', 'note');
    // Brief C: both panels are read in this browser and fill the form in, marked, for the manager to check.
    const signRead = () => until(() => p.evaluate(() => document.querySelector('[data-testid=kerb-sign-status]')?.dataset.state === 'read'), 'the sign read from the photo', 60_000);
    await signRead();
    const field = (id) => p.$$eval(`[data-testid=${id}]`, (es) => es.map((e) => `${e.value}${e.dataset.read ? '*' : ''}`).join());
    const daysOn = (k) => p.$$eval(`[data-testid^=kerb-${k}-day-][aria-pressed=true]`, (es) => es.map((e) => e.dataset.testid.split('-').pop()).join(''));
    const filled = [];
    for (const id of ['kerb-r-code', 'kerb-r-limit', 'kerb-r-start', 'kerb-r-end', 'kerb-s-control', 'kerb-s-minutes', 'kerb-s-start', 'kerb-s-end']) filled.push(await field(id));
    filled.push(await daysOn('r'), await daysOn('s'));
    check(filled.join(' ') === '2P*  08:00* 18:00* loading_zone* 15* 08:00* 18:00* 12345 123456', 'the sign\'s two panels fill the form in, each field marked as read from the photo', filled.join(' '));
    check(!(await p.evaluate(async (t) => (await (await fetch('/api/console/lists', { headers: { Authorization: `Bearer ${t}`, 'X-Staff-Id': 'S1' } })).json()).lists.some((l) => /TRIAL/.test(l.name)), TOKEN)), 'nothing is published until the manager presses Publish', 'no list');
    await p.$eval('[data-testid=kerb-sign-status]', (e) => e.scrollIntoView());
    await p.screenshot({ path: join(shots, 'console-next-kerb-read.png') });
    await p.$eval('[data-testid=kerb-r-code]', (e) => e.select());
    await p.keyboard.press('Backspace');
    await p.$eval('[data-testid=kerb-r-limit]', (e) => e.select());
    await p.keyboard.press('Backspace');
    await p.click('[data-testid=kerb-submit]');
    await until(() => p.evaluate(shown('[data-testid=kerb-r-error]')), 'the sign code required');
    await p.type('[data-testid=kerb-r-code]', '2p');
    await p.type('[data-testid=kerb-patrolZone]', '12');
    const kerbName = await p.$eval('[data-testid=kerb-name]', (e) => e.textContent);
    check(kerbName === 'N TRIAL ST, demo rd & example pde', 'the list is named from the segment', kerbName);
    check(await p.$eval('[data-testid=kerb-startAtReport]', (e) => e.checked), 'the list starts at the report\'s location', 'checked');
    await p.screenshot({ path: join(shots, 'console-next-kerb-publish.png') });
    // On a phone the report sits above the form (design kerb-form-publish-phone), with no sideways scroll.
    await p.setViewport({ width: 412, height: 860 });
    const phone = await p.evaluate(() => ({
      reportFirst: document.querySelector('[data-testid=kerb-report]').getBoundingClientRect().top < document.querySelector('[data-testid=kerb-segment]').getBoundingClientRect().top,
      scroll: document.documentElement.scrollWidth,
    }));
    check(phone.reportFirst && phone.scroll <= 412, 'on a phone the report is above the form, with no sideways scroll', JSON.stringify(phone));
    await p.screenshot({ path: join(shots, 'console-next-kerb-publish-phone.png'), fullPage: true });
    await p.setViewport({ width: 1440, height: 900 });
    await clickUntil(p, '[data-testid=kerb-submit]', shown('[data-testid=kerb-form][data-mode=edit]'));
    check((await p.$eval('[data-testid=list-map-position]', (e) => e.textContent)) === 'Set (one end)', 'Publish list publishes it and opens it in the form: placed at the report', 'Set (one end)');
    await until(() => p.evaluate(() => [...document.querySelectorAll('[data-testid=kerb-facts] [data-trail-action]')].some((r) => r.dataset.trailAction === 'list_published')
      || !!document.querySelector('[data-testid=kerb-facts] [data-testid=person-trail-toggle]')), 'the list\'s trail');
    check((await p.$eval('[data-testid=kerb-facts-reports]', (e) => e.textContent)) === '1 linked', 'the list\'s facts show its report', '1 linked');
    // Edit: the allowance typed, saved and published.
    await p.$eval('[data-testid=kerb-r-limit]', (e) => e.select());
    await p.type('[data-testid=kerb-r-limit]', '90');
    // The "Published" message is still showing: it must not cover the save bar, so a real click at the button works.
    const covered = await p.evaluate(() => {
      const t = document.querySelector('[data-testid=toast]')?.getBoundingClientRect();
      const b = document.querySelector('[data-testid=kerb-bar]').getBoundingClientRect();
      return !!t && t.bottom > b.top && t.top < b.bottom && t.right > b.left && t.left < b.right;
    });
    check(!covered, 'the message after publishing does not cover the save bar', String(covered));
    await p.click('[data-testid=kerb-submit]');
    await until(() => p.evaluate(() => !!document.querySelector('[data-testid=toast]')?.textContent.startsWith('Saved N TRIAL ST')), 'the Saved message');
    const read = (path) => fetch(ORIGIN + path, { headers: { Authorization: `Bearer ${TOKEN}`, 'X-Staff-Id': 'S1' } }).then((r) => r.json());
    const kerbList = (await read('/api/console/lists')).lists.find((l) => l.name === kerbName);
    const kerbSaved = await read(`/api/console/lists/${kerbList.id}`);
    kerbListId = kerbList.id;
    check(kerbSaved.list.restrictions[0].limitMinutes === 90 && kerbSaved.list.restrictions[0].code === '2P' && kerbSaved.list.patrolZone === '12',
      'Save and publish stores the edit', JSON.stringify(kerbSaved.list.restrictions[0]));
    await p.screenshot({ path: join(shots, 'console-next-kerb-edit.png') });
    await p.goto(`${ORIGIN}/console/reports`);
    await p.click('[data-testid=reports-show-all]');
    await openReport('Trial Street');
    await until(() => p.evaluate((n) => document.querySelector('[data-testid=report-outcome]')?.textContent === `Published · ${n}`, kerbName), 'the report marked published');
    check(true, 'the report is marked published with its new list', kerbName);
    await p.keyboard.press('Escape');

    // A second sign for that kerb goes on its list, never on a second one; a blurred photo fills nothing in.
    await reportUp('smk-add', { kind: 'missing_list', street: 'Trial St', fromStreet: 'Example Parade', toStreet: 'Demo Road', suburb: 'Testville' }, await drawSign([LOADING, LIMIT('1P')]));
    await p.goto(`${ORIGIN}/console/reports/smk-add/publish`);
    await until(() => p.evaluate(shown('[data-testid=kerb-existing]')), 'the kerb\'s own list');
    await signRead();
    const codes = await field('kerb-r-code');
    const already = await text('[data-testid=kerb-sign-status]');
    check(codes === '2P,1P*' && /Already on this list: LOADING ZONE/i.test(already), 'a kerb with a list gets only the signs it does not have, on that list', `${codes} · ${already}`);
    await p.$eval('[data-testid=kerb-sign-status]', (e) => e.scrollIntoView());
    await p.screenshot({ path: join(shots, 'console-next-kerb-add.png') });
    await p.click('[data-testid=kerb-submit]');
    await until(() => p.evaluate((id) => location.pathname === `/console/lists/${id}`, kerbListId), 'the list after adding');
    const added = await read(`/api/console/lists/${kerbListId}`);
    const settled = (await read('/api/console/restriction-reports')).reports.find((x) => x.id === 'smk-add');
    check(added.list.restrictions.map((x) => x.code).join() === '2P,1P' && added.list.untimedControls.length === 1 && settled.status === 'published' && settled.publishedListId === kerbListId,
      'the sign is added to the kerb\'s list and the report marked published', `${settled.status} · ${settled.publishedSigns.length} restrictions`);
    // The same street names in another suburb are another kerb: its sign is never added to this list.
    await reportUp('smk-away', { kind: 'missing_list', street: 'Trial Street', fromStreet: 'Demo Road', toStreet: 'Example Parade', suburb: 'Farville' }, await drawSign([LIMIT('1P')]));
    await p.goto(`${ORIGIN}/console/reports/smk-away/publish`);
    await until(() => p.evaluate(shown('[data-testid=kerb-form][data-mode=publish]')), 'a new list for the other suburb');
    check(!(await p.$('[data-testid=kerb-existing]')), 'a kerb of the same name in another suburb gets its own list', 'new list');
    await api('/api/console/restriction-reports/smk-away/close', 'S1', { reason: 'duplicate' });
    // A list whose No Parking row has no time is for 2 minutes: a 10 minute sign is not "already there".
    const np = { kind: 'missing_list', street: 'Parking Street', fromStreet: 'Demo Road', toStreet: 'Example Parade', suburb: 'Testville' };
    await api('/api/console/lists/publish', 'S1', { lists: [{ id: 'smk-np', type: 'timed', name: 'Parking St', notes: '', createdAt: Date.now() - 1000, updatedAt: Date.now(), source: { origin: 'system', importedFrom: 'smoke.json', importedAt: Date.now() }, allowListIds: [], restrictions: [],
      untimedControls: [{ control: 'no_parking', label: 'No parking', days: [1, 2, 3, 4, 5, 6], allDay: false, startTime: '08:00', endTime: '18:00', description: '', extent: 'whole' }],
      segment: { street: np.street, fromStreet: np.fromStreet, toStreet: np.toStreet, side: 'north', suburb: np.suburb, points: [{ lat: -37.835, lng: 144.957 }, { lat: -37.835, lng: 144.955 }] } }] });
    await reportUp('smk-np', np, await drawSign([{ colour: '#c42026', arrow: 'left', lines: [['NO PARKING', 66], ['10 MINUTE', 62], ['8AM - 6PM', 62], ['MON - SAT', 62]] }]));
    await p.goto(`${ORIGIN}/console/reports/smk-np/publish`);
    await until(() => p.evaluate(shown('[data-testid=kerb-sign-differs]')), 'the list and the sign differing', 60_000);
    const differs = await text('[data-testid=kerb-sign-differs]');
    await p.click('[data-testid=kerb-submit]');
    await until(() => p.evaluate(shown('[data-testid=kerb-differs-first]')), 'publishing held until the difference is decided');
    await p.$eval('[data-testid=kerb-sign-differs]', (e) => e.scrollIntoView({ block: 'center' }));
    await p.screenshot({ path: join(shots, 'console-next-kerb-differs.png') });
    await p.click('[data-testid=kerb-differs-fix]');
    check(/NO PARKING 2 MIN/.test(differs) && /NO PARKING 10 MIN/.test(differs) && (await field('kerb-s-minutes')) === '10*', 'a list with another time than the sign is corrected before publishing, in its own row', differs);
    await p.click('[data-testid=kerb-submit]');
    await until(() => p.evaluate(() => location.pathname === '/console/lists/smk-np'), 'the corrected list');
    const npList = await read('/api/console/lists/smk-np');
    check(npList.list.untimedControls.length === 1 && npList.list.untimedControls[0].signMinutes === 10, 'the corrected time is published, with no second row', JSON.stringify(npList.list.untimedControls.map((c) => c.signMinutes)));
    await reportUp('smk-blur', { kind: 'missing_list', street: 'Blur Street', fromStreet: 'Demo Road', toStreet: 'Example Parade', suburb: 'Testville' }, await drawSign([LOADING], 24));
    await p.goto(`${ORIGIN}/console/reports/smk-blur/publish`);
    await until(() => p.evaluate(shown('[data-testid=kerb-form]')), 'the form for the blurred sign');
    await signRead();
    const none = await text('[data-testid=kerb-sign-status]');
    check(/could not be read|Nothing could be read/.test(none) && !(await p.$('[data-read=true]')) && (await field('kerb-r-code')) === '', 'a blurred photo fills nothing in and says so', none);
    await p.$eval('[data-testid=kerb-sign-status]', (e) => e.scrollIntoView());
    await p.screenshot({ path: join(shots, 'console-next-kerb-blur.png') });
    await api('/api/console/restriction-reports/smk-blur/close', 'S1', { reason: 'duplicate' });

    // Roster: add an officer (an officer number is required), set a patrol area, and update a record. No shift tick (D52).
    await p.goto(`${ORIGIN}/console/roster`);
    await until(() => p.evaluate(() => !!document.querySelector('[data-staff-row="O1"]')), 'the roster');
    const toastIs = (text) => until(() => p.$eval('[data-testid=toast]', (t, x) => t.textContent === x, text).catch(() => false), `the toast "${text}"`);
    await p.type('[data-testid=staff-form] input[name=id]', 'O2');
    await p.type('[data-testid=staff-form] input[name=name]', 'Demo Officer Two');
    await p.click('[data-testid=staff-save]');
    await toastIs('An officer needs an officer number.');
    await p.type('[data-testid=staff-form] input[name=officerNumber]', '4472');
    await p.type('[data-testid=staff-form] input[name=team]', 'A');
    await p.click('[data-testid=staff-save]');
    await until(() => p.evaluate(() => !!document.querySelector('[data-staff-row="O2"]')), 'the new officer');
    await toastIs('Demo Officer Two added.');
    const rowText = (id) => p.evaluate((x) => document.querySelector(`[data-staff-row="${x}"]`)?.closest('tr')?.textContent ?? '', id);
    check((await rowText('O2')).includes('4472') && (await p.$eval('[data-testid=staff-form] input[name=id]', (e) => e.value)) === '',
      'a supervisor adds an officer (an officer number is required) and the form clears', await rowText('O2'));
    // D52 (owner 19/12/2026): no shift tick for anyone; Now shows each person's live duty, read-only.
    await until(() => p.evaluate(() => !!document.querySelector('[data-roster-now="O1"]') && !!document.querySelector('[data-roster-now="O2"]')), `the duty of O1 and O2: ${await rowText('O1')}`);
    check(!(await p.$('[data-shift]')) && (await p.$eval('[data-roster-now="O1"]', (e) => e.textContent)) === 'OFF' && (await p.$eval('[data-roster-now="O2"]', (e) => e.textContent)) === 'OFF',
      'no shift tick: Now shows live duty for staff with and without an account', `${await rowText('O1')} / ${await rowText('O2')}`);
    await p.select('[data-patrol-area="O1"] select', 'rpa');
    await p.type('[data-patrol-area="O1"] input', '123');
    await p.click('[data-patrol-area="O1"] button[type=submit]');
    await toastIs('Enter a patrol zone or residential parking area.');
    await p.$eval('[data-patrol-area="O1"] input', (e) => { e.focus(); e.select(); });
    await p.type('[data-patrol-area="O1"] input', '9');
    await p.click('[data-patrol-area="O1"] button[type=submit]');
    await toastIs('Patrol area saved.');
    await until(() => p.evaluate(() => !document.querySelector('[data-patrol-area="O1"] button')), 'the saved patrol area');
    const area = await p.$eval('[data-patrol-area="O1"]', (f) => `${f.querySelector('select').value} ${f.querySelector('input').value}`);
    check(area === 'rpa 9', 'a patrol area is checked as the server does, then saved', area);
    await p.evaluate(() => document.querySelector('[data-staff-row="O2"]').closest('tr').querySelector('[data-testid=staff-edit]').click());
    await until(() => p.$eval('[data-testid=staff-form] input[name=name]', (e) => e.value === 'Demo Officer Two'), 'the form filled');
    await p.$eval('[data-testid=staff-form] input[name=team]', (e) => { e.focus(); e.select(); });
    await p.type('[data-testid=staff-form] input[name=team]', 'B');
    const button = await p.$eval('[data-testid=staff-save]', (b) => b.textContent);
    await p.click('[data-testid=staff-save]');
    await toastIs('Demo Officer Two updated.');
    await until(async () => (await rowText('O2')).includes('B'), 'the updated team');
    check(button === 'Update' && (await rowText('O2')).includes('OFF'), 'Edit fills the form; Update changes the record', await rowText('O2'));
    await p.screenshot({ path: join(shots, 'console-next-roster.png') });

    // Duty (D52): a supervisor logs radio calls with a note, for staff with an account and roster-only staff alike.
    await p.goto(`${ORIGIN}/console/duty`);
    await until(() => p.evaluate(() => !!document.querySelector('[data-duty-row="O1"]')), 'the duty list');
    const dutyRow = (id) => p.evaluate((x) => document.querySelector(`[data-duty-row="${x}"]`)?.closest('tr')?.textContent ?? '', id);
    const title = () => p.$eval('[data-testid=page-duty] h2', (h) => h.textContent);
    const radio = async (action, note, who = 'O1') => {
      await p.evaluate((a, w) => document.querySelector(`[data-duty-row="${w}"]`).closest('tr').querySelector(`[data-testid=duty-${a}]`).click(), action, who);
      await until(() => p.evaluate(() => !!document.querySelector('[data-testid=duty-confirm]')), 'the radio confirm');
      const asked = await p.$eval('[data-testid=duty-confirm]', (e) => e.querySelector('span').textContent);
      if (note) await p.type('[data-testid=duty-note]', note);
      await p.click('[data-testid=duty-log]');
      await until(() => p.evaluate(() => !document.querySelector('[data-testid=duty-confirm]')), 'the radio call logged');
      return asked;
    };
    check(!(await dutyRow('O2')).includes('Roster only') && (await p.evaluate(() => !!document.querySelector('[data-duty-row="O2"]').closest('tr').querySelector('[data-testid=duty-code2]'))) && (await dutyRow('O1')).includes('OFF'),
      'Duty offers Code 2 by radio for roster-only staff too, and shows an officer with an account as OFF', `${await dutyRow('O2')} / ${await dutyRow('O1')}`);
    const radioAsked = await radio('code2', 'called in from Fitzroy St');
    await until(async () => (await dutyRow('O1')).includes('CODE 2 ·'), 'the officer on Code 2');
    check(radioAsked === 'Log Code 2 for Demo Officer (4471) by radio?' && (await dutyRow('O1')).includes('called in from Fitzroy St') && (await dutyRow('O1')).includes('Radio · Demo Supervisor A') && (await title()) === 'Duty · 1 Code 2',
      'a supervisor logs Code 2 by radio with a note; the row shows who set it and the title counts it', `${radioAsked} / ${await dutyRow('O1')}`);
    await radio('code26', 'meal');
    await until(async () => (await dutyRow('O1')).includes('CODE 26 ·'), 'the officer on Code 26');
    check((await dutyRow('O1')).includes('meal') && (await title()) === 'Duty · 0 Code 2 · 1 Code 26', 'Code 26 by radio, with its note', await dutyRow('O1'));
    await p.screenshot({ path: join(shots, 'console-next-duty.png') });
    await radio('sign-off');
    await until(async () => (await dutyRow('O1')).includes('OFF since'), 'the officer signed off');
    const adb = new pg.Client({ connectionString: DB });
    await adb.connect();
    // The context schema holding the roster (a fresh database runs one schema per context).
    const audit = await (async () => {
      const { rows: [where] } = await adb.query("select table_schema from information_schema.tables where table_name = 'staff' order by table_schema limit 1");
      return (await adb.query(`select action, data->>'source' as source from "${where.table_schema}".audit_log where entity_id = 'O1' and action like 'duty_%' order by id`)).rows.map((r) => `${r.action}:${r.source}`).slice(-3); // the dashboard's own sign-on and off come before these
    })().finally(() => adb.end());
    check(audit.join() === 'duty_sign_on:radio,duty_code26:radio,duty_sign_off:radio', 'and signs them off; each radio call is audited', audit);
    // A roster-only officer (no account) goes on Code 2 by radio, which the Roster then shows.
    await radio('code2', 'no handset today', 'O2');
    await until(async () => (await dutyRow('O2')).includes('CODE 2 ·'), 'the roster-only officer on Code 2');
    check((await dutyRow('O2')).includes('no handset today'), 'a roster-only officer goes on Code 2 by radio', await dutyRow('O2'));
    await p.goto(`${ORIGIN}/console/roster`);
    await until(() => p.evaluate(() => document.querySelector('[data-roster-now="O2"]')?.textContent === 'CODE 2'), 'Code 2 on the Roster');
    // One person's audit trail from the Roster (CommandMAPS Directory trail; any console role, own branch).
    await p.evaluate(() => document.querySelector('[data-staff-row="O1"]').closest('tr').querySelector('[data-testid=staff-trail]').click());
    await until(() => p.evaluate(() => document.querySelectorAll('[data-testid=staff-trail-drawer] [data-trail-action]').length >= 3), "O1's trail in the drawer");
    const trail = await p.$$eval('[data-testid=staff-trail-drawer] [data-trail-action]', (r) => r.map((x) => x.dataset.trailAction));
    const trailText = await p.$eval('[data-testid=staff-trail-drawer]', (d) => d.textContent.replace(/\s+/g, ' '));
    check(trail.join() === 'duty_sign_off,duty_code26,duty_sign_on,patrol_area_saved,duty_sign_off,duty_sign_on,staff_saved' && trailText.includes('Demo Officer · O1') && trailText.includes('Demo Supervisor A'), "the Roster opens one person's trail, newest first, with who did it", trail);
    await p.screenshot({ path: join(shots, 'console-next-person-trail.png') });
    await p.keyboard.press('Escape');
    await until(() => p.evaluate(() => !document.querySelector('[data-testid=staff-trail-drawer]')), 'the drawer closed');
    check(true, 'the drawer closes on Escape', 'closed');

    // Audit (decision 3g): the page opens blank; a trail shows only once a person is chosen on purpose.
    await p.goto(`${ORIGIN}/console/audit`);
    await until(() => p.evaluate(shown('[data-testid=audit-search]')), 'the audit page');
    check(!(await p.$('[data-trail-action], [data-testid=audit-matches]')), 'Audit opens blank: nothing is listed before a person is chosen', 'blank');
    await p.type('[data-testid=audit-search]', 'demo officer');
    await until(() => p.evaluate(() => !!document.querySelector('[data-testid=audit-pick][data-staff-id=O1]')), 'the person search');
    await p.click('[data-testid=audit-pick][data-staff-id=O1]');
    await until(() => p.evaluate(() => document.querySelectorAll('[data-testid=audit-person] [data-trail-action]').length >= 3), "O1's trail");
    const auditTrail = await p.$$eval('[data-testid=audit-person] [data-trail-action]', (r) => r.map((x) => x.dataset.trailAction));
    check(auditTrail.slice(0, 3).join() === 'duty_sign_off,duty_code26,duty_sign_on', "Audit shows the chosen person's trail, newest first", auditTrail);
    // The trail's type filter narrows the chosen person's events to one action.
    await until(() => p.evaluate(() => [...document.querySelectorAll('[data-testid=trail-type] option')].some((o) => o.value === 'duty_code26')), 'the type filter');
    await p.select('[data-testid=trail-type]', 'duty_code26');
    await until(async () => (await p.$$eval('[data-testid=audit-person] [data-trail-action]', (r) => r.map((x) => x.dataset.trailAction))).join() === 'duty_code26', 'the filtered trail');
    check(true, "the type filter narrows a person's trail to one kind of event", 'duty_code26');
    // Decision 3h: "By them" shows what a person did themselves, on any record (the supervisor's report outcomes).
    await p.click('[data-testid=audit-clear]');
    await p.type('[data-testid=audit-search]', 'demo supervisor a');
    await until(() => p.evaluate(() => !!document.querySelector('[data-testid=audit-pick][data-staff-id=S1]')), 'the supervisor in the search');
    await p.click('[data-testid=audit-pick][data-staff-id=S1]');
    await clickUntil(p, '[data-testid=trail-view-by]', () => document.querySelectorAll('[data-testid=trail-record]').length > 0);
    const byS1 = await p.$$eval('[data-testid=audit-person] [data-trail-action]', (r) => r.map((x) => `${x.dataset.trailAction}:${x.querySelector('[data-testid=trail-record]')?.textContent}`));
    check(byS1.some((x) => x.startsWith('report_closed:restriction_report')) && byS1.some((x) => x.startsWith('report_published:restriction_report')),
      'the By them view shows what the supervisor did on other records (reports closed and linked)', byS1.slice(0, 4));
    await p.screenshot({ path: join(shots, 'console-next-audit.png') });

    // Devices: a pending key is approved; Revoke… confirms by name, then revokes it.
    await p.goto(`${ORIGIN}/console/devices`);
    const devRow = () => p.evaluate((k) => document.querySelector(`[data-device-row="${k}"]`)?.closest('tr')?.textContent ?? '', pending.keyId);
    await until(async () => (await devRow()).includes('Pending'), 'the pending key');
    check((await p.$eval('[data-testid=page-devices] h2', (h) => h.textContent)) === 'Handset signing keys · 1 pending', 'Devices counts pending keys in the title', await devRow());
    await p.select('[data-testid=devices-show]', 'pending');
    await until(async () => (await p.$$eval('[data-device-row]', (r) => r.map((x) => x.dataset.deviceRow))).join() === pending.keyId, 'the Pending filter');
    await p.evaluate((k) => document.querySelector(`[data-device-row="${k}"]`).closest('tr').querySelector('[data-testid=device-approve]').click(), pending.keyId);
    await toastIs('Device approved.');
    await p.select('[data-testid=devices-show]', '');
    await until(async () => (await devRow()).includes('Approved'), 'the approved key');
    await p.screenshot({ path: join(shots, 'console-next-devices.png') });
    await p.evaluate((k) => document.querySelector(`[data-device-row="${k}"]`).closest('tr').querySelector('[data-testid=device-revoke]').click(), pending.keyId);
    await until(async () => (await devRow()).includes('Revoked'), 'the revoked key');
    check(dialogs.at(-1)?.startsWith('Revoke the key of "Smoke spare handset" (officer 4471)?'), 'a supervisor approves a pending key, and Revoke… confirms by name before revoking', dialogs.at(-1));

    // 701 / 702: the derived 702 split counts the issued notices (two 702s with no payment check).
    await p.goto(`${ORIGIN}/console/analytics`);
    await until(() => p.evaluate(() => !!document.querySelector('[data-count]')), 'the offence counts');
    const counts = await p.$$eval('[data-count]', (c) => c.map((x) => `${x.dataset.count}=${x.textContent}`).join(' '));
    check(/^702:\w+=2$/.test(counts) && !!(await p.$('[data-testid=page-analytics] svg rect')), 'the 701 / 702 page counts the issued 702s with their bar', counts);
    await p.screenshot({ path: join(shots, 'console-next-analytics.png') });

    // Lists: search, filters, duplicates on one kerb, same-name permit lists and kerbs with no map position.
    await p.goto(`${ORIGIN}/console/lists`);
    await until(() => p.evaluate(() => !!document.querySelector('[data-list-row="kerb-a"]')), 'the lists table');
    const listRows = () => p.$$eval('[data-list-row]', (r) => r.map((x) => x.dataset.listRow));
    const showLabel = (v) => p.$eval('[data-testid=lists-filter-show]', (s, v) => [...s.options].find((o) => o.value === v)?.textContent, v);
    check((await showLabel('duplicates')) === 'Duplicates (2)' && (await showLabel('unplaced')) === 'Kerbs with no map position (1)', 'the Show menu counts duplicates and kerbs with no map position', [await showLabel('duplicates'), await showLabel('unplaced')]);
    const rowA = await p.$eval('[data-list-row="kerb-a"]', (r) => r.textContent);
    check(rowA.includes('Duplicate ×2') && rowA.includes('Testville · PEA 12 · 2P') && rowA.includes('System'), 'a kerb shows its duplicate badge, where it is and its source', rowA);
    await p.select('[data-testid=lists-filter-show]', 'duplicates');
    await until(async () => (await listRows()).join() === 'kerb-a,kerb-b', 'only the two kerbs on one kerb');
    check(true, 'Duplicates shows the two lists on one kerb together', 'kerb-a,kerb-b');
    await p.select('[data-testid=lists-filter-show]', 'unplaced');
    await until(async () => (await listRows()).join() === 'kerb-u', 'only the unplaced kerb');
    check(true, 'Kerbs with no map position finds only that kerb', 'kerb-u');
    await clickUntil(p, '[data-testid=lists-clear]', gone('[data-testid=lists-clear]'));
    await p.type('[data-testid=lists-search]', 'smkaaa');
    await until(async () => (await listRows()).join() === 'rpa-9', 'the permit list holding the plate');
    const permit = await p.$eval('[data-list-row="rpa-9"]', (r) => r.textContent);
    check(permit.includes('Allow (permits)') && permit.includes('1'), 'search finds a permit list by a plate on it, with its entry count', permit);
    check((await showLabel('names')) === 'Same name (2)', 'the Show menu counts permit lists with the same name', await showLabel('names'));
    await clickUntil(p, '[data-testid=lists-clear]', gone('[data-testid=lists-clear]'));
    await p.select('[data-testid=lists-filter-show]', 'names');
    await until(async () => (await listRows()).join() === 'rpa-9,rpa-09', 'the two same-name lists, fuller first');
    check((await p.$eval('[data-list-row="rpa-09"]', (r) => r.textContent)).includes('Same name ×2'), 'Same name shows both permit lists together with their badge', 'rpa-9,rpa-09');
    // Publish from a file: two hot lists in it share a name, so the console asks to merge them into one.
    await clickUntil(p, '[data-testid=lists-clear]', gone('[data-testid=lists-clear]'));
    const pubAt = Date.now();
    const hot = (id, name, plate) => ({ id, type: 'hot', name, notes: '', createdAt: pubAt, updatedAt: pubAt, source: { origin: 'system', importedFrom: 'smoke.json', importedAt: pubAt },
      entries: [{ id: `${id}-e`, plate, key: plate, riskLevel: 'caution', addedAt: pubAt }] });
    const pubFile = join(dir, 'publish-smoke.json');
    await writeFile(pubFile, JSON.stringify({ lists: [hot('hot-1', 'SMOKE-HOT-1', 'SMKHOT1'), hot('hot-01', 'smoke hot 01', 'SMKHOT2')] }));
    check((await p.$eval('[data-testid=lists-target]', (t) => t.textContent)).startsWith('Publishing to council com'), 'the publish line names the council it reaches', await p.$eval('[data-testid=lists-target]', (t) => t.textContent));
    await (await p.$('[data-testid=lists-file]')).uploadFile(pubFile);
    await clickUntil(p, '[data-testid=lists-publish]', () => !!document.querySelector('[data-testid=toast]')?.textContent?.includes('published'));
    const pubToast = await p.$eval('[data-testid=toast]', (t) => t.textContent);
    check(dialogs.at(-1)?.includes('• SMOKE-HOT-1 = smoke hot 01') && pubToast.includes('merged in'), 'a file with two same-name hot lists asks to merge them, then publishes one list', pubToast);
    await p.select('[data-testid=lists-filter-type]', 'hot');
    await until(async () => (await listRows()).length === 1, 'one hot list');
    const hotRow = await p.$eval('[data-list-row]', (r) => r.textContent);
    check(hotRow.includes('2') && hotRow.includes('Hot list'), 'the merged hot list holds both plates', hotRow);

    // The list editor (owner 18/12/2026; Codex review of #106/#108): open a list at its own address, edit by
    // entry ID, combine repeated plates without losing an unrelated open edit, and save.
    await clickUntil(p, '[data-testid=lists-clear]', gone('[data-testid=lists-clear]'));
    await p.type('[data-testid=lists-search]', 'repeat smoke');
    await clickUntil(p, '[data-list-row="repeat-smoke"] [data-testid=list-open]', shown('[data-testid=list-repeats]'));
    check((await path()) === '/console/lists/repeat-smoke', 'a list opens at its own address and flags its repeated plate', await path());
    const editRow = (plate) => p.evaluate((plate) => [...document.querySelectorAll('[data-testid=entry-edit]')].find((b) => b.closest('tr')?.textContent.includes(plate))?.click(), plate);
    const form = () => p.evaluate(() => { const f = document.querySelector('[data-testid=entry-form]'); return f ? { heading: f.querySelector('h3')?.textContent, label: f.querySelector('[data-testid=entry-label]')?.value } : null; });
    await until(() => editRow('BBB222').then(() => p.evaluate(shown('[data-testid=entry-form]'))), 'the BBB222 edit form');
    await p.$eval('[data-testid=entry-label]', (e) => { e.focus(); e.select(); });
    await p.type('[data-testid=entry-label]', 'pending edit');
    await clickUntil(p, '[data-testid=list-combine]', gone('[data-testid=list-repeats]'));
    const f1 = await form();
    check(f1?.heading === 'Edit BBB222' && f1.label === 'pending edit', 'combining other plates keeps the open edit and its changes', f1);
    await clickUntil(p, '[data-testid=entry-save]', gone('[data-testid=entry-form]'));
    const entryRows = await p.$$eval('[data-entry-row]', (r) => r.map((x) => x.textContent));
    check(entryRows.length === 2 && entryRows.some((t) => t.includes('BBB222') && t.includes('pending edit')), 'the edit saves onto BBB222 beside one AAA111', entryRows);
    await clickUntil(p, '[data-testid=list-discard]', shown('[data-testid=list-repeats]'));
    await until(() => editRow('AAA111').then(() => p.evaluate(shown('[data-testid=entry-form]'))), 'the AAA111 edit form');
    await clickUntil(p, '[data-testid=list-combine]', gone('[data-testid=list-repeats]'));
    check((await form()) === null, 'combining the edited plate closes its form', await form());
    await clickUntil(p, '[data-testid=list-save]', () => document.querySelector('[data-testid=list-savebar]')?.textContent?.includes('No unsaved changes'));
    const saved = await (await fetch(`${ORIGIN}/api/console/lists/repeat-smoke`, { headers: { Authorization: `Bearer ${TOKEN}`, 'X-Staff-Id': 'S1' } })).json();
    const keptEntries = saved.list.entries.map((e) => `${e.plate}:${e.label}`).sort().join();
    check(keptEntries === 'AAA111:second,BBB222:unique', 'Save and publish stores one entry per plate (the later AAA111 kept)', keptEntries);
    await p.screenshot({ path: join(shots, 'console-next-list-editor.png') });
    // A kerb opens to its details, with whether it has a map position.
    await clickUntil(p, '[data-testid=list-back]', shown('[data-testid=lists-search]'));
    await clickUntil(p, '[data-testid=lists-clear]', gone('[data-testid=lists-clear]'));
    await clickUntil(p, '[data-list-row="kerb-a"] [data-testid=list-open]', shown('[data-testid=list-map-position]'));
    check((await p.$eval('[data-testid=list-map-position]', (e) => e.textContent)) === 'Set (both ends)', 'a kerb opens to its details with its map position', 'Set (both ends)');
    await clickUntil(p, '[data-testid=list-back]', shown('[data-testid=lists-search]'));
    // Same name (owner 18/12/2026): the banner, the Merge… page with a preview, and the merge.
    const banner = await p.$eval('[data-testid=lists-name-duplicates]', (b) => b.textContent);
    check(banner.includes('1 list name is used more than once') && banner.includes('COPP-RPA-9') && banner.includes('COPP-RPA-09'), 'a banner says a list name is used twice, naming both', banner);
    await clickUntil(p, '[data-testid=lists-show-names]', shown('[data-list-row="rpa-09"] [data-testid=list-merge]'));
    await clickUntil(p, '[data-list-row="rpa-09"] [data-testid=list-open]', shown('[data-testid=list-name-twin]'));
    check(!!(await p.$('[data-testid=list-merge-twins]')), 'the editor warns that another permit list has this name and offers a merge', 'list-merge-twins');
    await clickUntil(p, '[data-testid=list-merge-twins]', shown('[data-testid=merge-preview]'));
    const preview = await p.$eval('[data-testid=merge-preview]', (x) => x.textContent);
    const keep = await p.$eval('[data-testid=merge-keep]:checked', (r) => r.value);
    check((await path()) === '/console/lists/merge' && keep === 'rpa-9' && preview.includes('After merging: COPP-RPA-9 with 1 entry') && preview.includes('Deleted: COPP-RPA-09'),
      'Merge… keeps the list with most entries and previews the result', preview);
    await p.screenshot({ path: join(shots, 'console-next-list-merge.png') });
    await clickUntil(p, '[data-testid=merge-confirm]', () => location.pathname === '/console/lists');
    await until(() => p.evaluate(() => !document.querySelector('[data-list-row="rpa-09"]') && !document.querySelector('[data-testid=lists-name-duplicates]')), 'the merged list gone');
    check((await p.$eval('[data-testid=toast]', (t) => t.textContent)).startsWith('Merged 2 lists into one with 1 entry'), 'merging deletes the other list and the banner goes', await p.$eval('[data-testid=toast]', (t) => t.textContent));
    await clickUntil(p, '[data-testid=lists-clear]', gone('[data-testid=lists-clear]'));
    await p.screenshot({ path: join(shots, 'console-next-lists.png') });
    // Delete selected: a check, then a confirmation naming the lists; Delete on a row; select from a removal file.
    await clickUntil(p, '[data-list-row="kerb-b"] [data-testid=list-select]', () => document.querySelector('[data-testid=lists-delete-selected]')?.textContent === 'Delete selected (1)…');
    await clickUntil(p, '[data-testid=lists-delete-selected]', gone('[data-list-row="kerb-b"]'));
    const asked = dialogs.at(-1) ?? '';
    check(asked.startsWith('Delete 1 list from every handset?') && asked.includes('• Smoke St B') && !(await p.$('[data-list-row="kerb-a"] [data-testid=list-select]:checked')),
      'Delete selected confirms with the list named, then deletes only that list', asked.split('\n')[0]);
    const removal = join(dir, 'removal-smoke.json');
    await writeFile(removal, JSON.stringify({ lists: [{ id: 'kerb-u', name: 'Smoke St U' }, { id: 'held-nowhere' }] }));
    await (await p.$('[data-testid=lists-removal-file]')).uploadFile(removal);
    await until(async () => (await listRows()).join() === 'kerb-u', 'the removal file\'s held list selected and shown');
    check((await p.$eval('[data-testid=lists-filter-show]', (s) => s.value)) === 'selected', 'a removal file selects the lists it names that are held, and shows them', 'kerb-u');
    await clickUntil(p, '[data-list-row="kerb-u"] [data-testid=list-delete]', gone('[data-list-row="kerb-u"]'));
    check(dialogs.at(-1) === 'Delete "Smoke St U" from every handset?', 'Delete on a row confirms by name and deletes it', dialogs.at(-1));
    await clickUntil(p, '[data-testid=lists-clear]', gone('[data-testid=lists-clear]'));

    // To post: a notice served by post is queued; Mark posted takes it off and records it on the notice.
    await p.goto(`${ORIGIN}/console/posting`);
    await until(() => p.evaluate((n) => !!document.querySelector(`[data-post-row="${n}"]`), n2), 'the notice to post');
    const postRow = await p.$eval(`[data-post-row="${n2}"]`, (r) => r.textContent);
    check(postRow.includes('SMKPOST') && postRow.includes('4471') && postRow.includes('Chosen at issue') && !(await p.$(`[data-post-row="${n1}"]`)), 'a notice served by post is queued with its officer and reason; others are not', postRow);
    await p.screenshot({ path: join(shots, 'console-next-posting.png') });
    await clickUntil(p, `[data-post-row="${n2}"] [data-testid=mark-posted]`, gone(`[data-post-row="${n2}"]`));
    await p.goto(`${ORIGIN}/console/infringements/${n2}`);
    await until(() => p.evaluate(shown('[data-testid=inf-detail-body]')), 'the posted notice');
    const svc = await p.$eval('[data-testid=inf-detail-body] dl.kv', (d) => d.textContent);
    check(/Post · .* · posted .* by /.test(svc), 'Mark posted takes it off the queue; the notice shows when and by whom', svc.match(/Post ·[^]*?by \S+/)?.[0]);

    // Every page of the current console opens from the new nav (owner approved 19/12/2026): a
    // section opens its first page, and the section's pages are tabs under the header.
    const opened = [];
    const sections = await p.$$eval('nav[aria-label=Sections] [data-section]', (a) => a.map((x) => x.dataset.section));
    check(sections.join() === 'live,enforcement,payments,lists,staff,audit', 'the top bar has the approved sections, Live first', sections);
    for (const sec of sections) {
      await clickUntil(p, `[data-section=${sec}]`, () => true);
      await until(() => p.evaluate((sec) => document.querySelector(`[data-section=${sec}]`)?.getAttribute('aria-current') === 'page', sec), `the ${sec} section open`);
      const tabs = await p.$$eval('[data-testid=section-tabs] [data-tab]', (a) => a.map((x) => x.dataset.tab));
      const pages = tabs.length ? tabs : [(await path()).split('/')[2]];
      for (const k of pages) {
        if (tabs.length) await clickUntil(p, `[data-testid=section-tabs] [data-tab=${k}]`, () => true);
        await until(async () => (await path()) === `/console/${k}` && (await p.evaluate((k) => !!document.querySelector(`[data-page="${k}"], [data-testid="page-${k}"]`), k)), `the ${k} page`);
        if (k !== 'live') opened.push(k);
      }
    }
    check(opened.length === 15 && !opened.includes('accounts'), 'every page a supervisor may open (15 beside Live) is in the nav and opens (accounts is for a lead signed in with an account)', opened);
    await clickUntil(p, '[data-section=enforcement]', () => true);
    await until(() => p.evaluate(() => !!document.querySelector('[data-testid=section-tabs] [data-tab=infringements][aria-current=page]')), 'Infringements tab current');
    await p.screenshot({ path: join(shots, 'console-next-shell.png') });
    await clickUntil(p, '[data-section=audit]', () => true);
    await until(async () => (await path()) === '/console/audit', 'the audit page');
    check(!(await p.$('[data-testid=section-tabs]')), 'a one-page section shows no page tabs', 'audit');

    // A reload keeps the page and the sign-in.
    await p.goto(`${ORIGIN}/console/lists`);
    await until(() => p.evaluate(shown('[data-testid=who]')), 'signed in after reload');
    check((await path()) === '/console/lists', 'a reload keeps the page and the sign-in', await path());

    // Since the switchover the old /console/next/ addresses (bookmarks) redirect to the same page at /console/.
    await p.goto(`${ORIGIN}/console/next/lists`);
    await until(() => p.evaluate(shown('[data-testid=who]')), 'signed in after the redirect');
    check((await path()) === '/console/lists', 'a /console/next/ bookmark opens the same page at /console/, still signed in', await path());

    // Theme: light, dark, system.
    await p.goto(`${ORIGIN}/console/live`);
    await until(() => p.evaluate(shown('[data-testid=theme]')), 'the theme button');
    const themes = [];
    for (let i = 0; i < 3; i++) {
      await p.click('[data-testid=theme]');
      themes.push(await p.evaluate(() => document.documentElement.dataset.theme));
    }
    check(themes.join() === 'light,dark,light', 'the theme switches light → dark → system (light here)', themes);
    await p.click('[data-testid=theme]');
    await p.click('[data-testid=theme]');
    await p.screenshot({ path: join(shots, 'console-next-dark.png') });
    await p.click('[data-testid=theme]');


    // Phone: the nav is behind the menu button.
    await p.setViewport({ width: 412, height: 860 });
    check(!(await p.evaluate(shown('nav[aria-label=Sections]'))), 'on a phone the nav is hidden', 'hidden');
    await clickUntil(p, '[data-testid=menu-toggle]', shown('[data-testid=mobile-menu]'));
    await p.screenshot({ path: join(shots, 'console-next-phone-menu.png') });
    await clickUntil(p, '[data-testid=mobile-menu] a[href$="/duty"]', gone('[data-testid=mobile-menu]'));
    check((await path()) === '/console/duty', 'the phone menu opens a page and closes', await path());

    // Sign out. A list opened before signing out is fetched again after the next sign-in, not shown
    // from the last sign-in's cache (Codex P1 on PR #112: query keys name no account or branch).
    await p.setViewport({ width: 1440, height: 900 });
    // Review F4: a search and a selection made before signing out are not handed to the next sign-in.
    await p.goto(`${ORIGIN}/console/lists`);
    await until(() => p.evaluate(shown('[data-testid=lists-search]')), 'the lists before signing out');
    await p.type('[data-testid=lists-search]', 'repeat smoke');
    await clickUntil(p, '[data-list-row="repeat-smoke"] [data-testid=list-select]', () => document.querySelector('[data-testid=lists-delete-selected]')?.textContent.includes('(1)'));
    await p.evaluate((to) => { history.pushState({}, '', to); dispatchEvent(new PopStateEvent('popstate')); }, `/console/lists/${kerbListId}`);
    await until(() => p.evaluate(shown('[data-testid=kerb-form]')), 'the kerb list before signing out');
    await clickUntil(p, '[data-testid=sign-out]', shown('[data-testid=token-login], [data-testid=account-login]'));
    check(!(await p.evaluate(() => sessionStorage.getItem('pw-console'))), 'sign out clears the sign-in', 'cleared');
    let refetched = 0;
    const countList = (req) => { if (req.url().endsWith(`/api/console/lists/${kerbListId}`)) refetched++; };
    p.on('request', countList);
    if (await p.$('[data-testid=account-login]')) await clickUntil(p, '[data-testid=legacy-login]', shown('[data-testid=token-login]'));
    await p.type('[data-testid=token-login] input[type=password]', TOKEN);
    await clickUntil(p, '[data-testid=token-login] button[type=submit]', shown('[data-testid=roster-pick]'));
    await p.select('[data-testid=roster-pick] select', 'S1');
    await clickUntil(p, '[data-testid=roster-pick] button[type=submit]', shown('[data-testid=who]'));
    await p.evaluate((to) => { history.pushState({}, '', to); dispatchEvent(new PopStateEvent('popstate')); }, `/console/lists/${kerbListId}`);
    await until(() => p.evaluate(shown('[data-testid=kerb-form]')), 'the kerb list after signing in again');
    p.off('request', countList);
    check(refetched > 0, 'after signing in again, a list is fetched afresh, not shown from the last sign-in', `${refetched} request(s)`);
    await p.evaluate((to) => { history.pushState({}, '', to); dispatchEvent(new PopStateEvent('popstate')); }, '/console/lists');
    await until(() => p.evaluate(shown('[data-testid=lists-delete-selected]')), 'the lists after signing in again');
    const after = await p.evaluate(() => ({ search: document.querySelector('[data-testid=lists-search]').value, del: document.querySelector('[data-testid=lists-delete-selected]').textContent, disabled: document.querySelector('[data-testid=lists-delete-selected]').disabled }));
    check(after.search === '' && after.del.includes('(0)') && after.disabled, 'the next sign-in starts with no search and nothing selected (review F4)', after);
    await clickUntil(p, '[data-testid=sign-out]', shown('[data-testid=token-login], [data-testid=account-login]'));

    const csp = problems.filter((x) => /Content Security Policy|Refused to/i.test(x));
    check(!csp.length && !problems.length, 'no CSP violations or console errors', problems);
  } finally {
    await browser.close();
    server.kill('SIGTERM');
  }
  console.log('\nNew console smoke test passed.');
}

main().catch((e) => {
  console.error(`\n✗ ${e.message}`);
  process.exit(1);
});
