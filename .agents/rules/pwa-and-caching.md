---
trigger: glob
globs: "**/city-flow-app/sw.js, **/city-flow-app/manifest.webmanifest, **/city-flow-app/src/sync.js, **/city-flow-app/src/store.js"
description: "Enforce shared-origin PWA cache isolation, service worker version bumps, fetch timeouts, and encrypted bundle isolation in City Flow."
---
# City Flow PWA, Caching & Sync Rules

- **Shared-origin cache isolation:** City Flow shares its GitHub Pages origin (`keejinyong.github.io`) with `weather` and `w-trek-guide`. Keep `CACHE_PREFIX = 'city-flow-shell-'` and never delete caches that do not start with `CACHE_PREFIX`.
- **Atomic shell updates:** Bump `CACHE_NAME` (currently `v39+`) in `sw.js` on every UI or JS deploy, and ensure every shell asset referenced by `index.html` or `src/*.js` is listed in `SHELL_ASSETS` and installed with `{ cache: 'reload' }`.
- **Fast offline fallback:** Keep `data.enc.json` network-first with an explicit timeout so weak hotel or bus Wi-Fi falls back quickly to the locally saved trip copy.
- **Storage quota safety:** Guard `localStorage` writes against `QuotaExceededError` (5 MB shared origin limit) and keep large transient payloads out of `localStorage`.
- **Unlock & preview isolation:** Keep `#k=...` passkey URL scrubbing, the iOS 17.2+ `SameSite=Lax; Secure` Add-to-Home-Screen cookie handoff (cleared once persisted in standalone mode), and `#preview=gz:` / local JSON previews completely isolated so previewing a draft never overwrites saved passkeys or Sheet API settings.
- **Apps Script compatibility:** Two-way Sheet sync (`src/sync.js`) must keep working when `reorder` falls back to step-by-step `move`, and manual sync requests send `fresh=1` to bypass the 1-minute Apps Script payload cache.
