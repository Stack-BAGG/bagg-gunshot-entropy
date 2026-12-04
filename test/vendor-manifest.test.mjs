import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const VENDOR = fileURLToPath(new URL('../public/vendor/', import.meta.url));
const manifest = readFileSync(join(VENDOR, 'MANIFEST.md'), 'utf8');

const rows = [...manifest.matchAll(/^\| `([^`]+)` \| `([0-9a-f]{64})` \|$/gm)].map((m) => ({
  path: m[1],
  sha256: m[2],
}));

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else yield path;
  }
}

test('the manifest lists vendored files with SHA-256 digests', () => {
  assert.ok(rows.length >= 7, `expected at least 7 rows, found ${rows.length}`);
});

for (const row of rows) {
  test(`vendored file ${row.path} matches its recorded SHA-256 (unchanged)`, () => {
    const digest = createHash('sha256')
      .update(readFileSync(join(VENDOR, row.path)))
      .digest('hex');
    assert.equal(digest, row.sha256);
  });
}

test('every file under public/vendor/ except the manifest is listed in it', () => {
  const listed = new Set(rows.map((r) => r.path));
  const actual = [...files(VENDOR)]
    .map((f) => relative(VENDOR, f))
    .filter((f) => f !== 'MANIFEST.md');
  assert.deepEqual(actual.sort(), [...listed].sort());
});

test('the manifest pins exact versions, licences and sources for both packages', () => {
  assert.match(manifest, /@noble\/secp256k1[\s\S]*?Version: 3\.2\.0 \(exact\)[\s\S]*?Licence: MIT/);
  assert.match(manifest, /@noble\/hashes[\s\S]*?Version: 2\.4\.0 \(exact\)[\s\S]*?Licence: MIT/);
  assert.match(manifest, /registry\.npmjs\.org\/@noble\/secp256k1\/-\/secp256k1-3\.2\.0\.tgz/);
  assert.match(manifest, /registry\.npmjs\.org\/@noble\/hashes\/-\/hashes-2\.4\.0\.tgz/);
  for (const helper of ['_md.js', '_u64.js', 'utils.js']) {
    assert.ok(manifest.includes(`\`noble-hashes/${helper}\``), `helper ${helper} listed`);
  }
});

test('the vendored RIPEMD-160 and secp256k1 produce known-good outputs', async () => {
  const { ripemd160 } = await import('../public/vendor/noble-hashes/legacy.js');
  const { getPublicKey } = await import('../public/vendor/noble-secp256k1/index.js');
  const hex = (b) => Buffer.from(b).toString('hex');
  // RIPEMD-160 of the empty string and of "abc" (the original RIPEMD-160 paper vectors).
  assert.equal(hex(ripemd160(new Uint8Array(0))), '9c1185a5c5e9fc54612808977ee8f548b2258d31');
  assert.equal(
    hex(ripemd160(new TextEncoder().encode('abc'))),
    '8eb208f7e05d987a9b044a8e98c6b087f15a0bfc',
  );
  // Private key 1 maps to the secp256k1 generator point.
  const one = new Uint8Array(32);
  one[31] = 1;
  assert.equal(
    hex(getPublicKey(one, true)),
    '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
  );
});
