'use strict';
/**
 * Browser gate for the landing page, the tour finder and the sport page.
 * Uses real clicks, touches and keys and checks their visible effect.
 *   node scripts/site-gate.js                    local files with production headers
 *   node scripts/site-gate.js https://domse.dev  a deployed site
 *   SHOTS=<dir>                                  also store screenshots
 */
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { serve } = require('./serve');

const TOUR = 'schillat-hoehle-hohenstein-kante';
const problems = [];
let passed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed += 1; return; }
  problems.push(name);
  console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
}

/** A deployed site limits requests per visitor (10 per second, bursts of 60). Waits until a burst has drained. */
let level = 0;
let since = Date.now();
let limited = false;
function drain() { const now = Date.now(); level = Math.max(0, level - (now - since) * 0.009); since = now; }
async function pace() {
  drain();
  while (limited && level > 8) { await new Promise((r) => { setTimeout(r, 200); }); drain(); }
}

function watch(page, label) {
  page.on('request', (r) => { if (!/openstreetmap|open-meteo|youtube|^data:/.test(r.url())) { drain(); level += 1; } });
  const goto = page.goto.bind(page);
  page.goto = async (...args) => { await pace(); return goto(...args); };
  page.on('console', (m) => { if (m.type() === 'error') check(`${label} console`, false, m.text()); });
  page.on('pageerror', (e) => check(`${label} page error`, false, e.message));
  page.on('response', (r) => { if (r.status() >= 400) check(`${label} response`, false, `${r.status()} ${r.url()}`); });
  page.on('requestfailed', (r) => {
    // Tiles of a map that was moved or removed are cancelled on purpose.
    if (r.failure()?.errorText !== 'net::ERR_ABORTED') check(`${label} request`, false, `${r.url()} ${r.failure()?.errorText}`);
  });
}

