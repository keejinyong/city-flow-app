import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['.git', 'vendor', 'node_modules']);
const SKIP_FILES = new Set(['data.enc.json', 'tests/privacy.test.mjs']);
const TEXT_EXTS = new Set(['.js', '.mjs', '.html', '.css', '.md', '.json', '.yml', '.yaml', '.webmanifest']);

function walkRepoFiles(dir, rel = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkRepoFiles(full, nextRel));
    } else if (TEXT_EXTS.has(path.extname(entry.name).toLowerCase()) && !SKIP_FILES.has(nextRel)) {
      out.push({ rel: nextRel, full });
    }
  }
  return out;
}

const PRIVACY_RULES = [
  {
    name: 'Personal email address',
    re: /\b[A-Za-z0-9._%+-]+@(?:gmail|yahoo|hotmail|outlook|icloud|me|protonmail)\.com\b/i,
  },
  {
    name: 'Google Apps Script deployment URL',
    re: /script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{16,}/i,
  },
  {
    name: 'Google Sheets/Docs/Drive document ID URL',
    re: /(?:docs|drive)\.google\.com\/(?:spreadsheets|document|drive\/folders)\/(?:d\/)?[A-Za-z0-9_-]{20,}/i,
  },
  {
    name: 'Embedded bundle passkey fragment',
    re: /#k=[A-Za-z0-9_-]{32,}/,
  },
  {
    name: 'Booked airline flight number literal in source or tests',
    re: /\b(?:AR|LA|SQ|KL|DL|AV|AM|FA)\d{3,4}\b/,
    onlyDirs: ['src/', 'tests/'],
  },
  {
    name: 'Passport or booking confirmation literal',
    re: /\b(?:passport\s*(?:#|no\.?|number)|booking\s*(?:ref|code)|confirmation\s*(?:#|code))\s*[:=]\s*[A-Z0-9-]{4,}/i,
  },
];

test('public repository files contain no personal emails, secrets, Apps Script URLs, or flight literals', () => {
  const files = walkRepoFiles(ROOT);
  assert.ok(files.length > 10, 'Expected to scan repository text files');

  const violations = [];
  for (const file of files) {
    const text = fs.readFileSync(file.full, 'utf8');
    for (const rule of PRIVACY_RULES) {
      if (rule.onlyDirs && !rule.onlyDirs.some((prefix) => file.rel.startsWith(prefix))) {
        continue;
      }
      const match = text.match(rule.re);
      if (match) {
        violations.push(`${file.rel}: ${rule.name} (${match[0].slice(0, 40)})`);
      }
    }
  }

  assert.deepEqual(violations, [], `Privacy violations found:\n${violations.join('\n')}`);
});

test('sw.js keeps scoped cache prefix and every listed shell asset exists on disk', () => {
  const swText = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.match(swText, /const CACHE_PREFIX = 'city-flow-shell-';/);
  const listMatch = swText.match(/const SHELL_ASSETS = \[([\s\S]*?)\];/);
  assert.ok(listMatch, 'SHELL_ASSETS array should exist in sw.js');
  const entries = [...listMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(entries.length > 10, 'SHELL_ASSETS should list app shell files');
  for (const rel of entries) {
    if (rel === './') continue;
    const diskPath = path.join(ROOT, rel.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(diskPath), `Missing SHELL_ASSETS file on disk: ${rel}`);
  }
});
