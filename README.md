# City Flow PWA

A responsive, Wanderlog-style day-by-day travel itinerary app built for iPhone, iPad, and desktop browsers. This public repository ships UI-only static assets and optional AES-256-GCM encrypted bundles (`data.enc.json`), keeping private travel details unreadable without your magic-link passkey.

## Unlock & Sync Modes

- **1-Tap Encrypted Bundle (`#k=...`):** Open your private magic link once in iPhone or iPad Safari to decrypt `data.enc.json` locally in the browser using the Web Crypto API (`AES-GCM`), save the passkey to `localStorage`, and scrub `#k=` from the URL bar immediately. Check-offs and local edits persist in browser storage across offline use and bundle updates.
- **Two-Way Google Sheets Sync (`#api=...&k=...`, optional):** Connect a private Google Apps Script Web App (`Execute as: Me`, `ACCESS_KEY`) under **Advanced** in the settings modal for real-time cross-device edits.
- **Demo Mode:** Opens a generic 2-day Tokyo sample itinerary in browser storage when neither a passkey nor a Sheet API is configured.

## Key Features

- **Responsive iOS & iPadOS Layout:** Side-by-side route map + timeline on iPad and desktop (`>= 820px`), with a frosted bottom tab bar (`Plan` | `Map` | `Info`) on iPhone.
- **Interactive Route Map:** Numbered pins (`#1 Must`, default, `Cutoff`, and done states) connected by a dashed daily route polyline on Leaflet 1.9.4 with bidirectional card-to-pin focus.
- **Apple Maps & Google Maps Buttons:** One-tap native Apple Maps (`https://maps.apple.com/...`) and Google Maps launch buttons on every stop.
- **Add to Home Screen:** Standalone PWA shell (`manifest.webmanifest` + network-first `sw.js`) with offline itinerary caching.
- **Smart Add Place:** Tap `+`, type a place (for example "Patagonia SoHo store"), and the app finds it, picks the day and gap that fit best (detour minutes, opening hours, time of day, fixed `SHARP`/`Cutoff` anchors, folding into nearby walks), and fills in the stop in the same notes format as published stops. Uses OpenStreetMap by default; add your own website-restricted Google Maps key under Settings for Google rating, review count, a review snippet and photos. Places added this way stay in this browser and survive a republished bundle. Planner logic lives in `place-planner.js` (tests: `node --test tests/place-planner.test.mjs`).
- **1-Tap Live Weather:** Syncs unlocked or Sheet-backed trip city coordinates (without credentials or passkeys) straight to the standalone Live Weather PWA (the sibling `weather` app on the same GitHub Pages site).

