/**
 * Owner 31/12/2026 (docs/plans/LIST-NAVIGATION-BRIEF.md): Lists opens as it was left, one-tap streets,
 * Android's Back button (the App plugin's event, simulated) and swipes (real touch events). Called by
 * smoke-test.mjs with a page of its own, on synthetic lists.
 */
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function navigationSmoke({ browser, ORIGIN, GPS, pinClock, shots, problems, log }) {
  const ctx = await browser.createBrowserContext();
  await ctx.overridePermissions(ORIGIN, ['geolocation']);
  const p = await ctx.newPage();
  await pinClock(p);
  await p.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await p.setGeolocation(GPS);
  await p.emulateTimezone('Australia/Melbourne');
  p.on('pageerror', (e) => problems.push(`navigation page: ${e.message}`));
  await p.evaluateOnNewDocument(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no camera', 'NotFoundError'));
    const app = { minimized: 0, back: null };
    window.__app = app;
    window.androidBridge = { postMessage() {} };
    const method = (name, rtype = 'promise') => ({ name, rtype });
    window.Capacitor = {
      PluginHeaders: [{ name: 'App', methods: [method('addListener', 'callback'), method('removeListener'), method('minimizeApp')] }],
      nativePromise: async (_plugin, name) => { if (name === 'minimizeApp') app.minimized++; },
      nativeCallback: (_plugin, _method, options, callback) => { if (options.eventName === 'backButton') app.back = () => callback({ canGoBack: true }); return '1'; },
    };
  });
  const cdp = await p.createCDPSession();
  const hash = () => p.evaluate(() => location.hash || '#/');
  const at = (want) => p.waitForFunction((w) => (location.hash || '#/') === w, { timeout: 10000 }, want)
    .catch(async () => { throw new Error(`navigation: expected ${want}, on ${await hash()}`); });
  const see = (selector) => p.waitForSelector(selector, { visible: true, timeout: 15000 });
  const settle = () => new Promise((r) => { setTimeout(r, 300); });
  const androidBack = async () => { await p.evaluate(() => window.__app.back()); await settle(); };
  const swipe = async (dx, selector = 'main') => {
    const box = await p.$eval(selector, (el) => { const r = el.getBoundingClientRect(); return { y: Math.min(Math.max(r.top, 220) + 30, innerHeight - 60) }; });
    const x = dx > 0 ? 100 : 310;
    // One finger, sent to the browser directly: Puppeteer's touchscreen can leave an earlier tap down.
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    await touch('touchStart', [{ x, y: box.y }]);
    for (let i = 1; i <= 5; i++) await touch('touchMove', [{ x: x + (dx * i) / 5, y: box.y + i }]);
    await touch('touchEnd', []);
    await settle();
  };
  const fail = (message) => { throw new Error(`navigation: ${message}`); };

  // Fourteen blocks of one street, so its list scrolls, and a second street with a similar name.
  await p.goto(`${ORIGIN}/#/import`, { waitUntil: 'networkidle0' });
  if (!(await p.evaluate(() => !!window.__app.back))) fail('the app does not listen for the Back button');
  const csv = join(tmpdir(), `platewatch-navigation-${Date.now()}.csv`);
  await writeFile(csv, ['street,from_street,to_street,side,sign_code,limit_minutes,days,start,end',
    ...Array.from({ length: 14 }, (_, i) => `Swanbourne Street,Cross ${i + 1} Road,Cross ${i + 2} Road,north,2P,,Every day,00:00,24:00`),
    'Swanson Lane,First Road,Second Road,north,1P,,Every day,00:00,24:00', ''].join('\n'));
  await p.waitForSelector('[data-testid=import-file]');
  await (await p.$('[data-testid=import-file]')).uploadFile(csv);
  await see('[data-testid=import-save]:not([disabled])');
  await p.click('[data-testid=import-save]');
  await at('#/lists');

  // Owner 31/12/2026: a notification about several lists opens Lists with just those, and Back keeps it so.
  const openNotice = async (text) => {
    await p.tap('[data-testid=notice-bell]');
    await see('[data-testid=notice-panel]');
    const row = await p.evaluateHandle((t) => [...document.querySelectorAll('[data-testid=notice-open]')].find((e) => e.textContent.includes(t)), text);
    if (!row.asElement()) fail(`no notification to open for "${text}": ${await p.$eval('[data-testid=notice-panel]', (e) => e.innerText)}`);
    await row.asElement().tap();
  };
  const onlyFifteen = async (how) => {
    await see('[data-testid=lists-only]');
    await p.waitForFunction(() => document.querySelectorAll('[data-testid=timed-row]').length === 15, { timeout: 10000 }).catch(() => fail(`${how}: not the 15 lists`));
    if (!/^Showing 15 updated lists/.test(await p.$eval('[data-testid=lists-only]', (e) => e.innerText)) || await p.$('[data-testid=list-search]')) fail(`${how}: the filtered page is not as designed`);
  };
  await see('[data-testid=list-search]');
  await p.type('[data-testid=list-search]', 'Swanson');
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=timed-row]').length === 1, { timeout: 10000 });
  await openNotice('15 list(s) new');
  await onlyFifteen('the notification');
  if (!/^#\/lists\?only=\d+$/.test(await hash())) fail(`the notification opened ${await hash()}`);
  await p.screenshot({ path: join(shots, 'just-these-lists.png') });
  await p.evaluate(() => document.querySelectorAll('[data-testid=timed-row]')[2].querySelector('[data-testid=kerb-open]').click());
  await see('[data-testid=list-map]');
  await androidBack();
  await onlyFifteen('Back from a list');
  await p.tap('[data-testid=lists-show-all]');
  await see('[data-testid=list-search]');
  // Review on #207: one step back is the Lists page the bell was opened on, its search as it was.
  await androidBack();
  await p.waitForFunction(() => document.querySelector('[data-testid=list-search]')?.value === 'Swanson' && document.querySelectorAll('[data-testid=timed-row]').length === 1, { timeout: 10000 })
    .catch(async () => fail(`Back after "Show all lists" did not return to the search: ${await hash()}`));
  await openNotice('15 list(s) new');
  await onlyFifteen('the same notification again');
  await p.tap('[data-testid=lists-show-all]');
  await see('[data-testid=list-search]');
  await openNotice('15 list(s) new');
  await onlyFifteen('the same notification after Show all');

  // One list, a record since removed, and a message with nothing to open; all kept over a restart.
  const one = await p.$eval('[data-testid=timed-row]', (e) => e.dataset.listId);
  await p.evaluate((id) => {
    const n = (i, message, more) => ({ id: Date.now() + i, at: Date.now(), tone: 'info', message, ...more });
    localStorage.setItem('platewatch.notices.v1', JSON.stringify({ unread: 3, list: [n(3, 'One list updated.', { lists: [id] }), n(2, 'Record gone.', { to: '/record/gone' }), n(1, 'Nothing to open.')] }));
  }, one);
  await p.goto(`${ORIGIN}/#/`);
  await p.reload({ waitUntil: 'networkidle0' });
  await see('[data-testid=notice-count]');
  await p.tap('[data-testid=notice-bell]');
  await see('[data-testid=notice-panel]');
  if ((await p.$$('[data-testid=notice-open]')).length !== 2 || (await p.$$('[data-testid=notice-item]')).length !== 3) fail('a message with nothing to open is a button');
  await p.screenshot({ path: join(shots, 'notices-open.png') });
  await p.tap('[data-testid=notice-bell]');
  await openNotice('Record gone.');
  await p.waitForFunction(() => /no longer on this handset/.test(document.querySelector('[data-testid=toast]')?.textContent ?? ''), { timeout: 10000 });
  await at('#/');
  await openNotice('One list updated.');
  await at(`#/list/${one}`);

  // Opened over an unsaved plate it asks first, as Back does.
  await p.goto(`${ORIGIN}/#/scan/${one}`);
  await see('[data-testid=typed-capture]');
  await p.tap('[data-testid=typed-capture]');
  await see('[data-testid=plate-input]');
  await p.type('[data-testid=plate-input]', 'NTC207');
  await openNotice('One list updated.');
  await see('#confirm-title');
  await p.tap('[aria-labelledby=confirm-title] [data-back]');
  await settle();
  if ((await p.$eval('[data-testid=plate-input]', (e) => e.value)) !== 'NTC207') fail('keeping the scan lost the plate');
  await openNotice('One list updated.');
  await see('[data-testid=confirm-ok]');
  await p.tap('[data-testid=confirm-ok]');
  await at(`#/list/${one}`);
  log('a notification opens its list, just its lists (kept on Back), or its page; says so when it has gone; asks before an unsaved plate');
  await p.goto(`${ORIGIN}/#/`);
  await see('[data-testid=overview-lists]');
  await p.tap('[data-testid=overview-lists]');

  // Typing offers the streets; one tap shows that street only, with Filter never opened.
  await see('[data-testid=list-search]');
  await p.type('[data-testid=list-search]', 'swan');
  await see('[data-testid=street-suggestion]');
  const offered = await p.$$eval('[data-testid=street-suggestion]', (els) => els.map((e) => e.dataset.value));
  if (JSON.stringify(offered) !== '["Swanbourne Street","Swanson Lane"]') fail(`streets offered: ${offered}`);
  await p.screenshot({ path: join(shots, 'street-suggestions.png') });
  await p.tap('[data-testid=street-suggestion]');
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=timed-row]').length === 14 && !document.querySelector('[data-testid=street-suggestions]'), { timeout: 10000 });

  // Lists → segment → Back: the same search, street and place in the list, by each way back.
  const shown = () => p.evaluate(() => ({ q: document.querySelector('[data-testid=list-search]')?.value, rows: document.querySelectorAll('[data-testid=timed-row]').length, y: Math.round(scrollY) }));
  const openRow = async () => {
    await p.evaluate(() => document.querySelectorAll('[data-testid=timed-row]')[9].scrollIntoView({ block: 'center' }));
    const was = await shown();
    if (was.y < 200) fail(`the list did not scroll: ${JSON.stringify(was)}`);
    await p.evaluate(() => document.querySelectorAll('[data-testid=timed-row]')[9].querySelector('[data-testid=kerb-open]').click());
    await p.waitForFunction(() => /^#\/list\//.test(location.hash));
    await see('[data-testid=list-map]');
    return was;
  };
  const asLeft = async (was, how) => {
    await at('#/lists');
    await p.waitForFunction((n) => document.querySelectorAll('[data-testid=timed-row]').length === n, { timeout: 10000 }, was.rows)
      .catch(async () => fail(`${how}: ${JSON.stringify(await shown())}, left as ${JSON.stringify(was)}`));
    await settle();
    const now = await shown();
    if (now.q !== was.q || Math.abs(now.y - was.y) > 2) fail(`${how}: ${JSON.stringify(now)}, left as ${JSON.stringify(was)}`);
  };
  let was = await openRow();
  await p.tap('[aria-label=Back]');
  await asLeft(was, 'top arrow');
  was = await openRow();
  await androidBack();
  await asLeft(was, 'Back button');
  was = await openRow();
  const segment = await hash();
  await swipe(200);
  await asLeft(was, 'swipe back');
  // Forward returns to the segment; a second one has nowhere to go.
  await swipe(-200);
  await at(segment);
  await see('[data-testid=list-map]');
  await swipe(-200);
  await at(segment);
  log('Lists opens as it was left (street, search and place) by the top arrow, the Back button and a swipe; forward returns to the segment; matching streets are one tap');

  // Through the scanner and back out, one step at a time; forward never starts the scanner again.
  await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Scan number/.test(b.textContent)).click());
  await see('[data-testid=typed-capture]');
  await p.tap('[data-testid=typed-capture]');
  await see('[data-testid=plate-input]');
  await p.type('[data-testid=plate-input]', 'NAV207');
  await androidBack();
  // An unsaved plate asks first, and Back on the question keeps it.
  await see('#confirm-title');
  if ((await p.$eval('#confirm-title', (e) => e.textContent)) !== 'Discard this scan?') fail('leaving an unsaved plate does not ask');
  await p.screenshot({ path: join(shots, 'back-unsaved-scan.png') });
  await androidBack();
  if (await p.$('#confirm-title') || (await p.$eval('[data-testid=plate-input]', (e) => e.value)) !== 'NAV207') fail('Back on the question dropped the plate');
  await androidBack();
  await see('[data-testid=confirm-ok]');
  await p.tap('[data-testid=confirm-ok]');
  await see('[data-testid=typed-capture]');
  await androidBack();
  await at(segment);
  await see('[data-testid=list-map]');
  await swipe(-200);
  await at(segment);
  await androidBack();
  await asLeft(was, 'after the scanner');

  // An open menu closes first; Back does not clear the filters.
  await p.evaluate(() => scrollTo(0, 0));
  await p.tap('[data-testid=home-menu-button][data-menu=filter]');
  await see('[data-testid=home-menu]');
  await androidBack();
  if (await p.$('[data-testid=home-menu]')) fail('Back did not close the menu');
  await at('#/lists');
  if ((await shown()).q !== 'Swanbourne Street') fail('Back cleared the search');
  await p.tap('[data-testid=notice-bell]');
  await see('[data-testid=notice-panel]');
  await androidBack();
  if (await p.$('[data-testid=notice-panel]')) fail('Back did not close the notifications');
  await at('#/lists');

  // A list removed while its page is open: Back returns to the list, and forward does not stay on a dead page.
  await openRow();
  const gone = (await hash()).replace('#/list/', '');
  await androidBack();
  await at('#/lists');
  await p.evaluate((id) => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => { const tx = e.target.result.transaction('lists', 'readwrite'); tx.objectStore('lists').delete(id); tx.oncomplete = () => res(undefined); };
  }), gone);
  await swipe(-200);
  await at('#/lists');
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=timed-row]').length === 13, { timeout: 10000 });

  // Back from the overview leaves the app, whatever was opened before; a swipe there does nothing.
  await androidBack();
  await at('#/');
  await see('[data-testid=overview-lists]');
  await swipe(200);
  await at('#/');
  if (await p.evaluate(() => window.__app.minimized)) fail('a swipe on the overview closed the app');
  await androidBack();
  if ((await p.evaluate(() => window.__app.minimized)) !== 1) fail('Back on the overview did not leave the app');
  await at('#/');
  // Opened fresh from the overview, Lists starts clean.
  await p.tap('[data-testid=overview-lists]');
  await see('[data-testid=list-search]');
  if ((await shown()).q) fail('Lists opened from the overview kept the last search');

  // A hot-list alert must be answered: Back and swipes do nothing.
  await p.evaluate(() => new Promise((res) => {
    indexedDB.open('platewatch').onsuccess = (e) => {
      const now = Date.now();
      const tx = e.target.result.transaction('lists', 'readwrite');
      tx.objectStore('lists').put({ type: 'hot', id: 'nav-hot', name: 'Navigation hot list', notes: '', createdAt: now, updatedAt: now, entries: [{ id: 'nav-hot-1', plate: 'HTN207', key: 'HTN207', risks: [], riskLevel: 'low', registrationType: '', make: '', bodyType: '', colour: '', notes: 'Test entry', addedAt: now }] });
      tx.oncomplete = () => res(undefined);
    };
  }));
  if (!(await p.$('[data-testid=row-scan]'))) await p.type('[data-testid=list-search]', 'swanson');
  await see('[data-testid=row-scan]');
  await p.evaluate(() => document.querySelector('[data-testid=row-scan]').click());
  await see('[data-testid=typed-capture]');
  await p.tap('[data-testid=typed-capture]');
  await see('[data-testid=plate-input]');
  await p.type('[data-testid=plate-input]', 'HTN207');
  await p.keyboard.press('Enter');
  await see('[data-testid=hot-popup]');
  const alertPage = await hash();
  await androidBack();
  await swipe(200, '[data-testid=hot-popup]');
  if (!(await p.$('[data-testid=hot-popup]')) || (await hash()) !== alertPage) fail('Back dismissed a hot-list alert');
  await p.screenshot({ path: join(shots, 'back-hot-list-held.png') });
  log('Back closes the question, menu or notifications first, asks before dropping an unsaved plate, never skips a hot-list alert, and leaves the app from the overview; forward never restarts the scanner');
  await ctx.close();
}
