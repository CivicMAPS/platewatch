#!/usr/bin/env node
/**
 * Console list editor smoke test (Codex review of #108): an entry being edited keeps its form and
 * pending changes when "Keep one entry per plate" combines other, repeated plates; the form closes
 * when its own plate is one of those combined.
 *
 * Needs a built server and console (npm run server:build && npm run console:build), PostgreSQL (PLATEWATCH_TEST_DATABASE_URL, whose
 * PlateWatch schemas it drops) and Chrome (CHROME_PATH). Uses made-up plates only.
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import puppeteer from 'puppeteer-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DB = process.env.PLATEWATCH_TEST_DATABASE_URL;
if (!DB) {
  console.error('PLATEWATCH_TEST_DATABASE_URL is required (docs/BACKEND.md, Testing).');
  process.exit(1);
}
const PORT = 4191;
const ORIGIN = `http://localhost:${PORT}`;
const TOKEN = randomBytes(24).toString('base64url');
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
  let landed = false;
  for (;;) {
    // The click can remove what was clicked and take longer to show: do not wait to click it again.
    if (landed && await p.evaluate(done).catch(() => false)) return;
    const clicked = await p.evaluate((s) => { const el = document.querySelector(s); if (!el) return false; el.click(); return true; }, sel).catch(() => false);
    if (clicked) {
      if (!done) return;
      landed = true;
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
const gone = (sel) => new Function(`return !document.querySelector(${JSON.stringify(sel)});`);

async function until(fn, what, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return;
    await sleep(200);
  }
  throw new Error(`timed out waiting for ${what}`);
}

function check(ok, what, got) {
  if (!ok) throw new Error(`${what}: got ${JSON.stringify(got)}`);
  console.log(`  ✓ ${what}`);
}

async function main() {
  const c = new pg.Client({ connectionString: DB });
  await c.connect();
  try {
    for (const { nspname } of (await c.query(`select nspname from pg_namespace where nspname like 'platewatch\\_%'`)).rows) await c.query(`drop schema "${nspname}" cascade`);
    await c.query('drop schema if exists public cascade; create schema public');
  } finally {
    await c.end();
  }
  const dir = await mkdtemp(join(tmpdir(), 'platewatch-console-lists-'));
  const env = { ...process.env, DATABASE_URL: DB, PLATEWATCH_DEVICE_TOKEN: randomBytes(24).toString('base64url'), PLATEWATCH_CONSOLE_TOKEN: TOKEN, PORT: String(PORT), PLATEWATCH_AUTH_MODE: 'development', PLATEWATCH_PHOTO_DIR: join(dir, 'photos'), PLATEWATCH_COUNCIL: 'com' };
  let log = '';
  let server;
  const start = async () => {
    server = spawn(process.execPath, [join(root, 'dist-server', 'server.mjs')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', (d) => (log += d));
    server.stderr.on('data', (d) => (log += d));
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(`${ORIGIN}/api/health`)).ok) break;
      } catch {
        /* starting */
      }
      if (i > 60) throw new Error(`the backend did not start\n${log}`);
      await sleep(300);
    }
  };
  process.on('exit', () => server?.kill('SIGTERM'));
  await start();
  // A second council with one hot-list entry (owner 26/12/2026): the server opens its context on the next start.
  const cli = (...args) => JSON.parse(execFileSync(process.execPath, [join(root, 'dist-server', 'server.mjs'), ...args], { cwd: root, env, encoding: 'utf8' }));
  const { schema } = cli('create-context', '--council', 'copp');
  const other = new pg.Client({ connectionString: DB });
  await other.connect();
  await other.query(`insert into "${schema}".lists (id, type, source, body, updated_at, change_no) values ('copp-hot', 'hot', 'system', $1, now(), nextval('"${schema}".list_change_no'))`,
    [JSON.stringify({ id: 'copp-hot', type: 'hot', name: 'PRIVATE list', entries: [{ id: 'h1', plate: 'SHR777', key: 'SHR777', riskLevel: 'high', risks: ['weapon_sighted'], make: 'Mazda', colour: 'Red', alertMessage: 'Do not approach', notes: 'PRIVATE note', ownerDescription: 'PRIVATE owner' }] })]);
  await new Promise((r) => { server.once('exit', r); server.kill('SIGTERM'); });
  await start();
  const api = async (path, staff, body) => {
    const r = await fetch(ORIGIN + path, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, ...(staff ? { 'X-Staff-Id': staff } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(`${path}: ${j.message}`);
    return j;
  };
  await api('/api/console/staff', null, { id: 'S1', name: 'Demo Supervisor A', role: 'team_supervisor', team: 'A' });
  const now = Date.now();
  // A list held from before duplicate entries were refused: AAA111 twice, BBB222 once.
  await api('/api/console/lists/publish', 'S1', { lists: [{ id: 'repeat-smoke', type: 'allow', name: 'Repeat smoke', notes: '', createdAt: now - 1000, updatedAt: now, source: { origin: 'system', importedFrom: 'smoke.json', importedAt: now }, entries: [
    { id: 'a1', plate: 'AAA111', key: 'AAA111', label: 'first' }, { id: 'a2', plate: 'AAA111', key: 'AAA111', label: 'second' }, { id: 'b1', plate: 'BBB222', key: 'BBB222', label: 'unique' }] }] });
  // Two kerbs (owner 18/12/2026): one with a published map position, one without.
  const kerb = (id, name, points) => ({ id, type: 'timed', name, notes: '', createdAt: now - 1000, updatedAt: now, allowListIds: [], restrictions: [],
    source: { origin: 'system', importedFrom: 'smoke.json', importedAt: now },
    segment: { street: 'Smoke Street', fromStreet: `${name} Road`, toStreet: 'End Lane', side: 'north', suburb: 'Testville', ...(points ? { points } : {}) } });
  await api('/api/console/lists/publish', 'S1', { lists: [kerb('kerb-placed', 'Placed', [{ lat: -37.831, lng: 144.952 }, { lat: -37.83, lng: 144.95 }]), kerb('kerb-unplaced', 'Unplaced', null)] });

  const browser = await puppeteer.launch({ executablePath: await findChrome(), args: ['--no-sandbox'] });
  try {
    const p = await browser.newPage();
    p.on('dialog', (d) => void d.accept());
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    // A build with a Maps key: the request is refused at once, so the maps here are always the plan
    // (scripts/smoke-console-next.mjs covers Google Maps). Left to the network, it can take 10 s to fail.
    const maps = await p.createCDPSession();
    await maps.send('Fetch.enable', { patterns: [{ urlPattern: 'https://maps.googleapis.com/*' }] });
    maps.on('Fetch.requestPaused', ({ requestId }) => void maps.send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => undefined));
    await p.goto(`${ORIGIN}/console/`);
    await until(() => p.evaluate(() => !!document.querySelector('[data-testid=token-login], [data-testid=account-login]')), 'the sign-in page');
    if (await p.$('[data-testid=account-login]')) await clickUntil(p, '[data-testid=legacy-login]', shown('[data-testid=token-login]'));
    await p.type('[data-testid=token-login] input[type=password]', TOKEN);
    await clickUntil(p, '[data-testid=token-login] button[type=submit]', shown('[data-testid=roster-pick]'));
    await p.select('[data-testid=roster-pick] select', 'S1');
    await clickUntil(p, '[data-testid=roster-pick] button[type=submit]', shown('[data-testid=who]'));
    await clickUntil(p, '[data-section=lists]', shown('[data-testid=list-open]'));
    await p.type('[data-testid=lists-search]', 'repeat smoke');
    await clickUntil(p, '[data-list-row="repeat-smoke"] [data-testid=list-open]', shown('[data-testid=list-repeats]'));
    console.log('Console list editor smoke test');

    const edit = (plate) => p.evaluate((plate) => [...document.querySelectorAll('[data-testid=entry-edit]')].find((b) => b.closest('tr')?.textContent.includes(plate))?.click(), plate);
    const form = () => p.evaluate(() => {
      const f = document.querySelector('[data-testid=entry-form]');
      return f ? { heading: f.querySelector('h3')?.textContent, label: f.querySelector('[data-testid=entry-label]')?.value } : null;
    });

    // 1. Editing BBB222 (not repeated) with an unsaved change, then combining AAA111: the form stays.
    await until(() => edit('BBB222').then(() => p.evaluate(shown('[data-testid=entry-form]'))), 'the BBB222 edit form');
    await p.$eval('[data-testid=entry-label]', (e) => { e.focus(); e.select(); });
    await p.type('[data-testid=entry-label]', 'pending edit');
    await clickUntil(p, '[data-testid=list-combine]', gone('[data-testid=list-repeats]'));
    const f1 = await form();
    check(f1?.heading === 'Edit BBB222' && f1.label === 'pending edit', 'combining other plates keeps the open edit and its changes', f1);
    await clickUntil(p, '[data-testid=entry-save]', gone('[data-testid=entry-form]'));
    const rows = await p.$$eval('[data-entry-row]', (r) => r.map((x) => x.textContent ?? ''));
    check(rows.length === 2 && rows.some((t) => t.includes('BBB222') && t.includes('pending edit')), 'the edit saves onto BBB222 beside one AAA111', rows);

    // 2. Editing a repeated AAA111, then combining: its row is merged away, so the form closes.
    await clickUntil(p, '[data-testid=list-discard]', shown('[data-testid=list-repeats]'));
    await until(() => edit('AAA111').then(() => p.evaluate(shown('[data-testid=entry-form]'))), 'the AAA111 edit form');
    await clickUntil(p, '[data-testid=list-combine]', gone('[data-testid=list-repeats]'));
    const f2 = await form();
    check(f2 === null, 'combining the edited plate closes its form', f2);

    // 3. Kerbs with no map position (owner 18/12/2026): the filter finds only those, and the card says so.
    await clickUntil(p, '[data-testid=list-discard]', shown('[data-testid=list-repeats]'));
    await clickUntil(p, '[data-testid=list-back]', shown('[data-testid=lists-filter-show]'));
    await clickUntil(p, '[data-testid=lists-clear]', gone('[data-testid=lists-clear]'));
    const label = await p.$eval('[data-testid=lists-filter-show]', (s) => [...s.options].find((o) => o.value === 'unplaced')?.textContent);
    check(label === 'Kerbs with no map position (1)', 'the Show menu counts kerbs with no map position', label);
    await p.select('[data-testid=lists-filter-show]', 'unplaced');
    await until(() => p.$$eval('[data-testid=list-open]', (b) => b.length === 1 && b[0].textContent === 'Unplaced'), 'only the unplaced kerb listed');
    await clickUntil(p, '[data-testid=list-open]', shown('[data-testid=list-map-position]'));
    const unset = await p.$eval('[data-testid=list-map-position]', (e) => e.textContent);
    check(unset === 'Not set', 'its card shows the map position is not set', unset);

    // Where a bus zone is on its kerb (design approved 27/12/2026): placed on the map, A dragged, B typed, saved.
    await p.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });
    await clickUntil(p, '[data-testid=list-back]', shown('[data-testid=lists-filter-show]'));
    await clickUntil(p, '[data-testid=lists-clear]', gone('[data-testid=lists-clear]'));
    await clickUntil(p, '[data-list-row="kerb-placed"] [data-testid=list-open]', shown('[data-testid=kerb-s-add]'));
    await clickUntil(p, '[data-testid=kerb-s-add]', shown('[data-testid=kerb-s-control]'));
    await p.select('[data-testid=kerb-s-control]', 'bus_zone');
    await p.select('[data-testid=kerb-s-extent]', 'part');
    await clickUntil(p, '[data-testid=kerb-section-place]', shown('[data-testid=kerb-section] [data-pin=B]'));
    const effect = await p.$eval('[data-testid=kerb-s-effect]', (e) => e.textContent);
    check(effect === 'Inside: named, no timer. Near an end: asks', 'a sign with both ends says what a scan does', effect);
    const ends = () => p.evaluate(() => ['a', 'b'].map((k) => document.querySelector(`[data-testid=kerb-section-${k}]`).value));
    const before = await ends();
    const pinA = await p.$('[data-testid=kerb-section] [data-pin=A]');
    await pinA.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    const at = await pinA.boundingBox();
    await p.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await p.mouse.down();
    await p.mouse.move(at.x + at.width / 2 + 20, at.y + at.height / 2, { steps: 4 });
    await p.mouse.up();
    await until(() => ends().then((e) => e[0] !== before[0]), 'A to move with its pin');
    const dragged = await ends();
    check(Number(dragged[0].split(', ')[1]) > Number(before[0].split(', ')[1]) && dragged[1] === before[1], 'dragging A east moves A only', { before, dragged });
    await p.$eval('[data-testid=kerb-section-b]', (e) => { e.focus(); e.select(); });
    await p.type('[data-testid=kerb-section-b]', '-37.830800, 144.951600');
    await p.keyboard.press('Enter');
    // Text that is not a coordinate is not published as the end it had before.
    await p.$eval('[data-testid=kerb-s-allday]', (e) => { if (e.getAttribute('aria-pressed') === 'false') e.click(); });
    await p.$eval('[data-testid=kerb-section-b]', (e) => { e.focus(); e.select(); });
    await p.type('[data-testid=kerb-section-b]', '-37.830800, 144.9516x');
    await p.keyboard.press('Enter');
    await clickUntil(p, '[data-testid=kerb-submit]');
    await sleep(500);
    const refused = await p.evaluate(() => ({ bad: document.querySelector('[data-testid=kerb-section-b]')?.getAttribute('aria-invalid'), text: document.body.innerText.includes('Check the fields marked in red.') }));
    const stored = await fetch(`${ORIGIN}/api/console/lists/kerb-placed`, { headers: { Authorization: `Bearer ${TOKEN}`, 'X-Staff-Id': 'S1' } }).then((x) => x.json());
    check(refused.bad === 'true' && refused.text && !stored.list?.untimedControls?.length, 'an end that is not a coordinate stops publishing', { refused, signs: stored.list?.untimedControls });
    await p.$eval('[data-testid=kerb-section-b]', (e) => { e.focus(); e.select(); });
    await p.type('[data-testid=kerb-section-b]', '-37.830800, 144.951600');
    await p.keyboard.press('Enter');
    if (process.env.SMOKE_SCREENSHOTS) await (await p.$('[data-testid=kerb-section]')).screenshot({ path: join(process.env.SMOKE_SCREENSHOTS, '00-kerb-section.png') });
    await clickUntil(p, '[data-testid=kerb-submit]');
    let section;
    await until(async () => {
      const r = await fetch(`${ORIGIN}/api/console/lists/kerb-placed`, { headers: { Authorization: `Bearer ${TOKEN}`, 'X-Staff-Id': 'S1' } }).then((x) => x.json());
      section = r.list?.untimedControls?.[0]?.section;
      return !!section;
    }, 'the section to be published');
    check(section.a.source === 'map' && section.b.lat === -37.8308 && section.b.lng === 144.9516 && !/Demo Supervisor/.test(JSON.stringify(section)), 'the section is published, without a name', section);

    // 4. Another council's entry (owner 26/12/2026): an edit saves this council's own version; the original stays.
    const shot = async (n) => { if (process.env.SMOKE_SCREENSHOTS) await p.screenshot({ path: join(process.env.SMOKE_SCREENSHOTS, `${n}.png`) }); };
    await p.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
    await clickUntil(p, '[data-testid=list-back]', shown('[data-testid=lists-other-councils]'));
    await clickUntil(p, '[data-testid=lists-other-councils]', shown('[data-shared-row=SHR777]'));
    const row = await p.$eval('[data-shared-row=SHR777]', (e) => e.innerText);
    check(/COPP/.test(row) && /Weapon sighted/.test(row) && !/PRIVATE/.test(row), 'the other council\'s entry shows its risks and no private field', row);
    await clickUntil(p, '[data-testid=shared-hot-edit]', shown('[data-testid=entry-form]'));
    check(await p.$eval('[data-testid=entry-plate]', (e) => e.disabled), 'the plate cannot be changed', false);
    await p.select('[data-testid=entry-riskLevel]', 'extreme');
    await shot('01-other-councils-edit');
    await clickUntil(p, '[data-testid=entry-save]', shown('[data-testid=shared-hot-ours]'));
    await shot('02-other-councils');
    await clickUntil(p, '[data-testid=shared-hot-ours]', shown('[data-testid=list-editor]'));
    const mine = await p.$eval('[data-entry-row]', (e) => e.innerText);
    check(/SHR777/.test(mine) && /Our version of COPP/i.test(mine) && /Extreme/.test(mine), 'the edit is this council\'s own version', mine);
    await shot('03-our-version');
    const kept = (await other.query(`select body from "${schema}".lists where id = 'copp-hot'`)).rows[0].body.entries;
    check(kept.length === 1 && kept[0].riskLevel === 'high', 'the other council\'s entry is unchanged', kept);
    await other.end();
    check(!errors.length, 'no page errors', errors);
  } finally {
    await browser.close();
  }
}

main().then(() => process.exit(0), (e) => {
  console.error(e);
  process.exit(1);
});
