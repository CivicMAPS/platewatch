#!/usr/bin/env node
/**
 * End-to-end smoke test against the production build in real headless Chrome:
 *   - fake rear camera streaming a synthetic number plate (ABC 123)
 *   - mocked high-accuracy GPS fix (Melbourne CBD)
 *   - production CSP active (any violation fails the run)
 *
 * Flow: create allow/hot/timed lists → scan (OCR) → first sighting →
 *       re-scan (within allowance) → time-shift → overstay with scan 1 vs 2 →
 *       hot-list alert → permit exemption → EXIF/integrity verification.
 *
 *   npm run build && npm run smoke        (CHROME_PATH overrides browser)
 */
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { navigationSmoke } from './smoke-navigation.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4179;
const ORIGIN = `http://localhost:${PORT}`;
const GPS = { latitude: -37.8136276, longitude: 144.9630576, accuracy: 4 };
const shots = process.env.SMOKE_SCREENSHOTS ?? join(root, 'smoke-screenshots');
/** Saves the screen when a check fails (uploaded with the CI screenshots). */
let failureShot = null;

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
 * The app's clock in this smoke: noon in Melbourne today, ticking from there. Steps backdate timings
 * by up to 4 hours (overstay, EXPIRED, segment alarm), and a timing closes at local midnight (owner
 * rule 11/12/2026), so on the real clock the smoke failed between 00:00 and about 04:05 AEDT
 * (handoff log 20/12/2026). SMOKE_REAL_CLOCK=1 keeps the real clock.
 */
