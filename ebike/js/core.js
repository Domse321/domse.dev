/** Pure helpers for the tour catalogue: validation, estimates, filtering, GPX. No DOM access. */
(function (root) {
  'use strict';

  const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const SURFACES = Object.freeze({
    a: 'Asphalt',
    p: 'Pflaster',
    f: 'Schotter und Waldweg',
    n: 'Naturboden'
  });
  const ROADS = Object.freeze({
    weg: 'Radweg und Pfad',
    feld: 'Feld- und Waldweg',
    neben: 'Nebenstraße',
    haupt: 'Hauptstraße'
  });

  /** Assistance levels: share of the work done by the motor, typical speed on the flat in km/h. */
  const MODES = Object.freeze({
    eco: { label: 'Eco', share: 0.45, speed: 19 },
    tour: { label: 'Tour', share: 0.62, speed: 21 },
    sport: { label: 'Sport', share: 0.75, speed: 23 },
    turbo: { label: 'Turbo', share: 0.85, speed: 24 }
  });
  const BATTERIES = Object.freeze([400, 500, 625, 750]);
  const DEFAULT_BIKE = Object.freeze({ battery: 625, weight: 85, mode: 'tour' });
  const BIKE_WEIGHT = 26;
  const RESERVE = 0.15;

  function validId(value) {
    return typeof value === 'string' && value.length <= 80 && ID_RE.test(value);
  }

  const isText = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
  const inRange = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
  const isPoint = (p) => Array.isArray(p) && inRange(p[0], 5, 16) && inRange(p[1], 47, 56);

  /** Returns true only for a catalogue the application can render without further checks. */
  function validateCatalog(data) {
    if (!data || !Array.isArray(data.routes) || !data.routes.length || data.routes.length > 500 || !Array.isArray(data.pois)) return false;
    const pois = new Set();
    for (const p of data.pois) {
      if (!p || !validId(p.id) || pois.has(p.id) || !isText(p.name, 80) || !isText(p.text, 300) || !isPoint([p.lon, p.lat])) return false;
      if (p.photo && (!isText(p.photo.by, 200) || !isText(p.photo.licence, 60) || !/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/.test(p.photo.page) ||
          (p.photo.licenceUrl && !/^https?:\/\//.test(p.photo.licenceUrl)))) return false;
      pois.add(p.id);
    }
    const ids = new Set();
    return data.routes.every((r) => {
      if (!r || !validId(r.id) || ids.has(r.id)) return false;
      ids.add(r.id);
      return isText(r.name, 80) && isText(r.region, 40) && isText(r.text, 400) && isText(r.start, 80) &&
        inRange(r.km, 1, 300) && inRange(r.up, 0, 5000) && inRange(r.top, 0, 3000) && inRange(r.low, -50, 3000) &&
        r.surface && Object.keys(SURFACES).every((k) => inRange(r.surface[k], 0, 100)) &&
        r.roads && Object.keys(ROADS).every((k) => inRange(r.roads[k], 0, 100)) &&
        Array.isArray(r.stops) && r.stops.every((s) => pois.has(s[0]) && inRange(s[1], 0, 400)) &&
        Array.isArray(r.prof) && r.prof.length > 1 && r.prof.length <= 200 && r.prof.every(Number.isFinite) &&
        pois.has(r.cover) && Array.isArray(r.line) && r.line.length > 2 && r.line.every(isPoint);
    });
  }

  function validateTrack(track) {
    return Boolean(track) && Array.isArray(track.c) && track.c.length > 2 && track.c.length < 20000 &&
      track.c.every((p) => isPoint(p) && inRange(p[2], -50, 3000)) &&
      Array.isArray(track.s) && track.s.every((s) => inRange(s[0], 0, 400000) && s[1] in SURFACES);
  }

  /** Riding time without breaks in minutes. */
  function rideMinutes(route, mode = 'tour') {
    const m = MODES[mode] || MODES.tour;
    const rough = ((route.surface.f || 0) + (route.surface.n || 0) * 1.5) / 100;
    return Math.round((route.km / (m.speed * (1 - 0.18 * rough)) + route.up / 1100) * 60);
  }

  function formatMinutes(minutes) {
    const rounded = Math.max(5, Math.round(minutes / 5) * 5);
    const h = Math.floor(rounded / 60);
    const m = rounded % 60;
    return h ? `${h}:${String(m).padStart(2, '0')} h` : `${m} min`;
  }

  /** Energy the battery has to deliver, in Wh. Physical model with rolling, air and climbing resistance. */
  function energyWh(route, bike = DEFAULT_BIKE) {
    const m = MODES[bike.mode] || MODES.tour;
    const mass = (Number(bike.weight) || DEFAULT_BIKE.weight) + BIKE_WEIGHT;
    const metres = route.km * 1000;
    const s = route.surface;
    const rolling = (s.a * 0.0085 + s.p * 0.011 + s.f * 0.015 + s.n * 0.022) / 100;
    const v = m.speed / 3.6;
    const work = mass * 9.81 * rolling * metres + 0.5 * 1.2 * 0.6 * v * v * metres + mass * 9.81 * route.up;
    return Math.round(work * m.share / 0.72 / 3600);
  }

  function batteryUse(route, bike = DEFAULT_BIKE) {
    const wh = energyWh(route, bike);
    const percent = Math.round((wh / bike.battery) * 100);
    return { wh, percent, fits: percent <= Math.round((1 - RESERVE) * 100) };
  }

  function normaliseBike(value) {
    const v = value && typeof value === 'object' ? value : {};
    return {
      battery: BATTERIES.includes(Number(v.battery)) ? Number(v.battery) : DEFAULT_BIKE.battery,
      weight: Math.min(160, Math.max(40, Math.round(Number(v.weight)) || DEFAULT_BIKE.weight)),
      mode: MODES[v.mode] ? v.mode : DEFAULT_BIKE.mode
    };
  }

  const fold = (text) => String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss')
    .replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');

  function searchText(route, poiById) {
    return fold([route.name, route.region, route.start, route.text, ...route.stops.map((s) => poiById.get(s[0])?.name || '')].join(' '));
  }

  const LENGTHS = { kurz: [0, 25], mittel: [25, 40], lang: [40, 1000] };
  const CLIMBS = { flach: [0, 120], huegelig: [120, 350], bergig: [350, 10000] };

  function filterRoutes(routes, f, ctx) {
    const words = fold(f.q || '').split(/\s+/).filter(Boolean);
    const within = (value, range) => !range || (value >= range[0] && value < range[1]);
    const list = routes.filter((r) =>
      (!f.region || r.region === f.region) &&
      within(r.km, LENGTHS[f.length]) && within(r.up, CLIMBS[f.climb]) &&
      (!f.paved || r.surface.f + r.surface.n <= 10) &&
      (!f.fits || batteryUse(r, ctx.bike).fits) &&
      (!f.favourites || ctx.favourites.includes(r.id)) &&
      words.every((w) => ctx.text.get(r.id).includes(w)));
    const near = (r) => (ctx.position ? distance(ctx.position, r.line[0]) : 0);
    const by = {
      name: (a, b) => a.name.localeCompare(b.name, 'de'),
      kurz: (a, b) => a.km - b.km,
      lang: (a, b) => b.km - a.km,
      flach: (a, b) => a.up - b.up,
      bergig: (a, b) => b.up - a.up,
      nah: (a, b) => near(a) - near(b)
    }[f.sort];
    return by ? list.sort(by) : list;
  }

  /** Distance in metres between two [lon, lat] points. */
  function distance(a, b) {
    const rad = Math.PI / 180;
    const x = (b[0] - a[0]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad);
    const y = (b[1] - a[1]) * rad;
    return Math.hypot(x, y) * 6371000;
  }

  /** Cumulative distance per point, in metres, scaled to the routed total length. */
  function cumulative(points, totalKm) {
    const out = [0];
    for (let i = 1; i < points.length; i += 1) out.push(out[i - 1] + distance(points[i - 1], points[i]));
    const scale = totalKm ? (totalKm * 1000) / out[out.length - 1] : 1;
    return out.map((d) => d * scale);
  }

  /** Position on the track for a distance in metres: [lon, lat, height, gradient in percent]. */
  function pointAt(points, cum, metres) {
    const d = Math.min(cum[cum.length - 1], Math.max(0, metres));
    let lo = 0;
    let hi = cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= d) lo = mid; else hi = mid;
    }
    const t = (d - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
    const mix = (k) => points[lo][k] + (points[hi][k] - points[lo][k]) * t;
    return [mix(0), mix(1), mix(2)];
  }

  function gradientAt(points, cum, metres, window = 200) {
    const a = Math.max(0, metres - window / 2);
    const b = Math.min(cum[cum.length - 1], metres + window / 2);
    return b > a ? ((pointAt(points, cum, b)[2] - pointAt(points, cum, a)[2]) / (b - a)) * 100 : 0;
  }

  const xml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

  function buildGpx(route, track, poiById) {
    const stops = route.stops.map((s) => poiById.get(s[0])).filter(Boolean);
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="domse.dev" xmlns="http://www.topografix.com/GPX/1/1">',
      `<metadata><name>${xml(route.name)}</name><desc>${xml(route.text)}</desc><copyright author="OpenStreetMap contributors"><license>https://www.openstreetmap.org/copyright</license></copyright></metadata>`,
      ...stops.map((p) => `<wpt lat="${p.lat}" lon="${p.lon}"><name>${xml(p.name)}</name></wpt>`),
      `<trk><name>${xml(route.name)}</name><type>cycling</type><trkseg>`,
      ...track.c.map((p) => `<trkpt lat="${p[1]}" lon="${p[0]}"><ele>${p[2]}</ele></trkpt>`),
      '</trkseg></trk></gpx>', ''
    ].join('\n');
  }

  function sample(line, count) {
    const inner = line.slice(1, -1);
    if (inner.length <= count) return inner;
    return Array.from({ length: count }, (_, i) => inner[Math.round(((i + 1) * inner.length) / (count + 1))]);
  }

  /** Google Maps follows its own cycling network between these points. */
  function googleMapsUrl(route) {
    const at = (p) => `${p[1]},${p[0]}`;
    const first = route.line[0];
    const url = new URL('https://www.google.com/maps/dir/');
    url.searchParams.set('api', '1');
    url.searchParams.set('origin', at(first));
    url.searchParams.set('destination', at(route.line[route.line.length - 1]));
    url.searchParams.set('waypoints', sample(route.line, 8).map(at).join('|'));
    url.searchParams.set('travelmode', 'bicycling');
    return url.href;
  }

  function startUrl(route) {
    return `https://www.google.com/maps/dir/?api=1&destination=${route.line[0][1]},${route.line[0][0]}`;
  }

  function brouterUrl(route) {
    const points = [route.line[0], ...sample(route.line, 18), route.line[route.line.length - 1]];
    const mid = route.line[Math.round(route.line.length / 2)];
    return `https://brouter.de/brouter-web/#map=12/${mid[1]}/${mid[0]}/standard&lonlats=${points.map((p) => `${p[0]},${p[1]}`).join(';')}&profile=trekking`;
  }

  /** Other tours whose start is closest to this one. */
  function nearby(routes, route, count = 4) {
    return routes.filter((r) => r.id !== route.id)
      .map((r) => [distance(r.line[0], route.line[0]) + Math.abs(r.km - route.km) * 150, r])
      .sort((a, b) => a[0] - b[0]).slice(0, count).map((x) => x[1]);
  }

  /** Rates a day for cycling: 0 is ideal, higher is worse. */
  function weatherPenalty(day) {
    const t = day.max;
    return day.rain * 6 + day.chance / 12 + Math.max(0, day.wind - 18) / 3 + Math.max(0, 14 - t) / 1.5 + Math.max(0, t - 28) / 1.5;
  }

  const WEATHER = [[0, 'klar'], [2, 'heiter'], [3, 'bewölkt'], [48, 'Nebel'], [57, 'Nieselregen'], [67, 'Regen'], [77, 'Schnee'], [82, 'Schauer'], [86, 'Schneeschauer'], [99, 'Gewitter']];
  function weatherLabel(code) {
    return (WEATHER.find((w) => code <= w[0]) || [0, 'unbekannt'])[1];
  }

  const api = Object.freeze({
    SURFACES, ROADS, MODES, BATTERIES, RESERVE, validId, validateCatalog, validateTrack, rideMinutes, formatMinutes, energyWh,
    batteryUse, normaliseBike, searchText, filterRoutes, distance, cumulative, pointAt, gradientAt, buildGpx,
    googleMapsUrl, startUrl, brouterUrl, nearby, weatherPenalty, weatherLabel
  });
  root.EbikeCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
