import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPool, entropyBytes, requiredShots } from '../../public/js/crypto/pool.js';

const subtle = globalThis.crypto.subtle;
const hex = (bytes) => Buffer.from(bytes).toString('hex');

// Deterministic inputs. The expected values below were computed by an independent reference
// (Python hashlib and struct, not this code base) from the byte layout in functional-spec:
//   H_0 = SHA256("bagg-gunshot-entropy/v1" || 32 random bytes)
//   H_n = SHA256(H_{n-1} || LE32(audio byte length) || float32-LE audio || 24 timing bytes || 32 random bytes)
//   timing bytes = t, contextTime, dt as little-endian float64, in that order
//   final = SHA256("bagg-gunshot-entropy/v1/final" || H_N)[0:16 or 32]
//   audit = SHA256("bagg-gunshot-entropy/v1/audit" || H_N) as lower-case hex
//   expand(c) = SHA256(H_n || BE32(c))
const rnd = (seed) => Uint8Array.from({ length: 32 }, (_, i) => (seed + i) & 0xff);
const windowFor = (i) =>
  Float32Array.from({ length: 4 + i }, (_, j) => ((j * 7 + i) % 16) / 16 - 0.5);
const timingFor = (i) => ({ t: 1000 + i * 250.5, contextTime: i * 0.25, dt: i === 1 ? 0 : 250.5 });
const shot = (i, extra = {}) => ({
  audioWindow: windowFor(i),
  timing: timingFor(i),
  random: rnd(32 * i),
  ...extra,
});

const KAT = {
  startExpand0: '9bf38aa366852ddffc5bf45e5b8e43c8dd28098ce553552e8734216e4fd96dde',
  after1Expand0: '840ab14a4b96f78742477204bf0cb607069e86a0dd7846b4d4ef6d0431071df1',
  after2Expand0: '34cf8adac5ee4cddd85548d13eaef5810067977b77e016040bc916a4c2090680',
  after12Expand0: '714a3a2cb4d5d8d2122079ef273bbf38301b1ca7c650d70f5f719d516cd26cea',
  final12: '64bca4a89d39e8890cb5eefe0d29c2c9',
  audit12: 'e14d39ed4c1be969b82a9e6e46eb7da4cfabb393d1c1acb7bfbe4a150e23bcc0',
  after24Expand0: '651cc4c796e1a1354663fb25b62fa5310fb67655f90be916e4d68c632c416439',
  final24: 'e7fe3c3c6dd8b63a8d9b46857e5cc2de6f6fff9979328288374763a680636efc',
  audit24: 'a984f941c19a55aef43b3961287e9c4e3f0e62ba5b217cf0bf2860afe81eb7c5',
};

async function startedPool(shots = 0) {
  const pool = createPool({ subtle });
  await pool.start({ random: rnd(0) });
  for (let i = 1; i <= shots; i++) await pool.mix(shot(i));
  return pool;
}

test('requiredShots and entropyBytes follow the word count', () => {
  assert.equal(requiredShots(12), 12);
  assert.equal(requiredShots(24), 24);
  assert.equal(entropyBytes(12), 16);
  assert.equal(entropyBytes(24), 32);
  assert.throws(() => requiredShots(15), RangeError);
  assert.throws(() => entropyBytes(13), RangeError);
});

test('known-answer chain: start, the first two mixes and twelve mixes', async () => {
  const pool = createPool({ subtle });
  assert.equal(pool.getState(), 'idle');
  await pool.start({ random: rnd(0) });
  assert.equal(pool.getState(), 'started');
  assert.equal(hex(await pool.expand(0)), KAT.startExpand0);
  await pool.mix(shot(1));
  assert.equal(hex(await pool.expand(0)), KAT.after1Expand0);
  await pool.mix(shot(2));
  assert.equal(hex(await pool.expand(0)), KAT.after2Expand0);
  for (let i = 3; i <= 12; i++) await pool.mix(shot(i));
  assert.equal(hex(await pool.expand(0)), KAT.after12Expand0);
  assert.equal(pool.getAudit().shotCount, 12);
});

