/* Network fetches, Web Crypto bundle unlock, #preview loader, and Sheet sync. */
import { makeDemoPayload, saveDemoPayload, loadDemoPayload } from './demo.js';
import {
  CONFIG_KEY, CACHE_KEY, BUNDLE_KEY_STORAGE, BUNDLE_LOCAL_STORAGE,
  ALT_OPS_STORAGE, BUNDLE_DONE_STORAGE, WEATHER_APP_URL,
  S, hooks, cities, city, batch, hasCoords,
  sortStopsChronologically, normalizePayloadSchedule, setPayloadWithSchedule,
  showToast, setSyncIndicator, resetSelection,
} from './store.js';
import { safeHttpsUrl, safeAppsScriptUrl, buildGoogleMapsUrl, buildAppleMapsUrl, estimateLeg } from './format.js';

/* ---------- Network ---------- */
export const SHEET_GET_TIMEOUT_MS = 20000;
// Saves get longer: cutting a slow write short could make you retry an edit that already landed.
export const SHEET_POST_TIMEOUT_MS = 30000;
export const BUNDLE_TIMEOUT_MS = 12000;
export const MAX_PREVIEW_COMPRESSED_BYTES = 256 * 1024;
export const MAX_PREVIEW_DECOMPRESSED_BYTES = 2 * 1024 * 1024;
export const MAX_PREVIEW_JSON_CHARS = 4 * 1024 * 1024;
export const MAX_BUNDLE_DECOMPRESSED_BYTES = 16 * 1024 * 1024;

// Store large cached trip payloads in IndexedDB rather than localStorage to protect
// the 5 MB quota shared across keejinyong.github.io PWAs (city-flow-app, weather, w-trek-guide).
const IDB_NAME = 'cityflow_cache_v1';
const IDB_STORE = 'kv';
let idbOpen = null;
let idbHydrated = false;
let bundleLocalMem = null;
let liveCacheMem = null;

function openCacheDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!idbOpen) {
    idbOpen = new Promise((resolve) => {
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(IDB_STORE)) {
            req.result.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (_err) {
        resolve(null);
      }
    });
  }
  return idbOpen;
}

async function idbGet(key) {
  const db = await openCacheDb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    } catch (_err) {
      resolve(undefined);
    }
  });
}

async function idbPut(key, value) {
  const db = await openCacheDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch (_err) {
      resolve(false);
    }
  });
}

async function idbDelete(key) {
  const db = await openCacheDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch (_err) {
      resolve(false);
    }
  });
}

function readLegacyLocalJson(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (_err) {
    return null;
  }
}

export async function hydrateTripCaches() {
  const [idbBundle, idbLive] = await Promise.all([
    idbGet(BUNDLE_LOCAL_STORAGE),
    idbGet(CACHE_KEY),
  ]);
  if (idbBundle !== undefined) {
    bundleLocalMem = idbBundle || null;
    try {
      localStorage.removeItem(BUNDLE_LOCAL_STORAGE);
    } catch (_err) {
      // Ignore storage cleanup errors
    }
  } else {
    const legacyBundle = readLegacyLocalJson(BUNDLE_LOCAL_STORAGE);
    if (legacyBundle) {
      bundleLocalMem = legacyBundle;
      if (await idbPut(BUNDLE_LOCAL_STORAGE, legacyBundle)) {
        try {
          localStorage.removeItem(BUNDLE_LOCAL_STORAGE);
        } catch (_err) {
          // Ignore storage cleanup errors
        }
      }
    }
  }
  if (idbLive !== undefined) {
    liveCacheMem = idbLive || null;
    try {
      localStorage.removeItem(CACHE_KEY);
    } catch (_err) {
      // Ignore storage cleanup errors
    }
  } else {
    const legacyLive = readLegacyLocalJson(CACHE_KEY);
    if (legacyLive) {
      liveCacheMem = legacyLive;
      if (await idbPut(CACHE_KEY, legacyLive)) {
        try {
          localStorage.removeItem(CACHE_KEY);
        } catch (_err) {
          // Ignore storage cleanup errors
        }
      }
    }
  }
  idbHydrated = true;
}