/** One real forecast, reused where weather is not under test, so that a run does not exhaust the weather service. */
let forecast = null;
async function loadSample() {
  const daily = 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,sunset';
  for (let i = 0; i < 6 && !forecast; i += 1) {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=52.1&longitude=9.35&timezone=Europe%2FBerlin&past_days=2&forecast_days=5&daily=${daily}`).catch(() => null);
    if (r?.ok) forecast = await r.json();
    else await new Promise((done) => { setTimeout(done, 5000); });
  }
  if (!forecast) throw new Error('The weather service does not answer.');
}
const reuseForecast = (context) => context.route(/open-meteo\.com\/v1/, (r) => r.fulfill({ json: forecast, headers: { 'access-control-allow-origin': '*' } }));

const layout = () => {
  const width = document.documentElement.clientWidth;
  const visible = (el) => el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 1;
  const scrolls = (el) => { for (let p = el.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX)) return true; return false; };
  const name = (el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')} "${(el.textContent || el.name || '').trim().slice(0, 30)}"`;
  const outside = [...document.body.querySelectorAll('*')].filter((el) => !el.closest('.leaflet-container, svg, .visually-hidden, .skip-link') && visible(el) && !scrolls(el))
    .filter((el) => { const r = el.getBoundingClientRect(); return r.right > width + 1 || r.left < -1; }).map(name);
  const clipped = [...document.body.querySelectorAll('button, a, h1, h2, h3, label, dd, dt')].filter((el) => !el.closest('.leaflet-container, .visually-hidden') && visible(el) && el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX !== 'visible').map(name);
  const small = [...document.querySelectorAll('a, button, select, input:not([type=checkbox]):not([type=file]), summary')].filter((el) => !el.closest('.skip-link, .visually-hidden, svg') && visible(el)).filter((el) => {
    // A target may extend its hit area through a wrapping label or a pseudo element.
    const r = el.getBoundingClientRect();
    const before = getComputedStyle(el, '::before'); const after = getComputedStyle(el, '::after');
    const grown = [before, after].reduce((h, s) => (s.position === 'absolute' && s.content !== 'none' ? Math.max(h, parseFloat(s.height) || 0) : h), r.height);
    return grown < 43.5;
  }).map((el) => `${name(el)} ${Math.round(el.getBoundingClientRect().height)}px`);
  return { overflow: document.documentElement.scrollWidth - width, outside: outside.slice(0, 5), clipped: clipped.slice(0, 5), small: [...new Set(small)].slice(0, 12) };
};

const ready = (page) => page.waitForFunction(() => document.body.dataset.status === 'ready', null, { timeout: 10000 });
const tourReady = (page) => page.waitForFunction(() => document.querySelector('#viewPage')?.dataset.track === 'ready', null, { timeout: 10000 });

async function layouts(browser, base) {
  const sizes = [[320, 640], [360, 740], [390, 844], [430, 932], [844, 390], [820, 1180], [1024, 768], [1440, 900]];
  const pages = { landing: '/', list: '/ebike/', tour: `/ebike/#/tour/${TOUR}`, compare: '/ebike/#/vergleich', log: '/ebike/#/fahrtenbuch', sport: '/sport/' };
  for (const [width, height] of sizes) {
    for (const scale of width <= 430 ? [1, 1.25, 2] : [1]) {
      const touch = width < 1024;
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, locale: 'de-DE', colorScheme: scale === 1.25 ? 'dark' : 'light' });
      await reuseForecast(context);
      await context.addInitScript((id) => { localStorage.setItem('domse_ebike_compare_v1', JSON.stringify([id, 'steinhuder-meer'])); }, TOUR);
      for (const [name, url] of Object.entries(pages)) {
        const label = `${name} ${width}x${height} text ${scale * 100} %`;
        const page = await context.newPage();
        watch(page, label);
        await page.goto(base + url);
        if (url.startsWith('/ebike/')) await ready(page);
        if (name === 'tour') { await tourReady(page); await page.waitForSelector('.weather .days li'); }
        // Same effect as a larger default font size in the browser.
        if (scale !== 1) { await page.evaluate((s) => { document.documentElement.style.fontSize = `${s * 100}%`; }, scale); await page.waitForTimeout(250); }
        const result = await page.evaluate(layout);
        check(`${label} overflow`, result.overflow <= 0 && !result.outside.length, `${result.overflow}px ${result.outside.join(' | ')}`);
        check(`${label} clipped text`, !result.clipped.length, result.clipped.join(' | '));
        if (touch && scale === 1 && name !== 'sport') check(`${label} touch targets`, !result.small.length, result.small.join(' | '));
        if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}-${width}-${scale * 100}.png`), fullPage: true });
        await page.close();
      }
      await context.close();
    }
  }
}

async function landing(browser, base) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'de-DE' });
  await reuseForecast(context);
  const page = await context.newPage();
  const youtube = [];
  await page.route(/youtube/, (route) => { youtube.push(route.request().url()); return route.fulfill({ contentType: 'text/html', body: '<p>Player</p>' }); });
  watch(page, 'landing');
  await page.goto(base);
  check('landing: no contact to YouTube before a click', !youtube.length);
  const button = page.locator('[data-video-id]').first();
  await button.click();
  await page.waitForSelector('#videoPlayer iframe');
  check('landing: video opens after a click', youtube.some((u) => u.includes('youtube-nocookie.com/embed/')));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('landing: closing removes the player', await page.locator('#videoPlayer iframe').count() === 0 && !(await page.locator('#videoModal').isVisible()));
  check('landing: focus returns to the video', await button.evaluate((el) => el === document.activeElement));
  const paper = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const before = await paper();
  await page.click('[data-theme-toggle]');
  const after = await paper();
  await page.reload();
  check('landing: dark mode switches and is remembered', before !== after && after === await paper());
  const links = await page.$$eval('a[href^="/"]', (all) => [...new Set(all.map((a) => a.getAttribute('href')))]);
  for (const link of links) check(`landing link ${link}`, (await page.request.get(new URL(link, base).href)).ok());
  const targets = links.filter((l) => l.includes('#/tour/'));
  for (const link of targets) {
    await page.goto(base + link); await page.reload(); await ready(page);
    check(`landing tour ${link}`, await page.locator('.tour-head').count() === 1);
  }
  await context.close();
  const plain = await browser.newContext({ javaScriptEnabled: false });
  const noScript = await plain.newPage();
  await noScript.goto(base);
  check('landing: content without JavaScript', await noScript.locator('h1').isVisible() && await noScript.locator('main a[href="/ebike/"]').first().isVisible());
  await plain.close();
}

async function finder(browser, base) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'de-DE', acceptDownloads: true, permissions: ['geolocation'], geolocation: { latitude: 51.775, longitude: 9.381, accuracy: 20 } });
  const page = await context.newPage();
  watch(page, 'finder');
  page.on('dialog', (d) => d.accept());
  await page.goto(`${base}/ebike/`);
  await ready(page);
  const catalogue = await (await page.request.get(`${base}/ebike/catalog/routes.json`)).json();
  const total = catalogue.routes.length;
  const rows = page.locator('#tourList .tour-row');
  const count = async () => { await page.waitForTimeout(250); return Number((await page.textContent('#resultCount')).match(/\d+/)?.[0] || 0); };
  check('list: all tours counted', await count() === total);
  const first = await rows.count();
  await page.click('#showMore');
  check('list: more tours', first < total && await rows.count() === total && !(await page.locator('#showMore').isVisible()));

  await page.fill('[name=q]', 'Steinhude');
  check('search', await count() > 0 && (await rows.allTextContents()).some((t) => t.includes('Steinhud')));
  await page.fill('[name=q]', 'xyzxyz');
  check('search without result', (await count()) === 0 && (await page.textContent('#resultCount')).includes('Keine Tour'));
  await page.click('#resetFilters');
  check('filters reset', await count() === total);
  for (const [name, value, test] of [
    ['region', catalogue.routes[0].region, (r) => r.region === catalogue.routes[0].region], ['length', 'kurz', (r) => r.km <= 25],
    ['climb', 'flach', (r) => r.up <= 120]
  ]) {
    await page.selectOption(`[name=${name}]`, value);
    check(`filter ${name}`, await count() === catalogue.routes.filter(test).length, `${await count()} of ${catalogue.routes.filter(test).length}`);
    await page.click('#resetFilters');
  }
  for (const name of ['paved', 'fits']) {
    await page.check(`[name=${name}]`);
    const n = await count();
    check(`filter ${name}`, n > 0 && (name === 'fits' ? n <= total : n < total), String(n));
    await page.click('#resetFilters');
  }
  const firstKm = async () => { await page.waitForTimeout(150); return (await rows.first().getAttribute('data-id')); };
  const byKm = [...catalogue.routes].sort((a, b) => a.km - b.km);
  await page.selectOption('[name=sort]', 'kurz');
  check('sort shortest', await firstKm() === byKm[0].id);
  await page.selectOption('[name=sort]', 'lang');
  check('sort longest', await firstKm() === byKm.at(-1).id);
  await page.selectOption('[name=sort]', 'nah');
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('Entfernung'));
  const closest = await firstKm();
  check('sort by distance', catalogue.routes.find((r) => r.id === closest).start === 'Höxter', catalogue.routes.find((r) => r.id === closest).start);
  await page.selectOption('[name=sort]', '');

  // Overview map: click on a line offers the tour.
  await page.click('#overviewMap .leaflet-control-zoom-in');
  await page.click('#finderMap [data-act="fit"]');
  await page.waitForTimeout(400);
  const box = await page.locator('#overviewMap').boundingBox();
  let picked = false;
  for (let y = 0.2; y < 0.8 && !picked; y += 0.03) {
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * y);
    picked = await page.locator('#mapPick a').isVisible();
  }
  check('overview map: tour can be picked', picked);
  if (picked) {
    const target = await page.locator('#mapPick a').getAttribute('href');
    await page.click('#mapPick a');
    check('overview map: opens the tour', page.url().endsWith(target));
    await page.goBack();
    await page.waitForSelector('#tourList .tour-row');
  }
  await page.click('#randomTour');
  await tourReady(page);
  check('random tour', /#\/tour\//.test(page.url()));
  await page.goBack();
  const row = page.locator('.tour-row').nth(9);
  await row.scrollIntoViewIfNeeded();
  const position = await page.evaluate(() => scrollY);
  await row.click();
  await tourReady(page);
  check('tour opens at the top', await page.evaluate(() => scrollY) === 0);
  await page.goBack();
  await page.waitForTimeout(200);
  check('back restores the list position', Math.abs(await page.evaluate(() => scrollY) - position) < 5);

  // Tour page
  await page.goto(`${base}/ebike/#/tour/${TOUR}`);
  await tourReady(page);
  const pins = () => page.$$eval('.stop-pin', (all) => all.map((p) => { const r = p.getBoundingClientRect(); return [r.x, r.y]; }));
  const spread = (p) => Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]);
  const settled = async () => { await page.waitForTimeout(450); return pins(); };
  await page.locator('.map-wrap').scrollIntoViewIfNeeded();
  const start = await settled();
  await page.click('.tour-map .leaflet-control-zoom-in');
  const zoomed = await settled();
  check('map: zoom in', spread(zoomed) > spread(start) * 1.3);
  await page.click('.tour-map .leaflet-control-zoom-out');
  check('map: zoom out', spread(await settled()) < spread(zoomed) * 0.8);
  const m = await page.locator('.tour-map').boundingBox();
  await page.mouse.move(m.x + 300, m.y + 200); await page.mouse.down(); await page.mouse.move(m.x + 420, m.y + 260, { steps: 6 }); await page.mouse.up();
  const dragged = await settled();
  check('map: drag', Math.abs(dragged[0][0] - start[0][0]) > 60);
  await page.click('.tour-map [data-act="fit"]');
  check('map: whole tour', Math.abs((await settled())[0][0] - start[0][0]) < 3);
  await page.click('.tour-map [data-act="full"]');
  const full = await page.locator('.map-wrap').boundingBox();
  check('map: full screen', full.width === 1280 && full.height === 860);
  await page.keyboard.press('Escape');
  check('map: Escape leaves full screen', (await page.locator('.map-wrap').boundingBox()).width < 1280);
  await context.setGeolocation({ latitude: 52.19, longitude: 9.27, accuracy: 15 });
  await page.click('.tour-map [data-act="locate"]');
  await page.waitForTimeout(500);
  check('map: own position', await page.locator('[data-act="locate"]').getAttribute('aria-pressed') === 'true' && spread(await settled()) > spread(start) * 1.3);
  await page.click('.tour-map [data-act="locate"]');
  check('map: own position off', await page.locator('[data-act="locate"]').getAttribute('aria-pressed') === 'false');
  const tiles = await page.$$eval('.tour-map .leaflet-tile', (all) => all.filter((t) => t.complete && t.naturalWidth > 1).length);
  check('map: tiles are visible', tiles >= 4, String(tiles));
  await page.locator('.stops .link-button').nth(1).click();
  check('stop: shown on the map', spread(await settled()) > spread(start));

  const profile = page.locator('.profile-chart');
  await profile.hover({ position: { x: 300, y: 60 } });
  const hover = await page.textContent('.profile-readout');
  await profile.focus();
  await page.keyboard.press('End');
  const end = await page.textContent('.profile-readout');
  check('profile: pointer and keyboard', /^km .+ m hoch/.test(hover) && end !== hover, `${hover} / ${end}`);

  const [gpx] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'GPX laden' }).click()]);
  const xml = fs.readFileSync(await gpx.path(), 'utf8');
  check('GPX download', gpx.suggestedFilename() === `${TOUR}.gpx` && xml.includes('<gpx') && (xml.match(/<trkpt /g) || []).length > 200);
  await page.getByRole('button', { name: 'Merken' }).click();
  await page.getByRole('button', { name: 'Vergleichen' }).click();
  check('saved and compared', await page.textContent('[data-count="favorites"]') === '1' && await page.textContent('[data-count="compare"]') === '1');
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
  await page.getByRole('button', { name: 'Teilen' }).click();
  await page.waitForFunction(() => document.querySelector('#toast').textContent.startsWith('Link'));
  check('share copies the link', (await page.evaluate(() => navigator.clipboard.readText())).endsWith(`/ebike/#/tour/${TOUR}`));
  await page.click('.navigate summary');
  const links = await page.$$eval('.navigate a', (all) => all.map((a) => a.href));
  check('navigation links', links.length === 3 && links.every((l) => l.startsWith('https://')) && await page.locator('.navigate a').first().isVisible());

  const use = async () => Number((await page.textContent('.battery-result b')).match(/\d+/)[0]);
  const tour = await use();
  const options = await page.$$eval('.battery [name=mode] option', (all) => all.map((o) => o.value));
  await page.selectOption('.battery [name=mode]', options.at(-1));
  const turbo = await use();
  await page.selectOption('.battery [name=battery]', { index: 0 });
  const small = await use();
  await page.fill('.battery [name=weight]', '140');
  await page.keyboard.press('Tab');
  const heavy = await use();
  check('battery estimate', turbo > tour && small > turbo && heavy > small, [tour, turbo, small, heavy].join(' < '));
  await page.reload();
  await tourReady(page);
  check('battery settings are kept', await use() === heavy);
  await page.waitForSelector('.weather .days li, .weather button');
  check('weather', await page.locator('.weather .days li').count() === 5);

  await page.locator('.cover button').click();
  const photo = () => page.textContent('#photoCaption');
  const one = await photo();
  await page.click('#photoNext');
  const two = await photo();
  await page.keyboard.press('ArrowLeft');
  check('photos: next and previous', one !== two && await photo() === one);
  check('photos: image loads', await page.waitForFunction(() => document.querySelector('#photoImage').naturalWidth > 400).then(() => true));
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'photo-dialog.png') });
  await page.click('#photoClose');
  check('photos: close', !(await page.locator('#photoDialog').isVisible()));

  await page.goto(`${base}/ebike/#/ebike`);
  await page.check('[name=fits]');
  const fitting = await count();
  check('filter fits uses the own battery', fitting > 0 && fitting < total, String(fitting));
  await page.click('#resetFilters');
  await page.click('[data-nav="saved"]');
  await page.waitForTimeout(200);
  check('saved list', await rows.count() === 1);
  await page.click('[data-nav="compare"]');
  for (let i = 0; i < 3; i += 1) await page.selectOption('#compareAdd', { index: i + 1 });
  check('comparison: four tours', await page.locator('.table-scroll thead th').count() === 4 && await page.locator('#compareAdd').count() === 0);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'compare-four.png'), fullPage: true });
  await page.locator('thead .link-button').first().click();
  check('comparison: remove one', await page.locator('.table-scroll thead th').count() === 3);
  await page.getByRole('button', { name: 'Vergleich leeren' }).click();
  check('comparison: clear', await page.locator('table').count() === 0 && !(await page.locator('[data-count="compare"]').isVisible()));

  // Ride log
  await page.goto(`${base}/ebike/#/tour/${TOUR}`);
  await tourReady(page);
  await page.click('.log-hint a');
  check('log: tour and estimates are filled in', await page.inputValue('.log-form [name=tour]') === TOUR && Number(await page.inputValue('.log-form [name=minutes]')) > 60);
  await page.fill('.log-form [name=minutes]', '');
  await page.click('.log-form [type=submit]');
  check('log: incomplete entry is refused', await page.locator('.rides time').count() === 0);
  await page.fill('.log-form [name=minutes]', '150');
  await page.fill('.log-form [name=notes]', '<b>Test</b>');
  await page.click('.log-form [type=submit]');
  check('log: ride saved as plain text', await page.locator('.rides time').count() === 1 && await page.textContent('.ride-note') === '<b>Test</b>');
  await page.reload();
  await ready(page);
  check('log: ride survives a reload', await page.locator('.rides time').count() === 1);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'log-filled.png'), fullPage: true });
  const [backup] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Sicherung speichern' }).click()]);
  const saved = fs.readFileSync(await backup.path());
  await page.getByRole('button', { name: /löschen/ }).click();
  check('log: ride deleted', await page.locator('.rides time').count() === 0);
  await page.setInputFiles('#logImport', { name: 'kaputt.json', mimeType: 'application/json', buffer: Buffer.from('{"x":') });
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('kein gültiges'));
  await page.setInputFiles('#logImport', { name: 'log.json', mimeType: 'application/json', buffer: saved });
  await page.waitForSelector('.rides time');
  check('log: backup restored', await page.textContent('.ride-note') === '<b>Test</b>');

  await page.goto(`${base}/ebike/#/tour/gibt-es-nicht`);
  await page.waitForFunction(() => document.querySelector('#viewPage h1')?.textContent === 'Tour nicht gefunden');
  await page.click('#viewPage .button-primary');
  check('unknown tour leads back to the list', await rows.first().waitFor({ timeout: 5000 }).then(() => true, () => false));

  // An overloaded server: the first answer for track and cover photo is 503, the page has to recover.
  const busy = await context.newPage();
  const refused = new Set();
  await busy.route(/catalog\/(tracks|img)\//, (r) => {
    const url = r.request().url();
    if (refused.has(url)) return r.continue();
    refused.add(url);
    return r.fulfill({ status: 503, body: '' });
  });
  await pace();
  await busy.goto(`${base}/ebike/#/tour/${TOUR}`);
  const recovered = await busy.waitForFunction(() => document.querySelector('#viewPage').dataset.track === 'ready' && document.querySelector('.cover img')?.naturalWidth > 200, null, { timeout: 12000 }).then(() => true, () => false);
  check('track and photo are loaded after a refused request', recovered && refused.size > 1);
  await context.close();
}

