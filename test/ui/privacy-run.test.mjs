// Privacy proof (AC2.6.6, AC2.6.7, AC3.6.1, NFR3.16, NFR6.16): a full ceremony through the real
// controller and views, with recording stand-ins for storage, cookie, clipboard and console on the
// page the views can reach; then Start over leaves no secret or audit text in the markup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { init as initQr } from '../../public/js/ui/qr-view.js';
import { stripJsComments } from '../../scripts/zero-network-scan.mjs';
import { untilState } from '../helpers.mjs';
import { page } from '../helpers/page.mjs';

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'];

/** Make every storage-like surface of the jsdom page count its uses. */
function spyOn(p) {
  const uses = [];
  const { window } = p.dom;
  const { document } = window;
  for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) {
    Object.defineProperty(window, name, {
      configurable: true,
      get() {
        uses.push(name);
        return {};
      },
    });
  }
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get() {
      uses.push('cookie read');
      return '';
    },
    set() {
      uses.push('cookie write');
    },
  });
  Object.defineProperty(window.navigator, 'clipboard', {
    configurable: true,
    get() {
      uses.push('clipboard');
      return undefined;
    },
  });
  return uses;
}

async function withConsoleSpy(fn) {
  const calls = [];
  const saved = new Map();
  for (const name of CONSOLE_METHODS) {
    saved.set(name, console[name]);
    console[name] = () => calls.push(name);
  }
  try {
    await fn();
  } finally {
    for (const [name, original] of saved) console[name] = original;
  }
  return calls;
}

test('a full ceremony and Start over use no storage, cookie, clipboard or console', async () => {
  const p = page();
  const uses = spyOn(p);
  initQr({ controller: p.controller, slots: p.slots });
  const consoleCalls = await withConsoleSpy(async () => {
    await p.toResult();
    p.$('reveal-button').click();
    p.controller.pause();
    p.controller.startOver();
  });
  assert.deepEqual(uses, []);
  assert.deepEqual(consoleCalls, []);
});

test('after Start over no mnemonic word, address, QR, die value, audit line or digest remains', async () => {
  const p = page();
  initQr({ controller: p.controller, slots: p.slots });
  await p.toResult();
  const words = [...p.controller.getMnemonic()];
  const address = p.controller.getAddress().address;
  const digest = p.controller.getAudit().finalPoolSha256Hex;
  assert.ok(p.doc.querySelector('[data-slot="result.qr"] svg'), 'the QR was drawn at the result');
  assert.ok(p.doc.body.textContent.includes(digest));
  p.controller.startOver();

  const text = p.doc.body.textContent;
  assert.ok(!text.includes(address), 'address');
  assert.ok(!text.includes(digest), 'digest');
  assert.doesNotMatch(text, /Shot \d+: (real|SIMULATED)/, 'audit lines');
  assert.doesNotMatch(text, /Pool digest[^:]*: \S/, 'digest line');
  for (const word of new Set(words)) {
    assert.ok(!new RegExp(`\\b${word}\\b`, 'i').test(p.$('seed-grid').textContent), word);
  }
  assert.equal(p.$('seed-grid').children.length, 0);
  assert.equal(p.doc.querySelectorAll('[data-slot="result.qr"] *').length, 0, 'QR');
  assert.deepEqual(
    [...p.doc.querySelectorAll('.die')].map((d) => d.textContent),
    ['–', '–', '–', '–', '–'],
  );
  assert.equal(p.doc.querySelector('details.audit').open, false);
});

test('the wipe leaves nothing behind after an error either', async () => {
  let calls = 0;
  const p = page({
    controllerOptions: {
      getRandomValues: (array) => {
        if (++calls > 3) throw new Error('boom');
        array.fill(1);
        return array;
      },
    },
  });
  p.simulate(12);
  await untilState(p.controller, 'ERROR');
  assert.deepEqual(
    [...p.doc.querySelectorAll('.die')].map((d) => d.textContent),
    ['–', '–', '–', '–', '–'],
  );
  assert.equal(p.doc.querySelector('.audit__body').children.length, 0);
});

test('a 24-word ceremony, the choices and Start over use no storage, cookie, clipboard or console', async () => {
  const p = page({ views: ['mic', 'choices', 'dice', 'audit'] });
  const uses = spyOn(p);
  const consoleCalls = await withConsoleSpy(async () => {
    const input = p.doc.querySelector('input[name="words"][value="24"]');
    input.checked = true;
    input.dispatchEvent(new p.dom.window.Event('change', { bubbles: true }));
    p.simulate(24);
    await untilState(p.controller, 'RESULT');
    p.$('reveal-button').click();
    p.controller.pause();
    p.controller.startOver();
  });
  assert.deepEqual(uses, []);
  assert.deepEqual(consoleCalls, []);
  assert.equal(p.$('seed-grid').children.length, 0);
});

test('the U4 files and the choices view schedule nothing: no timer, promise, microtask or animation frame', () => {
  for (const name of ['dice-view.js', 'audit-view.js', 'privacy-guard.js', 'choices-view.js']) {
    const source = stripJsComments(
      readFileSync(new URL(`../../public/js/ui/${name}`, import.meta.url), 'utf8'),
    );
    assert.doesNotMatch(
      source,
      /setTimeout|setInterval|requestAnimationFrame|queueMicrotask|Promise|\basync\b|\bawait\b/,
      name,
    );
  }
});

test('every text input in the page markup would carry autocomplete off and spellcheck off', () => {
  const html = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
  for (const tag of html.match(/<(input|textarea)\b[^>]*>/g) ?? []) {
    if (/type="(range|checkbox|radio)"/.test(tag)) continue;
    assert.match(tag, /autocomplete="off"/);
    assert.match(tag, /spellcheck="false"/);
  }
});
