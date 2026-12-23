'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../../js/core.js');

const dir = path.resolve(__dirname, '../../catalog');
const catalog = JSON.parse(fs.readFileSync(path.join(dir, 'routes.json'), 'utf8'));
const poiById = new Map(catalog.pois.map((p) => [p.id, p]));
const track = (id) => JSON.parse(fs.readFileSync(path.join(dir, 'tracks', `${id}.json`), 'utf8'));

test('Katalog ist gültig und umfasst mindestens 60 Touren', () => {
  assert.equal(C.validateCatalog(catalog), true);
  assert.ok(catalog.routes.length >= 60);
});

test('jede Tour hat eine vollständige, geschlossene Strecke passend zur Kilometerangabe', () => {
  for (const r of catalog.routes) {
    const t = track(r.id);
    assert.equal(C.validateTrack(t), true, r.id);
    assert.ok(C.distance(t.c[0], t.c[t.c.length - 1]) < 150, `${r.id}: kein Rundkurs`);
    const cum = C.cumulative(t.c);
    const km = cum[cum.length - 1] / 1000;
    assert.ok(Math.abs(km - r.km) / r.km < 0.04, `${r.id}: ${km.toFixed(1)} statt ${r.km} km`);
    const gap = Math.max(...cum.slice(1).map((d, i) => d - cum[i]));
    // Straight canal and railway paths are stored with their end points only.
    assert.ok(gap < 2000, `${r.id}: Lücke von ${Math.round(gap)} m`);
    const share = (o) => Object.values(o).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(share(r.surface) - 100) <= 3 && Math.abs(share(r.roads) - 100) <= 3, `${r.id}: Anteile`);
  }
});

test('Zwischenziele liegen an der Strecke', () => {
  for (const r of catalog.routes) {
    const pts = track(r.id).c;
    for (const [id, km] of r.stops) {
      const p = poiById.get(id);
      assert.ok(Math.min(...pts.map((q) => C.distance(q, [p.lon, p.lat]))) < 950, `${r.id}: ${id}`);
      assert.ok(km <= r.km + 0.5, `${r.id}: ${id} bei km ${km}`);
    }
  }
});

test('Fotos sind vorhanden und vollständig belegt, keine Datei ist verwaist', () => {
  const files = new Set(fs.readdirSync(path.join(dir, 'img')));
  for (const p of catalog.pois) {
    if (!p.photo) continue;
    assert.ok(p.photo.by && p.photo.licence && p.photo.page, p.id);
    for (const name of [`${p.id}.webp`, `${p.id}-s.webp`]) assert.ok(files.delete(name), name);
  }
  assert.deepEqual([...files], []);
  for (const r of catalog.routes) assert.ok(poiById.get(r.cover).photo, `${r.id}: Titelbild`);
  const used = new Set(catalog.routes.flatMap((r) => r.stops.map((s) => s[0])));
  for (const p of catalog.pois) assert.ok(used.has(p.id), `${p.id} wird von keiner Tour benutzt`);
});

test('keine verwaisten Streckendateien', () => {
  const ids = new Set(catalog.routes.map((r) => `${r.id}.json`));
  assert.deepEqual(fs.readdirSync(path.join(dir, 'tracks')).filter((f) => !ids.has(f)), []);
});
