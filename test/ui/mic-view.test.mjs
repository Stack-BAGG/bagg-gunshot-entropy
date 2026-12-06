// MicView (AC1.2.1 to AC1.2.3, AC1.3.2, AC1.3.3, AC1.3.5, AC1.4.1 to AC1.4.4, NFR8.4, NFR10.7):
// jsdom with the real slots and controller, the audio fakes, and a recording stand-in for the
// canvas 2D context (jsdom has none).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';
import { createSlots } from '../../public/js/ui/slots.js';
import { init } from '../../public/js/ui/mic-view.js';
import { stopCapture } from '../../public/js/audio/capture.js';
import { SOURCE_ERROR_MESSAGES } from '../../public/js/controller.js';
import { createAudioRig } from '../fakes/audio.mjs';
import { singleShot } from '../helpers/audio-fixtures.mjs';
import { makeController, untilState } from '../helpers.mjs';

const html = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
const tick = () => new Promise((resolve) => setImmediate(resolve));
const MINUS = '−';

afterEach(() => stopCapture());

/** A canvas 2D stand-in that remembers each fillRect with the fill style in force. */
function fakeGraphics() {
  const g = {
    fillStyle: '',
    rects: [],
    fillRect(x, y, w, h) {
      g.rects.push({ style: g.fillStyle, x, y, w, h });
    },
  };
  return g;
}

function page({
  withCanvas = true,
  rig: rigOptions,
  deps: extraDeps = {},
  controllerOptions,
} = {}) {
  const dom = new JSDOM(html, { virtualConsole: new VirtualConsole() });
  const doc = dom.window.document;
  const graphics = new Map();
  if (withCanvas) {
    dom.window.HTMLCanvasElement.prototype.getContext = function getContext() {
      if (!graphics.has(this)) graphics.set(this, fakeGraphics());
      return graphics.get(this);
    };
  }
  const slots = createSlots({ root: doc });
  const rig = createAudioRig(rigOptions);
  const controller = makeController({ getChoices: slots.getChoices, ...controllerOptions });
  init({ controller, slots, deps: { ...rig.deps, document: doc, ...extraDeps } });
  const $ = (testid) => doc.querySelector(`[data-testid="${testid}"]`);
  const waveRects = () => graphics.get(doc.querySelector('.mic-canvas--wave'))?.rects ?? [];
  const meterRects = () => graphics.get(doc.querySelector('.mic-canvas--meter'))?.rects ?? [];
  const enable = async () => {
    $('enable-mic').click();
    await tick();
  };
  const play = (samples) => {
    for (let i = 0; i < samples.length; i += 256) rig.context.feed(samples.subarray(i, i + 256));
  };
  return { dom, doc, slots, rig, controller, $, enable, play, waveRects, meterRects, graphics };
}

test('the region is built from createElement only: no style attribute, no inline handler, no script', () => {
  const { doc, $ } = page();
  const slot = doc.querySelector('[data-slot="setup.mic"]');
  assert.ok(slot.querySelector('.mic'));
  assert.equal(slot.querySelectorAll('[style]').length, 0);
  assert.equal(slot.querySelectorAll('script').length, 0);
  for (const element of slot.querySelectorAll('*')) {
    for (const attribute of element.getAttributeNames()) {
      assert.ok(!attribute.startsWith('on'), `${element.localName} has ${attribute}`);
    }
  }
  assert.equal($('enable-mic').textContent, 'Enable microphone');
  assert.equal($('mic-status').textContent, 'Microphone off');
  assert.equal(
    slot.querySelector('.mic-live').hidden,
    true,
    'slider and canvases wait for the microphone',
  );
  assert.equal($('mic-chip').hidden, true);
});

test('the markup labels the canvases and the slider (AC1.5.2, AC1.5.3)', () => {
  const { doc } = page();
  const labels = [...doc.querySelectorAll('canvas')].map((c) => [
    c.getAttribute('role'),
    c.getAttribute('aria-label'),
  ]);
  assert.deepEqual(labels, [
    ['img', 'Microphone waveform'],
    ['img', 'Microphone level meter'],
  ]);
  const slider = doc.querySelector('#mic-threshold');
  assert.equal(slider.getAttribute('type'), 'range');
  assert.equal(doc.querySelector('label[for="mic-threshold"]').textContent, 'Sensitivity');
  for (const canvas of doc.querySelectorAll('canvas')) {
    assert.ok(canvas.classList.contains('mic-canvas'), 'sized by the CSS class');
  }
});

