import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { encodeMatrix, encodeQr, reedSolomon } from '../../public/js/encoding/qr.js';

// Known-answer tests against independent reference matrices (BR2.1, AC3.3.2); the fixtures and
// their provenance are in test/fixtures/FIXTURES.md. Written before the encoder (team practice).

const fixtureUrl = new URL('../fixtures/qr-vectors.json', import.meta.url);
const fixtureBytes = readFileSync(fixtureUrl);
const fixtures = JSON.parse(fixtureBytes.toString('utf8'));

const CAPACITY = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213];
// Alignment pattern centre coordinates per version (QR standard table, versions 2 to 10).
const ALIGNMENT = {
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

/** Modules as rows of 0 and 1 characters, to compare with the reference. */
const asRows = (modules) => modules.map((row) => row.map((m) => (m ? '1' : '0')).join(''));
const at = (qr, x, y) => (qr.modules[y][x] ? 1 : 0);
const textOfLength = (n) => 'A'.repeat(n);

// ---- known answers ---------------------------------------------------------------------------

test('every reference matrix is reproduced module for module', () => {
  assert.ok(fixtures.vectors.length >= 12);
  for (const vector of fixtures.vectors) {
    const qr = encodeMatrix(vector.text);
    assert.equal(qr.version, vector.version, `${vector.name}: version`);
    assert.equal(qr.size, vector.size, `${vector.name}: size`);
    assert.equal(qr.mask, vector.mask, `${vector.name}: mask`);
    const rows = asRows(qr.modules);
    for (let y = 0; y < vector.rows.length; y++) {
      assert.equal(rows[y], vector.rows[y], `${vector.name}: row ${y}`);
    }
  }
});

test('the fixture file matches the SHA-256 recorded in FIXTURES.md', () => {
  const notes = readFileSync(new URL('../fixtures/FIXTURES.md', import.meta.url), 'utf8');
  const recorded = /SHA-256 of `qr-vectors.json`: ([0-9a-f]{64})/.exec(notes);
  assert.ok(recorded, 'FIXTURES.md records the hash');
  assert.equal(createHash('sha256').update(fixtureBytes).digest('hex'), recorded[1]);
  assert.equal(fixtures.tool, 'segno');
});

test('unpatched reference output equals the standard exactly where the text fills its version', () => {
  // FIXTURES.md: segno adds a spare zero byte unless the data fills the capacity.
  for (const vector of fixtures.vectors) {
    const fills = vector.text.length === CAPACITY[vector.version - 1];
    assert.equal(vector.unpatchedMatches, fills, vector.name);
  }
});

test('the Reed-Solomon bytes of a known block match the published example', () => {
  // The well-known "HELLO WORLD" version 1, level M data block and its 10 check bytes.
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(
    Array.from(reedSolomon(data, 10)),
    [196, 35, 39, 119, 235, 215, 231, 226, 93, 23],
  );
});

// ---- structure -------------------------------------------------------------------------------

test('finder patterns, separators, timing patterns and the dark module are in place', () => {
  for (const version of [1, 4, 7, 10]) {
    const qr = encodeMatrix(textOfLength(CAPACITY[version - 1] - (version === 10 ? 13 : 0)));
    assert.equal(qr.version, version);
    const n = qr.size;
    for (const [ox, oy] of [
      [0, 0],
      [n - 7, 0],
      [0, n - 7],
    ]) {
      for (let dy = 0; dy < 7; dy++) {
        for (let dx = 0; dx < 7; dx++) {
          const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
          const expected = ring === 2 ? 0 : 1; // dark, light, dark core, dark outer ring
          assert.equal(at(qr, ox + dx, oy + dy), expected, `v${version} finder ${ox},${oy}`);
        }
      }
    }
    // Separators: the light line around each finder, inside the symbol.
    for (let i = 0; i < 8; i++) {
      assert.equal(at(qr, 7, i), 0);
      assert.equal(at(qr, i, 7), 0);
      assert.equal(at(qr, n - 8, i), 0);
      assert.equal(at(qr, n - 8 + i, 7), 0);
      assert.equal(at(qr, i, n - 8), 0);
      assert.equal(at(qr, 7, n - 8 + i), 0);
    }
    // Timing patterns alternate dark and light, starting dark, between the finders.
    for (let i = 8; i < n - 8; i++) {
      assert.equal(at(qr, i, 6), i % 2 === 0 ? 1 : 0, `v${version} timing row ${i}`);
      assert.equal(at(qr, 6, i), i % 2 === 0 ? 1 : 0, `v${version} timing column ${i}`);
    }
    // The always-dark module.
    assert.equal(at(qr, 8, 4 * version + 9), 1);
  }
});

test('alignment patterns are drawn at the standard positions for versions 2 to 10', () => {
  for (const [versionText, centres] of Object.entries(ALIGNMENT)) {
    const version = Number(versionText);
    const qr = encodeMatrix(textOfLength(CAPACITY[version - 2] + 1));
    assert.equal(qr.version, version);
    const last = centres.length - 1;
    for (let a = 0; a <= last; a++) {
      for (let b = 0; b <= last; b++) {
        const onFinder = (a === 0 && b === 0) || (a === 0 && b === last) || (a === last && b === 0);
        if (onFinder) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const ring = Math.max(Math.abs(dx), Math.abs(dy));
            const expected = ring === 1 ? 0 : 1;
            assert.equal(
              at(qr, centres[a] + dx, centres[b] + dy),
              expected,
              `v${version} ${a},${b}`,
            );
          }
        }
      }
    }
  }
});

