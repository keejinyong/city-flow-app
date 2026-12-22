/* Smart Add Place modal, Stop Editor modal, Global Trip Search modal, and Settings/Connect modal. */
import { $, h, icon, fill, setText, setHidden } from './dom.js';
import {
  S, ui, hooks, signal, effect, batch, cities, activeCityIdx, city, day, mode,
  hasCoords, stopKey, parseDayDate, parseStartMinutes, splitDayLabel, showToast,
} from './store.js';
import { safeHttpsUrl, cleanQuickTip, cityLabel, dayParts, timeParts, tagIcon, tagTone, plural } from './format.js';
import { extractBundleKey, postMutation, persistPatch, logAltOp } from './sync.js';
import { slotContext } from './timeline.js';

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
export function openAltSearch(stop) {
  const d = day.peek();
  if (!stop || !d) return;
  openPlaceModal({ row: stop.row, name: stop.name.split(':')[0], time: stop.time, dayLabel: d.label });
}

export function openPlaceModal(altFor) {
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
      ? `Google search near ${cityLabel(c.name)}`
      : `OpenStreetMap search near ${cityLabel(c.name)} (add a Google key in Settings for ratings and photos).`,
  });
  hooks.actions.openModal('place');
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
  patchPlace({ picked: i, phase: 'planning', note: `Checking ${r.name}…`, details: null, plan: null });
  try {
    const details = await PlaceLookup.details(r);
    if (place.peek().altFor) {
      patchPlace({ phase: 'planned', details, plan: { options: [], alt: true }, choice: 0, note: `Details from ${details.source}` });
    } else {
      const profile = PlacePlanner.profileForTypes(details.types);
      const plan = PlacePlanner.planPlacement(c.days || [], { lat: details.lat, lng: details.lng, hours: details.hours, profile }, new Date());
      patchPlace({ phase: 'planned', details, plan, choice: 0, note: `Details from ${details.source}` });
    }
    requestAnimationFrame(() => {
      const planEl = $('place-plan');
      if (planEl && !planEl.hidden) {
        planEl.scrollIntoView({ behavior: S.reducedMotion.peek() ? 'auto' : 'smooth', block: 'nearest' });
      }
    });
  } catch (err) {
    patchPlace({ phase: 'results', note: `Could not load details: ${err.message || err}` });
  }
}

export function viewPlaceModal() {
  const resultsEl = $('place-results');
  effect(() => {
    const st = place();
    setText($('place-source-note'), st.note);
    if (st.phase === 'searching') {
      fill(resultsEl, h('li', { class: 'place-status' }, h('span', { class: 'spinner' }), 'Searching…'));
    } else if (st.phase === 'empty') {
      fill(resultsEl, h('li', { class: 'place-status' }, 'No match. Try adding a street name or neighborhood.'));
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
    setText($('place-modal-title'), alt ? 'Add a backup' : 'Add a place');
    setText($('place-modal-sub'), alt ? `Backup for ${alt.name} at ${timeParts(alt.time).start}.` : 'Search for a spot and pick the best day and time for it.');
    setText($('place-plan-eyebrow'), alt ? 'How it compares' : 'Suggested slots');
    setText(addBtn, alt ? 'Save backup' : 'Add to plan');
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
        chips.length ? null : h('li', { class: 'muted' }, icon('swap'), 'Saved under this stop as a backup.'));
      addBtn.disabled = st.adding || !target;
      return;
    }
    const opts = st.plan.options || [];
    if (!opts.length) {
      fill($('place-options'));
      fill(reasons, h('li', { class: 'tone-err' }, icon('alert'), 'No open slot left on the remaining days.'),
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
      mode.peek() === 'demo' ? h('li', { class: 'muted' }, icon('lock'), 'Sample trip: saved in this browser only.') : null);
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
      hooks.actions.closeModal();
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
      ui.dayPickedByUser = true;
      S.dayIdx.set(Math.max(0, ((city.peek() || c).days || []).findIndex((d) => d.label === o.dayLabel)));
      S.filter.set('All');
      hooks.actions.closeModal();
    });
    showToast(`Added ${st.details.name} · ${splitDayLabel(o.dayLabel).shortLabel} ${o.time}`);
  } catch (err) {
    patchPlace({ adding: false });
    showToast(`Could not add: ${err.message || err}`);
  }
}

export function wirePlaceModal() {
  $('place-search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    runPlaceSearch();
  });
  $('close-place-modal').addEventListener('click', hooks.actions.closeModal);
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

export function openStopModal(c, d, stop) {
  if (!c) {
    showToast('Load or select a city first', 'info');
    return;
  }
  ui.editing = { city: c, stop: stop || null };
  ui.deleteArmed = false;
  fill($('day-options'), ...(c.days || []).map((dd) => h('option', { value: dd.label })));
  const dayField = $('field-day');
  $('field-city').value = c.name;
  dayField.value = d ? d.label : (c.days[0] && c.days[0].label) || 'Day 1';
  dayField.readOnly = Boolean(stop && S.config.peek().apiUrl && !S.previewMode.peek());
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
  hooks.actions.openModal('stop');
}