test('known-answer finalise for 12 words and its audit hash', async () => {
  const pool = await startedPool(12);
  assert.equal(pool.getAudit().finalPoolSha256Hex, null, 'audit hash is null until finalise');
  const entropy = await pool.finalise(12);
  assert.equal(entropy.length, 16);
  assert.equal(hex(entropy), KAT.final12);
  const audit = pool.getAudit();
  assert.equal(audit.finalPoolSha256Hex, KAT.audit12);
  assert.equal(audit.shotCount, 12);
  assert.deepEqual(audit.simulatedFlags, new Array(12).fill(false));
  assert.notEqual(audit.finalPoolSha256Hex, hex(entropy), 'the audit value is not the entropy');
  assert.ok(!audit.finalPoolSha256Hex.startsWith(hex(entropy)), 'nor a prefix-extension of it');
  assert.equal(pool.getState(), 'finalised');
});

test('known-answer finalise for 24 words gives 32 entropy bytes', async () => {
  const pool = await startedPool(24);
  assert.equal(hex(await pool.expand(0)), KAT.after24Expand0);
  const entropy = await pool.finalise(24);
  assert.equal(entropy.length, 32);
  assert.equal(hex(entropy), KAT.final24);
  assert.equal(pool.getAudit().finalPoolSha256Hex, KAT.audit24);
});

test('simulated flags are recorded per shot and reported by getAudit', async () => {
  const pool = await startedPool(0);
  for (let i = 1; i <= 12; i++) await pool.mix(shot(i, { simulated: i % 3 === 0 }));
  const flags = pool.getAudit().simulatedFlags;
  assert.deepEqual(flags, [
    false,
    false,
    true,
    false,
    false,
    true,
    false,
    false,
    true,
    false,
    false,
    true,
  ]);
  flags[0] = true;
  assert.equal(pool.getAudit().simulatedFlags[0], false, 'getAudit returns a copy');
  assert.equal(hex(await pool.finalise(12)), KAT.final12, 'the flags do not change the entropy');
});

test('refusals: mix, expand and finalise before the pool is started', async () => {
  const pool = createPool({ subtle });
  await assert.rejects(() => pool.mix(shot(1)), /not started/);
  await assert.rejects(() => pool.expand(0), /not started/);
  await assert.rejects(() => pool.finalise(12), /not started/);
});

test('refusals: start twice, finalise early, finalise twice, mix or expand after finalise', async () => {
  const pool = await startedPool(0);
  await assert.rejects(() => pool.start(), /already started/);
  await pool.mix(shot(1));
  await assert.rejects(() => pool.finalise(12), /shots/);
  await assert.rejects(() => pool.finalise(15), RangeError);
  const full = await startedPool(12);
  await full.finalise(12);
  await assert.rejects(() => full.finalise(12), /already finalised/);
  await assert.rejects(() => full.mix(shot(13)), /finalised/);
  await assert.rejects(() => full.expand(0), /finalised/);
  await assert.rejects(() => full.start(), /already/);
});

test('refusals: an empty window, a non-finite timing value and bad random bytes', async () => {
  const pool = await startedPool(0);
  await assert.rejects(() => pool.mix(shot(1, { audioWindow: new Float32Array(0) })), RangeError);
  await assert.rejects(() => pool.mix(shot(1, { audioWindow: [1, 2] })), TypeError);
  for (const bad of [NaN, Infinity, -Infinity, '5', undefined]) {
    await assert.rejects(
      () => pool.mix(shot(1, { timing: { t: bad, contextTime: 0, dt: 0 } })),
      RangeError,
    );
    await assert.rejects(
      () => pool.mix(shot(1, { timing: { t: 1, contextTime: bad, dt: 0 } })),
      RangeError,
    );
    await assert.rejects(
      () => pool.mix(shot(1, { timing: { t: 1, contextTime: 0, dt: bad } })),
      RangeError,
    );
  }
  await assert.rejects(() => pool.mix(shot(1, { random: new Uint8Array(31) })), RangeError);
  assert.equal(pool.getAudit().shotCount, 0, 'a refused mix is not counted');
  assert.equal(
    hex(await pool.expand(0)),
    KAT.startExpand0,
    'a refused mix does not change the pool',
  );
  await assert.rejects(() => pool.expand(-1), RangeError);
  await assert.rejects(() => pool.expand(2 ** 32), RangeError);
  await assert.rejects(() => pool.expand(1.5), RangeError);
});