test('AC1.3.1: the microphone is not asked for until Enable is tapped', async () => {
  const { rig, enable } = page();
  await tick();
  assert.equal(rig.media.getUserMediaCalls, 0);
  await enable();
  assert.equal(rig.media.getUserMediaCalls, 1);
});

test('Enable shows the status, the slider at -30..-1 with default -12, and the canvases; focus goes to the status', async () => {
  const { doc, $, enable } = page();
  await enable();
  assert.equal($('mic-status').textContent, 'Microphone on');
  assert.equal(doc.activeElement, $('mic-status'));
  assert.equal($('enable-mic').hidden, true);
  assert.equal(doc.querySelector('.mic-live').hidden, false);
  const slider = $('mic-slider');
  assert.equal(slider.getAttribute('min'), '-30');
  assert.equal(slider.getAttribute('max'), '-1');
  assert.equal(slider.getAttribute('step'), '1');
  assert.equal(slider.value, '-12');
  assert.equal(slider.getAttribute('aria-valuetext'), `${MINUS}12 dBFS`);
  assert.equal($('mic-threshold-text').textContent, `Threshold ${MINUS}12 dBFS`);
});

test('AC1.3.2: the chip names each setting still on, with words, and is hidden when none is', async () => {
  const on = page({
    rig: {
      media: {
        settings: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      },
    },
  });
  await on.enable();
  assert.equal(on.$('mic-chip').hidden, false);
  assert.equal(
    on.$('mic-chip').textContent,
    '!Echo cancellation is still on. Noise suppression is still on. Auto gain control is still on',
  );
  assert.equal(on.$('mic-chip').getAttribute('role'), 'status');
  stopCapture();

  const some = page({ rig: { media: { settings: { autoGainControl: true } } } });
  await some.enable();
  assert.ok(some.$('mic-chip').textContent.includes('Auto gain control is still on'));
  assert.ok(!some.$('mic-chip').textContent.includes('Echo'));
  stopCapture();

  const none = page();
  await none.enable();
  assert.equal(none.$('mic-chip').hidden, true);
});

test('AC1.4.1: a refused microphone shows the fixed text and leaves Enable available with focus', async () => {
  const { doc, controller, $, enable } = page({ rig: { media: { failWith: 'NotAllowedError' } } });
  await enable();
  assert.equal(controller.getMessage().text, SOURCE_ERROR_MESSAGES.denied);
  assert.equal($('enable-mic').hidden, false);
  assert.equal($('enable-mic').disabled, false);
  assert.equal(doc.activeElement, $('enable-mic'));
  assert.equal($('mic-status').textContent, 'Microphone off');
  assert.equal(doc.querySelector('.mic-live').hidden, true);
});

test('Enable tapped twice starts once, even while the first request is still open', async () => {
  const { rig, dom, $, enable } = page({ rig: { media: { hold: true } } });
  $('enable-mic').click();
  $('enable-mic').dispatchEvent(new dom.window.Event('click'));
  await tick();
  assert.equal(rig.media.getUserMediaCalls, 1);
  rig.media.grant();
  await tick();
  assert.equal($('mic-status').textContent, 'Microphone on');
  await enable(); // button is hidden now, and a stray call does nothing
  $('enable-mic').dispatchEvent(new dom.window.Event('click'));
  await tick();
  assert.equal(rig.media.getUserMediaCalls, 1);
});

test('AC1.4.2: no input device at page open shows the message and keeps Enable available', async () => {
  const none = page({ rig: { media: { devices: [] } } });
  await tick();
  assert.equal(none.controller.getMessage().text, SOURCE_ERROR_MESSAGES['no-device']);
  assert.equal(none.$('enable-mic').hidden, false);

  const noApi = page({ deps: { mediaDevices: undefined } });
  await tick();
  assert.equal(noApi.controller.getMessage()?.text, SOURCE_ERROR_MESSAGES['no-device']);

  const fine = page();
  await tick();
  assert.equal(fine.controller.getMessage(), null);

  const unknown = page({ rig: { media: { enumerateFails: true } } });
  await tick();
  assert.equal(unknown.controller.getMessage(), null, 'cannot tell: say nothing');
});

