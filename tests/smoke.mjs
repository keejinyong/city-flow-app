import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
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

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = new URL(req.url, 'http://127.0.0.1').pathname;
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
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

async function run() {
  const chrome = findChrome();
  assert.ok(chrome, 'Chrome/Chromium binary not found');
  const { server, baseUrl } = await startStaticServer(ROOT);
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

    assert.deepEqual(errors, [], `Browser errors detected:\n${errors.join('\n')}`);
    console.log(
      `PASS smoke: ${demoState.title} (${demoState.stops.length} stops, reorder+Undo ok, Leaflet pins ok, #preview=gz ok, CLS ${demoState.cls.toFixed(4)})`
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
