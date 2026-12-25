/* Leaflet route map, numbered pins, mobile card carousel, and desktop dock. */
import { $, h, icon, fill, setText, setHidden, externalLink, reconcile } from './dom.js';
import {
  S, ui, hooks, effect, untrack, batch, showToast,
  city, activeDayIdx, day, dayStops, activeFilter, shownStops, hasCoords, stopKey,
} from './store.js';
import {
  safeHttpsUrl, buildAppleMapsUrl, buildGoogleDirectionsUrl, placeUrl, cleanQuickTip, detailsFor,
  distanceMeters, formatDistance,
  dayParts, tagIcon, tagTone, tierClass, timeParts, hopMode, ratingValue, plural,
} from './format.js';
import { stopSignature } from './timeline.js';

export const mapState = {
  map: null,
  tileLayer: null,
  tileErrors: 0,
  fallback: false,
  markers: null,
  routes: null,
  userMarker: null,
  byKey: new Map(),
  coords: [],
  viewId: '',
  fittedId: '',
};

function createTileLayer(useFallback) {
  if (useFallback) {
    return window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
      className: 'tiles-fallback',
    });
  }
  return window.L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    attribution: '&copy; Esri',
    className: 'tiles-map',
  });
}

function mountTiles() {
  const m = mapState.map;
  if (!m) return;
  if (mapState.tileLayer) m.removeLayer(mapState.tileLayer);
  mapState.tileErrors = 0;
  const layer = createTileLayer(mapState.fallback);
  layer.on('tileerror', () => {
    mapState.tileErrors += 1;
    if (!mapState.fallback && mapState.tileErrors >= 3) {
      mapState.fallback = true;
      mountTiles();
    }
  });
  layer.addTo(m);
  mapState.tileLayer = layer;
}

export function fitMapToBounds() {
  const m = mapState.map;
  if (!m || !mapState.coords.length) return;
  const container = $('map');
  if (!container || container.offsetWidth === 0 || container.offsetHeight === 0) return;
  const wide = S.wide.peek();
  const leftPad = wide && S.detailKey.peek() ? 430 : (wide ? 48 : 36);
  const pad = wide ? { paddingTopLeft: [leftPad, 76], paddingBottomRight: [48, 96] } : { paddingTopLeft: [36, 76], paddingBottomRight: [36, 210] };
  if (mapState.coords.length === 1) m.setView(mapState.coords[0], 15);
  else m.fitBounds(mapState.coords, Object.assign({ maxZoom: 15 }, pad));
  mapState.fittedId = mapState.viewId;
}

export function zoomMap(delta) {
  const m = mapState.map;
  if (!m) return;
  m.setZoom(m.getZoom() + delta);
}

function pinIcon(num, tc, tone) {
  const pin = h('div', { class: `cf-pin tier-${tc}${tone ? ` pin-tone-${tone}` : ''}` }, h('span', { class: 'cf-pin-head' }, h('span', { class: 'cf-pin-num' }, String(num))));
  return window.L.divIcon({ className: 'cf-pin-host', html: pin, iconSize: [34, 42], iconAnchor: [17, 40] });
}

function chevronIcon(deg, mode) {
  const el = h('div', { class: `route-chevron mode-${mode}`, style: `transform:rotate(${Math.round(deg)}deg)` }, '›');
  return window.L.divIcon({ className: 'route-chevron-host', html: el, iconSize: [18, 18], iconAnchor: [9, 9] });
}

