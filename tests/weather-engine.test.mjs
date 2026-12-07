import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const E = require('../weather/weather-engine.js');

function makeHourlyTimes(startIso, count) {
  const out = [];
  const start = Date.parse(startIso + ':00Z');
  for (let i = 0; i < count; i++) {
    const d = new Date(start + i * 3600 * 1000);
    out.push(d.toISOString().slice(0, 16));
  }
  return out;
}

test('detectBestMatchAlias detects mirrored global model and preserves distinct regional model', () => {
  const times = makeHourlyTimes('2026-12-08T00', 24);
  const base = times.map((_, i) => 25 + i * 0.2);

  // Singapore-like case: best_match === ecmwf_ifs
  const sgHourly = {
    time: times,
    temperature_2m_best_match: base.slice(),
    temperature_2m_ecmwf_ifs: base.slice(),
    temperature_2m_ecmwf_aifs025_single: base.map((v) => v + 0.6),
    temperature_2m_icon_seamless: base.map((v) => v + 1.0),
    temperature_2m_gfs_seamless: base.map((v) => v + 0.4),
  };
  const sgAlias = E.detectBestMatchAlias(sgHourly);
  assert.equal(sgAlias.aliasedTo, 'ecmwf_ifs');
  assert.match(sgAlias.label, /ECMWF IFS/);

  // Tokyo-like case: best_match differs from all global models
  const tyoHourly = {
    ...sgHourly,
    temperature_2m_best_match: base.map((v) => v - 0.8),
  };
  const tyoAlias = E.detectBestMatchAlias(tyoHourly);
  assert.equal(tyoAlias.aliasedTo, null);
  assert.equal(tyoAlias.label, 'Regional High-Res');
});

