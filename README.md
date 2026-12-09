# City Flow PWA

A responsive, Wanderlog-style day-by-day travel itinerary app built for iPhone, iPad, and desktop browsers. This public repository ships UI-only static assets and optional AES-256-GCM encrypted bundles (`data.enc.json`), keeping private travel details unreadable without your magic-link passkey.

## Unlock & Sync Modes

- **1-Tap Encrypted Bundle (`#k=...`):** Open your private magic link once in iPhone or iPad Safari to decrypt `data.enc.json` locally in the browser using the Web Crypto API (`AES-GCM`), save the passkey to `localStorage`, and scrub `#k=` from the URL bar immediately. Check-offs and local edits persist in browser storage across offline use and bundle updates.
- **Two-Way Google Sheets Sync (`#api=...&k=...`, optional):** Connect a private Google Apps Script Web App (`Execute as: Me`, `ACCESS_KEY`) under **Advanced** in the settings modal for real-time cross-device edits.
- **Demo Mode:** Opens a generic 2-day Tokyo sample itinerary in browser storage when neither a passkey nor a Sheet API is configured.

## Key Features

- **Responsive iOS & iPadOS Layout:** Side-by-side timeline and sticky route map on iPad and desktop (`>= 820px`), with a floating glass tab bar (`Guide` | `Map` | `Trip`) on iPhone. Light, dark and automatic appearance.
- **Live Day View:** On today's date the day hero shows what is on now or up next with a one-tap **Go** (Google Maps directions), and the timeline marks past, current and next stops with a "Now" line.
- **Compact Phone Header:** Scrolling down the timeline slides the title row away so only the day strip stays pinned (scrolling up brings it back), and days other than today use a shorter day card so the first stops show sooner.
- **Legs With Directions:** Every leg between stops shows its mode, duration and distance, the full route note (tap to expand long ones) and a **Directions** link to Google Maps with the right travel mode. Addresses and sub-stops link to their places.
- **Drag to Reorder:** Hold the grip handle on a stop and drag it into place (arrow keys work too). Legs that no longer fit are re-estimated from the map pins, and the toast offers **Undo**. With Sheet sync the new order is saved as single-step moves.
- **Alternatives per Time Block:** A stop can carry backup places in an `Alternatives:` section at the end of its notes (written by the `trip-city-flow` publisher from an `alternatives` list, or added in the app from any open card). Each slot ranks its backups by review-weighted Google rating, detour from the day's route and whether they are open at the slot time, shows `#1`, `#2`... with the reasons, and warns when the current pick looks shut. **Swap** puts an alternative into the slot (time and tier stay, the old pick becomes an alternative, legs are re-estimated) with **Undo**. Swaps save to the Sheet through the existing `edit` action, and in encrypted bundle mode they are replayed on top of a newer bundle. Logic lives in `alternatives.js` (tests: `node --test tests/alternatives.test.mjs`).
- **Interactive Route Map:** Numbered teardrop pins colored by tier, a mode-colored route line, a swipeable stop carousel on iPhone and a selected-stop dock on desktop, all kept in sync with the timeline.
- **Apple Maps & Google Maps:** Directions, Google, Apple and On map actions on every expanded stop.
- **Reactive Core:** `reactive.js` is a tiny signals library (signals, computed values, effects, batching). App state lives in signals and every screen region is an effect that patches only what changed, with keyed lists. Tests: `node --test tests/*.test.mjs`.
- **Add to Home Screen:** Standalone PWA shell (`manifest.webmanifest` + `sw.js`). The shell, including the self-hosted Leaflet in `vendor/leaflet/`, opens from cache straight away and updates in the background (a **Reload** toast appears when a new version takes over). `data.enc.json` is fetched network-first with a timeout, so weak Wi-Fi falls back to the saved trip quickly.
- **Shared Origin:** City Flow and Live Weather share one GitHub Pages origin, so they share Cache Storage and `localStorage`. Each service worker only deletes caches with its own prefix (`city-flow-shell-`), and bumping `CACHE_NAME` in `sw.js` is how a new version ships.
- **Smart Add Place:** Tap `+`, type a place (for example "Patagonia SoHo store"), and the app finds it, picks the day and gap that fit best (detour minutes, opening hours, time of day, fixed `SHARP`/`Cutoff` anchors, folding into nearby walks), and fills in the stop in the same notes format as published stops. Uses OpenStreetMap by default; add your own website-restricted Google Maps key under Settings for Google rating, review count, a review snippet and photos. Places added this way stay in this browser and survive a republished bundle. Planner logic lives in `place-planner.js` (tests: `node --test tests/place-planner.test.mjs`).
- **1-Tap Live Weather:** Syncs unlocked or Sheet-backed trip city coordinates (without credentials or passkeys) straight to the standalone Live Weather PWA (the sibling `weather` app on the same GitHub Pages site).

