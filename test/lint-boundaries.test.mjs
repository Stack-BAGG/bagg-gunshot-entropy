// Lint boundaries for U2 (NFR3.9, NFR9.3, NFR10.6, NFR2.4): the rules are only worth having if a
// sample that breaks them fails, so each rule has a negative sample here, and the real files pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ESLint } from 'eslint';

const eslint = new ESLint({ cwd: new URL('..', import.meta.url).pathname });

async function ruleIds(code, filePath) {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.map((m) => m.ruleId);
}

const ENCODER = 'public/js/encoding/sample.js';
const VIEW = 'public/js/ui/qr-view.js';

test('the real encoder and view pass the whole lint configuration', async () => {
  const results = await eslint.lintFiles([
    'public/js/encoding/qr.js',
    'public/js/ui/qr-view.js',
    'public/js/units.js',
  ]);
  for (const result of results) {
    assert.deepEqual(result.messages, [], result.filePath);
  }
});

test('the encoder may import nothing: crypto/, relative and bare imports all fail', async () => {
  for (const source of ['../crypto/bech32.js', './helper.js', '../ui/qr-view.js', 'node:fs']) {
    const ids = await ruleIds(`import x from '${source}';\nexport default x;\n`, ENCODER);
    assert.ok(ids.includes('no-restricted-imports'), `import of ${source}`);
  }
});

test('the view may not import crypto/ or sim/', async () => {
  for (const source of ['../crypto/pool.js', '../sim/simulator.js']) {
    const ids = await ruleIds(`import x from '${source}';\nexport default x;\n`, VIEW);
    assert.ok(ids.includes('no-restricted-imports'), `import of ${source}`);
  }
  const allowed = await ruleIds(
    `import { encodeQr } from '../encoding/qr.js';\nexport default encodeQr;\n`,
    VIEW,
  );
  assert.ok(!allowed.includes('no-restricted-imports'), 'the encoder import is allowed');
});

test('assigning or reading innerHTML or outerHTML in the view fails', async () => {
  const assign = await ruleIds(`export const f = (el) => { el.innerHTML = 'x'; };\n`, VIEW);
  assert.ok(assign.includes('no-restricted-properties'), 'innerHTML assignment');
  const outer = await ruleIds(`export const f = (el) => el.outerHTML;\n`, VIEW);
  assert.ok(outer.includes('no-restricted-properties'), 'outerHTML read');
});

test('Math.random fails in the encoder and in the view', async () => {
  for (const path of [ENCODER, VIEW]) {
    const ids = await ruleIds(`export const f = () => Math.random();\n`, path);
    assert.ok(ids.includes('no-restricted-properties'), path);
  }
});

// ---- U3: the audio edge and the microphone view (NFR3.15, NFR10.7, NFR2.5) ------------------

const AUDIO = 'public/js/audio/sample.js';
const DETECTOR = 'public/js/audio/detector.js';
const MIC_VIEW = 'public/js/ui/mic-view.js';

test('the real audio files, the microphone view and the unit list pass the whole configuration', async () => {
  const results = await eslint.lintFiles([
    'public/js/audio/detector.js',
    'public/js/audio/capture.js',
    'public/js/ui/mic-view.js',
    'public/js/units.js',
    'public/js/controller.js',
    'scripts/check-file-coverage.mjs',
  ]);
  assert.equal(results.length, 6);
  for (const result of results) {
    assert.deepEqual(result.messages, [], result.filePath);
  }
});

test('audio/ may import only its own folder: crypto/, the controller, views and packages all fail', async () => {
  for (const source of [
    '../crypto/pool.js',
    '../controller.js',
    '../ui/slots.js',
    '../sim/simulator.js',
    '../../vendor/x.js',
    'node:fs',
    'lodash',
  ]) {
    const ids = await ruleIds(`import x from '${source}';\nexport default x;\n`, AUDIO);
    assert.ok(ids.includes('no-restricted-imports'), `import of ${source}`);
  }
  const own = await ruleIds(`import { x } from './detector.js';\nexport default x;\n`, AUDIO);
  assert.ok(!own.includes('no-restricted-imports'), 'a file in the same folder is allowed');
});

