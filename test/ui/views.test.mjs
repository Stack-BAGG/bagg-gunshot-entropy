import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createSlots } from '../../public/js/ui/slots.js';
import { createSetupView } from '../../public/js/ui/setup-view.js';
import { createTrayView } from '../../public/js/ui/tray-view.js';
import { createMessagesView, PAUSE_NOTICE } from '../../public/js/ui/messages-view.js';
import { createFooterView, CHECKSUM_UNSET } from '../../public/js/ui/footer-view.js';
import {
  createResultView,
  ALL_SIMULATED_TEXT,
  COPIED_TEXT,
  COPIED_MS,
  COPY_FAILED_TEXT,
} from '../../public/js/ui/result-view.js';
import { buildSimulatedMeasurement } from '../../public/js/sim/simulator.js';
import { ERROR_MESSAGE } from '../../public/js/controller.js';
import { makeController, untilState, untilFinished, tick } from '../helpers.mjs';

const html = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
const BANNER =
  'Public camera/bounty demo warning: Any seed phrase shown on video or generated on an online device is compromised—never store personal savings on a filmed seed.';

function setup({ clipboard, controllerOptions } = {}) {
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  const controller = makeController(controllerOptions);
  const simulator = (n = 1) => {
    if (controller.getState() === 'SETUP') controller.start();
    for (let i = 0; i < n; i++) controller.submitShot(buildSimulatedMeasurement(1000 + i * 250));
  };
  const timers = [];
  const setTimer = (fn, ms) => {
    timers.push({ fn, ms });
    return timers.length - 1;
  };
  const clearTimer = (id) => {
    if (timers[id]) timers[id] = null;
  };
  createFooterView({ doc });
  createMessagesView({ controller, doc });
  createSetupView({ controller, doc, simulate: () => simulator(1) });
  createTrayView({ controller, doc, simulate: () => simulator(1) });
  const result = createResultView({ controller, doc, clipboard, setTimer, clearTimer });
  const $ = (id) => doc.getElementById(id);
  return { dom, doc, controller, simulator, timers, result, $ };
}

async function toResult(ctx) {
  ctx.simulator(12);
  await untilState(ctx.controller, 'RESULT');
}

test('index.html: every button and link has a data-testid; every slot container exists', () => {
  const { doc } = setup();
  for (const el of doc.querySelectorAll('button, a')) {
    assert.ok(
      el.getAttribute('data-testid'),
      `missing data-testid on ${el.outerHTML.slice(0, 60)}`,
    );
  }
  for (const name of [
    'setup.mic',
    'setup.options',
    'tray.extras',
    'tray.dice',
    'tray.layout',
    'result.qr',
    'result.audit',
    'result.actions',
  ]) {
    assert.ok(doc.querySelector(`[data-slot="${name}"]`), name);
  }
  assert.ok(doc.querySelector('noscript'));
});

test('index.html has no inline script, style attribute or inline handler', () => {
  const { doc } = setup();
  assert.equal(doc.querySelectorAll('script:not([src])').length, 0);
  assert.equal(doc.querySelectorAll('[style]').length, 0);
  for (const el of doc.querySelectorAll('*')) {
    for (const attr of el.getAttributeNames()) assert.ok(!attr.startsWith('on'), attr);
  }
});

test('setup: only the Setup card shows on load; the footer checksum reads "not set"', () => {
  const { $, doc } = setup();
  assert.equal($('setup').hidden, false);
  for (const id of ['tray', 'result', 'deriving', 'error']) assert.equal($(id).hidden, true, id);
  assert.equal(doc.getElementById('release-checksum').textContent, CHECKSUM_UNSET);
  assert.equal(createFooterView({ doc }).text(), CHECKSUM_UNSET);
});

test('footer links are the two exact anchors with noopener noreferrer', () => {
  const { doc } = setup();
  const hrefs = [...doc.querySelectorAll('footer a')].map((a) => a.getAttribute('href'));
  assert.deepEqual(hrefs, [
    'https://github.com/Stack-BAGG/bagg-gunshot-entropy',
    'https://github.com/Stack-BAGG/bagg-gunshot-entropy/releases',
  ]);
  for (const a of doc.querySelectorAll('footer a'))
    assert.equal(a.getAttribute('rel'), 'noopener noreferrer');
  assert.match(doc.querySelector('footer').textContent, /0 network requests/);
});

test('Start moves to the tray and focuses the counter heading', () => {
  const { $, doc } = setup();
  $('start-button').click();
  assert.equal($('tray').hidden, false);
  assert.equal($('setup').hidden, true);
  assert.equal(doc.activeElement, $('tray-heading'));
  assert.equal($('tray-heading').textContent, 'Shot 00 / 12');
});

