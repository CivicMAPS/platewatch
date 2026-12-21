#!/usr/bin/env node
/**
 * Console list editor smoke test (Codex review of #108): an entry being edited keeps its form and
 * pending changes when "Keep one entry per plate" combines other, repeated plates; the form closes
 * when its own plate is one of those combined.
 *
 * Needs a built server and console (npm run server:build && npm run console:build), PostgreSQL (PLATEWATCH_TEST_DATABASE_URL, whose
 * PlateWatch schemas it drops) and Chrome (CHROME_PATH). Uses made-up plates only.
 */
import { spawn } from 'node:child_process';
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
  const server = spawn(process.execPath, [join(root, 'dist-server', 'server.mjs')], {
    cwd: root,
    env: { ...process.env, DATABASE_URL: DB, PLATEWATCH_DEVICE_TOKEN: randomBytes(24).toString('base64url'), PLATEWATCH_CONSOLE_TOKEN: TOKEN, PORT: String(PORT), PLATEWATCH_AUTH_MODE: 'development', PLATEWATCH_PHOTO_DIR: join(dir, 'photos'), PLATEWATCH_COUNCIL: 'com' },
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
  const now = Date.now();
  // A list held from before duplicate entries were refused: AAA111 twice, BBB222 once.
  await api('/api/console/lists/publish', 'S1', { lists: [{ id: 'repeat-smoke', type: 'allow', name: 'Repeat smoke', notes: '', createdAt: now - 1000, updatedAt: now, source: { origin: 'system', importedFrom: 'smoke.json', importedAt: now }, entries: [
    { id: 'a1', plate: 'AAA111', key: 'AAA111', label: 'first' }, { id: 'a2', plate: 'AAA111', key: 'AAA111', label: 'second' }, { id: 'b1', plate: 'BBB222', key: 'BBB222', label: 'unique' }] }] });
  // Two kerbs (owner 18/12/2026): one with a published map position, one without.
  const kerb = (id, name, points) => ({ id, type: 'timed', name, notes: '', createdAt: now - 1000, updatedAt: now, allowListIds: [], restrictions: [],
    source: { origin: 'system', importedFrom: 'smoke.json', importedAt: now },
    segment: { street: 'Smoke Street', fromStreet: `${name} Road`, toStreet: 'End Lane', side: 'north', suburb: 'Testville', ...(points ? { points } : {}) } });
  await api('/api/console/lists/publish', 'S1', { lists: [kerb('kerb-placed', 'Placed', [{ lat: -37.83, lng: 144.95 }, { lat: -37.831, lng: 144.952 }]), kerb('kerb-unplaced', 'Unplaced', null)] });

  const browser = await puppeteer.launch({ executablePath: await findChrome(), args: ['--no-sandbox'] });
  try {
    const p = await browser.newPage();
    p.on('dialog', (d) => void d.accept());
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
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
    check(!errors.length, 'no page errors', errors);
  } finally {
    await browser.close();
  }
}

main().then(() => process.exit(0), (e) => {
  console.error(e);
  process.exit(1);
});