export function closeStopModal() {
  hooks.actions.closeModal();
  ui.editing = null;
  ui.deleteArmed = false;
}

/* =====================================================================
 * Settings and sharing (form inputs mirrored into signals)
 * ===================================================================== */

export const connForm = { bundleKey: signal(''), apiUrl: signal(''), accessKey: signal('') };

export function viewConnectModal() {
  effect(() => {
    const key = extractBundleKey(connForm.bundleKey());
    const valid = Boolean(key);
    setHidden($('copy-magic-link-btn'), !valid);
    setHidden($('reset-bundle-local-btn'), !S.bundleKey());
    const preview = $('magic-preview');
    setText(preview, valid ? 'Trip link ready. Tap Copy trip link to share.' : '');
    setHidden(preview, !valid);
  });
  effect(() => {
    const apiUrl = safeHttpsUrl(connForm.apiUrl());
    const key = connForm.accessKey();
    if (apiUrl) setText($('share-preview'), `Sheet connected${key ? ' (passcode included)' : ''}`);
    setHidden($('share-box'), !apiUrl);
  });
  effect(() => {
    const m = mode();
    setHidden($('reset-demo-btn'), m !== 'demo');
    setHidden($('use-demo-btn'), m === 'demo');
    setHidden($('disconnect-btn'), m === 'demo');
  });
}

export function openConnectModal() {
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
  hooks.actions.openModal('connect');
}

export async function copyTextSafe(text) {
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

/* =====================================================================
 * Global Trip Search (all cities, days, stops, alternatives, skips)
 * ===================================================================== */

const searchQuery = signal('');
const QUICK_SEARCHES = ['Coffee', 'Food', 'Laundry', 'Sunset', 'Cash', 'Bus', 'Must'];

function foldText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function buildSnippet(text, tokens) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const folded = foldText(clean);
  let hit = -1;
  for (const tok of tokens) {
    const idx = folded.indexOf(tok);
    if (idx >= 0 && (hit < 0 || idx < hit)) hit = idx;
  }
  if (hit < 0 || clean.length <= 110) return clean.slice(0, 120);
  const start = Math.max(0, hit - 32);
  const slice = clean.slice(start, start + 115).trim();
  return `${start > 0 ? '…' : ''}${slice}${start + 115 < clean.length ? '…' : ''}`;
}

function searchTripItems(allCities, rawQuery, curCityIdx) {
  const tokens = foldText(rawQuery).split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const results = [];

  allCities.forEach((c, cIdx) => {
    const cLabel = cityLabel(c.name);
    const cFold = foldText(cLabel);
    const inCurrentCity = cIdx === curCityIdx;

    (c.days || []).forEach((d, dIdx) => {
      const dp = dayParts(d.label, dIdx);
      const dFold = foldText(dp.shortLabel);
      (d.stops || []).forEach((stop) => {
        const nameFold = foldText(stop.name);
        const tagFold = foldText(stop.tag);
        const tierFold = foldText(stop.tier);
        const tipFold = foldText(stop.quickTip);
        const notesFold = foldText(stop.fullNotes);
        const haystack = `${cFold} ${dFold} ${nameFold} ${tagFold} ${tierFold} ${tipFold} ${notesFold}`;
        if (!tokens.every((tok) => haystack.includes(tok))) return;

        let score = inCurrentCity ? 15 : 0;
        let matchWhere = '';
        tokens.forEach((tok) => {
          if (nameFold.startsWith(tok)) score += 60;
          else if (nameFold.includes(tok)) score += 40;
          else if (tagFold.includes(tok) || tierFold.includes(tok)) score += 20;
          else if (tipFold.includes(tok)) score += 16;
          else if (cFold.includes(tok) || dFold.includes(tok)) score += 10;
          else score += 6;
        });
        if (!tokens.some((tok) => nameFold.includes(tok) || tipFold.includes(tok)) && notesFold) {
          matchWhere = buildSnippet(stop.fullNotes, tokens);
        }
        results.push({
          kind: 'stop',
          score,
          cityIdx: cIdx,
          dayIdx: dIdx,
          cityName: cLabel,
          dayShort: dp.shortLabel,
          time: timeParts(stop.time).start,
          name: stop.name,
          tag: stop.tag || '',
          done: Boolean(stop.done),
          tip: cleanQuickTip(stop.quickTip) || matchWhere,
          key: stopKey(c.name, d.label, stop),
        });
      });
    });

    (c.skips || []).forEach((sk) => {
      const nameFold = foldText(sk.name);
      const reasonFold = foldText(sk.reason);
      const haystack = `${cFold} skip ${nameFold} ${reasonFold}`;
      if (!tokens.every((tok) => haystack.includes(tok))) return;
      results.push({
        kind: 'skip',
        score: (inCurrentCity ? 10 : 0) + (tokens.some((tok) => nameFold.includes(tok)) ? 14 : 4),
        cityIdx: cIdx,
        dayIdx: 0,
        cityName: cLabel,
        dayShort: 'Skipped / trap',
        time: '',
        name: sk.name,
        tag: 'Skip',
        done: false,
        tip: sk.reason || '',
        key: '',
      });
    });
  });

  results.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.cityIdx - b.cityIdx || a.dayIdx - b.dayIdx));
  return results;
}

