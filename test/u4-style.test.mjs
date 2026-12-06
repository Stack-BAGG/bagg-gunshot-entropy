// U4 style (AC1.5.1, AC1.5.3, AC2.3.4, NFR8.5, NFR8.7, NFR10.8): the new classes are at least
// 18 px, the dice numerals at least 64 px, text colours are 7:1 on both surfaces, state is shown by
// shape as well as colour, and the built markup has no style attribute or inline handler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { page } from './helpers/page.mjs';

const css = readFileSync(new URL('../public/css/app.css', import.meta.url), 'utf8');

const token = (name) => {
  const match = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
  assert.ok(match, `token --${name} not found`);
  return match[1];
};
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** The declaration block of the rule whose selector is exactly `selector`. */
function rule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm'));
  assert.ok(match, `rule ${selector} not found in app.css`);
  return match[1];
}

const NEW_CLASSES = [
  '.dice',
  '.die',
  '.dice-caption',
  '.dots',
  '.dot',
  '.dot--done',
  '.audit',
  '.audit__summary',
  '.audit__body',
  '.audit__note',
  '.audit__list',
  '.audit__digest',
];
const SURFACES = [token('bg'), token('panel')];

test('every new class exists, and every font size it sets is at least 18 px', () => {
  for (const selector of NEW_CLASSES) {
    const size = rule(selector).match(/font-size:\s*(\d+)px/);
    if (size) assert.ok(Number(size[1]) >= 18, `${selector}: ${size[1]}px`);
  }
  for (const selector of ['.dice-caption', '.audit__summary', '.audit__body']) {
    assert.match(rule(selector), /font-size:\s*\d+px/, `${selector} sets its size in px`);
  }
});

test('the dice numerals are at least 64 px', () => {
  const size = rule('.die').match(/font-size:\s*(\d+)px/);
  assert.ok(size);
  assert.ok(Number(size[1]) >= 64, `${size[1]}px`);
});

test('every text colour in the new classes is 7:1 on the page and the panel', () => {
  let checked = 0;
  for (const selector of NEW_CLASSES) {
    const color = rule(selector).match(/(?:^|[\s;])color:\s*var\(--([a-z-]+)\)/);
    if (!color) continue;
    checked += 1;
    for (const surface of SURFACES) {
      const ratio = contrast(token(color[1]), surface);
      assert.ok(ratio >= 7, `${selector} (--${color[1]}): ${ratio.toFixed(2)}:1`);
    }
  }
  assert.ok(checked >= 4, 'several rules set a colour from a token');
});

test('the dot shapes differ by fill and border, and the ring outline is 3:1 against the panel', () => {
  assert.match(rule('.dot'), /border:\s*2px solid var\(--accent\)/);
  assert.match(rule('.dot'), /background:\s*transparent/);
  assert.match(rule('.dot--done'), /background:\s*var\(--accent\)/);
  assert.ok(contrast(token('accent'), token('panel')) >= 3);
});

test('the pause notice is set apart by a dashed border, not by colour alone', () => {
  assert.match(rule(".msg[role='status']"), /border-style:\s*dashed/);
});

test('the built markup after a full run has no style attribute and no inline handler', async () => {
  const p = page();
  await p.toResult();
  assert.equal(p.doc.querySelectorAll('[style]').length, 0);
  for (const el of p.doc.querySelectorAll('*')) {
    for (const attr of el.attributes) {
      assert.doesNotMatch(attr.name, /^on/, `${el.tagName} has ${attr.name}`);
    }
  }
  assert.equal(p.doc.querySelectorAll('script:not([src])').length, 0);
});

test('the new view source files never write a style attribute', () => {
  for (const name of ['dice-view.js', 'audit-view.js', 'privacy-guard.js', 'tray-view.js']) {
    const source = readFileSync(new URL(`../public/js/ui/${name}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /['"]style['"]|\.style\b|cssText/, name);
  }
});
