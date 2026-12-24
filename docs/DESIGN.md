# Design & Architecture Principles: `city-flow-app`

## Visual System (Editorial Travel Guide)
- Warm Paper Studio light palette (`--bg: #F6F4EF`, `--ink: #171614`), Monocle terracotta accent (`--accent: #B8432E`), forest completion (`--good: #1B6B4A`), editorial slate hero (`--editorial-dark: #1A1917`), and self-hosted `Newsreader` + `Bricolage Grotesque` fonts under `vendor/fonts/`.
- Keep light and dark themes at WCAG AA contrast, preserve the floating mobile tab bar (`Guide` | `Map` | `Trip`), and preserve side-by-side timeline + sticky Leaflet map at `>= 820px`.
- Keep all copy plain and human with no U+2014 em dashes or "zero <noun>" filler.

## Architecture
- Pure logic stays isolated in testable modules (`src/schedule.js`, `geo.js`, `alternatives.js`, `place-planner.js`, `reactive.js`) with unit tests in `tests/*.test.mjs`.
- UI orchestration lives in native ES modules under `src/` (`main.js`, `store.js`, `format.js`, `sync.js`, `timeline.js`, `map.js`, `modals.js`, `demo.js`, `dom.js`), with self-hosted Leaflet under `vendor/leaflet/`.
- For non-trivial changes to sync, unlock/preview state, or responsive layout, attach a compact `generative_ui` HTML walkthrough during PR review.
