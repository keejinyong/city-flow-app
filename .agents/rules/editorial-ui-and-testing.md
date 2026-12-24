---
trigger: glob
globs: "**/city-flow-app/styles.css, **/city-flow-app/index.html, **/city-flow-app/src/*.js, **/city-flow-app/tests/*.mjs"
description: "Maintain City Flow's Editorial Travel Guide visual system, responsive layout stability, and test hygiene."
---
# City Flow Editorial UI & Testing Rules

- **Design language (`styles.css`):** Follow the Editorial Travel Guide system: Warm Paper Studio light tokens (`--bg: #F6F4EF`, `--ink: #171614`), Monocle terracotta accent (`--accent: #B8432E`), forest done (`--good: #1B6B4A`), editorial slate hero (`--editorial-dark: #1A1917`), and self-hosted `Newsreader` typography. Keep light and dark schemes aligned at WCAG AA contrast.
- **Natural human copy:** Keep UI labels, empty states, and helper text clear and human. Avoid AI-style filler, em dashes in UI prose, and "zero <noun>" phrasing.
- **Responsive ergonomics & layout stability:** Preserve the iPhone floating tab bar (`Guide` | `Map` | `Trip`), collapsing phone header on scroll, and side-by-side timeline + sticky map layout at `>= 820px`. Reserve heights on dynamic strips so Cumulative Layout Shift (CLS) stays near 0.
- **Logic isolation:** Keep pure date/schedule, Haversine/leg, alternative-ranking, and place-planning logic in testable modules (`src/schedule.js`, `geo.js`, `alternatives.js`, `place-planner.js`, `reactive.js`) with unit tests under `tests/*.test.mjs`.
- **Verification before commit:** Run syntax checks (`node --check`), unit tests (`node --test tests/*.test.mjs`), and `node tests/smoke.mjs` (when Chromium is available in the environment).
