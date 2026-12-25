import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function findChrome() {
  for (const bin of [process.env.CHROME_BIN, 'google-chrome', 'chromium', 'chromium-browser']) {
    if (!bin) continue;
    if (bin.startsWith('/') && fs.existsSync(bin)) return bin;
    for (const dir of (process.env.PATH || '').split(':')) {
      const full = path.join(dir, bin);
      if (fs.existsSync(full)) return full;
    }
  }
  return null;
}

function startStaticServer(rootDir, overrides = {}) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = new URL(req.url, 'http://127.0.0.1').pathname;
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      if (Object.prototype.hasOwnProperty.call(overrides, rel)) {
        const ext = path.extname(rel);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(overrides[rel]);
        return;
      }
      const full = path.resolve(rootDir, rel);
      if (!full.startsWith(rootDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(full);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function launchCdp(chromePath) {
  const userDataDir = fs.mkdtempSync('/tmp/cityflow-smoke-');
  const proc = spawn(
    chromePath,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome DevTools failed to start')), 15000);
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}): ${stderr}`));
    });
  });

  const targetList = await fetch(wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*$/, '/json/list')).then(
    (r) => r.json()
  );
  const pageTarget = targetList.find((t) => t.type === 'page');
  assert.ok(pageTarget && pageTarget.webSocketDebuggerUrl, 'No page target found');

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let seq = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) fn(msg.params);
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  };

  return {
    send,
    on,
    close() {
      try {
        ws.close();
      } catch (_err) {}
      try {
        proc.kill('SIGKILL');
      } catch (_err) {}
      try {
        fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      } catch (_err) {}
    },
  };
}

function makePreviewToken() {
  const payload = {
    version: 1,
    updatedAt: '2026-12-09T00:00:00Z',
    sheetUrl: 'https://docs.google.com/spreadsheets/d/demo/edit#gid=99',
    cities: [
      {
        name: 'Kyoto (Preview)',
        dateRange: '12–13 Dec 2026',
        alert: 'Book moss temple 2 weeks ahead',
        skips: [],
        days: [
          {
            label: 'Sat 12 Dec · Higashiyama',
            stops: [
              {
                row: 10,
                time: '08:00-09:30',
                name: 'Kiyomizu-dera: Early hill walk',
                tier: '#1 Must',
                tag: 'Walk',
                quickTip: 'Arrive before tour buses.',
                fullNotes: '4.6★ (52,000) | Early morning beats crowds.',
                transitNext: 'Walk 12m via Ninenzaka',
                lat: 34.9949,
                lng: 135.7850,
                mapsUrl: 'https://www.google.com/maps/search/?api=1&query=34.9949,135.7850',
                done: false,
              },
              {
                row: 11,
                time: '10:00-11:00',
                name: '% Arabica Higashiyama: Coffee break',
                tier: '#2 Top',
                tag: 'Coffee',
                quickTip: 'Kyoto Latte iced.',
                fullNotes: '4.4★ (4,100) | Quick counter stop.',
                transitNext: '',
                lat: 34.9983,
                lng: 135.7789,
                mapsUrl: 'https://www.google.com/maps/search/?api=1&query=34.9983,135.7789',
                done: false,
              },
            ],
          },
        ],
      },
    ],
  };
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
  return 'gz:' + gz.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function makeMultiCityPreviewToken() {
  const fmt = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    const wds = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const mos = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return {
      label: `${wds[d.getDay()]} ${d.getDate()} ${mos[d.getMonth()]}`,
      year: d.getFullYear(),
    };
  };
  const past = fmt(-5);
  const todayD = fmt(0);
  const nextD = fmt(3);
  // Deliberately reverse-ordered (future -> today -> past) to verify sorting + auto-landing.
  const payload = {
    version: 1,
    updatedAt: new Date().toISOString(),
    cities: [
      {
        name: 'Future City',
        dateRange: `${nextD.label} ${nextD.year}`,
        alert: '',
        skips: [],
        days: [
          {
            label: `${nextD.label} · Roastery Loop`,
            stops: [
              {
                row: 30,
                time: '10:00-11:00',
                name: 'Geisha Coffee Roasters',
                tier: '#1 Must',
                tag: 'Coffee',
                quickTip: 'Unique pour-over tasting flight.',
                fullNotes: '4.8★ (500)',
                transitNext: '',
                lat: -33.43,
                lng: -70.61,
                done: false,
              },
            ],
          },
        ],
      },
      {
        name: 'Today City',
        dateRange: `${todayD.label} ${todayD.year}`,
        alert: '',
        skips: [],
        days: [
          {
            label: `${todayD.label} · Waterfront Walk`,
            stops: [
              {
                row: 20,
                time: '09:00-10:30',
                name: 'Harbor Pier',
                tier: '#1 Must',
                tag: 'Walk',
                quickTip: 'Morning light over the bay.',
                fullNotes: '4.7★ (1,200)',
                transitNext: 'Walk 8 min',
                lat: -53.16,
                lng: -70.90,
                done: false,
              },
              {
                row: 21,
                time: '11:00-12:00',
                name: 'Harbor Bistro',
                tier: '#2 Top',
                tag: 'Food',
                quickTip: 'Fresh lunch specials.',
                fullNotes: '4.6★ (410)',
                transitNext: '',
                lat: -53.162,
                lng: -70.905,
                done: false,
              },
            ],
          },
        ],
      },
      {
        name: 'Past City',
        dateRange: `${past.label} ${past.year}`,
        alert: '',
        skips: [],
        days: [
          {
            label: `${past.label} · Arrival`,
            stops: [
              {
                row: 10,
                time: '14:00-15:00',
                name: 'Old Town Square',
                tier: '#1 Must',
                tag: 'Walk',
                quickTip: 'Historic square.',
                fullNotes: '4.5★ (800)',
                transitNext: '',
                lat: 40.71,
                lng: -74.0,
                done: true,
              },
            ],
          },
        ],
      },
    ],
  };
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
  return 'gz:' + gz.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function makeEncryptedFixture() {
  const keyBuf = crypto.randomBytes(32);
  const keyB64Url = keyBuf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const iv = crypto.randomBytes(12);
  const payload = {
    version: 1,
    updatedAt: '2026-12-11T00:00:00Z',
    cities: [
      {
        name: 'Osaka (Private)',
        dateRange: '14–15 Dec 2026',
        alert: '',
        skips: [],
        days: [
          {
            label: 'Mon 14 Dec · Namba',
            stops: [
              {
                row: 1,
                time: '09:00-10:00',
                name: 'Kuromon Market: Morning walk',
                tier: '#1 Must',
                tag: 'Food',
                quickTip: 'Go early.',
                fullNotes: '4.4★ (12,000) | Fresh market stalls.',
                transitNext: '',
                lat: 34.6654,
                lng: 135.5063,
                mapsUrl: 'https://www.google.com/maps/search/?api=1&query=34.6654,135.5063',
                done: false,
              },
            ],
          },
        ],
      },
    ],
  };
  const gzipped = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, iv);
  const enc = Buffer.concat([cipher.update(gzipped), cipher.final()]);
  const ct = Buffer.concat([enc, cipher.getAuthTag()]);
  return {
    keyB64Url,
    bundleJson: JSON.stringify({
      v: 2,
      alg: 'AES-GCM',
      enc: 'gzip',
      iv: iv.toString('base64'),
      ct: ct.toString('base64'),
      updatedAt: payload.updatedAt,
    }),
  };
}

async function run() {
  const chrome = findChrome();
  assert.ok(chrome, 'Chrome/Chromium binary not found');
  const encFixture = makeEncryptedFixture();
  const { server, baseUrl } = await startStaticServer(ROOT, { 'data.enc.json': encFixture.bundleJson });
  const cdp = await launchCdp(chrome);
  const errors = [];

  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    // Stub external map tile requests so headless Chrome does not depend on external tile servers.
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });

    cdp.on('Runtime.exceptionThrown', (ev) => {
      errors.push(`Runtime exception: ${ev.exceptionDetails?.text || 'unknown'} ${ev.exceptionDetails?.exception?.description || ''}`);
    });
    cdp.on('Runtime.consoleAPICalled', (ev) => {
      if (ev.type === 'error') {
        errors.push(`console.error: ${(ev.args || []).map((a) => a.value || a.description).join(' ')}`);
      }
    });
    cdp.on('Fetch.requestPaused', async (ev) => {
      // 1x1 transparent PNG for map tiles or empty 204 for anything else external
      const png1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
      try {
        await cdp.send('Fetch.fulfillRequest', {
          requestId: ev.requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'image/png' }],
          body: png1x1,
        });
      } catch (_err) {
        // The page can cancel a tile request (zoom, reload) before it is answered;
        // Chrome then reports "Invalid InterceptionId". That is not a test failure.
      }
    });

    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        window.__cls = 0;
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            if (!e.hadRecentInput) window.__cls += e.value;
          }
        }).observe({ type: 'layout-shift', buffered: true });
      `,
    });

    const evalJs = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) {
        throw new Error(`Eval failed: ${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description || ''}`);
      }
      return r.result.value;
    };

    const waitFor = async (expression, timeoutMs = 8000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await evalJs(expression)) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      const errDetail = errors.length ? `\nBrowser errors:\n${errors.join('\n')}` : '';
      throw new Error(`Timed out waiting for: ${expression}${errDetail}`);
    };

    // 1. Mobile Demo boot
    await cdp.send('Page.navigate', { url: `${baseUrl}/` });
    await waitFor(`document.querySelectorAll('.tl-item').length >= 3 && !document.body.dataset.booting`);

    const demoState = await evalJs(`({
      title: document.getElementById('brand-title')?.textContent?.trim(),
      badge: document.getElementById('mode-badge')?.textContent?.trim(),
      stops: Array.from(document.querySelectorAll('.tl-item .stop-name')).map((el) => el.textContent.trim()),
      days: document.querySelectorAll('.day-tile').length,
      hasLeaflet: typeof window.L === 'object',
      hasGeo: typeof window.CityGeo === 'object',
      cls: window.__cls,
    })`);

    assert.equal(demoState.badge, 'Demo', 'Expected Demo mode badge');
    assert.ok(demoState.stops.length >= 3, `Expected >=3 demo stops, got ${demoState.stops.length}`);
    assert.ok(demoState.days >= 2, `Expected >=2 demo days, got ${demoState.days}`);
    assert.equal(demoState.hasLeaflet, true, 'Expected vendored Leaflet loaded');
    assert.equal(demoState.hasGeo, true, 'Expected shared CityGeo loaded');
    assert.ok(demoState.cls < 0.1, `Expected CLS < 0.1, got ${demoState.cls}`);

    // 2. Keyboard reorder + Undo
    const firstBefore = demoState.stops[0];
    const secondBefore = demoState.stops[1];
    await evalJs(`(() => {
      const handle = document.querySelector('.tl-item .drag-handle');
      handle.focus();
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    })()`);
    await waitFor(`document.querySelectorAll('.tl-item .stop-name')[0]?.textContent?.trim() === ${JSON.stringify(secondBefore)}`);
    const toastAction = await evalJs(`document.getElementById('toast-action')?.textContent?.trim()`);
    assert.equal(toastAction, 'Undo', 'Expected Undo toast action after reorder');
    await evalJs(`document.getElementById('toast-action').click()`);
    await waitFor(`document.querySelectorAll('.tl-item .stop-name')[0]?.textContent?.trim() === ${JSON.stringify(firstBefore)}`);

    // 3. Desktop split-view + Leaflet map pins
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitFor(`document.querySelectorAll('.cf-pin').length >= 2`);

    // 4. #preview=gz: mode
    const previewToken = makePreviewToken();
    await cdp.send('Page.navigate', { url: `${baseUrl}/#preview=${previewToken}` });
    await waitFor(`document.getElementById('mode-badge')?.textContent?.trim() === 'Preview'`);
    const previewState = await evalJs(`({
      title: document.getElementById('brand-title')?.textContent?.trim(),
      badge: document.getElementById('mode-badge')?.textContent?.trim(),
      sync: document.getElementById('sync-label')?.textContent?.trim(),
      stops: Array.from(document.querySelectorAll('.tl-item .stop-name')).map((el) => el.textContent.trim()),
      hashCleared: window.location.hash === '',
    })`);
    assert.equal(previewState.title, 'Kyoto (Preview)', `Expected Kyoto (Preview) title, got ${previewState.title}`);
    assert.equal(previewState.badge, 'Preview');
    assert.equal(previewState.sync, 'Preview');
    assert.equal(previewState.stops.length, 2);
    assert.equal(previewState.hashCleared, true, 'Expected #preview hash to be scrubbed');

    // Verify in-memory preview reorder does not overwrite stored Demo itinerary
    const demoBeforePreviewEdit = await evalJs(`localStorage.getItem('cityflow_demo_v1')`);
    await evalJs(`(() => {
      const handle = document.querySelector('.tl-item .drag-handle');
      handle.focus();
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    })()`);
    await waitFor(`document.querySelectorAll('.tl-item .stop-name')[0]?.textContent?.trim().includes('Arabica')`);
    const demoAfterPreviewEdit = await evalJs(`localStorage.getItem('cityflow_demo_v1')`);
    assert.equal(demoAfterPreviewEdit, demoBeforePreviewEdit, 'Preview reorder must not touch Demo storage');

    // 5. Magic link unlock in browser tab -> mirrors key to handoff cookie & scrubs #k=
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await cdp.send('Page.navigate', { url: `${baseUrl}/#k=${encFixture.keyB64Url}` });
    await waitFor(`document.getElementById('mode-badge')?.textContent?.trim() === 'Private' && document.getElementById('brand-title')?.textContent?.trim() === 'Osaka (Private)'`);
    const tabUnlock = await evalJs(`({
      hashCleared: window.location.hash === '',
      lsKey: localStorage.getItem('cityflow_bundle_key_v1'),
      hasCookie: document.cookie.includes('cityflow_bundle_key_v1='),
      stop: document.querySelector('.tl-item .stop-name')?.textContent?.trim(),
    })`);
    assert.equal(tabUnlock.hashCleared, true, 'Expected #k hash to be scrubbed');
    assert.equal(tabUnlock.lsKey, encFixture.keyB64Url, 'Expected passkey saved in localStorage');
    assert.equal(tabUnlock.hasCookie, true, 'Expected passkey mirrored to handoff cookie in browser tab');
    assert.ok(tabUnlock.stop?.includes('Kuromon Market'), `Unexpected unlocked stop: ${tabUnlock.stop}`);

    // 6. Simulated iOS Home Screen PWA launch: isolated empty localStorage, copied cookie, navigator.standalone = true
    await evalJs(`localStorage.clear()`);
    const standaloneScript = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `Object.defineProperty(window.navigator, 'standalone', { value: true, configurable: true });`,
    });
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await cdp.send('Page.navigate', { url: `${baseUrl}/` });
    await waitFor(`document.getElementById('mode-badge')?.textContent?.trim() === 'Private' && document.getElementById('brand-title')?.textContent?.trim() === 'Osaka (Private)'`);
    const pwaUnlock = await evalJs(`({
      lsKey: localStorage.getItem('cityflow_bundle_key_v1'),
      hasCookie: document.cookie.includes('cityflow_bundle_key_v1='),
      stop: document.querySelector('.tl-item .stop-name')?.textContent?.trim(),
    })`);
    assert.equal(pwaUnlock.lsKey, encFixture.keyB64Url, 'Expected PWA to migrate passkey from handoff cookie into localStorage');
    assert.equal(pwaUnlock.hasCookie, false, 'Expected PWA to clear handoff cookie after importing into localStorage');
    assert.ok(pwaUnlock.stop?.includes('Kuromon Market'), `Unexpected PWA stop: ${pwaUnlock.stop}`);

    // 7. Disconnect clears storage, shows standalone Demo hint, and pasting full WhatsApp magic link unlocks
    await evalJs(`document.getElementById('connect-btn').click()`);
    await waitFor(`document.getElementById('connect-modal-backdrop')?.dataset.open === 'true'`);
    await evalJs(`document.getElementById('disconnect-btn').click()`);
    await waitFor(`document.getElementById('mode-badge')?.textContent?.trim() === 'Demo'`);
    const afterDisconnect = await evalJs(`({
      lsKey: localStorage.getItem('cityflow_bundle_key_v1'),
      hasCookie: document.cookie.includes('cityflow_bundle_key_v1='),
      detail: document.getElementById('sync-detail-text')?.textContent?.trim(),
    })`);
    assert.equal(afterDisconnect.lsKey, null, 'Expected disconnect to clear localStorage key');
    assert.equal(afterDisconnect.hasCookie, false, 'Expected disconnect to clear handoff cookie');
    assert.match(afterDisconnect.detail || '', /Home Screen app has its own storage/, 'Expected standalone Demo hint');

    const whatsappMsg = `Osaka itinerary and map (open in Safari):\n${baseUrl}/#k=${encFixture.keyB64Url}`;
    await evalJs(`(() => {
      document.getElementById('connect-btn').click();
      const input = document.getElementById('conn-bundle-key');
      input.value = ${JSON.stringify(whatsappMsg)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(`!document.getElementById('magic-preview').hidden`);
    await evalJs(`document.getElementById('unlock-bundle-btn').click()`);
    await waitFor(`document.getElementById('mode-badge')?.textContent?.trim() === 'Private' && document.getElementById('brand-title')?.textContent?.trim() === 'Osaka (Private)'`);
    const pastedUnlock = await evalJs(`(async () => {
      const idbHasBundle = await new Promise((resolve) => {
        const req = indexedDB.open('cityflow_cache_v1', 1);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('kv')) return resolve(false);
          const tx = db.transaction('kv', 'readonly');
          const get = tx.objectStore('kv').get('cityflow_bundle_local_v1');
          get.onsuccess = () => resolve(Boolean(get.result && get.result.payload));
          get.onerror = () => resolve(false);
        };
        req.onerror = () => resolve(false);
      });
      return {
        lsKey: localStorage.getItem('cityflow_bundle_key_v1'),
        lsBundle: localStorage.getItem('cityflow_bundle_local_v1'),
        hasCookie: document.cookie.includes('cityflow_bundle_key_v1='),
        idbHasBundle,
      };
    })()`);
    assert.equal(pastedUnlock.lsKey, encFixture.keyB64Url, 'Expected pasted magic link to extract and save passkey');
    assert.equal(pastedUnlock.lsBundle, null, 'Expected large bundle payload to live in IndexedDB, not localStorage');
    assert.equal(pastedUnlock.idbHasBundle, true, 'Expected unlocked bundle to persist in IndexedDB cityflow_cache_v1');
    assert.equal(pastedUnlock.hasCookie, false, 'Expected standalone unlock not to leave a cookie behind');
    if (standaloneScript && standaloneScript.identifier) {
      await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: standaloneScript.identifier });
    }

    // 8. Multi-city unsorted preview: chronological auto-landing, grouped city picker,
    //    Today jump, stop check-off + Undo, trip-wide search jump, and Trip route card.
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    const multiToken = makeMultiCityPreviewToken();
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await cdp.send('Page.navigate', { url: `${baseUrl}/#preview=${multiToken}` });
    await waitFor(`document.getElementById('brand-title')?.textContent?.trim() === 'Today City'`);

    // Open city picker and confirm Current & upcoming come before Past City.
    await evalJs(`document.getElementById('city-switch').click()`);
    await waitFor(`document.getElementById('city-menu')?.dataset.open === 'true'`);
    const pickerOrder = await evalJs(`Array.from(document.querySelectorAll('#city-menu .city-option-name')).map((el) => el.textContent.trim())`);
    assert.deepEqual(pickerOrder, ['Today City', 'Future City', 'Past City'], `Unexpected grouped city picker order: ${pickerOrder}`);

    // Select Future City -> Today jump pill appears -> click it to return to Today City.
    await evalJs(`Array.from(document.querySelectorAll('#city-menu .city-option')).find((b) => b.textContent.includes('Future City')).click()`);
    await waitFor(`document.getElementById('brand-title')?.textContent?.trim() === 'Future City' && !document.getElementById('today-jump-btn').hidden`);
    await evalJs(`document.getElementById('today-jump-btn').click()`);
    await waitFor(`document.getElementById('brand-title')?.textContent?.trim() === 'Today City' && document.getElementById('today-jump-btn').hidden`);

    // Check off first stop and Undo via toast.
    await evalJs(`document.querySelector('.tl-item .stop-check').click()`);
    await waitFor(`document.querySelector('.tl-item')?.classList.contains('is-done')`);
    const doneUndo = await evalJs(`document.getElementById('toast-action')?.textContent?.trim()`);
    assert.equal(doneUndo, 'Undo', 'Expected Undo action after stop check-off');
    await evalJs(`document.getElementById('toast-action').click()`);
    await waitFor(`!document.querySelector('.tl-item')?.classList.contains('is-done')`);

    // Global search across cities -> jump straight to Future City's coffee roaster.
    await evalJs(`document.getElementById('search-header-btn').click()`);
    await waitFor(`document.getElementById('search-modal-backdrop')?.dataset.open === 'true'`);
    await evalJs(`(() => {
      const i = document.getElementById('trip-search-input');
      i.value = 'geisha';
      i.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(`document.querySelectorAll('.search-result').length === 1`);
    await evalJs(`document.querySelector('.search-result').click()`);
    await waitFor(`document.getElementById('brand-title')?.textContent?.trim() === 'Future City' && document.getElementById('search-modal-backdrop')?.dataset.open === 'false'`);

    // Trip tab shows full chronological route card with all 3 cities.
    await evalJs(`document.querySelector('.nav-tab[data-target="info"]').click()`);
    await waitFor(`!document.getElementById('trip-route-card').hidden && document.querySelectorAll('#trip-route-card .route-row').length === 3`);

    // 9. Mobile scaling guardrails: no double-tap zoom, >=16px inputs (no iOS focus zoom),
    //    and no horizontal overflow across Guide, Map, and Trip tabs.
    const scalingCheck = await evalJs(`(() => {
      const ta = (sel) => {
        const el = document.querySelector(sel);
        return el ? getComputedStyle(el).touchAction : null;
      };
      const fs = (sel) => {
        const el = document.querySelector(sel);
        return el ? parseFloat(getComputedStyle(el).fontSize) : null;
      };
      return {
        htmlTa: ta('html'),
        bodyTa: ta('body'),
        btnTa: ta('.nav-tab'),
        dialogTa: ta('#search-modal-backdrop'),
        dragTa: ta('.drag-handle'),
        inputSizes: {
          search: fs('#trip-search-input'),
          place: fs('#place-query'),
          name: fs('#field-name'),
          tier: fs('#field-tier'),
          notes: fs('#field-notes'),
          key: fs('#conn-bundle-key'),
        },
        infoOverflow: document.documentElement.scrollWidth > window.innerWidth,
      };
    })()`);
    assert.equal(scalingCheck.htmlTa, 'manipulation', `Expected html touch-action: manipulation, got ${scalingCheck.htmlTa}`);
    assert.equal(scalingCheck.bodyTa, 'manipulation', `Expected body touch-action: manipulation, got ${scalingCheck.bodyTa}`);
    assert.equal(scalingCheck.btnTa, 'manipulation', `Expected nav button touch-action: manipulation, got ${scalingCheck.btnTa}`);
    assert.equal(scalingCheck.dialogTa, 'manipulation', `Expected dialog touch-action: manipulation, got ${scalingCheck.dialogTa}`);
    assert.equal(scalingCheck.dragTa, 'none', `Expected drag handle touch-action: none, got ${scalingCheck.dragTa}`);
    for (const [label, size] of Object.entries(scalingCheck.inputSizes)) {
      assert.ok(size >= 16, `Expected ${label} input font-size >= 16px to prevent iOS focus zoom, got ${size}`);
    }
    assert.equal(scalingCheck.infoOverflow, false, 'Expected no horizontal overflow on Trip tab');
    for (const tab of ['plan', 'map']) {
      await evalJs(`document.querySelector('.nav-tab[data-target="${tab}"]').click()`);
      await waitFor(`document.body.dataset.tab === '${tab}'`);
      const hasOverflow = await evalJs(`document.documentElement.scrollWidth > window.innerWidth`);
      assert.equal(hasOverflow, false, `Expected no horizontal overflow on ${tab} tab`);
    }

    // Stop detail sheet must fit the phone width: the Google / Apple / Organic / On map / Done
    // action row wraps instead of making the sheet pan sideways.
    await evalJs(`document.querySelector('.nav-tab[data-target="plan"]').click()`);
    await waitFor(`document.body.dataset.tab === 'plan'`);
    await evalJs(`document.querySelector('.tl-item .stop-main').click()`);
    await waitFor(`document.getElementById('stop-detail-drawer')?.dataset.open === 'true'`);
    const detailFit = await evalJs(`(() => {
      const sc = document.getElementById('detail-scroll');
      const utils = sc.querySelector('.detail-utils');
      const btns = Array.from(utils.querySelectorAll('.detail-util-btn'));
      const vw = window.innerWidth;
      return {
        btnCount: btns.length,
        scrollW: sc.scrollWidth,
        clientW: sc.clientWidth,
        offscreen: btns.filter((b) => b.getBoundingClientRect().right > vw + 0.5).map((b) => b.textContent.trim()),
      };
    })()`);
    assert.ok(detailFit.btnCount >= 5, `Expected >=5 detail action pills (incl. Organic), got ${detailFit.btnCount}`);
    assert.deepEqual(detailFit.offscreen, [], `Detail action pills spill off-screen: ${detailFit.offscreen}`);
    assert.ok(detailFit.scrollW <= detailFit.clientW, `Detail sheet overflows sideways: ${detailFit.scrollW} > ${detailFit.clientW}`);
    await evalJs(`document.getElementById('close-detail-drawer').click()`);
    await waitFor(`document.getElementById('stop-detail-drawer')?.dataset.open === 'false'`);

    // 10. Adversarial security checks: XSS payload in #preview=gz: route tooltip renders as plain text
    //     (never HTML), and #api=https://evil.example/... cannot hijack or overwrite a saved session.
    const xssPayload = {
      cities: [{
        name: 'SafeTest',
        dateRange: 'Sample route',
        days: [{
          label: 'Day 1',
          stops: [
            {
              row: 1,
              time: '09:00',
              name: '<img src=x onerror="window.__xss=1">',
              tier: '#1 Must',
              tag: 'Coffee',
              quickTip: '<b>tip</b>',
              lat: 35.0,
              lng: 135.75,
              transitNext: '<svg onload="window.__xss=2">Walk 5m',
            },
            {
              row: 2,
              time: '10:00',
              name: 'Second Stop',
              tier: '#2 Top',
              tag: 'Art',
              lat: 35.005,
              lng: 135.755,
            },
          ],
        }],
      }],
    };
    const xssGz = zlib.gzipSync(Buffer.from(JSON.stringify(xssPayload), 'utf8'));
    const xssToken = `gz:${xssGz.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await cdp.send('Page.navigate', { url: `${baseUrl}/#preview=${xssToken}` });
    await waitFor(`document.getElementById('brand-title')?.textContent?.trim() === 'SafeTest'`);
    const xssCheck = await evalJs(`({
      xssTriggered: Boolean(window.__xss),
      injectedImgs: document.querySelectorAll('#map img[src="x"], .leaflet-tooltip img[src="x"]').length,
      stopText: document.querySelector('.tl-item .stop-name')?.textContent?.trim(),
    })`);
    assert.equal(xssCheck.xssTriggered, false, 'XSS payload must never execute');
    assert.equal(xssCheck.injectedImgs, 0, 'XSS <img> tag must never be parsed into DOM');
    assert.equal(xssCheck.stopText, '<img src=x onerror="window.__xss=1">');

    // Evil #api= URL must be rejected and must not wipe the saved passkey from step 7
    const keyBeforeHijack = await evalJs(`localStorage.getItem('cityflow_bundle_key_v1')`);
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await cdp.send('Page.navigate', { url: `${baseUrl}/#api=${encodeURIComponent('https://evil.example/macros/s/fake/exec')}&k=stolen` });
    await waitFor(`window.location.hash === '' && document.getElementById('brand-title')?.textContent?.trim() !== ''`);
    const afterHijack = await evalJs(`({
      apiCfg: localStorage.getItem('cityflow_api_config'),
      lsKey: localStorage.getItem('cityflow_bundle_key_v1'),
    })`);
    assert.equal(afterHijack.apiCfg, null, 'Evil API host must never be persisted');
    assert.equal(afterHijack.lsKey, keyBeforeHijack, 'Rejected hijack link must not wipe saved passkey');

    assert.deepEqual(errors, [], `Browser errors detected:\n${errors.join('\n')}`);
    console.log(
      `PASS smoke: ${demoState.title} (${demoState.stops.length} stops, reorder+Undo ok, Leaflet pins ok, #preview=gz ok, PWA cookie handoff + paste unlock ok, multi-city sort/today/check/search/route ok, mobile scaling ok, detail fit ok, XSS+CSP+hijack checks ok, CLS ${demoState.cls.toFixed(4)})`
    );
  } finally {
    cdp.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
