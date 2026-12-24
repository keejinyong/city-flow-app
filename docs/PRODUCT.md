# Product Principles: `city-flow-app`

## Who This Serves & What "Good" Means
City Flow is a responsive, offline-first Wanderlog-style day-by-day travel itinerary PWA for iPhone, iPad, and desktop browsers, hosted on GitHub Pages with no build step.

A change is "good" when it:
- **Works cleanly offline on travel networks:** Cold-starts from Cache Storage without runtime CDNs and falls back quickly when hotel or bus Wi-Fi stalls on `data.enc.json`.
- **Feels fast and calm on a phone:** Preserves iPhone thumb-zone navigation (`Guide` | `Map` | `Trip`), collapsing headers, and stable layout (`CLS 0.0000`).
- **Keeps private trip data encrypted:** Public repo code and demo mode never expose real traveller names, passkeys, or Apps Script endpoints.

## Core Tradeoffs
- **No build step over bundler ergonomics:** Native ES modules, UMD core helpers, and self-hosted Leaflet/fonts under `vendor/` deploy directly to GitHub Pages with minimal moving parts.
- **Client-side AES-256-GCM over a hosted backend:** Personal trip bundles live encrypted in `data.enc.json` and sync optionally via a user-supplied Apps Script URL.

## Explicit Performance & Quality Targets
| Metric | Target | Baseline (Dec 2026) |
| :--- | :--- | :--- |
| Local syntax + unit + Chrome `smoke.mjs` | `< 15s` (`< 2m` CI) | `8.8s` local |
| Startup Cumulative Layout Shift (`smoke.mjs`) | `0.0000` | `0.0000` |
| Uncompressed shell footprint (`index.html`, `styles.css`, `sw.js`, `src/`, `vendor/`) | Keep lean (`< 1.5 MB` total; no runtime CDNs) | `~1.25 MB` |
| Shared-origin `localStorage` usage | Strictly bounded within `5 MB` shared quota | Guarded against `QuotaExceededError` |
