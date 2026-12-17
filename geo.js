/*
 * Shared geography and street-travel helpers for City Flow.
 *
 * Pure functions only, exposed as window.CityGeo in the browser and exported
 * via module.exports in Node so app modules, place-planner.js, and
 * alternatives.js share one clamped Haversine and leg-time model.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CityGeo = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function isNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function hasCoords(pt) {
    return Boolean(pt && isNum(pt.lat) && isNum(pt.lng));
  }

  function distanceMeters(a, b) {
    if (!hasCoords(a) || !hasCoords(b)) return null;
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLng = (b.lng - a.lng) * rad;
    const x =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(x)));
  }

  function haversineKm(a, b) {
    const m = distanceMeters(a, b);
    return m === null ? null : m / 1000;
  }

  // Streets run about a third longer than the straight line between two pins.
  function formatDistance(m) {
    if (m === null || !Number.isFinite(m)) return '';
    const street = m * 1.3;
    if (street < 950) return `${Math.max(50, Math.round(street / 50) * 50)} m`;
    return `${(street / 1000).toFixed(street < 9500 ? 1 : 0)} km`;
  }

  // Walk up to ~1.8 km of street (4.8 km/h = 80 m/min), otherwise transit.
  function legMinutes(a, b) {
    const m = distanceMeters(a, b);
    if (m === null) return null;
    const street = m * 1.3;
    return street <= 1800 ? street / 80 : street / 300 + 8;
  }

  function estimateLeg(a, b) {
    const m = distanceMeters(a, b);
    if (m === null) return '';
    const street = m * 1.3;
    if (street <= 1800) return `About ${Math.max(2, Math.round(street / 80))} min walk`;
    return `About ${Math.max(10, Math.round(street / 300) + 8)} min by metro or bus`;
  }

  function estimateTravel(km) {
    if (!isNum(km)) return { mins: 15, mode: 'unknown', label: 'About 15 min' };
    const roadKm = km * 1.3;
    const walkMins = Math.max(1, Math.round((roadKm / 4.8) * 60));
    if (walkMins <= 20) {
      return { mins: walkMins, mode: 'walk', label: `Walk ${walkMins} min` };
    }
    const rideMins = Math.round(10 + (roadKm / 20) * 60);
    return { mins: rideMins, mode: 'ride', label: `Subway or cab ~${rideMins} min` };
  }

  return {
    hasCoords,
    distanceMeters,
    haversineKm,
    formatDistance,
    legMinutes,
    estimateLeg,
    estimateTravel,
  };
});
