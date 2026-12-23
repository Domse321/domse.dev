/** Leaflet wrappers for the overview map and the single tour map. */
(function () {
  'use strict';
  const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';
  const flip = (line) => line.map((p) => [p[1], p[0]]);
  const colour = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  const ICONS = {
    locate: 'M12 2v4M12 18v4M2 12h4M18 12h4M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z',
    full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
    close: 'M5 5l14 14M19 5L5 19'
  };
  function setIcon(button, name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    button.replaceChildren(svg);
  }

  function control(className, buttons) {
    const Control = L.Control.extend({
      options: { position: 'topright' },
      onAdd() {
        const box = L.DomUtil.create('div', `leaflet-bar ${className}`);
        for (const b of buttons) {
          const el = document.createElement('button');
          el.type = 'button';
          el.dataset.act = b.act;
          if (b.label) el.textContent = b.label; else setIcon(el, b.act);
          el.setAttribute('aria-label', b.title);
          el.title = b.title;
          el.addEventListener('click', () => b.run(el));
          box.append(el);
        }
        L.DomEvent.disableClickPropagation(box);
        L.DomEvent.disableScrollPropagation(box);
        return box;
      }
    });
    return new Control();
  }

  function create(container, options) {
    const map = L.map(container, {
      zoomControl: false, scrollWheelZoom: false, minZoom: 7, maxZoom: 18, zoomSnap: 0.5,
      zoomAnimation: !still(), fadeAnimation: !still(), preferCanvas: true, ...options
    });
    map.attributionControl.setPrefix(false);
    L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(map);
    L.control.zoom({ position: 'topright', zoomInTitle: 'Karte vergrößern', zoomOutTitle: 'Karte verkleinern' }).addTo(map);
    // The wheel zooms only after the map was used, so scrolling the page never gets stuck on it.
    map.on('click dragstart focus', () => map.scrollWheelZoom.enable());
    container.addEventListener('mouseleave', () => map.scrollWheelZoom.disable());
    const observer = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    observer.observe(container);
    return { map, observer };
  }

  function toggleFullscreen(wrapper, map, button) {
    const on = wrapper.classList.toggle('is-full');
    document.body.classList.toggle('no-scroll', on);
    setIcon(button, on ? 'close' : 'full');
    button.setAttribute('aria-label', on ? 'Vollbild beenden' : 'Karte im Vollbild');
    button.title = button.getAttribute('aria-label');
    map.invalidateSize({ animate: false });
    if (on) map.scrollWheelZoom.enable();
  }

  /** All tours at once. onPick(id | null) is called when a line is chosen. */
  function overview(container, wrapper, routes, onPick) {
    const renderer = L.canvas({ tolerance: 9, padding: 0.3 });
    const { map } = create(container, { renderer });
    const lines = new Map();
    const group = L.featureGroup().addTo(map);
    let active = null;
    let picked = null;
    let shown = routes.map((r) => r.id);

    const normal = () => ({ color: colour('--sign'), weight: 3, opacity: 0.62 });
    const strong = () => ({ color: colour('--route'), weight: 5, opacity: 1 });
    for (const r of routes) {
      const line = L.polyline(flip(r.line), { ...normal(), renderer, smoothFactor: 1.2 });
      line.on('mouseover', () => highlight(r.id));
      line.on('mouseout', () => highlight(picked));
      line.on('click', (e) => { L.DomEvent.stopPropagation(e); pick(r.id); });
      line.bindTooltip(document.createTextNode(r.name), { sticky: true });
      lines.set(r.id, line);
      group.addLayer(line);
    }
    const start = L.circleMarker([0, 0], { radius: 6, weight: 3, renderer, interactive: false });
    const full = control('map-tools', [
      { act: 'fit', label: 'Alle', title: 'Alle gezeigten Touren in den Ausschnitt holen', run: () => fit() },
      { act: 'full', title: 'Karte im Vollbild', run: (b) => toggleFullscreen(wrapper, map, b) }
    ]).addTo(map);

    function highlight(id) {
      if (active === id) return;
      if (active && lines.has(active)) lines.get(active).setStyle(normal());
      active = id;
      start.remove();
      if (!id || !group.hasLayer(lines.get(id))) return;
      const line = lines.get(id);
      line.setStyle(strong()).bringToFront();
      start.setLatLng(line.getLatLngs()[0]).setStyle({ color: colour('--route'), fillColor: '#fff', fillOpacity: 1 }).addTo(map);
    }
    function pick(id) {
      picked = id;
      highlight(id);
      onPick(id);
    }
    function fit() {
      const bounds = L.latLngBounds([]);
      shown.forEach((id) => bounds.extend(lines.get(id).getBounds()));
      if (bounds.isValid()) map.fitBounds(bounds, { padding: [22, 22], animate: false });
    }
    map.on('click', () => pick(null));
    new MutationObserver(() => {
      lines.forEach((line) => line.setStyle(normal()));
      const id = active; active = null; highlight(id);
    }).observe(document.documentElement, { attributeFilter: ['data-theme'] });

    return {
      map, highlight, pick, fit,
      show(ids) {
        const same = ids.length === shown.length && ids.every((id) => shown.includes(id));
        shown = ids;
        const set = new Set(ids);
        lines.forEach((line, id) => { if (set.has(id)) group.addLayer(line); else group.removeLayer(line); });
        if (picked && !set.has(picked)) pick(null);
        if (!same || !map._loaded) fit();
      },
      closeFull() {
        if (wrapper.classList.contains('is-full')) toggleFullscreen(wrapper, map, full.getContainer().querySelector('[data-act="full"]'));
      }
    };
  }

  /** One tour with numbered stops, a movable position marker and optional own location. */
  function tour(container, wrapper, route, track, stops, notify) {
    const { map, observer } = create(container, {});
    const latlngs = flip(track.c);
    const casing = L.polyline(latlngs, { color: colour('--casing'), weight: 9, opacity: 0.85, interactive: false }).addTo(map);
    const line = L.polyline(latlngs, { color: colour('--route'), weight: 4.5, opacity: 1, interactive: false }).addTo(map);
    stops.forEach((s, i) => {
      L.marker([s.poi.lat, s.poi.lon], {
        icon: L.divIcon({ className: 'stop-pin', html: `<span>${i + 1}</span>`, iconSize: [28, 28] }),
        title: s.poi.name, alt: s.poi.name, keyboard: false
      }).bindTooltip(document.createTextNode(s.poi.name), { direction: 'top', offset: [0, -14] }).addTo(map);
    });
    const position = L.circleMarker(latlngs[0], { radius: 7, weight: 3, color: '#14211b', fillColor: '#fff', fillOpacity: 1, interactive: false });

    let watch = null;
    let me = null;
    let accuracy = null;
    const stopWatch = (button) => {
      if (watch !== null) navigator.geolocation.clearWatch(watch);
      watch = null;
      me?.remove(); accuracy?.remove(); me = null; accuracy = null;
      button?.setAttribute('aria-pressed', 'false');
    };
    const locate = (button) => {
      if (watch !== null) { stopWatch(button); return; }
      if (!navigator.geolocation) { notify('Der Standort ist in diesem Browser nicht verfügbar.'); return; }
      button.setAttribute('aria-pressed', 'true');
      watch = navigator.geolocation.watchPosition((p) => {
        const at = [p.coords.latitude, p.coords.longitude];
        if (!me) {
          accuracy = L.circle(at, { radius: p.coords.accuracy, weight: 1, color: '#2f6f9f', fillOpacity: 0.12, interactive: false }).addTo(map);
          me = L.circleMarker(at, { radius: 8, weight: 3, color: '#fff', fillColor: '#2f6f9f', fillOpacity: 1, interactive: false }).addTo(map);
          if (line.getBounds().pad(0.6).contains(at)) map.setView(at, Math.max(map.getZoom(), 15));
          else { map.fitBounds(line.getBounds().extend(at), { padding: [28, 28] }); }
        }
        me.setLatLng(at);
        accuracy.setLatLng(at).setRadius(p.coords.accuracy);
      }, (e) => {
        stopWatch(button);
        notify(e.code === 1 ? 'Der Zugriff auf den Standort ist nicht erlaubt.' : 'Der Standort konnte nicht bestimmt werden.');
      }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    };

    const fit = () => map.fitBounds(line.getBounds(), { paddingTopLeft: [24, 24], paddingBottomRight: [66, 34], animate: false });
    const tools = control('map-tools', [
      { act: 'fit', label: 'Tour', title: 'Ganze Tour zeigen', run: fit },
      { act: 'locate', title: 'Meinen Standort zeigen', run: locate },
      { act: 'full', title: 'Karte im Vollbild', run: (b) => toggleFullscreen(wrapper, map, b) }
    ]).addTo(map);
    fit();

    const theme = new MutationObserver(() => { line.setStyle({ color: colour('--route') }); casing.setStyle({ color: colour('--casing') }); });
    theme.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    const button = (act) => tools.getContainer().querySelector(`[data-act="${act}"]`);
    return {
      map,
      mark(point) {
        if (!point) { position.remove(); return; }
        position.setLatLng([point[1], point[0]]).addTo(map).bringToFront();
      },
      focus(poi) { map.setView([poi.lat, poi.lon], 15); },
      closeFull() { if (wrapper.classList.contains('is-full')) toggleFullscreen(wrapper, map, button('full')); },
      destroy() {
        stopWatch(); theme.disconnect(); observer.disconnect();
        document.body.classList.remove('no-scroll');
        casing.remove(); map.remove();
      }
    };
  }

  window.EbikeMap = { overview, tour };
})();
