/*
 * City Flow place planner: decides which day and which gap in that day a new
 * place fits best, then builds a stop in the same shape as the published ones.
 *
 * Pure functions only (no DOM, no network) so it runs in the browser as
 * window.PlacePlanner and in Node for tests via require('./place-planner.js').
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PlacePlanner = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };

  // ---------- small helpers ----------

  function isNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function fmtClock(mins) {
    if (!isNum(mins)) return '';
    const m = ((Math.round(mins) % 1440) + 1440) % 1440;
    return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
  }

  function ceil5(mins) {
    return Math.ceil(mins / 5) * 5;
  }

  function haversineKm(a, b) {
    if (!a || !b || !isNum(a.lat) || !isNum(a.lng) || !isNum(b.lat) || !isNum(b.lng)) return null;
    const R = 6371;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const h =
      Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // City streets are not straight lines: 1.3x road factor, 4.8 km/h walking.
  // Beyond ~20 min on foot assume subway or cab: ~10 min overhead + 20 km/h.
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

  // ---------- stop times ----------

  function parseClock(str) {
    const m = String(str || '').match(/(\d{1,2}):(\d{2})\s*(am|pm)?/i);
    if (!m) return null;
    let h = Number(m[1]);
    const min = Number(m[2]);
    const mer = (m[3] || '').toLowerCase();
    if (mer === 'pm' && h < 12) h += 12;
    if (mer === 'am' && h === 12) h = 0;
    if (h > 29 || min > 59) return null;
    return h * 60 + min;
  }

  // "08:35-09:15" -> {start, end}; "22:20 SHARP" -> point in time; "Flex" -> null
  function parseTimeRange(timeStr) {
    const s = String(timeStr || '');
    const all = s.match(/\d{1,2}:\d{2}\s*(?:am|pm)?/gi) || [];
    if (!all.length) return null;
    const start = parseClock(all[0]);
    if (!isNum(start)) return null;
    let end = all.length > 1 ? parseClock(all[1]) : null;
    if (!isNum(end)) end = start + 15;
    if (end < start) end += 1440;
    return { start, end };
  }

  // Stops that must not move: cutoffs, "SHARP" times, one-night events.
  function isFixedStop(stop) {
    if (!stop) return false;
    if (stop.tier === 'Cutoff') return true;
    const text = `${stop.time || ''} ${stop.quickTip || ''}`;
    return /\bSHARP\b|\bONLY\b|ticketed|reservation at/i.test(text);
  }

  // ---------- categories ----------

  // Each profile: tag (City Flow enum), dwell minutes, preferred visit windows.
  const PROFILES = {
    coffee: { tag: 'Coffee', dwell: 30, kind: 'coffee stop', windows: [[420, 690], [840, 990]] },
    bakery: { tag: 'Food', dwell: 25, kind: 'bakery stop', windows: [[420, 720], [840, 990]] },
    restaurant: { tag: 'Food', dwell: 75, kind: 'meal', windows: [[690, 840], [1050, 1290]] },
    bar: { tag: 'Drink', dwell: 60, kind: 'drink', windows: [[1020, 1440]] },
    museum: { tag: 'Art', dwell: 100, kind: 'museum visit', windows: [[600, 1020]] },
    gallery: { tag: 'Art', dwell: 35, kind: 'gallery stop', windows: [[600, 1080]] },
    shop: { tag: 'Shops', dwell: 30, kind: 'shop stop', windows: [[660, 1140]] },
    sight: { tag: 'Art', dwell: 40, kind: 'sightseeing stop', windows: [[540, 1080]] },
    other: { tag: 'Shops', dwell: 40, kind: 'stop', windows: [[600, 1140]] },
  };

  function profileForTypes(types) {
    const t = (types || []).map((x) => String(x).toLowerCase()).join(' ');
    let key = 'other';
    if (/coffee|cafe(?!teria)/.test(t)) key = 'coffee';
    else if (/bakery|pastry|dessert|ice_cream|confectionery/.test(t)) key = 'bakery';
    else if (/\bbar\b|wine_bar|pub|night_club|cocktail|biergarten|brewery/.test(t)) key = 'bar';
    else if (/restaurant|food|meal|diner|deli|pizza|ramen|sushi|steak|seafood|fast_food/.test(t)) key = 'restaurant';
    else if (/museum/.test(t)) key = 'museum';
    else if (/art_gallery|gallery|arts_centre/.test(t)) key = 'gallery';
    else if (/store|shop|clothes|clothing|boutique|mall|market|book|jewel|shoe|outdoor|department/.test(t)) key = 'shop';
    else if (/tourist_attraction|attraction|park|landmark|monument|viewpoint|church|temple|historic/.test(t)) key = 'sight';
    return { key, ...PROFILES[key] };
  }

  // ---------- opening hours ----------
  // Normalised form: { periods: [{ day: 0-6, open: mins, close: mins }] } where
  // close may exceed 1440 for overnight hours, or { alwaysOpen: true }.

  function hoursFromGooglePeriods(periods) {
    if (!Array.isArray(periods) || !periods.length) return null;
    const out = [];
    for (const p of periods) {
      const o = p && p.open;
      if (!o || !isNum(o.day)) continue;
      const open = (o.hour || 0) * 60 + (o.minute || 0);
      const c = p.close;
      if (!c) return { alwaysOpen: true };
      let close = (c.hour || 0) * 60 + (c.minute || 0);
      if (c.day !== o.day || close <= open) close += 1440;
      out.push({ day: o.day, open, close });
    }
    return out.length ? { periods: out } : null;
  }

  const OSM_DAYS = { mo: 1, tu: 2, we: 3, th: 4, fr: 5, sa: 6, su: 0 };

  function expandOsmDays(spec) {
    const days = new Set();
    for (const part of spec.split(',')) {
      const m = part.trim().toLowerCase().match(/^(mo|tu|we|th|fr|sa|su)(?:\s*-\s*(mo|tu|we|th|fr|sa|su))?$/);
      if (!m) return null;
      const order = [1, 2, 3, 4, 5, 6, 0];
      const a = order.indexOf(OSM_DAYS[m[1]]);
      const b = m[2] ? order.indexOf(OSM_DAYS[m[2]]) : a;
      for (let i = a; ; i = (i + 1) % 7) {
        days.add(order[i]);
        if (i === b) break;
      }
    }
    return days;
  }

  // Handles the common OSM forms: "Mo-Sa 10:00-19:00; Su 11:00-18:00", "24/7",
  // "Mo-Fr 08:00-12:00,13:00-17:00", "Su off". Returns null when unsure.
  function parseOsmHours(str) {
    const s = String(str || '').trim();
    if (!s) return null;
    if (/^24\/7$/.test(s)) return { alwaysOpen: true };
    const byDay = new Map();
    for (const rule of s.split(';')) {
      const r = rule.trim();
      if (!r) continue;
      const m = r.match(/^([A-Za-z,\s-]+?)\s+(off|closed|[\d:,\s-]+)$/i);
      let days;
      let times;
      if (m) {
        days = expandOsmDays(m[1]);
        times = m[2];
      } else if (/^[\d:,\s-]+$/.test(r)) {
        days = new Set([0, 1, 2, 3, 4, 5, 6]);
        times = r;
      } else {
        return null;
      }
      if (!days) return null;
      const ranges = [];
      if (!/off|closed/i.test(times)) {
        for (const tr of times.split(',')) {
          const tm = tr.trim().match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
          if (!tm) return null;
          const open = Number(tm[1]) * 60 + Number(tm[2]);
          let close = Number(tm[3]) * 60 + Number(tm[4]);
          if (close <= open) close += 1440;
          ranges.push([open, close]);
        }
      }
      for (const d of days) byDay.set(d, ranges);
    }
    const periods = [];
    for (const [day, ranges] of byDay) for (const [open, close] of ranges) periods.push({ day, open, close });
    return { periods, knownDays: [...byDay.keys()] };
  }

  // Returns [[open, close], ...] for that weekday, [] if closed, null if unknown.
  function windowsForWeekday(hours, weekday) {
    if (!hours) return null;
    if (hours.alwaysOpen) return [[0, 1440]];
    const list = hours.periods.filter((p) => p.day === weekday).map((p) => [p.open, p.close]);
    if (list.length) return list.sort((a, b) => a[0] - b[0]);
    if (hours.knownDays && !hours.knownDays.includes(weekday)) return null;
    return [];
  }

  function describeWindows(wins) {
    if (wins === null) return 'Hours not listed';
    if (!wins.length) return 'Closed';
    return wins.map(([o, c]) => `${fmtClock(o)}-${fmtClock(c)}`).join(', ');
  }

  // ---------- day dates ----------

  function dateForDayLabel(label, now) {
    const s = String(label || '');
    let m = s.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\b/i);
    let day;
    let month;
    if (m) {
      day = Number(m[1]);
      month = MONTHS[m[2].toLowerCase()];
    } else {
      m = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\s+(\d{1,2})\b/i);
      if (!m) return null;
      month = MONTHS[m[1].toLowerCase()];
      day = Number(m[2]);
    }
    const ref = now || new Date();
    let year = ref.getFullYear();
    // Trip spans a new year: a January label seen in December belongs to next year
    if (month < ref.getMonth() - 5) year += 1;
    else if (month > ref.getMonth() + 6) year -= 1;
    return new Date(year, month, day);
  }

  function sameDate(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  // ---------- placement ----------

  function nearestCoord(stops, from, step) {
    for (let i = from; i >= 0 && i < stops.length; i += step) {
      const s = stops[i];
      if (isNum(s.lat) && isNum(s.lng)) return s;
    }
    return null;
  }

  function shortName(stop) {
    return String((stop && stop.name) || '').split(':')[0].split(' (')[0].trim();
  }

  function windowPenalty(mins, windows) {
    let best = Infinity;
    for (const [a, b] of windows) {
      if (mins >= a && mins <= b) return 0;
      best = Math.min(best, Math.abs(mins - a), Math.abs(mins - b));
    }
    return Math.min(60, best * 0.3);
  }

  // Neighbourhood walks and multi-venue clusters ("Nolita Walk: A, B, C")
  function isClusterStop(stop) {
    const name = String(stop.name || '');
    return /\bwalk\b|cluster|crawl|cutoffs|hop\b|->|\bmarket/i.test(name) || /\nStops:/.test(String(stop.fullNotes || ''));
  }

  // How many minutes a stop can give up when the day is tight. A walk or
  // cluster right next to the new place can hand over up to half its time,
  // since the new place simply becomes part of that walk.
  function trimRoom(stop, place) {
    const r = parseTimeRange(stop.time);
    if (!r || isFixedStop(stop) || stop.tier === 'Logistics') return 0;
    const dur = r.end - r.start;
    if (dur < 30) return 0;
    let share = stop.tier === '#1 Must' ? 0.2 : 0.35;
    if (place && isClusterStop(stop)) {
      const km = haversineKm(stop, place);
      if (km !== null && km <= 1.0) share = 0.5;
    }
    return Math.min(dur - 20, Math.floor((dur * share) / 5) * 5);
  }

  function trimCostPerMin(stop, place) {
    if (place && isClusterStop(stop)) {
      const km = haversineKm(stop, place);
      if (km !== null && km <= 1.0) return 0.25;
    }
    return stop.tier === '#1 Must' ? 1.2 : 0.6;
  }

  // Travel time between two stops, never more than the gap the plan already had
  function legMins(a, b, plannedGap) {
    const km = haversineKm(a, b);
    if (km === null) return 0;
    return Math.max(0, Math.min(estimateTravel(km).mins, plannedGap));
  }

  // Walk forward from stop g pushing times back by `push`, with optional trims.
  function cascade(stops, g, push, trims) {
    const shifts = [];
    for (let k = g; k < stops.length && push > 0; k++) {
      const s = stops[k];
      const r = parseTimeRange(s.time);
      if (!r) break;
      if (isFixedStop(s)) return { shifts, conflictAt: k, remaining: push };
      const trim = Math.min(trims.get(k) || 0, Math.max(0, r.end - r.start - 15));
      push = ceil5(r.start + push) - r.start; // keep times on 5-minute marks
      const start = r.start + push;
      const end = r.end + push - trim;
      shifts.push({ k, mins: push, trim, to: `${fmtClock(start)}-${fmtClock(end)}` });
      const following = stops[k + 1] ? parseTimeRange(stops[k + 1].time) : null;
      // Keep enough of the gap to actually get to the next stop
      const hop = following ? legMins(s, stops[k + 1], following.start - r.end) : 0;
      push = following ? Math.max(0, end + hop - following.start) : 0;
    }
    return { shifts, conflictAt: null, remaining: 0 };
  }

  /*
   * Rank every gap of every remaining day for a new place.
   *   days:  [{ label, stops: [...] }]
   *   place: { lat, lng, hours (normalised), profile (from profileForTypes) }
   *   now:   Date (device clock; phones are on local trip time)
   * Returns options sorted best first, each with human-readable reasons.
   */
  function planPlacement(days, place, now) {
    const ref = now || new Date();
    const today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
    const nowMins = ref.getHours() * 60 + ref.getMinutes();
    const profile = place.profile || PROFILES.other;
    const options = [];
    const skippedDays = [];

    (days || []).forEach((day, dayIdx) => {
      const date = dateForDayLabel(day.label, ref);
      if (date && date < today) return;
      const isToday = date ? sameDate(date, today) : false;
      const weekday = date ? date.getDay() : null;
      const wins = weekday === null ? null : windowsForWeekday(place.hours, weekday);
      if (wins && !wins.length) {
        skippedDays.push({ dayIdx, label: day.label, reason: `Closed on ${DAY_NAMES[weekday]}` });
        return;
      }
      const stops = (day.stops || []).filter((s) => s.tier !== 'Skip');

      for (let g = 0; g <= stops.length; g++) {
        const prev = g > 0 ? stops[g - 1] : null;
        const next = g < stops.length ? stops[g] : null;
        // Nothing goes after an end-of-day cutoff (last train, airport run)
        if (!next && prev && prev.tier === 'Cutoff') continue;
        // Nothing goes before an arrival or base check-in that opens the day
        if (!prev && next && (next.tag === 'Base' || /->|arriv/i.test(next.name || ''))) continue;

        const prevPt = nearestCoord(stops, g - 1, -1);
        const nextPt = nearestCoord(stops, g, 1);
        const inKm = haversineKm(prevPt, place);
        const outKm = haversineKm(place, nextPt);
        const travelIn = prevPt ? estimateTravel(inKm) : { mins: 0, mode: 'none', label: '' };
        const travelOut = nextPt ? estimateTravel(outKm) : { mins: 0, mode: 'none', label: '' };
        const baseline = prevPt && nextPt ? estimateTravel(haversineKm(prevPt, nextPt)).mins : 0;
        const extraTravel = Math.max(0, travelIn.mins + travelOut.mins - baseline);

        const prevRange = prev ? parseTimeRange(prev.time) : null;
        const nextRange = next ? parseTimeRange(next.time) : null;
        let dwell = profile.dwell;
        let arrive;
        if (prevRange) arrive = prevRange.end + travelIn.mins;
        else if (nextRange) arrive = nextRange.start - travelOut.mins - dwell;
        else arrive = 600;
        if (isToday && arrive < nowMins + 10) arrive = nowMins + 10;

        const reasons = [];
        let hoursNote = '';
        let earliest = isToday ? nowMins + 10 : 0;
        if (wins) {
          const open = wins.find(([o, c]) => arrive < c && arrive + 10 >= o) || wins.find(([o]) => o >= arrive);
          if (!open) continue; // already closed by then
          if (arrive < open[0]) arrive = open[0];
          earliest = Math.max(earliest, open[0]);
          const left = open[1] - arrive;
          if (left < Math.min(dwell, 20)) continue;
          if (left < dwell) dwell = left;
          hoursNote = `Open ${fmtClock(open[0])}-${fmtClock(open[1])} on ${DAY_NAMES[weekday]}`;
        }
        arrive = ceil5(arrive);
        const fullDwell = dwell;
        const baseArrive = arrive;
        // Leaving the previous stop early is allowed when the day is tight
        let prevTrim = 0;
        const prevRoom = () =>
          prev && prevRange && g > 0
            ? Math.max(0, Math.min(trimRoom(prev, place) - prevTrim, Math.floor((baseArrive - prevTrim - earliest) / 5) * 5))
            : 0;

        // Push later stops back if needed; gaps between them absorb the delay.
        // If that would run into a fixed stop, first shorten the new visit
        // (down to 20 min), then trim flexible stops before Must stops.
        const nextStart = nextRange ? nextRange.start : null;
        const pushFor = (d) => (nextStart === null ? 0 : Math.max(0, arrive + d + travelOut.mins - nextStart));
        const trims = new Map();
        let run = cascade(stops, g, pushFor(dwell), trims);
        for (let guard = 0; run.conflictAt !== null && guard < 14; guard++) {
          let pick = null;
          const ownRoom = Math.max(0, dwell - 20);
          if (ownRoom > 0) pick = { k: -2, room: ownRoom, rank: 0.8 * 1000 - ownRoom };
          for (const sh of run.shifts) {
            const s = stops[sh.k];
            const room = trimRoom(s, place) - (trims.get(sh.k) || 0);
            if (room <= 0) continue;
            const rank = trimCostPerMin(s, place) * 1000 - room;
            if (!pick || rank < pick.rank) pick = { k: sh.k, room, rank };
          }
          const pr = prevRoom();
          if (pr > 0) {
            const rank = trimCostPerMin(prev, place) * 1000 - pr;
            if (!pick || rank < pick.rank) pick = { k: -1, room: pr, rank };
          }
          if (!pick) break;
          const step = Math.min(pick.room, Math.ceil(run.remaining / 5) * 5);
          if (pick.k === -2) {
            dwell -= step;
          } else if (pick.k === -1) {
            const t = step;
            prevTrim += t;
            arrive = baseArrive - prevTrim;
          } else {
            trims.set(pick.k, (trims.get(pick.k) || 0) + step);
          }
          run = cascade(stops, g, pushFor(dwell), trims);
        }
        if (run.conflictAt !== null) continue;
        const leave = arrive + dwell;
        const overflow = pushFor(dwell);
        const shifts = [];
        if (prevTrim > 0) {
          shifts.push({
            row: prev.row,
            name: prev.name,
            from: prev.time,
            to: `${fmtClock(prevRange.start)}-${fmtClock(prevRange.end - prevTrim)}`,
            mins: 0,
            trimmed: prevTrim,
          });
        }
        run.shifts.forEach((sh) => shifts.push({
          row: stops[sh.k].row,
          name: stops[sh.k].name,
          from: stops[sh.k].time,
          to: sh.to,
          mins: sh.mins,
          trimmed: sh.trim,
        }));
        let mustShiftMins = 0;
        let trimCost = 0;
        run.shifts.forEach((sh) => {
          const must = stops[sh.k].tier === '#1 Must';
          if (must) mustShiftMins += sh.mins;
          trimCost += sh.trim * trimCostPerMin(stops[sh.k], place);
        });
        trimCost += (fullDwell - dwell) * 0.8 + (prev ? prevTrim * trimCostPerMin(prev, place) : 0);

        const lastEnd = (() => {
          const last = stops[stops.length - 1];
          const r = last ? parseTimeRange(last.time) : null;
          const lastShift = run.shifts.find((sh) => sh.k === stops.length - 1);
          return r ? r.end + (lastShift ? lastShift.mins - lastShift.trim : 0) : leave;
        })();

        const timePenalty = windowPenalty(arrive, profile.windows);
        const score =
          extraTravel * 1.0 +
          overflow * 0.5 +
          mustShiftMins * 0.3 +
          trimCost +
          timePenalty +
          (wins ? 0 : 6) +
          (lastEnd > 1410 ? 30 : 0);

        if (prev && next) reasons.push(`Between ${shortName(prev)} and ${shortName(next)}`);
        else if (prev) reasons.push(`After ${shortName(prev)} to end the day`);
        else if (next) reasons.push(`Before ${shortName(next)} to start the day`);
        if (travelIn.label) reasons.push(`${travelIn.label} from ${shortName(prevPt)}`);
        if (travelOut.label && next) reasons.push(`${travelOut.label} on to ${shortName(nextPt)}`);
        reasons.push(extraTravel <= 5 ? 'Barely any detour' : `Adds about ${Math.round(extraTravel)} min of travel`);
        if (hoursNote) reasons.push(hoursNote);
        else reasons.push('Opening hours not listed, so check before going');
        if (timePenalty === 0) reasons.push(`Good time of day for a ${profile.kind}`);
        if (fullDwell > dwell) reasons.push(`Short visit: ${dwell} min instead of ${fullDwell}`);
        shifts
          .filter((x) => x.trimmed > 0)
          .forEach((x) => {
            const st = stops.find((y) => y.row === x.row) || x;
            reasons.push(
              trimCostPerMin(st, place) < 0.5
                ? `Folds into ${shortName(x)}: ${x.trimmed} min of that walk goes here instead`
                : `Trims ${shortName(x)} by ${x.trimmed} min`
            );
          });
        const moved = shifts.filter((x) => x.mins > 0);
        if (moved.length) {
          const first = moved[0];
          reasons.push(
            moved.length === 1
              ? `Moves ${shortName(first)} ${first.mins} min later`
              : `Moves ${shortName(first)} and ${moved.length - 1} more stop${moved.length > 2 ? 's' : ''} up to ${first.mins} min later`
          );
        } else if (next) {
          reasons.push('Fits in the existing gap, nothing else moves');
        }

        options.push({
          dayIdx,
          dayLabel: day.label,
          insertIndex: g,
          prevStop: prev,
          nextStop: next,
          arrive,
          leave,
          time: `${fmtClock(arrive)}-${fmtClock(leave)}`,
          travelIn,
          travelOut,
          fromStop: prevPt,
          toStop: nextPt,
          shifts,
          hoursNote,
          score: Math.round(score * 10) / 10,
          reasons,
        });
      }
    });

    options.sort((a, b) => a.score - b.score);
    // Keep the best two gaps per day so alternatives span different days
    const perDay = new Map();
    const ranked = options.filter((o) => {
      const n = perDay.get(o.dayIdx) || 0;
      if (n >= 2) return false;
      perDay.set(o.dayIdx, n + 1);
      return true;
    });
    return { options: ranked, skippedDays };
  }

  // ---------- stop builder ----------

  function fmtCount(n) {
    return isNum(n) ? n.toLocaleString('en-US') : '';
  }

  function truncate(text, max) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    if (s.length <= max) return s;
    return s.slice(0, max - 3).replace(/\s\S*$/, '') + '...';
  }

  /*
   * details: { name, address, lat, lng, rating, ratingCount, types, typeLabel,
   *            summary, review: { text, rating }, website, googleMapsUrl,
   *            photos: [{ url, caption }], hours (normalised), source }
   */
  function buildStop(details, option, cityName) {
    const profile = profileForTypes(details.types);
    const weekday = (() => {
      const d = dateForDayLabel(option.dayLabel, new Date());
      return d ? d.getDay() : null;
    })();
    const wins = weekday === null ? null : windowsForWeekday(details.hours, weekday);
    const lines = [];
    if (isNum(details.rating)) {
      lines.push(`Google: ${details.rating.toFixed(1)}★${details.ratingCount ? ` (${fmtCount(details.ratingCount)} reviews)` : ''}`);
    }
    if (details.address) lines.push(`Address: ${details.address}`);
    if (wins !== null && weekday !== null) {
      lines.push(`Hours: ${DAY_NAMES[weekday]} ${describeWindows(wins)}`);
    }
    if (option.fromStop && option.travelIn && option.travelIn.label) {
      lines.push(`Getting here: ${option.travelIn.label} from ${shortName(option.fromStop)}.`);
    }
    const lookFor = details.summary || '';
    if (lookFor) lines.push(`What to look for: ${truncate(lookFor, 220)}`);
    if (details.review && details.review.text) {
      const stars = isNum(details.review.rating) ? `, ${details.review.rating}★` : '';
      lines.push(`Community: "${truncate(details.review.text, 200)}" (Google review${stars})`);
    }
    if (details.website) lines.push(`Website: ${details.website}`);
    lines.push(`Added in City Flow ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} (${details.source || 'map search'}); slot picked automatically.`);
    const photos = (details.photos || []).filter((p) => p && /^https:\/\//.test(p.url)).slice(0, 3);
    if (photos.length) {
      lines.push('Photos:');
      photos.forEach((p, i) => lines.push(`- ${i === 0 ? 'Place' : 'Highlight'} | ${truncate(p.caption || details.name, 70).replace(/\|/g, '/')} | ${p.url}`));
    }

    const tipParts = [];
    if (isNum(details.rating)) tipParts.push(`${details.rating.toFixed(1)}★${details.ratingCount ? ` (${fmtCount(details.ratingCount)})` : ''}`);
    if (option.travelIn && option.travelIn.mode === 'walk') tipParts.push(`${option.travelIn.mins}m walk`);
    else if (option.travelIn && option.travelIn.mins) tipParts.push(`~${option.travelIn.mins}m ride`);
    if (wins && wins.length) tipParts.push(`till ${fmtClock(wins[wins.length - 1][1])}`);
    if (details.typeLabel) tipParts.push(details.typeLabel);

    const q = encodeURIComponent(`${details.name} ${details.address || cityName || ''}`.trim());
    return {
      time: option.time,
      name: details.name,
      tier: '#3 Flex',
      tag: profile.tag,
      quickTip: `◇ ${tipParts.join(' · ')}`.trim(),
      fullNotes: lines.join('\n'),
      lat: details.lat,
      lng: details.lng,
      mapsUrl: details.googleMapsUrl || `https://www.google.com/maps/search/?api=1&query=${q}`,
      transitNext:
        option.toStop && option.travelOut && option.travelOut.label && option.nextStop
          ? `${option.travelOut.label} to ${shortName(option.toStop)}`
          : '',
      localAdded: true,
    };
  }

  return {
    haversineKm,
    estimateTravel,
    parseTimeRange,
    isFixedStop,
    profileForTypes,
    hoursFromGooglePeriods,
    parseOsmHours,
    windowsForWeekday,
    describeWindows,
    dateForDayLabel,
    planPlacement,
    buildStop,
    fmtClock,
  };
});
