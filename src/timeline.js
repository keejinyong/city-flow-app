/* Reactive views: theme, topbar, day strip, hero, timeline, drag-reorder, info, modals, toast. */
import {
  $, h, icon, fill, setText, setHidden, setAttr, externalLink,
  reconcile, buildPhotoGallery,
} from './dom.js';
import {
  THEME_KEY, S, ui, hooks, effect, batch, untrack, markEntering,
  cities, activeCityIdx, city, activeDayIdx, day, dayStops,
  chips, activeFilter, shownStops, mode, isDark, today, live,
  hasCoords, keyFor, stopKey, labelIsToday, stopWindow,
  isDaySortedByTime, parseDayDate, parseStartMinutes, splitDayLabel,
} from './store.js';
import {
  safeHttpsUrl, buildGoogleMapsUrl, buildAppleMapsUrl, buildGoogleDirectionsUrl, placeUrl,
  distanceMeters, formatDistance, cleanQuickTip, parseStructuredPlaceDetails, detailsFor,
  getDayPeriod, dayTimeSpan, dayParts, tagIcon, tagTone, tierClass,
  timeParts, hopMode, hopParts, MODE_WORD, MODE_TITLE, ratingValue, starsMeter, factIcon, cityLabel,
  formatClock, plural, humanizeMins, HERO_MOODS, firstPhotoOfDay,
} from './format.js';
import { buildWeatherCitiesUrl, buildMagicLinkUrl, buildPartnerShareUrl, isStandalonePwa } from './sync.js';

