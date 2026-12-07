// Page entry (AC2.6.5, NFR3.19, NFR3.20, NFR6.15): main.js is run for real in a child process with
// a jsdom page, so this test never patches its own globalThis. A Unit that throws must not block
// the next; the privacy guard is not isolated, so a failure there stops startup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripJsComments } from '../scripts/zero-network-scan.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MAIN = new URL('../public/js/main.js', import.meta.url);
const source = stripJsComments(readFileSync(MAIN, 'utf8'));

const CHILD = `
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
const html = readFileSync('public/index.html', 'utf8');
const dom = new JSDOM(html);
const { document, window } = dom.window;
const scenario = process.env.SCENARIO;
if (scenario === 'no-dice-slot') document.querySelector('[data-slot="tray.dice"]').remove();
if (scenario === 'guard-throws') {
  document.addEventListener = () => { throw new Error('listener refused'); };
}
globalThis.document = document;
globalThis.window = window;
let failed = null;
try { await import(process.env.MAIN_URL); } catch (error) { failed = String(error.message); }
const out = {
  failed,
  diceTiles: document.querySelectorAll('[data-slot="tray.dice"] .die').length,
  auditPanels: document.querySelectorAll('[data-slot="result.audit"] details').length,
  micButton: document.querySelectorAll('[data-slot="setup.mic"] button').length,
};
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

test('on a normal page every view starts: mic, dice and audit are all built', () => {
  const out = runMain('normal');
  assert.equal(out.failed, null);
  assert.equal(out.micButton, 1);
  assert.equal(out.diceTiles, 5);
  assert.equal(out.auditPanels, 1);
});

test('a Unit that throws at init does not block the next, and nothing is reported', () => {
  // the dice slot is missing, so the dice Unit throws; the audit Unit after it still starts
  const out = runMain('no-dice-slot');
  assert.equal(out.failed, null, 'the throw is swallowed');
  assert.equal(out.diceTiles, 0);
  assert.equal(out.micButton, 1, 'the Unit before it started');
  assert.equal(out.auditPanels, 1, 'the Unit after it started');
});

test('a failure of the privacy guard is not swallowed and stops startup before any Unit', () => {
  const out = runMain('guard-throws');
  assert.equal(out.failed, 'listener refused');
  assert.equal(out.micButton, 0);
  assert.equal(out.diceTiles, 0);
  assert.equal(out.auditPanels, 0);
});

test('main.js holds no visibility listeners of its own; the guard is the one place', () => {
  assert.doesNotMatch(source, /addEventListener/);
  assert.doesNotMatch(source, /visibilitychange|pagehide/);
  assert.match(source, /startVisibilityWatch\(/);
});

test('the guard is started before the Unit loop and outside any try; each Unit init is inside one', () => {
  const guardAt = source.indexOf('startVisibilityWatch((');
  const loopAt = source.indexOf('for (const unitInit of unitInits)');
  assert.ok(guardAt > 0 && loopAt > guardAt, 'guard first');
  const tryAt = source.indexOf('try {');
  assert.ok(tryAt > loopAt, 'the first try comes after the guard call and inside the loop');
  assert.match(source, /try \{\s*unitInit\(\{ controller, slots \}\);\s*\} catch \{/);
  assert.doesNotMatch(source, /console/);
});
