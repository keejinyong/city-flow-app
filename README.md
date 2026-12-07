# City Flow PWA

A responsive, Wanderlog-style day-by-day travel itinerary app designed for iPhone, iPad, and desktop browsers. This public repository ships UI-only static assets with no personal trip data or credentials bundled inside.

## Features

- **Responsive iOS & iPadOS Layout:** Side-by-side route map + timeline on iPad and desktop (`>= 820px`), with a frosted bottom tab bar (`Plan` | `Map` | `Info`) on iPhone.
- **Interactive Route Map:** Numbered pins (`#1 Must`, default, and done states) connected by a dashed daily route polyline on Leaflet 1.9.4, with bidirectional card-to-pin focus.
- **Apple Maps & Google Maps Buttons:** One-tap native Apple Maps (`https://maps.apple.com/...`) and Google Maps launch buttons on every stop.
- **Two-Way Google Sheets Sync:** Connects to a private Google Apps Script Web App (`?api=1&k=...` JSON feed and `text/plain;charset=utf-8` `POST` actions for `toggle`, `edit`, `add`, `move`, and `delete`) with optimistic concurrency checks (`expectedName`).
- **1-Tap Partner Link:** Generate a `#api=...&k=...` share URL from the app settings modal; opening it on another iPhone/iPad saves credentials into `localStorage` and strips the URL hash from browser history immediately.
- **Offline Ready:** Caches the app shell (`sw.js`) and your latest itinerary snapshot in `localStorage`.
- **Built-in Demo Mode:** Includes a generic sample 2-day Tokyo itinerary in browser storage so you can preview adding, editing, reordering, and checking off stops immediately.

## Setup

1. Host this repository on GitHub Pages (`main` / `/ (root)`).
2. Deploy your private Google Apps Script Web App (`Execute as: Me`, `Who has access: Anyone`) backed by your `CITY FLOW` tab and set the `ACCESS_KEY` script property.
3. Open your GitHub Pages URL on iPhone/iPad Safari, tap the gear icon, paste your `/exec` URL and passcode, tap **Save & Sync**, and tap Safari's **Share -> Add to Home Screen**.
4. Tap **Copy Partner Share Link** to send a 1-tap setup link to your travel partner.

## Live Weather PWA (`/weather/`)

A dedicated, keyless, shareable weather PWA at `./weather/` focused on maximum live accuracy for current date, GPS location, and saved or City Flow itinerary cities:

- **Multi-Model Weighted Consensus + Spread:** Queries Open-Meteo across Regional High-Res (`best_match`), ECMWF AIFS AI (`ecmwf_aifs025_single`), ECMWF IFS 9km (`ecmwf_ifs`), DWD ICON (`icon_seamless`), and NOAA GFS (`gfs_seamless`), automatically detecting when `best_match` mirrors a global model so it is never double-counted.
- **Live Ground-Station Observations:** Uses nearest real-time automated station readings from **NEA Singapore** (minute-by-minute temperature, humidity, 5-min rainfall, 2-hr area forecast, and WBGT heat stress) and **US NWS** (`api.weather.gov` observations and active alerts), displaying explicit sensor delta vs model consensus.
- **15-Minute Nowcast & 10-Day Date Focus:** Sub-hour precipitation bars for the next 2 hours, hourly temperature curve + model spread, UV & US AQI (Open-Meteo Air Quality), and local-timezone 10-day date focus.
- **City Flow Auto-Import & Credential-Free Share Links:** Automatically imports city coordinates from your local City Flow cache (or live Sheet sync in-browser) while encoding only city names, coordinates, active selection, optional date, and unit (`?c=...&a=...`) in shareable URLs. Never includes Google Sheet URLs or access passcodes.