export function viewTheme() {
  effect(() => {
    const choice = S.theme();
    const dark = isDark();
    const root = document.documentElement;
    setAttr(root, 'data-theme', dark ? 'dark' : 'light');
    setAttr($('theme-color-meta'), 'content', dark ? '#0B1411' : '#F1EEE6');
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

export function viewTopbar() {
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
    setText(badge, m === 'sheet' ? 'Live' : m === 'bundle' ? 'Private' : m === 'preview' ? 'Preview' : 'Demo');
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
        const btn = h('button', { class: 'city-option', type: 'button', role: 'option', onClick: () => hooks.actions.selectCity(x.idx) },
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

export function viewSync() {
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

export function viewDayStrip() {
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
        const node = h('button', { class: 'day-tile', type: 'button', role: 'tab', onClick: () => hooks.actions.selectDay(x.idx) },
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

export function viewHero() {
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
    liveEl.onclick = target ? () => hooks.actions.openStop(target.key) : null;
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

export function viewAlert() {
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

export function viewFilters() {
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
        const node = h('button', { class: `chip tone-${chipName === 'Must-See' ? 'must' : tagTone(chipName)}`, type: 'button', onClick: () => hooks.actions.setFilter(chipName) },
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

export function stopSignature(stop) {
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
      ? h('button', { class: 'qa', type: 'button', onClick: () => hooks.actions.focusStop(stop) }, h('span', { class: 'qa-icon' }, icon('map')), h('span', { class: 'qa-label' }, 'On map'))
      : h('button', { class: 'qa', type: 'button', onClick: () => hooks.openStopModal(city.peek(), day.peek(), stop) }, h('span', { class: 'qa-icon' }, icon('pencil')), h('span', { class: 'qa-label' }, 'Edit'))));
  parts.push(buildAlternatives(p, details));
  parts.push(h('div', { class: 'card-foot' },
    h('button', { class: 'text-btn', type: 'button', onClick: () => hooks.openStopModal(city.peek(), day.peek(), stop) }, icon('pencil'), 'Edit stop'),
    canReorder && dayCount > 1 ? h('span', { class: 'foot-hint' }, icon('grip'), 'Drag the handle to reorder') : null));

  return parts;
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function slotContext(p) {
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
    return h('button', { class: 'alts-empty', type: 'button', onClick: () => hooks.openAltSearch(stop) },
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
      h('button', { class: 'text-btn alts-add', type: 'button', onClick: () => hooks.openAltSearch(stop) }, icon('plus'), 'Add')),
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
    h('button', { class: 'alt-swap', type: 'button', 'aria-label': `Swap in ${alt.name}`, onClick: () => hooks.actions.swapAlternative(stop, alt.index) },
      icon('swap'), h('span', {}, 'Swap')),
    r.chips.length || r.beatsCurrent
      ? h('div', { class: 'alt-chips' },
        r.beatsCurrent ? h('span', { class: 'alt-chip alt-flag' }, icon('sparkle'), 'Better fit') : null,
        r.chips.map((chip) => h('span', { class: `alt-chip${chip.tone ? ` tone-${chip.tone}` : ''}` }, chip.text)))
      : null,
    h('div', { class: 'alt-links' },
      externalLink('alt-link', buildGoogleDirectionsUrl(null, alt, cityName, ''), [icon('directions'), 'Directions']),
      externalLink('alt-link', placeUrl(alt, cityName), [icon('pin'), 'Google']),
      h('button', { class: 'alt-link is-quiet', type: 'button', onClick: () => hooks.actions.removeAlternative(stop, alt.index) }, icon('x'), 'Remove')));
}

// Open the card if needed, then bring its ranked alternatives into view.
function showAlternatives(rec) {
  const wasOpen = rec.props.expanded;
  if (!wasOpen) hooks.actions.toggleStop(rec.node.dataset.key);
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
    hooks.actions.focusStop(rec.props.stop);
  } });
  const timeCol = h('div', { class: 'tl-time' });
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
    hooks.actions.reorderStop(pr.stop, pr.dayIdx + (e.key === 'ArrowUp' ? -1 : 1));
    requestAnimationFrame(() => handle.focus());
  });
  const head = h('div', { class: 'stop-head', role: 'button', tabindex: '0' },
    h('div', { class: 'stop-head-text' }, eyebrow, name, tip, meta), thumb,
    h('div', { class: 'stop-side' }, icon('chevron-down', 'stop-chevron'), handle));
  const toggle = () => hooks.actions.toggleStop(key);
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
  const node = h('li', { class: 'tl-item', dataset: { key } }, timeCol, h('div', { class: 'tl-rail' }, nodeBtn), card);
  Object.assign(rec, { node, nodeBtn, timeCol, eyebrow, name, tip, meta, thumb, head, body, card, handle });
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
    // Times sit in their own column so the stop name gets the full first line.
    fill(rec.timeCol,
      h('span', { class: 'stop-time' }, t.start),
      t.end ? h('span', { class: 'stop-time-end' }, t.end) : null);
    const eyebrowParts = [];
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
    if (details.subStops.length) metaParts.push(h('span', { class: 'meta-muted' }, `${details.subStops.length} places`));
    if (details.alternatives.length) {
      const label = plural(details.alternatives.length, 'alternative');
      const pill = h('button', { class: 'meta-alts', type: 'button', 'aria-label': `Show ${label}`, title: label }, icon('swap'), String(details.alternatives.length));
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
  rec.eyebrow.classList.toggle('is-empty', !rec.eyebrow.textContent.trim());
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
  const line = h('button', { class: 'hop-line', type: 'button', 'aria-expanded': 'false' });
  const desc = h('p', { class: 'hop-desc' });
  const more = h('div', { class: 'hop-more' }, desc);
  const node = h('li', { class: 'tl-hop' }, h('span', { class: 'tl-time' }), h('span', { class: 'hop-icon' }), h('div', { class: 'hop-body' }, line, more));
  line.addEventListener('click', () => {
    if (!node.classList.contains('has-more')) return;
    const open = node.classList.toggle('is-open');
    line.setAttribute('aria-expanded', String(open));
  });
  markEntering(node, index);
  return { node, line, desc, more, sig: '' };
}

function updateHopRow(rec, item) {
  const sig = [item.text, item.cityName, item.from ? stopSignature(item.from) : '', item.to ? stopSignature(item.to) : ''].join('|');
  if (rec.sig === sig) return;
  rec.sig = sig;
  const hp = hopParts(item.text);
  const open = rec.node.classList.contains('is-open');
  const dir = buildGoogleDirectionsUrl(item.from, item.to, item.cityName, item.text);
  rec.node.className = `tl-hop mode-${hp.mode}` + (open ? ' is-open' : '') + (hp.desc || dir ? ' has-more' : '');
  fill(rec.node.children[1], icon(hp.mode));
  const dist = formatDistance(distanceMeters(item.from, item.to));
  fill(rec.line,
    h('span', { class: 'hop-pill' }, hp.duration ? h('strong', {}, hp.duration) : null, h('span', {}, hp.duration ? MODE_WORD[hp.mode] : MODE_TITLE[hp.mode])),
    dist ? h('span', { class: 'hop-dist' }, dist) : null,
    hp.desc || dir ? icon('chevron-down', 'hop-chevron') : null);
  rec.line.setAttribute('aria-label', `${rec.line.textContent.trim()}${item.to ? ` to ${item.to.name}` : ''}. Show route`);
  setText(rec.desc, hp.desc);
  setHidden(rec.desc, !hp.desc);
  const oldLink = rec.more.querySelector('.hop-dir');
  if (oldLink) oldLink.remove();
  if (dir) {
    const link = externalLink('hop-dir', dir, [icon('directions'), h('span', {}, item.to ? `Directions to ${item.to.name.split(':')[0]}` : 'Directions')]);
    rec.more.appendChild(link);
  }
}

/* ---------- Drag to reorder ----------
 * The handle on each card starts a drag at once (it has touch-action:none,
 * so the page itself still scrolls normally). While dragging, the list folds
 * to cards only, the card follows the finger and the others slide apart to
 * show where it will land. Dropping commits through hooks.actions.reorderStop.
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
    if (d.to !== d.from) hooks.actions.reorderStop(d.rec.props.stop, d.to);
    const top0 = anchor.getBoundingClientRect().top;
    document.body.classList.remove('is-reordering');
    window.scrollBy(0, anchor.getBoundingClientRect().top - top0);
    requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('drag-settle')));
  };
  if (S.reducedMotion.peek()) settle();
  else setTimeout(settle, 200);
}


export function viewTimeline() {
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
        const node = h('li', { class: 'tl-period', 'aria-hidden': 'true' }, h('span', { class: 'tl-period-label' }, r.period), h('span', { class: 'tl-period-rule' }));
        markEntering(node, index);
        return { node };
      },
      (rec, r) => {
        if (r.type === 'stop') updateStopRow(rec, r);
        else if (r.type === 'hop') updateHopRow(rec, r);
        else if (r.type === 'now') setText(rec.node.firstChild, formatClock(r.mins));
      }
    );
  });
}

/* ---------- Trip / info pane ---------- */

export function viewInfo() {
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
          hooks.actions.selectDay(x.idx);
          hooks.actions.setTab('plan');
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
    } else if (m === 'preview') {
      setText(detail, 'You are looking at an unencrypted preview itinerary. Changes stay in this browser tab and do not touch your saved trip or Google Sheet.');
      label(connectBtn, 'Preview & settings');
      setHidden(shareBtn, true);
      setHidden(wa, true);
    } else {
      setText(
        detail,
        isStandalonePwa()
          ? 'This Home Screen app has its own storage. Tap Unlock private trip below and paste your magic link (or re-add from Safari after unlocking).'
          : 'You are looking at a sample Tokyo itinerary saved in this browser. Open your magic link or paste the link or passkey in Settings to see your private trip.'
      );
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

export function viewTabs() {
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

export const MODALS = { stop: 'stop-modal-backdrop', place: 'place-modal-backdrop', connect: 'connect-modal-backdrop' };

export function viewModals() {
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
        if (e.key === 'Escape') hooks.actions.closeModal();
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

export function viewToast() {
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
