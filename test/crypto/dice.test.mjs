import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createDice, diceFromBytes } from '../../public/js/crypto/dice.js';
import { createPool } from '../../public/js/crypto/pool.js';

const subtle = globalThis.crypto.subtle;
const rnd = (seed) => Uint8Array.from({ length: 32 }, (_, i) => (seed + i) & 0xff);
const windowFor = (i) =>
  Float32Array.from({ length: 4 + i }, (_, j) => ((j * 7 + i) % 16) / 16 - 0.5);
const timingFor = (i) => ({ t: 1000 + i * 250.5, contextTime: i * 0.25, dt: i === 1 ? 0 : 250.5 });

// Known answers from an independent reference (Python hashlib) for the pool of pool.test.mjs
// after shots 1..12; the dice use bytes below 252 as byte % 6 + 1 from expand(0), expand(1), ...
const KAT_DICE = [
  [1, 5, 4, 3, 4],
  [5, 4, 1, 3, 6],
  [6, 1, 3, 6, 4],
  [4, 5, 3, 5, 5],
  [6, 3, 2, 3, 2],
  [1, 5, 3, 6, 6],
  [6, 4, 5, 2, 6],
  [5, 4, 5, 1, 6],
  [4, 6, 2, 4, 4],
  [5, 2, 6, 1, 1],
  [6, 1, 2, 4, 5],
  [6, 3, 5, 3, 1],
];

/** A fake pool whose expansions are fixed byte arrays, so the extraction rule is tested alone. */
function fakePool(table) {
  const calls = [];
  return {
    calls,
    async expand(counter) {
      calls.push(counter);
      const bytes = table(counter);
      return Uint8Array.from({ length: 32 }, (_, i) => bytes[i] ?? 255);
    },
  };
}

test('known answer: five values per shot from a fixed pool, one expansion each', async () => {
  const pool = createPool({ subtle });
  await pool.start({ random: rnd(0) });
  const dice = createDice({ pool });
  for (let i = 1; i <= 12; i++) {
    await pool.mix({ audioWindow: windowFor(i), timing: timingFor(i), random: rnd(32 * i) });
    assert.deepEqual(await dice.deriveShot(i - 1), KAT_DICE[i - 1], `shot ${i}`);
  }
  assert.deepEqual(dice.getDice(0), KAT_DICE[0]);
  assert.deepEqual(dice.getDice(11), KAT_DICE[11]);
  assert.equal(dice.count(), 12);
});

test('known answer: the extraction rule on fixed expansions (byte % 6 + 1, rejecting 252 to 255)', () => {
  const bytes = Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 251, 252, 253, 254, 255]);
  const { values, used } = diceFromBytes(bytes, 5);
  assert.deepEqual(values, [1, 2, 3, 4, 5]);
  assert.equal(used, 5);
  const all = diceFromBytes(bytes, 9);
  assert.deepEqual(all.values, [1, 2, 3, 4, 5, 6, 1, 2, 6]);
});

test('values are 1 to 6 and bytes 252 to 255 are rejected, so there is no modulo bias', async () => {
  const pool = fakePool((c) =>
    c === 0 ? [...new Array(30).fill(252), 0, 7] : c === 1 ? [11, 12, 251, 252, 5] : [],
  );
  const dice = createDice({ pool });
  assert.deepEqual(await dice.deriveShot(0), [1, 2, 6, 1, 6]);
  assert.deepEqual(pool.calls, [0, 1], 'a fresh expansion is taken when the 32 bytes run out');
  for (const byte of [252, 253, 254, 255]) {
    assert.equal(diceFromBytes(Uint8Array.of(byte), 1).values.length, 0, `byte ${byte} rejected`);
  }
  for (let byte = 0; byte < 252; byte++) {
    const { values } = diceFromBytes(Uint8Array.of(byte), 1);
    assert.equal(values[0], (byte % 6) + 1);
  }
});

test('the 252 accepted byte values map evenly onto the six faces', () => {
  const counts = new Array(7).fill(0);
  for (let byte = 0; byte < 256; byte++) {
    for (const value of diceFromBytes(Uint8Array.of(byte), 1).values) counts[value]++;
  }
  assert.deepEqual(counts.slice(1), [42, 42, 42, 42, 42, 42]);
});

test('chi-square sanity: 100,000 derived values are uniform over the six faces', async () => {
  // A fixed, repeatable byte stream (SHA-256 of an index), so this test never flakes.
  const counts = new Array(7).fill(0);
  let total = 0;
  for (let shot = 0; total < 100000; shot++) {
    const source = {
      expand: async (counter) =>
        new Uint8Array(createHash('sha256').update(`${shot}:${counter}`).digest()),
    };
    const dice = createDice({ pool: source });
    for (const value of await dice.deriveShot(0)) {
      counts[value]++;
      total++;
    }
  }
  const expected = total / 6;
  let chi = 0;
  for (let face = 1; face <= 6; face++) chi += (counts[face] - expected) ** 2 / expected;
  assert.ok(chi < 20.515, `chi-square ${chi.toFixed(2)} should be below 20.515 (df 5, p = 0.001)`);
  assert.equal(counts[0], 0);
});

test('getDice serves a copy, rejects an unknown shot, and wipe zeroes and forgets every list', async () => {
  const pool = fakePool(() => [0, 1, 2, 3, 4]);
  const dice = createDice({ pool });
  const stored = await dice.deriveShot(0);
  await dice.deriveShot(1);
  const served = dice.getDice(0);
  served[0] = 99;
  assert.deepEqual(dice.getDice(0), [1, 2, 3, 4, 5], 'the caller cannot change the stored values');
  assert.throws(() => dice.getDice(2), RangeError);
  assert.throws(() => dice.getDice(-1), RangeError);
  assert.throws(() => dice.getDice(0.5), RangeError);
  dice.wipe();
  assert.deepEqual([...stored], [0, 0, 0, 0, 0], 'the stored list is overwritten with zeros');
  assert.equal(dice.count(), 0);
  assert.throws(() => dice.getDice(0), RangeError);
});

test('deriveShot rejects a bad shot index and propagates a pool refusal', async () => {
  const dice = createDice({ pool: fakePool(() => [0]) });
  await assert.rejects(() => dice.deriveShot(-1), RangeError);
  await assert.rejects(() => dice.deriveShot(1.5), RangeError);
  const refusing = createDice({
    pool: {
      expand: async () => {
        throw new Error('pool is not started');
      },
    },
  });
  await assert.rejects(() => refusing.deriveShot(0), /not started/);
  assert.equal(refusing.count(), 0, 'a failed derivation stores nothing');
});

test('the expansion buffers are zeroed after use', async () => {
  const seen = [];
  const pool = {
    expand: async () => {
      const bytes = Uint8Array.from({ length: 32 }, (_, i) => i);
      seen.push(bytes);
      return bytes;
    },
  };
  await createDice({ pool }).deriveShot(0);
  assert.ok(seen.length > 0);
  for (const bytes of seen) assert.ok(bytes.every((b) => b === 0));
});
