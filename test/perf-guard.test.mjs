// Timing guards (NFR6.1, NFR6.2): one shot's mix plus dice under 50 ms, a full derivation under
// 500 ms, on Node. These are never relaxed to make a run pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCrypto } from '../public/js/crypto/index.js';
import { buildSimulatedMeasurement } from '../public/js/sim/simulator.js';

const subtle = globalThis.crypto.subtle;
const timing = (i) => ({ t: 1000 + i * 250, contextTime: 0, dt: i === 0 ? 0 : 250 });

test('one shot: mix plus dice finishes under 50 ms', async () => {
  const core = createCrypto({ subtle });
  await core.start();
  // warm up the JIT and Web Crypto once, as a real second shot would be
  await core.mix({
    audioWindow: buildSimulatedMeasurement(0).audioWindow,
    timing: timing(0),
    simulated: true,
  });
  await core.deriveDice(0);
  const started = performance.now();
  await core.mix({
    audioWindow: buildSimulatedMeasurement(1).audioWindow,
    timing: timing(1),
    simulated: true,
  });
  await core.deriveDice(1);
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 50, `mix + dice took ${elapsed.toFixed(1)} ms`);
});

test('derivation: finalise, mnemonic, seed and address finish under 500 ms', async () => {
  const core = createCrypto({ subtle });
  await core.start();
  for (let i = 0; i < 12; i++) {
    await core.mix({
      audioWindow: buildSimulatedMeasurement(i).audioWindow,
      timing: timing(i),
      simulated: true,
    });
  }
  const started = performance.now();
  const entropy = await core.finalise(12);
  const words = await core.buildMnemonic(entropy);
  const seed = await core.buildSeed(words);
  await core.buildAddress(seed);
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 500, `derivation took ${elapsed.toFixed(1)} ms`);
});