export function viewMap() {
  const mapEl = $('map');
  const fallback = $('map-fallback');
  const unmappedEl = $('map-unmapped');

  // Create the Leaflet map the first time its pane is on screen.
  effect(() => {
    const visible = S.wide() || S.tab() === 'map';
    if (!visible) return;
    if (typeof window.L === 'undefined') {
      setText(fallback, 'Map tiles could not load. Apple and Google Maps links still work.');
      setHidden(fallback, false);
      return;
    }
    requestAnimationFrame(() => {
      if (!mapState.map) {
        if (!mapEl.offsetWidth || !mapEl.offsetHeight) return;
        const c = city.peek();
        const pts = c ? (c.days || []).flatMap((dd) => dd.stops || []).filter(hasCoords) : [];
        const initCenter = pts.length
          ? [pts.reduce((a, s) => a + s.lat, 0) / pts.length, pts.reduce((a, s) => a + s.lng, 0) / pts.length]
          : [35.6812, 139.7671];
        const m = window.L.map(mapEl, { zoomControl: false, attributionControl: false }).setView(initCenter, 12);
        window.L.control.attribution({ position: 'bottomright', prefix: false }).addTo(m);
        mapState.map = m;
        mapState.routes = window.L.layerGroup().addTo(m);
        mapState.markers = window.L.layerGroup().addTo(m);
        mountTiles();
        S.mapReady.set(true);
      } else {
        mapState.map.invalidateSize();
        if (mapState.fittedId !== mapState.viewId) fitMapToBounds();
      }
    });
  });

  // Pins and route lines: rebuilt when the stops on screen change, not on selection.
  effect(() => {
    if (!S.mapReady()) return;
    const c = city();
    const d = day();
    const all = dayStops();
    const shown = shownStops();
    const filter = activeFilter();
    const m = mapState.map;
    mapState.markers.clearLayers();
    mapState.routes.clearLayers();
    mapState.byKey.clear();
    mapState.coords = [];
    setText($('map-title'), d ? `${dayParts(d.label, activeDayIdx.peek()).subtitle || dayParts(d.label, 0).shortLabel}` : 'Route');
    if (!c || !d) {
      setText(fallback, 'No trip loaded yet.');
      setHidden(fallback, false);
      setHidden(unmappedEl, true);
      S.markersVersion.update((v) => v + 1);
      return;
    }
    const mapped = shown.filter(hasCoords);
    const missingCount = shown.length - mapped.length;
    if (unmappedEl) {
      setText(unmappedEl, missingCount > 0 && mapped.length > 0 ? `${plural(missingCount, 'stop')} without pin` : '');
      setHidden(unmappedEl, !(missingCount > 0 && mapped.length > 0));
    }
    mapped.forEach((stop) => {
      const key = stopKey(c.name, d.label, stop);
      const idx = all.indexOf(stop);
      const num = idx >= 0 ? idx + 1 : 1;
      const marker = window.L.marker([stop.lat, stop.lng], {
        icon: pinIcon(num, tierClass(stop.tier), tagTone(stop.tag)),
        zIndexOffset: num,
        title: stop.name,
        riseOnHover: true,
      });
      marker.on('click', () => {
        hooks.actions.selectStop(key, 'map');
        if (S.wide.peek() && S.detailKey.peek()) S.detailKey.set(key);
      });
      marker.addTo(mapState.markers);
      mapState.byKey.set(key, { marker, stop, num });
      mapState.coords.push([stop.lat, stop.lng]);
    });
    for (let i = 0; i < mapped.length - 1; i += 1) {
      const a = mapped[i];
      const b = mapped[i + 1];
      const mode = hopMode(a.transitNext || '');
      const pts = [[a.lat, a.lng], [b.lat, b.lng]];
      window.L.polyline(pts, { className: 'route-casing', weight: 9, lineCap: 'round', lineJoin: 'round' }).addTo(mapState.routes);
      const line = window.L.polyline(pts, {
        className: `route-line mode-${mode}`,
        weight: mode === 'walk' ? 4.5 : 4,
        dashArray: mode === 'walk' ? '1 9' : null,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(mapState.routes);
      if (a.transitNext) {
        const tipEl = h('span', null, `${a.name.split(':')[0]} → ${b.name.split(':')[0]}: ${a.transitNext}`);
        line.bindTooltip(tipEl, { sticky: true, direction: 'top', className: 'route-leg-tip' });
      }
      const midLat = (a.lat + b.lat) / 2;
      const midLng = (a.lng + b.lng) / 2;
      const dLat = b.lat - a.lat;
      const dLng = (b.lng - a.lng) * Math.cos((midLat * Math.PI) / 180);
      if (Math.hypot(dLat, dLng) > 0.0004) {
        const deg = (Math.atan2(-dLat, dLng) * 180) / Math.PI;
        window.L.marker([midLat, midLng], { icon: chevronIcon(deg, mode), interactive: false }).addTo(mapState.routes);
      }
    }
    setText(fallback, 'None of today’s stops have map pins yet.');
    setHidden(fallback, mapped.length > 0);
    mapState.viewId = `${c.name}|${d.label}|${filter}`;
    if (mapState.fittedId !== mapState.viewId && m) {
      requestAnimationFrame(() => {
        m.invalidateSize();
        fitMapToBounds();
      });
    }
    S.markersVersion.update((v) => v + 1);
  });

  // Live GPS pulsing blue dot + map legend + locate button
  const mapPane = $('map-pane');
  if (mapPane && !mapPane.querySelector('.map-gps-btn')) {
    const gpsBtn = h('button', {
      class: 'map-gps-btn',
      type: 'button',
      title: 'Show my GPS location',
      'aria-label': 'Show my GPS location',
      onClick: () => {
        if (!navigator.geolocation) {
          showToast('GPS not available on this device', 'err');
          return;
        }
        gpsBtn.classList.add('is-locating');
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            gpsBtn.classList.remove('is-locating');
            const lat = pos.coords.latitude;
            const lng = pos.coords.longitude;
            S.userPos.set({ lat, lng, acc: pos.coords.accuracy || 0 });
            if (mapState.map) mapState.map.flyTo([lat, lng], Math.max(mapState.map.getZoom(), 15), { duration: 0.55 });
            showToast('GPS location updated', 'ok');
          },
          () => {
            gpsBtn.classList.remove('is-locating');
            showToast('Could not read GPS location', 'err');
          },
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
        );
      },
    }, icon('compass'));
    const legend = h('div', { class: 'map-legend', 'aria-hidden': 'true' },
      h('span', { class: 'ml-item' }, h('i', { class: 'ml-dot tone-hike' }), 'Hike'),
      h('span', { class: 'ml-item' }, h('i', { class: 'ml-dot tone-food' }), 'Food'),
      h('span', { class: 'ml-item' }, h('i', { class: 'ml-dot tone-coffee' }), 'Coffee'),
      h('span', { class: 'ml-item' }, h('i', { class: 'ml-dot tone-base' }), 'Base'));
    mapPane.append(gpsBtn, legend);
  }

  effect(() => {
    const pos = S.userPos();
    if (!S.mapReady() || !mapState.map) return;
    if (mapState.userMarker) {
      mapState.map.removeLayer(mapState.userMarker);
      mapState.userMarker = null;
    }
    if (!pos) return;
    const dot = window.L.divIcon({
      className: 'user-gps-host',
      html: '<span class="user-gps-dot"></span>',
      iconSize: [20, 20],
      iconAnchor: [10, 10],
    });
    mapState.userMarker = window.L.marker([pos.lat, pos.lng], { icon: dot, zIndexOffset: 3000, interactive: false }).addTo(mapState.map);
  });

  // Selection only restyles pins.
  effect(() => {
    S.markersVersion();
    const sel = S.selectedKey();
    mapState.byKey.forEach((entry, key) => {
      const el = entry.marker.getElement();
      const on = key === sel;
      if (el) el.classList.toggle('is-selected', on);
      entry.marker.setZIndexOffset(on ? 2000 : entry.num);
    });
  });

  // Explicit focus requests pan and zoom; carousel swipes just pan.
  let handledFocus = 0;
  effect(() => {
    const f = S.mapFocus();
    S.markersVersion();
    if (!f || f.n === handledFocus || !S.mapReady()) return;
    const entry = mapState.byKey.get(f.key);
    if (!entry) return;
    handledFocus = f.n;
    requestAnimationFrame(() => {
      const m = mapState.map;
      m.invalidateSize();
      const zoom = f.zoom ? Math.max(m.getZoom(), 15) : m.getZoom();
      let target = [entry.stop.lat, entry.stop.lng];
      if (S.wide.peek() && S.detailKey.peek()) {
        const pt = m.project(target, zoom);
        pt.x -= 200;
        const shifted = m.unproject(pt, zoom);
        target = [shifted.lat, shifted.lng];
      }
      const size = m.getSize();
      if (S.reducedMotion.peek() || !size.x || !size.y) m.setView(target, zoom, { animate: false });
      else m.flyTo(target, zoom, { duration: 0.55 });
    });
  });
}

