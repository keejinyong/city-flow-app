/* Pure date parsing, chronological city/day/stop sorting, and current-place matching.
 * Zero DOM dependencies so it runs identically in the browser and in Node unit tests.
 */

export const MONTH_INDEX = {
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

const MONTH_RE = '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const DAY_MONTH_RE = new RegExp(`\\b(\\d{1,2})\\s+${MONTH_RE}(?:\\s+(20\\d{2}))?\\b`, 'i');
const MONTH_DAY_RE = new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:,?\\s+(20\\d{2}))?\\b`, 'i');
const GLOBAL_DAY_MONTH_RE = new RegExp(`\\b(\\d{1,2})\\s+${MONTH_RE}(?:\\s+(20\\d{2}))?\\b`, 'gi');
const GLOBAL_MONTH_DAY_RE = new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:,?\\s+(20\\d{2}))?\\b`, 'gi');
const SAME_MONTH_RANGE_RE = new RegExp(`\\b(\\d{1,2})\\s*[-–—]\\s*(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\\s+)?(\\d{1,2})\\s+${MONTH_RE}(?:\\s+(20\\d{2}))?\\b`, 'i');
const MS_PER_DAY = 86400000;

export function epochDay(year, month, day) {
  return Math.floor(Date.UTC(year, month, day) / MS_PER_DAY);
}

export function localTodayKey(now) {
  const d = now instanceof Date ? now : new Date();
  return epochDay(d.getFullYear(), d.getMonth(), d.getDate());
}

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