test('reset zeroes and forgets the run, and a new run can start', async () => {
  const pool = await startedPool(5);
  pool.reset();
  assert.equal(pool.getState(), 'idle');
  assert.deepEqual(pool.getAudit(), { shotCount: 0, simulatedFlags: [], finalPoolSha256Hex: null });
  await assert.rejects(() => pool.expand(0), /not started/);
  await pool.start({ random: rnd(0) });
  assert.equal(hex(await pool.expand(0)), KAT.startExpand0);
  const done = await startedPool(12);
  await done.finalise(12);
  done.reset();
  assert.equal(done.getState(), 'idle');
  assert.equal(done.getAudit().finalPoolSha256Hex, null);
});

test('a mix that finishes after reset is discarded and refused', async () => {
  const pool = await startedPool(0);
  const pending = pool.mix(shot(1));
  pool.reset();
  await assert.rejects(() => pending, /reset/);
  assert.equal(pool.getState(), 'idle');
  assert.equal(pool.getAudit().shotCount, 0);
});

test('two mixes may not overlap, so the chain cannot fork', async () => {
  const pool = await startedPool(0);
  const first = pool.mix(shot(1));
  await assert.rejects(() => pool.mix(shot(2)), /in progress/);
  await first;
  await pool.mix(shot(2));
  assert.equal(hex(await pool.expand(0)), KAT.after2Expand0);
});

test('the pool output changes if any single input changes', async () => {
  const baseline = hex(await (await startedPool(1)).expand(0));
  assert.equal(baseline, KAT.after1Expand0);

  async function withChange(change) {
    const pool = createPool({ subtle });
    await pool.start({ random: change.startRandom ?? rnd(0) });
    await pool.mix(shot(1, change.shot ?? {}));
    return hex(await pool.expand(0));
  }
  const changedWindow = windowFor(1);
  changedWindow[2] += 1 / 16;
  const outputs = [
    await withChange({ startRandom: rnd(1) }),
    await withChange({ shot: { audioWindow: changedWindow } }),
    await withChange({ shot: { audioWindow: windowFor(1).subarray(0, 4) } }),
    await withChange({ shot: { timing: { ...timingFor(1), t: timingFor(1).t + 0.5 } } }),
    await withChange({ shot: { timing: { ...timingFor(1), contextTime: 0.5 } } }),
    await withChange({ shot: { timing: { ...timingFor(1), dt: 1 } } }),
    await withChange({ shot: { random: rnd(99) } }),
  ];
  for (const output of outputs) assert.notEqual(output, baseline);
  assert.equal(new Set(outputs).size, outputs.length, 'every change gives a different pool');
});

test('with the default random source, two mixes on equal inputs differ', async () => {
  async function run() {
    const pool = createPool({ subtle });
    await pool.start({ random: rnd(0) });
    await pool.mix({ audioWindow: windowFor(1), timing: timingFor(1) });
    return hex(await pool.expand(0));
  }
  const [a, b] = [await run(), await run()];
  assert.notEqual(a, b);
  assert.notEqual(a, KAT.after1Expand0);
});

test('every start and every mix draws 32 fresh bytes from getRandomValues', async () => {
  const lengths = [];
  const pool = createPool({
    subtle,
    getRandomValues: (array) => {
      lengths.push(array.length);
      return globalThis.crypto.getRandomValues(array);
    },
  });
  await pool.start();
  await pool.mix({ audioWindow: windowFor(1), timing: timingFor(1) });
  await pool.mix({ audioWindow: windowFor(2), timing: timingFor(2) });
  assert.deepEqual(lengths, [32, 32, 32]);
});

test('the pool never modifies the audio window it was given', async () => {
  const pool = await startedPool(0);
  const input = windowFor(3);
  const copy = Float32Array.from(input);
  await pool.mix(shot(3, { audioWindow: input }));
  assert.deepEqual(input, copy);
});