test('the first Simulate shot starts the ceremony; the tray shows counter, peak and the SIMULATED tag', async () => {
  const ctx = setup();
  ctx.$('simulate-setup-button').click();
  await untilFinished(ctx.controller, 1);
  assert.equal(ctx.controller.getState(), 'CEREMONY');
  assert.equal(ctx.$('tray-heading').textContent, 'Shot 01 / 12');
  assert.equal(ctx.$('shot-progress').value, 1);
  assert.match(ctx.$('shot-readout').textContent, /PEAK -\d+\.\d dBFS/);
  assert.match(ctx.$('shot-readout').textContent, /—/); // first interval
  assert.equal(ctx.$('shot-tag').hidden, false);
  assert.match(ctx.$('shot-tag').textContent, /SIMULATED/);
  assert.equal(ctx.$('shot-announce').textContent, 'Shot 1 of 12');
});

test('the interval shows in seconds from the second shot', async () => {
  const ctx = setup();
  ctx.simulator(2);
  await untilFinished(ctx.controller, 2);
  assert.match(ctx.$('shot-readout').textContent, /Δt 0\.25 s/);
});

test('paused: Simulate shot is disabled and the notice shows; resuming clears both', () => {
  const ctx = setup();
  ctx.$('start-button').click();
  ctx.controller.pause();
  assert.equal(ctx.$('simulate-tray-button').disabled, true);
  assert.match(ctx.$('messages').textContent, new RegExp(PAUSE_NOTICE.slice(0, 20)));
  ctx.controller.resume();
  assert.equal(ctx.$('simulate-tray-button').disabled, false);
  assert.equal(ctx.$('messages').textContent, '');
});

test('Simulate shot is disabled once the last shot is accepted', () => {
  const ctx = setup();
  ctx.simulator(12);
  assert.equal(ctx.$('simulate-tray-button').disabled, true);
});

test('source errors show as an alert with the fixed text', () => {
  const ctx = setup();
  ctx.controller.reportSourceError('denied');
  const box = ctx.$('messages').querySelector('[role="alert"]');
  assert.ok(box);
  assert.match(box.textContent, /Microphone permission was denied/);
});

test('result: heading is focused, the banner is visible with the exact words and no close control', async () => {
  const ctx = setup();
  await toResult(ctx);
  assert.equal(ctx.$('result').hidden, false);
  assert.equal(ctx.doc.activeElement, ctx.$('result-heading'));
  const banner = ctx.$('warning-banner');
  assert.equal(banner.textContent.replace(/\s+/g, ' ').trim().replace(/^⚠ /, ''), BANNER);
  assert.equal(banner.getAttribute('role'), 'note');
  assert.equal(banner.querySelectorAll('button, a, [tabindex], details, input').length, 0);
  assert.equal(banner.hidden, false);
  // The banner follows the heading directly and comes before the seed phrase.
  const order = [...ctx.$('result').children].map((el) => el.id || el.tagName);
  assert.ok(order.indexOf('warning-banner') === order.indexOf('result-heading') + 1);
});

test('result: grid has 12 numbered words, blurred and hidden from assistive tech until Reveal', async () => {
  const ctx = setup();
  await toResult(ctx);
  const grid = ctx.$('seed-grid');
  assert.equal(grid.children.length, 12);
  assert.ok(grid.classList.contains('is-blurred'));
  assert.equal(grid.getAttribute('aria-hidden'), 'true');
  assert.equal(ctx.$('reveal-button').textContent.trim(), 'Reveal');
  ctx.$('reveal-button').click();
  assert.equal(ctx.result.isRevealed(), true);
  assert.ok(!grid.classList.contains('is-blurred'));
  assert.equal(grid.getAttribute('aria-hidden'), 'false');
  assert.equal(ctx.$('reveal-button').getAttribute('aria-pressed'), 'true');
  assert.equal(ctx.$('reveal-button').textContent.trim(), 'Blur');
  ctx.$('reveal-button').click();
  assert.ok(grid.classList.contains('is-blurred'));
});

test('result: pause() re-blurs a revealed card', async () => {
  const ctx = setup();
  await toResult(ctx);
  ctx.$('reveal-button').click();
  ctx.controller.pause();
  assert.equal(ctx.result.isRevealed(), false);
  assert.ok(ctx.$('seed-grid').classList.contains('is-blurred'));
});

test('result: address text, all-simulated notice and no QR or audit content from U1', async () => {
  const ctx = setup();
  await toResult(ctx);
  assert.match(ctx.$('address-text').textContent, /^bc1q/);
  assert.equal(ctx.$('simulated-notice').hidden, false);
  assert.equal(ctx.$('simulated-notice').textContent, ALL_SIMULATED_TEXT);
  assert.equal(ctx.doc.querySelector('[data-slot="result.qr"]').children.length, 0);
});

