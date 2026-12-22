/* Reactive signal store, derived schedule state, and shared UI hooks. */
import { $ } from './dom.js';
import {
  parseStartMinutes,
  parseDayDate,
  splitDayLabel,
  sortStopsChronologically,
  isDaySortedByTime,
  normalizePayloadSchedule,
  pickDefaultDayIndex,
  pickDefaultCityAndDay,
  groupCitiesForDisplay,
  findSameDayPeerCities,
  findNextChronologicalStep,
  findPrevChronologicalStep,
  stopWindow,
  buildTripDateContext,
  isCityDayToday,
  cityDayKeys,
  localTodayKey,
} from './schedule.js';

export {
  parseStartMinutes,
  parseDayDate,
  splitDayLabel,
  sortStopsChronologically,
  isDaySortedByTime,
  normalizePayloadSchedule,
  pickDefaultDayIndex,
  pickDefaultCityAndDay,
  groupCitiesForDisplay,
  findSameDayPeerCities,
  findNextChronologicalStep,
  findPrevChronologicalStep,
  stopWindow,
  buildTripDateContext,
  isCityDayToday,
  cityDayKeys,
  localTodayKey,
};

export const { signal, computed, effect, batch, untrack } = window.Reactive;

export const CONFIG_KEY = 'cityflow_config_v1';
export const CACHE_KEY = 'cityflow_cache_v1';
export const DEMO_KEY = 'cityflow_demo_v1';
export const BUNDLE_KEY_STORAGE = 'cityflow_bundle_key_v1';
export const BUNDLE_LOCAL_STORAGE = 'cityflow_bundle_local_v1';
export const ALT_OPS_STORAGE = 'cityflow_alt_ops_v1';
export const BUNDLE_DONE_STORAGE = 'cityflow_bundle_done_v1';
export const THEME_KEY = 'cityflow_theme';
export const WIDE_QUERY = '(min-width: 820px)';
// Scroll distance before the phone header may slide its title row away.
export const COMPACT_HEADER_AFTER_PX = 96;
// Sibling app on the same GitHub Pages site, resolved at runtime so no account name lives in the code
export const WEATHER_APP_URL = new URL('../weather/', window.location.href).href;

function readThemeChoice() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch (_err) {
    return 'auto';
  }
}

function mediaSignal(query) {
  const mq = window.matchMedia ? window.matchMedia(query) : null;
  const s = signal(Boolean(mq && mq.matches));
  if (mq) {
    const onChange = () => s.set(mq.matches);
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }
  return s;
}

export function minuteNow() {
  const d = new Date();
  d.setSeconds(0, 0);
  return d;
}

/* ---------- Store ---------- */
export const S = {
  config: signal({ apiUrl: '', accessKey: '' }, {
    equals: (a, b) => a.apiUrl === b.apiUrl && a.accessKey === b.accessKey,
  }),
  bundleKey: signal(''),
  previewMode: signal(false),
  // Payload objects are sometimes edited in place, so every set notifies.
  payload: signal(null, { equals: false }),
  cityIdx: signal(0),
  dayIdx: signal(0),
  filter: signal('All'),
  selectedKey: signal(null),
  detailKey: signal(null),
  preferSimple: signal(false),
  expanded: signal(new Set(), { equals: false }),
  sync: signal({ status: 'demo', label: 'Demo' }, {
    equals: (a, b) => a.status === b.status && a.label === b.label,
  }),
  lastSyncedAt: signal(null),
  tab: signal('plan'),
  wide: mediaSignal(WIDE_QUERY),
  systemDark: mediaSignal('(prefers-color-scheme: dark)'),
  reducedMotion: mediaSignal('(prefers-reduced-motion: reduce)'),
  theme: signal(readThemeChoice()),
  now: signal(minuteNow(), { equals: (a, b) => a.getTime() === b.getTime() }),
  modal: signal(null),
  cityMenuOpen: signal(false),
  toast: signal(null),
  mapReady: signal(false),
  mapFocus: signal(null),
  markersVersion: signal(0),
  hideDone: signal(false),
  userPos: signal(null),
  online: signal(typeof navigator === 'undefined' ? true : navigator.onLine !== false),
  cpLogs: signal(readCpLogs(), { equals: false }),
};

const CP_STORAGE_KEY = 'cityflow_cp_v1';