test('the detector imports nothing at all, not even a sibling', async () => {
  for (const source of ['./capture.js', '../crypto/pool.js']) {
    const ids = await ruleIds(`import x from '${source}';\nexport default x;\n`, DETECTOR);
    assert.ok(ids.includes('no-restricted-imports'), `import of ${source}`);
  }
});

test('console and Math.random fail in audio/', async () => {
  const consoleIds = await ruleIds(`export const f = () => console.log(1);\n`, AUDIO);
  assert.ok(consoleIds.includes('no-console'));
  const randomIds = await ruleIds(`export const f = () => Math.random();\n`, AUDIO);
  assert.ok(randomIds.includes('no-restricted-properties'));
});

test('the Web Audio globals are known in audio/, and an unknown global still fails', async () => {
  const known = await ruleIds(
    `export const f = () => [AudioContext, MediaStream, MediaStreamTrack, Float32Array];\n`,
    AUDIO,
  );
  assert.deepEqual(known, []);
  const unknown = await ruleIds(`export const f = () => OfflineAudioContext;\n`, AUDIO);
  assert.ok(unknown.includes('no-undef'));
});

test('the microphone view may import only audio/capture.js and slots.js', async () => {
  for (const source of [
    '../crypto/pool.js',
    '../sim/simulator.js',
    '../controller.js',
    '../audio/detector.js',
    '../encoding/qr.js',
    './qr-view.js',
  ]) {
    const ids = await ruleIds(`import x from '${source}';\nexport default x;\n`, MIC_VIEW);
    assert.ok(ids.includes('no-restricted-imports'), `import of ${source}`);
  }
  for (const source of ['../audio/capture.js', './slots.js']) {
    const ids = await ruleIds(`import x from '${source}';\nexport default x;\n`, MIC_VIEW);
    assert.ok(!ids.includes('no-restricted-imports'), `import of ${source}`);
  }
});

test('innerHTML, outerHTML and Math.random fail in the microphone view', async () => {
  const assign = await ruleIds(`export const f = (el) => { el.innerHTML = 'x'; };\n`, MIC_VIEW);
  assert.ok(assign.includes('no-restricted-properties'), 'innerHTML assignment');
  const outer = await ruleIds(`export const f = (el) => el.outerHTML;\n`, MIC_VIEW);
  assert.ok(outer.includes('no-restricted-properties'), 'outerHTML read');
  const random = await ruleIds(`export const f = () => Math.random();\n`, MIC_VIEW);
  assert.ok(random.includes('no-restricted-properties'), 'Math.random');
  const consoleIds = await ruleIds(`export const f = () => console.log(1);\n`, MIC_VIEW);
  assert.ok(consoleIds.includes('no-console'));
});

test('the broader bans still apply to the encoder (console, network globals)', async () => {
  const consoleIds = await ruleIds(`export const f = () => console.log(1);\n`, ENCODER);
  assert.ok(consoleIds.includes('no-console'));
  const fetchIds = await ruleIds(`export const f = () => fetch('x');\n`, ENCODER);
  assert.ok(fetchIds.includes('no-restricted-globals'));
});

// ---- U4: the dice and audit views and the privacy guard (NFR10.8, NFR3.20, NFR12.6) ---------

const U4_VIEWS = [
  'public/js/ui/dice-view.js',
  'public/js/ui/audit-view.js',
  'public/js/ui/privacy-guard.js',
];
const GUARD = 'public/js/ui/privacy-guard.js';

