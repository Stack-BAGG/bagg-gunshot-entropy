// Walking skeleton end to end: twelve simulated shots to a valid mnemonic and a bc1q address with the
// banner on the page, then Start over (FR3.1, FR8.1, FR8.5, FR8.6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { validateMnemonic } from '../public/js/crypto/bip39.js';
import { decodeSegwitAddress } from '../public/js/crypto/bech32.js';
import { createSimulator } from '../public/js/sim/simulator.js';
import { createSetupView } from '../public/js/ui/setup-view.js';
import { createTrayView } from '../public/js/ui/tray-view.js';
import { createMessagesView } from '../public/js/ui/messages-view.js';
import { createResultView } from '../public/js/ui/result-view.js';
import { makeController, untilState } from './helpers.mjs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('skeleton: click Simulate shot twelve times, get a valid seed phrase and address, then Start over', async () => {
  const doc = new JSDOM(html).window.document;
  const controller = makeController();
  const simulator = createSimulator({ submitShot: (m) => controller.submitShot(m) });
  const simulate = () => {
    if (controller.getState() === 'SETUP') controller.start();
    simulator.fire();
  };
  createMessagesView({ controller, doc });
  createSetupView({ controller, doc, simulate });
  createTrayView({ controller, doc, simulate });
  createResultView({ controller, doc });

  doc.querySelector('[data-testid="simulate-setup-button"]').click();
  for (let i = 1; i < 12; i++) doc.querySelector('[data-testid="simulate-tray-button"]').click();
  await untilState(controller, 'RESULT');

  const words = controller.getMnemonic();
  assert.equal(words.length, 12);
  assert.equal(await validateMnemonic(words), true);
  const address = doc.querySelector('[data-testid="address-text"]').textContent;
  assert.match(address, /^bc1q/);
  assert.equal(decodeSegwitAddress('bc', address).version, 0);
  assert.match(
    doc.querySelector('[data-testid="warning-banner"]').textContent,
    /Public camera\/bounty demo warning/,
  );
  assert.equal(doc.querySelector('[data-testid="simulated-notice"]').hidden, false);

  doc.querySelector('[data-testid="start-over-result-button"]').click();
  assert.equal(controller.getState(), 'SETUP');
  assert.equal(doc.querySelector('[data-testid="address-text"]').textContent, '');
});

test('two ceremonies with identical simulated shots give different seed phrases (CSPRNG is mixed in)', async () => {
  const phrases = [];
  for (let run = 0; run < 2; run++) {
    const controller = makeController();
    controller.start();
    const simulator = createSimulator({
      submitShot: (m) => controller.submitShot(m),
      clock: () => 5,
    });
    for (let i = 0; i < 12; i++) simulator.fire();
    await untilState(controller, 'RESULT');
    phrases.push(controller.getMnemonic().join(' '));
  }
  assert.notEqual(phrases[0], phrases[1]);
});

function sources(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (name.endsWith('.js')) out.push(path);
  }
  return out;
}

test('production code never passes `random` to mix (the CSPRNG is always the pool default)', () => {
  const root = new URL('../public/js/', import.meta.url).pathname;
  for (const file of sources(root)) {
    if (file.includes('/crypto/')) continue; // the crypto core owns the parameter
    const text = readFileSync(file, 'utf8');
    assert.ok(!/\.mix\(\s*\{[^}]*\brandom\b/s.test(text), `${file} passes random to mix`);
    assert.ok(!/\.start\(\s*\{[^}]*\brandom\b/s.test(text), `${file} passes random to start`);
  }
});
