/** Tour finder for domse.dev: list with overview map, tour page, comparison and ride log. */
(function () {
  'use strict';
  const C = window.EbikeCore;
  const Store = window.StorageAndLog;
  const $ = (selector, root = document) => root.querySelector(selector);
  const BIKE_KEY = 'domse_ebike_bike_v1';
  const VERSION = new URL(document.currentScript.src).searchParams.get('v') || '1';
  const PAGE = 14;
  const TITLE = 'E-Bike-Touren im Weserbergland';

  /* ---------- helpers ---------- */

  /** Builds an element. Text is always inserted as text, never parsed as HTML. */
  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    for (const key in props || {}) {
      const value = props[key];
      if (value === null || value === undefined || value === false) continue;
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (key === 'class') node.className = value;
      else if (key in node && typeof value !== 'string') node[key] = value;
      else node.setAttribute(key, value === true ? '' : value);
    }
    node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
    return node;
  }
  /** replaceChildren that skips empty values like h() does. */
  const fill = (node, ...children) => node.replaceChildren(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  function icon(d) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'icon');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
    return svg;
  }
  const ICONS = {
    save: 'M6 3h12v18l-6-4.5L6 21z',
    download: 'M12 3v12M7 10l5 5 5-5M4 20h16',
    share: 'M12 15V3M8 7l4-4 4 4M5 12v8h14v-8',
    compare: 'M7 4v16M17 4v16M3 9h8M13 15h8',
    back: 'M15 5l-7 7 7 7',
    navigate: 'M12 3l7 18-7-4-7 4z'
  };
  const number = (value, digits = 0) => value.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const kmText = (r) => `${number(r.km, r.km < 100 ? 1 : 0)} km`;
  const timeText = (r) => `ca. ${C.formatMinutes(C.rideMinutes(r, state.bike.mode))}`;
  const image = (poi, small) => `catalog/img/${poi.id}${small ? '-s' : ''}.webp?v=${VERSION}`;
  const dateText = (iso, options) => new Date(`${iso}T12:00:00`).toLocaleDateString('de-DE', options);
  const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

  let toastTimer;
  function toast(message) {
    const box = $('#toast');
    box.textContent = message;
    box.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.classList.remove('is-visible'); box.textContent = ''; }, 4500);
  }

  function saveFile(name, type, content) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = h('a', { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  /** The server answers very fast request bursts with 503, so those are repeated after a pause. */
  const RETRY_AFTER = [900, 2500];
  const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

  async function getJson(url, options) {
    let response = await fetch(url, options);
    for (const wait of RETRY_AFTER) {
      if (response.status !== 503 && response.status !== 429) break;
      await pause(wait);
      response = await fetch(url, options);
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  document.addEventListener('error', async (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || !img.src.includes('/ebike/catalog/') || img.dataset.retried) return;
    img.dataset.retried = 'yes';
    const { src } = img;
    await pause(RETRY_AFTER[1]);
    if (img.isConnected && img.src === src) img.src = src;
  }, true);

  /* ---------- state ---------- */

  const state = {
    routes: [], byId: new Map(), pois: new Map(), text: new Map(),
    bike: C.normaliseBike(null), filters: {}, results: [], shown: PAGE,
    position: null, map: null, listScroll: 0, view: null, cleanup: null
  };
  const tracks = new Map();
  const forecasts = new Map();

  try { state.bike = C.normaliseBike(JSON.parse(localStorage.getItem(BIKE_KEY))); } catch (_) { /* keep defaults */ }
  function setBike(change) {
    state.bike = C.normaliseBike({ ...state.bike, ...change });
    try { localStorage.setItem(BIKE_KEY, JSON.stringify(state.bike)); } catch (_) { /* session only */ }
  }

  function loadTrack(id) {
    if (!tracks.has(id)) {
      tracks.set(id, getJson(`catalog/tracks/${id}.json?v=${VERSION}`).then((t) => {
        if (!C.validateTrack(t)) throw new Error('Ungültige Streckendaten');
        return t;
      }).catch((e) => { tracks.delete(id); throw e; }));
    }
    return tracks.get(id);
  }

  /* ---------- list ---------- */

  const form = $('#filters');
  const phone = matchMedia('(max-width: 959px)');

  function readFilters() {
    const data = new FormData(form);
    state.filters = {
      q: data.get('q').trim(), region: data.get('region'), length: data.get('length'), climb: data.get('climb'),
      sort: data.get('sort'), paved: data.has('paved'), fits: data.has('fits')
    };
  }

  function tourRow(r) {
    const cover = state.pois.get(r.cover);
    const photo = cover.photo
      ? h('img', { src: image(cover, true), alt: '', width: '112', height: '84', loading: 'lazy', decoding: 'async' })
      : null;
    const link = h('a', { class: 'tour-row', href: `#/tour/${r.id}`, 'data-id': r.id },
      h('span', { class: 'tour-photo' }, photo),
      h('span', { class: 'tour-main' },
        h('strong', null, r.name),
        h('span', { class: 'tour-start' }, `ab ${r.start}`),
        Store.isFavorite(r.id) && h('span', { class: 'tour-saved' }, icon(ICONS.save), 'gemerkt')),
      h('span', { class: 'tour-figures' },
        h('b', null, kmText(r)), h('span', null, `${number(r.up)} hm`), EbikeProfile.mini(r.prof)));
    link.addEventListener('mouseenter', () => state.map?.highlight(r.id));
    link.addEventListener('mouseleave', () => state.map?.highlight(null));
    link.addEventListener('focus', () => state.map?.highlight(r.id));
    return h('li', null, link);
  }

  function renderList() {
    const saved = state.view === 'saved';
    const favourites = Store.getFavorites();
    state.results = C.filterRoutes(state.routes, { ...state.filters, favourites: saved }, {
      text: state.text, bike: state.bike, favourites, position: state.position
    });
    const count = state.results.length;
    $('#tourList').replaceChildren(...state.results.slice(0, state.shown).map(tourRow));
    const rest = count - state.shown;
    $('#showMore').hidden = rest <= 0;
    $('#showMore').textContent = `${rest} weitere Touren zeigen`;
    const panel = ['region', 'length', 'climb', 'paved', 'fits'].filter((k) => state.filters[k]).length;
    const active = panel + (state.filters.q ? 1 : 0);
    $('#filterCount').hidden = !panel;
    $('#filterCount').textContent = String(panel);
    $('#resetFilters').hidden = !active;
    $('#randomTour').hidden = count < 2;
    $('#resultCount').textContent = count
      ? `${count} ${count === 1 ? 'Tour' : 'Touren'}, ${number(state.results.reduce((s, r) => s + r.km, 0))} km`
      : active ? 'Keine Tour passt zu dieser Auswahl.' : 'Noch keine Tour gemerkt. Auf jeder Tourseite gibt es dafür „Merken“.';
    $('#bikeSummary').textContent = `${state.bike.battery} Wh, ${state.bike.weight} kg, Stufe ${C.MODES[state.bike.mode].label}`;
    state.map?.show(state.results.map((r) => r.id));
  }

  function showPick(id) {
    const box = $('#mapPick');
    const r = id && state.byId.get(id);
    box.hidden = !r;
    if (!r) { box.replaceChildren(); return; }
    box.replaceChildren(h('a', { class: 'sign', href: `#/tour/${r.id}` },
      h('strong', null, r.name), h('span', null, kmText(r), h('br'), `${number(r.up)} hm`)));
  }

  function ensureMap() {
    if (state.map || (phone.matches && !$('#viewList').classList.contains('show-map'))) return;
    state.map = EbikeMap.overview($('#overviewMap'), $('#finderMap'), state.routes, showPick);
    state.map.show(state.results.map((r) => r.id));
  }

  function setupList() {
    const regions = [...new Set(state.routes.map((r) => r.region))].sort((a, b) => a.localeCompare(b, 'de'));
    form.elements.region.append(...regions.map((r) => h('option', { value: r }, r)));
    if (!('geolocation' in navigator)) $('#sortNear').remove();
    form.addEventListener('submit', (e) => { e.preventDefault(); document.activeElement.blur(); });
    let timer;
    form.addEventListener('input', (e) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        readFilters();
        state.shown = PAGE;
        if (e.target.name === 'sort' && state.filters.sort === 'nah' && !state.position) sortByPosition();
        else renderList();
      }, e.target.name === 'q' ? 140 : 0);
    });
    $('#filterToggle').addEventListener('click', (e) => {
      const panel = $('#filterPanel');
      panel.hidden = !panel.hidden;
      e.currentTarget.setAttribute('aria-expanded', String(!panel.hidden));
    });
    if (!phone.matches) $('#filterToggle').click();
    $('#resetFilters').addEventListener('click', () => { form.reset(); readFilters(); state.shown = PAGE; renderList(); form.elements.q.focus(); });
    $('#showMore').addEventListener('click', () => {
      const first = state.shown;
      state.shown = state.results.length;
      renderList();
      $('#tourList').children[first]?.firstChild.focus({ preventScroll: true });
    });
    $('#randomTour').addEventListener('click', () => {
      const pick = state.results[Math.floor(Math.random() * state.results.length)];
      if (pick) location.hash = `#/tour/${pick.id}`;
    });
    $('#viewSwitch').addEventListener('click', (e) => {
      const on = $('#viewList').classList.toggle('show-map');
      e.currentTarget.setAttribute('aria-pressed', String(on));
      e.currentTarget.textContent = on ? 'Liste zeigen' : 'Karte zeigen';
      ensureMap();
      window.scrollTo(0, 0);
      if (on) requestAnimationFrame(() => { state.map.map.invalidateSize(); state.map.fit(); });
    });
    phone.addEventListener('change', () => { if (state.view === 'list' || state.view === 'saved') ensureMap(); });
  }

  function sortByPosition() {
    toast('Standort wird bestimmt …');
    navigator.geolocation.getCurrentPosition((p) => {
      state.position = [p.coords.longitude, p.coords.latitude];
      toast('Nach Entfernung zum Startpunkt sortiert.');
      renderList();
    }, () => {
      form.elements.sort.value = '';
      readFilters();
      renderList();
      toast('Der Standort ist nicht verfügbar. Die Sortierung bleibt unverändert.');
    }, { timeout: 15000, maximumAge: 300000 });
  }

  /* ---------- photos ---------- */

  function credit(poi) {
    const p = poi.photo;
    const out = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
    return [`${poi.name}. Foto: `, out(p.page, p.by), ', ', p.licenceUrl ? out(p.licenceUrl, p.licence) : p.licence];
  }

  const dialog = $('#photoDialog');
  let photos = [];
  let photoIndex = 0;
  function showPhoto(index) {
    photoIndex = (index + photos.length) % photos.length;
    const poi = photos[photoIndex];
    const img = $('#photoImage');
    img.src = image(poi);
    img.alt = poi.name;
    $('#photoCaption').replaceChildren(...credit(poi));
    $('#photoPrev').hidden = $('#photoNext').hidden = photos.length < 2;
  }
  function openPhotos(list, poi) {
    photos = list;
    showPhoto(list.indexOf(poi));
    dialog.showModal();
    $('#photoClose').focus();
  }
  $('#photoPrev').addEventListener('click', () => showPhoto(photoIndex - 1));
  $('#photoNext').addEventListener('click', () => showPhoto(photoIndex + 1));
  $('#photoClose').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') showPhoto(photoIndex - 1);
    if (e.key === 'ArrowRight') showPhoto(photoIndex + 1);
  });

  /* ---------- tour page ---------- */

  function toggleButton(label, pressedLabel, iconName, isOn, toggle) {
    const button = h('button', { class: 'button', type: 'button' });
    const sync = () => {
      const on = isOn();
      button.setAttribute('aria-pressed', String(on));
      button.replaceChildren(icon(ICONS[iconName]), on ? pressedLabel : label);
    };
    button.addEventListener('click', () => { toggle(); sync(); });
    sync();
    return button;
  }
  const saveButton = (r) => toggleButton('Merken', 'Gemerkt', 'save', () => Store.isFavorite(r.id), () => Store.toggleFavorite(r.id));
  const compareButton = (r) => toggleButton('Vergleichen', 'Im Vergleich', 'compare', () => Store.isInCompare(r.id), () => {
    if (Store.toggleCompare(r.id) === null) toast('Im Vergleich ist Platz für vier Touren. Entferne dort zuerst eine.');
  });

  async function share(r) {
    const url = `${location.origin}${location.pathname}#/tour/${r.id}`;
    try {
      if (navigator.share) await navigator.share({ title: r.name, text: `${r.name}, ${kmText(r)}, ${number(r.up)} hm`, url });
      else { await navigator.clipboard.writeText(url); toast('Link kopiert.'); }
    } catch (e) {
      if (e.name !== 'AbortError') toast(`Link zur Tour: ${url}`);
    }
  }

  function facts(r) {
    const item = (term, value, id) => h('div', null, h('dt', null, term), h('dd', id ? { id } : null, value));
    return h('dl', { class: 'facts' },
      item('Länge', kmText(r)), item('Anstieg', `${number(r.up)} hm`),
      item('Fahrzeit', timeText(r), 'factTime'), item('Höchster Punkt', `${number(r.top)} m`));
  }

  function batteryPanel(r) {
    const result = h('p', { class: 'battery-result', role: 'status' });
    const bar = h('meter', { min: '0', max: '100', 'aria-hidden': 'true' });
    const select = (name, label, options) => h('label', null, label,
      h('select', { name }, options.map(([value, text]) => h('option', { value: String(value), selected: String(state.bike[name]) === String(value) }, text))));
    const weight = h('input', { type: 'number', name: 'weight', min: '40', max: '160', step: '1', inputmode: 'numeric', value: String(state.bike.weight) });
    const update = () => {
      const use = C.batteryUse(r, state.bike);
      bar.value = Math.min(100, use.percent);
      bar.className = use.fits ? '' : 'is-tight';
      const verdict = use.percent > 100
        ? 'Das reicht nicht. Eine niedrigere Stufe wählen oder unterwegs laden.'
        : use.fits ? `Am Ziel bleiben etwa ${100 - use.percent} %.` : 'Das wird knapp, es bleibt kaum Reserve.';
      result.replaceChildren(h('b', null, `rund ${use.percent} %`), ` des Akkus (${number(use.wh)} Wh). ${verdict}`);
      const time = $('#factTime');
      if (time) time.textContent = timeText(r);
    };
    const box = h('form', { class: 'panel battery', onsubmit: (e) => e.preventDefault() },
      h('h2', null, 'Reicht der Akku?'), result, bar,
      h('div', { class: 'battery-fields' },
        select('mode', 'Unterstützung', Object.entries(C.MODES).map(([k, m]) => [k, m.label])),
        select('battery', 'Akku', C.BATTERIES.map((b) => [b, `${b} Wh`])),
        h('label', null, 'Fahrer und Gepäck, kg', weight)),
      h('p', { class: 'small' }, 'Schätzung aus Strecke, Anstieg, Untergrund und Gewicht. Wind, Kälte und Reifendruck verändern den Verbrauch, bei Frost sind 10 bis 20 % mehr üblich.'));
    box.addEventListener('change', (e) => {
      setBike({ [e.target.name]: e.target.value });
      weight.value = String(state.bike.weight);
      update();
    });
    update();
    return box;
  }

  function loadForecast(r) {
    const [lon, lat] = r.line[0].map((v) => Math.round(v * 20) / 20);
    const key = `${lat},${lon}`;
    const cached = forecasts.get(key);
    if (cached && Date.now() - cached.at < 1800000) return cached.data;
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.search = new URLSearchParams({
      latitude: lat, longitude: lon, timezone: 'Europe/Berlin', past_days: 2, forecast_days: 5,
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,sunset'
    });
    const data = getJson(url.href, { referrerPolicy: 'no-referrer' }).then((d) => d.daily.time.map((date, i) => ({
      date, code: d.daily.weather_code[i], max: d.daily.temperature_2m_max[i], min: d.daily.temperature_2m_min[i],
      rain: d.daily.precipitation_sum[i] || 0, chance: d.daily.precipitation_probability_max[i] || 0,
      wind: d.daily.wind_speed_10m_max[i], sunset: d.daily.sunset[i]
    })));
    forecasts.set(key, { at: Date.now(), data });
    data.catch(() => forecasts.delete(key));
    return data;
  }

  function weatherPanel(r) {
    const body = h('div', { class: 'weather-body' }, h('p', { class: 'small' }, 'Vorhersage wird geladen …'));
    const load = () => loadForecast(r).then((days) => {
      const now = today();
      const next = days.filter((d) => d.date >= now).slice(0, 5);
      const past = days.filter((d) => d.date < now).reduce((s, d) => s + d.rain, 0);
      if (!next.length) throw new Error('Keine Vorhersage');
      const latestStart = (d) => new Date(new Date(d.sunset) - C.rideMinutes(r, state.bike.mode) * 1.3 * 60000);
      // Today only counts while the tour can still be finished in daylight.
      const possible = next.filter((d) => d.date !== now || latestStart(d) > new Date());
      const best = (possible.length ? possible : next).reduce((a, b) => (C.weatherPenalty(b) < C.weatherPenalty(a) ? b : a));
      const sunset = new Date(best.sunset);
      const latest = latestStart(best);
      const clock = (d) => d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
      const name = (d) => (d.date === now ? 'Heute' : dateText(d.date, { weekday: 'long' }));
      const loose = r.surface.f + r.surface.n;
      fill(body,
        h('p', null, h('b', null, `${name(best)} passt am besten.`),
          ` Sonnenuntergang ist um ${clock(sunset)} Uhr. Mit Pausen solltest du bis ${clock(latest)} Uhr starten, um im Hellen anzukommen.`),
        h('ol', { class: 'days' }, next.map((d) => h('li', { class: d === best ? 'is-best' : null },
          h('b', null, d.date === now ? 'Heute' : dateText(d.date, { weekday: 'short' })),
          h('span', null, C.weatherLabel(d.code)),
          h('span', null, `${Math.round(d.min)} bis ${Math.round(d.max)} °C`),
          h('span', null, `${number(d.rain, d.rain && d.rain < 10 ? 1 : 0)} mm`),
          h('span', null, `Wind ${Math.round(d.wind)} km/h`)))),
        past >= 5 && loose >= 25 && h('p', { class: 'hint' }, `In den letzten zwei Tagen fielen ${number(past)} mm Niederschlag. Wald- und Naturwege können aufgeweicht sein.`),
        h('p', { class: 'small' }, `Vorhersage für den Startort ${r.start}, `, h('a', { href: 'https://open-meteo.com/', target: '_blank', rel: 'noopener noreferrer' }, 'Open-Meteo'), '.'));
    }).catch(() => body.replaceChildren(
      h('p', null, 'Die Vorhersage ist gerade nicht erreichbar.'),
      h('button', { class: 'button', type: 'button', onclick: load }, 'Erneut laden')));
    load();
    return h('section', { class: 'panel weather' }, h('h2', null, 'Wann fahren?'), body);
  }

  function surfacePanel(r) {
    const loose = r.surface.f + r.surface.n;
    const notes = [];
    if (r.rough) notes.push(`Rund ${number(r.rough)} m führen über grobe Wege. Dort langsam fahren oder schieben.`);
    if (r.roads.haupt >= 3) notes.push(`${r.roads.haupt} % verlaufen auf oder an größeren Straßen.`);
    if (r.note) notes.push(r.note);
    if (r.signed) notes.push('Die Runde folgt weitgehend einer ausgeschilderten Radroute.');
    const list = (labels, values, prefix) => h('ul', { class: 'shares' }, Object.keys(labels).filter((k) => values[k]).map((k) =>
      h('li', null, prefix && h('i', { class: `swatch surface-${k}` }), h('span', null, labels[k]), h('b', null, `${values[k]} %`))));
    return h('section', { class: 'panel' }, h('h2', null, 'Wege und Untergrund'),
      h('p', null, loose >= 50 ? 'Überwiegend unbefestigt, breite Reifen sind von Vorteil.' : loose >= 15 ? 'Meist befestigt, dazu feste Wald- und Feldwege.' : 'Fast durchgehend befestigt, auch für schmale Reifen geeignet.'),
      list(C.SURFACES, r.surface, true), h('h3', null, 'Wegarten'), list(C.ROADS, r.roads, false),
      notes.map((n) => h('p', { class: 'hint' }, n)));
  }

  function stopsSection(r, stops, onFocus) {
    const withPhoto = stops.map((s) => s.poi).filter((p) => p.photo);
    return h('section', { class: 'stops' }, h('h2', null, 'Unterwegs'),
      h('ol', null, stops.map((s, i) => h('li', null,
        h('span', { class: 'stop-km' }, h('b', null, String(i + 1)), `km ${number(s.km, 1)}`),
        h('div', { class: 'stop-text' }, h('h3', null, s.poi.name), h('p', null, s.poi.text),
          h('button', { class: 'link-button', type: 'button', onclick: () => onFocus(s.poi), 'aria-label': `${s.poi.name} auf der Karte zeigen` }, 'Auf der Karte zeigen')),
        s.poi.photo && h('button', { class: 'stop-photo', type: 'button', 'aria-label': `Foto ${s.poi.name} vergrößern`, onclick: () => openPhotos(withPhoto, s.poi) },
          h('img', { src: image(s.poi, true), alt: '', width: '200', height: '150', loading: 'lazy', decoding: 'async' }))))));
  }

  async function renderTour(id) {
    const page = $('#viewPage');
    const r = state.byId.get(id);
    if (!r) {
      page.replaceChildren(h('section', { class: 'page narrow' }, h('h1', null, 'Tour nicht gefunden'),
        h('p', null, 'Diese Tour gibt es nicht oder der Link ist unvollständig.'), h('a', { class: 'button button-primary', href: '#/ebike' }, 'Alle Touren ansehen')));
      return;
    }
    document.title = `${r.name}, ${kmText(r)} – domse.dev`;
    const cover = state.pois.get(r.cover);
    const stops = r.stops.map((s) => ({ poi: state.pois.get(s[0]), km: s[1] }));
    const photosHere = [...new Set([cover, ...stops.map((s) => s.poi)])].filter((p) => p.photo);
    const gpx = h('button', { class: 'button button-primary', type: 'button' }, icon(ICONS.download), 'GPX laden');
    gpx.addEventListener('click', async () => {
      try { saveFile(`${r.id}.gpx`, 'application/gpx+xml', C.buildGpx(r, await loadTrack(r.id), state.pois)); toast('GPX-Datei gespeichert.'); }
      catch (_) { toast('Die Strecke konnte nicht geladen werden. Bitte noch einmal versuchen.'); }
    });
    const out = (href, title, text) => h('li', null, h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, title), h('span', null, text));
    const mapBox = h('div', { class: 'map tour-map', role: 'region', 'aria-label': `Karte der Tour ${r.name}` });
    const mapWrap = h('div', { class: 'map-wrap' }, mapBox);
    const profileBox = h('div', { class: 'profile' });
    let map = null;
    let profile = null;

    fill(page, h('article', { class: 'page tour' },
      h('a', { class: 'back', href: state.lastList || '#/ebike' }, icon(ICONS.back), 'Alle Touren'),
      h('header', { class: 'tour-head' },
        h('div', null,
          h('p', { class: 'where' }, `${r.region}, Start und Ziel: ${r.start}`),
          h('h1', { tabindex: '-1' }, r.name),
          h('p', { class: 'lead' }, r.text),
          facts(r),
          h('div', { class: 'actions' }, gpx, saveButton(r), compareButton(r),
            h('button', { class: 'button', type: 'button', onclick: () => share(r) }, icon(ICONS.share), 'Teilen')),
          h('details', { class: 'navigate' }, h('summary', null, icon(ICONS.navigate), 'Navigation starten'),
            h('ul', null,
              out(C.startUrl(r), `Zum Startpunkt ${r.start}`, 'Anfahrt in Google Maps'),
              out(C.googleMapsUrl(r), 'Tour in Google Maps', 'Folgt den Wegpunkten, wählt dazwischen aber eigene Wege'),
              out(C.brouterUrl(r), 'Tour in BRouter-Web', 'Zum Anpassen der Strecke'),
              h('li', null, h('span', null, 'Für exakte Führung die GPX-Datei in Komoot, OsmAnd, Bosch Flow oder das Navigationsgerät laden.'))))),
        cover.photo && h('figure', { class: 'cover' },
          h('button', { type: 'button', 'aria-label': `Foto ${cover.name} vergrößern`, onclick: () => openPhotos(photosHere, cover) },
            h('img', { src: image(cover), alt: cover.name, width: '1000', height: '750', decoding: 'async' })),
          h('figcaption', null, credit(cover)))),
      h('section', { class: 'route-panel', 'aria-label': 'Karte und Höhenprofil' }, mapWrap, profileBox),
      h('div', { class: 'tour-body' },
        h('div', { class: 'tour-column' },
          stopsSection(r, stops, (poi) => { if (map) { mapWrap.scrollIntoView({ block: 'center' }); map.focus(poi); } }),
          h('p', { class: 'log-hint' }, 'Schon gefahren? ', h('a', { href: `#/fahrtenbuch?tour=${r.id}` }, 'Ins Fahrtenbuch eintragen')),
          surfacePanel(r)),
        h('div', { class: 'tour-column' }, batteryPanel(r), weatherPanel(r))),
      h('section', { class: 'nearby' }, h('h2', null, 'Touren in der Nähe'), h('ol', { class: 'tour-list' }, C.nearby(state.routes, r).map(tourRow))),
      photosHere.length > 1 && h('details', { class: 'credits' }, h('summary', null, 'Bildnachweise'),
        h('ul', null, photosHere.map((p) => h('li', null, credit(p)))))));

    let alive = true;
    state.cleanup = () => { alive = false; map?.destroy(); profile?.destroy(); };
    state.closeFull = () => map?.closeFull();
    const load = async () => {
      profileBox.replaceChildren(h('p', { class: 'small' }, 'Strecke wird geladen …'));
      try {
        const track = await loadTrack(r.id);
        if (!alive) return;
        map = EbikeMap.tour(mapBox, mapWrap, r, track, stops, toast);
        profile = EbikeProfile.interactive(profileBox, r, track, stops, (p) => map.mark(p));
        page.dataset.track = 'ready';
      } catch (_) {
        if (!alive) return;
        profileBox.replaceChildren(h('p', null, 'Karte und Höhenprofil konnten nicht geladen werden.'),
          h('button', { class: 'button', type: 'button', onclick: load }, 'Erneut laden'));
      }
    };
    await load();
  }

  /* ---------- comparison ---------- */

  function renderCompare() {
    document.title = `Vergleich – ${TITLE}`;
    const page = $('#viewPage');
    const list = Store.getCompareList().map((id) => state.byId.get(id)).filter(Boolean);
    const options = state.routes.filter((r) => !list.includes(r)).sort((a, b) => a.name.localeCompare(b.name, 'de'));
    const add = h('select', { id: 'compareAdd' }, h('option', { value: '' }, 'Tour auswählen'),
      options.map((r) => h('option', { value: r.id }, `${r.name} (${kmText(r)})`)));
    add.addEventListener('change', () => { if (add.value) { Store.toggleCompare(add.value); renderCompare(); $('#compareAdd')?.focus(); } });
    const rows = [
      ['Höhenprofil', (r) => EbikeProfile.mini(r.prof)], ['Länge', kmText, (r) => r.km], ['Anstieg', (r) => `${number(r.up)} hm`, (r) => r.up],
      ['Fahrzeit', timeText, (r) => C.rideMinutes(r)], ['Akku', (r) => `rund ${C.batteryUse(r, state.bike).percent} %`, (r) => C.energyWh(r, state.bike)],
      ['Höchster Punkt', (r) => `${number(r.top)} m`], ['Unbefestigt', (r) => `${r.surface.f + r.surface.n} %`], ['Hauptstraße', (r) => `${r.roads.haupt} %`],
      ['Start', (r) => r.start], ['Ziele', (r) => r.stops.slice(1, 5).map((s) => state.pois.get(s[0]).name).join(', ')]
    ];
    const extreme = (get, r) => {
      if (!get || list.length < 2) return null;
      const values = list.map(get);
      return get(r) === Math.min(...values) && Math.min(...values) < Math.max(...values) ? 'is-low' : null;
    };
    page.replaceChildren(h('section', { class: 'page' }, h('h1', { tabindex: '-1' }, 'Touren vergleichen'),
      h('div', { class: 'compare-bar' },
        list.length < Store.MAX_COMPARE ? h('label', null, list.length ? 'Weitere Tour' : 'Tour hinzufügen', add) : h('p', null, 'Vier Touren sind das Maximum.'),
        list.length > 0 && h('button', { class: 'link-button', type: 'button', onclick: () => { Store.clearCompare(); renderCompare(); } }, 'Vergleich leeren')),
      list.length ? h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': 'Vergleichstabelle' },
        h('table', null,
          h('thead', null, h('tr', null, h('td', null), list.map((r) => h('th', { scope: 'col' }, h('a', { href: `#/tour/${r.id}` }, r.name),
            h('button', { class: 'link-button', type: 'button', 'aria-label': `${r.name} aus dem Vergleich entfernen`, onclick: () => { Store.toggleCompare(r.id); renderCompare(); } }, 'Entfernen'))))),
          h('tbody', null, rows.map(([label, cell, value]) => h('tr', null, h('th', { scope: 'row' }, label),
            list.map((r) => h('td', { class: extreme(value, r) }, cell(r))))))))
        : h('p', null, 'Bis zu vier Touren lassen sich hier nebeneinanderstellen, mit Profil, Fahrzeit und Akkuverbrauch.'),
      list.length > 1 && h('p', { class: 'small' }, `Fett: jeweils der niedrigste Wert. Akku gerechnet mit ${state.bike.battery} Wh, ${state.bike.weight} kg und Stufe ${C.MODES[state.bike.mode].label}.`)));
  }

  /* ---------- ride log ---------- */

  function renderLog(params) {
    document.title = `Fahrtenbuch – ${TITLE}`;
    const page = $('#viewPage');
    const preset = state.byId.get(params?.get('tour')) || null;
    const sorted = [...state.routes].sort((a, b) => a.name.localeCompare(b.name, 'de'));
    const summary = h('dl', { class: 'facts' });
    const list = h('ol', { class: 'rides' });
    const field = (label, control) => h('label', null, label, control);
    const tour = h('select', { name: 'tour', required: true }, h('option', { value: '' }, 'Tour auswählen'),
      sorted.map((r) => h('option', { value: r.id, selected: r === preset }, `${r.name} (${kmText(r)})`)));
    const minutes = h('input', { type: 'number', name: 'minutes', min: '1', max: '1440', required: true, inputmode: 'numeric' });
    const battery = h('input', { type: 'number', name: 'battery', min: '0', max: '100', required: true, inputmode: 'numeric' });
    const suggest = () => {
      const r = state.byId.get(tour.value);
      if (!r) return;
      minutes.value = String(Math.round(C.rideMinutes(r, state.bike.mode) / 5) * 5);
      battery.value = String(Math.min(100, C.batteryUse(r, state.bike).percent));
    };
    tour.addEventListener('change', suggest);
    const entry = h('form', { class: 'panel log-form' }, h('h2', null, 'Fahrt eintragen'),
      field('Tour', tour),
      h('div', { class: 'log-fields' },
        field('Datum', h('input', { type: 'date', name: 'date', required: true, max: today(), value: today() })),
        field('Fahrzeit, Minuten', minutes), field('Akku verbraucht, %', battery),
        field('Bewertung', h('select', { name: 'rating' }, ['5 – hervorragend', '4 – gut', '3 – in Ordnung', '2 – mäßig', '1 – nicht noch einmal'].map((t) => h('option', { value: t[0] }, t))))),
      field('Notiz', h('textarea', { name: 'notes', rows: '3', maxlength: '4000', placeholder: 'Wetter, Wegzustand, Einkehr …' })),
      h('button', { class: 'button button-primary', type: 'submit' }, 'Fahrt speichern'));
    entry.addEventListener('submit', (e) => {
      e.preventDefault();
      const data = new FormData(entry);
      const r = state.byId.get(data.get('tour'));
      const stored = r && Store.addRideLogEntry({
        date: data.get('date'), routeId: r.id, routeName: r.name, durationMinutes: data.get('minutes'),
        batteryUsedPercent: data.get('battery'), rating: data.get('rating'), notes: data.get('notes').trim(), weather: '', surfaceCondition: ''
      });
      if (!stored) { toast('Die Fahrt konnte nicht gespeichert werden. Bitte die Eingaben prüfen.'); return; }
      entry.reset();
      tour.value = '';
      update();
      toast('Fahrt gespeichert.');
    });
    const file = h('input', { type: 'file', accept: 'application/json,.json', class: 'visually-hidden', id: 'logImport' });
    file.addEventListener('change', async () => {
      const chosen = file.files[0];
      file.value = '';
      if (!chosen) return;
      if (Store.getRideLog().length && !confirm('Der Import ersetzt das vorhandene Fahrtenbuch. Fortfahren?')) return;
      const ok = chosen.size <= 1048576 && Store.importLogJson(await chosen.text());
      toast(ok ? 'Fahrtenbuch übernommen.' : 'Diese Datei ist kein gültiges Fahrtenbuch. Es wurde nichts geändert.');
      update();
    });
    const exportButton = h('button', { class: 'button', type: 'button', onclick: () => Store.exportLogJson() }, 'Sicherung speichern');

    function update() {
      const rides = Store.getRideLog().sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
      const known = rides.map((e) => state.byId.get(e.routeId)).filter(Boolean);
      const item = (term, value) => h('div', null, h('dt', null, term), h('dd', null, value));
      const year = today().slice(0, 4);
      const kmOf = (items) => items.reduce((s, e) => s + (state.byId.get(e.routeId)?.km || 0), 0);
      summary.hidden = exportButton.hidden = !rides.length;
      summary.replaceChildren(item('Fahrten', String(rides.length)), item('Gesamt', `${number(kmOf(rides))} km`),
        item(`Im Jahr ${year}`, `${number(kmOf(rides.filter((e) => e.date.startsWith(year))))} km`), item('Anstieg', `${number(known.reduce((s, r) => s + r.up, 0))} hm`));
      list.replaceChildren(...(rides.length ? rides.map((e) => {
        const r = state.byId.get(e.routeId);
        return h('li', null, h('time', { datetime: e.date }, dateText(e.date, { day: 'numeric', month: 'short', year: 'numeric' })),
          h('div', null, h('h3', null, r ? h('a', { href: `#/tour/${r.id}` }, e.routeName) : e.routeName),
            h('p', null, [r && kmText(r), C.formatMinutes(e.durationMinutes), `${e.batteryUsedPercent} % Akku`, `Bewertung ${e.rating} von 5`].filter(Boolean).join(', ')),
            [e.weather, e.surfaceCondition].some(Boolean) && h('p', null, [e.weather, e.surfaceCondition].filter(Boolean).join(', ')),
            e.notes && h('p', { class: 'ride-note' }, e.notes)),
          h('button', { class: 'link-button', type: 'button', 'aria-label': `Fahrt ${e.routeName} vom ${dateText(e.date)} löschen`, onclick: () => {
            if (confirm('Diese Fahrt löschen?')) { Store.deleteRideLogEntry(e.id); update(); }
          } }, 'Löschen'));
      }) : [h('li', { class: 'empty' }, 'Noch keine Fahrt eingetragen.')]));
    }
    page.replaceChildren(h('section', { class: 'page' }, h('h1', { tabindex: '-1' }, 'Fahrtenbuch'), summary,
      h('div', { class: 'log-layout' }, entry, h('section', null, h('h2', null, 'Gefahrene Touren'), list,
        h('div', { class: 'actions' }, exportButton, file, h('label', { class: 'button', for: 'logImport' }, 'Sicherung einlesen')),
        h('p', { class: 'small' }, 'Das Fahrtenbuch liegt nur in diesem Browser. Wer Browserdaten löscht, verliert es ohne Sicherung.')))));
    if (preset) suggest();
    update();
  }

  /* ---------- navigation ---------- */

  function updateCounts() {
    for (const [name, count] of [['favorites', Store.getFavorites().filter((id) => state.byId.has(id)).length], ['compare', Store.getCompareList().filter((id) => state.byId.has(id)).length]]) {
      const badge = $(`[data-count="${name}"]`);
      badge.hidden = !count;
      badge.textContent = String(count);
    }
  }

  function navigate() {
    const [path, query] = (location.hash.slice(1) || '/ebike').split('?');
    const previous = state.view;
    if (previous === 'list' || previous === 'saved') state.listScroll = state.scrollY || 0;
    state.cleanup?.();
    state.cleanup = null;
    state.closeFull = () => state.map?.closeFull();
    state.map?.closeFull();
    if (dialog.open) dialog.close();
    const tourId = path.startsWith('/tour/') ? path.slice(6) : null;
    const view = tourId !== null ? 'tour' : { '/merkliste': 'saved', '/vergleich': 'compare', '/fahrtenbuch': 'log', '/sport': 'log' }[path] || 'list';
    state.view = view;
    const isList = view === 'list' || view === 'saved';
    $('#viewList').hidden = !isList;
    $('#viewPage').hidden = isList;
    delete $('#viewPage').dataset.track;
    $('#viewPage').replaceChildren();
    document.querySelectorAll('[data-nav]').forEach((a) => {
      if (a.dataset.nav === view || (view === 'tour' && a.dataset.nav === 'list')) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    if (isList) {
      const saved = view === 'saved';
      document.title = saved ? `Merkliste – ${TITLE}` : `${TITLE} – domse.dev`;
      $('#listTitle').textContent = saved ? 'Merkliste' : TITLE;
      $('#listLead').textContent = saved ? 'Gemerkte Touren in diesem Browser.' : state.lead;
      state.lastList = saved ? '#/merkliste' : '#/ebike';
      if (previous !== view && previous !== 'tour') state.shown = PAGE;
      renderList();
      ensureMap();
    } else if (view === 'tour') renderTour(tourId);
    else if (view === 'compare') renderCompare();
    else renderLog(new URLSearchParams(query || ''));
    window.scrollTo(0, isList && previous === 'tour' ? state.listScroll : 0);
    if (previous && !isList) $('#viewPage h1')?.focus({ preventScroll: true });
    document.body.dataset.view = view;
  }

  async function start() {
    const notice = $('#notice');
    notice.replaceChildren('Touren werden geladen …');
    try {
      const data = await getJson(`catalog/routes.json?v=${VERSION}`);
      if (!C.validateCatalog(data)) throw new Error('Ungültiger Katalog');
      data.pois.forEach((p) => state.pois.set(p.id, p));
      state.routes = data.routes;
      data.routes.forEach((r) => { state.byId.set(r.id, r); state.text.set(r.id, C.searchText(r, state.pois)); });
    } catch (error) {
      document.body.dataset.status = 'error';
      notice.replaceChildren('Die Touren konnten nicht geladen werden. ', h('button', { class: 'button', type: 'button', onclick: start }, 'Erneut laden'));
      return;
    }
    state.lead = `${state.routes.length} Rundtouren mit zusammen ${number(state.routes.reduce((s, r) => s + r.km, 0))} km, vom flachen Weserradweg bis auf Deister, Ith und Süntel.`;
    notice.hidden = true;
    setupList();
    readFilters();
    updateCounts();
    Store.subscribe('favorites', updateCounts);
    Store.subscribe('compare', updateCounts);
    addEventListener('scroll', () => { if (state.view === 'list' || state.view === 'saved') state.scrollY = scrollY; }, { passive: true });
    addEventListener('hashchange', navigate);
    addEventListener('keydown', (e) => { if (e.key === 'Escape') state.closeFull?.(); });
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    navigate();
    document.body.dataset.status = 'ready';
  }
  start();
})();
