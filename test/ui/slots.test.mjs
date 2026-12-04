import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createSlots, SLOT_NAMES, DEFAULT_CHOICES } from '../../public/js/ui/slots.js';

function page(html) {
  return new JSDOM(`<body>${html}</body>`).window.document;
}

const allSlots = SLOT_NAMES.map((n) => `<div data-slot="${n}"></div>`).join('');

test('getSlot returns each named container and rejects unknown or missing ones', () => {
  const slots = createSlots({ root: page(allSlots) });
  for (const name of SLOT_NAMES) assert.equal(slots.getSlot(name).getAttribute('data-slot'), name);
  assert.throws(() => slots.getSlot('nope'), /unknown slot/);
  assert.throws(() => createSlots({ root: page('') }).getSlot('tray.dice'), /missing/);
});

test('claimSlot marks only the thin wrappers of that slot', () => {
  const doc = page(
    `${allSlots}<div id="a" data-thin="x" data-thin-slot="tray.layout"></div><div id="b" data-thin="y" data-thin-slot="result.actions"></div>`,
  );
  const slots = createSlots({ root: doc });
  slots.claimSlot('tray.layout');
  assert.equal(doc.getElementById('a').hasAttribute('data-replaced'), true);
  assert.equal(doc.getElementById('b').hasAttribute('data-replaced'), false);
  assert.throws(() => slots.claimSlot('bad'), /unknown slot/);
});

test('getChoices merges providers over the defaults in registration order', () => {
  const slots = createSlots({ root: page('') });
  assert.deepEqual(slots.getChoices(), DEFAULT_CHOICES);
  slots.setChoicesProvider('u3', () => ({ thresholdDb: -20, mode: 'tap' }));
  slots.setChoicesProvider('u5', () => ({ mode: 'live', wordCount: 24 }));
  assert.deepEqual(slots.getChoices(), {
    ...DEFAULT_CHOICES,
    thresholdDb: -20,
    mode: 'live',
    wordCount: 24,
  });
  slots.setChoicesProvider('u5', () => ({ wordCount: 12 }));
  assert.equal(slots.getChoices().mode, 'tap');
});

test('setChoicesProvider and onChoiceChange validate arguments', () => {
  const slots = createSlots({ root: page('') });
  assert.throws(() => slots.setChoicesProvider('', () => ({})), TypeError);
  assert.throws(() => slots.setChoicesProvider('a', 1), TypeError);
  assert.throws(() => slots.onChoiceChange(1), TypeError);
});

test('notifyChoiceChange runs every callback even when one throws', () => {
  const slots = createSlots({ root: page('') });
  let ran = 0;
  slots.onChoiceChange(() => {
    throw new Error('x');
  });
  slots.onChoiceChange(() => ran++);
  slots.notifyChoiceChange();
  assert.equal(ran, 1);
});
