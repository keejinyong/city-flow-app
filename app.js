(() => {
  'use strict';

  const CONFIG_KEY = 'cityflow_config_v1';
  const CACHE_KEY = 'cityflow_cache_v1';
  const DEMO_KEY = 'cityflow_demo_v1';
  const BUNDLE_KEY_STORAGE = 'cityflow_bundle_key_v1';
  const BUNDLE_LOCAL_STORAGE = 'cityflow_bundle_local_v1';
  const BUNDLE_DONE_STORAGE = 'cityflow_bundle_done_v1';
  // Sibling app on the same GitHub Pages site, resolved at runtime so no account name lives in the code
  const WEATHER_APP_URL = new URL('../weather/', window.location.href).href;

  const state = {
    config: { apiUrl: '', accessKey: '' },
    bundleKey: '',
    payload: null,
    selectedCityIdx: 0,
    selectedDayIdx: 0,
    dayPickedByUser: false,
    selectedFilter: 'All',
    selectedStopKey: null,
    expandedNotes: new Set(),
    editingStop: null,
    deleteArmed: false,
    syncStatus: 'demo',
    syncMessage: 'Demo',
    lastSyncedAt: null,
    map: null,
    tileLayer: null,
    tileErrorCount: 0,
    tileFallbackActive: false,
    markersLayer: null,
    polylineLayer: null,
    markersByKey: new Map(),
  };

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

  function buildGoogleDirectionsUrl(originStop, destStop, cityName, transitText) {
    const hasOrigin = originStop && typeof originStop.lat === 'number' && typeof originStop.lng === 'number';
    const hasDest = destStop && typeof destStop.lat === 'number' && typeof destStop.lng === 'number';
    if (!hasOrigin || !hasDest) return '';
    const isWalk = /\bwalk\b/i.test(String(transitText || '')) && !/\b(train|subway|exp|lirr|airtrain|uber|bus|ferry)\b/i.test(String(transitText || ''));
    const mode = isWalk ? 'walking' : 'transit';
    return (
      'https://www.google.com/maps/dir/?api=1' +
      `&origin=${encodeURIComponent(`${originStop.lat},${originStop.lng}`)}` +
      `&destination=${encodeURIComponent(`${destStop.lat},${destStop.lng}`)}` +
      `&travelmode=${mode}`
    );
  }

  function parseStructuredPlaceDetails(stop, cityName) {
    const raw = String(stop.fullNotes || '').trim();
    const result = {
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
    result.facts = extractCriticalFacts(stop, subStops.length > 0);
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
    if (!times.length) return `${stops.length} stop${stops.length === 1 ? '' : 's'}`;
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
    const prevBtn = el('button', 'photo-nav-btn', '‹');
    prevBtn.type = 'button';
    prevBtn.setAttribute('aria-label', 'Previous photo');
    const nextBtn = el('button', 'photo-nav-btn', '›');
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
          dateRange: 'Sample 2-Day Route (Tap Gear Icon to Connect Sheet)',
          alert: 'Demo itinerary in localStorage: toggle checkboxes, reorder stops, edit details, or connect your private Google Sheet.',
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

  let toastTimer = null;
  function showToast(msg) {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.add('hidden');
    }, 3400);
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
          state.config = { apiUrl: safeApi, accessKey: String(parsed.accessKey || '') };
        }
      }
    } catch (_err) {
      // Ignore corrupt config
    }
  }

  function saveStoredConfig(apiUrl, accessKey) {
    state.config = { apiUrl, accessKey };
    if (apiUrl) {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(state.config));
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
      state.bundleKey = k && isValidBundleKey(k) ? k : '';
    } catch (_err) {
      state.bundleKey = '';
    }
  }

  function saveStoredBundleKey(key) {
    const cleaned = String(key || '').trim();
    state.bundleKey = cleaned;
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
    if (!state.payload || state.payload.isDemo || !Array.isArray(state.payload.cities)) {
      return WEATHER_APP_URL;
    }
    const entries = [];
    const seen = new Set();

    state.payload.cities.forEach((c) => {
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

    if (Array.isArray(state.payload.tripStops)) {
      state.payload.tripStops.forEach((s) => {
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
    const activeIdx = Math.max(0, Math.min(state.selectedCityIdx, entries.length - 1));
    params.set('a', String(activeIdx));
    params.set('from', 'cityflow');
    return `${WEATHER_APP_URL}?${params.toString()}`;
  }

  function buildWeatherSheetSyncUrl(apiUrl, accessKey) {
    return `${WEATHER_APP_URL}#api=${encodeURIComponent(apiUrl)}&k=${encodeURIComponent(accessKey || '')}`;
  }

  function updateWeatherLinks() {
    const href = buildWeatherCitiesUrl();
    const hLink = document.getElementById('weather-header-link');
    const iLink = document.getElementById('weather-info-link');
    if (hLink) hLink.href = href;
    if (iLink) iLink.href = href;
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

  function setSyncIndicator(status, label) {
    state.syncStatus = status;
    state.syncMessage = label;
    const dot = document.getElementById('sync-dot');
    const labelEl = document.getElementById('sync-label');
    const badge = document.getElementById('mode-badge');
    dot.className = 'sync-dot ' + status;
    labelEl.textContent = label;
    if (state.config.apiUrl) {
      badge.textContent = 'Live Sheet';
      badge.className = 'mode-badge live';
    } else if (state.bundleKey) {
      badge.textContent = 'Private';
      badge.className = 'mode-badge live';
    } else {
      badge.textContent = 'Demo';
      badge.className = 'mode-badge';
    }
  }

  function buildApiGetUrl(apiUrl, accessKey) {
    const url = new URL(apiUrl);
    url.searchParams.set('api', '1');
    url.searchParams.set('k', accessKey || '');
    return url.toString();
  }

  function setPayloadWithSchedule(payload, preserveStopOrder) {
    state.payload = normalizePayloadSchedule(payload, preserveStopOrder);
    if (!state.dayPickedByUser) {
      const city = currentCity();
      state.selectedDayIdx = pickDefaultDayIndex(city);
    }
  }

  async function fetchLivePayload(quiet) {
    if (!state.config.apiUrl) {
      setPayloadWithSchedule(loadDemoPayload(), false);
      setSyncIndicator('demo', 'Demo');
      render();
      return;
    }
    setSyncIndicator('busy', 'Syncing...');
    try {
      const resp = await fetch(buildApiGetUrl(state.config.apiUrl, state.config.accessKey), {
        method: 'GET',
        redirect: 'follow',
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const data = await resp.json();
      if (!data || !data.ok || !Array.isArray(data.cities)) {
        throw new Error((data && data.error) || 'Invalid response from Sheet');
      }
      setPayloadWithSchedule(data, false);
      state.lastSyncedAt = new Date();
      saveLiveCache(state.payload);
      setSyncIndicator('ok', 'Synced');
      if (!quiet) showToast('Synced from Google Sheet');
      render();
    } catch (err) {
      const cached = loadLiveCache();
      if (cached && cached.payload && !state.payload) {
        setPayloadWithSchedule(cached.payload, false);
        setSyncIndicator('err', 'Offline (cached)');
        showToast('Offline: showing cached itinerary');
      } else if (state.payload) {
        setSyncIndicator('err', 'Offline');
        showToast(`Sync failed: ${err.message || err}`);
      } else {
        setSyncIndicator('err', 'Sync error');
        showToast(`Could not load Sheet: ${err.message || err}`);
      }
      render();
    }
  }

  async function fetchEncryptedBundle(quiet) {
    if (!state.bundleKey) {
      setPayloadWithSchedule(loadDemoPayload(), false);
      setSyncIndicator('demo', 'Demo');
      render();
      return;
    }
    setSyncIndicator('busy', 'Unlocking...');
    try {
      const resp = await fetch('./data.enc.json', { cache: 'no-cache' });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const enc = await resp.json();
      if (!enc || enc.alg !== 'AES-GCM' || !enc.iv || !enc.ct) {
        throw new Error('Encrypted bundle not published yet');
      }
      const decrypted = await decryptBundle(enc, state.bundleKey);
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
        normalizePayloadSchedule(decrypted, false);
        saveBundleLocal(serverUpdated, decrypted);
        if (localSaved && !quiet) {
          showToast('Updated trip loaded');
        }
      }
      setPayloadWithSchedule(activePayload, false);
      state.lastSyncedAt = new Date();
      setSyncIndicator('ok', 'Unlocked');
      if (!quiet && !(localSaved && localSaved.baseUpdatedAt !== serverUpdated)) {
        showToast('Private trip unlocked');
      }
      render();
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
        render();
        return;
      }
      setSyncIndicator('err', 'Load error');
      showToast(`Could not load private bundle: ${errMsg}`);
      render();
    }
  }

  function applyLocalMutation(payload, body) {
    const city = payload.cities.find((c) => c.name === body.city) || payload.cities[state.selectedCityIdx];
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
    state.payload = payload;
    setSyncIndicator('demo', 'Demo');
    render();
    return { ok: true, payload };
  }

  function mutateEncryptedLocal(body) {
    const saved = loadBundleLocal();
    const baseUpdatedAt = saved ? saved.baseUpdatedAt : '';
    const working = (saved && saved.payload) || state.payload;
    if (!working) throw new Error('No unlocked itinerary loaded');
    const payload = applyLocalMutation(working, body);
    if (body.action === 'toggle') {
      syncDoneMapFromPayload(payload);
    }
    saveBundleLocal(baseUpdatedAt, payload);
    state.payload = payload;
    setSyncIndicator('ok', 'Unlocked');
    render();
    return { ok: true, payload };
  }

  async function postMutation(body) {
    if (state.config.apiUrl) {
      setSyncIndicator('busy', 'Saving...');
      try {
        const resp = await fetch(state.config.apiUrl, {
          method: 'POST',
          redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(Object.assign({}, body, { k: state.config.accessKey })),
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const res = await resp.json();
        if (res && res.conflict && res.payload) {
          state.payload = res.payload;
          saveLiveCache(res.payload);
          setSyncIndicator('ok', 'Synced');
          render();
          showToast('Refreshed: Sheet had a newer change');
          return res;
        }
        if (!res || !res.ok) {
          throw new Error((res && res.error) || 'Update failed');
        }
        if (res.payload) {
          state.payload = res.payload;
          saveLiveCache(res.payload);
        }
        state.lastSyncedAt = new Date();
        setSyncIndicator('ok', 'Synced');
        render();
        return res;
      } catch (err) {
        setSyncIndicator('err', 'Save error');
        showToast(`Could not save: ${err.message || err}`);
        throw err;
      }
    }
    if (state.bundleKey) {
      return mutateEncryptedLocal(body);
    }
    return mutateDemo(body);
  }

  function currentCity() {
    const cities = (state.payload && state.payload.cities) || [];
    if (!cities.length) return null;
    if (state.selectedCityIdx >= cities.length) state.selectedCityIdx = 0;
    return cities[state.selectedCityIdx];
  }

  function currentDay(city) {
    if (!city || !Array.isArray(city.days) || !city.days.length) return null;
    if (state.selectedDayIdx >= city.days.length) state.selectedDayIdx = 0;
    return city.days[state.selectedDayIdx];
  }

  function filteredStops(day) {
    if (!day || !Array.isArray(day.stops)) return [];
    const f = state.selectedFilter;
    if (f === 'All') return day.stops;
    if (f === 'Must-See' || f === '#1 Must') return day.stops.filter((s) => s.tier === '#1 Must');
    return day.stops.filter((s) => (s.tag || '').toLowerCase() === f.toLowerCase());
  }

  function tierClass(tier) {
    if (tier === '#1 Must') return 'must';
    if (tier === '#2 Top' || tier === '#2 High') return 'high';
    if (tier === 'Cutoff') return 'cutoff';
    if (tier === 'Logistics') return 'logistics';
    return 'flex';
  }

  function renderTopBar(cities, city) {
    const brandTitle = document.getElementById('brand-title');
    if (brandTitle) {
      brandTitle.textContent = cities.length === 1 && city ? city.name : 'City Flow';
    }

    const cityPills = document.getElementById('city-pills');
    clearNode(cityPills);
    if (cities.length > 1) {
      cityPills.classList.remove('hidden');
      cities.forEach((c, idx) => {
        const btn = el('button', 'city-pill' + (idx === state.selectedCityIdx ? ' active' : ''), c.name);
        btn.type = 'button';
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', String(idx === state.selectedCityIdx));
        btn.addEventListener('click', () => {
          state.selectedCityIdx = idx;
          state.dayPickedByUser = false;
          state.selectedDayIdx = pickDefaultDayIndex(c);
          state.selectedFilter = 'All';
          state.selectedStopKey = null;
          render();
        });
        cityPills.appendChild(btn);
      });
    } else {
      cityPills.classList.add('hidden');
    }

    const alertDetails = document.getElementById('city-alert-details');
    const alertPreview = document.getElementById('city-alert-preview');
    const alertEl = document.getElementById('city-alert');
    if (city && city.alert) {
      alertEl.textContent = city.alert;
      if (alertPreview) {
        alertPreview.textContent = city.alert.split('.')[0];
      }
      if (alertDetails) alertDetails.classList.remove('hidden');
    } else {
      alertEl.textContent = '';
      if (alertPreview) alertPreview.textContent = '';
      if (alertDetails) alertDetails.classList.add('hidden');
    }

    const dayPills = document.getElementById('day-pills');
    clearNode(dayPills);
    const days = (city && city.days) || [];
    days.forEach((d, idx) => {
      const { shortLabel } = splitDayLabel(d.label);
      const isToday = isDayToday(d.label);
      const pillLabel = isToday ? `${shortLabel} · Today` : shortLabel;
      const btn = el(
        'button',
        'day-pill' + (idx === state.selectedDayIdx ? ' active' : '') + (isToday ? ' today-pill' : ''),
        pillLabel
      );
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(idx === state.selectedDayIdx));
      btn.title = d.label;
      btn.addEventListener('click', () => {
        state.selectedDayIdx = idx;
        state.dayPickedByUser = true;
        state.selectedFilter = 'All';
        state.selectedStopKey = null;
        render();
      });
      dayPills.appendChild(btn);
    });

    const day = currentDay(city);
    const stops = (day && day.stops) || [];
    const tagSet = new Set();
    stops.forEach((s) => {
      if (s.tag) tagSet.add(s.tag);
    });
    const chips = ['All', 'Must-See', ...Array.from(tagSet)];
    if (!chips.includes(state.selectedFilter)) {
      state.selectedFilter = 'All';
    }
    const filterEl = document.getElementById('filter-chips');
    clearNode(filterEl);
    chips.forEach((chip) => {
      const btn = el('button', 'filter-chip' + (state.selectedFilter === chip ? ' active' : ''), chip);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        state.selectedFilter = chip;
        render();
      });
      filterEl.appendChild(btn);
    });

    document.getElementById('progress-text').textContent = dayTimeSpan(stops);
  }

  function renderTimeline(city, day) {
    const titleEl = document.getElementById('day-title');
    const metaEl = document.getElementById('day-meta');
    const sortBtn = document.getElementById('sort-time-btn');
    const listEl = document.getElementById('stops-list');
    const emptyEl = document.getElementById('empty-state');
    clearNode(listEl);

    if (!city || !day) {
      titleEl.textContent = city ? city.name : 'No Itinerary Loaded';
      metaEl.textContent = '';
      if (sortBtn) sortBtn.classList.add('hidden');
      emptyEl.textContent = 'No stops found for this city yet.';
      emptyEl.classList.remove('hidden');
      return;
    }

    const { shortLabel, subtitle } = splitDayLabel(day.label);
    titleEl.textContent = subtitle || shortLabel;
    const dayStops = day.stops || [];
    const shownStops = filteredStops(day);
    metaEl.textContent = subtitle
      ? `${shortLabel} · ${dayStops.length} stop${dayStops.length === 1 ? '' : 's'}`
      : `${city.name} · ${dayStops.length} stop${dayStops.length === 1 ? '' : 's'}`;

    if (sortBtn) {
      sortBtn.classList.toggle('hidden', isDaySortedByTime(day));
    }

    const statsEl = document.getElementById('day-stats');
    if (statsEl) {
      clearNode(statsEl);
      const mustCount = dayStops.filter((s) => s.tier === '#1 Must').length;
      const cutoffCount = dayStops.filter((s) => s.tier === 'Cutoff').length;
      const addStat = (cls, label) => statsEl.appendChild(el('span', 'day-stat ' + cls, label));
      addStat('stat-span', dayTimeSpan(dayStops));
      addStat('stat-stops', `${dayStops.length} stop${dayStops.length === 1 ? '' : 's'}`);
      if (mustCount) addStat('stat-must', `${mustCount} must`);
      if (cutoffCount) addStat('stat-cutoff', `${cutoffCount} cutoff${cutoffCount === 1 ? '' : 's'}`);
    }

    if (!shownStops.length) {
      emptyEl.textContent = dayStops.length
        ? 'No stops match this filter. Tap "All" to view the full day.'
        : 'No stops yet for this day. Tap "+" at the top to add one.';
      emptyEl.classList.remove('hidden');
      return;
    }
    emptyEl.classList.add('hidden');

    const canReorder = state.selectedFilter === 'All';
    let lastPeriod = '';

    shownStops.forEach((stop, visIdx) => {
      const key = stopKey(city.name, day.label, stop);
      const dayIdx = dayStops.indexOf(stop);
      const displayNum = dayIdx >= 0 ? dayIdx + 1 : visIdx + 1;
      const isSelected = state.selectedStopKey === key;
      const isExpanded = state.expandedNotes.has(key);
      const isCutoff = stop.tier === 'Cutoff';

      if (state.selectedFilter === 'All') {
        const period = getDayPeriod(stop.time);
        if (period && period !== lastPeriod) {
          lastPeriod = period;
          const divider = el('li', 'period-divider');
          divider.setAttribute('aria-hidden', 'true');
          divider.appendChild(el('span', 'period-label', period));
          divider.appendChild(el('span', 'period-rule'));
          listEl.appendChild(divider);
        }
      }

      const li = el('li', 'stop-item');
      li.dataset.stopKey = key;

      const card = el(
        'article',
        'stop-card' +
          (isSelected ? ' selected' : '') +
          (isExpanded ? ' expanded' : '') +
          (isCutoff ? ' cutoff-card' : '')
      );

      const toggleExpanded = () => {
        if (state.expandedNotes.has(key)) {
          state.expandedNotes.delete(key);
        } else {
          state.expandedNotes.add(key);
          state.selectedStopKey = key;
        }
        render();
      };

      const top = el('div', 'stop-top');
      top.addEventListener('click', toggleExpanded);

      const pinClass =
        stop.tier === '#1 Must'
          ? 'must'
          : isCutoff
            ? 'cutoff'
            : '';
      const pinBtn = el('button', 'pin-num' + (pinClass ? ' ' + pinClass : ''), String(displayNum));
      pinBtn.type = 'button';
      pinBtn.title = 'Show on map';
      pinBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        focusStopOnMap(city, day, stop);
      });

      const main = el('div', 'stop-main');
      const metaLine = el('div', 'stop-meta-line');
      metaLine.appendChild(el('span', 'stop-time', stop.time || 'Flex'));
      if (stop.tier === '#1 Must' || isCutoff) {
        metaLine.appendChild(el('span', 'tier-badge ' + tierClass(stop.tier), stop.tier === '#1 Must' ? 'Must' : 'Cutoff'));
      }
      if (stop.tag) {
        metaLine.appendChild(el('span', 'tag-badge', stop.tag));
      }
      main.appendChild(metaLine);

      main.appendChild(el('h3', 'stop-title', stop.name));

      const cleanedTip = cleanQuickTip(stop.quickTip);
      if (cleanedTip) {
        main.appendChild(el('p', 'stop-tip', cleanedTip));
      }

      const rightControls = el('div', 'stop-right-controls');
      const chevron = el('span', 'expand-chevron', '▾');
      chevron.setAttribute('aria-hidden', 'true');
      rightControls.appendChild(chevron);

      const rail = el('div', 'stop-rail');
      rail.appendChild(pinBtn);

      top.appendChild(main);
      if (!isExpanded) {
        const thumbPhoto = (parseStructuredPlaceDetails(stop, city.name).photos || [])[0];
        if (thumbPhoto && thumbPhoto.url) {
          const thumb = el('div', 'stop-thumb');
          const img = document.createElement('img');
          img.src = thumbPhoto.url;
          img.alt = '';
          img.loading = 'lazy';
          img.decoding = 'async';
          img.referrerPolicy = 'no-referrer';
          img.addEventListener('error', () => thumb.remove());
          thumb.appendChild(img);
          top.appendChild(thumb);
        }
      }
      top.appendChild(rightControls);
      card.appendChild(top);

      if (isExpanded) {
        const expanded = el('div', 'stop-expanded');
        const details = parseStructuredPlaceDetails(stop, city.name);
        const prevStop = dayIdx > 0 ? dayStops[dayIdx - 1] : null;
        const nextStop = dayIdx >= 0 && dayIdx < dayStops.length - 1 ? dayStops[dayIdx + 1] : null;

        // 0. Embedded Place & Food Photo Gallery
        if (details.photos.length) {
          const gallery = buildPhotoGallery(details.photos, stop.name);
          if (gallery) expanded.appendChild(gallery);
        }

        // 1. Google Reviews & Verified Check Banner
        if (details.google) {
          const rev = el('div', 'review-banner');
          rev.appendChild(el('span', 'review-stars', `Google ${details.google.ratingText}`));
          if (details.google.countText) {
            rev.appendChild(el('span', 'review-count', `(${details.google.countText})`));
          }
          if (details.google.extra) {
            rev.appendChild(el('span', 'review-extra', details.google.extra));
          }
          expanded.appendChild(rev);
        }

        // 2. Critical Facts Grid (Hours/Cutoff, Cost/Tax, Address)
        if (details.facts.length) {
          const grid = el('div', 'critical-facts');
          details.facts.forEach((f) => {
            const box = el(
              'div',
              'fact-box' + (f.tone === 'alert' ? ' alert-fact' : f.tone === 'good' ? ' good-fact' : '')
            );
            box.appendChild(el('div', 'fact-label', f.label));
            box.appendChild(el('div', 'fact-value', f.value));
            grid.appendChild(box);
          });
          expanded.appendChild(grid);
        }

        // 3. How to Get Here & To Next Stop (with 1-tap live transit/walking directions)
        const arriveText = details.gettingHere || (prevStop && prevStop.transitNext ? prevStop.transitNext : '');
        const nextText = stop.transitNext || '';
        if (arriveText || nextText) {
          const transitBox = el('div', 'detail-block transit-block');
          if (arriveText) {
            const step = el('div', 'transit-step');
            const stxt = el('div', 'transit-step-text');
            stxt.appendChild(
              el('div', 'transit-step-label', prevStop ? `Getting here from ${prevStop.name.split(':')[0]}` : 'Getting here')
            );
            stxt.appendChild(el('div', 'transit-step-value', arriveText));
            step.appendChild(stxt);

            const dirHref = buildGoogleDirectionsUrl(prevStop, stop, city.name, arriveText);
            if (dirHref) {
              const dLink = el('a', 'dir-link', 'Route');
              dLink.href = dirHref;
              dLink.target = '_blank';
              dLink.rel = 'noopener noreferrer';
              step.appendChild(dLink);
            }
            transitBox.appendChild(step);
          }

          if (nextText) {
            const step = el('div', 'transit-step');
            const stxt = el('div', 'transit-step-text');
            stxt.appendChild(
              el('div', 'transit-step-label', nextStop ? `To next: ${nextStop.name.split(':')[0]}` : 'To next stop')
            );
            stxt.appendChild(el('div', 'transit-step-value', nextText));
            step.appendChild(stxt);

            const dirHref = buildGoogleDirectionsUrl(stop, nextStop, city.name, nextText);
            if (dirHref) {
              const dLink = el('a', 'dir-link', 'Route');
              dLink.href = dirHref;
              dLink.target = '_blank';
              dLink.rel = 'noopener noreferrer';
              step.appendChild(dLink);
            }
            transitBox.appendChild(step);
          }
          expanded.appendChild(transitBox);
        }

        // 4. What to Order / Look For
        if (details.orderText) {
          const orderBox = el('div', 'detail-block order-block');
          orderBox.appendChild(el('div', 'detail-heading', details.orderTitle));
          orderBox.appendChild(el('p', 'detail-copy', details.orderText));
          expanded.appendChild(orderBox);
        }

        // 5. Community Feedback
        if (details.communityText) {
          const commBox = el('div', 'detail-block community-block');
          commBox.appendChild(el('div', 'detail-heading', 'Community Feedback'));
          commBox.appendChild(el('p', 'detail-copy', details.communityText));
          expanded.appendChild(commBox);
        }

        // 6. Individual Sub-Stops (with inline Google rating/count + direct Maps link)
        if (details.subStops.length) {
          const subSec = el('div', 'substop-section');
          subSec.appendChild(el('div', 'substop-heading', `Stops in this walk (${details.subStops.length})`));
          const subUl = el('ul', 'substop-list');
          details.subStops.forEach((sub) => {
            const subLi = el('li', 'substop-row');
            const txt = el('div', 'substop-text');
            const head = el('div', 'substop-head');
            head.appendChild(el('span', 'substop-name', sub.name));
            if (sub.ratingBadge) {
              head.appendChild(el('span', 'substop-rating', sub.ratingBadge));
            }
            txt.appendChild(head);
            if (sub.detail) txt.appendChild(el('div', 'substop-detail', sub.detail));
            if (sub.metaLine) txt.appendChild(el('div', 'substop-meta-line', sub.metaLine));
            subLi.appendChild(txt);

            const mLink = el('a', 'substop-map-link', 'Maps');
            mLink.href = buildGoogleMapsUrl(sub.query, '');
            mLink.target = '_blank';
            mLink.rel = 'noopener noreferrer';
            subLi.appendChild(mLink);
            subUl.appendChild(subLi);
          });
          subSec.appendChild(subUl);
          expanded.appendChild(subSec);
        }

        if (details.logistics) {
          expanded.appendChild(el('p', 'stop-notes', details.logistics));
        }

        // 7. Clean 2-group footer: primary map nav on left, muted reorder/edit on right
        const actions = el('div', 'stop-actions');
        const navGroup = el('div', 'stop-nav-group');

        const appleHref = safeHttpsUrl(stop.appleMapsUrl) || buildAppleMapsUrl(stop.name, city.name, stop.lat, stop.lng);
        const appleLink = el('a', 'map-btn apple', 'Apple Maps');
        appleLink.href = appleHref;
        appleLink.target = '_blank';
        appleLink.rel = 'noopener noreferrer';
        navGroup.appendChild(appleLink);

        const googleHref = safeHttpsUrl(stop.mapsUrl) || buildGoogleMapsUrl(stop.name, city.name);
        const googleLink = el('a', 'map-btn google', 'Google Maps');
        googleLink.href = googleHref;
        googleLink.target = '_blank';
        googleLink.rel = 'noopener noreferrer';
        navGroup.appendChild(googleLink);

        if (typeof stop.lat === 'number' && typeof stop.lng === 'number') {
          const pinActionBtn = el('button', 'map-btn', 'Pin');
          pinActionBtn.type = 'button';
          pinActionBtn.title = 'Focus stop on map';
          pinActionBtn.addEventListener('click', () => focusStopOnMap(city, day, stop));
          navGroup.appendChild(pinActionBtn);
        }

        actions.appendChild(navGroup);

        const utilGroup = el('div', 'stop-util-group');
        const upBtn = el('button', 'mini-btn', '↑');
        upBtn.type = 'button';
        upBtn.title = canReorder ? 'Move stop earlier' : 'Clear filter to reorder';
        upBtn.disabled = !canReorder || dayIdx <= 0;
        upBtn.addEventListener('click', () =>
          postMutation({
            action: 'move',
            city: city.name,
            row: stop.row,
            expectedName: stop.name,
            direction: 'up',
          }).catch(() => {})
        );
        utilGroup.appendChild(upBtn);

        const downBtn = el('button', 'mini-btn', '↓');
        downBtn.type = 'button';
        downBtn.title = canReorder ? 'Move stop later' : 'Clear filter to reorder';
        downBtn.disabled = !canReorder || dayIdx < 0 || dayIdx >= dayStops.length - 1;
        downBtn.addEventListener('click', () =>
          postMutation({
            action: 'move',
            city: city.name,
            row: stop.row,
            expectedName: stop.name,
            direction: 'down',
          }).catch(() => {})
        );
        utilGroup.appendChild(downBtn);

        const editBtn = el('button', 'mini-btn', 'Edit');
        editBtn.type = 'button';
        editBtn.addEventListener('click', () => openStopModal(city, day, stop));
        utilGroup.appendChild(editBtn);

        actions.appendChild(utilGroup);
        expanded.appendChild(actions);
        card.appendChild(expanded);
      }

      if (visIdx === 0) li.classList.add('first-stop');
      if (visIdx === shownStops.length - 1) li.classList.add('last-stop');
      li.appendChild(rail);
      li.appendChild(card);

      if (visIdx < shownStops.length - 1) {
        const nextShown = shownStops[visIdx + 1];
        let hop = stop.transitNext || '';
        if (!hop && nextShown) {
          hop = parseStructuredPlaceDetails(nextShown, city.name).gettingHere || '';
        }
        hop = String(hop).replace(/\s+/g, ' ').trim();
        if (hop) {
          const firstSentence = hop.split(/(?<=[.;])\s/)[0].replace(/[.;]$/, '');
          const short = firstSentence.length > 72 ? firstSentence.slice(0, 70).replace(/\s\S*$/, '') + '...' : firstSentence;
          const isWalk = /\bwalk/i.test(short) && !/\b(train|subway|line|exp|uber|cab|taxi|bus|ferry|lirr)\b/i.test(short);
          const conn = el('div', 'transit-connector' + (isWalk ? ' walk' : ' ride'));
          conn.appendChild(el('span', 'transit-icon', isWalk ? '🚶' : '🚇'));
          const pill = el('span', 'transit-pill', short);
          pill.title = hop;
          conn.appendChild(pill);
          li.appendChild(conn);
        }
      }

      listEl.appendChild(li);
    });
  }

  function renderInfoPane(city) {
    const sheetLink = document.getElementById('sheet-link');
    const safeSheet = safeHttpsUrl(state.payload && state.payload.sheetUrl);
    if (safeSheet) {
      sheetLink.href = safeSheet;
      sheetLink.classList.remove('hidden');
    } else {
      sheetLink.classList.add('hidden');
    }

    const rangeEl = document.getElementById('city-date-range');
    const infoAlert = document.getElementById('info-alert-copy');
    const statsEl = document.getElementById('info-stats');
    clearNode(statsEl);

    if (city) {
      rangeEl.textContent = `${city.name}${city.dateRange ? ' | ' + city.dateRange : ''}`;
      if (city.alert) {
        infoAlert.textContent = city.alert;
        infoAlert.classList.remove('hidden');
      } else {
        infoAlert.classList.add('hidden');
      }

      const allStops = (city.days || []).flatMap((d) => d.stops || []);
      const mustTotal = allStops.filter((s) => s.tier === '#1 Must').length;
      const coordTotal = allStops.filter((s) => typeof s.lat === 'number' && typeof s.lng === 'number').length;

      statsEl.appendChild(el('span', 'stat-chip', `${(city.days || []).length} days`));
      statsEl.appendChild(el('span', 'stat-chip', `${allStops.length} stops`));
      statsEl.appendChild(el('span', 'stat-chip', `${mustTotal} must-sees`));
      statsEl.appendChild(el('span', 'stat-chip', `${coordTotal} mapped pins`));
    } else {
      rangeEl.textContent = 'Connect your Apps Script Web App URL or explore Demo Mode.';
      infoAlert.classList.add('hidden');
    }

    const skipsList = document.getElementById('skips-list');
    const skipsEmpty = document.getElementById('skips-empty');
    const skipsCount = document.getElementById('skips-count');
    clearNode(skipsList);
    const skips = (city && city.skips) || [];
    skipsCount.textContent = String(skips.length);
    if (!skips.length) {
      skipsEmpty.classList.remove('hidden');
    } else {
      skipsEmpty.classList.add('hidden');
      skips.forEach((sk) => {
        const li = el('li', 'skip-item');
        li.appendChild(el('div', 'skip-name', sk.name));
        if (sk.reason) {
          li.appendChild(el('div', 'skip-reason', sk.reason));
        }
        skipsList.appendChild(li);
      });
    }

    const detail = document.getElementById('sync-detail-text');
    const infoConnectBtn = document.getElementById('info-connect-btn');
    const infoShareBtn = document.getElementById('info-share-btn');
    const waBtn = document.getElementById('info-whatsapp-btn');
    if (state.config.apiUrl) {
      const ts = state.lastSyncedAt ? state.lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'cached';
      detail.textContent = `Connected to your private Google Sheet backend (${ts}). All changes sync two-way across iPhone, iPad, and Google Sheets.`;
      infoConnectBtn.textContent = 'Connection & Share Settings';
      infoShareBtn.textContent = 'Copy Partner Link';
      infoShareBtn.classList.remove('hidden');
      if (waBtn) {
        const shareUrl = buildPartnerShareUrl(state.config.apiUrl, state.config.accessKey);
        const msg = `${city ? city.name : 'Trip'} live itinerary & map:\n${shareUrl}`;
        waBtn.href = 'https://wa.me/?text=' + encodeURIComponent(msg);
        waBtn.classList.remove('hidden');
      }
    } else if (state.bundleKey) {
      const ts = state.lastSyncedAt ? state.lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'cached';
      detail.textContent = `Unlocked via Private Magic Link (${ts}). Check-offs and edits save on this device.`;
      infoConnectBtn.textContent = 'Magic Link & Settings';
      infoShareBtn.textContent = 'Copy 1-Tap Magic Link';
      infoShareBtn.classList.remove('hidden');
      if (waBtn) {
        const shareUrl = buildMagicLinkUrl(state.bundleKey);
        const msg = `${city ? city.name : 'Trip'} itinerary & map (tap to open in Safari):\n${shareUrl}`;
        waBtn.href = 'https://wa.me/?text=' + encodeURIComponent(msg);
        waBtn.classList.remove('hidden');
      }
    } else {
      detail.textContent = 'Running built-in Tokyo Demo itinerary in browser storage. Open your 1-tap magic link or connect a passkey to view your private trip.';
      infoConnectBtn.textContent = 'Unlock Private Trip';
      infoShareBtn.classList.add('hidden');
      if (waBtn) waBtn.classList.add('hidden');
    }
  }

  function createTileLayer(useFallback) {
    if (useFallback) {
      return window.L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 19,
        attribution: '&copy; Esri',
      });
    }
    return window.L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
      maxZoom: 20,
      subdomains: 'abcd',
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    });
  }

  function ensureMap() {
    if (state.map || typeof window.L === 'undefined') return;
    const mapContainer = document.getElementById('map');
    if (!mapContainer || mapContainer.offsetWidth === 0 || mapContainer.offsetHeight === 0) {
      return;
    }
    state.map = window.L.map(mapContainer, { zoomControl: true }).setView([40.758, -73.9855], 12);
    state.tileErrorCount = 0;
    state.tileFallbackActive = false;
    state.tileLayer = createTileLayer(false);
    state.tileLayer.on('tileerror', () => {
      state.tileErrorCount += 1;
      if (!state.tileFallbackActive && state.tileErrorCount >= 3 && state.map) {
        state.tileFallbackActive = true;
        state.map.removeLayer(state.tileLayer);
        state.tileLayer = createTileLayer(true).addTo(state.map);
      }
    });
    state.tileLayer.addTo(state.map);
    state.markersLayer = window.L.layerGroup().addTo(state.map);
    state.polylineLayer = window.L.layerGroup().addTo(state.map);
  }

  function renderSelectedDock(city, day, stop) {
    const dock = document.getElementById('selected-dock');
    clearNode(dock);
    if (!stop) {
      dock.classList.add('hidden');
      return;
    }
    dock.classList.remove('hidden');
    const info = el('div', 'selected-dock-info');
    info.appendChild(el('div', 'selected-dock-title', stop.name));
    const tip = cleanQuickTip(stop.quickTip);
    info.appendChild(el('div', 'selected-dock-sub', `${stop.time || 'Flex'}${tip ? ' · ' + tip : ''}`));

    const acts = el('div', 'selected-dock-actions');
    const detailsBtn = el('button', 'map-btn', 'Details');
    detailsBtn.type = 'button';
    detailsBtn.addEventListener('click', () => {
      const key = stopKey(city.name, day.label, stop);
      state.selectedStopKey = key;
      state.expandedNotes.add(key);
      if (window.innerWidth < 820) {
        switchMobileTab('plan');
      }
      render();
      setTimeout(() => highlightSelectedCard(key), 60);
    });

    const appleA = el('a', 'map-btn apple', 'Apple');
    appleA.href = safeHttpsUrl(stop.appleMapsUrl) || buildAppleMapsUrl(stop.name, city.name, stop.lat, stop.lng);
    appleA.target = '_blank';
    appleA.rel = 'noopener noreferrer';

    const googleA = el('a', 'map-btn google', 'Google');
    googleA.href = safeHttpsUrl(stop.mapsUrl) || buildGoogleMapsUrl(stop.name, city.name);
    googleA.target = '_blank';
    googleA.rel = 'noopener noreferrer';

    acts.appendChild(detailsBtn);
    acts.appendChild(appleA);
    acts.appendChild(googleA);
    dock.appendChild(info);
    dock.appendChild(acts);
  }

  function buildPopupElement(city, stop) {
    const box = el('div', 'popup-box');
    box.appendChild(el('div', 'popup-title', stop.name));
    const tip = cleanQuickTip(stop.quickTip);
    box.appendChild(el('div', 'popup-meta', `${stop.time || 'Flex'}${tip ? ' · ' + tip : ''}`));
    const links = el('div', 'popup-links');
    const aLink = el('a', 'popup-link', 'Apple Maps');
    aLink.href = safeHttpsUrl(stop.appleMapsUrl) || buildAppleMapsUrl(stop.name, city.name, stop.lat, stop.lng);
    aLink.target = '_blank';
    aLink.rel = 'noopener noreferrer';

    const gLink = el('a', 'popup-link', 'Google Maps');
    gLink.href = safeHttpsUrl(stop.mapsUrl) || buildGoogleMapsUrl(stop.name, city.name);
    gLink.target = '_blank';
    gLink.rel = 'noopener noreferrer';

    links.appendChild(aLink);
    links.appendChild(gLink);
    box.appendChild(links);
    return box;
  }

  let currentBoundsCoords = [];

  function renderMap(city, day) {
    const { shortLabel } = splitDayLabel(day ? day.label : '');
    document.getElementById('map-title').textContent = shortLabel ? `${shortLabel} Route` : 'Route Map';
    const fallback = document.getElementById('map-fallback');

    ensureMap();

    if (typeof window.L === 'undefined') {
      fallback.textContent = 'Interactive map library unavailable offline. Apple and Google Maps links remain active.';
      fallback.classList.remove('hidden');
      return;
    }

    // If map container is currently hidden (e.g. mobile Plan tab), defer Leaflet drawing until Map tab is opened
    if (!state.map) {
      fallback.classList.add('hidden');
      return;
    }

    state.markersLayer.clearLayers();
    state.polylineLayer.clearLayers();
    state.markersByKey.clear();
    currentBoundsCoords = [];

    if (!city || !day) {
      fallback.classList.remove('hidden');
      renderSelectedDock(null, null, null);
      return;
    }

    const dayStops = day.stops || [];
    const shown = filteredStops(day);
    let selectedStopObj = null;

    shown.forEach((stop) => {
      const key = stopKey(city.name, day.label, stop);
      if (state.selectedStopKey === key) {
        selectedStopObj = stop;
      }
      if (typeof stop.lat !== 'number' || typeof stop.lng !== 'number' || !Number.isFinite(stop.lat) || !Number.isFinite(stop.lng)) {
        return;
      }
      const dayIdx = dayStops.indexOf(stop);
      const displayNum = dayIdx >= 0 ? dayIdx + 1 : 1;
      const isSelected = state.selectedStopKey === key;
      const pinClass =
        stop.tier === '#1 Must'
          ? ' must'
          : stop.tier === 'Cutoff'
            ? ' cutoff'
            : '';
      const pinEl = el(
        'div',
        'cf-pin' + pinClass + (isSelected ? ' selected' : ''),
        String(displayNum)
      );

      const icon = window.L.divIcon({
        className: '',
        html: pinEl,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
        popupAnchor: [0, -16],
      });

      const marker = window.L.marker([stop.lat, stop.lng], {
        icon,
        zIndexOffset: isSelected ? 1000 : displayNum,
      });
      marker.bindPopup(buildPopupElement(city, stop));
      marker.on('click', () => {
        state.selectedStopKey = key;
        renderSelectedDock(city, day, stop);
        highlightSelectedCard(key);
      });
      marker.addTo(state.markersLayer);
      state.markersByKey.set(key, { marker, stop });
      currentBoundsCoords.push([stop.lat, stop.lng]);
    });

    if (currentBoundsCoords.length >= 2) {
      window.L.polyline(currentBoundsCoords, {
        color: '#FFFFFF',
        weight: 8,
        opacity: 0.9,
        className: 'route-casing',
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(state.polylineLayer);
      window.L.polyline(currentBoundsCoords, {
        color: '#4F46E5',
        weight: 4,
        opacity: 0.9,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(state.polylineLayer);
    }

    if (currentBoundsCoords.length) {
      fallback.classList.add('hidden');
      fitMapToBounds();
    } else {
      fallback.textContent = 'No stops with coordinates for this view yet.';
      fallback.classList.remove('hidden');
    }
    renderSelectedDock(city, day, selectedStopObj || shown[0] || null);
  }

  function fitMapToBounds() {
    if (!state.map || !currentBoundsCoords.length) return;
    const container = document.getElementById('map');
    if (!container || container.offsetWidth === 0 || container.offsetHeight === 0) return;
    if (currentBoundsCoords.length === 1) {
      state.map.setView(currentBoundsCoords[0], 14);
    } else {
      state.map.fitBounds(currentBoundsCoords, { padding: [36, 36], maxZoom: 15 });
    }
  }

  function highlightSelectedCard(key) {
    document.querySelectorAll('.stop-card.selected').forEach((node) => node.classList.remove('selected'));
    const items = document.querySelectorAll('.stop-item');
    for (const item of items) {
      if (item.dataset.stopKey === key) {
        const card = item.querySelector('.stop-card');
        if (card) card.classList.add('selected');
        if (document.body.dataset.tab === 'plan' || window.innerWidth >= 820) {
          item.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        break;
      }
    }
  }

  function focusStopOnMap(city, day, stop) {
    const key = stopKey(city.name, day.label, stop);
    state.selectedStopKey = key;
    if (typeof stop.lat !== 'number' || typeof stop.lng !== 'number') {
      showToast('No coordinates set for this stop yet');
      return;
    }
    if (window.innerWidth < 820 && document.body.dataset.tab !== 'map') {
      switchMobileTab('map', true);
    }
    requestAnimationFrame(() => {
      syncTopbarHeightVar();
      renderMap(city, day);
      const entry = state.markersByKey.get(key);
      if (state.map && entry) {
        state.map.invalidateSize();
        state.map.setView([stop.lat, stop.lng], 15, { animate: true });
        entry.marker.openPopup();
      }
      renderSelectedDock(city, day, stop);
      highlightSelectedCard(key);
    });
  }

  function syncTopbarHeightVar() {
    const topbar = document.getElementById('topbar');
    if (topbar) {
      const h = Math.ceil(topbar.getBoundingClientRect().height);
      if (h > 0) {
        document.documentElement.style.setProperty('--topbar-h', `${h}px`);
      }
    }
  }

  function render() {
    const cities = (state.payload && state.payload.cities) || [];
    const city = currentCity();
    const day = currentDay(city);
    renderTopBar(cities, city);
    syncTopbarHeightVar();
    renderTimeline(city, day);
    renderInfoPane(city);
    renderMap(city, day);
    updateWeatherLinks();
  }

  function switchMobileTab(tab, skipAutoFit) {
    document.body.dataset.tab = tab;
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.target === tab);
    });
    if (tab === 'map') {
      requestAnimationFrame(() => {
        syncTopbarHeightVar();
        const city = currentCity();
        const day = currentDay(city);
        renderMap(city, day);
        if (state.map) {
          state.map.invalidateSize();
          if (!skipAutoFit) fitMapToBounds();
        }
      });
    }
  }

  /* Smart Add Place */
  const place = { results: [], details: null, plan: null, choice: 0, busy: false };

  function cityCentroid(city) {
    const pts = (city.days || []).flatMap((d) => d.stops || []).filter((s) => typeof s.lat === 'number' && typeof s.lng === 'number');
    if (!pts.length) return null;
    return {
      lat: pts.reduce((a, s) => a + s.lat, 0) / pts.length,
      lng: pts.reduce((a, s) => a + s.lng, 0) / pts.length,
    };
  }

  function setPlaceNote(text) {
    document.getElementById('place-source-note').textContent = text || '';
  }

  function resetPlacePlan() {
    place.details = null;
    place.plan = null;
    place.choice = 0;
    document.getElementById('place-plan').classList.add('hidden');
    document.getElementById('place-add-btn').disabled = true;
  }

  function openPlaceModal() {
    const city = currentCity();
    if (!city) {
      showToast('Load or select a city first');
      return;
    }
    place.results = [];
    resetPlacePlan();
    clearNode(document.getElementById('place-results'));
    document.getElementById('place-query').value = '';
    setPlaceNote(
      window.PlaceLookup && PlaceLookup.getKey()
        ? `Searching Google near ${city.name}`
        : `Searching OpenStreetMap near ${city.name}. Add a Google key in settings for ratings and photos.`
    );
    document.getElementById('place-modal-backdrop').classList.remove('hidden');
    setTimeout(() => document.getElementById('place-query').focus(), 60);
  }

  function closePlaceModal() {
    document.getElementById('place-modal-backdrop').classList.add('hidden');
  }

  async function runPlaceSearch() {
    const city = currentCity();
    const q = document.getElementById('place-query').value.trim();
    if (!city || !q || place.busy) return;
    place.busy = true;
    resetPlacePlan();
    const list = document.getElementById('place-results');
    clearNode(list);
    list.appendChild(el('li', 'place-loading', 'Searching...'));
    try {
      const bias = cityCentroid(city);
      const res = await PlaceLookup.search(/\b(in|near)\b/i.test(q) ? q : `${q} ${city.name}`, bias);
      place.results = res.results.filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
      setPlaceNote(res.warning || `Results from ${res.source}`);
      clearNode(list);
      if (!place.results.length) {
        list.appendChild(el('li', 'place-loading', 'No match. Try adding the street or neighbourhood.'));
        return;
      }
      place.results.forEach((r, i) => {
        const li = el('li');
        const btn = el('button', 'place-result');
        btn.type = 'button';
        btn.appendChild(el('span', 'place-result-name', r.name));
        btn.appendChild(el('span', 'place-result-meta', [r.typeLabel, r.address].filter(Boolean).join(' · ')));
        btn.addEventListener('click', () => pickPlaceResult(i));
        li.appendChild(btn);
        list.appendChild(li);
      });
      if (place.results.length === 1) pickPlaceResult(0);
    } catch (err) {
      clearNode(list);
      list.appendChild(el('li', 'place-loading', `Search failed: ${err.message || err}`));
    } finally {
      place.busy = false;
    }
  }

  async function pickPlaceResult(i) {
    const city = currentCity();
    const r = place.results[i];
    if (!city || !r) return;
    document.querySelectorAll('.place-result').forEach((b, j) => b.classList.toggle('selected', j === i));
    setPlaceNote(`Planning ${r.name}...`);
    try {
      const details = await PlaceLookup.details(r);
      const profile = PlacePlanner.profileForTypes(details.types);
      const plan = PlacePlanner.planPlacement(
        city.days || [],
        { lat: details.lat, lng: details.lng, hours: details.hours, profile },
        new Date()
      );
      place.details = details;
      place.plan = plan;
      place.choice = 0;
      setPlaceNote(`Details from ${details.source}`);
      renderPlacePlan();
    } catch (err) {
      setPlaceNote(`Could not load details: ${err.message || err}`);
    }
  }

  function renderPlacePlan() {
    const city = currentCity();
    const d = place.details;
    const opts = (place.plan && place.plan.options) || [];
    const wrap = document.getElementById('place-plan');
    const preview = document.getElementById('place-preview');
    const optionsEl = document.getElementById('place-options');
    const reasons = document.getElementById('place-reasons');
    clearNode(preview);
    clearNode(optionsEl);
    clearNode(reasons);
    wrap.classList.remove('hidden');

    const head = el('div', 'place-preview-head');
    const photo = d.photos && d.photos[0];
    if (photo) {
      const img = el('img', 'place-preview-img');
      img.src = photo.url;
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      head.appendChild(img);
    }
    const txt = el('div', 'place-preview-text');
    txt.appendChild(el('strong', '', d.name));
    const meta = [];
    if (typeof d.rating === 'number') meta.push(`${d.rating.toFixed(1)}★${d.ratingCount ? ` (${d.ratingCount.toLocaleString('en-US')})` : ''}`);
    if (d.typeLabel) meta.push(d.typeLabel);
    if (meta.length) txt.appendChild(el('span', 'place-preview-meta', meta.join(' · ')));
    if (d.address) txt.appendChild(el('span', 'place-preview-meta', d.address));
    head.appendChild(txt);
    preview.appendChild(head);

    if (!opts.length) {
      const skipped = (place.plan.skippedDays || []).map((s) => `${splitDayLabel(s.label).shortLabel}: ${s.reason}`);
      reasons.appendChild(el('li', '', 'No open slot found on the remaining days.'));
      skipped.forEach((t) => reasons.appendChild(el('li', '', t)));
      document.getElementById('place-add-btn').disabled = true;
      return;
    }

    opts.slice(0, 3).forEach((o, i) => {
      const b = el('button', `place-option${i === place.choice ? ' selected' : ''}`);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', i === place.choice ? 'true' : 'false');
      b.appendChild(el('span', 'place-option-day', i === 0 ? `Best · ${splitDayLabel(o.dayLabel).shortLabel.split(' ').slice(0, 2).join(' ')}` : splitDayLabel(o.dayLabel).shortLabel));
      b.appendChild(el('span', 'place-option-time', o.time));
      b.addEventListener('click', () => {
        place.choice = i;
        renderPlacePlan();
      });
      optionsEl.appendChild(b);
    });
    const chosen = opts[place.choice];
    chosen.reasons.forEach((t) => reasons.appendChild(el('li', '', t)));
    if (city && !(state.config.apiUrl || state.bundleKey)) {
      reasons.appendChild(el('li', 'muted', 'Demo mode: saved in this browser only.'));
    }
    document.getElementById('place-add-btn').disabled = false;
  }

  async function addPlannedPlace() {
    const city = currentCity();
    const opts = (place.plan && place.plan.options) || [];
    const o = opts[place.choice];
    if (!city || !o || !place.details) return;
    const stop = PlacePlanner.buildStop(place.details, o, city.name);
    const prevTransit = o.prevStop && o.travelIn && o.travelIn.label ? `${o.travelIn.label} to ${place.details.name}` : '';
    const addBtn = document.getElementById('place-add-btn');
    addBtn.disabled = true;
    try {
      if (state.config.apiUrl) {
        // Apps Script backend knows add/edit only: add the stop, then move later stops
        await postMutation(Object.assign({ action: 'add', city: city.name, day: o.dayLabel }, stop));
        for (const sh of o.shifts) {
          const freshDay = ((currentCity() || city).days || []).find((d) => d.label === o.dayLabel);
          const s = freshDay && (freshDay.stops || []).find((x) => x.row === sh.row);
          if (!s) continue;
          await postMutation({
            action: 'edit', city: city.name, day: o.dayLabel, row: s.row, time: sh.to, name: s.name,
            quickTip: s.quickTip, tier: s.tier, tag: s.tag, fullNotes: s.fullNotes, transitNext: s.transitNext,
            lat: s.lat, lng: s.lng, mapsUrl: s.mapsUrl,
          });
        }
      } else {
        await postMutation({
          action: 'smartAdd', city: city.name, day: o.dayLabel, insertIndex: o.insertIndex,
          stop, shifts: o.shifts, prevTransit,
        });
      }
      state.selectedDayIdx = Math.max(0, (currentCity().days || []).findIndex((d) => d.label === o.dayLabel));
      render();
      closePlaceModal();
      showToast(`Added ${place.details.name} · ${splitDayLabel(o.dayLabel).shortLabel} ${o.time}`);
    } catch (err) {
      addBtn.disabled = false;
      showToast(`Could not add: ${err.message || err}`);
    }
  }

  function wirePlaceModal() {
    document.getElementById('place-search-form').addEventListener('submit', (e) => {
      e.preventDefault();
      runPlaceSearch();
    });
    document.getElementById('close-place-modal').addEventListener('click', closePlaceModal);
    document.getElementById('place-modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'place-modal-backdrop') closePlaceModal();
    });
    document.getElementById('place-add-btn').addEventListener('click', addPlannedPlace);
    document.getElementById('place-manual-btn').addEventListener('click', () => {
      closePlaceModal();
      const city = currentCity();
      openStopModal(city, currentDay(city), null);
      const q = document.getElementById('place-query').value.trim();
      if (q) document.getElementById('field-name').value = q;
    });
    const keyInput = document.getElementById('conn-places-key');
    if (keyInput) {
      keyInput.addEventListener('change', () => {
        PlaceLookup.setKey(keyInput.value.trim());
        showToast(keyInput.value.trim() ? 'Google place search key saved in this browser' : 'Google key removed');
      });
    }
  }

  /* Stop Modal */
  function openStopModal(city, day, stop) {
    if (!city) {
      showToast('Load or select a city first');
      return;
    }
    state.editingStop = stop ? { city, stop } : { city, stop: null };
    state.deleteArmed = false;

    const modal = document.getElementById('stop-modal-backdrop');
    const title = document.getElementById('stop-modal-title');
    const delBtn = document.getElementById('delete-stop-btn');
    const dayOptions = document.getElementById('day-options');
    clearNode(dayOptions);
    (city.days || []).forEach((d) => {
      const opt = document.createElement('option');
      opt.value = d.label;
      dayOptions.appendChild(opt);
    });

    const dayField = document.getElementById('field-day');
    document.getElementById('field-city').value = city.name;
    dayField.value = day ? day.label : ((city.days[0] && city.days[0].label) || 'Day 1');
    dayField.readOnly = Boolean(stop && state.config.apiUrl);

    if (stop) {
      title.textContent = 'Edit Stop';
      const normalizedTier = stop.tier === '#2 High' ? '#2 Top' : stop.tier;
      document.getElementById('field-time').value = stop.time || '';
      document.getElementById('field-name').value = stop.name || '';
      document.getElementById('field-tier').value = ['#1 Must', '#2 Top', '#3 Flex', 'Cutoff', 'Logistics'].includes(normalizedTier)
        ? normalizedTier
        : '#3 Flex';
      document.getElementById('field-tag').value = stop.tag || '';
      document.getElementById('field-transit').value = stop.transitNext || '';
      document.getElementById('field-tip').value = stop.quickTip || '';
      document.getElementById('field-notes').value = stop.fullNotes || '';
      document.getElementById('field-lat').value = typeof stop.lat === 'number' ? String(stop.lat) : '';
      document.getElementById('field-lng').value = typeof stop.lng === 'number' ? String(stop.lng) : '';
      document.getElementById('field-maps-url').value = safeHttpsUrl(stop.mapsUrl);
      delBtn.textContent = 'Delete';
      delBtn.classList.remove('hidden');
    } else {
      title.textContent = 'Add Stop';
      document.getElementById('field-time').value = 'Flex';
      document.getElementById('field-name').value = '';
      document.getElementById('field-tier').value = '#2 Top';
      document.getElementById('field-tag').value = 'Food';
      document.getElementById('field-transit').value = '';
      document.getElementById('field-tip').value = '';
      document.getElementById('field-notes').value = '';
      document.getElementById('field-lat').value = '';
      document.getElementById('field-lng').value = '';
      document.getElementById('field-maps-url').value = '';
      delBtn.classList.add('hidden');
    }

    modal.classList.remove('hidden');
  }

  function closeStopModal() {
    document.getElementById('stop-modal-backdrop').classList.add('hidden');
    state.editingStop = null;
    state.deleteArmed = false;
  }

  /* Connect & Share Modal */
  function refreshShareBoxPreview() {
    const apiUrl = safeHttpsUrl(document.getElementById('conn-api-url').value);
    const key = document.getElementById('conn-access-key').value || '';
    const box = document.getElementById('share-box');
    const preview = document.getElementById('share-preview');
    if (apiUrl) {
      const urlObj = new URL(apiUrl);
      preview.textContent = `${urlObj.origin}/.../exec (key ${key ? 'included in hash' : 'none'})`;
      box.classList.remove('hidden');
    } else {
      box.classList.add('hidden');
    }
  }

  function refreshMagicBoxPreview() {
    const rawKey = document.getElementById('conn-bundle-key').value.trim();
    const valid = isValidBundleKey(rawKey);
    const copyBtn = document.getElementById('copy-magic-link-btn');
    const resetLocalBtn = document.getElementById('reset-bundle-local-btn');
    const preview = document.getElementById('magic-preview');
    copyBtn.classList.toggle('hidden', !valid);
    resetLocalBtn.classList.toggle('hidden', !state.bundleKey);
    if (valid) {
      preview.textContent = `${window.location.origin}${window.location.pathname}#k=...(passkey ready; tap Copy to share)`;
      preview.classList.remove('hidden');
    } else {
      preview.textContent = '';
      preview.classList.add('hidden');
    }
  }

  function openConnectModal() {
    document.getElementById('conn-bundle-key').value = state.bundleKey || '';
    document.getElementById('conn-api-url').value = state.config.apiUrl || '';
    document.getElementById('conn-access-key').value = state.config.accessKey || '';
    const placesKeyEl = document.getElementById('conn-places-key');
    if (placesKeyEl && window.PlaceLookup) placesKeyEl.value = PlaceLookup.getKey();
    const detailsEl = document.getElementById('apps-script-details');
    if (detailsEl) detailsEl.open = Boolean(state.config.apiUrl);
    document.getElementById('reset-demo-btn').classList.toggle('hidden', Boolean(state.config.apiUrl || state.bundleKey));
    document.getElementById('disconnect-btn').classList.toggle('hidden', !state.config.apiUrl && !state.bundleKey);
    refreshMagicBoxPreview();
    refreshShareBoxPreview();
    document.getElementById('connect-modal-backdrop').classList.remove('hidden');
  }

  function closeConnectModal() {
    document.getElementById('connect-modal-backdrop').classList.add('hidden');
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

  function wireEvents() {
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchMobileTab(btn.dataset.target));
    });

    document.getElementById('sync-btn').addEventListener('click', () => {
      if (state.config.apiUrl) {
        fetchLivePayload(false);
      } else if (state.bundleKey) {
        fetchEncryptedBundle(false);
      } else {
        openConnectModal();
      }
    });

    document.getElementById('fit-map-btn').addEventListener('click', fitMapToBounds);
    document.getElementById('connect-btn').addEventListener('click', openConnectModal);
    document.getElementById('info-connect-btn').addEventListener('click', openConnectModal);
    document.getElementById('info-share-btn').addEventListener('click', async () => {
      if (state.config.apiUrl) {
        const ok = await copyTextSafe(buildPartnerShareUrl(state.config.apiUrl, state.config.accessKey));
        showToast(ok ? 'Partner link copied! Send it via iMessage/WhatsApp.' : 'Copy failed; open settings to inspect');
      } else if (state.bundleKey) {
        const ok = await copyTextSafe(buildMagicLinkUrl(state.bundleKey));
        showToast(ok ? '1-tap magic link copied! Forward it via iMessage/WhatsApp.' : 'Copy failed; open settings to inspect');
      }
    });

    const triggerAddStop = () => {
      openPlaceModal();
    };
    wirePlaceModal();
    document.getElementById('add-stop-header-btn').addEventListener('click', triggerAddStop);

    const sortTimeBtn = document.getElementById('sort-time-btn');
    if (sortTimeBtn) {
      sortTimeBtn.addEventListener('click', async () => {
        const city = currentCity();
        const day = currentDay(city);
        if (!city || !day) return;
        if (state.config.apiUrl) {
          day.stops = sortStopsChronologically(day.stops);
          render();
          showToast('Sorted by time');
        } else {
          await postMutation({ action: 'sort', city: city.name, day: day.label }).catch(() => {});
          showToast('Sorted by time');
        }
      });
    }

    document.getElementById('close-stop-modal').addEventListener('click', closeStopModal);
    document.getElementById('cancel-stop-btn').addEventListener('click', closeStopModal);
    document.getElementById('stop-modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'stop-modal-backdrop') closeStopModal();
    });

    document.getElementById('stop-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.editingStop) return;
      const { city, stop } = state.editingStop;
      const dayVal = document.getElementById('field-day').value.trim();
      const nameVal = document.getElementById('field-name').value.trim();
      if (!dayVal || !nameVal) {
        showToast('Day and Place Name are required');
        return;
      }

      let latVal;
      let lngVal;
      try {
        latVal = parseOptionalCoord(document.getElementById('field-lat').value, -90, 90);
        lngVal = parseOptionalCoord(document.getElementById('field-lng').value, -180, 180);
      } catch (err) {
        showToast(err.message);
        return;
      }

      const rawMapsUrl = document.getElementById('field-maps-url').value.trim();
      const mapsUrl = rawMapsUrl ? safeHttpsUrl(rawMapsUrl) : '';
      if (rawMapsUrl && !mapsUrl) {
        showToast('Maps URL must start with https://');
        return;
      }

      const body = {
        action: stop ? 'edit' : 'add',
        city: city.name,
        day: dayVal,
        time: document.getElementById('field-time').value.trim() || 'Flex',
        name: nameVal,
        tier: document.getElementById('field-tier').value,
        tag: document.getElementById('field-tag').value.trim() || 'Shops',
        transitNext: document.getElementById('field-transit').value.trim(),
        quickTip: document.getElementById('field-tip').value.trim(),
        fullNotes: document.getElementById('field-notes').value.trim(),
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

    document.getElementById('delete-stop-btn').addEventListener('click', async () => {
      if (!state.editingStop || !state.editingStop.stop) return;
      const btn = document.getElementById('delete-stop-btn');
      if (!state.deleteArmed) {
        state.deleteArmed = true;
        btn.textContent = 'Confirm delete?';
        return;
      }
      const { city, stop } = state.editingStop;
      try {
        await postMutation({
          action: 'delete',
          city: city.name,
          row: stop.row,
          expectedName: stop.name,
        });
        closeStopModal();
        showToast('Stop deleted');
      } catch (_err) {
        state.deleteArmed = false;
        btn.textContent = 'Delete';
      }
    });

    document.getElementById('close-connect-modal').addEventListener('click', closeConnectModal);
    document.getElementById('connect-modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'connect-modal-backdrop') closeConnectModal();
    });
    document.getElementById('conn-bundle-key').addEventListener('input', refreshMagicBoxPreview);
    document.getElementById('conn-api-url').addEventListener('input', refreshShareBoxPreview);
    document.getElementById('conn-access-key').addEventListener('input', refreshShareBoxPreview);

    document.getElementById('unlock-bundle-btn').addEventListener('click', async () => {
      const key = document.getElementById('conn-bundle-key').value.trim();
      if (!isValidBundleKey(key)) {
        showToast('Enter a valid passkey or use your 1-tap magic link');
        return;
      }
      saveStoredBundleKey(key);
      saveStoredConfig('', '');
      state.payload = null;
      state.selectedCityIdx = 0;
      state.selectedDayIdx = 0;
      state.dayPickedByUser = false;
      closeConnectModal();
      await fetchEncryptedBundle(false);
    });

    document.getElementById('copy-magic-link-btn').addEventListener('click', async () => {
      const key = document.getElementById('conn-bundle-key').value.trim();
      if (!isValidBundleKey(key)) {
        showToast('Enter a valid passkey first');
        return;
      }
      const ok = await copyTextSafe(buildMagicLinkUrl(key));
      showToast(ok ? '1-tap magic link copied!' : 'Could not copy to clipboard');
    });

    document.getElementById('reset-bundle-local-btn').addEventListener('click', async () => {
      localStorage.removeItem(BUNDLE_LOCAL_STORAGE);
      localStorage.removeItem(BUNDLE_DONE_STORAGE);
      closeConnectModal();
      if (state.bundleKey) {
        state.payload = null;
        state.dayPickedByUser = false;
        await fetchEncryptedBundle(false);
        showToast('Local edits reset to published bundle');
      }
    });

    document.getElementById('copy-partner-link-btn').addEventListener('click', async () => {
      const apiUrl = safeHttpsUrl(document.getElementById('conn-api-url').value);
      const key = document.getElementById('conn-access-key').value || '';
      if (!apiUrl) {
        showToast('Enter a valid https:// Apps Script URL first');
        return;
      }
      const ok = await copyTextSafe(buildPartnerShareUrl(apiUrl, key));
      showToast(ok ? 'Partner share link copied!' : 'Could not copy to clipboard');
    });

    document.getElementById('copy-weather-sync-link-btn').addEventListener('click', async () => {
      const apiUrl = safeHttpsUrl(document.getElementById('conn-api-url').value);
      const key = document.getElementById('conn-access-key').value || '';
      if (!apiUrl) {
        showToast('Enter a valid https:// Apps Script URL first');
        return;
      }
      const ok = await copyTextSafe(buildWeatherSheetSyncUrl(apiUrl, key));
      showToast(ok ? 'Live Weather sync link copied!' : 'Could not copy to clipboard');
    });

    document.getElementById('connect-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const rawUrl = document.getElementById('conn-api-url').value.trim();
      const cleanUrl = safeHttpsUrl(rawUrl);
      if (!cleanUrl) {
        showToast('Web App URL must start with https://');
        return;
      }
      const key = document.getElementById('conn-access-key').value || '';
      saveStoredConfig(cleanUrl, key);
      saveStoredBundleKey('');
      state.payload = null;
      state.selectedCityIdx = 0;
      state.selectedDayIdx = 0;
      state.dayPickedByUser = false;
      closeConnectModal();
      await fetchLivePayload(false);
    });

    document.getElementById('use-demo-btn').addEventListener('click', () => {
      saveStoredConfig('', '');
      saveStoredBundleKey('');
      state.selectedCityIdx = 0;
      state.selectedDayIdx = 0;
      state.dayPickedByUser = false;
      state.selectedFilter = 'All';
      setPayloadWithSchedule(loadDemoPayload(), false);
      setSyncIndicator('demo', 'Demo');
      closeConnectModal();
      render();
      showToast('Switched to Demo Mode');
    });

    document.getElementById('reset-demo-btn').addEventListener('click', () => {
      const fresh = makeDemoPayload();
      saveDemoPayload(fresh);
      state.selectedCityIdx = 0;
      state.selectedDayIdx = 0;
      state.dayPickedByUser = false;
      state.selectedFilter = 'All';
      setPayloadWithSchedule(fresh, false);
      closeConnectModal();
      render();
      showToast('Demo itinerary reset');
    });

    document.getElementById('disconnect-btn').addEventListener('click', () => {
      saveStoredConfig('', '');
      saveStoredBundleKey('');
      localStorage.removeItem(CACHE_KEY);
      localStorage.removeItem(BUNDLE_LOCAL_STORAGE);
      localStorage.removeItem(BUNDLE_DONE_STORAGE);
      state.selectedCityIdx = 0;
      state.selectedDayIdx = 0;
      state.dayPickedByUser = false;
      setPayloadWithSchedule(loadDemoPayload(), false);
      setSyncIndicator('demo', 'Demo');
      closeConnectModal();
      render();
      showToast('Cleared saved passkey and sheet settings');
    });

    const handleResize = () => {
      syncTopbarHeightVar();
      if (!state.map && window.innerWidth >= 820) {
        const city = currentCity();
        renderMap(city, currentDay(city));
      }
      if (state.map) {
        state.map.invalidateSize();
      }
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', () => setTimeout(handleResize, 200));

    if (typeof window.ResizeObserver !== 'undefined') {
      const topbarEl = document.getElementById('topbar');
      if (topbarEl) {
        new window.ResizeObserver(syncTopbarHeightVar).observe(topbarEl);
      }
      const mapEl = document.getElementById('map');
      if (mapEl) {
        new window.ResizeObserver(() => {
          if (state.map && mapEl.offsetWidth > 0 && mapEl.offsetHeight > 0) {
            state.map.invalidateSize();
          }
        }).observe(mapEl);
      }
    }
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  const THEME_KEY = 'cityflow_theme';

  function currentThemeChoice() {
    try {
      const v = localStorage.getItem(THEME_KEY);
      return v === 'light' || v === 'dark' ? v : 'auto';
    } catch (_err) {
      return 'auto';
    }
  }

  function applyThemeChoice(choice) {
    const root = document.documentElement;
    if (choice === 'light' || choice === 'dark') {
      root.setAttribute('data-theme', choice);
    } else {
      root.removeAttribute('data-theme');
    }
    try {
      if (choice === 'auto') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, choice);
    } catch (_err) {
      // Storage unavailable (private mode); theme still applies for this session
    }
    document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
      const on = btn.dataset.themeChoice === choice;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
  }

  function wireThemeControl() {
    applyThemeChoice(currentThemeChoice());
    document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
      btn.addEventListener('click', () => applyThemeChoice(btn.dataset.themeChoice));
    });
  }

  function init() {
    wireThemeControl();
    loadStoredConfig();
    loadStoredBundleKey();
    const hashMode = checkHashAutoConnect();
    wireEvents();
    wirePhotoLightbox();
    registerServiceWorker();

    if (state.config.apiUrl) {
      const cached = loadLiveCache();
      if (cached && cached.payload) {
        setPayloadWithSchedule(cached.payload, false);
        render();
      }
      fetchLivePayload(true);
    } else if (state.bundleKey) {
      const localSaved = loadBundleLocal();
      if (localSaved && localSaved.payload) {
        setPayloadWithSchedule(localSaved.payload, false);
        setSyncIndicator('ok', 'Unlocked');
        render();
      }
      fetchEncryptedBundle(hashMode === 'bundle');
    } else {
      setPayloadWithSchedule(loadDemoPayload(), false);
      setSyncIndicator('demo', 'Demo');
      render();
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
