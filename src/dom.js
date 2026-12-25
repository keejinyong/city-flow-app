/* DOM helpers, keyed list reconciliation, and photo lightbox/gallery. */

/* ---------- Tiny DOM helpers ---------- */
const SVG_NS = 'http://www.w3.org/2000/svg';
export const $ = (id) => document.getElementById(id);

export function h(tag, props, ...children) {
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

export function icon(name, cls) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'i' + (cls ? ' ' + cls : ''));
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.appendChild(use);
  return svg;
}

// replaceChildren that skips null/false/'' children (h() does the same).
export function fill(node, ...children) {
  node.replaceChildren(...children.flat().filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
}

export function setText(node, text) {
  const t = text === null || text === undefined ? '' : String(text);
  if (node && node.textContent !== t) node.textContent = t;
}

export function setHidden(node, hidden) {
  if (node && node.hidden !== Boolean(hidden)) node.hidden = Boolean(hidden);
}

export function setAttr(node, name, value) {
  if (!node) return;
  if (value === null || value === undefined || value === false) {
    if (node.hasAttribute(name)) node.removeAttribute(name);
  } else {
    const v = value === true ? '' : String(value);
    if (node.getAttribute(name) !== v) node.setAttribute(name, v);
  }
}

export function externalLink(cls, href, children) {
  return h('a', { class: cls, href, target: '_blank', rel: 'noopener noreferrer' }, children);
}

/**
 * Keyed list reconciliation: reuse the node for every key that is still
 * present, create nodes for new keys, drop the rest, and fix the order with
 * the fewest moves. `create(item, key)` returns { node, ... }; `update(rec,
 * item, isNew)` patches it.
 */
export function reconcile(parent, items, keyOf, create, update) {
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

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function clearNode(node) {
  if (node) node.replaceChildren();
}

const lightboxState = {
  photos: [],
  index: 0,
  stopName: '',
};

function safeImageHttpsUrl(raw) {
  if (typeof raw !== 'string') return '';
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' ? u.toString() : '';
  } catch (_err) {
    return '';
  }
}

function renderLightboxSlide() {
  const img = document.getElementById('lightbox-img');
  const tag = document.getElementById('lightbox-tag');
  const counter = document.getElementById('lightbox-counter');
  const caption = document.getElementById('lightbox-caption');
  const controls = document.getElementById('lightbox-controls');
  const p = lightboxState.photos[lightboxState.index];
  const safeSrc = p ? safeImageHttpsUrl(p.url) : '';
  if (!img || !p || !safeSrc) return;
  img.src = safeSrc;
  img.alt = p.caption || `${lightboxState.stopName} photo`;
  if (tag) tag.textContent = p.tag || 'Photo';
  if (counter) counter.textContent = `${lightboxState.index + 1} / ${lightboxState.photos.length}`;
  if (caption) caption.textContent = p.caption || lightboxState.stopName;
  if (controls) controls.classList.toggle('hidden', lightboxState.photos.length <= 1);
}

export function openPhotoLightbox(photos, index, stopName) {
  const dlg = document.getElementById('photo-lightbox');
  const safePhotos = Array.isArray(photos) ? photos.filter((p) => p && safeImageHttpsUrl(p.url)) : [];
  if (!dlg || !safePhotos.length) return;
  lightboxState.photos = safePhotos;
  lightboxState.index = Math.max(0, Math.min(index || 0, safePhotos.length - 1));
  lightboxState.stopName = stopName || '';
  renderLightboxSlide();
  if (typeof dlg.showModal === 'function') {
    if (!dlg.open) dlg.showModal();
  } else {
    dlg.setAttribute('open', 'open');
  }
}

export function wirePhotoLightbox() {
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
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dlg.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e) || e.target === dlg;
    });
    dlg.addEventListener('pointerup', (e) => {
      if (pressedOutside && (outside(e) || e.target === dlg)) close();
    });
  }
  const step = (delta) => {
    if (!lightboxState.photos.length) return;
    lightboxState.index = (lightboxState.index + delta + lightboxState.photos.length) % lightboxState.photos.length;
    renderLightboxSlide();
  };
  if (prevBtn) prevBtn.addEventListener('click', () => step(-1));
  if (nextBtn) nextBtn.addEventListener('click', () => step(1));
  dlg.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      step(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      step(1);
    }
  });

  // Touch swipe: left/right changes photo, down closes the lightbox.
  const img = document.getElementById('lightbox-img');
  let startX = 0;
  let startY = 0;
  let dx = 0;
  let dy = 0;
  let axis = '';
  let startTime = 0;
  let active = false;

  dlg.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    active = true;
    axis = '';
    dx = 0;
    dy = 0;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    startTime = Date.now();
  }, { passive: true });

  dlg.addEventListener('touchmove', (e) => {
    if (!active || e.touches.length !== 1) return;
    const nextDx = e.touches[0].clientX - startX;
    const nextDy = e.touches[0].clientY - startY;
    if (!axis) {
      if (Math.max(Math.abs(nextDx), Math.abs(nextDy)) < 10) return;
      if (Math.abs(nextDx) > Math.abs(nextDy) * 1.25) axis = 'x';
      else if (nextDy > 0) axis = 'y';
      else {
        active = false;
        return;
      }
    }
    dx = nextDx;
    dy = nextDy;
    if (img) {
      img.style.transition = 'none';
      if (axis === 'x' && lightboxState.photos.length > 1) {
        const clamped = Math.max(-72, Math.min(72, dx * 0.45));
        img.style.transform = `translate3d(${Math.round(clamped)}px, 0, 0)`;
      } else if (axis === 'y' && dy > 0) {
        const clampedY = Math.min(140, dy * 0.65);
        img.style.transform = `translate3d(0, ${Math.round(clampedY)}px, 0)`;
      }
    }
  }, { passive: true });

  const finishTouch = () => {
    if (!active) return;
    active = false;
    if (img) {
      img.style.transition = '';
      img.style.transform = '';
    }
    const elapsed = Math.max(1, Date.now() - startTime);
    if (axis === 'x' && lightboxState.photos.length > 1) {
      const vx = Math.abs(dx) / elapsed;
      if (Math.abs(dx) > 52 || (Math.abs(dx) > 28 && vx > 0.4)) {
        step(dx < 0 ? 1 : -1);
      }
    } else if (axis === 'y') {
      const vy = dy / elapsed;
      if (dy > 76 || (dy > 40 && vy > 0.45)) close();
    }
    axis = '';
  };

  dlg.addEventListener('touchend', finishTouch, { passive: true });
  dlg.addEventListener('touchcancel', finishTouch, { passive: true });
}

export function buildPhotoGallery(photos, stopName) {
  if (!Array.isArray(photos) || !photos.length) return null;
  const livePhotos = photos.slice();

  const section = el('section', 'photo-gallery');
  section.setAttribute('aria-roledescription', 'carousel');
  section.setAttribute('aria-label', `Photos of ${stopName}`);

  const head = el('div', 'photo-gallery-head');
  const hasFood = livePhotos.some((p) => /food|coffee|drink|bakery/i.test(p.tag || ''));
  head.appendChild(el('span', 'photo-gallery-title', hasFood ? 'Place and food photos' : 'Photos'));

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
    const safeSrc = photo ? safeImageHttpsUrl(photo.url) : '';
    if (!safeSrc) return;
    const slide = el('div', 'photo-slide');
    slide.setAttribute('role', 'group');
    slide.setAttribute('aria-roledescription', 'slide');
    slide.setAttribute('aria-label', `${idx + 1} of ${livePhotos.length}`);

    const btn = el('button', 'photo-card-btn');
    btn.type = 'button';
    btn.setAttribute('aria-label', `Enlarge photo: ${photo.caption || stopName}`);

    const imgWrap = el('div', 'photo-img-wrap');
    const img = document.createElement('img');
    img.src = safeSrc;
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