test('a successful Enable clears an earlier no-device, denied or lost message', async () => {
  const { controller, enable } = page({ rig: { media: { devices: [] } } });
  await tick();
  assert.ok(controller.getMessage());
  await enable();
  assert.equal(controller.getMessage(), null);
});

test('AC1.2.1: the slider sets the threshold, its readout and the threshold line in one step', async () => {
  const { slots, rig, $, enable, meterRects } = page();
  await enable();
  rig.frames.run();
  const slider = $('mic-slider');
  const lineAt = () =>
    meterRects()
      .filter((r) => r.style === '#c9a24d' && r.w === 3)
      .at(-1).x;
  assert.ok(Math.abs(lineAt() - (((-12 + 60) / 60) * 512 - 1)) < 1e-9, 'default -12');
  const before = meterRects().length;
  slider.value = '-20';
  slider.dispatchEvent(new slider.ownerDocument.defaultView.Event('input'));
  assert.ok(meterRects().length > before, 'the meter was redrawn at once');
  assert.ok(Math.abs(lineAt() - (((-20 + 60) / 60) * 512 - 1)) < 1e-9);
  assert.equal($('mic-threshold-text').textContent, `Threshold ${MINUS}20 dBFS`);
  assert.equal(slider.getAttribute('aria-valuetext'), `${MINUS}20 dBFS`);
  assert.equal(slots.getChoices().thresholdDb, -20);
});

test('AC1.2.3: Live Range stops at -30 and -1; a value past the end is held at the end', async () => {
  const { $, enable } = page();
  await enable();
  const slider = $('mic-slider');
  const fire = (value) => {
    slider.value = value;
    slider.dispatchEvent(new slider.ownerDocument.defaultView.Event('input'));
  };
  fire('0');
  assert.equal(slider.value, '-1');
  fire('-99');
  assert.equal(slider.value, '-30');
  assert.equal($('mic-threshold-text').textContent, `Threshold ${MINUS}30 dBFS`);
});

test('a mode change from another Unit switches the range, resets to the default and keeps the slider in range', async () => {
  const { slots, $, enable } = page();
  await enable();
  const slider = $('mic-slider');
  slots.setChoicesProvider('options', () => ({ mode: 'tap' })); // U5 would do this
  slots.setChoicesProvider('mic', () => ({ mode: 'tap' })); // placed after, as units.js orders them
  slots.notifyChoiceChange();
  assert.equal(slider.getAttribute('min'), '-50');
  assert.equal(slider.getAttribute('max'), '-10');
  assert.equal(slider.value, '-36');
  assert.equal($('mic-threshold-text').textContent, `Threshold ${MINUS}36 dBFS`);
  slots.notifyChoiceChange(); // same mode again: nothing changes
  assert.equal(slider.value, '-36');
  slots.setChoicesProvider('options', () => ({ mode: 'nonsense' }));
  slots.setChoicesProvider('mic', () => ({ mode: 'nonsense' }));
  slots.notifyChoiceChange();
  assert.equal(slider.getAttribute('min'), '-50', 'an unknown mode is ignored');
});

test('the choices part reports the mode, the threshold and whether the microphone is on', async () => {
  const { slots, enable } = page();
  assert.deepEqual(
    { ...slots.getChoices() },
    { wordCount: 12, mode: 'live', thresholdDb: -12, useMicrophone: false },
  );
  await enable();
  assert.equal(slots.getChoices().useMicrophone, true);
});