function noonOffsetMs(now = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    .formatToParts(now).map((p) => [p.type, Number(p.value)]));
  return (12 * 3600 - (parts.hour * 3600 + parts.minute * 60 + parts.second)) * 1000;
}
const CLOCK_OFFSET = process.env.SMOKE_REAL_CLOCK === '1' ? 0 : noonOffsetMs();
/** The smoke's "now", as the app sees it. */
const appNow = () => Date.now() + CLOCK_OFFSET;
/** Gives a page the smoke's clock; call before anything else is added to the page. */
async function pinClock(p) {
  if (!CLOCK_OFFSET) return;
  await p.evaluateOnNewDocument((offset) => {
    const RealDate = Date;
    class SmokeDate extends RealDate {
      constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + offset); }
      static now() { return RealDate.now() + offset; }
    }
    globalThis.Date = SmokeDate;
    // GPS fixes are stamped by the browser on the real clock; move them onto the same clock.
    const geo = navigator.geolocation;
    if (!geo) return;
    const shift = (pos) => ({ coords: pos.coords, timestamp: pos.timestamp + offset, toJSON: () => ({ coords: pos.coords.toJSON?.() ?? pos.coords, timestamp: pos.timestamp + offset }) });
    const wrap = (ok) => (typeof ok === 'function' ? (pos) => ok(shift(pos)) : ok);
    const get = geo.getCurrentPosition.bind(geo), watch = geo.watchPosition.bind(geo);
    geo.getCurrentPosition = (ok, err, opts) => get(wrap(ok), err, opts);
    geo.watchPosition = (ok, err, opts) => watch(wrap(ok), err, opts);
  }, CLOCK_OFFSET);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const redactMapsKey = (message) => message.replace(/([?&]key=)[^&\s'"]+/g, '$1[redacted]');
let step = 0;
const log = (msg) => console.log(`  ✓ ${String(++step).padStart(2, '0')} ${msg}`);

// Exercise the app's Maps integration in CI without credentials or external tile services.
function googleMapsFixture() {
  class LatLngBounds {
    points = [];
    extend(point) { this.points.push(point); }
  }
  class Map {
    constructor(canvas, options) {
      this.canvas = canvas;
      this.center = options.center;
      this.setOptions(options);
    }
    setOptions({ gestureHandling, zoomControl }) {
      this.canvas.dataset.gestures = gestureHandling;
      if (zoomControl !== undefined) this.canvas.dataset.zoomControl = String(zoomControl);
    }
    fitBounds(bounds) { this.canvas.dataset.fittedPins = String(bounds.points.length); }
    addListener(event, callback) {
      if (event === 'dragstart') this.canvas.simulatePan = point => { callback(); this.center = point; };
      return { remove() {} };
    }
    getCenter() { return { toJSON: () => this.center }; }
    panTo(p) { this.center = p; this.canvas.dataset.centre = `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`; }
    getZoom() { return 17; }
    setZoom() {}
    setMapTypeId(type) { this.canvas.dataset.mapType = type; }
  }
  // Shapes (the patrol map's zones, segment lines and accuracy circle): counted on the canvas.
  const shape = (kind) => class {
    constructor(o) { this.map = null; this.setMap(o.map); if (o.radius !== undefined) this.setRadius(o.radius); }
    setMap(map) {
      const count = (m, d) => { if (m) m.canvas.dataset[kind] = String(Number(m.canvas.dataset[kind] ?? 0) + d); };
      count(this.map, -1);
      this.map = map;
      count(map, 1);
    }
    addListener() { return { remove() {} }; }
    setCenter() {}
    setRadius(r) { if (this.map) this.map.canvas.dataset.accuracyRadius = String(r); }
  };
  class Marker extends HTMLElement {
    constructor({ map, title, content }) {
      super();
      if (content) this.append(content);
      this.style.display = 'inline-block';
      this.setAttribute('role', 'button');
      this.setAttribute('aria-label', title);
      this.addEventListener('click', () => this.dispatchEvent(new Event('gmp-click')));
      this.map = map;
    }
    set map(map) {
      if (map) map.canvas.append(this);
      else this.remove();
    }
    set content(el) { this.replaceChildren(el); }
  }
  customElements.define('fixture-map-marker', Marker);
  window.google = { maps: { LatLngBounds, Polygon: shape('polygons'), Polyline: shape('polylines'), Circle: shape('circles'), importLibrary: async (name) => name === 'maps' ? { Map } : { AdvancedMarkerElement: Marker } } };
  window.plateWatchGoogleMapsReady();
}

async function makeFakeCamera(browser, dir) {
  const page = await browser.newPage();
  await page.setViewport({ width: 720, height: 1280 });
  await page.setContent(`<html><body style="margin:0;width:720px;height:1280px;background:linear-gradient(#3b4252,#20242c);display:flex;align-items:center;justify-content:center">
    <div style="width:440px;height:150px;background:#fff;border:6px solid #111;border-radius:14px;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:'DejaVu Sans Mono',monospace">
      <div style="font-size:88px;font-weight:700;letter-spacing:4px;color:#111;line-height:1;white-space:nowrap">ABC 123</div>
    </div></body></html>`);
  const png = await page.screenshot({ encoding: 'base64' });
  const luminance = await page.evaluate(async (encoded) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + encoded;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const {data} = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const y = new Uint8Array(canvas.width * canvas.height);
    for (let i = 0; i < y.length; i++) {
      y[i] = Math.round(16 + 0.257 * data[4*i] + 0.504 * data[4*i+1] + 0.098 * data[4*i+2]);
    }
    return Array.from(y);
  }, png);
  await page.close();
  const y4m = join(dir, 'plate.y4m');
  const frame = Buffer.concat([Buffer.from('FRAME\n'), Buffer.from(luminance), Buffer.alloc(720*1280/2, 128)]);
  await writeFile(y4m, Buffer.concat([Buffer.from('YUV4MPEG2 W720 H1280 F10:1 Ip A1:1 C420jpeg\n'), ...Array(20).fill(frame)]));
  return y4m;
}

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'platewatch-smoke-'));
  const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'pipe' });
  const cleanup = () => server.kill('SIGTERM');
  process.on('exit', cleanup);

  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(ORIGIN)).ok) break;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }

  const executablePath = await findChrome();
  const pre = await puppeteer.launch({ executablePath, args: ['--no-sandbox'] });
  const y4m = await makeFakeCamera(pre, dir);
  await pre.close();

  const browser = await puppeteer.launch({
    executablePath,
    args: [
      '--no-sandbox',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${y4m}`,
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  const ctx = browser.defaultBrowserContext();
  await ctx.overridePermissions(ORIGIN, ['geolocation', 'camera']);
  const page = await browser.newPage();
  await pinClock(page);
  await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.setGeolocation(GPS);
  await page.emulateTimezone('Australia/Melbourne');
  // Exercise map requests and failure recovery without relying on an external tile server.
  let mapTilesAvailable = true;
  let googleMapsAvailable = true;
  const problems = [];
  const cdp = await page.createCDPSession();
  await cdp.send('Fetch.enable', { patterns: [
    { urlPattern: 'https://tile.openstreetmap.org/*' },
    { urlPattern: 'https://maps.googleapis.com/maps/api/js?*' },
  ] });
  cdp.on('Fetch.requestPaused', ({ requestId, request }) => {
    const sdk = request.url.startsWith('https://maps.googleapis.com/');
    const body = sdk ? (googleMapsAvailable ? `(${googleMapsFixture})();` : 'window.gm_authFailure();') : mapTilesAvailable
      ? '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#ebeddc"/><path d="M0 128 H256 M128 0 V256" stroke="white" stroke-width="12"/></svg>'
      : 'Unavailable';
    void cdp.send('Fetch.fulfillRequest', {
      requestId,
      responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: sdk ? 'application/javascript' : 'image/svg+xml' }, { name: 'Cache-Control', value: 'no-store' }],
      body: Buffer.from(body).toString('base64'),
    }).catch((error) => {
      // Navigation can cancel a paused request before Chrome accepts the response.
      if (!error.message.includes('Invalid InterceptionId')) problems.push(redactMapsKey(error.message));
    });
  });

  page.on('console', (m) => {
    const t = redactMapsKey(m.text());
    if (m.type() === 'error' || /Content Security Policy|Refused to/i.test(t)) problems.push(`[console.${m.type()}] ${t}`);
  });
  page.on('pageerror', (e) => problems.push(`[pageerror] ${redactMapsKey(e.message)}`));
  await page.evaluateOnNewDocument(() => {
    // The fake camera has no zoom. Simulate a 1×–8× lens so the zoom controls are exercised;
    // the zoom actually applied is recorded on window.__zoom.
    const caps = MediaStreamTrack.prototype.getCapabilities;
    const apply = MediaStreamTrack.prototype.applyConstraints;
    window.__zoom = 1;
    MediaStreamTrack.prototype.getCapabilities = function () {
      return { ...caps.call(this), zoom: { min: 1, max: 8, step: 0.1 } };
    };
    MediaStreamTrack.prototype.applyConstraints = function (c) {
      const z = c?.advanced?.find((set) => 'zoom' in set)?.zoom;
      if (z !== undefined) {
        window.__zoom = z;
        return Promise.resolve();
      }
      return apply.call(this, c);
    };
  });
  await page.evaluateOnNewDocument(() => {
    document.addEventListener('securitypolicyviolation', (e) =>
      console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`),
    );
  });

  const shot = async (name) => {
    await import('node:fs').then((fs) => fs.mkdirSync(shots, { recursive: true }));
    await page.screenshot({ path: join(shots, `${String(step).padStart(2, '0')}-${name}.png`) });
  };
  failureShot = () => shot('failure');
  const click = async (text) => {
    const el = await page.waitForSelector(`::-p-text(${text})`, { visible: true, timeout: 15000 });
    // Clear of the fixed header and footer, which would take the tap.
    await el.evaluate((n) => n.scrollIntoView({ block: 'center' }));
    await el.click();
    await sleep(150);
  };
  const type = async (selector, value) => {
    await page.waitForSelector(selector, { visible: true });
    await page.click(selector, { count: 3 });
    await page.type(selector, value);
  };
  const waitText = (text, timeout = 30000) => page.waitForSelector(`::-p-text(${text})`, { visible: true, timeout });
  /**
   * Owner 11/12/2026: messages that need no action go to the bell's list, not the screen. Waits for a
   * new entry (since the last waitNotice) holding the text; returns its tone.
   */
  let lastNotice = 0;
  // Messages are kept over a page load (owner 31/12/2026): one from before it is not a new one.
  page.on('load', () => { lastNotice = 0; });
  await page.evaluateOnNewDocument(() => {
    try { window.__noticesAtLoad = Math.max(0, ...(JSON.parse(localStorage.getItem('platewatch.notices.v1'))?.list ?? []).map((n) => n.id)); } catch { window.__noticesAtLoad = 0; }
  });
  const waitNotice = async (text, timeout = 30000) => {
    const handle = await page.waitForFunction((t, after) => [...document.querySelectorAll('[data-testid=notice-log] li')]
      .find((li) => Number(li.dataset.id) > Math.max(after, window.__noticesAtLoad ?? 0) && li.textContent.includes(t)), { timeout }, text, lastNotice)
      .catch(async (e) => { throw new Error(`notice "${text}" not found after #${lastNotice}; log: ${await page.$eval('[data-testid=notice-log]', (el) => [...el.children].slice(0, 5).map((li) => `#${li.dataset.id} ${li.textContent}`).join(' | ')).catch(() => 'none')} (${e.message})`); });
    const { id, tone } = await handle.evaluate((li) => ({ id: Number(li.dataset.id), tone: li.dataset.tone }));
    lastNotice = id;
    return tone;
  };
  /** Owner 11/12/2026: areas are picked from Home's PEA / RPA menus ('' = Unassigned). */
  const pickArea = async (value, menu = 'pea') => {
    await page.waitForSelector(`[data-testid=home-menu-button][data-menu=${menu}]`, { visible: true });
    if (!(await page.$(`[data-testid=home-menu][data-menu=${menu}]`))) await page.click(`[data-testid=home-menu-button][data-menu=${menu}]`);
    await page.click(`[data-testid=home-menu][data-menu=${menu}] [data-testid=area-option][data-value="${value}"]`);
    await page.waitForSelector(`[data-testid=home-menu][data-menu=${menu}]`, { hidden: true });
  };
  /** Opens Home's Filter menu (search fields and Show only). */
  const openFilter = async () => {
    if (!(await page.$('[data-testid=home-menu][data-menu=filter]'))) await page.click('[data-testid=home-menu-button][data-menu=filter]');
    await page.waitForSelector('[data-testid=home-menu][data-menu=filter]', { visible: true });
  };
  /**
   * Owner 09/12/2026 ("tested in dark mode?"): in the low-light theme, and in light, every text in
   * `selector` meets WCAG contrast against what is behind it (4.5:1; 3:1 for large text), icons
   * against 3:1. Colours are read through a canvas, so oklch and color-mix resolve like the page.
   */
  /** The button is on the first screen of the page: visible without scrolling. */
  const inView = async (selector) => {
    await page.waitForSelector(selector, { visible: true, timeout: 20000 });
    const at = await page.$eval(selector, (el) => { const r = el.getBoundingClientRect(); return { y: scrollY, top: r.top, bottom: r.bottom, height: innerHeight }; });
    if (at.y > 1 || at.top < 0 || at.bottom > at.height) throw new Error(`${selector} is not in view without scrolling: ${JSON.stringify(at)}`);
  };
  /** The newest scan record of a plate. */
  const latestScan = (plate) => page.evaluate((p) => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      e.target.result.transaction('scans').objectStore('scans').getAll().onsuccess = (ev) =>
        res(ev.target.result.filter((x) => x.plate === p).sort((x, y) => y.createdAt - x.createdAt).map((x) => ({ id: x.id, outcome: x.outcome }))[0]);
    };
  }), plate);
  /** The vehicle tags on this handset, written as a sync from another handset would. */
  const flagStore = (op, value) => page.evaluate(({ op, value }) => new Promise((res, rej) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction('flags', 'readwrite');
      const req = tx.objectStore('flags')[op](value);
      tx.oncomplete = () => res(req.result);
      tx.onerror = () => rej(tx.error);
    };
  }), { op, value });
  const putTag = (tag) => flagStore('put', tag);
  const tagOf = (key) => flagStore('get', key);
  const dropTag = (key) => flagStore('delete', key);
  const checkContrast = async (selector, name) => {
    for (const theme of ['light', 'dark']) {
      await page.evaluate((t) => { const r = document.documentElement; if (t === 'dark') r.dataset.theme = 'dark'; else delete r.dataset.theme; }, theme);
      // A theme switch starts colour transitions (buttons: 120 ms). Read the colours only once they
      // have finished: a fixed 80 ms sleep read the snooze button mid-transition on CI (1.98:1).
      await sleep(30);
      await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished.catch(() => {}))));
      const fails = await page.$$eval(selector, (roots) => {
        const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
        const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
        const over = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3])).concat(1);
        const bgOf = (el) => {
          const layers = [];
          for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) { layers.push(c); if (c[3] >= 1) break; } }
          return layers.reduceRight((under, top) => over(top, under), [255, 255, 255, 1]);
        };
        const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
        const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
        const out = [];
        for (const root of roots) for (const el of [root, ...root.querySelectorAll('*')]) {
          const cs = getComputedStyle(el);
          if (cs.visibility === 'hidden' || cs.display === 'none' || !el.getClientRects().length) continue;
          const svg = el.tagName.toLowerCase() === 'svg';
          const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
          if (!svg && !text) continue;
          const bg = bgOf(el);
          const fg = over(rgba(svg ? (cs.stroke !== 'none' ? cs.stroke : cs.color) : cs.color), bg);
          const size = parseFloat(cs.fontSize), bold = Number(cs.fontWeight) >= 700;
          const need = svg || size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
          const r = ratio(fg, bg);
          if (r < need) out.push(`${svg ? 'icon' : `"${text.slice(0, 30)}"`} ${r.toFixed(2)}:1 < ${need}`);
        }
        return out;
      });
      if (fails.length) throw new Error(`${name} contrast in ${theme} theme: ${fails.join('; ')}`);
      if (theme === 'dark') {
        await page.$eval(selector, (el) => el.scrollIntoView({ block: 'center' }));
        await shot(`${name}-dark`);
      }
    }
    await page.evaluate(() => { delete document.documentElement.dataset.theme; });
  };
  /** WF-S30 rev B: no payment provider in the standalone build → PAYMENT API OFFLINE; open the manual check (30g). */
  const openManualCheck = async (timeout = 20000) => {
    await page.waitForSelector('[data-testid=payment-lookup][data-state=unchecked]', { visible: true, timeout });
    await page.click('[data-testid=pay-manual-open]');
    await page.waitForSelector('[data-testid=payment-check-form]', { visible: true });
  };

  console.log('PlateWatch smoke test');
  await page.goto(ORIGIN, { waitUntil: 'networkidle0' });
  await waitText('No lists yet');
  log('empty state shown when no list exists');
  await shot('empty');

  // Allow list
  // Owner 24/12/2026: lists are on their own page; with none, a scan can still start with no list.
  await page.waitForSelector('[data-testid=scan-no-list]', { visible: true });
  await page.click('[data-testid=overview-add-list]');
  await page.waitForFunction(() => location.hash === '#/lists');
  await click('Create list');
  await click('Allow list');
  await type('#name', 'Zone 12 residents');
  // Permits follow the permit structure: number (types), council, dates, registered address, vehicle.
  const setValue = (sel, v) => page.$eval(sel, (el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  const fillPermit = async (plate, number, streetNumber) => {
    await type('#allow-plate', plate);
    await type('#allow-permit', number);
    await type('#allow-council', 'com');
    await setValue('#allow-from', '2026-01-01');
    await setValue('#allow-to', '2027-12-31');
    await type('#allow-street-number', streetNumber);
    await type('#allow-street', 'Smith Street');
    await page.select('#allow-registrationType', 'private');
    await type('#allow-make', 'Toyota');
    await page.select('#allow-bodyType', 'sedan');
    await type('#allow-colour', 'White');
  };
  await fillPermit('RES001', 'RSP-2026-0001', '12');
  await click('Add to list');
  // A permit typed but not yet added must still be saved with the list.
  await fillPermit('RES002', 'RSP-2026-0002', '14');
  await click('Save list');
  await waitText('Allowed plates (2)');
  log('allow list saved, including a permit typed but not yet added');

  const listUrl = page.url();
  const csv = join(dir, 'synthetic-rpp.csv');
  const longPermit = 'TEST/0123456789012345678901234567890123456789/2026';
  const address = '501 Synthetic Long Street, Test Suburb VIC 3000';
  await writeFile(csv, [
    'list_name,plate,permit_no,council,valid_from,valid_to,parking_area,street_number,street,label,office_ref',
    `Synthetic RPP Zone 24,ZXQ241,${longPermit},com,2026-01-01,2027-12-31,24,501,"Synthetic Long Street, Test Suburb VIC 3000",Resident concession,A1`,
    '',
  ].join('\n'));
  await page.goto(`${ORIGIN}/#/import`);
  await page.waitForSelector('[data-testid=import-file]');
  await (await page.$('[data-testid=import-file]')).uploadFile(csv);
  await page.waitForSelector('[data-testid=import-save]:not([disabled])', { visible: true });
  // Owner 28/12/2026: a column PlateWatch does not know is named, never dropped in silence.
  if (!(await page.$eval('[data-testid=import-unused]', (e) => e.innerText)).includes('office_ref')) throw new Error('an unknown CSV column is not reported');
  if (process.env.IMPORT_SHOT) await page.screenshot({ path: process.env.IMPORT_SHOT, fullPage: true });
  await page.click('[data-testid=import-save]');
  await waitText('Zone 12 residents');
  if (await page.$('[aria-label="Scan Synthetic RPP Zone 24"]')) throw new Error('RPA allow list visible without a filter');
  // Owner, 2026-12-07: no RPA pills on Home; an RPA is found by search.
  await type('[data-testid=list-search]', 'RPA 24');
  await page.waitForSelector('[aria-label="Scan Synthetic RPP Zone 24"]', { visible: true });
  if (await page.$('[aria-label="Scan Zone 12 residents"]')) throw new Error('RPA search returned an unrelated allow list');
  await click('Synthetic RPP Zone 24');
  await page.waitForSelector('[data-testid=system-tag]', { visible: true });
  await page.setViewport({ width: 320, height: 700, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.waitForFunction(() => document.documentElement.clientWidth === 320);
  await page.locator('[data-testid=permit-preview]').click();
  const details = '[data-testid=permit-details][open]';
  await page.waitForSelector(details, { visible: true });
  const permit = await page.$eval(details, (dialog) => ({
    text: dialog.innerText,
    scrollWidth: dialog.scrollWidth,
    clientWidth: dialog.clientWidth,
    insideViewport: dialog.getBoundingClientRect().bottom <= window.innerHeight + 1,
  }));
  for (const value of ['ZXQ241', longPermit, '24', address, 'Resident concession']) {
    if (!permit.text.includes(value)) throw new Error(`Missing permit detail: ${value}`);
  }
  if (permit.scrollWidth > permit.clientWidth + 1 || !permit.insideViewport) throw new Error('Permit details overflow the handset');
  await page.click('[aria-label="Close permit details"]');
  await page.waitForSelector(details, { hidden: true });
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'permit-preview');
  await page.keyboard.press('Enter');
  await page.waitForSelector(details, { visible: true });
  await page.keyboard.press('Escape');
  await page.waitForSelector(details, { hidden: true });
  await page.locator('[data-testid=permit-preview]').click();
  await page.waitForSelector(details, { visible: true });
  await page.evaluate(() => {
    let active = true;
    window.EnforcementMAPS = {
      liveAlerts: async () => ({ own: [], branch_code1: active ? [{
        id: 'synthetic-permit-interrupt', kind: 'code1', status: 'active',
        officerNumber: '9001', officerName: 'Demo Officer', raisedAt: Date.now(),
      }] : [] }),
      receiveCode1: async () => { active = false; },
    };
  });
  await page.waitForSelector('[data-testid=code1-received]', { visible: true, timeout: 15000 });
  await page.waitForSelector(details, { hidden: true });
  await page.locator('[data-testid=code1-received]').click();
  await page.waitForSelector('[data-testid=code1-branch-banner]', { hidden: true, timeout: 15000 });
  await page.evaluate(() => { delete window.EnforcementMAPS; });
  await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  log('permit preview fits at 320 px and closes by touch, keyboard or a Code 1 interruption');
  await click('Scan number plate');
  // WS3 3.1 (26g.4): Check is disabled while blocked, with the reason; Dismiss aborts to the next scan.
  await page.waitForSelector('[data-testid=shutter]:not([disabled])');
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  await page.click('[data-testid=plate-input]', { count: 3 });
  await page.keyboard.press('Backspace');
  await page.waitForSelector('[data-testid=check][disabled]');
  await page.waitForSelector('[data-testid=check-blocked]', { visible: true });
  await page.click('[data-testid=dismiss]');
  await page.waitForSelector('[data-testid=shutter]:not([disabled])', { timeout: 15000 });
  log('confirm screen: Check disabled with the reason while the plate is invalid; Dismiss returns to the camera');
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  // Field test 15/12/2026: the capture opens full size from the confirm screen.
  await page.click('[data-testid=open-full-frame]');
  await page.waitForSelector('[data-testid=evidence-viewer][open]', { visible: true });
  await page.waitForFunction(() => document.querySelector('[data-testid=evidence-viewer][open] img')?.naturalWidth > 0);
  await page.click('[data-testid=close-evidence-viewer]');
  await page.waitForSelector('[data-testid=evidence-viewer][open]', { hidden: true });
  log('confirm screen: the capture opens as a full photo and closes back to the plate');
  await type('[data-testid=plate-input]', 'ZXQ241');
  await page.click('[data-testid=check]');
  const allowResult = await page.waitForSelector('[data-testid=result-allow]');
  const allowText = await allowResult.evaluate((el) => el.innerText);
  if (!/on allow list/i.test(allowText) || !allowText.includes(longPermit) || allowText.length > 130) throw new Error('Allow list result should show a compact status and the permit number');
  await page.goto(listUrl);
  log('allow-list scan shows a compact result with the permit reference');
  // Field test 18/12/2026: manual entry was 4 screens per plate. Now the plate box opens with no
  // Retake, Enter checks, and a result needing nothing moves straight on to the next manual entry.
  await click('Scan number plate');
  await page.waitForSelector('[data-testid=manual-entry]:not([disabled])');
  await page.click('[data-testid=manual-entry]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  {
    const head = await page.$eval('[data-testid=manual-count]', (e) => e.textContent.trim());
    if (head !== 'Entry 1') throw new Error(`manual entry count: ${head}`);
    if (await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => /Retake/.test(b.textContent)))) throw new Error('manual entry should not offer Retake');
    if (!(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'plate-input'))) throw new Error('manual entry should focus the plate box');
  }
  await page.keyboard.type('ZXQ241');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-testid=advance-countdown]', { visible: true, timeout: 15000 });
  if (await page.$eval('[data-testid=advance-countdown]', (e) => e.textContent.trim()) !== 'Next plate now') throw new Error('manual photo result should offer the next plate');
  await shot('manual-entry-advance');
  // No tap: the camera comes back by itself. The next photo (with its time and GPS) is taken only
  // when the officer, at the next vehicle, presses Manual (Codex P2 on PR #111).
  await page.waitForSelector('[data-testid=manual-entry]:not([disabled])', { visible: true, timeout: 8000 });
  if (await page.$('[data-testid=manual-count]')) throw new Error('the next photo should wait for Manual');
  await page.click('[data-testid=manual-entry]');
  await page.waitForFunction(() => document.querySelector('[data-testid=manual-count]')?.textContent.trim() === 'Entry 2', { timeout: 60000 });
  if (!(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'plate-input'))) throw new Error('next manual entry should focus the plate box');
  await shot('manual-entry');
  await page.keyboard.type('QWE987');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-testid=advance-stay]', { visible: true, timeout: 5000 });
  await page.click('[data-testid=advance-stay]');
  await sleep(3000);
  if (!(await page.$('[data-testid=advance-stay], [data-testid=next-scan]'))) throw new Error('Stay should keep the manual result open');
  const nextLabel = await page.$eval('[data-testid=next-scan]', (e) => e.textContent.replace(/\s+/g, ' ').trim());
  if (nextLabel !== 'Next scan') throw new Error(`manual photo result button: ${nextLabel}`);
  await page.click('[data-testid=next-scan]');
  await page.waitForSelector('[data-testid=manual-entry]:not([disabled])', { visible: true, timeout: 15000 });
  await page.click('[data-testid=manual-entry]');
  await page.waitForFunction(() => document.querySelector('[data-testid=manual-count]')?.textContent.trim() === 'Entry 3', { timeout: 60000 });
  // Leaving Scan during the countdown stops it (Codex P2 on PR #111).
  await page.keyboard.type('ZXQ241');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-testid=advance-countdown]', { visible: true, timeout: 15000 });
  const listHash = new URL(listUrl).hash;
  await page.evaluate((h) => { location.hash = h; }, listHash);
  await sleep(4000);
  if (await page.evaluate(() => location.hash) !== listHash || await page.$('[data-testid=plate-input], [data-testid=manual-count]')) throw new Error('the countdown should stop when Scan is left');
  await page.goto(listUrl);
  log('manual entry: Enter checks, a result needing nothing returns to the camera by itself, Stay holds it, leaving Scan stops it');
  // With no camera, a typed entry opens the next typed entry by itself; leaving Scan stops that
  // countdown, and no entry or keyboard opens over the next screen (Codex P2 on PR #111).
  await page.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no camera', 'NotFoundError')); });
  await click('Scan number plate');
  await page.waitForSelector('[data-testid=typed-capture]', { visible: true, timeout: 15000 });
  await page.click('[data-testid=typed-capture]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 15000 });
  await page.keyboard.type('ZXQ241');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-testid=advance-countdown]', { visible: true, timeout: 15000 });
  if (await page.$eval('[data-testid=advance-countdown]', (e) => e.textContent.trim()) !== 'Next entry now') throw new Error('typed result should offer the next entry');
  await page.waitForFunction(() => document.querySelector('[data-testid=manual-count]')?.textContent.trim() === 'Entry 2', { timeout: 8000 });
  const advances = () => page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('platewatch-diagnostics');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const all = open.result.transaction('events').objectStore('events').getAll();
      all.onsuccess = () => resolve(all.result.filter((e) => e.kind === 'review_advanced').length);
      all.onerror = () => reject(all.error);
    };
  }));
  await page.keyboard.type('QWE987');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-testid=advance-countdown]', { visible: true, timeout: 15000 });
  const advancedBefore = await advances();
  await page.evaluate((h) => { location.hash = h; }, listHash);
  await sleep(4000);
  if (await page.evaluate(() => location.hash) !== listHash || await page.$('[data-testid=plate-input], [data-testid=manual-count]')) throw new Error('leaving Scan should stop the typed entry countdown');
  if (await advances() !== advancedBefore) throw new Error('the left Scan view still moved on to the next typed entry');
  await page.goto(listUrl);
  await page.reload();
  log('typed entry: the next entry opens by itself; leaving Scan stops it');
  // In the APK the PatrolCamera plugin is present: with no camera, the next typed entry must still
  // open, not go back to the camera (Codex P2 on PR #111). A fake PatrolCamera stands in for it.
  {
    const p3 = await browser.newPage();
    await pinClock(p3);
    await p3.setViewport({ width: 412, height: 915, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await p3.setGeolocation(GPS);
    p3.on('pageerror', (e) => problems.push(`typed page: ${e.message}`));
    await p3.evaluateOnNewDocument(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no camera', 'NotFoundError'));
      const methods = ['start', 'stop', 'alert', 'release', 'readText', 'deviceStatus', 'permissionHealth', 'openAppSettings', 'showAlert', 'closeAlert', 'showConfirm', 'hidePanel', 'showPanel', 'removeListener'];
      let n = 0;
      window.Capacitor = {
        PluginHeaders: [{ name: 'PatrolCamera', methods: [...methods.map((name) => ({ name, rtype: 'promise' })), { name: 'addListener', rtype: 'callback' }] }],
        nativePromise: async (_plugin, method) => {
          if (method === 'deviceStatus') return { battery: 0.9, charging: false, batteryTemperature: 30, thermal: 0 };
          if (method === 'readText') throw new Error('no native OCR in the smoke test');
          return undefined;
        },
        nativeCallback: () => String(++n),
      };
    });
    await p3.goto(listUrl.replace('#/list/', '#/scan/'));
    await p3.waitForSelector('[data-testid=typed-capture]', { visible: true, timeout: 20000 });
    await p3.click('[data-testid=typed-capture]');
    await p3.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 15000 });
    await p3.type('[data-testid=plate-input]', 'ZXQ241');
    await p3.keyboard.press('Enter');
    await p3.waitForSelector('[data-testid=advance-countdown]', { visible: true, timeout: 15000 });
    await p3.waitForFunction(() => document.querySelector('[data-testid=manual-count]')?.textContent.trim() === 'Entry 2', { timeout: 8000 })
      .catch(() => { throw new Error('with PatrolCamera present, the next typed entry should open by itself'); });
    await p3.close();
  }
  log('typed entry in the APK (PatrolCamera present, no camera): the next entry opens by itself');

  // Create and patrol a non-timed permit zone from the normal list picker.
  await page.goto(`${ORIGIN}/#/new`);
  await click('Non-timed permit zone');
  // Owner 09/12/2026: a new street segment is named from the segment (read only, grey until complete).
  if (!(await page.$eval('#name', (el) => el.readOnly && el.value === ''))) throw new Error('segment name should start empty and read only');
  await type('#street', 'Smith St');
  await type('#from', 'Johnston Street');
  await type('#to', 'Gertrude Street');
  {
    const name = await page.$eval('[data-testid=segment-name]', (el) => [el.value, el.dataset.complete].join('|'));
    if (name !== 'SMITH ST, johnston st & gertrude st|true') throw new Error(`segment name: ${name}`);
  }
  await type('#councilCode', 'com');
  await type('#rpa', '12');
  await click('Save list');
  await waitText('Permit zone segment');
  const permitZoneUrl = page.url();
  await click('Scan number plate');
  // Owner 15/12/2026: a valid permit that applies here is recorded with no permit pop-up. With no
  // permit on record, the officer photographs the displayed permit: read on the device, checked, added.
  const permitPhoto = join(await mkdtemp(join(tmpdir(), 'platewatch-permit-')), 'permit.png');
  await writeFile(permitPhoto, Buffer.from(await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1400;
    c.height = 900;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#000';
    g.font = 'bold 72px sans-serif';
    ['RESIDENT PARKING PERMIT', 'RPA-2026-0777', 'AREA 12', 'REGO XYZ777', 'VALID TO 31/12/2027'].forEach((line, i) => g.fillText(line, 60, 130 + i * 160));
    return c.toDataURL('image/png').split(',')[1];
  }), 'base64'));
  let warnedAt = 0;
  for (const plate of ['RES001', 'XYZ777', 'QQQ111', 'QQQ222', 'QQQ222']) {
    await page.waitForSelector('[data-testid=shutter]:not([disabled])');
    await page.click('[data-testid=shutter]');
    await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
    await type('[data-testid=plate-input]', plate);
    if (plate.startsWith('QQQ')) await page.evaluate(() => {
      window.EnforcementMAPS = { handoffVersions: ['1.2'], startInfringement: async () => ({ status: 'cancelled' }) };
    });
    await page.click('[data-testid=check]');
    if (plate === 'RES001') {
      await page.waitForSelector('[data-testid=result-exempt]');
      if (await page.$('[data-testid=permit-sheet]')) throw new Error('a valid permit that applies here should not open the permit pop-up');
      await page.click('[data-testid=next-scan]');
    } else if (plate === 'XYZ777') {
      await page.waitForSelector('[data-testid=result-zone-unconfirmed]');
      // No EnforcementMAPS host in the development build: Add displayed permit only, no Issue (IR-3).
      if (await page.$('[data-testid=issue-infringement]')) throw new Error('Issue offered without an infringement host');
      // A previous cancelled wizard is not an issued infringement.
      await page.evaluate(() => new Promise((resolve, reject) => {
        indexedDB.open('platewatch').onsuccess = e => {
          const tx = e.target.result.transaction('scans', 'readwrite');
          const store = tx.objectStore('scans');
          store.getAll().onsuccess = ev => {
            const scan = ev.target.result.find(x => x.plate === 'XYZ777' && x.outcome === 'permit_unconfirmed');
            if (!scan) return reject(new Error('Missing permit-zone sighting'));
            store.put({ ...scan, infringement: { status: 'cancelled', number: '12345260101001000017', offenceCode: '728' } });
          };
          tx.oncomplete = () => resolve();
        };
      }));
      await page.click('[data-testid=field-permit-add]');
      await page.waitForSelector('[data-testid=field-permit-sheet]', { visible: true });
      await (await page.$('[data-testid=fp-photo]')).uploadFile(permitPhoto);
      await page.waitForSelector('[data-testid=fp-auto-permitNo]', { visible: true, timeout: 120000 });
      const form = await page.evaluate(() => ({
        no: document.querySelector('[data-testid=fp-number]').value,
        to: document.querySelector('[data-testid=fp-to]').value,
        area: document.querySelector('[data-testid=fp-area]').value,
        plate: document.querySelector('[data-testid=fp-plate-check]')?.dataset.result,
        preview: document.querySelector('[data-testid=fp-preview-result]')?.dataset.result,
      }));
      if (form.no !== 'RPA-2026-0777' || form.to !== '2027-12-31' || form.area !== '12' || form.plate !== 'match' || form.preview !== 'applies')
        throw new Error(`permit read from the photo: ${JSON.stringify(form)}`);
      await shot('field-permit');
      await page.click('[data-testid=fp-save]');
      await page.waitForSelector('[data-testid=result-exempt]', { timeout: 20000 });
      const tag = await page.evaluate(() => new Promise((res) => {
        indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('flags').objectStore('flags').get('XYZ777').onsuccess = (ev) => res(ev.target.result); };
      }));
      if (tag?.kind !== 'permit' || tag.source !== 'manual' || tag.permit?.number !== 'RPA-2026-0777' || tag.permit?.expires !== '2027-12-31' || tag.where?.rpa !== '12')
        throw new Error(`permit added at the vehicle not kept as a tag: ${JSON.stringify(tag)}`);
      await page.click('[data-testid=next-scan]');
    } else if (plate === 'QQQ111') {
      await page.waitForSelector('[data-testid=result-zone-unconfirmed]');
      await page.waitForSelector('[data-testid=field-permit-add]', { visible: true });
      // Owner 15/12/2026: dismiss the 728 alert. No officer number yet: a warning cannot be recorded.
      await page.click('[data-testid=dismiss-permit-zone]');
      await page.waitForSelector('[data-testid=dismiss-sheet]', { visible: true });
      if (await page.$('[data-testid=dismiss-permit_displayed]')) throw new Error('728 dismissal offered a permit reason (added at the vehicle instead)');
      if (!(await page.$eval('[data-testid=dismiss-warning]', (b) => b.disabled))) throw new Error('Official warning enabled without an officer number');
      await page.click('[data-testid=dismiss-driver_returned]');
      await page.waitForSelector('[data-testid=alert-dismissed]', { visible: true });
      if (await page.$('[data-testid=issue-infringement]')) throw new Error('Dismissed 728 still offers issuance');
      const drtv = await page.$eval('[data-testid=alert-dismissed]', (e) => e.textContent.replace(/\s+/g, ' '));
      if (!/DRTV/.test(drtv) || !/728 not issued/.test(drtv)) throw new Error(`DRTV banner: ${drtv}`);
      await page.click('[data-testid=next-scan]');
    } else if (!warnedAt) {
      // An official warning with the officer number from the host; saved to the vehicle's history.
      await page.waitForSelector('[data-testid=result-zone-unconfirmed]');
      await page.evaluate(() => { window.EnforcementMAPS.officerNumber = '9001'; });
      await page.click('[data-testid=dismiss-permit-zone]');
      await page.waitForSelector('[data-testid=dismiss-warning]:not([disabled])', { visible: true });
      await page.click('[data-testid=dismiss-warning]');
      await page.waitForSelector('[data-testid=alert-dismissed]', { visible: true });
      if (await page.$('[data-testid=issue-infringement]')) throw new Error('Dismissed 728 still offers issuance');
      const warned = await page.$eval('[data-testid=alert-dismissed]', (e) => e.textContent.replace(/\s+/g, ' '));
      if (!/Official warning/.test(warned) || !/728 warning recorded · officer 9001/.test(warned)) throw new Error(`warning banner: ${warned}`);
      await page.evaluate(() => { delete window.EnforcementMAPS; });
      warnedAt = Date.now();
      await page.click('[data-testid=next-scan]');
    } else {
      await page.waitForSelector('[data-testid=issue-infringement]', { visible: true });
      await page.evaluate(() => { delete window.EnforcementMAPS; });
      // The next scan of that vehicle shows the warning on record.
      await page.waitForSelector('[data-testid=prior-warnings]', { visible: true });
      const prior = await page.$eval('[data-testid=prior-warnings]', (e) => e.textContent.replace(/\s+/g, ' '));
      if (!/Previous official warning/.test(prior) || !/Official warning · 728 · \d{2}\/\d{2}\/\d{4}/.test(prior)) throw new Error(`prior warning: ${prior}`);
      await page.click('[data-testid=next-scan]');
    }
  }
  // The steps from here to the hot list add kerbs, scans and permits of their own; `dropAdded` takes
  // them out again, so the steps after see the records they always have.
  const readAdded = () => page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('platewatch');
    open.onsuccess = () => {
      const names = ['lists', 'scans', 'observations', 'outbox'];
      const tx = open.result.transaction(names);
      const keys = {};
      let allow = [];
      for (const n of names) tx.objectStore(n).getAllKeys().onsuccess = (e) => { keys[n] = e.target.result; };
      tx.objectStore('lists').getAll().onsuccess = (e) => { allow = e.target.result.filter((l) => l.type === 'allow'); };
      tx.oncomplete = () => { open.result.close(); resolve({ keys, allow }); };
      tx.onerror = () => reject(tx.error);
    };
  }));
  const storedBefore = await readAdded();
  const dropAdded = () => page.evaluate(({ keys, allow }) => new Promise((resolve, reject) => {
    const open = indexedDB.open('platewatch');
    open.onsuccess = () => {
      const tx = open.result.transaction(Object.keys(keys), 'readwrite');
      for (const [n, kept] of Object.entries(keys)) {
        const store = tx.objectStore(n);
        store.getAllKeys().onsuccess = (e) => { for (const k of e.target.result) if (!kept.includes(k)) store.delete(k); };
      }
      for (const l of allow) tx.objectStore('lists').put(l);
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
  }), storedBefore);
  // Owner 27/12/2026: a visitor permit displayed clears the 728 flag in one tap; the read is kept.
  await page.waitForSelector('[data-testid=shutter]:not([disabled])');
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  await type('[data-testid=plate-input]', 'QQQ333');
  await page.click('[data-testid=check]');
  await page.waitForSelector('[data-testid=visitor-permit]', { visible: true });
  await shot('visitor-permit');
  await page.click('[data-testid=visitor-permit]');
  await page.waitForSelector('[data-testid=visitor-permit]', { hidden: true });
  await page.waitForFunction(() => /Visitor permit displayed.*tagged for this area/s.test(document.querySelector('[data-testid=alert-dismissed]')?.textContent ?? ''));
  // Owner 29/12/2026: the plate is tagged. Its permit's expiry can be added, and its next 728 here says to
  // check for the permit; when there is none the tag goes and the 728 stands.
  await page.click('[data-testid=visitor-details]');
  await page.waitForSelector('[data-testid=visitor-form]', { visible: true });
  await page.click('[data-testid=visitor-save]');
  await page.waitForFunction(() => /Enter the expiry date/.test(document.querySelector('[data-testid=visitor-form]')?.textContent ?? ''));
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid=visitor-expires]');
    el.value = `${new Date().getFullYear() + 1}-06-30`;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await shot('visitor-expiry');
  await page.click('[data-testid=visitor-save]');
  await page.waitForFunction(() => /Permit expires 30\/06\//.test(document.querySelector('[data-testid=visitor-details]')?.textContent ?? ''));
  await shot('visitor-tagged');
  await page.click('[data-testid=next-scan]');
  await page.waitForSelector('[data-testid=shutter]:not([disabled])');
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  await type('[data-testid=plate-input]', 'QQQ333');
  await page.click('[data-testid=check]');
  await page.waitForFunction(() => /Visitor permit seen here .* check for one today/.test(document.querySelector('[data-testid=zone-check]')?.textContent ?? ''));
  await shot('visitor-prompt');
  // Review on #207: another handset's emergency tag takes its place while the prompt is up. The old
  // answer does not remove it: the new tag is asked about instead.
  await putTag({ key: 'QQQ333', plate: 'QQQ333', kind: 'emergency', createdAt: Date.now(), sourceScanId: 'other', confirmedDay: '2026-01-01' });
  await page.click('[data-testid=zone-tag-remove]');
  await page.waitForFunction(() => /Known police/.test(document.querySelector('[data-testid=zone-check]')?.textContent ?? ''), { timeout: 10000 });
  if ((await tagOf('QQQ333'))?.kind !== 'emergency') throw new Error('a replacement tag was removed by the answer to the old one');
  await page.waitForSelector('[data-testid=zone-tag-remove]:not([disabled])');
  await page.click('[data-testid=zone-tag-remove]');
  await page.waitForSelector('[data-testid=zone-tag-remove]', { hidden: true });
  await page.waitForFunction(() => /No valid permit on record/.test(document.querySelector('[data-testid=zone-check]')?.textContent ?? '') && !!document.querySelector('[data-testid=dismiss-permit-zone]'));
  await page.click('[data-testid=next-scan]');
  // Owner 31/12/2026: a 728 is not lost when the alert screen is left. Its button is in view on the
  // record without scrolling, and the officer says no permit is displayed before the hand-off.
  {
    const scanUrl = page.url();
    await page.waitForSelector('[data-testid=shutter]:not([disabled])');
    await page.click('[data-testid=shutter]');
    await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
    await type('[data-testid=plate-input]', 'QQQ444');
    await page.click('[data-testid=check]');
    await page.waitForSelector('[data-testid=result-zone-unconfirmed]');
    const pz = await latestScan('QQQ444');
    await page.evaluate(() => {
      window.EnforcementMAPS = {
        officerNumber: '9001', handoffVersions: ['1.2'],
        startInfringement: async (h) => { window.__permitHandoff = h; return { status: 'issued', number: '04471261121003836394', offenceCode: '728', issuedAt: Date.now() }; },
      };
    });
    await page.goto(`${ORIGIN}/#/record/${pz.id}`);
    await inView('[data-testid=record-issue-728]');
    await shot('record-issue-728');
    await checkContrast('[data-testid=record-permit-card]', 'record-permit-card');
    await page.click('[data-testid=record-issue-728]');
    await page.waitForSelector('[data-testid=confirm-ok]', { visible: true });
    if (await page.$('[data-testid=handoff-sheet]')) throw new Error('728: hand-off opened before the permit question');
    await page.click('[data-testid=confirm-ok]');
    await page.waitForSelector('[data-testid=handoff-sheet]', { visible: true, timeout: 20000 });
    await page.select('#handoff-registrationType', 'private');
    await type('#handoff-make', 'Holden');
    await page.select('#handoff-bodyType', 'hatchback');
    await type('#handoff-colour', 'White');
    await type('[data-testid=handoff-plate-again]', 'QQQ444');
    await page.waitForSelector('[data-testid=handoff-plate-match]', { visible: true });
    await page.click('[data-testid=handoff-start]');
    await page.waitForSelector('[data-testid=record-locked]', { visible: true, timeout: 20000 });
    if (await page.$('[data-testid=record-issue-728]')) throw new Error('an issued 728 is still offered on the record');
    const sent = await page.evaluate(() => window.__permitHandoff);
    if (sent?.offence.suggestedCode !== '728' || sent.sighting.scanId !== pz.id) throw new Error(`the 728 from the record is not on its scan: ${JSON.stringify(sent)?.slice(0, 400)}`);
    await page.evaluate(() => { delete window.EnforcementMAPS; });
    await page.goto(scanUrl);
  }
  // Field report 27/12/2026: a border permit with no dates on record offered only "Record unconfirmed".
  await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('platewatch');
    open.onsuccess = () => {
      const tx = open.result.transaction('lists', 'readwrite');
      const req = tx.objectStore('lists').getAll();
      req.onsuccess = () => {
        const l = req.result.find((x) => x.type === 'allow');
        const e = { ...l.entries[0], council: { code: 'com' }, permitNo: 'RPA-2026-0412', rpa: '12B', validFrom: '', validTo: '', address: undefined, streets: undefined };
        tx.objectStore('lists').put({ ...l, entries: [...l.entries, { ...e, id: 'smoke-b1', plate: 'BRD412' }, { ...e, id: 'smoke-b2', plate: 'BRD413' }] });
      };
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
  }));
  await page.reload();
  for (const [plate, button, shown] of [['BRD412', 'permit-confirm', 'result-exempt'], ['BRD413', 'permit-visitor', 'alert-dismissed']]) {
    await page.waitForSelector('[data-testid=shutter]:not([disabled])', { timeout: 60000 });
    await page.click('[data-testid=shutter]');
    await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
    await type('[data-testid=plate-input]', plate);
    await page.click('[data-testid=check]');
    await page.waitForSelector(`[data-testid=${button}]`, { visible: true });
    if (plate === 'BRD412') await shot('permit-confirm');
    await page.$eval(`[data-testid=${button}]`, (el) => el.click());
    await page.waitForSelector(`[data-testid=${shown}]`, { visible: true });
    await page.click('[data-testid=next-scan]');
  }
  // The added permit counts at the next scan of that car: recorded with no pop-up.
  await page.waitForSelector('[data-testid=shutter]:not([disabled])');
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  await type('[data-testid=plate-input]', 'XYZ777');
  await page.click('[data-testid=check]');
  await page.waitForSelector('[data-testid=result-exempt]');
  await page.goto(permitZoneUrl);
  await waitText('Recent scan records');
  await waitText('Permit unconfirmed');
  await waitText('Permit valid');
  log('permit zone: valid permit recorded with no pop-up; displayed permit photographed, read on the device, added and counted at the next scan; unconfirmed otherwise; 728 dismissed as DRTV, and as an official warning shown at the vehicle\'s next scan');

  // Signs without a time limit (design approved 27/12/2026): entered on the form, shown on a scan.
  {
    // The No Parking timer rings the existing "Rescan now" alarm when it ends: confirmed as it comes.
    const alarms = await page.evaluate(() => setInterval(() => document.querySelector('[data-testid=alarm-confirm]')?.click(), 150));
    // In the page: a mouse tap would land on the alarm while it is up.
    const tap = (selector) => page.$eval(selector, (el) => el.click());
    const scanRedSign = async (plate) => {
      await page.waitForSelector('[data-testid=shutter]:not([disabled])');
      await tap('[data-testid=shutter]');
      await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
      // The alarm can take the tap or the focus while the plate is typed: typed again until it reads right.
      for (let tries = 0; ; tries++) {
        await page.waitForSelector('[data-testid=segment-alarm]', { hidden: true, timeout: 20000 });
        await page.$eval('[data-testid=plate-input]', (el) => { el.focus(); el.select(); });
        await page.keyboard.type(plate);
        if (await page.$eval('[data-testid=plate-input]', (el) => el.value.replace(/\s/g, '')) === plate) break;
        if (tries >= 5) throw new Error(`plate not typed: ${plate}`);
      }
      await tap('[data-testid=check]');
      await page.waitForSelector('[data-testid=red-sign-sheet]', { visible: true, timeout: 20000 });
      return page.$eval('[data-testid=red-sign-sheet]', (e) => e.innerText.replace(/\s+/g, ' '));
    };
    const addKerb = async (street, chip) => {
      await page.goto(`${ORIGIN}/#/new/timed`);
      await page.waitForSelector('[data-testid=add-sign]', { visible: true });
      await type('#street', street);
      await type('#from', 'Johnston Street');
      await type('#to', 'Gertrude Street');
      await tap('[data-testid=add-sign]');
      await page.waitForSelector('[data-testid=sign-editor]', { visible: true });
      await tap(`[data-testid=${chip}]`);
      await page.$$eval('[data-testid=sign-editor] fieldset button[aria-pressed=false]', (els) => els.forEach((e) => e.click()));
      await tap('[data-testid=sign-all-day]');
      await page.$eval('[data-testid=signs-section]', (e) => e.scrollIntoView());
      await shot(`red-sign-form-${chip}`);
      await click('Save list');
      await page.waitForSelector('[data-testid=untimed-controls]', { visible: true });
      if (!/whole kerb/.test(await page.$eval('[data-testid=untimed-controls]', (e) => e.textContent))) throw new Error('sign not saved for the whole kerb');
      await click('Scan number plate');
    };
    await addKerb('Clear Street', 'sign-CW');
    await page.waitForSelector('[data-testid=camera-red-sign]', { visible: true });
    const cw = await scanRedSign('CWY111');
    if (!/CLEARWAY/.test(cw) || !/No stopping allowed/.test(cw) || !/No timer started/.test(cw)) throw new Error(`clearway pop-up: ${cw}`);
    if (await page.$('[data-testid=issue-infringement]')) throw new Error('a clearway sighting is recorded only');
    await shot('red-sign-clearway');
    await tap('[data-testid=red-sign-keep]');
    await page.waitForSelector('[data-testid=red-sign-sheet]', { hidden: true });
    await tap('[data-testid=next-scan]');
    await scanRedSign('CWY222');
    await tap('[data-testid=allowed-to-stop]');
    await page.waitForFunction(() => /Allowed to stop/.test(document.querySelector('[data-testid=result-red-sign]')?.textContent ?? ''));

    await addKerb('Parking Street', 'sign-NP');
    const started = await scanRedSign('NPK111');
    if (!/2 min timer started/i.test(started) || !/(2:00|1:5\d) left/.test(started) || !/Can issue from/.test(started)) throw new Error(`no parking first scan: ${started}`);
    await shot('red-sign-np-started');
    await tap('[data-testid=red-sign-ok]');
    await tap('[data-testid=next-scan]');
    const backdate = (minutes) => page.evaluate((ms) => new Promise((resolve, reject) => {
      indexedDB.open('platewatch').onsuccess = (e) => {
        const tx = e.target.result.transaction('observations', 'readwrite');
        const store = tx.objectStore('observations');
        store.getAll().onsuccess = (ev) => {
          const o = ev.target.result.find((x) => x.plate === 'NPK111' && x.status === 'active');
          if (!o) return reject(new Error('No Parking timing missing'));
          store.put({ ...o, startedAt: o.startedAt - ms, allowanceEndsAt: o.allowanceEndsAt - ms });
        };
        tx.oncomplete = () => resolve();
      };
    }), minutes * 60_000);
    await backdate(3);
    await page.evaluate(() => { window.EnforcementMAPS = { officerNumber: '9001', handoffVersions: ['1.3'], startInfringement: async () => ({ status: 'cancelled' }) }; });
    const locked = await scanRedSign('NPK111');
    if (!/2 minutes passed/i.test(locked) || !/Prepare infringement · 621/.test(locked) || !/Issue opens in [12]:/.test(locked) || !/Official warning in [12]:/.test(locked)) throw new Error(`no parking locked: ${locked}`);
    if (!(await page.$eval('[data-testid=warning-locked]', (b) => b.disabled))) throw new Error('official warning open before 5 minutes');
    await shot('red-sign-np-locked');
    await tap('[data-testid=red-sign-sheet] [data-testid=issue-infringement]');
    await page.waitForSelector('[data-testid=red-sign-sheet]', { hidden: true });
    // Owner 31/12/2026: the 621 is on the record too, still held until 5 minutes.
    const npScanUrl = page.url();
    const np = await latestScan('NPK111');
    await page.goto(`${ORIGIN}/#/record/${np.id}`);
    await inView('[data-testid=record-issue-621]');
    const npCard = () => page.$eval('[data-testid=record-sighting-card]', (e) => e.innerText.replace(/\s+/g, ' '));
    if (!/Prepare infringement · 621/.test(await npCard()) || !/Can issue from/.test(await npCard())) throw new Error(`621 record before 5 minutes: ${await npCard()}`);
    await shot('record-issue-621-locked');
    await page.goto(`${ORIGIN}/#/`);
    await backdate(3);
    await page.goto(`${ORIGIN}/#/record/${np.id}`);
    await inView('[data-testid=record-issue-621]');
    if (!/Issue infringement · 621/.test(await npCard()) || /Can issue from/.test(await npCard())) throw new Error(`621 record after 5 minutes: ${await npCard()}`);
    await tap('[data-testid=record-issue-621]');
    await page.waitForSelector('[data-testid=position-check]', { visible: true });
    await tap('[data-testid=position-same]');
    await page.waitForSelector('[data-testid=handoff-sheet]', { visible: true, timeout: 20000 });
    await page.$eval('[data-testid=handoff-sheet] .btn-ghost:last-child', (b) => b.click());
    await page.goto(npScanUrl);
    const open = await scanRedSign('NPK111');
    if (!/5 minutes passed/i.test(open) || !/Issue infringement · 621/.test(open) || /opens in/.test(open)) throw new Error(`no parking open: ${open}`);
    await shot('red-sign-np-open');
    await tap('[data-testid=np-warning]');
    await page.waitForFunction(() => /621 warning recorded/.test(document.querySelector('[data-testid=alert-dismissed]')?.textContent ?? ''));
    await page.evaluate((id) => { clearInterval(id); delete window.EnforcementMAPS; }, alarms);
    // Part of a kerb: a bus zone recorded on site from A to B, 60 m apart.
    const east = (m) => ({ ...GPS, longitude: GPS.longitude + m / (111320 * Math.cos((GPS.latitude * Math.PI) / 180)), accuracy: 3 });
    const standAt = async (m, accuracy = 3) => { await page.setGeolocation({ ...east(m), accuracy }); await new Promise((r) => setTimeout(r, 1500)); };
    await page.goto(`${ORIGIN}/#/new/timed`);
    await page.waitForSelector('[data-testid=add-sign]', { visible: true });
    await type('#street', 'Bus Street');
    await type('#from', 'Johnston Street');
    await type('#to', 'Gertrude Street');
    await tap('[data-testid=add-sign]');
    await page.waitForSelector('[data-testid=sign-editor]', { visible: true });
    await tap('[data-testid=sign-other]');
    await page.select('[data-testid=sign-other-type]', 'bus_zone');
    await page.$$eval('[data-testid=sign-editor] fieldset button[aria-pressed=false]', (els) => els.forEach((e) => e.click()));
    await tap('[data-testid=sign-all-day]');
    await tap('[data-testid=sign-part]');
    await page.waitForSelector('[data-testid=section-a-here]');
    await standAt(0, 25);
    await tap('[data-testid=section-a-here]');
    await page.waitForFunction(() => /±25 m\. Not recorded/.test(document.querySelector('[data-testid=section-a]')?.innerText ?? ''), { timeout: 10000 });
    await page.setGeolocation(east(0));
    await page.waitForFunction(() => { document.querySelector('[data-testid=section-a-here]')?.click(); return /±3 m/.test(document.querySelector('[data-testid=section-a]')?.innerText ?? ''); }, { polling: 1000, timeout: 20000 });
    await standAt(60);
    await page.waitForFunction(() => { document.querySelector('[data-testid=section-b-here]')?.click(); return /Red: the bus zone, (59|60|61) m/.test(document.querySelector('[data-testid=section-editor]')?.innerText ?? ''); }, { polling: 1000, timeout: 20000 });
    await page.$eval('[data-testid=section-editor]', (e) => e.scrollIntoView());
    await shot('section-form');
    await click('Save list');
    await page.waitForSelector('[data-testid=untimed-controls]', { visible: true });
    if (!/part of kerb, 60 m/.test(await page.$eval('[data-testid=untimed-controls]', (e) => e.textContent))) throw new Error('the section is not on the kerb');
    await click('Scan number plate');
    const scanPlate = async (plate) => {
      await page.waitForSelector('[data-testid=shutter]:not([disabled])');
      await tap('[data-testid=shutter]');
      await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
      await page.$eval('[data-testid=plate-input]', (el) => { el.focus(); el.select(); });
      await page.keyboard.type(plate);
      await tap('[data-testid=check]');
    };
    await standAt(30);
    await scanPlate('BUS111');
    await page.waitForSelector('[data-testid=result-section]', { visible: true, timeout: 20000 });
    await shot('section-inside');
    await tap('[data-testid=next-scan]');
    await standAt(58);
    await scanPlate('BUS222');
    await page.waitForSelector('[data-testid=section-ask]', { visible: true, timeout: 20000 });
    await shot('section-ask');
    await tap('[data-testid=section-inside]');
    await page.waitForSelector('[data-testid=result-section]', { visible: true, timeout: 20000 });
    await page.setGeolocation(GPS);
    // Pins from Avenza (made up): two for a taxi zone, one for a loading zone.
    const place = (m, title) => { const p = east(m); return `<Placemark><name>${title}</name><description>NORTH SIDE TAXI STREET BETWEEN DEMO RD + EXAMPLE PDE</description><Point><coordinates>${p.longitude},${p.latitude}</coordinates></Point></Placemark>`; };
    const pins = join(shots, 'made-up-pins.kml');
    await import('node:fs').then((fs) => { fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(pins, `<kml><Document>${place(0, 'TAXI ZONE')}${place(24, 'TAXI ZONE')}${place(80, 'LZ30')}</Document></kml>`); });
    await page.goto(`${ORIGIN}/#/import`);
    await page.waitForSelector('[data-testid=import-file]');
    await (await page.$('[data-testid=import-file]')).uploadFile(pins);
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=import-section]').length === 2, { timeout: 15000 });
    const cards = await page.$$eval('[data-testid=import-section]', (els) => els.map((e) => e.innerText).join(' | '));
    if (!/2 pins/i.test(cards) || !/Short zone/.test(cards) || !/Loading zone 30 min/.test(cards) || !/Kept as A/.test(cards)) throw new Error(`import cards: ${cards}`);
    await page.$eval('[data-testid=import-section]', (e) => e.scrollIntoView());
    await shot('section-import');
    await page.goto(`${ORIGIN}/#/`);
    await dropAdded();
    await page.reload();
  }
  log('part of a kerb: ends recorded on site only at ±10 m or better; inside named with no timer, near an end asked; Avenza pins become A and B');
  log('signs without a time limit: Clearway pop-up with no timer, kept or dismissed; No Parking 2-minute timer, prepared but locked to 5 minutes, then 621 and an official warning');

  // Hot list
  await page.goto(`${ORIGIN}/#/new/hot`);
  await type('#name', 'Officer safety');
  await click('Add high-risk vehicle');
  await type('#hot-plate', 'BAD999');
  await click('Aggressive');
  await click('Spitting');
  await click('Extreme risk');
  // Vehicle details in the infringement structure: registration type, make, type, colour.
  await page.select('#hot-registrationType', 'private');
  await type('#hot-make', 'Toyota');
  await page.select('#hot-bodyType', 'wagon');
  await type('#hot-colour', 'Blue');
  await type('#hot-alert', 'Do not approach — prior aggressive male driver interaction');
  await type('#hot-owner', 'Male, 40s, heavy build');
  await click('Add vehicle');
  await click('Save list');
  await waitText('High-risk vehicles (1)');
  log('hot list saved (risks, make, type, colour)');

  // Timed list: in force at all times so the test is time-of-day independent.
  await page.goto(`${ORIGIN}/#/new/timed`);
  await type('#patrolZone', '9');
  await type('#patrolZoneName', 'South Melbourne Market');
  await type('#street', 'Smith Street');
  if ((await page.$eval('[data-testid=segment-name]', (el) => el.dataset.complete)) !== 'false') throw new Error('segment name should stay grey until the between streets are in');
  await type('#from', 'Johnston Street');
  await type('#to', 'Gertrude Street');
  for (const d of ['Sat', 'Sun']) await click(d);
  await click('Applies at all times on these days');
  await click('Zone 12 residents');
  await type('#parkingArea', '637');
  // Owner 09/12/2026: EasyPark and PayStay side by side, with their logos.
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid^=provider-] img')].every((i) => i.complete && i.naturalWidth > 0));
  {
    const [ep, ps] = await Promise.all(['easyPark', 'payStay'].map((id) => page.$eval(`[data-testid=provider-${id}]`, (el) => ({ top: Math.round(el.getBoundingClientRect().top), logo: el.querySelector('img').naturalWidth }))));
    if (ep.top !== ps.top || !ep.logo || !ps.logo) throw new Error(`pay providers side by side with logos: ${JSON.stringify([ep, ps])}`);
  }
  await page.click('#payStay');
  await click('Save list');
  await page.waitForFunction(() => document.body.innerText.includes('PayStay ParkingZone is required.'));
  // Port Phillip PayStay zone, a meter that serves it, and the restriction tied to it.
  await type('#payStayzone-0', '338851200001');
  await page.click('[data-testid=add-meter]');
  await type('#meter-0', 'GLP1');
  await page.click('[data-testid=meter-0-338851200001]');
  await page.click('[data-testid^=paid-][data-testid$="-338851200001"]');
  await waitText('paid with PayStay 338851200001');
  await shot('timed-form');
  await click('Save list');
  await waitText('Tracked vehicles (0)');
  await waitText('PayStay 338851200001 (meter GLP1)');
  // Owner 11/12/2026: "in force" said once on the list's segment card.
  {
    const inForce = await page.$eval('[data-testid=restriction-lines]', (e) => (e.closest('section').innerText.match(/in force/gi) ?? []).length);
    if (inForce !== 1) throw new Error(`segment card says "in force" ${inForce} times`);
  }
  // Owner 11/12/2026: a confirmation needs no action, so it goes to the bell's list, not the screen.
  if ((await waitNotice('Timed list saved.')) !== 'success') throw new Error('save confirmation should be a success notice');
  if (/saved/i.test(await page.$eval('[data-testid=toast]', (e) => e.textContent).catch(() => ''))) throw new Error('a success message should not pop up');
  if ((await page.$eval('[data-testid=notice-count]', (e) => e.textContent.trim())) === '') throw new Error('bell should count the new notice');
  await page.click('[data-testid=notice-bell]');
  await page.waitForSelector('[data-testid=notice-panel] [data-testid=notice-item][data-tone=success]', { visible: true });
  if (!/Timed list saved\./.test(await page.$eval('[data-testid=notice-panel]', (e) => e.textContent))) throw new Error('bell list should hold the save');
  if (await page.$('[data-testid=notice-count]')) throw new Error('opening the bell marks notices read');
  await shot('notice-panel');
  await page.click('[data-testid=notice-bell]');
  await page.waitForSelector('[data-testid=notice-panel]', { hidden: true });
  log('timed list saved (segment, between streets, restriction paid with PayStay + meter, linked allow list); confirmation in the bell list, not on screen');
  const timedUrl = page.url();

  // Owner 11/12/2026: the allowance comes from the sign code, typed only when the code gives none;
  // "Permit zone at all other times" is one tick, its hours worked out from the restrictions.
  await page.goto(`${ORIGIN}/#/new/timed`);
  await page.waitForSelector('[data-testid=allowance-from-code]', { visible: true, timeout: 8000 }).catch(async (e) => {
    throw new Error(`${e.message}: ${page.url()} ${await page.$$eval('[id^=code-], [id^=limit-]', (els) => els.map((x) => `${x.id}=${x.value}`).join(','))}`);
  });
  if (!/120 min/.test(await page.$eval('[data-testid=allowance-from-code]', (e) => e.textContent))) throw new Error('2P should give 120 min');
  if (await page.$('[id^=limit-]')) throw new Error('allowance should not be asked for when the sign code gives it');
  const codeInput = await page.$('[id^=code-]');
  await codeInput.evaluate((el) => { el.value = ''; });
  await codeInput.type('LZ');
  await page.waitForSelector('[id^=limit-]', { visible: true });
  await codeInput.evaluate((el) => { el.value = ''; });
  await codeInput.type('2P');
  await page.waitForSelector('[data-testid=allowance-from-code]', { visible: true, timeout: 8000 }).catch(async (e) => {
    throw new Error(`${e.message}: ${await page.$$eval('[id^=code-], [id^=limit-]', (els) => els.map((x) => `${x.id}=${x.value}`).join(','))}`);
  });
  await page.click('[data-testid=pz-other-times]');
  const pzHours = await page.$eval('[data-testid=pz-other-hours]', (e) => e.textContent.trim());
  if (pzHours !== 'PZ Mon–Thu 18:00–08:00 · Fri 18:00–Mon 08:00') throw new Error(`PZ hours: ${pzHours}`);
  await click('Applies at all times on these days');
  await page.waitForFunction(() => document.querySelector('[data-testid=pz-other-hours]')?.textContent.trim() === 'PZ Sat–Sun all day');
  await shot('timed-form-pz-other-times');
  log('timed form: allowance from the sign code (typed only when the code gives none); permit zone at all other times worked out from the restrictions');

  // Home: grouped by patrol zone, found by a bay kerb sign (parking area 637 + bay 58) and by PayStay number.
  await page.goto(`${ORIGIN}/#/lists`);
  await pickArea('');
  if (await page.$('[aria-label="Scan SMITH ST, johnston st & gertrude st"], [aria-label="Selected segment"]')) throw new Error('Assigned timed list visible without a filter');
  const timedId = decodeURIComponent(timedUrl.split('#/list/')[1]);
  // Owner 11/12/2026: no pills or kerb chips; Filter, PEA and RPA menus under the search.
  if (await page.$('[data-testid=zone-chip], [data-testid=recent-list], [data-testid=kind-chip]')) throw new Error('area pills or kerb chips still on Home');
  {
    const menus = await page.$$eval('[data-testid=home-menu-button]', (b) => b.map((x) => x.dataset.menu));
    if (menus.join() !== 'filter,pea,rpa') throw new Error(`home menus: ${menus.join()}`);
  }
  await type('[data-testid=list-search]', 'South Melbourne Market');
  await page.waitForSelector('[aria-label="Scan SMITH ST, johnston st & gertrude st"]', { visible: true });
  {
    // Owner 09/12/2026: both sides, so no side line; name, between, then the restriction in AS 2700 green.
    const row = await page.$eval('[data-testid=timed-row]', (el) => ({
      side: !!el.querySelector('[data-testid=kerb-side]'),
      title: el.querySelector('[data-testid=kerb-title]').textContent.trim(),
      between: el.querySelector('[data-testid=kerb-between]').textContent.trim(),
      sign: [...el.querySelectorAll('[data-testid=kerb-restriction]')].map((x) => `${x.textContent.trim()}|${x.dataset.sign}|${getComputedStyle(x).color}`),
    }));
    if (row.side || row.title !== 'SMITH ST' || row.between !== 'johnston st & gertrude st' || row.sign.join() !== '2P / Every day / ALL TIMES|green|rgb(48, 84, 65)') throw new Error(`home kerb card: ${JSON.stringify(row)}`);
  }
  await page.goto(`${ORIGIN}/#/lists`);
  await pickArea('');
  await page.waitForSelector('[aria-label="Scan Zone 12 residents"]', { visible: true });
  await type('[data-testid=list-search]', '63758');
  await waitText('63758 = area 637 · bay 58');
  await page.$eval('[data-testid=list-search]', (el) => { el.value = ''; });
  await type('[data-testid=list-search]', '5120');
  await page.waitForSelector('[data-testid=search-results] [data-testid=timed-row] [data-testid=kerb-ids]', { visible: true });
  await shot('home-search');
  // Owner 11/12/2026: the card's identifiers one per line, label then number (PayStay in its green,
  // numbers in black), each whole on one line; the PayStay search match is not repeated below.
  {
    const card = await page.$eval('[data-testid=search-results] [data-testid=timed-row]', (row) => {
      const labels = [...row.querySelectorAll('[data-testid=kerb-id-label]')];
      return {
        lines: labels.map((dt) => `${dt.textContent} ${dt.nextElementSibling.textContent}`),
        tall: labels.filter((dt) => dt.nextElementSibling.getBoundingClientRect().height > parseFloat(getComputedStyle(dt).lineHeight) * 1.5).map((dt) => dt.textContent),
        payStayColour: getComputedStyle(labels.find((dt) => dt.textContent === 'PayStay')).color,
        valueColour: getComputedStyle(labels[0].nextElementSibling).color,
        text: row.innerText,
      };
    });
    if (card.lines.join(' / ') !== 'PayStay 338851200001 / Meter ID GLP1 / ParkingArea 637') throw new Error(`card identifiers: ${card.lines.join(' / ')}`);
    if (card.tall.length) throw new Error(`identifiers split over lines: ${card.tall.join(', ')}`);
    if (card.payStayColour === card.valueColour) throw new Error('PayStay label should be in its green, the number in black');
    if (/PayStay zone/.test(card.text)) throw new Error('PayStay shown twice on the card');
  }
  // Owner 11/12/2026: the status pill sits top right, on the street-name line.
  {
    const pos = await page.$eval('[data-testid=search-results] [data-testid=timed-row]', (row) => {
      const r = (sel) => row.querySelector(sel).getBoundingClientRect();
      const title = r('[data-testid=kerb-title]'), pill = r('[data-testid=kerb-status] > *'), card = row.getBoundingClientRect(), scan = r('[data-testid=row-scan]');
      return { sameLine: pill.top < title.bottom && pill.bottom > title.top, rightGap: Math.round(card.right - pill.right), scanRightGap: Math.round(card.right - scan.right) };
    });
    if (!pos.sameLine || Math.abs(pos.rightGap - pos.scanRightGap) > 2) throw new Error(`status pill should be top right on the street line: ${JSON.stringify(pos)}`);
  }
  log('home defaults to unassigned lists; patrol zone, RPA, bay sign and PayStay filters reveal matching lists');
  // Owner 11/12/2026: the search tick boxes (St, PA, MID) and Show only sit in the Filter menu;
  // the three menu buttons stay on one line on a 412 px phone, also at Android's larger fonts.
  // Owner 25/12/2026: they are the same size, evenly spaced and fill the row, also with a pick made.
  const checkMenuButtons = async (state) => {
    const before = page.viewport();
    for (const width of [360, 412]) {
      await page.setViewport({ width, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      for (const scale of ['100%', '130%']) {
        const at = `${state}, ${width} px at ${scale}`;
        const r = await page.evaluate((scale) => {
          document.documentElement.style.fontSize = scale;
          const buttons = [...document.querySelectorAll('[data-testid=home-menu-button]')];
          const boxes = buttons.map((e) => e.getBoundingClientRect());
          const row = document.querySelector('[data-testid=home-menus]').getBoundingClientRect();
          return { tops: boxes.map((b) => Math.round(b.top)), widths: boxes.map((b) => b.width), gaps: boxes.slice(1).map((b, i) => b.left - boxes[i].right),
            ends: [boxes[0].left - row.left, row.right - boxes.at(-1).right],
            cut: buttons.filter((e) => [e, ...e.querySelectorAll('*:not(svg *)')].some((x) => x.scrollWidth > x.clientWidth + 1 && x.clientWidth > 0)).map((e) => e.textContent.trim()) };
        }, scale);
        const spread = (v) => Math.max(...v) - Math.min(...v);
        if (new Set(r.tops).size !== 1) throw new Error(`home menu buttons wrap (${at}): ${r.tops.join()}`);
        if (spread(r.widths) > 1 || spread(r.gaps) > 1 || r.ends.some((x) => Math.abs(x) > 1)) throw new Error(`home menu buttons are not even (${at}): ${JSON.stringify(r)}`);
        if (r.cut.length) throw new Error(`home menu button text is cut (${at}): ${r.cut.join('; ')}`);
      }
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    if (before) await page.setViewport(before);
  };
  await checkMenuButtons('nothing picked');
  await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await openFilter();
  {
    const boxes = await page.$$eval('[data-testid=search-category]', (els) => els.map((e) => e.textContent.trim()));
    if (boxes.join() !== 'St,PA,MID') throw new Error(`filter tick boxes: ${boxes.join()}`);
    const only = await page.$$eval('[data-testid=show-only][data-kind]', (els) => els.map((e) => e.dataset.kind));
    if (only.join() !== 'pz,lz') throw new Error(`show only: ${only.join()}`);
  }
  await checkContrast('[data-testid=home-menu][data-menu=filter]', 'home-filter-menu');
  await shot('home-filter-menu');
  await page.$eval('[data-testid=list-search]', (el) => { el.value = ''; });
  await type('[data-testid=list-search]', 'GLP1');
  await page.waitForSelector('[data-testid=search-results] [data-testid=timed-row]');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid=search-results] [data-testid=kerb-id-label]')].some((dt) => dt.textContent === 'Meter ID' && dt.nextElementSibling.textContent === 'GLP1'));
  await page.click('[data-testid=search-category][data-category=street]');
  await page.waitForFunction(() => !document.querySelector('[data-testid=search-results]'));
  await checkMenuButtons('a filter ticked');
  await page.click('[data-testid=search-category][data-category=meter]');
  await page.waitForSelector('[data-testid=search-results] [data-testid=timed-row]');
  await page.click('[data-testid=search-results] [data-testid=timed-row] button');
  await page.waitForFunction(() => location.hash.startsWith('#/list/'));
  await page.goto(`${ORIGIN}/#/lists`);
  await page.reload();
  await page.waitForSelector('[data-testid=recent-search]');
  const recents = await page.$$eval('[data-testid=recent-search]', (b) => b.map((x) => x.textContent.trim()));
  if (recents.join() !== 'GLP1') throw new Error(`recent searches after a restart: ${recents.join()}`);
  await page.goto(`${ORIGIN}/#/settings/patrol`);
  await page.select('[data-testid=council]', 'copp');
  // Owner 26/12/2026: choosing a council says so at once, and the Lists page narrows to it.
  await page.waitForFunction(() => /^(\d[\d,]* lists?|No lists on this handset)$/.test(document.querySelector('[data-testid=council-note]')?.textContent.trim() ?? ''), { timeout: 10000 });
  await page.goto(`${ORIGIN}/#/`);
  // Owner 11/12/2026: Home's header carries no title or subtitle (PlateWatch sits inside
  // EnforcementMAPS); the name stays for screen readers only.
  await page.waitForSelector('header h1.sr-only', { timeout: 10000 });
  if (/City of Port Phillip|Number plate scanning/.test(await page.$eval('header', (e) => e.innerText))) throw new Error('Home header should show no title or subtitle');
  // The header shows before the page's own data has loaded.
  await page.waitForSelector('[data-testid=overview-lists]', { visible: true, timeout: 20000 });
  if (await page.$('[data-testid=list-search], [data-testid=timed-row]')) throw new Error('lists still on the overview');
  await page.click('[data-testid=overview-lists]');
  await page.waitForSelector('[data-testid=recent-clear]', { visible: true });
  await page.click('[data-testid=recent-clear]');
  await page.waitForFunction(() => !document.querySelector('[data-testid=recent-searches]'));
  await page.goto(`${ORIGIN}/#/settings/patrol`);
  await page.select('[data-testid=council]', '');
  await page.waitForFunction(() => document.querySelector('[data-testid=council-note]')?.textContent.trim() === 'Follows GPS', { timeout: 10000 });
  log('home search: tick boxes narrow the fields, meter ID found, recent search kept across a reload; no title or subtitle in the Home header');
  await page.goto(timedUrl);
  await waitText('Tracked vehicles (0)');

  // Scan 1
  await click('Scan number plate');
  await page.waitForSelector('[data-testid=shutter]:not([disabled])', { timeout: 20000 }).catch(async (e) => { await shot('debug-camera'); console.log(await page.evaluate(() => document.body.innerText)); console.log(problems.join('\n')); throw e; });
  await page.waitForFunction(() => document.body.innerText.includes('±'), { timeout: 15000 });
  await sleep(800);
  if (!(await page.$('[data-testid=diag-indicator]'))) throw new Error('diagnostics indicator missing on the camera');
  // One zoom button: each tap steps 1× → 1.75× → 3.5× → 5× → 1×.
  const zoomLabel = () => page.$eval('[data-testid=zoom-button]', (b) => b.textContent.trim());
  const steps = [await zoomLabel()];
  for (const expected of [1.75, 3.5, 5, 1, 1.75, 3.5]) {
    await page.click('[data-testid=zoom-button]');
    // The label updates once the camera has applied the zoom.
    await page.waitForFunction(
      (z) => window.__zoom === z && document.querySelector('[data-testid=zoom-button]')?.textContent.trim() === `${z}×`,
      { timeout: 5000 },
      expected,
    );
    steps.push(await zoomLabel());
  }
  if (steps.join(' ') !== '1× 1.75× 3.5× 5× 1× 1.75× 3.5×') throw new Error(`zoom steps were "${steps.join(' ')}"`);
  // Long-press opens the slider and must not also step the zoom.
  const box = await (await page.$('[data-testid=zoom-button]')).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await sleep(700);
  await page.mouse.up();
  await page.waitForSelector('[data-testid=zoom-slider]', { visible: true, timeout: 5000 });
  if ((await page.evaluate(() => window.__zoom)) !== 3.5) throw new Error('long-press changed the zoom');
  log('zoom button steps 1×/1.75×/3.5×/5× and wraps; long-press opens the slider; DIAG shown');

  // WS3 1.1 (OQ26-4): SOS is always on the camera. With no dispatch connection (standalone build)
  // Code 1 tells the officer to use the radio; cancel it as raised in error.
  await page.waitForSelector('[data-testid=camera-sos]', { visible: true });
  const sosBox = await page.$eval('[data-testid=camera-sos]', (b) => { const r = b.getBoundingClientRect(); return [r.width, r.height]; });
  if (sosBox[0] < 44 || sosBox[1] < 44) throw new Error(`SOS target too small: ${sosBox}`);
  await page.click('[data-testid=camera-sos]');
  await page.waitForSelector('[data-testid=code1-bar][data-status=unavailable]', { visible: true, timeout: 10000 });
  await waitText('press radio duress');
  // Owner 26/12/2026: the bar covers nothing (the camera's own bar moves below it) and its line is whole.
  {
    const before = page.viewport();
    for (const width of [320, 360, 412]) {
      await page.setViewport({ width, height: 800, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      for (const scale of ['100%', '130%']) {
        const r = await page.evaluate((scale) => {
          document.documentElement.style.fontSize = scale;
          const box = (id) => document.querySelector(`[data-testid=${id}]`).getBoundingClientRect();
          const bar = box('code1-bar'), line = document.querySelector('[data-testid=code1-line]');
          const out = { barBottom: bar.bottom, sosTop: box('camera-sos').top, whole: box('code1-line').bottom <= bar.bottom && line.parentElement.getBoundingClientRect().top >= bar.top && line.scrollWidth <= line.clientWidth, timer: document.querySelector('[data-testid=code1-elapsed]').textContent };
          document.documentElement.style.fontSize = '';
          return out;
        }, scale);
        if (r.sosTop < r.barBottom || !r.whole || !/^\d\d:\d\d$/.test(r.timer)) throw new Error(`Code 1 bar at ${width} px, text ${scale}: ${JSON.stringify(r)}`);
      }
    }
    await page.setViewport(before);
  }
  await shot('camera-sos');
  await page.click('[data-testid=code1-bar]');
  await page.waitForSelector('[data-testid=code1-card]', { visible: true });
  await shot('code1-card');
  await page.click('[data-testid=code1-back]');
  await page.waitForFunction(() => !document.querySelector('[data-testid=code1-card]') && document.querySelector('[data-testid=code1-bar]'));
  await page.click('[data-testid=code1-bar]');
  await page.click('[data-testid=code1-cancel]');
  await page.waitForFunction(() => !document.querySelector('[data-testid=code1-bar]') && !document.documentElement.hasAttribute('data-code1'), { timeout: 10000 });
  log('SOS on the camera (≥ 44 px): Code 1 raised from the camera; no dispatch connection → use the radio; cancelled');
  // Owner 25/12/2026: whatever the status row says (here poor GPS and diagnostics), SOS is whole and
  // on screen, nothing covers it, and the list name still shows.
  {
    const cameraViewport = page.viewport();
    await page.setGeolocation({ ...GPS, accuracy: 140 });
    await page.waitForSelector('[data-gps=poor]', { visible: true, timeout: 15000 });
    for (const width of [320, 360, 412]) {
      await page.setViewport({ width, height: 800, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      for (const scale of ['100%', '130%']) {
        const r = await page.evaluate((scale) => {
          document.documentElement.style.fontSize = scale;
          const sos = document.querySelector('[data-testid=camera-sos]');
          const b = sos.getBoundingClientRect();
          const past = [...sos.closest('[data-testid=camera-bar]')?.querySelectorAll('*') ?? []].filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5).length;
          const hit = [[b.left + 3, b.top + b.height / 2], [b.right - 3, b.top + b.height / 2]].every(([x, y]) => sos.contains(document.elementFromPoint(x, y)));
          return { left: b.left, right: b.right, width: b.width, screen: innerWidth, hit, past, cut: sos.scrollWidth > sos.clientWidth, title: document.querySelector('[data-testid=camera-title]')?.clientWidth ?? 0,
            kerb: [...document.querySelectorAll('[data-testid=camera-kerb] span')].map((e) => e.textContent).join(' '),
            lines: new Set([...document.querySelectorAll('[data-testid=camera-kerb] span')].map((e) => Math.round(e.getBoundingClientRect().top))).size,
            kerbUnderSos: [...document.querySelectorAll('[data-testid=camera-kerb] span')].some((e) => e.getBoundingClientRect().right > b.left) };
        }, scale);
        // Owner 25/12/2026: side, pay number, restriction; numbers whole, on one line at the normal text size.
        if (r.kerb !== '338851200001 2P' || r.kerbUnderSos || (scale === '100%' && width >= 360 && r.lines !== 1)) throw new Error(`camera kerb line at ${width} px, ${scale}: ${JSON.stringify(r)}`);
        if (r.left < 0 || r.right > width || r.width < 44 || r.screen !== width || !r.hit || r.past || r.cut || r.title < 80) throw new Error(`camera bar at ${width} px, ${scale}: ${JSON.stringify(r)}`);
      }
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    await shot('camera-poor-gps');
    if (cameraViewport) await page.setViewport(cameraViewport);
    await page.setGeolocation(GPS);
    await page.waitForFunction(() => !document.querySelector('[data-gps=poor]'), { timeout: 15000 });
  }
  log('camera bar: SOS whole and on screen with poor GPS and diagnostics on, 320 to 412 px, 100% and 130% font; the list name shows');
  await shot('camera');
  await page.setGeolocation({ ...GPS, accuracy: 4.1 });
  await page.waitForFunction(() => /GPS.*4 m|±4 m/.test(document.body.innerText), { timeout: 20000 });
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 90000 });
  const ocrValue = await page.$eval('[data-testid=plate-input]', (el) => el.value);
  if (ocrValue !== 'ABC123') throw new Error(`OCR read "${ocrValue}", expected ABC123`);
  log(`camera capture + on-device OCR read plate "${ocrValue}"`);
  const metaText = await page.evaluate(() => document.body.innerText);
  if (!metaText.includes('-37.813628') || !metaText.includes('Australia/Melbourne')) throw new Error(`capture metadata missing: ${metaText}`);
  log('precise location (±4 m) and device date/time captured');
  await shot('confirm');
  await page.click('[data-testid=check]');
  await page.waitForSelector('[data-testid=result-recorded]', { timeout: 20000 });
  // WF-S30 rev B: payment is looked up automatically; with no provider the card reads PAYMENT API
  // OFFLINE and Next scan stays enabled (OQ30-9). The manual check offers the restriction's own
  // PayStay zone and its meter.
  await page.waitForSelector('[data-testid=payment-lookup][data-state=unchecked]', { visible: true, timeout: 20000 });
  await waitText('Manual payment check required');
  if (await page.$eval('[data-testid=next-scan]', (b) => b.disabled)) throw new Error('Next scan disabled while the payment API is offline (must not block)');
  await shot('payment-api-offline');
  await page.click('[data-testid=pay-manual-open]');
  await page.waitForSelector('[data-testid=payment-check-form]', { visible: true });
  await waitText('PayStay 338851200001');
  await waitText('Meter GLP1');
  await shot('payment-check');
  await page.click('[data-testid=pay-found]');
  await click('PayStay 338851200001');
  await page.$eval('[data-testid=pay-to]', (el) => { el.value = '23:59'; el.dispatchEvent(new Event('input')); });
  await page.$eval('[data-testid=pay-save]', (b) => b.click());
  await page.waitForSelector('[data-testid=payment-saved]', { visible: true });
  await waitText('Paid');
  log('first sighting → recorded; payment API offline shown (Next scan enabled); manual check (paid session, PayStay zone, paid to) saved');
  const gpsRecordUrl = await page.$eval('a[href^="#/record/"]', (a) => a.href);
  await shot('recorded');
  // WS3 2.6 (30h.1): the record of a scan on an open timing offers its own manual payment check.
  {
    const rec = await browser.newPage();
    await pinClock(rec);
    await rec.goto(gpsRecordUrl);
    await rec.waitForSelector('[data-testid=record-manual-open]', { visible: true, timeout: 20000 });
    await rec.click('[data-testid=record-manual-open]');
    await rec.waitForSelector('[data-testid=payment-check-form]', { visible: true });
    await rec.close();
  }
  log('record of an open timing: Record manual check opens the manual payment form');

  // Scan 2 (within allowance). Field test 2026-12-08 1.2: a rescan before the allowance ends asks
  // "Expires in N min — wait?" first; Wait records nothing, Record anyway records as before.
  const scanCount = () => page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('scans').objectStore('scans').count().onsuccess = (c) => res(c.target.result); };
  }));
  const scansBefore = await scanCount();
  await page.click('[data-testid=next-scan]');
  await page.waitForSelector('[data-testid=shutter]:not([disabled])');
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  await page.click('[data-testid=check]');
  await page.waitForSelector('[data-testid=too-early]', { visible: true, timeout: 20000 });
  const earlyText = await page.$eval('[data-testid=too-early]', (el) => el.textContent.replace(/\s+/g, ' '));
  if (!/Expires in \d+ min — wait\?/.test(earlyText)) throw new Error(`too-early prompt text: ${earlyText}`);
  await shot('too-early');
  await page.click('[data-testid=too-early-wait]');
  await page.waitForSelector('[data-testid=shutter]:not([disabled])', { timeout: 20000 });
  if ((await scanCount()) !== scansBefore) throw new Error('Wait on the too-early prompt recorded a scan');
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  await page.click('[data-testid=check]');
  await page.waitForSelector('[data-testid=too-early]', { visible: true, timeout: 20000 });
  await page.click('[data-testid=too-early-record]');
  await page.waitForSelector('[data-testid=comparison]', { timeout: 20000 });
  log('re-scan before expiry → "Expires in N min — wait?": Wait records nothing; Record anyway records');
  const within = await page.$eval('[data-testid=comparison]', (el) => el.innerText);
  if (!/within allowance/i.test(within)) throw new Error('expected within-allowance comparison');
  // Field test 2026-12-08 3: the re-sighting shows make and colour pickers, from the first sighting.
  await page.waitForSelector('[data-testid=resight-vehicle] #resight-make', { visible: true });
  await type('#resight-colour', 'Silver');
  await page.click('[data-testid=resight-vehicle-confirm]');
  await page.waitForSelector('[data-testid=resight-vehicle-confirm]', { hidden: true, timeout: 10000 });
  log('re-scan → scan 1 vs scan 2 with elapsed time (within allowance)');
  await shot('within');

  // Time-shift: move the observation start back 2h05m to simulate an overstay.
  await page.evaluate(
    () =>
      new Promise((res, rej) => {
        const req = indexedDB.open('platewatch');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('observations', 'readwrite');
          const store = tx.objectStore('observations');
          store.getAll().onsuccess = (e) => {
            for (const o of e.target.result) {
              const shift = 125 * 60_000;
              store.put({ ...o, startedAt: o.startedAt - shift, allowanceEndsAt: o.allowanceEndsAt - shift });
            }
          };
          tx.oncomplete = () => res(undefined);
          tx.onerror = () => rej(tx.error);
        };
      }),
  );

  // Field test 2026-12-08 1.1: the timing is now past its allowance, so its side's return
  // ("Rescan now", once per pass since 17/12/2026) rings over every screen. Confirm segment alarms as they come until the alarm's own check below.
  const autoConfirm = () => { setInterval(() => document.querySelector('[data-testid=alarm-confirm]')?.click(), 150); };
  const alarmAnswerer = await page.evaluateOnNewDocument(autoConfirm);
  await page.evaluate(autoConfirm);
  // While the time-shifted timing is overdue its alarm rings again and again (auto-confirmed
  // above). A tap in that moment lands on the overlay and does nothing (CI runs 48254395147,
  // 48258244446), so each tap below is repeated, once the ring is answered, until its result shows.
  const tapPastAlarm = async (selector, result, timeout = 8000) => {
    for (let tries = 0; ; tries++) {
      await page.waitForSelector('[data-testid=segment-alarm]', { hidden: true, timeout: 20000 });
      await page.click(selector).catch(() => undefined);
      try {
        await page.waitForSelector(result, { visible: true, timeout });
        return;
      } catch (e) {
        if (tries >= 3) throw e;
      }
    }
  };
  await tapPastAlarm('[data-testid=next-scan]', '[data-testid=shutter]:not([disabled])');
  await tapPastAlarm('[data-testid=shutter]', '[data-testid=plate-input]', 20000);
  // A ring can come up between the overlay closing and the click (CI run 47975954384): the click
  // then lands on the overlay, so press Check again once the ring is answered. The assertions
  // below are unchanged.
  for (let tries = 0; ; tries++) {
    await page.waitForSelector('[data-testid=segment-alarm]', { hidden: true, timeout: 20000 });
    await page.click('[data-testid=check]').catch(() => undefined);
    try {
      await page.waitForSelector('[data-testid=comparison]', { timeout: 5000 });
      break;
    } catch (e) {
      if (tries >= 3) throw e;
    }
  }
  const over = await page.$eval('[data-testid=comparison]', (el) => el.innerText);
  if (!/overstay/i.test(over)) throw new Error('expected overstay');
  // Field test 2026-12-07 1.1: a rescan on the same segment says "Seen here", never "Seen elsewhere".
  if (!/Seen here \d/.test(over)) throw new Error('expected "Seen here <time>" on the re-sighting');
  if (await page.$('[data-testid=closed-elsewhere]')) throw new Error('same-segment rescan shown as seen elsewhere');
  const elapsed = await page.$eval('[data-testid=elapsed]', (el) => el.textContent);
  // Paid to 23:59 still valid, allowance exceeded → 701 (WF-S30 30d).
  await page.waitForSelector('[data-testid=offence-offer][data-code="701"]', { visible: true });
  // Development build: no EnforcementMAPS host, so Issue infringement is hidden (WF-S31 IR-3).
  if (await page.$('[data-testid=issue-infringement]')) throw new Error('Issue infringement shown without an EnforcementMAPS host');
  log(`overstay alert with both evidence images, elapsed ${elapsed}; 701 offered (paid to still valid)`);
  await shot('overstay');

  // Dismiss the offence alert after checking the vehicle: disability permit displayed. The scan is
  // kept with the reason, the vehicle is re-timed against twice the allowance (2h05m of 4P: not an
  // overstay), and the plate is tagged for later days.
  await page.click('[data-testid=dismiss-alert]');
  await page.waitForSelector('[data-testid=dismiss-sheet]', { visible: true });
  await shot('dismiss-sheet');
  await page.click('[data-testid=dismiss-disability_permit]');
  await page.waitForSelector('[data-testid=alert-dismissed]', { visible: true });
  await page.waitForSelector('[data-testid=dismiss-sheet]', { hidden: true });
  await waitText('Allowance doubled to 4h');
  await page.waitForSelector('[data-testid=comparison][data-tone=pending]');
  await page.waitForSelector('[data-testid=disability-doubled]');
  await shot('disability-doubled');
  const rescan = async (plate) => {
    await page.click('[data-testid=next-scan]');
    await page.waitForSelector('[data-testid=shutter]:not([disabled])');
    await page.click('[data-testid=shutter]');
    await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
    if (plate) await type('[data-testid=plate-input]', plate);
    await page.click('[data-testid=check]');
  };
  // A later day (no eval: the production CSP forbids it): the tag was last confirmed in the past
  // and the dismissed timing has ended.
  const newDay = () => page.evaluate(() => new Promise((res, rej) => {
    const req = indexedDB.open('platewatch');
    req.onsuccess = () => {
      const tx = req.result.transaction(['flags', 'observations'], 'readwrite');
      const f = tx.objectStore('flags');
      f.getAll().onsuccess = (e) => { for (const x of e.target.result) f.put({ ...x, confirmedDay: '2000-01-01' }); };
      const o = tx.objectStore('observations');
      // Yesterday's restriction periods have ended (running and dismissed timings alike).
      o.getAll().onsuccess = (e) => { for (const x of e.target.result) if (x.status === 'dismissed' || x.status === 'active') o.put({ ...x, windowEndsAt: 1 }); };
      tx.oncomplete = () => res(undefined);
      tx.onerror = () => rej(tx.error);
    };
  }));
  // Same day: re-sighting timed against 4P, still within allowance (too early: Record anyway).
  await rescan();
  await page.waitForSelector('[data-testid=too-early]', { visible: true, timeout: 20000 });
  await page.click('[data-testid=too-early-record]');
  await page.waitForSelector('[data-testid=comparison][data-tone=pending]', { timeout: 20000 });
  await page.waitForSelector('[data-testid=disability-doubled]');
  log('overstay dismissed for a disability permit: scan kept with reason; re-timed against 2 × allowance (within 4P)');

  await newDay();
  await rescan();
  await page.waitForSelector('[data-testid=flag-sheet]', { visible: true, timeout: 20000 });
  await waitText('Previous disability permit vehicle — check vehicle for displayed permit');
  await shot('flag-sheet');
  await page.click('[data-testid=flag-confirm]');
  // Disability confirmed: a new sighting timed against twice the allowance.
  await page.waitForSelector('[data-testid=result-recorded] [data-testid=disability-doubled]', { timeout: 20000 });
  // End that timing so the next scan is a new sighting again.
  await page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction('observations', 'readwrite');
      const o = tx.objectStore('observations');
      o.getAll().onsuccess = (ev) => { for (const x of ev.target.result) if (x.status === 'active') o.put({ ...x, status: 'reset' }); };
      tx.oncomplete = () => res(undefined);
    };
  }));
  await newDay();
  await rescan();
  await page.waitForSelector('[data-testid=flag-sheet]', { visible: true, timeout: 20000 });
  await page.click('[data-testid=flag-dismiss]');
  await page.waitForSelector('[data-testid=result-recorded]', { timeout: 20000 });
  // Timed as signed in a paid space: payment check; no payment found → 702 at the first scan (WF-S30 30c).
  await openManualCheck();
  await page.click('[data-testid=pay-not-found]');
  await click('PayStay 338851200001');
  await page.$eval('[data-testid=pay-save]', (b) => b.click());
  await page.waitForSelector('[data-testid=offence-offer][data-code="702"]', { visible: true });
  await shot('702-no-payment');
  // Only this vehicle's tag: the permit added at the vehicle, and the visitor permit tag, of the permit-zone steps stay.
  const tags = await page.evaluate(() => new Promise((res) => { indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('flags').objectStore('flags').getAll().onsuccess = (c) => res(c.target.result.filter((f) => f.source !== 'manual' && f.kind !== 'visitor').length); }; }));
  if (tags !== 0) throw new Error('tag not removed after Dismiss');
  log('next day: known-vehicle check — Confirmed (timed against 2 ×, tag kept), then Dismiss (tag removed, timed as signed); no payment found → 702 offered');

  // WF-S28: A8C123 is a look-alike (8·B) of ABC123, timed on this segment → "Possible earlier
  // sighting" straight away (no near-match sheet); Next scan stays disabled until a choice.
  await rescan('A8C123');
  await page.waitForSelector('[data-testid=result-possible]', { visible: true, timeout: 20000 });
  if (!(await page.$eval('[data-testid=next-scan]', (b) => b.disabled))) throw new Error('Next scan enabled during a look-alike decision');
  await shot('possible-earlier-sighting');
  await page.click('[data-testid=possible-same]');
  // Same vehicle → a rescan of ABC123 within its allowance: too early (8 Dec 1.2), Record anyway.
  await page.waitForSelector('[data-testid=too-early]', { visible: true, timeout: 20000 });
  await page.click('[data-testid=too-early-record]');
  await page.waitForSelector('[data-testid=lookalike-link]', { visible: true });
  await waitText('A8C123');
  // 8AD999 is a look-alike of the hot-list plate BAD999 → verify interrupt; "Not the hot-list vehicle".
  await rescan('8AD999');
  await page.waitForSelector('[data-testid=hot-lookalike]', { visible: true, timeout: 20000 });
  await shot('hot-lookalike');
  await page.click('[data-testid=hot-lookalike-not]');
  await openManualCheck();
  await page.click('[data-testid=pay-not-found]');
  await click('PayStay 338851200001');
  await page.$eval('[data-testid=pay-save]', (b) => b.click());
  await page.waitForSelector('[data-testid=offence-offer]', { visible: true });
  // End the 8AD999 test timing: it is itself a look-alike of BAD999 and would (rightly) route the
  // next BAD999 scan to "Possible earlier sighting".
  await page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction('observations', 'readwrite');
      const o = tx.objectStore('observations');
      o.getAll().onsuccess = (ev) => { for (const x of ev.target.result) if (x.plate === '8AD999') o.put({ ...x, status: 'reset' }); };
      tx.oncomplete = () => res(undefined);
    };
  }));
  log('look-alikes: timed (8·B) → possible earlier sighting → linked as same vehicle; hot-list look-alike → verify → not the hot-list vehicle');

  // Hot list alert while working the timed list (manual correction of OCR text).
  await page.click('[data-testid=next-scan]');
  await page.waitForSelector('[data-testid=shutter]:not([disabled])');
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  await type('[data-testid=plate-input]', 'BAD999');
  await page.click('[data-testid=check]');
  await page.waitForSelector('[data-testid=hot-alert]', { timeout: 20000 });
  // Owner 25/11/2026: a blocking officer-safety pop-up — plate, vehicle, alert message, More
  // information, CODE 1 or SAFE & CLEAR; officer number asked for in the pop-up when not set.
  await page.waitForSelector('[data-testid=hot-popup]', { visible: true, timeout: 20000 });
  const popText = await page.$eval('[data-testid=hot-popup]', (el) => el.innerText);
  if (!/Extreme risk/i.test(popText) || !/Toyota · Wagon · Blue/.test(popText) || !/Spitting/i.test(popText) || !/Do not approach/.test(popText)) throw new Error(`hot pop-up details missing: ${popText.slice(0, 300)}`);
  if (!(await page.$('[data-testid=hot-countdown]'))) throw new Error('no countdown to the soft Code 1');
  await page.click('[data-testid=hot-more]');
  await page.waitForSelector('[data-testid=hot-profile]', { visible: true });
  await waitText('Male, 40s');
  await shot('hot-popup');
  // Everything else is covered: the pop-up is above the result screen.
  const covered = await page.evaluate(() => { const b = document.querySelector('[data-testid=next-scan]').getBoundingClientRect(); const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !!top?.closest('[data-testid=hot-popup]'); });
  if (!covered) throw new Error('Next scan reachable while the hot-list pop-up is open');
  if (!(await page.$eval('[data-testid=hot-safe-clear]', (b) => b.disabled))) throw new Error('Dismiss enabled without an officer number');
  if (!(await page.$eval('[data-testid=hot-interaction]', (b) => b.disabled))) throw new Error('Confirmed enabled without an officer number');
  if (await page.$eval('[data-testid=hot-code1]', (b) => b.disabled)) throw new Error('CODE 1 must never be blocked');
  await type('[data-testid=hot-officer]', '4471');
  await type('[data-testid=hot-note]', 'Driver in the car, did not approach');
  // A reload keeps the pop-up: the officer cannot get past it without answering.
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('[data-testid=hot-popup]', { visible: true, timeout: 20000 });
  await type('[data-testid=hot-officer]', '4471');
  await type('[data-testid=hot-note]', 'Driver in the car, did not approach');
  await page.click('[data-testid=hot-safe-clear]');
  await page.waitForFunction(() => !document.querySelector('[data-testid=hot-popup]'), { timeout: 10000 });
  log('hot-list match: blocking pop-up (vehicle, alert message, profile, countdown) survives a reload; Dismiss (SAFE & CLEAR) with officer 4471 and a note');
  // Scan again: the answer is shown on the result and logged with the note.
  await page.goto(timedUrl.replace('#/list/', '#/scan/'));
  await page.waitForSelector('[data-testid=shutter]:not([disabled])', { timeout: 20000 });
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  await type('[data-testid=plate-input]', 'BAD999');
  await page.click('[data-testid=check]');
  await page.waitForSelector('[data-testid=hot-popup]', { visible: true, timeout: 20000 });
  // A hit that appears within a second of the last answer is held briefly (a double tap is not an answer).
  await page.waitForSelector('[data-testid=hot-interaction]:not([disabled])', { visible: true, timeout: 5000 });
  await page.click('[data-testid=hot-interaction]');
  await page.waitForSelector('[data-testid=hot-acked][data-response=interaction]', { visible: true });
  await waitText('INTERACTION');
  await waitText('4471');
  if (await page.$eval('[data-testid=next-scan]', (b) => b.disabled)) throw new Error('Next scan still disabled after answering');
  await shot('hot-alert');
  const logged = await page.evaluate(() => new Promise((res, rej) => {
    const r = indexedDB.open('platewatch');
    r.onerror = () => rej(r.error);
    r.onsuccess = () => { const q = r.result.transaction('hotEvents').objectStore('hotEvents').getAll(); q.onsuccess = () => res(q.result.filter((e) => e.kind === 'acknowledged').map((e) => [e.response, e.officerNumber, e.note ?? ''])); };
  }));
  if (!logged.some(([r, o, n]) => r === 'safe_clear' && o === '4471' && n === 'Driver in the car, did not approach')) throw new Error(`answer not logged: ${JSON.stringify(logged)}`);
  if (!logged.some(([r, o]) => r === 'interaction' && o === '4471')) throw new Error(`Confirmed not logged: ${JSON.stringify(logged)}`);
  log('answered Dismiss, then Confirmed — interaction: shown on the result, logged on the plate history with the note; Next scan enabled');

  // Permit holder on a linked allow list: recorded, green "Permit valid", and still valid when
  // scanned again (no allowance clock, so never an overstay). RES002 was saved without "Add".
  for (const plate of ['RES001', 'RES001', 'RES002']) {
    await page.click('[data-testid=next-scan]');
    await page.waitForSelector('[data-testid=shutter]:not([disabled])');
    await page.click('[data-testid=shutter]');
    await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
    await type('[data-testid=plate-input]', plate);
    await page.click('[data-testid=check]');
    // Owner 15/12/2026: a valid permit that applies here is recorded at once; no permit pop-up.
    await page.waitForSelector('[data-testid=result-exempt]', { timeout: 20000 });
    if (await page.$('[data-testid=permit-sheet]')) throw new Error(`${plate}: a valid permit that applies here opened the permit pop-up`);
    const permitText = await page.$eval('[data-testid=result-exempt]', (el) => el.textContent);
    const permitClass = await page.$eval('[data-testid=result-exempt]', (el) => el.className);
    if (!/Permit valid/.test(permitText) || !/List/.test(permitText)) throw new Error(`permit result for ${plate} was "${permitText}"`);
    if (!/border-active\b/.test(permitClass)) throw new Error('permit result is not green (CivicMAPS --status-active)');
    await waitText('Saved · SHA-256');
  }
  await shot('permit-valid');
  log('RSP permit on the street: recorded at once as green "Permit valid" (no pop-up); again on re-scan');

  // Tagged vehicles (development build): an emergency dismissal tags the plate; the tag is removed
  // from Settings → Tagged vehicles (CommandMAPS dashboard once integrated).
  await page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction('flags', 'readwrite');
      tx.objectStore('flags').put({ key: 'EMR001', plate: 'EMR001', kind: 'emergency', createdAt: Date.now(), sourceScanId: 'x', confirmedDay: '2000-01-01' });
      tx.oncomplete = () => res(undefined);
    };
  }));
  await page.goto(`${ORIGIN}/#/new`);
  await page.click('[data-testid=permits-link]');
  await page.waitForSelector('[data-testid=tag-row]', { visible: true });
  await shot('tags');
  await page.click('[data-testid=tag-remove]');
  await page.waitForSelector('[data-testid=confirm-ok]', { visible: true });
  await page.click('[data-testid=confirm-ok]');
  await waitText('No permits listed');
  log('tagged vehicles: listed and removed in the development build');

  // Owner direction 09/12/2026: Disability & PX2 permits; an officer adds an interstate PX2 permit by
  // plate (state, number, expiry), and the count follows. Owner 11/12/2026: the link moved from Home
  // to Add list (the header +), to keep Home uncluttered.
  await page.goto(`${ORIGIN}/#/lists`);
  await page.waitForSelector('[data-testid=list-search]', { visible: true });
  if (await page.$('[data-testid=permits-link]')) throw new Error('permits link should not be on Home');
  await page.click('[data-testid=header-new-list]');
  await page.waitForFunction(() => (document.querySelector('[data-testid=permits-count]')?.textContent.trim() ?? '') !== '');
  if ((await page.$eval('[data-testid=permits-count]', (e) => e.textContent.trim())) !== '0') throw new Error('permit count should start at 0');
  await page.click('[data-testid=permits-link]');
  await page.waitForSelector('[data-testid=permit-add]', { visible: true });
  await page.click('[data-testid=permit-add]');
  await page.waitForSelector('[data-testid=permit-form]', { visible: true });
  await page.click('[data-testid=permit-save]');
  await waitText('Enter the vehicle’s number plate.');
  await page.type('[data-testid=permit-plate]', 'nsw px2 1');
  await page.click('[data-testid=permit-kind-px2]');
  await page.select('[data-testid=permit-state]', 'NSW');
  await page.type('[data-testid=permit-number]', 'MPS-778812');
  await page.$eval('[data-testid=permit-expires]', (el) => { el.value = '2099-06-30'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('[data-testid=permit-save]');
  await page.waitForSelector('[data-testid=permit-list] [data-testid=tag-row]', { visible: true });
  const permitRow = await page.$eval('[data-testid=permit-list]', (e) => e.textContent.replace(/\s+/g, ' '));
  if (!/NSWPX21/.test(permitRow) || !/PX2 permit vehicle/.test(permitRow) || !/NSW · MPS-778812 · expires/.test(permitRow)) throw new Error(`permit row: ${permitRow}`);
  await shot('permit-list');
  const stored = await page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      e.target.result.transaction('flags').objectStore('flags').get('NSWPX21').onsuccess = (ev) => res(ev.target.result);
    };
  }));
  if (stored?.kind !== 'px2' || stored.source !== 'manual' || stored.confirmedDay !== '' || stored.permit?.expires !== '2099-06-30') throw new Error(`stored permit: ${JSON.stringify(stored)}`);
  await page.goto(`${ORIGIN}/#/new`);
  await page.waitForFunction(() => (document.querySelector('[data-testid=permits-count]')?.textContent.trim() ?? '') !== '');
  if ((await page.$eval('[data-testid=permits-count]', (e) => e.textContent.trim())) !== '1') throw new Error('permit count should be 1');
  await page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction('flags', 'readwrite');
      tx.objectStore('flags').delete('NSWPX21');
      tx.oncomplete = () => res(undefined);
    };
  }));
  await shot('add-list-permits');
  log('permit list: not on Home, opened from Add list; interstate PX2 permit added with state, number and expiry; count follows');

  // A disability & PX2 permits CSV is accepted by Import lists and by Settings → Import backup;
  // both report the permits added (not "0 lists").
  const permitsCsv = join(dir, 'interstate-permits.csv');
  await writeFile(permitsCsv, ['plate,kind,state,permit_number,expires', 'CSVDPS1,disability,NSW,MPS-1,2099-01-31', 'CSVPX21,px2,QLD,,', 'BADROW1,resident,,,', ''].join('\n'));
  await page.goto(`${ORIGIN}/#/import`);
  await page.waitForSelector('[data-testid=import-file]');
  await (await page.$('[data-testid=import-file]')).uploadFile(permitsCsv);
  await page.waitForSelector('[data-testid=import-permits]', { visible: true });
  const importPlan = await page.$eval('[data-testid=import-permits]', (e) => e.textContent.replace(/\s+/g, ' '));
  if (!/2 disability\/PX2 permits added/.test(importPlan)) throw new Error(`import plan: ${importPlan}`);
  await waitText('Disability & PX2 permits (CSV)');
  if (!/must be disability or PX2/.test(await page.$eval('[data-testid=import-issues]', (e) => e.textContent))) throw new Error('bad permit row not reported');
  await shot('permits-csv-import');
  await page.click('[data-testid=import-save]');
  await waitNotice('Imported: 2 permit(s).');
  await page.goto(`${ORIGIN}/#/new`);
  await page.waitForFunction(() => document.querySelector('[data-testid=permits-count]')?.textContent.trim() === '2');
  if ((await page.$eval('[data-testid=permits-count]', (e) => e.textContent.trim())) !== '2') throw new Error('permit count should be 2 after the CSV import');
  const clearPermits = () => page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction('flags', 'readwrite');
      tx.objectStore('flags').clear();
      tx.oncomplete = () => res(undefined);
    };
  }));
  await clearPermits();
  await page.goto(`${ORIGIN}/#/settings/data`);
  await page.waitForSelector('[data-testid=backup-file]');
  await (await page.$('[data-testid=backup-file]')).uploadFile(permitsCsv);
  await waitNotice('2 permit(s) imported.');
  const viaBackup = await page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      e.target.result.transaction('flags').objectStore('flags').getAll().onsuccess = (ev) => res(ev.target.result.map((f) => `${f.key}:${f.kind}`).sort());
    };
  }));
  if (JSON.stringify(viaBackup) !== '["CSVDPS1:disability","CSVPX21:px2"]') throw new Error(`permits via Import backup: ${JSON.stringify(viaBackup)}`);
  await clearPermits();
  log('permits CSV: accepted by Import lists and by Import backup; both report the permit count');

  // Field test 2026-12-07 1.2: a plate timed on Smith St and scanned on another segment is "Seen
  // elsewhere"; the earlier timing stays open until the officer confirms, which closes it and starts
  // the timing here.
  const elsewhereTimings = () => page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      e.target.result.transaction('observations').objectStore('observations').getAll().onsuccess = (ev) =>
        res(ev.target.result.filter((o) => o.plate === 'ELS001').map((o) => `${o.listId}:${o.status}:${o.closedReason ?? ''}`).sort());
    };
  }));
  await page.goto(timedUrl.replace('#/list/', '#/scan/'));
  await page.waitForSelector('[data-testid=shutter]:not([disabled])', { timeout: 20000 });
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  await type('[data-testid=plate-input]', 'ELS001');
  await page.click('[data-testid=check]');
  await page.waitForSelector('[data-testid=result-recorded]', { timeout: 20000 });
  await page.evaluate((id) => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction('lists', 'readwrite');
      const store = tx.objectStore('lists');
      store.get(id).onsuccess = (ev) => { const l = ev.target.result; store.put({ ...l, id: 'smoke-elsewhere', name: 'Brunswick St 2P', segment: { ...l.segment, street: 'Brunswick Street' } }); };
      tx.oncomplete = () => res(undefined);
    };
  }), timedId);
  await page.goto(`${ORIGIN}/#/scan/smoke-elsewhere`);
  await page.waitForSelector('[data-testid=shutter]:not([disabled])', { timeout: 20000 });
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  await type('[data-testid=plate-input]', 'ELS001');
  await page.click('[data-testid=check]');
  await page.waitForSelector('[data-testid=seen-elsewhere] [data-testid=confirm-elsewhere]', { visible: true, timeout: 20000 });
  const seen = await page.$eval('[data-testid=seen-elsewhere]', (el) => el.innerText);
  if (!/Seen elsewhere: Smith/.test(seen)) throw new Error(`seen elsewhere names the segment: "${seen}"`);
  if (await page.$('[data-testid=proceed-timing]')) throw new Error('Proceed offered while a timing elsewhere is open');
  if (JSON.stringify(await elsewhereTimings()) !== JSON.stringify([`${timedId}:active:`])) throw new Error(`earlier timing must stay open: ${await elsewhereTimings()}`);
  await shot('seen-elsewhere');
  await page.click('[data-testid=confirm-elsewhere]');
  await page.waitForSelector('[data-testid=closed-elsewhere]', { visible: true, timeout: 20000 });
  const after = await elsewhereTimings();
  if (JSON.stringify(after) !== JSON.stringify([`${timedId}:reset:seen_elsewhere`, 'smoke-elsewhere:active:'].sort())) throw new Error(`confirm closes the earlier timing and starts this one: ${after}`);
  log('seen elsewhere: earlier timing stays open until Confirm; Confirm closes it and starts the timing here');

  // Owner 24/12/2026: a scan with no list is check only. The open timing is shown and left running.
  await page.goto(`${ORIGIN}/#/scan/platewatch:no-list`);
  await page.waitForSelector('[data-testid=shutter]:not([disabled])', { timeout: 20000 });
  if (/hot list/i.test(await page.evaluate(() => document.body.innerText))) throw new Error('no-list scan is labelled a hot list scan');
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  await type('[data-testid=plate-input]', 'ELS001');
  await page.click('[data-testid=check]');
  await page.waitForSelector('[data-testid=result-no-list]', { visible: true, timeout: 20000 });
  if (!/Brunswick/.test(await page.$eval('[data-testid=open-timings]', (el) => el.innerText))) throw new Error('no-list scan does not name the open timing\'s segment');
  if (await page.$('[data-testid=confirm-elsewhere]')) throw new Error('no-list scan offers to close a timing');
  if (JSON.stringify(await elsewhereTimings()) !== JSON.stringify(after)) throw new Error(`no-list scan changed the timings: ${await elsewhereTimings()}`);
  await shot('no-list-result');
  const noListRecord = await page.$eval('a[href^="#/record/"]', (a) => a.href);
  await page.goto(noListRecord);
  await waitText('No list');
  await shot('no-list-record');
  await page.goto(`${ORIGIN}/#/history/today`);
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid=history-list-name]')].some((e) => e.textContent === 'No list'), { timeout: 20000 });
  // Its record is not one of the plate's scans on a list; the checks below count those.
  await page.evaluate((id) => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction('scans', 'readwrite');
      tx.objectStore('scans').delete(id);
      tx.oncomplete = () => res(undefined);
    };
  }), noListRecord.split('/').at(-1));
  log('no-list scan: hot lists and open timings checked, the timing left running, recorded as "No list"');

  // Owner 26/12/2026: another council's hot list is checked too. The pop-up names the council, not its private fields.
  await page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction('kv', 'readwrite');
      tx.objectStore('kv').put({ scope: '', rev: 'smoke', lists: [{ id: 'shared-hot:copp', type: 'hot', name: 'COPP hot list', notes: '', createdAt: 0, updatedAt: 0, source: { origin: 'system' }, sharedBy: 'copp',
        entries: [{ id: 'sh-smoke', plate: 'SHR777', key: 'SHR777', risks: [], riskLevel: 'high', registrationType: 'private', make: 'Mazda', bodyType: 'sedan', colour: 'Red', notes: '', alertMessage: 'Do not approach', addedAt: 0 }] }] }, 'sharedHotLists');
      tx.oncomplete = () => res(undefined);
    };
  }));
  await page.goto(`${ORIGIN}/#/scan/platewatch:no-list`);
  await page.waitForSelector('[data-testid=shutter]:not([disabled])', { timeout: 20000 });
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  await type('[data-testid=plate-input]', 'SHR777');
  await page.click('[data-testid=check]');
  await page.waitForSelector('[data-testid=hot-popup]', { visible: true, timeout: 20000 });
  const sharedPop = await page.$eval('[data-testid=hot-popup]', (el) => el.innerText);
  if (!/Reported by COPP/.test(sharedPop) || !/Do not approach/.test(sharedPop) || !/Mazda/.test(sharedPop)) throw new Error(`shared hot-list pop-up: ${sharedPop.slice(0, 300)}`);
  await shot('hot-popup-shared');
  if (await page.$('[data-testid=hot-officer]')) await type('[data-testid=hot-officer]', '4471');
  await page.waitForSelector('[data-testid=hot-safe-clear]:not([disabled])', { visible: true, timeout: 5000 });
  await page.click('[data-testid=hot-safe-clear]');
  await page.waitForFunction(() => !document.querySelector('[data-testid=hot-popup]'), { timeout: 10000 });
  await page.goto(`${ORIGIN}/#/history/today`);
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid=history-list-name]')].some((e) => e.textContent === 'COPP hot list'), { timeout: 20000 });
  await page.goto(`${ORIGIN}/#/lists`);
  await waitText('Lists');
  if (/COPP hot list/.test(await page.evaluate(() => document.body.innerText))) throw new Error('another council\'s hot list is offered on Lists');
  // Leave the device as it was for the counts below.
  await page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction(['scans', 'kv', 'hotEvents'], 'readwrite');
      tx.objectStore('kv').delete('sharedHotLists');
      for (const store of ['scans', 'hotEvents']) tx.objectStore(store).openCursor().onsuccess = (c) => { const cur = c.target.result; if (!cur) return; if (cur.value.plate === 'SHR777') cur.delete(); cur.continue(); };
      tx.oncomplete = () => res(undefined);
    };
  }));
  log('another council\'s hot list: pop-up names the council; recorded in history, not offered on Lists');

  // Review of the same: a disability permit chosen while the timing waits for that Confirm keeps
  // the timing (2 × allowance); Confirm closes the earlier one and starts it here.
  const timingsOf = (plate) => page.evaluate((plate) => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      e.target.result.transaction('observations').objectStore('observations').getAll().onsuccess = (ev) =>
        res(ev.target.result.filter((o) => o.plate === plate).map((o) => `${o.listId}:${o.status}:${o.closedReason ?? ''}:${o.concession?.kind ?? ''}`).sort());
    };
  }), plate);
  for (const [id, plate] of [[timedId, 'ELS002'], ['smoke-elsewhere', 'ELS002']]) {
    await page.goto(`${ORIGIN}/#/`);
    await page.goto(`${ORIGIN}/#/scan/${encodeURIComponent(id)}`);
    await page.waitForSelector('[data-testid=shutter]:not([disabled])', { timeout: 20000 });
    await page.click('[data-testid=shutter]');
    await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
    await type('[data-testid=plate-input]', plate);
    await page.click('[data-testid=check]');
  }
  await page.waitForSelector('[data-testid=seen-elsewhere] [data-testid=confirm-elsewhere]', { visible: true, timeout: 20000 });
  await page.click('[data-testid=dismiss-sighting]');
  await page.waitForSelector('[data-testid=dismiss-disability_permit]:not([disabled])', { visible: true, timeout: 20000 });
  await page.click('[data-testid=dismiss-disability_permit]');
  await page.waitForFunction(() => /Disability permit displayed/.test(document.querySelector('[data-testid=result-proceed]')?.innerText ?? ''), { timeout: 20000 });
  const heldLabel = await page.$eval('[data-testid=confirm-elsewhere]', (el) => el.innerText);
  if (!/start here/.test(heldLabel)) throw new Error(`after a disability dismissal Confirm still starts the timing here: "${heldLabel}"`);
  if (await page.$('[data-testid=dismiss-sighting]')) throw new Error('Dismiss offered again after a dismissal');
  await page.click('[data-testid=confirm-elsewhere]');
  await page.waitForSelector('[data-testid=closed-elsewhere]', { visible: true, timeout: 20000 });
  await page.waitForSelector('[data-testid=disability-doubled]', { visible: true, timeout: 20000 });
  const held = await timingsOf('ELS002');
  if (JSON.stringify(held) !== JSON.stringify([`${timedId}:reset:seen_elsewhere:`, 'smoke-elsewhere:active::disability'].sort())) throw new Error(`disability dismissal then Confirm starts the timing here, doubled: ${held}`);
  const heldScan = await page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      e.target.result.transaction('scans').objectStore('scans').getAll().onsuccess = (ev) =>
        res(ev.target.result.filter((x) => x.plate === 'ELS002' && x.listId === 'smoke-elsewhere').map((x) => `${x.outcome}:${x.alertDismissal?.reason ?? ''}:${x.timingHeld ?? ''}`));
    };
  }));
  if (JSON.stringify(heldScan) !== JSON.stringify(['recorded:disability_permit:'])) throw new Error(`the started scan keeps the dismissal: ${heldScan}`);
  await shot('seen-elsewhere-disability');
  log('seen elsewhere after a disability dismissal: Confirm closes the earlier timing and starts this one at 2 × allowance, dismissal kept');

  // Field test 2026-12-07 6.1: Scans · <plate> cards with a long list name and the FIRST SIGHTING
  // pill stay within a 412 px screen; the name ends with an ellipsis.
  const renameList = (id, name) => page.evaluate((id, name) => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction('lists', 'readwrite');
      const store = tx.objectStore('lists');
      let old = '';
      store.get(id).onsuccess = (ev) => { old = ev.target.result.name; store.put({ ...ev.target.result, name }); };
      tx.oncomplete = () => res(old);
    };
  }), id, name);
  const elsewhereName = await renameList('smoke-elsewhere', 'w-MARLBOROUGH-woodstock-dead_end');
  await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(`${ORIGIN}/#/plate/ELS001/scans`);
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid=history-scan]')].some((c) => /first sighting/i.test(c.innerText) && c.innerText.includes('w-MARLBOROUGH')), { timeout: 20000 });
  // Also with Android's larger font sizes (the text, not the screen, grows).
  for (const scale of ['100%', '115%', '130%']) {
  await page.evaluate((scale) => { document.documentElement.style.fontSize = scale; }, scale);
  const fit = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-testid=history-scan]')];
    const name = cards.map((c) => c.querySelector('[data-testid=history-list-name]')).find((n) => n?.textContent.includes('w-MARLBOROUGH'));
    return {
      scroll: document.documentElement.scrollWidth, width: 412,
      right: Math.max(...cards.map((c) => c.getBoundingClientRect().right)),
      ellipsis: name ? getComputedStyle(name).textOverflow : 'missing',
    };
  });
  if (fit.scroll > fit.width || fit.right > fit.width) throw new Error(`Scans cards overflow 412 px at font ${scale}: ${JSON.stringify(fit)}`);
  if (fit.ellipsis !== 'ellipsis') throw new Error(`long list names must end with an ellipsis: ${JSON.stringify(fit)}`);
  }
  await shot('plate-scans-412');
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  await page.goto(`${ORIGIN}/#/`);
  await renameList('smoke-elsewhere', elsewhereName);
  log('Scans · plate at 412 px: long list name and FIRST SIGHTING pill, no horizontal scroll, name ends with …');

  // Field test 2026-12-07 1.3: past its allowance the first sighting shows EXPIRED in history and
  // on the list, while the timing stays open (a rescan here would be an overstay).
  await page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction('observations', 'readwrite');
      const store = tx.objectStore('observations');
      store.getAll().onsuccess = (ev) => {
        for (const o of ev.target.result) if (o.plate === 'ELS001' && o.status === 'active') store.put({ ...o, startedAt: o.startedAt - 3 * 3600_000, allowanceEndsAt: Date.now() - 60_000 });
      };
      tx.oncomplete = () => res(undefined);
    };
  }));
  await page.goto(`${ORIGIN}/#/plate/ELS001/scans`);
  await page.waitForSelector('[data-testid=history-scan] [data-testid=expired-chip]', { visible: true, timeout: 20000 });
  await page.goto(`${ORIGIN}/#/list/smoke-elsewhere`);
  await page.waitForSelector('[data-testid=expired-chip]', { visible: true, timeout: 20000 });
  if (!(await elsewhereTimings()).includes('smoke-elsewhere:active:')) throw new Error('an EXPIRED timing stays open');
  await shot('expired-first-sighting');
  log('first sighting past its allowance shows EXPIRED in history and on the list; the timing stays open');

  // Field test 2026-12-07 1.4: on the overstay, Issue asks "Same position? (tyre/valve)" first; No
  // stops there, Yes goes on to the hand-off. The answer is kept on the record.
  await page.goto(`${ORIGIN}/#/scan/smoke-elsewhere`);
  await page.evaluate(() => { window.EnforcementMAPS = { handoffVersions: ['1.0', '1.1'], startInfringement: async () => ({ status: 'cancelled' }) }; });
  await page.waitForSelector('[data-testid=shutter]:not([disabled])', { timeout: 20000 });
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  await type('[data-testid=plate-input]', 'ELS001');
  await page.click('[data-testid=check]');
  await page.waitForSelector('[data-testid=comparison][data-tone=alert]', { timeout: 20000 });
  await page.waitForSelector('[data-testid=issue-infringement]', { visible: true, timeout: 20000 });
  await page.click('[data-testid=issue-infringement]');
  await page.waitForSelector('[data-testid=position-check]', { visible: true });
  await shot('position-check');
  await page.click('[data-testid=position-moved]');
  await page.waitForSelector('[data-testid=position-check]', { hidden: true });
  if (await page.$('[data-testid=handoff-sheet]')) throw new Error('hand-off opened after "No — it has moved"');
  await page.click('[data-testid=issue-infringement]');
  await page.waitForSelector('[data-testid=position-check]', { visible: true });
  await page.click('[data-testid=position-same]');
  await page.waitForSelector('[data-testid=handoff-sheet]', { visible: true, timeout: 20000 });
  await page.$eval('[data-testid=handoff-sheet] .btn-ghost:last-child', (b) => b.click());
  await page.waitForSelector('[data-testid=handoff-sheet]', { hidden: true });
  const answers = await page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      e.target.result.transaction('scans').objectStore('scans').getAll().onsuccess = (ev) =>
        res(ev.target.result.filter((x) => x.plate === 'ELS001' && x.outcome === 'overstay').map((x) => x.positionCheck?.answer ?? 'none'));
    };
  }));
  if (JSON.stringify(answers) !== '["same"]') throw new Error(`position answer on the overstay record: ${answers}`);
  log('overstay → Issue asks "Same position? (tyre/valve)": No stops; Yes opens the hand-off; the answer is on the record');

  // Owner 29/12/2026: leaving the alert screen, even with the app closed, does not lose the 701. It is
  // issued from the record, opened from Alerts today, on the second scan: no third scan.
  const second = await page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const store = e.target.result.transaction('scans', 'readwrite').objectStore('scans');
      store.getAll().onsuccess = (ev) => {
        const rows = ev.target.result.filter((x) => x.plate === 'ELS001');
        const scan = rows.find((x) => x.outcome === 'overstay');
        // The question has not been answered yet on this alert.
        const { positionCheck: _answered, ...unanswered } = scan;
        store.put(unanswered);
        res({ id: scan.id, scans: rows.length });
      };
    };
  }));
  await page.goto(`${ORIGIN}/#/alerts`);
  await page.reload();
  await page.evaluate(() => {
    window.EnforcementMAPS = {
      handoffVersions: ['1.0', '1.1'],
      startInfringement: async (h) => { window.__overstayHandoff = h; return { status: 'issued', number: '04471261121003836393', offenceCode: '701', issuedAt: Date.now() }; },
    };
  });
  // Owner 31/12/2026: the alert left behind waits at the bell, kept over the restart, and opens its record.
  await page.waitForSelector(`[data-testid=alert-row][href="#/record/${second.id}"]`, { visible: true, timeout: 20000 });
  const undealt = 'ELS001 · 701 not issued or dismissed.';
  await page.click('[data-testid=notice-bell]');
  await page.waitForSelector('[data-testid=notice-panel]', { visible: true });
  await shot('notice-alert');
  const alertNotice = await page.evaluateHandle((t) => [...document.querySelectorAll('[data-testid=notice-open]')].find((e) => e.textContent.includes(t)), undealt);
  if (!alertNotice.asElement()) throw new Error(`the alert left is not behind the bell: ${await page.$eval('[data-testid=notice-panel]', (e) => e.innerText)}`);
  await alertNotice.asElement().click();
  await page.waitForSelector('[data-testid=record-issue-701]', { visible: true, timeout: 20000 });
  if (!page.url().endsWith(`#/record/${second.id}`)) throw new Error(`the alert opened ${page.url()}`);
  await page.goBack();
  await page.waitForSelector(`[data-testid=alert-row][href="#/record/${second.id}"]`, { visible: true, timeout: 20000 });
  await page.click(`[data-testid=alert-row][href="#/record/${second.id}"]`);
  await page.waitForSelector('[data-testid=record-issue-701]', { visible: true, timeout: 20000 });
  await inView('[data-testid=record-issue-701]');
  await shot('record-issue-701');
  await checkContrast('[data-testid=record-sighting-card]', 'record-overstay-card');
  // Lists can change after the scan (Codex on #207): a street permit that has arrived stops the issue,
  // and a new hot-list entry shows its warning before anything else is asked.
  const arrive = (type, entry) => page.evaluate(({ id, type, entry }) => new Promise((resolve, reject) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction(['lists', 'scans'], 'readwrite');
      const lists = tx.objectStore('lists');
      tx.objectStore('scans').get(id).onsuccess = (ev) => {
        const streets = [ev.target.result.meta.segment.street];
        if (entry) lists.put({ id: `arrived-${type}`, type, name: `Arrived ${type}`, notes: '', createdAt: Date.now(), updatedAt: Date.now(),
          entries: [entry].flat().map((x, i) => ({ id: `arrived-${type}-${i}`, plate: 'ELS001', key: 'ELS001', addedAt: Date.now(), ...(type === 'allow' ? { streets } : {}), ...x })) });
        else lists.delete(`arrived-${type}`);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
  }), { id: second.id, type, entry });
  await arrive('allow', { permitNo: '', permitTypes: ['RSP'], label: '', validFrom: '2026-01-01', validTo: '2099-12-31' });
  await page.click('[data-testid=record-issue-701]');
  await page.waitForFunction(() => /valid permit is now held/.test(document.body.innerText), { timeout: 10000 });
  if (await page.$('[data-testid=position-check], [data-testid=handoff-sheet]')) throw new Error('record: a 701 went on although a permit is now held');
  // Two resident permits the lists cannot settle: each is asked about, and stopping at the second stops the issue.
  await arrive('allow', ['PermitA', 'PermitB'].map((label) => ({ permitNo: label, permitTypes: ['RP'], label: '', validFrom: '2026-01-01', validTo: '2099-12-31' })));
  await page.click('[data-testid=record-issue-701]');
  const permitAsked = (no) => page.waitForFunction((n) => document.querySelector('[data-testid=confirm-ok]') && document.querySelector('[aria-labelledby=confirm-title]')?.textContent.includes(n), { timeout: 10000 }, no);
  await permitAsked('PermitA');
  await page.click('[data-testid=confirm-ok]');
  await permitAsked('PermitB');
  await shot('record-permit-asked');
  await page.click('[aria-labelledby=confirm-title] [data-back]');
  await page.waitForSelector('[data-testid=confirm-ok]', { hidden: true });
  if (await page.$('[data-testid=position-check], [data-testid=handoff-sheet]')) throw new Error('record: a 701 went on past a permit the officer had not turned down');
  await arrive('allow', null);
  // Review on #207: so does a tag. Confirmed that day it stops the issue; from another day it is asked about.
  const day = await page.evaluate(() => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); });
  const emergencyTag = { key: 'ELS001', plate: 'ELS001', kind: 'emergency', createdAt: Date.now(), sourceScanId: 'other', confirmedDay: day };
  await putTag(emergencyTag);
  await page.click('[data-testid=record-issue-701]');
  await page.waitForFunction(() => /emergency vehicle · confirmed that day/.test(document.querySelector('[data-testid=toast]')?.textContent ?? ''), { timeout: 20000 });
  if (await page.$('[data-testid=position-check], [data-testid=handoff-sheet]')) throw new Error('record: a 701 went on for a confirmed emergency vehicle');
  await putTag({ ...emergencyTag, confirmedDay: '2026-01-01' });
  await page.click('[data-testid=record-issue-701]');
  await page.waitForFunction(() => /Tagged: Police/.test(document.querySelector('[aria-labelledby=confirm-title]')?.textContent ?? ''), { timeout: 10000 });
  await shot('record-tag-asked');
  await page.click('[aria-labelledby=confirm-title] [data-back]');
  await page.waitForSelector('[data-testid=confirm-ok]', { hidden: true });
  if (await page.$('[data-testid=position-check], [data-testid=handoff-sheet]')) throw new Error('record: a 701 went on past a tag not answered');
  await dropTag('ELS001');
  await arrive('hot', { risks: ['weapon_sighted'], riskLevel: 'extreme', registrationType: '', make: 'Toyota', bodyType: '', colour: '', notes: '', alertMessage: 'Do not approach' });
  await page.click('[data-testid=record-issue-701]');
  await page.waitForSelector('[data-testid=hot-popup]', { visible: true, timeout: 10000 });
  if (!/Do not approach/.test(await page.$eval('[data-testid=hot-popup]', (el) => el.innerText))) throw new Error('record: hot-list warning not shown');
  if (await page.$('[data-testid=position-check], [data-testid=handoff-sheet]')) throw new Error('record: the 701 went on under a hot-list warning');
  await shot('record-hot-warning');
  if (await page.$('[data-testid=hot-officer]')) await type('[data-testid=hot-officer]', '4471');
  await page.click('[data-testid=hot-safe-clear]');
  await page.waitForSelector('[data-testid=hot-popup]', { hidden: true });
  if (await page.$('[data-testid=position-check], [data-testid=handoff-sheet]')) throw new Error('record: the 701 went on by itself after the warning');
  // Answered: the next tap goes on, the entry still listed.
  await page.click('[data-testid=record-issue-701]');
  await page.waitForSelector('[data-testid=position-check]', { visible: true });
  await page.click('[data-testid=position-moved]');
  await page.waitForSelector('[data-testid=position-check]', { hidden: true });
  if (await page.$('[data-testid=handoff-sheet]')) throw new Error('record: hand-off opened after "No — it has moved"');
  await arrive('hot', null);
  await page.click('[data-testid=record-issue-701]');
  await page.waitForSelector('[data-testid=position-check]', { visible: true });
  await page.click('[data-testid=position-same]');
  const fillHandoff = async () => {
    await page.waitForSelector('[data-testid=handoff-sheet]', { visible: true, timeout: 20000 });
    await page.select('#handoff-registrationType', 'private');
    await type('#handoff-make', 'Holden');
    await page.select('#handoff-bodyType', 'hatchback');
    await type('#handoff-colour', 'White');
    await type('[data-testid=handoff-plate-again]', 'ELS001');
    await page.waitForSelector('[data-testid=handoff-plate-match]', { visible: true });
  };
  await fillHandoff();
  // A tag that arrives with the form open is checked again at Start.
  await putTag(emergencyTag);
  await page.click('[data-testid=handoff-start]');
  await page.waitForFunction(() => /confirmed that day\. Check the vehicle again/.test(document.querySelector('[data-testid=toast]')?.textContent ?? ''), { timeout: 30000 });
  if (await page.evaluate(() => !!window.__overstayHandoff)) throw new Error('record: the 701 was handed off for a vehicle tagged while the form was open');
  // Review on #207: over even twice the time, a permit tag from another day still moves the offence time,
  // so the officer says whether it is displayed. Not displayed: the signed 2 hours. Displayed: 4 hours,
  // on the hand-off and on the issued record after a restart.
  await page.waitForSelector('[data-testid=record-issue-701]:not([disabled])', { visible: true });
  await page.evaluate((id) => new Promise((resolve, reject) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction(['scans', 'observations'], 'readwrite');
      const obs = tx.objectStore('observations');
      tx.objectStore('scans').get(id).onsuccess = (ev) => {
        const scan = ev.target.result;
        obs.get(scan.observationId).onsuccess = (o) => {
          const startedAt = scan.meta.capturedAt - 241 * 60_000;
          obs.put({ ...o.target.result, startedAt, allowanceEndsAt: startedAt + o.target.result.limitMinutes * 60_000 });
        };
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
    const issue = window.EnforcementMAPS.startInfringement;
    window.EnforcementMAPS.startInfringement = async (h) => {
      if (window.__issueNow) return issue(h);
      window.__cancelledHandoff = h;
      return { status: 'cancelled' };
    };
  }), second.id);
  const px2Tag = { ...emergencyTag, kind: 'px2', confirmedDay: '2026-01-01' };
  await putTag(px2Tag);
  await page.click('[data-testid=record-issue-701]');
  await page.waitForSelector('[data-testid=confirm-other]', { visible: true, timeout: 10000 });
  await shot('record-permit-displayed');
  await page.click('[data-testid=confirm-ok]');
  await fillHandoff();
  await page.click('[data-testid=handoff-start]');
  await page.waitForFunction(() => !!window.__cancelledHandoff, { timeout: 20000 });
  const notDisplayed = await page.evaluate(() => window.__cancelledHandoff.offence);
  if (notDisplayed.limitMinutes !== 120 || notDisplayed.concession) throw new Error(`permit not displayed: ${JSON.stringify(notDisplayed)}`);
  await page.waitForSelector('[data-testid=record-issue-701]:not([disabled])', { visible: true });
  await putTag({ ...px2Tag, confirmedDay: '2026-01-02' });
  // The tag removed or replaced elsewhere, with the question up or just before Start: the answer holds for
  // this sighting and the stored tag is left as it is, also when the hand-off is cancelled and the record
  // is left and opened again. Each round starts with the answer taken off the sighting.
  const forgetAnswer = () => page.evaluate((id) => new Promise((resolve, reject) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction('scans', 'readwrite');
      const store = tx.objectStore('scans');
      store.get(id).onsuccess = (ev) => { const { flagCheck: _, ...scan } = ev.target.result; store.put(scan); };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
  }), second.id);
  const reopenRecord = async () => {
    const hash = await page.evaluate(() => location.hash);
    await page.evaluate(() => { location.hash = '#/lists'; });
    await page.waitForSelector('[data-testid=record-issue-701]', { hidden: true });
    await page.evaluate((h) => { location.hash = h; }, hash);
    await page.waitForSelector('[data-testid=record-issue-701]:not([disabled])', { visible: true, timeout: 20000 });
  };
  const elsewhereTag = { ...px2Tag, kind: 'permit', createdAt: px2Tag.createdAt + 1000, where: { street: 'Other Road' } };
  for (const [what, atQuestion, atStart] of [
    ['removed at the question', () => dropTag('ELS001'), null],
    ['replaced at the question', () => putTag(elsewhereTag), null],
    ['replaced before Start', null, () => putTag(elsewhereTag)],
  ]) {
    await putTag({ ...px2Tag, confirmedDay: '2026-01-03' });
    await forgetAnswer();
    await reopenRecord();
    await page.click('[data-testid=record-issue-701]');
    await page.waitForSelector('[data-testid=confirm-other]', { visible: true, timeout: 10000 });
    await atQuestion?.();
    await page.evaluate(() => { delete window.__cancelledHandoff; });
    await page.click('[data-testid=confirm-other]');
    await fillHandoff();
    await atStart?.();
    await page.click('[data-testid=handoff-start]');
    await page.waitForFunction(() => !!window.__cancelledHandoff, { timeout: 20000 });
    const held = await page.evaluate(() => window.__cancelledHandoff.offence);
    if (held.limitMinutes !== 240) throw new Error(`permit displayed, tag ${what}: ${JSON.stringify(held)}`);
    const left = await tagOf('ELS001');
    if (what.startsWith('removed') ? left : left?.kind !== 'permit') throw new Error(`permit displayed, tag ${what}: stored ${JSON.stringify(left)}`);
    await page.waitForSelector('[data-testid=record-issue-701]:not([disabled])', { visible: true });
    await reopenRecord();
    await page.evaluate(() => { delete window.__cancelledHandoff; });
    await page.click('[data-testid=record-issue-701]');
    await fillHandoff();
    await page.click('[data-testid=handoff-start]');
    await page.waitForFunction(() => !!window.__cancelledHandoff, { timeout: 20000 });
    const again = await page.evaluate(() => window.__cancelledHandoff.offence);
    if (JSON.stringify(again) !== JSON.stringify(held)) throw new Error(`permit displayed, tag ${what}, cancelled and reopened: ${JSON.stringify(again)}`);
    await page.waitForSelector('[data-testid=record-issue-701]:not([disabled])', { visible: true });
  }
  // Review on #207 (P1): the plate corrected onto another vehicle's timing. "Same position" was said
  // against the other first photo, so it is asked again. The rows are put back afterwards.
  const keptAnswer = await page.evaluate((id) => new Promise((resolve, reject) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction(['scans', 'observations'], 'readwrite');
      const scans = tx.objectStore('scans');
      const obs = tx.objectStore('observations');
      const out = {};
      scans.get(id).onsuccess = (ev) => {
        out.scan = ev.target.result;
        obs.get(out.scan.observationId).onsuccess = (o) => {
          out.obs = o.target.result;
          scans.get(out.obs.firstScanId).onsuccess = (f) => {
            out.first = f.target.result;
            const startedAt = out.scan.meta.capturedAt - 180 * 60_000;
            const other = { plate: 'SYN908', key: 'SYN908' };
            const { infringement: _, positionCheck: __, ...first } = out.first;
            scans.put({ ...first, ...other, id: 'syn-first', observationId: 'syn-timing', meta: { ...first.meta, capturedAt: startedAt } });
            obs.put({ ...out.obs, ...other, id: 'syn-timing', firstScanId: 'syn-first', lastScanId: 'syn-first', scanCount: 1, startedAt, allowanceEndsAt: startedAt + out.obs.limitMinutes * 60_000 });
          };
        };
      };
      tx.oncomplete = () => { window.__keptRows = out; resolve(out.scan.positionCheck?.answer); };
      tx.onerror = () => reject(tx.error);
    };
  }), second.id);
  if (keptAnswer !== 'same') throw new Error('the position answer to be cleared is not on the sighting');
  await click('Edit plate');
  await type('#edit-plate', 'SYN908');
  await click('Save and recheck');
  await page.waitForFunction(() => /Rechecked after plate correction/.test(document.body.innerText), { timeout: 20000 });
  await reopenRecord();
  const joined = await page.evaluate((id) => new Promise((resolve) => {
    indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('scans').objectStore('scans').get(id).onsuccess = (ev) => { const { observationId, outcome } = ev.target.result; resolve({ observationId, outcome }); }; };
  }), second.id);
  if (joined.observationId !== 'syn-timing' || joined.outcome !== 'overstay') throw new Error(`the corrected sighting did not join the other timing: ${joined.observationId} ${joined.outcome}`);
  await page.click('[data-testid=record-issue-701]');
  await page.waitForSelector('[data-testid=position-check], [data-testid=handoff-sheet]', { visible: true, timeout: 20000 });
  if (!(await page.$('[data-testid=position-check]'))) throw new Error('a corrected plate kept the position answer given against another first photo');
  await page.evaluate(() => new Promise((resolve, reject) => {
    const rows = window.__keptRows;
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction(['scans', 'observations'], 'readwrite');
      tx.objectStore('scans').delete('syn-first');
      tx.objectStore('observations').delete('syn-timing');
      tx.objectStore('scans').put(rows.scan);
      tx.objectStore('scans').put(rows.first);
      tx.objectStore('observations').put(rows.obs);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
  }));
  await putTag({ ...px2Tag, confirmedDay: '2026-01-04' });
  await forgetAnswer();
  await reopenRecord();
  await page.evaluate(() => { window.__issueNow = true; });
  await page.click('[data-testid=record-issue-701]');
  await page.waitForSelector('[data-testid=confirm-other]', { visible: true, timeout: 10000 });
  await page.click('[data-testid=confirm-other]');
  await fillHandoff();
  await page.click('[data-testid=handoff-start]');
  await page.waitForSelector('[data-testid=record-locked]', { visible: true, timeout: 20000 });
  if (await page.$('[data-testid=record-issue-701]')) throw new Error('an issued overstay is still offered on the record');
  if ((await page.$eval('[data-testid=notice-log]', (e) => e.textContent)).includes(undealt)) throw new Error('an issued alert still waits behind the bell');
  const overstayHandoff = await page.evaluate(() => window.__overstayHandoff);
  if (overstayHandoff?.offence.suggestedCode !== '701' || overstayHandoff.sighting.scanId !== second.id)
    throw new Error(`the 701 from the record is not on the second scan: ${JSON.stringify(overstayHandoff)?.slice(0, 600)}`);
  if (overstayHandoff.offence.limitMinutes !== 240 || overstayHandoff.offence.concession !== 'disability') throw new Error(`permit displayed: ${JSON.stringify(overstayHandoff.offence)}`);
  if ((await tagOf('ELS001'))?.confirmedDay !== day) throw new Error('a permit seen from the record did not confirm its tag');
  await dropTag('ELS001');
  await page.reload();
  await page.waitForSelector('[data-testid=record-locked]', { visible: true, timeout: 20000 });
  const limitText = await page.evaluate((from) => {
    const d = new Date(Date.parse(from) + 240 * 60_000);
    return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
  }, overstayHandoff.times.firstSightingAt);
  if (!(await page.$eval('[data-testid=record-sighting-card]', (e) => e.innerText)).replace(/\s/g, '').includes(limitText)) throw new Error(`the issued record does not show the limit it was issued on (${limitText}): ${await page.$eval('[data-testid=record-sighting-card]', (e) => e.innerText)}`);
  await shot('record-issued-longer');
  const scansNow = await page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      e.target.result.transaction('scans').objectStore('scans').getAll().onsuccess = (ev) => res(ev.target.result.filter((x) => x.plate === 'ELS001').length);
    };
  }));
  if (scansNow !== second.scans) throw new Error(`issuing from the record took another scan: ${second.scans} → ${scansNow}`);
  if (!(await elsewhereTimings()).includes('smoke-elsewhere:issued:')) throw new Error(`the timing is not closed as issued: ${await elsewhereTimings()}`);
  await page.evaluate(() => { delete window.EnforcementMAPS; });
  // Review on #207 (P1): the first photo is half of the issued pair, so its plate stays as it was.
  const pair = () => page.evaluate((id) => new Promise((resolve) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction(['scans', 'observations']);
      tx.objectStore('scans').get(id).onsuccess = (ev) => {
        const issued = ev.target.result;
        tx.objectStore('observations').get(issued.observationId).onsuccess = (o) => {
          const timing = o.target.result;
          tx.objectStore('scans').get(timing.firstScanId).onsuccess = (f) => resolve({ first: f.target.result.id, plate: f.target.result.plate, outcome: issued.outcome,
            startedAt: timing.startedAt, allowanceEndsAt: timing.allowanceEndsAt, scanCount: timing.scanCount, status: timing.status });
        };
      };
    };
  }), second.id);
  const pairBefore = await pair();
  const issuedHash = await page.evaluate(() => location.hash);
  await page.evaluate((id) => { location.hash = `#/record/${id}`; }, pairBefore.first);
  await page.waitForSelector('[data-testid=record-locked]', { hidden: true, timeout: 20000 });
  await click('Edit plate');
  await type('#edit-plate', 'ABC563');
  await click('Save and recheck');
  await page.waitForFunction(() => /Rechecked after plate correction|evidence for an issued infringement/.test(document.body.innerText), { timeout: 20000 });
  await shot('record-first-photo-issued');
  const pairAfter = await pair();
  if (JSON.stringify(pairAfter) !== JSON.stringify(pairBefore)) throw new Error(`correcting the first photo rewrote an issued 701: ${JSON.stringify(pairBefore)} → ${JSON.stringify(pairAfter)}`);
  await page.evaluate((h) => { location.hash = h; }, issuedHash);
  await page.waitForSelector('[data-testid=record-locked]', { visible: true, timeout: 20000 });
  log('overstay alert left and the app restarted → Alerts today → record → 701 issued on the second scan, no third scan');

  // WF-S31 with a mock EnforcementMAPS host: no payment found → 702 → Issue infringement → hand-off
  // sheet → the wizard (mocked) issues → PIN shown, timing closed, record locked.
  await page.goto(timedUrl.replace('#/list/', '#/scan/'));
  // Owner review 13/12/2026: first a host from before hand-off versioning (declares nothing, so 1.0
  // only). The 1.1 hand-off is refused before its wizard opens: no number is allocated.
  await page.evaluate(() => {
    window.__wizardOpened = 0;
    window.EnforcementMAPS = { startInfringement: async () => { window.__wizardOpened += 1; return { status: 'cancelled' }; } };
  });
  await page.waitForSelector('[data-testid=shutter]:not([disabled])', { timeout: 20000 });
  await page.click('[data-testid=shutter]');
  await page.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
  await type('[data-testid=plate-input]', 'NOPAY1');
  await page.click('[data-testid=check]');
  await openManualCheck();
  await page.click('[data-testid=pay-not-found]');
  await click('PayStay 338851200001');
  await page.$eval('[data-testid=pay-save]', (b) => b.click());
  await page.waitForSelector('[data-testid=issue-infringement]', { visible: true });
  await page.click('[data-testid=issue-infringement]');
  await page.waitForSelector('[data-testid=handoff-sheet]', { visible: true });
  // Vehicle details in the infringement structure, then the licence plate a second time.
  if (!(await page.$eval('[data-testid=handoff-start]', (b) => b.disabled))) throw new Error('Start enabled before vehicle details');
  await page.select('#handoff-registrationType', 'private');
  // Field test 2026-12-08 3: type-to-complete make (best-selling first): "Ho" → Honda, then Holden.
  await type('#handoff-make', 'Ho');
  const makeOptions = await page.$$eval('[data-testid=handoff-make-options] button', (bs) => bs.map((b) => b.dataset.value));
  if (makeOptions.join(',') !== 'Honda,Holden') throw new Error(`make picker options: ${makeOptions.join(',')}`);
  await page.click('[data-testid=handoff-make-options] button[data-value=Holden]');
  if ((await page.$eval('#handoff-make', (el) => el.value)) !== 'Holden') throw new Error('make picker did not set Holden');
  await page.select('#handoff-bodyType', 'hatchback');
  await type('#handoff-colour', 'White');
  await type('[data-testid=handoff-plate-again]', 'N0PAY1');
  await page.waitForSelector('[data-testid=handoff-plate-mismatch]', { visible: true });
  if (!(await page.$eval('[data-testid=handoff-start]', (b) => b.disabled))) throw new Error('Start enabled with mismatched plate entries');
  await shot('handoff-plate-mismatch');
  await page.$eval('[data-testid=handoff-plate-again]', (el) => { el.value = ''; el.dispatchEvent(new Event('input')); });
  await type('[data-testid=handoff-plate-again]', 'NOPAY1');
  await page.waitForSelector('[data-testid=handoff-plate-match]', { visible: true });
  await shot('handoff-sheet');
  await page.click('[data-testid=handoff-start]');
  await page.waitForFunction(() => /Infringement not started: the infringement service cannot take hand-off 1\.1 yet \(it accepts 1\.0\)\. No number was used/.test(document.querySelector('[data-testid=toast]')?.textContent ?? ''));
  if (await page.evaluate(() => window.__wizardOpened)) throw new Error('the wizard opened for a hand-off its host cannot take');
  if (await page.$('[data-testid=pin-issued]')) throw new Error('a number was shown for a refused hand-off');
  await shot('handoff-refused-undeclared-host');
  // The same sighting, once the host takes 1.1.
  await page.evaluate(() => {
    window.EnforcementMAPS = {
      handoffVersions: ['1.0', '1.1'],
      startInfringement: async (h) => { window.__handoff = h; return { status: 'issued', number: '04471261121001836393', offenceCode: h.offence.suggestedCode, issuedAt: Date.now(), sync: 'pending' }; },
    };
  });
  await page.waitForSelector('[data-testid=issue-infringement]', { visible: true });
  await page.click('[data-testid=issue-infringement]');
  await page.waitForSelector('[data-testid=handoff-sheet]', { visible: true });
  await page.select('#handoff-registrationType', 'private');
  await type('#handoff-make', 'Holden');
  await page.select('#handoff-bodyType', 'hatchback');
  await type('#handoff-colour', 'White');
  await type('[data-testid=handoff-plate-again]', 'NOPAY1');
  await page.waitForSelector('[data-testid=handoff-plate-match]', { visible: true });
  await page.click('[data-testid=handoff-start]');
  await page.waitForSelector('[data-testid=pin-issued]', { visible: true });
  await waitText('04471 261121 001 8363 93');
  const handoff = await page.evaluate(() => window.__handoff);
  if (!['1.0', '1.1'].includes(handoff.schemaVersion) || handoff.offence.suggestedCode !== '702' || handoff.offence.basis !== 'no_payment_found' || handoff.offence.internalVariant !== 'no_payment' || handoff.vehicle.registration !== 'NOPAY1' || handoff.vehicle.make !== 'Holden' || handoff.vehicle.type !== 'hatchback' || handoff.vehicle.colour !== 'White' || handoff.vehicle.registrationType !== 'private' || handoff.vehicle.registrationState !== 'VIC' || !handoff.vehicle.plateReentry?.matched || !/^[0-9a-f]{64}$/.test(handoff.evidence[0].sha256))
    throw new Error(`unexpected hand-off ${JSON.stringify(handoff).slice(0, 300)}`);
  // Which 1.1 additions the current client sets on this sighting (timed list, manual payment check).
  if (handoff.schemaVersion !== '1.1' || handoff.offence.decisionRule !== 'time_first' || handoff.payment?.method !== 'manual')
    throw new Error(`expected a 1.1 hand-off with decisionRule and payment.method: ${JSON.stringify({ v: handoff.schemaVersion, rule: handoff.offence.decisionRule, method: handoff.payment?.method })}`);
  await shot('pin-issued');
  await page.evaluate(() => { delete window.EnforcementMAPS; });
  await click('view record');
  await page.waitForSelector('[data-testid=record-infringement]', { visible: true });
  await page.waitForSelector('[data-testid=record-locked]', { visible: true });
  if (!(await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Delete/.test(b.textContent))?.disabled))) throw new Error('Delete enabled on a record with an issued infringement');
  log('issue infringement (mock EnforcementMAPS host): a host that declares no hand-off versions refuses the 1.1 hand-off before its wizard (no number) → host takes 1.1 → 702 → vehicle details + licence plate entered twice (mismatch flagged) → hand-off payload → PIN 04471 261121 001 8363 93 shown, timing closed, record locked');

  // Verify the same first sighting whose GPS fix was checked at capture.
  await page.goto(gpsRecordUrl);
  await waitText('Capture metadata');
  const recordMap = '[data-testid=record-location-map]';
  await page.waitForSelector(`${recordMap} [data-testid=record-location-pin]`, { visible: true });
  const recordUsesGoogle = Boolean(await page.$(`${recordMap} [data-testid=google-scan-map]`));
  if (process.env.PLATEWATCH_SMOKE_GOOGLE_MAPS && !recordUsesGoogle) throw new Error('Scan record did not load Google Maps');
  if (recordUsesGoogle) {
    await page.click('[data-testid=expand-history-map]');
    await page.waitForSelector('dialog[open] [data-testid=google-scan-map] [data-testid=record-location-pin]', { visible: true });
    await page.click('[data-testid=close-history-map]');
    await page.waitForSelector(`${recordMap} [data-testid=record-location-pin]`, { visible: true });
    if (page.url() !== gpsRecordUrl) throw new Error('Opening the location map left the scan record');
    googleMapsAvailable = false;
    await page.reload();
  }
  await page.waitForFunction((selector) => {
    const tiles = [...document.querySelectorAll(`${selector} img`)];
    return tiles.length > 0 && tiles.every((tile) => tile.naturalWidth === 256 && getComputedStyle(tile).visibility === 'visible');
  }, {}, recordMap);
  const mapCentered = await page.$eval(recordMap, (map) => {
    const pin = map.querySelector('[data-testid=record-location-pin]').getBoundingClientRect();
    const frame = map.querySelector('[role=img]').getBoundingClientRect();
    const centreX = pin.left + pin.width / 2;
    const centreY = pin.top + pin.height / 2;
    const tileAtPin = [...map.querySelectorAll('img')].find((tile) => {
      const box = tile.getBoundingClientRect();
      return centreX >= box.left && centreX < box.right && centreY >= box.top && centreY < box.bottom;
    });
    return Math.abs(centreX - (frame.left + frame.width / 2)) < 1
      && Math.abs(centreY - (frame.top + frame.height / 2)) < 1
      && tileAtPin?.src.endsWith('/18/236630/160855.png')
      && !!map.querySelector('a[href*="openstreetmap.org/copyright"]');
  });
  if (!mapCentered) throw new Error('Scan GPS pin is not centred over its street tile or attribution is missing');
  mapTilesAvailable = false;
  await page.reload();
  await waitText('Street map unavailable');
  await page.waitForSelector('[data-testid=record-location-pin]', { visible: true });
  await waitText('Open larger map');
  mapTilesAvailable = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await waitText('OpenStreetMap contributors');
  log('scan record street map centred on the saved GPS fix; pin and map link remain when tiles fail, with recovery on reconnect');

  // WS3 5.1: with the tile server unreachable, tiles held in the offline pack still draw the map.
  const packed = await page.$$eval(`${recordMap} img`, (imgs) => imgs.map((i) => i.src));
  await page.evaluate(async (urls) => {
    const cache = await caches.open('platewatch-tiles');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#dde3ea"/></svg>';
    for (const u of urls) await cache.put(u, new Response(svg, { headers: { 'Content-Type': 'image/svg+xml' } }));
  }, packed);
  mapTilesAvailable = false;
  await page.reload();
  await page.waitForFunction((selector) => {
    const tiles = [...document.querySelectorAll(`${selector} img`)];
    return tiles.length > 0 && tiles.every((t) => t.src.startsWith('blob:') && t.naturalWidth === 256 && getComputedStyle(t).visibility === 'visible');
  }, { timeout: 15000 }, recordMap);
  await page.evaluate(() => caches.delete('platewatch-tiles'));
  mapTilesAvailable = true;
  await page.goto(`${ORIGIN}/#/settings/maps`);
  await page.waitForSelector('[data-testid=offline-maps-unavailable]', { visible: true });
  await page.goto(gpsRecordUrl);
  await waitText('OpenStreetMap contributors');
  log('offline street map: packed tiles draw the record map with the tile server unreachable; packs need the council tile server (not OSM public)');
  googleMapsAvailable = true;
  if (recordUsesGoogle) {
    await page.reload();
    await page.waitForSelector(`${recordMap} [data-testid=google-scan-map] [data-testid=record-location-pin]`, { visible: true });
  }
  // Thumbnails load after the record renders; wait so the layout is stable before clicking.
  await page.waitForFunction(() => [...document.images].every((i) => i.complete));
  // No sideways scroll on a phone (a pill row overflowing the card once did this).
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (overflow > 0) throw new Error(`record page scrolls sideways by ${overflow}px`);
  await click('Verify image integrity');
  await waitText('Image hash matches');
  const recText = await page.evaluate(() => document.body.innerText);
  if (!/GPS -37\.81362\d, 144\.96305\d/.test(recText)) throw new Error('EXIF GPS not embedded/readable');
  if (!/DateTimeOriginal \d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2} \+1[01]:00/.test(recText)) throw new Error('EXIF DateTimeOriginal/offset missing');
  log('evidence JPEG: SHA-256 verified, EXIF GPS + DateTimeOriginal (+offset) embedded');
  await shot('record');

  const cardIds = ['CARD01', 'CARD02', 'CARD03', 'CARD04', 'CARD05'];
  await page.evaluate(async (scanId, ids) => {
    const db = await new Promise((resolve) => {
      const request = indexedDB.open('platewatch');
      request.onsuccess = () => resolve(request.result);
    });
    const tx = db.transaction(['scans', 'observations'], 'readwrite');
    const scans = tx.objectStore('scans');
    const timings = tx.objectStore('observations');
    const original = await new Promise((resolve) => {
      const request = scans.get(scanId);
      request.onsuccess = () => resolve(request.result);
    });
    const now = Date.now();
    const cases = [
      { age: 0, capturedAgo: 0, payment: 'not_found', spaceType: 'meter' },
      { age: 75, capturedAgo: 4, payment: 'paid', end: 60, spaceType: 'ticket' },
      { age: 150, capturedAgo: 150 },
      { age: 150, capturedAgo: 150, payment: 'paid', end: 120, spaceType: 'meter' },
      { age: 0, capturedAgo: 0, spaceType: 'ticket', paymentOnly: true },
    ];
    cases.forEach((entry, i) => {
      const id = ids[i];
      const start = now - entry.age * 60_000;
      const capture = now - entry.capturedAgo * 60_000;
      const paidTo = entry.end === undefined ? undefined : start + entry.end * 60_000;
      const payment = entry.payment ? {
        status: entry.payment, source: entry.spaceType, paidTo, checkedAt: capture, checkedBy: '04471',
        ...(entry.spaceType === 'ticket' ? { ticketPhoto: { image: original.image, capturedAt: capture, sha256: original.sha256 } } : {}),
      } : undefined;
      const limitMinutes = entry.paymentOnly ? 0 : 120;
      timings.put({ id, listId: original.listId, plate: id, key: id, firstScanId: id, lastScanId: id,
        startedAt: start, restrictionId: original.meta.restriction?.id ?? 'fixture', restrictionCode: entry.paymentOnly ? 'Ticket' : '2P', limitMinutes,
        paymentOnly: entry.paymentOnly, graceMinutes: 0, allowanceEndsAt: start + limitMinutes * 60_000, windowEndsAt: now + 240 * 60_000,
        status: 'active', overstayFlaggedAt: null, closedAt: null, scanCount: 1,
        ...(payment ? { payment: { status: payment.status, paidTo } } : {}) });
      scans.put({ ...original, id, plate: id, key: id, observationId: id, outcome: 'recorded', payment,
        paymentLookup: undefined, paymentConflict: undefined, alertDismissal: undefined,
        meta: { ...original.meta, capturedAt: capture, payment: entry.paymentOnly ? undefined : original.meta.payment,
          restriction: { ...original.meta.restriction, spaceType: entry.spaceType ?? 'timed', paymentOnly: entry.paymentOnly } } });
    });
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = reject; });
    db.close();
  }, new URL(gpsRecordUrl).hash.split('/').at(-1), cardIds);
  const card = '[data-testid=record-sighting-card]';
  const checkCard = async (id, copy) => {
    await page.goto(`${ORIGIN}/#/record/${id}`);
    await page.waitForSelector(card, { visible: true });
    const body = await page.$eval(card, (el) => el.innerText);
    if (!copy.test(body)) throw new Error(`Unexpected sighting card for ${id}: ${body}`);
  };
  await checkCard('CARD01', /METER[\s\S]*NO PAYMENT[\s\S]*In bay 0m/i);
  await page.click('[data-testid=record-dismiss-payment]');
  await page.click('[data-testid=confirm-ok]');
  await page.waitForFunction((selector) => /Alert dismissed/i.test(document.querySelector(selector)?.textContent), {}, card);
  await page.reload();
  await page.waitForFunction((selector) => /Alert dismissed/i.test(document.querySelector(selector)?.textContent), {}, card);
  await checkCard('CARD02', /TICKET[\s\S]*UNPAID \+11:00[\s\S]*Paid to[\s\S]*Limit/i);
  // Field report 09/12/2026: a wrong state of registration can be corrected on the record and reaches the hand-off.
  // Before the edit: state not read or assumed, in amber (the colour most at risk on a dark surface).
  if (!/text-alert-strong/.test(await page.$eval('[data-testid=record-state-source]', (el) => el.className))) throw new Error('unread state is not flagged amber');
  await checkContrast('[data-testid=record-state]', 'record-state-unread');
  await page.click('[data-testid=record-state-edit]');
  await page.select('[data-testid=record-state-select]', 'NSW');
  await page.click('[data-testid=record-state-save]');
  await page.waitForFunction(() => document.querySelector('[data-testid=record-state-value]')?.textContent.trim() === 'NSW'
    && /Set by officer/.test(document.querySelector('[data-testid=record-state-source]')?.textContent));
  await page.reload();
  await page.waitForFunction(() => document.querySelector('[data-testid=record-state-value]')?.textContent.trim() === 'NSW');
  await checkContrast('[data-testid=record-state]', 'record-state');
  // The make on the record can be set there, and is marked as the officer's.
  await page.click('[data-testid=record-make-edit]');
  await type('[data-testid=record-make-input]', 'toyota');
  await page.click('[data-testid=record-make-save]');
  await page.waitForFunction(() => document.querySelector('[data-testid=record-make-value]')?.textContent.trim() === 'Toyota'
    && /Set by officer/.test(document.querySelector('[data-testid=record-make-source]')?.textContent));
  await checkContrast('[data-testid=record-make]', 'record-make');
  await shot('record-make');
  // Owner review 13/12/2026: a host that declares 1.0 only refuses the 1.1 hand-off before its wizard.
  await page.evaluate(() => {
    window.__wizardOpened = 0;
    window.EnforcementMAPS = { handoffVersions: ['1.0'], startInfringement: async () => { window.__wizardOpened += 1; return { status: 'cancelled' }; } };
  });
  await page.waitForSelector('[data-testid=record-issue-702]', { visible: true });
  // Both buttons were white on white (review of #207): read the drawn colours in each theme.
  await checkContrast('[data-testid=record-sighting-card]', 'record-unpaid-card');
  await page.click('[data-testid=record-issue-702]');
  await page.waitForSelector('[data-testid=handoff-sheet]', { visible: true });
  await page.select('#handoff-registrationType', 'private');
  await type('#handoff-make', 'Holden');
  await page.select('#handoff-bodyType', 'hatchback');
  await type('#handoff-colour', 'White');
  await type('[data-testid=handoff-plate-again]', 'CARD02');
  await page.click('[data-testid=handoff-start]');
  await page.waitForFunction(() => /Infringement not started: the infringement service cannot take hand-off 1\.1 yet \(it accepts 1\.0\)\. No number was used/.test(document.querySelector('[data-testid=toast]')?.textContent ?? ''));
  if (await page.evaluate(() => window.__wizardOpened)) throw new Error('the wizard opened for a hand-off its 1.0-only host cannot take');
  if (await page.$('[data-testid=record-locked]')) throw new Error('the record was locked by a refused hand-off');
  await shot('handoff-refused-1.0-host');
  await page.evaluate(() => {
    window.EnforcementMAPS = {
      handoffVersions: ['1.0', '1.1'],
      startInfringement: async (payload) => {
        window.__recordHandoff = payload;
        return { status: 'issued', number: '04471261121002836393', offenceCode: '702', issuedAt: Date.now() };
      },
    };
  });
  await page.waitForSelector('[data-testid=record-issue-702]', { visible: true });
  await page.click('[data-testid=record-issue-702]');
  await page.waitForSelector('[data-testid=handoff-sheet]', { visible: true });
  await page.select('#handoff-registrationType', 'private');
  await type('#handoff-make', 'Holden');
  await page.select('#handoff-bodyType', 'hatchback');
  await type('#handoff-colour', 'White');
  await type('[data-testid=handoff-plate-again]', 'CARD02');
  await page.click('[data-testid=handoff-start]');
  await page.waitForSelector('[data-testid=record-locked]', { visible: true });
  if (await page.$('[data-testid=record-state-edit]')) throw new Error('Issued evidence still offers Edit state');
  const recordedHandoff = await page.evaluate(() => window.__recordHandoff);
  if (recordedHandoff?.vehicle.registrationState !== 'NSW') throw new Error(`Record hand-off lost the officer's state: ${recordedHandoff?.vehicle.registrationState}`);
  if (recordedHandoff?.offence.suggestedCode !== '702' || recordedHandoff.offence.internalVariant !== 'expired_session'
    || !recordedHandoff.evidence.some((item) => item.role === 'payment_ticket')) throw new Error('Record hand-off lost the 702 payment evidence');
  if (recordedHandoff.schemaVersion !== '1.1' || recordedHandoff.offence.decisionRule !== 'time_first')
    throw new Error(`expected a 1.1 record hand-off with decisionRule: ${JSON.stringify({ v: recordedHandoff.schemaVersion, rule: recordedHandoff.offence.decisionRule })}`);
  await page.evaluate(() => { delete window.EnforcementMAPS; });
  await checkCard('CARD03', /OVERDUE[\s\S]*Expired[\s\S]*Re-scan for overstay/i);
  await checkContrast('[data-testid=record-sighting-card]', 'record-overdue-card');
  await page.click('[data-testid=record-rescan]');
  await page.waitForFunction(() => location.hash.startsWith('#/scan/'));
  await checkCard('CARD04', /METER[\s\S]*OVERDUE[\s\S]*Paid & limit[\s\S]*Vehicle left/i);
  await page.click('[data-testid=record-vehicle-left]');
  await page.click('[data-testid=confirm-ok]');
  await page.waitForFunction((selector) => /Closed/i.test(document.querySelector(selector)?.textContent), {}, card);
  await checkCard('CARD05', /Payment control/i);
  await page.click('[data-testid=record-manual-open]');
  await page.click('[data-testid=pay-not-found]');
  await page.$$eval('[data-testid=pay-source]', (buttons) => buttons.find((button) => button.textContent.trim() === 'Ticket').click());
  await page.click('[data-testid=pay-save]');
  await page.waitForFunction((selector) => /No payment/i.test(document.querySelector(selector)?.textContent), {}, card);
  // Review of #201: an open make (or state) form is dropped when the plate is corrected, as the record may join another timing.
  await page.goto(`${ORIGIN}/#/record/CARD01`);
  await page.waitForSelector('[data-testid=record-make-edit]', { visible: true });
  await page.click('[data-testid=record-make-edit]');
  await type('[data-testid=record-make-input]', 'Ford');
  await page.click('[data-testid=record-state-edit]');
  await click('Edit plate');
  await type('#edit-plate', 'CARD06');
  await click('Save and recheck');
  await page.waitForFunction(() => document.querySelector('h1')?.textContent.includes('CARD06'), { timeout: 10000 });
  if (await page.$('[data-testid=record-make-form], [data-testid=record-state-select]')) throw new Error("another plate's make or state form stayed open after the plate was corrected");
  await page.evaluate(async (ids) => {
    const db = await new Promise((resolve) => {
      const request = indexedDB.open('platewatch');
      request.onsuccess = () => resolve(request.result);
    });
    const tx = db.transaction(['scans', 'observations'], 'readwrite');
    // The corrected plate's own timing.
    tx.objectStore('observations').getAll().onsuccess = (e) => { for (const o of e.target.result) if (ids.includes(o.firstScanId)) tx.objectStore('observations').delete(o.id); };
    for (const id of ids) {
      tx.objectStore('scans').delete(id);
      tx.objectStore('observations').delete(id);
    }
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = reject; });
    db.close();
  }, cardIds);
  log('record cards cover no payment, unpaid ticket, overdue, paid to limit and paid-only manual checks; the card actions work; a host that declares only hand-off 1.0 refuses the 1.1 hand-off before its wizard (no number)');

  // Bulk import: the timed-segments template and a CivicMAPS-preview kerbside file together.
  await page.goto(`${ORIGIN}/#/import`);
  await waitText('Choose files');
  const picker = await page.$('[data-testid=import-file]');
  await picker.uploadFile(
    join(root, 'templates', 'platewatch-timed-segments-template.csv'),
    join(root, 'tests', 'fixtures', 'civicmaps-preview', 'kerbside-chinatown-20055.json'),
  );
  await waitText('CivicMAPS kerbside segment');
  // Coventry St (S), Little Bourke St Bay 58–72 (in both files), Lonsdale St (N) and Little Bourke St Bay 72 – Elizabeth St.
  await waitText('4 timed lists created');
  await waitText('2 without restrictions yet');
  await shot('import-plan');
  await page.click('[data-testid=import-save]');
  await waitNotice('Imported: 4 list(s) new');
  await type('[data-testid=list-search]', '64558');
  await waitText('64558 = area 645 · bay 58');
  await setValue('[data-testid=list-search]', 'Normanby Road');
  await waitText('Restrictions to enter');
  log('bulk import: CSV template + CivicMAPS kerbside JSON → 4 timed lists, found by bay sign');

  // WS3 3.2 (OQ26-14): a placeholder segment cannot be scanned. Report the missing restrictions
  // (sign photo mandatory, side confirmed or corrected), then create an officer list for the shift.
  await page.click('[data-testid=timed-row] button');
  await page.waitForSelector('[data-testid=scan-disabled][disabled]', { visible: true });
  await page.click('[data-testid=report-missing]');
  await page.waitForSelector('[data-testid=report-submit][disabled]', { visible: true });
  await (await page.$('[data-testid=report-photo]')).uploadFile(join(root, 'public', 'icons', 'icon-192.png'));
  await page.waitForSelector('[data-testid=report-photo-preview]', { visible: true, timeout: 10000 });
  const listedSide = await page.$eval('[data-testid=report-side]', (el) => el.value);
  await page.select('[data-testid=report-side]', listedSide === 'north' ? 'south' : 'north');
  await shot('report-missing-restrictions');
  await page.click('[data-testid=report-submit]');
  await page.waitForSelector('[data-testid=reports]', { visible: true, timeout: 10000 });
  await waitText('Waiting to send');
  await page.click('[data-testid=create-shift-list]');
  await page.waitForSelector('#street', { visible: true });
  if (!(await page.$eval('#street', (el) => el.value)).includes('Normanby')) throw new Error('shift list should take the segment');
  if (!(await page.$eval('#name', (el) => el.value)).includes('shift')) throw new Error('shift list should be named for the shift');
  await page.goto(`${ORIGIN}/#/lists`);
  await page.waitForSelector('[data-testid=list-search]', { visible: true });
  // WS3 3.3 (OQ34-3): Temporary lists open; the development build keeps every list active, so it is empty.
  await page.goto(`${ORIGIN}/#/temporary`);
  await waitText('No temporary lists');
  await page.goto(`${ORIGIN}/#/lists`);
  await page.waitForSelector('[data-testid=list-search]', { visible: true });
  log('placeholder segment: scan disabled → missing restrictions reported with sign photo and corrected side → officer list for the shift prefilled');

  // Imported lists are system lists (OQ26-5). In the development build they stay editable and
  // deletable here, with a SYSTEM tag; import is reachable from the Home header.
  await page.waitForSelector('[data-testid=header-import]', { visible: true });
  await setValue('[data-testid=list-search]', '64558');
  await waitText('64558 = area 645 · bay 58');
  await page.click('[data-testid=timed-row] button');
  await page.waitForSelector('[data-testid=system-tag]', { visible: true });
  await waitText('Imported from');
  await page.waitForSelector('[data-testid=edit-list]', { visible: true });
  await page.waitForSelector('[data-testid=delete-list]', { visible: true });
  await shot('system-list');
  await page.click('[data-testid=edit-list]');
  await page.waitForSelector('[data-testid=dev-override]', { visible: true });
  await waitText('Paid parking (optional)');
  await shot('system-list-edit');
  await page.goto(`${ORIGIN}/#/lists`);
  await page.waitForSelector('[data-testid=list-search]', { visible: true });
  log('imported list: SYSTEM tag and provenance; editable and deletable in the development build');

  // The kerbside release for City of Port Phillip Patrol Area 10: 55 segments, signs not yet surveyed.
  await page.goto(`${ORIGIN}/#/import`);
  await waitText('Choose files');
  await (await page.$('[data-testid=import-file]')).uploadFile(join(root, 'datasets', 'copp-patrol-area-10.release.json'));
  await waitText('civicmaps.kerbside_release');
  // Normanby Rd Boundary–Montague is already on the device from the template: 54 created, 1 updated.
  await waitText('54 timed lists created');
  await waitText('1 timed list updated');
  await page.click('[data-testid=import-save]');
  await waitNotice('Imported: 54 list(s) new, 1 updated');
  // Owner, 2026-12-07: zones are found by search (PEA), not by a pill.
  await page.goto(`${ORIGIN}/#/lists`);
  await type('[data-testid=list-search]', 'Patrol zone 10');
  await waitText('Patrol zone 10');
  await setValue('[data-testid=list-search]', '');
  await pickArea('');
  log('civicmaps.kerbside_release import: Patrol Area 10 → 54 new placeholders + 1 matched by extent ID');

  // Owner 11/12/2026: the PEA menu lists the patrol zones with counts; a pick shows that zone's lists.
  await page.goto(`${ORIGIN}/#/lists`);
  await setValue('[data-testid=list-search]', '');
  await page.click('[data-testid=home-menu-button][data-menu=pea]');
  await page.waitForSelector('[data-testid=home-menu][data-menu=pea] [data-testid=area-option]', { visible: true });
  const browsed = await page.$$eval('[data-testid=home-menu][data-menu=pea] [data-testid=area-option]', (els) => els.map((e) => e.dataset.value));
  if (browsed[0] !== '' || !browsed.includes('10')) throw new Error(`PEA menu: ${browsed.join()}`);
  if (await page.$eval('[data-testid=home-menu][data-menu=pea]', (el) => getComputedStyle(el).overflowY) !== 'auto') throw new Error('PEA menu does not scroll');
  await checkContrast('[data-testid=home-menu][data-menu=pea]', 'home-pea-options');
  await shot('home-pea-options');
  const zone10 = await page.$eval('[data-testid=area-option][data-value="10"]', (el) => Number(el.querySelector('.font-plate').textContent));
  await pickArea('10');
  if (!(await page.$eval('[data-testid=home-menu-button][data-menu=pea]', (el) => el.textContent.includes('PEA 10')))) throw new Error('PEA button does not show the zone');
  await checkMenuButtons('PEA picked');
  await page.waitForSelector('[data-testid=timed-row]');
  const zone10Rows = await page.$$eval('[data-testid=timed-section] [data-testid=timed-row]', (els) => els.length);
  if (zone10Rows !== zone10) throw new Error(`zone 10 pick: ${zone10Rows} rows for ${zone10} lists`);
  await shot('home-pea-browser');
  await pickArea('');
  log('PEA menu lists the patrol zones with counts; a pick shows that zone only');

  // The zone scroller must stay in its grid column, and the buttons must stay inside the screen.
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('platewatch');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const tx = db.transaction('lists', 'readwrite');
    const lists = tx.objectStore('lists');
    const rows = await new Promise((resolve, reject) => {
      const request = lists.getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const sample = rows.find((list) => list.type === 'timed');
    for (let n = 0; n < 4; n++) {
      lists.put({
        ...sample, id: `layout-check-${n}`, name: `Synthetic layout check ${n}`,
        patrolZone: String(80 + n), patrolZoneName: `Synthetic long patrol zone ${n}`,
      });
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  for (const width of [320, 360, 412, 900]) {
    await page.setViewport({ width, height: 915, deviceScaleFactor: 2, isMobile: width < 768, hasTouch: width < 768 });
    await page.goto(`${ORIGIN}/#/lists`);
    await page.reload();
    await page.waitForSelector('[data-testid=home-menus]', { visible: true });
    if (await page.$('[aria-label="Scan Synthetic layout check 3"]')) throw new Error('Assigned list on the unfiltered finder');
    await type('[data-testid=list-search]', 'Synthetic long patrol zone 3');
    await page.waitForSelector('[aria-label="Scan Synthetic layout check 3"]', { visible: true });
    const layout = await page.evaluate(() => {
      const { clientWidth, scrollWidth } = document.documentElement;
      const buttons = [...document.querySelectorAll('header button, [data-testid="row-scan"]')];
      const offscreen = buttons.filter((button) => {
        const { left, right } = button.getBoundingClientRect();
        return left < -1 || right > clientWidth + 1;
      });
      return { clientWidth, scrollWidth, offscreen: offscreen.map((button) => button.getAttribute('aria-label')) };
    });
    if (layout.scrollWidth > layout.clientWidth + 1 || layout.offscreen.length) {
      throw new Error(`Home overflow at ${width}px: ${JSON.stringify(layout)}`);
    }
  }
  await setValue('[data-testid=list-search]', '');
  await pickArea('');
  await page.waitForSelector('[aria-label="Scan Synthetic layout check 3"]', { hidden: true });
  await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  log('patrol finder and scan buttons stay within 320, 360, 412 and 900 px viewports');

  await page.evaluate(() => { window.EnforcementMAPS = { officerNumber: '9001', patrolArea: { type: 'patrol_zone', value: '83' } }; });
  await page.goto(`${ORIGIN}/#/history`);
  await page.waitForSelector('[data-testid=plate-search]', { visible: true });
  await page.goto(`${ORIGIN}/#/lists`);
  await page.waitForSelector('[aria-label="Scan Synthetic layout check 3"]', { visible: true });
  if (await page.$('[aria-label="Scan Synthetic layout check 2"], [aria-label="Scan Zone 12 residents"]')) throw new Error('Officer area default contains unrelated lists');
  await pickArea('');
  await page.waitForSelector('[aria-label="Scan Zone 12 residents"]', { visible: true });
  await page.goto(`${ORIGIN}/#/history`);
  await page.waitForSelector('[data-testid=plate-search]', { visible: true });
  await page.goto(`${ORIGIN}/#/lists`);
  await page.waitForSelector('[aria-label="Scan Synthetic layout check 3"]', { visible: true });
  await page.reload();
  log('assigned officer opens to their patrol area and can filter away temporarily');


  // Text reader route renders.
  await page.goto(`${ORIGIN}/#/text`);
  await waitText('Convert image text into editable text');
  log('text reader available');

  // WF-S35: today summary on Home, alerts today, scan history by day, plate search with look-alikes.
  // The earlier confirmation corrected A8C123 to ABC123. Add a separate synthetic sighting to test search alternatives.
  await page.evaluate(async (id) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('platewatch');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('scans', 'readwrite');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      const store = tx.objectStore('scans');
      const req = store.get(id);
      req.onsuccess = () => store.put({ ...req.result, id: 'synthetic-search-lookalike', plate: 'A8C123', key: 'A8C123', observationId: null, image: new Blob(), thumb: new Blob() });
    });
    db.close();
  }, new URL(gpsRecordUrl).hash.split('/').at(-1));
  await page.goto(`${ORIGIN}/#/`);
  await page.waitForSelector('[data-testid=today-summary]', { visible: true, timeout: 20000 });
  await page.goto(`${ORIGIN}/#/history`);
  await page.waitForSelector('[data-testid=history-day]', { visible: true, timeout: 20000 });
  await shot('history');
  const dayHref = await page.$eval('[data-testid=history-day]', (a) => a.getAttribute('href'));
  await page.goto(`${ORIGIN}/${dayHref}`);
  await page.waitForSelector('[data-testid=history-scan]', { visible: true, timeout: 20000 });
  await page.waitForSelector('[data-testid=day-location-map] [data-testid=day-pin]', { visible: true });
  await shot('history-day');
  await page.goto(`${ORIGIN}/#/history`);
  await page.waitForSelector('[data-testid=plate-search]', { visible: true });
  await type('[data-testid=plate-search]', 'abc123');
  await page.click('[data-testid=plate-search-form] button[type=submit]');
  await page.waitForSelector('[data-testid=plate-scans-count]', { visible: true, timeout: 20000 });
  const nScans = Number(await page.$eval('[data-testid=plate-scans-count]', (e) => e.dataset.count));
  if (nScans < 2) throw new Error(`plate search found ${nScans} scans of ABC123`);
  await page.waitForSelector('[data-testid=plate-lookalikes]', { visible: true });
  await waitText('A8C123');
  await shot('plate-search');
  await page.click('[data-testid=plate-scans-count]');
  await page.waitForSelector('[data-testid=plate-scans] [data-testid=history-scan]', { visible: true, timeout: 20000 });
  await page.goto(`${ORIGIN}/#/plate/ABC123/lists`);
  await page.waitForSelector('[data-testid=plate-lists], ::-p-text(Not on any list)', { visible: true, timeout: 20000 });
  await page.goto(`${ORIGIN}/#/alerts`);
  await page.waitForSelector('[data-testid=alerts-list], ::-p-text(No alerts today)', { visible: true, timeout: 20000 });
  await shot('alerts-today');
  log(`history: today summary, days with counts, day view with positions, plate search (${nScans} scans of ABC123, look-alike A8C123 offered apart), scans / lists for a plate, alerts today`);

  // Owner 11/12/2026: Settings is an index of sub-pages. Officers get display, the segment
  // alarm and app updates; everything operational sits under Administration (DTS), unlocked for now.
  // Owner 12/12/2026 (1.6.0): alert sound, volume and vibration are the officer's own.
  await page.goto(`${ORIGIN}/#/settings`);
  await page.waitForSelector('[data-testid=settings-admin]');
  const groups = await page.evaluate(() => {
    const ids = (sel) => [...document.querySelectorAll(`${sel} [data-testid=settings-link]`)].map((a) => a.dataset.page);
    return { officer: ids('[data-testid=settings-officer]'), admin: ids('[data-testid=settings-admin]'),
      lock: document.querySelector('[data-testid=admin-lock]')?.textContent ?? '' };
  });
  if (groups.officer.join() !== 'display,alarm,updates,alerts') throw new Error(`officer settings: ${groups.officer.join()}`);
  for (const p of ['patrol', 'printer', 'wording', 'device', 'connection', 'data', 'diagnostics', 'maps']) {
    if (!groups.admin.includes(p)) throw new Error(`admin settings missing ${p}: ${groups.admin.join()}`);
  }
  if (!/unlocked/i.test(groups.lock)) throw new Error(`admin group should read Unlocked: ${groups.lock}`);
  await shot('settings-index');
  await page.click('[data-testid=settings-link][data-page=connection]');
  await page.waitForSelector('[data-testid=admin-note]', { visible: true });
  await page.goto(`${ORIGIN}/#/settings/display`);
  await page.waitForSelector('[data-testid=theme-light]', { visible: true });
  if (await page.$('[data-testid=admin-note]')) throw new Error('officer page shows the admin note');
  // 1.6.0: the officer's alert volume, kept apart from vibration.
  await page.goto(`${ORIGIN}/#/settings/alerts`);
  await page.waitForSelector('[data-testid=alert-volume]', { visible: true });
  if (await page.$('[data-testid=admin-note]')) throw new Error('alert settings show the admin note');
  await page.$eval('[data-testid=alert-volume]', (el) => { el.value = '40'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForFunction(() => document.querySelector('[data-testid=alert-volume-value]')?.textContent === '40%');
  await page.click('[data-testid=alert-vibrate]');
  const alertSettings = await page.evaluate(async () => {
    const db = await new Promise((ok, no) => { const r = indexedDB.open('platewatch'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const kv = await new Promise((ok) => { const r = db.transaction('kv').objectStore('kv').get('settings'); r.onsuccess = () => ok(r.result); });
    db.close();
    return kv;
  });
  if (alertSettings?.alertVolume !== 40 || alertSettings?.vibrate !== false || alertSettings?.sound !== true) throw new Error(`alert settings not saved: ${JSON.stringify(alertSettings && { v: alertSettings.alertVolume, vib: alertSettings.vibrate, s: alertSettings.sound })}`);
  await page.click('[data-testid=alert-vibrate]');
  log('settings: index with officer pages (display, alarm, updates, alert sound & vibration) and Administration (DTS) unlocked; volume and vibration saved apart');

  // Field diagnostics recorded the camera, captures and confirmed records, and can be exported.
  await page.goto(`${ORIGIN}/#/settings/diagnostics`);
  await waitText('Diagnostics & audit');
  let diag = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('platewatch-diagnostics');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const all = open.result.transaction('events').objectStore('events').getAll();
          all.onsuccess = () => resolve(all.result.map((e) => ({ kind: e.kind, listId: e.listId, reason: e.reason })));
          all.onerror = () => reject(all.error);
        };
      }),
  );
  const diagEvents = diag;
  diag = diagEvents.map((e) => e.kind);
  // Field test 2026-12-07 6.4: the timing life cycle and the overstay position check are logged,
  // and every capture, sighting and record carries its list id.
  // Field report 09/12/2026: the infringement workflow is logged (offer, start, result).
  for (const kind of ['camera_start', 'capture', 'record', 'sample', 'timing_open', 'timing_expired', 'timing_close', 'overstay', 'position_check', 'alarm_planned', 'infringement_offer', 'infringement_start', 'infringement_result'])
    if (!diag.includes(kind)) throw new Error(`diagnostics missing "${kind}" (have ${[...new Set(diag)].join(', ')})`);
  const noList = diagEvents.filter((e) => ['capture', 'sighting', 'record'].includes(e.kind) && typeof e.listId !== 'string');
  if (noList.length) throw new Error(`capture / sighting / record without a list id: ${JSON.stringify(noList.slice(0, 3))}`);
  if (!diagEvents.some((e) => e.kind === 'timing_close' && e.reason === 'seen_elsewhere_confirmed')) throw new Error('timing_close seen_elsewhere_confirmed not logged');
  const exportButton = await page.$$eval('[data-testid=diagnostics] button', (bs) => bs.map((b) => [b.textContent.trim(), b.disabled]));
  if (!exportButton.some(([t, disabled]) => t.includes('Export diagnostics') && !disabled)) throw new Error('diagnostics export unavailable');
  log(`field diagnostics recorded (${diag.length} events: ${[...new Set(diag)].join(', ')}) and exportable`);
  await shot('settings-diagnostics');

  // S35 uses the same retained patrol records on handset and tablet, including when offline.
  await page.goto(`${ORIGIN}/#/history`);
  await page.waitForSelector('[data-testid=plate-search]', { visible: true });
  await type('[data-testid=plate-search]', 'ABC123');
  await page.click('[data-testid=plate-search-form] button[type=submit]');
  await page.waitForSelector('[data-testid=plate-scans-count]', { visible: true });
  await page.click('[data-testid=plate-scans-count]');
  const historyRecord = await page.waitForSelector(`a[href="${new URL(gpsRecordUrl).hash}"]`, { visible: true });
  await historyRecord.click();
  await page.setViewport({ width: 320, height: 560, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.waitForFunction(() => document.documentElement.clientWidth === 320);
  await page.waitForSelector('[data-testid=record-location-map] [data-testid=record-location-pin]', { visible: true });
  await page.waitForFunction(() => [...document.images].every((image) => image.complete));
  const tabCount = (await browser.pages()).length;
  await page.setOfflineMode(true);
  await page.$eval('[data-testid=open-evidence-viewer]', (button) => { button.focus(); button.click(); });
  const viewer = '[data-testid=evidence-viewer][open]';
  await page.waitForSelector(viewer, { visible: true });
  await page.waitForFunction((selector) => document.querySelector(selector + ' img')?.naturalWidth > 0, {}, viewer);
  const fitsViewport = await page.$eval(viewer, (dialog) => {
    const image = dialog.querySelector('img');
    const photo = image.getBoundingClientRect();
    const close = dialog.querySelector('button').getBoundingClientRect();
    return getComputedStyle(image).objectFit === 'contain' && image.naturalWidth > innerWidth
      && photo.left >= 0 && photo.right <= innerWidth + 1 && photo.bottom <= innerHeight + 1
      && close.top >= 0 && close.bottom <= photo.top && close.right <= innerWidth + 1;
  });
  if (!fitsViewport || page.url() !== gpsRecordUrl || (await browser.pages()).length !== tabCount) throw new Error('Evidence viewer did not stay within the current record and viewport');
  // Field test 15/12/2026: zoom, turn and fit the photo (transforms through the CSSOM; the CSP blocks style attributes).
  await page.click('[data-testid=evidence-zoom-in]');
  await page.waitForFunction(() => document.querySelector('[data-testid=evidence-zoom]')?.textContent === '150%');
  await page.click('[data-testid=evidence-rotate]');
  const turned = await page.$eval(viewer + ' img', (image) => image.style.transform);
  if (!/scale\(/.test(turned) || !/rotate\(90deg\)/.test(turned)) throw new Error(`Evidence viewer did not zoom and turn the photo: ${turned}`);
  await page.click('[data-testid=evidence-fit]');
  await page.waitForFunction((selector) => document.querySelector(selector + ' img')?.style.transform === '' && document.querySelector('[data-testid=evidence-zoom]')?.textContent === '100%', {}, viewer);
  await page.click('[data-testid=close-evidence-viewer]');
  await page.waitForSelector(viewer, { hidden: true });
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'open-evidence-viewer');
  await page.keyboard.press('Enter');
  await page.waitForSelector(viewer, { visible: true });
  await page.keyboard.press('Escape');
  await page.waitForSelector(viewer, { hidden: true });
  await page.setOfflineMode(false);
  await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  log('scan history evidence fits a 320 px screen offline and closes back to the record');
  await page.goto(`${ORIGIN}/#/alerts`);
  await waitText('Alerts today');
  await page.goto(`${ORIGIN}/#/`);
  await page.waitForSelector('[data-testid=today-summary]', { visible: true });
  const dayUrl = await page.$eval('[data-testid=today-scans]', (a) => a.href.replace(/#\/history$/, '#/history/today'));
  // Exercise a dispersed patrol, in addition to the scans made at the fake camera's fix.
  await page.evaluate(async (id) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('platewatch');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('scans', 'readwrite');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      const store = tx.objectStore('scans');
      const req = store.get(id);
      req.onsuccess = () => {
        const original = req.result;
        for (const [plate, latitude, longitude, age] of [
          ['GPSMAP1', -37.76, 144.90, 0], ['GPSMAP2', -37.89, 145.04, 0], ['GPSMAP3', -37.80, 144.95, 36 * 60 * 60 * 1000],
        ]) {
          store.put({ ...original, id: plate, plate, key: plate, image: new Blob(), thumb: new Blob(),
            meta: { ...original.meta, capturedAt: Date.now() - age, location: { ...original.meta.location, latitude, longitude } } });
        }
      };
    });
    db.close();
  }, new URL(gpsRecordUrl).hash.split('/').at(-1));
  await page.goto(dayUrl);
  const dayMap = '[data-testid=day-location-map]';
  const dayPin = '[aria-label^="GPSMAP2 at "]';
  const googleMap = '[data-testid=google-history-map]';
  const expandMap = '[data-testid=expand-history-map]';
  const dialog = '[data-testid=history-map-dialog]';
  await page.waitForSelector(`${dayMap} :is(${googleMap}, [role=group])`, { visible: true });
  const usingGoogle = Boolean(await page.$(`${dayMap} ${googleMap}`));
  if (process.env.PLATEWATCH_SMOKE_GOOGLE_MAPS && !usingGoogle) throw new Error('Expected a Google Maps build');
  if (await page.$(`${dayMap} [aria-label^="GPSMAP3 at "]`)) throw new Error('Day map includes a scan from another day');
  await page.waitForSelector(`${dayMap} ${dayPin}`, { visible: true });
  const openMap = async (scope) => {
    const original = usingGoogle ? await page.$(`${scope} ${googleMap}`) : null;
    if (original && !(await original.evaluate((map) => map.dataset.gestures === 'cooperative'
      && map.dataset.zoomControl === 'true' && Number(map.dataset.fittedPins) >= 2))) throw new Error('Inline Google Maps controls or bounds are missing');
    await page.click(expandMap);
    await page.waitForSelector(`${dialog}[open]`, { visible: true });
    if (original && !(await original.evaluate((map) => map.closest('dialog')?.open && map.dataset.gestures === 'greedy'))) {
      throw new Error('Expanded Google map did not keep the same canvas and enable direct pan and zoom');
    }
  };
  const checkDayMap = () => page.$eval(dayMap, (map) => {
    const bounds = map.querySelector('[role=group]').getBoundingClientRect();
    const pins = [...map.querySelectorAll('button')];
    const northWest = map.querySelector('[aria-label^="GPSMAP1 at "]').getBoundingClientRect();
    const southEast = map.querySelector('[aria-label^="GPSMAP2 at "]').getBoundingClientRect();
    const tiles = [...map.querySelectorAll('img')];
    return pins.length > 1 && tiles.length > 0 && tiles.every((tile) => Number(new URL(tile.src).pathname.split('/')[1]) < 18)
      && northWest.top < southEast.top && northWest.left < southEast.left
      && pins.every((pin) => {
        const { left, top, right, bottom } = pin.getBoundingClientRect();
        return left >= bounds.left && top >= bounds.top && right <= bounds.right && bottom <= bounds.bottom;
      });
  });
  if (!usingGoogle && !(await checkDayMap())) throw new Error('Day map did not fit the GPS pins over street tiles');
  await openMap(dayMap);
  await page.keyboard.press('Escape');
  await page.waitForSelector(`${dialog}[open]`, { hidden: true });
  await page.waitForSelector(`${dayMap} ${dayPin}`, { visible: true });
  await page.click(`${dayMap} ${dayPin}`);
  await page.waitForSelector(`${dayMap} ${dayPin}[aria-pressed=true]`);
  if (!(await page.$eval('#scan-GPSMAP2 a', (row) => row.classList.contains('ring-primary')))) throw new Error('Selecting a day map pin did not highlight the matching scan');
  await shot('history-handset');
  await page.setViewport({ width: 900, height: 1100, isMobile: false });
  await page.waitForFunction(() => document.querySelector('[data-testid=day-location-map] :is([role=group], [role=region])')?.clientHeight > 250);
  if (!usingGoogle && !(await checkDayMap())) throw new Error('Day map pins did not fit after switching to the tablet layout');
  await shot('history-tablet');
  log('day history fits scans from that day, expands in-app and highlights the selected scan');
  await page.goto(`${ORIGIN}/#/history`);
  const historyMap = '[data-testid=history-location-map]';
  const earlierPin = '[aria-label^="GPSMAP3 at "]';
  await page.waitForSelector(`${historyMap} ${earlierPin}`, { visible: true });
  await openMap(historyMap);
  await page.waitForSelector(`${dialog} ${earlierPin}`, { visible: true });
  await page.click('[data-testid=close-history-map]');
  await page.waitForSelector(`${dialog}[open]`, { hidden: true });
  await page.waitForSelector(`${historyMap} ${earlierPin}`, { visible: true });
  await page.click(`${historyMap} ${earlierPin}`);
  await page.waitForFunction(() => location.hash === '#/record/GPSMAP3');
  log('global history maps retained scans across days and opens the selected record');
  await page.goto(dayUrl);
  await page.waitForSelector(`${dayMap} ${dayPin}`, { visible: true });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  mapTilesAvailable = false;
  // The CDP fixtures can fulfil requests even when Chrome emulates an offline connection.
  const offline = await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true });
  });
  await page.setOfflineMode(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector(`${dayMap} [role=group] ${dayPin}`, { visible: true });
  mapTilesAvailable = true;
  await page.removeScriptToEvaluateOnNewDocument(offline.identifier);
  await page.setOfflineMode(false);
  await page.reload({ waitUntil: 'domcontentloaded' });
  if (usingGoogle) await page.waitForSelector(`${dayMap} ${googleMap} ${dayPin}`, { visible: true });
  else await waitText('OpenStreetMap contributors');
  log('S35 history and GPS pins survive an offline reload and the online map recovers');

  // WS4 S2: the patrol map. Your position with an accuracy circle (Google) or on the offline street
  // map; controls; layers with zones dark until the council's zone file is loaded (14/12/2026).
  await page.setGeolocation(GPS);
  await page.goto(`${ORIGIN}/#/`);
  await page.click('[data-testid=header-map]');
  await page.waitForSelector('[data-testid=patrol-map]', { visible: true });
  if (usingGoogle) {
    await page.waitForSelector('[data-testid=google-patrol-map] [data-testid=own-marker]', { visible: true });
    await page.waitForFunction(() => document.querySelector('[data-testid=google-patrol-map]')?.dataset.accuracyRadius === '4');
    await page.click('[data-testid=map-type]');
    if (await page.$eval('[data-testid=google-patrol-map]', (c) => c.dataset.mapType) !== 'satellite') throw new Error('Map type did not change');
  } else {
    await page.waitForSelector('[data-testid=offline-patrol-map] [data-testid=own-marker]', { visible: true });
    if (await page.$('[data-testid=map-type]')) throw new Error('Map type is for Google Maps only');
  }
  if (await page.$('[data-testid=zone-status]')) throw new Error('No zone pill while no zones are loaded');
  await page.click('[data-testid=map-layers]');
  await page.waitForSelector('[data-testid=layers-panel]', { visible: true });
  await waitText('not loaded');
  await shot('patrol-map');
  await page.setGeolocation({ ...GPS, accuracy: 250 });
  if (usingGoogle) await page.waitForFunction(() => document.querySelector('[data-testid=google-patrol-map]')?.dataset.accuracyRadius === '60');
  await page.setGeolocation(GPS);
  if (usingGoogle) {
    await page.$eval('[data-testid=google-patrol-map]', canvas => canvas.simulatePan({ lat: -37.83, lng: 144.96 }));
    await page.click('[data-testid=layers-panel] button');
    await page.waitForSelector('[data-testid=offline-patrol-map]');
    if (await page.$('[data-testid=offline-patrol-map] [data-testid=own-marker]')) {
      throw new Error('Street map lost the panned centre and returned to the distant officer');
    }
    await page.click('[data-testid=map-recentre]');
    await page.waitForSelector('[data-testid=offline-patrol-map] [data-testid=own-marker]');
  }
  log('patrol map: own position (accuracy circle capped at 60 m), recentre, map type online, layers with zones dark until loaded');

  await page.removeScriptToEvaluateOnNewDocument(alarmAnswerer.identifier);
  // Workplan 17/12/2026 package 5: the side's return ("Rescan now") rings once in the browser build
  // (the Android app rings natively). One side due now; one whose return falls after the
  // restriction ends gets the silent explanation instead. Each list is its own side here (no
  // council segment ID, different streets).
  await page.evaluate(() => new Promise((res, rej) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const tx = e.target.result.transaction(['lists', 'observations'], 'readwrite');
      const lists = tx.objectStore('lists'), obs = tx.objectStore('observations');
      lists.get('smoke-elsewhere').onsuccess = (lv) => {
        const base = lv.target.result;
        obs.getAll().onsuccess = (ov) => {
          const tpl = ov.target.result.find((o) => o.listId === 'smoke-elsewhere');
          const now = Date.now(), limit = tpl.limitMinutes * 60_000;
          const add = (id, street, startedAt, windowEndsAt, fromStreet = 'First St', toStreet = 'Second St') => {
            lists.put({ ...base, id, name: `${street} smoke`, roadSegmentId: undefined, segment: { ...base.segment, street, fromStreet, toStreet } });
            obs.put({ ...tpl, id: `obs-${id}`, listId: id, plate: 'ALM001', key: 'ALM001', status: 'active', closedAt: null, closedReason: undefined,
              startedAt, allowanceEndsAt: startedAt + limit, windowEndsAt, paymentOnly: false, scanCount: 1 });
          };
          // Owner 09/12/2026: the field alarm's lower-case names ("ln" was left on a line of its own).
          add('smoke-alarm', 'kings place south', now - limit - 60_000, now + 3 * 3600_000, 'bridport street / cardigan place', 'millers ln');
          add('smoke-alarm-late', 'Late Street', now - limit + 5 * 60_000, now + 60_000);
        };
      };
      tx.oncomplete = () => res(undefined);
      tx.onerror = () => rej(tx.error);
    };
  }));
  await page.goto(`${ORIGIN}/#/`);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid=segment-alarm][data-list=smoke-alarm]', { visible: true, timeout: 30000 });
  const alarmText = await page.$eval('[data-testid=segment-alarm]', (el) => el.textContent.replace(/\s+/g, ' '));
  for (const want of ['RESCAN NOW', 'Kings Place South', 'Both sides', 'Between Bridport Street / Cardigan Place and Millers Ln', '1 vehicle', 'Last mark-up', 'Confirm', '5 min'])
    if (!alarmText.includes(want)) throw new Error(`segment alarm missing "${want}": ${alarmText}`);
  await checkContrast('[data-testid=segment-alarm] section', 'segment-alarm');
  // Owner 09/12/2026: Snooze is a bell and the time, named for screen readers.
  if (await page.$eval('[data-testid=alarm-snooze]', (el) => `${el.getAttribute('aria-label')}|${!!el.querySelector('svg')}`) !== 'Snooze 5 minutes|true') throw new Error('Snooze is not a bell with "Snooze 5 minutes"');
  // No runt lines on a phone, at Android's larger font too: a wrapped line never ends with one short word.
  const alarmViewport = page.viewport();
  await page.setViewport({ width: 360, height: 800, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  for (const scale of ['100%', '130%']) {
    await page.evaluate((scale) => { document.documentElement.style.fontSize = scale; }, scale);
    const runts = await page.$$eval('[data-testid=segment-alarm] h2, [data-testid=segment-alarm] p, [data-testid=segment-alarm] button', (els) => els.flatMap((el) => {
      const node = el.firstChild?.nodeType === 3 ? el.firstChild : null;
      if (!node) return [];
      const text = node.textContent;
      const chunks = [];
      let i = 0;
      for (const part of text.split(' ')) {
        const r = document.createRange();
        r.setStart(node, i); r.setEnd(node, i + part.length);
        if (part) chunks.push({ part, top: Math.round(r.getClientRects()[0]?.top ?? 0) });
        i += part.length + 1;
      }
      const tops = [...new Set(chunks.map((c) => c.top))];
      if (tops.length < 2) return [];
      const last = chunks.filter((c) => c.top === tops.at(-1)).map((c) => c.part).join(' ');
      return last.replace(/\s/g, '').length < 5 ? [`${el.dataset.testid ?? el.tagName}: "${last}" in "${text}"`] : [];
    }));
    if (runts.length) throw new Error(`segment alarm runt lines at ${scale}: ${runts.join('; ')}`);
    // PR 26 review: a long combined cross-street name still wraps inside the card.
    const wide = await page.$$eval('[data-testid=segment-alarm] h2, [data-testid=segment-alarm] p', (els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => `${el.dataset.testid ?? el.tagName}: ${el.textContent}`));
    if (wide.length) throw new Error(`segment alarm text wider than the card at ${scale}: ${wide.join('; ')}`);
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  await shot('segment-alarm-360');
  if (alarmViewport) await page.setViewport(alarmViewport);
  await page.waitForSelector('[data-testid=alarm-notice][data-list=smoke-alarm-late]', { visible: true, timeout: 20000 });
  await shot('segment-alarm');
  await page.click('[data-testid=alarm-confirm]');
  await page.waitForSelector('[data-testid=segment-alarm]', { hidden: true, timeout: 10000 });
  await page.click('[data-testid=alarm-notice-ok]');
  await page.waitForSelector('[data-testid=alarm-notice]', { hidden: true, timeout: 10000 });
  await sleep(300);
  const alarmDiag = await page.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch-diagnostics').onsuccess = (e) => {
      e.target.result.transaction('events').objectStore('events').getAll().onsuccess = (ev) =>
        res(ev.target.result.filter((x) => String(x.kind).startsWith('alarm_')).map((x) => `${x.kind}:${x.listId}${x.action ? `:${x.action}` : ''}`));
    };
  }));
  for (const want of ['alarm_planned:smoke-alarm', 'alarm_fired:smoke-alarm', 'alarm_ack:smoke-alarm:confirm', 'alarm_deferred_notice:smoke-alarm-late'])
    if (!alarmDiag.includes(want)) throw new Error(`alarm diagnostics missing ${want}: ${alarmDiag.join(', ')}`);
  log('return alarm: one full-screen return per side with street, cross streets, vehicles, last mark-up and Confirm/Snooze; silent explanation when the return is after the restriction; alarm diagnostics');

  // Every screen fits a 412 px phone, also with Android's larger font sizes (field test
  // 2026-12-07 6.1 found one that did not): no horizontal scroll, nothing past the right edge.
  {
    const longName = 'w-MARLBOROUGH-woodstock-dead_end-between-carlisle-and-inkerman';
    const oldName = await page.evaluate((name) => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => {
        const tx = e.target.result.transaction('lists', 'readwrite');
        let old = '';
        tx.objectStore('lists').get('smoke-elsewhere').onsuccess = (ev) => { old = ev.target.result.name; tx.objectStore('lists').put({ ...ev.target.result, name }); };
        tx.oncomplete = () => res(old);
      };
    }), longName);
    const scanId = await page.evaluate(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => {
        e.target.result.transaction('scans').objectStore('scans').getAll().onsuccess = (ev) => res(ev.target.result.find((x) => x.plate === 'ELS001')?.id ?? '');
      };
    }));
    // The app's day: Melbourne, on the smoke's clock (en-CA formats as YYYY-MM-DD).
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(appNow());
    const routes = ['/', '/lists', '/choose', '/new', '/new/timed', '/list/smoke-elsewhere', '/list/smoke-elsewhere/edit', '/list/smoke-elsewhere/report',
      `/record/${scanId}`, '/text', '/dismissed', '/temporary', '/tags', '/alerts', '/history', `/history/day/${today}`,
      '/plate/ELS001', '/plate/ELS001/scans', '/plate/ELS001/lists', '/import', '/settings', '/map',
      ...['display', 'alarm', 'updates', 'patrol', 'alerts', 'printer', 'wording', 'device', 'connection', 'data', 'diagnostics', 'maps'].map((p) => `/settings/${p}`)];
    await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const overflow = [];
    for (const route of routes) {
      for (const scale of ['100%', '130%']) {
        await page.goto(`${ORIGIN}/#/`);
        await page.goto(`${ORIGIN}/#${route}`);
        await page.waitForSelector('main', { timeout: 15000 });
        await sleep(400);
        const r = await page.evaluate((scale) => {
          document.documentElement.style.fontSize = scale;
          const width = 412;
          const wide = [...document.querySelectorAll('main *')]
            .filter((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.right > width + 0.5 && getComputedStyle(el).position !== 'fixed'; })
            // Content cut off inside a box that fits (a map's tiles, a zoomed photo) is not overflow.
            .filter((el) => {
              for (let p = el.parentElement; p && p.tagName !== 'MAIN'; p = p.parentElement) {
                if (getComputedStyle(p).overflowX !== 'visible' && p.getBoundingClientRect().right <= width + 0.5) return false;
              }
              return true;
            })
            .slice(0, 3).map((el) => `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ''} right=${Math.round(el.getBoundingClientRect().right)}`);
          const scroll = document.documentElement.scrollWidth;
          document.documentElement.style.fontSize = '';
          return { scroll, wide };
        }, scale);
        if (r.scroll > 412 || r.wide.length) overflow.push(`${route} @${scale}: scrollWidth ${r.scroll}; ${r.wide.join(', ')}`);
      }
    }
    await page.goto(`${ORIGIN}/#/`);
    await page.evaluate((name) => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => {
        const tx = e.target.result.transaction('lists', 'readwrite');
        tx.objectStore('lists').get('smoke-elsewhere').onsuccess = (ev) => tx.objectStore('lists').put({ ...ev.target.result, name });
        tx.oncomplete = () => res(undefined);
      };
    }), oldName);
    if (overflow.length) throw new Error(`screens wider than 412 px:\n${overflow.join('\n')}`);
    log(`every screen fits 412 px at 100% and 130% font (${routes.length} screens, long list name)`);
  }

  // 1.6.0 real-time patrol alerts (owner 12/12/2026). The native patrol camera is stood in for by a
  // fake PatrolCamera behind Capacitor's native bridge (this page only): sightings go in, banner
  // calls come out. The banner itself is native and checked on the phone (PR field-test list).
  {
    const p2 = await browser.newPage();
    await pinClock(p2);
    await p2.setViewport({ width: 412, height: 915, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await p2.setGeolocation(GPS);
    await p2.emulateTimezone('Australia/Melbourne');
    // The Maps SDK and tiles stubbed as on the main page: the restored review opens Home and the
    // confirm screen on this page too.
    const cdp2 = await p2.createCDPSession();
    await cdp2.send('Fetch.enable', { patterns: [{ urlPattern: 'https://tile.openstreetmap.org/*' }, { urlPattern: 'https://maps.googleapis.com/maps/api/js?*' }] });
    cdp2.on('Fetch.requestPaused', ({ requestId, request }) => {
      const sdk = request.url.startsWith('https://maps.googleapis.com/');
      const body = sdk ? `(${googleMapsFixture})();` : '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#ebeddc"/></svg>';
      void cdp2.send('Fetch.fulfillRequest', {
        requestId, responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: sdk ? 'application/javascript' : 'image/svg+xml' }, { name: 'Cache-Control', value: 'no-store' }],
        body: Buffer.from(body).toString('base64'),
      }).catch((error) => { if (!error.message.includes('Invalid InterceptionId')) problems.push(redactMapsKey(error.message)); });
    });
    p2.on('pageerror', (e) => problems.push(`patrol page: ${e.message}`));
    p2.on('console', (m) => { if (m.type() === 'error') problems.push(`patrol page: ${m.text()}`); });
    await p2.evaluateOnNewDocument(() => {
      const methods = ['start', 'stop', 'alert', 'release', 'readText', 'readLogo', 'deviceStatus', 'permissionHealth', 'openAppSettings', 'showAlert', 'closeAlert', 'showConfirm', 'showMake', 'hidePanel', 'showPanel', 'removeListener'];
      const fake = { calls: [], cbs: {}, n: 0 };
      fake.emit = (event, data) => { for (const c of Object.values(fake.cbs)) if (c.event === event) c.callback(data); };
      window.__patrol = fake;
      window.Capacitor = {
        PluginHeaders: [{ name: 'PatrolCamera', methods: [...methods.map((name) => ({ name, rtype: 'promise' })), { name: 'addListener', rtype: 'callback' }] }],
        nativePromise: async (_plugin, method, options) => {
          fake.calls.push({ method, options: JSON.parse(JSON.stringify(options ?? {})) });
          if (method === 'removeListener') { delete fake.cbs[options.callbackId]; return undefined; }
          if (method === 'deviceStatus') return { battery: 0.9, charging: false, batteryTemperature: 30, thermal: 0 };
          const badgeText = sessionStorage.getItem('smokeText'), logo = sessionStorage.getItem('smokeLogo') ?? 'Mazda';
          if (method === 'readText' && badgeText) return { lines: [{ text: badgeText, x: 540, y: 200, width: 200, height: 50 }], width: 1280, height: 720, durationMs: 20 };
          if (method === 'readText') throw new Error('no native OCR in the smoke test');
          if (method === 'readLogo') await new Promise((r) => { setTimeout(r, Number(sessionStorage.getItem('smokeLogoMs') ?? 0)); });
          if (method === 'readLogo' && logo === 'fail') throw new Error('the logo reader failed');
          if (method === 'readLogo' && logo === 'hot') return { make: '', why: 'hot', guess: '', sure: 0, found: 0, durationMs: 0 };
          if (method === 'readLogo') return { make: logo, why: 'read', guess: logo, sure: 0.97, found: 0.9, durationMs: 60 };
          // As PatrolCamera: no make line behind an alert or a result screen.
          if (method === 'showAlert') fake.alert = true;
          if (method === 'closeAlert') fake.alert = false;
          if (method === 'hidePanel' || method === 'showPanel') fake.hidden = method === 'hidePanel';
          if (method === 'showMake') return { shown: !fake.alert && !fake.hidden };
          if (method === 'stop') setTimeout(() => fake.emit('finished', {}), 0);
          return undefined;
        },
        nativeCallback: (_plugin, _method, options, callback) => {
          const id = String(++fake.n);
          fake.cbs[id] = { event: options.eventName, callback };
          return id;
        },
      };
    });
    await p2.goto(`${ORIGIN}/#/`);
    await p2.waitForSelector('main', { timeout: 15000 });
    // Officer number for the hot-list answer; an overstay already running on the timed list.
    const before = await p2.evaluate((listId) => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => {
        const d = e.target.result;
        const tx = d.transaction(['kv', 'lists', 'observations'], 'readwrite');
        let old;
        tx.objectStore('kv').get('settings').onsuccess = (ev) => { old = ev.target.result; tx.objectStore('kv').put({ ...old, officerNumber: '4471', logoReader: true }, 'settings'); };
        tx.objectStore('lists').getAll().onsuccess = (ev) => {
          for (const list of ev.target.result.filter(l => l.type === 'allow')) {
            const permit = list.entries.find(entry => entry.plate === 'RES001');
            if (permit) tx.objectStore('lists').put({ ...list, entries: [...list.entries,
              { ...permit, id: 'smoke-restored', plate: 'HBC327', key: 'HBC327' },
              { ...permit, id: 'smoke-doubtful', plate: 'HTD453', key: 'HTD453' }] });
          }
        };
        tx.objectStore('lists').get(listId).onsuccess = (ev) => {
          const r = ev.target.result.restrictions[0];
          const startedAt = Date.now() - (r.limitMinutes + r.graceMinutes + 30) * 60_000;
          tx.objectStore('observations').put({ id: 'smoke-rt-overstay', listId, plate: 'KZX417', key: 'KZX417', firstScanId: 'smoke-rt-first', lastScanId: 'smoke-rt-first',
            startedAt, restrictionId: r.id, restrictionCode: r.code, limitMinutes: r.limitMinutes, graceMinutes: r.graceMinutes, allowanceEndsAt: startedAt + r.limitMinutes * 60_000,
            windowEndsAt: Date.now() + 6 * 3600_000, status: 'active', overstayFlaggedAt: null, closedAt: null, scanCount: 1 });
        };
        tx.oncomplete = () => { d.close(); res(old); };
      };
    }), timedId);
    // The run starts on a poor position (±15 m), for the first plate below.
    await p2.setGeolocation({ ...GPS, accuracy: 15 });
    await p2.goto(timedUrl.replace('#/list/', '#/scan/'));
    await p2.reload();
    await p2.waitForSelector('[aria-label="Start walking patrol"]', { visible: true, timeout: 20000 });
    await p2.click('[aria-label="Start walking patrol"]');
    await p2.waitForFunction(() => window.__patrol.calls.some((c) => c.method === 'start') && Object.values(window.__patrol.cbs).some((c) => c.event === 'alertAnswer'), { timeout: 15000 });
    const calls = (method) => p2.evaluate((m) => window.__patrol.calls.filter((c) => c.method === m).map((c) => c.options), method);
    const waitCalls = (method, n) => p2.waitForFunction((m, k) => window.__patrol.calls.filter((c) => c.method === m).length >= k, { timeout: 20000 }, method, n);
    // A walking handset gets a fresh fix every second; a fix older than 2 s is never accepted unseen
    // (workplan 17/12/2026 package 8). Move the emulated position a hair so watchers get a new fix.
    let jitter = 0;
    const sight = async (plate, accuracy = GPS.accuracy, manual = false, captureMode = 'multi', badge = undefined) => {
      jitter += 1e-7;
      await p2.setGeolocation({ ...GPS, accuracy, latitude: GPS.latitude + jitter });
      await sleep(150);
      return sightNow(plate, manual, captureMode, badge);
    };
    const sightNow = (plate, manual = false, captureMode = 'multi', badge = undefined, raw = plate) => p2.evaluate((plate, manual, captureMode, badge, raw) => {
      const c = document.createElement('canvas');
      c.width = 1280; c.height = 720;
      const g = c.getContext('2d');
      g.fillStyle = manual ? '#565' : '#556'; g.fillRect(0, 0, 1280, 720); // the shutter's is another photo
      g.fillStyle = '#fff'; g.fillRect(440, 300, 400, 120);
      g.fillStyle = '#000'; g.font = 'bold 90px monospace'; g.fillText(plate, 465, 395);
      window.__patrol.emit('sighting', { plate, raw, at: Date.now(), path: c.toDataURL('image/jpeg', 0.8), x: 440, y: 300, width: 400, height: 120, captureMode, manual, zoom: 1, ...(badge ? { badge } : {}) });
    }, plate, manual, captureMode, badge, raw);

    const waitConfirm = (plate) => p2.waitForFunction((p) => window.__patrol.calls.some((c) => c.method === 'showConfirm' && c.options.plate === p), { timeout: 20000 }, plate);
    // PR #186 review: a shutter capture replaces the queue entry of a timing saved on a ±15 m fix. Its own
    // ±8 m fix must not let the saved ±15 m evidence be accepted without the officer.
    await sight('GXT614', 15);
    await waitConfirm('GXT614');
    await sleep(2000);
    await sight('GXT614', 8, true);
    await sleep(1500);
    // A quiet timing and an initially confident permit both need manual review.
    await sight('QVN358');
    // Field test 2/1/2027: a doubtful reading 3 edits away is the same car, and what is read under
    // that plate afterwards still reaches its review (Codex review of #212).
    await sightNow('QVNBSB');
    await sleep(300);
    await p2.evaluate(() => window.__patrol.emit('variant', { plate: 'QVNBSB', variant: 'QVN356' }));
    await p2.evaluate(() => window.__patrol.emit('votes', { plate: 'QVNBSB', leader: 'QVNBSB', frames: 9, votes: { QVNBSB: 9 }, car: 901 }));
    // Review of #212: most frames read JWR308 under the timing started for JWR306. The shutter then
    // takes JWR308: the officer confirms it, the saved timing is another plate's.
    await sight('JWR306');
    await p2.waitForFunction(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('observations').objectStore('observations').getAll().onsuccess = (ev) => res(ev.target.result.some((o) => o.plate === 'JWR306' && o.status === 'active')); };
    }), { timeout: 20000, polling: 500 });
    await p2.evaluate(() => window.__patrol.emit('votes', { plate: 'JWR306', leader: 'JWR308', frames: 11, votes: { JWR306: 2, JWR308: 9 }, car: 902 }));
    await sight('JWR308', undefined, true);
    // Review of #212: two cars parked together, 3 characters apart. The shutter takes the second one
    // again with an extra character: it is the second car's, and both timings stay.
    await sight('HYW306');
    await sight('HYW879');
    await sightNow('HYW879', true, 'multi', undefined, '1HYW879');
    await waitConfirm('QVN358');
    await sight('HTD453');
    await waitConfirm('HTD453');
    await p2.evaluate(() => window.__patrol.emit('variant', { plate: 'HTD453', variant: 'HTD463' }));

    // Hot list: the run pauses on the banner (Code 1, Confirmed, Dismiss) with sound, volume and vibration.
    await sight('BAD999');
    await waitCalls('showAlert', 1);
    const [hotBanner] = await calls('showAlert');
    if (hotBanner.tone !== 'hot' || hotBanner.title !== 'Hot list' || hotBanner.plate !== 'BAD999') throw new Error(`hot-list banner: ${JSON.stringify(hotBanner)}`);
    if (hotBanner.buttons.map((b) => b.id).join() !== 'code1,confirmed,hot_dismiss') throw new Error(`hot-list buttons: ${hotBanner.buttons.map((b) => b.id)}`);
    if (typeof hotBanner.volume !== 'number' || hotBanner.sound !== true) throw new Error(`banner sound settings: ${JSON.stringify(hotBanner)}`);
    // Q1: the camera keeps reading while paused; the overstay waits its turn.
    await sight('KZX417');
    await sleep(1500);
    if ((await calls('showAlert')).length !== 1) throw new Error('a second banner opened while the run was paused');
    // Q7: Dismiss logs SAFE & CLEAR quietly and the run carries on; the overstay banner follows.
    await p2.evaluate((id) => window.__patrol.emit('alertAnswer', { id, button: 'hot_dismiss' }), hotBanner.id);
    await waitCalls('closeAlert', 1);
    await waitCalls('showAlert', 2);
    const offence = (await calls('showAlert'))[1];
    if (offence.plate !== 'KZX417' || !/^701 · /.test(offence.title) || offence.buttons.map((b) => b.id).join() !== 'issue,warning,drtv,dismiss_offence') throw new Error(`overstay banner: ${JSON.stringify(offence)}`);
    const hotAnswers = await p2.evaluate(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('hotEvents').objectStore('hotEvents').getAll().onsuccess = (ev) => res(ev.target.result.filter((x) => x.kind === 'acknowledged' && x.officerNumber === '4471' && x.response === 'safe_clear').length); };
    }));
    if (hotAnswers < 1) throw new Error('hot-list Dismiss was not logged as SAFE & CLEAR');
    // Issue infringement: the existing result screen over the paused camera, then back to the camera.
    await p2.evaluate((id) => window.__patrol.emit('alertAnswer', { id, button: 'issue' }), offence.id);
    await waitCalls('hidePanel', 1);
    await p2.waitForSelector('[data-testid=position-check], [data-testid=handoff-sheet], [data-testid=next-scan]', { visible: true, timeout: 20000 });
    await p2.screenshot({ path: join(shots, 'patrol-alert-result.png') });
    if (await p2.$('[data-testid=position-check]')) {
      await p2.click('[data-testid=position-moved]');
      await p2.waitForSelector('[data-testid=position-check]', { hidden: true });
    }
    await p2.waitForSelector('[data-testid=next-scan]:not([disabled])', { visible: true, timeout: 20000 });
    await p2.click('[data-testid=next-scan]');
    await waitCalls('showPanel', 1);
    // A valid permit: a green tick only. A plain first sighting: its timing starts at the read (Q4).
    await sight('RES001');
    await p2.waitForFunction(() => window.__patrol.calls.some(c => c.method === 'showConfirm' && c.options.plate === 'RES001'));
    const tick = (await calls('showConfirm')).find(c => c.plate === 'RES001');
    if (tick.plate !== 'RES001' || tick.text !== 'Permit valid · recorded') throw new Error(`permit confirmation: ${JSON.stringify(tick)}`);
    // Owner 15/12/2026: recorded at the read; it is not in the review at the end of the run.
    await p2.waitForFunction(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('scans').objectStore('scans').getAll().onsuccess = (ev) => res(ev.target.result.some((x) => x.plate === 'RES001' && x.outcome === 'permit_valid' && x.recordedAtRead)); };
    }), { timeout: 20000, polling: 500 });
    await sight('HBC327');
    await p2.waitForFunction(() => window.__patrol.calls.some(c => c.method === 'showConfirm' && c.options.plate === 'HBC327'));
    await p2.evaluate(() => window.__patrol.emit('variant', { plate: 'HBC327', variant: 'HBC328' }));
    await sight('MWD552');
    await p2.waitForFunction(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('observations').objectStore('observations').getAll().onsuccess = (ev) => res(ev.target.result.some((o) => o.plate === 'MWD552' && o.status === 'active')); };
    }), { timeout: 20000, polling: 500 });
    // Field test 15/12/2026: another reading of MWD552 arrives, so it stays for review; LKT308 is read
    // cleanly and its timing is accepted at the end of the run with no review screen.
    await p2.evaluate(() => window.__patrol.emit('variant', { plate: 'MWD552', variant: 'MWD562' }));
    // Phase 02b: the reader's frame counts for the car arrive while it stays in view.
    await p2.evaluate(() => window.__patrol.emit('votes', { plate: 'MWD552', leader: 'MWD552', frames: 4, votes: { MWD552: 2, MWD562: 2 }, car: 903 }));
    // Review of #212: Multi off and on starts the camera's count again. Both counts are this car's (10 of 13).
    await sight('MWD552');
    await p2.evaluate(() => window.__patrol.emit('votes', { plate: 'MWD552', leader: 'MWD552', frames: 5, votes: { MWD552: 4, MWD562: 1 }, car: 904 }));
    await p2.evaluate(() => window.__patrol.emit('votes', { plate: 'MWD552', leader: 'MWD552', frames: 9, votes: { MWD552: 8, MWD562: 1 }, car: 904 }));
    await sight('LKT308');
    await p2.waitForFunction(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('observations').objectStore('observations').getAll().onsuccess = (ev) => res(ev.target.result.some((o) => o.plate === 'LKT308' && o.status === 'active')); };
    }), { timeout: 20000, polling: 500 });
    // Field test 2/1/2027: one odd frame out of ten no longer sends a plate to review.
    await p2.evaluate(() => {
      window.__patrol.emit('variant', { plate: 'LKT308', variant: 'LKT306' });
      window.__patrol.emit('votes', { plate: 'LKT308', leader: 'LKT308', frames: 10, votes: { LKT308: 9, LKT306: 1 }, car: 905 });
    });
    // The control: the same shutter capture, with both fixes within the limits, is still accepted.
    await sleep(2000);
    await sight('LKT308', 8, true);
    await sleep(1500);
    if ((await calls('showAlert')).length !== 2) throw new Error('a banner opened for a plate needing no action');
    // Logo reader (test setting on): the make shows on the camera while the patrol is still running, once for each car.
    await p2.waitForFunction(() => ['QVN358', 'LKT308', 'RES001'].every((plate) => window.__patrol.calls.some((c) => c.method === 'showMake' && c.options.plate === plate && c.options.text === 'Mazda (logo)')), { timeout: 20000 });
    const makesShown = (await calls('showMake')).map((c) => c.plate), logosRead = (await calls('readLogo')).length;
    if (new Set(makesShown).size !== makesShown.length) throw new Error(`a make shown twice: ${makesShown}`);
    // Review of #201: a badge read after the logo wins on the record, so review shows it too.
    for (const plate of ['HTD453', 'MWD552']) await p2.evaluate((p) => window.__patrol.emit('badge', { plate: p, badge: 'TOYOTA' }), plate);
    await p2.waitForFunction(() => ['HTD453', 'MWD552'].every((plate) => window.__patrol.calls.some((c) => c.method === 'showMake' && c.options.plate === plate && c.options.text === 'Toyota (badge)')), { timeout: 10000 });
    const badgeInReview = (plate) => p2.waitForFunction(() => /Toyota.*Read from the badge/s.test(document.querySelector('[data-testid=review-make]')?.textContent ?? ''), { timeout: 10000 })
      .catch(() => { throw new Error(`review of ${plate} does not show the badge on its record`); });
    // End of run: the hot-list plate is still reviewed for its parking result; the overstay worked
    // from its banner has left the queue.
    await p2.evaluate(() => window.__patrol.emit('finished', {}));
    const waitPlate = plate => p2.waitForFunction(p => document.querySelector('[data-testid=plate-input]')?.value === p, { timeout: 15000 }, plate);
    await waitPlate('GXT614');
    const poorFix = await p2.evaluate(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('scans').objectStore('scans').getAll().onsuccess = (ev) => res(ev.target.result.filter((x) => x.plate === 'GXT614').map((x) => `${x.meta.location?.accuracy}:${!!x.reviewAuto}`).join()); };
    }));
    if (poorFix !== '15:false') throw new Error(`timing saved on a ±15 m fix: ${poorFix}`);
    await p2.click('[data-testid=dismiss]');
    await waitPlate('QVN358');
    const merged = await p2.$eval('[data-testid=plate-input]', (e) => e.closest('main, body').textContent);
    if (!/QVNBSB/.test(merged) || !/QVN356/.test(merged)) throw new Error('the review misses a reading sent under a plate merged as doubtful');
    await p2.waitForFunction(() => /Mazda.*Read from the logo/s.test(document.querySelector('[data-testid=review-make]')?.textContent ?? ''), { timeout: 10000 });
    await p2.screenshot({ path: join(shots, 'patrol-review-make.png') });
    await p2.click('[data-testid=check]');
    await p2.waitForSelector('[data-testid=advance-stay]', { visible: true, timeout: 5000 });
    await p2.click('[data-testid=advance-stay]');
    // Logo reader (test setting on): the make from the logo is on the plate accepted without review
    // and on the reviewed one, noted as from the logo.
    await p2.waitForFunction(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('scans').objectStore('scans').getAll().onsuccess = (ev) => res(['LKT308', 'QVN358'].every((plate) => ev.target.result.some((x) => x.plate === plate && x.vehicleRead?.make === 'Mazda' && x.vehicleRead.makeSource === 'logo'))); };
    }), { timeout: 20000, polling: 500 });
    if (!(await calls('readLogo')).every((c) => c.image?.startsWith('data:image/jpeg'))) throw new Error('the logo reader was not given a picture');
    if ((await calls('readLogo')).length !== logosRead) throw new Error('a logo read on patrol was read again');
    await sleep(3000);
    await p2.click('[data-testid=next-scan]');
    await waitPlate('JWR308');
    await p2.click('[data-testid=dismiss]');
    await waitPlate('HYW879');
    await p2.click('[data-testid=check]');
    await p2.waitForSelector('[data-testid=advance-stay]', { visible: true, timeout: 5000 });
    await p2.click('[data-testid=advance-stay]');
    const bothTimings = await p2.evaluate(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('observations').objectStore('observations').getAll().onsuccess = (ev) => res(ev.target.result.filter((o) => o.plate.startsWith('HYW')).map((o) => `${o.plate}:${o.status}`).sort().join()); };
    }));
    if (bothTimings !== 'HYW306:active,HYW879:active') throw new Error(`timings of two cars parked together: ${bothTimings}`);
    await p2.click('[data-testid=next-scan]');
    await waitPlate('HTD453');
    await badgeInReview('HTD453');
    await p2.click('[data-testid=dismiss]');
    await waitPlate('BAD999');
    const retired = await p2.evaluate(() => new Promise(resolve => {
      indexedDB.open('platewatch').onsuccess = e => {
        const tx = e.target.result.transaction(['scans', 'outbox']);
        tx.objectStore('scans').getAll().onsuccess = ev => {
          const prior = ev.target.result.find(x => x.plate === 'HTD453' && x.recordedAtRead);
          if (!prior?.supersededAtReview || prior.outcome !== 'reviewed') return resolve(false);
          tx.objectStore('outbox').get('scan:' + prior.id).onsuccess = sent => resolve(!!sent.target.result);
        };
      };
    }));
    if (!retired) throw new Error('Dismissed permit still active or not queued for sync');
    await p2.waitForSelector('[data-testid=patrol-note]', { visible: true, timeout: 20000 });
    const note = await p2.$eval('[data-testid=patrol-note]', (e) => e.textContent.trim());
    const remaining = await p2.$eval('[data-testid=review-remaining]', (e) => e.textContent.trim());
    if (note !== 'On patrol: Hot list: SAFE & CLEAR') throw new Error(`review note: ${note}`);
    if (remaining !== '2 more to review · 3 accepted') throw new Error(`review queue after the run: ${remaining}`);
    const autoReviewed = await p2.evaluate(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('scans').objectStore('scans').getAll().onsuccess = (ev) => res(ev.target.result.filter((x) => x.reviewAuto).map((x) => `${x.plate}:${x.reviewAuto.confidence}`).sort().join()); };
    }));
    if (autoReviewed !== 'HYW306:100,LKT308:100,RES001:100') throw new Error(`scans accepted without review: ${autoReviewed}`);
    await p2.screenshot({ path: join(shots, 'patrol-review-note.png') });
    // Owner 13/12/2026: the app swiped away with the review open. The timing started at the read
    // (MWD552) comes back for review on the next start, from its saved photo, and is kept on Check.
    const kvKeys = () => p2.evaluate(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('kv').objectStore('kv').getAllKeys().onsuccess = (ev) => res(ev.target.result.filter((k) => String(k).startsWith('patrolReview:'))); };
    }));
    if ((await kvKeys()).length !== 2) throw new Error(`patrol plates noted for review: ${JSON.stringify(await kvKeys())}`);
    // Review of #201: a second logo read would now give another make than the one saved on patrol.
    await p2.evaluate(() => sessionStorage.setItem('smokeLogo', 'Ford'));
    const makeOf = (plate) => p2.evaluate((p) => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('scans').objectStore('scans').getAll().onsuccess = (ev) => res(ev.target.result.find((x) => x.plate === p && x.recordedAtRead)?.vehicleRead?.make ?? ''); };
    }), plate);
    await p2.goto(`${ORIGIN}/#/`);
    await p2.reload({ waitUntil: 'networkidle0' });
    await p2.waitForSelector('[data-testid=patrol-review-waiting]', { visible: true, timeout: 15000 });
    const waiting = await p2.$eval('[data-testid=patrol-review-waiting]', (e) => e.textContent.replace(/\s+/g, ' ').trim());
    if (!waiting.startsWith('2 plates to review')) throw new Error(`home review card: ${waiting}`);
    await p2.screenshot({ path: join(shots, 'patrol-review-waiting.png') });
    await p2.click('[data-testid=patrol-review-open]');
    await p2.waitForSelector('[data-testid=patrol-note]', { visible: true, timeout: 20000 });
    await waitPlate('HBC327');
    await p2.waitForFunction(() => /Mazda.*Read from the logo/s.test(document.querySelector('[data-testid=review-make]')?.textContent ?? ''), { timeout: 10000 })
      .catch(() => { throw new Error('a restored review does not show the logo make on its record'); });
    if ((await calls('readLogo')).length) throw new Error('a restored review read a saved logo again');
    if (await makeOf('HBC327') !== 'Mazda') throw new Error(`the restored record holds ${await makeOf('HBC327')}`);
    // PR 159 review: the last plate is reviewed from a run on another list, which gets the next capture.
    const other = await p2.evaluate(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => {
        const tx = e.target.result.transaction(['lists', 'observations']);
        tx.objectStore('observations').getAll().onsuccess = (o) => {
          const own = o.target.result.find((x) => x.plate === 'MWD552' && x.status === 'active').listId;
          tx.objectStore('lists').getAll().onsuccess = (l) => {
            const run = l.target.result.find((x) => x.type === 'timed' && x.id !== own && x.restrictions.length);
            res({ ownId: own, own: l.target.result.find((x) => x.id === own).name, id: run.id, name: run.name });
          };
        };
      };
    }));
    // Restored again, and now the photo has badge text naming another make: none on the record or at review.
    await p2.evaluate(() => sessionStorage.setItem('smokeText', 'FORD'));
    await p2.goto(`${ORIGIN}/#/scan/${other.id}`);
    await p2.reload({ waitUntil: 'networkidle0' });
    await p2.waitForSelector('[data-testid=patrol-note]', { visible: true, timeout: 20000 });
    // Dismissed straight from Confirm plate: the record and its photo name the list the plate was captured on.
    await waitPlate('HBC327');
    if (await makeOf('HBC327') || await p2.$('[data-testid=review-make]')) throw new Error('text that disagrees with the saved logo did not clear the make');
    if ((await calls('readLogo')).length) throw new Error('a restored review read a saved logo again');
    await p2.evaluate(() => sessionStorage.clear());
    if (!(await p2.$eval('header', (h) => h.textContent)).includes(other.own)) throw new Error('a restored plate to dismiss is not shown under its own list');
    await p2.click('[data-testid=dismiss]');
    await waitPlate('MWD552');
    await badgeInReview('MWD552'); // after a restart
    const thrown = await p2.evaluate((names) => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('dismissed').objectStore('dismissed').getAll().onsuccess = async (ev) => {
        const d = ev.target.result.filter((x) => x.plate === 'HBC327').sort((a, b) => b.createdAt - a.createdAt)[0];
        const photo = new TextDecoder('latin1').decode(await new Blob([d.image]).arrayBuffer());
        res({ id: d.intendedListId, name: d.intendedListName, photo: names.filter((n) => photo.includes(`list: ${n}`)) });
      }; };
    }), [other.own, other.name]);
    if (thrown.id !== other.ownId || thrown.name !== other.own || thrown.photo.join() !== other.own) throw new Error(`dismissed capture saved against the wrong list: ${JSON.stringify(thrown)}, captured on ${other.own}`);
    if (!(await p2.$eval('header', (h) => h.textContent)).includes(other.own)) throw new Error('a restored plate is not shown under its own list');
    if ((await kvKeys()).length !== 1) throw new Error('Restored permit did not retire independently of the timing');
    const restoredPlate = await p2.$eval('[data-testid=plate-input]', (e) => e.value);
    const restoredNote = await p2.$eval('[data-testid=patrol-note]', (e) => e.textContent.trim());
    if (restoredPlate !== 'MWD552' || restoredNote !== 'On patrol: Not reviewed before the app closed') throw new Error(`restored review: ${restoredPlate} · ${restoredNote}`);
    await p2.screenshot({ path: join(shots, 'patrol-review-restored.png') });
    // Review of #201: the app closes after text and logo differed, before Check. As a patrol without a
    // badge leaves it: Mazda from the logo. FORD in the photo clears it; the next start has no logo result.
    const reviewKey = (await kvKeys())[0];
    await p2.evaluate((key) => new Promise((res, rej) => {
      indexedDB.open('platewatch').onsuccess = (e) => {
        const tx = e.target.result.transaction(['scans', 'kv'], 'readwrite');
        tx.oncomplete = res;
        tx.onabort = () => rej(new Error('the logo make could not be set up'));
        const kv = tx.objectStore('kv'), scans = tx.objectStore('scans');
        kv.get(key).onsuccess = (k) => { const { badge: _badge, ...entry } = k.target.result; kv.put(entry, key); };
        scans.get(key.slice('patrolReview:'.length)).onsuccess = (s) => {
          const scan = s.target.result;
          scans.put({ ...scan, vehicleRead: { ...scan.vehicleRead, make: 'Mazda', makeSource: 'logo' } });
        };
      };
    }).then(() => sessionStorage.setItem('smokeText', 'FORD')), reviewKey);
    const makeOfReviewed = () => p2.evaluate((id) => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('scans').objectStore('scans').get(id).onsuccess = (ev) => res(ev.target.result.vehicleRead?.make ?? ''); };
    }), reviewKey.slice('patrolReview:'.length));
    for (const start of ['the disagreement', 'a restart after the disagreement']) {
      await p2.reload({ waitUntil: 'networkidle0' });
      await p2.waitForSelector('[data-testid=patrol-note]', { visible: true, timeout: 20000 });
      await waitPlate('MWD552');
      const shown = await p2.$eval('[data-testid=review-make]', (e) => e.textContent).catch(() => '');
      if (shown || await makeOfReviewed()) throw new Error(`${start}: review shows "${shown}", the record holds "${await makeOfReviewed()}"`);
      if ((await calls('readLogo')).length) throw new Error(`${start}: the logo was read again`);
      await p2.evaluate(() => sessionStorage.setItem('smokeLogo', 'fail'));
    }
    await p2.click('[data-testid=check]');
    await p2.waitForSelector('[data-testid=next-scan]', { visible: true, timeout: 20000 });
    if (await makeOfReviewed()) throw new Error(`Check saved ${await makeOfReviewed()}, which text and logo did not agree on`);
    await p2.evaluate(() => sessionStorage.clear());
    if ((await kvKeys()).length) throw new Error('a reviewed patrol plate is still waiting for review');
    const kept = await p2.evaluate(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('observations').objectStore('observations').getAll().onsuccess = (ev) => res(ev.target.result.filter((o) => o.plate === 'MWD552' && o.status === 'active').length); };
    }));
    if (kept !== 1) throw new Error(`MWD552 timings running after the restored review: ${kept}`);
    if (await p2.$('[data-testid=advance-stay]')) await p2.click('[data-testid=advance-stay]');
    await p2.click('[data-testid=next-scan]');
    await p2.waitForSelector('[data-testid=manual-entry]:not([disabled])', { visible: true, timeout: 20000 });
    await p2.click('[data-testid=manual-entry]');
    await p2.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 60000 });
    await p2.keyboard.type('KRT415');
    await p2.keyboard.press('Enter');
    await p2.waitForSelector('[data-testid=next-scan]', { visible: true, timeout: 20000 });
    const recordedOn = await p2.evaluate(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('scans').objectStore('scans').getAll().onsuccess = (ev) => res(ev.target.result.find((x) => x.plate === 'KRT415')?.listId); };
    }));
    if (recordedOn !== other.id) throw new Error(`capture after the restored review recorded on ${recordedOn}, not the run's list ${other.id}`);
    // Review of #201: a Single capture has no record until Check, so what review found goes with it. Text
    // and logo differ on the first; on the second only the logo is read, after Record anyway.
    const single = async (reads, plate = 'QVS358') => {
      await p2.evaluate((r) => { sessionStorage.clear(); for (const [k, v] of Object.entries(r)) sessionStorage.setItem(k, v); }, reads);
      await p2.goto(timedUrl.replace('#/list/', '#/scan/'));
      await p2.reload();
      await p2.waitForSelector('[aria-label="Start walking patrol"]', { visible: true, timeout: 20000 });
      await p2.click('[aria-label="Start walking patrol"]');
      await p2.waitForFunction(() => window.__patrol.calls.some((c) => c.method === 'start') && Object.values(window.__patrol.cbs).some((c) => c.event === 'alertAnswer'), { timeout: 15000 });
      await sight(plate, undefined, false, 'single');
      await p2.evaluate(() => window.__patrol.emit('finished', {}));
      await waitPlate(plate);
      await waitCalls('readLogo', 1);
    };
    const singleMakes = (plates = ['QVS358']) => p2.evaluate((plates) => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('scans').objectStore('scans').getAll().onsuccess = (ev) => res(ev.target.result.filter((x) => plates.includes(x.plate)).sort((a, b) => a.meta.capturedAt - b.meta.capturedAt).map((x) => `${x.vehicleRead?.make ?? ''}:${x.vehicleRead?.makeSource ?? ''}`).join()); };
    }), plates);
    await single({ smokeText: 'FORD' });
    await p2.waitForFunction(() => !document.querySelector('[data-testid=review-make]'), { timeout: 10000 });
    await p2.click('[data-testid=check]');
    await p2.waitForSelector('[data-testid=proceed-timing], [data-testid=next-scan]', { visible: true, timeout: 20000 });
    // Only where no payment is needed.
    if (await p2.$('[data-testid=proceed-timing]')) await p2.click('[data-testid=proceed-timing]');
    await p2.waitForSelector('[data-testid=next-scan]', { visible: true, timeout: 20000 });
    if (await singleMakes() !== ':unclear') throw new Error(`a Single record whose text and logo differed holds ${await singleMakes()}`);
    await single({ smokeLogoMs: '6000' });
    await p2.click('[data-testid=check]');
    await p2.waitForSelector('[data-testid=too-early-record]', { visible: true, timeout: 20000 });
    await p2.click('[data-testid=too-early-record]');
    await p2.waitForSelector('[data-testid=next-scan]', { visible: true, timeout: 20000 });
    await sleep(8000); // the logo read ends, and would have been saved
    if (await singleMakes() !== ':unclear,:unclear') throw new Error(`after a later logo read the two Single records hold ${await singleMakes()}`);
    // Review of #201: text and logo differ on the second photo only, known after Record anyway. The first says nothing of it.
    await single({ smokeLogo: 'fail' }, 'TWB641');
    await p2.click('[data-testid=check]');
    await p2.waitForSelector('[data-testid=next-scan]', { visible: true, timeout: 20000 });
    await single({ smokeText: 'FORD', smokeLogoMs: '6000' }, 'TWB641');
    await p2.click('[data-testid=check]');
    await p2.waitForSelector('[data-testid=too-early-record]', { visible: true, timeout: 20000 });
    await p2.click('[data-testid=too-early-record]');
    await p2.waitForSelector('[data-testid=next-scan]', { visible: true, timeout: 20000 });
    await sleep(8000);
    if (await singleMakes(['TWB641']) !== ':,:unclear') throw new Error(`a disagreement on the second photo only: the two records hold ${await singleMakes(['TWB641'])}`);
    // The officer sets the first one's make, then finds the second was another car: that make is not for it.
    const pair = await p2.evaluate(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('scans').objectStore('scans').getAll().onsuccess = (ev) => res(ev.target.result.filter((x) => x.plate === 'TWB641').sort((a, b) => a.meta.capturedAt - b.meta.capturedAt).map((x) => x.id)); };
    }));
    await p2.goto(`${ORIGIN}/#/record/${pair[0]}`);
    await p2.waitForSelector('[data-testid=record-make-edit]', { visible: true });
    await p2.click('[data-testid=record-make-edit]');
    await p2.waitForSelector('[data-testid=record-make-input]', { visible: true });
    await p2.type('[data-testid=record-make-input]', 'Toyota');
    await p2.click('[data-testid=record-make-save]');
    await p2.waitForFunction(() => document.querySelector('[data-testid=record-make-value]')?.textContent.trim() === 'Toyota', { timeout: 10000 });
    if (await singleMakes(['TWB641']) !== 'Toyota:officer,Toyota:officer') throw new Error(`the officer's make is on both sightings, not ${await singleMakes(['TWB641'])}`);
    await p2.goto(`${ORIGIN}/#/record/${pair[1]}`);
    const press = (label) => p2.waitForFunction((t) => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === t && x.offsetParent); b?.click(); return !!b; }, { timeout: 10000 }, label);
    await press('Edit plate');
    await p2.waitForSelector('#edit-plate', { visible: true });
    await p2.click('#edit-plate', { count: 3 });
    await p2.type('#edit-plate', 'XYZ789');
    await press('Save and recheck');
    await p2.waitForFunction(() => document.querySelector('h1')?.textContent.includes('XYZ789'), { timeout: 10000 });
    const after = await singleMakes(['TWB641', 'XYZ789']);
    if (after !== 'Toyota:officer,:unclear') throw new Error(`after the second plate was corrected the two records hold ${after}`);
    // Owner 28/12/2026: the make shows for every car, also where nothing is saved until review.
    // An earlier patrol's plate still to review would open over the new patrol.
    const forgetReviews = () => p2.evaluate(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => {
        const tx = e.target.result.transaction('kv', 'readwrite');
        tx.objectStore('kv').delete(IDBKeyRange.bound('patrolReview:', 'patrolReview:\uffff'));
        tx.oncomplete = () => { e.target.result.close(); res(); };
      };
    }));
    const patrolOn = async (url, reads) => {
      await forgetReviews();
      await p2.evaluate((r) => { sessionStorage.clear(); for (const [k, v] of Object.entries(r)) sessionStorage.setItem(k, v); }, reads);
      await p2.goto(url);
      await p2.reload();
      await p2.waitForSelector('[aria-label="Start walking patrol"]', { visible: true, timeout: 20000 });
      await p2.click('[aria-label="Start walking patrol"]');
      await p2.waitForFunction(() => window.__patrol.calls.some((c) => c.method === 'start') && Object.values(window.__patrol.cbs).some((c) => c.event === 'alertAnswer'), { timeout: 15000 });
    };
    const lineOf = (plate, text) => p2.waitForFunction((p, t) => window.__patrol.calls.some((c) => c.method === 'showMake' && c.options.plate === p && c.options.text === t), { timeout: 10000 }, plate, text)
      .catch(async () => { throw new Error(`no "${plate} · ${text}" on the camera: ${JSON.stringify(await calls('showMake'))}`); });
    await patrolOn(`${ORIGIN}/#/scan/platewatch:no-list`, {});
    await sight('GRV271');
    await lineOf('GRV271', 'Mazda (logo)');
    await p2.evaluate(() => window.__patrol.emit('badge', { plate: 'GRV271', badge: 'MAZDA' }));
    await p2.evaluate(() => sessionStorage.setItem('smokeLogo', 'fail'));
    await sight('PLK640');
    await waitCalls('readLogo', 2);
    await p2.evaluate(() => window.__patrol.emit('badge', { plate: 'PLK640', badge: 'TOYOTA' }));
    await lineOf('PLK640', 'Toyota (badge)');
    // The patrol ends while the last car's logo is being read: the review uses that read.
    await p2.evaluate(() => { sessionStorage.setItem('smokeLogo', 'Ford'); sessionStorage.setItem('smokeLogoMs', '5000'); });
    await sight('WDN385');
    await waitCalls('readLogo', 3);
    if ((await calls('showMake')).length !== 2) throw new Error(`make lines with no list: ${JSON.stringify(await calls('showMake'))}`);
    await p2.evaluate(() => window.__patrol.emit('finished', {}));
    await waitPlate('GRV271');
    await p2.click('[data-testid=dismiss]');
    await waitPlate('PLK640');
    await p2.click('[data-testid=dismiss]');
    await waitPlate('WDN385');
    await p2.waitForFunction(() => /Ford.*Read from the logo/s.test(document.querySelector('[data-testid=review-make]')?.textContent ?? ''), { timeout: 10000 });
    await p2.click('[data-testid=check]');
    await p2.waitForSelector('[data-testid=next-scan]', { visible: true, timeout: 20000 });
    if (await singleMakes(['WDN385']) !== 'Ford:logo') throw new Error(`the record with no list holds ${await singleMakes(['WDN385'])}`);
    const again = (await calls('readLogo')).length;
    if (again !== 4) throw new Error(`${again} logo reads: only the failed one is tried again`);
    // Review of #202: a shutter capture takes the car's place while its logo is read, and its badge differs from that logo.
    await patrolOn(`${ORIGIN}/#/scan/platewatch:no-list`, { smokeLogoMs: '6000' });
    await sight('JHX482');
    await waitCalls('readLogo', 1);
    await sleep(2000);
    await sight('JHX482', undefined, true);
    await sleep(500);
    await p2.evaluate(() => window.__patrol.emit('badge', { plate: 'JHX482', badge: 'TOYOTA' }));
    await lineOf('JHX482', 'Toyota (badge)');
    await sleep(6000); // the first capture's logo read ends
    const lines = (await calls('showMake')).map((c) => c.text).join();
    if (lines !== 'Toyota (badge)') throw new Error(`badge and logo differ, but the camera showed: ${lines}`);
    // Review of #202: the phone is hot, so the logo waits; the make in the photo's text does not.
    await patrolOn(`${ORIGIN}/#/scan/platewatch:no-list`, { smokeLogo: 'hot' });
    await sight('FQH307');
    await waitCalls('readLogo', 1);
    await p2.evaluate(() => sessionStorage.setItem('smokeText', 'FORD'));
    await p2.evaluate(() => window.__patrol.emit('finished', {}));
    await waitPlate('FQH307');
    await p2.waitForFunction(() => /Ford/.test(document.querySelector('[data-testid=review-make]')?.textContent ?? ''), { timeout: 10000 })
      .catch(() => { throw new Error('on a hot phone the make from text waits for the logo'); });
    // Review of #202: a shutter capture brings the badge itself.
    await patrolOn(`${ORIGIN}/#/scan/platewatch:no-list`, { smokeLogo: 'fail' });
    await sight('DRV593');
    await sleep(2000);
    await sight('DRV593', undefined, true, 'multi', 'TOYOTA');
    await lineOf('DRV593', 'Toyota (badge)');
    // Review of #202: two photos of one car, Mazda then Ford. The saved make is the same whether the first
    // one's logo read ends on patrol or during the review, reviewed or accepted without review.
    for (const [plate, ms, url] of [['KNP518', '0', `${ORIGIN}/#/scan/platewatch:no-list`], ['WZF264', '6000', `${ORIGIN}/#/scan/platewatch:no-list`], ['BTR806', '6000', timedUrl.replace('#/list/', '#/scan/')]]) {
      await patrolOn(url, { smokeLogoMs: ms });
      await sight(plate, 8);
      await waitCalls('readLogo', 1);
      await p2.evaluate(() => { sessionStorage.setItem('smokeLogo', 'Ford'); sessionStorage.setItem('smokeLogoMs', '0'); });
      await sleep(2000);
      await sight(plate, 8, true);
      await sleep(1000);
      await p2.evaluate(() => window.__patrol.emit('finished', {}));
      if (plate !== 'BTR806') {
        await waitPlate(plate);
        await p2.click('[data-testid=check]');
        await p2.waitForSelector('[data-testid=next-scan]', { visible: true, timeout: 20000 });
      }
      let makes = '';
      for (let i = 0; i < 20 && !/[A-Z]/.test(makes); i++) { await sleep(500); makes = await singleMakes([plate]); }
      if (makes !== 'Mazda:logo') throw new Error(`${plate}: two photos of one car saved as ${makes}`);
    }
    // Review of #202: the shutter capture that takes a saved car's place reads its plate one character differently. Its
    // badge shows, a logo that differs from it does not, and neither goes on the wrong plate's record.
    const timedScan = timedUrl.replace('#/list/', '#/scan/');
    const makeOnceSaved = async (plate, want) => {
      let makes = '';
      for (let i = 0; i < 30 && makes !== want; i++) { await sleep(300); makes = await singleMakes([plate]); }
      if (makes !== want) throw new Error(`${plate} saved as ${makes}, not ${want}`);
    };
    for (const [first, second, reads] of [['HBD526', 'HBD527', { smokeLogo: 'fail' }], ['NQW614', 'NQW615', { smokeLogoMs: '6000' }]]) {
      await patrolOn(timedScan, reads);
      await sight(first, 4);
      await waitConfirm(first);
      await waitCalls('readLogo', 1);
      await sleep(2000);
      await sight(second, 4, true, 'multi', 'TOYOTA');
      await lineOf(second, 'Toyota (badge)');
      await makeOnceSaved(first, reads.smokeLogo ? ':' : 'Mazda:logo');
      await sleep(500);
      const shown = (await calls('showMake')).map((c) => `${c.plate} ${c.text}`).join();
      if (shown !== `${second} Toyota (badge)`) throw new Error(`a corrected plate's lines: ${shown}`);
    }
    // Review of #202: on a hot phone the logo of a saved car is read long after it passed: saved, not shown.
    await patrolOn(timedScan, { smokeLogo: 'hot' });
    await p2.evaluate(() => { const st = window.setTimeout; window.setTimeout = (f, ms, ...a) => st(f, ms === 30000 ? 4000 : ms, ...a); });
    await sight('DLR305', 4, false, 'single');
    await waitCalls('readLogo', 1);
    await sight('YFT938', 4);
    await waitConfirm('YFT938');
    await sleep(500);
    await p2.evaluate(() => { sessionStorage.setItem('smokeLogo', 'Ford'); const now = Date.now.bind(Date); Date.now = () => now() + 30_000; });
    await makeOnceSaved('YFT938', 'Ford:logo');
    await sleep(500);
    if ((await calls('showMake')).length) throw new Error(`a make read 30 s late was shown: ${JSON.stringify(await calls('showMake'))}`);
    // Saved from the banner's answer while its logo is still being read.
    await patrolOn(permitZoneUrl.replace('#/list/', '#/scan/'), {});
    // Review of #202: a line hidden by the open alert is not logged as shown, and may show later.
    const makesLogged = () => p2.evaluate(() => new Promise((res) => {
      indexedDB.open('platewatch-diagnostics').onsuccess = (e) => { e.target.result.transaction('events').objectStore('events').getAll().onsuccess = (ev) => res(ev.target.result.filter((x) => x.kind === 'make_shown' && x.plate === 'TGN508').length); };
    }));
    await sight('TGN508');
    await waitCalls('showAlert', 1);
    await waitCalls('showMake', 1);
    await sleep(500);
    if (await makesLogged() !== 0) throw new Error('a make hidden by an alert is logged as shown');
    await p2.evaluate((id) => window.__patrol.emit('alertAnswer', { id, button: 'dismiss_no_permit' }), (await calls('showAlert'))[0].id);
    await waitCalls('closeAlert', 1);
    await p2.evaluate(() => window.__patrol.emit('badge', { plate: 'TGN508', badge: 'MAZDA' }));
    await waitCalls('showMake', 2);
    await sleep(500);
    if (await makesLogged() !== 1) throw new Error(`the make shown after the alert is logged ${await makesLogged()} times`);
    await p2.evaluate(() => sessionStorage.setItem('smokeLogoMs', '3000'));
    await sight('VSP914');
    await waitCalls('showAlert', 2);
    await waitCalls('readLogo', 2);
    const zoneBanner = (await calls('showAlert'))[1];
    await p2.evaluate((id) => window.__patrol.emit('alertAnswer', { id, button: 'visitor_permit' }), zoneBanner.id);
    await p2.waitForFunction(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction('scans').objectStore('scans').getAll().onsuccess = (ev) => res(ev.target.result.some((x) => x.plate === 'VSP914' && x.vehicleRead?.make === 'Mazda' && x.vehicleRead.makeSource === 'logo')); };
    }), { timeout: 15000, polling: 500 }).catch(async () => { throw new Error(`the record saved from the banner holds ${await singleMakes(['VSP914'])}`); });
    await p2.evaluate(() => window.__patrol.emit('finished', {}));
    await p2.evaluate(() => sessionStorage.clear());
    await p2.evaluate((old) => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => {
        const tx = e.target.result.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(old, 'settings');
        tx.oncomplete = () => res(undefined);
      };
    }), before);
    await p2.close();
    log('real-time patrol alerts: hot list pauses the run (Dismiss → SAFE & CLEAR, plate kept for review); overstay waits, then Issue opens the result over the paused camera and returns; valid permit recorded at the read and left out of the review; a confident timing accepted with no review screen, a plate read two ways kept; first sighting timed at the read; the make on the camera for every car, with or without a list; after the app is closed mid-review, that plate comes back for review on the next start');
  }

  {
    // Owner 18/12/2026 (as in EnforcementMAPS): the side of the street the handset is on, from the fix
    // against the block's centre line. Two sides of one block with a published map position, in an
    // area no other smoke list is in; the officer 8 m south of the centre line, GPS ±4 m.
    const centre = [{ lat: -37.87, lng: 144.98 }, { lat: -37.87, lng: 144.9811 }];
    await page.evaluate((points) => new Promise((res, rej) => {
      indexedDB.open('platewatch').onsuccess = (e) => {
        const tx = e.target.result.transaction('lists', 'readwrite');
        const lists = tx.objectStore('lists');
        lists.get('smoke-elsewhere').onsuccess = (lv) => {
          const base = lv.target.result;
          for (const side of ['north', 'south']) {
            lists.put({ ...base, id: `smoke-side-${side}`, name: `Side Test St ${side}`, roadSegmentId: undefined, bayPoints: undefined,
              segment: { ...base.segment, street: 'Side Test Street', fromStreet: 'West Rd', toStreet: 'East Rd', side, points } });
          }
        };
        tx.oncomplete = () => res(undefined);
        tx.onerror = () => rej(tx.error);
      };
    }), centre);
    const south = { latitude: -37.87 - 8 / 111_320, longitude: 144.98055, accuracy: 4 };
    await page.setGeolocation(south);
    await page.goto(`${ORIGIN}/#/lists`);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid=home-nearby]', { visible: true, timeout: 15000 });
    if (await page.$eval('[data-testid=home-nearby]', (b) => b.getAttribute('aria-pressed')) !== 'true') await page.click('[data-testid=home-nearby]');
    await page.waitForSelector('[data-testid=nearby-side][data-side=south]', { visible: true, timeout: 15000 });
    const first = await page.$eval('[data-testid=nearby-on] [data-testid=timed-row]', (r) => `${r.dataset.listId}:${r.dataset.yourSide}`);
    if (first !== 'smoke-side-south:true') throw new Error(`your side's list first: ${first}`);
    await shot('nearby-side-of-street');
    // Owner 24/12/2026: the overview applies that segment and side to Scan, and the officer can change it.
    const card = () => page.$eval('[data-testid=scan-card]', (c) => `${c.dataset.kind}:${c.dataset.listId ?? ''}`);
    const waitCard = async (want) => {
      await page.waitForFunction((w) => { const c = document.querySelector('[data-testid=scan-card]'); return c && `${c.dataset.kind}:${c.dataset.listId ?? ''}` === w; }, { timeout: 15000 }, want)
        .catch(async () => { throw new Error(`scan card: ${await card()}, expected ${want}`); });
    };
    await page.goto(`${ORIGIN}/#/`);
    await waitCard('ready:smoke-side-south');
    if (!(await page.$eval('[data-testid=scan-card]', (c) => c.innerText)).includes('South side')) throw new Error('scan card does not name the side');
    await checkContrast('main', 'overview');
    await shot('overview');
    // Owner 25/12/2026: a time-only kerb's second line on the scan screen: side, parking area, the bay at the officer, restriction.
    {
      const kerbList = (put, part) => page.evaluate((put, at, part) => new Promise((res, rej) => {
        indexedDB.open('platewatch').onsuccess = (e) => {
          const tx = e.target.result.transaction('lists', 'readwrite');
          const lists = tx.objectStore('lists');
          if (!put) lists.delete('smoke-kerb-line');
          else lists.get('smoke-side-south').onsuccess = (lv) => {
            const base = lv.target.result;
            lists.put({ ...base, id: 'smoke-kerb-line', segment: { ...base.segment, ...part }, payment: { parkingArea: '654', easyPark: [], payStay: [] }, untimedControls: undefined,
              restrictions: [{ id: 'q', code: '1/4P', limitMinutes: 15, graceMinutes: 0, days: [0, 1, 2, 3, 4, 5, 6], startTime: '00:00', endTime: '24:00', allDay: true, spaceType: 'timed', description: '' }],
              bayPoints: [11, 12, 13].map((bay, i) => ({ bay, lat: at.latitude, lng: at.longitude + (i - 1) * 0.00007 })) });
          };
          tx.oncomplete = () => res(undefined);
          tx.onerror = () => rej(tx.error);
        };
      }), put, south, part);
      await kerbList(true);
      await page.goto(`${ORIGIN}/#/scan/smoke-kerb-line`);
      const text = () => page.$$eval('[data-testid=camera-kerb] span', (xs) => xs.map((x) => x.textContent).join(' ')).catch(() => '');
      let kerb = '';
      for (let i = 0; i < 60 && kerb !== 'S PA654 B12 1/4P'; i++) { await sleep(250); kerb = await text(); }
      if (kerb !== 'S PA654 B12 1/4P') throw new Error(`camera kerb line: "${kerb}"`);
      // Owner 25/12/2026: line one is the segment without its side; the between streets are smaller, regular weight and lighter.
      const head = await page.$eval('[data-testid=camera-segment]', (p) => { const [a, b] = [...p.querySelectorAll('span')].map((e) => ({ text: e.textContent, size: parseFloat(getComputedStyle(e).fontSize), weight: +getComputedStyle(e).fontWeight, colour: getComputedStyle(e).color })); return { a, b }; });
      if (head.a.text !== 'Side Test St' || head.b.text !== 'West Rd to East Rd' || head.b.size >= head.a.size || head.b.weight !== 400 || head.a.weight < 700 || head.a.colour === head.b.colour) throw new Error(`camera segment line: ${JSON.stringify(head)}`);
      await shot('camera-kerb-bay');
      // Two lists can differ only by the part of the side they cover: it is never cut off, whatever the cross streets.
      const size = page.viewport();
      for (const part of [{ subTo: 'Bay 20' }, { subFrom: 'Bay 10', subTo: 'Bay 120' }]) {
        await page.goto(`${ORIGIN}/#/`);
        await kerbList(true, { fromStreet: 'Westminster Road', toStreet: 'East Boundary Road', ...part });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.goto(`${ORIGIN}/#/scan/smoke-kerb-line`);
        await page.waitForSelector('[data-testid=camera-segment]', { timeout: 15000 });
        for (const width of [320, 360]) for (const scale of ['100%', '130%']) {
          await page.setViewport({ ...size, width });
          const seen = await page.evaluate((scale, want) => {
            document.documentElement.style.fontSize = scale;
            const p = document.querySelector('[data-testid=camera-segment]'), walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
            let shown = false;
            for (let n; (n = walk.nextNode());) {
              const i = n.data.indexOf(want);
              if (i < 0) continue;
              const range = document.createRange(); range.setStart(n, i); range.setEnd(n, i + want.length);
              const r = range.getBoundingClientRect(), box = n.parentElement.getBoundingClientRect(), sos = document.querySelector('[data-testid=camera-sos]').getBoundingClientRect();
              shown = r.right <= box.right + 1 && r.bottom <= box.bottom + 1 && r.right <= sos.left;
            }
            const street = p.querySelector('span').getBoundingClientRect().width;
            document.documentElement.style.fontSize = '';
            return { shown, street: Math.round(street) };
          }, scale, part.subTo);
          if (!seen.shown || seen.street < 40) throw new Error(`part "${part.subTo}" on the camera at ${width}px, ${scale}: ${JSON.stringify(seen)}`);
        }
        await page.setViewport({ ...size, width: 360 });
        await shot(`camera-part-${part.subFrom ? 'range' : 'to'}`);
      }
      await page.setViewport(size);
      await page.goto(`${ORIGIN}/#/`);
      await kerbList(false);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitCard('ready:smoke-side-south');
      log('scan screen second line: side, parking area, bay at the officer, restriction');
    }
    await page.setGeolocation({ ...south, latitude: -37.87 - 1 / 111_320 });
    await waitCard('choose:');
    if (!(await page.$eval('[data-testid=overview-scan]', (b) => b.disabled))) throw new Error('Scan offered before the side is chosen');
    await shot('overview-which-side');
    await page.click('[data-testid=scan-choice][data-list-id=smoke-side-north]');
    await waitCard('ready:smoke-side-north');
    // Owner 25/12/2026: Change is at the card's bottom right, level with Use my location, never beside the name.
    {
      const viewport = page.viewport();
      for (const width of [320, 360, 412]) {
        await page.setViewport({ width, height: 800, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
        const b = await page.evaluate(() => {
          const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, mid: r.top + r.height / 2 }; };
          return { change: box('[data-testid=scan-change]'), here: box('[data-testid=scan-use-location]'), title: box('[data-testid=scan-card-title]'), card: box('[data-testid=scan-card]') };
        });
        if (b.change.top < b.title.bottom || Math.abs(b.change.mid - b.here.mid) > 1 || b.change.left < b.here.right || b.card.right - b.change.right > 24 || b.card.bottom - b.change.bottom > 24) throw new Error(`Change button at ${width} px: ${JSON.stringify(b)}`);
      }
      if (viewport) await page.setViewport(viewport);
      await shot('overview-chosen');
    }
    await page.click('[data-testid=scan-use-location]');
    await waitCard('choose:');
    await page.setGeolocation(south);
    await waitCard('ready:smoke-side-south');
    await page.click('[data-testid=scan-change]');
    await page.waitForSelector('[data-testid=choose-here] [data-list-id=smoke-side-north]', { visible: true, timeout: 15000 });
    await shot('choose-list');
    await type('[data-testid=choose-search]', 'Zone 12');
    await page.waitForSelector('[data-testid=choose-results] [data-testid=choose-list]', { visible: true });
    await click('Zone 12 residents');
    await page.waitForFunction(() => /Zone 12 residents/.test(document.querySelector('[data-testid=scan-card]')?.innerText ?? ''));
    await page.click('[data-testid=scan-change]');
    await page.waitForSelector('[data-testid=choose-none]', { visible: true });
    await page.click('[data-testid=choose-none]');
    await waitCard('no_list:');
    await shot('overview-no-list');
    await page.click('[data-testid=scan-use-location]');
    await waitCard('ready:smoke-side-south');
    // Far from any listed segment: nothing is applied, and a scan can still start.
    await page.setGeolocation({ latitude: -38.2, longitude: 145.4, accuracy: 4 });
    await waitCard('no_segment:');
    await shot('overview-no-segment');
    await page.setGeolocation(south);
    await waitCard('ready:smoke-side-south');
    await page.click('[data-testid=overview-scan]');
    await page.waitForFunction(() => location.hash === '#/scan/smoke-side-south?from=home');
    await page.waitForSelector('[data-testid=shutter]:not([disabled])', { timeout: 20000 });
    await page.click('[aria-label=Back]');
    await waitCard('ready:smoke-side-south');
    log('overview: GPS applies the segment and side to Scan; side not clear asks; Change picks another list or none; Use my location goes back');
    // PR 158 review: choices that would read the same say what tells them apart. Two blocks meeting at
    // a cross street, and two bay ranges on one side.
    const putKerbs = (rows) => page.evaluate((rows) => new Promise((res, rej) => {
      indexedDB.open('platewatch').onsuccess = (e) => {
        const tx = e.target.result.transaction('lists', 'readwrite');
        const lists = tx.objectStore('lists');
        lists.get('smoke-side-south').onsuccess = (ev) => {
          for (const { segment, ...row } of rows) lists.put({ ...ev.target.result, ...row, segment: { ...ev.target.result.segment, ...segment } });
        };
        tx.oncomplete = () => { e.target.result.close(); res(undefined); };
        tx.onerror = () => rej(tx.error);
      };
    }), rows);
    const at = (lat, lng) => ({ latitude: lat, longitude: lng, accuracy: 4 });
    const block = (lat, from, to) => [{ lat, lng: from }, { lat, lng: to }];
    await putKerbs([
      { id: 'smoke-j1', name: 'Junction one', segment: { street: 'Junction Test St', fromStreet: 'First Rd', toStreet: 'Second Rd', side: 'both', points: block(-37.9, 144.98, 144.982) } },
      { id: 'smoke-j2', name: 'Junction two', segment: { street: 'Junction Test St', fromStreet: 'Second Rd', toStreet: 'Third Rd', side: 'both', points: block(-37.9, 144.982, 144.984) } },
      { id: 'smoke-b1', name: 'Bays low', segment: { street: 'Bay Test St', fromStreet: 'First Rd', toStreet: 'Second Rd', side: 'north', subFrom: 'Bay 1', subTo: 'Bay 10', points: block(-37.92, 144.98, 144.982) } },
      { id: 'smoke-b2', name: 'Bays high', segment: { street: 'Bay Test St', fromStreet: 'First Rd', toStreet: 'Second Rd', side: 'north', subFrom: 'Bay 11', subTo: 'Bay 20', points: block(-37.92, 144.98, 144.982) } },
    ]);
    const reads = (sel) => page.$$eval(sel, (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
    await page.setGeolocation(at(-37.9, 144.982));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitCard('choose:');
    const junction = await reads('[data-testid=scan-choice]');
    if (junction.length !== 2 || !junction.some((x) => x.includes('first rd & second rd')) || !junction.some((x) => x.includes('second rd & third rd'))) throw new Error(`junction choices: ${junction.join(' | ')}`);
    await shot('overview-which-segment');
    await page.setGeolocation(at(-37.92 + 8 / 111_320, 144.981));
    await page.waitForFunction(() => /Bay 11/.test(document.querySelector('[data-testid=scan-card]')?.innerText ?? ''), { timeout: 15000 });
    await page.click('[data-testid=scan-change]');
    await page.waitForSelector('[data-testid=choose-here] [data-list-id=smoke-b2]', { visible: true, timeout: 15000 });
    const bays = await reads('[data-testid=choose-here] [data-testid=choose-list]');
    if (!bays.some((x) => x.includes('Bay 1 → Bay 10')) || !bays.some((x) => x.includes('Bay 11 → Bay 20'))) throw new Error(`bay ranges in Change: ${bays.join(' | ')}`);
    await shot('choose-list-bays');
    await page.click('[data-testid=choose-here] [data-list-id=smoke-b2]');
    await waitCard('ready:smoke-b2');
    if (!(await reads('[data-testid=scan-card]'))[0].includes('Bay 11 → Bay 20')) throw new Error('chosen card drops the bay range');
    await shot('overview-bay-range');
    log('overview and Change: blocks told apart by cross streets, lists on one side by bay range');

    await page.evaluate(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => {
        const tx = e.target.result.transaction('lists', 'readwrite');
        for (const id of ['smoke-j1', 'smoke-j2', 'smoke-b1', 'smoke-b2']) tx.objectStore('lists').delete(id);
        tx.oncomplete = () => { e.target.result.close(); res(undefined); };
      };
    }));
    await page.setGeolocation(south);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitCard('ready:smoke-side-south');
    await page.goto(`${ORIGIN}/#/`);
    await page.click('[data-testid=header-map]');
    await page.waitForSelector('[data-testid=patrol-street][data-side=south]', { visible: true, timeout: 15000 });
    const bar = await page.$eval('[data-testid=patrol-street]', (b) => b.textContent.replace(/\s+/g, ' ').trim());
    if (!bar.includes('South side') || !/side test st/i.test(bar)) throw new Error(`patrol street bar: ${bar}`);
    await shot('patrol-side-of-street');
    // Within the fix's accuracy of the centre line no side is named.
    await page.setGeolocation({ ...south, latitude: -37.87 - 2 / 111_320 });
    await page.waitForSelector('[data-testid=patrol-street]:not([data-side=south])', { timeout: 15000 });
    await page.goto(`${ORIGIN}/#/lists`);
    // Nearby is off again after the reloads above.
    await page.waitForSelector('[data-testid=home-nearby]', { visible: true, timeout: 15000 });
    if (await page.$eval('[data-testid=home-nearby]', (b) => b.getAttribute('aria-pressed')) !== 'true') await page.click('[data-testid=home-nearby]');
    await page.waitForSelector('[data-testid=nearby-side][data-side=unclear]', { visible: true, timeout: 15000 });
    if (await page.$eval('[data-testid=home-nearby]', (b) => b.getAttribute('aria-pressed')) === 'true') await page.click('[data-testid=home-nearby]');
    await page.evaluate(() => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => {
        const tx = e.target.result.transaction('lists', 'readwrite');
        for (const side of ['north', 'south']) tx.objectStore('lists').delete(`smoke-side-${side}`);
        tx.oncomplete = () => res(undefined);
      };
    }));
    await page.setGeolocation(GPS);
    log('side of street: 8 m south of the block\'s centre line names the South side on Home and the patrol map, your side\'s list first; within the GPS accuracy no side is named');
    // Last: the clock moves on a day, which also brings up the alarms of the timings above.
    await page.goto(`${ORIGIN}/#/`);
    await page.waitForSelector('[data-testid=today-summary]', { visible: true, timeout: 15000 });
    // Past midnight with the overview left open, today's counts start again on resume (one-day lists: tests/overview.test.ts).
    const scansToday = () => page.$eval('[data-testid=today-summary]', (e) => e.dataset.scans);
    if ((await scansToday()) === '0') throw new Error('no scans today before the midnight check');
    await page.evaluate(() => { const now = Date.now; window.__realNow = now; Date.now = () => now() + 24 * 3_600_000; document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForFunction(() => document.querySelector('[data-testid=today-summary]')?.dataset.scans === '0', { timeout: 15000 })
      .catch(async () => { throw new Error(`today's scans after midnight: ${await scansToday()}`); });
    await page.evaluate(() => { Date.now = window.__realNow; });
    log('overview left open past midnight: today starts again on resume');
  }

  // Review of PR 168: a ticket sign with no payment number of its own, on a kerb where another period
  // has one. No lookup can run, but the officer can still record the dashboard ticket on the result.
  {
    const ctx = await browser.createBrowserContext();
    await ctx.overridePermissions(ORIGIN, ['geolocation']);
    const p4 = await ctx.newPage();
    await pinClock(p4);
    await p4.setViewport({ width: 412, height: 915, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await p4.setGeolocation(GPS);
    await p4.emulateTimezone('Australia/Melbourne');
    p4.on('pageerror', (e) => problems.push(`ticket page: ${e.message}`));
    await p4.evaluateOnNewDocument(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no camera', 'NotFoundError')); });
    await p4.goto(`${ORIGIN}/#/import`, { waitUntil: 'networkidle0' });
    const morning = await p4.evaluate(() => new Date().getHours() < 12);
    const halves = ['00:00,12:00', '12:00,24:00'];
    const kerb = join(tmpdir(), `platewatch-ticket-${Date.now()}.csv`);
    await writeFile(kerb, [
      'street,from_street,to_street,side,control,sign_code,limit_minutes,days,start,end,easypark_areas',
      `Ticket Street,First Road,Second Road,north,metered,2P,,Every day,${halves[morning ? 1 : 0]},7515`,
      `Ticket Street,First Road,Second Road,north,ticket,P TICK,,Every day,${halves[morning ? 0 : 1]},`,
      '',
    ].join('\n'));
    await p4.waitForSelector('[data-testid=import-file]');
    await (await p4.$('[data-testid=import-file]')).uploadFile(kerb);
    await p4.waitForSelector('[data-testid=import-save]:not([disabled])', { visible: true, timeout: 15000 });
    await p4.click('[data-testid=import-save]');
    const stored = (name) => p4.evaluate((n) => new Promise((res) => {
      indexedDB.open('platewatch').onsuccess = (e) => { e.target.result.transaction(n).objectStore(n).getAll().onsuccess = (ev) => res(ev.target.result.map(({ image: _i, thumb: _t, ...x }) => x)); };
    }), name);
    let saved = [];
    for (let i = 0; i < 50 && !saved.length; i++) { await sleep(100); saved = await stored('lists'); }
    if (saved.length !== 1) throw new Error(`ticket kerb import: ${saved.length} lists`);
    await p4.goto(`${ORIGIN}/#/scan/${saved[0].id}`);
    await p4.waitForSelector('[data-testid=typed-capture]', { visible: true, timeout: 20000 });
    await p4.click('[data-testid=typed-capture]');
    await p4.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 15000 });
    await p4.type('[data-testid=plate-input]', 'TKT168');
    await p4.keyboard.press('Enter');
    await p4.waitForFunction(() => document.body.innerText.includes('This space requires payment'), { timeout: 20000 });
    const open = await p4.$('[data-testid=pay-manual-open]');
    if (!open) throw new Error('a ticket sign without a payment number offers no manual check on the result');
    await open.click();
    await p4.waitForSelector('[data-testid=payment-check-form]', { visible: true });
    if ((await p4.$$eval('[data-testid=payment-lookup], [data-testid=payment-check-form]', (els) => els.map((e) => e.textContent).join(' '))).includes('7515')) throw new Error("the ticket check shows another period's number");
    if (await p4.$('[data-testid=advance-countdown]')) throw new Error('the countdown still shows while the manual check is open');
    await p4.screenshot({ path: join(shots, 'ticket-manual-check.png') });
    await p4.click('[data-testid=pay-found]');
    await p4.evaluate(() => [...document.querySelectorAll('[data-testid=pay-source]')].find((b) => b.textContent.trim() === 'Ticket').click());
    await p4.$eval('[data-testid=pay-to]', (el) => { el.value = '23:59'; el.dispatchEvent(new Event('input')); });
    await p4.$eval('[data-testid=pay-save]', (b) => b.click());
    await p4.waitForSelector('[data-testid=payment-saved]', { visible: true });
    const scan = (await stored('scans')).find((x) => x.plate === 'TKT168');
    // The fields themselves: a search of the whole record also matches timestamps, IDs and hashes.
    const kept = { status: scan?.payment?.status, source: scan?.payment?.source, ref: scan?.payment?.sourceRef ?? null, easyPark: scan?.meta.payment?.easyPark, payStay: scan?.meta.payment?.payStay, paidBy: scan?.meta.restriction?.paidBy ?? null };
    if (JSON.stringify(kept) !== '{"status":"paid","source":"ticket","ref":null,"easyPark":[],"payStay":[],"paidBy":null}') throw new Error(`ticket check saved: ${JSON.stringify(kept)}`);
    // A long imported sign label wraps inside the form: nothing runs off a narrow screen, at normal and large text.
    await writeFile(kerb, [
      'street,from_street,to_street,side,control,sign_code,limit_minutes,days,start,end,easypark_areas',
      `Label Street,First Road,Second Road,north,metered,2P,,Every day,${halves[morning ? 1 : 0]},7515`,
      `Label Street,First Road,Second Road,north,ticket,P Ticket At All Other Times,,Every day,${halves[morning ? 0 : 1]},7514`,
      '',
    ].join('\n'));
    await p4.goto(`${ORIGIN}/#/import`);
    await p4.waitForSelector('[data-testid=import-file]');
    await (await p4.$('[data-testid=import-file]')).uploadFile(kerb);
    await p4.waitForSelector('[data-testid=import-save]:not([disabled])', { visible: true, timeout: 15000 });
    await p4.click('[data-testid=import-save]');
    let long;
    for (let i = 0; i < 50 && !long; i++) { await sleep(100); long = (await stored('lists')).find((l) => l.id !== saved[0].id); }
    await p4.goto(`${ORIGIN}/#/scan/${long.id}`);
    await p4.waitForSelector('[data-testid=typed-capture]', { visible: true, timeout: 20000 });
    await p4.click('[data-testid=typed-capture]');
    await p4.waitForSelector('[data-testid=plate-input]', { visible: true, timeout: 15000 });
    await p4.type('[data-testid=plate-input]', 'TKT169');
    await p4.keyboard.press('Enter');
    await p4.waitForSelector('[data-testid=pay-manual-open]', { visible: true, timeout: 20000 });
    await p4.click('[data-testid=pay-manual-open]');
    await p4.waitForSelector('[data-testid=payment-check-form]', { visible: true });
    for (const [width, size] of [[412, 100], [412, 130], [360, 130]]) {
      await p4.setViewport({ width, height: 915, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      const fit = await p4.evaluate(async (pct) => {
        document.documentElement.style.fontSize = `${pct}%`;
        await new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)));
        const right = (id) => Math.round(document.querySelector(`[data-testid=${id}]`).getBoundingClientRect().right);
        return { page: document.documentElement.scrollWidth, notFound: right('pay-not-found'), save: right('pay-save'), label: document.querySelector('[data-testid=payment-check-form] h2').textContent };
      }, size);
      await p4.screenshot({ path: join(shots, `ticket-long-label-${width}-${size}.png`) });
      if (!/P Ticket At All Other Times/i.test(fit.label) || Math.max(fit.page, fit.notFound, fit.save) > width) throw new Error(`long sign label at ${width} px, ${size}% text: ${JSON.stringify(fit)}`);
    }
    await ctx.close();
  }
  log('ticket sign without a payment number: the dashboard ticket is recorded on the result');

  await navigationSmoke({ browser, ORIGIN, GPS, pinClock, shots, problems, log });

  const cspIssues = problems.filter((p) => /Content Security Policy|CSP violation|Refused to/i.test(p));
  const otherErrors = problems.filter((p) => !cspIssues.includes(p));
  if (cspIssues.length) throw new Error(`CSP violations:\n${cspIssues.join('\n')}`);
  if (otherErrors.length) throw new Error(`Console errors:\n${otherErrors.join('\n')}`);
  log('no CSP violations or console errors');

  await browser.close();
  cleanup();
  console.log(`\nAll ${step} checks passed. Screenshots: ${shots}`);
}

main().catch(async (e) => {
  console.error('\n✗ Smoke test failed:', e.message);
  await failureShot?.().catch(() => undefined);
  process.exit(1);
});
