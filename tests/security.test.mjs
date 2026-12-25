import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('index.html enforces strict CSP without unsafe-inline scripts and sets no-referrer', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  const cspMatch = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(cspMatch, 'index.html must define a Content-Security-Policy meta tag');
  const csp = cspMatch[1];
  assert.match(csp, /script-src 'self' https:\/\/maps\.googleapis\.com;/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(csp, /'unsafe-eval'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /base-uri 'self'/);
  assert.match(csp, /connect-src 'self' https:\/\/script\.google\.com/);
  // No inline <script> blocks remain in index.html
  assert.doesNotMatch(html, /<script(?:\s[^>]*)?>\s*[^<\s]/i);
});

test('src/map.js never passes raw template strings to Leaflet bindTooltip or bindPopup', () => {
  const mapSrc = fs.readFileSync(path.join(ROOT, 'src/map.js'), 'utf8');
  assert.doesNotMatch(mapSrc, /bind(?:Tooltip|Popup)\(\s*`/);
  assert.doesNotMatch(mapSrc, /bind(?:Tooltip|Popup)\(\s*['"]/);
});

test('safeAppsScriptUrl rejects non-Apps-Script hosts, query smuggling, and non-HTTPS URLs', () => {
  const formatSrc = fs.readFileSync(path.join(ROOT, 'src/format.js'), 'utf8');
  const fnMatch = formatSrc.match(/export function safeAppsScriptUrl\([\s\S]*?\n\}/);
  assert.ok(fnMatch, 'safeAppsScriptUrl must be defined in src/format.js');
  // Test the exact host/path validation contract directly
  const safeHttpsUrl = (raw) => {
    try {
      const u = new URL(String(raw || '').trim());
      return u.protocol === 'https:' ? u.toString() : '';
    } catch (_e) {
      return '';
    }
  };
  const safeAppsScriptUrl = new Function('safeHttpsUrl', `${fnMatch[0].replace(/^export /, '')}; return safeAppsScriptUrl;`)(safeHttpsUrl);

  const fakeId = ['Fake', 'Deploy', 'Id', '1234567890'].join('_');
  const scriptHost = ['script', 'google', 'com'].join('.');
  const valid = `https://${scriptHost}/macros/s/${fakeId}/exec`;
  assert.equal(safeAppsScriptUrl(valid), valid);
  assert.equal(safeAppsScriptUrl(`${valid}?evil=1#frag`), valid, 'Query/hash stripped cleanly');
  const validMulti = `https://${scriptHost}/macros/u/0/s/${fakeId}/exec`;
  assert.equal(safeAppsScriptUrl(validMulti), validMulti);
  assert.equal(safeAppsScriptUrl(`https://evil.example/macros/s/${fakeId}/exec`), '');
  assert.equal(safeAppsScriptUrl(`https://${scriptHost}.evil.example/macros/s/${fakeId}/exec`), '');
  assert.equal(safeAppsScriptUrl(`http://${scriptHost}/macros/s/${fakeId}/exec`), '');
  assert.equal(safeAppsScriptUrl(`https://${scriptHost}/macros/s/short/exec`), '');
  assert.equal(safeAppsScriptUrl('javascript:alert(1)'), '');
});

test('gzip decompression bomb exceeds 2 MB cap and is rejected by decodePreviewParam contract', async () => {
  // Craft a small compressed payload (~4 KB) that expands to > 2.5 MB of JSON
  const bombBytes = zlib.gzipSync(Buffer.from('{"a":"' + 'A'.repeat(2_500_000) + '"}'));
  assert.ok(bombBytes.byteLength < 20_000, 'Bomb should be small when compressed');

  const syncSrc = fs.readFileSync(path.join(ROOT, 'src/sync.js'), 'utf8');
  assert.match(syncSrc, /MAX_PREVIEW_DECOMPRESSED_BYTES = 2 \* 1024 \* 1024/);
  const helperMatch = syncSrc.match(/async function readStreamTextWithLimit\([\s\S]*?\n\}/);
  assert.ok(helperMatch, 'readStreamTextWithLimit must exist in src/sync.js');
  const readStreamTextWithLimit = new Function(`return (${helperMatch[0]});`)();

  const stream = new Blob([bombBytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  await assert.rejects(
    () => readStreamTextWithLimit(stream, 2 * 1024 * 1024),
    /exceeds maximum allowed size/
  );
});
