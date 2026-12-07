// U5 fallback and privacy (NFR8.12, NFR3.21, NFR3.23, NFR6.19, NFR10.9): the choices view and the
// tumble are slippable. main.js is run for real in a child process with a jsdom page whose choices
// slot is missing (so the choices view throws at init): Start still begins a 12-shot Live Range
// ceremony and the dice show their values. A 24-word ceremony repeats the U4 privacy checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { untilState } from './helpers.mjs';
import { page } from './helpers/page.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MAIN = new URL('../public/js/main.js', import.meta.url);

const CHILD = `
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), { pretendToBeVisual: true });
const { document, window } = dom.window;
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window); // the paint wait
if (process.env.SCENARIO === 'choices-throws') {
  document.querySelector('[data-slot="setup.options"]').remove();
}
globalThis.document = document;
globalThis.window = window;
let failed = null;
try { await import(process.env.MAIN_URL); } catch (error) { failed = String(error.message); }
const $ = (id) => document.getElementById(id);
const radios = document.querySelectorAll('input[type="radio"]').length;
document.getElementById('start-button').click();
const heading = $('tray-heading').textContent;
for (let i = 0; i < 12; i++) $('simulate-tray-button').click();
for (let i = 0; i < 1000 && $('result').hidden; i++) await new Promise((r) => setTimeout(r, 10));
const dice = [...document.querySelectorAll('.die')];
const out = {
  failed,
  radios,
  heading,
  resultShown: !$('result').hidden,
  words: $('seed-grid').children.length,
  diceValues: dice.map((d) => d.textContent),
  rolling: dice.filter((d) => d.classList.contains('die--roll')).length,
};
for (const d of dice) d.classList.remove('die--roll');
out.valuesWithoutClass = dice.map((d) => d.textContent);
process.stdout.write(JSON.stringify(out));
`;

function runMain(scenario) {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', CHILD], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, SCENARIO: scenario, MAIN_URL: MAIN.href },
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('on a normal page the choices exist and a default ceremony gives 12 words', () => {
  const out = runMain('normal');
  assert.equal(out.failed, null);
  assert.equal(out.radios, 4);
  assert.equal(out.heading, 'Shot 00 / 12');
  assert.equal(out.resultShown, true);
  assert.equal(out.words, 12);
});

test('when the choices view throws at init, Start still runs a 12-shot Live Range ceremony', () => {
  const out = runMain('choices-throws');
  assert.equal(out.failed, null, 'the throw is swallowed and nothing is reported');
  assert.equal(out.radios, 0, 'the choices were not drawn');
  assert.equal(out.heading, 'Shot 00 / 12');
  assert.equal(out.resultShown, true);
  assert.equal(out.words, 12);
});

test('the dice values are in the markup, not produced by the tumble class', () => {
  const out = runMain('choices-throws');
  assert.equal(out.diceValues.length, 5);
  assert.ok(out.diceValues.every((v) => /^[1-6]$/.test(v)));
  assert.deepEqual(out.valuesWithoutClass, out.diceValues, 'removing the class changes no value');
});

test('a page with no choices view gives the 12-word Live Range defaults', () => {
  const p = page({ views: [] });
  p.controller.start();
  assert.equal(p.controller.getProgress().required, 12);
  assert.equal(p.$('tray-heading').textContent, 'Shot 00 / 12');
});

// ---- the U4 privacy checks, repeated for a 24-word ceremony (NFR3.23) -------------------------------

async function result24() {
  const p = page({ views: ['mic', 'choices', 'dice', 'audit'] });
  const input = p.doc.querySelector('input[name="words"][value="24"]');
  input.checked = true;
  input.dispatchEvent(new p.dom.window.Event('change', { bubbles: true }));
  p.simulate(24);
  await untilState(p.controller, 'RESULT');
  return p;
}

test('the 24-word result is blurred by default with the warning banner visible', async () => {
  const p = await result24();
  assert.equal(p.$('seed-grid').children.length, 24);
  assert.ok(p.$('seed-grid').classList.contains('is-blurred'));
  assert.equal(p.$('seed-grid').getAttribute('aria-hidden'), 'true');
  assert.equal(p.$('warning-banner').closest('[hidden]'), null, 'the banner is visible');
  assert.match(p.$('warning-banner').textContent, /camera\/bounty demo warning/);
});

test('Reveal shows the 24 words, hiding the page re-blurs them, Start over wipes them', async () => {
  const p = await result24();
  p.$('reveal-button').click();
  assert.equal(p.$('seed-grid').classList.contains('is-blurred'), false);
  p.controller.pause();
  assert.ok(p.$('seed-grid').classList.contains('is-blurred'), 're-blurred on hide');
  const words = [...p.controller.getMnemonic()];
  p.controller.startOver();
  assert.equal(p.$('seed-grid').children.length, 0);
  for (const word of new Set(words)) {
    assert.ok(!new RegExp(`\\b${word}\\b`, 'i').test(p.$('seed-grid').textContent), word);
  }
  assert.equal(p.doc.querySelector('input[name="words"][value="12"]').checked, true);
});