function stopCardMini(stop, cityName) {
  const details = detailsFor(stop, cityName);
  const photo = details.photos[0];
  const t = timeParts(stop.time);
  return {
    photo,
    t,
    tip: cleanQuickTip(stop.quickTip),
    rating: details.google ? ratingValue(details.google.ratingText) : null,
  };
}

export function viewMapCards() {
  const carousel = $('map-carousel');
  let programmatic = false;
  let settleTimer = null;

  effect(() => {
    const c = city();
    const d = day();
    const all = dayStops();
    const mapped = shownStops().filter(hasCoords);
    const pos = S.userPos();
    if (!c || !d) {
      reconcile(carousel, [], () => '', () => null, () => {});
      return;
    }
    reconcile(
      carousel,
      mapped,
      (stop) => stopKey(c.name, d.label, stop),
      (stop, key) => {
        const node = h('article', { class: 'map-card', dataset: { key } });
        node.addEventListener('click', (e) => {
          if (e.target.closest('a, button')) return;
          batch(() => {
            hooks.actions.selectStop(key, 'carousel');
            S.mapFocus.set({ key, zoom: true, n: (ui.focusSeq += 1) });
          });
        });
        return { node, sig: '' };
      },
      (rec, stop) => {
        const idx = all.indexOf(stop);
        const key = stopKey(c.name, d.label, stop);
        const distM = pos ? distanceMeters(pos.lat, pos.lng, stop.lat, stop.lng) : null;
        const distLabel = Number.isFinite(distM) && distM < 50000 ? `${formatDistance(distM)} away` : '';
        const sig = `${stopSignature(stop)}|${idx}|${distLabel}`;
        if (sig === rec.sig) return;
        rec.sig = sig;
        const mini = stopCardMini(stop, c.name);
        rec.node.className = `map-card tier-${tierClass(stop.tier)}`;
        fill(rec.node,
          h('div', { class: `map-card-media tone-${tagTone(stop.tag)}` + (mini.photo ? '' : ' is-empty') },
            mini.photo ? h('img', { src: mini.photo.url, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : icon(tagIcon(stop.tag)),
            h('span', { class: 'map-card-num' }, String(idx + 1))),
          h('div', { class: 'map-card-text' },
            h('span', { class: 'map-card-time' }, mini.t.start, mini.t.end ? `–${mini.t.end}` : '',
              mini.rating ? h('span', { class: 'map-card-rating' }, icon('star'), mini.rating.toFixed(1)) : null,
              distLabel ? h('span', { class: 'map-card-dist' }, distLabel) : null),
            h('strong', { class: 'map-card-name' }, stop.name),
            mini.tip ? h('span', { class: 'map-card-tip' }, mini.tip) : null),
          h('div', { class: 'map-card-actions' },
            h('button', { class: 'map-card-open', type: 'button', 'aria-label': `Open ${stop.name} details`, onClick: () => hooks.actions.openStop(key) }, 'Details'),
            externalLink('map-card-apple', safeHttpsUrl(stop.appleMapsUrl) || buildAppleMapsUrl(stop.name, c.name, stop.lat, stop.lng), [icon('nav')]),
            externalLink('map-card-go', buildGoogleDirectionsUrl(null, stop, c.name, ''), [icon('directions')])));
        rec.node.querySelector('.map-card-apple').setAttribute('aria-label', `Open ${stop.name} in Apple Maps`);
        rec.node.querySelector('.map-card-go').setAttribute('aria-label', `Directions to ${stop.name}`);
      }
    );
  });

  // Highlight and scroll to the selected card when selection came from elsewhere.
  effect(() => {
    const sel = S.selectedKey();
    S.markersVersion();
    let target = null;
    const kids = Array.from(carousel.children);
    kids.forEach((node, idx) => {
      const on = sel ? node.dataset.key === sel : idx === 0;
      node.classList.toggle('is-active', on);
      if (on && sel) target = node;
    });
    if (target && ui.selectSource !== 'carousel' && carousel.offsetParent) {
      programmatic = true;
      const left = target.offsetLeft - (carousel.clientWidth - target.offsetWidth) / 2;
      carousel.scrollTo({ left, behavior: S.reducedMotion.peek() ? 'auto' : 'smooth' });
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        programmatic = false;
      }, 600);
    }
  });

  const pickCentered = () => {
    if (programmatic) return;
    const mid = carousel.scrollLeft + carousel.clientWidth / 2;
    let best = null;
    let bestDist = Infinity;
    Array.from(carousel.children).forEach((node) => {
      const dist = Math.abs(node.offsetLeft + node.offsetWidth / 2 - mid);
      if (dist < bestDist) {
        bestDist = dist;
        best = node;
      }
    });
    if (best && best.dataset.key !== S.selectedKey.peek()) {
      batch(() => {
        hooks.actions.selectStop(best.dataset.key, 'carousel');
        S.mapFocus.set({ key: best.dataset.key, zoom: false, n: (ui.focusSeq += 1) });
      });
    }
  };
  let scrollTimer = null;
  carousel.addEventListener('scroll', () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(pickCentered, 140);
  }, { passive: true });
}

