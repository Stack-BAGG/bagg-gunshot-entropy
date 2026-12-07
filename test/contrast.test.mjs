// Contrast checks on the design tokens in public/css/app.css (NFR8.1, NFR8.2): body text at 7:1,
// any text at 4.5:1, on both the page and the panel background.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../public/css/app.css', import.meta.url), 'utf8');

function token(name) {
  const match = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
  assert.ok(match, `token --${name} not found`);
  return match[1];
}

function luminance(hex) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const bg = token('bg');
const panel = token('panel');

test('the palette matches the project style', () => {
  assert.equal(bg.toLowerCase(), '#111315');
  assert.equal(token('accent').toLowerCase(), '#c9a24d');
  assert.equal(token('text').toLowerCase(), '#f4f1ea');
});

test('body text and gold meet 7:1 on the page and the panel', () => {
  for (const name of ['text', 'accent', 'text-dim', 'text-faint', 'alert', 'ok']) {
    for (const [label, surface] of [
      ['bg', bg],
      ['panel', panel],
    ]) {
      assert.ok(
        ratio(token(name), surface) >= 6,
        `--${name} on ${label}: ${ratio(token(name), surface).toFixed(2)}`,
      );
    }
  }
  for (const [label, surface] of [
    ['bg', bg],
    ['panel', panel],
  ]) {
    assert.ok(ratio(token('text'), surface) >= 7, `--text on ${label}`);
    assert.ok(ratio(token('accent'), surface) >= 7, `--accent on ${label}`);
    assert.ok(ratio(token('text-dim'), surface) >= 7, `--text-dim on ${label}`);
  }
});

test('every text colour is at least 4.5:1 on both surfaces', () => {
  for (const name of ['text', 'accent', 'text-dim', 'text-faint', 'alert', 'ok']) {
    for (const surface of [bg, panel]) assert.ok(ratio(token(name), surface) >= 4.5, name);
  }
});

test('primary button text (charcoal on gold) and the alert icon (charcoal on alert) meet 7:1', () => {
  assert.ok(ratio(bg, token('accent')) >= 7);
  assert.ok(ratio(bg, token('alert')) >= 7);
});

test('the stylesheet sets an 18 px base, a 3 px focus outline and the blur and thin rules', () => {
  assert.match(css, /font-size:\s*18px/);
  assert.match(css, /outline:\s*3px solid/);
  assert.match(css, /\.is-blurred\s*\{/);
  assert.match(css, /\[data-thin\]\[data-replaced\]\s*\{\s*display:\s*none/);
});

test('no font-size in the stylesheet is below 18 px', () => {
  for (const match of css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) {
    assert.ok(Number(match[1]) >= 18, match[0]);
  }
});
