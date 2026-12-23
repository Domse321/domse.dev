'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../js/core.js');

const route = (over = {}) => ({
  id: 'a', name: 'Klüt-Runde', region: 'Hameln', text: 'Text', start: 'Hameln', km: 40, up: 400, top: 300, low: 60,
  surface: { a: 70, p: 5, f: 20, n: 5 }, roads: { weg: 40, feld: 20, neben: 38, haupt: 2 }, stops: [['x', 0]], cover: 'x',
  prof: [60, 300, 60], line: [[9.35, 52.1], [9.4, 52.12], [9.35, 52.1]], ...over
});
const poi = { id: 'x', name: 'Münster & Markt', text: 'Text', lat: 52.1, lon: 9.35 };

test('Katalogprüfung erkennt kaputte Daten', () => {
  const ok = { routes: [route()], pois: [poi] };
  assert.equal(C.validateCatalog(ok), true);
  assert.equal(C.validateCatalog(null), false);
  assert.equal(C.validateCatalog({ routes: [route(), route()], pois: [poi] }), false, 'doppelte Kennung');
  assert.equal(C.validateCatalog({ routes: [route({ cover: 'fehlt' })], pois: [poi] }), false);
  assert.equal(C.validateCatalog({ routes: [route({ prof: undefined })], pois: [poi] }), false);
  assert.equal(C.validateCatalog({ routes: [route({ id: '../x' })], pois: [poi] }), false);
  assert.equal(C.validateCatalog({ routes: [route()], pois: [{ ...poi, photo: { by: 'A', licence: 'CC0', page: 'https://example.org/' } }] }), false);
});

test('Akku: mehr Gewicht, Anstieg und Unterstützung kosten Energie', () => {
  const base = C.energyWh(route(), { battery: 625, weight: 85, mode: 'tour' });
  assert.ok(base > 150 && base < 500, `unplausibel: ${base} Wh`);
  assert.ok(C.energyWh(route(), { battery: 625, weight: 110, mode: 'tour' }) > base);
  assert.ok(C.energyWh(route({ up: 900 }), { battery: 625, weight: 85, mode: 'tour' }) > base);
  assert.ok(C.energyWh(route(), { battery: 625, weight: 85, mode: 'turbo' }) > base);
  assert.ok(C.energyWh(route(), { battery: 625, weight: 85, mode: 'eco' }) < base);
  assert.equal(C.batteryUse(route({ km: 200, up: 3000 }), { battery: 400, weight: 100, mode: 'turbo' }).fits, false);
});

test('Radangaben werden begrenzt', () => {
  assert.deepEqual(C.normaliseBike({ battery: 9999, weight: 5000, mode: 'warp' }), { battery: 625, weight: 160, mode: 'tour' });
  assert.deepEqual(C.normaliseBike(null), { battery: 625, weight: 85, mode: 'tour' });
});

test('Suche findet Umlaute in beiden Schreibweisen, Filter und Sortierung greifen', () => {
  const routes = [route(), route({ id: 'b', name: 'Süntel', region: 'Süntel', km: 20, up: 80, surface: { a: 98, p: 2, f: 0, n: 0 } })];
  const pois = new Map([['x', poi]]);
  const ctx = { text: new Map(routes.map((r) => [r.id, C.searchText(r, pois)])), bike: C.normaliseBike(null), favourites: ['b'], position: [9.35, 52.1] };
  const ids = (f) => C.filterRoutes(routes, f, ctx).map((r) => r.id);
  assert.deepEqual(ids({ q: 'suentel' }), ['b']);
  assert.deepEqual(ids({ q: 'Süntel' }), ['b']);
  assert.deepEqual(ids({ q: 'klut' }), ['a']);
  assert.deepEqual(ids({ q: 'nirgendwo' }), []);
  assert.deepEqual(ids({ length: 'kurz' }), ['b']);
  assert.deepEqual(ids({ climb: 'bergig' }), ['a']);
  assert.deepEqual(ids({ paved: true }), ['b']);
  assert.deepEqual(ids({ favourites: true }), ['b']);
  assert.deepEqual(ids({ sort: 'kurz' }), ['b', 'a']);
  assert.equal(ids({}).length, 2);
});

test('Position und Steigung entlang der Strecke', () => {
  const pts = [[9, 52, 0], [9, 52.01, 100]];
  const cum = C.cumulative(pts);
  assert.ok(Math.abs(cum[1] - 1112) < 3);
  assert.equal(Math.round(C.pointAt(pts, cum, cum[1] / 2)[2]), 50);
  assert.ok(Math.abs(C.gradientAt(pts, cum, 500) - 9) < 0.1);
});

test('GPX enthält Strecke, Wegpunkte und maskierte Sonderzeichen', () => {
  const gpx = C.buildGpx(route({ name: 'A <b> & "c"' }), { c: [[9.35, 52.1, 60], [9.36, 52.11, 70]], s: [] }, new Map([['x', poi]]));
  assert.match(gpx, /^<\?xml version="1\.0"/);
  assert.equal((gpx.match(/<trkpt /g) || []).length, 2);
  assert.match(gpx, /<wpt lat="52\.1" lon="9\.35"><name>Münster &amp; Markt<\/name>/);
  assert.match(gpx, /A &lt;b&gt; &amp; &quot;c&quot;/);
});

test('Zeiten und Links', () => {
  assert.equal(C.formatMinutes(125), '2:05 h');
  assert.equal(C.formatMinutes(43), '45 min');
  const url = new URL(C.googleMapsUrl(route()));
  assert.equal(url.searchParams.get('travelmode'), 'bicycling');
  assert.equal(url.searchParams.get('origin'), '52.1,9.35');
});
