// Footer stamper (SD-D5, NFR11.15, NFR12.9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stampFooter } from '../../scripts/stamp-footer.mjs';

const SCRIPT = fileURLToPath(new URL('../../scripts/stamp-footer.mjs', import.meta.url));
const PUBLIC = fileURLToPath(new URL('../../public', import.meta.url));
const HASH = 'a'.repeat(32) + '0123456789'.repeat(3) + 'ab';
const page = (inner) =>
  `<footer><span id="release-checksum" data-testid="x">${inner}</span></footer>`;

test('the hash used in these tests is 64 lowercase hex', () => {
  assert.match(HASH, /^[0-9a-f]{64}$/);
});

test('a good page: only the placeholder inside the element is replaced', () => {
  const html = `<p>checksum is not set elsewhere</p>\n${page('not set')}\n`;
  const out = stampFooter(html, HASH);
  assert.equal(out, `<p>checksum is not set elsewhere</p>\n${page(HASH)}\n`);
});

test('a data-testid with the same value is not the id attribute and is left alone', () => {
  const other = '<i data-testid="release-checksum">not set</i>';
  const out = stampFooter(other + page('not set'), HASH);
  assert.equal(out, other + page(HASH));
});

test('no placeholder inside the element fails', () => {
  assert.throws(() => stampFooter(page('abc'), HASH), /exactly one "not set" text \(found 0\)/);
});

test('two placeholders inside the element fail', () => {
  assert.throws(
    () => stampFooter(page('not set not set'), HASH),
    /exactly one "not set" text \(found 2\)/,
  );
});

test('no element and two elements fail', () => {
  assert.throws(() => stampFooter('<p>not set</p>', HASH), /exactly one element.*found 0/);
  assert.throws(() => stampFooter(page('not set') + page('not set'), HASH), /found 2/);
});

test('a bad hash is refused before the page is looked at', () => {
  for (const bad of [
    HASH.toUpperCase(),
    HASH.slice(1),
    `${HASH}0`,
    '',
    'x'.repeat(64),
    undefined,
  ]) {
    assert.throws(() => stampFooter(page('not set'), bad), /64 lowercase hex/, String(bad));
  }
});

test('the command stamps a copy and leaves the original unchanged', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bagg-stamp-'));
  try {
    const before = readFileSync(join(PUBLIC, 'index.html'), 'utf8');
    cpSync(PUBLIC, join(dir, 'site'), { recursive: true });
    const result = spawnSync(process.execPath, [SCRIPT, join(dir, 'site'), HASH], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const stamped = readFileSync(join(dir, 'site', 'index.html'), 'utf8');
    assert.ok(stamped.includes(`>${HASH}</span>`));
    assert.equal(readFileSync(join(PUBLIC, 'index.html'), 'utf8'), before, 'original unchanged');
    assert.ok(before.includes('release-checksum" data-testid="release-checksum">not set<'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the real public/index.html stamps exactly once and keeps everything else', () => {
  const html = readFileSync(join(PUBLIC, 'index.html'), 'utf8');
  const out = stampFooter(html, HASH);
  assert.equal(out.split(HASH).length - 1, 1);
  assert.equal(out.replace(HASH, 'not set'), html);
});

test('the command fails on a bad hash, a missing file and missing arguments', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bagg-stamp-'));
  try {
    writeFileSync(join(dir, 'index.html'), page('not set'));
    const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
    const bad = run(dir, 'ABC');
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /stamp-footer FAILED: .*64 lowercase hex/);
    assert.equal(readFileSync(join(dir, 'index.html'), 'utf8'), page('not set'));
    const missing = run(join(dir, 'nowhere'), HASH);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /stamp-footer FAILED/);
    const none = run();
    assert.equal(none.status, 1);
    assert.match(none.stderr, /usage/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
