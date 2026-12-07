// Size gate (NFR7.12, NFR7.13, AC4.5.3): public/ strictly under 300,000 bytes, the offline file at
// most 307,200 bytes. The pure function is tested with fake sizes; a temporary tree and the real
// tree show the measurement is wired in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OFFLINE_LIMIT,
  OUTPUT_NAME,
  PUBLIC_LIMIT,
  buildOffline,
  checkSizes,
} from '../../scripts/build-offline.mjs';

const SCRIPT = fileURLToPath(new URL('../../scripts/build-offline.mjs', import.meta.url));
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

test('the limits are 300,000 for public/ (exclusive) and 307,200 for the offline file (inclusive)', () => {
  assert.equal(PUBLIC_LIMIT, 300000);
  assert.equal(OFFLINE_LIMIT, 307200);
});

test('public/ at 299,999 bytes passes and at 300,000 bytes fails', () => {
  assert.deepEqual(checkSizes({ publicBytes: 299999, offlineBytes: 1000 }), []);
  const failures = checkSizes({ publicBytes: 300000, offlineBytes: 1000 });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /public\/ is 300000 bytes/);
  assert.match(failures[0], /limit 300000/);
});

test('the offline file at 307,200 bytes passes and at 307,201 bytes fails', () => {
  assert.deepEqual(checkSizes({ publicBytes: 1000, offlineBytes: 307200 }), []);
  const failures = checkSizes({ publicBytes: 1000, offlineBytes: 307201 });
  assert.equal(failures.length, 1);
  assert.ok(failures[0].includes(OUTPUT_NAME));
  assert.match(failures[0], /307201 bytes/);
  assert.match(failures[0], /limit 307200/);
});

test('sizes well below and well above the limits behave the same way', () => {
  assert.deepEqual(checkSizes({ publicBytes: 0, offlineBytes: 0 }), []);
  assert.equal(checkSizes({ publicBytes: 900000, offlineBytes: 900000 }).length, 2);
});

test('both failures are reported together, each naming its file, size and limit', () => {
  const failures = checkSizes({ publicBytes: 400000, offlineBytes: 400000 });
  assert.equal(failures.length, 2);
  assert.match(failures[0], /public\/ is 400000 bytes/);
  assert.match(failures[1], /offline\.html is 400000 bytes/);
});

test('a non-numeric size is a failure, not a pass', () => {
  assert.equal(checkSizes({ publicBytes: Number.NaN, offlineBytes: Number.NaN }).length, 2);
});

test('a build against a temporary tree measures raw bytes on disk and the gate flags a big one', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bagg-size-'));
  try {
    mkdirSync(join(root, 'public', 'js'), { recursive: true });
    mkdirSync(join(root, 'public', 'css'), { recursive: true });
    writeFileSync(
      join(root, 'public', 'index.html'),
      '<!doctype html><html><head><meta charset="utf-8" />' +
        '<link rel="stylesheet" href="css/app.css" /></head><body>' +
        '<script type="module" src="js/main.js"></script></body></html>',
    );
    writeFileSync(join(root, 'public', 'js', 'main.js'), 'export const a = 1;\n');
    writeFileSync(join(root, 'public', 'css', 'app.css'), 'body{margin:0}\n');
    const small = await buildOffline({ root, outDir: join(root, 'dist') });
    assert.deepEqual(checkSizes(small.sizes), []);
    assert.ok(small.sizes.publicBytes < 1000);

    writeFileSync(join(root, 'public', 'big.bin'), Buffer.alloc(PUBLIC_LIMIT));
    const big = await buildOffline({ root, outDir: join(root, 'dist') });
    assert.ok(big.sizes.publicBytes >= PUBLIC_LIMIT);
    assert.equal(checkSizes(big.sizes).length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the real tree passes the gate and the command prints both sizes against their limits', () => {
  const out = mkdtempSync(join(tmpdir(), 'bagg-size-out-'));
  try {
    const result = spawnSync(process.execPath, [SCRIPT, out], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /public\/ size: \d+ bytes \(must be under 300000\)/);
    assert.match(result.stdout, /offline file size: \d+ bytes \(at most 307200\)/);
    assert.doesNotMatch(result.stdout, /enforced by U6/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