export function viewDock() {
  const dock = $('selected-dock');
  effect(() => {
    const c = city();
    const d = day();
    const shown = shownStops();
    const sel = S.selectedKey();
    const detailOpen = Boolean(S.detailKey());
    if (!c || !d || !shown.length || detailOpen) {
      setHidden(dock, true);
      return;
    }
    const stop = shown.find((s) => stopKey(c.name, d.label, s) === sel) || shown.find(hasCoords) || shown[0];
    const key = stopKey(c.name, d.label, stop);
    const mini = stopCardMini(stop, c.name);
    const num = dayStops().indexOf(stop) + 1;
    dock.className = `selected-dock tier-${tierClass(stop.tier)}`;
    fill(dock,
      h('div', { class: `dock-media tone-${tagTone(stop.tag)}` + (mini.photo ? '' : ' is-empty') },
        mini.photo ? h('img', { src: mini.photo.url, alt: '', referrerpolicy: 'no-referrer' }) : icon(tagIcon(stop.tag)),
        h('span', { class: 'map-card-num' }, String(num))),
      h('div', { class: 'dock-text' },
        h('span', { class: 'map-card-time' }, mini.t.start, mini.t.end ? `–${mini.t.end}` : '', mini.rating ? h('span', { class: 'map-card-rating' }, icon('star'), mini.rating.toFixed(1)) : null),
        h('strong', { class: 'dock-name' }, stop.name),
        mini.tip ? h('span', { class: 'dock-tip' }, mini.tip) : null),
      h('div', { class: 'dock-actions' },
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', onClick: () => hooks.actions.openStop(key) }, 'Details'),
        externalLink('btn btn-soft btn-sm', placeUrl(stop, c.name), [icon('pin'), 'Google']),
        externalLink('btn btn-primary btn-sm', buildGoogleDirectionsUrl(null, stop, c.name, ''), [icon('directions'), 'Directions'])));
    setHidden(dock, false);
  });
}