export function openSearchModal(initialQuery) {
  const q = typeof initialQuery === 'string' ? initialQuery : '';
  searchQuery.set(q);
  const input = $('trip-search-input');
  if (input) input.value = q;
  hooks.actions.openModal('search');
  setTimeout(() => {
    if (input) input.focus();
  }, 80);
}

export function viewSearchModal() {
  const chipsEl = $('search-quick-chips');
  const statusEl = $('search-status');
  const listEl = $('search-results');
  const clearBtn = $('trip-search-clear');
  if (!listEl) return;

  effect(() => {
    const q = searchQuery();
    const allCities = cities();
    const curIdx = activeCityIdx();
    const trimmed = q.trim();
    if (clearBtn) setHidden(clearBtn, !q);

    if (chipsEl) {
      fill(chipsEl, ...QUICK_SEARCHES.map((term) =>
        h('button', {
          class: `search-quick-chip${foldText(trimmed) === foldText(term) ? ' active' : ''}`,
          type: 'button',
          onClick: () => {
            searchQuery.set(term);
            const input = $('trip-search-input');
            if (input) {
              input.value = term;
              input.focus();
            }
          },
        }, term)));
    }

    const totalStops = allCities.reduce((sum, cc) => sum + (cc.days || []).reduce((n, dd) => n + (dd.stops || []).length, 0), 0);
    if (!trimmed) {
      setText(statusEl, allCities.length > 1
        ? `${plural(totalStops, 'stop')} across ${plural(allCities.length, 'city')}.`
        : `${plural(totalStops, 'stop')} in this city.`);
      fill(listEl);
      return;
    }

    const matches = searchTripItems(allCities, trimmed, curIdx);
    if (!matches.length) {
      setText(statusEl, `No matches for "${trimmed}".`);
      fill(listEl, h('li', { class: 'place-status' }, 'Try a shorter word, a city name, or a tag like Coffee or Food.'));
      return;
    }

    const shown = matches.slice(0, 40);
    setText(statusEl, matches.length > shown.length
      ? `Showing top ${shown.length} of ${matches.length} matches`
      : (matches.length === 1 ? '1 match' : `${matches.length} matches`));

    const tokens = trimmed.split(/\s+/).filter((tk) => tk.length >= 2);
    const hl = (text) => {
      const s = String(text || '');
      if (!tokens.length || !s) return [s];
      const escaped = tokens.map((tk) => tk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const re = new RegExp(`(${escaped.join('|')})`, 'gi');
      return s.split(re).filter(Boolean).map((part) =>
        re.test(part) ? h('mark', { class: 'search-hl' }, part) : part
      );
    };

    fill(listEl, ...shown.map((item) =>
      h('li', {},
        h('button', {
          class: `search-result${item.kind === 'skip' ? ' is-skip' : ''}${item.done ? ' is-done' : ''}`,
          type: 'button',
          onClick: () => {
            if (item.kind === 'skip') {
              hooks.actions.selectCity(item.cityIdx);
              hooks.actions.closeModal();
              hooks.actions.setTab('info');
            } else {
              hooks.actions.jumpToStop(item.cityIdx, item.dayIdx, item.key);
            }
          },
        },
        h('span', { class: `search-result-icon tone-${tagTone(item.tag)}` }, icon(item.kind === 'skip' ? 'ban' : tagIcon(item.tag))),
        h('span', { class: 'search-result-body' },
          h('span', { class: 'search-result-meta' },
            h('strong', {}, item.cityName),
            item.dayShort ? ` · ${item.dayShort}` : '',
            item.time ? ` · ${item.time}` : ''),
          h('span', { class: 'search-result-name' }, ...hl(item.name)),
          item.tip ? h('span', { class: 'search-result-tip' }, ...hl(item.tip)) : null),
        icon('chevron-right', 'place-result-chevron')))));
  });
}

export function wireSearchModal() {
  const closeBtn = $('close-search-modal');
  const input = $('trip-search-input');
  const clearBtn = $('trip-search-clear');
  if (closeBtn) closeBtn.addEventListener('click', hooks.actions.closeModal);
  if (input) {
    input.addEventListener('input', (e) => searchQuery.set(e.target.value));
  }
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      searchQuery.set('');
      if (input) {
        input.value = '';
        input.focus();
      }
    });
  }
}