test('the real U4 files, the tray, main.js and the unit list pass the whole configuration', async () => {
  const results = await eslint.lintFiles([
    ...U4_VIEWS,
    'public/js/ui/tray-view.js',
    'public/js/main.js',
    'public/js/units.js',
  ]);
  assert.equal(results.length, 6);
  for (const result of results) {
    assert.deepEqual(result.messages, [], result.filePath);
  }
});

test('innerHTML and outerHTML assignments fail in each U4 file', async () => {
  for (const path of U4_VIEWS) {
    const assign = await ruleIds(`export const f = (el) => { el.innerHTML = 'x'; };\n`, path);
    assert.ok(assign.includes('no-restricted-properties'), `${path} innerHTML`);
    const outer = await ruleIds(`export const f = (el) => { el.outerHTML = 'x'; };\n`, path);
    assert.ok(outer.includes('no-restricted-properties'), `${path} outerHTML`);
  }
});

test('Math.random and console fail in each U4 file', async () => {
  for (const path of U4_VIEWS) {
    const random = await ruleIds(`export const f = () => Math.random();\n`, path);
    assert.ok(random.includes('no-restricted-properties'), `${path} Math.random`);
    const consoleIds = await ruleIds(`export const f = () => console.log(1);\n`, path);
    assert.ok(consoleIds.includes('no-console'), `${path} console`);
  }
});

test('privacy-guard.js imports nothing: a view, the controller and a package all fail', async () => {
  for (const source of ['./slots.js', '../controller.js', '../crypto/pool.js', 'node:fs']) {
    const ids = await ruleIds(`import x from '${source}';\nexport default x;\n`, GUARD);
    assert.ok(ids.includes('no-restricted-imports'), `import of ${source}`);
  }
});

// ---- U5: the choices view (NFR3.21, NFR10.9) -----------------------------------------------------

const CHOICES = 'public/js/ui/choices-view.js';

test('the real choices view, the dice view, the tray and the unit list pass the whole configuration', async () => {
  const results = await eslint.lintFiles([
    CHOICES,
    'public/js/ui/dice-view.js',
    'public/js/ui/tray-view.js',
    'public/js/units.js',
    'scripts/check-file-coverage.mjs',
    'eslint.config.js',
  ]);
  assert.equal(results.length, 6);
  for (const result of results) {
    assert.deepEqual(result.messages, [], result.filePath);
  }
});

test('choices-view.js imports nothing: slots, the controller, crypto/ and a package all fail', async () => {
  for (const source of ['./slots.js', '../controller.js', '../crypto/pool.js', 'node:fs']) {
    const ids = await ruleIds(`import x from '${source}';\nexport default x;\n`, CHOICES);
    assert.ok(ids.includes('no-restricted-imports'), `import of ${source}`);
  }
});

test('innerHTML, outerHTML, Math.random and console fail in choices-view.js', async () => {
  const assign = await ruleIds(`export const f = (el) => { el.innerHTML = 'x'; };\n`, CHOICES);
  assert.ok(assign.includes('no-restricted-properties'), 'innerHTML assignment');
  const outer = await ruleIds(`export const f = (el) => { el.outerHTML = 'x'; };\n`, CHOICES);
  assert.ok(outer.includes('no-restricted-properties'), 'outerHTML assignment');
  const random = await ruleIds(`export const f = () => Math.random();\n`, CHOICES);
  assert.ok(random.includes('no-restricted-properties'), 'Math.random');
  const consoleIds = await ruleIds(`export const f = () => console.log(1);\n`, CHOICES);
  assert.ok(consoleIds.includes('no-console'));
});

test('the dice and audit views keep the view layering: crypto/ and sim/ imports fail', async () => {
  for (const path of ['public/js/ui/dice-view.js', 'public/js/ui/audit-view.js']) {
    for (const source of ['../crypto/pool.js', '../sim/simulator.js']) {
      const ids = await ruleIds(`import x from '${source}';\nexport default x;\n`, path);
      assert.ok(ids.includes('no-restricted-imports'), `${path} imports ${source}`);
    }
  }
});
