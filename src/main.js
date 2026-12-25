/* City Flow entry point: actions, event wiring, service worker, and startup. */
import { $, setText, wirePhotoLightbox } from './dom.js';
import { makeDemoPayload, saveDemoPayload, loadDemoPayload } from './demo.js';
import {
  CACHE_KEY, BUNDLE_LOCAL_STORAGE, BUNDLE_DONE_STORAGE, ALT_OPS_STORAGE,
  COMPACT_HEADER_AFTER_PX, S, ui, hooks, batch, effect, minuteNow,
  cities, activeCityIdx, activeDayIdx, city, day, dayStops, shownStops, mode, live, cityGroups, tripDateContext,
  nextStep, prevStep,
  keyFor, stopKey, hasCoords,
  sortStopsChronologically, pickDefaultDayIndex, setPayloadWithSchedule,
  showToast, setSyncIndicator, rekeyStop, resetSelection, syncTopbarHeightVar,
} from './store.js';
import { safeHttpsUrl, safeAppsScriptUrl, parseOptionalCoord, dayParts, cityLabel } from './format.js';
import {
  isStandalonePwa, loadStoredConfig, saveStoredConfig,
  extractBundleKey, extractPartnerLink,
  loadStoredBundleKey, saveStoredBundleKey, loadBundleLocal, loadLiveCache,
  decodePreviewParam, applyPreviewPayload, loadPreviewJsonText,
  checkHashAutoConnect, buildPartnerShareUrl, buildMagicLinkUrl,
  buildWeatherSheetSyncUrl, fetchLivePayload, fetchEncryptedBundle,
  postMutation, persistReorder, reorderTransit, undoTransit, planSwap, persistPatch, logAltOp,
} from './sync.js';
import {
  MODALS, viewTheme, viewTopbar, viewSync, viewDayStrip, viewHero, viewAlert,
  viewFilters, viewTimeline, viewStopDetail, viewInfo, viewTabs, viewModals, viewToast,
} from './timeline.js';
import { mapState, fitMapToBounds, zoomMap, viewMap, viewMapCards, viewDock } from './map.js';
import {
  connForm, openAltSearch, openPlaceModal, viewPlaceModal, wirePlaceModal,
  openStopModal, closeStopModal, viewConnectModal, openConnectModal, copyTextSafe,
  openSearchModal, viewSearchModal, wireSearchModal,
} from './modals.js';

const tabScrollY = { plan: 0, info: 0 };