async function everyTour(browser, base) {
  const page = await (await browser.newContext({ viewport: { width: 1000, height: 800 }, locale: 'de-DE' })).newPage();
  watch(page, 'every tour');
  await page.route(/tile\.openstreetmap|open-meteo/, (r) => (r.request().url().includes('tile') ? r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' }) : r.fulfill({ json: { daily: { time: [] } } })));
  await page.goto(`${base}/ebike/`);
  await ready(page);
  const ids = (await (await page.request.get(`${base}/ebike/catalog/routes.json`)).json()).routes.map((r) => r.id);
  for (const id of ids) {
    await pace();
    await page.evaluate((i) => { location.hash = `#/tour/${i}`; }, id);
    const ok = await page.waitForFunction((i) => location.hash.endsWith(i) && document.querySelector('#viewPage').dataset.track === 'ready', id, { timeout: 8000 }).then(() => true, () => false);
    const cover = await page.waitForFunction(() => { const i = document.querySelector('.cover img'); return i && i.complete && i.naturalWidth > 200; }, null, { timeout: 8000 }).then(() => true, () => false);
    const bad = await page.evaluate(() => /undefined|NaN|null|\bfalse\b/.test(document.querySelector('#viewPage').innerText));
    check(`tour ${id}`, ok && cover && !bad, `track ${ok}, cover ${cover}, broken text ${bad}`);
  }
  await page.context().close();
}

async function phone(browser, base) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'de-DE' });
  await reuseForecast(context);
  const page = await context.newPage();
  watch(page, 'phone');
  await page.goto(`${base}/ebike/`);
  await ready(page);
  check('phone: filters start closed', !(await page.locator('#filterPanel').isVisible()));
  await page.tap('#filterToggle');
  await page.selectOption('[name=length]', 'kurz');
  await page.waitForTimeout(150);
  check('phone: active filters are counted', await page.textContent('#filterCount') === '1');
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'phone-filter.png') });
  await page.tap('#viewSwitch');
  await page.waitForTimeout(1500);
  const box = await page.locator('#overviewMap').boundingBox();
  check('phone: map view', box.height > 500);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'phone-map.png') });
  await page.tap('#viewSwitch');
  check('phone: list view', await page.locator('.tour-row').first().isVisible());
  await page.locator('.tour-row').first().tap();
  await tourReady(page);
  await page.locator('.map-wrap').scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  const pins = () => page.$$eval('.stop-pin', (all) => all.map((p) => { const r = p.getBoundingClientRect(); return [r.x, r.y]; }));
  const spread = (p) => Math.max(...p.map((q) => Math.hypot(q[0] - p[0][0], q[1] - p[0][1])));
  const before = await pins();
  const m = await page.locator('.tour-map').boundingBox();
  const cdp = await context.newCDPSession(page);
  const [cx, cy] = [m.x + m.width / 2, m.y + m.height / 2];
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await touch('touchStart', [[cx - 30, cy], [cx + 30, cy]]);
  for (let d = 40; d <= 120; d += 10) { await touch('touchMove', [[cx - d, cy], [cx + d, cy]]); await page.waitForTimeout(16); }
  await touch('touchEnd', []);
  await page.waitForTimeout(600);
  const pinched = await pins();
  check('phone: pinch zooms the map', spread(pinched) > spread(before) * 1.5, `${spread(before)} ${spread(pinched)}`);
  await touch('touchStart', [[cx, cy]]);
  for (let d = 10; d <= 90; d += 10) { await touch('touchMove', [[cx - d, cy]]); await page.waitForTimeout(16); }
  await touch('touchEnd', []);
  await page.waitForTimeout(500);
  check('phone: one finger moves the map', (await pins())[0][0] < pinched[0][0] - 40);
  await page.tap('.tour-map [data-act="full"]');
  await page.waitForTimeout(800);
  const full = await page.locator('.map-wrap').boundingBox();
  check('phone: full screen map', full.width === 390 && full.height >= 840);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'phone-full.png') });
  await page.tap('.tour-map [data-act="full"]');
  check('phone: full screen closes', (await page.locator('.map-wrap').boundingBox()).height < 700);
  await context.close();
}

(async () => {
  limited = Boolean(process.argv[2]);
  const local = limited ? null : await serve();
  const base = (process.argv[2] || local.base).replace(/\/$/, '');
  if (process.env.SHOTS) fs.mkdirSync(process.env.SHOTS, { recursive: true });
  await loadSample();
  const browser = await chromium.launch();
  for (const step of [landing, finder, phone, everyTour, layouts]) {
    if (process.env.ONLY && !process.env.ONLY.split(',').includes(step.name)) continue;
    const from = passed;
    try { await step(browser, base); } catch (error) { check(step.name, false, error.message.split('\n').slice(0, 4).join(' ')); }
    console.log(`${step.name}: ${passed - from} checks passed`);
  }
  await browser.close();
  local?.server.close();
  console.log(problems.length ? `FAILED: ${problems.length} of ${passed + problems.length}` : `PASS: ${passed} checks`);
  process.exitCode = problems.length ? 1 : 0;
})();
