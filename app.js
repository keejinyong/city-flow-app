(() => {
  'use strict';

  /*
   * City Flow app shell.
   *
   * Reactive layout: every piece of UI state is a signal in `S`, derived data
   * is computed (cached, recomputed only when an input changes), and each
   * region of the screen is an effect that re-renders itself when, and only
   * when, something it reads changes. Event handlers never touch the DOM
   * directly: they call an action, the action writes signals, and the views
   * follow. Lists are keyed, so existing cards, pins and tiles are patched in
   * place instead of being torn down and rebuilt.
   */
  const { signal, computed, effect, batch, untrack } = window.Reactive;

  const CONFIG_KEY = 'cityflow_config_v1';
  const CACHE_KEY = 'cityflow_cache_v1';
  const DEMO_KEY = 'cityflow_demo_v1';
  const BUNDLE_KEY_STORAGE = 'cityflow_bundle_key_v1';
  const BUNDLE_LOCAL_STORAGE = 'cityflow_bundle_local_v1';
  const ALT_OPS_STORAGE = 'cityflow_alt_ops_v1';
  const BUNDLE_DONE_STORAGE = 'cityflow_bundle_done_v1';
  const THEME_KEY = 'cityflow_theme';
  const WIDE_QUERY = '(min-width: 820px)';
  // Scroll distance before the phone header may slide its title row away.
  const COMPACT_HEADER_AFTER_PX = 96;
  // Sibling app on the same GitHub Pages site, resolved at runtime so no account name lives in the code
  const WEATHER_APP_URL = new URL('../weather/', window.location.href).href;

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

  function minuteNow() {
    const d = new Date();
    d.setSeconds(0, 0);
    return d;
  }

  /* ---------- Store ---------- */
  const S = {
    config: signal({ apiUrl: '', accessKey: '' }, {
      equals: (a, b) => a.apiUrl === b.apiUrl && a.accessKey === b.accessKey,
    }),
    bundleKey: signal(''),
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
  let dayPickedByUser = false;
  let selectSource = '';

  /* ---------- Network ---------- */
  const SHEET_GET_TIMEOUT_MS = 20000;
  // Saves get longer: cutting a slow write short could make you retry an edit that already landed.
  const SHEET_POST_TIMEOUT_MS = 30000;
  const BUNDLE_TIMEOUT_MS = 12000;

  // Gives up after `ms` so weak hotel or bus Wi-Fi falls back to the saved
  // trip instead of hanging. The timer stays armed while the body downloads;
  // aborting a finished request does nothing.
  function fetchWithTimeout(url, options, ms) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    return fetch(url, Object.assign({}, options, { signal: ctrl.signal })).catch((err) => {
      clearTimeout(timer);
      throw ctrl.signal.aborted ? new Error(`Timed out after ${Math.round(ms / 1000)}s`) : err;
    });
  }

  /* ---------- Tiny DOM helpers ---------- */
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const $ = (id) => document.getElementById(id);

  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach((k) => {
        const v = props[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = String(v);
        else if (k === 'dataset') Object.assign(node.dataset, v);
        else if (k === 'style') node.style.cssText = v;
        else if (k === 'value') node.value = v;
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        else node.setAttribute(k, v === true ? '' : String(v));
      });
    }
    children.flat().forEach((c) => {
      if (c === null || c === undefined || c === false || c === '') return;
      node.append(c instanceof window.Node ? c : String(c));
    });
    return node;
  }

  function icon(name, cls) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'i' + (cls ? ' ' + cls : ''));
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '#i-' + name);
    svg.appendChild(use);
    return svg;
  }

  // replaceChildren that skips null/false/'' children (h() does the same).
  function fill(node, ...children) {
    node.replaceChildren(...children.flat().filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
  }

  function setText(node, text) {
    const t = text === null || text === undefined ? '' : String(text);
    if (node && node.textContent !== t) node.textContent = t;
  }

  function setHidden(node, hidden) {
    if (node && node.hidden !== Boolean(hidden)) node.hidden = Boolean(hidden);
  }

  function setAttr(node, name, value) {
    if (!node) return;
    if (value === null || value === undefined || value === false) {
      if (node.hasAttribute(name)) node.removeAttribute(name);
    } else {
      const v = value === true ? '' : String(value);
      if (node.getAttribute(name) !== v) node.setAttribute(name, v);
    }
  }

  function externalLink(cls, href, children) {
    return h('a', { class: cls, href, target: '_blank', rel: 'noopener noreferrer' }, children);
  }

  /**
   * Keyed list reconciliation: reuse the node for every key that is still
   * present, create nodes for new keys, drop the rest, and fix the order with
   * the fewest moves. `create(item, key)` returns { node, ... }; `update(rec,
   * item, isNew)` patches it.
   */
  function reconcile(parent, items, keyOf, create, update) {
    const prev = parent._keyed || new Map();
    const next = new Map();
    const ordered = [];
    items.forEach((item, index) => {
      const key = keyOf(item);
      if (next.has(key)) return;
      let rec = prev.get(key);
      const isNew = !rec;
      if (isNew) rec = create(item, key, index);
      next.set(key, rec);
      ordered.push(rec);
      update(rec, item, isNew, index);
    });
    prev.forEach((rec, key) => {
      if (!next.has(key)) {
        rec.node.remove();
        if (rec.dispose) rec.dispose();
      }
    });
    let cursor = parent.firstChild;
    ordered.forEach((rec) => {
      if (rec.node === cursor) cursor = cursor.nextSibling;
      else parent.insertBefore(rec.node, cursor);
    });
    parent._keyed = next;
    return next;
  }

  function markEntering(node, index) {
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

  function parseStartMinutes(rawTime) {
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

  function parseDayDate(label) {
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

  function isDayToday(label) {
    const parsed = parseDayDate(label);
    if (!parsed) return false;
    const now = new Date();
    return now.getMonth() === parsed.month && now.getDate() === parsed.day;
  }

  function splitDayLabel(label) {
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

  function sortStopsChronologically(stops) {
    if (!Array.isArray(stops)) return [];
    return stops
      .map((stop, index) => ({ stop, index, mins: parseStartMinutes(stop.time) }))
      .sort((a, b) => (a.mins !== b.mins ? a.mins - b.mins : a.index - b.index))
      .map((item) => item.stop);
  }

  function isDaySortedByTime(day) {
    if (!day || !Array.isArray(day.stops) || day.stops.length < 2) return true;
    let prev = -1;
    for (const s of day.stops) {
      const cur = parseStartMinutes(s.time);
      if (cur < prev) return false;
      prev = cur;
    }
    return true;
  }

  function normalizePayloadSchedule(payload, preserveStopOrder) {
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

  function pickDefaultDayIndex(city) {
    if (!city || !Array.isArray(city.days) || !city.days.length) return 0;
    const todayIdx = city.days.findIndex((d) => isDayToday(d.label));
    return todayIdx >= 0 ? todayIdx : 0;
  }

  function cleanQuickTip(raw) {
    return String(raw || '')
      .replace(/^[\s★◆◇⏱•×]+/, '')
      .trim();
  }

  function extractCriticalFacts(stop, hasSubStops) {
    const notes = String(stop.fullNotes || '').trim();
    const tip = String(stop.quickTip || '').trim();
    const combined = `${tip}. ${notes}`;
    const facts = [];

    if (hasSubStops) {
      // Cluster-level critical info only: hard cluster cutoff, tax rules, or explicit closed-venue heads-up
      const cutoffM = notes.match(/\b(before\s+\d{1,2}:\d{2}[^.;)]*|closes\s+\d{1,2}:\d{2}\s*sharp)/i);
      if (cutoffM) {
        facts.push({ label: 'Hard Cutoff', value: cutoffM[1].trim(), tone: 'alert' });
      }
      const taxM = notes.match(/NYC\s+tax\s+rule:\s*([^\n]+?)(?:\.(?:\s|$)|$)/i);
      if (taxM) {
        facts.push({ label: 'NYC Tax Rule', value: taxM[1].trim(), tone: 'good' });
      }
      const noteClosedM = notes.match(/note\s+([^.)]+closed[^.)]*)/i);
      if (noteClosedM) {
        facts.push({ label: 'Heads Up', value: noteClosedM[1].trim(), tone: 'alert' });
      }
      return facts.slice(0, 3);
    }

    // Single-venue critical facts: Hours/Cutoff, Cost/Fee, Hygiene/Rating, Location/Contact
    const cutoffMatches = [];
    const closedM = notes.match(/\b(CLOSED\s+[A-Za-z0-9,\s/-]+!?|skips\s+[^.;)]+|closes\s+\d{1,2}:\d{2}[^.;)]*|leave\s+\d{1,2}:\d{2}[^.;)]*|Board\s+[^.;)]+by\s+\d{1,2}:\d{2}[^.;)]*|departs\s+\d{1,2}:\d{2}[^.;)]*)/i);
    if (closedM) cutoffMatches.push(closedM[1].trim());
    const hoursM = notes.match(/\b((?:Open\s+)?(?:Daily|Mon-Fri|Mon-Sat|Tue-Sat|Tue-Sun|Sun-Wed|Tue|Wed|Mon)?\s*\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}(?:\s*EST)?|opens\s+\d{1,2}:\d{2}|till\s+\d{1,2}:\d{2}(?:\s*EST)?)/i);
    if (hoursM && !cutoffMatches.some((x) => x.toLowerCase().includes(hoursM[1].trim().toLowerCase()))) {
      cutoffMatches.push(hoursM[1].trim());
    }
    if (cutoffMatches.length) {
      const val = cutoffMatches.join(' · ');
      const isAlert = /closed|skips|sharp|cutoff|leave\s+\d|departs\s+\d|closes\s+\d/i.test(val) || stop.tier === 'Cutoff';
      facts.push({ label: isAlert ? 'Hours & Cutoff' : 'Hours', value: val, tone: isAlert ? 'alert' : '' });
    }

    const priceParts = [];
    const moneyMatches = combined.match(/(?:~?US\$\d[\d.,-]*(?:\s*\(S\$[\d.,-]+\))?|\bFREE\b|0%\s*tax[^.;)]*|US\$\d+\s*(?:\/\s*S\$[\d.]+)?\s*lost-ticket[^.;)]*)/gi);
    if (moneyMatches) {
      const seen = new Set();
      moneyMatches.forEach((m) => {
        const clean = m.trim();
        const key = clean.toLowerCase();
        if (!seen.has(key) && priceParts.length < 2) {
          seen.add(key);
          priceParts.push(clean);
        }
      });
    }
    if (priceParts.length) {
      facts.push({ label: 'Cost / Fee', value: priceParts.join(' · '), tone: /^FREE$/i.test(priceParts[0]) ? 'good' : '' });
    }

    const gradeParts = [];
    const gradeM = combined.match(/\b(DOHMH\s+Grade\s+[A-Z](?:\s+\d+\s*pts)?|Grade\s+[A-Z](?:\s+\d+\s*pts)?)/i);
    if (gradeM) gradeParts.push(gradeM[1].trim());
    const starM = combined.match(/\b(\d\.\d\*)/);
    if (starM) gradeParts.push(`Google ${starM[1]}`);
    if (gradeParts.length) {
      facts.push({ label: 'Verified Check', value: gradeParts.join(' · '), tone: 'good' });
    }

    const addrM = notes.match(/\b(\d{1,4}\s+(?:[EWNS]\.?\s+)?[A-Z][a-zA-Z0-9.'-]+(?:\s+[A-Z][a-zA-Z0-9.'-]+){0,2}\s+(?:St|Ave|Pl|Place|Sq|Rd|Blvd|Way|Ln|Dr|Broadway)\b(?:\s+\d+)?)/);
    const phoneM = notes.match(/(\+1\s*\d{3}-\d{3}-\d{4})/);
    if (addrM || phoneM) {
      const parts = [];
      if (addrM) parts.push(addrM[1].trim());
      if (phoneM) parts.push(phoneM[1].trim());
      facts.push({ label: 'Location / Contact', value: parts.join(' · '), tone: '' });
    }

    return facts.slice(0, 4);
  }

  function extractSubStops(fullNotes, cityName) {
    const notes = String(fullNotes || '').trim();
    if (!notes) return { subStops: [], remainder: notes };

    // Case A: Chain separated by " -> " where items have parenthetical details: "Perrotin (130 Orchard...) -> Assembly New York (170 Ludlow...)"
    const colonIdx = notes.indexOf(':');
    const candidateStr = colonIdx > 0 && notes.slice(colonIdx + 1).includes('->')
      ? notes.slice(colonIdx + 1).trim()
      : notes;
    const prefixNote = colonIdx > 0 && notes.slice(colonIdx + 1).includes('->')
      ? notes.slice(0, colonIdx).trim()
      : '';

    const rawSegments = candidateStr.split(/\s*->\s*/);
    const parsedItems = [];

    // Check for street-grouped lists like "Elizabeth St (3sixteen 190, Le Labo ...)"
    const streetGroupPattern = /^(Elizabeth St|Mulberry & Mott|Orchard|Ludlow)\s*\((.+)\)$/i;
    if (rawSegments.length >= 2 && rawSegments.some((seg) => streetGroupPattern.test(seg.replace(/\.$/, '').trim()))) {
      let trailingNote = '';
      rawSegments.forEach((seg) => {
        let s = seg.trim();
        const extraSplit = s.match(/^([^(]+\([^)]+\))\.?\s*(.+)$/);
        if (extraSplit) {
          s = extraSplit[1].trim();
          trailingNote = (trailingNote ? trailingNote + ' ' : '') + extraSplit[2].trim();
        }
        const grp = s.replace(/\.$/, '').match(/^([^(]+)\((.+)\)$/);
        if (!grp) return;
        const street = grp[1].trim();
        // Split top-level comma-separated entries inside street group
        const inner = grp[2].trim();
        const shopMatches = inner.match(/[^,]+(?:\([^)]*\))?[^,]*/g) || [];
        // Group back fragments that belong to the same shop (e.g. hours/descriptions without a capitalized shop + street number)
        let current = null;
        shopMatches.forEach((chunk) => {
          const piece = chunk.trim();
          if (!piece) return;
          if (/^[A-Z0-9][A-Za-z0-9'&.\s-]+\b\d{2,4}\b/.test(piece)) {
            if (current) parsedItems.push(current);
            const m = piece.match(/^(.+?)\s+(\d{2,4}\b.*)$/);
            current = {
              name: m ? m[1].trim() : piece,
              detail: `${street}: ${m ? m[2].trim() : piece}`,
              query: `${m ? m[1].trim() : piece} ${street} ${cityName || ''}`.trim(),
            };
          } else if (current) {
            current.detail += `, ${piece}`;
          }
        });
        if (current) parsedItems.push(current);
      });
      if (parsedItems.length >= 2) {
        return {
          subStops: parsedItems,
          remainder: [prefixNote, trailingNote].filter(Boolean).join('. '),
        };
      }
    }

    // Standard "Venue Name (address, hours, notes) -> Venue 2 (...)" chain
    const chainItems = [];
    rawSegments.forEach((seg) => {
      const m = seg.trim().match(/^([A-Z0-9][^(]{1,42}?)\s*\(([^)]+)\)\.?$/);
      if (m) {
        const name = m[1].trim();
        const detail = m[2].trim();
        // Ignore pure transit hops like "Fulton St"
        if (detail.length >= 6 && !/^\d+\s*stops?$/i.test(detail)) {
          chainItems.push({
            name,
            detail,
            query: `${name} ${cityName || ''}`.trim(),
          });
        }
      }
    });
    if (chainItems.length >= 2) {
      return { subStops: chainItems, remainder: prefixNote };
    }

    return { subStops: [], remainder: notes };
  }

  const TRAVEL_MODE = { walk: 'walking', train: 'transit', car: 'driving' };

  function placeQuery(stop, cityName) {
    const name = String((stop && stop.name) || '').split(':')[0].trim();
    return [name, cityName ? cityLabel(cityName) : ''].filter(Boolean).join(', ');
  }

  function routeEnd(stop, cityName) {
    if (!stop) return '';
    return hasCoords(stop) ? `${stop.lat},${stop.lng}` : placeQuery(stop, cityName);
  }

  // Google Maps directions between two stops. Coordinates when we have them,
  // otherwise name and city, so a link always exists. No origin means
  // "from where I am now"; no leg text lets Google pick the mode.
  function buildGoogleDirectionsUrl(originStop, destStop, cityName, transitText) {
    const dest = routeEnd(destStop, cityName);
    if (!dest) return '';
    const origin = routeEnd(originStop, cityName);
    return 'https://www.google.com/maps/dir/?api=1' +
      (origin ? `&origin=${encodeURIComponent(origin)}` : '') +
      `&destination=${encodeURIComponent(dest)}` +
      (transitText ? `&travelmode=${TRAVEL_MODE[hopMode(transitText)] || 'transit'}` : '');
  }

  function placeUrl(stop, cityName) {
    return safeHttpsUrl(stop && stop.mapsUrl) || buildGoogleMapsUrl(stop ? stop.name : '', cityName);
  }

  function distanceMeters(a, b) {
    if (!hasCoords(a) || !hasCoords(b)) return null;
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLng = (b.lng - a.lng) * rad;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(x));
  }

  // Streets run about a third longer than the straight line between two pins.
  function formatDistance(m) {
    if (m === null || !Number.isFinite(m)) return '';
    const street = m * 1.3;
    if (street < 950) return `${Math.max(50, Math.round(street / 50) * 50)} m`;
    return `${(street / 1000).toFixed(street < 9500 ? 1 : 0)} km`;
  }

  function estimateLeg(a, b) {
    const m = distanceMeters(a, b);
    if (m === null) return '';
    const street = m * 1.3;
    if (street <= 1800) return `About ${Math.max(2, Math.round(street / 80))} min walk`;
    return `About ${Math.max(10, Math.round(street / 300) + 8)} min by metro or bus`;
  }

  function parseStructuredPlaceDetails(stop, cityName) {
    const raw = CityAlternatives.mainNotes(stop.fullNotes).trim();
    const result = {
      alternatives: CityAlternatives.parse(stop.fullNotes),
      google: null, // { ratingText, countText, extra }
      facts: [],
      orderTitle: 'What to order',
      orderText: '',
      communityText: '',
      gettingHere: '',
      subStops: [],
      photos: [],
      logistics: '',
      usedStructured: false,
    };
    if (!raw) return result;

    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const hasLabeledLines = lines.some((l) =>
      /^(Google|Reviews|Address|Hours|Cutoff|Cost|Tax|Heads up|What to order|What to look for|Must see|Community|Getting here|Logistics|Stops|Photos):/i.test(l)
    );

    if (hasLabeledLines) {
      result.usedStructured = true;
      let sectionMode = ''; // 'stops' | 'photos' | ''
      const extraNotes = [];

      lines.forEach((line) => {
        if (/^Stops:/i.test(line)) {
          sectionMode = 'stops';
          const rest = line.replace(/^Stops:\s*/i, '').trim();
          if (rest) extraNotes.push(rest);
          return;
        }
        if (/^Photos:/i.test(line)) {
          sectionMode = 'photos';
          return;
        }
        if (sectionMode === 'stops' && /^[-•*]\s+/.test(line)) {
          const body = line.replace(/^[-•*]\s+/, '').trim();
          // Format: Name [4.8★, 240 reviews] | Address & hours | Order/look for | Community
          const parts = body.split(/\s*\|\s*/).map((p) => p.trim()).filter(Boolean);
          const headRaw = parts[0] || body;
          const ratingM = headRaw.match(/\[([^\]]+)\]/);
          const name = headRaw.replace(/\s*\[[^\]]+\]/, '').trim();
          const ratingBadge = ratingM ? ratingM[1].trim() : '';
          const addressHours = parts[1] || '';
          const orderCommunity = parts.slice(2).join(' · ');
          result.subStops.push({
            name,
            ratingBadge,
            detail: addressHours,
            metaLine: orderCommunity,
            query: `${name} ${addressHours.split(',')[0] || ''} ${cityName || ''}`.trim(),
          });
          return;
        }
        if (sectionMode === 'photos' && /^[-•*]\s+/.test(line)) {
          const body = line.replace(/^[-•*]\s+/, '').trim();
          // Format: Tag | Caption | https://...
          const parts = body.split(/\s*\|\s*/).map((p) => p.trim()).filter(Boolean);
          let tag = 'Place';
          let caption = '';
          let url = '';
          if (parts.length >= 3) {
            tag = parts[0];
            caption = parts[1];
            url = safeHttpsUrl(parts[2]);
          } else if (parts.length === 2) {
            caption = parts[0];
            url = safeHttpsUrl(parts[1]);
          } else if (parts.length === 1) {
            url = safeHttpsUrl(parts[0]);
          }
          if (url) {
            result.photos.push({ tag, caption, url });
          }
          return;
        }
        sectionMode = '';

        let m;
        if ((m = line.match(/^(?:Google|Reviews):\s*(.+)$/i))) {
          const val = m[1].trim();
          const parts = val.split(/\s*·\s*/);
          const first = parts[0] || val;
          const starMatch = first.match(/^(\d\.\d\s*[★*]?)\s*(?:\(([^)]+)\))?/);
          if (starMatch) {
            result.google = {
              ratingText: starMatch[1].replace('*', '★').trim(),
              countText: starMatch[2] ? starMatch[2].trim() : '',
              extra: parts.slice(1).join(' · ').trim(),
            };
          } else {
            result.google = { ratingText: first, countText: '', extra: parts.slice(1).join(' · ').trim() };
          }
        } else if ((m = line.match(/^Hours:\s*(.+)$/i))) {
          const val = m[1].trim();
          const isAlert = /closed|sharp|cutoff|skips/i.test(val) || stop.tier === 'Cutoff';
          result.facts.push({ label: isAlert ? 'Hours & Cutoff' : 'Hours', value: val, tone: isAlert ? 'alert' : '' });
        } else if ((m = line.match(/^Cutoff:\s*(.+)$/i))) {
          result.facts.push({ label: 'Hard Cutoff', value: m[1].trim(), tone: 'alert' });
        } else if ((m = line.match(/^Address:\s*(.+)$/i))) {
          result.facts.push({ label: 'Address', value: m[1].trim(), tone: '' });
        } else if ((m = line.match(/^(?:Cost|Tax):\s*(.+)$/i))) {
          const val = m[1].trim();
          result.facts.push({
            label: /^Tax:/i.test(line) ? 'NYC Tax Rule' : 'Cost / Fee',
            value: val,
            tone: /\bFREE\b|0%\s*tax/i.test(val) ? 'good' : '',
          });
        } else if ((m = line.match(/^Heads up:\s*(.+)$/i))) {
          result.facts.push({ label: 'Heads Up', value: m[1].trim(), tone: 'alert' });
        } else if ((m = line.match(/^(What to order|What to look for|Must see):\s*(.+)$/i))) {
          result.orderTitle = m[1].trim();
          result.orderText = m[2].trim();
        } else if ((m = line.match(/^Community:\s*(.+)$/i))) {
          result.communityText = m[1].trim();
        } else if ((m = line.match(/^Getting here:\s*(.+)$/i))) {
          result.gettingHere = m[1].trim();
        } else if ((m = line.match(/^Logistics:\s*(.+)$/i))) {
          extraNotes.push(m[1].trim());
        } else {
          extraNotes.push(line);
        }
      });

      result.logistics = extraNotes.join(' ');
      return result;
    }

    // Legacy free-text fallback
    const { subStops, remainder } = extractSubStops(raw, cityName);
    result.subStops = subStops;
    result.facts = extractCriticalFacts(Object.assign({}, stop, { fullNotes: raw }), subStops.length > 0);
    result.logistics = remainder;
    return result;
  }

  function getDayPeriod(timeStr) {
    const mins = parseStartMinutes(timeStr);
    if (!Number.isFinite(mins)) return '';
    if (mins < 12 * 60) return 'Morning';
    if (mins < 15 * 60) return 'Midday';
    if (mins < 18 * 60) return 'Afternoon';
    return 'Evening';
  }

  function dayTimeSpan(stops) {
    if (!Array.isArray(stops) || !stops.length) return 'Day Guide';
    const times = [];
    stops.forEach((s) => {
      const matches = String(s.time || '').match(/\d{1,2}:\d{2}/g);
      if (matches) {
        matches.forEach((t) => {
          const m = parseStartMinutes(t);
          if (Number.isFinite(m)) times.push({ m, t: t.padStart(5, '0') });
        });
      }
    });
    if (!times.length) return plural(stops.length, 'stop');
    times.sort((a, b) => a.m - b.m);
    const first = times[0].t;
    const last = times[times.length - 1].t;
    return first === last ? first : `${first} - ${last}`;
  }

  const lightboxState = {
    photos: [],
    index: 0,
    stopName: '',
  };

  function renderLightboxSlide() {
    const img = document.getElementById('lightbox-img');
    const tag = document.getElementById('lightbox-tag');
    const counter = document.getElementById('lightbox-counter');
    const caption = document.getElementById('lightbox-caption');
    const controls = document.getElementById('lightbox-controls');
    const p = lightboxState.photos[lightboxState.index];
    if (!img || !p) return;
    img.src = p.url;
    img.alt = p.caption || `${lightboxState.stopName} photo`;
    if (tag) tag.textContent = p.tag || 'Photo';
    if (counter) counter.textContent = `${lightboxState.index + 1} / ${lightboxState.photos.length}`;
    if (caption) caption.textContent = p.caption || lightboxState.stopName;
    if (controls) controls.classList.toggle('hidden', lightboxState.photos.length <= 1);
  }

  function openPhotoLightbox(photos, index, stopName) {
    const dlg = document.getElementById('photo-lightbox');
    if (!dlg || !Array.isArray(photos) || !photos.length) return;
    lightboxState.photos = photos;
    lightboxState.index = Math.max(0, Math.min(index || 0, photos.length - 1));
    lightboxState.stopName = stopName || '';
    renderLightboxSlide();
    if (typeof dlg.showModal === 'function') {
      if (!dlg.open) dlg.showModal();
    } else {
      dlg.setAttribute('open', 'open');
    }
  }

  function wirePhotoLightbox() {
    const dlg = document.getElementById('photo-lightbox');
    if (!dlg) return;
    const closeBtn = document.getElementById('lightbox-close');
    const prevBtn = document.getElementById('lightbox-prev');
    const nextBtn = document.getElementById('lightbox-next');

    const close = () => {
      if (typeof dlg.close === 'function' && dlg.open) {
        dlg.close();
      } else {
        dlg.removeAttribute('open');
      }
    };

    if (closeBtn) closeBtn.addEventListener('click', close);
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) close();
    });
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (!lightboxState.photos.length) return;
        lightboxState.index = (lightboxState.index - 1 + lightboxState.photos.length) % lightboxState.photos.length;
        renderLightboxSlide();
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (!lightboxState.photos.length) return;
        lightboxState.index = (lightboxState.index + 1) % lightboxState.photos.length;
        renderLightboxSlide();
      });
    }
  }

  function buildPhotoGallery(photos, stopName) {
    if (!Array.isArray(photos) || !photos.length) return null;
    const livePhotos = photos.slice();

    const section = el('section', 'photo-gallery');
    section.setAttribute('aria-roledescription', 'carousel');
    section.setAttribute('aria-label', `Photos of ${stopName}`);

    const head = el('div', 'photo-gallery-head');
    const hasFood = livePhotos.some((p) => /food|coffee|drink|bakery/i.test(p.tag || ''));
    head.appendChild(el('span', 'photo-gallery-title', hasFood ? 'Place & Food Photos' : 'Photos'));

    const controls = el('div', 'photo-gallery-controls');
    const counter = el('span', 'photo-counter', `1 / ${livePhotos.length}`);
    const prevBtn = el('button', 'photo-nav-btn');
    prevBtn.appendChild(icon('chevron-left'));
    prevBtn.type = 'button';
    prevBtn.setAttribute('aria-label', 'Previous photo');
    const nextBtn = el('button', 'photo-nav-btn');
    nextBtn.appendChild(icon('chevron-right'));
    nextBtn.type = 'button';
    nextBtn.setAttribute('aria-label', 'Next photo');

    if (livePhotos.length > 1) {
      controls.appendChild(counter);
      controls.appendChild(prevBtn);
      controls.appendChild(nextBtn);
    }
    head.appendChild(controls);
    section.appendChild(head);

    const track = el('div', 'photo-track' + (livePhotos.length === 1 ? ' single-photo' : ''));
    track.setAttribute('role', 'group');
    track.setAttribute('aria-label', 'Photo slides');

    const status = el('p', 'visually-hidden');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    const slides = [];
    livePhotos.forEach((photo, idx) => {
      const slide = el('div', 'photo-slide');
      slide.setAttribute('role', 'group');
      slide.setAttribute('aria-roledescription', 'slide');
      slide.setAttribute('aria-label', `${idx + 1} of ${livePhotos.length}`);

      const btn = el('button', 'photo-card-btn');
      btn.type = 'button';
      btn.setAttribute('aria-label', `Enlarge photo: ${photo.caption || stopName}`);

      const imgWrap = el('div', 'photo-img-wrap');
      const img = document.createElement('img');
      img.src = photo.url;
      img.alt = photo.caption || `${stopName} photo`;
      img.width = 480;
      img.height = 300;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      if (idx > 0) {
        img.setAttribute('fetchpriority', 'low');
      }

      img.addEventListener('error', () => {
        const pos = livePhotos.indexOf(photo);
        if (pos >= 0) livePhotos.splice(pos, 1);
        slide.remove();
        const remaining = track.querySelectorAll('.photo-slide').length;
        if (remaining === 0) {
          section.remove();
        } else {
          if (remaining === 1) {
            track.classList.add('single-photo');
            controls.classList.add('hidden');
          }
          counter.textContent = `1 / ${remaining}`;
        }
      });

      imgWrap.appendChild(img);
      if (photo.tag) {
        const tagTone = /food/i.test(photo.tag)
          ? ' tag-food'
          : /coffee|drink|wine/i.test(photo.tag)
            ? ' tag-coffee'
            : '';
        imgWrap.appendChild(el('span', 'photo-tag' + tagTone, photo.tag));
      }
      btn.appendChild(imgWrap);

      if (photo.caption) {
        btn.appendChild(el('div', 'photo-caption', photo.caption));
      }

      btn.addEventListener('click', () => {
        const currentIdx = livePhotos.indexOf(photo);
        openPhotoLightbox(livePhotos, currentIdx >= 0 ? currentIdx : 0, stopName);
      });

      slide.appendChild(btn);
      track.appendChild(slide);
      slides.push(slide);
    });

    const getNearestSlideIndex = () => {
      const currentSlides = Array.from(track.querySelectorAll('.photo-slide'));
      if (!currentSlides.length) return 0;
      let bestIdx = 0;
      let bestDist = Infinity;
      const scrollLeft = track.scrollLeft;
      currentSlides.forEach((s, i) => {
        const dist = Math.abs(s.offsetLeft - scrollLeft);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      });
      return bestIdx;
    };

    const scrollToIndex = (targetIdx) => {
      const currentSlides = Array.from(track.querySelectorAll('.photo-slide'));
      if (!currentSlides.length) return;
      const wrapped = ((targetIdx % currentSlides.length) + currentSlides.length) % currentSlides.length;
      const target = currentSlides[wrapped];
      track.scrollTo({ left: target.offsetLeft });
      counter.textContent = `${wrapped + 1} / ${currentSlides.length}`;
      status.textContent = `Photo ${wrapped + 1} of ${currentSlides.length}`;
    };

    if (livePhotos.length > 1) {
      prevBtn.addEventListener('click', () => scrollToIndex(getNearestSlideIndex() - 1));
      nextBtn.addEventListener('click', () => scrollToIndex(getNearestSlideIndex() + 1));

      let rafPending = false;
      let settleTimer = null;
      const updateCounter = () => {
        const currentSlides = track.querySelectorAll('.photo-slide');
        if (!currentSlides.length) return;
        const idx = getNearestSlideIndex();
        counter.textContent = `${idx + 1} / ${currentSlides.length}`;
      };

      track.addEventListener('scroll', () => {
        if (!rafPending) {
          rafPending = true;
          window.requestAnimationFrame(() => {
            rafPending = false;
            updateCounter();
          });
        }
        if (!('onscrollend' in window)) {
          window.clearTimeout(settleTimer);
          settleTimer = window.setTimeout(() => {
            const currentSlides = track.querySelectorAll('.photo-slide');
            if (currentSlides.length) {
              status.textContent = `Photo ${getNearestSlideIndex() + 1} of ${currentSlides.length}`;
            }
          }, 150);
        }
      }, { passive: true });

      if ('onscrollend' in window) {
        track.addEventListener('scrollend', () => {
          const currentSlides = track.querySelectorAll('.photo-slide');
          if (currentSlides.length) {
            status.textContent = `Photo ${getNearestSlideIndex() + 1} of ${currentSlides.length}`;
          }
        });
      }
    }

    section.appendChild(track);
    section.appendChild(status);
    return section;
  }

  function makeDemoPayload() {
    const city = 'Tokyo (Sample)';
    const mkStop = (row, done, time, name, tip, tier, tag, notes, lat, lng, transit) => ({
      row,
      done,
      time,
      name,
      mapsUrl: buildGoogleMapsUrl(name, 'Tokyo'),
      appleMapsUrl: buildAppleMapsUrl(name, 'Tokyo', lat, lng),
      quickTip: tip,
      tier,
      tag,
      fullNotes: notes,
      lat,
      lng,
      transitNext: transit,
    });

    return {
      ok: true,
      isDemo: true,
      scriptVersion: 'demo',
      sheetUrl: '',
      updatedAt: new Date().toISOString(),
      cities: [
        {
          name: city,
          dateRange: 'Sample 2-day route',
          alert: 'This is a sample trip saved in your browser. Open your magic link, or unlock your private trip in Settings, to see the real plan.',
          days: [
            {
              label: 'Day 1: Asakusa & Ueno',
              stops: [
                mkStop(
                  101,
                  true,
                  '08:15',
                  'Senso-ji Temple',
                  'Arrive before 08:45 for quiet Nakamise photos',
                  '#1 Must',
                  'Culture',
                  'Walk through Kaminarimon Gate early before tour buses arrive. Morning incense near main hall.',
                  35.7148,
                  139.7967,
                  '15 min Ginza Line to Ueno'
                ),
                mkStop(
                  102,
                  false,
                  '10:00',
                  'Tokyo National Museum',
                  'Book Honkan gallery highlights in 90 mins',
                  '#1 Must',
                  'Museum',
                  'Focus on Room 1-10 in Honkan building (samurai armor, ceramics, ukiyo-e) plus garden tea house.',
                  35.7188,
                  139.7765,
                  '18 min Chiyoda Line to Nezu/Omotesando'
                ),
                mkStop(
                  103,
                  false,
                  '13:30',
                  'Nezu Museum & Garden',
                  'Reserve timed entry online; serene bamboo path',
                  '#2 Top',
                  'Design',
                  'Kengo Kuma architecture and moss garden cafe overlooking koi ponds.',
                  35.6622,
                  139.7171,
                  '8 min walk toward Omotesando'
                ),
              ],
            },
            {
              label: 'Day 2: Meiji & Shibuya',
              stops: [
                mkStop(
                  201,
                  false,
                  '08:30',
                  'Meiji Jingu Shrine',
                  'Forest walk from Harajuku South Torii',
                  '#1 Must',
                  'Walk',
                  'Crisp morning cedars; check outer iris garden if in season.',
                  35.6764,
                  139.6993,
                  '12 min walk through Cat Street'
                ),
                mkStop(
                  202,
                  false,
                  '10:15',
                  'Koffee Mameya Omotesando',
                  'Standing espresso tasting flight; compact queue',
                  '#2 Top',
                  'Coffee',
                  'Single-origin pour-over guidance with bean tasting cards.',
                  35.6673,
                  139.7105,
                  '15 min walk or Yamanote Line to Shibuya'
                ),
                mkStop(
                  203,
                  false,
                  '16:30',
                  'Shibuya Sky',
                  'Pre-book sunset slot 2 weeks out',
                  '#1 Must',
                  'Views',
                  'Bags go into coin lockers before rooftop escalator.',
                  35.6585,
                  139.7022,
                  ''
                ),
              ],
            },
          ],
          skips: [
            {
              name: 'Overpriced novelty animal cafes',
              reason: 'Long queues and rushed 30-minute timers; better spent at neighborhood kissaten.',
            },
            {
              name: 'Peak-hour Shibuya crossing photo decks',
              reason: 'Crowded tourist funnels compared to pre-booked Shibuya Sky or Hikarie 11F.',
            },
          ],
        },
      ],
    };
  }

  function safeHttpsUrl(raw) {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'https:' ? parsed.toString() : '';
    } catch (_err) {
      return '';
    }
  }

  function buildGoogleMapsUrl(name, city) {
    const q = [name || '', city || ''].join(' ').trim();
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
  }

  function buildAppleMapsUrl(name, city, lat, lng) {
    const clean = String(name || '').trim();
    if (typeof lat === 'number' && Number.isFinite(lat) && typeof lng === 'number' && Number.isFinite(lng)) {
      return 'https://maps.apple.com/?q=' + encodeURIComponent(clean || city || 'Stop') + '&ll=' + lat + ',' + lng;
    }
    return 'https://maps.apple.com/?q=' + encodeURIComponent([clean, city || ''].join(' ').trim());
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clearNode(node) {
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function stopKey(cityName, dayLabel, stop) {
    return `${cityName}::${dayLabel}::${stop.row}::${stop.name}`;
  }

  function parseOptionalCoord(raw, min, max) {
    const s = String(raw ?? '').trim();
    if (!s) return null;
    const n = Number(s);
    if (!Number.isFinite(n) || n < min || n > max) {
      throw new Error(`Coordinate must be between ${min} and ${max}`);
    }
    return n;
  }

  function loadStoredConfig() {
    try {
      const raw = localStorage.getItem(CONFIG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const safeApi = safeHttpsUrl(parsed.apiUrl || '');
        if (safeApi) {
          S.config.set({ apiUrl: safeApi, accessKey: String(parsed.accessKey || '') });
        }
      }
    } catch (_err) {
      // Ignore corrupt config
    }
  }

  function saveStoredConfig(apiUrl, accessKey) {
    S.config.set({ apiUrl, accessKey });
    if (apiUrl) {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(S.config.peek()));
    } else {
      localStorage.removeItem(CONFIG_KEY);
    }
  }

  function base64ToBytes(b64) {
    const bin = atob(String(b64 || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function base64UrlToBytes(b64u) {
    let norm = String(b64u || '').trim().replace(/-/g, '+').replace(/_/g, '/');
    if (!norm) {
      throw new Error('Empty base64url key');
    }
    while (norm.length % 4) {
      norm += '=';
    }
    return base64ToBytes(norm);
  }

  function isValidBundleKey(rawKey) {
    try {
      return base64UrlToBytes(rawKey).byteLength === 32;
    } catch (_err) {
      return false;
    }
  }

  function loadStoredBundleKey() {
    try {
      const k = (localStorage.getItem(BUNDLE_KEY_STORAGE) || '').trim();
      S.bundleKey.set(k && isValidBundleKey(k) ? k : '');
    } catch (_err) {
      S.bundleKey.set('');
    }
  }

  function saveStoredBundleKey(key) {
    const cleaned = String(key || '').trim();
    S.bundleKey.set(cleaned);
    if (cleaned) {
      localStorage.setItem(BUNDLE_KEY_STORAGE, cleaned);
    } else {
      localStorage.removeItem(BUNDLE_KEY_STORAGE);
    }
  }

  function loadBundleDoneMap() {
    try {
      const raw = localStorage.getItem(BUNDLE_DONE_STORAGE);
      return raw ? JSON.parse(raw) : {};
    } catch (_err) {
      return {};
    }
  }

  function saveBundleDoneMap(doneMap) {
    try {
      localStorage.setItem(BUNDLE_DONE_STORAGE, JSON.stringify(doneMap || {}));
    } catch (_err) {
      // Ignore storage quota errors
    }
  }

  function loadBundleLocal() {
    try {
      const raw = localStorage.getItem(BUNDLE_LOCAL_STORAGE);
      return raw ? JSON.parse(raw) : null;
    } catch (_err) {
      return null;
    }
  }

  // Places added on the phone live only in this browser's copy. When a newer
  // bundle is published, keep them unless the Sheet now has a stop with that name.
  function carryOverLocalAdds(oldPayload, newPayload) {
    if (!oldPayload || !Array.isArray(oldPayload.cities)) return;
    oldPayload.cities.forEach((oldCity) => {
      const newCity = newPayload.cities.find((c) => c.name === oldCity.name);
      if (!newCity) return;
      (oldCity.days || []).forEach((oldDay) => {
        const added = (oldDay.stops || []).filter((s) => s.localAdded);
        if (!added.length) return;
        const newDay = (newCity.days || []).find((d) => d.label === oldDay.label);
        if (!newDay) return;
        const names = new Set((newDay.stops || []).map((s) => String(s.name || '').toLowerCase()));
        added.forEach((s) => {
          if (!names.has(String(s.name || '').toLowerCase())) newDay.stops.push(s);
        });
        newDay.stops = sortStopsChronologically(newDay.stops);
      });
    });
  }

  // Swaps and alternative edits made on the phone live only in this browser's
  // copy of an encrypted bundle. Log them by day and place name so they can be
  // replayed on a newer bundle; an op whose stop or alternative is gone (the
  // plan changed) is dropped.
  function loadAltOps() {
    try {
      const ops = JSON.parse(localStorage.getItem(ALT_OPS_STORAGE) || '[]');
      return Array.isArray(ops) ? ops : [];
    } catch (_err) {
      return [];
    }
  }

  function saveAltOps(ops) {
    try {
      if (ops.length) localStorage.setItem(ALT_OPS_STORAGE, JSON.stringify(ops.slice(-80)));
      else localStorage.removeItem(ALT_OPS_STORAGE);
    } catch (_err) {
      // Storage full or blocked: the change still applies to this copy
    }
  }

  function logAltOp(op, undo) {
    if (!S.bundleKey.peek() || S.config.peek().apiUrl) return;
    const ops = loadAltOps();
    if (undo) {
      const key = JSON.stringify(op);
      for (let i = ops.length - 1; i >= 0; i -= 1) {
        if (JSON.stringify(ops[i]) === key) {
          ops.splice(i, 1);
          saveAltOps(ops);
          return;
        }
      }
      return;
    }
    ops.push(op);
    saveAltOps(ops);
  }

  function replayAltOps(payload) {
    const ops = loadAltOps();
    if (!ops.length) return;
    const kept = [];
    ops.forEach((op) => {
      const c = payload.cities.find((x) => x.name === op.city);
      const d = c && (c.days || []).find((x) => x.label === op.day);
      const stop = d && d.stops.find((x) => x.name === (op.kind === 'swap' ? op.from : op.stop));
      if (!stop) return;
      const alts = CityAlternatives.parse(stop.fullNotes);
      const patch = (fields, prevPatch) => applyLocalMutation(payload, {
        action: 'patch', city: c.name, row: stop.row, fields,
        transit: prevPatch ? { [prevPatch.row]: prevPatch.transitNext } : {},
      });
      if (op.kind === 'swap') {
        const plan = planSwap(stop, d.stops, alts.findIndex((a) => a.name === op.to));
        if (!plan) return;
        patch(plan.fields, plan.prevPatch);
      } else if (op.kind === 'add') {
        const alt = CityAlternatives.parse(`Alternatives:\n${op.alt}`)[0];
        if (!alt) return;
        if (!alts.some((a) => a.name === alt.name)) patch({ fullNotes: CityAlternatives.add(stop, alt) });
      } else if (op.kind === 'remove') {
        const idx = alts.findIndex((a) => a.name === op.name);
        if (idx < 0) return;
        patch({ fullNotes: CityAlternatives.remove(stop, idx) });
      } else {
        return;
      }
      kept.push(op);
    });
    saveAltOps(kept);
  }

  function saveBundleLocal(baseUpdatedAt, payload) {
    try {
      localStorage.setItem(
        BUNDLE_LOCAL_STORAGE,
        JSON.stringify({ baseUpdatedAt: String(baseUpdatedAt || ''), payload })
      );
    } catch (_err) {
      // Ignore storage quota errors
    }
  }

  function doneMapKey(cityName, dayLabel, stopName) {
    return `${cityName}::${dayLabel}::${stopName}`;
  }

  function applyDoneMapToPayload(payload, doneMap) {
    if (!payload || !Array.isArray(payload.cities) || !doneMap) return;
    payload.cities.forEach((city) => {
      (city.days || []).forEach((day) => {
        (day.stops || []).forEach((stop) => {
          const k = doneMapKey(city.name, day.label, stop.name);
          if (Object.prototype.hasOwnProperty.call(doneMap, k)) {
            stop.done = Boolean(doneMap[k]);
          }
        });
      });
    });
  }

  function syncDoneMapFromPayload(payload) {
    if (!payload || !Array.isArray(payload.cities)) return;
    const map = {};
    payload.cities.forEach((city) => {
      (city.days || []).forEach((day) => {
        (day.stops || []).forEach((stop) => {
          map[doneMapKey(city.name, day.label, stop.name)] = Boolean(stop.done);
        });
      });
    });
    saveBundleDoneMap(map);
  }

  async function decryptBundle(encObj, keyB64Url) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error('Web Crypto requires HTTPS');
    }
    const rawKey = base64UrlToBytes(keyB64Url);
    if (rawKey.byteLength !== 32) {
      throw new Error('Passkey must decode to 32 bytes');
    }
    const iv = base64ToBytes(encObj.iv);
    const ct = base64ToBytes(encObj.ct);
    const cryptoKey = await window.crypto.subtle.importKey(
      'raw',
      rawKey,
      { name: 'AES-GCM' },
      false,
      ['decrypt']
    );
    const plainBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      cryptoKey,
      ct
    );
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }

  function scrubUrlHash() {
    try {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch (_err) {
      window.location.hash = '';
    }
  }

  function checkHashAutoConnect() {
    const hash = window.location.hash || '';
    if (!hash || hash.length < 2) return false;
    const params = new URLSearchParams(hash.slice(1));
    const api = params.get('api');
    const k = params.get('k') || '';
    if (api) {
      scrubUrlHash();
      const cleanApi = safeHttpsUrl(api);
      if (!cleanApi) {
        showToast('Partner link ignored: API URL must use https://');
        return false;
      }
      saveStoredConfig(cleanApi, k);
      saveStoredBundleKey('');
      showToast('Connected via Partner Link');
      return 'sheet';
    }
    if (k) {
      scrubUrlHash();
      if (!isValidBundleKey(k)) {
        showToast('Magic link passkey is invalid');
        return false;
      }
      saveStoredBundleKey(k.trim());
      saveStoredConfig('', '');
      showToast('Trip unlocked via Magic Link');
      return 'bundle';
    }
    return false;
  }

  function buildPartnerShareUrl(apiUrl, accessKey) {
    const base = window.location.origin + window.location.pathname;
    return `${base}#api=${encodeURIComponent(apiUrl)}&k=${encodeURIComponent(accessKey || '')}`;
  }

  function buildMagicLinkUrl(bundleKey) {
    const base = window.location.origin + window.location.pathname;
    return `${base}#k=${encodeURIComponent(String(bundleKey || '').trim())}`;
  }

  function medianNum(nums) {
    const sorted = nums.filter((n) => typeof n === 'number' && Number.isFinite(n)).slice().sort((a, b) => a - b);
    if (!sorted.length) return null;
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function cleanWeatherToken(raw, maxLen) {
    return String(raw || '')
      .replace(/[\u0000-\u001F\u007F<>~|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen);
  }

  function buildWeatherCitiesUrl() {
    const payload = S.payload();
    const cityIdx = S.cityIdx();
    if (!payload || payload.isDemo || !Array.isArray(payload.cities)) {
      return WEATHER_APP_URL;
    }
    const entries = [];
    const seen = new Set();

    payload.cities.forEach((c) => {
      const name = cleanWeatherToken(String(c?.name || '').replace(/\s*\(Sample\)\s*$/i, ''), 60);
      if (!name) return;
      const lats = [];
      const lngs = [];
      (c.days || []).forEach((d) => {
        (d.stops || []).forEach((s) => {
          const lat = Number(s?.lat);
          const lng = Number(s?.lng);
          if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
            lats.push(lat);
            lngs.push(lng);
          }
        });
      });
      if (!lats.length || !lngs.length) return;
      const lat = medianNum(lats).toFixed(4);
      const lng = medianNum(lngs).toFixed(4);
      const dr = cleanWeatherToken(c.dateRange || '', 28);
      seen.add(name.toLowerCase());
      entries.push(dr ? `${name}~${lat}~${lng}~~${dr}` : `${name}~${lat}~${lng}~`);
    });

    if (Array.isArray(payload.tripStops)) {
      payload.tripStops.forEach((s) => {
        const name = cleanWeatherToken(s?.name || s?.city || '', 60);
        const lat = Number(s?.lat);
        const lon = Number(s?.lon ?? s?.lng);
        if (!name || seen.has(name.toLowerCase()) || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
        const tz = String(s?.tz || '').replace(/[^A-Za-z0-9_/+.-]/g, '').slice(0, 48);
        const dr = cleanWeatherToken(s?.dateRange || s?.dates || '', 28);
        seen.add(name.toLowerCase());
        entries.push(dr ? `${name}~${lat.toFixed(4)}~${lon.toFixed(4)}~${tz}~${dr}` : `${name}~${lat.toFixed(4)}~${lon.toFixed(4)}~${tz}`);
      });
    }

    if (!entries.length) {
      return WEATHER_APP_URL;
    }
    const params = new URLSearchParams();
    params.set('c', entries.slice(0, 30).join('|'));
    const activeIdx = Math.max(0, Math.min(cityIdx, entries.length - 1));
    params.set('a', String(activeIdx));
    params.set('from', 'cityflow');
    return `${WEATHER_APP_URL}?${params.toString()}`;
  }

  function buildWeatherSheetSyncUrl(apiUrl, accessKey) {
    return `${WEATHER_APP_URL}#api=${encodeURIComponent(apiUrl)}&k=${encodeURIComponent(accessKey || '')}`;
  }

  function saveDemoPayload(payload) {
    localStorage.setItem(DEMO_KEY, JSON.stringify(payload));
  }

  function loadDemoPayload() {
    try {
      const raw = localStorage.getItem(DEMO_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.cities) && parsed.cities.length) {
          return parsed;
        }
      }
    } catch (_err) {
      // Fallback to fresh demo
    }
    const fresh = makeDemoPayload();
    saveDemoPayload(fresh);
    return fresh;
  }

  function saveLiveCache(payload) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: new Date().toISOString(), payload }));
    } catch (_err) {
      // Ignore storage quota errors
    }
  }

  function loadLiveCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_err) {
      return null;
    }
  }

  function buildApiGetUrl(apiUrl, accessKey) {
    const url = new URL(apiUrl);
    url.searchParams.set('api', '1');
    url.searchParams.set('k', accessKey || '');
    return url.toString();
  }

  function setPayloadWithSchedule(payload, preserveStopOrder) {
    const normalized = normalizePayloadSchedule(payload, preserveStopOrder);
    batch(() => {
      S.payload.set(normalized);
      if (!dayPickedByUser) {
        const list = (normalized && normalized.cities) || [];
        S.dayIdx.set(pickDefaultDayIndex(list[S.cityIdx.peek()] || list[0]));
      }
    });
  }


  async function fetchLivePayload(quiet) {
    if (!S.config.peek().apiUrl) {
      setPayloadWithSchedule(loadDemoPayload(), false);
      setSyncIndicator('demo', 'Demo');
      return;
    }
    setSyncIndicator('busy', 'Syncing...');
    try {
      const resp = await fetchWithTimeout(buildApiGetUrl(S.config.peek().apiUrl, S.config.peek().accessKey), {
        method: 'GET',
        redirect: 'follow',
      }, SHEET_GET_TIMEOUT_MS);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const data = await resp.json();
      if (!data || !data.ok || !Array.isArray(data.cities)) {
        throw new Error((data && data.error) || 'Invalid response from Sheet');
      }
      setPayloadWithSchedule(data, false);
      S.lastSyncedAt.set(new Date());
      saveLiveCache(S.payload.peek());
      setSyncIndicator('ok', 'Synced');
      if (!quiet) showToast('Synced from Google Sheet');
    } catch (err) {
      const cached = loadLiveCache();
      if (cached && cached.payload && !S.payload.peek()) {
        setPayloadWithSchedule(cached.payload, false);
        setSyncIndicator('err', 'Offline (cached)');
        showToast('Offline: showing cached itinerary');
      } else if (S.payload.peek()) {
        setSyncIndicator('err', 'Offline');
        showToast(`Sync failed: ${err.message || err}`);
      } else {
        setSyncIndicator('err', 'Sync error');
        showToast(`Could not load Sheet: ${err.message || err}`);
      }
    }
  }

  async function fetchEncryptedBundle(quiet) {
    if (!S.bundleKey.peek()) {
      setPayloadWithSchedule(loadDemoPayload(), false);
      setSyncIndicator('demo', 'Demo');
      return;
    }
    setSyncIndicator('busy', 'Unlocking...');
    try {
      const resp = await fetchWithTimeout('./data.enc.json', { cache: 'no-cache' }, BUNDLE_TIMEOUT_MS);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const enc = await resp.json();
      if (!enc || enc.alg !== 'AES-GCM' || !enc.iv || !enc.ct) {
        throw new Error('Encrypted bundle not published yet');
      }
      const decrypted = await decryptBundle(enc, S.bundleKey.peek());
      if (!decrypted || !Array.isArray(decrypted.cities)) {
        throw new Error('Decrypted bundle has invalid structure');
      }
      const serverUpdated = String(enc.updatedAt || decrypted.updatedAt || '');
      const localSaved = loadBundleLocal();
      let activePayload = decrypted;
      if (localSaved && localSaved.baseUpdatedAt === serverUpdated && localSaved.payload) {
        activePayload = localSaved.payload;
      } else {
        applyDoneMapToPayload(decrypted, loadBundleDoneMap());
        carryOverLocalAdds(localSaved && localSaved.payload, decrypted);
        replayAltOps(decrypted);
        normalizePayloadSchedule(decrypted, false);
        saveBundleLocal(serverUpdated, decrypted);
        if (localSaved && !quiet) {
          showToast('Updated trip loaded');
        }
      }
      setPayloadWithSchedule(activePayload, false);
      S.lastSyncedAt.set(new Date());
      setSyncIndicator('ok', 'Unlocked');
      if (!quiet && !(localSaved && localSaved.baseUpdatedAt !== serverUpdated)) {
        showToast('Private trip unlocked');
      }
    } catch (err) {
      const localSaved = loadBundleLocal();
      const errName = err && err.name ? String(err.name) : '';
      const errMsg = err && err.message ? String(err.message) : String(err);
      if (errName === 'OperationError' || /passkey|32 bytes|invalid/i.test(errMsg)) {
        setSyncIndicator('err', 'Wrong key');
        showToast('Wrong passkey or unreadable bundle');
        openConnectModal();
        return;
      }
      if (localSaved && localSaved.payload) {
        setPayloadWithSchedule(localSaved.payload, false);
        setSyncIndicator('err', 'Offline');
        if (!quiet) showToast('Offline: showing saved private itinerary');
        return;
      }
      setSyncIndicator('err', 'Load error');
      showToast(`Could not load private bundle: ${errMsg}`);
    }
  }

  function applyLocalMutation(payload, body) {
    const city = payload.cities.find((c) => c.name === body.city) || payload.cities[S.cityIdx.peek()];
    if (!city) throw new Error('City not found');

    if (body.action === 'toggle') {
      for (const day of city.days) {
        const target = day.stops.find((s) => s.row === body.row);
        if (target) {
          target.done = Boolean(body.done);
          break;
        }
      }
    } else if (body.action === 'sort') {
      const targetDay = city.days.find((d) => d.label === body.day);
      if (targetDay) {
        targetDay.stops = sortStopsChronologically(targetDay.stops);
      } else {
        normalizePayloadSchedule(payload, false);
      }
    } else if (body.action === 'edit') {
      const targetDay = city.days.find((d) => d.label === body.day);
      let foundStop = null;
      let sourceDay = null;
      for (const day of city.days) {
        const idx = day.stops.findIndex((s) => s.row === body.row);
        if (idx >= 0) {
          foundStop = day.stops[idx];
          sourceDay = day;
          break;
        }
      }
      if (!foundStop) throw new Error('Stop not found');
      const lat = body.lat === undefined || body.lat === '' || body.lat === null ? null : Number(body.lat);
      const lng = body.lng === undefined || body.lng === '' || body.lng === null ? null : Number(body.lng);
      foundStop.time = body.time || 'Flex';
      foundStop.name = body.name || foundStop.name;
      foundStop.quickTip = body.quickTip || '';
      foundStop.tier = body.tier || '#3 Flex';
      foundStop.tag = body.tag || 'Shops';
      foundStop.fullNotes = body.fullNotes || '';
      foundStop.transitNext = body.transitNext || '';
      foundStop.lat = Number.isFinite(lat) ? lat : null;
      foundStop.lng = Number.isFinite(lng) ? lng : null;
      foundStop.mapsUrl = safeHttpsUrl(body.mapsUrl) || buildGoogleMapsUrl(foundStop.name, city.name);
      foundStop.appleMapsUrl = buildAppleMapsUrl(foundStop.name, city.name, foundStop.lat, foundStop.lng);

      if (body.day && sourceDay && sourceDay.label !== body.day) {
        sourceDay.stops = sourceDay.stops.filter((s) => s.row !== foundStop.row);
        if (targetDay) {
          targetDay.stops.push(foundStop);
          targetDay.stops = sortStopsChronologically(targetDay.stops);
        } else {
          city.days.push({ label: body.day, stops: [foundStop] });
        }
      } else if (sourceDay) {
        sourceDay.stops = sortStopsChronologically(sourceDay.stops);
      }
    } else if (body.action === 'add') {
      let day = city.days.find((d) => d.label === body.day);
      if (!day) {
        day = { label: body.day, stops: [] };
        city.days.push(day);
      }
      const nextRow = Date.now();
      const lat = body.lat === undefined || body.lat === '' || body.lat === null ? null : Number(body.lat);
      const lng = body.lng === undefined || body.lng === '' || body.lng === null ? null : Number(body.lng);
      day.stops.push({
        row: nextRow,
        done: false,
        time: body.time || 'Flex',
        name: body.name,
        mapsUrl: safeHttpsUrl(body.mapsUrl) || buildGoogleMapsUrl(body.name, city.name),
        appleMapsUrl: buildAppleMapsUrl(body.name, city.name, Number.isFinite(lat) ? lat : null, Number.isFinite(lng) ? lng : null),
        quickTip: body.quickTip || body.tier || '#3 Flex',
        tier: body.tier || '#3 Flex',
        tag: body.tag || 'Shops',
        fullNotes: body.fullNotes || '',
        lat: Number.isFinite(lat) ? lat : null,
        lng: Number.isFinite(lng) ? lng : null,
        transitNext: body.transitNext || '',
      });
      day.stops = sortStopsChronologically(day.stops);
    } else if (body.action === 'smartAdd') {
      const day = city.days.find((d) => d.label === body.day);
      if (!day) throw new Error('Day not found');
      const st = body.stop || {};
      const lat = Number.isFinite(Number(st.lat)) && st.lat !== null ? Number(st.lat) : null;
      const lng = Number.isFinite(Number(st.lng)) && st.lng !== null ? Number(st.lng) : null;
      (body.shifts || []).forEach((sh) => {
        const target = day.stops.find((s) => s.row === sh.row);
        if (target) target.time = sh.to;
      });
      const newStop = {
        row: Date.now(),
        done: false,
        time: st.time || 'Flex',
        name: st.name,
        mapsUrl: safeHttpsUrl(st.mapsUrl) || buildGoogleMapsUrl(st.name, city.name),
        appleMapsUrl: buildAppleMapsUrl(st.name, city.name, lat, lng),
        quickTip: st.quickTip || '',
        tier: st.tier || '#3 Flex',
        tag: st.tag || 'Shops',
        fullNotes: st.fullNotes || '',
        lat,
        lng,
        transitNext: st.transitNext || '',
        localAdded: true,
      };
      const idx = Math.max(0, Math.min(day.stops.length, Number(body.insertIndex) || 0));
      // The stop before the new one now leads here, so its "next" leg changes
      if (idx > 0 && body.prevTransit) day.stops[idx - 1].transitNext = body.prevTransit;
      day.stops.splice(idx, 0, newStop);
    } else if (body.action === 'move') {
      for (const day of city.days) {
        const idx = day.stops.findIndex((s) => s.row === body.row);
        if (idx >= 0) {
          const targetIdx = body.direction === 'up' ? idx - 1 : idx + 1;
          if (targetIdx >= 0 && targetIdx < day.stops.length) {
            const tmp = day.stops[idx];
            day.stops[idx] = day.stops[targetIdx];
            day.stops[targetIdx] = tmp;
          }
          break;
        }
      }
    } else if (body.action === 'patch') {
      let target = null;
      for (const day of city.days) {
        target = day.stops.find((st) => st.row === body.row) || null;
        if (target) break;
      }
      if (!target) throw new Error('Stop not found');
      const f = body.fields || {};
      ['name', 'quickTip', 'tag', 'fullNotes', 'transitNext', 'mapsUrl'].forEach((k) => {
        if (typeof f[k] === 'string') target[k] = f[k];
      });
      ['lat', 'lng'].forEach((k) => {
        if (!(k in f)) return;
        const n = f[k] === null || f[k] === '' ? NaN : Number(f[k]);
        target[k] = Number.isFinite(n) ? n : null;
      });
      if ('name' in f || 'lat' in f || 'mapsUrl' in f) {
        target.mapsUrl = safeHttpsUrl(target.mapsUrl) || buildGoogleMapsUrl(target.name, city.name);
        target.appleMapsUrl = buildAppleMapsUrl(target.name, city.name, target.lat, target.lng);
      }
      for (const day of city.days) {
        Object.keys(body.transit || {}).forEach((row) => {
          const st = day.stops.find((x) => String(x.row) === row);
          if (st) st.transitNext = body.transit[row];
        });
      }
    } else if (body.action === 'reorder') {
      const day = city.days.find((d) => d.label === body.day) || city.days.find((d) => d.stops.some((st) => st.row === body.row));
      if (day) {
        const idx = day.stops.findIndex((st) => st.row === body.row);
        if (idx >= 0) {
          const [moved] = day.stops.splice(idx, 1);
          const to = Math.max(0, Math.min(day.stops.length, Number(body.toIndex) || 0));
          day.stops.splice(to, 0, moved);
        }
        Object.keys(body.transit || {}).forEach((row) => {
          const target = day.stops.find((st) => String(st.row) === row);
          if (target) target.transitNext = body.transit[row];
        });
      }
    } else if (body.action === 'delete') {
      for (const day of city.days) {
        day.stops = day.stops.filter((s) => s.row !== body.row);
      }
    }
    return payload;
  }

  function mutateDemo(body) {
    const payload = applyLocalMutation(loadDemoPayload(), body);
    payload.updatedAt = new Date().toISOString();
    saveDemoPayload(payload);
    S.payload.set(payload);
    setSyncIndicator('demo', 'Demo');
    return { ok: true, payload };
  }

  function mutateEncryptedLocal(body) {
    const saved = loadBundleLocal();
    const baseUpdatedAt = saved ? saved.baseUpdatedAt : '';
    const working = (saved && saved.payload) || S.payload.peek();
    if (!working) throw new Error('No unlocked itinerary loaded');
    const payload = applyLocalMutation(working, body);
    if (body.action === 'toggle') {
      syncDoneMapFromPayload(payload);
    }
    saveBundleLocal(baseUpdatedAt, payload);
    S.payload.set(payload);
    setSyncIndicator('ok', 'Unlocked');
    return { ok: true, payload };
  }

  async function sheetRequest(body) {
    const resp = await fetchWithTimeout(S.config.peek().apiUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({}, body, { k: S.config.peek().accessKey })),
    }, SHEET_POST_TIMEOUT_MS);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const res = await resp.json();
    if (res && res.conflict && res.payload) return res;
    if (!res || !res.ok) throw new Error((res && res.error) || 'Update failed');
    return res;
  }

  function applySheetResult(res) {
    if (res && res.payload) {
      S.payload.set(res.payload);
      saveLiveCache(res.payload);
    }
    setSyncIndicator('ok', 'Synced');
    if (res && res.conflict) {
      showToast('Refreshed: Sheet had a newer change');
      return;
    }
    S.lastSyncedAt.set(new Date());
  }

  async function postMutation(body) {
    if (S.config.peek().apiUrl) {
      setSyncIndicator('busy', 'Saving...');
      try {
        const res = await sheetRequest(body);
        applySheetResult(res);
        return res;
      } catch (err) {
        setSyncIndicator('err', 'Save error');
        showToast(`Could not save: ${err.message || err}`);
        throw err;
      }
    }
    if (S.bundleKey.peek()) {
      return mutateEncryptedLocal(body);
    }
    return mutateDemo(body);
  }

  // Local copies take the exact new position in one step. The Sheet script
  // only knows single-step moves, so show the new order at once and replay it.
  async function persistReorder(body, from, to) {
    if (!S.config.peek().apiUrl) return postMutation(body);
    applyLocalMutation(S.payload.peek(), Object.assign({}, body, { transit: {} }));
    S.payload.set(S.payload.peek());
    setSyncIndicator('busy', 'Saving...');
    try {
      let res = null;
      const direction = to > from ? 'down' : 'up';
      for (let i = 0; i < Math.abs(to - from); i += 1) {
        res = await sheetRequest({ action: 'move', city: body.city, row: body.row, expectedName: body.expectedName, direction });
        if (res.conflict) break;
      }
      applySheetResult(res);
      return res;
    } catch (err) {
      setSyncIndicator('err', 'Save error');
      showToast(`Could not save: ${err.message || err}`);
      throw err;
    }
  }

  // A leg written for the old neighbour no longer fits after a move. Estimate
  // the changed legs from the pins (or clear them) and keep the originals so
  // Undo can restore them.
  function reorderTransit(stops, from, to, before) {
    const next = stops.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    const out = {};
    next.forEach((st, i) => {
      const oldNext = stops[stops.indexOf(st) + 1] || null;
      const newNext = next[i + 1] || null;
      if (oldNext === newNext) return;
      before[st.row] = st.transitNext || '';
      out[st.row] = newNext ? estimateLeg(st, newNext) : '';
    });
    return out;
  }

  // Fields for swapping alternative `index` into `stop`: legs out of and into
  // the slot are re-estimated from the pins when the place moves.
  function planSwap(stop, stops, index) {
    const res = CityAlternatives.swap(stop, index);
    if (!res) return null;
    const at = stops.indexOf(stop);
    const prev = at > 0 ? stops[at - 1] : null;
    const next = at >= 0 && at < stops.length - 1 ? stops[at + 1] : null;
    const placed = Object.assign({}, stop, res.fields);
    const fields = Object.assign({}, res.fields, {
      transitNext: next ? res.nextLeg || estimateLeg(placed, next) || stop.transitNext || '' : res.nextLeg,
    });
    const prevLeg = prev && hasCoords(prev) && hasCoords(placed) ? estimateLeg(prev, placed) : '';
    const prevPatch = prevLeg ? { row: prev.row, name: prev.name, mapsUrl: prev.mapsUrl, transitNext: prevLeg } : null;
    return { res, prev, placed, fields, prevPatch };
  }

  // Swaps and alternative edits touch a few fields of one stop, and maybe the
  // leg of the stop before it. Local copies take it in one step; the Sheet
  // gets an edit per row, shown at once and confirmed by the reply.
  async function persistPatch(cityName, target, fields, prevPatch) {
    const body = {
      action: 'patch', city: cityName, row: target.row, expectedName: target.name, fields,
      transit: prevPatch ? { [prevPatch.row]: prevPatch.transitNext } : {},
    };
    if (!S.config.peek().apiUrl) return postMutation(body);
    // The optimistic update below renames the stop in place, so read what
    // the Sheet row holds now first.
    const sheetEdit = Object.assign({ action: 'edit', city: cityName, row: target.row, expectedName: target.name, mapsUrl: target.mapsUrl || '' }, fields);
    applyLocalMutation(S.payload.peek(), body);
    S.payload.set(S.payload.peek());
    setSyncIndicator('busy', 'Saving...');
    try {
      let res = await sheetRequest(sheetEdit);
      if (!res.conflict && prevPatch) {
        res = await sheetRequest({ action: 'edit', city: cityName, row: prevPatch.row, expectedName: prevPatch.name, transitNext: prevPatch.transitNext, mapsUrl: prevPatch.mapsUrl || '' });
      }
      applySheetResult(res);
      return res;
    } catch (err) {
      setSyncIndicator('err', 'Save error');
      showToast(`Could not save: ${err.message || err}`);
      throw err;
    }
  }

  /* =====================================================================
   * Derived state (computed)
   * ===================================================================== */

  // Payload-shaped values are edited in place, so they always propagate.
  const ALWAYS = { equals: false };
  const sameList = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

  const cities = computed(() => {
    const p = S.payload();
    return p && Array.isArray(p.cities) ? p.cities : [];
  }, ALWAYS);

  const activeCityIdx = computed(() => {
    const n = cities().length;
    const i = S.cityIdx();
    return i < n ? i : 0;
  });

  const city = computed(() => cities()[activeCityIdx()] || null, ALWAYS);

  const activeDayIdx = computed(() => {
    const c = city();
    const n = c && Array.isArray(c.days) ? c.days.length : 0;
    const i = S.dayIdx();
    return i < n ? i : 0;
  });

  const day = computed(() => {
    const c = city();
    return c && Array.isArray(c.days) && c.days.length ? c.days[activeDayIdx()] : null;
  }, ALWAYS);

  const dayStops = computed(() => {
    const d = day();
    return d && Array.isArray(d.stops) ? d.stops : [];
  }, ALWAYS);

  const chips = computed(() => {
    const tags = [];
    dayStops().forEach((s) => {
      if (s.tag && !tags.includes(s.tag)) tags.push(s.tag);
    });
    return ['All', 'Must-See', ...tags];
  }, { equals: sameList });

  const activeFilter = computed(() => (chips().includes(S.filter()) ? S.filter() : 'All'));

  const shownStops = computed(() => {
    const stops = dayStops();
    const f = activeFilter();
    if (f === 'All') return stops;
    if (f === 'Must-See') return stops.filter((s) => s.tier === '#1 Must');
    return stops.filter((s) => (s.tag || '').toLowerCase() === f.toLowerCase());
  }, ALWAYS);

  const mode = computed(() => (S.config().apiUrl ? 'sheet' : S.bundleKey() ? 'bundle' : 'demo'));

  const isDark = computed(() => S.theme() === 'dark' || (S.theme() === 'auto' && S.systemDark()));

  const today = computed(() => {
    const n = S.now();
    return { month: n.getMonth(), day: n.getDate() };
  }, { equals: (a, b) => a.month === b.month && a.day === b.day });

  function labelIsToday(label, t) {
    const parsed = parseDayDate(label);
    return Boolean(parsed && parsed.month === t.month && parsed.day === t.day);
  }

  function keyFor(stop) {
    const c = city.peek();
    const d = day.peek();
    return stopKey(c ? c.name : '', d ? d.label : '', stop);
  }

  function hasCoords(stop) {
    return typeof stop.lat === 'number' && typeof stop.lng === 'number' && Number.isFinite(stop.lat) && Number.isFinite(stop.lng);
  }

  // Start and end minutes for a stop: explicit "09:00-10:30" range, else up to
  // the next stop (max 2h), else one hour.
  function stopWindow(stops, i) {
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
  const live = computed(() => {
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

  const detailCache = new WeakMap();
  function detailsFor(stop, cityName) {
    const hit = detailCache.get(stop);
    if (hit && hit.notes === stop.fullNotes && hit.tier === stop.tier && hit.city === cityName) return hit.value;
    const value = parseStructuredPlaceDetails(stop, cityName);
    detailCache.set(stop, { notes: stop.fullNotes, tier: stop.tier, city: cityName, value });
    return value;
  }

  /* =====================================================================
   * Presentation helpers
   * ===================================================================== */

  const WEEKDAY_RE = /\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\b/i;
  const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function dayParts(label, index) {
    const raw = String(label || '').trim();
    let { shortLabel, subtitle } = splitDayLabel(raw);
    if (!subtitle) {
      const colon = raw.match(/^([^:]{1,24}):\s*(.+)$/);
      if (colon) {
        shortLabel = colon[1].trim();
        subtitle = colon[2].trim();
      }
    }
    const date = parseDayDate(raw);
    const wd = raw.match(WEEKDAY_RE);
    return {
      shortLabel,
      subtitle,
      weekday: wd ? wd[1].slice(0, 3) : date ? '' : 'Day',
      dateNum: date ? String(date.day) : String(index + 1),
      month: date ? MONTH_SHORT[date.month] : '',
    };
  }

  const TAG_ICONS = {
    art: 'palette', design: 'palette', coffee: 'coffee', food: 'utensils', boutiques: 'bag', shops: 'bag',
    festive: 'tree', transit: 'train', drink: 'wine', base: 'bed', logistics: 'clock', skip: 'ban',
    culture: 'landmark', museum: 'landmark', walk: 'walk', views: 'eye',
  };
  function tagIcon(tag) {
    return TAG_ICONS[String(tag || '').toLowerCase()] || 'pin';
  }
  function tagTone(tag) {
    const t = String(tag || '').toLowerCase();
    return TAG_ICONS[t] ? t : 'other';
  }

  function tierClass(tier) {
    if (tier === '#1 Must') return 'must';
    if (tier === '#2 Top' || tier === '#2 High') return 'top';
    if (tier === 'Cutoff') return 'cutoff';
    if (tier === 'Logistics') return 'logistics';
    return 'flex';
  }

  function timeParts(raw) {
    const s = String(raw || '').trim();
    const m = s.match(/(\d{1,2}:\d{2}\s*(?:am|pm)?)(?:\s*[-–]\s*(\d{1,2}:\d{2}\s*(?:am|pm)?))?/i);
    if (!m) return { start: s || 'Flex', end: '', extra: '' };
    const extra = s.replace(m[0], '').replace(/^[\s,·-]+|[\s,·-]+$/g, '');
    return { start: m[1].replace(/\s+/g, ''), end: m[2] ? m[2].replace(/\s+/g, '') : '', extra };
  }

  function hopMode(text) {
    const t = String(text || '');
    if (/\b(uber|lyft|cab|taxi|car|drive|driver)\b/i.test(t)) return 'car';
    if (/\bwalk/i.test(t) && !/\b(train|subway|line|exp|lirr|bus|ferry|metro|tram|airtrain)\b/i.test(t)) return 'walk';
    return 'train';
  }

  const MODE_WORD = { walk: 'walk', train: 'ride', car: 'drive' };
  const MODE_TITLE = { walk: 'Walk', train: 'Transit', car: 'Drive' };

  function hopParts(raw) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim();
    const mode = hopMode(text);
    const dm = text.match(/\(?~?\s*(\d+(?:\s*[-–]\s*\d+)?)(?:\s*min(?:ute)?s?|m)\b\)?/i);
    const duration = dm ? `${dm[1].replace(/\s+/g, '').replace('-', '–')} min` : '';
    let desc = dm ? text.replace(dm[0], ' ') : text;
    desc = desc.replace(/\b(?:about|around|approx\.?)\s+/i, ' ');
    if (mode === 'walk') desc = desc.replace(/^\s*(?:walk(?:ing)?|on foot)\b/i, ' ');
    desc = desc
      .replace(/\s*->\s*/g, ' → ')
      .replace(/\s{2,}/g, ' ')
      .replace(/^[\s,·:;.(-]+|[\s,·:;(-]+$/g, '')
      .trim();
    if (desc) desc = desc.charAt(0).toUpperCase() + desc.slice(1);
    return { mode, duration, desc, full: text };
  }

  function ratingValue(text) {
    const m = String(text || '').match(/(\d(?:\.\d)?)/);
    const n = m ? Number(m[1]) : NaN;
    return Number.isFinite(n) && n > 0 && n <= 5 ? n : null;
  }

  function starsMeter(value) {
    const wrap = h('span', { class: 'stars', 'aria-hidden': 'true' });
    const base = h('span', { class: 'stars-base' });
    const lit = h('span', { class: 'stars-fill', style: `width:${Math.round((value / 5) * 100)}%` });
    for (let i = 0; i < 5; i += 1) {
      base.appendChild(icon('star'));
      lit.appendChild(icon('star'));
    }
    wrap.append(base, lit);
    return wrap;
  }

  function factIcon(label) {
    const l = String(label || '').toLowerCase();
    if (l.includes('cutoff') || l.includes('heads')) return 'alert';
    if (l.includes('hour')) return 'clock';
    if (l.includes('cost') || l.includes('tax') || l.includes('fee')) return 'ticket';
    if (l.includes('verified')) return 'shield';
    return 'pin';
  }

  function cityLabel(name) {
    return String(name || '').replace(/\s*\(Sample\)\s*$/i, '');
  }

  function formatClock(mins) {
    const m = ((mins % 1440) + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }

  function plural(n, word) {
    return `${n} ${word}${n === 1 ? '' : 's'}`;
  }

  function humanizeMins(mins) {
    if (mins < 60) return `${mins} min`;
    const hr = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem ? `${hr} h ${rem} min` : `${hr} h`;
  }

  // Each day gets its own colour mood, drawn from the brand palette.
  const HERO_MOODS = [
    ['#2E5BFF', '#F5A524', '#14B8A6'],
    ['#7C5CFF', '#FF7A59', '#2E5BFF'],
    ['#0EA5E9', '#F5A524', '#E5487D'],
    ['#14B8A6', '#2E5BFF', '#F5A524'],
    ['#E5487D', '#7C5CFF', '#0EA5E9'],
  ];

  function firstPhotoOfDay(stops, cityName) {
    for (const s of stops) {
      const p = detailsFor(s, cityName).photos[0];
      if (p && p.url) return p;
    }
    return null;
  }

  /* =====================================================================
   * Actions: the only place UI events change state
   * ===================================================================== */

  let toastSeq = 0;
  function showToast(msg, tone, action) {
    const text = String(msg || '');
    const t = tone || (/fail|could not|error|wrong|invalid|offline|ignored|must /i.test(text) ? 'err' : 'ok');
    S.toast.set({ text, tone: t, id: (toastSeq += 1), action: action || null });
  }

  function setSyncIndicator(status, label) {
    S.sync.set({ status, label });
  }

  let focusSeq = 0;

  // A stop's key includes its name, so a swap gives the card a new key. Carry
  // the open and selected state across so the card stays where it was.
  function rekeyStop(oldKey, newKey) {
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

  const actions = {
    selectCity(idx) {
      const list = cities.peek();
      batch(() => {
        S.cityIdx.set(idx);
        dayPickedByUser = false;
        S.dayIdx.set(pickDefaultDayIndex(list[idx]));
        S.filter.set('All');
        S.selectedKey.set(null);
        S.expanded.set(new Set());
        S.cityMenuOpen.set(false);
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    selectDay(idx) {
      if (idx === activeDayIdx.peek()) return;
      batch(() => {
        dayPickedByUser = true;
        S.dayIdx.set(idx);
        S.filter.set('All');
        S.selectedKey.set(null);
      });
      if (S.tab.peek() === 'plan' || S.wide.peek()) {
        const hero = $('day-hero');
        const top = hero ? hero.getBoundingClientRect().top + window.scrollY - (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-h')) || 0) - 12 : 0;
        if (window.scrollY > top) window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      }
    },
    setFilter(f) {
      S.filter.set(f);
    },
    toggleStop(key) {
      const next = new Set(S.expanded.peek());
      const opening = !next.has(key);
      if (opening) next.add(key);
      else next.delete(key);
      batch(() => {
        S.expanded.set(next);
        if (opening) {
          selectSource = 'list';
          S.selectedKey.set(key);
        }
      });
    },
    selectStop(key, source) {
      selectSource = source || '';
      S.selectedKey.set(key);
    },
    focusStop(stop) {
      const key = keyFor(stop);
      if (!hasCoords(stop)) {
        showToast('No map location for this stop yet', 'info');
        return;
      }
      batch(() => {
        selectSource = 'focus';
        S.selectedKey.set(key);
        if (!S.wide.peek()) S.tab.set('map');
        S.mapFocus.set({ key, zoom: true, n: (focusSeq += 1) });
      });
    },
    reorderStop(stop, toIndex) {
      const c = city.peek();
      const d = day.peek();
      if (!c || !d) return;
      const from = d.stops.indexOf(stop);
      const to = Math.max(0, Math.min(d.stops.length - 1, toIndex));
      if (from < 0 || to === from) return;
      const before = {};
      const transit = S.config.peek().apiUrl ? {} : reorderTransit(d.stops, from, to, before);
      const body = { action: 'reorder', city: c.name, day: d.label, row: stop.row, expectedName: stop.name, toIndex: to, transit };
      const label = stop.name.split(':')[0];
      persistReorder(body, from, to)
        .then(() => {
          showToast(`Moved ${label} to stop ${to + 1}`, 'ok', {
            label: 'Undo',
            run: () => persistReorder(Object.assign({}, body, { toIndex: from, transit: before }), to, from).catch(() => {}),
          });
        })
        .catch(() => {});
    },
    // Swap alternative `index` into the stop's time block. The old pick
    // becomes an alternative, legs to and from the slot are re-estimated,
    // and Undo puts everything back.
    swapAlternative(stop, index) {
      const c = city.peek();
      const d = day.peek();
      if (!c || !d) return;
      const plan = planSwap(stop, d.stops, index);
      if (!plan) return;
      const { res, prev, placed, fields, prevPatch } = plan;
      const op = { kind: 'swap', city: c.name, day: d.label, from: stop.name, to: placed.name };
      const before = {
        name: stop.name, quickTip: stop.quickTip || '', tag: stop.tag || '', fullNotes: stop.fullNotes || '',
        transitNext: stop.transitNext || '', lat: stop.lat, lng: stop.lng, mapsUrl: stop.mapsUrl || '',
      };
      const prevUndo = prevPatch ? Object.assign({}, prevPatch, { transitNext: prev.transitNext || '' }) : null;
      const oldKey = stopKey(c.name, d.label, stop);
      const newKey = stopKey(c.name, d.label, placed);
      const run = (target, f, pp, fromKey, toKey) => {
        let p;
        batch(() => {
          p = persistPatch(c.name, target, f, pp);
          rekeyStop(fromKey, toKey);
        });
        return p;
      };
      run(stop, fields, prevPatch, oldKey, newKey)
        .then(() => {
          logAltOp(op);
          showToast(`Swapped in ${res.promoted.name.split(':')[0]}`, 'ok', {
            label: 'Undo',
            run: () => run(placed, before, prevUndo, newKey, oldKey).then(() => logAltOp(op, true)).catch(() => {}),
          });
        })
        .catch(() => {});
    },
    removeAlternative(stop, index) {
      const c = city.peek();
      const alt = CityAlternatives.parse(stop.fullNotes)[index];
      if (!c || !alt) return;
      const before = stop.fullNotes || '';
      const d = day.peek();
      const op = { kind: 'remove', city: c.name, day: d ? d.label : '', stop: stop.name, name: alt.name };
      persistPatch(c.name, stop, { fullNotes: CityAlternatives.remove(stop, index) }, null)
        .then(() => {
          logAltOp(op);
          showToast(`Removed ${alt.name.split(':')[0]}`, 'ok', {
            label: 'Undo',
            run: () => persistPatch(c.name, stop, { fullNotes: before }, null).then(() => logAltOp(op, true)).catch(() => {}),
          });
        })
        .catch(() => {});
    },
    openStop(key) {
      const next = new Set(S.expanded.peek());
      next.add(key);
      batch(() => {
        selectSource = 'details';
        S.expanded.set(next);
        S.selectedKey.set(key);
        S.tab.set('plan');
      });
      requestAnimationFrame(() => {
        const node = document.querySelector(`.tl-item[data-key="${CSS.escape(key)}"]`);
        if (node) node.scrollIntoView({ behavior: S.reducedMotion.peek() ? 'auto' : 'smooth', block: 'center' });
      });
    },
    setTab(tab) {
      batch(() => {
        S.tab.set(tab);
        // Opening the map on a live day with nothing picked: start on the
        // stop you are at (or heading to), not stop 1.
        if (tab === 'map' && !S.selectedKey.peek()) {
          const l = live.peek();
          const pick = l && (l.current || l.next);
          if (pick && hasCoords(pick.stop)) {
            selectSource = 'live';
            S.selectedKey.set(pick.key);
            S.mapFocus.set({ key: pick.key, zoom: false, n: (focusSeq += 1) });
          }
        }
      });
      if (tab !== 'map') window.scrollTo({ top: 0 });
    },
    openModal(name) {
      batch(() => {
        S.cityMenuOpen.set(false);
        S.modal.set(name);
      });
    },
    closeModal() {
      S.modal.set(null);
    },
  };

  /* =====================================================================
   * Views (effects)
   * ===================================================================== */

  function viewTheme() {
    effect(() => {
      const choice = S.theme();
      const dark = isDark();
      const root = document.documentElement;
      setAttr(root, 'data-theme', dark ? 'dark' : 'light');
      setAttr($('theme-color-meta'), 'content', dark ? '#0B0C10' : '#F4F3EF');
      try {
        if (choice === 'auto') localStorage.removeItem(THEME_KEY);
        else localStorage.setItem(THEME_KEY, choice);
      } catch (_err) {
        // Storage unavailable (private mode); theme still applies for this session
      }
      const seg = $('theme-segmented');
      const order = ['auto', 'light', 'dark'];
      if (seg) seg.style.setProperty('--seg-index', String(order.indexOf(choice)));
      document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
        const on = btn.dataset.themeChoice === choice;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-checked', String(on));
      });
    });
  }

  function viewTopbar() {
    const title = $('brand-title');
    const eyebrow = $('trip-eyebrow');
    const badge = $('mode-badge');
    const switchBtn = $('city-switch');
    const menu = $('city-menu');

    effect(() => {
      const list = cities();
      const c = city();
      const m = mode();
      setText(title, c ? cityLabel(c.name) : 'City Flow');
      document.title = c ? `${cityLabel(c.name)} · City Flow` : 'City Flow - Itinerary Planner';
      setText(eyebrow, c && c.dateRange ? c.dateRange : list.length > 1 ? `${list.length} cities` : '');
      setText(badge, m === 'sheet' ? 'Live' : m === 'bundle' ? 'Private' : 'Demo');
      badge.className = 'mode-badge ' + m;
      switchBtn.classList.toggle('is-multi', list.length > 1);
      setAttr(switchBtn, 'aria-disabled', list.length > 1 ? null : 'true');
    });

    effect(() => {
      const open = S.cityMenuOpen();
      menu.dataset.open = String(open);
      switchBtn.setAttribute('aria-expanded', String(open));
      if (!open) return undefined;
      const active = activeCityIdx();
      reconcile(
        menu,
        cities().map((c, idx) => ({ c, idx })),
        (x) => `${x.idx}:${x.c.name}`,
        (x) => {
          const btn = h('button', { class: 'city-option', type: 'button', role: 'option', onClick: () => actions.selectCity(x.idx) },
            h('span', { class: 'city-option-name' }), h('span', { class: 'city-option-meta' }), icon('check', 'city-option-check'));
          return { node: btn };
        },
        (rec, x) => {
          const stops = (x.c.days || []).reduce((n, d) => n + (d.stops || []).length, 0);
          setText(rec.node.children[0], cityLabel(x.c.name));
          setText(rec.node.children[1], [x.c.dateRange, `${plural((x.c.days || []).length, 'day')} · ${plural(stops, 'stop')}`].filter(Boolean).join(' · '));
          rec.node.classList.toggle('active', x.idx === active);
          rec.node.setAttribute('aria-selected', String(x.idx === active));
        }
      );
      const onDoc = (e) => {
        if (!menu.contains(e.target) && !switchBtn.contains(e.target)) S.cityMenuOpen.set(false);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') S.cityMenuOpen.set(false);
      };
      document.addEventListener('pointerdown', onDoc, true);
      document.addEventListener('keydown', onKey);
      return () => {
        document.removeEventListener('pointerdown', onDoc, true);
        document.removeEventListener('keydown', onKey);
      };
    });
  }

  function viewSync() {
    effect(() => {
      const { status, label } = S.sync();
      $('sync-dot').className = 'sync-dot ' + status;
      setText($('sync-label'), label);
      const btn = $('sync-btn');
      btn.classList.toggle('is-busy', status === 'busy');
      btn.dataset.status = status;
      setAttr(btn, 'title', `${label}. Tap to refresh`);
      const chip = $('sync-chip');
      setText(chip, label);
      chip.className = 'status-chip ' + status;
    });
  }

  function viewDayStrip() {
    const strip = $('day-pills');
    effect(() => {
      const c = city();
      const days = (c && c.days) || [];
      const active = activeDayIdx();
      const t = today();
      reconcile(
        strip,
        days.map((d, idx) => ({ d, idx })),
        (x) => `${x.idx}:${x.d.label}`,
        (x) => {
          const node = h('button', { class: 'day-tile', type: 'button', role: 'tab', onClick: () => actions.selectDay(x.idx) },
            h('span', { class: 'day-tile-wd' }), h('span', { class: 'day-tile-num' }), h('span', { class: 'day-tile-mo' }));
          return { node };
        },
        (rec, x) => {
          const p = dayParts(x.d.label, x.idx);
          const isToday = labelIsToday(x.d.label, t);
          setText(rec.node.children[0], isToday ? 'Today' : p.weekday);
          setText(rec.node.children[1], p.dateNum);
          setText(rec.node.children[2], p.month || ((x.d.stops || []).length ? plural(x.d.stops.length, 'stop') : ''));
          rec.node.classList.toggle('active', x.idx === active);
          rec.node.classList.toggle('today', isToday);
          rec.node.setAttribute('aria-selected', String(x.idx === active));
          rec.node.title = x.d.label;
        }
      );
    });
    // Keep the active tile in view, only when the selection itself changes.
    effect(() => {
      const idx = activeDayIdx();
      city();
      requestAnimationFrame(() => {
        const tile = strip.children[idx];
        if (!tile) return;
        const left = tile.offsetLeft - (strip.clientWidth - tile.offsetWidth) / 2;
        strip.scrollTo({ left: Math.max(0, left), behavior: S.reducedMotion.peek() ? 'auto' : 'smooth' });
      });
    });
  }

  function viewHero() {
    const media = $('hero-media');
    const eyebrow = $('hero-eyebrow');
    const title = $('day-title');
    const stats = $('day-stats');
    const liveEl = $('hero-live');
    let currentPhoto = '';

    effect(() => {
      const c = city();
      const d = day();
      const idx = activeDayIdx();
      const stops = dayStops();
      const total = c && c.days ? c.days.length : 0;
      if (!c || !d) {
        setText(eyebrow, c ? cityLabel(c.name) : 'City Flow');
        setText(title, c ? 'No days planned yet' : 'No itinerary loaded');
        fill(stats);
        return;
      }
      const p = dayParts(d.label, idx);
      const datePart = /^day\s*\d+$/i.test(p.shortLabel) ? '' : p.shortLabel;
      setText(eyebrow, [`Day ${idx + 1} of ${total}`, datePart].filter(Boolean).join('  ·  '));
      setText(title, p.subtitle || p.shortLabel || cityLabel(c.name));

      const mustCount = stops.filter((s) => s.tier === '#1 Must').length;
      const cutoffCount = stops.filter((s) => s.tier === 'Cutoff').length;
      const chipsOut = [h('span', { class: 'hero-chip' }, icon('clock'), dayTimeSpan(stops).replace(' - ', '–'))];
      chipsOut.push(h('span', { class: 'hero-chip' }, icon('pin'), plural(stops.length, 'stop')));
      if (mustCount) chipsOut.push(h('span', { class: 'hero-chip must' }, icon('star'), `${mustCount} must`));
      if (cutoffCount) chipsOut.push(h('span', { class: 'hero-chip cutoff' }, icon('alert'), `${cutoffCount} cutoff${cutoffCount === 1 ? '' : 's'}`));
      fill(stats, ...chipsOut);

      const mood = HERO_MOODS[idx % HERO_MOODS.length];
      media.style.setProperty('--mood-a', mood[0]);
      media.style.setProperty('--mood-b', mood[1]);
      media.style.setProperty('--mood-c', mood[2]);
      const photo = firstPhotoOfDay(stops, c.name);
      const url = photo ? photo.url : '';
      if (url !== currentPhoto) {
        currentPhoto = url;
        fill(media);
        media.classList.remove('has-photo');
        if (url) {
          const img = h('img', { src: url, alt: '', decoding: 'async', referrerpolicy: 'no-referrer' });
          img.addEventListener('load', () => media.classList.add('has-photo'));
          img.addEventListener('error', () => img.remove());
          media.appendChild(img);
        }
      }
    });

    effect(() => {
      const L = live();
      // Days other than today get a shorter card on phones (see .day-hero.is-compact).
      $('day-hero').classList.toggle('is-compact', !L);
      if (!L) {
        setHidden(liveEl, true);
        setHidden($('hero-dir'), true);
        return;
      }
      const target = L.current || L.next;
      let content;
      if (L.current) {
        content = [h('span', { class: 'live-dot' }), h('span', { class: 'live-label' }, 'Now'), h('span', { class: 'live-name' }, L.current.stop.name)];
      } else if (L.next) {
        const wait = L.next.w.start - L.mins;
        content = [
          h('span', { class: 'live-label' }, `Next ${formatClock(L.next.w.start)}`),
          h('span', { class: 'live-name' }, L.next.stop.name),
          h('span', { class: 'live-eta' }, `in ${humanizeMins(wait)}`),
        ];
      } else {
        content = [icon('check'), h('span', { class: 'live-name' }, 'That is a wrap for today')];
      }
      fill(liveEl, ...content);
      liveEl.onclick = target ? () => actions.openStop(target.key) : null;
      liveEl.classList.toggle('is-clickable', Boolean(target));
      setHidden(liveEl, false);

      // Directions go to the next stop (from the current one when you are
      // at a stop), otherwise to the current stop from where you are.
      const dirEl = $('hero-dir');
      const dest = L.next || L.current;
      const origin = L.next && L.current ? L.current.stop : null;
      const href = dest ? buildGoogleDirectionsUrl(origin, dest.stop, (city.peek() || {}).name || '', origin ? origin.transitNext : '') : '';
      if (href) {
        dirEl.href = href;
        dirEl.title = `Directions to ${dest.stop.name}`;
        dirEl.setAttribute('aria-label', `Directions to ${dest.stop.name}`);
      }
      setHidden(dirEl, !href);
    });
  }

  function viewAlert() {
    effect(() => {
      const c = city();
      const details = $('city-alert-details');
      if (!c || !c.alert) {
        setHidden(details, true);
        return;
      }
      setText($('city-alert'), c.alert);
      setText($('city-alert-preview'), c.alert.split(/(?<=[.!?])\s/)[0]);
      setHidden(details, false);
    });
  }

  function viewFilters() {
    const wrap = $('filter-chips');
    effect(() => {
      const list = chips();
      const active = activeFilter();
      const stops = dayStops();
      const counts = new Map();
      stops.forEach((s) => {
        if (s.tag) counts.set(s.tag, (counts.get(s.tag) || 0) + 1);
      });
      const must = stops.filter((s) => s.tier === '#1 Must').length;
      const shown = list.filter((chipName) => chipName !== 'Must-See' || must > 0);
      reconcile(
        wrap,
        shown,
        (chipName) => chipName,
        (chipName) => {
          const iconName = chipName === 'All' ? null : chipName === 'Must-See' ? 'star' : tagIcon(chipName);
          const node = h('button', { class: `chip tone-${chipName === 'Must-See' ? 'must' : tagTone(chipName)}`, type: 'button', onClick: () => actions.setFilter(chipName) },
            iconName ? icon(iconName) : null,
            h('span', { class: 'chip-label' }, chipName === 'Must-See' ? 'Must' : chipName),
            h('span', { class: 'chip-count' }));
          return { node };
        },
        (rec, chipName) => {
          const n = chipName === 'All' ? stops.length : chipName === 'Must-See' ? must : counts.get(chipName) || 0;
          setText(rec.node.querySelector('.chip-count'), String(n));
          rec.node.classList.toggle('active', chipName === active);
          rec.node.setAttribute('aria-pressed', String(chipName === active));
        }
      );
      setHidden($('filter-row'), stops.length < 2);
    });
    effect(() => {
      const d = day();
      dayStops();
      setHidden($('sort-time-btn'), !d || isDaySortedByTime(d));
    });
  }

  /* ---------- Timeline ---------- */

  function stopSignature(stop) {
    return [stop.row, stop.name, stop.time, stop.tier, stop.tag, stop.quickTip, stop.fullNotes, stop.lat, stop.lng, stop.transitNext, stop.mapsUrl, stop.appleMapsUrl].join('\u0001');
  }

  function buildStopBody(p) {
    const { stop, cityName, prevStop, canReorder, dayCount } = p;
    const details = detailsFor(stop, cityName);
    const parts = [];

    if (details.photos.length) {
      const gallery = buildPhotoGallery(details.photos, stop.name);
      if (gallery) parts.push(gallery);
    }

    if (details.google) {
      const val = ratingValue(details.google.ratingText);
      parts.push(h('div', { class: 'rating-row' },
        val ? starsMeter(val) : null,
        h('strong', { class: 'rating-value' }, val ? val.toFixed(1) : details.google.ratingText),
        details.google.countText ? h('span', { class: 'rating-count' }, `${details.google.countText} on Google`) : h('span', { class: 'rating-count' }, 'Google'),
        details.google.extra ? h('span', { class: 'rating-extra' }, icon('shield'), details.google.extra) : null));
    }

    if (details.facts.length) {
      parts.push(h('div', { class: 'facts' }, details.facts.map((f) =>
        h('div', { class: 'fact' + (f.tone === 'alert' ? ' tone-alert' : f.tone === 'good' ? ' tone-good' : '') },
          h('span', { class: 'fact-icon' }, icon(factIcon(f.label))),
          h('span', { class: 'fact-text' }, h('span', { class: 'fact-label' }, f.label),
            /^address$/i.test(f.label)
              ? externalLink('fact-value fact-link', buildGoogleMapsUrl(`${stop.name.split(':')[0]} ${f.value}`, cityName), [f.value, icon('external', 'fact-link-icon')])
              : h('span', { class: 'fact-value' }, f.value))))));
    }

    // Legs between stops live in the timeline; here only the arrival notes.
    if (details.gettingHere) {
      const dir = buildGoogleDirectionsUrl(prevStop, stop, cityName, details.gettingHere);
      const mode = hopMode(details.gettingHere);
      parts.push(h('div', { class: 'legs' },
        h('div', { class: 'leg' },
          h('span', { class: `leg-icon mode-${mode}` }, icon(mode)),
          h('span', { class: 'leg-text' },
            h('span', { class: 'leg-label' }, prevStop ? `Getting here from ${prevStop.name.split(':')[0]}` : 'Getting here'),
            h('span', { class: 'leg-value' }, details.gettingHere)),
          dir ? externalLink('leg-route', dir, [icon('directions'), 'Directions']) : null)));
    }

    if (details.orderText) {
      parts.push(h('div', { class: 'note-block tone-order' },
        h('div', { class: 'note-head' }, icon(/look|see/i.test(details.orderTitle) ? 'eye' : 'utensils'), details.orderTitle),
        h('p', { class: 'note-copy' }, details.orderText)));
    }

    if (details.communityText) {
      parts.push(h('figure', { class: 'quote-block' },
        icon('quote', 'quote-mark'),
        h('blockquote', { class: 'note-copy' }, details.communityText),
        h('figcaption', {}, 'What people say')));
    }

    if (details.subStops.length) {
      parts.push(h('div', { class: 'substops' },
        h('div', { class: 'note-head' }, icon('route'), `${plural(details.subStops.length, 'stop')} on this walk`),
        h('ol', { class: 'substop-list' }, details.subStops.map((sub, i) =>
          h('li', { class: 'substop' },
            h('span', { class: 'substop-num' }, String(i + 1)),
            externalLink('substop-text', buildGoogleMapsUrl(sub.query, ''), [
              h('span', { class: 'substop-head' }, h('span', { class: 'substop-name' }, sub.name), sub.ratingBadge ? h('span', { class: 'substop-rating' }, icon('star'), sub.ratingBadge.replace(/\s*[★*]/g, '').replace(/,\s*/, ' · ')) : null),
              sub.detail ? h('span', { class: 'substop-detail' }, sub.detail) : null,
              sub.metaLine ? h('span', { class: 'substop-meta' }, sub.metaLine) : null]),
            externalLink('substop-link', buildGoogleDirectionsUrl(stop, { name: sub.query }, '', 'walk'), [icon('directions')]))))));
    }

    if (details.logistics) parts.push(h('p', { class: 'logistics-copy' }, details.logistics));

    const appleHref = safeHttpsUrl(stop.appleMapsUrl) || buildAppleMapsUrl(stop.name, cityName, stop.lat, stop.lng);
    const tile = (cls, href, ic, label) => externalLink(`qa${cls}`, href, [h('span', { class: 'qa-icon' }, icon(ic)), h('span', { class: 'qa-label' }, label)]);
    parts.push(h('div', { class: 'quick-actions' },
      tile(' qa-primary', buildGoogleDirectionsUrl(null, stop, cityName, ''), 'directions', 'Directions'),
      tile('', placeUrl(stop, cityName), 'pin', 'Google'),
      tile('', appleHref, 'nav', 'Apple'),
      hasCoords(stop)
        ? h('button', { class: 'qa', type: 'button', onClick: () => actions.focusStop(stop) }, h('span', { class: 'qa-icon' }, icon('map')), h('span', { class: 'qa-label' }, 'On map'))
        : h('button', { class: 'qa', type: 'button', onClick: () => openStopModal(city.peek(), day.peek(), stop) }, h('span', { class: 'qa-icon' }, icon('pencil')), h('span', { class: 'qa-label' }, 'Edit'))));
    parts.push(buildAlternatives(p, details));
    parts.push(h('div', { class: 'card-foot' },
      h('button', { class: 'text-btn', type: 'button', onClick: () => openStopModal(city.peek(), day.peek(), stop) }, icon('pencil'), 'Edit stop'),
      canReorder && dayCount > 1 ? h('span', { class: 'foot-hint' }, icon('grip'), 'Drag the handle to reorder') : null));

    return parts;
  }

  const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  function slotContext(p) {
    const start = parseStartMinutes(p.stop.time);
    const date = window.PlacePlanner && p.dayLabel ? PlacePlanner.dateForDayLabel(p.dayLabel, new Date()) : null;
    return {
      prev: p.prevStop,
      next: p.nextStop,
      weekday: date ? date.getDay() : null,
      startMins: Number.isFinite(start) ? start : null,
    };
  }

  function buildAlternatives(p, details) {
    const { stop, cityName } = p;
    const alts = details.alternatives;
    const t = timeParts(stop.time);
    const slot = /\d/.test(t.start) ? t.start : 'this slot';
    if (!alts.length) {
      return h('button', { class: 'alts-empty', type: 'button', onClick: () => openAltSearch(stop) },
        h('span', { class: 'alts-empty-icon' }, icon('swap')),
        h('span', { class: 'alts-empty-text' }, h('strong', {}, 'Add an alternative'), h('span', {}, `A backup for ${slot} in case plans change`)),
        icon('plus', 'alts-empty-plus'));
    }
    const ctx = slotContext(p);
    const here = CityAlternatives.fromStop(stop);
    here.hours = details.facts.filter((f) => /hour|cutoff/i.test(f.label)).map((f) => f.value).join('; ');
    const { current, ranked } = CityAlternatives.rank(here, alts, ctx);
    const when = [ctx.weekday !== null ? WEEKDAY_NAMES[ctx.weekday] : '', /\d/.test(t.start) ? t.start : ''].filter(Boolean).join(' at ');
    const shut = current.open.state === 'closed' || current.open.state === 'opens';
    return h('section', { class: 'alts' },
      h('div', { class: 'alts-head' },
        h('div', { class: 'note-head' }, icon('swap'), `Alternatives for ${slot}`),
        h('button', { class: 'text-btn alts-add', type: 'button', onClick: () => openAltSearch(stop) }, icon('plus'), 'Add')),
      h('p', { class: 'alts-sub' }, `Ranked${when ? ` for ${when}` : ''} by rating, detour from your route and opening hours.`),
      shut ? h('p', { class: 'alts-warn' }, icon('alert'), `${stop.name.split(':')[0]} may be shut then (${current.open.label}). Swap in an open one below.`) : null,
      h('ol', { class: 'alt-list' }, ranked.map((r) => buildAltRow(r, stop, cityName))));
  }

  function buildAltRow(r, stop, cityName) {
    const alt = r.alt;
    const photo = alt.notes ? parseStructuredPlaceDetails({ fullNotes: alt.notes, tier: '' }, cityName).photos[0] : null;
    const media = h('span', { class: `alt-media tone-${tagTone(alt.tag)}` + (photo ? '' : ' is-empty') },
      photo ? h('img', { src: photo.url, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : icon(tagIcon(alt.tag)),
      h('span', { class: 'alt-rank' }, `#${r.rank}`));
    const img = media.querySelector('img');
    if (img) img.addEventListener('error', () => {
      img.remove();
      media.classList.add('is-empty');
      media.prepend(icon(tagIcon(alt.tag)));
    });
    const closed = r.open.state === 'closed' || r.open.state === 'opens';
    return h('li', { class: 'alt' + (r.rank === 1 && !closed ? ' is-top' : '') + (closed ? ' is-shut' : '') },
      media,
      h('div', { class: 'alt-body' },
        externalLink('alt-name', placeUrl(alt, cityName), [alt.name]),
        alt.tip ? h('p', { class: 'alt-tip' }, alt.tip) : null),
      h('button', { class: 'alt-swap', type: 'button', 'aria-label': `Swap in ${alt.name}`, onClick: () => actions.swapAlternative(stop, alt.index) },
        icon('swap'), h('span', {}, 'Swap')),
      r.chips.length || r.beatsCurrent
        ? h('div', { class: 'alt-chips' },
          r.beatsCurrent ? h('span', { class: 'alt-chip alt-flag' }, icon('sparkle'), 'Better fit') : null,
          r.chips.map((chip) => h('span', { class: `alt-chip${chip.tone ? ` tone-${chip.tone}` : ''}` }, chip.text)))
        : null,
      h('div', { class: 'alt-links' },
        externalLink('alt-link', buildGoogleDirectionsUrl(null, alt, cityName, ''), [icon('directions'), 'Directions']),
        externalLink('alt-link', placeUrl(alt, cityName), [icon('pin'), 'Google']),
        h('button', { class: 'alt-link is-quiet', type: 'button', onClick: () => actions.removeAlternative(stop, alt.index) }, icon('x'), 'Remove')));
  }

  // Open the card if needed, then bring its ranked alternatives into view.
  function showAlternatives(rec) {
    const wasOpen = rec.props.expanded;
    if (!wasOpen) actions.toggleStop(rec.node.dataset.key);
    setTimeout(() => {
      const target = rec.body.querySelector('.alts');
      if (!target) return;
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
    }, wasOpen ? 0 : 380);
  }

  function createStopRow(item, key, index) {
    const rec = { props: item, headSig: '', bodySig: '' };
    const nodeBtn = h('button', { class: 'tl-node', type: 'button', title: 'Show on map', onClick: (e) => {
      e.stopPropagation();
      actions.focusStop(rec.props.stop);
    } });
    const eyebrow = h('div', { class: 'stop-eyebrow' });
    const name = h('h3', { class: 'stop-name' });
    const tip = h('p', { class: 'stop-tip' });
    const meta = h('div', { class: 'stop-meta' });
    const thumb = h('div', { class: 'stop-thumb' });
    const handle = h('button', { class: 'drag-handle', type: 'button', title: 'Drag to reorder', 'aria-label': 'Reorder: drag, or use the up and down arrow keys' }, icon('grip'));
    handle.addEventListener('click', (e) => e.stopPropagation());
    handle.addEventListener('pointerdown', (e) => beginDrag(e, rec));
    handle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      e.stopPropagation();
      const pr = rec.props;
      if (!pr.canReorder) return;
      actions.reorderStop(pr.stop, pr.dayIdx + (e.key === 'ArrowUp' ? -1 : 1));
      requestAnimationFrame(() => handle.focus());
    });
    const head = h('div', { class: 'stop-head', role: 'button', tabindex: '0' },
      h('div', { class: 'stop-head-text' }, eyebrow, name, tip, meta), thumb,
      h('div', { class: 'stop-side' }, icon('chevron-down', 'stop-chevron'), handle));
    const toggle = () => actions.toggleStop(key);
    head.addEventListener('click', toggle);
    head.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggle();
      }
    });
    const body = h('div', { class: 'stop-body' });
    const bodyWrap = h('div', { class: 'stop-body-wrap' }, body);
    const card = h('article', { class: 'stop-card' }, head, bodyWrap);
    const node = h('li', { class: 'tl-item', dataset: { key } }, h('div', { class: 'tl-rail' }, nodeBtn), card);
    Object.assign(rec, { node, nodeBtn, eyebrow, name, tip, meta, thumb, head, body, card, handle });
    markEntering(node, index);
    return rec;
  }

  function updateStopRow(rec, p) {
    rec.props = p;
    const { stop, cityName, num, liveState } = p;
    const tc = tierClass(stop.tier);
    const sig = `${stopSignature(stop)}|${num}|${cityName}`;
    if (sig !== rec.headSig) {
      rec.headSig = sig;
      rec.bodySig = '';
      const t = timeParts(stop.time);
      const eyebrowParts = [h('span', { class: 'stop-time' }, t.start, t.end ? h('span', { class: 'stop-time-end' }, `–${t.end}`) : null)];
      if (t.extra) eyebrowParts.push(h('span', { class: 'stop-time-note' }, t.extra));
      if (tc === 'must') eyebrowParts.push(h('span', { class: 'tier-badge must' }, icon('star'), 'Must'));
      if (tc === 'cutoff') eyebrowParts.push(h('span', { class: 'tier-badge cutoff' }, icon('alert'), 'Cutoff'));
      eyebrowParts.push(h('span', { class: 'live-badge' }));
      fill(rec.eyebrow, ...eyebrowParts);
      setText(rec.name, stop.name);
      const cleanedTip = cleanQuickTip(stop.quickTip);
      setText(rec.tip, cleanedTip);
      setHidden(rec.tip, !cleanedTip);
      const details = detailsFor(stop, cityName);
      const metaParts = [];
      if (stop.tag) metaParts.push(h('span', { class: `meta-tag tone-${tagTone(stop.tag)}` }, icon(tagIcon(stop.tag)), stop.tag));
      if (details.google) {
        const val = ratingValue(details.google.ratingText);
        metaParts.push(h('span', { class: 'meta-rating' }, icon('star'), val ? val.toFixed(1) : details.google.ratingText,
          details.google.countText ? h('span', { class: 'meta-muted' }, `(${details.google.countText})`) : null));
      }
      if (details.subStops.length) metaParts.push(h('span', { class: 'meta-muted' }, plural(details.subStops.length, 'stop')));
      if (details.alternatives.length) {
        const label = plural(details.alternatives.length, 'alternative');
        const pill = h('button', { class: 'meta-alts', type: 'button', 'aria-label': `Show ${label}` }, icon('swap'), label);
        pill.addEventListener('click', (e) => {
          e.stopPropagation();
          showAlternatives(rec);
        });
        metaParts.push(pill);
      }
      fill(rec.meta, ...metaParts);
      const photo = details.photos[0];
      fill(rec.thumb);
      if (photo && photo.url) {
        const img = h('img', { src: photo.url, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
        img.addEventListener('error', () => rec.thumb.classList.add('is-empty'));
        rec.thumb.classList.remove('is-empty');
        rec.thumb.appendChild(img);
      } else {
        rec.thumb.classList.add('is-empty');
      }
      setText(rec.nodeBtn, String(num));
      rec.nodeBtn.setAttribute('aria-label', `Stop ${num}: show ${stop.name} on map`);
      rec.node.className = `tl-item tier-${tc}`;
    }
    const liveBadge = rec.eyebrow.querySelector('.live-badge');
    setText(liveBadge, liveState === 'now' ? 'Now' : liveState === 'next' ? 'Up next' : '');
    rec.node.classList.toggle('is-past', liveState === 'past');
    rec.node.classList.toggle('is-now', liveState === 'now');
    rec.node.classList.toggle('is-next', liveState === 'next');
    rec.node.classList.toggle('is-selected', p.selected);
    rec.node.classList.toggle('is-expanded', p.expanded);
    rec.head.setAttribute('aria-expanded', String(p.expanded));
    rec.handle.classList.toggle('is-off', !(p.canReorder && p.dayCount > 1));
    rec.handle.disabled = !(p.canReorder && p.dayCount > 1);

    if (p.expanded) {
      const bsig = [rec.headSig, p.prevStop ? stopSignature(p.prevStop) : '', p.nextStop ? stopSignature(p.nextStop) : '', p.dayLabel, p.canReorder, p.dayCount].join('|');
      if (bsig !== rec.bodySig) {
        rec.bodySig = bsig;
        fill(rec.body, ...buildStopBody(p));
      }
    }
  }

  function createHopRow(item, key, index) {
    const line = h('div', { class: 'hop-line' });
    const desc = h('p', { class: 'hop-desc' });
    const node = h('li', { class: 'tl-hop' }, h('span', { class: 'hop-icon' }), h('div', { class: 'hop-body' }, line, desc));
    desc.addEventListener('click', () => {
      if (desc.classList.contains('can-expand')) node.classList.toggle('is-open');
    });
    markEntering(node, index);
    return { node, line, desc, sig: '' };
  }

  function updateHopRow(rec, item) {
    const sig = [item.text, item.cityName, item.from ? stopSignature(item.from) : '', item.to ? stopSignature(item.to) : ''].join('|');
    if (rec.sig === sig) return;
    rec.sig = sig;
    const hp = hopParts(item.text);
    rec.node.className = `tl-hop mode-${hp.mode}`;
    fill(rec.node.firstChild, icon(hp.mode));
    const dist = formatDistance(distanceMeters(item.from, item.to));
    const dir = buildGoogleDirectionsUrl(item.from, item.to, item.cityName, item.text);
    fill(rec.line,
      h('span', { class: 'hop-pill' }, hp.duration ? h('strong', {}, hp.duration) : null, h('span', {}, hp.duration ? MODE_WORD[hp.mode] : MODE_TITLE[hp.mode])),
      dist ? h('span', { class: 'hop-dist' }, dist) : null,
      dir ? externalLink('hop-dir', dir, [icon('directions'), h('span', {}, 'Directions')]) : null);
    const link = rec.line.querySelector('.hop-dir');
    if (link && item.to) link.setAttribute('aria-label', `Directions to ${item.to.name}`);
    setText(rec.desc, hp.desc);
    setHidden(rec.desc, !hp.desc);
    rec.desc.classList.remove('can-expand');
    requestAnimationFrame(() => {
      rec.desc.classList.toggle('can-expand', rec.desc.scrollHeight > rec.desc.clientHeight + 2);
    });
  }

  /* ---------- Drag to reorder ----------
   * The handle on each card starts a drag at once (it has touch-action:none,
   * so the page itself still scrolls normally). While dragging, the list folds
   * to cards only, the card follows the finger and the others slide apart to
   * show where it will land. Dropping commits through actions.reorderStop.
   */
  let drag = null;

  function beginDrag(e, rec) {
    if (drag || !rec.props.canReorder || rec.props.dayCount < 2) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    try {
      handle.setPointerCapture(e.pointerId);
    } catch (_err) {
      // Capture is a nicety; dragging still works without it
    }
    const before = rec.node.getBoundingClientRect().top;
    document.body.classList.add('is-reordering', 'drag-settle');
    window.scrollBy(0, rec.node.getBoundingClientRect().top - before);
    const drift = rec.node.getBoundingClientRect().top - before;
    const items = Array.from($('stops-list').querySelectorAll(':scope > .tl-item'));
    const rects = items.map((n) => {
      const r = n.getBoundingClientRect();
      return { top: r.top + window.scrollY, h: r.height };
    });
    const from = items.indexOf(rec.node);
    if (from < 0) {
      document.body.classList.remove('is-reordering', 'drag-settle');
      return;
    }
    const gap = items.length > 1 ? Math.max(0, rects[1].top - rects[0].top - rects[0].h) : 0;
    const list = $('stops-list');
    const slotEl = h('div', { class: 'drop-slot', 'aria-hidden': 'true' });
    slotEl.style.height = `${rects[from].h - 10}px`;
    list.appendChild(slotEl);
    drag = { rec, handle, items, rects, from, to: -1, gap, startY: e.clientY, lastY: e.clientY, drift, scroll0: window.scrollY, raf: 0, list, slotEl };
    rec.node.classList.add('is-dragging');
    positionDrag();
    requestAnimationFrame(() => document.body.classList.remove('drag-settle'));
    handle.addEventListener('pointermove', onDragMove);
    handle.addEventListener('pointerup', onDragEnd);
    handle.addEventListener('pointercancel', onDragEnd);
    drag.raf = requestAnimationFrame(autoScrollDrag);
    if (navigator.vibrate) navigator.vibrate(8);
  }

  function onDragMove(e) {
    if (!drag) return;
    drag.lastY = e.clientY;
    positionDrag();
  }

  function positionDrag() {
    const d = drag;
    const dy = d.lastY - d.startY - d.drift + (window.scrollY - d.scroll0);
    d.rec.node.style.transform = `translate3d(0, ${dy}px, 0)`;
    const center = d.rects[d.from].top + d.rects[d.from].h / 2 + dy;
    let to = 0;
    d.rects.forEach((r, i) => {
      if (i !== d.from && r.top + r.h / 2 < center) to += 1;
    });
    if (to === d.to) return;
    d.to = to;
    const slot = d.rects[d.from].h + d.gap;
    // Dashed outline where the card will land
    const landTop = to > d.from ? d.rects[to].top + d.rects[to].h - d.rects[d.from].h : d.rects[to].top;
    const listTop = d.list.getBoundingClientRect().top + window.scrollY;
    d.slotEl.style.transform = `translate3d(0, ${landTop - listTop + 5}px, 0)`;
    d.items.forEach((n, i) => {
      if (i === d.from) return;
      let shift = 0;
      if (d.from < to && i > d.from && i <= to) shift = -slot;
      else if (to < d.from && i >= to && i < d.from) shift = slot;
      n.style.transform = shift ? `translate3d(0, ${shift}px, 0)` : '';
    });
    if (navigator.vibrate) navigator.vibrate(4);
  }

  function autoScrollDrag() {
    if (!drag) return;
    const top = $('topbar').getBoundingClientRect().bottom + 48;
    const bottom = window.innerHeight - (S.wide.peek() ? 48 : 120);
    let v = 0;
    if (drag.lastY < top) v = -Math.min(16, (top - drag.lastY) / 4 + 2);
    else if (drag.lastY > bottom) v = Math.min(16, (drag.lastY - bottom) / 4 + 2);
    if (v) {
      window.scrollBy(0, v);
      positionDrag();
    }
    drag.raf = requestAnimationFrame(autoScrollDrag);
  }

  function onDragEnd() {
    const d = drag;
    if (!d) return;
    drag = null;
    cancelAnimationFrame(d.raf);
    d.handle.removeEventListener('pointermove', onDragMove);
    d.handle.removeEventListener('pointerup', onDragEnd);
    d.handle.removeEventListener('pointercancel', onDragEnd);
    let target = 0;
    if (d.to > d.from) for (let i = d.from + 1; i <= d.to; i += 1) target += d.rects[i].h + d.gap;
    else for (let i = d.to; i < d.from; i += 1) target -= d.rects[i].h + d.gap;
    d.rec.node.classList.add('is-dropping');
    d.rec.node.style.transform = `translate3d(0, ${target}px, 0)`;
    const settle = () => {
      const anchor = d.rec.node;
      document.body.classList.add('drag-settle');
      d.items.forEach((n) => {
        n.style.transform = '';
      });
      anchor.classList.remove('is-dragging', 'is-dropping');
      d.slotEl.remove();
      if (d.to !== d.from) actions.reorderStop(d.rec.props.stop, d.to);
      const top0 = anchor.getBoundingClientRect().top;
      document.body.classList.remove('is-reordering');
      window.scrollBy(0, anchor.getBoundingClientRect().top - top0);
      requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('drag-settle')));
    };
    if (S.reducedMotion.peek()) settle();
    else setTimeout(settle, 200);
  }

  const PERIOD_ICONS = { Morning: 'sunrise', Midday: 'sun', Afternoon: 'sunset', Evening: 'moon' };

  function viewTimeline() {
    const list = $('stops-list');
    const empty = $('empty-state');
    effect(() => {
      const c = city();
      const d = day();
      const all = dayStops();
      const shown = shownStops();
      const filter = activeFilter();
      const selected = S.selectedKey();
      const expanded = S.expanded();
      const L = live();

      if (!c || !d) {
        reconcile(list, [], () => '', () => null, () => {});
        fill(empty, h('strong', {}, c ? 'No days yet' : 'Nothing loaded yet'), h('span', {}, c ? 'Add a stop with the + button.' : 'Unlock your private trip from Settings.'));
        setHidden(empty, false);
        return;
      }
      if (!shown.length) {
        reconcile(list, [], () => '', () => null, () => {});
        fill(empty,
          h('strong', {}, all.length ? 'Nothing matches this filter' : 'A blank day'),
          h('span', {}, all.length ? 'Tap All to see the full day.' : 'Tap + to add a place and City Flow will find the best slot.'));
        setHidden(empty, false);
        return;
      }
      setHidden(empty, true);

      const rows = [];
      let lastPeriod = '';
      const nowBeforeKey = L && !L.current && L.next ? L.next.key : null;
      shown.forEach((stop, visIdx) => {
        const key = stopKey(c.name, d.label, stop);
        if (filter === 'All') {
          const period = getDayPeriod(stop.time);
          if (period && period !== lastPeriod) {
            lastPeriod = period;
            rows.push({ type: 'period', key: `p:${period}`, period });
          }
        }
        if (key === nowBeforeKey) rows.push({ type: 'now', key: 'now', mins: L.mins });
        const dayIdx = all.indexOf(stop);
        rows.push({
          type: 'stop',
          key,
          stop,
          cityName: c.name,
          num: dayIdx >= 0 ? dayIdx + 1 : visIdx + 1,
          selected: selected === key,
          expanded: expanded.has(key),
          liveState: L ? L.status.get(key) || '' : '',
          prevStop: dayIdx > 0 ? all[dayIdx - 1] : null,
          nextStop: dayIdx >= 0 && dayIdx < all.length - 1 ? all[dayIdx + 1] : null,
          canReorder: filter === 'All',
          dayIdx,
          dayCount: all.length,
          dayLabel: d.label,
        });
        if (visIdx < shown.length - 1) {
          let hop = stop.transitNext || '';
          if (!hop) hop = detailsFor(shown[visIdx + 1], c.name).gettingHere || '';
          if (String(hop).trim()) rows.push({ type: 'hop', key: `h:${key}`, text: hop, from: stop, to: shown[visIdx + 1], cityName: c.name });
        }
      });
      if (L && L.done) rows.push({ type: 'now', key: 'now', mins: L.mins });

      reconcile(
        list,
        rows,
        (r) => `${r.type}:${r.key}`,
        (r, key, index) => {
          if (r.type === 'stop') return createStopRow(r, r.key, index);
          if (r.type === 'hop') return createHopRow(r, r.key, index);
          if (r.type === 'now') return { node: h('li', { class: 'tl-now' }, h('span', { class: 'tl-now-pill' }), h('span', { class: 'tl-now-line' })) };
          const node = h('li', { class: 'tl-period', 'aria-hidden': 'true' }, icon(PERIOD_ICONS[r.period] || 'clock'), h('span', {}, r.period), h('span', { class: 'tl-period-rule' }));
          markEntering(node, index);
          return { node };
        },
        (rec, r) => {
          if (r.type === 'stop') updateStopRow(rec, r);
          else if (r.type === 'hop') updateHopRow(rec, r);
          else if (r.type === 'now') setText(rec.node.firstChild, `Now ${formatClock(r.mins)}`);
        }
      );
    });
  }

  /* ---------- Trip / info pane ---------- */

  function viewInfo() {
    effect(() => {
      const c = city();
      const p = S.payload();
      const safeSheet = safeHttpsUrl(p && p.sheetUrl);
      const sheetLink = $('sheet-link');
      if (safeSheet) sheetLink.href = safeSheet;
      setHidden(sheetLink, !safeSheet);

      setText($('overview-title'), c ? cityLabel(c.name) : 'No trip loaded');
      setText($('city-date-range'), c ? c.dateRange || '' : 'Unlock your private trip or explore the demo.');
      const infoAlert = $('info-alert-copy');
      setText(infoAlert, c && c.alert ? c.alert : '');
      setHidden(infoAlert, !(c && c.alert));

      const statsEl = $('info-stats');
      if (!c) {
        fill(statsEl);
        return;
      }
      const allStops = (c.days || []).flatMap((dd) => dd.stops || []);
      const stat = (n, label) => h('div', { class: 'big-stat' }, h('strong', {}, String(n)), h('span', {}, label));
      fill(statsEl,
        stat((c.days || []).length, 'days'),
        stat(allStops.length, 'stops'),
        stat(allStops.filter((s) => s.tier === '#1 Must').length, 'must-see'),
        stat(allStops.filter(hasCoords).length, 'mapped'));
    });

    const glance = $('glance-list');
    effect(() => {
      const c = city();
      const active = activeDayIdx();
      const t = today();
      reconcile(
        glance,
        ((c && c.days) || []).map((d, idx) => ({ d, idx })),
        (x) => `${x.idx}:${x.d.label}`,
        (x) => {
          const node = h('li', {}, h('button', { class: 'glance-row', type: 'button', onClick: () => {
            actions.selectDay(x.idx);
            actions.setTab('plan');
          } }, h('span', { class: 'glance-date' }, h('span', {}), h('strong', {})), h('span', { class: 'glance-text' }, h('span', { class: 'glance-title' }), h('span', { class: 'glance-meta' })), icon('chevron-right', 'glance-chevron')));
          return { node };
        },
        (rec, x) => {
          const p = dayParts(x.d.label, x.idx);
          const btn = rec.node.firstChild;
          const stops = x.d.stops || [];
          const must = stops.filter((s) => s.tier === '#1 Must').length;
          setText(btn.children[0].children[0], labelIsToday(x.d.label, t) ? 'Today' : p.weekday || 'Day');
          setText(btn.children[0].children[1], p.dateNum);
          setText(btn.children[1].children[0], p.subtitle || p.shortLabel);
          setText(btn.children[1].children[1], [plural(stops.length, 'stop'), must ? `${must} must` : '', stops.length ? dayTimeSpan(stops).replace(' - ', '–') : ''].filter(Boolean).join(' · '));
          btn.classList.toggle('active', x.idx === active);
        }
      );
    });

    effect(() => {
      const c = city();
      const skips = (c && c.skips) || [];
      setText($('skips-count'), String(skips.length));
      setHidden($('skips-empty'), skips.length > 0);
      fill($('skips-list'), ...skips.map((sk) =>
        h('li', { class: 'skip-item' }, h('span', { class: 'skip-icon' }, icon('ban')),
          h('span', { class: 'skip-text' }, h('strong', {}, sk.name), sk.reason ? h('span', {}, sk.reason) : null))));
    });

    effect(() => {
      const m = mode();
      const cfg = S.config();
      const key = S.bundleKey();
      const last = S.lastSyncedAt();
      const c = city();
      const ts = last ? last.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'cached copy';
      const detail = $('sync-detail-text');
      const connectBtn = $('info-connect-btn');
      const shareBtn = $('info-share-btn');
      const wa = $('info-whatsapp-btn');
      const label = (btn, text) => setText(btn.querySelector('span'), text);
      if (m === 'sheet') {
        setText(detail, `Connected to your Google Sheet (last sync ${ts}). Changes sync both ways across iPhone, iPad and the Sheet.`);
        label(connectBtn, 'Connection settings');
        label(shareBtn, 'Copy partner link');
        setHidden(shareBtn, false);
        wa.href = 'https://wa.me/?text=' + encodeURIComponent(`${c ? cityLabel(c.name) : 'Trip'} live itinerary and map:\n${buildPartnerShareUrl(cfg.apiUrl, cfg.accessKey)}`);
        setHidden(wa, false);
      } else if (m === 'bundle') {
        setText(detail, `Unlocked with your private magic link (${ts}). Edits and added places save on this device.`);
        label(connectBtn, 'Magic link and settings');
        label(shareBtn, 'Copy magic link');
        setHidden(shareBtn, false);
        wa.href = 'https://wa.me/?text=' + encodeURIComponent(`${c ? cityLabel(c.name) : 'Trip'} itinerary and map (open in Safari):\n${buildMagicLinkUrl(key)}`);
        setHidden(wa, false);
      } else {
        setText(detail, 'You are looking at a sample Tokyo itinerary saved in this browser. Open your magic link or paste the passkey to see your private trip.');
        label(connectBtn, 'Unlock private trip');
        setHidden(shareBtn, true);
        setHidden(wa, true);
      }
    });

    effect(() => {
      // Weather handoff links follow the loaded cities and the open city.
      const href = buildWeatherCitiesUrl();
      const a = $('weather-header-link');
      const b = $('weather-info-link');
      if (a && a.href !== href) a.href = href;
      if (b && b.href !== href) b.href = href;
    });
  }

  /* ---------- Tabs, modals, toast ---------- */

  function viewTabs() {
    effect(() => {
      const tab = S.tab();
      document.body.dataset.tab = tab;
      const order = ['plan', 'map', 'info'];
      document.querySelector('.tabbar-inner').style.setProperty('--tab-index', String(order.indexOf(tab)));
      document.querySelectorAll('.nav-tab').forEach((btn) => {
        const on = btn.dataset.target === tab;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-current', on ? 'page' : 'false');
      });
    });
  }

  const MODALS = { stop: 'stop-modal-backdrop', place: 'place-modal-backdrop', connect: 'connect-modal-backdrop' };

  function viewModals() {
    let lastFocus = null;
    effect(() => {
      const open = S.modal();
      Object.keys(MODALS).forEach((name) => {
        const el = $(MODALS[name]);
        const on = open === name;
        el.dataset.open = String(on);
        if (on) el.removeAttribute('inert');
        else el.setAttribute('inert', '');
      });
      document.body.classList.toggle('has-modal', Boolean(open));
      if (open) {
        lastFocus = untrack(() => document.activeElement);
        const onKey = (e) => {
          if (e.key === 'Escape') actions.closeModal();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }
      if (lastFocus && typeof lastFocus.focus === 'function') {
        try {
          lastFocus.focus({ preventScroll: true });
        } catch (_err) {
          // focus is best effort
        }
      }
      lastFocus = null;
      return undefined;
    });
  }

  function viewToast() {
    const el = $('toast');
    const iconUse = $('toast-icon-use');
    effect(() => {
      const t = S.toast();
      if (!t) {
        el.dataset.show = 'false';
        return undefined;
      }
      setText($('toast-text'), t.text);
      iconUse.setAttribute('href', t.tone === 'err' ? '#i-alert' : t.tone === 'info' ? '#i-pin' : '#i-check');
      el.dataset.tone = t.tone;
      const btn = $('toast-action');
      if (t.action) {
        setText(btn, t.action.label);
        btn.onclick = () => {
          S.toast.set(null);
          t.action.run();
        };
      }
      setHidden(btn, !t.action);
      el.classList.toggle('has-action', Boolean(t.action));
      el.dataset.show = 'true';
      const timer = setTimeout(() => S.toast.set(null), t.action ? 5600 : 3400);
      return () => clearTimeout(timer);
    });
  }

  /* =====================================================================
   * Map
   * ===================================================================== */

  const mapState = {
    map: null,
    tileLayer: null,
    tileDark: null,
    tileErrors: 0,
    fallback: false,
    markers: null,
    routes: null,
    byKey: new Map(),
    coords: [],
    viewId: '',
    fittedId: '',
  };

  function createTileLayer(dark, useFallback) {
    if (useFallback) {
      return window.L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 19,
        attribution: '&copy; Esri',
        className: 'tiles-fallback',
      });
    }
    const style = dark ? 'dark_all' : 'rastertiles/voyager';
    return window.L.tileLayer(`https://{s}.basemaps.cartocdn.com/${style}/{z}/{x}/{y}{r}.png`, {
      maxZoom: 20,
      subdomains: 'abcd',
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
      className: dark ? 'tiles-dark' : 'tiles-light',
    });
  }

  function mountTiles(dark) {
    const m = mapState.map;
    if (!m) return;
    if (mapState.tileLayer) m.removeLayer(mapState.tileLayer);
    mapState.tileErrors = 0;
    const layer = createTileLayer(dark, mapState.fallback);
    layer.on('tileerror', () => {
      mapState.tileErrors += 1;
      if (!mapState.fallback && mapState.tileErrors >= 3) {
        mapState.fallback = true;
        mountTiles(dark);
      }
    });
    layer.addTo(m);
    mapState.tileLayer = layer;
    mapState.tileDark = dark;
  }

  function fitMapToBounds() {
    const m = mapState.map;
    if (!m || !mapState.coords.length) return;
    const container = $('map');
    if (!container || container.offsetWidth === 0 || container.offsetHeight === 0) return;
    const wide = S.wide.peek();
    const pad = wide ? { paddingTopLeft: [48, 72], paddingBottomRight: [48, 120] } : { paddingTopLeft: [36, 72], paddingBottomRight: [36, 210] };
    if (mapState.coords.length === 1) m.setView(mapState.coords[0], 15);
    else m.fitBounds(mapState.coords, Object.assign({ maxZoom: 15 }, pad));
    mapState.fittedId = mapState.viewId;
  }

  function pinIcon(num, tc) {
    const pin = h('div', { class: `cf-pin tier-${tc}` }, h('span', { class: 'cf-pin-head' }, h('span', { class: 'cf-pin-num' }, String(num))));
    return window.L.divIcon({ className: 'cf-pin-host', html: pin, iconSize: [34, 42], iconAnchor: [17, 40] });
  }

  function viewMap() {
    const mapEl = $('map');
    const fallback = $('map-fallback');

    // Create the Leaflet map the first time its pane is on screen.
    effect(() => {
      const visible = S.wide() || S.tab() === 'map';
      if (!visible) return;
      if (typeof window.L === 'undefined') {
        setText(fallback, 'The map library could not load. Apple and Google Maps buttons still work.');
        setHidden(fallback, false);
        return;
      }
      requestAnimationFrame(() => {
        if (!mapState.map) {
          if (!mapEl.offsetWidth || !mapEl.offsetHeight) return;
          const m = window.L.map(mapEl, { zoomControl: false, attributionControl: false }).setView([40.758, -73.9855], 12);
          window.L.control.attribution({ position: 'bottomright', prefix: false }).addTo(m);
          if (S.wide.peek()) window.L.control.zoom({ position: 'bottomright' }).addTo(m);
          mapState.map = m;
          mapState.routes = window.L.layerGroup().addTo(m);
          mapState.markers = window.L.layerGroup().addTo(m);
          mountTiles(isDark.peek());
          S.mapReady.set(true);
        } else {
          mapState.map.invalidateSize();
          if (mapState.fittedId !== mapState.viewId) fitMapToBounds();
        }
      });
    });

    effect(() => {
      const dark = isDark();
      if (S.mapReady() && mapState.tileDark !== dark) mountTiles(dark);
    });

    // Pins and route lines: rebuilt when the stops on screen change, not on selection.
    effect(() => {
      if (!S.mapReady()) return;
      const c = city();
      const d = day();
      const all = dayStops();
      const shown = shownStops();
      const filter = activeFilter();
      const m = mapState.map;
      mapState.markers.clearLayers();
      mapState.routes.clearLayers();
      mapState.byKey.clear();
      mapState.coords = [];
      setText($('map-title'), d ? `${dayParts(d.label, activeDayIdx.peek()).subtitle || dayParts(d.label, 0).shortLabel}` : 'Route');
      if (!c || !d) {
        setText(fallback, 'No itinerary loaded yet.');
        setHidden(fallback, false);
        S.markersVersion.update((v) => v + 1);
        return;
      }
      const mapped = shown.filter(hasCoords);
      mapped.forEach((stop) => {
        const key = stopKey(c.name, d.label, stop);
        const idx = all.indexOf(stop);
        const num = idx >= 0 ? idx + 1 : 1;
        const marker = window.L.marker([stop.lat, stop.lng], {
          icon: pinIcon(num, tierClass(stop.tier)),
          zIndexOffset: num,
          title: stop.name,
          riseOnHover: true,
        });
        marker.on('click', () => actions.selectStop(key, 'map'));
        marker.addTo(mapState.markers);
        mapState.byKey.set(key, { marker, stop, num });
        mapState.coords.push([stop.lat, stop.lng]);
      });
      for (let i = 0; i < mapped.length - 1; i += 1) {
        const a = mapped[i];
        const b = mapped[i + 1];
        const mode = hopMode(a.transitNext || '');
        const pts = [[a.lat, a.lng], [b.lat, b.lng]];
        window.L.polyline(pts, { className: 'route-casing', weight: 9, lineCap: 'round', lineJoin: 'round' }).addTo(mapState.routes);
        window.L.polyline(pts, {
          className: `route-line mode-${mode}`,
          weight: mode === 'walk' ? 4.5 : 4,
          dashArray: mode === 'walk' ? '1 9' : null,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(mapState.routes);
      }
      setText(fallback, 'No stops with a map location on this day yet.');
      setHidden(fallback, mapped.length > 0);
      mapState.viewId = `${c.name}|${d.label}|${filter}`;
      if (mapState.fittedId !== mapState.viewId && m) {
        requestAnimationFrame(() => {
          m.invalidateSize();
          fitMapToBounds();
        });
      }
      S.markersVersion.update((v) => v + 1);
    });

    // Selection only restyles pins.
    effect(() => {
      S.markersVersion();
      const sel = S.selectedKey();
      mapState.byKey.forEach((entry, key) => {
        const el = entry.marker.getElement();
        const on = key === sel;
        if (el) el.classList.toggle('is-selected', on);
        entry.marker.setZIndexOffset(on ? 2000 : entry.num);
      });
    });

    // Explicit focus requests pan and zoom; carousel swipes just pan. Each
    // request is handled once, so rebuilding pins later never re-pans.
    let handledFocus = 0;
    effect(() => {
      const f = S.mapFocus();
      S.markersVersion();
      if (!f || f.n === handledFocus || !S.mapReady()) return;
      const entry = mapState.byKey.get(f.key);
      if (!entry) return;
      handledFocus = f.n;
      requestAnimationFrame(() => {
        const m = mapState.map;
        m.invalidateSize();
        const target = [entry.stop.lat, entry.stop.lng];
        const zoom = f.zoom ? Math.max(m.getZoom(), 15) : m.getZoom();
        if (S.reducedMotion.peek()) m.setView(target, zoom);
        else m.flyTo(target, zoom, { duration: 0.6 });
      });
    });
  }

  function stopCardMini(stop, cityName) {
    const details = detailsFor(stop, cityName);
    const photo = details.photos[0];
    const t = timeParts(stop.time);
    return {
      photo,
      t,
      tip: cleanQuickTip(stop.quickTip),
      rating: details.google ? ratingValue(details.google.ratingText) : null,
    };
  }

  function viewMapCards() {
    const carousel = $('map-carousel');
    let programmatic = false;
    let settleTimer = null;

    effect(() => {
      const c = city();
      const d = day();
      const all = dayStops();
      const mapped = shownStops().filter(hasCoords);
      if (!c || !d) {
        reconcile(carousel, [], () => '', () => null, () => {});
        return;
      }
      reconcile(
        carousel,
        mapped,
        (stop) => stopKey(c.name, d.label, stop),
        (stop, key) => {
          const node = h('article', { class: 'map-card', dataset: { key } });
          node.addEventListener('click', (e) => {
            if (e.target.closest('a')) return;
            actions.openStop(key);
          });
          return { node, sig: '' };
        },
        (rec, stop) => {
          const idx = all.indexOf(stop);
          const sig = `${stopSignature(stop)}|${idx}`;
          if (sig === rec.sig) return;
          rec.sig = sig;
          const mini = stopCardMini(stop, c.name);
          rec.node.className = `map-card tier-${tierClass(stop.tier)}`;
          fill(rec.node,
            h('div', { class: 'map-card-media' + (mini.photo ? '' : ' is-empty') },
              mini.photo ? h('img', { src: mini.photo.url, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : icon(tagIcon(stop.tag)),
              h('span', { class: 'map-card-num' }, String(idx + 1))),
            h('div', { class: 'map-card-text' },
              h('span', { class: 'map-card-time' }, mini.t.start, mini.t.end ? `–${mini.t.end}` : '', mini.rating ? h('span', { class: 'map-card-rating' }, icon('star'), mini.rating.toFixed(1)) : null),
              h('strong', { class: 'map-card-name' }, stop.name),
              mini.tip ? h('span', { class: 'map-card-tip' }, mini.tip) : null),
            externalLink('map-card-go', buildGoogleDirectionsUrl(null, stop, c.name, ''), [icon('directions')]));
          rec.node.querySelector('.map-card-go').setAttribute('aria-label', `Directions to ${stop.name}`);
        }
      );
    });

    // Highlight and scroll to the selected card when selection came from elsewhere.
    effect(() => {
      const sel = S.selectedKey();
      S.markersVersion();
      let target = null;
      Array.from(carousel.children).forEach((node) => {
        const on = node.dataset.key === sel;
        node.classList.toggle('is-active', on);
        if (on) target = node;
      });
      if (target && selectSource !== 'carousel' && carousel.offsetParent) {
        programmatic = true;
        const left = target.offsetLeft - (carousel.clientWidth - target.offsetWidth) / 2;
        carousel.scrollTo({ left, behavior: S.reducedMotion.peek() ? 'auto' : 'smooth' });
        clearTimeout(settleTimer);
        settleTimer = setTimeout(() => {
          programmatic = false;
        }, 600);
      }
    });

    const pickCentered = () => {
      if (programmatic) return;
      const mid = carousel.scrollLeft + carousel.clientWidth / 2;
      let best = null;
      let bestDist = Infinity;
      Array.from(carousel.children).forEach((node) => {
        const dist = Math.abs(node.offsetLeft + node.offsetWidth / 2 - mid);
        if (dist < bestDist) {
          bestDist = dist;
          best = node;
        }
      });
      if (best && best.dataset.key !== S.selectedKey.peek()) {
        batch(() => {
          actions.selectStop(best.dataset.key, 'carousel');
          S.mapFocus.set({ key: best.dataset.key, zoom: false, n: (focusSeq += 1) });
        });
      }
    };
    let scrollTimer = null;
    carousel.addEventListener('scroll', () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(pickCentered, 140);
    }, { passive: true });
  }

  function viewDock() {
    const dock = $('selected-dock');
    effect(() => {
      const c = city();
      const d = day();
      const shown = shownStops();
      const sel = S.selectedKey();
      if (!c || !d || !shown.length) {
        setHidden(dock, true);
        return;
      }
      const stop = shown.find((s) => stopKey(c.name, d.label, s) === sel) || shown.find(hasCoords) || shown[0];
      const key = stopKey(c.name, d.label, stop);
      const mini = stopCardMini(stop, c.name);
      const num = dayStops().indexOf(stop) + 1;
      dock.className = `selected-dock tier-${tierClass(stop.tier)}`;
      fill(dock,
        h('div', { class: 'dock-media' + (mini.photo ? '' : ' is-empty') },
          mini.photo ? h('img', { src: mini.photo.url, alt: '', referrerpolicy: 'no-referrer' }) : icon(tagIcon(stop.tag)),
          h('span', { class: 'map-card-num' }, String(num))),
        h('div', { class: 'dock-text' },
          h('span', { class: 'map-card-time' }, mini.t.start, mini.t.end ? `–${mini.t.end}` : '', mini.rating ? h('span', { class: 'map-card-rating' }, icon('star'), mini.rating.toFixed(1)) : null),
          h('strong', { class: 'dock-name' }, stop.name),
          mini.tip ? h('span', { class: 'dock-tip' }, mini.tip) : null),
        h('div', { class: 'dock-actions' },
          h('button', { class: 'btn btn-soft btn-sm', type: 'button', onClick: () => actions.openStop(key) }, 'Details'),
          externalLink('btn btn-soft btn-sm', placeUrl(stop, c.name), [icon('pin'), 'Google']),
          externalLink('btn btn-primary btn-sm', buildGoogleDirectionsUrl(null, stop, c.name, ''), [icon('directions'), 'Directions'])));
      setHidden(dock, false);
    });
  }

  function syncTopbarHeightVar() {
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


  /* =====================================================================
   * Smart Add Place (state in one signal, rendered by effects)
   * ===================================================================== */

  const place = signal({ phase: 'idle', results: [], picked: -1, details: null, plan: null, choice: 0, note: '', adding: false }, { equals: false });
  const patchPlace = (patch) => place.set(Object.assign({}, place.peek(), patch));

  function cityCentroid(c) {
    const pts = (c.days || []).flatMap((d) => d.stops || []).filter(hasCoords);
    if (!pts.length) return null;
    return {
      lat: pts.reduce((a, s) => a + s.lat, 0) / pts.length,
      lng: pts.reduce((a, s) => a + s.lng, 0) / pts.length,
    };
  }

  // altFor: { row, name, time, dayLabel } when adding an alternative to a stop.
  function openAltSearch(stop) {
    const d = day.peek();
    if (!stop || !d) return;
    openPlaceModal({ row: stop.row, name: stop.name.split(':')[0], time: stop.time, dayLabel: d.label });
  }

  function openPlaceModal(altFor) {
    const c = city.peek();
    if (!c) {
      showToast('Load or select a city first', 'info');
      return;
    }
    $('place-query').value = '';
    place.set({
      phase: 'idle',
      results: [],
      picked: -1,
      details: null,
      plan: null,
      choice: 0,
      adding: false,
      altFor: altFor || null,
      note: window.PlaceLookup && PlaceLookup.getKey()
        ? `Searching Google near ${cityLabel(c.name)}`
        : `Searching OpenStreetMap near ${cityLabel(c.name)}. Add a Google key in Settings for ratings and photos.`,
    });
    actions.openModal('place');
    setTimeout(() => $('place-query').focus(), 80);
  }

  async function runPlaceSearch() {
    const c = city.peek();
    const q = $('place-query').value.trim();
    if (!c || !q || place.peek().phase === 'searching') return;
    patchPlace({ phase: 'searching', results: [], picked: -1, details: null, plan: null, choice: 0 });
    try {
      const res = await PlaceLookup.search(/\b(in|near)\b/i.test(q) ? q : `${q} ${cityLabel(c.name)}`, cityCentroid(c));
      const results = res.results.filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
      patchPlace({ phase: results.length ? 'results' : 'empty', results, note: res.warning || `Results from ${res.source}` });
      if (results.length === 1) pickPlaceResult(0);
    } catch (err) {
      patchPlace({ phase: 'error', note: `Search failed: ${err.message || err}` });
    }
  }

  async function pickPlaceResult(i) {
    const c = city.peek();
    const r = place.peek().results[i];
    if (!c || !r) return;
    patchPlace({ picked: i, phase: 'planning', note: `Planning ${r.name}…`, details: null, plan: null });
    try {
      const details = await PlaceLookup.details(r);
      if (place.peek().altFor) {
        patchPlace({ phase: 'planned', details, plan: { options: [], alt: true }, choice: 0, note: `Details from ${details.source}` });
        return;
      }
      const profile = PlacePlanner.profileForTypes(details.types);
      const plan = PlacePlanner.planPlacement(c.days || [], { lat: details.lat, lng: details.lng, hours: details.hours, profile }, new Date());
      patchPlace({ phase: 'planned', details, plan, choice: 0, note: `Details from ${details.source}` });
    } catch (err) {
      patchPlace({ phase: 'results', note: `Could not load details: ${err.message || err}` });
    }
  }

  function viewPlaceModal() {
    const resultsEl = $('place-results');
    effect(() => {
      const st = place();
      setText($('place-source-note'), st.note);
      if (st.phase === 'searching') {
        fill(resultsEl, h('li', { class: 'place-status' }, h('span', { class: 'spinner' }), 'Searching…'));
      } else if (st.phase === 'empty') {
        fill(resultsEl, h('li', { class: 'place-status' }, 'No match. Try adding the street or neighbourhood.'));
      } else if (st.phase === 'error') {
        fill(resultsEl, h('li', { class: 'place-status tone-err' }, st.note));
      } else {
        fill(resultsEl, ...st.results.map((r, i) =>
          h('li', {}, h('button', { class: 'place-result' + (i === st.picked ? ' selected' : ''), type: 'button', onClick: () => pickPlaceResult(i) },
            h('span', { class: 'place-result-icon' }, icon('pin')),
            h('span', { class: 'place-result-text' }, h('strong', {}, r.name), h('span', {}, [r.typeLabel, r.address].filter(Boolean).join(' · '))),
            i === st.picked && st.phase === 'planning' ? h('span', { class: 'spinner' }) : icon('chevron-right', 'place-result-chevron')))));
      }

      const planEl = $('place-plan');
      const addBtn = $('place-add-btn');
      const d = st.details;
      const alt = st.altFor;
      setText($('place-modal-title'), alt ? 'Add an alternative' : 'Add a place');
      setText($('place-modal-sub'), alt ? `A backup for ${alt.name} at ${timeParts(alt.time).start}. City Flow ranks it with the others.` : 'Find it and City Flow slots it into the best day and gap.');
      setText($('place-plan-eyebrow'), alt ? 'How it compares' : 'Where it fits best');
      setText(addBtn, alt ? 'Add as alternative' : 'Add to plan');
      setHidden($('place-manual-btn'), Boolean(alt));
      setHidden($('place-options'), Boolean(alt));
      if (!d || !st.plan) {
        setHidden(planEl, true);
        addBtn.disabled = true;
        return;
      }
      setHidden(planEl, false);
      const photo = d.photos && d.photos[0];
      const meta = [];
      if (typeof d.rating === 'number') meta.push(h('span', { class: 'meta-rating' }, icon('star'), d.rating.toFixed(1), d.ratingCount ? h('span', { class: 'meta-muted' }, `(${d.ratingCount.toLocaleString('en-US')})`) : null));
      if (d.typeLabel) meta.push(h('span', {}, d.typeLabel));
      fill($('place-preview'),
        h('div', { class: 'place-preview-media' + (photo ? '' : ' is-empty') }, photo ? h('img', { src: photo.url, alt: '', referrerpolicy: 'no-referrer' }) : icon('image')),
        h('div', { class: 'place-preview-text' }, h('strong', {}, d.name), meta.length ? h('span', { class: 'place-preview-meta' }, meta) : null, d.address ? h('span', { class: 'place-preview-addr' }, d.address) : null));

      const reasons = $('place-reasons');
      if (alt) {
        const target = findStopByRow(alt.row);
        const chips = target ? altPreviewChips(target.stop, target.index, target.stops, alt.dayLabel, d) : [];
        fill(reasons, ...chips.map((chip) => h('li', { class: chip.tone === 'bad' ? 'tone-err' : '' }, icon(chip.tone === 'bad' ? 'alert' : 'check'), chip.text)),
          chips.length ? null : h('li', { class: 'muted' }, icon('swap'), 'Saved under the stop as a ranked alternative.'));
        addBtn.disabled = st.adding || !target;
        return;
      }
      const opts = st.plan.options || [];
      if (!opts.length) {
        fill($('place-options'));
        fill(reasons, h('li', { class: 'tone-err' }, icon('alert'), 'No open slot on the remaining days.'),
          ...(st.plan.skippedDays || []).map((s) => h('li', {}, icon('x'), `${splitDayLabel(s.label).shortLabel}: ${s.reason}`)));
        addBtn.disabled = true;
        return;
      }
      fill($('place-options'), ...opts.slice(0, 3).map((o, i) =>
        h('button', { class: 'place-option' + (i === st.choice ? ' selected' : ''), type: 'button', role: 'radio', 'aria-checked': String(i === st.choice), onClick: () => patchPlace({ choice: i }) },
          i === 0 ? h('span', { class: 'place-option-best' }, icon('sparkle'), 'Best fit') : null,
          h('span', { class: 'place-option-day' }, splitDayLabel(o.dayLabel).shortLabel),
          h('span', { class: 'place-option-time' }, o.time))));
      const chosen = opts[st.choice] || opts[0];
      fill(reasons, ...chosen.reasons.map((t) => h('li', {}, icon('check'), t)),
        mode.peek() === 'demo' ? h('li', { class: 'muted' }, icon('lock'), 'Demo mode: saved in this browser only.') : null);
      addBtn.disabled = st.adding;
    });
  }

  function findStopByRow(row) {
    const d = day.peek();
    const stops = (d && d.stops) || [];
    const index = stops.findIndex((s) => s.row === row);
    return index >= 0 ? { stop: stops[index], index, stops } : null;
  }

  function altFromDetails(details, stop, dayLabel, cityName) {
    const built = PlacePlanner.buildStop(details, { dayLabel, time: stop.time }, cityName);
    return {
      name: details.name,
      rating: typeof details.rating === 'number' ? details.rating : null,
      reviews: typeof details.ratingCount === 'number' ? details.ratingCount : null,
      tag: built.tag,
      tip: cleanQuickTip(built.quickTip),
      lat: details.lat,
      lng: details.lng,
      mapsUrl: built.mapsUrl,
      notes: built.fullNotes.split('\n').filter((l) => !/^(Added in City Flow|Getting here:)/.test(l)).join('\n'),
    };
  }

  function altPreviewChips(stop, index, stops, dayLabel, details) {
    const c = city.peek();
    const alt = Object.assign({ index: 0 }, altFromDetails(details, stop, dayLabel, c ? c.name : ''));
    alt.hours = (alt.notes.match(/^Hours:\s*(.+)$/m) || [])[1] || '';
    const ctx = slotContext({ stop, dayLabel, prevStop: stops[index - 1] || null, nextStop: stops[index + 1] || null });
    const { ranked } = CityAlternatives.rank(CityAlternatives.fromStop(stop), [alt], ctx);
    return ranked[0] ? ranked[0].chips : [];
  }

  async function addAlternativePlace() {
    const c = city.peek();
    const st = place.peek();
    const target = st.altFor && findStopByRow(st.altFor.row);
    if (!c || !target || !st.details) return;
    const alt = altFromDetails(st.details, target.stop, st.altFor.dayLabel, c.name);
    patchPlace({ adding: true });
    try {
      await persistPatch(c.name, target.stop, { fullNotes: CityAlternatives.add(target.stop, alt) }, null);
      logAltOp({ kind: 'add', city: c.name, day: st.altFor.dayLabel, stop: target.stop.name, alt: CityAlternatives.serializeAlt(alt) });
      const key = stopKey(c.name, st.altFor.dayLabel, target.stop);
      batch(() => {
        const exp = new Set(S.expanded.peek());
        exp.add(key);
        S.expanded.set(exp);
        actions.closeModal();
      });
      showToast(`Added ${alt.name} as an alternative`);
    } catch (err) {
      patchPlace({ adding: false });
      showToast(`Could not add: ${err.message || err}`);
    }
  }

  async function addPlannedPlace() {
    const c = city.peek();
    const st = place.peek();
    if (st.altFor) return addAlternativePlace();
    const opts = (st.plan && st.plan.options) || [];
    const o = opts[st.choice];
    if (!c || !o || !st.details) return;
    const stop = PlacePlanner.buildStop(st.details, o, c.name);
    const prevTransit = o.prevStop && o.travelIn && o.travelIn.label ? `${o.travelIn.label} to ${st.details.name}` : '';
    patchPlace({ adding: true });
    try {
      if (S.config.peek().apiUrl) {
        // Apps Script backend knows add/edit only: add the stop, then move later stops
        await postMutation(Object.assign({ action: 'add', city: c.name, day: o.dayLabel }, stop));
        for (const sh of o.shifts) {
          const freshDay = (((city.peek() || c).days) || []).find((d) => d.label === o.dayLabel);
          const s = freshDay && (freshDay.stops || []).find((x) => x.row === sh.row);
          if (!s) continue;
          await postMutation({
            action: 'edit', city: c.name, day: o.dayLabel, row: s.row, time: sh.to, name: s.name,
            quickTip: s.quickTip, tier: s.tier, tag: s.tag, fullNotes: s.fullNotes, transitNext: s.transitNext,
            lat: s.lat, lng: s.lng, mapsUrl: s.mapsUrl,
          });
        }
      } else {
        await postMutation({
          action: 'smartAdd', city: c.name, day: o.dayLabel, insertIndex: o.insertIndex,
          stop, shifts: o.shifts, prevTransit,
        });
      }
      batch(() => {
        dayPickedByUser = true;
        S.dayIdx.set(Math.max(0, ((city.peek() || c).days || []).findIndex((d) => d.label === o.dayLabel)));
        S.filter.set('All');
        actions.closeModal();
      });
      showToast(`Added ${st.details.name} · ${splitDayLabel(o.dayLabel).shortLabel} ${o.time}`);
    } catch (err) {
      patchPlace({ adding: false });
      showToast(`Could not add: ${err.message || err}`);
    }
  }

  function wirePlaceModal() {
    $('place-search-form').addEventListener('submit', (e) => {
      e.preventDefault();
      runPlaceSearch();
    });
    $('close-place-modal').addEventListener('click', actions.closeModal);
    $('place-add-btn').addEventListener('click', addPlannedPlace);
    $('place-manual-btn').addEventListener('click', () => {
      const q = $('place-query').value.trim();
      openStopModal(city.peek(), day.peek(), null);
      if (q) $('field-name').value = q;
    });
    const keyInput = $('conn-places-key');
    if (keyInput) {
      keyInput.addEventListener('change', () => {
        PlaceLookup.setKey(keyInput.value.trim());
        showToast(keyInput.value.trim() ? 'Google place search key saved in this browser' : 'Google key removed', 'info');
      });
    }
  }

  /* =====================================================================
   * Stop editor
   * ===================================================================== */

  let editing = null;
  let deleteArmed = false;

  function openStopModal(c, d, stop) {
    if (!c) {
      showToast('Load or select a city first', 'info');
      return;
    }
    editing = { city: c, stop: stop || null };
    deleteArmed = false;
    fill($('day-options'), ...(c.days || []).map((dd) => h('option', { value: dd.label })));
    const dayField = $('field-day');
    $('field-city').value = c.name;
    dayField.value = d ? d.label : (c.days[0] && c.days[0].label) || 'Day 1';
    dayField.readOnly = Boolean(stop && S.config.peek().apiUrl);
    const delBtn = $('delete-stop-btn');
    if (stop) {
      setText($('stop-modal-title'), 'Edit stop');
      const normalizedTier = stop.tier === '#2 High' ? '#2 Top' : stop.tier;
      $('field-time').value = stop.time || '';
      $('field-name').value = stop.name || '';
      $('field-tier').value = ['#1 Must', '#2 Top', '#3 Flex', 'Cutoff', 'Logistics'].includes(normalizedTier) ? normalizedTier : '#3 Flex';
      $('field-tag').value = stop.tag || '';
      $('field-transit').value = stop.transitNext || '';
      $('field-tip').value = stop.quickTip || '';
      $('field-notes').value = stop.fullNotes || '';
      $('field-lat').value = typeof stop.lat === 'number' ? String(stop.lat) : '';
      $('field-lng').value = typeof stop.lng === 'number' ? String(stop.lng) : '';
      $('field-maps-url').value = safeHttpsUrl(stop.mapsUrl);
      setText(delBtn, 'Delete');
      setHidden(delBtn, false);
    } else {
      setText($('stop-modal-title'), 'Add stop');
      $('field-time').value = 'Flex';
      $('field-name').value = '';
      $('field-tier').value = '#2 Top';
      $('field-tag').value = 'Food';
      ['field-transit', 'field-tip', 'field-notes', 'field-lat', 'field-lng', 'field-maps-url'].forEach((id) => {
        $(id).value = '';
      });
      setHidden(delBtn, true);
    }
    actions.openModal('stop');
  }

  function closeStopModal() {
    actions.closeModal();
    editing = null;
    deleteArmed = false;
  }

  /* =====================================================================
   * Settings and sharing (form inputs mirrored into signals)
   * ===================================================================== */

  const connForm = { bundleKey: signal(''), apiUrl: signal(''), accessKey: signal('') };

  function viewConnectModal() {
    effect(() => {
      const raw = connForm.bundleKey().trim();
      const valid = isValidBundleKey(raw);
      setHidden($('copy-magic-link-btn'), !valid);
      setHidden($('reset-bundle-local-btn'), !S.bundleKey());
      const preview = $('magic-preview');
      setText(preview, valid ? `${window.location.origin}${window.location.pathname}#k=… (passkey ready, tap Copy to share)` : '');
      setHidden(preview, !valid);
    });
    effect(() => {
      const apiUrl = safeHttpsUrl(connForm.apiUrl());
      const key = connForm.accessKey();
      if (apiUrl) setText($('share-preview'), `${new URL(apiUrl).origin}/…/exec (key ${key ? 'included in link' : 'none'})`);
      setHidden($('share-box'), !apiUrl);
    });
    effect(() => {
      const m = mode();
      setHidden($('reset-demo-btn'), m !== 'demo');
      setHidden($('use-demo-btn'), m === 'demo');
      setHidden($('disconnect-btn'), m === 'demo');
    });
  }

  function openConnectModal() {
    const prime = (id, sig, value) => {
      $(id).value = value;
      sig.set(value);
    };
    prime('conn-bundle-key', connForm.bundleKey, S.bundleKey.peek() || '');
    prime('conn-api-url', connForm.apiUrl, S.config.peek().apiUrl || '');
    prime('conn-access-key', connForm.accessKey, S.config.peek().accessKey || '');
    const placesKeyEl = $('conn-places-key');
    if (placesKeyEl && window.PlaceLookup) placesKeyEl.value = PlaceLookup.getKey();
    const detailsEl = $('apps-script-details');
    if (detailsEl) detailsEl.open = Boolean(S.config.peek().apiUrl);
    actions.openModal('connect');
  }

  async function copyTextSafe(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_err) {
        // Fallback below
      }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (_err) {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  function resetSelection() {
    S.cityIdx.set(0);
    S.dayIdx.set(0);
    S.filter.set('All');
    S.selectedKey.set(null);
    S.expanded.set(new Set());
    dayPickedByUser = false;
  }

  /* =====================================================================
   * Event wiring: every handler calls an action or a data function
   * ===================================================================== */

  function wireEvents() {
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => actions.setTab(btn.dataset.target));
    });

    $('city-switch').addEventListener('click', () => {
      if (cities.peek().length > 1) S.cityMenuOpen.update((v) => !v);
    });

    $('sync-btn').addEventListener('click', () => {
      const m = mode.peek();
      if (m === 'sheet') fetchLivePayload(false);
      else if (m === 'bundle') fetchEncryptedBundle(false);
      else openConnectModal();
    });

    $('fit-map-btn').addEventListener('click', fitMapToBounds);
    $('connect-btn').addEventListener('click', openConnectModal);
    $('info-connect-btn').addEventListener('click', openConnectModal);
    $('info-share-btn').addEventListener('click', async () => {
      const m = mode.peek();
      if (m === 'sheet') {
        const ok = await copyTextSafe(buildPartnerShareUrl(S.config.peek().apiUrl, S.config.peek().accessKey));
        showToast(ok ? 'Partner link copied. Send it by iMessage or WhatsApp.' : 'Copy failed. Open Settings to copy it by hand.');
      } else if (m === 'bundle') {
        const ok = await copyTextSafe(buildMagicLinkUrl(S.bundleKey.peek()));
        showToast(ok ? 'Magic link copied. Forward it by iMessage or WhatsApp.' : 'Copy failed. Open Settings to copy it by hand.');
      }
    });

    wirePlaceModal();
    $('add-stop-header-btn').addEventListener('click', () => openPlaceModal());

    $('sort-time-btn').addEventListener('click', async () => {
      const c = city.peek();
      const d = day.peek();
      if (!c || !d) return;
      if (S.config.peek().apiUrl) {
        d.stops = sortStopsChronologically(d.stops);
        S.payload.set(S.payload.peek());
      } else {
        await postMutation({ action: 'sort', city: c.name, day: d.label }).catch(() => {});
      }
      showToast('Sorted by time');
    });

    // Close sheets by tapping the dimmed backdrop
    Object.values(MODALS).forEach((id) => {
      $(id).addEventListener('click', (e) => {
        if (e.target.id === id) {
          if (id === 'stop-modal-backdrop') closeStopModal();
          else actions.closeModal();
        }
      });
    });
    $('close-stop-modal').addEventListener('click', closeStopModal);
    $('cancel-stop-btn').addEventListener('click', closeStopModal);
    $('close-connect-modal').addEventListener('click', actions.closeModal);

    $('stop-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!editing) return;
      const { city: c, stop } = editing;
      const dayVal = $('field-day').value.trim();
      const nameVal = $('field-name').value.trim();
      if (!dayVal || !nameVal) {
        showToast('Day and place name are required', 'err');
        return;
      }
      let latVal;
      let lngVal;
      try {
        latVal = parseOptionalCoord($('field-lat').value, -90, 90);
        lngVal = parseOptionalCoord($('field-lng').value, -180, 180);
      } catch (err) {
        showToast(err.message, 'err');
        return;
      }
      const rawMapsUrl = $('field-maps-url').value.trim();
      const mapsUrl = rawMapsUrl ? safeHttpsUrl(rawMapsUrl) : '';
      if (rawMapsUrl && !mapsUrl) {
        showToast('Maps URL must start with https://', 'err');
        return;
      }
      const body = {
        action: stop ? 'edit' : 'add',
        city: c.name,
        day: dayVal,
        time: $('field-time').value.trim() || 'Flex',
        name: nameVal,
        tier: $('field-tier').value,
        tag: $('field-tag').value.trim() || 'Shops',
        transitNext: $('field-transit').value.trim(),
        quickTip: $('field-tip').value.trim(),
        fullNotes: $('field-notes').value.trim(),
        lat: latVal,
        lng: lngVal,
        mapsUrl,
      };
      if (stop) {
        body.row = stop.row;
        body.expectedName = stop.name;
      }
      try {
        await postMutation(body);
        closeStopModal();
        showToast(stop ? 'Stop updated' : 'Stop added');
      } catch (_err) {
        // Error toast already shown
      }
    });

    $('delete-stop-btn').addEventListener('click', async () => {
      if (!editing || !editing.stop) return;
      const btn = $('delete-stop-btn');
      if (!deleteArmed) {
        deleteArmed = true;
        setText(btn, 'Tap again to delete');
        return;
      }
      const { city: c, stop } = editing;
      try {
        await postMutation({ action: 'delete', city: c.name, row: stop.row, expectedName: stop.name });
        closeStopModal();
        showToast('Stop deleted');
      } catch (_err) {
        deleteArmed = false;
        setText(btn, 'Delete');
      }
    });

    [['conn-bundle-key', connForm.bundleKey], ['conn-api-url', connForm.apiUrl], ['conn-access-key', connForm.accessKey]].forEach(([id, sig]) => {
      $(id).addEventListener('input', (e) => sig.set(e.target.value));
    });

    $('unlock-bundle-btn').addEventListener('click', async () => {
      const key = $('conn-bundle-key').value.trim();
      if (!isValidBundleKey(key)) {
        showToast('Enter a valid passkey or use your magic link', 'err');
        return;
      }
      batch(() => {
        saveStoredBundleKey(key);
        saveStoredConfig('', '');
        resetSelection();
        actions.closeModal();
      });
      await fetchEncryptedBundle(false);
    });

    $('copy-magic-link-btn').addEventListener('click', async () => {
      const key = $('conn-bundle-key').value.trim();
      if (!isValidBundleKey(key)) {
        showToast('Enter a valid passkey first', 'err');
        return;
      }
      const ok = await copyTextSafe(buildMagicLinkUrl(key));
      showToast(ok ? 'Magic link copied' : 'Could not copy to clipboard');
    });

    $('reset-bundle-local-btn').addEventListener('click', async () => {
      localStorage.removeItem(BUNDLE_LOCAL_STORAGE);
      localStorage.removeItem(BUNDLE_DONE_STORAGE);
      localStorage.removeItem(ALT_OPS_STORAGE);
      actions.closeModal();
      if (S.bundleKey.peek()) {
        dayPickedByUser = false;
        await fetchEncryptedBundle(false);
        showToast('Local edits reset to the published trip');
      }
    });

    $('copy-partner-link-btn').addEventListener('click', async () => {
      const apiUrl = safeHttpsUrl($('conn-api-url').value);
      if (!apiUrl) {
        showToast('Enter a valid https:// Apps Script URL first', 'err');
        return;
      }
      const ok = await copyTextSafe(buildPartnerShareUrl(apiUrl, $('conn-access-key').value || ''));
      showToast(ok ? 'Partner link copied' : 'Could not copy to clipboard');
    });

    $('copy-weather-sync-link-btn').addEventListener('click', async () => {
      const apiUrl = safeHttpsUrl($('conn-api-url').value);
      if (!apiUrl) {
        showToast('Enter a valid https:// Apps Script URL first', 'err');
        return;
      }
      const ok = await copyTextSafe(buildWeatherSheetSyncUrl(apiUrl, $('conn-access-key').value || ''));
      showToast(ok ? 'Live Weather sync link copied' : 'Could not copy to clipboard');
    });

    $('connect-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const cleanUrl = safeHttpsUrl($('conn-api-url').value.trim());
      if (!cleanUrl) {
        showToast('Web App URL must start with https://', 'err');
        return;
      }
      batch(() => {
        saveStoredConfig(cleanUrl, $('conn-access-key').value || '');
        saveStoredBundleKey('');
        resetSelection();
        actions.closeModal();
      });
      await fetchLivePayload(false);
    });

    $('use-demo-btn').addEventListener('click', () => {
      batch(() => {
        saveStoredConfig('', '');
        saveStoredBundleKey('');
        resetSelection();
        setPayloadWithSchedule(loadDemoPayload(), false);
        setSyncIndicator('demo', 'Demo');
        actions.closeModal();
      });
      showToast('Switched to the demo trip', 'info');
    });

    $('reset-demo-btn').addEventListener('click', () => {
      const fresh = makeDemoPayload();
      saveDemoPayload(fresh);
      batch(() => {
        resetSelection();
        setPayloadWithSchedule(fresh, false);
        actions.closeModal();
      });
      showToast('Demo trip reset', 'info');
    });

    $('disconnect-btn').addEventListener('click', () => {
      localStorage.removeItem(CACHE_KEY);
      localStorage.removeItem(BUNDLE_LOCAL_STORAGE);
      localStorage.removeItem(BUNDLE_DONE_STORAGE);
      localStorage.removeItem(ALT_OPS_STORAGE);
      batch(() => {
        saveStoredConfig('', '');
        saveStoredBundleKey('');
        resetSelection();
        setPayloadWithSchedule(loadDemoPayload(), false);
        setSyncIndicator('demo', 'Demo');
        actions.closeModal();
      });
      showToast('Cleared the saved passkey and Sheet settings', 'info');
    });

    document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
      btn.addEventListener('click', () => S.theme.set(btn.dataset.themeChoice));
    });

    const onResize = () => {
      syncTopbarHeightVar();
      if (mapState.map) mapState.map.invalidateSize();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', () => setTimeout(onResize, 200));
    if (typeof window.ResizeObserver !== 'undefined') {
      new window.ResizeObserver(syncTopbarHeightVar).observe($('topbar'));
      const mapEl = $('map');
      new window.ResizeObserver(() => {
        if (mapState.map && mapEl.offsetWidth > 0 && mapEl.offsetHeight > 0) mapState.map.invalidateSize();
      }).observe(mapEl);
    }

    // Header gains a hairline and a denser glass once content scrolls under it.
    // On phones (CSS decides where it applies), the title row also slides away
    // while you read down the timeline and comes back on any scroll up.
    let lastScrollY = window.scrollY;
    const setCompactHeader = (on) => document.body.classList.toggle('header-compact', on);
    const onScroll = () => {
      const y = window.scrollY;
      document.body.classList.toggle('is-scrolled', y > 4);
      if (y < COMPACT_HEADER_AFTER_PX) {
        setCompactHeader(false);
        lastScrollY = y;
        return;
      }
      // Ignore the iOS bounce at the bottom of the page, which reads as a scroll up.
      const maxY = document.documentElement.scrollHeight - window.innerHeight;
      if (y > maxY - 2) return;
      const dy = y - lastScrollY;
      if (Math.abs(dy) < 8) return;
      setCompactHeader(dy > 0);
      lastScrollY = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    $('topbar').addEventListener('focusin', () => setCompactHeader(false));
    onScroll();

    // A minute clock drives the live Now / Up next state
    const tick = () => S.now.set(minuteNow());
    setInterval(tick, 20000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') tick();
    });
  }

  // The service worker serves the app from cache and updates in the
  // background. When a new version takes over, offer a reload instead of
  // swapping the page out from under an open edit.
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      showToast('City Flow updated', 'ok', { label: 'Reload', run: () => window.location.reload() });
    });
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  function init() {
    loadStoredConfig();
    loadStoredBundleKey();
    const hashMode = checkHashAutoConnect();

    viewTheme();
    viewTopbar();
    viewSync();
    viewDayStrip();
    viewHero();
    viewAlert();
    viewFilters();
    viewTimeline();
    viewInfo();
    viewTabs();
    viewModals();
    viewToast();
    viewMap();
    viewMapCards();
    viewDock();
    viewPlaceModal();
    viewConnectModal();

    wireEvents();
    wirePhotoLightbox();
    registerServiceWorker();
    syncTopbarHeightVar();

    const m = mode.peek();
    if (m === 'sheet') {
      const cached = loadLiveCache();
      if (cached && cached.payload) setPayloadWithSchedule(cached.payload, false);
      fetchLivePayload(true);
    } else if (m === 'bundle') {
      const localSaved = loadBundleLocal();
      if (localSaved && localSaved.payload) {
        batch(() => {
          setPayloadWithSchedule(localSaved.payload, false);
          setSyncIndicator('ok', 'Unlocked');
        });
      }
      fetchEncryptedBundle(hashMode === 'bundle');
    } else {
      batch(() => {
        setPayloadWithSchedule(loadDemoPayload(), false);
        setSyncIndicator('demo', 'Demo');
      });
    }
    requestAnimationFrame(() => {
      syncTopbarHeightVar();
      delete document.body.dataset.booting;
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
