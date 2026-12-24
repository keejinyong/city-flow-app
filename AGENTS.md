# AGENTS.md: City Flow PWA

Responsive, offline-first Wanderlog-style day-by-day travel itinerary PWA for iPhone, iPad, and desktop browsers, hosted on GitHub Pages with no build step.

## Architecture
- **Entry & UI:** `index.html`, `styles.css` (Editorial Travel Guide design system), `manifest.webmanifest`, `sw.js`.
- **Native ES modules (`src/`):** `main.js` (bootstrap), `store.js` (state & local persistence), `schedule.js` (chronological sorting & auto-today selection), `format.js` (notes/markdown formatting), `sync.js` (AES-256-GCM decrypt & Google Apps Script two-way sync), `timeline.js`, `map.js` (self-hosted Leaflet), `modals.js`, `demo.js`, `dom.js`.
- **Shared UMD/core logic:** `reactive.js` (signals), `geo.js` (Haversine & leg estimation), `alternatives.js` (backup ranking & swap), `place-planner.js` (Smart Add Place), `place-lookup.js` (OSM / optional Maps lookup).
- **Data & vendor:** `data.enc.json` (AES-256-GCM encrypted trip bundle), `vendor/leaflet/`, `vendor/fonts/` (Newsreader, Bricolage Grotesque).

## Required Verification Commands
Run these after code edits (identical to `.github/workflows/ci.yml`):
```bash
for f in geo.js reactive.js place-planner.js alternatives.js place-lookup.js sw.js src/*.js; do node --check "$f"; done
node --test tests/*.test.mjs
node tests/smoke.mjs
```
To iterate quickly on one module, run a single test file (for example `node --test tests/schedule.test.mjs`). `tests/smoke.mjs` requires local Chrome or Chromium (`CHROME_BIN`, `google-chrome`, or `chromium`).

## Hard Invariants
- **Shared GitHub Pages origin with `weather` and `w-trek-guide`:** These apps share Cache Storage and the 5 MB `localStorage` quota on `keejinyong.github.io`. In `sw.js`, delete only caches starting with `CACHE_PREFIX` (`city-flow-shell-`). Never clear all caches.
- **Service worker deploys:** Whenever adding, removing, or modifying shell files (`.html`, `.css`, `.js`, fonts, Leaflet assets), update `SHELL_ASSETS` and increment `CACHE_NAME` in `sw.js`.
- **No build step or runtime CDNs:** Keep all JS as native browser ES modules / UMD and keep Leaflet and fonts self-hosted under `vendor/` so offline cold starts work cleanly.
- **Public repository privacy:** Never commit unencrypted personal trip data, passkeys, Apps Script web app URLs, or personal traveller/partner/host names in code, demo data, or UI copy.

## Scoped Rules (`.agents/rules/`)
- `pwa-and-caching.md` (service worker, shared-origin caches, crypto unlock, sync)
- `editorial-ui-and-testing.md` (Editorial Travel Guide styling, layout stability, tests)