const actions = {
  selectCity(idx, explicitDayIdx) {
    const list = cities.peek();
    const target = list[idx];
    if (!target) return;
    const hasExplicitDay = typeof explicitDayIdx === 'number' && explicitDayIdx >= 0 && explicitDayIdx < (target.days || []).length;
    tabScrollY.plan = 0;
    batch(() => {
      ui.cityPickedByUser = true;
      ui.selectedCityName = target.name;
      S.cityIdx.set(idx);
      ui.dayPickedByUser = hasExplicitDay;
      S.dayIdx.set(hasExplicitDay ? explicitDayIdx : pickDefaultDayIndex(target, S.now.peek(), tripDateContext.peek()));
      S.filter.set('All');
      S.selectedKey.set(null);
      S.detailKey.set(null);
      S.expanded.set(new Set());
      S.cityMenuOpen.set(false);
    });
    document.body.classList.remove('header-compact');
    window.scrollTo({ top: 0, behavior: S.reducedMotion.peek() ? 'auto' : 'smooth' });
  },
  selectDay(idx) {
    if (idx === activeDayIdx.peek()) return;
    tabScrollY.plan = 0;
    batch(() => {
      ui.dayPickedByUser = true;
      S.dayIdx.set(idx);
      S.filter.set('All');
      S.selectedKey.set(null);
      S.detailKey.set(null);
    });
    document.body.classList.remove('header-compact');
    if (S.tab.peek() === 'plan' || S.wide.peek()) {
      const hero = $('day-hero');
      const top = hero ? hero.getBoundingClientRect().top + window.scrollY - (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-h')) || 0) - 12 : 0;
      if (window.scrollY > top) window.scrollTo({ top: Math.max(0, top), behavior: S.reducedMotion.peek() ? 'auto' : 'smooth' });
    }
  },
  stepDay(delta) {
    const step = delta > 0 ? nextStep.peek() : prevStep.peek();
    if (!step) return false;
    if (step.kind === 'city') actions.selectCity(step.cityIdx, step.dayIdx);
    else actions.selectDay(step.dayIdx);
    return true;
  },
  jumpToToday() {
    const groups = cityGroups.peek();
    const def = groups && groups.defaultTarget;
    const list = cities.peek();
    if (!def || !list[def.cityIdx]) return;
    batch(() => {
      ui.cityPickedByUser = false;
      ui.selectedCityName = list[def.cityIdx].name;
      ui.dayPickedByUser = false;
      S.cityIdx.set(def.cityIdx);
      S.dayIdx.set(def.dayIdx);
      S.filter.set('All');
      S.selectedKey.set(null);
      S.detailKey.set(null);
      S.cityMenuOpen.set(false);
      S.tab.set('plan');
    });
    document.body.classList.remove('header-compact');
    window.scrollTo({ top: 0, behavior: 'auto' });
    requestAnimationFrame(() => {
      const l = live.peek();
      const target = l && (l.current || l.next);
      if (target) {
        const node = document.querySelector(`.tl-item[data-key="${CSS.escape(target.key)}"]`);
        if (node) {
          const rect = node.getBoundingClientRect();
          if (rect.top > window.innerHeight * 0.65) {
            node.scrollIntoView({ behavior: S.reducedMotion.peek() ? 'auto' : 'smooth', block: 'center' });
          }
        }
      }
    });
  },
  jumpToStop(targetCityIdx, targetDayIdx, key) {
    const list = cities.peek();
    const targetCity = list[targetCityIdx];
    if (!targetCity) return;
    batch(() => {
      ui.cityPickedByUser = true;
      ui.selectedCityName = targetCity.name;
      ui.dayPickedByUser = true;
      S.cityIdx.set(targetCityIdx);
      S.dayIdx.set(Math.max(0, Math.min(targetDayIdx, (targetCity.days || []).length - 1)));
      S.filter.set('All');
      S.cityMenuOpen.set(false);
      S.modal.set(null);
      S.tab.set('plan');
      if (key) {
        ui.selectSource = 'search';
        S.selectedKey.set(key);
        S.detailKey.set(key);
      } else {
        S.detailKey.set(null);
      }
    });
    document.body.classList.remove('header-compact');
    if (key) {
      requestAnimationFrame(() => {
        const node = document.querySelector(`.tl-item[data-key="${CSS.escape(key)}"]`);
        if (node) node.scrollIntoView({ behavior: S.reducedMotion.peek() ? 'auto' : 'smooth', block: 'center' });
      });
    } else {
      window.scrollTo({ top: 0, behavior: S.reducedMotion.peek() ? 'auto' : 'smooth' });
    }
  },
  toggleDone(stop) {
    const c = city.peek();
    if (!c || !stop) return;
    const nextDone = !stop.done;
    const label = stop.name.split(':')[0];
    postMutation({
      action: 'toggle',
      city: c.name,
      row: stop.row,
      expectedName: stop.name,
      done: nextDone,
    })
      .then(() => {
        showToast(nextDone ? `Checked off ${label}` : `Unchecked ${label}`, 'ok', {
          label: 'Undo',
          run: () => postMutation({
            action: 'toggle',
            city: c.name,
            row: stop.row,
            expectedName: stop.name,
            done: !nextDone,
          }).catch(() => {}),
        });
      })
      .catch(() => {});
  },
  setFilter(f) {
    S.filter.set(f);
  },
  openDetail(key) {
    if (!key) return;
    const closing = S.wide.peek() && S.detailKey.peek() === key;
    batch(() => {
      if (closing) {
        S.detailKey.set(null);
      } else {
        ui.selectSource = 'list';
        S.selectedKey.set(key);
        S.detailKey.set(key);
        S.mapFocus.set({ key, zoom: false, n: (ui.focusSeq += 1) });
      }
    });
  },
  closeDetail() {
    S.detailKey.set(null);
  },
  stepDetail(delta) {
    const c = city.peek();
    const d = day.peek();
    const cur = S.detailKey.peek();
    if (!c || !d || !cur) return;
    const shown = shownStops.peek();
    const all = dayStops.peek();
    const list = shown.some((s) => stopKey(c.name, d.label, s) === cur) ? shown : all;
    const idx = list.findIndex((s) => stopKey(c.name, d.label, s) === cur);
    const nextStop = list[idx + delta];
    if (!nextStop) return;
    const nextKey = stopKey(c.name, d.label, nextStop);
    batch(() => {
      ui.selectSource = 'details';
      S.selectedKey.set(nextKey);
      S.detailKey.set(nextKey);
      S.mapFocus.set({ key: nextKey, zoom: false, n: (ui.focusSeq += 1) });
    });
  },
  toggleStop(key) {
    actions.openDetail(key);
  },
  selectStop(key, source) {
    ui.selectSource = source || '';
    S.selectedKey.set(key);
  },
  focusStop(stop) {
    const key = keyFor(stop);
    if (!hasCoords(stop)) {
      showToast('No map location for this stop yet', 'info');
      return;
    }
    batch(() => {
      ui.selectSource = 'focus';
      S.selectedKey.set(key);
      if (!S.wide.peek()) S.tab.set('map');
      S.mapFocus.set({ key, zoom: true, n: (ui.focusSeq += 1) });
    });
  },
  reorderStop(stop, toIndex) {
    const c = city.peek();
    const d = day.peek();
    if (!c || !d) return;
    const from = d.stops.indexOf(stop);
    const to = Math.max(0, Math.min(d.stops.length - 1, toIndex));
    if (from < 0 || to === from) return;
    const origRow = stop.row;
    const targetRow = d.stops[to].row;
    const oldStops = d.stops.slice();
    const before = {};
    const transit = reorderTransit(d.stops, from, to, before);
    const body = {
      action: 'reorder', city: c.name, day: d.label,
      row: origRow, targetRow, expectedName: stop.name, toIndex: to, transit,
    };
    const label = stop.name.split(':')[0];
    persistReorder(body, from, to)
      .then((res) => {
        if (res && res.conflict) return;
        const movedRow = res && typeof res.row === 'number' ? res.row : origRow;
        showToast(`Moved ${label} to stop ${to + 1}`, 'ok', {
          label: 'Undo',
          run: () => persistReorder(
            Object.assign({}, body, {
              row: movedRow, targetRow: origRow, toIndex: from,
              transit: undoTransit(before, oldStops, c.name, d.label),
            }),
            to,
            from
          ).catch(() => {}),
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
    batch(() => {
      ui.selectSource = 'details';
      S.selectedKey.set(key);
      S.detailKey.set(key);
      S.mapFocus.set({ key, zoom: false, n: (ui.focusSeq += 1) });
    });
  },
  setTab(tab) {
    const prevTab = S.tab.peek();
    if (prevTab === tab) return;
    if (prevTab === 'plan' || prevTab === 'info') {
      tabScrollY[prevTab] = window.scrollY;
    }
    batch(() => {
      S.tab.set(tab);
      if (tab === 'info') S.detailKey.set(null);
      // Opening the map on a live day with nothing picked: start on the
      // stop you are at (or heading to), not stop 1.
      if (tab === 'map' && !S.selectedKey.peek()) {
        const l = live.peek();
        const pick = l && (l.current || l.next);
        if (pick && hasCoords(pick.stop)) {
          ui.selectSource = 'live';
          S.selectedKey.set(pick.key);
          S.mapFocus.set({ key: pick.key, zoom: false, n: (ui.focusSeq += 1) });
        }
      }
    });
    if (tab === 'plan' || tab === 'info') {
      const savedY = tabScrollY[tab] || 0;
      requestAnimationFrame(() => window.scrollTo({ top: savedY, behavior: 'auto' }));
    }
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

hooks.actions = actions;
hooks.openConnectModal = openConnectModal;
hooks.openStopModal = openStopModal;
hooks.closeStopModal = closeStopModal;
hooks.openPlaceModal = openPlaceModal;
hooks.openAltSearch = openAltSearch;
hooks.openSearchModal = openSearchModal;

function wireSheetSwipe(el, onDismiss, scrollEl) {
  if (!el) return;
  let startX = 0;
  let startY = 0;
  let dy = 0;
  let active = false;
  let axis = '';
  let startTime = 0;

  el.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || S.wide.peek()) return;
    const onHandle = Boolean(e.target.closest('.sheet-grabber, .sheet-header, .city-menu-grabber, .city-menu-head, .detail-grabber, .detail-bar'));
    const scroller = typeof scrollEl === 'function' ? scrollEl() : (scrollEl || el);
    if (!onHandle && scroller && scroller.scrollTop > 2) return;
    active = true;
    axis = '';
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    dy = 0;
    startTime = Date.now();
  }, { passive: true });

  el.addEventListener('touchmove', (e) => {
    if (!active || e.touches.length !== 1) return;
    const nextDx = e.touches[0].clientX - startX;
    const nextDy = e.touches[0].clientY - startY;
    if (!axis) {
      if (Math.max(Math.abs(nextDx), Math.abs(nextDy)) < 10) return;
      if (Math.abs(nextDx) > Math.abs(nextDy) * 1.15) {
        active = false;
        return;
      }
      axis = 'y';
    }
    if (nextDy <= 0) {
      if (dy > 0) {
        dy = 0;
        el.style.transform = '';
      }
      return;
    }
    if (!el.classList.contains('is-swiping') && nextDy > 8) {
      el.classList.add('is-swiping');
    }
    if (el.classList.contains('is-swiping')) {
      dy = nextDy;
      el.style.transform = `translate3d(0, ${Math.round(dy)}px, 0)`;
    }
  }, { passive: true });

  const finish = () => {
    if (!active) return;
    active = false;
    axis = '';
    const wasSwiping = el.classList.contains('is-swiping');
    el.classList.remove('is-swiping');
    el.style.transform = '';
    if (!wasSwiping) return;
    const velocity = dy / Math.max(1, Date.now() - startTime);
    if (dy > 96 || (dy > 44 && velocity > 0.45)) onDismiss();
  };
  el.addEventListener('touchend', finish, { passive: true });
  el.addEventListener('touchcancel', finish, { passive: true });
}

const SWIPE_IGNORE_DEFAULT = '.day-strip, .filter-chips, .tl-grip, .photo-strip, .photo-track, .photo-gallery, input, textarea, select, [contenteditable]';

function wireHorizontalSwipe(el, opts) {
  if (!el) return;
  const ignoreSelector = opts.ignoreSelector || SWIPE_IGNORE_DEFAULT;
  const edgeMargin = typeof opts.edgeMargin === 'number' ? opts.edgeMargin : 24;
  let startX = 0;
  let startY = 0;
  let dx = 0;
  let axis = '';
  let active = false;
  let startTime = 0;

  el.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    if (opts.canStart && !opts.canStart(e)) return;
    const x = e.touches[0].clientX;
    // Leave screen edges free for iOS Safari / Android native Back-Forward gestures.
    if (x < edgeMargin || x > window.innerWidth - edgeMargin) return;
    if (e.target && e.target.closest && e.target.closest(ignoreSelector)) return;
    active = true;
    axis = '';
    dx = 0;
    startX = x;
    startY = e.touches[0].clientY;
    startTime = Date.now();
  }, { passive: true });

  el.addEventListener('touchmove', (e) => {
    if (!active || e.touches.length !== 1) return;
    const nextDx = e.touches[0].clientX - startX;
    const nextDy = e.touches[0].clientY - startY;
    if (!axis) {
      if (Math.max(Math.abs(nextDx), Math.abs(nextDy)) < 12) return;
      if (Math.abs(nextDx) > Math.abs(nextDy) * 1.35) {
        axis = 'x';
      } else {
        active = false;
        return;
      }
    }
    dx = nextDx;
    if (opts.onMove) opts.onMove(dx);
  }, { passive: true });

  const finish = (cancelled) => {
    if (!active) return;
    const wasX = axis === 'x';
    const finalDx = dx;
    const elapsed = Math.max(1, Date.now() - startTime);
    active = false;
    axis = '';
    dx = 0;
    if (opts.onEnd) opts.onEnd();
    if (cancelled || !wasX) return;
    const velocity = Math.abs(finalDx) / elapsed;
    if (Math.abs(finalDx) > 56 || (Math.abs(finalDx) > 32 && velocity > 0.45)) {
      if (opts.onSwipe) opts.onSwipe(finalDx < 0 ? 1 : -1);
    }
  };
  el.addEventListener('touchend', () => finish(false), { passive: true });
  el.addEventListener('touchcancel', () => finish(true), { passive: true });
}

function wireOverlayHistory() {
  if (!window.history || typeof window.history.pushState !== 'function') return;
  let overlayPushed = false;
  let suppressNextPop = false;

  const hasAnyOverlay = () => {
    const lightbox = $('photo-lightbox');
    return Boolean((lightbox && lightbox.open) || S.modal.peek() || S.detailKey.peek() || S.cityMenuOpen.peek());
  };

  effect(() => {
    const open = Boolean(S.modal() || S.detailKey() || S.cityMenuOpen());
    if (open && !overlayPushed) {
      try {
        window.history.pushState({ cfOverlay: true }, '', window.location.href);
        overlayPushed = true;
      } catch (_err) {
        // Ignore history restrictions in sandboxed environments
      }
    } else if (!open && overlayPushed && !hasAnyOverlay()) {
      overlayPushed = false;
      if (window.history.state && window.history.state.cfOverlay) {
        suppressNextPop = true;
        window.history.back();
      }
    }
  });

  window.addEventListener('popstate', () => {
    if (suppressNextPop) {
      suppressNextPop = false;
      return;
    }
    if (!overlayPushed && !hasAnyOverlay()) return;
    const lightbox = $('photo-lightbox');
    let closedOne = false;
    if (lightbox && lightbox.open) {
      if (typeof lightbox.close === 'function') lightbox.close();
      else lightbox.removeAttribute('open');
      closedOne = true;
    } else if (S.modal.peek()) {
      if (S.modal.peek() === 'stop') closeStopModal();
      else actions.closeModal();
      closedOne = true;
    } else if (S.detailKey.peek()) {
      actions.closeDetail();
      closedOne = true;
    } else if (S.cityMenuOpen.peek()) {
      S.cityMenuOpen.set(false);
      closedOne = true;
    }

    if (closedOne && hasAnyOverlay()) {
      // Another overlay is still open underneath; keep a guard entry for the next Back gesture.
      try {
        window.history.pushState({ cfOverlay: true }, '', window.location.href);
        overlayPushed = true;
      } catch (_err) {
        overlayPushed = false;
      }
    } else {
      overlayPushed = false;
    }
  });
}

function wireEvents() {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => actions.setTab(btn.dataset.target));
  });
  document.querySelectorAll('.desktop-pane-btn').forEach((btn) => {
    btn.addEventListener('click', () => actions.setTab(btn.dataset.desktopTab));
  });

  const tabPrevDay = $('tabbar-prev-day');
  if (tabPrevDay) tabPrevDay.addEventListener('click', () => actions.stepDay(-1));
  const tabNextDay = $('tabbar-next-day');
  if (tabNextDay) tabNextDay.addEventListener('click', () => actions.stepDay(1));

  $('city-switch').addEventListener('click', () => {
    if (cities.peek().length > 1) S.cityMenuOpen.update((v) => !v);
  });

  const cityBackdrop = $('city-menu-backdrop');
  if (cityBackdrop) {
    cityBackdrop.addEventListener('click', () => S.cityMenuOpen.set(false));
  }
  wireSheetSwipe($('city-menu'), () => S.cityMenuOpen.set(false), () => $('city-menu').querySelector('.city-menu-list'));

  const detailBackdrop = $('detail-backdrop');
  if (detailBackdrop) detailBackdrop.addEventListener('click', () => actions.closeDetail());
  const closeDetailBtn = $('close-detail-drawer');
  if (closeDetailBtn) closeDetailBtn.addEventListener('click', () => actions.closeDetail());
  const detailPrevBtn = $('detail-prev');
  if (detailPrevBtn) detailPrevBtn.addEventListener('click', () => actions.stepDetail(-1));
  const detailNextBtn = $('detail-next');
  if (detailNextBtn) detailNextBtn.addEventListener('click', () => actions.stepDetail(1));
  const detailFootPrev = $('detail-foot-prev');
  if (detailFootPrev) detailFootPrev.addEventListener('click', () => actions.stepDetail(-1));
  const detailFootNext = $('detail-foot-next');
  if (detailFootNext) detailFootNext.addEventListener('click', () => actions.stepDetail(1));
  const detailFootClose = $('detail-foot-close');
  if (detailFootClose) detailFootClose.addEventListener('click', () => actions.closeDetail());

  wireSheetSwipe($('stop-detail-drawer'), () => actions.closeDetail(), $('detail-scroll'));
  wireHorizontalSwipe($('stop-detail-drawer'), {
    canStart: () => Boolean(S.detailKey.peek()) && !S.modal.peek(),
    onMove: (dx) => {
      const scroller = $('detail-scroll');
      if (!scroller) return;
      const clamped = Math.max(-44, Math.min(44, dx * 0.35));
      scroller.style.transition = 'none';
      scroller.style.transform = `translate3d(${Math.round(clamped)}px, 0, 0)`;
    },
    onEnd: () => {
      const scroller = $('detail-scroll');
      if (!scroller) return;
      scroller.style.transition = '';
      scroller.style.transform = '';
    },
    onSwipe: (dir) => actions.stepDetail(dir),
  });

  const swipeHint = $('swipe-hint');
  wireHorizontalSwipe($('timeline-pane'), {
    canStart: () => (
      (S.tab.peek() === 'plan' || S.wide.peek())
      && !S.modal.peek()
      && !S.detailKey.peek()
      && !S.cityMenuOpen.peek()
      && !document.body.classList.contains('is-reordering')
    ),
    onMove: (dx) => {
      if (!swipeHint) return;
      const target = dx < 0 ? nextStep.peek() : prevStep.peek();
      if (!target) {
        swipeHint.dataset.side = '';
        swipeHint.dataset.ready = 'false';
        return;
      }
      const p = dayParts(target.day.label, target.dayIdx);
      const label = target.kind === 'city' ? `${cityLabel(target.city.name)} · ${p.shortLabel}` : p.shortLabel;
      setText(swipeHint, dx < 0 ? `${label} ›` : `‹ ${label}`);
      swipeHint.dataset.side = dx < 0 ? 'right' : 'left';
      swipeHint.dataset.ready = String(Math.abs(dx) > 56);
    },
    onEnd: () => {
      if (!swipeHint) return;
      swipeHint.dataset.side = '';
      swipeHint.dataset.ready = 'false';
    },
    onSwipe: (dir) => actions.stepDay(dir),
  });

  wireOverlayHistory();

  const todayBtn = $('today-jump-btn');
  if (todayBtn) {
    todayBtn.addEventListener('click', () => actions.jumpToToday());
  }

  const searchBtn = $('search-header-btn');
  if (searchBtn) {
    searchBtn.addEventListener('click', () => openSearchModal());
  }

  // Desktop/iPad keyboard shortcuts: "/" or Cmd/Ctrl+K for search, "[" / "]" or Alt+Arrows for prev/next day.
  document.addEventListener('keydown', (e) => {
    if (S.modal.peek()) return;
    const lightbox = $('photo-lightbox');
    if (lightbox && lightbox.open) return;
    const tag = (e.target && e.target.tagName) || '';
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable);
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openSearchModal();
    } else if (!typing && e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      openSearchModal();
    } else if (!typing && !S.detailKey.peek() && !S.cityMenuOpen.peek()) {
      if ((!e.metaKey && !e.ctrlKey && !e.altKey && e.key === '[') || (e.altKey && e.key === 'ArrowLeft')) {
        if (actions.stepDay(-1)) e.preventDefault();
      } else if ((!e.metaKey && !e.ctrlKey && !e.altKey && e.key === ']') || (e.altKey && e.key === 'ArrowRight')) {
        if (actions.stepDay(1)) e.preventDefault();
      }
    }
  });

  $('sync-btn').addEventListener('click', () => {
    const m = mode.peek();
    if (m === 'sheet') fetchLivePayload(false);
    else if (m === 'bundle') fetchEncryptedBundle(false);
    else openConnectModal();
  });

  $('fit-map-btn').addEventListener('click', fitMapToBounds);
  const zoomInBtn = $('map-zoom-in');
  const zoomOutBtn = $('map-zoom-out');
  if (zoomInBtn) zoomInBtn.addEventListener('click', () => zoomMap(1));
  if (zoomOutBtn) zoomOutBtn.addEventListener('click', () => zoomMap(-1));
  $('connect-btn').addEventListener('click', openConnectModal);
  $('info-connect-btn').addEventListener('click', openConnectModal);
  $('info-share-btn').addEventListener('click', async () => {
    const m = mode.peek();
    if (m === 'sheet') {
      const ok = await copyTextSafe(buildPartnerShareUrl(S.config.peek().apiUrl, S.config.peek().accessKey));
      showToast(ok ? 'Partner link copied' : 'Copy failed. Open Settings to copy it.');
    } else if (m === 'bundle') {
      const ok = await copyTextSafe(buildMagicLinkUrl(S.bundleKey.peek()));
      showToast(ok ? 'Trip link copied' : 'Copy failed. Open Settings to copy it.');
    }
  });

  wirePlaceModal();
  wireSearchModal();
  $('add-stop-header-btn').addEventListener('click', () => openPlaceModal());

  $('sort-time-btn').addEventListener('click', async () => {
    const c = city.peek();
    const d = day.peek();
    if (!c || !d) return;
    if (S.config.peek().apiUrl && !S.previewMode.peek()) {
      d.stops = sortStopsChronologically(d.stops);
      S.payload.set(S.payload.peek());
    } else {
      await postMutation({ action: 'sort', city: c.name, day: d.label }).catch(() => {});
    }
    showToast('Sorted by time');
  });

  // Close sheets by tapping the dimmed backdrop or swiping down on touch devices
  Object.values(MODALS).forEach((id) => {
    const backdrop = $(id);
    const closeThis = () => (id === 'stop-modal-backdrop' ? closeStopModal() : actions.closeModal());
    backdrop.addEventListener('click', (e) => {
      if (e.target.id === id) closeThis();
    });
    const sheet = backdrop.querySelector('.sheet');
    wireSheetSwipe(sheet, closeThis, () => sheet && sheet.querySelector('.sheet-body'));
  });
  $('close-stop-modal').addEventListener('click', closeStopModal);
  $('cancel-stop-btn').addEventListener('click', closeStopModal);
  $('close-connect-modal').addEventListener('click', actions.closeModal);

  $('stop-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!ui.editing) return;
    const { city: c, stop } = ui.editing;
    const dayVal = $('field-day').value.trim();
    const nameVal = $('field-name').value.trim();
    if (!dayVal || !nameVal) {
      showToast('Add a place name and a day', 'err');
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
      showToast('Maps link must start with https://', 'err');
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

  let deleteTimer = 0;
  $('delete-stop-btn').addEventListener('click', async () => {
    if (!ui.editing || !ui.editing.stop) return;
    const btn = $('delete-stop-btn');
    if (!ui.deleteArmed) {
      ui.deleteArmed = true;
      setText(btn, 'Tap again to delete');
      clearTimeout(deleteTimer);
      deleteTimer = setTimeout(() => {
        ui.deleteArmed = false;
        setText(btn, 'Delete');
      }, 4000);
      return;
    }
    clearTimeout(deleteTimer);
    const { city: c, stop } = ui.editing;
    try {
      await postMutation({ action: 'delete', city: c.name, row: stop.row, expectedName: stop.name });
      closeStopModal();
      showToast('Stop deleted');
    } catch (_err) {
      ui.deleteArmed = false;
      setText(btn, 'Delete');
    }
  });

  [['conn-bundle-key', connForm.bundleKey], ['conn-api-url', connForm.apiUrl], ['conn-access-key', connForm.accessKey]].forEach(([id, sig]) => {
    $(id).addEventListener('input', (e) => sig.set(e.target.value));
  });

  $('unlock-bundle-btn').addEventListener('click', async () => {
    const raw = $('conn-bundle-key').value.trim();
    const partner = extractPartnerLink(raw);
    if (partner) {
      batch(() => {
        S.previewMode.set(false);
        saveStoredConfig(partner.apiUrl, partner.accessKey);
        saveStoredBundleKey('');
        resetSelection();
        actions.closeModal();
      });
      await fetchLivePayload(false);
      return;
    }
    const key = extractBundleKey(raw);
    if (!key) {
      showToast("That doesn't look like a trip link or key", 'err');
      return;
    }
    batch(() => {
      S.previewMode.set(false);
      saveStoredBundleKey(key);
      saveStoredConfig('', '');
      resetSelection();
      actions.closeModal();
    });
    await fetchEncryptedBundle(false);
  });

  $('copy-magic-link-btn').addEventListener('click', async () => {
    const key = extractBundleKey($('conn-bundle-key').value);
    if (!key) {
      showToast('Paste your trip link or key first', 'err');
      return;
    }
    const ok = await copyTextSafe(buildMagicLinkUrl(key));
    showToast(ok ? 'Trip link copied' : 'Could not copy to clipboard');
  });

  $('reset-bundle-local-btn').addEventListener('click', async () => {
    localStorage.removeItem(BUNDLE_LOCAL_STORAGE);
    localStorage.removeItem(BUNDLE_DONE_STORAGE);
    localStorage.removeItem(ALT_OPS_STORAGE);
    actions.closeModal();
    if (S.bundleKey.peek()) {
      ui.dayPickedByUser = false;
      await fetchEncryptedBundle(false);
      showToast('Your changes were cleared. Showing the published trip.');
    }
  });

  $('copy-partner-link-btn').addEventListener('click', async () => {
    const apiUrl = safeAppsScriptUrl($('conn-api-url').value);
    if (!apiUrl) {
      showToast('Paste a valid Google Apps Script /exec link first', 'err');
      return;
    }
    const ok = await copyTextSafe(buildPartnerShareUrl(apiUrl, $('conn-access-key').value || ''));
    showToast(ok ? 'Partner link copied' : 'Could not copy to clipboard');
  });

  $('copy-weather-sync-link-btn').addEventListener('click', async () => {
    const apiUrl = safeAppsScriptUrl($('conn-api-url').value);
    if (!apiUrl) {
      showToast('Paste a valid Google Apps Script /exec link first', 'err');
      return;
    }
    const ok = await copyTextSafe(buildWeatherSheetSyncUrl(apiUrl, $('conn-access-key').value || ''));
    showToast(ok ? 'Weather sync link copied' : 'Could not copy to clipboard');
  });

  $('connect-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cleanUrl = safeAppsScriptUrl($('conn-api-url').value.trim());
    if (!cleanUrl) {
      showToast('Link must be a Google Apps Script web app URL (https://script.google.com/macros/s/.../exec)', 'err');
      return;
    }
    batch(() => {
      S.previewMode.set(false);
      saveStoredConfig(cleanUrl, $('conn-access-key').value || '');
      saveStoredBundleKey('');
      resetSelection();
      actions.closeModal();
    });
    await fetchLivePayload(false);
  });

  const openPreviewBtn = $('open-preview-file-btn');
  const previewInput = $('preview-file-input');
  if (openPreviewBtn && previewInput) {
    openPreviewBtn.addEventListener('click', () => previewInput.click());
    previewInput.addEventListener('change', async () => {
      const file = previewInput.files && previewInput.files[0];
      previewInput.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        loadPreviewJsonText(text);
        actions.closeModal();
      } catch (err) {
        showToast(`Could not open JSON file: ${(err && err.message) || err}`, 'err');
      }
    });
  }

  $('use-demo-btn').addEventListener('click', () => {
    batch(() => {
      S.previewMode.set(false);
      saveStoredConfig('', '');
      saveStoredBundleKey('');
      resetSelection();
      setPayloadWithSchedule(loadDemoPayload(), false);
      setSyncIndicator('demo', 'Demo');
      actions.closeModal();
    });
    showToast('Switched to sample trip', 'info');
  });

  $('reset-demo-btn').addEventListener('click', () => {
    const fresh = makeDemoPayload();
    saveDemoPayload(fresh);
    batch(() => {
      S.previewMode.set(false);
      resetSelection();
      setPayloadWithSchedule(fresh, false);
      actions.closeModal();
    });
    showToast('Sample trip reset', 'info');
  });

  $('disconnect-btn').addEventListener('click', () => {
    localStorage.removeItem(CACHE_KEY);
    localStorage.removeItem(BUNDLE_LOCAL_STORAGE);
    localStorage.removeItem(BUNDLE_DONE_STORAGE);
    localStorage.removeItem(ALT_OPS_STORAGE);
    batch(() => {
      S.previewMode.set(false);
      saveStoredConfig('', '');
      saveStoredBundleKey('');
      resetSelection();
      setPayloadWithSchedule(loadDemoPayload(), false);
      setSyncIndicator('demo', 'Demo');
      actions.closeModal();
    });
    showToast('Cleared saved trip data', 'info');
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
    if (S.cityMenuOpen.peek() || y < COMPACT_HEADER_AFTER_PX) {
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

  window.addEventListener('hashchange', async () => {
    const hashMode = checkHashAutoConnect();
    if (hashMode && typeof hashMode === 'object' && hashMode.kind === 'preview') {
      await loadPreviewFromHashSpec(hashMode.spec);
    } else if (hashMode === 'bundle') {
      resetSelection();
      await fetchEncryptedBundle(false);
    } else if (hashMode === 'sheet') {
      resetSelection();
      await fetchLivePayload(false);
    }
  });
}

async function loadPreviewFromHashSpec(spec) {
  if (spec) {
    try {
      const parsed = await decodePreviewParam(spec);
      applyPreviewPayload(parsed);
      return true;
    } catch (err) {
      showToast(`Could not open preview link: ${(err && err.message) || err}`, 'err');
      return false;
    }
  }
  openConnectModal();
  showToast('Choose a JSON file to preview', 'info');
  return true;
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

function wireQolFeatures() {
  // #27 Refresh live clock immediately when unlocking phone or returning to tab
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      S.now.set(minuteNow());
    }
  });

  // #18 Online/Offline status pill
  const topbar = $('topbar');
  let offlinePill = null;
  const syncOnline = () => {
    const isOn = navigator.onLine !== false;
    S.online.set(isOn);
    if (!isOn) {
      if (!offlinePill && topbar) {
        offlinePill = document.createElement('div');
        offlinePill.className = 'offline-pill';
        offlinePill.textContent = 'Offline · saved copy';
        topbar.appendChild(offlinePill);
      }
      if (offlinePill) offlinePill.hidden = false;
    } else if (offlinePill) {
      offlinePill.hidden = true;
    }
  };
  window.addEventListener('online', () => {
    syncOnline();
    showToast('Back online', 'ok');
  });
  window.addEventListener('offline', () => {
    syncOnline();
    showToast("You're offline. Using your saved copy.", 'ok');
  });
  syncOnline();

  // #26 Tap already-active bottom tab to scroll smoothly back to top
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.classList.contains('active') && window.scrollY > 40) {
        window.scrollTo({ top: 0, behavior: S.reducedMotion.peek() ? 'auto' : 'smooth' });
      }
    });
  });

  // #6 Pull-to-refresh at top of mobile timeline
  let ptrStartY = 0;
  let ptrArmed = false;
  window.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1 && window.scrollY <= 0 && !S.modal.peek() && !S.detailKey.peek()) {
      ptrStartY = e.touches[0].clientY;
      ptrArmed = true;
    } else {
      ptrArmed = false;
    }
  }, { passive: true });
  window.addEventListener('touchend', (e) => {
    if (!ptrArmed || !e.changedTouches.length) return;
    ptrArmed = false;
    const dy = e.changedTouches[0].clientY - ptrStartY;
    if (dy > 88 && window.scrollY <= 0) {
      const syncBtn = $('sync-btn');
      if (syncBtn) syncBtn.click();
    }
  }, { passive: true });

  // #5 Floating "Back to Now" pill when viewing Today and scrolled away
  const nowFab = document.createElement('button');
  nowFab.type = 'button';
  nowFab.className = 'now-fab';
  nowFab.hidden = true;
  nowFab.textContent = 'Back to now';
  nowFab.addEventListener('click', () => {
    const l = live.peek();
    const target = l && (l.current || l.next);
    if (!target) return;
    const node = document.querySelector(`.tl-item[data-key="${CSS.escape(target.key)}"]`);
    if (node) node.scrollIntoView({ behavior: S.reducedMotion.peek() ? 'auto' : 'smooth', block: 'center' });
  });
  document.body.appendChild(nowFab);
  const updateNowFab = () => {
    const l = live.peek();
    const target = l && (l.current || l.next);
    const onPlan = S.tab.peek() === 'plan' || S.wide.peek();
    if (!target || !onPlan || S.modal.peek() || S.detailKey.peek()) {
      nowFab.hidden = true;
      return;
    }
    const node = document.querySelector(`.tl-item[data-key="${CSS.escape(target.key)}"]`);
    if (!node) {
      nowFab.hidden = true;
      return;
    }
    const r = node.getBoundingClientRect();
    const offscreen = r.bottom < 80 || r.top > window.innerHeight - 90;
    nowFab.textContent = l.current ? 'Back to now' : 'Jump to next stop';
    nowFab.hidden = !offscreen;
  };
  window.addEventListener('scroll', updateNowFab, { passive: true });
  effect(() => {
    live();
    S.tab();
    S.detailKey();
    S.modal();
    requestAnimationFrame(updateNowFab);
  });

  // #22 Power-user keyboard shortcuts (iPad / desktop)
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (e.target && e.target.tagName) || '';
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (e.target && e.target.isContentEditable)) return;
    if (S.modal.peek()) return;
    if (e.key === '[') { e.preventDefault(); actions.stepDay(-1); }
    else if (e.key === ']') { e.preventDefault(); actions.stepDay(1); }
    else if (e.key === 'j' && S.detailKey.peek()) { e.preventDefault(); actions.stepDetail(1); }
    else if (e.key === 'k' && S.detailKey.peek()) { e.preventDefault(); actions.stepDetail(-1); }
    else if (e.key === 'm') { e.preventDefault(); actions.setTab('map'); }
    else if (e.key === 'g') { e.preventDefault(); actions.setTab('plan'); }
    else if (e.key === 't') { e.preventDefault(); actions.jumpToToday(); }
  });

  // #21 Remember manually chosen city & day in sessionStorage across soft reloads
  effect(() => {
    const cIdx = activeCityIdx();
    const dIdx = activeDayIdx();
    if (ui.cityPickedByUser || ui.dayPickedByUser) {
      try {
        sessionStorage.setItem('cityflow_view_v1', JSON.stringify({ cIdx, dIdx }));
      } catch (_err) {
        // sessionStorage unavailable
      }
    }
  });

  // #24 + #30 Quick Theme Cycle + Shell v33 & Offline Health readout in Trip tab
  const syncDetail = $('sync-detail-text');
  if (syncDetail && syncDetail.parentElement && !document.getElementById('qol-shell-bar')) {
    const themeOrder = ['auto', 'light', 'dark'];
    const themeBtn = document.createElement('button');
    themeBtn.type = 'button';
    themeBtn.className = 'text-btn qol-theme-btn';
    themeBtn.addEventListener('click', () => {
      const cur = S.theme.peek();
      const next = themeOrder[(themeOrder.indexOf(cur) + 1) % themeOrder.length];
      S.theme.set(next);
      showToast(`Appearance: ${next.charAt(0).toUpperCase() + next.slice(1)}`, 'ok');
    });
    const shellMeta = document.createElement('span');
    shellMeta.className = 'qol-shell-meta';
    const bar = document.createElement('div');
    bar.id = 'qol-shell-bar';
    bar.className = 'qol-shell-bar';
    bar.append(shellMeta, themeBtn);
    syncDetail.parentElement.appendChild(bar);
    effect(() => {
      const th = S.theme();
      const on = S.online();
      themeBtn.textContent = `Appearance: ${th.charAt(0).toUpperCase() + th.slice(1)}`;
      shellMeta.textContent = `Version 38 · ${on ? 'Online' : 'Works offline'}`;
    });
  }
}