// Start and end minutes for a stop: explicit "09:00-10:30" range, else up to
// the next stop (max 2h), else one hour.
export function stopWindow(stops, i) {
  const s = stops[i];
  if (!s) return null;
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

export function parseDayDate(label) {
  const s = String(label || '');
  let m = s.match(DAY_MONTH_RE);
  if (m) {
    const month = MONTH_INDEX[m[2].toLowerCase()];
    const day = Number(m[1]);
    const year = m[3] ? Number(m[3]) : null;
    if (month !== undefined && day >= 1 && day <= 31) return { month, day, year };
  }
  m = s.match(MONTH_DAY_RE);
  if (m) {
    const month = MONTH_INDEX[m[1].toLowerCase()];
    const day = Number(m[2]);
    const year = m[3] ? Number(m[3]) : null;
    if (month !== undefined && day >= 1 && day <= 31) return { month, day, year };
  }
  return null;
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

function extractYears(text) {
  const matches = String(text || '').match(/\b(20\d{2})\b/g) || [];
  const years = [];
  matches.forEach((raw) => {
    const n = Number(raw);
    if (Number.isFinite(n) && !years.includes(n)) years.push(n);
  });
  return years;
}

// Infer a year for a month/day without an explicit year by checking explicit
// city years, trip-wide year anchors, or nearest date to refDate.
function resolveYear(month, day, explicitYear, cityYears, cityMonths, tripContext, refDate) {
  if (Number.isFinite(explicitYear)) return explicitYear;
  const years = Array.isArray(cityYears) ? cityYears : [];
  const months = Array.isArray(cityMonths) ? cityMonths : [];
  const cityCrossesYear = months.some((m) => m >= 9) && months.some((m) => m <= 4);

  if (years.length >= 2) {
    const low = Math.min(...years);
    const high = Math.max(...years);
    return month >= 6 ? low : high;
  }
  if (years.length === 1) {
    const y = years[0];
    if (cityCrossesYear) {
      // Single year at the end of a Dec-Jan range (e.g. "29 Dec - 5 Jan 2027") belongs to Jan.
      return month >= 9 ? y - 1 : y;
    }
    return y;
  }
  if (tripContext && tripContext.years.length) {
    if (tripContext.years.length >= 2 && tripContext.crossesYear) {
      const low = Math.min(...tripContext.years);
      const high = Math.max(...tripContext.years);
      return month >= 6 ? low : high;
    }
    const base = tripContext.years[0];
    if (tripContext.crossesYear) {
      return month <= 4 && tripContext.lateYear === base ? base + 1 : month >= 9 && tripContext.earlyYear === base ? base - 1 : base;
    }
    return base;
  }
  const ref = refDate instanceof Date ? refDate : new Date();
  const refYear = ref.getFullYear();
  const refKey = localTodayKey(ref);
  let bestYear = refYear;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const cand of [refYear - 1, refYear, refYear + 1]) {
    const dist = Math.abs(epochDay(cand, month, day) - refKey);
    if (dist < bestDist) {
      bestDist = dist;
      bestYear = cand;
    }
  }
  return bestYear;
}

export function buildTripDateContext(cities, refDate) {
  const years = [];
  const months = [];
  let lateYear = null;
  let earlyYear = null;
  (Array.isArray(cities) ? cities : []).forEach((c) => {
    const cYears = extractYears(c && c.dateRange);
    cYears.forEach((y) => {
      if (!years.includes(y)) years.push(y);
    });
    const cMonths = [];
    ((c && c.days) || []).forEach((d) => {
      const dt = parseDayDate(d && d.label);
      if (dt) {
        months.push(dt.month);
        cMonths.push(dt.month);
        if (dt.year && !years.includes(dt.year)) years.push(dt.year);
      }
    });
    if (cYears.length === 1 && cMonths.length) {
      const allLate = cMonths.every((m) => m >= 9);
      const allEarly = cMonths.every((m) => m <= 4);
      if (allLate && lateYear === null) lateYear = cYears[0];
      if (allEarly && earlyYear === null) earlyYear = cYears[0];
    }
  });
  const crossesYear = months.some((m) => m >= 9) && months.some((m) => m <= 4);
  return { years, crossesYear, lateYear, earlyYear, refDate: refDate instanceof Date ? refDate : new Date() };
}

export function parseDateRangeBounds(dateRange, refDate, tripContext) {
  const s = String(dateRange || '').trim();
  if (!s) return null;
  const years = extractYears(s);

  // Match same-month range first, e.g. "Thu 17 - Fri 18 Dec 2026" or "12–13 Dec 2026"
  const sameM = s.match(SAME_MONTH_RANGE_RE);
  if (sameM) {
    const month = MONTH_INDEX[sameM[3].toLowerCase()];
    const d1 = Number(sameM[1]);
    const d2 = Number(sameM[2]);
    const y = resolveYear(month, d1, sameM[4] ? Number(sameM[4]) : null, years, [month], tripContext, refDate);
    const startKey = epochDay(y, month, d1);
    const endKey = epochDay(y, month, d2);
    return { startKey: Math.min(startKey, endKey), endKey: Math.max(startKey, endKey) };
  }

  // Otherwise collect all explicit "D Mon" or "Mon D" occurrences in the range string
  const tokens = [];
  for (const m of s.matchAll(GLOBAL_DAY_MONTH_RE)) {
    tokens.push({ index: m.index, day: Number(m[1]), month: MONTH_INDEX[m[2].toLowerCase()], year: m[3] ? Number(m[3]) : null });
  }
  if (!tokens.length) {
    for (const m of s.matchAll(GLOBAL_MONTH_DAY_RE)) {
      tokens.push({ index: m.index, day: Number(m[2]), month: MONTH_INDEX[m[1].toLowerCase()], year: m[3] ? Number(m[3]) : null });
    }
  }
  if (!tokens.length) return null;
  tokens.sort((a, b) => a.index - b.index);
  const months = tokens.map((t) => t.month);
  const keys = tokens.map((t) => {
    const y = resolveYear(t.month, t.day, t.year, years, months, tripContext, refDate);
    return epochDay(y, t.month, t.day);
  });
  return { startKey: Math.min(...keys), endKey: Math.max(...keys) };
}

export function cityDayKeys(city, refDate, tripContext) {
  const days = (city && Array.isArray(city.days)) ? city.days : [];
  const cityYears = extractYears(city && city.dateRange);
  const parsed = days.map((d) => parseDayDate(d && d.label));
  const cityMonths = parsed.filter(Boolean).map((dt) => dt.month);
  return parsed.map((dt) => {
    if (!dt) return null;
    const y = resolveYear(dt.month, dt.day, dt.year, cityYears, cityMonths, tripContext, refDate);
    return epochDay(y, dt.month, dt.day);
  });
}

export function cityDateBounds(city, refDate, tripContext) {
  const keys = cityDayKeys(city, refDate, tripContext);
  const valid = keys.filter((k) => k !== null);
  if (valid.length) {
    return { dayKeys: keys, startKey: Math.min(...valid), endKey: Math.max(...valid) };
  }
  const fromRange = parseDateRangeBounds(city && city.dateRange, refDate, tripContext);
  if (fromRange) {
    return { dayKeys: keys, startKey: fromRange.startKey, endKey: fromRange.endKey };
  }
  return { dayKeys: keys, startKey: null, endKey: null };
}

export function normalizePayloadSchedule(payload, preserveStopOrder, refDate) {
  if (!payload || !Array.isArray(payload.cities)) return payload;
  const now = refDate instanceof Date ? refDate : new Date();
  const ctx = buildTripDateContext(payload.cities, now);

  payload.cities.forEach((city) => {
    if (!Array.isArray(city.days)) return;
    const keys = cityDayKeys(city, now, ctx);
    const hasAnyDate = keys.some((k) => k !== null);
    if (hasAnyDate) {
      const decorated = city.days.map((d, idx) => ({ d, idx, key: keys[idx] }));
      decorated.sort((a, b) => {
        if (a.key !== null && b.key !== null) {
          if (a.key !== b.key) return a.key - b.key;
          return a.idx - b.idx;
        }
        if (a.key !== null) return -1;
        if (b.key !== null) return 1;
        return a.idx - b.idx;
      });
      city.days = decorated.map((x) => x.d);
    }
    if (!preserveStopOrder) {
      city.days.forEach((day) => {
        day.stops = sortStopsChronologically(day.stops);
      });
    }
  });

  // Sort cities chronologically by earliest date, then end date, then original index.
  const decoratedCities = payload.cities.map((c, idx) => {
    const bounds = cityDateBounds(c, now, ctx);
    return { c, idx, startKey: bounds.startKey, endKey: bounds.endKey };
  });
  if (decoratedCities.some((x) => x.startKey !== null)) {
    decoratedCities.sort((a, b) => {
      if (a.startKey !== null && b.startKey !== null) {
        if (a.startKey !== b.startKey) return a.startKey - b.startKey;
        if (a.endKey !== b.endKey) return a.endKey - b.endKey;
        return a.idx - b.idx;
      }
      if (a.startKey !== null) return -1;
      if (b.startKey !== null) return 1;
      return a.idx - b.idx;
    });
    payload.cities = decoratedCities.map((x) => x.c);
  }
  return payload;
}

export function classifyCityStatus(city, now, tripContext) {
  const ref = now instanceof Date ? now : new Date();
  const todayKey = localTodayKey(ref);
  const { dayKeys, startKey, endKey } = cityDateBounds(city, ref, tripContext);
  if (startKey === null) {
    return { status: 'undated', dayKeys, startKey: null, endKey: null, todayDayIdx: -1, daysUntilStart: null, daysSinceEnd: null };
  }
  const todayDayIdx = dayKeys.findIndex((k) => k === todayKey);
  if (todayDayIdx >= 0) {
    return { status: 'today', dayKeys, startKey, endKey, todayDayIdx, daysUntilStart: 0, daysSinceEnd: 0 };
  }
  if (startKey <= todayKey && todayKey <= endKey) {
    return { status: 'active', dayKeys, startKey, endKey, todayDayIdx: -1, daysUntilStart: 0, daysSinceEnd: 0 };
  }
  if (startKey > todayKey) {
    return { status: 'upcoming', dayKeys, startKey, endKey, todayDayIdx: -1, daysUntilStart: startKey - todayKey, daysSinceEnd: null };
  }
  return { status: 'past', dayKeys, startKey, endKey, todayDayIdx: -1, daysUntilStart: null, daysSinceEnd: todayKey - endKey };
}

// Score how well a city matches the current time of day when two cities share today's date
// (e.g. morning bus out of Puerto Natales, afternoon arrival in Punta Arenas).
function scoreCityAtTime(city, dayIdx, nowMins) {
  const day = city && Array.isArray(city.days) ? city.days[dayIdx] : null;
  const stops = (day && Array.isArray(day.stops)) ? day.stops : [];
  let hasNow = false;
  let nowStart = -1;
  let soonestNext = Number.POSITIVE_INFINITY;
  let latestEnd = -1;

  stops.forEach((_s, i) => {
    const w = stopWindow(stops, i);
    if (!w) return;
    if (w.end > latestEnd) latestEnd = w.end;
    if (w.start <= nowMins && nowMins < w.end) {
      hasNow = true;
      if (w.start > nowStart) nowStart = w.start;
    } else if (w.start > nowMins && w.start < soonestNext) {
      soonestNext = w.start;
    }
  });

  if (hasNow) return { tier: 3, primary: nowStart, secondary: latestEnd };
  if (Number.isFinite(soonestNext)) return { tier: 2, primary: -soonestNext, secondary: latestEnd };
  if (latestEnd >= 0) return { tier: 1, primary: latestEnd, secondary: 0 };
  return { tier: 0, primary: 0, secondary: 0 };
}

function compareTimeScores(a, b) {
  if (a.tier !== b.tier) return a.tier - b.tier;
  if (a.primary !== b.primary) return a.primary - b.primary;
  return a.secondary - b.secondary;
}

export function pickDefaultDayIndex(city, now, tripContext) {
  if (!city || !Array.isArray(city.days) || !city.days.length) return 0;
  const ref = now instanceof Date ? now : new Date();
  const todayKey = localTodayKey(ref);
  const keys = cityDayKeys(city, ref, tripContext);
  const todayIdx = keys.findIndex((k) => k === todayKey);
  if (todayIdx >= 0) return todayIdx;
  // On a split-base or gap day inside a city's span, land on the next upcoming day instead of a past day.
  const nextIdx = keys.findIndex((k) => k !== null && k > todayKey);
  if (nextIdx >= 0) return nextIdx;
  return 0;
}

export function pickDefaultCityAndDay(cities, now) {
  const list = Array.isArray(cities) ? cities : [];
  if (!list.length) return { cityIdx: 0, dayIdx: 0, isToday: false, hasCurrentTarget: false };
  const ref = now instanceof Date ? now : new Date();
  const ctx = buildTripDateContext(list, ref);
  const todayKey = localTodayKey(ref);
  const nowMins = ref.getHours() * 60 + ref.getMinutes();

  const metas = list.map((c, idx) => ({ idx, c, meta: classifyCityStatus(c, ref, ctx) }));

  // 1. Exact match on today's date (break ties on transition days by current/next time slot).
  const todayHits = metas.filter((x) => x.meta.status === 'today');
  if (todayHits.length) {
    todayHits.sort((a, b) => {
      const sa = scoreCityAtTime(a.c, a.meta.todayDayIdx, nowMins);
      const sb = scoreCityAtTime(b.c, b.meta.todayDayIdx, nowMins);
      const diff = compareTimeScores(sb, sa);
      return diff !== 0 ? diff : a.idx - b.idx;
    });
    const best = todayHits[0];
    return { cityIdx: best.idx, dayIdx: best.meta.todayDayIdx, isToday: true, hasCurrentTarget: true };
  }

  // 2. Active span (today falls between a city's first and last day, e.g. split base during a trek).
  const activeHits = metas.filter((x) => x.meta.status === 'active');
  if (activeHits.length) {
    const scored = activeHits.map((x) => {
      const nextIdx = x.meta.dayKeys.findIndex((k) => k !== null && k > todayKey);
      const nextKey = nextIdx >= 0 ? x.meta.dayKeys[nextIdx] : Number.POSITIVE_INFINITY;
      return { x, nextIdx: nextIdx >= 0 ? nextIdx : 0, nextKey };
    });
    scored.sort((a, b) => (a.nextKey !== b.nextKey ? a.nextKey - b.nextKey : a.x.idx - b.x.idx));
    return { cityIdx: scored[0].x.idx, dayIdx: scored[0].nextIdx, isToday: false, hasCurrentTarget: true };
  }

  // 3. Earliest upcoming city.
  const upcomingHits = metas.filter((x) => x.meta.status === 'upcoming');
  if (upcomingHits.length) {
    upcomingHits.sort((a, b) => (a.meta.startKey !== b.meta.startKey ? a.meta.startKey - b.meta.startKey : a.idx - b.idx));
    return { cityIdx: upcomingHits[0].idx, dayIdx: 0, isToday: false, hasCurrentTarget: true };
  }

  // 4. All dated cities are in the past: open the most recently visited city.
  const pastHits = metas.filter((x) => x.meta.status === 'past');
  if (pastHits.length) {
    pastHits.sort((a, b) => (b.meta.endKey !== a.meta.endKey ? b.meta.endKey - a.meta.endKey : b.idx - a.idx));
    return { cityIdx: pastHits[0].idx, dayIdx: 0, isToday: false, hasCurrentTarget: false };
  }

  // 5. Undated fallback (Demo mode).
  return { cityIdx: 0, dayIdx: 0, isToday: false, hasCurrentTarget: false };
}

// Group cities for the City Picker and Trip Overview:
// Current & upcoming cities first in date order (with the primary live city at the top),
// and completed past cities grouped quietly underneath.
export function groupCitiesForDisplay(cities, now) {
  const list = Array.isArray(cities) ? cities : [];
  const ref = now instanceof Date ? now : new Date();
  const ctx = buildTripDateContext(list, ref);
  const def = pickDefaultCityAndDay(list, ref);

  const current = [];
  const upcoming = [];
  const past = [];
  const undated = [];

  list.forEach((c, idx) => {
    const meta = classifyCityStatus(c, ref, ctx);
    const item = {
      city: c,
      idx,
      status: meta.status,
      startKey: meta.startKey,
      endKey: meta.endKey,
      todayDayIdx: meta.todayDayIdx,
      daysUntilStart: meta.daysUntilStart,
      daysSinceEnd: meta.daysSinceEnd,
      isPrimary: def.hasCurrentTarget && idx === def.cityIdx,
    };
    if (meta.status === 'today' || meta.status === 'active') current.push(item);
    else if (meta.status === 'upcoming') upcoming.push(item);
    else if (meta.status === 'past') past.push(item);
    else undated.push(item);
  });

  current.sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    if (a.status !== b.status) return a.status === 'today' ? -1 : 1;
    if (a.startKey !== b.startKey) return a.startKey - b.startKey;
    return a.idx - b.idx;
  });
  upcoming.sort((a, b) => (a.startKey !== b.startKey ? a.startKey - b.startKey : a.idx - b.idx));
  past.sort((a, b) => (a.startKey !== b.startKey ? a.startKey - b.startKey : a.idx - b.idx));

  return {
    currentAndUpcoming: [...current, ...upcoming, ...undated],
    past,
    defaultTarget: def,
  };
}