test('computeMultiModelConsensus interpolates sub-hour, excludes duplicate alias weight, and handles 10-day partial nulls', () => {
  const times = makeHourlyTimes('2026-12-08T00', 24);
  const days = Array.from({ length: 10 }, (_, i) => `2026-12-${String(8 + i).padStart(2, '0')}`);

  const json = {
    timezone: 'Asia/Singapore',
    timezone_abbreviation: 'GMT+8',
    elevation: 46,
    current: {
      time: '2026-12-08T06:45',
      temperature_2m: 26.0,
      apparent_temperature: 30.0,
      relative_humidity_2m: 88,
      dew_point_2m: 23.8,
      weather_code: 2,
      wind_speed_10m: 8.0,
      wind_gusts_10m: 15.0,
      surface_pressure: 1011,
      cloud_cover: 45,
      is_day: 0,
    },
    hourly: {
      time: times,
      // Mirrors ecmwf_ifs -> should be excluded from weighting so ecmwf_ifs isn't double-counted
      temperature_2m_best_match: times.map((_, i) => (i === 6 ? 25.0 : i === 7 ? 26.0 : 25.0)),
      temperature_2m_ecmwf_ifs: times.map((_, i) => (i === 6 ? 25.0 : i === 7 ? 26.0 : 25.0)),
      temperature_2m_ecmwf_aifs025_single: times.map((_, i) => (i === 6 ? 26.0 : i === 7 ? 27.0 : 26.0)),
      temperature_2m_icon_seamless: times.map((_, i) => (i === 6 ? 26.4 : i === 7 ? 26.4 : 26.4)),
      temperature_2m_gfs_seamless: times.map((_, i) => (i === 6 ? 25.8 : i === 7 ? 25.8 : 25.8)),
      apparent_temperature_best_match: times.map(() => 29.0),
      apparent_temperature_ecmwf_ifs: times.map(() => 29.0),
      apparent_temperature_ecmwf_aifs025_single: times.map(() => 30.5),
      apparent_temperature_icon_seamless: times.map(() => 31.0),
      apparent_temperature_gfs_seamless: times.map(() => 29.8),
      precipitation_probability_best_match: times.map(() => 10),
      precipitation_probability_ecmwf_ifs: times.map(() => 10),
      precipitation_probability_ecmwf_aifs025_single: times.map(() => 20),
      precipitation_probability_icon_seamless: times.map(() => 0),
      precipitation_probability_gfs_seamless: times.map(() => 60),
      precipitation_best_match: times.map(() => 0),
      precipitation_ecmwf_ifs: times.map(() => 0),
      precipitation_ecmwf_aifs025_single: times.map(() => 0),
      precipitation_icon_seamless: times.map(() => 0),
      precipitation_gfs_seamless: times.map(() => 0.4),
      weather_code_best_match: times.map(() => 2),
      weather_code_ecmwf_ifs: times.map(() => 2),
      weather_code_ecmwf_aifs025_single: times.map(() => 3),
      weather_code_icon_seamless: times.map(() => 3),
      weather_code_gfs_seamless: times.map(() => 61),
    },
    daily: {
      time: days,
      temperature_2m_max_best_match: days.map(() => 32.0),
      temperature_2m_min_best_match: days.map(() => 25.0),
      temperature_2m_max_ecmwf_ifs: days.map(() => 32.0),
      temperature_2m_min_ecmwf_ifs: days.map(() => 25.0),
      temperature_2m_max_ecmwf_aifs025_single: days.map(() => 31.2),
      temperature_2m_min_ecmwf_aifs025_single: days.map(() => 25.6),
      // ICON stops at day 7 (days 8..10 are null)
      temperature_2m_max_icon_seamless: days.map((_, i) => (i < 7 ? 33.0 : null)),
      temperature_2m_min_icon_seamless: days.map((_, i) => (i < 7 ? 26.0 : null)),
      temperature_2m_max_gfs_seamless: days.map(() => 32.4),
      temperature_2m_min_gfs_seamless: days.map(() => 25.4),
      precipitation_probability_max_best_match: days.map(() => 40),
      precipitation_probability_max_ecmwf_ifs: days.map(() => 40),
      precipitation_probability_max_ecmwf_aifs025_single: days.map(() => 50),
      precipitation_probability_max_icon_seamless: days.map((_, i) => (i < 7 ? 20 : null)),
      precipitation_probability_max_gfs_seamless: days.map(() => 70),
      precipitation_sum_best_match: days.map(() => 2.2),
      precipitation_sum_ecmwf_ifs: days.map(() => 2.2),
      precipitation_sum_ecmwf_aifs025_single: days.map(() => 1.8),
      precipitation_sum_icon_seamless: days.map((_, i) => (i < 7 ? 0.2 : null)),
      precipitation_sum_gfs_seamless: days.map(() => 5.0),
      weather_code_best_match: days.map(() => 80),
      // UV index only populated on best_match & gfs_seamless
      uv_index_max_best_match: days.map(() => 8.5),
      uv_index_max_ecmwf_ifs: days.map(() => null),
      sunrise_best_match: days.map((d) => `${d}T06:54`),
      sunset_best_match: days.map((d) => `${d}T19:02`),
      wind_speed_10m_max_best_match: days.map(() => 16.2),
    },
  };

  const c = E.computeMultiModelConsensus(json, Date.parse('2026-12-08T06:45:00+08:00'));
  assert.equal(c.bestMatchAlias, 'ecmwf_ifs');

  // Verify :45 interpolation: ecmwf_ifs=25.75, aifs=26.75, icon=26.4, gfs=25.8
  // Distinct normalized weights: 0.22/0.70, 0.28/0.70, 0.12/0.70, 0.08/0.70
  const expectedMean =
    (25.75 * 0.22 + 26.75 * 0.28 + 26.4 * 0.12 + 25.8 * 0.08) / (0.22 + 0.28 + 0.12 + 0.08);
  assert.equal(c.now.tempC, Math.round(expectedMean * 10) / 10);
  assert.equal(c.now.confidence, 'high'); // (26.75 - 25.75)/2 = 0.5 <= 0.8
  assert.equal(c.now.models[0].isAlias, true);

  // Median rain prob across distinct [10, 20, 0, 60] => (10+20)/2 = 15
  assert.equal(c.now.precipProb, 15);
  assert.equal(c.now.modelsWithRain, 1);
  assert.equal(c.now.totalPrecipModels, 4);

  // Day 10 should still compute valid consensus even though ICON is null
  assert.equal(c.daily.length, 10);
  assert.ok(Number.isFinite(c.daily[9].maxTempC));
  assert.equal(c.daily[9].uvIndexMax, 8.5);
});