/** BCH(15,5) format information for level M (bits 00) and the given mask, XOR 0x5412. */
function formatBits(mask) {
  const data = mask; // 00 (level M) followed by the three mask bits
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  return ((data << 10) | rem) ^ 0x5412;
}

/** BCH(18,6) version information. */
function versionBits(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
  return (version << 12) | rem;
}

test('both copies of the format information carry level M and the chosen mask', () => {
  for (const vector of fixtures.vectors) {
    const qr = encodeMatrix(vector.text);
    const n = qr.size;
    const expected = formatBits(qr.mask);
    let first = 0;
    let second = 0;
    for (let i = 0; i < 15; i++) {
      const [x1, y1] =
        i < 6 ? [8, i] : i === 6 ? [8, 7] : i === 7 ? [8, 8] : i === 8 ? [7, 8] : [14 - i, 8];
      const [x2, y2] = i < 8 ? [n - 1 - i, 8] : [8, n - 15 + i];
      first |= at(qr, x1, y1) << i;
      second |= at(qr, x2, y2) << i;
    }
    assert.equal(first, expected, `${vector.name}: top-left copy`);
    assert.equal(second, expected, `${vector.name}: split copy`);
  }
});

test('version information is present from version 7 and absent before it', () => {
  for (const vector of fixtures.vectors.filter((v) => v.version >= 7)) {
    const qr = encodeMatrix(vector.text);
    const n = qr.size;
    const expected = versionBits(qr.version);
    let bottomLeft = 0;
    let topRight = 0;
    for (let i = 0; i < 18; i++) {
      bottomLeft |= at(qr, Math.floor(i / 3), n - 11 + (i % 3)) << i;
      topRight |= at(qr, n - 11 + (i % 3), Math.floor(i / 3)) << i;
    }
    assert.equal(bottomLeft, expected, `${vector.name}: bottom-left`);
    assert.equal(topRight, expected, `${vector.name}: top-right`);
  }
  // Below version 7 that corner is data, not version information: no assertion beyond the
  // reference match above; here only the size relation is checked.
  const small = encodeMatrix('hi');
  assert.equal(small.size, 17 + 4 * small.version);
});

// ---- validation and smallest version ---------------------------------------------------------

test('invalid text is refused: RangeError for content, TypeError for a non-string', () => {
  assert.throws(() => encodeMatrix(''), RangeError);
  assert.throws(() => encodeQr('A'.repeat(201)), RangeError);
  assert.throws(() => encodeQr('café'), RangeError);
  assert.throws(() => encodeQr('line\nbreak'), RangeError);
  assert.throws(() => encodeQr('tab\there'), RangeError);
  assert.throws(() => encodeQr('del\x7f'), RangeError);
  assert.throws(() => encodeQr('emoji \u{1f600}'), RangeError);
  for (const bad of [undefined, null, 42, {}, ['a'], Symbol('s')]) {
    assert.throws(() => encodeQr(bad), TypeError);
    assert.throws(() => encodeMatrix(bad), TypeError);
  }
  assert.ok(encodeQr('A'.repeat(200)).svg.length > 0, '200 characters is accepted');
  assert.ok(encodeQr(' ~').svg.length > 0, 'U+0020 and U+007E are accepted');
});

test('the smallest version that fits is chosen at every capacity edge', () => {
  // Versions 1 to 9 are checked at the edge and one over; version 10 up to the 200-character limit.
  for (let version = 1; version <= 9; version++) {
    const cap = CAPACITY[version - 1];
    assert.equal(encodeMatrix(textOfLength(cap)).version, version, `${cap} chars`);
    assert.equal(encodeMatrix(textOfLength(cap + 1)).version, version + 1, `${cap + 1} chars`);
  }
  assert.equal(encodeMatrix(textOfLength(1)).version, 1);
  assert.equal(encodeMatrix(textOfLength(200)).version, 10);
  assert.equal(encodeMatrix(textOfLength(200)).size, 57);
});

test('the same text always gives the same output', () => {
  const uri = 'bitcoin:bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
  const a = encodeMatrix(uri);
  const b = encodeMatrix(uri);
  assert.deepEqual(a, b);
  assert.equal(encodeQr(uri).svg, encodeQr(uri).svg);
  assert.deepEqual(Object.keys(encodeQr(uri)), ['svg']);
  assert.match(encodeQr(uri).svg, /^<svg /);
});