function dayEarliestMinutes(day) {
  const stops = (day && Array.isArray(day.stops)) ? day.stops : [];
  let min = Number.POSITIVE_INFINITY;
  stops.forEach((s) => {
    const m = parseStartMinutes(s.time);
    if (m < min) min = m;
  });
  return min;
}

// Find any other city that also has stops scheduled on the exact same calendar date
// (travel / split-base transition days like Thu 17 Dec in Puerto Natales + Punta Arenas).
export function findSameDayPeerCities(cities, cityIdx, dayIdx, now) {
  const list = Array.isArray(cities) ? cities : [];
  const curCity = list[cityIdx];
  if (!curCity || !Array.isArray(curCity.days) || !curCity.days[dayIdx]) return [];
  const ref = now instanceof Date ? now : new Date();
  const ctx = buildTripDateContext(list, ref);
  const curKeys = cityDayKeys(curCity, ref, ctx);
  const targetKey = curKeys[dayIdx];
  if (targetKey === null) return [];

  const curStart = dayEarliestMinutes(curCity.days[dayIdx]);
  const peers = [];
  list.forEach((other, oIdx) => {
    if (oIdx === cityIdx || !Array.isArray(other.days)) return;
    const oKeys = cityDayKeys(other, ref, ctx);
    const matchDayIdx = oKeys.findIndex((k) => k === targetKey);
    if (matchDayIdx < 0) return;
    const otherStart = dayEarliestMinutes(other.days[matchDayIdx]);
    let relation = 'same-day';
    if (Number.isFinite(curStart) && Number.isFinite(otherStart)) {
      if (otherStart < curStart) relation = 'earlier';
      else if (otherStart > curStart) relation = 'later';
    }
    peers.push({
      cityIdx: oIdx,
      dayIdx: matchDayIdx,
      city: other,
      day: other.days[matchDayIdx],
      relation,
      stopCount: (other.days[matchDayIdx].stops || []).length,
    });
  });
  return peers;
}

