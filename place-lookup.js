/*
 * City Flow place lookup. Two sources:
 *  - Google Places (Maps JavaScript API) when the user has saved their own
 *    website-restricted key in settings: rating, reviews, hours, photos.
 *  - OpenStreetMap Nominatim otherwise: no key, location + hours when mapped.
 * Results are normalised to the "details" shape PlacePlanner.buildStop expects.
 */
(function (root) {
  'use strict';

  const KEY_STORE = 'cityflow_places_key';
  let googleLoad = null;
  let lastNominatimAt = 0;

  function getKey() {
    try {
      return localStorage.getItem(KEY_STORE) || '';
    } catch (_e) {
      return '';
    }
  }

  function setKey(key) {
    try {
      if (key) localStorage.setItem(KEY_STORE, key.trim());
      else localStorage.removeItem(KEY_STORE);
    } catch (_e) {
      // storage unavailable; key just won't persist
    }
    googleLoad = null;
  }

  function isValidGoogleKey(key) {
    return /^[A-Za-z0-9_-]{20,80}$/.test(String(key || '').trim());
  }

  function loadGoogle(key) {
    if (!isValidGoogleKey(key)) {
      return Promise.reject(new Error('Invalid Google Maps API key format'));
    }
    if (root.google && root.google.maps && root.google.maps.importLibrary) {
      return root.google.maps.importLibrary('places');
    }
    if (googleLoad) return googleLoad;
    googleLoad = new Promise((resolve, reject) => {
      const cb = `__cityFlowMaps${Date.now()}`;
      const timer = setTimeout(() => reject(new Error('Google Maps did not load')), 12000);
      root[cb] = () => {
        clearTimeout(timer);
        delete root[cb];
        root.google.maps.importLibrary('places').then(resolve, reject);
      };
      root.gm_authFailure = () => {
        clearTimeout(timer);
        reject(new Error('Google rejected the API key'));
      };
      const s = document.createElement('script');
      s.async = true;
      s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=${cb}`;
      s.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Could not reach Google Maps'));
      };
      document.head.appendChild(s);
    }).catch((err) => {
      googleLoad = null;
      throw err;
    });
    return googleLoad;
  }

  function latLngOf(loc) {
    if (!loc) return { lat: null, lng: null };
    const lat = typeof loc.lat === 'function' ? loc.lat() : loc.lat;
    const lng = typeof loc.lng === 'function' ? loc.lng() : loc.lng;
    return { lat: Number(lat), lng: Number(lng) };
  }

  async function googleSearch(query, bias) {
    const { Place } = await loadGoogle(getKey());
    const req = {
      textQuery: query,
      fields: ['id', 'displayName', 'formattedAddress', 'location', 'primaryTypeDisplayName', 'types'],
      maxResultCount: 6,
    };
    if (bias) req.locationBias = { center: { lat: bias.lat, lng: bias.lng }, radius: 20000 };
    const { places } = await Place.searchByText(req);
    return (places || []).map((p) => ({
      source: 'Google',
      ref: p,
      name: p.displayName || query,
      address: p.formattedAddress || '',
      typeLabel: p.primaryTypeDisplayName || '',
      types: p.types || [],
      ...latLngOf(p.location),
    }));
  }

  async function googleDetails(result) {
    const p = result.ref;
    await p.fetchFields({
      fields: [
        'displayName', 'formattedAddress', 'location', 'rating', 'userRatingCount', 'regularOpeningHours',
        'photos', 'primaryTypeDisplayName', 'types', 'editorialSummary', 'reviews', 'googleMapsURI', 'websiteURI',
      ],
    });
    const PP = root.PlacePlanner;
    const hours = p.regularOpeningHours ? PP.hoursFromGooglePeriods(p.regularOpeningHours.periods) : null;
    const reviews = (p.reviews || []).filter((r) => r && r.text);
    const best = reviews.find((r) => (r.rating || 0) >= 4) || reviews[0];
    const photos = (p.photos || []).slice(0, 3).map((ph, i) => ({
      url: ph.getURI({ maxWidth: 900 }),
      caption: i === 0 ? p.displayName : `${p.displayName} photo ${i + 1}`,
    }));
    return {
      source: 'Google',
      name: p.displayName || result.name,
      address: p.formattedAddress || result.address,
      ...latLngOf(p.location),
      rating: typeof p.rating === 'number' ? p.rating : null,
      ratingCount: typeof p.userRatingCount === 'number' ? p.userRatingCount : null,
      types: p.types || result.types,
      typeLabel: p.primaryTypeDisplayName || result.typeLabel,
      summary: p.editorialSummary || '',
      review: best ? { text: String(best.text), rating: best.rating } : null,
      website: p.websiteURI || '',
      googleMapsUrl: p.googleMapsURI || '',
      photos,
      hours,
    };
  }

  function osmTypeLabel(r) {
    const t = String(r.type || '').replace(/_/g, ' ');
    if (!t || t === 'yes') return '';
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  function shortOsmAddress(r) {
    const a = r.address || {};
    const street = [a.house_number, a.road].filter(Boolean).join(' ');
    const parts = [street, a.neighbourhood || a.suburb, a.city || a.town || a.village, a.postcode].filter(Boolean);
    return parts.length ? parts.join(', ') : String(r.display_name || '');
  }

  async function nominatimSearch(query, bias) {
    // Public instance policy: at most one request per second
    const wait = 1100 - (Date.now() - lastNominatimAt);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastNominatimAt = Date.now();
    const params = new URLSearchParams({
      q: query,
      format: 'jsonv2',
      addressdetails: '1',
      extratags: '1',
      limit: '6',
    });
    if (bias) {
      const d = 0.25;
      params.set('viewbox', `${bias.lng - d},${bias.lat + d},${bias.lng + d},${bias.lat - d}`);
    }
    const useNativeTimeout = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function';
    const ctrl = useNativeTimeout ? null : new AbortController();
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 10000) : 0;
    const signal = useNativeTimeout ? AbortSignal.timeout(10000) : ctrl.signal;
    let rows;
    try {
      const resp = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
        headers: { Accept: 'application/json' },
        signal,
      });
      if (!resp.ok) throw new Error(`Map search failed (HTTP ${resp.status})`);
      rows = await resp.json();
    } catch (err) {
      if ((err && err.name === 'TimeoutError') || (ctrl && ctrl.signal.aborted)) {
        throw new Error('Map search timed out', { cause: err });
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
    return (rows || []).map((r) => ({
      source: 'OpenStreetMap',
      ref: r,
      name: r.name || String(r.display_name || query).split(',')[0],
      address: shortOsmAddress(r),
      typeLabel: osmTypeLabel(r),
      types: [r.category, r.type, `${r.category}_${r.type}`].filter(Boolean),
      lat: Number(r.lat),
      lng: Number(r.lon),
    }));
  }

  async function nominatimDetails(result) {
    const r = result.ref || {};
    const tags = r.extratags || {};
    const PP = root.PlacePlanner;
    const website = /^https:\/\//.test(tags.website || '') ? tags.website : '';
    return {
      source: 'OpenStreetMap',
      name: result.name,
      address: result.address,
      lat: result.lat,
      lng: result.lng,
      rating: null,
      ratingCount: null,
      types: result.types,
      typeLabel: result.typeLabel,
      summary: tags.description || '',
      review: null,
      website,
      googleMapsUrl: '',
      photos: [],
      hours: tags.opening_hours ? PP.parseOsmHours(tags.opening_hours) : null,
    };
  }

  async function search(query, bias) {
    if (getKey()) {
      try {
        return { source: 'Google', results: await googleSearch(query, bias) };
      } catch (err) {
        const results = await nominatimSearch(query, bias);
        return { source: 'OpenStreetMap', results, warning: `Google search failed (${err.message || err}), used OpenStreetMap` };
      }
    }
    return { source: 'OpenStreetMap', results: await nominatimSearch(query, bias) };
  }

  async function details(result) {
    if (result.source === 'Google') return googleDetails(result);
    return nominatimDetails(result);
  }

  root.PlaceLookup = { search, details, getKey, setKey };
})(typeof self !== 'undefined' ? self : this);
