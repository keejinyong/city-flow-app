// City Flow service worker.
//
// The app shell opens from the cache straight away and refreshes itself in
// the background, so a home-screen launch never waits on hotel or bus Wi-Fi.
// The trip bundle goes network-first, because the app keeps its own saved
// copy and wants the newest one when it can get it.
//
// City Flow and Live Weather share one GitHub Pages origin, so they also
// share Cache Storage. Only ever delete caches with this app's own prefix.
const CACHE_PREFIX = 'city-flow-shell-';
const CACHE_NAME = `${CACHE_PREFIX}v16`;
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './vendor/leaflet/leaflet.css',
  './vendor/leaflet/leaflet.js',
  './reactive.js',
  './place-planner.js',
  './alternatives.js',
  './place-lookup.js',
  './app.js',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
];
const NETWORK_FIRST = ['data.enc.json'];
const NETWORK_TIMEOUT_MS = 6000;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)));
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
  const ctrl = new AbortController();
  const timer = timeoutMs ? setTimeout(() => ctrl.abort(), timeoutMs) : 0;
  try {
    const resp = await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin', signal: ctrl.signal });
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

  const refresh = fetchAndStore(req, 0);
  event.waitUntil(refresh.catch(() => undefined));
  event.respondWith(fromCache(req).then((cached) => cached || refresh));
});