test('copy: success shows "Copied" and clears after 3 seconds', async () => {
  const written = [];
  const ctx = setup({ clipboard: { writeText: async (t) => written.push(t) } });
  await toResult(ctx);
  ctx.$('copy-seed-button').click();
  await tick();
  assert.equal(written[0], ctx.controller.getMnemonic().join(' '));
  assert.equal(ctx.$('copy-seed-status').textContent, COPIED_TEXT);
  const timer = ctx.timers.find(Boolean);
  assert.equal(timer.ms, COPIED_MS);
  timer.fn();
  assert.equal(ctx.$('copy-seed-status').textContent, '');
  ctx.$('copy-address-button').click();
  await tick();
  assert.equal(written[1], ctx.controller.getAddress().address);
  assert.equal(ctx.$('copy-address-status').textContent, COPIED_TEXT);
});

test('copy: a rejected or missing clipboard shows the by-hand message', async () => {
  const rejecting = setup({
    clipboard: {
      writeText: async () => {
        throw new Error('denied');
      },
    },
  });
  await toResult(rejecting);
  rejecting.$('copy-seed-button').click();
  await tick();
  assert.equal(rejecting.$('copy-seed-status').textContent, COPY_FAILED_TEXT);

  const missing = setup({ clipboard: undefined });
  await toResult(missing);
  missing.$('copy-address-button').click();
  await tick();
  assert.equal(missing.$('copy-address-status').textContent, COPY_FAILED_TEXT);
});

test('Start over: returns to Setup, focuses Start, and no word, address or audit text remains', async () => {
  const ctx = setup();
  await toResult(ctx);
  const words = ctx.controller.getMnemonic();
  const address = ctx.controller.getAddress().address;
  ctx.$('reveal-button').click();
  ctx.$('start-over-result-button').click();
  assert.equal(ctx.controller.getState(), 'SETUP');
  assert.equal(ctx.$('setup').hidden, false);
  assert.equal(ctx.$('result').hidden, true);
  assert.equal(ctx.doc.activeElement, ctx.$('start-button'));
  const text = ctx.doc.body.textContent;
  assert.ok(!text.includes(address));
  for (const word of new Set(words)) {
    assert.ok(!new RegExp(`\\b${word}\\b`).test(ctx.$('seed-grid').textContent), word);
  }
  assert.equal(ctx.$('seed-grid').children.length, 0);
  assert.equal(ctx.result.isRevealed(), false);
});

test('Start over from the tray goes back to Setup mid-ceremony', () => {
  const ctx = setup();
  ctx.simulator(3);
  ctx.$('start-over-tray-button').click();
  assert.equal(ctx.controller.getState(), 'SETUP');
  assert.equal(ctx.$('tray').hidden, true);
  assert.equal(ctx.$('tray-heading').textContent, 'Shot 00 / 12');
});

test('ERROR shows only the generic message and Start over recovers', async () => {
  let calls = 0;
  const ctx = setup({
    controllerOptions: {
      getRandomValues: (array) => {
        if (++calls > 3) throw new Error('secret words here');
        array.fill(1);
        return array;
      },
    },
  });
  ctx.simulator(12);
  await untilState(ctx.controller, 'ERROR');
  assert.equal(ctx.$('error').hidden, false);
  assert.equal(ctx.$('error-text').textContent, ERROR_MESSAGE);
  assert.equal(ctx.doc.activeElement, ctx.$('error-heading'));
  assert.ok(!ctx.doc.body.textContent.includes('secret words'));
  ctx.$('start-over-error-button').click();
  assert.equal(ctx.controller.getState(), 'SETUP');
  assert.equal(ctx.$('error-text').textContent, '');
});

test('a mixed run shows "SIMULATED shots: n of N"', async () => {
  const ctx = setup();
  ctx.controller.start();
  ctx.controller.submitShot({ ...buildSimulatedMeasurement(1000), source: 'microphone' });
  for (let i = 1; i < 12; i++) ctx.controller.submitShot(buildSimulatedMeasurement(1000 + i * 250));
  await untilState(ctx.controller, 'RESULT');
  assert.equal(ctx.$('simulated-notice').textContent, 'SIMULATED shots: 11 of 12');
});

test('claimSlot hides the thin wrapper from the tab order and accessibility tree (CSS rule present)', () => {
  const ctx = setup();
  const slots = createSlots({ root: ctx.doc });
  const wrapper = ctx.doc.querySelector('[data-thin="result-actions"]');
  slots.claimSlot('result.actions');
  assert.ok(wrapper.hasAttribute('data-replaced'));
  const css = readFileSync(new URL('../../public/css/app.css', import.meta.url), 'utf8');
  assert.match(css, /\[data-thin\]\[data-replaced\]\s*\{\s*display:\s*none/);
});

test('the banner markup has no close, hide or collapse control in the page source', () => {
  const banner = html.slice(
    html.indexOf('id="warning-banner"'),
    html.indexOf('</p>', html.indexOf('id="warning-banner"')),
  );
  assert.ok(!/<(button|details|summary|a )/.test(banner));
});