// Gives up after `ms` across both headers and JSON body so weak hotel or bus
// Wi-Fi falls back cleanly with no dangling timers.
export async function fetchJsonWithTimeout(url, options, ms) {
  const useNativeTimeout = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function';
  const ctrl = useNativeTimeout ? null : new AbortController();
  const timer = ctrl ? setTimeout(() => ctrl.abort(), ms) : 0;
  const signal = useNativeTimeout ? AbortSignal.timeout(ms) : ctrl.signal;
  try {
    const resp = await fetch(url, Object.assign({}, options, { signal }));
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return await resp.json();
  } catch (err) {
    if ((err && err.name === 'TimeoutError') || (ctrl && ctrl.signal.aborted)) {
      throw new Error(`Timed out after ${Math.round(ms / 1000)}s`, { cause: err });
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// iOS Home Screen web apps start with an isolated localStorage, but since iOS 17.2
// WebKit copies first-party cookies once at Add to Home Screen time. Mirroring the
// unlock key to a path-scoped cookie in browser tabs lets the installed PWA open
// already unlocked, then clear its copy of the cookie after saving to localStorage.
const COOKIE_MAX_AGE_SEC = 60 * 60 * 24 * 7;

export function isStandalonePwa() {
  return Boolean(
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
    || window.navigator.standalone === true
  );
}

function cookieBasePath() {
  const p = (window.location && window.location.pathname) || '/';
  return p.replace(/[^/]*$/, '') || '/';
}

function readCookie(name) {
  try {
    const prefix = `${name}=`;
    const parts = String(document.cookie || '').split(';');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        return decodeURIComponent(trimmed.slice(prefix.length));
      }
    }
  } catch (_err) {
    // Ignore unreadable or malformed cookie
  }
  return '';
}

function writeCookie(name, value) {
  try {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${name}=${encodeURIComponent(value)}; path=${cookieBasePath()}; max-age=${COOKIE_MAX_AGE_SEC}; SameSite=Lax${secure}`;
  } catch (_err) {
    // Ignore blocked cookies
  }
}

function clearCookie(name) {
  try {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${name}=; path=${cookieBasePath()}; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax${secure}`;
  } catch (_err) {
    // Ignore blocked cookies
  }
}

function parseConfigJson(raw) {
  if (!raw) return null;
  const parsed = JSON.parse(raw);
  const safeApi = safeAppsScriptUrl(parsed && parsed.apiUrl);
  if (!safeApi) return null;
  return { apiUrl: safeApi, accessKey: String((parsed && parsed.accessKey) || '') };
}

export function loadStoredConfig() {
  const standalone = isStandalonePwa();
  try {
    const cfg = parseConfigJson(localStorage.getItem(CONFIG_KEY));
    if (cfg) {
      S.config.set(cfg);
      if (standalone) clearCookie(CONFIG_KEY);
      else writeCookie(CONFIG_KEY, JSON.stringify(cfg));
      return;
    }
  } catch (_err) {
    // Ignore corrupt config in localStorage and fall back to handoff cookie
  }
  try {
    const cfg = parseConfigJson(readCookie(CONFIG_KEY));
    if (cfg) {
      S.config.set(cfg);
      try {
        localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
      } catch (_err) {
        // Storage unavailable (private mode); config still applies for this session
      }
      if (standalone) clearCookie(CONFIG_KEY);
    }
  } catch (_err) {
    // Ignore corrupt handoff cookie
  }
}

export function saveStoredConfig(apiUrl, accessKey) {
  S.config.set({ apiUrl, accessKey });
  if (apiUrl) {
    const serialized = JSON.stringify(S.config.peek());
    try {
      localStorage.setItem(CONFIG_KEY, serialized);
    } catch (_err) {
      // Ignore storage quota/private mode errors
    }
    if (isStandalonePwa()) clearCookie(CONFIG_KEY);
    else writeCookie(CONFIG_KEY, serialized);
  } else {
    try {
      localStorage.removeItem(CONFIG_KEY);
    } catch (_err) {
      // Ignore storage errors
    }
    clearCookie(CONFIG_KEY);
  }
}

export function base64ToBytes(b64) {
  const bin = atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function base64UrlToBytes(b64u) {
  let norm = String(b64u || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  if (!norm) {
    throw new Error('Empty base64url key');
  }
  while (norm.length % 4) {
    norm += '=';
  }
  return base64ToBytes(norm);
}

export function isValidBundleKey(rawKey) {
  try {
    return base64UrlToBytes(rawKey).byteLength === 32;
  } catch (_err) {
    return false;
  }
}

export function extractBundleKey(rawInput) {
  const text = String(rawInput || '').trim();
  if (!text) return '';
  if (isValidBundleKey(text)) return text;
  const urlMatch = text.match(/https?:\/\/[^\s]+/i);
  if (urlMatch) {
    try {
      const u = new URL(urlMatch[0]);
      const hashParams = new URLSearchParams((u.hash || '').replace(/^#/, ''));
      if (!hashParams.get('api')) {
        const fromUrl = (hashParams.get('k') || u.searchParams.get('k') || '').trim();
        if (fromUrl && isValidBundleKey(fromUrl)) return fromUrl;
      }
    } catch (_err) {
      // Fall through to fragment matching
    }
  }
  const fragMatch = text.match(/(?:^|[#?&])k=([^&\s]+)/);
  if (fragMatch) {
    let candidate = fragMatch[1];
    try {
      candidate = decodeURIComponent(candidate);
    } catch (_err) {
      // Keep raw token if not percent-encoded
    }
    candidate = candidate.trim();
    if (isValidBundleKey(candidate)) return candidate;
  }
  return '';
}

export function extractPartnerLink(rawInput) {
  const text = String(rawInput || '').trim();
  if (!text) return null;
  let rawParams = '';
  const urlMatch = text.match(/https?:\/\/[^\s]+/i);
  if (urlMatch) {
    try {
      const u = new URL(urlMatch[0]);
      rawParams = (u.hash || '').replace(/^#/, '') || (u.search || '').replace(/^\?/, '');
    } catch (_err) {
      return null;
    }
  } else if (/(?:^|[#?&])api=/i.test(text)) {
    rawParams = text.replace(/^[#?]/, '');
  }
  if (!rawParams) return null;
  const params = new URLSearchParams(rawParams);
  const cleanApi = safeAppsScriptUrl(params.get('api') || '');
  if (!cleanApi) return null;
  return { apiUrl: cleanApi, accessKey: String(params.get('k') || '') };
}

export function loadStoredBundleKey() {
  const standalone = isStandalonePwa();
  try {
    const k = (localStorage.getItem(BUNDLE_KEY_STORAGE) || '').trim();
    if (k && isValidBundleKey(k)) {
      S.bundleKey.set(k);
      if (standalone) clearCookie(BUNDLE_KEY_STORAGE);
      else writeCookie(BUNDLE_KEY_STORAGE, k);
      return;
    }
  } catch (_err) {
    // Ignore storage read failure and fall back to handoff cookie
  }
  const ck = readCookie(BUNDLE_KEY_STORAGE).trim();
  if (ck && isValidBundleKey(ck)) {
    S.bundleKey.set(ck);
    try {
      localStorage.setItem(BUNDLE_KEY_STORAGE, ck);
    } catch (_err) {
      // Storage unavailable (private mode); key still applies for this session
    }
    if (standalone) clearCookie(BUNDLE_KEY_STORAGE);
    return;
  }
  S.bundleKey.set('');
}

export function saveStoredBundleKey(key) {
  const cleaned = String(key || '').trim();
  S.bundleKey.set(cleaned);
  if (cleaned) {
    try {
      localStorage.setItem(BUNDLE_KEY_STORAGE, cleaned);
    } catch (_err) {
      // Ignore storage quota/private mode errors
    }
    if (isStandalonePwa()) clearCookie(BUNDLE_KEY_STORAGE);
    else writeCookie(BUNDLE_KEY_STORAGE, cleaned);
  } else {
    try {
      localStorage.removeItem(BUNDLE_KEY_STORAGE);
    } catch (_err) {
      // Ignore storage errors
    }
    clearCookie(BUNDLE_KEY_STORAGE);
  }
}

export function loadBundleDoneMap() {
  try {
    const raw = localStorage.getItem(BUNDLE_DONE_STORAGE);
    return raw ? JSON.parse(raw) : {};
  } catch (_err) {
    return {};
  }
}

export function saveBundleDoneMap(doneMap) {
  try {
    localStorage.setItem(BUNDLE_DONE_STORAGE, JSON.stringify(doneMap || {}));
  } catch (_err) {
    // Ignore storage quota errors
  }
}

export function loadBundleLocal() {
  if (bundleLocalMem) return bundleLocalMem;
  if (idbHydrated) return null;
  return readLegacyLocalJson(BUNDLE_LOCAL_STORAGE);
}

// Places added on the phone live only in this browser's copy. When a newer
// bundle is published, keep them unless the Sheet now has a stop with that name.
export function carryOverLocalAdds(oldPayload, newPayload) {
  if (!oldPayload || !Array.isArray(oldPayload.cities)) return;
  oldPayload.cities.forEach((oldCity) => {
    const newCity = newPayload.cities.find((c) => c.name === oldCity.name);
    if (!newCity) return;
    (oldCity.days || []).forEach((oldDay) => {
      const added = (oldDay.stops || []).filter((s) => s.localAdded);
      if (!added.length) return;
      const newDay = (newCity.days || []).find((d) => d.label === oldDay.label);
      if (!newDay) return;
      const names = new Set((newDay.stops || []).map((s) => String(s.name || '').toLowerCase()));
      added.forEach((s) => {
        if (!names.has(String(s.name || '').toLowerCase())) newDay.stops.push(s);
      });
      newDay.stops = sortStopsChronologically(newDay.stops);
    });
  });
}

// Swaps and alternative edits made on the phone live only in this browser's
// copy of an encrypted bundle. Log them by day and place name so they can be
// replayed on a newer bundle; an op whose stop or alternative is gone (the
// plan changed) is dropped.
export function loadAltOps() {
  try {
    const ops = JSON.parse(localStorage.getItem(ALT_OPS_STORAGE) || '[]');
    return Array.isArray(ops) ? ops : [];
  } catch (_err) {
    return [];
  }
}

export function saveAltOps(ops) {
  try {
    if (ops.length) localStorage.setItem(ALT_OPS_STORAGE, JSON.stringify(ops.slice(-80)));
    else localStorage.removeItem(ALT_OPS_STORAGE);
  } catch (_err) {
    // Storage full or blocked: the change still applies to this copy
  }
}

export function logAltOp(op, undo) {
  if (!S.bundleKey.peek() || S.config.peek().apiUrl) return;
  const ops = loadAltOps();
  if (undo) {
    const key = JSON.stringify(op);
    for (let i = ops.length - 1; i >= 0; i -= 1) {
      if (JSON.stringify(ops[i]) === key) {
        ops.splice(i, 1);
        saveAltOps(ops);
        return;
      }
    }
    return;
  }
  ops.push(op);
  saveAltOps(ops);
}

export function replayAltOps(payload) {
  const ops = loadAltOps();
  if (!ops.length) return;
  const kept = [];
  ops.forEach((op) => {
    const c = payload.cities.find((x) => x.name === op.city);
    const d = c && (c.days || []).find((x) => x.label === op.day);
    const stop = d && d.stops.find((x) => x.name === (op.kind === 'swap' ? op.from : op.stop));
    if (!stop) return;
    const alts = CityAlternatives.parse(stop.fullNotes);
    const patch = (fields, prevPatch) => applyLocalMutation(payload, {
      action: 'patch', city: c.name, row: stop.row, fields,
      transit: prevPatch ? { [prevPatch.row]: prevPatch.transitNext } : {},
    });
    if (op.kind === 'swap') {
      const plan = planSwap(stop, d.stops, alts.findIndex((a) => a.name === op.to));
      if (!plan) return;
      patch(plan.fields, plan.prevPatch);
    } else if (op.kind === 'add') {
      const alt = CityAlternatives.parse(`Alternatives:\n${op.alt}`)[0];
      if (!alt) return;
      if (!alts.some((a) => a.name === alt.name)) patch({ fullNotes: CityAlternatives.add(stop, alt) });
    } else if (op.kind === 'remove') {
      const idx = alts.findIndex((a) => a.name === op.name);
      if (idx < 0) return;
      patch({ fullNotes: CityAlternatives.remove(stop, idx) });
    } else {
      return;
    }
    kept.push(op);
  });
  saveAltOps(kept);
}

export function saveBundleLocal(baseUpdatedAt, payload) {
  const record = { baseUpdatedAt: String(baseUpdatedAt || ''), payload };
  bundleLocalMem = record;
  void idbPut(BUNDLE_LOCAL_STORAGE, record).then((ok) => {
    if (bundleLocalMem !== record) return;
    if (ok) {
      try {
        localStorage.removeItem(BUNDLE_LOCAL_STORAGE);
      } catch (_err) {
        // Ignore storage cleanup errors
      }
    } else {
      try {
        localStorage.setItem(BUNDLE_LOCAL_STORAGE, JSON.stringify(record));
      } catch (_err) {
        // Ignore storage quota errors
      }
    }
  });
}

export function clearBundleLocal() {
  bundleLocalMem = null;
  void idbDelete(BUNDLE_LOCAL_STORAGE);
  try {
    localStorage.removeItem(BUNDLE_LOCAL_STORAGE);
  } catch (_err) {
    // Ignore storage cleanup errors
  }
}

export function doneMapKey(cityName, dayLabel, stopName) {
  return `${cityName}::${dayLabel}::${stopName}`;
}

export function applyDoneMapToPayload(payload, doneMap) {
  if (!payload || !Array.isArray(payload.cities) || !doneMap) return;
  payload.cities.forEach((city) => {
    (city.days || []).forEach((day) => {
      (day.stops || []).forEach((stop) => {
        const k = doneMapKey(city.name, day.label, stop.name);
        if (Object.prototype.hasOwnProperty.call(doneMap, k)) {
          stop.done = Boolean(doneMap[k]);
        }
      });
    });
  });
}

export function syncDoneMapFromPayload(payload) {
  if (!payload || !Array.isArray(payload.cities)) return;
  const map = {};
  payload.cities.forEach((city) => {
    (city.days || []).forEach((day) => {
      (day.stops || []).forEach((stop) => {
        map[doneMapKey(city.name, day.label, stop.name)] = Boolean(stop.done);
      });
    });
  });
  saveBundleDoneMap(map);
}

export async function decryptBundle(encObj, keyB64Url) {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error('Private trips need a secure HTTPS connection');
  }
  const rawKey = base64UrlToBytes(keyB64Url);
  if (rawKey.byteLength !== 32) {
    throw new Error('That trip key looks incomplete');
  }
  const iv = base64ToBytes(encObj.iv);
  const ct = base64ToBytes(encObj.ct);
  const cryptoKey = await window.crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  );
  const plainBuf = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    cryptoKey,
    ct
  );
  const encMode = encObj.enc ? String(encObj.enc).toLowerCase() : '';
  if (encMode === 'gzip') {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This browser cannot open compressed trip bundles');
    }
    const stream = new Blob([plainBuf]).stream().pipeThrough(new DecompressionStream('gzip'));
    const text = await readStreamTextWithLimit(stream, MAX_BUNDLE_DECOMPRESSED_BYTES);
    return JSON.parse(text);
  }
  if (encMode) {
    throw new Error(`Unsupported trip bundle encoding: ${encMode}`);
  }
  return JSON.parse(new TextDecoder().decode(plainBuf));
}

export function scrubUrlHash() {
  try {
    history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch (_err) {
    window.location.hash = '';
  }
}

async function readStreamTextWithLimit(stream, maxBytes) {
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch (_err) {
            // Ignore cancel failure
          }
          throw new Error('Preview link exceeds maximum allowed size');
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export async function decodePreviewParam(spec) {
  const raw = String(spec || '').trim();
  if (!raw) return null;
  let bytes;
  let isGzip = false;
  if (raw.startsWith('gz:')) {
    isGzip = true;
    bytes = base64UrlToBytes(raw.slice(3));
  } else if (raw.startsWith('json:')) {
    bytes = base64UrlToBytes(raw.slice(5));
  } else {
    bytes = base64UrlToBytes(raw);
  }
  if (isGzip) {
    if (bytes.byteLength > MAX_PREVIEW_COMPRESSED_BYTES) {
      throw new Error('Compressed preview link is too large');
    }
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This browser cannot open compressed preview links. Try loading the JSON file instead.');
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const text = await readStreamTextWithLimit(stream, MAX_PREVIEW_DECOMPRESSED_BYTES);
    return JSON.parse(text);
  }
  if (bytes.byteLength > MAX_PREVIEW_DECOMPRESSED_BYTES) {
    throw new Error('Preview link exceeds maximum allowed size');
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function applyPreviewPayload(parsed, label) {
  if (!parsed || !Array.isArray(parsed.cities) || !parsed.cities.length) {
    throw new Error('That file does not have any cities in it');
  }
  batch(() => {
    S.previewMode.set(true);
    resetSelection();
    setPayloadWithSchedule(parsed, false);
    setSyncIndicator('info', 'Preview');
  });
  const active = city.peek();
  const name = active ? active.name : parsed.cities[0].name;
  showToast(label || (parsed.cities.length > 1 ? `Previewing ${parsed.cities.length} cities · ${name}` : `Previewing ${name}`), 'info');
}

export function loadPreviewJsonText(text) {
  if (typeof text !== 'string' || text.length > MAX_PREVIEW_JSON_CHARS) {
    throw new Error('Preview file is too large');
  }
  const parsed = JSON.parse(text);
  const firstName = parsed && Array.isArray(parsed.cities) && parsed.cities[0] && parsed.cities[0].name;
  applyPreviewPayload(parsed, firstName ? `Loaded preview: ${firstName}` : '');
}

export function checkHashAutoConnect() {
  const hash = window.location.hash || '';
  if (!hash || hash.length < 2) return false;
  const rawHash = hash.slice(1);
  if (rawHash === 'preview' || rawHash.startsWith('preview=')) {
    const spec = rawHash.startsWith('preview=') ? rawHash.slice('preview='.length) : '';
    scrubUrlHash();
    return { kind: 'preview', spec };
  }
  const params = new URLSearchParams(rawHash);
  const api = params.get('api');
  const k = params.get('k') || '';
  const existingApi = (S.config.peek() && S.config.peek().apiUrl) || '';
  const existingBundleKey = S.bundleKey.peek() || '';
  if (api) {
    scrubUrlHash();
    const cleanApi = safeAppsScriptUrl(api);
    if (!cleanApi) {
      showToast('Sheet link skipped because it is not a valid Google Apps Script web app URL', 'err');
      return false;
    }
    if ((existingApi && existingApi !== cleanApi) || existingBundleKey) {
      showToast('Already connected to a trip. Disconnect in Settings before switching links.', 'err');
      return false;
    }
    S.previewMode.set(false);
    saveStoredConfig(cleanApi, k);
    saveStoredBundleKey('');
    showToast('Connected to your Google Sheet');
    return 'sheet';
  }
  if (k) {
    scrubUrlHash();
    const trimmedKey = k.trim();
    if (!isValidBundleKey(trimmedKey)) {
      showToast('That trip link does not look valid', 'err');
      return false;
    }
    if (existingApi || (existingBundleKey && existingBundleKey !== trimmedKey)) {
      showToast('Already connected to a trip. Disconnect in Settings before switching links.', 'err');
      return false;
    }
    S.previewMode.set(false);
    saveStoredBundleKey(trimmedKey);
    saveStoredConfig('', '');
    showToast('Private trip opened');
    return 'bundle';
  }
  return false;
}

export function buildPartnerShareUrl(apiUrl, accessKey) {
  const base = window.location.origin + window.location.pathname;
  return `${base}#api=${encodeURIComponent(apiUrl)}&k=${encodeURIComponent(accessKey || '')}`;
}

export function buildMagicLinkUrl(bundleKey) {
  const base = window.location.origin + window.location.pathname;
  return `${base}#k=${encodeURIComponent(String(bundleKey || '').trim())}`;
}

function medianNum(nums) {
  const sorted = nums.filter((n) => typeof n === 'number' && Number.isFinite(n)).toSorted((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function cleanWeatherToken(raw, maxLen) {
  return String(raw || '')
    .replace(/[\u0000-\u001F\u007F<>~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function buildWeatherCitiesUrl() {
  const payload = S.payload();
  const cityIdx = S.cityIdx();
  if (!payload || payload.isDemo || !Array.isArray(payload.cities)) {
    return WEATHER_APP_URL;
  }
  const entries = [];
  const seen = new Set();
  let activeEntryIdx = 0;

  payload.cities.forEach((c, idx) => {
    const name = cleanWeatherToken(String(c?.name || '').replace(/\s*\(Sample\)\s*$/i, ''), 60);
    if (!name) return;
    const lats = [];
    const lngs = [];
    (c.days || []).forEach((d) => {
      (d.stops || []).forEach((s) => {
        const lat = Number(s?.lat);
        const lng = Number(s?.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          lats.push(lat);
          lngs.push(lng);
        }
      });
    });
    if (!lats.length || !lngs.length) return;
    const lat = medianNum(lats).toFixed(4);
    const lng = medianNum(lngs).toFixed(4);
    const dr = cleanWeatherToken(c.dateRange || '', 28);
    if (idx === cityIdx) activeEntryIdx = entries.length;
    seen.add(name.toLowerCase());
    entries.push(dr ? `${name}~${lat}~${lng}~~${dr}` : `${name}~${lat}~${lng}~`);
  });

  if (Array.isArray(payload.tripStops)) {
    payload.tripStops.forEach((s) => {
      const name = cleanWeatherToken(s?.name || s?.city || '', 60);
      const lat = Number(s?.lat);
      const lon = Number(s?.lon ?? s?.lng);
      if (!name || seen.has(name.toLowerCase()) || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
      const tz = String(s?.tz || '').replace(/[^A-Za-z0-9_/+.-]/g, '').slice(0, 48);
      const dr = cleanWeatherToken(s?.dateRange || s?.dates || '', 28);
      seen.add(name.toLowerCase());
      entries.push(dr ? `${name}~${lat.toFixed(4)}~${lon.toFixed(4)}~${tz}~${dr}` : `${name}~${lat.toFixed(4)}~${lon.toFixed(4)}~${tz}`);
    });
  }

  if (!entries.length) {
    return WEATHER_APP_URL;
  }
  const params = new URLSearchParams();
  params.set('c', entries.slice(0, 30).join('|'));
  const activeIdx = Math.max(0, Math.min(activeEntryIdx, entries.length - 1));
  params.set('a', String(activeIdx));
  params.set('from', 'cityflow');
  return `${WEATHER_APP_URL}?${params.toString()}`;
}

export function buildWeatherSheetSyncUrl(apiUrl, accessKey) {
  return `${WEATHER_APP_URL}#api=${encodeURIComponent(apiUrl)}&k=${encodeURIComponent(accessKey || '')}`;
}


export function saveLiveCache(payload) {
  const record = { savedAt: new Date().toISOString(), payload };
  liveCacheMem = record;
  void idbPut(CACHE_KEY, record).then((ok) => {
    if (liveCacheMem !== record) return;
    if (ok) {
      try {
        localStorage.removeItem(CACHE_KEY);
      } catch (_err) {
        // Ignore storage cleanup errors
      }
    } else {
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(record));
      } catch (_err) {
        // Ignore storage quota errors
      }
    }
  });
}

export function loadLiveCache() {
  if (liveCacheMem) return liveCacheMem;
  if (idbHydrated) return null;
  return readLegacyLocalJson(CACHE_KEY);
}

export function clearLiveCache() {
  liveCacheMem = null;
  void idbDelete(CACHE_KEY);
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch (_err) {
    // Ignore storage cleanup errors
  }
}

// `fresh` asks the script to skip its short payload cache: the sync button
// should always show edits typed straight into the Sheet.
export function buildApiGetUrl(apiUrl, accessKey, fresh) {
  const url = new URL(apiUrl);
  url.searchParams.set('api', '1');
  url.searchParams.set('k', accessKey || '');
  if (fresh) url.searchParams.set('fresh', '1');
  return url.toString();
}


export async function fetchLivePayload(quiet) {
  if (!S.config.peek().apiUrl) {
    setPayloadWithSchedule(loadDemoPayload(), false);
    setSyncIndicator('demo', 'Demo');
    return;
  }
  setSyncIndicator('busy', 'Syncing...');
  try {
    const data = await fetchJsonWithTimeout(buildApiGetUrl(S.config.peek().apiUrl, S.config.peek().accessKey, !quiet), {
      method: 'GET',
      redirect: 'follow',
    }, SHEET_GET_TIMEOUT_MS);
    if (!data || !data.ok || !Array.isArray(data.cities)) {
      throw new Error((data && data.error) || 'The Sheet sent back something unexpected');
    }
    setPayloadWithSchedule(data, false);
    S.lastSyncedAt.set(new Date());
    saveLiveCache(S.payload.peek());
    setSyncIndicator('ok', 'Synced');
    if (!quiet) showToast('Synced from Google Sheet');
  } catch (err) {
    const cached = loadLiveCache();
    if (cached && cached.payload && !S.payload.peek()) {
      setPayloadWithSchedule(cached.payload, false);
      setSyncIndicator('err', 'Offline (saved)');
      showToast("You're offline. Showing your saved trip.");
    } else if (S.payload.peek()) {
      setSyncIndicator('err', 'Offline');
      showToast(`Sync failed: ${err.message || err}`);
    } else {
      setSyncIndicator('err', 'Sync failed');
      showToast(`Could not load Sheet: ${err.message || err}`);
    }
  }
}

export async function fetchEncryptedBundle(quiet) {
  if (!S.bundleKey.peek()) {
    setPayloadWithSchedule(loadDemoPayload(), false);
    setSyncIndicator('demo', 'Demo');
    return;
  }
  setSyncIndicator('busy', 'Unlocking...');
  try {
    const enc = await fetchJsonWithTimeout('./data.enc.json', { cache: 'no-cache', credentials: 'omit' }, BUNDLE_TIMEOUT_MS);
    if (!enc || enc.alg !== 'AES-GCM' || !enc.iv || !enc.ct) {
      throw new Error('No private trip file has been published yet');
    }
    const decrypted = await decryptBundle(enc, S.bundleKey.peek());
    if (!decrypted || !Array.isArray(decrypted.cities)) {
      throw new Error('The trip file opened but looks damaged');
    }
    const serverUpdated = String(enc.updatedAt || decrypted.updatedAt || '');
    const localSaved = loadBundleLocal();
    let activePayload = decrypted;
    if (localSaved && localSaved.baseUpdatedAt === serverUpdated && localSaved.payload) {
      activePayload = localSaved.payload;
    } else {
      applyDoneMapToPayload(decrypted, loadBundleDoneMap());
      carryOverLocalAdds(localSaved && localSaved.payload, decrypted);
      replayAltOps(decrypted);
      normalizePayloadSchedule(decrypted, false);
      saveBundleLocal(serverUpdated, decrypted);
      if (localSaved && !quiet) {
        showToast('Updated trip loaded');
      }
    }
    setPayloadWithSchedule(activePayload, false);
    S.lastSyncedAt.set(new Date());
    setSyncIndicator('ok', 'Private');
    if (!quiet && !(localSaved && localSaved.baseUpdatedAt !== serverUpdated)) {
      showToast('Private trip loaded');
    }
  } catch (err) {
    const localSaved = loadBundleLocal();
    const errName = err && err.name ? String(err.name) : '';
    const errMsg = err && err.message ? String(err.message) : String(err);
    if (errName === 'OperationError' || /key|incomplete|invalid/i.test(errMsg)) {
      setSyncIndicator('err', 'Wrong key');
      showToast("That key doesn't match this trip, or the file is damaged", 'err');
      if (hooks.openConnectModal) hooks.openConnectModal();
      return;
    }
    if (localSaved && localSaved.payload) {
      setPayloadWithSchedule(localSaved.payload, false);
      setSyncIndicator('err', 'Offline');
      if (!quiet) showToast("You're offline. Showing your saved trip.");
      return;
    }
    setSyncIndicator('err', "Couldn't load");
    showToast(`Could not load private trip: ${errMsg}`, 'err');
  }
}

export function applyLocalMutation(payload, body) {
  const city = payload.cities.find((c) => c.name === body.city) || payload.cities[S.cityIdx.peek()];
  if (!city) throw new Error('City not found');

  if (body.action === 'toggle') {
    for (const day of city.days) {
      const target = day.stops.find((s) => s.row === body.row);
      if (target) {
        target.done = Boolean(body.done);
        break;
      }
    }
  } else if (body.action === 'sort') {
    const targetDay = city.days.find((d) => d.label === body.day);
    if (targetDay) {
      targetDay.stops = sortStopsChronologically(targetDay.stops);
    } else {
      normalizePayloadSchedule(payload, false);
    }
  } else if (body.action === 'edit') {
    const targetDay = city.days.find((d) => d.label === body.day);
    let foundStop = null;
    let sourceDay = null;
    for (const day of city.days) {
      const idx = day.stops.findIndex((s) => s.row === body.row);
      if (idx >= 0) {
        foundStop = day.stops[idx];
        sourceDay = day;
        break;
      }
    }
    if (!foundStop) throw new Error('Stop not found');
    const lat = body.lat === undefined || body.lat === '' || body.lat === null ? null : Number(body.lat);
    const lng = body.lng === undefined || body.lng === '' || body.lng === null ? null : Number(body.lng);
    foundStop.time = body.time || 'Flex';
    foundStop.name = body.name || foundStop.name;
    foundStop.quickTip = body.quickTip || '';
    foundStop.tier = body.tier || '#3 Flex';
    foundStop.tag = body.tag || 'Shops';
    foundStop.fullNotes = body.fullNotes || '';
    foundStop.transitNext = body.transitNext || '';
    foundStop.lat = Number.isFinite(lat) ? lat : null;
    foundStop.lng = Number.isFinite(lng) ? lng : null;
    foundStop.mapsUrl = safeHttpsUrl(body.mapsUrl) || buildGoogleMapsUrl(foundStop.name, city.name);
    foundStop.appleMapsUrl = buildAppleMapsUrl(foundStop.name, city.name, foundStop.lat, foundStop.lng);

    if (body.day && sourceDay && sourceDay.label !== body.day) {
      sourceDay.stops = sourceDay.stops.filter((s) => s.row !== foundStop.row);
      if (targetDay) {
        targetDay.stops.push(foundStop);
        targetDay.stops = sortStopsChronologically(targetDay.stops);
      } else {
        city.days.push({ label: body.day, stops: [foundStop] });
      }
    } else if (sourceDay) {
      sourceDay.stops = sortStopsChronologically(sourceDay.stops);
    }
  } else if (body.action === 'add') {
    let day = city.days.find((d) => d.label === body.day);
    if (!day) {
      day = { label: body.day, stops: [] };
      city.days.push(day);
    }
    const nextRow = Date.now();
    const lat = body.lat === undefined || body.lat === '' || body.lat === null ? null : Number(body.lat);
    const lng = body.lng === undefined || body.lng === '' || body.lng === null ? null : Number(body.lng);
    day.stops.push({
      row: nextRow,
      done: false,
      time: body.time || 'Flex',
      name: body.name,
      mapsUrl: safeHttpsUrl(body.mapsUrl) || buildGoogleMapsUrl(body.name, city.name),
      appleMapsUrl: buildAppleMapsUrl(body.name, city.name, Number.isFinite(lat) ? lat : null, Number.isFinite(lng) ? lng : null),
      quickTip: body.quickTip || body.tier || '#3 Flex',
      tier: body.tier || '#3 Flex',
      tag: body.tag || 'Shops',
      fullNotes: body.fullNotes || '',
      lat: Number.isFinite(lat) ? lat : null,
      lng: Number.isFinite(lng) ? lng : null,
      transitNext: body.transitNext || '',
    });
    day.stops = sortStopsChronologically(day.stops);
  } else if (body.action === 'smartAdd') {
    const day = city.days.find((d) => d.label === body.day);
    if (!day) throw new Error('Day not found');
    const st = body.stop || {};
    const lat = Number.isFinite(Number(st.lat)) && st.lat !== null ? Number(st.lat) : null;
    const lng = Number.isFinite(Number(st.lng)) && st.lng !== null ? Number(st.lng) : null;
    (body.shifts || []).forEach((sh) => {
      const target = day.stops.find((s) => s.row === sh.row);
      if (target) target.time = sh.to;
    });
    const newStop = {
      row: Date.now(),
      done: false,
      time: st.time || 'Flex',
      name: st.name,
      mapsUrl: safeHttpsUrl(st.mapsUrl) || buildGoogleMapsUrl(st.name, city.name),
      appleMapsUrl: buildAppleMapsUrl(st.name, city.name, lat, lng),
      quickTip: st.quickTip || '',
      tier: st.tier || '#3 Flex',
      tag: st.tag || 'Shops',
      fullNotes: st.fullNotes || '',
      lat,
      lng,
      transitNext: st.transitNext || '',
      localAdded: true,
    };
    const idx = Math.max(0, Math.min(day.stops.length, Number(body.insertIndex) || 0));
    // The stop before the new one now leads here, so its "next" leg changes
    if (idx > 0 && body.prevTransit) day.stops[idx - 1].transitNext = body.prevTransit;
    day.stops.splice(idx, 0, newStop);
  } else if (body.action === 'move') {
    for (const day of city.days) {
      const idx = day.stops.findIndex((s) => s.row === body.row);
      if (idx >= 0) {
        const targetIdx = body.direction === 'up' ? idx - 1 : idx + 1;
        if (targetIdx >= 0 && targetIdx < day.stops.length) {
          const tmp = day.stops[idx];
          day.stops[idx] = day.stops[targetIdx];
          day.stops[targetIdx] = tmp;
        }
        break;
      }
    }
  } else if (body.action === 'patch') {
    let target = null;
    for (const day of city.days) {
      target = day.stops.find((st) => st.row === body.row) || null;
      if (target) break;
    }
    if (!target) throw new Error('Stop not found');
    const f = body.fields || {};
    ['name', 'quickTip', 'tag', 'fullNotes', 'transitNext', 'mapsUrl'].forEach((k) => {
      if (typeof f[k] === 'string') target[k] = f[k];
    });
    ['lat', 'lng'].forEach((k) => {
      if (!(k in f)) return;
      const n = f[k] === null || f[k] === '' ? NaN : Number(f[k]);
      target[k] = Number.isFinite(n) ? n : null;
    });
    if ('name' in f || 'lat' in f || 'mapsUrl' in f) {
      target.mapsUrl = safeHttpsUrl(target.mapsUrl) || buildGoogleMapsUrl(target.name, city.name);
      target.appleMapsUrl = buildAppleMapsUrl(target.name, city.name, target.lat, target.lng);
    }
    for (const day of city.days) {
      Object.keys(body.transit || {}).forEach((row) => {
        const st = day.stops.find((x) => String(x.row) === row);
        if (st) st.transitNext = body.transit[row];
      });
    }
  } else if (body.action === 'reorder') {
    const day = city.days.find((d) => d.label === body.day) || city.days.find((d) => d.stops.some((st) => st.row === body.row));
    if (day) {
      const idx = day.stops.findIndex((st) => st.row === body.row);
      if (idx >= 0) {
        const [moved] = day.stops.splice(idx, 1);
        const to = Math.max(0, Math.min(day.stops.length, Number(body.toIndex) || 0));
        day.stops.splice(to, 0, moved);
      }
      Object.keys(body.transit || {}).forEach((row) => {
        const target = day.stops.find((st) => String(st.row) === row);
        if (target) target.transitNext = body.transit[row];
      });
    }
  } else if (body.action === 'delete') {
    for (const day of city.days) {
      day.stops = day.stops.filter((s) => s.row !== body.row);
    }
  }
  return payload;
}

export function mutateDemo(body) {
  const payload = applyLocalMutation(loadDemoPayload(), body);
  payload.updatedAt = new Date().toISOString();
  saveDemoPayload(payload);
  S.payload.set(payload);
  setSyncIndicator('demo', 'Demo');
  return { ok: true, payload };
}

export function mutateEncryptedLocal(body) {
  const saved = loadBundleLocal();
  const baseUpdatedAt = saved ? saved.baseUpdatedAt : '';
  const working = (saved && saved.payload) || S.payload.peek();
  if (!working) throw new Error('Open your private trip first');
  const payload = applyLocalMutation(working, body);
  if (body.action === 'toggle') {
    syncDoneMapFromPayload(payload);
  }
  saveBundleLocal(baseUpdatedAt, payload);
  S.payload.set(payload);
  setSyncIndicator('ok', 'Unlocked');
  return { ok: true, payload };
}

export function mutatePreview(body) {
  const working = S.payload.peek();
  if (!working) throw new Error('No preview is open');
  const payload = applyLocalMutation(working, body);
  S.payload.set(payload);
  setSyncIndicator('info', 'Preview');
  return { ok: true, payload };
}

export async function sheetRequest(body) {
  const res = await fetchJsonWithTimeout(S.config.peek().apiUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(Object.assign({}, body, { k: S.config.peek().accessKey })),
  }, SHEET_POST_TIMEOUT_MS);
  if (res && res.conflict && res.payload) return res;
  if (!res || !res.ok) throw new Error((res && res.error) || 'Update failed');
  return res;
}

export function applySheetResult(res) {
  if (res && res.payload) {
    S.payload.set(res.payload);
    saveLiveCache(res.payload);
  }
  setSyncIndicator('ok', 'Synced');
  if (res && res.conflict) {
    showToast('The Sheet had newer changes, so the trip was refreshed');
    return;
  }
  S.lastSyncedAt.set(new Date());
}

export async function postMutation(body) {
  if (S.previewMode.peek()) {
    return mutatePreview(body);
  }
  if (S.config.peek().apiUrl) {
    setSyncIndicator('busy', 'Saving...');
    try {
      const res = await sheetRequest(body);
      applySheetResult(res);
      return res;
    } catch (err) {
      setSyncIndicator('err', 'Not saved');
      showToast(`Could not save: ${err.message || err}`);
      throw err;
    }
  }
  if (S.bundleKey.peek()) {
    return mutateEncryptedLocal(body);
  }
  return mutateDemo(body);
}

// Local copies and updated Apps Script take the exact new position in one step.
// Older Sheet deployments without `reorder` fall back automatically to
// step-by-step `move`, advancing the row index after each step.
export async function persistReorder(body, from, to) {
  if (S.previewMode.peek() || !S.config.peek().apiUrl) return postMutation(body);
  applyLocalMutation(S.payload.peek(), body);
  S.payload.set(S.payload.peek());
  setSyncIndicator('busy', 'Saving...');
  try {
    let res = null;
    try {
      res = await sheetRequest({
        action: 'reorder',
        city: body.city,
        day: body.day,
        row: body.row,
        targetRow: body.targetRow,
        expectedName: body.expectedName,
        transit: body.transit || {},
      });
    } catch (err) {
      if (!/unsupported action/i.test(String((err && err.message) || err))) throw err;
      const direction = to > from ? 'down' : 'up';
      const delta = to > from ? 1 : -1;
      let curRow = body.row;
      for (let i = 0; i < Math.abs(to - from); i += 1) {
        res = await sheetRequest({
          action: 'move',
          city: body.city,
          row: curRow,
          expectedName: body.expectedName,
          direction,
        });
        if (res.conflict) break;
        curRow = (res && res.row) || (curRow + delta);
      }
    }
    applySheetResult(res);
    return res;
  } catch (err) {
    setSyncIndicator('err', 'Not saved');
    showToast(`Could not save: ${err.message || err}`);
    throw err;
  }
}

// Undo puts back the legs a move changed. With the Sheet every stop between
// the two positions shifts a row, so the saved legs (keyed by the rows before
// the move) are mapped to the rows those stops have now.
export function undoTransit(before, oldStops, cityName, dayLabel) {
  const payload = S.payload.peek();
  const c = payload && (payload.cities || []).find((x) => x.name === cityName);
  const d = c && (c.days || []).find((x) => x.label === dayLabel);
  if (!d) return {};
  const out = {};
  const taken = new Set();
  Object.keys(before).forEach((row) => {
    const st = oldStops.find((x) => String(x.row) === row);
    const now = st && d.stops.find((x) => x.name === st.name && !taken.has(x.row));
    if (!now) return;
    taken.add(now.row);
    out[now.row] = before[row];
  });
  return out;
}

// A leg written for the old neighbour no longer fits after a move. Estimate
// the changed legs from the pins (or clear them) and keep the originals so
// Undo can restore them.
export function reorderTransit(stops, from, to, before) {
  const next = stops.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  const out = {};
  next.forEach((st, i) => {
    const oldNext = stops[stops.indexOf(st) + 1] || null;
    const newNext = next[i + 1] || null;
    if (oldNext === newNext) return;
    before[st.row] = st.transitNext || '';
    out[st.row] = newNext ? estimateLeg(st, newNext) : '';
  });
  return out;
}

// Fields for swapping alternative `index` into `stop`: legs out of and into
// the slot are re-estimated from the pins when the place moves.
export function planSwap(stop, stops, index) {
  const res = CityAlternatives.swap(stop, index);
  if (!res) return null;
  const at = stops.indexOf(stop);
  const prev = at > 0 ? stops[at - 1] : null;
  const next = at >= 0 && at < stops.length - 1 ? stops[at + 1] : null;
  const placed = Object.assign({}, stop, res.fields);
  const fields = Object.assign({}, res.fields, {
    transitNext: next ? res.nextLeg || estimateLeg(placed, next) || stop.transitNext || '' : res.nextLeg,
  });
  const prevLeg = prev && hasCoords(prev) && hasCoords(placed) ? estimateLeg(prev, placed) : '';
  const prevPatch = prevLeg ? { row: prev.row, name: prev.name, mapsUrl: prev.mapsUrl, transitNext: prevLeg } : null;
  return { res, prev, placed, fields, prevPatch };
}

// Swaps and alternative edits touch a few fields of one stop, and maybe the
// leg of the stop before it. Local copies take it in one step; the Sheet
// gets an edit per row, shown at once and confirmed by the reply.
export async function persistPatch(cityName, target, fields, prevPatch) {
  const body = {
    action: 'patch', city: cityName, row: target.row, expectedName: target.name, fields,
    transit: prevPatch ? { [prevPatch.row]: prevPatch.transitNext } : {},
  };
  if (S.previewMode.peek() || !S.config.peek().apiUrl) return postMutation(body);
  // The optimistic update below renames the stop in place, so read what
  // the Sheet row holds now first.
  const sheetEdit = Object.assign({ action: 'edit', city: cityName, row: target.row, expectedName: target.name, mapsUrl: target.mapsUrl || '' }, fields);
  applyLocalMutation(S.payload.peek(), body);
  S.payload.set(S.payload.peek());
  setSyncIndicator('busy', 'Saving...');
  try {
    let res = await sheetRequest(sheetEdit);
    if (!res.conflict && prevPatch) {
      res = await sheetRequest({ action: 'edit', city: cityName, row: prevPatch.row, expectedName: prevPatch.name, transitNext: prevPatch.transitNext, mapsUrl: prevPatch.mapsUrl || '' });
    }
    applySheetResult(res);
    return res;
  } catch (err) {
    setSyncIndicator('err', 'Not saved');
    showToast(`Could not save: ${err.message || err}`);
    throw err;
  }
}