test('parseNeaSingapore picks nearest non-stale sensors, string WBGT, and BOM apparent temp', () => {
  const nowMs = Date.parse('2026-12-08T06:48:00+08:00');
  const tempJson = {
    data: {
      stations: [
        { id: 'S109', name: 'Ang Mo Kio', location: { latitude: 1.3793, longitude: 103.85 } },
        { id: 'S24', name: 'Changi', location: { latitude: 1.3678, longitude: 103.9826 } },
      ],
      readings: [
        {
          timestamp: '2026-12-08T06:45:00+08:00',
          data: [
            { stationId: 'S109', value: 27.2 },
            { stationId: 'S24', value: 26.8 },
          ],
        },
      ],
    },
  };
  const rhJson = {
    data: {
      stations: [{ id: 'S109', name: 'Ang Mo Kio', location: { latitude: 1.3793, longitude: 103.85 } }],
      readings: [{ timestamp: '2026-12-08T06:45:00+08:00', data: [{ stationId: 'S109', value: 88 }] }],
    },
  };
  const rainJson = {
    data: {
      stations: [{ id: 'S218', name: 'Bukit Batok', location: { latitude: 1.3649, longitude: 103.7506 } }],
      readings: [{ timestamp: '2026-12-08T06:45:00+08:00', data: [{ stationId: 'S218', value: 0.4 }] }],
    },
  };
  const forecast2hJson = {
    data: {
      area_metadata: [
        { name: 'Bishan', label_location: { latitude: 1.3508, longitude: 103.839 } },
        { name: 'Changi', label_location: { latitude: 1.357, longitude: 103.987 } },
      ],
      items: [
        {
          valid_period: { text: '6.30 am to 8.30 am' },
          forecasts: [
            { area: 'Bishan', forecast: 'Showers' },
            { area: 'Changi', forecast: 'Partly Cloudy' },
          ],
        },
      ],
    },
  };
  const wbgtJson = {
    data: {
      records: [
        {
          datetime: '2026-12-08T06:30:00+08:00',
          item: {
            readings: [
              {
                station: { id: 'S124', name: 'Changi', townCenter: 'Changi' },
                location: { latitude: '1.36777', longitude: '103.98226' },
                wbgt: '31.4',
                heatStress: 'Moderate',
              },
            ],
          },
        },
      ],
    },
  };

  const res = E.parseNeaSingapore({
    tempJson,
    rhJson,
    rainJson,
    forecast2hJson,
    wbgtJson,
    lat: 1.3521,
    lon: 103.8198,
    nowMs,
  });

  assert.equal(res.hasLiveTemp, true);
  assert.equal(res.stationId, 'S109');
  assert.equal(res.tempC, 27.2);
  assert.equal(res.rhPct, 88);
  assert.equal(res.rainfallMm, 0.4);
  assert.equal(res.forecast2h.area, 'Bishan');
  assert.equal(res.forecast2h.forecast, 'Showers');
  assert.equal(res.wbgt.wbgtC, 31.4);
  assert.equal(res.wbgt.heatStress, 'Moderate');
  assert.ok(res.apparentTempC > 30);

  // Stale temp reading (>90m) should reject temperature sensor
  const staleRes = E.parseNeaSingapore({
    tempJson,
    rhJson: null,
    rainJson: null,
    forecast2hJson: null,
    wbgtJson: null,
    lat: 1.3521,
    lon: 103.8198,
    nowMs: nowMs + 120 * 60000,
  });
  assert.equal(staleRes, null);
});

test('parseNwsObservation converts wind units, rejects null/distant/stale sensors, and sorts alerts', () => {
  const nowMs = Date.parse('2026-12-07T22:00:00Z');
  const sfStation = {
    geometry: { coordinates: [-122.419, 37.775] },
    properties: { stationIdentifier: 'SFOC1', name: 'San Francisco Downtown' },
  };

  const validObs = {
    properties: {
      timestamp: '2026-12-07T21:43:00+00:00',
      temperature: { unitCode: 'wmoUnit:degC', value: 15.2 },
      relativeHumidity: { unitCode: 'wmoUnit:percent', value: 64.5 },
      windSpeed: { unitCode: 'wmoUnit:m_s-1', value: 5.0 },
      windGust: { unitCode: 'wmoUnit:km_h-1', value: 28.0 },
      barometricPressure: { unitCode: 'wmoUnit:Pa', value: 101840 },
      textDescription: 'Mostly Clear',
    },
  };

  const parsed = E.parseNwsObservation(sfStation, validObs, 37.7749, -122.4194, nowMs);
  assert.equal(parsed.tempC, 15.2);
  assert.equal(parsed.windKmh, 18.0);
  assert.equal(parsed.windGustsKmh, 28.0);
  assert.equal(parsed.pressureHpa, 1018);
  assert.equal(parsed.textDescription, 'Mostly Clear');

  // Null temp returns null so caller falls back to next station
  const nullObs = { properties: { timestamp: '2026-12-07T21:43:00+00:00', temperature: { value: null } } };
  assert.equal(E.parseNwsObservation(sfStation, nullObs, 37.7749, -122.4194, nowMs), null);

  // Too distant station (>35 km) rejected
  const farStation = { geometry: { coordinates: [-121.8, 37.3] }, properties: { stationIdentifier: 'KSJC' } };
  assert.equal(E.parseNwsObservation(farStation, validObs, 37.7749, -122.4194, nowMs), null);

  const alerts = E.parseNwsAlerts({
    features: [
      { properties: { event: 'Coastal Flood Advisory', severity: 'Minor', headline: 'Minor flooding' } },
      { properties: { event: 'Tornado Warning', severity: 'Extreme', headline: 'Take shelter' } },
      { properties: { event: 'High Wind Watch', severity: 'Moderate', headline: 'Gusts 50mph' } },
    ],
  });
  assert.deepEqual(
    alerts.map((a) => a.severity),
    ['Extreme', 'Moderate', 'Minor']
  );
});

