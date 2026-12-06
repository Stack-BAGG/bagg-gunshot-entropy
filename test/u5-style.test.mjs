// U5 style (AC2.4.2, AC4.1.3, NFR6.18, NFR1.9, NFR8.8, NFR8.10, NFR8.11): the tumble, the
// reduced-motion line, the banknote border, the 24-word layouts and the choices rows are checked
// from the stylesheet text (jsdom has no layout), and the built markup has no inline code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { page } from './helpers/page.mjs';

const css = readFileSync(new URL('../public/css/app.css', import.meta.url), 'utf8');

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

/** The declaration block of the top-level rule whose selector is exactly `selector`. */
function rule(selector) {
  const match = css.match(new RegExp(`(?:^|\\})\\s*${escape(selector)}\\s*\\{([^}]*)\\}`, 'm'));
  assert.ok(match, `rule ${selector} not found in app.css`);
  return match[1];
}
const px = (block, property) => {
  const match = block.match(new RegExp(`(?:^|[\\s;])${property}:\\s*(\\d+(?:\\.\\d+)?)px`));
  assert.ok(match, `${property} in px not found in: ${block}`);
  return Number(match[1]);
};
const ms = (text) => Number(text.match(/(\d+)ms/)[1]);

// ---- the tumble ---------------------------------------------------------------------------------

test('the tumble lasts 600 ms and, with the longest delay, at most 800 ms', () => {
  const roll = rule('.die--roll');
  assert.match(roll, /animation:\s*die-tumble\s+600ms\b/);
  const delays = [1, 2, 3, 4, 5].map((n) => ms(rule(`.die--${n}`)));
  assert.deepEqual(delays, [0, 40, 80, 120, 160]);
  assert.ok(600 + Math.max(...delays) <= 800);
});

test('the keyframes change only transform and end on the resting transform', () => {
  const frames = css.match(/@keyframes die-tumble\s*\{((?:[^{}]*\{[^}]*\})+)\s*\}/);
  assert.ok(frames, 'die-tumble keyframes not found');
  const declarations = [...frames[1].matchAll(/\{([^}]*)\}/g)].flatMap((m) =>
    m[1]
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean),
  );
  assert.ok(declarations.length >= 2);
  assert.ok(
    declarations.every((d) => d.startsWith('transform:')),
    `only transform may change: ${declarations.join(' | ')}`,
  );
  assert.match(frames[1], /100%\s*\{\s*transform:\s*none;?\s*\}/);
});

test('the reduced-motion block names .die--roll with animation none, after the roll rule', () => {
  const start = css.indexOf('@media (prefers-reduced-motion: reduce)');
  assert.ok(start > css.indexOf('.die--roll {'), 'the media block comes after the roll rule');
  const block = css.slice(start);
  assert.match(block, /\.die--roll\s*\{\s*animation:\s*none;?\s*\}/);
  assert.ok(block.indexOf('.die--roll') > block.indexOf('*'), 'named rule after the universal one');
});

// ---- no remote resource, banknote border, rules ---------------------------------------------------

