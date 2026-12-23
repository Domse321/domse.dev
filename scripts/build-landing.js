#!/usr/bin/env node
/**
 * Writes the parts of index.html that come from the tour catalogue: map, numbers, featured tours, photo credits.
 * Usage: node scripts/build-landing.js [release]   (release replaces every ?v= value in both HTML files)
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const FEATURED = ['schillat-hoehle-hohenstein-kante', 'hoexter-corvey-fuerstenberg', 'steinhuder-meer'];
// label, longitude, latitude, side
const TOWNS = [
  ['Hameln', 9.3545, 52.1015, 'r'], ['Minden', 8.917, 52.289, 'r'], ['Rinteln', 9.079, 52.187, 'l'], ['Springe', 9.555, 52.209, 'r'],
  ['Bad Pyrmont', 9.253, 51.987, 'l'], ['Detmold', 8.879, 51.936, 'r'], ['Höxter', 9.381, 51.775, 'l'], ['Alfeld', 9.823, 51.988, 'l'],
  ['Bad Karlshafen', 9.452, 51.643, 'r'], ['Einbeck', 9.87, 51.819, 'l']
];
const WIDTH = 760;

const { routes, pois } = JSON.parse(read('ebike/catalog/routes.json'));
const water = JSON.parse(read('scripts/data/water.json'));
const poi = new Map(pois.map((p) => [p.id, p]));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const number = (n, digits = 0) => n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });

const all = routes.flatMap((r) => r.line);
const west = Math.min(...all.map((p) => p[0])) - 0.01;
const east = Math.max(...all.map((p) => p[0])) + 0.01;
const south = Math.min(...all.map((p) => p[1])) - 0.01;
const north = Math.max(...all.map((p) => p[1])) + 0.01;
const stretch = Math.cos(((south + north) / 2) * Math.PI / 180);
const scale = WIDTH / ((east - west) * stretch);
const height = Math.round((north - south) * scale);
const xy = (p) => [(p[0] - west) * stretch * scale, (north - p[1]) * scale];

/** Douglas-Peucker in drawing units. */
function simplify(points, tolerance) {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points[points.length - 1]];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let worst = 0;
  let index = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const p = points[i];
    const d = length ? Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / length : Math.hypot(p[0] - a[0], p[1] - a[1]);
    if (d > worst) { worst = d; index = i; }
  }
  if (worst <= tolerance) return [a, b];
  return [...simplify(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(points.slice(index), tolerance)];
}
const d = (line, tolerance) => `M${simplify(line.map(xy), tolerance).map((p) => p.map((v) => v.toFixed(1)).join(' ')).join('L')}`;
const visible = (p) => p[0] >= west && p[0] <= east && p[1] >= south && p[1] <= north;
const clip = (line) => { const i = line.findIndex(visible); const j = line.findLastIndex(visible); return i < 0 ? [] : line.slice(Math.max(0, i - 1), j + 2); };

const label = ([name, lon, lat, side]) => {
  const [x, y] = xy([lon, lat]);
  return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4"/><text x="${(x + (side === 'l' ? -9 : 9)).toFixed(1)}" y="${(y + 5.5).toFixed(1)}"${side === 'l' ? ' text-anchor="end"' : ''}>${name}</text>`;
};
const map = [
  `<svg class="tour-map-svg" viewBox="0 0 ${WIDTH} ${height}" role="img" aria-label="Linienkarte aller Touren zwischen Steinhuder Meer, Minden, Detmold, Reinhardswald und Einbeck">`,
  ...water.lake.map((l) => `<path class="lake" d="${d(l, 0.8)}Z"/>`),
  ...water.river.map(clip).filter((l) => l.length > 1).map((l) => `<path class="water" d="${d(l, 0.8)}"/>`),
  ...routes.map((r) => { const line = d(r.line, 0.5); return `<a class="tour" href="/ebike/#/tour/${r.id}" tabindex="-1"><title>${esc(r.name)}, ${number(r.km, 1)} km</title><path class="line" d="${line}"/></a>`; }),
  ...TOWNS.map(label),
  '</svg>'
].join('\n');

const feature = (id) => {
  const r = routes.find((x) => x.id === id);
  if (!r) throw new Error(`Unknown featured tour ${id}`);
  return `<a class="feature" href="/ebike/#/tour/${r.id}">
          <span class="feature-image"><img src="/ebike/catalog/img/${r.cover}.webp" width="1000" height="750" alt="" loading="lazy" decoding="async"></span>
          <span class="feature-text"><strong>${esc(r.name)}</strong><span class="figures">${number(r.km, 1)} km, ${number(r.up)} hm, ab ${esc(r.start)}</span><span>${esc(r.text)}</span></span>
        </a>`;
};
const link = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
const credit = (id) => {
  const p = poi.get(routes.find((x) => x.id === id).cover);
  return `<li>${link(p.photo.page, `${p.name}: ${p.photo.by}`)}, ${p.photo.licenceUrl ? link(p.photo.licenceUrl, p.photo.licence) : esc(p.photo.licence)}</li>`;
};

const parts = {
  map, tours: FEATURED.map(feature).join('\n        '), credits: FEATURED.map(credit).join('\n        '),
  'count:tours': String(routes.length), 'count:km': number(Math.round(routes.reduce((s, r) => s + r.km, 0)))
};
let html = read('index.html');
for (const [name, value] of Object.entries(parts)) {
  const inline = name.startsWith('count:');
  const [open, close] = inline ? [`<!-- ${name} -->`, `<!-- /${name} -->`] : [`<!-- ${name}:start -->`, `<!-- ${name}:end -->`];
  const from = html.indexOf(open);
  const to = html.indexOf(close);
  if (from < 0 || to < from) throw new Error(`Marker ${name} missing`);
  html = html.slice(0, from + open.length) + (inline ? value : `\n        ${value}\n        `) + html.slice(to);
}

const release = process.argv[2];
const stamp = (text) => (release ? text.replace(/\?v=[^"']+/g, `?v=${release}`) : text);
fs.writeFileSync(path.join(root, 'index.html'), stamp(html));
fs.writeFileSync(path.join(root, 'ebike/index.html'), stamp(read('ebike/index.html')));
console.log(`Landing updated: ${routes.length} tours, map ${WIDTH}x${height}, ${Math.round(html.length / 1024)} KB`);
