/* Place detail parsing, Maps URLs, and presentation helpers. */
import { h, icon } from './dom.js';
import { hasCoords, parseStartMinutes, parseDayDate, splitDayLabel } from './store.js';

const { distanceMeters, formatDistance, estimateLeg } = window.CityGeo;
export { distanceMeters, formatDistance, estimateLeg };

export function safeHttpsUrl(raw) {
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

export function safeAppsScriptUrl(raw) {
  const clean = safeHttpsUrl(raw);
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    if (parsed.hostname !== 'script.google.com') return '';
    if (!/^\/macros\/(?:u\/\d+\/)?s\/[A-Za-z0-9_-]{16,200}\/exec$/.test(parsed.pathname)) return '';
    return `${parsed.origin}${parsed.pathname}`;
  } catch (_err) {
    return '';
  }
}

export function buildGoogleMapsUrl(name, city) {
  const q = [name || '', city || ''].join(' ').trim();
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
}

export function buildAppleMapsUrl(name, city, lat, lng) {
  const clean = String(name || '').trim();
  if (typeof lat === 'number' && Number.isFinite(lat) && typeof lng === 'number' && Number.isFinite(lng)) {
    return 'https://maps.apple.com/?q=' + encodeURIComponent(clean || city || 'Stop') + '&ll=' + lat + ',' + lng;
  }
  return 'https://maps.apple.com/?q=' + encodeURIComponent([clean, city || ''].join(' ').trim());
}

export function buildOrganicMapsPinUrl(lat, lng, name) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return '';
  const n = encodeURIComponent(String(name || 'Pin').trim());
  return `om://map?v=1&ll=${lat.toFixed(5)},${lng.toFixed(5)}&n=${n}&appname=City%20Flow`;
}

export function buildOrganicMapsMultiPinUrl(points) {
  const valid = (points || []).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (!valid.length) return '';
  const parts = ['v=1'];
  valid.forEach((p) => {
    parts.push(`ll=${p.lat.toFixed(5)},${p.lng.toFixed(5)}`);
    parts.push(`n=${encodeURIComponent(String(p.name || 'Pin').trim())}`);
  });
  parts.push('appname=City%20Flow');
  return `om://map?${parts.join('&')}`;
}

export function buildOrganicMapsWalkUrl(destLat, destLng, destName, originLat, originLng, originName) {
  if (!Number.isFinite(destLat) || !Number.isFinite(destLng)) return '';
  const params = [];
  if (Number.isFinite(originLat) && Number.isFinite(originLng)) {
    params.push(`origin=${originLat.toFixed(5)},${originLng.toFixed(5)}`);
    if (originName) params.push(`origin_name=${encodeURIComponent(String(originName).trim())}`);
  } else {
    params.push('origin=currentLocation');
  }
  params.push(`destination=${destLat.toFixed(5)},${destLng.toFixed(5)}`);
  params.push(`destination_name=${encodeURIComponent(String(destName || 'Destination').trim())}`);
  params.push('mode=walk');
  return `om://v2/dir?${params.join('&')}`;
}

function xmlEscape(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildCheckpointsGpx(title, checkpoints) {
  const valid = (checkpoints || []).filter((cp) => Number.isFinite(cp.lat) && Number.isFinite(cp.lng));
  if (!valid.length) return '';
  const wpts = valid.map((cp) => {
    const eleM = String(cp.elev || '').replace(/,/g, '').match(/(-?\d+(?:\.\d+)?)/);
    const eleTag = eleM ? `<ele>${eleM[1]}</ele>` : '';
    const desc = [cp.time, cp.dist, cp.elev, cp.note].filter(Boolean).join(' · ');
    return `  <wpt lat="${cp.lat.toFixed(5)}" lon="${cp.lng.toFixed(5)}">${eleTag}<name>${xmlEscape(`${cp.time} ${cp.name}`)}</name><desc>${xmlEscape(desc)}</desc></wpt>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="City Flow PWA" xmlns="http://www.topografix.com/GPX/1/1">\n  <metadata><name>${xmlEscape(title || 'Hike checkpoints')}</name></metadata>\n${wpts}\n</gpx>\n`;
}


export function parseOptionalCoord(raw, min, max) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`Coordinate must be between ${min} and ${max}`);
  }
  return n;
}

export function cleanQuickTip(raw) {
  return String(raw || '')
    .replace(/^[\s★◆◇⏱•×]+/, '')
    .trim();
}