// Next chronological step after (cityIdx, dayIdx): next day in the same city,
// or the next city in date order (preferring a same-day later handover city first).
export function findNextChronologicalStep(cities, cityIdx, dayIdx, now) {
  const list = Array.isArray(cities) ? cities : [];
  const curCity = list[cityIdx];
  if (!curCity || !Array.isArray(curCity.days)) return null;

  if (dayIdx + 1 < curCity.days.length) {
    return { kind: 'day', cityIdx, dayIdx: dayIdx + 1, city: curCity, day: curCity.days[dayIdx + 1] };
  }

  // On the last day of a city, check if another city continues later on the exact same date.
  const peers = findSameDayPeerCities(list, cityIdx, dayIdx, now);
  const laterPeer = peers.find((p) => p.relation === 'later');
  if (laterPeer) {
    return { kind: 'city', cityIdx: laterPeer.cityIdx, dayIdx: laterPeer.dayIdx, city: laterPeer.city, day: laterPeer.day };
  }

  // Otherwise advance to the earliest next city starting on or after this city's last day.
  const ref = now instanceof Date ? now : new Date();
  const ctx = buildTripDateContext(list, ref);
  const curKeys = cityDayKeys(curCity, ref, ctx);
  const lastKey = curKeys[dayIdx];
  if (lastKey !== null) {
    let best = null;
    list.forEach((other, oIdx) => {
      if (oIdx === cityIdx || !Array.isArray(other.days) || !other.days.length) return;
      const oKeys = cityDayKeys(other, ref, ctx);
      const nextDayIdx = oKeys.findIndex((k) => k !== null && k > lastKey);
      if (nextDayIdx < 0) return;
      const nextKey = oKeys[nextDayIdx];
      if (!best || nextKey < best.key) {
        best = { key: nextKey, kind: 'city', cityIdx: oIdx, dayIdx: nextDayIdx, city: other, day: other.days[nextDayIdx] };
      }
    });
    if (best) return best;
  }

  if (cityIdx + 1 < list.length && list[cityIdx + 1].days && list[cityIdx + 1].days.length) {
    return { kind: 'city', cityIdx: cityIdx + 1, dayIdx: 0, city: list[cityIdx + 1], day: list[cityIdx + 1].days[0] };
  }
  return null;
}

