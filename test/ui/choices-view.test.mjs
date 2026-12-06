// ChoicesView (AC1.1.1 to AC1.1.3, NFR3.21, NFR3.22, NFR6.19, NFR8.9, NFR10.9): jsdom with the real
// index.html, controller, slots and the real microphone view (for the slider range).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { init as initChoices } from '../../public/js/ui/choices-view.js';
import { untilState } from '../helpers.mjs';
import { page } from '../helpers/page.mjs';

/** A page with the microphone view then the choices view (the order of units.js) and the dice. */
const choicesPage = () => page({ views: ['mic', 'choices', 'dice'] });

const radio = (p, name, value) => p.doc.querySelector(`input[name="${name}"][value="${value}"]`);
const hint = (p) => p.doc.querySelector('[data-testid="setup-hint"]').textContent;
const slider = (p) => p.doc.querySelector('[data-testid="mic-slider"]');

/** Select a radio the way a person does: checked, then a bubbling change event. */
function pick(p, name, value) {
  const input = radio(p, name, value);
  input.checked = true;
  input.dispatchEvent(new p.dom.window.Event('change', { bubbles: true }));
}

test('two native fieldsets with legends and four labelled radios; 12 words and Live Range selected', () => {
  const p = choicesPage();
  const sets = [...p.doc.querySelectorAll('[data-slot="setup.options"] fieldset')];
  assert.deepEqual(
    sets.map((s) => s.querySelector('legend').textContent),
    ['Words', 'Mode'],
  );
  const inputs = [...p.doc.querySelectorAll('[data-slot="setup.options"] input')];
  assert.equal(inputs.length, 4);
  assert.ok(inputs.every((i) => i.type === 'radio' && i.closest('label')));
  assert.deepEqual(
    inputs.map((i) => i.closest('label').textContent),
    ['12 words', '24 words', 'Live Range (gunshot)', 'Tap Test (dry-fire)'],
  );
  assert.equal(radio(p, 'words', '12').checked, true);
  assert.equal(radio(p, 'mode', 'live').checked, true);
  assert.equal(radio(p, 'words', '24').checked, false);
  assert.equal(radio(p, 'mode', 'tap').checked, false);
  assert.deepEqual(
    { wordCount: p.slots.getChoices().wordCount, mode: p.slots.getChoices().mode },
    { wordCount: 12, mode: 'live' },
  );
});

test('the view does not claim the slot, so the Start and Simulate shot buttons stay', () => {
  const p = choicesPage();
  const thin = p.doc.querySelector('[data-thin-slot="setup.options"]');
  assert.equal(thin.hasAttribute('data-replaced'), false);
  const markup = p.doc.querySelector('[data-slot="setup.options"]').innerHTML;
  assert.doesNotMatch(markup, /\sstyle=|\son[a-z]+=/);
});

test('choosing 24 words updates the hint in place and the choices the controller will read', () => {
  const p = choicesPage();
  assert.match(hint(p), /fire 12 shots/);
  pick(p, 'words', '24');
  assert.match(hint(p), /^\s*Start a ceremony, then fire 24 shots\. No microphone is needed/);
  assert.match(hint(p), /Simulate Shot runs the same\s+steps\./);
  assert.equal(p.slots.getChoices().wordCount, 24);
  pick(p, 'words', '12');
  assert.match(hint(p), /fire 12 shots/);
  assert.equal(p.slots.getChoices().wordCount, 12);
});

test('choosing Tap Test notifies the listeners and moves the slider to -50 to -10, default -36', () => {
  const p = choicesPage();
  assert.deepEqual(
    [slider(p).getAttribute('min'), slider(p).getAttribute('max'), slider(p).value],
    ['-30', '-1', '-12'],
  );
  let notified = 0;
  p.slots.onChoiceChange(() => (notified += 1));
  pick(p, 'mode', 'tap');
  assert.equal(notified, 1);
  assert.equal(p.slots.getChoices().mode, 'tap');
  assert.deepEqual(
    [slider(p).getAttribute('min'), slider(p).getAttribute('max'), slider(p).value],
    ['-50', '-10', '-36'],
  );
});

test('Start over (the wipe hook) selects 12 and Live Range again, fixes the hint and notifies', () => {
  const p = choicesPage();
  pick(p, 'words', '24');
  pick(p, 'mode', 'tap');
  p.controller.start();
  let notified = 0;
  p.slots.onChoiceChange(() => (notified += 1));
  assert.deepEqual(p.controller.startOver(), { ok: true, failed: [] });
  assert.equal(radio(p, 'words', '12').checked, true);
  assert.equal(radio(p, 'mode', 'live').checked, true);
  assert.equal(radio(p, 'words', '24').checked, false);
  assert.match(hint(p), /fire 12 shots/);
  assert.equal(notified, 1);
  assert.deepEqual(
    { wordCount: p.slots.getChoices().wordCount, mode: p.slots.getChoices().mode },
    { wordCount: 12, mode: 'live' },
  );
  assert.deepEqual(
    [slider(p).getAttribute('min'), slider(p).getAttribute('max'), slider(p).value],
    ['-30', '-1', '-12'],
  );
});

test('a page whose hint paragraph is missing still builds and works', () => {
  const p = page({ views: [] });
  p.doc.querySelector('[data-testid="setup-hint"]').remove();
  initChoices({ controller: p.controller, slots: p.slots, deps: { document: p.doc } });
  pick(p, 'words', '24');
  assert.equal(p.slots.getChoices().wordCount, 24);
  assert.doesNotThrow(() => p.controller.startOver());
});

test('a 24-word ceremony shows 00 / 24 and 24 dots, then a 24-word result in the 24-word grid', async () => {
  const p = choicesPage();
  pick(p, 'words', '24');
  p.controller.start();
  assert.equal(p.$('tray-heading').textContent, 'Shot 00 / 24');
  assert.equal(p.$('shot-dots').children.length, 24);
  assert.equal(p.$('shot-progress').max, 24);
  p.simulate(24);
  await untilState(p.controller, 'RESULT');
  assert.equal(p.$('seed-grid').children.length, 24);
  assert.ok(p.$('seed-grid').classList.contains('seed--24'));
  assert.equal(p.controller.getMnemonic().length, 24);
});

test('a Tap Test ceremony runs with the mode the controller was given', async () => {
  const p = choicesPage();
  pick(p, 'mode', 'tap');
  p.controller.start();
  p.simulate(12);
  await untilState(p.controller, 'RESULT');
  assert.equal(p.controller.getMnemonic().length, 12);
});
