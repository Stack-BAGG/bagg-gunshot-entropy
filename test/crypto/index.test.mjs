import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCrypto, entropyBytes, requiredShots } from '../../public/js/crypto/index.js';

const subtle = globalThis.crypto.subtle;
const rnd = (seed) => Uint8Array.from({ length: 32 }, (_, i) => (seed + i) & 0xff);
const windowFor = (i) =>
  Float32Array.from({ length: 4 + i }, (_, j) => ((j * 7 + i) % 16) / 16 - 0.5);
const timingFor = (i) => ({ t: 1000 + i * 250.5, contextTime: i * 0.25, dt: i === 1 ? 0 : 250.5 });
const hex = (bytes) => Buffer.from(bytes).toString('hex');

async function runCeremony(core) {
  await core.start({ random: rnd(0) });
  for (let i = 1; i <= 12; i++) {
    await core.mix({
      audioWindow: windowFor(i),
      timing: timingFor(i),
      random: rnd(32 * i),
      simulated: true,
    });
    await core.deriveDice(i - 1);
  }
  const entropy = await core.finalise(12);
  const words = await core.buildMnemonic(entropy);
  const seed = await core.buildSeed(words);
  const address = await core.buildAddress(seed);
  return { entropy, words, seed, address };
}

test('C6 function shapes: requiredShots, entropyBytes and the instance methods exist', () => {
  assert.equal(requiredShots(12), 12);
  assert.equal(entropyBytes(24), 32);
  const core = createCrypto({ subtle });
  for (const name of [
    'start',
    'mix',
    'finalise',
    'getAudit',
    'deriveDice',
    'getDice',
    'buildMnemonic',
    'buildSeed',
    'buildAddress',
    'storeResult',
    'getMnemonic',
    'getAddress',
    'reset',
  ]) {
    assert.equal(typeof core[name], 'function', name);
  }
});

test('before the last shot getMnemonic and getAddress are null', () => {
  const core = createCrypto({ subtle });
  assert.equal(core.getMnemonic(), null);
  assert.equal(core.getAddress(), null);
  assert.deepEqual(core.getAudit(), { shotCount: 0, simulatedFlags: [], finalPoolSha256Hex: null });
});

test('twelve shots give a valid 12-word mnemonic, a bc1q address and a bitcoin: URI', async () => {
  const core = createCrypto({ subtle });
  const { entropy, words, seed, address } = await runCeremony(core);
  assert.equal(entropy.length, 16);
  assert.equal(
    hex(entropy),
    '64bca4a89d39e8890cb5eefe0d29c2c9',
    'the same entropy as the pool known answer',
  );
  assert.equal(words.length, 12);
  assert.equal(seed.length, 64);
  assert.match(address.address, /^bc1q[02-9ac-hj-np-z]{38}$/);
  core.storeResult(words, address.address);
  assert.deepEqual(core.getMnemonic(), words);
  assert.deepEqual(core.getAddress(), {
    address: address.address,
    uri: `bitcoin:${address.address}`,
  });
  assert.deepEqual(core.getAudit().simulatedFlags, new Array(12).fill(true));
  assert.match(core.getAudit().finalPoolSha256Hex, /^[0-9a-f]{64}$/);
  assert.equal(core.getDice(0).length, 5);
});

test('getMnemonic and getAddress return copies', async () => {
  const core = createCrypto({ subtle });
  core.storeResult(['a', 'b'], 'bc1qexample');
  core.getMnemonic().push('x');
  core.getAddress().address = 'changed';
  assert.deepEqual(core.getMnemonic(), ['a', 'b']);
  assert.equal(core.getAddress().address, 'bc1qexample');
});

test('abandon ... about entropy through the facade gives the official BIP-84 address', async () => {
  const core = createCrypto({ subtle });
  const words = await core.buildMnemonic(new Uint8Array(16));
  assert.equal(
    words.join(' '),
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  );
  const seed = await core.buildSeed(words);
  const { address } = await core.buildAddress(seed);
  assert.equal(address, 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
});

test('reset returns the pool to not started and drops dice, words and address', async () => {
  const core = createCrypto({ subtle });
  const { words, address } = await runCeremony(core);
  core.storeResult(words, address.address);
  core.reset();
  assert.equal(core.getPoolState(), 'idle');
  assert.equal(core.getMnemonic(), null);
  assert.equal(core.getAddress(), null);
  assert.throws(() => core.getDice(0), RangeError);
  assert.deepEqual(core.getAudit(), { shotCount: 0, simulatedFlags: [], finalPoolSha256Hex: null });
  await core.start();
  assert.equal(core.getPoolState(), 'started');
});

test('the default random source makes two otherwise identical ceremonies differ', async () => {
  async function run() {
    const core = createCrypto({ subtle });
    await core.start();
    for (let i = 1; i <= 12; i++)
      await core.mix({ audioWindow: windowFor(i), timing: timingFor(i) });
    return hex(await core.finalise(12));
  }
  assert.notEqual(await run(), await run());
});
