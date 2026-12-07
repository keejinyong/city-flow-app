(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WeatherEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MODEL_DEFS = [
    {
      id: 'best_match',
      label: 'Regional High-Res',
      shortLabel: 'Regional',
      weight: 0.30,
      role: 'Highest-resolution local/regional blend',
    },
    {
      id: 'ecmwf_aifs025_single',
      label: 'ECMWF AIFS AI',
      shortLabel: 'AIFS AI',
      weight: 0.28,
      role: 'ECMWF neural forecast model (0.25°)',
    },
    {
      id: 'ecmwf_ifs',
      label: 'ECMWF IFS 9km',
      shortLabel: 'ECMWF IFS',
      weight: 0.22,
      role: 'European physics flagship (9km)',
    },
    {
      id: 'icon_seamless',
      label: 'DWD ICON',
      shortLabel: 'ICON',
      weight: 0.12,
      role: 'German national weather model',
    },
    {
      id: 'gfs_seamless',
      label: 'NOAA GFS',
      shortLabel: 'GFS',
      weight: 0.08,
      role: 'US global numerical model',
    },
  ];

  const ALIAS_LABELS = {
    ecmwf_ifs: 'ECMWF IFS (Best Match)',
    gfs_seamless: 'NOAA GFS/HRRR (Best Match)',
    icon_seamless: 'DWD ICON (Best Match)',
    ecmwf_aifs025_single: 'ECMWF AIFS (Best Match)',
  };

  const WMO_MAP = {
    0: { label: 'Clear Sky', shortLabel: 'Clear', rain: false, snow: false, storm: false, fog: false, cloud: false },
    1: { label: 'Mainly Clear', shortLabel: 'Mostly Clear', rain: false, snow: false, storm: false, fog: false, cloud: false },
    2: { label: 'Partly Cloudy', shortLabel: 'Partly Cloudy', rain: false, snow: false, storm: false, fog: false, cloud: true },
    3: { label: 'Overcast', shortLabel: 'Overcast', rain: false, snow: false, storm: false, fog: false, cloud: true },
    45: { label: 'Fog', shortLabel: 'Fog', rain: false, snow: false, storm: false, fog: true, cloud: true },
    48: { label: 'Depositing Rime Fog', shortLabel: 'Rime Fog', rain: false, snow: false, storm: false, fog: true, cloud: true },
    51: { label: 'Light Drizzle', shortLabel: 'Drizzle', rain: true, snow: false, storm: false, fog: false, cloud: true },
    53: { label: 'Moderate Drizzle', shortLabel: 'Drizzle', rain: true, snow: false, storm: false, fog: false, cloud: true },
    55: { label: 'Dense Drizzle', shortLabel: 'Heavy Drizzle', rain: true, snow: false, storm: false, fog: false, cloud: true },
    56: { label: 'Freezing Drizzle', shortLabel: 'Freezing Drizzle', rain: true, snow: true, storm: false, fog: false, cloud: true },
    57: { label: 'Dense Freezing Drizzle', shortLabel: 'Freezing Drizzle', rain: true, snow: true, storm: false, fog: false, cloud: true },
    61: { label: 'Light Rain', shortLabel: 'Light Rain', rain: true, snow: false, storm: false, fog: false, cloud: true },
    63: { label: 'Moderate Rain', shortLabel: 'Rain', rain: true, snow: false, storm: false, fog: false, cloud: true },
    65: { label: 'Heavy Rain', shortLabel: 'Heavy Rain', rain: true, snow: false, storm: false, fog: false, cloud: true },
    66: { label: 'Light Freezing Rain', shortLabel: 'Freezing Rain', rain: true, snow: true, storm: false, fog: false, cloud: true },
    67: { label: 'Heavy Freezing Rain', shortLabel: 'Freezing Rain', rain: true, snow: true, storm: false, fog: false, cloud: true },
    71: { label: 'Light Snow', shortLabel: 'Light Snow', rain: false, snow: true, storm: false, fog: false, cloud: true },
    73: { label: 'Moderate Snow', shortLabel: 'Snow', rain: false, snow: true, storm: false, fog: false, cloud: true },
    75: { label: 'Heavy Snow', shortLabel: 'Heavy Snow', rain: false, snow: true, storm: false, fog: false, cloud: true },
    77: { label: 'Snow Grains', shortLabel: 'Snow Grains', rain: false, snow: true, storm: false, fog: false, cloud: true },
    80: { label: 'Light Rain Showers', shortLabel: 'Showers', rain: true, snow: false, storm: false, fog: false, cloud: true },
    81: { label: 'Moderate Rain Showers', shortLabel: 'Showers', rain: true, snow: false, storm: false, fog: false, cloud: true },
    82: { label: 'Violent Rain Showers', shortLabel: 'Heavy Showers', rain: true, snow: false, storm: false, fog: false, cloud: true },
    85: { label: 'Light Snow Showers', shortLabel: 'Snow Showers', rain: false, snow: true, storm: false, fog: false, cloud: true },
    86: { label: 'Heavy Snow Showers', shortLabel: 'Snow Showers', rain: false, snow: true, storm: false, fog: false, cloud: true },
    95: { label: 'Thunderstorm', shortLabel: 'Thunderstorm', rain: true, snow: false, storm: true, fog: false, cloud: true },
    96: { label: 'Thunderstorm & Hail', shortLabel: 'T-Storm + Hail', rain: true, snow: false, storm: true, fog: false, cloud: true },
    99: { label: 'Severe Thunderstorm & Hail', shortLabel: 'Severe Storm', rain: true, snow: false, storm: true, fog: false, cloud: true },
  };

  function isNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function round1(v) {
    return isNum(v) ? Math.round(v * 10) / 10 : null;
  }

  function round2(v) {
    return isNum(v) ? Math.round(v * 100) / 100 : null;
  }

  function median(nums) {
    const clean = nums.filter(isNum).slice().sort((a, b) => a - b);
    if (!clean.length) return null;
    const mid = Math.floor(clean.length / 2);
    return clean.length % 2 === 1 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
  }

  function describeWmoCode(code, isDay) {
    const day = isDay === undefined || isDay === null ? true : Boolean(isDay);
    const num = isNum(Number(code)) ? Number(code) : 0;
    const entry = WMO_MAP[num] || {
      label: 'Variable Conditions',
      shortLabel: 'Variable',
      rain: false,
      snow: false,
      storm: false,
      fog: false,
      cloud: true,
    };

    let iconKey = 'partly-cloudy-day';
    let theme = day ? 'cloudy-day' : 'cloudy-night';

    if (entry.storm) {
      iconKey = 'thunder';
      theme = 'storm';
    } else if (entry.snow) {
      iconKey = 'snow';
      theme = 'snow';
    } else if (entry.rain) {
      iconKey = num === 65 || num === 82 || num === 55 ? 'heavy-rain' : num >= 51 && num <= 55 ? 'drizzle' : 'rain';
      theme = 'rain';
    } else if (entry.fog) {
      iconKey = 'fog';
      theme = 'fog';
    } else if (num === 0 || num === 1) {
      iconKey = day ? 'sun' : 'moon';
      theme = day ? 'clear-day' : 'clear-night';
    } else if (num === 2) {
      iconKey = day ? 'partly-cloudy-day' : 'partly-cloudy-night';
      theme = day ? 'cloudy-day' : 'cloudy-night';
    } else {
      iconKey = 'cloud';
      theme = day ? 'cloudy-day' : 'cloudy-night';
    }

    return {
      code: num,
      label: entry.label,
      shortLabel: entry.shortLabel,
      iconKey,
      theme,
    };
  }

  function haversineKm(lat1, lon1, lat2, lon2) {
    if (![lat1, lon1, lat2, lon2].every(isNum)) return Infinity;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function isInSingaporeBox(lat, lon) {
    return isNum(lat) && isNum(lon) && lat >= 1.13 && lat <= 1.49 && lon >= 103.55 && lon <= 104.12;
  }

  function isInUsRoughBox(lat, lon) {
    return isNum(lat) && isNum(lon) && lat >= 17.5 && lat <= 72.0 && lon >= -180.0 && lon <= -64.0;
  }

  function computeApparentTempC(tempC, rhPct, windKmh) {
    if (!isNum(tempC) || !isNum(rhPct)) return null;
    const windMs = isNum(windKmh) ? Math.max(0, windKmh) / 3.6 : 1.0;
    const e = (Math.max(0, Math.min(100, rhPct)) / 100) * 6.105 * Math.exp((17.27 * tempC) / (237.7 + tempC));
    return round1(tempC + 0.33 * e - 0.70 * windMs - 4.0);
  }

  function getLocalParts(timeZone, nowMs) {
    const dt = new Date(isNum(nowMs) ? nowMs : Date.now());
    const tz = timeZone || 'UTC';
    try {
      const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
      const parts = Object.fromEntries(fmt.formatToParts(dt).map((p) => [p.type, p.value]));
      const h = parts.hour === '24' ? '00' : parts.hour;
      return {
        date: `${parts.year}-${parts.month}-${parts.day}`,
        hour: Number(h),
        minute: Number(parts.minute),
        hourIso: `${parts.year}-${parts.month}-${parts.day}T${h}:00`,
      };
    } catch (_err) {
      const iso = dt.toISOString();
      return {
        date: iso.slice(0, 10),
        hour: dt.getUTCHours(),
        minute: dt.getUTCMinutes(),
        hourIso: iso.slice(0, 13) + ':00',
      };
    }
  }

  function getLocalDateIso(timeZone, nowMs) {
    return getLocalParts(timeZone, nowMs).date;
  }

  function formatLocalClock(timeZone, nowMs) {
    const dt = new Date(isNum(nowMs) ? nowMs : Date.now());
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: timeZone || 'UTC',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZoneName: 'short',
      }).format(dt);
    } catch (_err) {
      return dt.toUTCString();
    }
  }

  function formatLocalTimeOnly(timeZone, nowMs) {
    const dt = new Date(isNum(nowMs) ? nowMs : Date.now());
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: timeZone || 'UTC',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(dt);
    } catch (_err) {
      return dt.toISOString().slice(11, 16);
    }
  }

  function formatDatePillLabel(dateIso, todayIso) {
    if (!dateIso) return '';
    if (dateIso === todayIso) return 'Today';
    const [y, m, d] = dateIso.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    const wd = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(dt);
    const mo = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' }).format(dt);
    if (todayIso) {
      const [ty, tm, td] = todayIso.split('-').map(Number);
      const tMs = Date.UTC(ty, tm - 1, td, 12, 0, 0);
      if (Math.round((dt.getTime() - tMs) / 86400000) === 1) {
        return 'Tomorrow';
      }
    }
    return `${wd}, ${d} ${mo}`;
  }

  function cToF(c) {
    return isNum(c) ? (c * 9) / 5 + 32 : null;
  }

  function convertTemp(c, unit) {
    if (!isNum(c)) return null;
    return unit === 'f' ? cToF(c) : c;
  }

  function formatTemp(c, unit, decimals) {
    const val = convertTemp(c, unit);
    if (!isNum(val)) return '--';
    const d = isNum(decimals) ? decimals : 0;
    return `${val.toFixed(d)}°`;
  }

  function formatWind(kmh, unit) {
    if (!isNum(kmh)) return '--';
    if (unit === 'f') {
      return `${Math.round(kmh * 0.621371)} mph`;
    }
    return `${Math.round(kmh)} km/h`;
  }

  function formatRelativeAge(isoOrMs, nowMs) {
    const now = isNum(nowMs) ? nowMs : Date.now();
    const ts = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
    if (!isNum(ts)) return 'unknown';
    const diffMin = Math.max(0, Math.round((now - ts) / 60000));
    if (diffMin < 1) return 'just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    const hrs = Math.floor(diffMin / 60);
    return hrs < 24 ? `${hrs}h ago` : `${Math.floor(hrs / 24)}d ago`;
  }

  function dewPointComfort(dewC) {
    if (!isNum(dewC)) return 'Normal';
    if (dewC < 10) return 'Crisp / Dry';
    if (dewC < 16) return 'Comfortable';
    if (dewC < 20) return 'Slightly Muggy';
    if (dewC < 24) return 'Humid / Sticky';
    return 'Oppressive Humidity';
  }

  function uvCategory(uv) {
    if (!isNum(uv)) return 'Unknown';
    if (uv < 3) return 'Low';
    if (uv < 6) return 'Moderate';
    if (uv < 8) return 'High';
    if (uv < 11) return 'Very High';
    return 'Extreme';
  }

  function aqiCategory(usAqi) {
    if (!isNum(usAqi)) return 'Unknown';
    if (usAqi <= 50) return 'Good';
    if (usAqi <= 100) return 'Moderate';
    if (usAqi <= 150) return 'Sensitive';
    if (usAqi <= 200) return 'Unhealthy';
    return 'Very Unhealthy';
  }

  function spreadConfidence(spreadC) {
    if (!isNum(spreadC)) return 'moderate';
    if (spreadC <= 0.8) return 'high';
    if (spreadC <= 1.8) return 'moderate';
    return 'low';
  }

  function pickSeries(section, varName, modelId) {
    if (!section) return null;
    const suffixed = `${varName}_${modelId}`;
    if (Array.isArray(section[suffixed])) return section[suffixed];
    if (modelId === 'best_match' && Array.isArray(section[varName])) return section[varName];
    return null;
  }

  function detectBestMatchAlias(hourly) {
    const bm = pickSeries(hourly, 'temperature_2m', 'best_match');
    if (!bm || !bm.length) return { aliasedTo: null, label: MODEL_DEFS[0].label };
    const limit = Math.min(24, bm.length);
    const candidates = ['ecmwf_ifs', 'gfs_seamless', 'icon_seamless', 'ecmwf_aifs025_single'];
    for (const cid of candidates) {
      const other = pickSeries(hourly, 'temperature_2m', cid);
      if (!other || !other.length) continue;
      let count = 0;
      let maxDiff = 0;
      for (let i = 0; i < limit; i++) {
        if (isNum(bm[i]) && isNum(other[i])) {
          count++;
          maxDiff = Math.max(maxDiff, Math.abs(bm[i] - other[i]));
        }
      }
      if (count >= 6 && maxDiff < 0.05) {
        return {
          aliasedTo: cid,
          label: ALIAS_LABELS[cid] || `Mirrors ${cid}`,
        };
      }
    }
    return { aliasedTo: null, label: MODEL_DEFS[0].label };
  }

  function interpValue(arr, idx, frac) {
    if (!arr || idx < 0 || idx >= arr.length) return null;
    const v0 = arr[idx];
    if (!isNum(v0)) return null;
    const v1 = idx + 1 < arr.length ? arr[idx + 1] : null;
    if (isNum(v1) && frac > 0) {
      return v0 + (v1 - v0) * frac;
    }
    return v0;
  }

  function weightedConsensus(items) {
    const valid = items.filter((item) => isNum(item.value) && isNum(item.weight) && item.weight > 0);
    if (!valid.length) return null;
    let wSum = 0;
    let vSum = 0;
    for (const item of valid) {
      wSum += item.weight;
      vSum += item.value * item.weight;
    }
    return wSum > 0 ? vSum / wSum : null;
  }

  function majorityCode(codes, fallbackCode) {
    const counts = new Map();
    let best = isNum(fallbackCode) ? fallbackCode : 0;
    let bestCount = -1;
    for (const c of codes) {
      if (!isNum(c)) continue;
      const n = (counts.get(c) || 0) + 1;
      counts.set(c, n);
      if (n > bestCount) {
        bestCount = n;
        best = c;
      }
    }
    return best;
  }

  function computeMultiModelConsensus(openMeteoJson, nowMs) {
    if (!openMeteoJson || !openMeteoJson.hourly || !Array.isArray(openMeteoJson.hourly.time)) {
      throw new Error('Invalid Open-Meteo response: missing hourly.time');
    }

    const hourly = openMeteoJson.hourly;
    const dailyRaw = openMeteoJson.daily || {};
    const currentRaw = openMeteoJson.current || {};
    const tz = openMeteoJson.timezone || 'UTC';
    const times = hourly.time;

    const aliasInfo = detectBestMatchAlias(hourly);
    const activeModelDefs = MODEL_DEFS.map((m) =>
      m.id === 'best_match'
        ? {
            ...m,
            label: aliasInfo.label,
            isAlias: Boolean(aliasInfo.aliasedTo),
            aliasedTo: aliasInfo.aliasedTo,
          }
        : { ...m, isAlias: false, aliasedTo: null }
    );
    const distinctModels = activeModelDefs.filter((m) => !m.isAlias);

    // Locate current local hour + fractional minutes
    let currentTimeStr = typeof currentRaw.time === 'string' ? currentRaw.time : '';
    let hourIso = currentTimeStr ? currentTimeStr.slice(0, 13) + ':00' : getLocalParts(tz, nowMs).hourIso;
    let minutes = currentTimeStr ? Number(currentTimeStr.slice(14, 16)) : getLocalParts(tz, nowMs).minute;
    if (!isNum(minutes)) minutes = 0;
    let curIdx = times.indexOf(hourIso);
    if (curIdx < 0) {
      curIdx = times.findIndex((t) => t >= hourIso);
      if (curIdx < 0) curIdx = 0;
      minutes = 0;
    }
    const frac = Math.max(0, Math.min(1, minutes / 60));

    // Build current per-model readings
    const nowModels = activeModelDefs.map((m) => {
      const tArr = pickSeries(hourly, 'temperature_2m', m.id);
      const flArr = pickSeries(hourly, 'apparent_temperature', m.id);
      const ppArr = pickSeries(hourly, 'precipitation_probability', m.id);
      const prArr = pickSeries(hourly, 'precipitation', m.id);
      const wcArr = pickSeries(hourly, 'weather_code', m.id);
      const wsArr = pickSeries(hourly, 'wind_speed_10m', m.id);
      const rhArr = pickSeries(hourly, 'relative_humidity_2m', m.id);

      const tempC = round1(interpValue(tArr, curIdx, frac));
      const feelsLikeC = round1(interpValue(flArr, curIdx, frac));
      const precipProb = ppArr && isNum(ppArr[curIdx]) ? Math.round(ppArr[curIdx]) : null;
      const precipMm = prArr && isNum(prArr[curIdx]) ? round2(prArr[curIdx]) : null;
      const weatherCode = wcArr && isNum(wcArr[curIdx]) ? wcArr[curIdx] : null;
      const windKmh = round1(interpValue(wsArr, curIdx, frac));
      const humidity = rhArr && isNum(rhArr[curIdx]) ? Math.round(interpValue(rhArr, curIdx, frac)) : null;

      return {
        id: m.id,
        label: m.label,
        shortLabel: m.shortLabel,
        weight: m.weight,
        isAlias: m.isAlias,
        aliasedTo: m.aliasedTo,
        tempC,
        feelsLikeC,
        precipProb,
        precipMm,
        weatherCode,
        windKmh,
        humidity,
      };
    });

    const distinctNow = nowModels.filter((m) => !m.isAlias && isNum(m.tempC));
    const consensusTempC = round1(
      weightedConsensus(distinctNow.map((m) => ({ value: m.tempC, weight: m.weight }))) ??
        (isNum(currentRaw.temperature_2m) ? currentRaw.temperature_2m : null)
    );
    const consensusFeelsC = round1(
      weightedConsensus(distinctNow.map((m) => ({ value: m.feelsLikeC, weight: m.weight }))) ??
        (isNum(currentRaw.apparent_temperature) ? currentRaw.apparent_temperature : null)
    );

    const temps = distinctNow.map((m) => m.tempC);
    const minTempC = temps.length ? Math.min(...temps) : consensusTempC;
    const maxTempC = temps.length ? Math.max(...temps) : consensusTempC;
    const spreadC = isNum(minTempC) && isNum(maxTempC) ? round1((maxTempC - minTempC) / 2) : 0;
    const confidence = spreadConfidence(spreadC);

    const distinctProbs = nowModels.filter((m) => !m.isAlias && isNum(m.precipProb)).map((m) => m.precipProb);
    const precipProb = distinctProbs.length ? Math.round(median(distinctProbs)) : 0;
    const precipChecked = nowModels.filter((m) => !m.isAlias && (isNum(m.precipProb) || isNum(m.precipMm)));
    const modelsWithRain = precipChecked.filter(
      (m) => (isNum(m.precipMm) && m.precipMm >= 0.1) || (isNum(m.precipProb) && m.precipProb >= 40)
    ).length;

    const bmNow = nowModels[0];
    const nowWmoCode = isNum(currentRaw.weather_code)
      ? currentRaw.weather_code
      : isNum(bmNow?.weatherCode)
        ? bmNow.weatherCode
        : majorityCode(distinctNow.map((m) => m.weatherCode), 0);
    const nowIsDay = currentRaw.is_day !== undefined ? Boolean(currentRaw.is_day) : true;

    // Build hourly consensus series
    const hourlySeries = times.map((t, i) => {
      const mTemps = [];
      const mFeels = [];
      const mProbs = [];
      const mPrecip = [];
      const mWinds = [];
      const mHum = [];
      const mCodes = [];

      for (const m of distinctModels) {
        const tv = pickSeries(hourly, 'temperature_2m', m.id)?.[i];
        const fv = pickSeries(hourly, 'apparent_temperature', m.id)?.[i];
        const pv = pickSeries(hourly, 'precipitation_probability', m.id)?.[i];
        const rv = pickSeries(hourly, 'precipitation', m.id)?.[i];
        const wv = pickSeries(hourly, 'wind_speed_10m', m.id)?.[i];
        const hv = pickSeries(hourly, 'relative_humidity_2m', m.id)?.[i];
        const cv = pickSeries(hourly, 'weather_code', m.id)?.[i];

        if (isNum(tv)) mTemps.push({ value: tv, weight: m.weight });
        if (isNum(fv)) mFeels.push({ value: fv, weight: m.weight });
        if (isNum(pv)) mProbs.push(pv);
        if (isNum(rv)) mPrecip.push(rv);
        if (isNum(wv)) mWinds.push(wv);
        if (isNum(hv)) mHum.push(hv);
        if (isNum(cv)) mCodes.push(cv);
      }

      const rawVals = mTemps.map((x) => x.value);
      const tMean = round1(weightedConsensus(mTemps));
      const hMin = rawVals.length ? round1(Math.min(...rawVals)) : tMean;
      const hMax = rawVals.length ? round1(Math.max(...rawVals)) : tMean;
      const hSpread = isNum(hMin) && isNum(hMax) ? round1((hMax - hMin) / 2) : 0;

      const bmCode = pickSeries(hourly, 'weather_code', 'best_match')?.[i];
      const isDayArr = pickSeries(hourly, 'is_day', 'best_match') || pickSeries(hourly, 'is_day', 'gfs_seamless');
      const isDay = isDayArr && isDayArr[i] !== undefined && isDayArr[i] !== null ? Boolean(isDayArr[i]) : true;

      return {
        time: t,
        date: t.slice(0, 10),
        hourLabel: t.slice(11, 16),
        tempC: tMean,
        feelsLikeC: round1(weightedConsensus(mFeels)),
        minTempC: hMin,
        maxTempC: hMax,
        spreadC: hSpread,
        precipProb: mProbs.length ? Math.round(median(mProbs)) : 0,
        precipMm: mPrecip.length ? round2(median(mPrecip)) : 0,
        windKmh: mWinds.length ? round1(median(mWinds)) : null,
        humidity: mHum.length ? Math.round(median(mHum)) : null,
        weatherCode: isNum(bmCode) ? bmCode : majorityCode(mCodes, 0),
        isDay,
      };
    });

    // Build daily consensus series
    const dailyTimes = Array.isArray(dailyRaw.time) ? dailyRaw.time : [];
    const dailySeries = dailyTimes.map((dateStr, dIdx) => {
      const perModel = activeModelDefs.map((m) => {
        const dMax = pickSeries(dailyRaw, 'temperature_2m_max', m.id)?.[dIdx];
        const dMin = pickSeries(dailyRaw, 'temperature_2m_min', m.id)?.[dIdx];
        const dProb = pickSeries(dailyRaw, 'precipitation_probability_max', m.id)?.[dIdx];
        const dSum = pickSeries(dailyRaw, 'precipitation_sum', m.id)?.[dIdx];
        const dCode = pickSeries(dailyRaw, 'weather_code', m.id)?.[dIdx];
        const dWind = pickSeries(dailyRaw, 'wind_speed_10m_max', m.id)?.[dIdx];
        return {
          id: m.id,
          label: m.label,
          shortLabel: m.shortLabel,
          weight: m.weight,
          isAlias: m.isAlias,
          aliasedTo: m.aliasedTo,
          maxTempC: isNum(dMax) ? round1(dMax) : null,
          minTempC: isNum(dMin) ? round1(dMin) : null,
          precipProb: isNum(dProb) ? Math.round(dProb) : null,
          precipMm: isNum(dSum) ? round1(dSum) : null,
          weatherCode: isNum(dCode) ? dCode : null,
          windMaxKmh: isNum(dWind) ? round1(dWind) : null,
        };
      });

      const dDistinct = perModel.filter((m) => !m.isAlias);
      const maxTemp = round1(
        weightedConsensus(dDistinct.map((m) => ({ value: m.maxTempC, weight: m.weight })))
      );
      const minTemp = round1(
        weightedConsensus(dDistinct.map((m) => ({ value: m.minTempC, weight: m.weight })))
      );

      const maxVals = dDistinct.map((m) => m.maxTempC).filter(isNum);
      const minVals = dDistinct.map((m) => m.minTempC).filter(isNum);
      const maxSpread = maxVals.length >= 2 ? round1((Math.max(...maxVals) - Math.min(...maxVals)) / 2) : 0;
      const minSpread = minVals.length >= 2 ? round1((Math.max(...minVals) - Math.min(...minVals)) / 2) : 0;
      const daySpread = round1(Math.max(maxSpread, minSpread));

      const probs = dDistinct.map((m) => m.precipProb).filter(isNum);
      const sums = dDistinct.map((m) => m.precipMm).filter(isNum);
      const rainChecked = dDistinct.filter((m) => isNum(m.precipProb) || isNum(m.precipMm));
      const rainAgree = rainChecked.filter(
        (m) => (isNum(m.precipMm) && m.precipMm >= 0.5) || (isNum(m.precipProb) && m.precipProb >= 40)
      ).length;

      const pickFirstDaily = (varName) => {
        for (const m of activeModelDefs) {
          const val = pickSeries(dailyRaw, varName, m.id)?.[dIdx];
          if (val !== undefined && val !== null) return val;
        }
        return null;
      };

      const bmCode = perModel[0]?.weatherCode;
      const dayCode = isNum(bmCode)
        ? bmCode
        : majorityCode(dDistinct.map((m) => m.weatherCode), 0);

      return {
        date: dateStr,
        maxTempC: maxTemp,
        minTempC: minTemp,
        maxSpreadC: maxSpread,
        minSpreadC: minSpread,
        spreadC: daySpread,
        confidence: spreadConfidence(daySpread),
        precipProb: probs.length ? Math.round(median(probs)) : 0,
        precipMm: sums.length ? round1(median(sums)) : 0,
        modelsWithRain: rainAgree,
        totalRainModels: rainChecked.length,
        weatherCode: dayCode,
        sunrise: pickFirstDaily('sunrise'),
        sunset: pickFirstDaily('sunset'),
        uvIndexMax: round1(pickFirstDaily('uv_index_max')),
        windMaxKmh: round1(pickFirstDaily('wind_speed_10m_max')),
        models: perModel,
      };
    });

    return {
      timezone: tz,
      timezoneAbbreviation: openMeteoJson.timezone_abbreviation || '',
      elevationM: isNum(openMeteoJson.elevation) ? Math.round(openMeteoJson.elevation) : null,
      bestMatchAlias: aliasInfo.aliasedTo,
      bestMatchLabel: aliasInfo.label,
      now: {
        time: currentRaw.time || hourIso,
        hourIndex: curIdx,
        tempC: consensusTempC,
        feelsLikeC: consensusFeelsC,
        minModelTempC: minTempC,
        maxModelTempC: maxTempC,
        spreadC,
        confidence,
        precipProb,
        modelsWithRain,
        totalPrecipModels: precipChecked.length,
        weatherCode: nowWmoCode,
        isDay: nowIsDay,
        humidity: isNum(currentRaw.relative_humidity_2m)
          ? Math.round(currentRaw.relative_humidity_2m)
          : bmNow?.humidity ?? null,
        dewPointC: isNum(currentRaw.dew_point_2m) ? round1(currentRaw.dew_point_2m) : null,
        windKmh: isNum(currentRaw.wind_speed_10m) ? round1(currentRaw.wind_speed_10m) : bmNow?.windKmh ?? null,
        windDirectionDeg: isNum(currentRaw.wind_direction_10m) ? Math.round(currentRaw.wind_direction_10m) : null,
        windGustsKmh: isNum(currentRaw.wind_gusts_10m) ? round1(currentRaw.wind_gusts_10m) : null,
        pressureHpa: isNum(currentRaw.surface_pressure) ? Math.round(currentRaw.surface_pressure) : null,
        cloudCoverPct: isNum(currentRaw.cloud_cover) ? Math.round(currentRaw.cloud_cover) : null,
        models: nowModels,
      },
      hourly: hourlySeries,
      daily: dailySeries,
    };
  }

  function parseMinutely15(openMeteoJson) {
    const m15 = openMeteoJson?.minutely_15;
    if (!m15 || !Array.isArray(m15.time) || !m15.time.length) return [];
    const precipArr =
      pickSeries(m15, 'precipitation', 'best_match') ||
      (Array.isArray(m15.precipitation) ? m15.precipitation : []);
    const tempArr =
      pickSeries(m15, 'temperature_2m', 'best_match') ||
      (Array.isArray(m15.temperature_2m) ? m15.temperature_2m : []);
    const codeArr =
      pickSeries(m15, 'weather_code', 'best_match') ||
      (Array.isArray(m15.weather_code) ? m15.weather_code : []);

    const curTime = typeof openMeteoJson.current?.time === 'string' ? openMeteoJson.current.time : '';
    let startIdx = 0;
    if (curTime) {
      const found = m15.time.findIndex((t) => t >= curTime);
      if (found >= 0) startIdx = found;
    }

    const out = [];
    for (let i = startIdx; i < Math.min(m15.time.length, startIdx + 8); i++) {
      out.push({
        time: m15.time[i],
        label: m15.time[i].slice(11, 16),
        precipMm: isNum(precipArr[i]) ? round2(precipArr[i]) : 0,
        tempC: isNum(tempArr[i]) ? round1(tempArr[i]) : null,
        weatherCode: isNum(codeArr[i]) ? codeArr[i] : null,
      });
    }
    return out;
  }

  function findNearestNeaReading(json, lat, lon, maxKm, maxAgeMin, nowMs) {
    const data = json?.data;
    if (!data || !Array.isArray(data.stations) || !Array.isArray(data.readings) || !data.readings.length) {
      return null;
    }
    const latest = data.readings[0];
    const ts = Date.parse(latest.timestamp || '');
    const now = isNum(nowMs) ? nowMs : Date.now();
    if (!isNum(ts)) return null;
    const ageMin = Math.round((now - ts) / 60000);
    if (ageMin > maxAgeMin || ageMin < -15) return null;

    const valueById = new Map();
    for (const item of latest.data || []) {
      if (item && item.stationId && isNum(Number(item.value))) {
        valueById.set(item.stationId, Number(item.value));
      }
    }

    let best = null;
    for (const st of data.stations) {
      const val = valueById.get(st.id);
      const sLat = Number(st.location?.latitude);
      const sLon = Number(st.location?.longitude);
      if (!isNum(val) || !isNum(sLat) || !isNum(sLon)) continue;
      const distKm = haversineKm(lat, lon, sLat, sLon);
      if (distKm <= maxKm && (!best || distKm < best.distanceKm)) {
        best = {
          stationId: st.id,
          stationName: st.name || st.id,
          value: val,
          distanceKm: round1(distKm),
          timestamp: latest.timestamp,
          ageMin: Math.max(0, ageMin),
        };
      }
    }
    return best;
  }

  function parseNeaSingapore({ tempJson, rhJson, rainJson, forecast2hJson, wbgtJson, lat, lon, nowMs }) {
    const now = isNum(nowMs) ? nowMs : Date.now();
    const tempHit = findNearestNeaReading(tempJson, lat, lon, 30, 90, now);
    const rhHit = findNearestNeaReading(rhJson, lat, lon, 30, 90, now);
    const rainHit = findNearestNeaReading(rainJson, lat, lon, 30, 90, now);

    // 2-hour area forecast
    let forecast2h = null;
    const f2Data = forecast2hJson?.data;
    if (f2Data && Array.isArray(f2Data.area_metadata) && Array.isArray(f2Data.items) && f2Data.items.length) {
      const item = f2Data.items[0];
      const byArea = new Map((item.forecasts || []).map((f) => [f.area, f.forecast]));
      let bestArea = null;
      for (const area of f2Data.area_metadata) {
        const aLat = Number(area.label_location?.latitude);
        const aLon = Number(area.label_location?.longitude);
        const fc = byArea.get(area.name);
        if (!fc || !isNum(aLat) || !isNum(aLon)) continue;
        const dKm = haversineKm(lat, lon, aLat, aLon);
        if (!bestArea || dKm < bestArea.distanceKm) {
          bestArea = {
            area: area.name,
            forecast: fc,
            validText: item.valid_period?.text || '',
            distanceKm: round1(dKm),
          };
        }
      }
      forecast2h = bestArea;
    }

    // WBGT Heat Stress
    let wbgt = null;
    const rec = wbgtJson?.data?.records?.[0];
    const readings = rec?.item?.readings;
    const wbgtTs = Date.parse(rec?.datetime || '');
    if (Array.isArray(readings) && isNum(wbgtTs) && Math.round((now - wbgtTs) / 60000) <= 90) {
      for (const r of readings) {
        const wLat = Number(r.location?.latitude);
        const wLon = Number(r.location?.longitude);
        const wVal = Number(r.wbgt);
        if (!isNum(wLat) || !isNum(wLon) || !isNum(wVal)) continue;
        const dKm = haversineKm(lat, lon, wLat, wLon);
        if (dKm <= 30 && (!wbgt || dKm < wbgt.distanceKm)) {
          wbgt = {
            wbgtC: round1(wVal),
            heatStress: r.heatStress || 'Low',
            stationName: r.station?.townCenter || r.station?.name || r.station?.id || 'NEA WBGT',
            distanceKm: round1(dKm),
            timestamp: rec.datetime,
          };
        }
      }
    }

    if (!tempHit && !forecast2h && !wbgt && !rainHit) {
      return null;
    }

    const tempC = tempHit ? round1(tempHit.value) : null;
    const rhPct = rhHit ? Math.round(rhHit.value) : null;
    const apparentTempC = isNum(tempC) && isNum(rhPct) ? computeApparentTempC(tempC, rhPct, null) : null;

    return {
      provider: 'NEA Singapore',
      hasLiveTemp: isNum(tempC),
      tempC,
      stationId: tempHit?.stationId || null,
      stationName: tempHit?.stationName || null,
      distanceKm: tempHit?.distanceKm ?? null,
      timestamp: tempHit?.timestamp || null,
      ageMin: tempHit?.ageMin ?? null,
      rhPct,
      rhStationName: rhHit?.stationName || null,
      rainfallMm: rainHit ? round1(rainHit.value) : null,
      rainfallStationName: rainHit?.stationName || null,
      apparentTempC,
      forecast2h,
      wbgt,
    };
  }

  function convertNwsSpeedToKmh(qv) {
    if (!qv || !isNum(qv.value)) return null;
    const unit = String(qv.unitCode || '');
    if (unit.includes('m_s-1') || unit.includes('m/s')) {
      return round1(qv.value * 3.6);
    }
    if (unit.includes('kt')) {
      return round1(qv.value * 1.852);
    }
    return round1(qv.value);
  }

  function parseNwsObservation(stationFeature, obsJson, lat, lon, nowMs) {
    const props = obsJson?.properties;
    if (!props || !isNum(props.temperature?.value)) return null;
    const now = isNum(nowMs) ? nowMs : Date.now();
    const ts = Date.parse(props.timestamp || '');
    if (!isNum(ts)) return null;
    const ageMin = Math.round((now - ts) / 60000);
    if (ageMin > 120 || ageMin < -15) return null;

    const coords = stationFeature?.geometry?.coordinates;
    const stLon = Array.isArray(coords) ? Number(coords[0]) : NaN;
    const stLat = Array.isArray(coords) ? Number(coords[1]) : NaN;
    const distKm = isNum(stLat) && isNum(stLon) ? haversineKm(lat, lon, stLat, stLon) : null;
    if (isNum(distKm) && distKm > 35) return null;

    const stProps = stationFeature?.properties || {};
    const tempC = round1(props.temperature.value);
    const rhPct = isNum(props.relativeHumidity?.value) ? Math.round(props.relativeHumidity.value) : null;
    const dewPointC = isNum(props.dewpoint?.value) ? round1(props.dewpoint.value) : null;
    const windKmh = convertNwsSpeedToKmh(props.windSpeed);
    const windGustsKmh = convertNwsSpeedToKmh(props.windGust);
    const pressureHpa = isNum(props.barometricPressure?.value)
      ? Math.round(props.barometricPressure.value / 100)
      : null;

    let apparentTempC = null;
    if (isNum(props.heatIndex?.value)) {
      apparentTempC = round1(props.heatIndex.value);
    } else if (isNum(props.windChill?.value)) {
      apparentTempC = round1(props.windChill.value);
    } else if (isNum(tempC) && isNum(rhPct)) {
      apparentTempC = computeApparentTempC(tempC, rhPct, windKmh);
    }

    return {
      provider: 'US NWS',
      hasLiveTemp: true,
      tempC,
      stationId: stProps.stationIdentifier || '',
      stationName: stProps.name || stProps.stationIdentifier || 'NWS Station',
      distanceKm: isNum(distKm) ? round1(distKm) : null,
      timestamp: props.timestamp,
      ageMin: Math.max(0, ageMin),
      rhPct,
      dewPointC,
      windKmh,
      windGustsKmh,
      pressureHpa,
      apparentTempC,
      textDescription: String(props.textDescription || '').trim() || null,
    };
  }

  function parseNwsAlerts(alertsJson) {
    const features = alertsJson?.features;
    if (!Array.isArray(features)) return [];
    const rank = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3, Unknown: 4 };
    return features
      .map((f) => {
        const p = f?.properties || {};
        return {
          id: f?.id || p.id || p.event || '',
          event: String(p.event || 'Weather Alert').trim(),
          severity: String(p.severity || 'Unknown'),
          urgency: String(p.urgency || ''),
          headline: String(p.headline || p.event || '').trim(),
          description: String(p.description || '').trim(),
          expires: p.expires || null,
        };
      })
      .filter((a) => a.event)
      .sort((a, b) => (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9));
  }

  function buildHeroView({ consensus, station, airQuality, selectedDate, todayDate }) {
    const todayDay = consensus.daily.find((d) => d.date === todayDate) || consensus.daily[0] || null;
    const focusedDay = consensus.daily.find((d) => d.date === selectedDate) || todayDay;
    const isToday = !selectedDate || selectedDate === todayDate;

    const aqCurrent = airQuality?.current || {};
    const uvIndex = isToday
      ? isNum(aqCurrent.uv_index)
        ? round1(aqCurrent.uv_index)
        : todayDay?.uvIndexMax ?? null
      : focusedDay?.uvIndexMax ?? null;
    const usAqi = isToday && isNum(aqCurrent.us_aqi) ? Math.round(aqCurrent.us_aqi) : null;
    const pm25 = isToday && isNum(aqCurrent.pm2_5) ? round1(aqCurrent.pm2_5) : null;

    if (!isToday && focusedDay) {
      const cond = describeWmoCode(focusedDay.weatherCode, true);
      return {
        sourceMode: 'forecast-date',
        isToday: false,
        date: focusedDay.date,
        primaryTempC: focusedDay.maxTempC,
        secondaryTempC: focusedDay.minTempC,
        feelsLikeC: null,
        hiTempC: focusedDay.maxTempC,
        loTempC: focusedDay.minTempC,
        condition: cond,
        stationBadge: null,
        modelDeltaC: null,
        consensusTempC: focusedDay.maxTempC,
        spreadC: focusedDay.spreadC,
        confidence: focusedDay.confidence,
        precipProb: focusedDay.precipProb,
        precipMm: focusedDay.precipMm,
        modelsWithRain: focusedDay.modelsWithRain,
        totalRainModels: focusedDay.totalRainModels,
        daySummary: focusedDay,
        airQuality: { uvIndex, usAqi: null, pm25: null },
      };
    }

    const hasStationTemp = Boolean(station && station.hasLiveTemp && isNum(station.tempC));
    const consensusTempC = consensus.now.tempC;
    const modelDeltaC =
      hasStationTemp && isNum(consensusTempC) ? round1(station.tempC - consensusTempC) : null;
    const feelsLikeC =
      hasStationTemp && isNum(station.apparentTempC)
        ? station.apparentTempC
        : consensus.now.feelsLikeC;

    const cond = describeWmoCode(consensus.now.weatherCode, consensus.now.isDay);
    if (hasStationTemp && station.textDescription) {
      cond.stationText = station.textDescription;
    } else if (hasStationTemp && station.forecast2h?.forecast) {
      cond.stationText = station.forecast2h.forecast;
    }

    const stationBadge = hasStationTemp
      ? `${station.provider} · ${station.stationName}${isNum(station.distanceKm) ? ` (${station.distanceKm} km)` : ''} · ${station.ageMin === 0 ? 'just now' : `${station.ageMin}m ago`}`
      : null;

    return {
      sourceMode: hasStationTemp ? 'station' : 'consensus',
      isToday: true,
      date: todayDate || focusedDay?.date || '',
      primaryTempC: hasStationTemp ? station.tempC : consensusTempC,
      secondaryTempC: consensusTempC,
      feelsLikeC,
      hiTempC: todayDay?.maxTempC ?? consensus.now.maxModelTempC,
      loTempC: todayDay?.minTempC ?? consensus.now.minModelTempC,
      condition: cond,
      stationBadge,
      modelDeltaC,
      consensusTempC,
      spreadC: consensus.now.spreadC,
      confidence: consensus.now.confidence,
      precipProb: consensus.now.precipProb,
      precipMm: todayDay?.precipMm ?? 0,
      modelsWithRain: consensus.now.modelsWithRain,
      totalRainModels: consensus.now.totalPrecipModels,
      daySummary: todayDay,
      airQuality: { uvIndex, usAqi, pm25 },
    };
  }

  function sanitizeCityName(raw) {
    return String(raw || '')
      .replace(/[\u0000-\u001F\u007F<>~|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
  }

  function extractCitiesFromCityFlowPayload(payload) {
    if (!payload || !Array.isArray(payload.cities)) return [];
    const out = [];
    for (const c of payload.cities) {
      const cleanName = sanitizeCityName(String(c?.name || '').replace(/\s*\(Sample\)\s*$/i, ''));
      if (!cleanName) continue;
      const lats = [];
      const lngs = [];
      for (const day of c.days || []) {
        for (const stop of day.stops || []) {
          const lat = Number(stop?.lat);
          const lng = Number(stop?.lng);
          if (isNum(lat) && isNum(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
            lats.push(lat);
            lngs.push(lng);
          }
        }
      }
      const medLat = lats.length ? round2(median(lats) * 100) / 100 : null;
      const medLng = lngs.length ? round2(median(lngs) * 100) / 100 : null;
      const hasCoords = isNum(medLat) && isNum(medLng);
      out.push({
        id: `cf-${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        name: cleanName,
        lat: hasCoords ? Number(median(lats).toFixed(4)) : null,
        lon: hasCoords ? Number(median(lngs).toFixed(4)) : null,
        tz: '',
        source: 'cityflow',
        dateRange: String(c.dateRange || '').trim(),
        needsGeocode: !hasCoords,
      });
    }
    return out;
  }

  function mergeCityLists(existingCities, importedCities) {
    const merged = Array.isArray(existingCities) ? existingCities.map((c) => ({ ...c })) : [];
    for (const imp of importedCities || []) {
      const clean = sanitizeCityName(imp.name);
      if (!clean) continue;
      const low = clean.toLowerCase();
      const idx = merged.findIndex((e) => {
        if (sanitizeCityName(e.name).toLowerCase() === low) return true;
        if (isNum(e.lat) && isNum(e.lon) && isNum(imp.lat) && isNum(imp.lon)) {
          return haversineKm(e.lat, e.lon, imp.lat, imp.lon) < 25;
        }
        return false;
      });
      if (idx >= 0) {
        if (imp.dateRange && !merged[idx].dateRange) {
          merged[idx].dateRange = imp.dateRange;
        }
        if ((!isNum(merged[idx].lat) || !isNum(merged[idx].lon)) && isNum(imp.lat) && isNum(imp.lon)) {
          merged[idx].lat = imp.lat;
          merged[idx].lon = imp.lon;
          merged[idx].needsGeocode = false;
        }
      } else {
        merged.push({ ...imp, name: clean });
      }
    }
    return merged.slice(0, 12);
  }

  function encodeShareParams({ cities, activeIndex, activeIsGps, date, todayDate, unit }) {
    const params = new URLSearchParams();
    const list = (cities || [])
      .filter((c) => isNum(c.lat) && isNum(c.lon))
      .slice(0, 12)
      .map((c) => {
        const name = sanitizeCityName(c.name) || 'City';
        const lat = Number(c.lat).toFixed(4);
        const lon = Number(c.lon).toFixed(4);
        const tz = String(c.tz || '').replace(/[^A-Za-z0-9_/+.-]/g, '').slice(0, 48);
        return `${name}~${lat}~${lon}~${tz}`;
      });
    if (list.length) {
      params.set('c', list.join('|'));
    }
    if (activeIsGps) {
      params.set('a', 'gps');
    } else if (isNum(activeIndex) && activeIndex >= 0) {
      params.set('a', String(Math.floor(activeIndex)));
    }
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date !== todayDate) {
      params.set('d', date);
    }
    if (unit === 'f' || unit === 'c') {
      params.set('u', unit);
    }
    return params.toString();
  }

  function decodeShareParams(search) {
    const raw = String(search || '').replace(/^\?/, '');
    const params = new URLSearchParams(raw);
    const cRaw = params.get('c');
    const cities = [];
    if (cRaw) {
      for (const token of cRaw.split('|').slice(0, 12)) {
        const parts = token.split('~');
        if (parts.length < 3) continue;
        const name = sanitizeCityName(parts[0]);
        const lat = Number(parts[1]);
        const lon = Number(parts[2]);
        const tz = parts[3] ? String(parts[3]).replace(/[^A-Za-z0-9_/+.-]/g, '').slice(0, 48) : '';
        if (!name || !isNum(lat) || !isNum(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
          continue;
        }
        cities.push({
          id: `shared-${cities.length}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          name,
          lat: Number(lat.toFixed(4)),
          lon: Number(lon.toFixed(4)),
          tz,
          source: 'shared',
          needsGeocode: false,
        });
      }
    }

    const aRaw = params.get('a');
    let activeIsGps = false;
    let activeIndex = 0;
    if (aRaw === 'gps') {
      activeIsGps = true;
    } else if (aRaw !== null && /^\d+$/.test(aRaw)) {
      const idx = Number(aRaw);
      if (idx >= 0 && idx < Math.max(1, cities.length)) {
        activeIndex = idx;
      }
    }

    const dRaw = params.get('d');
    const date = dRaw && /^\d{4}-\d{2}-\d{2}$/.test(dRaw) ? dRaw : null;
    const uRaw = params.get('u');
    const unit = uRaw === 'f' ? 'f' : uRaw === 'c' ? 'c' : null;

    return {
      hasShareData: cities.length > 0 || activeIsGps || Boolean(date),
      cities,
      activeIndex,
      activeIsGps,
      date,
      unit,
    };
  }

  return {
    MODEL_DEFS,
    describeWmoCode,
    haversineKm,
    isInSingaporeBox,
    isInUsRoughBox,
    computeApparentTempC,
    getLocalParts,
    getLocalDateIso,
    formatLocalClock,
    formatLocalTimeOnly,
    formatDatePillLabel,
    cToF,
    convertTemp,
    formatTemp,
    formatWind,
    formatRelativeAge,
    dewPointComfort,
    uvCategory,
    aqiCategory,
    detectBestMatchAlias,
    computeMultiModelConsensus,
    parseMinutely15,
    parseNeaSingapore,
    parseNwsObservation,
    parseNwsAlerts,
    buildHeroView,
    sanitizeCityName,
    extractCitiesFromCityFlowPayload,
    mergeCityLists,
    encodeShareParams,
    decodeShareParams,
  };
});
