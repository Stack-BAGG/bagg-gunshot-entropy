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

for (const [label, pattern] of FORBIDDEN) {
  test(`no file under public/js/ uses ${label}`, () => {
    const offenders = files.filter(([, text]) => pattern.test(text)).map(([name]) => name);
    assert.deepEqual(offenders, []);
  });
}
