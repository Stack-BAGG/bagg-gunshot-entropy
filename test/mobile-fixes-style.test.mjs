// Two phone display bugs found on the live site: the empty microphone alert chip showed while hidden
// (a class `display` beat the `[hidden]` rule), and the 12-word list overflowed a 390 px screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../public/css/app.css', import.meta.url), 'utf8');

test('a hidden microphone chip stays hidden even though .mic-chip sets display', () => {
  const chip = css.indexOf('.mic-chip {');
  const hidden = css.match(/\.mic-chip\[hidden\]\s*\{([^}]*)\}/);
  assert.ok(hidden, '.mic-chip[hidden] rule exists');
  assert.match(hidden[1], /display:\s*none/);
  assert.ok(css.indexOf('.mic-chip[hidden]') > chip, 'the hidden rule comes after .mic-chip');
});

test('the 12-word list is two 18 px columns below 600 px, so it fits a 320 px screen', () => {
  const phone = css.match(/@media \(max-width: 599px\)\s*\{\s*\.seed\s*\{([^}]*)\}\s*\}/);
  assert.ok(phone, 'a max-width: 599px rule for .seed exists');
  assert.match(phone[1], /grid-template-columns:\s*repeat\(2,\s*1fr\)/);
  assert.match(phone[1], /font-size:\s*18px/);
  // a cell is a two-digit index, its margin and the longest word (8 letters) in a 0.6 em monospace
  const cell = 10 * 0.6 * 18 + 4;
  const gap = Number(phone[1].match(/gap:\s*\d+px\s+(\d+)px/)[1]);
  const padding = Number(phone[1].match(/padding:\s*(\d+)px/)[1]);
  const need = 2 * cell + gap + 2 * padding + 2;
  assert.ok(need <= 320 - 2 * 32, `needs ${need} px, the grid has about 256 px at 320 px`);
  // the 24-word rules come later, so they keep winning for the longer list
  assert.ok(css.indexOf('.seed--24 {') > css.indexOf('@media (max-width: 599px)'));
});
