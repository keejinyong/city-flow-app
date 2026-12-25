---
name: verify-city-flow
description: "Adversarially verify changes in city-flow-app by running JS syntax checks, unit tests, headless Chrome smoke.mjs, and offline/cache/mobile edge-case probes before shipping. Use before committing or opening a PR for functional changes, not for docs-only edits."
---
# Verify `city-flow-app` End-to-End

Run everything from the repository root (`/home/antigravity/keejinyong/city-flow-app`). Skip this workflow for docs-only edits.

1. **Run syntax, unit, and headless Chrome smoke checks (target under 15s local):**
   ```bash
   for f in geo.js reactive.js place-planner.js alternatives.js place-lookup.js sw.js src/*.js; do node --check "$f"; done
   node --test tests/*.test.mjs
   node tests/smoke.mjs
   ```
   Confirm `smoke.mjs` reports `CLS 0.0000`, Leaflet pins, `#preview=gz`, cookie handoff + paste unlock, reorder + Undo, and mobile scaling with no console errors.
2. **Try to break what you changed:**
   - **Shell / service worker edits:** Verify every file in `sw.js` `SHELL_ASSETS` exists on disk, `CACHE_NAME` was bumped, and cleanup only deletes caches prefixed with `city-flow-shell-`.
   - **Privacy & storage boundaries:** Confirm no unencrypted personal trip data, passkeys, or Apps Script URLs were added, and `localStorage` writes stay guarded against `QuotaExceededError`.
   - **Visual UI changes (styles, layout, modals, map):** Run an AGY `/browser` live check on narrow mobile (`390px`) and desktop (`>= 820px`) viewports in addition to `smoke.mjs` to catch clipping, overlap, or dark-mode contrast regressions.
3. **Report exact evidence:** State commands run, wall-clock duration, CLS score, and any edge case or `/browser` check performed.
