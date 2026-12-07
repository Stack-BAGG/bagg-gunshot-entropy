// Microphone region style (NFR8.4, AC1.5.1, AC1.5.3): every text rule is at least 18 px and 7:1 on
// both surfaces, canvases are sized by classes (not by style attributes), and drawing colours are
// custom properties that pass 4.5:1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createSlots } from '../public/js/ui/slots.js';
import { init } from '../public/js/ui/mic-view.js';
import { createAudioRig } from './fakes/audio.mjs';

const css = readFileSync(new URL('../public/css/app.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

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

const TEXT_RULES = ['.mic-status', '.mic-chip', '.mic-readout', '.mic-heard'];

test('every microphone text rule sets a colour from a token that is 7:1 on the page and the panel', () => {
  for (const selector of TEXT_RULES) {
    const color = rule(selector).match(/color:\s*var\(--([a-z-]+)\)/);
    assert.ok(color, `${selector} takes its colour from a custom property`);
    for (const surface of [token('bg'), token('panel')]) {
      const ratio = contrast(token(color[1]), surface);
      assert.ok(ratio >= 7, `${selector} (--${color[1]}): ${ratio.toFixed(2)}:1`);
    }
  }
});

test('microphone text is at least 18 px', () => {
  for (const selector of ['.mic-status', '.mic-readout', '.mic-heard']) {
    const size = rule(selector).match(/font-size:\s*(\d+)px/);
    assert.ok(size, `${selector} sets its size in px`);
    assert.ok(Number(size[1]) >= 18, selector);
  }
  // the chip and its words inherit the 18 px page base, which contrast.test.mjs already pins
  assert.doesNotMatch(rule('.mic-chip'), /font-size/);
});

test('the chip carries its meaning in words with an alert border, not colour alone', () => {
  assert.match(rule('.mic-chip'), /border:\s*2px solid var\(--alert\)/);
  const alertOnPanel = contrast(token('alert'), token('panel'));
  assert.ok(alertOnPanel >= 4.5, 'the border itself is a visible non-text edge');
});

test('canvases are sized by the mic-canvas classes and hold drawing colours from custom properties', () => {
  assert.match(rule('.mic-canvas'), /width:\s*100%/);
  assert.match(rule('.mic-canvas--wave'), /height:\s*\d+px/);
  assert.match(rule('.mic-canvas--meter'), /height:\s*\d+px/);
  // the colours the view reads: bg, text, accent, alert, each at least 4.5:1 on the canvas background
  for (const name of ['text', 'accent', 'alert']) {
    assert.ok(contrast(token(name), token('bg')) >= 4.5, `--${name} on the canvas background`);
  }
});

test('the slider and the status line have a visible focus outline of 3 px', () => {
  assert.match(rule('.mic-slider:focus-visible'), /outline:\s*3px solid/);
  assert.match(rule('.mic-status:focus-visible'), /outline:\s*3px solid/);
  assert.match(rule('.mic-slider'), /min-height:\s*48px/);
});

test('the built region has no style attribute and no canvas size outside the class and the backing attributes', () => {
  const doc = new JSDOM(html).window.document;
  const rig = createAudioRig();
  init({
    controller: { registerStop() {}, registerWipe() {}, reportSourceError() {} },
    slots: createSlots({ root: doc }),
    deps: { ...rig.deps, document: doc },
  });
  const slot = doc.querySelector('[data-slot="setup.mic"]');
  assert.equal(slot.querySelectorAll('[style]').length, 0);
  for (const canvas of slot.querySelectorAll('canvas')) {
    assert.match(canvas.className, /^mic-canvas mic-canvas--(wave|meter)$/);
    assert.ok(
      Number(canvas.getAttribute('width')) > 0 && Number(canvas.getAttribute('height')) > 0,
    );
  }
});
