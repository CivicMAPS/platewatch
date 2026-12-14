/** Run against a local preview build without a Maps key. No live location or council data. */
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.setViewport({ width: 360, height: 800 });
  const cdp = await page.createCDPSession();
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 44, bottom: 24 } });
  await page.evaluateOnNewDocument(() => {
    const feature = (code, x, right) => ({
      type: 'Feature', id: 'z' + code,
      geometry: { type: 'Polygon', coordinates: [[[x,-38],[right,-38],[right,-37.8],[x,-37.8],[x,-38]]] },
      properties: { zoneId: 'copp-patrol-' + code, scheme: 'patrol', code, displayName: 'Test zone ' + code },
    });
    const fetch = window.fetch.bind(window);
    window.fetch = (url, opts) => String(url).endsWith('geo/zones.json') ? Response.json({
      type: 'FeatureCollection',
      civicmaps: { contract: 'civicmaps.geometry_import', version: 1, dataset: 'zones', council: 'copp', source: { kind: 'owner-polygons', name: 'Synthetic' } },
      features: [feature('10',144.9,145), feature('11',145,145.1)],
    }) : fetch(url, opts);
    navigator.geolocation.watchPosition = (success, failure) => {
      window.moveFix = longitude => success({ coords: { latitude: -37.9, longitude, accuracy: 4, heading: 90 }, timestamp: Date.now() });
      window.deny = () => failure({ code: 1, PERMISSION_DENIED: 1 });
      queueMicrotask(() => window.moveFix(144.95));
      return 1;
    };
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.argv[2] || 'http://localhost:4174/#/map');
  const zone = '[data-testid=current-zone]';
  await page.waitForSelector(zone);
  assert.ok(await page.evaluate(() => {
    const north = [...document.querySelectorAll('span')].find(el => el.textContent === '↑ N');
    const back = document.querySelector('[aria-label="Back to Home"]');
    if (document.querySelector("[data-testid=patrol-map]").getBoundingClientRect().bottom > innerHeight - 24) return false;
    if (back.getBoundingClientRect().top < 44 || document.querySelector("[data-testid=map-gps]").getBoundingClientRect().top < 44) return false;
    const own = document.querySelector('[data-testid=own-marker]');
    return north.getBoundingClientRect().top > back.getBoundingClientRect().bottom
      && Number(getComputedStyle(own.parentElement).zIndex) > 0;
  }), 'Keep north clear of navigation and the officer ring above timing dots');
  await page.click(zone);
  await page.waitForSelector('[data-testid=zone-panel]');
  await page.evaluate(() => window.moveFix(145.05));
  assert.match(await page.$eval(zone, el => el.textContent), /Test zone 11/);
  assert.match(await page.$eval('[data-testid=zone-panel]', el => el.textContent), /Test zone 10/);
  await page.click('[data-testid=map-layers]');
  assert.equal(await page.$('[data-testid=zone-panel]'), null);
  assert.match(await page.$eval('[data-testid=layers-panel]', el => el.textContent), /unavailable offline/);
  await page.click('[data-testid=map-layers]');
  await page.evaluate(() => window.deny());
  await page.waitForSelector('[data-testid=map-waiting]');
  assert.equal(await page.$(zone), null);
  await page.click('[data-testid=map-gps] + button');
  await page.waitForSelector(zone);
  await page.click('[aria-label="Back to Home"]');
  await page.waitForSelector('[data-testid=header-map]');
  assert.deepEqual(errors, []);
  console.log('Passed patrol zone change, inspection, layers, denied GPS, retry and return home');
} finally {
  await browser.close();
}
