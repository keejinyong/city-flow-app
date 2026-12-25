// City Flow service worker.
//
// The app shell opens straight from the versioned cache so a home-screen launch
// never waits on hotel or bus Wi-Fi and never mixes half-old/half-new modules
// across deploys. New deploys install every shell asset atomically with
// cache: 'reload' under a bumped CACHE_NAME. The trip bundle goes network-first
// because the app keeps its own saved copy and wants the newest one when online.
//
// City Flow and Live Weather share one GitHub Pages origin, so they also
// share Cache Storage. Only ever delete caches with this app's own prefix.
const CACHE_PREFIX = 'city-flow-shell-';
const CACHE_NAME = `${CACHE_PREFIX}v41`;
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './vendor/leaflet/leaflet.css',
  './vendor/leaflet/leaflet.js',
  './vendor/fonts/newsreader-normal-latin.woff2',
  './vendor/fonts/newsreader-normal-latin-ext.woff2',
  './vendor/fonts/newsreader-italic-latin.woff2',
  './vendor/fonts/newsreader-italic-latin-ext.woff2',
  './topo.svg',
  './geo.js',
  './reactive.js',
  './place-planner.js',
  './alternatives.js',
  './place-lookup.js',
  './src/theme-boot.js',
  './src/dom.js',
  './src/demo.js',
  './src/schedule.js',
  './src/store.js',
  './src/format.js',
  './src/sync.js',
  './src/timeline.js',
  './src/map.js',
  './src/modals.js',
  './src/main.js',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
];
const NETWORK_FIRST = ['data.enc.json'];
const NETWORK_TIMEOUT_MS = 6000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(SHELL_ASSETS.map((path) => new Request(path, { cache: 'reload' })))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function scopeUrl(path) {
  return new URL(path, self.registration.scope).href;
}

// Every navigation is the same single page, whatever its query string.
function cacheKey(req) {
  return req.mode === 'navigate' ? scopeUrl('./index.html') : req.url;
}

async function fromCache(req) {
  const cache = await caches.open(CACHE_NAME);
  return (await cache.match(cacheKey(req))) || (await cache.match(req, { ignoreSearch: true }));
}

async function fetchAndStore(req, timeoutMs) {
  let signal;
  let timer = 0;
  if (timeoutMs > 0) {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      signal = AbortSignal.timeout(timeoutMs);
    } else {
      const ctrl = new AbortController();
      timer = setTimeout(() => ctrl.abort(), timeoutMs);
      signal = ctrl.signal;
    }
  }
  try {
    const resp = await fetch(req.url, { cache: 'no-cache', credentials: 'omit', signal });
    if (resp && resp.ok && resp.type === 'basic') {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(cacheKey(req), resp.clone());
    }
    return resp;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Apps Script, map tiles, Google Maps and photos are cross-origin: never touch them.
  if (url.origin !== self.location.origin) return;

  if (NETWORK_FIRST.some((name) => url.pathname.endsWith(`/${name}`))) {
    event.respondWith(
      fetchAndStore(req, NETWORK_TIMEOUT_MS).catch(async () => {
        const cached = await fromCache(req);
        if (cached) return cached;
        throw new Error('offline');
      })
    );
    return;
  }

  // Pure cache-first for versioned shell assets: avoids mixed-version cache
  // skew on flaky connections while still caching any uncached asset once.
  event.respondWith(fromCache(req).then((cached) => cached || fetchAndStore(req, 0)));
});
