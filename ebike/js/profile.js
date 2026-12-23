/** Elevation profiles as SVG: a small silhouette for lists and an interactive one for the tour page. */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const C = window.EbikeCore;
  const el = (name, attrs = {}, text) => {
    const node = document.createElementNS(NS, name);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const km = (metres) => (metres / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1, minimumFractionDigits: 1 });

  /** Silhouettes share one height scale (400 m) so that flat tours also look flat. */
  function mini(prof) {
    const svg = el('svg', { viewBox: '0 0 100 30', preserveAspectRatio: 'none', class: 'mini-profile', 'aria-hidden': 'true' });
    const low = Math.min(...prof);
    const y = (h) => 28 - Math.min(26, ((h - low) / 400) * 26);
    const points = prof.map((h, i) => `${((i / (prof.length - 1)) * 100).toFixed(1)} ${y(h).toFixed(1)}`);
    svg.append(el('path', { d: `M0 30L${points.join('L')}L100 30Z` }));
    return svg;
  }

  function step(range, target, choices) {
    return choices.find((c) => range / c <= target) || choices[choices.length - 1];
  }

  /** Draws into `host`, calls onMove(point | null) with the position under the pointer or keyboard cursor. */
  function interactive(host, route, track, stops, onMove) {
    const cum = C.cumulative(track.c, route.km);
    const total = cum[cum.length - 1];
    const heights = track.c.map((p) => p[2]);
    const low = Math.min(...heights);
    const high = Math.max(...heights);
    const readout = document.createElement('p');
    readout.className = 'profile-readout';
    const holder = document.createElement('div');
    holder.className = 'profile-chart';
    holder.tabIndex = 0;
    holder.setAttribute('role', 'slider');
    holder.setAttribute('aria-label', 'Position im Höhenprofil');
    holder.setAttribute('aria-valuemin', '0');
    holder.setAttribute('aria-valuemax', String(Math.round(total)));
    host.replaceChildren(readout, holder);

    let at = null;
    let view = null;
    const idle = () => {
      readout.textContent = `Tiefster Punkt ${low} m, höchster Punkt ${route.top} m. Im Profil entlangfahren, um die Stelle auf der Karte zu sehen.`;
    };
    const surfaceAt = (metres) => {
      let kind = track.s[0]?.[1] || 'a';
      for (const s of track.s) { if (s[0] <= metres) kind = s[1]; else break; }
      return kind;
    };

    function draw() {
      const width = Math.max(260, Math.round(holder.clientWidth));
      const height = width < 560 ? 190 : 230;
      const pad = { l: 44, r: 12, t: 26, b: 44 };
      const w = width - pad.l - pad.r;
      const h = height - pad.t - pad.b;
      const range = Math.max(120, high - low);
      const gap = step(range, 4, [25, 50, 100, 200]);
      const base = Math.floor(low / gap) * gap;
      const top = Math.max(base + range, high + gap * 0.15);
      const x = (d) => pad.l + (d / total) * w;
      const y = (v) => pad.t + h - ((v - base) / (top - base)) * h;
      const svg = el('svg', { viewBox: `0 0 ${width} ${height}`, width, height, 'aria-hidden': 'true' });
      for (let v = base; v <= top; v += gap) {
        svg.append(el('line', { class: 'grid', x1: pad.l, x2: width - pad.r, y1: y(v), y2: y(v) }));
        svg.append(el('text', { class: 'tick', x: pad.l - 8, y: y(v) + 4, 'text-anchor': 'end' }, `${v} m`));
      }
      const line = track.c.map((p, i) => `${x(cum[i]).toFixed(1)} ${y(p[2]).toFixed(1)}`).join('L');
      svg.append(el('path', { class: 'area', d: `M${pad.l} ${pad.t + h}L${line}L${pad.l + w} ${pad.t + h}Z` }));
      svg.append(el('path', { class: 'ridge', d: `M${line}` }));
      track.s.forEach((s, i) => {
        const from = Math.min(total, s[0]);
        const to = i + 1 < track.s.length ? Math.min(total, track.s[i + 1][0]) : total;
        if (to > from) svg.append(el('rect', { class: `surface-${s[1]}`, x: x(from).toFixed(1), y: pad.t + h + 3, width: Math.max(0.5, x(to) - x(from)).toFixed(1), height: 8 }));
      });
      const kmGap = step(total / 1000, width < 560 ? 5 : 9, [1, 2, 5, 10, 20]);
      for (let k = 0; k * 1000 <= total; k += kmGap) {
        const last = (k + kmGap) * 1000 > total;
        svg.append(el('text', { class: 'tick', x: x(k * 1000), y: height - 12, 'text-anchor': k ? (last && x(k * 1000) > width - 40 ? 'end' : 'middle') : 'start' }, last || !k ? `${k} km` : String(k)));
      }
      let previous = -100;
      stops.forEach((s, i) => {
        const sx = x(Math.min(total, s.km * 1000));
        if (sx - previous < 20) return;
        previous = sx;
        const sy = y(C.pointAt(track.c, cum, s.km * 1000)[2]);
        svg.append(el('line', { class: 'stop-line', x1: sx, x2: sx, y1: 18, y2: sy }));
        svg.append(el('text', { class: 'stop-number', x: sx, y: 13, 'text-anchor': i ? 'middle' : 'start' }, String(i + 1)));
      });
      const cursor = el('g', { class: 'cursor', visibility: 'hidden' });
      cursor.append(el('line', { y1: pad.t, y2: pad.t + h + 11 }), el('circle', { r: 5.5 }));
      svg.append(cursor);
      holder.replaceChildren(svg);
      view = { x, y, w, left: pad.l, cursor };
      if (at !== null) move(at);
    }

    function move(metres) {
      at = Math.min(total, Math.max(0, metres));
      const p = C.pointAt(track.c, cum, at);
      const g = C.gradientAt(track.c, cum, at);
      const sx = view.x(at);
      view.cursor.setAttribute('visibility', 'visible');
      view.cursor.firstChild.setAttribute('x1', sx);
      view.cursor.firstChild.setAttribute('x2', sx);
      view.cursor.lastChild.setAttribute('cx', sx);
      view.cursor.lastChild.setAttribute('cy', view.y(p[2]));
      const slope = Math.abs(g) < 1 ? 'eben' : `${g > 0 ? 'bergauf' : 'bergab'} ${Math.abs(Math.round(g))} %`;
      const text = `km ${km(at)}, ${Math.round(p[2])} m hoch, ${slope}, ${C.SURFACES[surfaceAt(at)]}`;
      readout.textContent = text;
      holder.setAttribute('aria-valuenow', String(Math.round(at)));
      holder.setAttribute('aria-valuetext', text);
      onMove(p);
    }
    function clear() {
      at = null;
      view.cursor.setAttribute('visibility', 'hidden');
      holder.setAttribute('aria-valuenow', '0');
      holder.setAttribute('aria-valuetext', 'Start');
      idle();
      onMove(null);
    }
    const fromEvent = (e) => move(((e.clientX - holder.getBoundingClientRect().left - view.left) / view.w) * total);
    holder.addEventListener('pointermove', fromEvent);
    holder.addEventListener('pointerdown', fromEvent);
    holder.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && document.activeElement !== holder) clear(); });
    holder.addEventListener('blur', clear);
    holder.addEventListener('keydown', (e) => {
      const jump = { ArrowRight: 200, ArrowUp: 200, ArrowLeft: -200, ArrowDown: -200, PageUp: 2000, PageDown: -2000 }[e.key];
      if (jump) move((at || 0) + jump);
      else if (e.key === 'Home') move(0);
      else if (e.key === 'End') move(total);
      else return;
      e.preventDefault();
    });
    const observer = new ResizeObserver(() => { if (holder.isConnected && holder.clientWidth) draw(); });
    draw();
    clear();
    observer.observe(holder);
    return { move, destroy: () => observer.disconnect() };
  }

  window.EbikeProfile = { mini, interactive };
})();
