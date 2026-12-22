/* Reactive views: theme, topbar, day strip, hero, timeline, drag-reorder, info, modals, toast. */
import {
  $, h, icon, fill, setText, setHidden, setAttr, externalLink,
  reconcile, buildPhotoGallery,
} from './dom.js';
import {
  THEME_KEY, S, ui, hooks, effect, batch, untrack, markEntering, showToast, haptic,
  toggleCheckpointLog, clearCheckpointLogs,
  cities, activeCityIdx, city, activeDayIdx, day, dayStops,
  chips, activeFilter, shownStops, mode, isDark, today, live,
  cityGroups, sameDayPeers, nextStep, prevStep,
  hasCoords, keyFor, stopKey, labelIsToday, stopWindow,
  isDaySortedByTime, parseDayDate, parseStartMinutes, splitDayLabel,
} from './store.js';
import {
  safeHttpsUrl, buildGoogleMapsUrl, buildAppleMapsUrl, buildGoogleDirectionsUrl, placeUrl,
  buildOrganicMapsPinUrl, buildOrganicMapsMultiPinUrl, buildOrganicMapsWalkUrl, buildCheckpointsGpx,
  distanceMeters, formatDistance, cleanQuickTip, parseStructuredPlaceDetails, detailsFor,
  getDayPeriod, dayTimeSpan, dayParts, tagIcon, tagTone, tierClass, extractQuickBadges,
  stopDurationLabel, extractPhones, dayMappedKm, formatDayPlanText,
  timeParts, hopMode, hopParts, MODE_WORD, MODE_TITLE, ratingValue, starsMeter, factIcon, cityLabel,
  formatClock, plural, humanizeMins, firstPhotoOfDay, parseEditorialBlocks, computeHikeLegs, parseOrderItems,
} from './format.js';
import { buildWeatherCitiesUrl, buildMagicLinkUrl, buildPartnerShareUrl, isStandalonePwa } from './sync.js';

function cityStatusBadge(item) {
  if (!item) return null;
  if (item.status === 'today') return { text: 'Today', tone: 'now' };
  if (item.status === 'active') return { text: 'Now', tone: 'now' };
  if (item.status === 'upcoming') {
    if (item.daysUntilStart === 1) return { text: 'Tomorrow', tone: 'soon' };
    if (typeof item.daysUntilStart === 'number' && item.daysUntilStart > 1) {
      return { text: `In ${item.daysUntilStart}d`, tone: 'upcoming' };
    }
  }
  if (item.status === 'past') return { text: 'Past', tone: 'past' };
  return null;
}

function compactDateRange(raw) {
  return String(raw || '')
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .replace(/\b20\d{2}\b/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s*[-–]\s*/g, '–')
    .trim();
}

function cityMetaLine(c) {
  const days = c.days || [];
  const allStops = days.flatMap((d) => d.stops || []);
  const done = allStops.filter((s) => s.done).length;
  const counts = done > 0
    ? `${plural(days.length, 'day')} · ${done}/${allStops.length} done`
    : `${plural(days.length, 'day')} · ${plural(allStops.length, 'stop')}`;
  return [compactDateRange(c.dateRange), counts].filter(Boolean).join(' · ');
}

