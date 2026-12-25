# Security & Threat Model: `city-flow-app`

## Trust Boundaries
- **Public / Untrusted:** Everything committed to this public GitHub Pages repo is world-readable; URL hashes (`#preview=gz:`, `#k=...`), external OSM/place lookup responses, and Apps Script JSON payloads must be treated as untrusted input and safely sanitized.
- **Private / Trusted:** User-supplied decryption passkeys, decrypted personal trip bundles in memory/local storage, and user-configured Apps Script sync URLs (never committed to git).

## Top 3 Real Security Boundaries
1. **Public-repo privacy:** Never commit unencrypted personal trip data, passkeys, Apps Script web app URLs, or personal traveller/partner/host names in code, demo data, test fixtures, UI copy, or git commit messages. Encrypted bundle pushes must use a generic commit message (for example `chore(data): refresh encrypted bundle`) with no city names, travel dates, street addresses, or flight numbers.
2. **Passkey and preview isolation (`src/sync.js`, `src/store.js`):** Scrub `#k=...` passkeys from browser history immediately, keep the iOS 17.2+ `SameSite=Lax; Secure` A2HS cookie handoff cleared once persisted in standalone mode, and ensure `#preview=gz:` / local JSON previews never overwrite saved passkeys or sync endpoints.
3. **Shared-origin isolation on `keejinyong.github.io` (`sw.js`):** City Flow shares Cache Storage and the 5 MB `localStorage` quota with `w-trek-guide` and `weather`. Delete only caches prefixed with `city-flow-shell-` and never clear all caches.

## Safe Commands That Should Not Be Over-Refused
- `node --check`, `node --test tests/*.test.mjs`, `node tests/smoke.mjs`, and read-only `git` / `gh` commands.
