// Keyboard structure (AC1.5.2, FR6.4, NFR8.6): every control is a native focusable element, in
// reading order, with no positive tabindex and no keyboard trap. Real Tab, Enter and Space use is
// the U6 manual QA list; here the structure and click behaviour are checked in jsdom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { untilState } from '../helpers.mjs';
import { page } from '../helpers/page.mjs';

const FOCUSABLE = 'button, a[href], input, select, textarea, summary, [tabindex]';

/** Visible focusable elements of the main card area in document order (the footer follows it). */
function focusables(p) {
  return [...p.doc.querySelectorAll(`main ${FOCUSABLE.replaceAll(', ', ', main ')}`)].filter(
    (el) => !el.closest('[hidden]') && !el.closest('[data-replaced]') && !el.disabled,
  );
}
const tabStops = (p) => focusables(p).filter((el) => el.tabIndex >= 0);
const ids = (list) => list.map((el) => el.id || el.className || el.tagName);

test('no element anywhere has a positive tabindex or a click handler on a non-native control', () => {
  const p = page();
  for (const el of p.doc.querySelectorAll('[tabindex]')) {
    assert.ok(Number(el.getAttribute('tabindex')) <= 0, `${el.tagName}#${el.id}`);
  }
  assert.equal(p.doc.querySelectorAll('[role="button"], [onclick]').length, 0);
});

test('Setup: Start then Simulate shot are the only tab stops, in reading order', () => {
  const p = page();
  assert.deepEqual(ids(tabStops(p)), ['start-button', 'simulate-setup-button']);
});

test('Tray: the counter comes first, then Simulate shot, then Start over', () => {
  const p = page();
  p.simulate(1);
  const stops = focusables(p);
  assert.equal(stops[0], p.$('tray-heading'), 'counter first in reading order (FR6.4)');
  assert.deepEqual(ids(tabStops(p)), ['simulate-tray-button', 'start-over-tray-button']);
});

test('Result: Reveal, both Copy buttons, the audit summary, then Start over, all native', async () => {
  const p = page();
  await p.toResult();
  const stops = tabStops(p);
  assert.deepEqual(
    stops.map((el) => el.tagName),
    ['BUTTON', 'BUTTON', 'BUTTON', 'SUMMARY', 'BUTTON'],
  );
  assert.deepEqual(
    ids(stops).filter((id) => id.endsWith('button')),
    ['reveal-button', 'copy-seed-button', 'copy-address-button', 'start-over-result-button'],
  );
  assert.equal(stops[3], p.doc.querySelector('.audit__summary'));
});

test('the footer links come after every card control in reading order', () => {
  const p = page();
  const main = p.doc.querySelector('main');
  const link = p.doc.querySelector('footer a[href]');
  assert.ok(main.compareDocumentPosition(link) & 4, 'the footer follows the main area');
});

test('buttons respond to click and the details summary toggles', async () => {
  const p = page();
  p.$('simulate-setup-button').click();
  assert.equal(p.controller.getProgress().accepted, 1);
  p.$('simulate-tray-button').click();
  assert.equal(p.controller.getProgress().accepted, 2);
  p.simulate(10);
  await untilState(p.controller, 'RESULT');
  const summary = p.doc.querySelector('.audit__summary');
  summary.click();
  assert.equal(p.doc.querySelector('details.audit').open, true);
  summary.click();
  assert.equal(p.doc.querySelector('details.audit').open, false);
});

test('every input in the page keeps autocomplete off and spellcheck off', () => {
  const p = page();
  const texts = [...p.doc.querySelectorAll('input, textarea')].filter(
    (el) => !['range', 'checkbox', 'radio'].includes(el.type),
  );
  for (const el of texts) {
    assert.equal(el.getAttribute('autocomplete'), 'off');
    assert.equal(el.getAttribute('spellcheck'), 'false');
  }
  // there is no text input today (AC2.6.6); this guards the markup for any later one
  assert.ok(Array.isArray(texts));
});