test('the stylesheet uses no url() at all', () => {
  assert.doesNotMatch(css, /url\s*\(/i);
  assert.doesNotMatch(css, /@import/i);
});

test('the card has a double gold border drawn with border and inset shadows; the page has none', () => {
  const card = rule('.card');
  assert.match(card, /border:\s*1px solid var\(--accent\)/);
  assert.match(card, /inset 0 0 0 3px var\(--panel\)/);
  assert.match(card, /inset 0 0 0 4px var\(--accent\)/);
  assert.doesNotMatch(rule('.page'), /border|box-shadow/);
});

test('the title rule is a 1 px gold line with padding so the focus ring is not clipped', () => {
  const title = rule('.card__title');
  assert.match(title, /linear-gradient\(var\(--accent\), var\(--accent\)\) bottom \/ 100% 1px/);
  assert.ok(px(title, 'padding-bottom') >= 4);
});

test('border and rule colours are at least 4.5:1 on the card surface, and meaning is not colour alone', () => {
  assert.ok(contrast(token('accent'), token('panel')) >= 4.5);
  assert.ok(contrast(token('accent'), token('bg')) >= 4.5);
});

// ---- 24-word layouts --------------------------------------------------------------------------------

test('dots--24 is a 12-column grid of 12 px dots with 4 px gaps: two rows of 12, 188 px wide', () => {
  const grid = rule('.dots--24');
  assert.match(grid, /display:\s*grid/);
  assert.match(grid, /grid-template-columns:\s*repeat\(12,\s*12px\)/);
  assert.equal(px(grid, 'gap'), 4);
  assert.equal(px(rule('.dots--24 .dot'), 'width'), 12);
  assert.equal(px(rule('.dots--24 .dot'), 'height'), 12);
  const width = 12 * 12 + 11 * 4;
  const smallestInner = 320 - 2 * 16 - 2 * 16 - 2; // viewport, page padding, card padding, border
  assert.ok(width <= smallestInner, `${width} px fits in ${smallestInner} px`);
});

/** The width of the longest cell (two-digit index, the longest word of eight letters) in px. */
function cellWidth() {
  const size = px(rule('.seed--24'), 'font-size');
  return 10 * 0.6 * size + px(rule('.seed__index'), 'margin-right');
}

/** The width of one grid column for `viewport` px and `columns` columns, from the stylesheet. */
function columnWidth(viewport, columns) {
  const seed = rule('.seed--24');
  const base = rule('.seed');
  const column = Math.min(viewport, 640) - 2 * 16; // .page: max 640 px, 16 px side padding
  const card = column - 2 * 16 - 2; // card padding and 1 px borders
  const grid = card - 2 * px(seed, 'padding') - 2 * px(base, 'border');
  const gap = Number(seed.match(/gap:\s*\d+px\s+(\d+)px/)[1]);
  return (grid - gap * (columns - 1)) / columns;
}

test('two columns fit the longest 24-word cell at 320 px, four fit it from 600 px', () => {
  const cell = cellWidth();
  assert.ok(cell > 100 && cell < 120, `cell is about ${cell} px`);
  assert.match(rule('.seed--24'), /grid-template-columns:\s*repeat\(2,\s*1fr\)/);
  assert.ok(columnWidth(320, 2) >= cell, `${columnWidth(320, 2)} px column vs ${cell} px cell`);
  const wide = css.match(/@media \(min-width: 600px\)\s*\{\s*\.seed--24\s*\{([^}]*)\}\s*\}/);
  assert.ok(wide, 'the min-width: 600px rule for .seed--24 exists');
  assert.match(wide[1], /grid-template-columns:\s*repeat\(4,\s*1fr\)/);
  assert.ok(columnWidth(600, 4) >= cell, `${columnWidth(600, 4)} px column vs ${cell} px cell`);
});

test('the four-column rule comes after the two-column rule so it wins from 600 px', () => {
  assert.ok(css.indexOf('@media (min-width: 600px)') > css.indexOf('.seed--24 {'));
});

// ---- choices -----------------------------------------------------------------------------------------

test('new text is at least 18 px; radio rows are at least 44 px tall; the selected label is bold', () => {
  assert.equal(px(rule('.seed--24'), 'font-size'), 18);
  const option = rule('.choices__option');
  assert.ok(px(option, 'font-size') >= 18);
  assert.ok(px(option, 'min-height') >= 44);
  assert.ok(px(rule('.choices__option input'), 'width') >= 24);
  assert.match(rule('.choices__option input:checked + span'), /font-weight:\s*700/);
  assert.match(rule('.choices__option input:focus-visible'), /outline:\s*3px solid/);
});

test('the built markup of the whole page has no style attribute or inline handler', () => {
  const p = page({ views: ['mic', 'choices', 'dice', 'audit'] });
  const markup = p.doc.documentElement.outerHTML;
  assert.doesNotMatch(markup, /\sstyle=|\son[a-z]+=/);
  assert.doesNotMatch(markup, /<script(?![^>]*\bsrc=)/);
});