function readCpLogs() {
  try {
    const raw = localStorage.getItem(CP_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_err) {
    return {};
  }
}

function writeCpLogs(obj) {
  try {
    localStorage.setItem(CP_STORAGE_KEY, JSON.stringify(obj));
  } catch (_err) {
    // Ignore storage quota errors
  }
}

export function toggleCheckpointLog(stopId, cpIdx, nowMins) {
  const all = Object.assign({}, S.cpLogs.peek());
  const entry = Object.assign({}, all[stopId] || {});
  if (typeof entry[cpIdx] === 'number') {
    delete entry[cpIdx];
  } else {
    entry[cpIdx] = nowMins;
  }
  if (Object.keys(entry).length) all[stopId] = entry;
  else delete all[stopId];
  writeCpLogs(all);
  S.cpLogs.set(all);
}

export function clearCheckpointLogs(stopId) {
  const all = Object.assign({}, S.cpLogs.peek());
  if (!all[stopId]) return;
  delete all[stopId];
  writeCpLogs(all);
  S.cpLogs.set(all);
}

export function haptic(ms = 10) {
  try {
    if (navigator && typeof navigator.vibrate === 'function') navigator.vibrate(ms);
  } catch (_err) {
    // Vibration not supported
  }
}

export const ui = {
  cityPickedByUser: false,
  selectedCityName: '',
  dayPickedByUser: false,
  selectSource: '',
  toastSeq: 0,
  focusSeq: 0,
  editing: null,
  deleteArmed: false,
};

// Cross-module callbacks registered once at startup in src/main.js.
export const hooks = {
  actions: null,
  openConnectModal: null,
  openStopModal: null,
  closeStopModal: null,
  openPlaceModal: null,
  openAltSearch: null,
  openSearchModal: null,
};

export function markEntering(node, index) {
  if (S.reducedMotion.peek()) return;
  node.style.setProperty('--enter-delay', `${Math.min(index || 0, 10) * 32}ms`);
  node.classList.add('is-entering');
  node.addEventListener('animationend', () => node.classList.remove('is-entering'), { once: true });
}

export function isDayToday(label) {
  const parsed = parseDayDate(label);
  if (!parsed) return false;
  const now = new Date();
  return now.getMonth() === parsed.month && now.getDate() === parsed.day;
}

export function stopKey(cityName, dayLabel, stop) {
  return `${cityName}::${dayLabel}::${stop.row}::${stop.name}`;
}

export function setPayloadWithSchedule(payload, preserveStopOrder) {
  const now = S.now.peek();
  const normalized = normalizePayloadSchedule(payload, preserveStopOrder, now);
  batch(() => {
    S.payload.set(normalized);
    const list = (normalized && normalized.cities) || [];
    const ctx = buildTripDateContext(list, now);
    if (ui.cityPickedByUser && ui.selectedCityName) {
      const keptIdx = list.findIndex((c) => c.name === ui.selectedCityName);
      if (keptIdx >= 0) {
        S.cityIdx.set(keptIdx);
        if (!ui.dayPickedByUser) {
          S.dayIdx.set(pickDefaultDayIndex(list[keptIdx], now, ctx));
        }
        return;
      }
    }
    const def = pickDefaultCityAndDay(list, now);
    S.cityIdx.set(def.cityIdx);
    if (!ui.dayPickedByUser || !ui.cityPickedByUser) {
      S.dayIdx.set(def.dayIdx);
    }
  });
}

/* =====================================================================
 * Derived state (computed)
 * ===================================================================== */

// Payload-shaped values are edited in place, so they always propagate.
const ALWAYS = { equals: false };
const sameList = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

export const cities = computed(() => {
  const p = S.payload();
  return p && Array.isArray(p.cities) ? p.cities : [];
}, ALWAYS);

export const activeCityIdx = computed(() => {
  const n = cities().length;
  const i = S.cityIdx();
  return i >= 0 && i < n ? i : 0;
});

export const city = computed(() => cities()[activeCityIdx()] || null, ALWAYS);

export const activeDayIdx = computed(() => {
  const c = city();
  const n = c && Array.isArray(c.days) ? c.days.length : 0;
  const i = S.dayIdx();
  return i >= 0 && i < n ? i : 0;
});

export const day = computed(() => {
  const c = city();
  return c && Array.isArray(c.days) && c.days.length ? c.days[activeDayIdx()] : null;
}, ALWAYS);

export const dayStops = computed(() => {
  const d = day();
  return d && Array.isArray(d.stops) ? d.stops : [];
}, ALWAYS);

export const chips = computed(() => {
  const tags = [];
  dayStops().forEach((s) => {
    if (s.tag && !tags.includes(s.tag)) tags.push(s.tag);
  });
  return ['All', 'Must-See', ...tags];
}, { equals: sameList });

export const activeFilter = computed(() => (chips().includes(S.filter()) ? S.filter() : 'All'));

export const shownStops = computed(() => {
  const stops = S.hideDone() ? dayStops().filter((s) => !s.done) : dayStops();
  const f = activeFilter();
  if (f === 'All') return stops;
  if (f === 'Must-See') return stops.filter((s) => s.tier === '#1 Must');
  return stops.filter((s) => (s.tag || '').toLowerCase() === f.toLowerCase());
}, ALWAYS);

export const mode = computed(() => (S.previewMode() ? 'preview' : S.config().apiUrl ? 'sheet' : S.bundleKey() ? 'bundle' : 'demo'));

export const isDark = computed(() => S.theme() === 'dark' || (S.theme() === 'auto' && S.systemDark()));

export const today = computed(() => {
  const n = S.now();
  return { year: n.getFullYear(), month: n.getMonth(), day: n.getDate(), key: localTodayKey(n) };
}, { equals: (a, b) => a.key === b.key });

export const tripDateContext = computed(() => {
  today();
  return buildTripDateContext(cities(), S.now.peek());
}, ALWAYS);

export const cityGroups = computed(() => groupCitiesForDisplay(cities(), S.now()), ALWAYS);

export const sameDayPeers = computed(() => findSameDayPeerCities(cities(), activeCityIdx(), activeDayIdx(), S.now()), ALWAYS);

export const nextStep = computed(() => findNextChronologicalStep(cities(), activeCityIdx(), activeDayIdx(), S.now()), ALWAYS);

export const prevStep = computed(() => findPrevChronologicalStep(cities(), activeCityIdx(), activeDayIdx(), S.now()), ALWAYS);

export function labelIsToday(label, t, cityObj) {
  if (cityObj && Array.isArray(cityObj.days)) {
    const idx = cityObj.days.findIndex((d) => d.label === label);
    if (idx >= 0) return isCityDayToday(cityObj, idx, S.now.peek(), tripDateContext.peek());
  }
  const parsed = parseDayDate(label);
  return Boolean(parsed && parsed.month === t.month && parsed.day === t.day);
}

export function keyFor(stop) {
  const c = city.peek();
  const d = day.peek();
  return stopKey(c ? c.name : '', d ? d.label : '', stop);
}

export function hasCoords(stop) {
  return typeof stop.lat === 'number' && typeof stop.lng === 'number' && Number.isFinite(stop.lat) && Number.isFinite(stop.lng);
}

// Where "now" falls in today's plan. Null unless the open day is today.
export const live = computed(() => {
  const c = city();
  const d = day();
  const dIdx = activeDayIdx();
  if (!c || !d || !isCityDayToday(c, dIdx, S.now(), tripDateContext())) return null;
  const now = S.now();
  const mins = now.getHours() * 60 + now.getMinutes();
  const stops = d.stops || [];
  const status = new Map();
  let current = null;
  let next = null;
  stops.forEach((s, i) => {
    const w = stopWindow(stops, i);
    if (!w) return;
    const k = stopKey(c.name, d.label, s);
    if (w.end <= mins) status.set(k, 'past');
    else if (w.start <= mins) {
      status.set(k, 'now');
      if (!current) current = { stop: s, key: k, w };
    } else if (!next) {
      next = { stop: s, key: k, w };
      status.set(k, 'next');
    }
  });
  return { mins, status, current, next, done: !current && !next && status.size > 0 };
}, ALWAYS);

export function showToast(msg, tone, action) {
  const text = String(msg || '');
  const t = tone || (/fail|could not|error|wrong|invalid|offline|ignored|must /i.test(text) ? 'err' : 'ok');
  S.toast.set({ text, tone: t, id: (ui.toastSeq += 1), action: action || null });
}

export function setSyncIndicator(status, label) {
  S.sync.set({ status, label });
}

// A stop's key includes its name, so a swap gives the card a new key. Carry
// the open and selected state across so the card stays where it was.
export function rekeyStop(oldKey, newKey) {
  if (oldKey === newKey) return;
  const exp = S.expanded.peek();
  if (exp.has(oldKey)) {
    const next = new Set(exp);
    next.delete(oldKey);
    next.add(newKey);
    S.expanded.set(next);
  }
  if (S.selectedKey.peek() === oldKey) S.selectedKey.set(newKey);
  if (S.detailKey.peek() === oldKey) S.detailKey.set(newKey);
}


export function syncTopbarHeightVar() {
  const topbar = $('topbar');
  if (topbar) {
    const hgt = Math.ceil(topbar.offsetHeight);
    if (hgt > 0) document.documentElement.style.setProperty('--topbar-h', `${hgt}px`);
    // How far the compact header slides up: the title row plus the gap
    // above the day strip, so the day tiles land where the row was.
    const strip = topbar.querySelector('.day-strip-wrap');
    if (strip) {
      const slide = Math.ceil(strip.offsetTop - parseFloat(getComputedStyle(topbar).paddingTop || '0'));
      if (slide > 0) document.documentElement.style.setProperty('--topbar-slide', `${slide}px`);
    }
  }
}

export function resetSelection() {
  S.cityIdx.set(0);
  S.dayIdx.set(0);
  S.filter.set('All');
  S.selectedKey.set(null);
  S.detailKey.set(null);
  S.expanded.set(new Set());
  ui.cityPickedByUser = false;
  ui.selectedCityName = '';
  ui.dayPickedByUser = false;
}
