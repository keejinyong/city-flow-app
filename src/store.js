/* Reactive signal store, derived schedule state, and shared UI hooks. */
import { $ } from './dom.js';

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
};

export const ui = {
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
};

export function markEntering(node, index) {
  if (S.reducedMotion.peek()) return;
  node.style.setProperty('--enter-delay', `${Math.min(index || 0, 10) * 32}ms`);
  node.classList.add('is-entering');
  node.addEventListener('animationend', () => node.classList.remove('is-entering'), { once: true });
}

const MONTH_INDEX = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

export function parseStartMinutes(rawTime) {
  const s = String(rawTime || '').trim();
  if (!s) return Number.POSITIVE_INFINITY;
  // Match 24h or 12h start time such as "08:35-09:15", "9:00 SHARP", "2:15 PM"
  const m = s.match(/(\d{1,2}):(\d{2})\s*(am|pm)?/i);
  if (m) {
    let h = Number(m[1]);
    const min = Number(m[2]);
    const meridiem = (m[3] || '').toLowerCase();
    if (meridiem === 'pm' && h < 12) h += 12;
    if (meridiem === 'am' && h === 12) h = 0;
    if (h >= 0 && h <= 29 && min >= 0 && min <= 59) {
      return h * 60 + min;
    }
  }
  const lower = s.toLowerCase();
  if (lower.includes('morning')) return 9 * 60;
  if (lower.includes('lunch') || lower.includes('midday')) return 12 * 60 + 30;
  if (lower.includes('afternoon')) return 14 * 60 + 30;
  if (lower.includes('evening') || lower.includes('dinner')) return 19 * 60;
  if (lower.includes('night')) return 21 * 60 + 30;
  return Number.POSITIVE_INFINITY;
}

export function parseDayDate(label) {
  const s = String(label || '');
  // Match "Mon 7 Dec", "8 Dec", "Dec 8", "14 Jan"
  let m = s.match(/\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\b/i);
  if (m) {
    const month = MONTH_INDEX[m[2].toLowerCase()];
    const day = Number(m[1]);
    if (month !== undefined && day >= 1 && day <= 31) return { month, day };
  }
  m = s.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})\b/i);
  if (m) {
    const month = MONTH_INDEX[m[1].toLowerCase()];
    const day = Number(m[2]);
    if (month !== undefined && day >= 1 && day <= 31) return { month, day };
  }
  return null;
}

export function isDayToday(label) {
  const parsed = parseDayDate(label);
  if (!parsed) return false;
  const now = new Date();
  return now.getMonth() === parsed.month && now.getDate() === parsed.day;
}

export function splitDayLabel(label) {
  const raw = String(label || '').trim();
  const parenIdx = raw.indexOf('(');
  if (parenIdx > 0 && raw.endsWith(')')) {
    return {
      shortLabel: raw.slice(0, parenIdx).trim(),
      subtitle: raw.slice(parenIdx + 1, -1).trim(),
    };
  }
  return { shortLabel: raw, subtitle: '' };
}

export function sortStopsChronologically(stops) {
  if (!Array.isArray(stops)) return [];
  return stops
    .map((stop, index) => ({ stop, index, mins: parseStartMinutes(stop.time) }))
    .sort((a, b) => (a.mins !== b.mins ? a.mins - b.mins : a.index - b.index))
    .map((item) => item.stop);
}

export function isDaySortedByTime(day) {
  if (!day || !Array.isArray(day.stops) || day.stops.length < 2) return true;
  let prev = -1;
  for (const s of day.stops) {
    const cur = parseStartMinutes(s.time);
    if (cur < prev) return false;
    prev = cur;
  }
  return true;
}

