// Focus table (AC1.5.2, functional-spec Workflow 6): every row, with the real controller and views.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { untilState } from '../helpers.mjs';
import { page } from '../helpers/page.mjs';

const active = (p) => p.doc.activeElement;

/** A controller whose derivation waits for release(), so DERIVING can be observed. */
function gated() {
  let release;
  const wait = new Promise((resolve) => (release = resolve));
  return { release, nextPaint: () => wait };
}

function failing() {
  let calls = 0;
  return {
    getRandomValues: (array) => {
      if (++calls > 3) throw new Error('boom');
      array.fill(1);
      return array;
    },
  };
}

test('Setup to tray: START moves focus to the counter heading', () => {
  const p = page();
  p.$('start-button').click();
  assert.equal(p.controller.getState(), 'CEREMONY');
  assert.equal(active(p), p.$('tray-heading'));
});

test('Setup to tray: the first Simulate shot moves focus to the counter heading', () => {
  const p = page();
  p.$('simulate-setup-button').click();
  assert.equal(active(p), p.$('tray-heading'));
});

test('Tray to deriving to result: focus follows to each heading', async () => {
  const gate = gated();
  const p = page({ controllerOptions: { nextPaint: gate.nextPaint } });
  p.simulate(12);
  await untilState(p.controller, 'DERIVING');
  assert.equal(active(p), p.$('deriving-heading'));
  gate.release();
  await untilState(p.controller, 'RESULT');
  assert.equal(active(p), p.$('result-heading'));
});

test('Any error moves focus to the error heading', async () => {
  const p = page({ controllerOptions: failing() });
  p.simulate(12);
  await untilState(p.controller, 'ERROR');
  assert.equal(active(p), p.$('error-heading'));
});

test('Start over from the tray, the result and the error returns focus to START', async () => {
  const fromTray = page();
  fromTray.simulate(2);
  fromTray.$('start-over-tray-button').click();
  assert.equal(active(fromTray), fromTray.$('start-button'));

  const fromResult = page();
  await fromResult.toResult();
  fromResult.$('start-over-result-button').click();
  assert.equal(active(fromResult), fromResult.$('start-button'));

  const fromError = page({ controllerOptions: failing() });
  fromError.simulate(12);
  await untilState(fromError.controller, 'ERROR');
  fromError.$('start-over-error-button').click();
  assert.equal(active(fromError), fromError.$('start-button'));
});

test('Pause and resume leave focus where it is; the pause notice is a polite status message', () => {
  const p = page();
  p.simulate(1);
  const button = p.$('start-over-tray-button');
  button.focus();
  p.controller.pause();
  assert.equal(p.controller.getState(), 'PAUSED');
  assert.equal(active(p), button);
  const notice = p.$('messages').querySelector('[role="status"]');
  assert.ok(notice, 'a status message is shown');
  assert.match(notice.textContent, /Paused/);
  p.controller.resume();
  assert.equal(active(p), button);
});

test('Reveal and Blur keep focus on the button', async () => {
  const p = page();
  await p.toResult();
  const reveal = p.$('reveal-button');
  reveal.focus();
  reveal.click();
  assert.equal(active(p), reveal);
  assert.equal(reveal.getAttribute('aria-pressed'), 'true');
  reveal.click();
  assert.equal(active(p), reveal);
  assert.equal(reveal.getAttribute('aria-pressed'), 'false');
});

test('Opening the audit panel with its summary keeps focus on the summary', async () => {
  const p = page();
  await p.toResult();
  const summary = p.doc.querySelector('.audit__summary');
  summary.focus();
  summary.click();
  assert.equal(active(p), summary);
  assert.equal(p.doc.querySelector('details.audit').open, true);
});