test('AC1.2.2: the frame loop draws both canvases, holds the peak for 2 s, then lets it fall', async () => {
  const { rig, enable, waveRects, meterRects } = page();
  await enable();
  assert.equal(rig.frames.pending(), 1, 'one frame loop');
  const loud = new Float32Array(256).fill(0.5); // -6 dBFS
  rig.context.feed(loud);
  rig.clock.advance(16);
  rig.frames.run();
  assert.ok(waveRects().length > 128, 'a trace was drawn');
  const holdX = () =>
    meterRects()
      .filter((r) => r.style === '#f0806f' && r.w === 2)
      .at(-1).x;
  const levelW = () =>
    meterRects()
      .filter((r) => r.style === '#f4f1ea' && r.h === 20)
      .at(-1).w;
  assert.ok(Math.abs(levelW() - ((-6.02 + 60) / 60) * 512) < 0.5, 'the bar shows the peak');
  const peakX = holdX();
  rig.clock.advance(1900);
  rig.frames.run();
  assert.equal(holdX(), peakX, 'still held at 1.9 s');
  rig.clock.advance(500);
  rig.frames.run();
  assert.ok(holdX() < peakX, 'falling after the hold');
});

test('the numeric peak readout is rewritten at most four times a second', async () => {
  const { rig, $, enable } = page();
  await enable();
  const loud = new Float32Array(256).fill(0.5);
  rig.context.feed(loud);
  rig.clock.advance(100);
  rig.frames.run();
  assert.equal($('mic-level').textContent, 'Peak', 'not yet: under 250 ms');
  rig.clock.advance(150);
  rig.frames.run();
  assert.equal($('mic-level').textContent, `Peak ${MINUS}6 dBFS`);
  rig.context.feed(new Float32Array(256).fill(0.9));
  rig.clock.advance(100);
  rig.frames.run();
  assert.equal($('mic-level').textContent, `Peak ${MINUS}6 dBFS`, 'unchanged within 250 ms');
  rig.clock.advance(150);
  rig.frames.run();
  assert.equal($('mic-level').textContent, `Peak ${MINUS}1 dBFS`);
});

test('the colours come from the page custom properties, with the project palette as fallback', async () => {
  const { doc, rig, enable, meterRects } = page();
  doc.documentElement.style.setProperty('--accent', '#123456');
  await enable();
  rig.frames.run();
  const styles = new Set(meterRects().map((r) => r.style));
  assert.ok(styles.has('#111315'), 'fallback charcoal where the page sets nothing');
  assert.ok(styles.has('#123456'), 'the threshold line uses the page --accent');
});

test('AC1.3.5: a shot on Setup shows "Shot heard (not counted)" for 1.5 s and submits nothing', async () => {
  const { controller, rig, play, $, enable } = page();
  await enable();
  play(singleShot());
  assert.equal($('mic-heard').textContent, 'Shot heard (not counted)');
  assert.equal(controller.getProgress().accepted, 0);
  assert.equal(controller.getState(), 'SETUP');
  rig.clock.advance(1400);
  rig.frames.run();
  assert.equal($('mic-heard').textContent, 'Shot heard (not counted)');
  rig.clock.advance(200);
  rig.frames.run();
  assert.equal($('mic-heard').textContent, '');
});

test('in CEREMONY a heard shot is counted and no "not counted" text appears', async () => {
  const { controller, play, $, enable } = page();
  await enable();
  controller.start();
  play(singleShot());
  assert.equal(controller.getProgress().accepted, 1);
  assert.equal($('mic-heard').textContent, '');
});

test('AC1.4.4: a suspended context shows the message; a tap on the page resumes it and clears it', async () => {
  const { dom, doc, controller, rig, $, enable } = page({
    rig: { context: { state: 'suspended', resumeFails: true } },
  });
  await enable();
  assert.equal(controller.getMessage().text, SOURCE_ERROR_MESSAGES.suspended);
  assert.equal($('mic-status').textContent, 'Microphone on');
  rig.context.resumeFails = false;
  doc.dispatchEvent(new dom.window.Event('click'));
  await tick();
  assert.equal(rig.context.state, 'running');
  assert.equal(controller.getMessage(), null);
});

test('AC1.4.3: the device being unplugged shows the message and returns the region to Enable', async () => {
  const { controller, rig, $, enable } = page();
  await enable();
  rig.media.tracks[0].fireEnded();
  assert.equal(controller.getMessage().text, SOURCE_ERROR_MESSAGES.lost);
  assert.equal($('mic-status').textContent, 'Microphone off');
  assert.equal($('enable-mic').hidden, false);
  assert.equal(rig.media.tracks[0].stopped, true);
  rig.frames.run();
  assert.equal(rig.frames.pending(), 0, 'the frame loop ended with the microphone');
});

