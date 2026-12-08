/*
 * City Flow alternatives: backup places for a time block, kept in the stop's
 * own notes so the Sheet, the encrypted bundle and demo mode all carry them
 * without a new column.
 *
 * Notes format (the section must come last):
 *
 *   Google: 4.6★ (98,200)
 *   Hours: 08:00-20:00 daily
 *   Alternatives:
 *   - Manteigaria Belém [4.7★, 5,400 reviews] | Food | Same tart, shorter queue | 38.6968,-9.2010 | https://maps.google.com/...
 *     Hours: 08:00-21:00 daily
 *     What to order: Two tarts, eaten standing at the counter.
 *     Next leg: 9 min walk
 *   - Pastelaria Versailles [4.4★, 6,100 reviews] | Food | Grand 1920s tearoom
 *
 * A bullet at the start of a line opens an alternative. Indented lines under
 * it are that place's own notes (any of the usual labelled lines, Photos too),
 * and they become the stop's notes when it is swapped in.
 *
 * Pure functions only, so it runs in the browser as window.CityAlternatives
 * and in Node for tests via require('./alternatives.js').
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CityAlternatives = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  // Mon, Tues, Thurs, Saturday, Sundays... but not month, sunset or fried.
  const DAY_RE = '\\b(sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)(?:day|nesday|urday)?s?\\.?(?![a-z])';
  const HEADER_RE = /^\s*Alternatives\s*:\s*$/i;
  const BULLET_RE = /^[-•*]\s+/;
  const COORD_RE = /^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/;

  // ---------- small helpers ----------

  function isNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function clock(mins) {
    const m = ((Math.round(mins) % 1440) + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }

  function oneLine(text) {
    return String(text || '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim();
  }

  function safeUrl(raw) {
    const s = String(raw || '').trim();
    return /^https:\/\/[^\s]+$/i.test(s) ? s : '';
  }

  // "5,400", "5.4k", "98,200 reviews", "1.2m" -> number
  function parseCount(text) {
    const m = String(text || '').replace(/\s+/g, '').match(/(\d[\d,]*(?:\.\d+)?)([km])?/i);
    if (!m) return null;
    let n = Number(m[1].replace(/,/g, ''));
    if (!Number.isFinite(n)) return null;
    if (m[2]) n *= m[2].toLowerCase() === 'k' ? 1000 : 1000000;
    return Math.round(n);
  }

  function formatCount(n) {
    if (!isNum(n)) return '';
    if (n >= 10000) return `${Math.round(n / 1000)}k`;
    if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
    return String(n);
  }

  // "[4.7★, 5,400 reviews]", "4.6★ (98,200)", "4.5" -> { rating, reviews }
  function parseRating(text) {
    const s = String(text || '');
    const r = s.match(/(?:^|[^\d.])([1-5](?:\.\d)?)\s*(?:★|\*|stars?\b|\/\s*5)?/);
    const rating = r ? Number(r[1]) : null;
    let reviews = null;
    if (r) {
      const rest = s.slice(r.index + r[0].length);
      const c = rest.match(/\d[\d,]*(?:\.\d+)?\s*[km]?/i);
      if (c) reviews = parseCount(c[0]);
    }
    return { rating: isNum(rating) && rating > 0 && rating <= 5 ? rating : null, reviews };
  }

  // ---------- parsing ----------

  // Split a stop's notes into the stop's own notes and the alternative lines.
  function splitNotes(fullNotes) {
    const lines = String(fullNotes || '').split(/\r?\n/);
    const idx = lines.findIndex((l) => HEADER_RE.test(l));
    if (idx < 0) return { main: String(fullNotes || '').replace(/\s+$/, ''), altLines: [] };
    return { main: lines.slice(0, idx).join('\n').replace(/\s+$/, ''), altLines: lines.slice(idx + 1) };
  }

  function mainNotes(fullNotes) {
    return splitNotes(fullNotes).main;
  }

  function parseHeader(body) {
    const parts = body.split(/\s*\|\s*/).map((p) => p.trim()).filter(Boolean);
    const head = parts.shift() || '';
    const badge = head.match(/\[([^\]]*\d\.\d[^\]]*)\]/);
    const alt = {
      name: (badge ? head.replace(badge[0], '') : head).replace(/\s+/g, ' ').trim(),
      ratingText: badge ? badge[1].trim() : '',
      tag: '',
      tip: '',
      lat: null,
      lng: null,
      mapsUrl: '',
    };
    const text = [];
    parts.forEach((p) => {
      const c = p.match(COORD_RE);
      if (c && Math.abs(Number(c[1])) <= 90 && Math.abs(Number(c[2])) <= 180) {
        alt.lat = Number(c[1]);
        alt.lng = Number(c[2]);
      } else if (/^https:\/\//i.test(p)) {
        alt.mapsUrl = safeUrl(p);
      } else {
        text.push(p);
      }
    });
    if (text.length >= 2) {
      alt.tag = text[0];
      alt.tip = text.slice(1).join(' · ');
    } else if (text.length === 1) {
      const t = text[0];
      if (t.length <= 20 && t.split(/\s+/).length <= 3 && !/[.,;:!?]/.test(t)) alt.tag = t;
      else alt.tip = t;
    }
    return alt;
  }

  function lineValue(lines, label) {
    const re = new RegExp(`^${label}\\s*:\\s*(.+)$`, 'i');
    for (const l of lines) {
      const m = l.match(re);
      if (m) return m[1].trim();
    }
    return '';
  }

  function finishAlt(alt, detailLines, index) {
    const lines = detailLines.map((l) => l.trim()).filter(Boolean);
    const nextLeg = lineValue(lines, 'Next leg');
    const notes = lines.filter((l) => !/^Next leg\s*:/i.test(l));
    let { rating, reviews } = parseRating(alt.ratingText);
    const google = lineValue(notes, '(?:Google|Reviews)');
    if (rating === null && google) ({ rating, reviews } = parseRating(google));
    return Object.assign(alt, {
      index,
      notes: notes.join('\n'),
      nextLeg,
      hours: [lineValue(notes, 'Hours'), lineValue(notes, 'Cutoff')].filter(Boolean).join('; '),
      rating,
      reviews,
    });
  }

  function parseLines(altLines) {
    const out = [];
    let cur = null;
    let detail = [];
    altLines.forEach((raw) => {
      if (!raw.trim()) return;
      if (BULLET_RE.test(raw)) {
        if (cur) out.push(finishAlt(cur, detail, out.length));
        cur = parseHeader(raw.replace(BULLET_RE, ''));
        detail = [];
        return;
      }
      if (cur) detail.push(raw);
    });
    if (cur) out.push(finishAlt(cur, detail, out.length));
    return out.filter((a) => a.name);
  }

  function parse(fullNotes) {
    return parseLines(splitNotes(fullNotes).altLines);
  }

  // ---------- writing ----------

  function serializeAlt(alt) {
    let rating = alt.ratingText;
    if (!rating && isNum(alt.rating)) {
      rating = `${alt.rating.toFixed(1)}★${isNum(alt.reviews) ? `, ${alt.reviews.toLocaleString('en-US')} reviews` : ''}`;
    }
    const head = `${oneLine(alt.name).replace(/[[\]]/g, '')}${rating ? ` [${oneLine(rating).replace(/[[\]]/g, '')}]` : ''}`;
    const parts = [head, oneLine(alt.tag) || 'Place'];
    if (oneLine(alt.tip)) parts.push(oneLine(alt.tip));
    if (isNum(alt.lat) && isNum(alt.lng)) parts.push(`${alt.lat},${alt.lng}`);
    const url = safeUrl(alt.mapsUrl);
    if (url) parts.push(url);
    const lines = [`- ${parts.join(' | ')}`];
    String(alt.notes || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((l) => lines.push(`  ${l}`));
    if (oneLine(alt.nextLeg)) lines.push(`  Next leg: ${oneLine(alt.nextLeg)}`);
    return lines.join('\n');
  }

  function compose(main, alts) {
    const head = String(main || '').replace(/\s+$/, '');
    if (!alts || !alts.length) return head;
    const section = ['Alternatives:', ...alts.map(serializeAlt)].join('\n');
    return head ? `${head}\n${section}` : section;
  }

  // The current stop, written as an alternative so it can be swapped back.
  function fromStop(stop) {
    const notes = mainNotes(stop.fullNotes);
    const lines = notes.split(/\r?\n/).map((l) => l.trim());
    const { rating, reviews } = parseRating(lineValue(lines, '(?:Google|Reviews)'));
    const lat = Number(stop.lat);
    const lng = Number(stop.lng);
    const hasPin = stop.lat !== null && stop.lat !== '' && stop.lng !== null && stop.lng !== '' && Number.isFinite(lat) && Number.isFinite(lng);
    return {
      name: String(stop.name || '').trim(),
      ratingText: '',
      rating,
      reviews,
      tag: stop.tag || '',
      tip: String(stop.quickTip || '').replace(/^[\s★◆◇⏱•×]+/, '').trim(),
      lat: hasPin ? lat : null,
      lng: hasPin ? lng : null,
      mapsUrl: safeUrl(stop.mapsUrl),
      notes,
      nextLeg: String(stop.transitNext || '').trim(),
    };
  }

  // Notes for a promoted alternative. A rating that only lived in the bullet
  // becomes a Google line so the card still shows it.
  function promotedNotes(alt) {
    const notes = String(alt.notes || '').trim();
    if (!isNum(alt.rating) || /^(?:Google|Reviews)\s*:/im.test(notes)) return notes;
    const line = `Google: ${alt.rating.toFixed(1)}★${isNum(alt.reviews) ? ` (${alt.reviews.toLocaleString('en-US')})` : ''}`;
    return notes ? `${line}\n${notes}` : line;
  }

  // Swap alternative `index` into the stop. The old pick takes its place in
  // the list, so swapping again brings it straight back.
  function swap(stop, index) {
    const alts = parse(stop.fullNotes);
    const chosen = alts[index];
    if (!chosen) return null;
    const demoted = fromStop(stop);
    const list = alts.slice();
    list[index] = demoted;
    return {
      fields: {
        name: chosen.name,
        tag: chosen.tag || stop.tag || '',
        quickTip: chosen.tip || '',
        lat: chosen.lat,
        lng: chosen.lng,
        mapsUrl: chosen.mapsUrl || '',
        fullNotes: compose(promotedNotes(chosen), list),
      },
      nextLeg: chosen.nextLeg || '',
      promoted: chosen,
      demoted,
    };
  }

  function add(stop, alt) {
    const { main, altLines } = splitNotes(stop.fullNotes);
    return compose(main, [...parseLines(altLines), alt]);
  }

  function remove(stop, index) {
    const { main, altLines } = splitNotes(stop.fullNotes);
    return compose(main, parseLines(altLines).filter((_, i) => i !== index));
  }

  // ---------- opening hours at the slot ----------

  function dayIndex(word) {
    return ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(String(word || '').slice(0, 3).toLowerCase());
  }

  function daysIn(spec) {
    const out = new Set();
    const re = new RegExp(`${DAY_RE}(?:\\s*[-–]\\s*${DAY_RE})?`, 'gi');
    let m;
    while ((m = re.exec(spec))) {
      const a = dayIndex(m[1]);
      const b = m[2] ? dayIndex(m[2]) : a;
      for (let d = a, guard = 0; guard < 7; d = (d + 1) % 7, guard += 1) {
        out.add(d);
        if (d === b) break;
      }
    }
    return out;
  }

  function toMins(h, m, ap) {
    let hh = Number(h);
    const mm = Number(m || 0);
    const p = String(ap || '').toLowerCase();
    if (p === 'pm' && hh < 12) hh += 12;
    if (p === 'am' && hh === 12) hh = 0;
    return hh * 60 + mm;
  }

  // What the hours text says about the slot: open, closing soon, not open
  // yet, closed that day, or unknown when the notes do not say.
  function openState(hoursText, weekday, startMins) {
    const text = String(hoursText || '').trim();
    if (!text) return { state: 'unknown', label: '' };
    const lower = text.toLowerCase();
    const hasDay = isNum(weekday);
    const hasTime = isNum(startMins);

    if (hasDay) {
      const closedRe = new RegExp(`closed\\s+(?:on\\s+)?((?:${DAY_RE}(?:\\s*[-–]\\s*${DAY_RE})?(?:\\s*(?:,|&|and|\\/)\\s*)?)+)`, 'gi');
      let m;
      while ((m = closedRe.exec(lower))) {
        if (daysIn(m[1]).has(weekday)) return { state: 'closed', label: `Closed ${DAY_NAMES[weekday]}` };
      }
      const dayClosed = new RegExp(`${DAY_RE}\\s*:?\\s*closed`, 'gi');
      while ((m = dayClosed.exec(lower))) {
        if (dayIndex(m[1]) === weekday) return { state: 'closed', label: `Closed ${DAY_NAMES[weekday]}` };
      }
    }
    if (!hasTime) return { state: 'unknown', label: '' };

    const rangeRe = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*[-–]\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/gi;
    const windows = [];
    let sawDaySpecific = false;
    lower.split(/[;\n]|,(?!\s*\d)/).forEach((seg) => {
      if (/closed/.test(seg) && !/\d{1,2}:\d{2}/.test(seg)) return;
      const days = daysIn(seg.replace(rangeRe, ' '));
      const daily = /daily|every ?day/.test(seg);
      let r;
      const found = [];
      while ((r = rangeRe.exec(seg))) {
        if (!r[2] && !r[5] && !r[3] && !r[6]) continue;
        let open = toMins(r[1], r[2], r[3] || (r[6] === 'pm' && Number(r[1]) < Number(r[4]) ? 'pm' : r[3]));
        let close = toMins(r[4], r[5], r[6]);
        if (close <= open) close += 1440;
        found.push([open, close]);
      }
      if (!found.length) return;
      if (days.size && !daily) {
        sawDaySpecific = true;
        if (!hasDay || !days.has(weekday)) return;
      }
      windows.push(...found);
    });

    if (!windows.length) {
      if (sawDaySpecific && hasDay) return { state: 'closed', label: `Closed ${DAY_NAMES[weekday]}` };
      return { state: 'unknown', label: '' };
    }
    windows.sort((a, b) => a[0] - b[0]);
    const t = startMins;
    for (const [o, c] of windows) {
      for (const at of [t, t + 1440]) {
        if (at >= o && at < c) {
          return c - at < 45 ? { state: 'closing', label: `Closes ${clock(c)}` } : { state: 'open', label: `Open at ${clock(t)}` };
        }
      }
    }
    const upcoming = windows.find(([o]) => o > t);
    if (upcoming) return { state: 'opens', label: `Opens ${clock(upcoming[0])}` };
    return { state: 'closed', label: `Closed at ${clock(t)}` };
  }

  // ---------- ranking ----------

  // Shrink small review counts toward a typical rating so a 5.0 from three
  // people does not beat a 4.7 from thousands.
  const PRIOR_RATING = 4.2;
  const PRIOR_WEIGHT = 150;

  function bayes(rating, reviews) {
    if (!isNum(rating)) return null;
    const n = isNum(reviews) ? reviews : 20;
    return (n * rating + PRIOR_WEIGHT * PRIOR_RATING) / (n + PRIOR_WEIGHT);
  }

  function distanceMeters(a, b) {
    if (!a || !b || !isNum(a.lat) || !isNum(a.lng) || !isNum(b.lat) || !isNum(b.lng)) return null;
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLng = (b.lng - a.lng) * rad;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(x));
  }

  // Same model as the app's leg estimates: walk up to ~1.8 km of street,
  // otherwise metro or bus with a fixed wait.
  function legMinutes(a, b) {
    const m = distanceMeters(a, b);
    if (m === null) return null;
    const street = m * 1.3;
    return street <= 1800 ? street / 80 : street / 300 + 8;
  }

  function routeMinutes(place, ctx) {
    if (!isNum(place.lat) || !isNum(place.lng)) return null;
    const legs = [];
    if (ctx.prev && isNum(ctx.prev.lat)) legs.push(legMinutes(ctx.prev, place));
    if (ctx.next && isNum(ctx.next.lat)) legs.push(legMinutes(place, ctx.next));
    if (!legs.length) return null;
    return legs.reduce((s, v) => s + v, 0);
  }

  function score(c) {
    let s = 0;
    if (c.quality !== null) s += (c.quality - PRIOR_RATING) * 60;
    if (c.detour !== null) s -= c.detour * 1.5;
    if (c.open.state === 'closed' || c.open.state === 'opens') s -= 80;
    else if (c.open.state === 'closing') s -= 10;
    else if (c.open.state === 'open') s += 6;
    s -= 4 * c.order;
    return s;
  }

  /*
   * current: { name, lat, lng, rating, reviews, hours }
   * alts: parsed alternatives
   * ctx: { prev, next, weekday (0-6 or null), startMins (or null) }
   * Returns { current, ranked: [{ alt, rank, score, chips, beatsCurrent }] }
   */
  function rank(current, alts, ctx) {
    const c = ctx || {};
    const baseRoute = routeMinutes(current, c);
    const describe = (p, order) => {
      const route = routeMinutes(p, c);
      const entry = {
        quality: bayes(p.rating, p.reviews),
        route,
        detour: route !== null && baseRoute !== null ? route - baseRoute : null,
        open: openState(p.hours, c.weekday, c.startMins),
        order,
      };
      entry.score = score(entry);
      return entry;
    };
    const cur = describe(current, 0);
    cur.detour = 0;
    cur.score = score(cur);

    const rows = alts.map((alt, i) => {
      const d = describe(alt, i);
      const chips = [];
      if (d.open.state === 'closed' || d.open.state === 'opens') chips.push({ text: d.open.label, tone: 'bad' });
      if (isNum(alt.rating)) {
        chips.push({
          text: `${alt.rating.toFixed(1)}★${isNum(alt.reviews) ? ` · ${formatCount(alt.reviews)}` : ''}`,
          tone: cur.quality !== null && d.quality !== null && d.quality - cur.quality >= 0.1 ? 'good' : '',
        });
      }
      if (d.detour !== null) {
        const mins = Math.round(d.detour);
        if (Math.abs(mins) < 2) chips.push({ text: 'On your route', tone: 'good' });
        else if (mins < 0) chips.push({ text: `${-mins} min closer`, tone: 'good' });
        else chips.push({ text: `+${mins} min detour`, tone: mins >= 12 ? 'warn' : '' });
      }
      if (d.open.state === 'open') chips.push({ text: d.open.label, tone: 'good' });
      if (d.open.state === 'closing') chips.push({ text: d.open.label, tone: 'warn' });
      return { alt, score: d.score, chips, beatsCurrent: d.score > cur.score + 5, open: d.open };
    });
    rows.sort((a, b) => b.score - a.score || a.alt.index - b.alt.index);
    rows.forEach((r, i) => {
      r.rank = i + 1;
    });
    return { current: cur, ranked: rows };
  }

  return {
    splitNotes,
    mainNotes,
    parse,
    parseRating,
    parseCount,
    formatCount,
    serializeAlt,
    compose,
    fromStop,
    swap,
    add,
    remove,
    openState,
    bayes,
    rank,
  };
});
