/** Run against a local preview build without a Maps key. No live location or council data. */
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  // Timings end at local midnight (owner, 11/12/2026), so the 2P fixtures below would fall out of the
  // return plan when the run starts after 22:00. Run the page in a zone where it is about midday now.
  const offset = 12 - new Date().getUTCHours();
  await page.emulateTimezone(offset >= 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`);
  await page.setViewport(process.argv.includes('--landscape') ? { width: 800, height: 360 } : { width: 360, height: 800 });
  const cdp = await page.createCDPSession();
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 44, bottom: 24 } });
  await page.evaluateOnNewDocument(() => {
    const feature = (code, x, right) => ({
      type: 'Feature', id: 'z' + code,
      geometry: { type: 'Polygon', coordinates: [[[x,-38],[right,-38],[right,-37.8],[x,-37.8],[x,-38]]] },
      properties: { zoneId: 'copp-patrol-' + code, scheme: 'patrol', code, displayName: 'Test zone ' + code },
    });
    Object.defineProperty(DeviceOrientationEvent, "requestPermission", { value: async () => "granted" });
    const fetch = window.fetch.bind(window);
    window.fetch = async (url, opts) => String(url).endsWith('geo/route-graph.json') && window.routeGraph ? Response.json(window.routeGraph) : String(url).endsWith('geo/zones.json') ? Response.json({
      type: 'FeatureCollection',
      civicmaps: { contract: 'civicmaps.geometry_import', version: 1, dataset: 'zones', council: 'copp', source: { kind: 'owner-polygons', name: 'Synthetic' } },
      features: [feature('10',144.9,145), feature('11',145,145.1)],
    }) : String(url).endsWith('geo/zone-directory.json') ? Response.json({
      version: 1, source: 'Synthetic', council: 'copp', zones: [{
        zoneId: 'copp-patrol-10', colour: '#1a7a6d', lanes: ['Test Lane'], streets: ['First St'],
        boundaries: [{ compass: 'N', street: 'Boundary St', between: 'First to Second', included: false }],
      }],
    }) : fetch(url, opts);
    navigator.geolocation.watchPosition = (success, failure) => {
      window.moveFix = (longitude, accuracy = 4, age = 0, heading = 90) => success({ coords: { latitude: -37.9, longitude, accuracy, heading }, timestamp: Date.now() - age });
      window.deny = () => failure({ code: 1, PERMISSION_DENIED: 1 });
      queueMicrotask(() => window.moveFix(144.95));
      return 1;
    };
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const preview = new URL(process.argv[2] || 'http://localhost:4174/#/map');
  assert.ok(['localhost', '127.0.0.1'].includes(preview.hostname));
  await page.setRequestInterception(true);
  page.on('request', req => {
    const url = new URL(req.url());
    if (['data:', 'blob:'].includes(url.protocol) || (url.origin === preview.origin && req.method() === 'GET')) void req.continue();
    else void req.abort();
  });
  await page.goto(preview.href);
  const zone = '[data-testid=current-zone]';
  await page.waitForSelector(zone);
  assert.ok(await page.evaluate(() => {
    const north = document.querySelector('[data-testid=compass]');
    const back = document.querySelector('[aria-label="Settings"]');
    if (document.querySelector("[data-testid=patrol-map]").getBoundingClientRect().bottom > innerHeight - 24) return false;
    if (back.getBoundingClientRect().top < 44 || document.querySelector("[data-testid=map-gps]").getBoundingClientRect().top < 44) return false;
    const own = document.querySelector('[data-testid=own-marker]');
    // Owner 25/12/2026: my location is the last button at the top right; the bottom row ends map type, layers, compass.
    const box = (s) => document.querySelector(s).getBoundingClientRect();
    const here = box('[data-testid=map-recentre]'), layers = box('[data-testid=map-layers]'), duress = box('[data-testid=map-duress]');
    const type = document.querySelector('[data-testid=map-type]')?.getBoundingClientRect();
    const dialBox = north.getBoundingClientRect(), middle = (r) => r.top + r.height / 2;
    const settings = back.getBoundingClientRect(), wide = innerWidth > innerHeight;
    // Sideways there is no height for three buttons and the reading, so the buttons sit in a row.
    return (wide ? here.right < settings.left && Math.abs(here.top - settings.top) < 1 : here.top > settings.bottom && Math.abs(here.left - settings.left) < 1)
      && here.bottom < north.lastElementChild.getBoundingClientRect().top
      && duress.right < (type ?? layers).left && (!type || type.right < layers.left) && layers.right < dialBox.left
      && Math.abs(middle(dialBox) - middle(layers)) < 1 && Math.abs(middle(dialBox) - middle(duress)) < 1
      && Number(getComputedStyle(own.parentElement).zIndex) > 0;
  }), 'Keep my location at the top right, the compass last in the bottom row, and the officer ring above timing dots');
  const dial = '[data-testid=compass]';
  await page.waitForSelector('[aria-label="GPS course E, 90 degrees"]');
  // The longest caption still fits inside the screen edge.
  assert.match(await page.$eval(dial, el => el.textContent), /GPS · Enable/);
  assert.ok(await page.$eval(dial, el => el.lastElementChild.getBoundingClientRect().right <= innerWidth));
  await page.evaluate(() => window.moveFix(144.95, 3, 0, null));
  await page.waitForSelector('[aria-label="North up, heading unavailable"]');
  await page.waitForSelector('[data-testid=heading-wedge]', { hidden: true });
  await page.click(dial);
  // A relative yaw is arbitrary. An absolute sensor works even without GPS course.
  await page.evaluate(() => {
    window.orient = (alpha, absolute, beta = 0) => window.dispatchEvent(new DeviceOrientationEvent(
      absolute ? 'deviceorientationabsolute' : 'deviceorientation', { absolute, alpha, beta, gamma: 0 }));
    window.orient(90, false);
  });
  assert.match(await page.$eval(dial, el => el.textContent), /North up/);
  await page.evaluate(() => window.orient(90, true));
  await page.waitForSelector('[aria-label="Device heading W, 270 degrees"]');
  assert.equal(await page.$eval('[data-testid=compass-needle]', el => (Number(/rotate\((-?\d+)deg\)/.exec(el.style.transform)[1]) + 360) % 360), 270);
  // Round, in the style and on the axis of the buttons at the top right, its reading above it with no text cut off (owner, 24 and 25/12/2026).
  assert.deepEqual(await page.evaluate(() => {
    const [face, caption] = document.querySelector('[data-testid=compass]').children;
    const button = document.querySelector('[aria-label="Back to Home"]');
    const [f, b, c] = [face, button, caption].map(el => el.getBoundingClientRect());
    const style = el => { const s = getComputedStyle(el); return [s.backgroundColor, s.borderColor, s.boxShadow].join(); };
    return { round: f.width === f.height && parseFloat(getComputedStyle(face).borderRadius) >= f.width / 2, same: style(face) === style(button),
      axis: Math.abs(f.left + f.width / 2 - b.left - b.width / 2) < 1, above: f.top - c.bottom, inside: c.right <= innerWidth && c.left >= 0 };
  }), { round: true, same: true, axis: true, above: 4, inside: true });
  // Large text scales the dial, the buttons and the gap between them together.
  assert.ok(await page.evaluate(() => {
    document.documentElement.style.fontSize = '130%';
    const [f, c] = [...document.querySelector('[data-testid=compass]').children].map(el => el.getBoundingClientRect());
    const b = document.querySelector('[aria-label="Back to Home"]').getBoundingClientRect();
    const here = document.querySelector('[data-testid=map-recentre]').getBoundingClientRect();
    const layers = document.querySelector('[data-testid=map-layers]').getBoundingClientRect();
    const duress = document.querySelector('[data-testid=map-duress]').getBoundingClientRect();
    const ok = c.top > here.bottom && c.bottom <= f.top && layers.right < f.left && duress.left >= 0 && duress.right < layers.left && c.right <= innerWidth && Math.abs(f.left + f.width / 2 - b.left - b.width / 2) < 1;
    document.documentElement.style.fontSize = '';
    return ok;
  }), 'Keep the compass clear of the buttons and the screen edge at 130% text');
  // The whole row as over Google Maps (with map type), down to a narrow phone with large text: nothing
  // is off the screen or covers anything else, and the zone reads in full.
  {
    const viewport = page.viewport();
    const sizes = viewport.width > viewport.height ? [[800, 360], [640, 360]] : [[360, 800], [320, 640]];
    for (const [width, height] of sizes) {
      await page.setViewport({ width, height });
      for (const scale of ['100%', '130%']) {
        const wrong = await page.evaluate((scale) => {
          document.documentElement.style.fontSize = scale;
          const layers = document.querySelector('[data-testid=map-layers]');
          const type = document.querySelector('[data-testid=map-type]') ? null : layers.cloneNode(true);
          if (type) { type.dataset.testid = 'map-type'; layers.before(type); }
          const parts = [...document.querySelectorAll('nav[aria-label="Map navigation"] button, [data-testid=map-duress], [data-testid=zone-status], [data-testid=map-type], [data-testid=map-layers], [data-testid=compass] > span')]
            .map(el => [el.dataset.testid || el.ariaLabel || el.textContent.trim().slice(0, 8), el.getBoundingClientRect()]);
          const bad = [];
          parts.forEach(([n, a], i) => {
            if (a.left < 0 || a.right > innerWidth) bad.push(`${n} off screen`);
            for (const [m, b] of parts.slice(i + 1)) if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) bad.push(`${n} over ${m}`);
          });
          const zone = document.querySelector('[data-testid=zone-status] span');
          // 320 px with large text may shorten it: the top left names the zone in full.
          if (!zone || (zone.scrollWidth > zone.clientWidth && !(innerWidth < 360 && scale === '130%'))) bad.push('zone cut off');
          type?.remove();
          document.documentElement.style.fontSize = '';
          return bad;
        }, scale);
        assert.deepEqual(wrong, [], `Map controls at ${width}x${height}, ${scale}`);
      }
    }
    await page.setViewport(viewport);
  }
  assert.equal(await page.$eval('[data-testid=heading-wedge]', el => el.style.transform), 'rotate(270deg)');
  await page.evaluate(() => window.moveFix(144.95));
  assert.match(await page.$eval(dial, el => el.textContent), /W 270°/);
  await page.evaluate(() => window.orient(90, true, 90));
  await page.waitForSelector('[aria-label="GPS course E, 90 degrees"]');
  // A WebKit magnetic reading of 348 degrees is approximately true north in Port Phillip.
  await page.evaluate(() => {
    const sample = new DeviceOrientationEvent('deviceorientation', { beta: 0, gamma: 0 });
    Object.defineProperties(sample, { webkitCompassHeading: { value: 348 }, webkitCompassAccuracy: { value: 5 } });
    window.dispatchEvent(sample);
  });
  await page.waitForFunction(() => /^Facing · true north N,/.test(document.querySelector('[data-testid=compass]').ariaLabel));
  // With no more orientation events, the old bearing must not outlive the sensor.
  await page.waitForSelector('[aria-label="GPS course E, 90 degrees"]');
  await page.evaluate(() => window.moveFix(144.95, 3, 0, 0));
  await page.waitForSelector('[aria-label="GPS course N, 0 degrees"]');
  await page.click(zone);
  await page.waitForSelector('[data-testid=zone-panel]');
  await page.waitForFunction(() => document.querySelector('[data-testid=zone-panel]')?.textContent.includes('Excluded'));
  await page.evaluate(() => window.moveFix(145.05));
  assert.match(await page.$eval(zone, el => el.textContent), /Test zone 11/);
  assert.match(await page.$eval('[data-testid=zone-panel]', el => el.textContent), /Test zone 10/);
  await page.click('[data-testid=map-layers]');
  assert.equal(await page.$('[data-testid=zone-panel]'), null);
  await page.waitForSelector('[data-testid=accuracy-circle]');
  await page.waitForSelector('[data-testid=heading-wedge]');
  assert.equal((await page.$$('[data-zone]')).length, 2);
  const toggle = '[data-testid=layers-panel] label:last-child input';
  await page.click(toggle);
  assert.equal((await page.$$('[data-zone]')).length, 0);
  await page.click(toggle);
  await page.click('[data-testid=map-layers]');
  await page.evaluate(() => window.deny());
  await page.waitForSelector('[data-testid=map-waiting]');
  assert.equal(await page.$(zone), null);
  assert.match(await page.$eval(dial, el => el.textContent), /North up/);
  await page.click('[data-testid=map-gps] + button');
  await page.waitForSelector(zone);
  await page.click('[aria-label="Back to Home"]');
  await page.waitForSelector('[data-testid=header-map]');
  await page.evaluate(() => new Promise((resolve, reject) => {
    indexedDB.open('platewatch').onsuccess = ({ target }) => {
      const tx = target.result.transaction(['lists', 'observations', 'scans'], 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      const now = Date.now();
      for (const id of ['first', 'second']) {
        const plate = id === 'first' ? 'ABC123' : 'XYZ456';
        const restrictions = id === 'first' ? [{ id: 'r', code: '2P', limitMinutes: 120, graceMinutes: 0, allDay: true, days: [0,1,2,3,4,5,6] }] : [];
        const lat = id === 'first' ? -37.9002 : -37.8998;
        tx.objectStore('lists').put({ id, name: id, type: 'timed', createdAt: now, updatedAt: now, notes: '',
          segment: { street: id, fromStreet: 'A', toStreet: 'B', side: 'both', suburb: 'Test' },
          bayPoints: [{ lat, lng: 144.9495 }, { lat, lng: 144.9505 }], restrictions, allowListIds: [] });
        tx.objectStore('observations').put({ id, plate, listId: id, firstScanId: id, lastScanId: id, status: 'active',
          startedAt: now, allowanceEndsAt: now + 7200000, windowEndsAt: now + 9000000, restrictionCode: '2P', scanCount: 1 });
        tx.objectStore('scans').put({ id, plate, outcome: 'recorded', scannedAt: now, listId: id, meta: { location: { latitude: -37.9, longitude: 144.95 } } });
      }
    };
  }));
  await page.click('[data-testid=header-map]');
  await page.waitForSelector('[data-testid=timing-pin]');
  await page.waitForFunction(() => { const r = document.querySelector("[data-testid=timing-pin]").getBoundingClientRect(); return document.elementFromPoint(r.x + 8,r.y + 8)?.closest("button"); });
  await page.click('[data-testid=map-layers]');
  await page.waitForSelector("[data-testid=plan-returns]");
  await page.click('[data-testid=plan-returns]');
  await page.waitForSelector('[data-testid=return-stop]');
  assert.equal(await page.$('[data-line-id=timing-route]'), null);
  assert.equal((await page.$$('[data-testid=return-stop]')).length, 2);
  // Bare panel: mode switch, stop names and times; no explanatory text.
  assert.equal(await page.$('[aria-label="Timing returns"] details'), null);
  assert.match(await page.$eval('[data-testid=return-list]', el => el.textContent), /2 returns · ≈/);
  assert.ok(await page.evaluate(() => {
    const panel = document.querySelector('[aria-label="Timing returns"]');
    const r = panel.getBoundingClientRect(), reading = document.querySelector('[data-testid=compass]').lastElementChild.getBoundingClientRect();
    return panel.scrollWidth <= panel.clientWidth && (r.bottom < reading.top || r.right < reading.left); // above it, or beside it sideways
  }));
  await page.click('[data-testid=return-list]');
  await page.waitForSelector('[data-testid=next-return]');
  // Move roughly 880 m away. Planned stops stay visible beyond the 400 m local cutoff.
  await page.evaluate(() => window.moveFix(144.96));
  await page.waitForFunction(() => Number(document.querySelector('[data-testid=return-list]').dataset.metres) > 800);
  assert.deepEqual(await page.$$eval('[data-testid=timing-pin]', pins =>
    pins.map(pin => pin.parentElement.textContent.trim()).sort()), ['1', '2']);
  await page.evaluate(() => window.moveFix(144.95));
  await page.click('[data-testid=next-return]');
  await page.click('[data-testid=map-open-list]');
  await page.waitForFunction(() => location.hash.endsWith('?from=map'));
  await page.waitForSelector('[aria-label="Back"]');
  await page.click('[aria-label="Back"]');
  await page.waitForSelector('[data-testid=map-open-list]');
  await page.click('[aria-label="Close patrol details"]');
  assert.equal(await page.$('[data-line-id=timing-route]'), null);
  await page.waitForSelector('[data-testid=next-return]');
  await page.click('[data-testid=return-list]');
  await page.click('li:nth-child(2) [data-testid=return-stop]');
  await page.waitForSelector('[data-testid=map-work]');
  await page.click('[aria-label="Close patrol details"]');
  await page.click('[data-testid=clear-returns]');
  await page.waitForSelector('[data-testid=next-return]', { hidden: true });
  await page.click('[data-testid=map-recentre]');
  await page.click('[data-testid=timing-pin]', { button: 'right' });
  await page.waitForSelector('[data-testid=map-work]');
  await page.click('[aria-label="Close patrol details"]');
  // One pin per segment (owner, 15/12/2026): the popup shows its first and last scan and opens the list.
  assert.equal((await page.$$('[data-testid=timing-pin]')).length, 2);
  await page.click('[data-testid=timing-pin]');
  const panel = '[data-testid=map-work]';
  await page.waitForSelector(panel);
  assert.match(await page.$eval(panel, el => el.textContent), /Choose a segment/);
  await page.evaluate(() => [...document.querySelectorAll('[data-testid=map-work] button')].find(el => el.textContent.includes('FIRST')).click());
  await page.waitForSelector('[data-testid=pin-scan-times]');
  assert.match(await page.$eval('[data-testid=pin-scan-times]', el => el.textContent), /^Scanned \d\d:\d\d:\d\d$/);
  assert.doesNotMatch(await page.$eval(panel, el => el.textContent), /ABC123/);
  assert.equal(await page.$('[data-testid=map-scan]'), null);
  await page.click('[aria-label="Close patrol details"]');
  await page.$eval('path[role=button]:last-child', el => el.focus());
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-testid=map-open-list]');
  assert.equal(await page.$('[data-testid=map-scan]'), null);
  await page.click('[data-testid=map-open-list]');
  await page.waitForSelector('[data-testid=scan-disabled]');
  assert.equal(await page.evaluate(() => location.hash), '#/list/second?from=map');
  await page.click('[aria-label="Back"]');
  await page.waitForSelector('[data-testid=map-open-list]');
  assert.equal(await page.$('[data-testid=map-scan]'), null);
  assert.match(await page.$eval(panel, el => el.textContent), /second/i);
  await page.click('[aria-label="Close patrol details"]');
  await page.click('[data-testid=timing-pin]');
  await page.waitForSelector(panel);
  await page.evaluate(() => [...document.querySelectorAll('[data-testid=map-work] button')].find(el => el.textContent.includes('FIRST')).click());
  await page.waitForSelector('[data-testid=pin-scan-times]');
  await page.click('[data-testid=map-open-list]');
  await page.waitForFunction(() => location.hash === '#/list/first?from=map');
  await page.waitForSelector('[aria-label="Back"]');
  await page.click('[aria-label="Back"]');
  await page.waitForSelector('[data-testid=pin-scan-times]');
  assert.match(await page.$eval(panel, el => el.textContent), /FIRST/);
  // Another workflow closes the timing while its preview is still open.
  await page.evaluate(() => new Promise((resolve, reject) => {
    indexedDB.open('platewatch').onsuccess = ({ target }) => {
      const tx = target.result.transaction('observations', 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      const store = tx.objectStore('observations');
      store.get('first').onsuccess = e => store.put({ ...e.target.result, status: 'dismissed' });
    };
  }));
  await page.click('[data-testid=map-open-list]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=timing-pin]').length === 1);
  assert.equal(await page.$(panel), null);
  assert.equal(await page.evaluate(() => location.hash), '#/map');
  await page.click('[data-testid=timing-pin]');
  await page.click('[data-testid=timing-pin]');
  await page.waitForFunction(() => location.hash === '#/list/second?from=map');
  await page.evaluate(() => { location.hash = "#/list/second"; });
  await page.waitForSelector("[data-testid=list-map]");
  await page.click("[data-testid=list-map]");
  await page.waitForSelector(panel);
  assert.match(await page.$eval(panel, el => el.textContent), /second/i);
  // The original list query must not replace a selected timing on Back.
  await page.click('[aria-label="Close patrol details"]');
  await page.click('[data-testid=timing-pin]');
  await page.waitForSelector('[data-testid=pin-scan-times]');
  assert.match(await page.$eval(panel, el => el.textContent), /SECOND/);
  await page.click('[data-testid=map-open-list]');
  await page.waitForSelector('[data-testid=scan-disabled]');
  await page.click('[aria-label="Back"]');
  await page.waitForSelector('[data-testid=pin-scan-times]');
  assert.match(await page.$eval(panel, el => el.textContent), /SECOND/);
  // Isolated standalone build, with no backend configured.
  await page.click('[data-testid=map-duress]');
  await page.waitForSelector('[data-testid=code1-bar][data-status=unavailable]');
  assert.equal(await page.$eval('[data-testid=map-duress]', el => el.disabled), true);
  await page.click('[data-testid=code1-bar]');
  await page.waitForSelector('[data-testid=code1-cancel]');
  await page.click('[data-testid=code1-cancel]');
  await page.waitForFunction(() => !document.querySelector('[data-testid=map-duress]').disabled);
  await page.evaluate(() => { location.hash = '#/lists'; });
  const nearby = '[data-testid=home-nearby]';
  await page.waitForSelector(nearby);
  await page.click(nearby);
  const nearbyLabel = () => page.$eval(nearby, el => el.textContent.trim());
  assert.equal(await nearbyLabel(), 'Clear nearby filter');
  await page.evaluate(() => window.moveFix(144.95, 500));
  assert.match(await nearbyLabel(), /paused/);
  await page.evaluate(() => window.moveFix(144.95, 4, 14500));
  assert.equal(await nearbyLabel(), 'Clear nearby filter');
  await page.waitForFunction(() => document.querySelector('[data-testid=home-nearby]').textContent.includes('paused'), { timeout: 2500 });
  await page.evaluate(() => window.moveFix(144.95));
  assert.equal(await nearbyLabel(), 'Clear nearby filter');
  await page.evaluate(() => window.deny());
  assert.match(await nearbyLabel(), /paused/);
  // Route planner (owner, 15/12/2026): walking and vehicle over a loaded street network.
  await page.evaluate(() => {
    const node = (lat, lng, z) => [lat, lng, z];
    window.routeGraph = {
      civicmaps: { contract: 'platewatch.route_graph', version: 1, council: '', builtAt: '2026-12-15', source: { streets: 'Synthetic', elevation: 'Synthetic' } },
      nodes: [node(-37.9, 144.9495, 0), node(-37.9, 144.9505, 0), node(-37.8998, 144.9495, 2), node(-37.8998, 144.9505, 2)],
      edges: [[0, 1, 3, 25, 0], [2, 3, 3, 25, 1], [0, 2, 3, 25, -1], [1, 3, 3, 25, -1]],
      names: ['First St', 'Second St'],
    };
    localStorage.removeItem('platewatch.routeMode');
    location.hash = '#/';
  });
  await page.waitForSelector('[data-testid=header-map]');
  await page.click('[data-testid=header-map]');
  await page.waitForSelector('[data-testid=timing-pin]');
  await page.evaluate(() => window.moveFix(144.95));
  await page.click('[data-testid=map-layers]');
  await page.waitForSelector('[data-testid=plan-returns]:not([disabled])');
  await page.click('[data-testid=plan-returns]');
  await page.waitForSelector('[data-line-id=timing-route]');
  assert.equal(await page.$eval('[data-testid=route-mode-walking]', el => el.getAttribute('aria-pressed')), 'true');
  const walking = await page.$eval('[data-testid=return-list]', el => el.textContent);
  assert.match(walking, /returns? · (\d+|under 1) min/); // no ≈: streets loaded
  await page.click('[data-testid=route-mode-vehicle]');
  await page.waitForFunction(() => document.querySelector('[data-testid=route-mode-vehicle]').getAttribute('aria-pressed') === 'true');
  await page.waitForSelector('[data-line-id=timing-route]');
  assert.equal(await page.evaluate(() => localStorage.getItem('platewatch.routeMode')), 'vehicle');
  await page.click('[data-testid=route-mode-walking]');
  // An open panel's top stays inside the map, down to a small phone with large text, and its reading stays clear.
  {
    const viewport = page.viewport();
    const sizes = viewport.width > viewport.height ? [[800, 360], [640, 360], [640, 320]] : [[360, 800], [320, 640]];
    const problems = (ids) => page.evaluate((ids) => {
      const bad = [], reading = document.querySelector('[data-testid=compass] > span').getBoundingClientRect();
      for (const id of ids) {
        const el = document.querySelector(`[data-testid=${id}]`), r = el.getBoundingClientRect();
        for (const y of id === 'layers-panel' ? [r.top + 3] : [r.top + 3, r.top + r.height / 2, r.bottom - 3]) {
          if (!el.contains(document.elementFromPoint(r.left + r.width / 2, y))) bad.push(`${id} hidden at ${Math.round(y)}`);
        }
        const p = el.closest('section, fieldset').getBoundingClientRect();
        if (p.left < reading.right && reading.left < p.right && p.top < reading.bottom && reading.top < p.bottom) bad.push(`${id} panel over the reading`);
      }
      return bad;
    }, ids);
    const wrong = [];
    for (const [width, height] of sizes) for (const scale of ['100%', '130%']) {
      await page.setViewport({ width, height });
      await page.evaluate((s) => { document.documentElement.style.fontSize = s; }, scale);
      wrong.push(...(await problems(['return-list', 'clear-returns'])).map(w => `${width}x${height} ${scale}: ${w}`));
      await page.evaluate(() => document.querySelector('[data-testid=map-layers]').click());
      await page.waitForSelector('[data-testid=layers-panel]');
      wrong.push(...(await problems(['layers-panel'])).map(w => `${width}x${height} ${scale}: ${w}`));
      await page.evaluate(() => document.querySelector('[data-testid=map-layers]').click());
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    await page.setViewport(viewport);
    assert.deepEqual(wrong, []);
  }
  await page.click('[data-testid=clear-returns]');
  assert.deepEqual(errors, []);
  console.log('Passed patrol zones, layers, GPS recovery, pin selection, list and scan return, stale timing and route planner checks');
} finally {
  await browser.close();
}
