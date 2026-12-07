(() => {
  'use strict';

  const E = window.WeatherEngine;
  if (!E) {
    throw new Error('WeatherEngine failed to load');
  }

  const CITIES_KEY = 'cityweather_cities_v1';
  const UNIT_KEY = 'cityweather_unit_v1';
  const CACHE_KEY = 'cityweather_cache_v1';
  const CITYFLOW_CONFIG_KEY = 'cityflow_config_v1';
  const CITYFLOW_CACHE_KEY = 'cityflow_cache_v1';
  const CACHE_TTL_MS = 3 * 60 * 1000;
  const MODELS_PARAM = 'best_match,ecmwf_ifs,ecmwf_aifs025_single,icon_seamless,gfs_seamless';

  const DEFAULT_CITIES = [
    { id: 'starter-sg', name: 'Singapore', lat: 1.3521, lon: 103.8198, tz: 'Asia/Singapore', country: 'Singapore', source: 'starter' },
    { id: 'starter-tyo', name: 'Tokyo', lat: 35.6762, lon: 139.6503, tz: 'Asia/Tokyo', country: 'Japan', source: 'starter' },
    { id: 'starter-sf', name: 'San Francisco', lat: 37.7749, lon: -122.4194, tz: 'America/Los_Angeles', country: 'United States', source: 'starter' },
  ];

  const state = {
    unit: 'c',
    cities: [],
    sharedMode: false,
    sharedCities: [],
    activeIsGps: false,
    activeIndex: 0,
    selectedDate: null,
    gpsCity: null,
    gpsStatus: 'idle', // idle | locating | ok | denied | unavailable
    gpsError: '',
    shareScope: 'city', // city | all
    weatherByKey: new Map(),
    inFlightByKey: new Map(),
    neaShared: null,
    revGeoCache: {},
    searchTimer: null,
    clockTimer: null,
    refreshTimer: null,
  };

  // --- Safe DOM & Numeric Helpers ---
  function isNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clearNode(node) {
    while (node && node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) node.setAttribute(k, String(v));
      }
    }
    return node;
  }

  function renderWeatherIconSvg(iconKey, size) {
    const px = size || 32;
    const svg = svgEl('svg', {
      width: px,
      height: px,
      viewBox: '0 0 64 64',
      fill: 'none',
      'aria-hidden': 'true',
    });

    const addCloud = (yShift, fill) => {
      const y = yShift || 0;
      svg.appendChild(
        svgEl('path', {
          d: `M18 ${44 + y} H46 C51.5 ${44 + y} 56 ${39.8 + y} 56 ${34.5 + y} C56 ${29.6 + y} 52.3 ${25.6 + y} 47.5 ${25 + y} C45.8 ${18.3 + y} 39.8 ${13.5 + y} 32.6 ${13.5 + y} C24.6 ${13.5 + y} 18 ${19.6 + y} 17.2 ${27.4 + y} C12.4 ${28.1 + y} 8.8 ${32.2 + y} 8.8 ${37.2 + y} C8.8 ${41.1 + y} 12 ${44 + y} 18 ${44 + y} Z`,
          fill: fill || '#F8FAFC',
        })
      );
    };

    const addSun = (cx, cy, r) => {
      svg.appendChild(svgEl('circle', { cx, cy, r, fill: '#FBBF24' }));
      for (let i = 0; i < 8; i++) {
        const ang = (i * Math.PI) / 4;
        const x1 = cx + Math.cos(ang) * (r + 3.5);
        const y1 = cy + Math.sin(ang) * (r + 3.5);
        const x2 = cx + Math.cos(ang) * (r + 7.5);
        const y2 = cy + Math.sin(ang) * (r + 7.5);
        svg.appendChild(
          svgEl('line', {
            x1: x1.toFixed(1),
            y1: y1.toFixed(1),
            x2: x2.toFixed(1),
            y2: y2.toFixed(1),
            stroke: '#FDE047',
            'stroke-width': 2.6,
            'stroke-linecap': 'round',
          })
        );
      }
    };

    const addMoon = (cx, cy) => {
      svg.appendChild(
        svgEl('path', {
          d: `M${cx + 8} ${cy - 10} A13 13 0 1 0 ${cx + 12} ${cy + 10} A10 10 0 1 1 ${cx + 8} ${cy - 10} Z`,
          fill: '#FDE68A',
        })
      );
    };

    if (iconKey === 'sun') {
      addSun(32, 32, 13);
    } else if (iconKey === 'moon') {
      addMoon(28, 32);
    } else if (iconKey === 'partly-cloudy-day') {
      addSun(41, 21, 9);
      addCloud(4, '#F8FAFC');
    } else if (iconKey === 'partly-cloudy-night') {
      addMoon(40, 22);
      addCloud(4, '#E2E8F0');
    } else if (iconKey === 'cloud') {
      addCloud(2, '#E2E8F0');
    } else if (iconKey === 'fog') {
      addCloud(-4, '#CBD5E1');
      for (const y of [45, 51, 57]) {
        svg.appendChild(
          svgEl('line', {
            x1: 14,
            y1: y,
            x2: 50,
            y2: y,
            stroke: '#CBD5E1',
            'stroke-width': 3,
            'stroke-linecap': 'round',
          })
        );
      }
    } else if (iconKey === 'drizzle' || iconKey === 'rain' || iconKey === 'heavy-rain') {
      addCloud(-4, '#E2E8F0');
      const count = iconKey === 'heavy-rain' ? 4 : iconKey === 'rain' ? 3 : 2;
      const startX = count === 4 ? 19 : count === 3 ? 22 : 26;
      for (let i = 0; i < count; i++) {
        const x = startX + i * 9;
        svg.appendChild(
          svgEl('line', {
            x1: x,
            y1: 45,
            x2: x - 3,
            y2: iconKey === 'drizzle' ? 52 : 55,
            stroke: '#38BDF8',
            'stroke-width': 3.2,
            'stroke-linecap': 'round',
          })
        );
      }
    } else if (iconKey === 'snow') {
      addCloud(-4, '#F1F5F9');
      for (const x of [21, 32, 43]) {
        svg.appendChild(svgEl('circle', { cx: x, cy: 50, r: 2.8, fill: '#BAE6FD' }));
      }
    } else if (iconKey === 'thunder') {
      addCloud(-4, '#CBD5E1');
      svg.appendChild(
        svgEl('polygon', {
          points: '34,40 25,52 32,52 28,61 41,47 34,47',
          fill: '#FBBF24',
        })
      );
    } else {
      addSun(41, 21, 9);
      addCloud(4, '#F8FAFC');
    }

    return svg;
  }

  let toastTimer = null;
  function showToast(msg) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add('hidden'), 3200);
  }

  // --- Storage & City Flow Integration ---
  function safeJsonParse(raw) {
    try {
      return raw ? JSON.parse(raw) : null;
    } catch (_err) {
      return null;
    }
  }

  function loadPersistedState() {
    const u = localStorage.getItem(UNIT_KEY);
    if (u === 'f' || u === 'c') state.unit = u;

    const saved = safeJsonParse(localStorage.getItem(CITIES_KEY));
    if (Array.isArray(saved)) {
      state.cities = saved.filter(
        (c) => c && c.name && typeof c.lat === 'number' && typeof c.lon === 'number'
      );
    }

    const cache = safeJsonParse(localStorage.getItem(CACHE_KEY));
    if (cache && typeof cache === 'object') {
      if (cache.revGeo && typeof cache.revGeo === 'object') {
        state.revGeoCache = cache.revGeo;
      }
      if (cache.neaShared && cache.neaShared.fetchedAt) {
        state.neaShared = cache.neaShared;
      }
      if (cache.byKey && typeof cache.byKey === 'object') {
        for (const [k, v] of Object.entries(cache.byKey)) {
          if (v && v.rawOpenMeteo) {
            state.weatherByKey.set(k, v);
          }
        }
      }
    }
  }

  function persistCities() {
    try {
      localStorage.setItem(CITIES_KEY, JSON.stringify(state.cities.slice(0, 12)));
    } catch (_err) {
      // Ignore storage quota errors
    }
  }

  function persistCache() {
    try {
      const byKey = {};
      const entries = Array.from(state.weatherByKey.entries()).slice(-16);
      for (const [k, v] of entries) {
        byKey[k] = {
          fetchedAt: v.fetchedAt,
          rawOpenMeteo: v.rawOpenMeteo,
          rawAirQuality: v.rawAirQuality,
          station: v.station,
          alerts: v.alerts,
          offline: v.offline,
        };
      }
      localStorage.setItem(
        CACHE_KEY,
        JSON.stringify({
          byKey,
          neaShared: state.neaShared,
          revGeo: state.revGeoCache,
        })
      );
    } catch (_err) {
      // Ignore storage quota errors
    }
  }

  function readCityFlowStoredPayload() {
    const live = safeJsonParse(localStorage.getItem(CITYFLOW_CACHE_KEY));
    if (live && live.payload && Array.isArray(live.payload.cities) && live.payload.cities.length) {
      return { payload: live.payload, isLive: true, savedAt: live.savedAt || null };
    }
    const cfg = safeJsonParse(localStorage.getItem(CITYFLOW_CONFIG_KEY));
    return { payload: null, isLive: Boolean(cfg && cfg.apiUrl), hasConfig: Boolean(cfg && cfg.apiUrl) };
  }

  async function geocodeCityName(name) {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=en&format=json`;
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const data = await resp.json();
    const hit = data?.results?.[0];
    if (!hit || typeof hit.latitude !== 'number' || typeof hit.longitude !== 'number') return null;
    return {
      lat: Number(hit.latitude.toFixed(4)),
      lon: Number(hit.longitude.toFixed(4)),
      tz: hit.timezone || '',
      country: hit.country || '',
      admin1: hit.admin1 || '',
    };
  }

  async function resolveMissingCityCoords(list) {
    let changed = false;
    for (const c of list) {
      if ((typeof c.lat !== 'number' || typeof c.lon !== 'number') && c.name) {
        try {
          const hit = await geocodeCityName(c.name);
          if (hit) {
            c.lat = hit.lat;
            c.lon = hit.lon;
            c.tz = c.tz || hit.tz;
            c.country = c.country || hit.country;
            c.needsGeocode = false;
            changed = true;
          }
        } catch (_err) {
          // Skip unresolvable name cleanly
        }
      }
    }
    return changed;
  }

  async function importFromCityFlowCache(quiet) {
    const cf = readCityFlowStoredPayload();
    if (!cf.payload) {
      return 0;
    }
    const extracted = E.extractCitiesFromCityFlowPayload(cf.payload);
    if (!extracted.length) return 0;
    await resolveMissingCityCoords(extracted);
    const validExtracted = extracted.filter((c) => typeof c.lat === 'number' && typeof c.lon === 'number');
    if (!validExtracted.length) return 0;
    const before = state.cities.length;
    state.cities = E.mergeCityLists(state.cities, validExtracted);
    persistCities();
    if (!quiet) {
      const added = Math.max(0, state.cities.length - before);
      showToast(added ? `Imported ${added} new City Flow city(ies)` : 'Synced cities from City Flow');
    }
    return validExtracted.length;
  }

  async function refreshFromLiveCityFlowSheet() {
    const cfg = safeJsonParse(localStorage.getItem(CITYFLOW_CONFIG_KEY));
    if (cfg && cfg.apiUrl) {
      const btn = document.getElementById('cf-import-btn');
      if (btn) btn.textContent = 'Syncing...';
      try {
        const u = new URL(cfg.apiUrl);
        u.searchParams.set('api', '1');
        u.searchParams.set('k', cfg.accessKey || '');
        const resp = await fetch(u.toString(), { method: 'GET', redirect: 'follow' });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        if (!data || !data.ok || !Array.isArray(data.cities)) {
          throw new Error('Invalid City Flow response');
        }
        const extracted = E.extractCitiesFromCityFlowPayload(data);
        await resolveMissingCityCoords(extracted);
        const valid = extracted.filter((c) => typeof c.lat === 'number' && typeof c.lon === 'number');
        state.cities = E.mergeCityLists(state.cities, valid);
        persistCities();
        showToast(`Synced ${valid.length} City Flow city(ies)`);
        render();
        renderCitiesModal();
        loadActiveCityWeather(false);
        return;
      } catch (err) {
        showToast(`Sheet sync failed: ${err.message || err}`);
      } finally {
        if (btn) btn.textContent = 'Import / Refresh';
      }
    }

    const count = await importFromCityFlowCache(false);
    if (!count) {
      showToast('No City Flow itinerary cached yet. Open City Flow first.');
    }
    render();
    renderCitiesModal();
  }

  function cityCacheKey(city) {
    if (!city || typeof city.lat !== 'number' || typeof city.lon !== 'number') return '';
    return `${city.lat.toFixed(3)},${city.lon.toFixed(3)}`;
  }

  function activeCityList() {
    return state.sharedMode ? state.sharedCities : state.cities;
  }

  function getActiveCity() {
    if (state.activeIsGps) {
      return state.gpsCity;
    }
    const list = activeCityList();
    if (!list.length) return null;
    const idx = Math.max(0, Math.min(state.activeIndex, list.length - 1));
    return list[idx];
  }

  // --- Data Fetching Engine ---
  async function fetchJson(url) {
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return resp.json();
  }

  async function fetchNeaBundleCached(force) {
    const now = Date.now();
    if (!force && state.neaShared && now - state.neaShared.fetchedAt < CACHE_TTL_MS) {
      return state.neaShared;
    }
    const urls = [
      'https://api-open.data.gov.sg/v2/real-time/api/air-temperature',
      'https://api-open.data.gov.sg/v2/real-time/api/relative-humidity',
      'https://api-open.data.gov.sg/v2/real-time/api/rainfall',
      'https://api-open.data.gov.sg/v2/real-time/api/two-hr-forecast',
      'https://api-open.data.gov.sg/v2/real-time/api/weather?api=wbgt',
    ];
    const results = await Promise.allSettled(urls.map((u) => fetchJson(u)));
    const bundle = {
      fetchedAt: now,
      tempJson: results[0].status === 'fulfilled' ? results[0].value : null,
      rhJson: results[1].status === 'fulfilled' ? results[1].value : null,
      rainJson: results[2].status === 'fulfilled' ? results[2].value : null,
      forecast2hJson: results[3].status === 'fulfilled' ? results[3].value : null,
      wbgtJson: results[4].status === 'fulfilled' ? results[4].value : null,
    };
    if (bundle.tempJson || bundle.forecast2hJson || bundle.rainJson || bundle.wbgtJson) {
      state.neaShared = bundle;
      persistCache();
    }
    return bundle;
  }

  async function fetchNwsForCoords(lat, lon) {
    const ptUrl = `https://api.weather.gov/points/${lat.toFixed(4)},${lon.toFixed(4)}`;
    const alUrl = `https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lon.toFixed(4)}`;
    const [ptRes, alRes] = await Promise.allSettled([fetchJson(ptUrl), fetchJson(alUrl)]);
    const alerts = alRes.status === 'fulfilled' ? E.parseNwsAlerts(alRes.value) : [];

    let station = null;
    if (ptRes.status === 'fulfilled') {
      const stationsUrl = ptRes.value?.properties?.observationStations;
      if (stationsUrl) {
        try {
          const stList = await fetchJson(stationsUrl);
          const features = Array.isArray(stList?.features) ? stList.features.slice(0, 5) : [];
          for (const feature of features) {
            const stId = feature?.properties?.stationIdentifier;
            if (!stId) continue;
            try {
              const obsJson = await fetchJson(`https://api.weather.gov/stations/${encodeURIComponent(stId)}/observations/latest`);
              const parsed = E.parseNwsObservation(feature, obsJson, lat, lon, Date.now());
              if (parsed) {
                station = parsed;
                break;
              }
            } catch (_err) {
              // Try next closest station
            }
          }
        } catch (_err) {
          // Gracefully degrade to consensus
        }
      }
    }
    return { station, alerts };
  }

  async function loadCityWeather(city, force) {
    const key = cityCacheKey(city);
    if (!key) return null;

    const existing = state.weatherByKey.get(key);
    const now = Date.now();
    if (!force && existing && !existing.offline && now - existing.fetchedAt < CACHE_TTL_MS) {
      return existing;
    }

    if (state.inFlightByKey.has(key)) {
      return state.inFlightByKey.get(key);
    }

    const job = (async () => {
      const lat = city.lat.toFixed(4);
      const lon = city.lon.toFixed(4);
      const omUrl =
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
        `&current=temperature_2m,apparent_temperature,relative_humidity_2m,dew_point_2m,precipitation,rain,showers,snowfall,weather_code,cloud_cover,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day` +
        `&minutely_15=temperature_2m,precipitation,weather_code&forecast_minutely_15=12` +
        `&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m,relative_humidity_2m,is_day` +
        `&daily=temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,precipitation_probability_max,precipitation_sum,weather_code,sunrise,sunset,uv_index_max,wind_speed_10m_max` +
        `&models=${MODELS_PARAM}&timezone=auto&forecast_days=10`;
      const aqUrl =
        `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}` +
        `&current=uv_index,european_aqi,us_aqi,pm2_5&timezone=auto&forecast_days=1`;

      const inSg = E.isInSingaporeBox(city.lat, city.lon);
      const inUs = !inSg && E.isInUsRoughBox(city.lat, city.lon);

      const tasks = [fetchJson(omUrl), fetchJson(aqUrl)];
      if (inSg) {
        tasks.push(fetchNeaBundleCached(force));
      } else if (inUs) {
        tasks.push(fetchNwsForCoords(city.lat, city.lon));
      }

      const settled = await Promise.allSettled(tasks);
      if (settled[0].status !== 'fulfilled') {
        throw settled[0].reason || new Error('Weather API unavailable');
      }

      const rawOpenMeteo = settled[0].value;
      const rawAirQuality = settled[1].status === 'fulfilled' ? settled[1].value : null;

      let station = null;
      let alerts = [];

      if (inSg && settled[2] && settled[2].status === 'fulfilled' && settled[2].value) {
        station = E.parseNeaSingapore({
          ...settled[2].value,
          lat: city.lat,
          lon: city.lon,
          nowMs: Date.now(),
        });
        if (station?.wbgt && (station.wbgt.heatStress === 'Moderate' || station.wbgt.heatStress === 'High')) {
          alerts.push({
            id: 'nea-wbgt',
            event: `NEA Heat Stress: ${station.wbgt.heatStress} (WBGT ${station.wbgt.wbgtC}°C)`,
            severity: station.wbgt.heatStress === 'High' ? 'Severe' : 'Moderate',
            headline: `Observed at ${station.wbgt.stationName} (${station.wbgt.distanceKm} km away).`,
            description: 'Stay hydrated, pace outdoor activity, and seek shade during peak afternoon sun.',
          });
        }
      } else if (inUs && settled[2] && settled[2].status === 'fulfilled' && settled[2].value) {
        station = settled[2].value.station || null;
        alerts = settled[2].value.alerts || [];
      }

      const consensus = E.computeMultiModelConsensus(rawOpenMeteo, Date.now());
      const minutely15 = E.parseMinutely15(rawOpenMeteo);

      // Update city timezone metadata from authoritative Open-Meteo response
      if (rawOpenMeteo.timezone && !city.tz) {
        city.tz = rawOpenMeteo.timezone;
        if (!state.sharedMode && city.id !== 'gps') persistCities();
      }

      const entry = {
        fetchedAt: Date.now(),
        rawOpenMeteo,
        rawAirQuality,
        consensus,
        minutely15,
        station,
        alerts,
        offline: false,
      };
      state.weatherByKey.set(key, entry);
      persistCache();
      return entry;
    })();

    state.inFlightByKey.set(key, job);
    try {
      return await job;
    } catch (err) {
      if (existing) {
        existing.offline = true;
        return existing;
      }
      throw err;
    } finally {
      state.inFlightByKey.delete(key);
    }
  }

  function hydrateCachedEntry(entry) {
    if (!entry || entry.consensus || !entry.rawOpenMeteo) return entry;
    try {
      entry.consensus = E.computeMultiModelConsensus(entry.rawOpenMeteo, Date.now());
      entry.minutely15 = E.parseMinutely15(entry.rawOpenMeteo);
    } catch (_err) {
      return null;
    }
    return entry;
  }

  async function loadActiveCityWeather(force) {
    const city = getActiveCity();
    if (!city) {
      render();
      return;
    }
    setFreshness('busy', 'Updating...');
    try {
      await loadCityWeather(city, force);
      const key = cityCacheKey(city);
      const entry = state.weatherByKey.get(key);
      if (entry && entry.offline) {
        setFreshness('err', `Cached (${E.formatRelativeAge(entry.fetchedAt)})`);
      } else if (entry) {
        setFreshness('ok', `Live · ${E.formatRelativeAge(entry.fetchedAt)}`);
      }
      render();
    } catch (err) {
      setFreshness('err', 'Offline / Error');
      render();
      showToast(`Weather update failed: ${err.message || err}`);
    }
  }

  function setFreshness(status, label) {
    const dot = document.getElementById('freshness-dot');
    const lbl = document.getElementById('freshness-label');
    if (dot) dot.className = `freshness-dot ${status}`;
    if (lbl) lbl.textContent = label;
  }

  // --- Geolocation + Reverse Geocoding ---
  async function reverseGeocode(lat, lon) {
    const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    if (state.revGeoCache[key]) return state.revGeoCache[key];
    try {
      const url = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&localityLanguage=en`;
      const data = await fetchJson(url);
      const city = E.sanitizeCityName(data.city || data.locality || data.principalSubdivision || 'Current Location');
      const locality = E.sanitizeCityName(data.locality && data.locality !== city ? data.locality : '');
      const res = {
        name: city || 'Current Location',
        locality,
        country: E.sanitizeCityName(data.countryName || ''),
        countryCode: String(data.countryCode || ''),
      };
      state.revGeoCache[key] = res;
      persistCache();
      return res;
    } catch (_err) {
      return { name: 'Current Location', locality: '', country: '', countryCode: '' };
    }
  }

  function requestGps(interactive) {
    if (!('geolocation' in navigator)) {
      state.gpsStatus = 'unavailable';
      state.gpsError = 'Browser geolocation unavailable on this device.';
      if (state.activeIsGps && !state.gpsCity && activeCityList().length) {
        state.activeIsGps = false;
        state.activeIndex = 0;
      }
      render();
      if (interactive) showToast('Geolocation not supported in this browser');
      return;
    }

    state.gpsStatus = 'locating';
    render();

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(4));
        const lon = Number(pos.coords.longitude.toFixed(4));
        const place = await reverseGeocode(lat, lon);
        state.gpsStatus = 'ok';
        state.gpsError = '';
        state.gpsCity = {
          id: 'gps',
          name: place.name,
          locality: place.locality,
          country: place.country,
          lat,
          lon,
          tz: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
          source: 'gps',
        };
        if (interactive || state.activeIsGps) {
          state.activeIsGps = true;
          state.selectedDate = null;
        }
        render();
        loadActiveCityWeather(true);
      },
      (err) => {
        state.gpsStatus = err.code === 1 ? 'denied' : 'unavailable';
        state.gpsError =
          err.code === 1
            ? 'Location permission denied. Enable Location in Safari Settings or pick any city.'
            : 'Unable to determine GPS position right now.';
        if (state.activeIsGps && !state.gpsCity && activeCityList().length) {
          state.activeIsGps = false;
          state.activeIndex = 0;
          loadActiveCityWeather(false);
        }
        render();
        if (interactive) showToast(state.gpsError);
      },
      { enableHighAccuracy: false, timeout: 7500, maximumAge: 180000 }
    );
  }

  // --- Rendering ---
  function renderCityPills() {
    const bar = document.getElementById('city-pills');
    clearNode(bar);

    const gpsLabel = state.gpsCity ? `Here · ${state.gpsCity.name}` : 'Here Now';
    const gpsPill = el('button', `city-pill${state.activeIsGps ? ' active' : ''}`, gpsLabel);
    gpsPill.type = 'button';
    gpsPill.setAttribute('role', 'tab');
    gpsPill.setAttribute('aria-selected', String(state.activeIsGps));
    if (state.gpsCity) {
      const entry = hydrateCachedEntry(state.weatherByKey.get(cityCacheKey(state.gpsCity)));
      if (entry?.consensus) {
        const t = entry.station?.hasLiveTemp ? entry.station.tempC : entry.consensus.now.tempC;
        gpsPill.appendChild(el('span', 'city-pill-temp', E.formatTemp(t, state.unit, 0)));
      }
    }
    gpsPill.addEventListener('click', () => {
      if (state.gpsCity) {
        state.activeIsGps = true;
        state.selectedDate = null;
        render();
        loadActiveCityWeather(false);
      } else {
        state.activeIsGps = true;
        requestGps(true);
      }
    });
    bar.appendChild(gpsPill);

    const list = activeCityList();
    list.forEach((city, idx) => {
      const isActive = !state.activeIsGps && state.activeIndex === idx;
      const pill = el('button', `city-pill${isActive ? ' active' : ''}`, city.name);
      pill.type = 'button';
      pill.setAttribute('role', 'tab');
      pill.setAttribute('aria-selected', String(isActive));

      const entry = hydrateCachedEntry(state.weatherByKey.get(cityCacheKey(city)));
      if (entry?.consensus) {
        const t = entry.station?.hasLiveTemp ? entry.station.tempC : entry.consensus.now.tempC;
        pill.appendChild(el('span', 'city-pill-temp', E.formatTemp(t, state.unit, 0)));
      }

      pill.addEventListener('click', () => {
        state.activeIsGps = false;
        state.activeIndex = idx;
        state.selectedDate = null;
        render();
        loadActiveCityWeather(false);
      });
      bar.appendChild(pill);
    });

    const addPill = el('button', 'city-pill add-pill', '+ Cities');
    addPill.type = 'button';
    addPill.addEventListener('click', openCitiesModal);
    bar.appendChild(addPill);
  }

  function renderBanners(entry) {
    const sharedBanner = document.getElementById('shared-banner');
    sharedBanner.classList.toggle('hidden', !state.sharedMode);

    const gpsBanner = document.getElementById('gps-banner');
    const showGpsPrompt =
      (state.activeIsGps && !state.gpsCity) ||
      (!state.sharedMode && (state.gpsStatus === 'denied' || state.gpsStatus === 'unavailable') && !state.gpsCity);
    gpsBanner.classList.toggle('hidden', !showGpsPrompt);
    if (showGpsPrompt && state.gpsError) {
      document.getElementById('gps-banner-desc').textContent = state.gpsError;
    }

    const alertsBanner = document.getElementById('alerts-banner');
    clearNode(alertsBanner);
    const alerts = entry?.alerts || [];
    if (!alerts.length) {
      alertsBanner.classList.add('hidden');
      return;
    }
    alertsBanner.classList.remove('hidden');
    for (const a of alerts.slice(0, 3)) {
      const item = el('div', 'alert-item');
      const head = el('div', 'alert-head');
      head.appendChild(el('span', '', a.event));
      head.appendChild(el('span', 'alert-severity', a.severity));
      item.appendChild(head);
      if (a.headline) {
        item.appendChild(el('p', 'alert-desc', a.headline));
      }
      alertsBanner.appendChild(item);
    }
  }

  function renderHeroAndTheme(city, entry) {
    const cityEl = document.getElementById('hero-city');
    const subEl = document.getElementById('hero-sub');
    const clockEl = document.getElementById('hero-clock');
    const sourcePill = document.getElementById('hero-source-pill');
    const tempEl = document.getElementById('hero-temp');
    const condEl = document.getElementById('hero-condition');
    const stNoteEl = document.getElementById('hero-station-note');
    const metaEl = document.getElementById('hero-meta');
    const iconEl = document.getElementById('hero-icon');
    const sensorLine = document.getElementById('sensor-line');
    const consensusLine = document.getElementById('consensus-line');

    if (!city) {
      cityEl.textContent = 'Select a City';
      subEl.textContent = 'Tap + Cities to add any location worldwide.';
      clockEl.textContent = '';
      tempEl.textContent = '--°';
      condEl.textContent = 'Ready';
      return null;
    }

    cityEl.textContent = city.name;
    const subParts = [];
    if (city.locality) subParts.push(city.locality);
    if (city.country && city.country !== city.name) subParts.push(city.country);
    if (city.dateRange) subParts.push(city.dateRange);
    if (isNum(entry?.consensus?.elevationM)) {
      subParts.push(`${entry.consensus.elevationM}m elev`);
    }
    subEl.textContent = subParts.join(' · ') || `${city.lat.toFixed(2)}, ${city.lon.toFixed(2)}`;

    const tz = entry?.consensus?.timezone || city.tz || 'UTC';
    clockEl.textContent = `Local time: ${E.formatLocalClock(tz, Date.now())}`;

    if (!entry || !entry.consensus) {
      tempEl.textContent = '--°';
      condEl.textContent = 'Fetching live weather...';
      metaEl.textContent = '';
      stNoteEl.classList.add('hidden');
      sensorLine.classList.add('hidden');
      consensusLine.textContent = 'Contacting Open-Meteo and regional weather stations...';
      return null;
    }

    const todayDate = E.getLocalDateIso(tz, Date.now());
    const selectedDate = state.selectedDate || todayDate;
    const hero = E.buildHeroView({
      consensus: entry.consensus,
      station: entry.station,
      airQuality: entry.rawAirQuality,
      selectedDate,
      todayDate,
    });

    document.body.setAttribute('data-theme', hero.condition.theme || 'clear-day');

    clearNode(iconEl);
    iconEl.appendChild(renderWeatherIconSvg(hero.condition.iconKey, 64));

    if (hero.sourceMode === 'station') {
      sourcePill.textContent = 'Live Sensor';
      sourcePill.className = 'source-pill station';
      tempEl.textContent = E.formatTemp(hero.primaryTempC, state.unit, 1);
      condEl.textContent = hero.condition.label;
      if (hero.condition.stationText) {
        stNoteEl.textContent = `Observed: ${hero.condition.stationText}`;
        stNoteEl.classList.remove('hidden');
      } else {
        stNoteEl.classList.add('hidden');
      }
      metaEl.textContent = `Feels ${E.formatTemp(hero.feelsLikeC, state.unit, 1)} · H ${E.formatTemp(hero.hiTempC, state.unit, 0)} · L ${E.formatTemp(hero.loTempC, state.unit, 0)}`;

      clearNode(sensorLine);
      sensorLine.classList.remove('hidden');
      sensorLine.appendChild(el('span', 'acc-tag live', 'Live Station'));
      sensorLine.appendChild(el('span', '', hero.stationBadge));
      if (isNum(hero.modelDeltaC)) {
        const sign = hero.modelDeltaC > 0 ? '+' : '';
        const deltaVal = state.unit === 'f' ? (hero.modelDeltaC * 9) / 5 : hero.modelDeltaC;
        const unitLabel = state.unit === 'f' ? '°F' : '°C';
        sensorLine.appendChild(
          el('span', 'acc-delta', `(${sign}${deltaVal.toFixed(1)}${unitLabel} vs model)`)
        );
      }

      clearNode(consensusLine);
      consensusLine.appendChild(el('span', 'acc-tag', 'Models'));
      consensusLine.appendChild(
        el(
          'span',
          '',
          `Consensus ${E.formatTemp(hero.consensusTempC, state.unit, 1)} · ±${(state.unit === 'f' ? hero.spreadC * 1.8 : hero.spreadC).toFixed(1)}° (${hero.confidence} agreement)`
        )
      );
    } else if (hero.sourceMode === 'consensus') {
      sourcePill.textContent = 'Multi-Model';
      sourcePill.className = 'source-pill';
      tempEl.textContent = E.formatTemp(hero.primaryTempC, state.unit, 1);
      condEl.textContent = hero.condition.label;
      stNoteEl.classList.add('hidden');
      metaEl.textContent = `Feels ${E.formatTemp(hero.feelsLikeC, state.unit, 1)} · H ${E.formatTemp(hero.hiTempC, state.unit, 0)} · L ${E.formatTemp(hero.loTempC, state.unit, 0)}`;
      sensorLine.classList.add('hidden');

      clearNode(consensusLine);
      consensusLine.appendChild(el('span', 'acc-tag', 'Consensus'));
      consensusLine.appendChild(
        el(
          'span',
          '',
          `Weighted model mean ${E.formatTemp(hero.consensusTempC, state.unit, 1)} · ±${(state.unit === 'f' ? hero.spreadC * 1.8 : hero.spreadC).toFixed(1)}° (${hero.confidence} agreement)`
        )
      );
    } else {
      sourcePill.textContent = E.formatDatePillLabel(selectedDate, todayDate);
      sourcePill.className = 'source-pill forecast';
      tempEl.textContent = E.formatTemp(hero.hiTempC, state.unit, 0);
      condEl.textContent = `${hero.condition.label} · High / Low`;
      stNoteEl.textContent = `Forecast for ${selectedDate}`;
      stNoteEl.classList.remove('hidden');
      metaEl.textContent = `Low ${E.formatTemp(hero.loTempC, state.unit, 0)} · Rain ${hero.precipProb}% (${hero.precipMm} mm)`;
      sensorLine.classList.add('hidden');

      clearNode(consensusLine);
      consensusLine.appendChild(el('span', 'acc-tag', 'Date Forecast'));
      consensusLine.appendChild(
        el(
          'span',
          '',
          `${hero.modelsWithRain}/${hero.totalRainModels} models show rain · Spread ±${(state.unit === 'f' ? hero.spreadC * 1.8 : hero.spreadC).toFixed(1)}° (${hero.confidence})`
        )
      );
    }

    return { hero, todayDate, selectedDate, tz };
  }

  function renderDateStrip(entry, ctx) {
    const strip = document.getElementById('date-pills');
    const backBtn = document.getElementById('back-today-btn');
    clearNode(strip);

    if (!entry?.consensus?.daily?.length || !ctx) {
      backBtn.classList.add('hidden');
      return;
    }

    backBtn.classList.toggle('hidden', ctx.selectedDate === ctx.todayDate);

    for (const day of entry.consensus.daily) {
      const isActive = day.date === ctx.selectedDate;
      const pill = el('button', `date-pill${isActive ? ' active' : ''}`);
      pill.type = 'button';
      pill.setAttribute('role', 'tab');
      pill.setAttribute('aria-selected', String(isActive));

      const lbl = E.formatDatePillLabel(day.date, ctx.todayDate);
      const shortDay = lbl.includes(',') ? lbl.split(',')[0] : lbl;
      pill.appendChild(el('span', 'date-pill-day', shortDay));
      pill.appendChild(el('span', 'date-pill-sub', day.date.slice(5)));

      const cond = E.describeWmoCode(day.weatherCode, true);
      pill.appendChild(renderWeatherIconSvg(cond.iconKey, 24));
      pill.appendChild(
        el(
          'span',
          'date-pill-temps',
          `${E.formatTemp(day.minTempC, state.unit, 0)} / ${E.formatTemp(day.maxTempC, state.unit, 0)}`
        )
      );
      pill.appendChild(el('span', 'date-pill-rain', `${day.precipProb}%`));

      pill.addEventListener('click', () => {
        state.selectedDate = day.date;
        render();
      });
      strip.appendChild(pill);
    }
  }

  function renderNowcast(entry, ctx) {
    const card = document.getElementById('nowcast-card');
    const barsWrap = document.getElementById('nowcast-bars');
    const summaryEl = document.getElementById('nowcast-summary');
    const neaEl = document.getElementById('nowcast-nea');

    if (!entry || !ctx || !ctx.hero.isToday) {
      card.classList.add('hidden');
      return;
    }

    const slots = entry.minutely15 || [];
    const nea = entry.station?.provider === 'NEA Singapore' ? entry.station : null;
    if (!slots.length && !nea?.forecast2h) {
      card.classList.add('hidden');
      return;
    }

    card.classList.remove('hidden');
    clearNode(barsWrap);

    const maxMm = Math.max(1.5, ...slots.map((s) => s.precipMm || 0));
    const wetSlots = slots.filter((s) => (s.precipMm || 0) >= 0.05);
    if (!wetSlots.length) {
      summaryEl.textContent = 'Dry over the next 2 hours across 15-minute high-res steps.';
    } else {
      const peak = Math.max(...wetSlots.map((s) => s.precipMm));
      summaryEl.textContent = `Rain expected around ${wetSlots[0].label} (peak ${peak.toFixed(1)} mm/15m).`;
    }

    for (const s of slots) {
      const slotEl = el('div', 'nowcast-slot');
      const track = el('div', 'nowcast-bar-track');
      const pct = s.precipMm > 0 ? Math.max(14, Math.min(100, Math.round((s.precipMm / maxMm) * 100))) : 8;
      const fill = el('div', `nowcast-bar-fill${s.precipMm > 0 ? '' : ' dry'}`);
      fill.style.height = `${pct}%`;
      track.appendChild(fill);
      slotEl.appendChild(track);
      slotEl.appendChild(el('span', 'nowcast-mm', s.precipMm > 0 ? s.precipMm.toFixed(1) : '0'));
      slotEl.appendChild(el('span', 'nowcast-time', s.label));
      barsWrap.appendChild(slotEl);
    }

    if (nea && (nea.forecast2h || isNum(nea.rainfallMm))) {
      neaEl.classList.remove('hidden');
      const parts = [];
      if (nea.forecast2h) {
        parts.push(
          `NEA 2-hr (${nea.forecast2h.area}${nea.forecast2h.validText ? `, ${nea.forecast2h.validText}` : ''}): ${nea.forecast2h.forecast}`
        );
      }
      if (isNum(nea.rainfallMm)) {
        parts.push(`Nearest rain gauge (${nea.rainfallStationName}): ${nea.rainfallMm} mm / 5m`);
      }
      neaEl.textContent = parts.join(' · ');
    } else {
      neaEl.classList.add('hidden');
    }
  }

  function renderHourlyPrecision(entry, ctx) {
    const labelEl = document.getElementById('hourly-date-label');
    const svgWrap = document.getElementById('hourly-svg-wrap');
    const strip = document.getElementById('hourly-strip');
    clearNode(svgWrap);
    clearNode(strip);

    if (!entry?.consensus?.hourly?.length || !ctx) return;

    labelEl.textContent = E.formatDatePillLabel(ctx.selectedDate, ctx.todayDate);

    let slice = [];
    if (ctx.hero.isToday) {
      const start = Math.max(0, entry.consensus.now.hourIndex);
      slice = entry.consensus.hourly.slice(start, start + 24);
    } else {
      slice = entry.consensus.hourly.filter((h) => h.date === ctx.selectedDate);
    }

    if (!slice.length) return;

    // Inline SVG temperature curve
    const vals = slice.map((h) => E.convertTemp(h.tempC, state.unit)).filter((v) => isNum(v));
    if (vals.length >= 2) {
      const minV = Math.min(...vals);
      const maxV = Math.max(...vals);
      const span = Math.max(2, maxV - minV);
      const w = 600;
      const h = 90;
      const padX = 16;
      const padY = 18;

      const svg = svgEl('svg', {
        class: 'hourly-svg',
        viewBox: `0 0 ${w} ${h}`,
        preserveAspectRatio: 'none',
      });

      const pts = slice.map((item, idx) => {
        const val = E.convertTemp(item.tempC, state.unit);
        const x = padX + (idx / Math.max(1, slice.length - 1)) * (w - padX * 2);
        const y = h - padY - (((val ?? minV) - minV) / span) * (h - padY * 2);
        return { x, y, val };
      });

      const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      const areaD = `${lineD} L${pts[pts.length - 1].x.toFixed(1)},${h} L${pts[0].x.toFixed(1)},${h} Z`;

      const defs = svgEl('defs');
      const grad = svgEl('linearGradient', { id: 'tempAreaGrad', x1: '0', y1: '0', x2: '0', y2: '1' });
      grad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': '#38BDF8', 'stop-opacity': '0.38' }));
      grad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': '#38BDF8', 'stop-opacity': '0.02' }));
      defs.appendChild(grad);
      svg.appendChild(defs);

      svg.appendChild(svgEl('path', { d: areaD, fill: 'url(#tempAreaGrad)' }));
      svg.appendChild(
        svgEl('path', {
          d: lineD,
          fill: 'none',
          stroke: '#38BDF8',
          'stroke-width': 3,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        })
      );

      // Highlight first, min, max points
      const maxPt = pts.reduce((a, b) => (b.val > a.val ? b : a), pts[0]);
      const minPt = pts.reduce((a, b) => (b.val < a.val ? b : a), pts[0]);
      for (const [pt, color] of [
        [maxPt, '#FBBF24'],
        [minPt, '#BAE6FD'],
      ]) {
        svg.appendChild(svgEl('circle', { cx: pt.x.toFixed(1), cy: pt.y.toFixed(1), r: 4, fill: color }));
      }
      svgWrap.appendChild(svg);
    }

    slice.forEach((item, idx) => {
      const isNow = ctx.hero.isToday && idx === 0;
      const box = el('div', `hour-item${isNow ? ' now' : ''}`);
      box.appendChild(el('span', 'hour-time', isNow ? 'NOW' : item.hourLabel));
      const cond = E.describeWmoCode(item.weatherCode, item.isDay);
      box.appendChild(renderWeatherIconSvg(cond.iconKey, 24));
      box.appendChild(el('span', 'hour-temp', E.formatTemp(item.tempC, state.unit, 0)));
      if (item.spreadC > 0) {
        const sp = state.unit === 'f' ? item.spreadC * 1.8 : item.spreadC;
        box.appendChild(el('span', 'hour-spread', `±${sp.toFixed(1)}°`));
      }
      box.appendChild(el('span', 'hour-rain', `${item.precipProb}%`));
      strip.appendChild(box);
    });
  }

  function renderModelsBreakdown(entry, ctx) {
    const confPill = document.getElementById('model-confidence-pill');
    const spreadLabels = document.getElementById('model-spread-labels');
    const spreadTrack = document.getElementById('model-spread-track');
    const tbody = document.getElementById('model-rows');
    const noteEl = document.getElementById('model-note');

    clearNode(spreadLabels);
    clearNode(spreadTrack);
    clearNode(tbody);

    if (!entry?.consensus || !ctx) {
      confPill.textContent = 'Waiting...';
      noteEl.textContent = '';
      return;
    }

    const { hero } = ctx;
    const isToday = hero.isToday;
    const conf = hero.confidence || 'moderate';
    confPill.textContent = conf === 'high' ? 'High Agreement' : conf === 'low' ? 'Wide Spread' : 'Moderate';
    confPill.className = `confidence-pill ${conf}`;

    const rows = isToday ? entry.consensus.now.models : hero.daySummary?.models || [];
    const distinctTemps = rows
      .filter((m) => !m.isAlias)
      .map((m) => (isToday ? m.tempC : m.maxTempC))
      .filter((v) => isNum(v));

    const stationTemp = isToday && entry.station?.hasLiveTemp ? entry.station.tempC : null;
    const allTrackTemps = isNum(stationTemp) ? [...distinctTemps, stationTemp] : distinctTemps;

    if (allTrackTemps.length >= 2) {
      const tMin = Math.min(...allTrackTemps);
      const tMax = Math.max(...allTrackTemps);
      const pad = Math.max(1.0, (tMax - tMin) * 0.2);
      const scaleMin = tMin - pad;
      const scaleMax = tMax + pad;
      const pct = (v) => `${Math.max(2, Math.min(98, ((v - scaleMin) / (scaleMax - scaleMin)) * 100)).toFixed(1)}%`;

      spreadLabels.appendChild(el('span', '', `Low ${E.formatTemp(tMin, state.unit, 1)}`));
      spreadLabels.appendChild(
        el('span', '', `${isToday ? 'Now' : 'High'} Consensus ${E.formatTemp(hero.consensusTempC, state.unit, 1)}`)
      );
      spreadLabels.appendChild(el('span', '', `High ${E.formatTemp(tMax, state.unit, 1)}`));

      const mMin = Math.min(...distinctTemps);
      const mMax = Math.max(...distinctTemps);
      const rangeBar = el('div', 'spread-range');
      rangeBar.style.left = pct(mMin);
      rangeBar.style.width = `${Math.max(4, parseFloat(pct(mMax)) - parseFloat(pct(mMin))).toFixed(1)}%`;
      spreadTrack.appendChild(rangeBar);

      if (isNum(hero.consensusTempC)) {
        const pin = el('div', 'spread-pin');
        pin.style.left = pct(hero.consensusTempC);
        pin.title = 'Consensus';
        spreadTrack.appendChild(pin);
      }
      if (isNum(stationTemp)) {
        const sPin = el('div', 'spread-pin sensor');
        sPin.style.left = pct(stationTemp);
        sPin.title = 'Live Ground Sensor';
        spreadTrack.appendChild(sPin);
      }
    }

    if (isNum(stationTemp)) {
      const tr = el('tr', 'sensor-row');
      const tdSrc = el('td', '', entry.station.provider);
      tdSrc.appendChild(el('span', 'model-sub', `${entry.station.stationName} · ${entry.station.ageMin}m ago`));
      tr.appendChild(tdSrc);
      tr.appendChild(el('td', '', E.formatTemp(stationTemp, state.unit, 1)));
      tr.appendChild(
        el(
          'td',
          '',
          isNum(entry.station.rainfallMm)
            ? `${entry.station.rainfallMm} mm`
            : entry.station.forecast2h?.forecast
              ? '2h fcst'
              : 'Live'
        )
      );
      tbody.appendChild(tr);
    }

    const activeWeightSum = rows
      .filter((m) => !m.isAlias && isNum(isToday ? m.tempC : m.maxTempC))
      .reduce((acc, m) => acc + m.weight, 0);

    for (const m of rows) {
      const tr = el('tr', m.isAlias ? 'alias-row' : '');
      const tdSrc = el('td', '', m.label);
      const hasVal = isNum(isToday ? m.tempC : m.maxTempC);
      const effPct =
        hasVal && activeWeightSum > 0
          ? Math.round((m.weight / activeWeightSum) * 100)
          : Math.round(m.weight * 100);
      const subText = m.isAlias
        ? 'Mirrors global model (excluded from consensus double-count)'
        : hasVal
          ? `${effPct}% weight`
          : 'Beyond model horizon';
      tdSrc.appendChild(el('span', 'model-sub', subText));
      tr.appendChild(tdSrc);

      if (isToday) {
        tr.appendChild(el('td', '', E.formatTemp(m.tempC, state.unit, 1)));
        tr.appendChild(el('td', '', isNum(m.precipProb) ? `${m.precipProb}%` : '--'));
      } else {
        const hi = E.formatTemp(m.maxTempC, state.unit, 0);
        const lo = E.formatTemp(m.minTempC, state.unit, 0);
        tr.appendChild(el('td', '', isNum(m.maxTempC) ? `${lo}..${hi}` : '7-day limit'));
        tr.appendChild(
          el(
            'td',
            '',
            isNum(m.precipProb)
              ? `${m.precipProb}%`
              : isNum(m.precipMm)
                ? `${m.precipMm} mm`
                : '--'
          )
        );
      }
      tbody.appendChild(tr);
    }

    noteEl.textContent = entry.consensus.bestMatchAlias
      ? `Note: Open-Meteo Best Match currently resolves to ${entry.consensus.bestMatchLabel} at this coordinate, so consensus weights de-duplicate it automatically.`
      : 'Regional High-Res resolves a distinct local physics grid here and is weighted alongside ECMWF AIFS, ECMWF IFS, DWD ICON, and NOAA GFS.';
  }

  function addConditionTile(grid, label, value, detail) {
    const tile = el('div', 'cond-tile');
    tile.appendChild(el('span', 'cond-label', label));
    tile.appendChild(el('span', 'cond-value', value));
    tile.appendChild(el('span', 'cond-detail', detail));
    grid.appendChild(tile);
  }

  function renderConditionsGrid(entry, ctx) {
    const grid = document.getElementById('conditions-grid');
    clearNode(grid);
    if (!entry?.consensus || !ctx) return;

    const cNow = entry.consensus.now;
    const st = entry.station;
    const day = ctx.hero.daySummary;
    const aq = ctx.hero.airQuality;

    if (ctx.hero.isToday) {
      const dew = st?.dewPointC ?? cNow.dewPointC;
      addConditionTile(
        grid,
        'Feels Like',
        E.formatTemp(ctx.hero.feelsLikeC, state.unit, 1),
        isNum(dew) ? `Dew point ${E.formatTemp(dew, state.unit, 1)} · ${E.dewPointComfort(dew)}` : 'Apparent heat & wind feel'
      );

      const hum = st?.rhPct ?? cNow.humidity;
      addConditionTile(
        grid,
        'Humidity',
        isNum(hum) ? `${hum}%` : '--',
        st?.rhStationName ? `Live NEA sensor: ${st.rhStationName}` : `Cloud cover ${isNum(cNow.cloudCoverPct) ? cNow.cloudCoverPct : '--'}%`
      );

      const wind = st?.windKmh ?? cNow.windKmh;
      const gust = st?.windGustsKmh ?? cNow.windGustsKmh;
      addConditionTile(
        grid,
        'Wind & Gusts',
        E.formatWind(wind, state.unit),
        isNum(gust) ? `Gusts up to ${E.formatWind(gust, state.unit)}` : '10m surface wind'
      );

      addConditionTile(
        grid,
        'UV & Air Quality',
        isNum(aq.uvIndex) ? `UV ${aq.uvIndex}` : '--',
        isNum(aq.usAqi)
          ? `${E.uvCategory(aq.uvIndex)} · US AQI ${aq.usAqi} (${E.aqiCategory(aq.usAqi)})`
          : E.uvCategory(aq.uvIndex)
      );

      const press = st?.pressureHpa ?? cNow.pressureHpa;
      addConditionTile(
        grid,
        'Rain & Pressure',
        `${ctx.hero.precipProb}%`,
        `${day ? `${day.precipMm} mm day total` : ''}${day && isNum(press) ? ' · ' : ''}${isNum(press) ? `${press} hPa` : ''}`
      );

      if (day?.sunrise || day?.sunset) {
        const sr = day.sunrise ? day.sunrise.slice(11, 16) : '--:--';
        const ss = day.sunset ? day.sunset.slice(11, 16) : '--:--';
        addConditionTile(grid, 'Daylight', `${sr} -> ${ss}`, 'Local sunrise and sunset');
      }

      if (st?.wbgt) {
        addConditionTile(
          grid,
          'Heat Stress (WBGT)',
          `${st.wbgt.wbgtC}°C · ${st.wbgt.heatStress}`,
          `NEA ${st.wbgt.stationName} (${st.wbgt.distanceKm} km)`
        );
      }
    } else if (day) {
      addConditionTile(
        grid,
        'Forecast Range',
        `${E.formatTemp(day.minTempC, state.unit, 0)} - ${E.formatTemp(day.maxTempC, state.unit, 0)}`,
        `Spread ±${(state.unit === 'f' ? day.spreadC * 1.8 : day.spreadC).toFixed(1)}° (${day.confidence})`
      );
      addConditionTile(
        grid,
        'Precipitation',
        `${day.precipProb}%`,
        `Median ${day.precipMm} mm · ${day.modelsWithRain}/${day.totalRainModels} models wet`
      );
      addConditionTile(
        grid,
        'Peak Wind',
        E.formatWind(day.windMaxKmh, state.unit),
        'Max daily 10m wind'
      );
      addConditionTile(
        grid,
        'Max UV Index',
        isNum(day.uvIndexMax) ? `UV ${day.uvIndexMax}` : '--',
        E.uvCategory(day.uvIndexMax)
      );
      if (day.sunrise || day.sunset) {
        addConditionTile(
          grid,
          'Daylight',
          `${day.sunrise ? day.sunrise.slice(11, 16) : '--'} -> ${day.sunset ? day.sunset.slice(11, 16) : '--'}`,
          'Local sunrise and sunset'
        );
      }
    }
  }

  function render() {
    document.getElementById('unit-toggle-btn').textContent = state.unit === 'f' ? '°F' : '°C';
    renderCityPills();

    const city = getActiveCity();
    const key = cityCacheKey(city);
    const entry = key ? hydrateCachedEntry(state.weatherByKey.get(key)) : null;

    renderBanners(entry);
    const ctx = renderHeroAndTheme(city, entry);
    renderDateStrip(entry, ctx);
    renderNowcast(entry, ctx);
    renderHourlyPrecision(entry, ctx);
    renderModelsBreakdown(entry, ctx);
    renderConditionsGrid(entry, ctx);
  }

  // --- Modals: Cities, Compare, Share ---
  function openModal(id) {
    document.getElementById(id).classList.remove('hidden');
  }

  function closeModal(id) {
    document.getElementById(id).classList.add('hidden');
  }

  function openCitiesModal() {
    renderCitiesModal();
    openModal('cities-modal-backdrop');
  }

  function renderCitiesModal() {
    const statusEl = document.getElementById('cf-sync-status');
    const cf = readCityFlowStoredPayload();
    if (cf.payload) {
      statusEl.textContent = cf.isLive
        ? `Connected City Flow itinerary ready (${cf.payload.cities.length} cities).`
        : `Sample City Flow itinerary cached (${cf.payload.cities.length} cities).`;
    } else if (cf.hasConfig) {
      statusEl.textContent = 'Google Sheet URL saved. Tap Import / Refresh to pull cities live.';
    } else {
      statusEl.textContent = 'Open City Flow once or connect your Google Sheet to sync trip cities automatically.';
    }

    const listEl = document.getElementById('saved-cities-list');
    clearNode(listEl);

    if (!state.cities.length) {
      listEl.appendChild(el('li', 'saved-city-row', 'No saved cities yet. Search above to add one.'));
      return;
    }

    state.cities.forEach((city, idx) => {
      const li = el('li', 'saved-city-row');
      const main = el('div', 'saved-city-main');
      main.appendChild(el('span', 'saved-city-name', city.name));
      const meta = [city.country, city.source === 'cityflow' ? 'City Flow' : null, `${city.lat.toFixed(2)}, ${city.lon.toFixed(2)}`]
        .filter(Boolean)
        .join(' · ');
      main.appendChild(el('span', 'saved-city-meta', meta));
      li.appendChild(main);

      const actions = el('div', 'saved-city-actions');
      if (idx > 0) {
        const up = el('button', 'mini-icon-btn', '↑');
        up.type = 'button';
        up.setAttribute('aria-label', `Move ${city.name} up`);
        up.addEventListener('click', () => {
          const tmp = state.cities[idx - 1];
          state.cities[idx - 1] = state.cities[idx];
          state.cities[idx] = tmp;
          if (!state.sharedMode && !state.activeIsGps) {
            if (state.activeIndex === idx) state.activeIndex = idx - 1;
            else if (state.activeIndex === idx - 1) state.activeIndex = idx;
          }
          persistCities();
          renderCitiesModal();
          render();
        });
        actions.appendChild(up);
      }
      if (state.cities.length > 1) {
        const del = el('button', 'mini-icon-btn danger', '✕');
        del.type = 'button';
        del.setAttribute('aria-label', `Remove ${city.name}`);
        del.addEventListener('click', () => {
          state.cities.splice(idx, 1);
          if (state.activeIndex >= state.cities.length) {
            state.activeIndex = Math.max(0, state.cities.length - 1);
          }
          persistCities();
          renderCitiesModal();
          render();
          loadActiveCityWeather(false);
        });
        actions.appendChild(del);
      }
      li.appendChild(actions);
      listEl.appendChild(li);
    });
  }

  async function handleCitySearch(query) {
    const box = document.getElementById('city-search-results');
    const q = query.trim();
    if (q.length < 2) {
      box.classList.add('hidden');
      clearNode(box);
      return;
    }
    try {
      const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`;
      const data = await fetchJson(url);
      const hits = data?.results || [];
      clearNode(box);
      if (!hits.length) {
        box.classList.remove('hidden');
        box.appendChild(el('div', 'search-result-btn', 'No matching cities found.'));
        return;
      }
      box.classList.remove('hidden');
      for (const hit of hits) {
        const btn = el('button', 'search-result-btn');
        btn.type = 'button';
        const left = el('div');
        left.appendChild(el('strong', '', hit.name));
        const sub = [hit.admin1, hit.country].filter(Boolean).join(', ');
        if (sub) {
          left.appendChild(el('div', 'search-res-sub', sub));
        }
        btn.appendChild(left);
        btn.appendChild(el('span', 'search-res-sub', '+ Add'));
        btn.addEventListener('click', () => {
          const newCity = {
            id: `city-${hit.id || Date.now()}`,
            name: E.sanitizeCityName(hit.name),
            lat: Number(hit.latitude.toFixed(4)),
            lon: Number(hit.longitude.toFixed(4)),
            tz: hit.timezone || '',
            country: hit.country || '',
            source: 'manual',
          };
          state.sharedMode = false;
          state.cities = E.mergeCityLists(state.cities, [newCity]);
          const addedIdx = state.cities.findIndex(
            (c) => c.name.toLowerCase() === newCity.name.toLowerCase()
          );
          state.activeIsGps = false;
          state.activeIndex = addedIdx >= 0 ? addedIdx : state.cities.length - 1;
          state.selectedDate = null;
          persistCities();
          document.getElementById('city-search-input').value = '';
          box.classList.add('hidden');
          closeModal('cities-modal-backdrop');
          render();
          loadActiveCityWeather(true);
        });
        box.appendChild(btn);
      }
    } catch (_err) {
      box.classList.add('hidden');
    }
  }

  function renderCompareModal() {
    const listEl = document.getElementById('compare-list');
    clearNode(listEl);

    const items = [];
    if (state.gpsCity) items.push({ city: state.gpsCity, isGps: true, idx: -1 });
    activeCityList().forEach((city, idx) => items.push({ city, isGps: false, idx }));

    if (!items.length) {
      listEl.appendChild(el('p', '', 'No cities added yet.'));
      return;
    }

    for (const item of items) {
      const { city, isGps, idx } = item;
      const entry = hydrateCachedEntry(state.weatherByKey.get(cityCacheKey(city)));
      const isSelected = isGps ? state.activeIsGps : !state.activeIsGps && state.activeIndex === idx;
      const card = el('button', `compare-card${isSelected ? ' active' : ''}`);
      card.type = 'button';

      const left = el('div', 'compare-left');
      left.appendChild(el('span', 'compare-city', isGps ? `Here · ${city.name}` : city.name));
      const tz = entry?.consensus?.timezone || city.tz || 'UTC';
      const clockStr = E.formatLocalTimeOnly(tz, Date.now());
      const condLabel = entry?.consensus
        ? E.describeWmoCode(entry.consensus.now.weatherCode, entry.consensus.now.isDay).shortLabel
        : 'Tap to load';
      left.appendChild(el('span', 'compare-meta', `${clockStr} · ${condLabel}`));
      card.appendChild(left);

      const right = el('div', 'compare-right');
      if (entry?.consensus) {
        const t = entry.station?.hasLiveTemp ? entry.station.tempC : entry.consensus.now.tempC;
        right.appendChild(el('div', 'compare-temp', E.formatTemp(t, state.unit, 1)));
        const rainStr = `Rain ${entry.consensus.now.precipProb}%`;
        const srcStr = entry.station?.hasLiveTemp ? entry.station.provider : `${entry.consensus.now.confidence}`;
        right.appendChild(el('div', 'compare-sub', `${rainStr} · ${srcStr}`));
      } else {
        right.appendChild(el('div', 'compare-temp', '--°'));
        right.appendChild(el('div', 'compare-sub', 'Loading...'));
      }
      card.appendChild(right);

      card.addEventListener('click', () => {
        state.activeIsGps = isGps;
        if (!isGps) state.activeIndex = idx;
        state.selectedDate = null;
        closeModal('compare-modal-backdrop');
        render();
        loadActiveCityWeather(false);
      });
      listEl.appendChild(card);
    }
  }

  async function openCompareModal() {
    renderCompareModal();
    openModal('compare-modal-backdrop');
    // Fetch any uncached cities smoothly in the background so Compare stays accurate
    const list = activeCityList();
    await Promise.allSettled(
      list.slice(0, 8).map((c) => loadCityWeather(c, false).catch(() => null))
    );
    renderCompareModal();
  }

  function buildCurrentShareUrl() {
    const active = getActiveCity();
    const list = activeCityList();
    const tz = active ? state.weatherByKey.get(cityCacheKey(active))?.consensus?.timezone || active.tz : 'UTC';
    const todayDate = E.getLocalDateIso(tz, Date.now());

    let citiesToEncode = [];
    let aIdx = 0;
    let aGps = false;

    if (state.shareScope === 'city' && active) {
      citiesToEncode = [active];
      aIdx = 0;
      aGps = false; // Share current GPS coordinates as an explicit city pin so recipient sees the same place!
    } else {
      citiesToEncode = list;
      aIdx = state.activeIsGps ? 0 : state.activeIndex;
      aGps = state.activeIsGps && !list.length;
    }

    const qs = E.encodeShareParams({
      cities: citiesToEncode,
      activeIndex: aIdx,
      activeIsGps: aGps,
      date: state.selectedDate,
      todayDate,
      unit: state.unit,
    });
    const base = window.location.origin + window.location.pathname;
    return qs ? `${base}?${qs}` : base;
  }

  function buildPlainTextSummary() {
    const city = getActiveCity();
    if (!city) return 'Live Weather';
    const entry = hydrateCachedEntry(state.weatherByKey.get(cityCacheKey(city)));
    if (!entry?.consensus) return `${city.name} Live Weather: ${buildCurrentShareUrl()}`;
    const tz = entry.consensus.timezone || city.tz || 'UTC';
    const todayDate = E.getLocalDateIso(tz, Date.now());
    const sel = state.selectedDate || todayDate;
    const hero = E.buildHeroView({
      consensus: entry.consensus,
      station: entry.station,
      airQuality: entry.rawAirQuality,
      selectedDate: sel,
      todayDate,
    });
    const shareUrl = buildCurrentShareUrl();
    if (hero.isToday) {
      const src = hero.sourceMode === 'station' ? `${entry.station.provider} (${entry.station.stationName})` : 'Multi-model consensus';
      return `${city.name} (${E.formatLocalClock(tz, Date.now())}): ${E.formatTemp(hero.primaryTempC, state.unit, 1)} (${hero.condition.label}), feels ${E.formatTemp(hero.feelsLikeC, state.unit, 1)}, H ${E.formatTemp(hero.hiTempC, state.unit, 0)} / L ${E.formatTemp(hero.loTempC, state.unit, 0)}, rain ${hero.precipProb}%. Source: ${src}. ${shareUrl}`;
    }
    return `${city.name} (${sel}): ${E.formatTemp(hero.loTempC, state.unit, 0)} to ${E.formatTemp(hero.hiTempC, state.unit, 0)}, ${hero.condition.label}, rain ${hero.precipProb}%. ${shareUrl}`;
  }

  function updateShareModalPreview() {
    document.getElementById('share-this-city-btn').classList.toggle('active', state.shareScope === 'city');
    document.getElementById('share-all-cities-btn').classList.toggle('active', state.shareScope === 'all');
    document.getElementById('share-url-preview').textContent = buildCurrentShareUrl();
  }

  async function copyToClipboard(text, okMsg) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        showToast(okMsg);
        return true;
      }
    } catch (_err) {
      // Fall through to legacy selection copy
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast(okMsg);
      return true;
    } catch (_err) {
      showToast('Copy not permitted on this browser');
      return false;
    }
  }

  function wireEvents() {
    document.getElementById('unit-toggle-btn').addEventListener('click', () => {
      state.unit = state.unit === 'c' ? 'f' : 'c';
      localStorage.setItem(UNIT_KEY, state.unit);
      render();
    });

    document.getElementById('refresh-btn').addEventListener('click', () => {
      loadActiveCityWeather(true);
    });

    document.getElementById('back-today-btn').addEventListener('click', () => {
      state.selectedDate = null;
      render();
    });

    document.getElementById('locate-btn').addEventListener('click', () => {
      requestGps(true);
    });

    document.getElementById('pick-city-fallback-btn').addEventListener('click', openCitiesModal);

    document.getElementById('save-shared-btn').addEventListener('click', () => {
      state.cities = E.mergeCityLists(state.cities, state.sharedCities);
      persistCities();
      state.sharedMode = false;
      state.activeIsGps = false;
      state.activeIndex = 0;
      try {
        history.replaceState(null, '', window.location.pathname);
      } catch (_err) {
        // Ignore history restriction
      }
      render();
      showToast('Saved shared cities to your device');
    });

    document.getElementById('dismiss-shared-btn').addEventListener('click', () => {
      state.sharedMode = false;
      state.activeIsGps = false;
      state.activeIndex = 0;
      try {
        history.replaceState(null, '', window.location.pathname);
      } catch (_err) {
        // Ignore history restriction
      }
      render();
      loadActiveCityWeather(false);
    });

    // Cities modal
    document.getElementById('close-cities-modal').addEventListener('click', () => closeModal('cities-modal-backdrop'));
    document.getElementById('cities-modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'cities-modal-backdrop') closeModal('cities-modal-backdrop');
    });
    document.getElementById('city-search-input').addEventListener('input', (e) => {
      if (state.searchTimer) clearTimeout(state.searchTimer);
      const val = e.target.value;
      state.searchTimer = setTimeout(() => handleCitySearch(val), 280);
    });
    document.getElementById('cf-import-btn').addEventListener('click', refreshFromLiveCityFlowSheet);

    // Compare modal
    document.getElementById('compare-btn').addEventListener('click', openCompareModal);
    document.getElementById('close-compare-modal').addEventListener('click', () => closeModal('compare-modal-backdrop'));
    document.getElementById('compare-modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'compare-modal-backdrop') closeModal('compare-modal-backdrop');
    });

    // Share modal
    document.getElementById('share-btn').addEventListener('click', () => {
      state.shareScope = 'city';
      updateShareModalPreview();
      openModal('share-modal-backdrop');
    });
    document.getElementById('close-share-modal').addEventListener('click', () => closeModal('share-modal-backdrop'));
    document.getElementById('share-modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'share-modal-backdrop') closeModal('share-modal-backdrop');
    });
    document.getElementById('share-this-city-btn').addEventListener('click', () => {
      state.shareScope = 'city';
      updateShareModalPreview();
    });
    document.getElementById('share-all-cities-btn').addEventListener('click', () => {
      state.shareScope = 'all';
      updateShareModalPreview();
    });
    document.getElementById('share-native-btn').addEventListener('click', async () => {
      const shareUrl = buildCurrentShareUrl();
      const city = getActiveCity();
      if (navigator.share) {
        try {
          await navigator.share({
            title: city ? `${city.name} Live Weather` : 'Live Weather',
            text: buildPlainTextSummary(),
            url: shareUrl,
          });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      await copyToClipboard(shareUrl, 'Share link copied');
    });
    document.getElementById('share-text-btn').addEventListener('click', async () => {
      await copyToClipboard(buildPlainTextSummary(), 'Weather summary copied');
    });

    // Live clock + visibility refresh
    state.clockTimer = setInterval(() => {
      const city = getActiveCity();
      const entry = city ? state.weatherByKey.get(cityCacheKey(city)) : null;
      const clockEl = document.getElementById('hero-clock');
      if (city && clockEl) {
        const tz = entry?.consensus?.timezone || city.tz || 'UTC';
        clockEl.textContent = `Local time: ${E.formatLocalClock(tz, Date.now())}`;
      }
      if (entry && !entry.offline) {
        setFreshness('ok', `Live · ${E.formatRelativeAge(entry.fetchedAt)}`);
      }
    }, 30000);

    state.refreshTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadActiveCityWeather(false);
      }
    }, 5 * 60 * 1000);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        loadActiveCityWeather(false);
      }
    });
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    }
  }

  async function init() {
    loadPersistedState();
    wireEvents();
    registerServiceWorker();

    const shared = E.decodeShareParams(window.location.search);
    if (shared.unit) state.unit = shared.unit;
    if (shared.date) state.selectedDate = shared.date;

    if (shared.hasShareData && shared.cities.length) {
      state.sharedMode = true;
      state.sharedCities = shared.cities;
      state.activeIsGps = shared.activeIsGps;
      state.activeIndex = shared.activeIndex;
      render();
      if (state.activeIsGps) {
        requestGps(false);
      } else {
        await loadActiveCityWeather(false);
      }
      return;
    }

    // Standard launch: import City Flow cities if available, else seed starter cities
    await importFromCityFlowCache(true);
    if (!state.cities.length) {
      state.cities = DEFAULT_CITIES.map((c) => ({ ...c }));
      persistCities();
    }

    if (shared.activeIsGps) {
      state.activeIsGps = true;
      render();
      requestGps(false);
      return;
    }

    // Start on active city immediately and query GPS silently if permission already granted
    state.activeIsGps = false;
    state.activeIndex = 0;
    render();
    loadActiveCityWeather(false);

    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((perm) => {
          if (perm.state === 'granted') {
            state.activeIsGps = true;
            requestGps(false);
          }
        })
        .catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