export function viewTheme() {
  effect(() => {
    const choice = S.theme();
    const dark = isDark();
    const root = document.documentElement;
    setAttr(root, 'data-theme', dark ? 'dark' : 'light');
    setAttr($('color-scheme-meta'), 'content', choice === 'light' || choice === 'dark' ? choice : 'light dark');
    setAttr($('theme-color-meta'), 'content', dark ? '#0E0E0D' : '#F6F4EF');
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

  window.addEventListener('storage', (e) => {
    if (e.key !== THEME_KEY) return;
    const v = e.newValue;
    S.theme.set(v === 'light' || v === 'dark' ? v : 'auto');
  });
}

export function viewTopbar() {
  const title = $('brand-title');
  const eyebrow = $('trip-eyebrow');
  const badge = $('mode-badge');
  const switchBtn = $('city-switch');
  const menu = $('city-menu');
  const backdrop = $('city-menu-backdrop');
  let wasOpen = false;

  effect(() => {
    const list = cities();
    const c = city();
    const m = mode();
    setText(title, c ? cityLabel(c.name) : 'City Flow');
    document.title = c ? `${cityLabel(c.name)} · City Flow` : 'City Flow';
    setText(eyebrow, c && c.dateRange ? compactDateRange(c.dateRange) : list.length > 1 ? `${list.length} cities` : '');
    setText(badge, m === 'sheet' ? 'Live' : m === 'bundle' ? 'Private' : m === 'preview' ? 'Preview' : 'Demo');
    badge.className = 'mode-badge ' + m;
    switchBtn.classList.toggle('is-multi', list.length > 1);
    setAttr(switchBtn, 'aria-disabled', list.length > 1 ? null : 'true');
  });

  effect(() => {
    const open = S.cityMenuOpen();
    menu.dataset.open = String(open);
    if (open) menu.removeAttribute('inert');
    else menu.setAttribute('inert', '');
    if (backdrop) backdrop.dataset.open = String(open);
    document.body.classList.toggle('has-city-menu', open);
    switchBtn.setAttribute('aria-expanded', String(open));
    if (!open) {
      if (wasOpen) {
        wasOpen = false;
        try {
          switchBtn.focus({ preventScroll: true });
        } catch (_err) {
          // Focus restore is best effort
        }
      }
      return undefined;
    }
    wasOpen = true;

    const active = activeCityIdx();
    const activeDay = activeDayIdx();
    const groups = cityGroups();
    const def = groups.defaultTarget;
    const awayFromDefault = Boolean(def && def.hasCurrentTarget && (active !== def.cityIdx || activeDay !== def.dayIdx));

    const buildCityBtn = (item) => {
      const status = cityStatusBadge(item);
      const isSelected = item.idx === active;
      return h('button', {
        class: `city-option${isSelected ? ' active' : ''}${item.status === 'past' ? ' is-past' : ''}${item.status === 'today' || item.status === 'active' ? ' is-now' : ''}`,
        type: 'button',
        role: 'option',
        'aria-selected': String(isSelected),
        onClick: () => hooks.actions.selectCity(item.idx),
      },
      h('span', { class: 'city-option-top' },
        h('span', { class: 'city-option-name' }, cityLabel(item.city.name)),
        status ? h('span', { class: `city-status tone-${status.tone}` }, status.text) : null),
      h('span', { class: 'city-option-meta' }, cityMetaLine(item.city)),
      icon('check', 'city-option-check'));
    };

    const children = [
      h('div', { class: 'city-menu-grabber', 'aria-hidden': 'true' }),
      h('div', { class: 'city-menu-head' },
        h('span', { class: 'city-menu-title' }, `Cities (${cities().length})`),
        awayFromDefault
          ? h('button', { class: 'city-menu-today', type: 'button', onClick: () => hooks.actions.jumpToToday() },
            h('span', { class: 'today-jump-dot', 'aria-hidden': 'true' }),
            def.isToday ? 'Jump to today' : 'Jump to next')
          : null,
        h('button', { class: 'icon-btn round city-menu-close', type: 'button', 'aria-label': 'Close city list', onClick: () => S.cityMenuOpen.set(false) }, icon('x'))),
    ];

    const scrollKids = [];
    if (groups.currentAndUpcoming.length) {
      if (groups.past.length) scrollKids.push(h('div', { class: 'city-group-label', role: 'presentation' }, 'Now and coming up'));
      groups.currentAndUpcoming.forEach((item) => scrollKids.push(buildCityBtn(item)));
    }
    if (groups.past.length) {
      scrollKids.push(h('div', { class: 'city-group-label is-past', role: 'presentation' }, 'Earlier on this trip'));
      groups.past.forEach((item) => scrollKids.push(buildCityBtn(item)));
    }
    children.push(h('div', { class: 'city-menu-scroll', role: 'listbox', 'aria-label': 'Cities' }, ...scrollKids));
    fill(menu, ...children);

    if (S.wide.peek()) {
      const r = switchBtn.getBoundingClientRect();
      menu.style.top = `${Math.round(r.bottom + 8)}px`;
      menu.style.left = `${Math.max(12, Math.round(r.left - 6))}px`;
    } else {
      menu.style.top = '';
      menu.style.left = '';
    }

    requestAnimationFrame(() => {
      const activeEl = menu.querySelector('.city-option.active');
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest' });
        activeEl.focus({ preventScroll: true });
      }
    });

    const onDoc = (e) => {
      if (!menu.contains(e.target) && !switchBtn.contains(e.target)) S.cityMenuOpen.set(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        S.cityMenuOpen.set(false);
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        const opts = Array.from(menu.querySelectorAll('.city-option'));
        if (!opts.length) return;
        e.preventDefault();
        const cur = opts.indexOf(document.activeElement);
        let next = 0;
        if (e.key === 'ArrowDown') next = cur >= 0 ? (cur + 1) % opts.length : 0;
        else if (e.key === 'ArrowUp') next = cur >= 0 ? (cur - 1 + opts.length) % opts.length : opts.length - 1;
        else if (e.key === 'End') next = opts.length - 1;
        opts[next].focus();
      }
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
  const todayBtn = $('today-jump-btn');

  effect(() => {
    const groups = cityGroups();
    const def = groups && groups.defaultTarget;
    const cIdx = activeCityIdx();
    const dIdx = activeDayIdx();
    const show = Boolean(def && def.hasCurrentTarget && (cIdx !== def.cityIdx || dIdx !== def.dayIdx));
    if (todayBtn) {
      setHidden(todayBtn, !show);
      if (show) {
        const labelSpan = todayBtn.querySelector('span:last-child');
        setText(labelSpan, def.isToday ? 'Today' : 'Up next');
        const targetCity = cities()[def.cityIdx];
        todayBtn.title = targetCity ? `Jump to ${cityLabel(targetCity.name)}` : 'Jump to today';
      }
    }
  });

  effect(() => {
    const c = city();
    const days = (c && c.days) || [];
    const active = activeDayIdx();
    const t = today();
    const partsList = days.map((d, idx) => dayParts(d.label, idx));
    const distinctMonths = new Set(partsList.map((p) => p.month).filter(Boolean));
    const multiMonth = distinctMonths.size > 1;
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
        const p = partsList[x.idx];
        const prevMonth = x.idx > 0 ? partsList[x.idx - 1].month : '';
        const showMonth = Boolean(p.month && (multiMonth ? (x.idx === 0 || p.month !== prevMonth) : x.idx === 0));
        const isToday = labelIsToday(x.d.label, t, c);
        const hasHike = (x.d.stops || []).some((s) =>
          /^(hike|trail)$/i.test(String(s.tag || '')) || Boolean(detailsFor(s, c.name).rainTimeline)
        );
        setText(rec.node.children[0], isToday ? 'Today' : p.weekday);
        setText(rec.node.children[1], p.dateNum);
        setText(rec.node.children[2], p.month || '');
        rec.node.classList.toggle('has-month', showMonth);
        rec.node.classList.toggle('has-hike', hasHike);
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
  const peersEl = $('hero-peers');
  const progressWrap = $('hero-progress');
  const progressBar = $('hero-progress-bar');
  const progressLabel = $('hero-progress-label');
  let currentPhoto = '';

  effect(() => {
    const c = city();
    const d = day();
    const idx = activeDayIdx();
    const stops = dayStops();
    const total = c && c.days ? c.days.length : 0;
    if (!c || !d) {
      setText(eyebrow, c ? cityLabel(c.name) : 'City Flow');
      setText(title, c ? 'No days planned yet' : 'No trip loaded');
      fill(stats);
      if (peersEl) setHidden(peersEl, true);
      if (progressWrap) setHidden(progressWrap, true);
      if (progressLabel) setHidden(progressLabel, true);
      return;
    }
    const p = dayParts(d.label, idx);
    const datePart = /^day\s*\d+$/i.test(p.shortLabel) ? '' : p.shortLabel;
    setText(eyebrow, [`Day ${idx + 1} of ${total}`, datePart].filter(Boolean).join(' · '));
    setText(title, p.subtitle || p.shortLabel || cityLabel(c.name));

    const mustCount = stops.filter((s) => s.tier === '#1 Must').length;
    const cutoffCount = stops.filter((s) => s.tier === 'Cutoff').length;
    const doneCount = stops.filter((s) => s.done).length;
    const pct = stops.length ? Math.round((doneCount / stops.length) * 100) : 0;
    if (progressWrap && progressBar) {
      setHidden(progressWrap, !stops.length);
      progressBar.style.width = `${pct}%`;
    }
    if (progressLabel) {
      setHidden(progressLabel, !stops.length);
      setText(progressLabel, stops.length ? `${doneCount}/${stops.length} done` : '');
    }

    const chipsOut = [h('span', { class: 'hero-chip' }, icon('clock'), dayTimeSpan(stops).replace(' - ', '–'))];
    chipsOut.push(h('span', { class: 'hero-chip' }, icon('pin'), plural(stops.length, 'stop')));
    const km = dayMappedKm(stops);
    if (km) chipsOut.push(h('span', { class: 'hero-chip' }, icon('route'), `~${km} km`));
    if (mustCount) chipsOut.push(h('span', { class: 'hero-chip must' }, icon('star'), `${mustCount} must-see`));
    if (cutoffCount) chipsOut.push(h('span', { class: 'hero-chip cutoff' }, icon('alert'), `${cutoffCount} cutoff${cutoffCount === 1 ? '' : 's'}`));
    if (stops.length) {
      chipsOut.push(h('button', {
        class: 'hero-chip hero-copy-btn',
        type: 'button',
        title: 'Copy day itinerary as plain text',
        onClick: () => {
          const text = formatDayPlanText(c.name, d);
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(() => {
              haptic(10);
              showToast('Copied day plan', 'ok');
            }).catch(() => showToast('Could not copy', 'err'));
          }
        },
      }, icon('share'), 'Copy day'));
    }
    fill(stats, ...chipsOut);

    if (peersEl) {
      const peers = sameDayPeers();
      if (!peers.length) {
        setHidden(peersEl, true);
      } else {
        fill(peersEl, ...peers.map((peer) => {
          const prefix = peer.relation === 'earlier' ? 'Earlier same day' : peer.relation === 'later' ? 'Later same day' : 'Also on this date';
          return h('button', {
            class: 'hero-peer-btn',
            type: 'button',
            onClick: () => hooks.actions.selectCity(peer.cityIdx, peer.dayIdx),
          },
          h('span', { class: 'hero-peer-kicker' }, prefix),
          h('strong', {}, cityLabel(peer.city.name)),
          h('span', { class: 'hero-peer-count' }, plural(peer.stopCount, 'stop')),
          icon('chevron-right', 'hero-peer-arrow'));
        }));
        setHidden(peersEl, false);
      }
    }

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
    $('day-hero').classList.toggle('is-compact', !L);
    if (!L) {
      setHidden(liveEl, true);
      setHidden($('hero-dir'), true);
      return;
    }
    const target = L.current || L.next;
    let content;
    if (L.current) {
      content = [
        h('span', { class: 'live-meta' }, h('span', { class: 'live-dot' }), h('span', { class: 'live-label' }, 'Now')),
        h('span', { class: 'live-name' }, L.current.stop.name),
      ];
    } else if (L.next) {
      const wait = L.next.w.start - L.mins;
      content = [
        h('span', { class: 'live-meta' },
          h('span', { class: 'live-label' }, `Next ${formatClock(L.next.w.start)}`),
          h('span', { class: 'live-eta' }, `in ${humanizeMins(wait)}`)),
        h('span', { class: 'live-name' }, L.next.stop.name),
      ];
    } else {
      content = [h('span', { class: 'live-wrap' }, icon('check'), h('span', { class: 'live-name' }, 'All done for today'))];
    }
    fill(liveEl, ...content);
    liveEl.onclick = target ? () => hooks.actions.openStop(target.key) : null;
    liveEl.disabled = !target;
    liveEl.classList.toggle('is-clickable', Boolean(target));
    setHidden(liveEl, false);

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
  let lastCity = '';
  effect(() => {
    const c = city();
    const details = $('city-alert-details');
    if (!c || !c.alert) {
      setHidden(details, true);
      return;
    }
    if (c.name !== lastCity) {
      lastCity = c.name;
      details.open = false;
    }
    const bodyEl = $('city-alert');
    const chunks = String(c.alert)
      .split(/\s+(?=(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+\d{1,2}\s+[A-Z][a-z]{2}\b|Carry\s+|Buy\s+Fri\b)/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (chunks.length > 1) {
      fill(bodyEl, ...chunks.map((ch) => h('p', {}, ch)));
    } else {
      setText(bodyEl, c.alert);
    }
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
          h('span', { class: 'chip-label' }, chipName === 'Must-See' ? 'Must-see' : chipName),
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
    const doneCount = stops.filter((s) => s.done).length;
    const hideOn = S.hideDone();
    let hideBtn = $('hide-done-chip');
    if (doneCount > 0) {
      if (!hideBtn) {
        hideBtn = h('button', {
          id: 'hide-done-chip',
          class: 'chip chip-hide-done',
          type: 'button',
          onClick: () => {
            haptic(10);
            S.hideDone.set(!S.hideDone.peek());
          },
        }, icon('check'), h('span', { class: 'chip-label' }, 'Hide done'));
        wrap.parentElement.appendChild(hideBtn);
      }
      hideBtn.classList.toggle('active', hideOn);
      hideBtn.setAttribute('aria-pressed', String(hideOn));
      setHidden(hideBtn, false);
    } else if (hideBtn) {
      if (hideOn) S.hideDone.set(false);
      setHidden(hideBtn, true);
    }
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
  return [stop.row, stop.done ? 1 : 0, stop.name, stop.time, stop.tier, stop.tag, stop.quickTip, stop.fullNotes, stop.lat, stop.lng, stop.transitNext, stop.mapsUrl, stop.appleMapsUrl].join('\u0001');
}

function segIsNow(s, nowHour) {
  return Number.isFinite(nowHour) && Number.isFinite(s.startHour) && Number.isFinite(s.endHour)
    && nowHour >= s.startHour && nowHour < s.endHour;
}

function rangesKey(segs) {
  return Array.isArray(segs) ? segs.map((s) => s.range).join('|') : '';
}

function buildRainStrip(rain, compact, nowHour) {
  if (!rain) return null;
  const hasRain = Array.isArray(rain.segments) && rain.segments.length > 0;
  const hasCloud = Array.isArray(rain.cloudSegments) && rain.cloudSegments.length > 0;
  const hasTemp = Array.isArray(rain.tempSegments) && rain.tempSegments.length > 0;
  if (!hasRain && !hasCloud && !hasTemp) return null;

  const blocks = [];
  const rainKey = rangesKey(rain.segments);
  const cloudKey = rangesKey(rain.cloudSegments);
  const tempKey = rangesKey(rain.tempSegments);

  if (hasRain) {
    const hasWet = rain.segments.some((s) => s.level !== 'dry');
    const showRainTicks = !compact || !(hasCloud && rainKey === cloudKey) && !(hasTemp && rainKey === tempKey);
    blocks.push(
      h('div', { class: 'rain-strip-head' },
        h('span', { class: 'rain-strip-title' }, 'Rain'),
        rain.dryBag
          ? h('span', { class: `rain-drybag${hasWet ? ' is-wet' : ' is-dry'}` }, rain.dryBag)
          : null),
      h('div', { class: 'rain-bar', role: 'img', 'aria-label': rain.segments.map((s) => `${s.range} ${s.label}${s.detail ? ` ${s.detail}` : ''}`).join(', ') },
        rain.segments.map((s) => h('span', {
          class: `rain-seg level-${s.level}${segIsNow(s, nowHour) ? ' is-now-seg' : ''}`,
          style: `flex:${s.spanHours} 1 0`,
          title: `${s.range}: ${s.label}${s.detail ? ` (${s.detail})` : ''}`,
        }, h('span', { class: 'rain-seg-lbl' }, s.label)))),
      showRainTicks
        ? h('div', { class: 'rain-ticks' },
          rain.segments.map((s) => h('span', {
            class: `rain-tick level-${s.level}${segIsNow(s, nowHour) ? ' is-now-seg' : ''}`,
            style: `flex:${s.spanHours} 1 0`,
          },
          h('span', { class: 'rain-tick-hr' }, s.range),
          !compact && s.detail ? h('span', { class: 'rain-tick-mm' }, s.detail) : null)))
        : null
    );
  }

  if (hasCloud) {
    const hasGoodWindow = rain.cloudSegments.some((s) => s.pct <= 55);
    const showCloudTicks = !compact || !(hasTemp && cloudKey === tempKey);
    blocks.push(
      h('div', { class: `rain-strip-head${blocks.length ? ' is-subhead' : ''}` },
        h('span', { class: 'rain-strip-title' }, 'Cloud cover'),
        rain.peakView
          ? h('span', { class: `cloud-view-pill${hasGoodWindow ? ' is-good' : ' is-veiled'}` }, rain.peakView)
          : null),
      h('div', { class: 'rain-bar cloud-bar', role: 'img', 'aria-label': rain.cloudSegments.map((s) => `${s.range} ${s.pct}% cloud${s.detail ? ` ${s.detail}` : ''}`).join(', ') },
        rain.cloudSegments.map((s) => h('span', {
          class: `rain-seg cloud-${s.band}${segIsNow(s, nowHour) ? ' is-now-seg' : ''}`,
          style: `flex:${s.spanHours} 1 0`,
          title: `${s.range}: ${s.pct}% cloud${s.detail ? ` (${s.detail})` : ''}`,
        }, h('span', { class: 'rain-seg-lbl' }, `${s.pct}%`)))),
      showCloudTicks
        ? h('div', { class: 'rain-ticks' },
          rain.cloudSegments.map((s) => h('span', {
            class: `rain-tick cloud-${s.band}${segIsNow(s, nowHour) ? ' is-now-seg' : ''}`,
            style: `flex:${s.spanHours} 1 0`,
          },
          h('span', { class: 'rain-tick-hr' }, s.range),
          !compact && s.detail ? h('span', { class: 'rain-tick-mm' }, s.detail) : null)))
        : null
    );
  }

  if (hasTemp) {
    const isCold = rain.tempSegments.some((s) => s.tempC <= 6);
    blocks.push(
      h('div', { class: `rain-strip-head${blocks.length ? ' is-subhead' : ''}` },
        h('span', { class: 'rain-strip-title' }, 'Temperature'),
        rain.layers
          ? h('span', { class: `temp-layers-pill${isCold ? ' is-cold' : ' is-mild'}` }, rain.layers)
          : null),
      h('div', { class: 'rain-bar temp-bar', role: 'img', 'aria-label': rain.tempSegments.map((s) => `${s.range} ${s.tempC}C${s.detail ? ` (${s.detail})` : ''}`).join(', ') },
        rain.tempSegments.map((s) => h('span', {
          class: `rain-seg temp-${s.band}${segIsNow(s, nowHour) ? ' is-now-seg' : ''}`,
          style: `flex:${s.spanHours} 1 0`,
          title: `${s.range}: ${s.tempC}°C${s.detail ? ` (${s.detail})` : ''}`,
        }, h('span', { class: 'rain-seg-lbl' }, `${s.tempC}°C`)))),
      h('div', { class: 'rain-ticks' },
        rain.tempSegments.map((s) => h('span', {
          class: `rain-tick temp-${s.band}${segIsNow(s, nowHour) ? ' is-now-seg' : ''}`,
          style: `flex:${s.spanHours} 1 0`,
        },
        h('span', { class: 'rain-tick-hr' }, s.range),
        !compact && s.detail ? h('span', { class: 'rain-tick-mm' }, s.detail) : null)))
    );
  }

  return h('div', { class: `rain-strip${compact ? ' is-compact' : ' is-detail'}` }, ...blocks.filter(Boolean));
}

const CP_KIND_LABEL = {
  summit: 'Summit',
  cutoff: 'Cutoff',
  bailout: 'Bailout',
  water: 'Water',
};

function paceToneForDelta(deltaMins) {
  if (deltaMins <= -10) return 'ahead';
  if (deltaMins <= 9) return 'on';
  if (deltaMins <= 25) return 'warn';
  return 'behind';
}

function buildHikePaceTracker(key, checkpoints, compact, isToday, nowMins, stopTitle) {
  if (!Array.isArray(checkpoints) || checkpoints.length < 2) return null;
  const cpLog = (S.cpLogs()[key] || {});
  let lastLogged = null;
  let lastLoggedMins = null;
  checkpoints.forEach((cp) => {
    if (typeof cpLog[cp.idx] === 'number') {
      lastLogged = cp;
      lastLoggedMins = cpLog[cp.idx];
    }
  });

  const first = checkpoints[0];
  const last = checkpoints[checkpoints.length - 1];
  const span = Math.max(1, last.mins - first.mins);
  const pctOf = (mins) => Math.max(0, Math.min(100, ((mins - first.mins) / span) * 100));
  const deltaMins = lastLogged ? lastLoggedMins - lastLogged.mins : null;
  const loggedCount = Object.keys(cpLog).length;

  let tone = 'on';
  let badgeText = '';
  let etaText = '';

  if (deltaMins !== null) {
    tone = paceToneForDelta(deltaMins);
    if (deltaMins <= -10) badgeText = `${Math.abs(deltaMins)}m ahead`;
    else if (deltaMins <= 9) badgeText = deltaMins === 0 ? 'On pace' : deltaMins < 0 ? `${Math.abs(deltaMins)}m ahead` : `On pace (+${deltaMins}m)`;
    else if (deltaMins <= 25) badgeText = `${deltaMins}m behind`;
    else badgeText = `${deltaMins}m behind, watch the cutoff`;

    const upcomingCutoff = checkpoints.find((cp) => cp.kind === 'cutoff' && cp.idx > lastLogged.idx);
    if (upcomingCutoff && deltaMins > 10) {
      etaText = `Est. at cutoff ${formatClock(upcomingCutoff.mins + deltaMins)}`;
    } else {
      etaText = `Est. finish ${formatClock(last.mins + deltaMins)}`;
    }
  } else if (isToday && Number.isFinite(nowMins)) {
    if (nowMins < first.mins) {
      badgeText = `Starts ${first.time}`;
      etaText = `${humanizeMins(span)} planned`;
    } else if (nowMins <= last.mins) {
      badgeText = `Now ${formatClock(nowMins)}`;
      const nextCp = checkpoints.find((cp) => cp.mins >= nowMins);
      etaText = nextCp ? `Next: ${nextCp.name.split(' ')[0]} ${nextCp.time}` : `Finish ${last.time}`;
    } else {
      badgeText = `Planned ${first.time}–${last.time}`;
      etaText = `${checkpoints.length} checkpoints`;
    }
  } else {
    badgeText = `${humanizeMins(span)} · ${checkpoints.length} checkpoints`;
    const cutoffCp = checkpoints.find((cp) => cp.kind === 'cutoff');
    etaText = cutoffCp ? `Cutoff ${cutoffCp.time}` : `Finish ${last.time}`;
  }

  let fillPct = 0;
  if (lastLogged) fillPct = pctOf(lastLogged.mins);
  else if (isToday && Number.isFinite(nowMins) && nowMins >= first.mins) fillPct = pctOf(nowMins);

  const showNowPin = isToday && Number.isFinite(nowMins) && nowMins >= first.mins && nowMins <= last.mins;

  // Label priority: start/finish, then summit/cutoff, then the rest. A label is
  // skipped when it would sit closer than minGap (% of rail width) to one
  // already placed, so tight checkpoints never print on top of each other.
  const minGap = compact ? 14 : 12;
  const railPcts = checkpoints.map((cp) => pctOf(cp.mins));
  const labelRank = (cp, i) => {
    if (i === 0 || i === checkpoints.length - 1) return 0;
    return cp.kind === 'cutoff' || cp.kind === 'summit' ? 1 : 2;
  };
  const labelOrder = checkpoints
    .map((cp, i) => ({ i, rank: labelRank(cp, i) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i);
  const placedPcts = [];
  const showLabel = new Array(checkpoints.length).fill(false);
  labelOrder.forEach(({ i }) => {
    if (placedPcts.every((q) => Math.abs(q - railPcts[i]) >= minGap)) {
      showLabel[i] = true;
      placedPcts.push(railPcts[i]);
    }
  });
  const railNodes = checkpoints.map((cp, i) => {
    const p = railPcts[i];
    const isChecked = typeof cpLog[cp.idx] === 'number';
    return h('span', {
      class: `pace-node kind-${cp.kind}${isChecked ? ' is-checked' : ''}`,
      style: `left:${p.toFixed(1)}%`,
      title: `${cp.time} ${cp.name} (${cp.dist}, ${cp.elev})`,
    }, showLabel[i] ? h('span', { class: 'pace-node-time' }, cp.time) : null);
  });

  const headRight = [
    h('span', { class: `pace-badge tone-${tone}` }, badgeText),
    etaText ? h('span', { class: 'pace-eta' }, etaText) : null,
    !compact && loggedCount > 0
      ? h('button', {
        class: 'pace-reset',
        type: 'button',
        onClick: (e) => {
          e.stopPropagation();
          haptic(8);
          clearCheckpointLogs(key);
          showToast('Check-ins cleared', 'ok');
        },
      }, 'Reset')
      : null,
  ].filter(Boolean);

  const children = [
    h('div', { class: 'pace-head' },
      h('span', { class: 'pace-title' }, compact ? 'Hike pace' : 'Hike pace and checkpoints'),
      h('div', { class: 'pace-head-right' }, ...headRight)),
    h('div', { class: 'pace-track-wrap' },
      h('div', { class: 'pace-rail' },
        h('span', { class: `pace-rail-fill tone-${tone}`, style: `width:${fillPct.toFixed(1)}%` }),
        showNowPin ? h('span', { class: 'pace-now-pin', style: `left:${pctOf(nowMins).toFixed(1)}%`, title: `Now ${formatClock(nowMins)}` }) : null,
        ...railNodes)),
  ];

  if (!compact) {
    const geoCps = checkpoints.filter((cp) => Number.isFinite(cp.lat) && Number.isFinite(cp.lng));
    const legs = computeHikeLegs(checkpoints);

    if (geoCps.length) {
      const gpsOut = h('p', { class: 'pace-gps-status', hidden: true });
      const uniquePins = [];
      const seenCoord = new Set();
      geoCps.forEach((cp) => {
        const ck = `${cp.lat.toFixed(4)},${cp.lng.toFixed(4)}`;
        if (!seenCoord.has(ck)) {
          seenCoord.add(ck);
          uniquePins.push({ lat: cp.lat, lng: cp.lng, name: `${cp.time} ${cp.name}` });
        }
      });
      const multiOmUrl = buildOrganicMapsMultiPinUrl(uniquePins);
      const exportGpx = () => {
        const gpx = buildCheckpointsGpx(stopTitle || 'Hike checkpoints', geoCps);
        if (!gpx) return;
        const slug = String(stopTitle || 'hike-checkpoints').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'hike';
        const blob = new Blob([gpx], { type: 'application/gpx+xml' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${slug}.gpx`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        haptic(10);
        showToast('GPX saved. Open it in Organic Maps.', 'ok');
      };
      const checkGps = () => {
        if (!navigator.geolocation) {
          showToast("This browser can't share your location", 'err');
          return;
        }
        haptic(8);
        setText(gpsOut, 'Finding your location…');
        setHidden(gpsOut, false);
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
            let nearest = geoCps[0];
            let bestDist = Infinity;
            geoCps.forEach((cp) => {
              const d = distanceMeters(here, cp);
              if (Number.isFinite(d) && d < bestDist) {
                bestDist = d;
                nearest = cp;
              }
            });
            const nextUnchecked = geoCps.find((cp) => typeof cpLog[cp.idx] !== 'number') || nearest;
            const toNext = distanceMeters(here, nextUnchecked);
            const acc = Math.round(pos.coords.accuracy || 0);
            setText(
              gpsOut,
              `Nearest: ${nearest.name} (${formatDistance(bestDist)}) · Next: ${nextUnchecked.name} (${formatDistance(toNext)}) · ±${acc}m`
            );
          },
          () => {
            setText(gpsOut, "Couldn't find your location. Check that Safari has Location access in iOS Settings.");
          },
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
        );
      };

      children.push(
        h('div', { class: 'pace-tools' },
          multiOmUrl ? h('a', { class: 'pace-tool-btn is-om', href: multiOmUrl }, icon('map'), 'All pins in Organic Maps') : null,
          h('button', { class: 'pace-tool-btn', type: 'button', onClick: exportGpx }, icon('share'), 'Export GPX'),
          h('button', { class: 'pace-tool-btn', type: 'button', onClick: checkGps }, icon('compass'), 'Where am I?')),
        gpsOut
      );
    }

    if (legs.length) {
      children.push(
        h('div', { class: 'pace-legs' },
          h('div', { class: 'pace-legs-head' },
            h('span', {}, 'Walking speed per section'),
            h('span', {}, 'Speed · climb · time')),
          ...legs.map((leg) => {
            const pct = Math.max(16, Math.min(100, (leg.speedKmh / 4.2) * 100));
            const elevStr = leg.elevDelta > 20 ? `+${leg.elevDelta}m` : leg.elevDelta < -20 ? `${leg.elevDelta}m` : 'flat';
            return h('div', { class: 'pace-leg-row', title: `${leg.from} to ${leg.to}: ${leg.distKm} km in ${humanizeMins(leg.dtMins)} (${leg.minPerKm} min/km)` },
              h('span', { class: 'pace-leg-name' }, `To ${leg.to}`),
              h('span', { class: 'pace-leg-bar', 'aria-hidden': 'true' },
                h('span', { class: `pace-leg-fill tone-${leg.tone}`, style: `width:${pct.toFixed(0)}%` })),
              h('span', { class: 'pace-leg-val' }, `${leg.speedKmh} km/h · ${elevStr} · ${humanizeMins(leg.dtMins)}`));
          }))
      );
    }

    children.push(
      h('ul', { class: 'pace-cp-list' }, checkpoints.map((cp) => {
        const isChecked = typeof cpLog[cp.idx] === 'number';
        const loggedAt = isChecked ? cpLog[cp.idx] : null;
        let subText = 'Tap to check in';
        let subTone = 'on';
        if (isChecked) {
          const d = loggedAt - cp.mins;
          subTone = paceToneForDelta(d);
          const diffStr = d === 0 ? 'on pace' : d < 0 ? `${Math.abs(d)}m early` : `+${d}m`;
          subText = `${formatClock(loggedAt)} (${diffStr})`;
        } else if (deltaMins !== null && cp.idx > lastLogged.idx) {
          const est = cp.mins + deltaMins;
          if (cp.kind === 'cutoff' && deltaMins > 10) {
            subTone = 'behind';
            subText = `Est. ${formatClock(est)}, past cutoff`;
          } else {
            subTone = paceToneForDelta(deltaMins);
            subText = `Est. ${formatClock(est)}`;
          }
        }
        const kindTag = CP_KIND_LABEL[cp.kind];
        const metaLine = [cp.dist, cp.elev, cp.note].filter(Boolean).join(' · ');
        const omHref = Number.isFinite(cp.lat) && Number.isFinite(cp.lng)
          ? buildOrganicMapsPinUrl(cp.lat, cp.lng, `${cp.time} ${cp.name}`)
          : '';
        return h('li', { class: 'pace-cp-item' },
          h('button', {
            class: `pace-cp-btn kind-${cp.kind}${isChecked ? ' is-checked' : ''}`,
            type: 'button',
            'aria-pressed': String(isChecked),
            onClick: () => {
              haptic(10);
              const dNow = new Date();
              const curMins = dNow.getHours() * 60 + dNow.getMinutes();
              toggleCheckpointLog(key, cp.idx, curMins);
            },
          },
          h('span', { class: 'pace-cp-check', 'aria-hidden': 'true' }, icon('check')),
          h('span', { class: 'pace-cp-main' },
            h('span', { class: 'pace-cp-name' },
              cp.name,
              kindTag ? h('span', { class: `pace-cp-tag kind-${cp.kind}` }, kindTag) : null),
            metaLine ? h('span', { class: 'pace-cp-meta' }, metaLine) : null),
          h('span', { class: 'pace-cp-times' },
            h('span', { class: 'pace-cp-plan' }, cp.time),
            h('span', { class: `pace-cp-delta tone-${subTone}` }, subText))),
          omHref
            ? h('a', {
              class: 'pace-cp-om',
              href: omHref,
              title: `Open ${cp.name} in Organic Maps`,
              'aria-label': `Open ${cp.name} in Organic Maps`,
            }, icon('pin'))
            : null);
      }))
    );
  }

  return h('div', { class: `pace-card${compact ? ' is-compact' : ' is-detail'}` }, ...children);
}

function buildStopDetailContent(p) {
  const { stop, key, cityName, prevStop, num, liveState } = p;
  const details = detailsFor(stop, cityName);
  const tc = tierClass(stop.tier);
  const t = timeParts(stop.time);
  const parts = [];

  if (details.photos.length) {
    const gallery = buildPhotoGallery(details.photos, stop.name);
    if (gallery) parts.push(gallery);
  }

  // Editorial header block inside sheet/inspector
  const dur = stopDurationLabel(stop.time);
  const eyebrowParts = [
    h('span', { class: 'detail-stop-num' }, String(num).padStart(2, '0')),
    t.start ? h('span', { class: 'detail-time' }, t.end ? `${t.start}–${t.end}` : t.start) : null,
    dur ? h('span', { class: 'detail-dur' }, dur) : null,
    stop.tag ? h('span', { class: `detail-tag tone-${tagTone(stop.tag)}` }, stop.tag) : null,
    tc === 'must' ? h('span', { class: 'detail-flag must' }, 'Must-see') : null,
    tc === 'cutoff' ? h('span', { class: 'detail-flag cutoff' }, 'Cutoff') : null,
    liveState === 'now' ? h('span', { class: 'detail-flag live' }, 'Now') : liveState === 'next' ? h('span', { class: 'detail-flag live' }, 'Up next') : null,
  ].filter(Boolean);

  const cleanedTip = cleanQuickTip(stop.quickTip);
  parts.push(h('header', { class: 'detail-head' },
    h('div', { class: 'detail-eyebrow' }, ...eyebrowParts),
    h('h2', { class: 'detail-title', id: 'detail-title' }, stop.name),
    details.google ? (() => {
      const val = ratingValue(details.google.ratingText);
      return h('div', { class: 'rating-row' },
        val ? starsMeter(val) : null,
        h('strong', { class: 'rating-value' }, val ? val.toFixed(1) : details.google.ratingText),
        details.google.countText ? h('span', { class: 'rating-count' }, `${details.google.countText} on Google`) : h('span', { class: 'rating-count' }, 'Google'),
        details.google.extra ? h('span', { class: 'rating-extra' }, icon('shield'), details.google.extra) : null);
    })() : null,
    cleanedTip ? h('p', { class: 'detail-lead' }, cleanedTip) : null));

  // Hick's Law action bar: ONE primary CTA + quiet secondary links (no duplicate Done controls)
  const appleHref = safeHttpsUrl(stop.appleMapsUrl) || buildAppleMapsUrl(stop.name, cityName, stop.lat, stop.lng);
  const omHref = hasCoords(stop) ? buildOrganicMapsPinUrl(stop.lat, stop.lng, stop.name) : '';
  parts.push(h('div', { class: 'detail-actions' },
    externalLink('btn btn-primary detail-cta', buildGoogleDirectionsUrl(null, stop, cityName, ''), [icon('directions'), h('span', {}, 'Get directions')]),
    h('div', { class: 'detail-utils' },
      externalLink('detail-util-btn', placeUrl(stop, cityName), [icon('pin'), h('span', {}, 'Google')]),
      externalLink('detail-util-btn', appleHref, [icon('nav'), h('span', {}, 'Apple')]),
      omHref ? h('a', { class: 'detail-util-btn', href: omHref }, icon('compass'), h('span', {}, 'Organic')) : null,
      hasCoords(stop)
        ? h('button', {
          class: 'detail-util-btn',
          type: 'button',
          onClick: () => {
            if (!S.wide.peek()) hooks.actions.closeDetail();
            hooks.actions.focusStop(stop);
          },
        }, icon('map'), h('span', {}, 'On map'))
        : null,
      h('button', {
        class: `detail-util-btn${stop.done ? ' is-done' : ''}`,
        type: 'button',
        'aria-pressed': String(Boolean(stop.done)),
        onClick: () => hooks.actions.toggleDone(stop),
      }, icon('check'), h('span', {}, stop.done ? 'Done' : 'Mark done')))));

  const activeDayObj = day();
  const activeCityObj = city();
  const detailIsToday = activeDayObj && activeCityObj && labelIsToday(activeDayObj.label, today(), activeCityObj);
  const nowDate = S.now();
  const detailNowHour = detailIsToday ? nowDate.getHours() : null;
  const detailNowMins = detailIsToday ? nowDate.getHours() * 60 + nowDate.getMinutes() : null;
  const paceEl = buildHikePaceTracker(key, details.checkpoints, false, detailIsToday, detailNowMins, stop.name);
  if (paceEl) parts.push(paceEl);
  const rainEl = buildRainStrip(details.rainTimeline, false, detailNowHour);
  if (rainEl) parts.push(rainEl);

  if (details.facts.length) {
    parts.push(h('div', { class: 'facts' }, details.facts.map((f) => {
      const isAddr = /^address$/i.test(f.label);
      return h('div', { class: 'fact' + (f.tone === 'alert' ? ' tone-alert' : f.tone === 'good' ? ' tone-good' : '') },
        h('span', { class: 'fact-icon' }, icon(factIcon(f.label))),
        h('span', { class: 'fact-text' },
          h('span', { class: 'fact-label' }, f.label),
          isAddr
            ? h('span', { class: 'fact-addr-row' },
              externalLink('fact-value fact-link', buildGoogleMapsUrl(`${stop.name.split(':')[0]} ${f.value}`, cityName), [f.value, icon('external', 'fact-link-icon')]),
              h('button', {
                class: 'fact-copy-btn',
                type: 'button',
                title: 'Copy address',
                onClick: () => {
                  if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(f.value).then(() => {
                      haptic(10);
                      showToast('Copied address', 'ok');
                    }).catch(() => showToast('Could not copy', 'err'));
                  }
                },
              }, 'Copy'))
            : h('span', { class: 'fact-value' }, f.value)));
    })));
  }

  const phones = extractPhones(`${stop.quickTip || ''} ${stop.fullNotes || ''}`);
  if (phones.length) {
    parts.push(h('div', { class: 'contact-pills' }, ...phones.flatMap((ph) => [
      externalLink('contact-pill is-wa', `https://wa.me/${ph.digits}`, [icon('message'), `WhatsApp ${ph.display}`]),
      h('a', { class: 'contact-pill', href: `tel:+${ph.digits}` }, icon('phone'), 'Call'),
    ])));
  }

  if (details.gettingHere) {
    const dir = buildGoogleDirectionsUrl(prevStop, stop, cityName, details.gettingHere);
    const mode = hopMode(details.gettingHere);
    parts.push(h('div', { class: 'legs' },
      h('div', { class: 'leg' },
        h('span', { class: `leg-icon mode-${mode}` }, icon(mode)),
        h('span', { class: 'leg-text' },
          h('span', { class: 'leg-label' }, prevStop ? `From ${prevStop.name.split(':')[0]}` : 'Getting here'),
          h('span', { class: 'leg-value' }, details.gettingHere)),
        dir ? externalLink('leg-route', dir, [icon('directions'), 'Route']) : null)));
  }

  const renderLabeledItem = (it) => (
    it.label
      ? [h('strong', { class: 'ed-lead-tag' }, `${it.label}:`), ' ', it.body]
      : [it.body]
  );

  const renderEditorialBody = (text, fallbackClass = 'note-copy') => {
    const parsed = parseEditorialBlocks(text);
    if (!parsed) return null;
    if (parsed.kind === 'steps') {
      return h('div', { class: 'ed-body' },
        parsed.intro ? h('p', { class: 'ed-lead' }, parsed.intro) : null,
        h('ol', { class: 'ed-steps' }, parsed.items.map((it) =>
          h('li', { class: 'ed-step' },
            h('span', { class: 'ed-step-num' }, String(it.num).padStart(2, '0')),
            h('div', { class: 'ed-step-body' }, ...renderLabeledItem(it))))));
    }
    if (parsed.kind === 'editorial') {
      return h('div', { class: 'ed-body' },
        h('p', { class: 'ed-lead' }, parsed.lead),
        parsed.bullets.length
          ? h('ul', { class: 'ed-bullets' }, parsed.bullets.map((it) =>
            h('li', { class: 'ed-bullet' }, ...renderLabeledItem(it))))
          : null);
    }
    if (parsed.kind === 'bullets') {
      return h('div', { class: 'ed-body' },
        parsed.intro ? h('p', { class: 'ed-lead' }, parsed.intro) : null,
        h('ul', { class: 'ed-bullets' }, parsed.items.map((it) =>
          h('li', { class: 'ed-bullet' }, ...renderLabeledItem(it)))));
    }
    return h('p', { class: fallbackClass }, parsed.text);
  };

  if (details.orderText) {
    const isOrderBlock = /^what to order$/i.test(details.orderTitle);
    const parsedOrder = isOrderBlock ? parseOrderItems(details.orderText) : null;
    let bodyNode;
    if (parsedOrder && parsedOrder.items.length >= 2) {
      const topDishIdx = parsedOrder.items.findIndex((it) => it.kind !== 'skip');
      bodyNode = h('div', { class: 'ed-body' },
        h('div', { class: 'order-grid' }, parsedOrder.items.map((it, idx) => {
          const isSkip = it.kind === 'skip';
          const isTop = !isSkip && idx === topDishIdx;
          return h('div', { class: `order-card${isTop ? ' is-top' : ''}${isSkip ? ' is-skip' : ''}` },
            h('div', { class: 'order-card-head' },
              h('span', { class: 'order-card-name' }, it.name),
              isSkip
                ? h('span', { class: 'order-badge is-skip' }, 'Skip')
                : isTop
                  ? h('span', { class: 'order-badge is-top' }, 'Pick')
                  : null),
            it.price ? h('span', { class: 'order-card-price' }, it.price) : null,
            it.why ? h('p', { class: 'order-card-why' }, it.why) : null);
        })),
        parsedOrder.notes.length
          ? h('p', { class: 'order-tip' }, parsedOrder.notes.join(' '))
          : null);
    } else {
      bodyNode = renderEditorialBody(details.orderText, 'note-copy');
    }
    parts.push(h('div', { class: 'note-block tone-order' },
      h('div', { class: 'note-head' }, icon(/look|see/i.test(details.orderTitle) ? 'eye' : 'utensils'), details.orderTitle),
      bodyNode));
  }

  if (details.communityText) {
    const isWarn = /\b(dissent|giardia|warning|food poisoning|skip|closed|scam|cash only|beware|caution|slippery|rescue)\b/i.test(details.communityText);
    parts.push(h('figure', { class: `quote-block${isWarn ? ' is-warning' : ''}` },
      h('blockquote', { class: 'quote-copy' }, renderEditorialBody(details.communityText, 'note-copy')),
      h('figcaption', {}, isWarn ? icon('alert') : null, isWarn ? 'Good to know' : 'What people say')));
  }

  if (details.subStops.length) {
    parts.push(h('div', { class: 'substops' },
      h('div', { class: 'note-head' }, icon('route'), `${plural(details.subStops.length, 'stop')} on this walk`),
      h('ol', { class: 'substop-list' }, details.subStops.map((sub, i) => {
        const dirLink = externalLink('substop-link', buildGoogleDirectionsUrl(stop, { name: sub.query }, '', 'walk'), [icon('directions')]);
        dirLink.setAttribute('aria-label', `Directions to ${sub.name}`);
        return h('li', { class: 'substop' },
          h('span', { class: 'substop-num' }, String(i + 1)),
          externalLink('substop-text', buildGoogleMapsUrl(sub.query, ''), [
            h('span', { class: 'substop-head' }, h('span', { class: 'substop-name' }, sub.name), sub.ratingBadge ? h('span', { class: 'substop-rating' }, icon('star'), sub.ratingBadge.replace(/\s*[★*]/g, '').replace(/,\s*/, ' · ')) : null),
            sub.detail ? h('span', { class: 'substop-detail' }, sub.detail) : null,
            sub.metaLine ? h('span', { class: 'substop-meta' }, sub.metaLine) : null]),
          dirLink);
      }))));
  }

  if (details.logistics) {
    parts.push(h('div', { class: 'note-block tone-logistics' },
      h('div', { class: 'note-head' }, icon('compass'), 'Logistics and timing'),
      renderEditorialBody(details.logistics, 'logistics-copy')));
  }

  const altsEl = buildAlternatives(p, details);
  if (altsEl) parts.push(altsEl);

  const shareStop = () => {
    const url = placeUrl(stop, cityName);
    const summary = `${stop.name}${stop.time ? ` (${stop.time})` : ''} - ${cityLabel(cityName)}\n${url}`;
    if (navigator.share) {
      navigator.share({ title: stop.name, text: `${stop.name}${stop.time ? ` (${stop.time})` : ''}`, url }).catch(() => {});
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(summary).then(() => {
        haptic(10);
        showToast('Copied stop link', 'ok');
      }).catch(() => showToast('Could not copy', 'err'));
    }
  };

  parts.push(h('footer', { class: 'detail-foot' },
    h('div', { class: 'detail-foot-nav' },
      h('button', { class: 'text-btn', type: 'button', disabled: !p.prevStop, onClick: () => hooks.actions.stepDetail(-1) }, icon('chevron-left'), 'Prev'),
      h('button', { class: 'text-btn', type: 'button', disabled: !p.nextStop, onClick: () => hooks.actions.stepDetail(1) }, 'Next', icon('chevron-right'))),
    h('div', { class: 'detail-foot-actions' },
      h('button', { class: 'text-btn', type: 'button', onClick: shareStop }, icon('share'), 'Share'),
      hasCoords(stop)
        ? h('button', {
          class: 'text-btn',
          type: 'button',
          onClick: () => {
            const coords = `${stop.lat.toFixed(5)}, ${stop.lng.toFixed(5)}`;
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(coords).then(() => {
                haptic(10);
                showToast(`Copied GPS: ${coords}`, 'ok');
              }).catch(() => showToast('Could not copy', 'err'));
            }
          },
        }, icon('compass'), 'GPS')
        : null,
      h('button', { class: 'text-btn', type: 'button', onClick: () => hooks.openAltSearch(stop) }, icon('plus'), 'Backup'),
      h('button', { class: 'text-btn', type: 'button', onClick: () => hooks.openStopModal(city.peek(), day.peek(), stop) }, icon('pencil'), 'Edit'))));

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
  if (!alts.length) return null;
  const t = timeParts(stop.time);
  const slot = /\d/.test(t.start) ? t.start : 'this slot';
  const ctx = slotContext(p);
  const here = CityAlternatives.fromStop(stop);
  here.hours = details.facts.filter((f) => /hour|cutoff/i.test(f.label)).map((f) => f.value).join('; ');
  const preferSimple = S.preferSimple();
  const { current, ranked, hasSimple } = CityAlternatives.rank(here, alts, ctx, { preferSimple });
  const when = [ctx.weekday !== null ? WEEKDAY_NAMES[ctx.weekday] : '', /\d/.test(t.start) ? t.start : ''].filter(Boolean).join(' at ');
  const shut = current.open.state === 'closed' || current.open.state === 'opens';
  const subCopy = preferSimple && hasSimple
    ? `Cheaper, simpler picks first${when ? ` for ${when}` : ''}.`
    : `Sorted by rating, detour, and whether they are open${when ? ` on ${when}` : ''}.`;
  return h('section', { class: 'alts' },
    h('div', { class: 'alts-head' },
      h('div', { class: 'note-head' }, icon('swap'), `Backups for ${slot}`),
      h('div', { class: 'alts-head-actions' },
        hasSimple
          ? h('button', {
            class: 'alts-simple-toggle' + (preferSimple ? ' is-on' : ''),
            type: 'button',
            'aria-pressed': String(preferSimple),
            onClick: () => S.preferSimple.set(!S.preferSimple.peek()),
          }, 'Simple first')
          : null,
        h('button', { class: 'text-btn alts-add', type: 'button', onClick: () => hooks.openAltSearch(stop) }, icon('plus'), 'Add'))),
    h('p', { class: 'alts-sub' }, subCopy),
    shut ? h('p', { class: 'alts-warn' }, icon('alert'), `${stop.name.split(':')[0]} may be closed then (${current.open.label}). Swap in an open backup below.`) : null,
    h('ol', { class: 'alt-list' }, ranked.map((r) => buildAltRow(r, stop, cityName, preferSimple))));
}

function buildAltRow(r, stop, cityName, preferSimple) {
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
  const tipText = alt.displayTip !== undefined ? alt.displayTip : alt.tip;
  return h('li', { class: 'alt' + (r.rank === 1 && !closed ? ' is-top' : '') + (closed ? ' is-shut' : '') + (alt.simple && preferSimple && !closed ? ' is-simple' : '') },
    media,
    h('div', { class: 'alt-body' },
      externalLink('alt-name', placeUrl(alt, cityName), [alt.name]),
      tipText ? h('p', { class: 'alt-tip' }, tipText) : null),
    h('button', { class: 'alt-swap', type: 'button', 'aria-label': `Swap in ${alt.name}`, onClick: () => hooks.actions.swapAlternative(stop, alt.index) },
      icon('swap'), h('span', {}, 'Swap')),
    r.chips.length || r.beatsCurrent
      ? h('div', { class: 'alt-chips' },
        r.beatsCurrent ? h('span', { class: 'alt-chip alt-flag' }, icon('star-line'), 'Better fit') : null,
        r.chips.map((chip) => h('span', { class: `alt-chip${chip.tone ? ` tone-${chip.tone}` : ''}` }, chip.text)))
      : null,
    h('div', { class: 'alt-links' },
      externalLink('alt-link', buildGoogleDirectionsUrl(null, alt, cityName, ''), [icon('directions'), 'Directions']),
      externalLink('alt-link', placeUrl(alt, cityName), [icon('pin'), 'Google']),
      h('button', { class: 'alt-link is-quiet', type: 'button', onClick: () => hooks.actions.removeAlternative(stop, alt.index) }, icon('x'), 'Remove')));
}

function createStopRow(item, key, index) {
  const rec = { props: item, headSig: '' };
  const numSpan = h('span', { class: 'stop-num' });
  const timeSpan = h('span', { class: 'stop-time' });
  const catSpan = h('span', { class: 'stop-cat' });
  const flagSpan = h('span', { class: 'stop-flag' });
  const liveSpan = h('span', { class: 'live-badge' });
  const kicker = h('div', { class: 'stop-kicker' }, numSpan, timeSpan, catSpan, flagSpan, liveSpan);
  const name = h('h3', { class: 'stop-name' });
  const tip = h('p', { class: 'stop-tip' });
  const meta = h('div', { class: 'stop-meta' });
  const thumb = h('div', { class: 'stop-thumb is-empty' });
  const checkBtn = h('button', {
    class: 'stop-check',
    type: 'button',
    title: 'Mark stop done',
    'aria-pressed': 'false',
    onClick: (e) => {
      e.stopPropagation();
      hooks.actions.toggleDone(rec.props.stop);
    },
  }, icon('check'));
  const handle = h('button', { class: 'drag-handle', type: 'button', title: 'Hold and drag to reorder', 'aria-label': 'Reorder stop' }, icon('grip'));
  handle.addEventListener('click', (e) => e.stopPropagation());
  handle.addEventListener('pointerdown', (e) => armDrag(e, rec));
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
  // Full-width editorial card: native button opens the detail sheet/inspector; siblings stay accessible (WCAG 4.1.2)
  const rainSlot = h('div', { class: 'stop-rain', hidden: true, onClick: () => hooks.actions.openDetail(key) });
  const headToggle = h('button', { class: 'stop-main', type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onClick: () => hooks.actions.openDetail(key) },
    h('div', { class: 'stop-copy' }, kicker, name, tip, meta),
    thumb);
  const side = h('div', { class: 'stop-side' }, checkBtn, handle);
  const cardTop = h('div', { class: 'stop-card-top' }, headToggle, side);
  const card = h('article', { class: 'stop-card' }, cardTop, rainSlot);
  const node = h('li', { class: 'tl-item', dataset: { key } }, card);
  Object.assign(rec, { node, numSpan, timeSpan, catSpan, flagSpan, liveSpan, name, tip, rainSlot, meta, thumb, head: headToggle, card, checkBtn, handle });
  markEntering(node, index);
  return rec;
}

function updateStopRow(rec, p) {
  rec.props = p;
  const { stop, key, cityName, num, liveState } = p;
  const tc = tierClass(stop.tier);
  const activeDayObj = day();
  const activeCityObj = city();
  const rowIsToday = activeDayObj && activeCityObj && labelIsToday(activeDayObj.label, today(), activeCityObj);
  const nowDate = S.now();
  const rowNowHour = rowIsToday ? nowDate.getHours() : null;
  const rowNowMins = rowIsToday ? nowDate.getHours() * 60 + nowDate.getMinutes() : null;
  const cpLogSig = JSON.stringify((S.cpLogs()[key] || null));
  const sig = `${stopSignature(stop)}|${num}|${cityName}|${rowNowMins ?? ''}|${cpLogSig}`;
  if (sig !== rec.headSig) {
    rec.headSig = sig;
    const t = timeParts(stop.time);
    setText(rec.numSpan, String(num).padStart(2, '0'));
    const dur = stopDurationLabel(stop.time);
    const timeText = t.start ? (t.end ? `${t.start}–${t.end}${dur ? ` · ${dur}` : ''}` : t.start) : '';
    setText(rec.timeSpan, timeText);
    setHidden(rec.timeSpan, !timeText);
    setText(rec.catSpan, stop.tag || '');
    rec.catSpan.className = `stop-cat${stop.tag ? ` tone-${tagTone(stop.tag)}` : ''}`;
    setHidden(rec.catSpan, !stop.tag);
    const flagText = tc === 'must' ? 'Must-see' : tc === 'cutoff' ? 'Cutoff' : (t.extra || '');
    setText(rec.flagSpan, flagText);
    rec.flagSpan.className = `stop-flag${tc === 'must' ? ' must' : tc === 'cutoff' ? ' cutoff' : ''}`;
    setHidden(rec.flagSpan, !flagText);

    setText(rec.name, stop.name);
    const cleanedTip = cleanQuickTip(stop.quickTip);
    setText(rec.tip, cleanedTip);
    setHidden(rec.tip, !cleanedTip);

    const details = detailsFor(stop, cityName);
    const paceCard = buildHikePaceTracker(key, details.checkpoints, true, rowIsToday, rowNowMins);
    const rainStrip = buildRainStrip(details.rainTimeline, true, rowNowHour);
    const visualBlocks = [paceCard, rainStrip].filter(Boolean);
    fill(rec.rainSlot, ...visualBlocks);
    setHidden(rec.rainSlot, !visualBlocks.length);
    rec.card.classList.toggle('has-rain', visualBlocks.length > 0);
    const metaParts = [];
    if (details.google) {
      const val = ratingValue(details.google.ratingText);
      metaParts.push(h('span', { class: 'meta-rating' }, icon('star'), val ? val.toFixed(1) : details.google.ratingText,
        details.google.countText ? h('span', { class: 'meta-muted' }, `(${details.google.countText})`) : null));
    }
    if (details.subStops.length) metaParts.push(h('span', { class: 'meta-muted' }, `${details.subStops.length} places`));
    if (details.alternatives.length) {
      metaParts.push(h('span', { class: 'meta-muted' }, plural(details.alternatives.length, 'backup')));
      if (details.alternatives.some((a) => a.simple)) {
        metaParts.push(h('span', { class: 'meta-simple' }, 'Simple backup'));
      }
    }
    extractQuickBadges(stop).forEach((b) => {
      metaParts.push(h('span', { class: `meta-pill tone-${b.tone}` }, b.text));
    });
    fill(rec.meta, ...metaParts);
    setHidden(rec.meta, !metaParts.length);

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
    rec.checkBtn.setAttribute('aria-pressed', String(Boolean(stop.done)));
    rec.checkBtn.setAttribute('aria-label', stop.done ? `Uncheck ${stop.name}` : `Mark ${stop.name} done`);
    rec.checkBtn.title = stop.done ? 'Checked off (tap to undo)' : 'Mark stop done';
    const isHike = /^(hike|trail)$/i.test(String(stop.tag || '')) || Boolean(details.rainTimeline) || details.checkpoints.length > 0;
    rec.node.className = `tl-item tier-${tc}${isHike ? ' is-hike' : ''}`;
  }
  const liveLabel = liveState === 'now' ? 'Now' : liveState === 'next' ? 'Up next' : '';
  setText(rec.liveSpan, liveLabel);
  setHidden(rec.liveSpan, !liveLabel);
  rec.node.classList.toggle('is-done', Boolean(stop.done));
  rec.node.classList.toggle('is-past', liveState === 'past');
  rec.node.classList.toggle('is-now', liveState === 'now');
  rec.node.classList.toggle('is-next', liveState === 'next');
  rec.node.classList.toggle('is-selected', p.selected);
  rec.node.classList.toggle('is-open', p.isOpen);
  rec.head.setAttribute('aria-expanded', String(Boolean(p.isOpen)));
  rec.handle.classList.toggle('is-off', !(p.canReorder && p.dayCount > 1));
  rec.handle.disabled = !(p.canReorder && p.dayCount > 1);
}

function createHopRow(item, key, index) {
  const iconWrap = h('span', { class: 'hop-icon' });
  const line = h('button', { class: 'hop-line', type: 'button', 'aria-expanded': 'false' });
  const desc = h('p', { class: 'hop-desc' });
  const more = h('div', { class: 'hop-more' }, desc);
  const node = h('li', { class: 'tl-hop' }, h('div', { class: 'hop-thread', 'aria-hidden': 'true' }), h('div', { class: 'hop-body' }, line, more));
  line.addEventListener('click', () => {
    if (!node.classList.contains('has-more')) return;
    const open = node.classList.toggle('is-open');
    line.setAttribute('aria-expanded', String(open));
  });
  markEntering(node, index);
  return { node, iconWrap, line, desc, more, sig: '' };
}

function updateHopRow(rec, item) {
  const sig = [item.text, item.cityName, item.from ? stopSignature(item.from) : '', item.to ? stopSignature(item.to) : ''].join('|');
  if (rec.sig === sig) return;
  rec.sig = sig;
  const hp = hopParts(item.text);
  const open = rec.node.classList.contains('is-open');
  const dir = buildGoogleDirectionsUrl(item.from, item.to, item.cityName, item.text);
  rec.node.className = `tl-hop mode-${hp.mode}` + (open ? ' is-open' : '') + (hp.desc || dir ? ' has-more' : '');
  const dist = formatDistance(distanceMeters(item.from, item.to));
  fill(rec.line,
    icon(hp.mode, 'hop-mode-icon'),
    h('span', { class: 'hop-pill' }, hp.duration ? h('strong', {}, hp.duration) : null, h('span', {}, hp.duration ? MODE_WORD[hp.mode] : MODE_TITLE[hp.mode])),
    dist ? h('span', { class: 'hop-dist' }, dist) : null,
    hp.desc || dir ? icon('chevron-down', 'hop-chevron') : null);
  rec.line.setAttribute('aria-label', `${rec.line.textContent.trim()}${item.to ? ` to ${item.to.name}` : ''}. Show route`);
  setText(rec.desc, hp.desc);
  setHidden(rec.desc, !hp.desc);
  const oldActions = rec.more.querySelector('.hop-actions');
  if (oldActions) oldActions.remove();
  const oldLink = rec.more.querySelector('.hop-dir');
  if (oldLink) oldLink.remove();
  const omWalk = item.to && hasCoords(item.to)
    ? buildOrganicMapsWalkUrl(
      item.to.lat,
      item.to.lng,
      item.to.name,
      item.from && hasCoords(item.from) ? item.from.lat : null,
      item.from && hasCoords(item.from) ? item.from.lng : null,
      item.from ? item.from.name : ''
    )
    : '';
  if (dir || omWalk) {
    const actions = h('div', { class: 'hop-actions' },
      dir ? externalLink('hop-dir', dir, [icon('directions'), h('span', {}, item.to ? `Directions to ${item.to.name.split(':')[0]}` : 'Directions')]) : null,
      omWalk ? h('a', { class: 'hop-dir is-om', href: omWalk }, icon('compass'), h('span', {}, 'Walk in Organic Maps')) : null);
    rec.more.appendChild(actions);
  }
}

/* ---------- Drag to reorder ----------
 * Touch requires a brief 220ms press-and-hold (cancelled immediately if the
 * finger moves to scroll), so normal right-thumb scrolling never grabs a stop
 * by accident. Mouse starts dragging after 5px of movement. While dragging,
 * the list folds to cards only, the card follows the pointer and others slide
 * apart. Dropping commits through hooks.actions.reorderStop.
 */
let drag = null;
let pendingDrag = null;

function cancelPendingDrag() {
  if (!pendingDrag) return;
  clearTimeout(pendingDrag.timer);
  window.removeEventListener('pointermove', pendingDrag.onMove);
  window.removeEventListener('pointerup', pendingDrag.onCancel);
  window.removeEventListener('pointercancel', pendingDrag.onCancel);
  window.removeEventListener('scroll', pendingDrag.onCancel, true);
  pendingDrag = null;
}

function blockTouchScroll(e) {
  if (drag) e.preventDefault();
}

function armDrag(e, rec) {
  if (drag || pendingDrag || !rec.props.canReorder || rec.props.dayCount < 2) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const handle = e.currentTarget;
  const startX = e.clientX;
  const startY = e.clientY;
  const pointerId = e.pointerId;
  const isMouse = e.pointerType === 'mouse';
  let lastY = startY;

  const fire = () => {
    cancelPendingDrag();
    beginDrag({ handle, pointerId, clientY: lastY }, rec);
  };

  const onMove = (ev) => {
    if (ev.pointerId !== pointerId) return;
    lastY = ev.clientY;
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    const dist = Math.hypot(dx, dy);
    if (isMouse) {
      if (dist >= 5) fire();
    } else if (dist > 8) {
      // User is scrolling the timeline rather than holding to reorder.
      cancelPendingDrag();
    }
  };

  const onCancel = () => cancelPendingDrag();

  pendingDrag = {
    timer: isMouse ? 0 : setTimeout(fire, 220),
    onMove,
    onCancel,
  };
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerup', onCancel, { passive: true });
  window.addEventListener('pointercancel', onCancel, { passive: true });
  window.addEventListener('scroll', onCancel, { passive: true, capture: true });
}

function beginDrag(info, rec) {
  if (drag || !rec.props.canReorder || rec.props.dayCount < 2) return;
  const { handle, pointerId, clientY } = info;
  try {
    handle.setPointerCapture(pointerId);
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
  drag = { rec, handle, items, rects, from, to: -1, gap, startY: clientY, lastY: clientY, drift, scroll0: window.scrollY, raf: 0, list, slotEl };
  rec.node.classList.add('is-dragging');
  positionDrag();
  requestAnimationFrame(() => document.body.classList.remove('drag-settle'));
  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', onDragEnd);
  window.addEventListener('pointercancel', onDragEnd);
  window.addEventListener('touchmove', blockTouchScroll, { passive: false });
  drag.raf = requestAnimationFrame(autoScrollDrag);
  if (navigator.vibrate) navigator.vibrate(10);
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
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', onDragEnd);
  window.removeEventListener('pointercancel', onDragEnd);
  window.removeEventListener('touchmove', blockTouchScroll);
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
  const nextNav = $('day-next-nav');
  effect(() => {
    const c = city();
    const d = day();
    const all = dayStops();
    const shown = shownStops();
    const filter = activeFilter();
    const selected = S.selectedKey();
    const detail = S.detailKey();
    const L = live();
    S.cpLogs();

    if (!c || !d) {
      reconcile(list, [], () => '', () => null, () => {});
      fill(empty, h('strong', {}, c ? 'No days yet' : 'Nothing loaded yet'), h('span', {}, c ? 'Tap + to add your first stop.' : 'Open your private trip in Settings.'));
      setHidden(empty, false);
      if (nextNav) setHidden(nextNav, true);
      return;
    }
    if (!shown.length) {
      reconcile(list, [], () => '', () => null, () => {});
      fill(empty,
        h('strong', {}, all.length ? 'Nothing matches this filter' : 'No stops yet'),
        h('span', {}, all.length ? 'Tap All to see the full day.' : 'Tap + to search for a place and add it to this day.'));
      setHidden(empty, false);
      if (nextNav) setHidden(nextNav, true);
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
        isOpen: detail === key,
        liveState: L ? L.status.get(key) || '' : '',
        prevStop: dayIdx > 0 ? all[dayIdx - 1] : null,
        nextStop: dayIdx >= 0 && dayIdx < all.length - 1 ? all[dayIdx + 1] : null,
        canReorder: filter === 'All',
        dayIdx,
        dayCount: all.length,
        dayLabel: d.label,
      });
      if (visIdx < shown.length - 1) {
        const nextShown = shown[visIdx + 1];
        const nextDayIdx = all.indexOf(nextShown);
        const skippedBetween = dayIdx >= 0 && nextDayIdx >= 0 ? nextDayIdx - dayIdx - 1 : 0;
        if (skippedBetween > 0) {
          rows.push({ type: 'gap', key: `g:${key}`, count: skippedBetween });
        } else {
          let hop = stop.transitNext || '';
          if (!hop) hop = detailsFor(nextShown, c.name).gettingHere || '';
          if (String(hop).trim()) rows.push({ type: 'hop', key: `h:${key}`, text: hop, from: stop, to: nextShown, cityName: c.name });
        }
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
        if (r.type === 'gap') return { node: h('li', { class: 'tl-gap' }) };
        if (r.type === 'now') return { node: h('li', { class: 'tl-now' }, h('span', { class: 'tl-now-pill' }), h('span', { class: 'tl-now-line' })) };
        const periodIcon = r.period === 'Morning' ? 'sunrise' : r.period === 'Evening' ? 'moon' : 'sun';
        const node = h('li', { class: 'tl-period', 'aria-hidden': 'true' },
          h('span', { class: 'tl-period-label' }, icon(periodIcon, 'tl-period-icon'), r.period),
          h('span', { class: 'tl-period-rule' }));
        markEntering(node, index);
        return { node };
      },
      (rec, r) => {
        if (r.type === 'stop') updateStopRow(rec, r);
        else if (r.type === 'hop') updateHopRow(rec, r);
        else if (r.type === 'gap') setText(rec.node, `${plural(r.count, 'stop')} hidden by filter`);
        else if (r.type === 'now') setText(rec.node.firstChild, formatClock(r.mins));
      }
    );

    if (nextNav) {
      const prv = prevStep();
      const nxt = nextStep();
      if (!prv && !nxt) {
        setHidden(nextNav, true);
      } else {
        const navBtns = [];
        if (prv) {
          const pp = dayParts(prv.day.label, prv.dayIdx);
          const isPrevCity = prv.kind === 'city';
          navBtns.push(h('button', {
            class: `day-nav-btn is-prev${isPrevCity ? ' is-city' : ''}`,
            type: 'button',
            onClick: () => {
              if (isPrevCity) hooks.actions.selectCity(prv.cityIdx, prv.dayIdx);
              else hooks.actions.selectDay(prv.dayIdx);
            },
          },
          icon('chevron-left'),
          h('span', { class: 'day-nav-text' },
            h('span', { class: 'day-nav-kicker' }, isPrevCity ? `Previous city · ${pp.shortLabel}` : 'Previous'),
            h('strong', {}, isPrevCity ? cityLabel(prv.city.name) : pp.shortLabel))));
        }
        if (nxt) {
          const np = dayParts(nxt.day.label, nxt.dayIdx);
          const isNextCity = nxt.kind === 'city';
          navBtns.push(h('button', {
            class: `day-nav-btn is-next${isNextCity ? ' is-city' : ''}`,
            type: 'button',
            onClick: () => {
              if (isNextCity) hooks.actions.selectCity(nxt.cityIdx, nxt.dayIdx);
              else hooks.actions.selectDay(nxt.dayIdx);
            },
          },
          h('span', { class: 'day-nav-text' },
            h('span', { class: 'day-nav-kicker' }, isNextCity ? `Next city · ${np.shortLabel}` : `Next day · ${np.shortLabel}`),
            h('strong', {}, isNextCity ? cityLabel(nxt.city.name) : (np.subtitle || np.shortLabel))),
          icon('chevron-right')));
        }
        fill(nextNav, ...navBtns);
        setHidden(nextNav, false);
      }
    }
  });

  // One-handed horizontal swipe between days on touch devices
  const pane = $('timeline-pane');
  if (pane && !pane.dataset.swipeWired) {
    pane.dataset.swipeWired = '1';
    let sx = 0;
    let sy = 0;
    let activeSwipe = false;
    pane.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || e.target.closest('.day-strip, .filter-chips, .drag-handle, input, textarea, select')) {
        activeSwipe = false;
        return;
      }
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      activeSwipe = true;
    }, { passive: true });
    pane.addEventListener('touchend', (e) => {
      if (!activeSwipe || !e.changedTouches.length) return;
      activeSwipe = false;
      const dx = e.changedTouches[0].clientX - sx;
      const dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) < 68 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
      const step = dx < 0 ? nextStep() : prevStep();
      if (!step) return;
      if (step.kind === 'city') hooks.actions.selectCity(step.cityIdx, step.dayIdx);
      else hooks.actions.selectDay(step.dayIdx);
    }, { passive: true });
  }
}

/* ---------- Trip / info pane ---------- */

export function viewInfo() {
  const routeCard = $('trip-route-card');
  const routeList = $('trip-route-list');
  const routeSummary = $('trip-route-summary');

  effect(() => {
    const allCities = cities();
    if (!routeCard || !routeList) return;
    if (allCities.length < 2) {
      setHidden(routeCard, true);
      return;
    }
    const active = activeCityIdx();
    const groups = cityGroups();
    const totalStops = allCities.reduce((sum, cc) => sum + (cc.days || []).reduce((n, dd) => n + (dd.stops || []).length, 0), 0);
    setText(routeSummary, `${allCities.length} cities · ${totalStops} stops`);

    const makeRouteBtn = (item) => {
      const status = cityStatusBadge(item);
      const isActive = item.idx === active;
      return h('button', {
        class: `route-row${isActive ? ' active' : ''}${item.status === 'past' ? ' is-past' : ''}${item.status === 'today' || item.status === 'active' ? ' is-now' : ''}`,
        type: 'button',
        onClick: () => {
          hooks.actions.selectCity(item.idx);
          hooks.actions.setTab('plan');
        },
      },
      h('span', { class: 'route-dot', 'aria-hidden': 'true' }, item.status === 'past' ? icon('check') : null),
      h('span', { class: 'route-text' },
        h('span', { class: 'route-top' },
          h('strong', { class: 'route-name' }, cityLabel(item.city.name)),
          status ? h('span', { class: `city-status tone-${status.tone}` }, status.text) : null),
        h('span', { class: 'route-meta' }, cityMetaLine(item.city))),
      icon('chevron-right', 'glance-chevron'));
    };

    const parts = [];
    if (groups.currentAndUpcoming.length) {
      if (groups.past.length) parts.push(h('p', { class: 'route-group-label' }, 'Now and coming up'));
      parts.push(h('div', { class: 'route-group' }, ...groups.currentAndUpcoming.map(makeRouteBtn)));
    }
    if (groups.past.length) {
      parts.push(h('p', { class: 'route-group-label is-past' }, 'Earlier on this trip'));
      parts.push(h('div', { class: 'route-group is-past' }, ...groups.past.map(makeRouteBtn)));
    }
    fill(routeList, ...parts);
    setHidden(routeCard, false);
  });

  effect(() => {
    const c = city();
    const p = S.payload();
    const safeSheet = safeHttpsUrl(p && p.sheetUrl);
    const sheetLink = $('sheet-link');
    if (safeSheet) sheetLink.href = safeSheet;
    setHidden(sheetLink, !safeSheet);

    setText($('overview-title'), c ? cityLabel(c.name) : 'No trip loaded');
    setText($('city-date-range'), c ? c.dateRange || '' : 'Open your private trip in Settings or try the sample.');
    const infoAlert = $('info-alert-copy');
    if (c && c.alert) {
      const chunks = String(c.alert)
        .split(/\s+(?=(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+\d{1,2}\s+[A-Z][a-z]{2}\b|Carry\s+|Buy\s+Fri\b)/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (chunks.length > 1) fill(infoAlert, ...chunks.map((ch) => h('p', {}, ch)));
      else setText(infoAlert, c.alert);
    } else {
      setText(infoAlert, '');
    }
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
        const done = stops.filter((s) => s.done).length;
        setText(btn.children[0].children[0], labelIsToday(x.d.label, t, c) ? 'Today' : p.weekday || 'Day');
        setText(btn.children[0].children[1], p.dateNum);
        setText(btn.children[1].children[0], p.subtitle || p.shortLabel);
        setText(btn.children[1].children[1], [plural(stops.length, 'stop'), done ? `${done}/${stops.length} done` : '', must ? `${must} must-see` : '', stops.length ? dayTimeSpan(stops).replace(' - ', '–') : ''].filter(Boolean).join(' · '));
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
    const ts = last ? `at ${last.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'from a saved copy';
    const detail = $('sync-detail-text');
    const connectBtn = $('info-connect-btn');
    const shareBtn = $('info-share-btn');
    const wa = $('info-whatsapp-btn');
    const label = (btn, text) => setText(btn.querySelector('span'), text);
    if (m === 'sheet') {
      setText(detail, `Synced with your Google Sheet ${ts}. Changes show up on every device you use.`);
      label(connectBtn, 'Sync settings');
      label(shareBtn, 'Copy partner link');
      setHidden(shareBtn, false);
      wa.href = 'https://wa.me/?text=' + encodeURIComponent(`${c ? cityLabel(c.name) : 'Trip'} itinerary and map:\n${buildPartnerShareUrl(cfg.apiUrl, cfg.accessKey)}`);
      setHidden(wa, false);
    } else if (m === 'bundle') {
      setText(detail, `Private trip loaded ${ts}. Check-offs and places you add are saved on this device.`);
      label(connectBtn, 'Trip link and settings');
      label(shareBtn, 'Copy trip link');
      setHidden(shareBtn, false);
      wa.href = 'https://wa.me/?text=' + encodeURIComponent(`${c ? cityLabel(c.name) : 'Trip'} itinerary and map (open in Safari):\n${buildMagicLinkUrl(key)}`);
      setHidden(wa, false);
    } else if (m === 'preview') {
      setText(detail, "This is a preview. Changes stay in this tab and won't touch your saved trip.");
      label(connectBtn, 'Settings');
      setHidden(shareBtn, true);
      setHidden(wa, true);
    } else {
      setText(
        detail,
        isStandalonePwa()
          ? 'This Home Screen app has its own storage, so it needs your trip link once. Tap Open private trip and paste it, or open the link in Safari and add the app again.'
          : 'This is a sample Tokyo trip. Open your private trip link, or paste it in Settings, to see your own plan.'
      );
      label(connectBtn, 'Open private trip');
      setHidden(shareBtn, true);
      setHidden(wa, true);
    }
  });

  effect(() => {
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
    const desktopTab = tab === 'info' ? 'info' : 'plan';
    document.querySelectorAll('.desktop-pane-btn').forEach((btn) => {
      btn.setAttribute('aria-selected', String(btn.dataset.desktopTab === desktopTab));
    });
  });

  const prevDayBtn = $('tabbar-prev-day');
  const nextDayBtn = $('tabbar-next-day');
  if (prevDayBtn || nextDayBtn) {
    effect(() => {
      const prv = prevStep();
      const nxt = nextStep();
      if (prevDayBtn) {
        prevDayBtn.disabled = !prv;
        if (prv) {
          const pp = dayParts(prv.day.label, prv.dayIdx);
          const lbl = prv.kind === 'city'
            ? `Previous city: ${cityLabel(prv.city.name)} (${pp.shortLabel})`
            : `Previous day: ${pp.shortLabel}`;
          prevDayBtn.setAttribute('aria-label', lbl);
          prevDayBtn.title = lbl;
        } else {
          prevDayBtn.setAttribute('aria-label', 'No previous day');
          prevDayBtn.title = 'No previous day';
        }
      }
      if (nextDayBtn) {
        nextDayBtn.disabled = !nxt;
        if (nxt) {
          const np = dayParts(nxt.day.label, nxt.dayIdx);
          const lbl = nxt.kind === 'city'
            ? `Next city: ${cityLabel(nxt.city.name)} (${np.shortLabel})`
            : `Next day: ${np.shortLabel}`;
          nextDayBtn.setAttribute('aria-label', lbl);
          nextDayBtn.title = lbl;
        } else {
          nextDayBtn.setAttribute('aria-label', 'No next day');
          nextDayBtn.title = 'No next day';
        }
      }
    });
  }
}

export const MODALS = { stop: 'stop-modal-backdrop', place: 'place-modal-backdrop', connect: 'connect-modal-backdrop', search: 'search-modal-backdrop' };

function syncBackgroundInert() {
  const modalOpen = Boolean(S.modal.peek());
  const detailModalMobile = Boolean(S.detailKey.peek()) && !S.wide.peek();
  const lockBg = modalOpen || detailModalMobile;
  ['topbar', 'workspace', 'tabbar'].forEach((id) => {
    const node = $(id);
    if (!node) return;
    if (lockBg) node.setAttribute('inert', '');
    else node.removeAttribute('inert');
  });
  const drawer = $('stop-detail-drawer');
  if (drawer) {
    const drawerOpen = Boolean(S.detailKey.peek());
    if (drawerOpen && !modalOpen) drawer.removeAttribute('inert');
    else drawer.setAttribute('inert', '');
  }
  document.body.classList.toggle('has-modal', lockBg);
}

export function viewStopDetail() {
  const drawer = $('stop-detail-drawer');
  const backdrop = $('detail-backdrop');
  const scroll = $('detail-scroll');
  const counter = $('detail-counter');
  const prevBtn = $('detail-prev');
  const nextBtn = $('detail-next');
  const footPrevBtn = $('detail-foot-prev');
  const footNextBtn = $('detail-foot-next');
  let lastKey = '';
  let lastSig = '';
  let lastFocus = null;

  if (drawer && !drawer.dataset.swipeDownWired) {
    drawer.dataset.swipeDownWired = '1';
    let sy = 0;
    let armed = false;
    drawer.addEventListener('touchstart', (e) => {
      if (S.wide.peek() || e.touches.length !== 1) return;
      if (scroll && scroll.scrollTop > 4) return;
      sy = e.touches[0].clientY;
      armed = true;
    }, { passive: true });
    drawer.addEventListener('touchend', (e) => {
      if (!armed || !e.changedTouches.length) return;
      armed = false;
      const dy = e.changedTouches[0].clientY - sy;
      if (dy > 84 && (!scroll || scroll.scrollTop <= 4)) {
        haptic(8);
        hooks.actions.closeDetail();
      }
    }, { passive: true });
  }

  effect(() => {
    const key = S.detailKey();
    const c = city();
    const d = day();
    const all = dayStops();
    const shown = shownStops();
    const L = live();
    const wide = S.wide();
    S.modal();

    const stop = key && c && d ? shown.find((s) => stopKey(c.name, d.label, s) === key) || all.find((s) => stopKey(c.name, d.label, s) === key) : null;
    const isOpen = Boolean(stop);

    drawer.dataset.open = String(isOpen);
    backdrop.dataset.open = String(isOpen);
    drawer.setAttribute('aria-modal', wide ? 'false' : 'true');
    document.body.classList.toggle('has-detail', isOpen);
    syncBackgroundInert();

    if (!isOpen) {
      if (lastKey && !wide && lastFocus && typeof lastFocus.focus === 'function') {
        try {
          lastFocus.focus({ preventScroll: true });
        } catch (_err) {
          // focus is best effort
        }
      }
      lastKey = '';
      lastSig = '';
      lastFocus = null;
      return undefined;
    }

    if (!lastKey) lastFocus = untrack(() => document.activeElement);
    const visIdx = shown.indexOf(stop);
    const dayIdx = all.indexOf(stop);
    const num = dayIdx >= 0 ? dayIdx + 1 : (visIdx >= 0 ? visIdx + 1 : 1);
    const navList = visIdx >= 0 ? shown : all;
    const navIdx = visIdx >= 0 ? visIdx : dayIdx;
    const atFirst = navIdx <= 0;
    const atLast = navIdx < 0 || navIdx >= navList.length - 1;
    setText(counter, `Stop ${navIdx + 1} of ${navList.length}`);
    prevBtn.disabled = atFirst;
    nextBtn.disabled = atLast;
    if (footPrevBtn) footPrevBtn.disabled = atFirst;
    if (footNextBtn) footNextBtn.disabled = atLast;

    const prevStop = dayIdx > 0 ? all[dayIdx - 1] : null;
    const nextStop = dayIdx >= 0 && dayIdx < all.length - 1 ? all[dayIdx + 1] : null;
    const liveState = L ? L.status.get(key) || '' : '';
    const cpLogSig = JSON.stringify((S.cpLogs()[key] || null));
    const nowDate = S.now();
    const nowMinSig = nowDate ? nowDate.getHours() * 60 + nowDate.getMinutes() : '';
    const sig = [
      stopSignature(stop),
      num,
      c.name,
      d.label,
      liveState,
      String(S.preferSimple()),
      cpLogSig,
      nowMinSig,
      prevStop ? stopSignature(prevStop) : '',
      nextStop ? stopSignature(nextStop) : '',
    ].join('|');

    if (sig !== lastSig) {
      lastSig = sig;
      fill(scroll, ...buildStopDetailContent({
        stop,
        key,
        cityName: c.name,
        prevStop,
        nextStop,
        num,
        liveState,
        dayLabel: d.label,
      }));
    }
    if (key !== lastKey) {
      lastKey = key;
      scroll.scrollTop = 0;
    }

    const onKey = (e) => {
      if (S.modal.peek()) return;
      const lightbox = $('photo-lightbox');
      if (lightbox && lightbox.open) return;
      const tag = (e.target && e.target.tagName) || '';
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable);
      if (e.key === 'Escape') {
        hooks.actions.closeDetail();
      } else if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          hooks.actions.stepDetail(-1);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          hooks.actions.stepDetail(1);
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
}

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
    syncBackgroundInert();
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