async function init() {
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
  viewStopDetail();
  viewInfo();
  viewTabs();
  viewModals();
  viewToast();
  viewMap();
  viewMapCards();
  viewDock();
  viewPlaceModal();
  viewSearchModal();
  viewConnectModal();

  wireEvents();
  wireQolFeatures();
  wirePhotoLightbox();
  registerServiceWorker();
  if (isStandalonePwa() && navigator.storage && typeof navigator.storage.persist === 'function') {
    navigator.storage.persist().catch(() => {});
  }
  syncTopbarHeightVar();

  let previewLoaded = false;
  if (hashMode && typeof hashMode === 'object' && hashMode.kind === 'preview') {
    if (!hashMode.spec) {
      batch(() => {
        setPayloadWithSchedule(loadDemoPayload(), false);
        setSyncIndicator('demo', 'Demo');
      });
    }
    previewLoaded = await loadPreviewFromHashSpec(hashMode.spec);
  }

  if (!previewLoaded) {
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
  }
  // #21 Restore manually selected city/day from sessionStorage if valid
  try {
    const saved = JSON.parse(sessionStorage.getItem('cityflow_view_v1') || 'null');
    const list = cities.peek();
    if (saved && list[saved.cIdx] && (list[saved.cIdx].days || [])[saved.dIdx]) {
      batch(() => {
        ui.cityPickedByUser = true;
        ui.dayPickedByUser = true;
        S.cityIdx.set(saved.cIdx);
        S.dayIdx.set(saved.dIdx);
      });
    }
  } catch (_err) {
    // ignore malformed sessionStorage
  }
  requestAnimationFrame(() => {
    syncTopbarHeightVar();
    delete document.body.dataset.booting;
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