export function extractCriticalFacts(stop, hasSubStops) {
  const notes = String(stop.fullNotes || '').trim();
  const tip = String(stop.quickTip || '').trim();
  const combined = `${tip}. ${notes}`;
  const facts = [];

  if (hasSubStops) {
    // Cluster-level critical info only: hard cluster cutoff, tax rules, or explicit closed-venue heads-up
    const cutoffM = notes.match(/\b(before\s+\d{1,2}:\d{2}[^.;)]*|closes\s+\d{1,2}:\d{2}\s*sharp)/i);
    if (cutoffM) {
      facts.push({ label: 'Cutoff', value: cutoffM[1].trim(), tone: 'alert' });
    }
    const taxM = notes.match(/NYC\s+tax\s+rule:\s*([^\n]+?)(?:\.(?:\s|$)|$)/i);
    if (taxM) {
      facts.push({ label: 'NYC tax', value: taxM[1].trim(), tone: 'good' });
    }
    const noteClosedM = notes.match(/note\s+([^.)]+closed[^.)]*)/i);
    if (noteClosedM) {
      facts.push({ label: 'Heads up', value: noteClosedM[1].trim(), tone: 'alert' });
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
    facts.push({ label: isAlert ? 'Hours and cutoff' : 'Hours', value: val, tone: isAlert ? 'alert' : '' });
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
    facts.push({ label: 'Cost', value: priceParts.join(' · '), tone: /^FREE$/i.test(priceParts[0]) ? 'good' : '' });
  }

  const gradeParts = [];
  const gradeM = combined.match(/\b(DOHMH\s+Grade\s+[A-Z](?:\s+\d+\s*pts)?|Grade\s+[A-Z](?:\s+\d+\s*pts)?)/i);
  if (gradeM) gradeParts.push(gradeM[1].trim());
  const starM = combined.match(/\b(\d\.\d\*)/);
  if (starM) gradeParts.push(`Google ${starM[1]}`);
  if (gradeParts.length) {
    facts.push({ label: 'Rating and grade', value: gradeParts.join(' · '), tone: 'good' });
  }

  const addrM = notes.match(/\b(\d{1,4}\s+(?:[EWNS]\.?\s+)?[A-Z][a-zA-Z0-9.'-]+(?:\s+[A-Z][a-zA-Z0-9.'-]+){0,2}\s+(?:St|Ave|Pl|Place|Sq|Rd|Blvd|Way|Ln|Dr|Broadway)\b(?:\s+\d+)?)/);
  const phoneM = notes.match(/(\+1\s*\d{3}-\d{3}-\d{4})/);
  if (addrM || phoneM) {
    const parts = [];
    if (addrM) parts.push(addrM[1].trim());
    if (phoneM) parts.push(phoneM[1].trim());
    facts.push({ label: 'Address and phone', value: parts.join(' · '), tone: '' });
  }

  return facts.slice(0, 4);
}