test('extractCitiesFromCityFlowPayload computes median stop coords and mergeCityLists deduplicates', () => {
  const payload = {
    ok: true,
    cities: [
      {
        name: 'Tokyo (Sample)',
        dateRange: 'Dec 10-14',
        days: [
          {
            stops: [
              { lat: 35.7148, lng: 139.7967 },
              { lat: 35.6764, lng: 139.6993 },
              { lat: 35.6622, lng: 139.7171 },
            ],
          },
        ],
      },
      {
        name: 'Kyoto',
        dateRange: 'Dec 15-17',
        days: [{ stops: [{ name: 'Fushimi Inari' }] }],
      },
    ],
  };

  const cities = E.extractCitiesFromCityFlowPayload(payload);
  assert.equal(cities.length, 2);
  assert.equal(cities[0].name, 'Tokyo');
  assert.equal(cities[0].lat, 35.6764);
  assert.equal(cities[0].lon, 139.7171);
  assert.equal(cities[0].needsGeocode, false);
  assert.equal(cities[1].name, 'Kyoto');
  assert.equal(cities[1].needsGeocode, true);

  const merged = E.mergeCityLists(
    [{ id: '1', name: 'Tokyo Pin', lat: 35.68, lon: 139.72 }],
    cities
  );
  // Proximity < 25km deduplicates Tokyo while keeping Kyoto
  assert.equal(merged.length, 2);
  assert.equal(merged[0].dateRange, 'Dec 10-14');
});

test('share URL codec round-trips safely, rejects invalid coords/XSS, and omits today date', () => {
  const qs = E.encodeShareParams({
    cities: [
      { name: 'Singapore', lat: 1.35214, lon: 103.81981, tz: 'Asia/Singapore' },
      { name: 'Cusco <script>', lat: -13.5319, lon: -71.9675, tz: 'America/Lima' },
    ],
    activeIndex: 1,
    activeIsGps: false,
    date: '2026-12-08',
    todayDate: '2026-12-08',
    unit: 'f',
  });
  // Today date should be omitted so shared link stays live on today
  assert.equal(qs.includes('d='), false);
  assert.equal(qs.includes('<'), false);
  assert.equal(qs.includes('api='), false);

  const decoded = E.decodeShareParams(qs);
  assert.equal(decoded.hasShareData, true);
  assert.equal(decoded.cities.length, 2);
  assert.equal(decoded.cities[0].name, 'Singapore');
  assert.equal(decoded.cities[1].name, 'Cusco script');
  assert.equal(decoded.activeIndex, 1);
  assert.equal(decoded.unit, 'f');
  assert.equal(decoded.date, null);

  // Reject out-of-range coordinates and ignore credential keys
  const bad = E.decodeShareParams('?c=Bad~95.0~10.0~UTC|Valid~1.35~103.8~Asia/Singapore&d=2026-12-12&api=https://evil.test&k=secret');
  assert.equal(bad.cities.length, 1);
  assert.equal(bad.cities[0].name, 'Valid');
  assert.equal(bad.date, '2026-12-12');
});

test('timezone formatting and temperature unit helpers work accurately', () => {
  const fixedMs = Date.UTC(2026, 11, 8, 2, 0, 0); // 10:00 SGT on Dec 8, 18:00 PST on Dec 7
  assert.equal(E.getLocalDateIso('Asia/Singapore', fixedMs), '2026-12-08');
  assert.equal(E.getLocalDateIso('America/Los_Angeles', fixedMs), '2026-12-07');
  assert.equal(E.formatTemp(25.0, 'c', 1), '25.0°');
  assert.equal(E.formatTemp(25.0, 'f', 0), '77°');
  assert.equal(E.formatWind(16.1, 'f'), '10 mph');
});