// Previous chronological step before (cityIdx, dayIdx): previous day in the same city,
// or the previous city in date order (preferring a same-day earlier handover city first).
export function findPrevChronologicalStep(cities, cityIdx, dayIdx, now) {
  const list = Array.isArray(cities) ? cities : [];
  const curCity = list[cityIdx];
  if (!curCity || !Array.isArray(curCity.days)) return null;

  if (dayIdx > 0) {
    return { kind: 'day', cityIdx, dayIdx: dayIdx - 1, city: curCity, day: curCity.days[dayIdx - 1] };
  }

  // On the first day of a city, check if another city came earlier on the exact same date.
  const peers = findSameDayPeerCities(list, cityIdx, dayIdx, now);
  const earlierPeer = peers.find((p) => p.relation === 'earlier');
  if (earlierPeer) {
    return { kind: 'city', cityIdx: earlierPeer.cityIdx, dayIdx: earlierPeer.dayIdx, city: earlierPeer.city, day: earlierPeer.day };
  }

  // Otherwise step back to the latest previous city day before this city's first day.
  const ref = now instanceof Date ? now : new Date();
  const ctx = buildTripDateContext(list, ref);
  const curKeys = cityDayKeys(curCity, ref, ctx);
  const firstKey = curKeys[dayIdx];
  if (firstKey !== null) {
    let best = null;
    list.forEach((other, oIdx) => {
      if (oIdx === cityIdx || !Array.isArray(other.days) || !other.days.length) return;
      const oKeys = cityDayKeys(other, ref, ctx);
      let prevDayIdx = -1;
      for (let i = oKeys.length - 1; i >= 0; i -= 1) {
        if (oKeys[i] !== null && oKeys[i] < firstKey) {
          prevDayIdx = i;
          break;
        }
      }
      if (prevDayIdx < 0) return;
      const prevKey = oKeys[prevDayIdx];
      if (!best || prevKey > best.key) {
        best = { key: prevKey, kind: 'city', cityIdx: oIdx, dayIdx: prevDayIdx, city: other, day: other.days[prevDayIdx] };
      }
    });
    if (best) return best;
  }

  if (cityIdx > 0 && list[cityIdx - 1].days && list[cityIdx - 1].days.length) {
    const prevCity = list[cityIdx - 1];
    const lastIdx = prevCity.days.length - 1;
    return { kind: 'city', cityIdx: cityIdx - 1, dayIdx: lastIdx, city: prevCity, day: prevCity.days[lastIdx] };
  }
  return null;
}

export function isCityDayToday(city, dayIdx, now, tripContext) {
  if (!city || !Array.isArray(city.days) || dayIdx < 0 || dayIdx >= city.days.length) return false;
  const ref = now instanceof Date ? now : new Date();
  const keys = cityDayKeys(city, ref, tripContext);
  return keys[dayIdx] === localTodayKey(ref);
}

export function isDayLabelToday(label, cityDateRange, now, tripContext) {
  const dt = parseDayDate(label);
  if (!dt) return false;
  const ref = now instanceof Date ? now : new Date();
  const cityYears = extractYears(cityDateRange);
  const y = resolveYear(dt.month, dt.day, dt.year, cityYears, [dt.month], tripContext, ref);
  return epochDay(y, dt.month, dt.day) === localTodayKey(ref);
}