export function extractSubStops(fullNotes, cityName) {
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

export function placeQuery(stop, cityName) {
  const name = String((stop && stop.name) || '').split(':')[0].trim();
  return [name, cityName ? cityLabel(cityName) : ''].filter(Boolean).join(', ');
}

export function routeEnd(stop, cityName) {
  if (!stop) return '';
  return hasCoords(stop) ? `${stop.lat},${stop.lng}` : placeQuery(stop, cityName);
}

// Google Maps directions between two stops. Coordinates when we have them,
// otherwise name and city, so a link always exists. No origin means
// "from where I am now"; no leg text lets Google pick the mode.
export function buildGoogleDirectionsUrl(originStop, destStop, cityName, transitText) {
  const dest = routeEnd(destStop, cityName);
  if (!dest) return '';
  const origin = routeEnd(originStop, cityName);
  return 'https://www.google.com/maps/dir/?api=1' +
    (origin ? `&origin=${encodeURIComponent(origin)}` : '') +
    `&destination=${encodeURIComponent(dest)}` +
    (transitText ? `&travelmode=${TRAVEL_MODE[hopMode(transitText)] || 'transit'}` : '');
}

export function placeUrl(stop, cityName) {
  return safeHttpsUrl(stop && stop.mapsUrl) || buildGoogleMapsUrl(stop ? stop.name : '', cityName);
}


const RAIN_LEVEL_LABELS = {
  dry: 'Dry',
  drizzle: 'Drizzle',
  wet: 'Rain',
  rain: 'Rain',
  heavy: 'Heavy',
  snow: 'Rain/Snow',
};

export function parseRainTimeline(raw) {
  const text = String(raw || '').trim();
  if (!text) return [];
  return text
    .split(/\s*\|\s*/)
    .map((part) => {
      const bits = part.split(':').map((b) => b.trim());
      if (bits.length < 2) return null;
      const rangeRaw = bits[0];
      const levelRaw = bits[1].toLowerCase();
      const detail = bits.slice(2).join(':').trim();
      const rm = rangeRaw.match(/^(\d{1,2})(?::\d{2})?\s*[-–]\s*(\d{1,2})(?::\d{2})?$/);
      const startHour = rm ? Number(rm[1]) : null;
      const endHour = rm ? Number(rm[2]) : null;
      const spanHours = Number.isFinite(startHour) && Number.isFinite(endHour) && endHour > startHour
        ? endHour - startHour
        : 3;
      const level = levelRaw === 'rain' ? 'wet' : (RAIN_LEVEL_LABELS[levelRaw] ? levelRaw : 'drizzle');
      const range = rm
        ? `${String(startHour).padStart(2, '0')}–${String(endHour).padStart(2, '0')}`
        : rangeRaw;
      return {
        range,
        startHour,
        endHour,
        spanHours,
        level,
        label: RAIN_LEVEL_LABELS[level] || 'Rain',
        detail,
      };
    })
    .filter(Boolean);
}

export function parseCloudTimeline(raw) {
  const text = String(raw || '').trim();
  if (!text) return [];
  return text
    .split(/\s*\|\s*/)
    .map((part) => {
      const bits = part.split(':').map((b) => b.trim());
      if (bits.length < 2) return null;
      const rangeRaw = bits[0];
      const pctMatch = bits[1].match(/(\d{1,3})/);
      if (!pctMatch) return null;
      const pct = Math.max(0, Math.min(100, Number(pctMatch[1])));
      const detail = bits.slice(2).join(':').trim();
      const rm = rangeRaw.match(/^(\d{1,2})(?::\d{2})?\s*[-–]\s*(\d{1,2})(?::\d{2})?$/);
      const startHour = rm ? Number(rm[1]) : null;
      const endHour = rm ? Number(rm[2]) : null;
      const spanHours = Number.isFinite(startHour) && Number.isFinite(endHour) && endHour > startHour
        ? endHour - startHour
        : 3;
      const band = pct <= 35 ? 'clear' : pct <= 55 ? 'partly' : pct <= 80 ? 'cloudy' : 'overcast';
      const range = rm
        ? `${String(startHour).padStart(2, '0')}–${String(endHour).padStart(2, '0')}`
        : rangeRaw;
      return {
        range,
        startHour,
        endHour,
        spanHours,
        pct,
        band,
        detail,
      };
    })
    .filter(Boolean);
}

export function parseTempTimeline(raw) {
  const text = String(raw || '').trim();
  if (!text) return [];
  return text
    .split(/\s*\|\s*/)
    .map((part) => {
      const bits = part.split(':').map((b) => b.trim());
      if (bits.length < 2) return null;
      const rangeRaw = bits[0];
      const tempMatch = bits[1].match(/(-?\d{1,2})/);
      if (!tempMatch) return null;
      const tempC = Number(tempMatch[1]);
      const detail = bits.slice(2).join(':').trim();
      const rm = rangeRaw.match(/^(\d{1,2})(?::\d{2})?\s*[-–]\s*(\d{1,2})(?::\d{2})?$/);
      const startHour = rm ? Number(rm[1]) : null;
      const endHour = rm ? Number(rm[2]) : null;
      const spanHours = Number.isFinite(startHour) && Number.isFinite(endHour) && endHour > startHour
        ? endHour - startHour
        : 3;
      const band = tempC <= 4 ? 'cold' : tempC <= 8 ? 'chilly' : tempC <= 11 ? 'cool' : 'mild';
      const range = rm
        ? `${String(startHour).padStart(2, '0')}–${String(endHour).padStart(2, '0')}`
        : rangeRaw;
      return {
        range,
        startHour,
        endHour,
        spanHours,
        tempC,
        band,
        detail,
      };
    })
    .filter(Boolean);
}

export function parseCheckpoints(raw) {
  const text = String(raw || '').trim();
  if (!text) return [];
  return text
    .split(/\s*;\s*/)
    .map((item, idx) => {
      const parts = item.split('|').map((p) => p.trim());
      if (parts.length < 4) return null;
      const time = parts[0];
      const mins = parseStartMinutes(time);
      if (!Number.isFinite(mins)) return null;
      const dist = parts[1];
      const elev = parts[2];
      const name = parts[3];
      const kindRaw = (parts[4] || 'waypoint').toLowerCase();
      const kind = ['start', 'bailout', 'water', 'summit', 'cutoff', 'finish'].includes(kindRaw) ? kindRaw : 'waypoint';
      const note = parts[5] || '';
      let lat = null;
      let lng = null;
      if (parts[6]) {
        const cm = parts[6].match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
        if (cm) {
          const la = Number(cm[1]);
          const lo = Number(cm[2]);
          if (Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180) {
            lat = la;
            lng = lo;
          }
        }
      }
      const kmM = String(dist || '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
      const distKm = kmM ? Number(kmM[1]) : null;
      const elM = String(elev || '').replace(/,/g, '').match(/(-?\d+(?:\.\d+)?)/);
      const elevM = elM ? Number(elM[1]) : null;
      return { idx, time, mins, dist, distKm, elev, elevM, name, kind, note, lat, lng };
    })
    .filter(Boolean);
}

export function computeHikeLegs(checkpoints) {
  if (!Array.isArray(checkpoints) || checkpoints.length < 2) return [];
  const legs = [];
  for (let i = 1; i < checkpoints.length; i += 1) {
    const a = checkpoints[i - 1];
    const b = checkpoints[i];
    const dtMins = b.mins - a.mins;
    const dKm = Number.isFinite(a.distKm) && Number.isFinite(b.distKm) ? b.distKm - a.distKm : 0;
    if (dtMins <= 0 || dKm <= 0.15) continue;
    const speedKmh = dKm / (dtMins / 60);
    const minPerKm = dtMins / dKm;
    const elevDelta = Number.isFinite(a.elevM) && Number.isFinite(b.elevM) ? b.elevM - a.elevM : 0;
    let tone = 'cruise';
    let effort = 'Steady';
    if (elevDelta >= 220 && speedKmh < 1.8) {
      tone = 'steep';
      effort = 'Steep climb';
    } else if (elevDelta <= -220 && speedKmh < 2.0) {
      tone = 'steep';
      effort = 'Steep descent';
    } else if (speedKmh < 2.55) {
      tone = 'steady';
      effort = elevDelta >= 100 ? 'Climb' : elevDelta <= -100 ? 'Descent' : 'Rolling';
    } else {
      tone = 'cruise';
      effort = elevDelta <= -100 ? 'Easy down' : 'Cruise';
    }
    legs.push({
      from: a.name,
      to: b.name,
      distKm: Number(dKm.toFixed(1)),
      dtMins,
      elevDelta,
      speedKmh: Number(speedKmh.toFixed(1)),
      minPerKm: Math.round(minPerKm),
      tone,
      effort,
    });
  }
  return legs;
}

export function parseStructuredPlaceDetails(stop, cityName) {
  const raw = CityAlternatives.mainNotes(stop.fullNotes).trim();
  const result = {
    alternatives: CityAlternatives.parse(stop.fullNotes),
    google: null, // { ratingText, countText, extra }
    facts: [],
    orderTitle: 'What to order',
    orderText: '',
    communityText: '',
    gettingHere: '',
    rainTimeline: null, // { segments, dryBag, cloudSegments, peakView, tempSegments, layers }
    checkpoints: [],
    subStops: [],
    photos: [],
    logistics: '',
    usedStructured: false,
  };
  if (!raw) return result;

  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const hasLabeledLines = lines.some((l) =>
    /^(Google|Reviews|Address|Hours|Cutoff|Cost|Tax|Heads up|What to order|What to look for|Must see|Community|Getting here|Logistics|Stops|Photos|Rain timeline|Dry bag|Cloud timeline|Peak view|Temp timeline|Layers|Checkpoints):/i.test(l)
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
        result.facts.push({ label: isAlert ? 'Hours and cutoff' : 'Hours', value: val, tone: isAlert ? 'alert' : '' });
      } else if ((m = line.match(/^Cutoff:\s*(.+)$/i))) {
        result.facts.push({ label: 'Cutoff', value: m[1].trim(), tone: 'alert' });
      } else if ((m = line.match(/^Address:\s*(.+)$/i))) {
        result.facts.push({ label: 'Address', value: m[1].trim(), tone: '' });
      } else if ((m = line.match(/^(?:Cost|Tax):\s*(.+)$/i))) {
        const val = m[1].trim();
        result.facts.push({
          label: /^Tax:/i.test(line) ? 'Tax rule' : 'Cost',
          value: val,
          tone: /\bFREE\b|0%\s*tax/i.test(val) ? 'good' : '',
        });
      } else if ((m = line.match(/^Heads up:\s*(.+)$/i))) {
        result.facts.push({ label: 'Heads up', value: m[1].trim(), tone: 'alert' });
      } else if ((m = line.match(/^(What to order|What to look for|Must see):\s*(.+)$/i))) {
        result.orderTitle = m[1].trim();
        result.orderText = m[2].trim();
      } else if ((m = line.match(/^Community:\s*(.+)$/i))) {
        result.communityText = m[1].trim();
      } else if ((m = line.match(/^Getting here:\s*(.+)$/i))) {
        result.gettingHere = m[1].trim();
      } else if ((m = line.match(/^Rain timeline:\s*(.+)$/i))) {
        const segments = parseRainTimeline(m[1].trim());
        if (segments.length) {
          if (!result.rainTimeline) result.rainTimeline = { segments: [], dryBag: '', cloudSegments: [], peakView: '', tempSegments: [], layers: '' };
          result.rainTimeline.segments = segments;
        }
      } else if ((m = line.match(/^Dry bag:\s*(.+)$/i))) {
        if (!result.rainTimeline) result.rainTimeline = { segments: [], dryBag: '', cloudSegments: [], peakView: '', tempSegments: [], layers: '' };
        result.rainTimeline.dryBag = m[1].trim();
      } else if ((m = line.match(/^Cloud timeline:\s*(.+)$/i))) {
        const cloudSegments = parseCloudTimeline(m[1].trim());
        if (cloudSegments.length) {
          if (!result.rainTimeline) result.rainTimeline = { segments: [], dryBag: '', cloudSegments: [], peakView: '', tempSegments: [], layers: '' };
          result.rainTimeline.cloudSegments = cloudSegments;
        }
      } else if ((m = line.match(/^Peak view:\s*(.+)$/i))) {
        if (!result.rainTimeline) result.rainTimeline = { segments: [], dryBag: '', cloudSegments: [], peakView: '', tempSegments: [], layers: '' };
        result.rainTimeline.peakView = m[1].trim();
      } else if ((m = line.match(/^Temp timeline:\s*(.+)$/i))) {
        const tempSegments = parseTempTimeline(m[1].trim());
        if (tempSegments.length) {
          if (!result.rainTimeline) result.rainTimeline = { segments: [], dryBag: '', cloudSegments: [], peakView: '', tempSegments: [], layers: '' };
          result.rainTimeline.tempSegments = tempSegments;
        }
      } else if ((m = line.match(/^Layers:\s*(.+)$/i))) {
        if (!result.rainTimeline) result.rainTimeline = { segments: [], dryBag: '', cloudSegments: [], peakView: '', tempSegments: [], layers: '' };
        result.rainTimeline.layers = m[1].trim();
      } else if ((m = line.match(/^Checkpoints:\s*(.+)$/i))) {
        result.checkpoints = parseCheckpoints(m[1].trim());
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

export function getDayPeriod(timeStr) {
  const mins = parseStartMinutes(timeStr);
  if (!Number.isFinite(mins)) return '';
  if (mins < 12 * 60) return 'Morning';
  if (mins < 15 * 60) return 'Midday';
  if (mins < 18 * 60) return 'Afternoon';
  return 'Evening';
}

export function dayTimeSpan(stops) {
  if (!Array.isArray(stops) || !stops.length) return 'No times yet';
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

const detailCache = new WeakMap();
export function detailsFor(stop, cityName) {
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

export function dayParts(label, index) {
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
  culture: 'landmark', museum: 'landmark', walk: 'walk', views: 'eye', hike: 'mountain', trail: 'mountain',
};
export function tagIcon(tag) {
  return TAG_ICONS[String(tag || '').toLowerCase()] || 'pin';
}
export function tagTone(tag) {
  const t = String(tag || '').toLowerCase();
  return TAG_ICONS[t] ? t : 'other';
}

export function tierClass(tier) {
  if (tier === '#1 Must') return 'must';
  if (tier === '#2 Top' || tier === '#2 High') return 'top';
  if (tier === 'Cutoff') return 'cutoff';
  if (tier === 'Logistics') return 'logistics';
  return 'flex';
}

export function extractQuickBadges(stop) {
  const combined = `${stop.name || ''} ${stop.quickTip || ''} ${stop.fullNotes || ''}`;
  const out = [];
  if (/\bconfirmed\b/i.test(combined)) out.push({ text: 'Confirmed', tone: 'good' });
  if (/\bcash[\s-]*only\b|\bbring\s+ars\s+cash\b|\bpesos\s+only\b/i.test(combined)) out.push({ text: 'Cash only', tone: 'warn' });
  if (/\bhard\s+exit\b|\bstrict\s+\d{1,2}:\d{2}\b|\bcutoff\b/i.test(combined) && stop.tier !== 'Cutoff') {
    const cm = combined.match(/(?:strict|hard\s+exit|leave(?:\s+lagoon)?\s+by)\s*<=?\s*(\d{1,2}:\d{2})/i);
    out.push({ text: cm ? `Exit ${cm[1]}` : 'Hard cutoff', tone: 'alert' });
  }
  if (/\bwater\s+filter\b|\bfilter\s+(?:stream\s+)?water\b/i.test(combined)) out.push({ text: 'Filter water', tone: 'info' });
  if (/\boffline\s+flexipass\b|\bpassport\b/i.test(combined) && /\bflexipass\b|\btrailhead\b/i.test(combined)) {
    out.push({ text: 'QR + Passport', tone: 'info' });
  }
  return out.slice(0, 3);
}

export function stopDurationLabel(raw) {
  const t = timeParts(raw);
  if (!t.start || !t.end) return '';
  const s = parseStartMinutes(t.start);
  const e = parseStartMinutes(t.end);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return '';
  const mins = e - s;
  if (mins < 15 || mins > 18 * 60) return '';
  return humanizeMins(mins);
}

export function extractPhones(text) {
  const matches = String(text || '').match(/\+\d[\d\s()-]{8,18}\d/g) || [];
  const seen = new Set();
  const out = [];
  matches.forEach((m) => {
    const clean = m.trim();
    const digits = clean.replace(/[^\d]/g, '');
    if (digits.length >= 9 && !seen.has(digits)) {
      seen.add(digits);
      out.push({ display: clean, digits });
    }
  });
  return out.slice(0, 2);
}

export function dayMappedKm(stops) {
  if (!Array.isArray(stops)) return 0;
  const pts = stops.filter(hasCoords);
  let totalM = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const d = distanceMeters(pts[i].lat, pts[i].lng, pts[i + 1].lat, pts[i + 1].lng);
    if (Number.isFinite(d) && d > 0 && d < 50000) totalM += d;
  }
  return totalM >= 200 ? Math.round((totalM / 1000) * 10) / 10 : 0;
}

export function formatDayPlanText(cityName, dayObj) {
  if (!dayObj) return '';
  const lines = [`${cityLabel(cityName)}: ${dayObj.label}`];
  (dayObj.stops || []).forEach((s, i) => {
    const tip = cleanQuickTip(s.quickTip);
    lines.push(`${i + 1}. ${s.time ? `[${s.time}] ` : ''}${s.name}${s.done ? ' ✓' : ''}${tip ? ` - ${tip}` : ''}`);
  });
  return lines.join('\n');
}

export function timeParts(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/(\d{1,2}:\d{2}\s*(?:am|pm)?)(?:\s*[-–]\s*(\d{1,2}:\d{2}\s*(?:am|pm)?))?/i);
  if (!m) return { start: s || 'Flex', end: '', extra: '' };
  const extra = s.replace(m[0], '').replace(/^[\s,·-]+|[\s,·-]+$/g, '');
  return { start: m[1].replace(/\s+/g, ''), end: m[2] ? m[2].replace(/\s+/g, '') : '', extra };
}

export function hopMode(text) {
  const t = String(text || '');
  if (/\b(uber|lyft|cab|taxi|car|drive|driver)\b/i.test(t)) return 'car';
  if (/\bwalk/i.test(t) && !/\b(train|subway|line|exp|lirr|bus|ferry|metro|tram|airtrain)\b/i.test(t)) return 'walk';
  return 'train';
}

export const MODE_WORD = { walk: 'walk', train: 'ride', car: 'drive' };
export const MODE_TITLE = { walk: 'Walk', train: 'Transit', car: 'Drive' };

export function hopParts(raw) {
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

export function ratingValue(text) {
  const m = String(text || '').match(/(\d(?:\.\d)?)/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 && n <= 5 ? n : null;
}

export function starsMeter(value) {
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

export function factIcon(label) {
  const l = String(label || '').toLowerCase();
  if (l.includes('cutoff') || l.includes('heads')) return 'alert';
  if (l.includes('hour')) return 'clock';
  if (l.includes('cost') || l.includes('tax') || l.includes('fee')) return 'ticket';
  if (l.includes('grade')) return 'shield';
  return 'pin';
}

export function cityLabel(name) {
  return String(name || '').replace(/\s*\(Sample\)\s*$/i, '');
}

export function formatClock(mins) {
  const m = ((mins % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export function humanizeMins(mins) {
  if (mins < 60) return `${mins}m`;
  const hr = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${hr}h ${rem}m` : `${hr}h`;
}

export function firstPhotoOfDay(stops, cityName) {
  for (const s of stops) {
    const p = detailsFor(s, cityName).photos[0];
    if (p && p.url) return p;
  }
  return null;
}

const ABBREV_RE = /\b(?:Av|St|Dr|Mr|Mrs|Ms|Jr|Sr|vs|est|approx|No|L|Prof|Santa|Sto|Gral|Gob|F|P)\.$|\b[A-Z]\.$/;

function splitSentencesSafe(text) {
  const s = String(text || '').trim();
  if (!s) return [];
  const out = [];
  let buf = '';
  let depth = 0;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth > 0) depth -= 1;
    buf += ch;
    if (depth === 0 && (ch === '.' || ch === '!' || ch === '?')) {
      const next = s[i + 1] || '';
      const afterNext = s[i + 2] || '';
      const isEnd = i === s.length - 1;
      const followedBySpaceAndCap = next === ' ' && /[A-Z0-9#("']/.test(afterNext);
      if (isEnd || (followedBySpaceAndCap && !ABBREV_RE.test(buf.trim()))) {
        const piece = buf.trim();
        if (piece) out.push(piece);
        buf = '';
        if (next === ' ') i += 1;
      }
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

function splitLabelPrefix(str) {
  const s = String(str || '').trim();
  const m = s.match(/^([A-Z][A-Za-z0-9 &/'()-]{1,32}):\s+(.+)$/);
  if (!m) return { label: '', body: s };
  // Avoid splitting URLs or times like "10:30"
  if (/^\d{1,2}$/.test(m[1]) || /^https?$/i.test(m[1])) return { label: '', body: s };
  return { label: m[1].trim(), body: m[2].trim() };
}

export function parseEditorialBlocks(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;

  // 1. Detect numbered sequence: "1) ... 2) ... 3) ..."
  const numberedMatches = Array.from(text.matchAll(/(?:^|\s)(\d+)\)\s+/g));
  if (numberedMatches.length >= 2 && Number(numberedMatches[0][1]) === 1) {
    const firstIdx = numberedMatches[0].index;
    const intro = text.slice(0, firstIdx).trim().replace(/:\s*$/, '');
    const items = numberedMatches.map((m, i) => {
      const start = m.index + m[0].length;
      const end = i + 1 < numberedMatches.length ? numberedMatches[i + 1].index : text.length;
      const chunk = text.slice(start, end).trim().replace(/;\s*$/, '');
      const { label, body } = splitLabelPrefix(chunk);
      return { num: m[1], label, body };
    }).filter((it) => it.body || it.label);
    if (items.length >= 2) {
      return { kind: 'steps', intro, items };
    }
  }

  // 2. Detect explicit multi-line or "• " bullet format
  const rawLines = text.split(/\r?\n|\s+•\s+/).map((l) => l.replace(/^[-•*]\s+/, '').trim()).filter(Boolean);
  if (rawLines.length >= 2) {
    const firstHasLabel = Boolean(splitLabelPrefix(rawLines[0]).label);
    if (!firstHasLabel && rawLines.length >= 3) {
      return {
        kind: 'editorial',
        lead: rawLines[0],
        bullets: rawLines.slice(1).map(splitLabelPrefix),
      };
    }
    return {
      kind: 'bullets',
      intro: '',
      items: rawLines.map(splitLabelPrefix),
    };
  }

  // 3. Long unbroken paragraph -> punchy editorial lead + scannable bullets
  if (text.length > 210) {
    const sentences = splitSentencesSafe(text);
    if (sentences.length >= 2) {
      return {
        kind: 'editorial',
        lead: sentences[0],
        bullets: sentences.slice(1).map(splitLabelPrefix),
      };
    }
  }

  return { kind: 'prose', text };
}

function splitTopLevelItems(str) {
  const out = [];
  let buf = '';
  let depth = 0;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth > 0) depth -= 1;
    if (depth === 0 && (ch === ';' || ch === ',')) {
      if (buf.trim()) out.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) out.push(buf.trim());
  // Also split trailing " and " or " plus " inside long chunks when not inside parens
  const expanded = [];
  out.forEach((chunk) => {
    const clean = chunk.replace(/^(?:and|plus|or)\s+/i, '').trim();
    if (!clean) return;
    if (!clean.includes('(') && clean.length > 34 && /\s+(?:and|plus)\s+/i.test(clean)) {
      const sub = clean.split(/\s+(?:and|plus)\s+/i).map((x) => x.trim()).filter(Boolean);
      if (sub.length === 2 && sub[0].split(/\s+/).length >= 2 && sub[1].split(/\s+/).length >= 2) {
        expanded.push(sub[0], sub[1]);
        return;
      }
    }
    expanded.push(clean);
  });
  return expanded;
}

const PRICE_INLINE_RE = /\b(?:CLP|ARS|BOB|PEN|USD|SGD)\s*[\d.,]+(?:\s*[-–]\s*[\d.,]+)?|\b(?:US\$|S\$)\s*[\d.,]+(?:\s*[-–]\s*[\d.,]+)?/i;

export function parseOrderItems(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  // Let numbered walks ("1) ... 2) ...") use the numbered editorial step layout
  if (/(?:^|\s)1\)\s+/.test(text) && /(?:^|\s)2\)\s+/.test(text)) return null;

  const sentences = splitSentencesSafe(text);
  if (!sentences.length) return null;

  const dishSentences = [];
  const tipNotes = [];

  sentences.forEach((sent, idx) => {
    const isMetaNote = idx > 0 && /^(?:Worth knowing|Buy |Grab |Pop into|Add |Skip the |If |Ask |Book |Order |Full |Note:|Pair |Keep |Save |Check )/i.test(sent);
    if (isMetaNote) tipNotes.push(sent);
    else if (idx === 0 || (sent.includes(',') && sent.length < 220)) dishSentences.push(sent);
    else tipNotes.push(sent);
  });

  const rawClauses = dishSentences.flatMap((s) => splitTopLevelItems(s.replace(/\.$/, '')));
  if (rawClauses.length < 2 && !tipNotes.length) return null;

  const items = [];
  rawClauses.forEach((clause) => {
    let working = clause.trim();
    if (!working) return;

    // Extract inline skip caveat from parentheses like "(skip the evening stuffed eggplant)"
    const parenSkipM = working.match(/\(\s*(skip\s+[^)]+)\s*\)/i);
    if (parenSkipM) {
      working = working.replace(parenSkipM[0], '').replace(/\s{2,}/g, ' ').trim();
      const skipBody = parenSkipM[1].replace(/^skip\s+(?:the\s+)?/i, '').trim();
      if (skipBody) {
        items.push({ name: skipBody.charAt(0).toUpperCase() + skipBody.slice(1), why: 'Not worth it here', price: '', kind: 'skip' });
      }
    }

    let kind = 'dish';
    if (/^skip\b/i.test(working)) {
      kind = 'skip';
      working = working.replace(/^skip\s+(?:the\s+)?/i, '').trim();
    }

    let price = '';
    const pm = working.match(PRICE_INLINE_RE);
    if (pm) {
      price = pm[0].trim();
      working = working.replace(pm[0], '').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();
    }

    let name = working;
    let why = '';

    // Split "Item: why" or "Item (why)" or "Item for/with why"
    const colonM = working.match(/^([^:]{2,48}):\s+(.+)$/);
    const parenM = !colonM ? working.match(/^([^(]{2,64}?)\s*\(([^)]{3,})\)(.*)$/) : null;
    if (colonM) {
      name = colonM[1].trim();
      why = colonM[2].trim();
    } else if (parenM) {
      name = `${parenM[1].trim()}${parenM[3] ? ` ${parenM[3].trim()}` : ''}`.trim();
      why = parenM[2].trim();
    } else {
      const splitM = working.match(/^(.{3,46}?)\s+(for\s+.+|if\s+.+|so\s+.+|to\s+.+|at\s+.+)$/i);
      if (splitM && splitM[2].length >= 10) {
        name = splitM[1].trim();
        why = splitM[2].trim();
      }
    }

    name = name.replace(/^(?:a|an|the)\s+/i, '').replace(/[,;:.]+$/, '').trim();
    if (!name) return;
    name = name.charAt(0).toUpperCase() + name.slice(1);
    if (why) why = why.charAt(0).toUpperCase() + why.slice(1);

    // Move skip items to the end
    items.push({ name, why, price, kind });
  });

  if (!items.length) return null;
  // Sort dishes first, skips last
  items.sort((a, b) => (a.kind === 'skip' ? 1 : 0) - (b.kind === 'skip' ? 1 : 0));
  return { items, notes: tipNotes };
}


