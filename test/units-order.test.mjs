// Provider order (contract C7, NFR3.22, AC1.1.3): the real unit list is applied to a real page, and
// the mode a person picks is the mode getChoices() returns. The choices entry must come after the
// microphone entry, because providers merge in registration order and the later one wins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createSlots } from '../public/js/ui/slots.js';
import { unitInits } from '../public/js/units.js';
import { init as initMic } from '../public/js/ui/mic-view.js';
import { init as initChoices } from '../public/js/ui/choices-view.js';
import { makeController } from './helpers.mjs';
import { html } from './helpers/page.mjs';

/** The page with the given unit entries applied the way main.js applies them. */
function build(entries) {
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  const slots = createSlots({ root: doc });
  const controller = makeController({ getChoices: slots.getChoices });
  for (const entry of entries) entry({ controller, slots });
  const pick = (name, value) => {
    const input = doc.querySelector(`input[name="${name}"][value="${value}"]`);
    input.checked = true;
    input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  };
  return { doc, slots, controller, pick };
}

test('the unit list holds the choices entry right after the microphone entry', () => {
  assert.equal(unitInits.indexOf(initChoices), unitInits.indexOf(initMic) + 1);
  assert.equal(unitInits.length, 5);
});

test('with the real unit list the picked mode and word count are what getChoices() returns', () => {
  const p = build(unitInits);
  assert.equal(p.slots.getChoices().mode, 'live');
  p.pick('mode', 'tap');
  p.pick('words', '24');
  const choices = p.slots.getChoices();
  assert.equal(choices.mode, 'tap');
  assert.equal(choices.wordCount, 24);
  assert.equal(choices.thresholdDb, -36, 'the microphone view followed the mode change');
  p.controller.start();
  assert.equal(p.controller.getProgress().required, 24);
});

test('the order matters: with the choices entry first, the microphone provider hides the pick', () => {
  const p = build([initChoices, initMic]);
  p.pick('mode', 'tap');
  assert.equal(
    p.slots.getChoices().mode,
    'live',
    'the later provider wins, so the order is load-bearing',
  );
});