export function normalizePayloadSchedule(payload, preserveStopOrder) {
  if (!payload || !Array.isArray(payload.cities)) return payload;
  payload.cities.forEach((city) => {
    if (!Array.isArray(city.days)) return;
    // Sort days chronologically if dates are parseable (wrap Dec -> Jan cleanly)
    const dated = city.days.map((d, idx) => ({ d, idx, dt: parseDayDate(d.label) }));
    const hasDec = dated.some((x) => x.dt && x.dt.month === 11);
    const hasJan = dated.some((x) => x.dt && x.dt.month <= 2);
    if (dated.every((x) => x.dt)) {
      dated.sort((a, b) => {
        const am = hasDec && hasJan && a.dt.month <= 2 ? a.dt.month + 12 : a.dt.month;
        const bm = hasDec && hasJan && b.dt.month <= 2 ? b.dt.month + 12 : b.dt.month;
        if (am !== bm) return am - bm;
        if (a.dt.day !== b.dt.day) return a.dt.day - b.dt.day;
        return a.idx - b.idx;
      });
      city.days = dated.map((x) => x.d);
    }
    if (!preserveStopOrder) {
      city.days.forEach((day) => {
        day.stops = sortStopsChronologically(day.stops);
      });
    }
  });
  return payload;
}

export function pickDefaultDayIndex(city) {
  if (!city || !Array.isArray(city.days) || !city.days.length) return 0;
  const todayIdx = city.days.findIndex((d) => isDayToday(d.label));
  return todayIdx >= 0 ? todayIdx : 0;
}


export function stopKey(cityName, dayLabel, stop) {
  return `${cityName}::${dayLabel}::${stop.row}::${stop.name}`;
}

export function setPayloadWithSchedule(payload, preserveStopOrder) {
  const normalized = normalizePayloadSchedule(payload, preserveStopOrder);
  batch(() => {
    S.payload.set(normalized);
    if (!ui.dayPickedByUser) {
      const list = (normalized && normalized.cities) || [];
      S.dayIdx.set(pickDefaultDayIndex(list[S.cityIdx.peek()] || list[0]));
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
  return i < n ? i : 0;
});

export const city = computed(() => cities()[activeCityIdx()] || null, ALWAYS);

export const activeDayIdx = computed(() => {
  const c = city();
  const n = c && Array.isArray(c.days) ? c.days.length : 0;
  const i = S.dayIdx();
  return i < n ? i : 0;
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
  const stops = dayStops();
  const f = activeFilter();
  if (f === 'All') return stops;
  if (f === 'Must-See') return stops.filter((s) => s.tier === '#1 Must');
  return stops.filter((s) => (s.tag || '').toLowerCase() === f.toLowerCase());
}, ALWAYS);

export const mode = computed(() => (S.previewMode() ? 'preview' : S.config().apiUrl ? 'sheet' : S.bundleKey() ? 'bundle' : 'demo'));

export const isDark = computed(() => S.theme() === 'dark' || (S.theme() === 'auto' && S.systemDark()));

export const today = computed(() => {
  const n = S.now();
  return { month: n.getMonth(), day: n.getDate() };
}, { equals: (a, b) => a.month === b.month && a.day === b.day });

export function labelIsToday(label, t) {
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

// Start and end minutes for a stop: explicit "09:00-10:30" range, else up to
// the next stop (max 2h), else one hour.
export function stopWindow(stops, i) {
  const s = stops[i];
  const start = parseStartMinutes(s.time);
  if (!Number.isFinite(start)) return null;
  const m = String(s.time || '').match(/\d{1,2}:\d{2}\s*(?:am|pm)?\s*[-–]\s*(\d{1,2}:\d{2}\s*(?:am|pm)?)/i);
  let end = m ? parseStartMinutes(m[1]) : NaN;
  if (Number.isFinite(end) && end <= start) end += 24 * 60;
  if (!Number.isFinite(end)) {
    const later = stops.slice(i + 1).map((x) => parseStartMinutes(x.time)).find((v) => Number.isFinite(v) && v > start);
    end = later ? Math.min(later, start + 120) : start + 60;
  }
  return { start, end };
}

// Where "now" falls in today's plan. Null unless the open day is today.
export const live = computed(() => {
  const c = city();
  const d = day();
  if (!c || !d || !labelIsToday(d.label, today())) return null;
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
  S.expanded.set(new Set());
  ui.dayPickedByUser = false;
}