test('AC1.3.3, AC1.3.5: the microphone stops at the result and at Start over; the frame loop ends; settings stay', async () => {
  const { controller, rig, play, $, enable } = page();
  await enable();
  const slider = $('mic-slider');
  slider.value = '-20';
  slider.dispatchEvent(new slider.ownerDocument.defaultView.Event('input'));
  controller.start();
  for (let i = 0; i < 12; i++) {
    play(singleShot(i + 1));
    rig.clock.advance(250);
  }
  await untilState(controller, 'RESULT');
  const track = rig.media.tracks[0];
  assert.equal(track.stopped, true, 'tracks stopped before the result card');
  assert.equal(rig.context.closed, true);
  assert.equal($('mic-status').textContent, 'Microphone off');
  rig.frames.run();
  assert.equal(rig.frames.pending(), 0, 'no frame is scheduled after stop');
  assert.deepEqual([...rig.AudioContext.violations], []);

  controller.startOver();
  assert.equal(controller.getState(), 'SETUP');
  assert.equal($('enable-mic').hidden, false);
  assert.equal($('enable-mic').disabled, false);
  assert.equal(slider.value, '-20', 'the slider value is kept');
  assert.equal($('mic-heard').textContent, '');
});

test('Start over mid-ceremony stops the microphone and the wipe hook clears the note and canvases', async () => {
  const { controller, rig, play, $, enable, waveRects } = page();
  await enable();
  controller.start();
  play(singleShot());
  rig.frames.run();
  controller.startOver();
  assert.equal(rig.media.tracks[0].stopped, true);
  assert.equal($('mic-status').textContent, 'Microphone off');
  const last = waveRects().at(-1);
  assert.deepEqual([last.x, last.y, last.w, last.h], [0, 0, 512, 96], 'the canvas was cleared');
  // The microphone can be enabled again after Start over.
  await enable();
  assert.equal(rig.media.getUserMediaCalls, 2);
  assert.equal($('mic-status').textContent, 'Microphone on');
});

test('the view registers the stop hook "microphone" and the wipe hook "mic", and claims the slot', () => {
  const doc = new JSDOM(html).window.document;
  const slots = createSlots({ root: doc });
  const hooks = { stop: [], wipe: [] };
  const claimed = [];
  init({
    controller: {
      registerStop: (name) => hooks.stop.push(name),
      registerWipe: (name) => hooks.wipe.push(name),
      reportSourceError: () => {},
    },
    slots: { ...slots, claimSlot: (name) => claimed.push(name), getSlot: slots.getSlot },
    deps: { ...createAudioRig().deps, document: doc },
  });
  assert.deepEqual(hooks, { stop: ['microphone'], wipe: ['mic'] });
  assert.deepEqual(claimed, ['setup.mic']);
});

test('a page whose canvas has no 2D context still works: nothing is drawn and nothing throws', async () => {
  const { rig, $, enable } = page({ withCanvas: false });
  await enable();
  assert.equal($('mic-status').textContent, 'Microphone on');
  rig.context.feed(new Float32Array(256).fill(0.5));
  rig.clock.advance(300);
  assert.doesNotThrow(() => rig.frames.run());
  const slider = $('mic-slider');
  assert.doesNotThrow(() =>
    slider.dispatchEvent(new slider.ownerDocument.defaultView.Event('input')),
  );
});

test('end to end: Enable, START, twelve heard shots, a result, Start over, with the real controller', async () => {
  const { controller, rig, play, enable } = page();
  await enable();
  controller.start();
  for (let i = 0; i < 12; i++) {
    play(singleShot(100 + i));
    rig.clock.advance(300);
  }
  await untilState(controller, 'RESULT');
  assert.equal(controller.getShots().length, 12);
  assert.ok(controller.getShots().every((shot) => shot.source === 'audio'));
  assert.equal(
    controller.allShotsSimulated(),
    false,
    'microphone shots are not labelled simulated',
  );
  assert.match(controller.getAddress().address, /^bc1q/);
  controller.startOver();
  assert.equal(controller.getState(), 'SETUP');
  assert.equal(controller.getMnemonic(), null);
});
