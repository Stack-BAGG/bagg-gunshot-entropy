// Tile style (AC3.3.3, NFR8.3): the qr-tile rules in app.css give the code an ivory tile with a
// 240 px minimum, charcoal caption text at 7:1 or better, and the placed tile carries no style
// attribute.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createSlots } from '../public/js/ui/slots.js';
import { init } from '../public/js/ui/qr-view.js';

const css = readFileSync(new URL('../public/css/app.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

/** The declaration block of the first rule whose selector is exactly `selector`. */
function rule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm'));
  assert.ok(match, `rule ${selector} not found in app.css`);
  return match[1];
}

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

test('the tile is ivory and the caption is charcoal, at 7:1 or better', () => {
  const background = rule('.qr-tile').match(/background:\s*(#[0-9a-fA-F]{6})/);
  const color = rule('.qr-caption').match(/color:\s*(#[0-9a-fA-F]{6})/);
  assert.ok(background && color, 'both colours are literal hex values');
  assert.equal(background[1].toLowerCase(), '#f4f1ea');
  assert.equal(color[1].toLowerCase(), '#111315');
  assert.ok(contrast(background[1], color[1]) >= 7, 'contrast of caption on tile');
});

test('the drawing has a 240 px minimum size', () => {
  const minWidth = rule('.qr-tile svg').match(/min-width:\s*(\d+)px/);
  assert.ok(minWidth, 'min-width is set in px');
  assert.ok(Number(minWidth[1]) >= 240);
});

test('the placed tile carries no style attribute anywhere', () => {
  const doc = new JSDOM(html).window.document;
  const callbacks = [];
  init({
    controller: {
      onAddressReady: (cb) => callbacks.push(cb),
      registerWipe: () => {},
      getState: () => 'RESULT',
    },
    slots: createSlots({ root: doc }),
  });
  callbacks[0]({ uri: 'bitcoin:bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu' });
  const tile = doc.querySelector('.qr-tile');
  assert.ok(tile);
  assert.equal(tile.hasAttribute('style'), false);
  assert.equal(tile.querySelectorAll('[style]').length, 0);
});
