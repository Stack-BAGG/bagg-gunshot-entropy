import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripJsComments } from '../scripts/zero-network-scan.mjs';

const JS_ROOT = fileURLToPath(new URL('../public/js/', import.meta.url));

function* sources(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* sources(path);
    else if (entry.name.endsWith('.js')) {
      yield [relative(JS_ROOT, path), stripJsComments(readFileSync(path, 'utf8'))];
    }
  }
}

const files = [...sources(JS_ROOT)];

const FORBIDDEN = [
  ['localStorage', /\blocalStorage\b/],
  ['sessionStorage', /\bsessionStorage\b/],
  ['indexedDB', /\bindexedDB\b/i],
  ['document.cookie', /document\s*\.\s*cookie/],
  ['Cache API', /\bcaches\s*\./],
  ['service worker', /serviceWorker/],
  ['Math.random', /Math\s*\.\s*random/],
  ['console', /\bconsole\s*\./],
  ['setInterval', /\bsetInterval\b/],
];

test('there are first-party sources to check', () => {
  assert.ok(files.length > 0);
});

// The clipboard is allowed only where a person presses Copy (result-view.js, U1). The U4 files
// never touch it (NFR3.16).
const NO_CLIPBOARD = [
  'ui/dice-view.js',
  'ui/audit-view.js',
  'ui/privacy-guard.js',
  'ui/choices-view.js',
];

test('the U4 files and the U5 choices view never use the clipboard', () => {
  const checked = files.filter(([name]) => NO_CLIPBOARD.includes(name.replaceAll('\\', '/')));
  assert.equal(checked.length, NO_CLIPBOARD.length, 'every listed file was found');
  const offenders = checked.filter(([, text]) => /\bclipboard\b/i.test(text)).map(([name]) => name);
  assert.deepEqual(offenders, []);
});

test('the clipboard appears only in result-view.js across the whole page code', () => {
  const users = files.filter(([, text]) => /\bclipboard\b/i.test(text)).map(([name]) => name);
  assert.deepEqual(users, ['ui/result-view.js']);
});

for (const [label, pattern] of FORBIDDEN) {
  test(`no file under public/js/ uses ${label}`, () => {
    const offenders = files.filter(([, text]) => pattern.test(text)).map(([name]) => name);
    assert.deepEqual(offenders, []);
  });
}
