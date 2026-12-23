const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const html = read('index.html');
const css = read('assets/base.css') + read('assets/site.css');
const js = read('assets/site.js');
const ebike = read('ebike/index.html');
const sport = read('sport/index.html');
const catalog = JSON.parse(read('ebike/catalog/routes.json'));
const count = (pattern, text) => [...text.matchAll(pattern)].length;

test('one H1 and complete sharing metadata', () => {
  assert.equal(count(/<h1\b/gi, html), 1);
  assert.match(html, /<link rel="canonical" href="https:\/\/domse\.dev\/">/);
  assert.match(html, /property="og:image" content="https:\/\/domse\.dev\/assets\/landing\/og-domse\.png"/);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
  assert.ok(fs.existsSync(path.join(root, 'assets/landing/og-domse.png')));
  assert.ok(fs.existsSync(path.join(root, 'assets/landing/favicon.svg')));
});

test('global navigation is limited to E-Bike and Sport and identical on both pages', () => {
  for (const page of [html, ebike]) {
    const nav = page.match(/<nav class="global-nav"[\s\S]*?<\/nav>/)?.[0] || '';
    assert.equal(count(/<a\b/gi, nav), 2);
    assert.match(nav, /href="\/ebike\/"[^>]*>E-Bike<\/a>/);
    assert.match(nav, /href="\/sport\/"[^>]*>Sport<\/a>/);
    assert.match(page, /class="global-brand" href="\/" aria-label="Zur domse\.dev Startseite"/);
  }
  assert.match(sport, /class="brand" href="\/" aria-label="Zur domse\.dev Startseite"/);
});

test('core content is static', () => {
  for (const name of ['E-Bike Scout', 'Sportplan', 'domse.dev', 'Rust Scrap Calculator', 'Hyper-V VM Inventory']) assert.ok(html.includes(name), name);
  assert.doesNotMatch(html, /<iframe\b/i);
  assert.doesNotMatch(js, /\bfetch\s*\(|\.innerHTML\s*=/);
});

test('no inline styles or scripts, which the content security policy would block', () => {
  for (const page of [html, ebike]) {
    assert.doesNotMatch(page, /<style\b|\sstyle="|\son[a-z]+="/i);
    assert.doesNotMatch(page, /<script(?![^>]*(?:src=|application\/ld\+json))/i);
  }
});

test('map, numbers and featured tours match the catalogue', () => {
  const ids = new Set(catalog.routes.map((r) => r.id));
  const linked = [...html.matchAll(/href="\/ebike\/#\/tour\/([^"]+)"/g)].map((m) => m[1]);
  assert.ok(linked.length >= ids.size + 3);
  linked.forEach((id) => assert.ok(ids.has(id), id));
  assert.equal(new Set(linked).size, ids.size);
  assert.match(html, new RegExp(`<!-- count:tours -->${ids.size}<!--`));
});

test('video player is explicit, allowlisted and privacy enhanced', () => {
  assert.equal(count(/data-video-id=/g, html), 3);
  assert.match(html, /<dialog class="video-modal"/);
  assert.match(js, /const allowedVideos = new Map/);
  assert.match(js, /youtube-nocookie\.com\/embed/);
});

test('images have dimensions and exist', () => {
  for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) {
    assert.match(tag, /width="\d+"/); assert.match(tag, /height="\d+"/); assert.match(tag, /\salt="/);
    assert.ok(fs.existsSync(path.join(root, tag.match(/src="([^"?]+)/)[1])), tag);
  }
});

test('release stamp is consistent, focus and motion rules exist', () => {
  const stamps = new Set([...(html + ebike).matchAll(/\?v=([^"]+)"/g)].map((m) => m[1]));
  assert.equal(stamps.size, 1);
  assert.doesNotMatch([...stamps][0], /@/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /min-width:\s*320px/);
});
