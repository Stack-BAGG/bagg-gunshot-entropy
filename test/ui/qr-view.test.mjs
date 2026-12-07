// QR view (BR3.1, BR3.2, NFR3.10, AC3.6.1): the tile appears in the result.qr slot when the address
// is ready, is replaced not duplicated, is silent on failure, and is gone after Start over.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createSlots } from '../../public/js/ui/slots.js';
import { createResultView } from '../../public/js/ui/result-view.js';
import { init } from '../../public/js/ui/qr-view.js';
import { encodeQr } from '../../public/js/encoding/qr.js';
import { makeController, untilState, fire } from '../helpers.mjs';

const html = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
const INFO = { address: 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu' };
INFO.uri = `bitcoin:${INFO.address}`;
const SVG_NS = 'http://www.w3.org/2000/svg';

/** A small stand-in for the controller: the test decides the state and when the address is ready. */
function fakeController(state = 'RESULT') {
  const fake = {
    state,
    ready: [],
    wipes: new Map(),
    onAddressReady: (cb) => fake.ready.push(cb),
    registerWipe: (name, fn) => fake.wipes.set(name, fn),
    getState: () => fake.state,
    announce: (info = INFO) => fake.ready.forEach((cb) => cb(info)),
    wipe: () => fake.wipes.get('qr')(),
  };
  return fake;
}

function page() {
  const doc = new JSDOM(html).window.document;
  return {
    doc,
    slots: createSlots({ root: doc }),
    slot: doc.querySelector('[data-slot="result.qr"]'),
  };
}

function silentConsole() {
  const spies = ['log', 'info', 'warn', 'error', 'debug'].map((m) => mock.method(console, m));
  return () => {
    const calls = spies.reduce((sum, spy) => sum + spy.mock.callCount(), 0);
    mock.restoreAll();
    return calls;
  };
}

test('address-ready in RESULT fills the slot with one tile: the drawing and the caption', () => {
  const { slots, slot } = page();
  const controller = fakeController();
  init({ controller, slots });
  assert.equal(slot.children.length, 0, 'nothing before the address is ready');
  controller.announce();
  assert.equal(slot.children.length, 1);
  const tile = slot.firstElementChild;
  assert.equal(tile.className, 'qr-tile');
  const svg = tile.querySelector('svg');
  assert.equal(svg.namespaceURI, SVG_NS);
  assert.equal(svg.getAttribute('role'), 'img');
  assert.equal(tile.querySelector('.qr-caption').textContent, 'Scan to send to this address');
  assert.equal(tile.querySelectorAll('[style]').length, 0, 'no style attribute in the tile');
  assert.ok(!tile.outerHTML.includes('bc1q'), 'the address text is not in the QR markup');
});

test('the drawing is the encoder output for the address URI', () => {
  const { slots, slot } = page();
  const controller = fakeController();
  init({ controller, slots });
  controller.announce();
  const expected = new JSDOM('').window.DOMParser;
  const parsed = new expected().parseFromString(encodeQr(INFO.uri).svg, 'image/svg+xml');
  assert.equal(
    slot.querySelector('svg path').getAttribute('d'),
    parsed.querySelector('path').getAttribute('d'),
  );
});

test('a second address-ready replaces the tile instead of adding another', () => {
  const { slots, slot } = page();
  const controller = fakeController();
  init({ controller, slots });
  controller.announce();
  const first = slot.firstElementChild;
  controller.announce({ uri: 'bitcoin:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4' });
  assert.equal(slot.children.length, 1);
  assert.notEqual(slot.firstElementChild, first);
  assert.equal(first.isConnected, false);
});

test('outside RESULT nothing is placed and the thin control is not replaced', () => {
  const { slots, slot } = page();
  for (const state of ['SETUP', 'CEREMONY', 'PAUSED', 'ERROR']) {
    const controller = fakeController(state);
    init({ controller, slots });
    controller.announce();
    assert.equal(slot.children.length, 0, state);
  }
});

test('an encoder that throws leaves the slot empty and prints nothing', () => {
  const { slots, slot } = page();
  const controller = fakeController();
  const spyCalls = silentConsole();
  init({
    controller,
    slots,
    encode: () => {
      throw new RangeError('boom');
    },
  });
  assert.doesNotThrow(() => controller.announce());
  assert.equal(slot.children.length, 0);
  assert.equal(spyCalls(), 0, 'no console call');
});

test('a failure after an earlier success removes the old tile and leaves the slot empty', () => {
  const { slots, slot } = page();
  const controller = fakeController();
  let broken = false;
  init({
    controller,
    slots,
    encode: (text) => {
      if (broken) throw new Error('later failure');
      return encodeQr(text);
    },
  });
  controller.announce();
  assert.equal(slot.children.length, 1);
  broken = true;
  controller.announce();
  assert.equal(slot.children.length, 0);
});

test('a parsererror document, a non-svg root and a wrong namespace are treated as failure', () => {
  const bad = [
    `<svg xmlns="${SVG_NS}"><path></svg>`,
    '<not-xml',
    `<g xmlns="${SVG_NS}"/>`,
    '<svg viewBox="0 0 1 1"/>',
  ];
  for (const svg of bad) {
    const { slots, slot } = page();
    const controller = fakeController();
    init({ controller, slots, encode: () => ({ svg }) });
    assert.doesNotThrow(() => controller.announce());
    assert.equal(slot.children.length, 0, svg);
  }
});

test('a page without the slot is a silent failure, not an error', () => {
  const doc = new JSDOM('<body></body>').window.document;
  const controller = fakeController();
  init({ controller, slots: createSlots({ root: doc }) });
  assert.doesNotThrow(() => controller.announce());
});

test('the wipe hook empties the slot, never throws, and a later address-ready works again', () => {
  const { slots, slot } = page();
  const controller = fakeController();
  init({ controller, slots });
  controller.announce();
  assert.equal(slot.children.length, 1);
  assert.doesNotThrow(() => controller.wipe());
  assert.equal(slot.children.length, 0);
  assert.doesNotThrow(() => controller.wipe(), 'a second wipe is harmless');
  controller.announce();
  assert.equal(slot.children.length, 1);
});

test('end to end: twelve simulated shots show a tile under the address; Start over removes it', async () => {
  const { doc, slots, slot } = page();
  const controller = makeController();
  createResultView({ controller, doc });
  init({ controller, slots });

  controller.start();
  fire(controller, 12);
  await untilState(controller, 'RESULT');

  assert.equal(slot.querySelectorAll('.qr-tile').length, 1);
  assert.equal(slot.querySelectorAll('svg').length, 1);
  assert.equal(slot.querySelector('.qr-caption').textContent, 'Scan to send to this address');
  const address = doc.querySelector('[data-testid="address-text"]').textContent;
  assert.match(address, /^bc1q/);
  const order = doc.querySelector('[data-testid="address-text"]').compareDocumentPosition(slot);
  assert.ok(order & 4, 'the QR slot comes after the address in the page');

  controller.startOver();
  assert.equal(controller.getState(), 'SETUP');
  assert.equal(slot.children.length, 0);
  const markup = doc.documentElement.outerHTML;
  assert.ok(!markup.includes('<svg'), 'no SVG remains in the page');
  assert.ok(!markup.includes('qr-tile'), 'no qr-tile remains');
  assert.ok(!markup.includes('Scan to send to this address'), 'no caption remains');
});
