// Merged-state ceremony (SD-D7, NFR3.24, NFR5.22, AC1.3.3, AC3.6.1, AC3.6.2): the real index.html and
// the real main.js run in a jsdom page inside a CHILD process, so this test process patches no
// globals. The child installs the fake microphone and audio context from test/fakes/audio.mjs on its
// own globalThis before importing main.js, then drives a whole ceremony: a microphone shot, then
// Simulate Shot to the result, then Start over.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MAIN = new URL('../public/js/main.js', import.meta.url);
const FAKES = new URL('./fakes/audio.mjs', import.meta.url);
const FIXTURES = new URL('./helpers/audio-fixtures.mjs', import.meta.url);

const CHILD = `
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';
const { createFakeMediaDevices, createFakeAudioContext } = await import(process.env.FAKES_URL);
const { singleShot, blocks } = await import(process.env.FIXTURES_URL);

const dom = new JSDOM(readFileSync('public/index.html', 'utf8'), {
  pretendToBeVisual: true,
  virtualConsole: new VirtualConsole(), // jsdom has no canvas; its notice is not wanted
});
const { document, window } = dom.window;
const media = createFakeMediaDevices();
const AudioContext = createFakeAudioContext({ media });
Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: media }, configurable: true });
globalThis.AudioContext = AudioContext;
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.DOMParser = window.DOMParser;
globalThis.document = document;
globalThis.window = window;
await import(process.env.MAIN_URL);

const $ = (id) => document.getElementById(id);
const wait = async (test) => {
  for (let i = 0; i < 1000 && !test(); i++) await new Promise((r) => setTimeout(r, 10));
};
const snapshot = () => ({
  seedWords: [...$('seed-grid').children].map((li) => li.textContent.trim()),
  seedGridChildren: $('seed-grid').children.length,
  address: $('address-text').textContent.trim(),
  qrNodes: document.querySelectorAll('[data-slot="result.qr"] *').length,
  dice: [...document.querySelectorAll('.die')].map((d) => d.textContent),
  audit: document.querySelector('[data-slot="result.audit"]').textContent.trim(),
  micStatus: document.querySelector('[data-testid="mic-status"]').textContent,
  micButtonHidden: document.querySelector('[data-testid="enable-mic"]').hidden,
  liveHidden: document.querySelector('.mic-live').hidden,
  body: document.body.textContent,
  html: document.body.innerHTML,
});

// the microphone is enabled, then the ceremony starts, then one real shot is heard
document.querySelector('[data-testid="enable-mic"]').click();
await wait(() => media.tracks.length > 0 && !document.querySelector('.mic-live').hidden);
const micOn = {
  status: document.querySelector('[data-testid="mic-status"]').textContent,
  tracks: media.tracks.length,
  stoppedBeforeResult: media.tracks.filter((t) => t.stopped).length,
};
$('start-button').click();
const context = AudioContext.instances.at(-1);
for (const block of blocks(singleShot(), 256)) context.feed(block);
await wait(() => $('tray-heading').textContent === 'Shot 01 / 12');
const micShots = $('tray-heading').textContent;
for (let i = 0; i < 11; i++) $('simulate-tray-button').click();
await wait(() => !$('result').hidden);
const resultSnapshot = snapshot();
const atResult = {
  resultShown: !$('result').hidden,
  tracks: media.tracks.length,
  stopped: media.tracks.filter((t) => t.stopped).length,
  violations: AudioContext.violations,
  contextClosed: context.closed,
  micStatus: resultSnapshot.micStatus,
};

$('start-over-result-button').click();
await new Promise((r) => setTimeout(r, 50));
const afterSnapshot = snapshot();
const afterStartOver = {
  tracks: media.tracks.length,
  stopped: media.tracks.filter((t) => t.stopped).length,
  violations: AudioContext.violations,
  setupShown: !$('setup').hidden,
  resultHidden: $('result').hidden,
};
process.stdout.write(JSON.stringify({ micOn, micShots, atResult, afterStartOver, resultSnapshot, afterSnapshot }));
process.exit(0);
`;

let out;

before(() => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', CHILD], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 60000,
    env: {
      ...process.env,
      MAIN_URL: MAIN.href,
      FAKES_URL: FAKES.href,
      FIXTURES_URL: FIXTURES.href,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  out = JSON.parse(result.stdout);
});

test('the microphone path is real: the fake is enabled, one track is open, and the page says so', () => {
  assert.equal(out.micOn.status, 'Microphone on');
  assert.equal(out.micOn.tracks, 1);
  assert.equal(out.micOn.stoppedBeforeResult, 0);
});

test('a heard shot counts toward the ceremony before Simulate Shot finishes it', () => {
  assert.match(out.micShots, /^Shot 01 \/ 12$/);
});

test('AC1.3.3: at the result every fake track is stopped, the context is closed in order', () => {
  assert.equal(out.atResult.resultShown, true);
  assert.equal(out.atResult.tracks, 1);
  assert.equal(out.atResult.stopped, out.atResult.tracks);
  assert.deepEqual(out.atResult.violations, []);
  assert.equal(out.atResult.contextClosed, true);
  assert.equal(out.atResult.micStatus, 'Microphone off');
});

test('the result holds a 12-word phrase, an address, a QR drawing, five dice and the audit', () => {
  const r = out.resultSnapshot;
  assert.equal(r.seedWords.length, 12);
  assert.ok(r.seedWords.every((word) => /\w/.test(word)));
  assert.match(r.address, /^bc1q[0-9a-z]{38}$/);
  assert.ok(r.qrNodes > 0, 'a QR drawing is in the page');
  assert.equal(r.dice.length, 5);
  assert.ok(r.dice.every((d) => /^[1-6]$/.test(d)));
  assert.match(r.audit, /Shots: 12/);
  assert.match(
    r.audit,
    /Shot 1: realShot 2: SIMULATED/,
    'the first shot was heard, the rest simulated',
  );
  assert.match(r.audit, /[0-9a-f]{64}/);
});

test('AC3.6.2: after Start over the tracks are stopped and the microphone indicator is off', () => {
  const a = out.afterStartOver;
  assert.equal(a.tracks, 1, 'no new microphone was opened');
  assert.equal(a.stopped, a.tracks);
  assert.deepEqual(a.violations, []);
  assert.equal(out.afterSnapshot.micStatus, 'Microphone off');
  assert.equal(out.afterSnapshot.liveHidden, true);
  assert.equal(out.afterSnapshot.micButtonHidden, false, 'Enable microphone is offered again');
});

test('AC3.6.1: after Start over no seed word, address, QR cell, die value or audit text is left', () => {
  const r = out.resultSnapshot;
  const a = out.afterSnapshot;
  assert.equal(out.afterStartOver.setupShown, true);
  assert.equal(out.afterStartOver.resultHidden, true);
  assert.equal(a.seedGridChildren, 0);
  assert.equal(a.address, '');
  assert.equal(a.qrNodes, 0);
  assert.ok(
    a.dice.every((d) => !/^[1-6]$/.test(d)),
    `dice are blank: ${a.dice}`,
  );
  assert.doesNotMatch(
    a.audit,
    /Shots:|Shot \d+:|Pool digest|[0-9a-f]{64}/,
    'the audit body is empty',
  );
  assert.ok(!a.html.includes(r.address), 'the address is nowhere in the markup');
  assert.ok(!a.body.includes(r.seedWords.join(' ')), 'the phrase is nowhere in the page text');
  const digest = r.audit.match(/[0-9a-f]{64}/)[0];
  assert.ok(!a.html.includes(digest), 'the pool digest is nowhere in the markup');
});
