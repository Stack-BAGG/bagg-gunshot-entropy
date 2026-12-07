// AudioCapture (FR1.3, FR2.5, AC1.3.1 to AC1.3.5, AC1.4.1 to AC1.4.4, NFR3.11 to NFR3.15, NFR6.11):
// driven by the fakes of test/fakes/audio.mjs through the `deps` argument.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  startCapture,
  stopCapture,
  setThreshold,
  setMode,
  getLevel,
  getWaveform,
  MODES,
} from '../../public/js/audio/capture.js';
import { createAudioRig } from '../fakes/audio.mjs';
import { blocks, singleShot } from '../helpers/audio-fixtures.mjs';

afterEach(() => stopCapture());

function setup({ state = 'CEREMONY', ...rigOptions } = {}, overrides = {}) {
  const rig = createAudioRig(rigOptions);
  const seen = {
    submitted: [],
    errors: [],
    cleared: [],
    shots: [],
    starts: [],
    stops: 0,
    state,
  };
  const options = {
    mode: 'live',
    thresholdDb: -12,
    submitShot: (m) => seen.submitted.push(m),
    reportSourceError: (code) => seen.errors.push(code),
    clearSourceError: (code) => seen.cleared.push(code),
    getState: () => seen.state,
    onStart: (settings) => seen.starts.push(settings),
    onShot: (counted) => seen.shots.push(counted),
    onStop: () => seen.stops++,
    ...overrides,
  };
  return { rig, seen, options, start: () => startCapture(options, rig.deps) };
}

/** Play samples through the fake context in 256-sample blocks. */
function play(rig, samples) {
  for (const block of blocks(samples, 256)) rig.context.feed(block);
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('C5 exports the MODES table', () => {
  assert.equal(MODES.live.thresholdDefaultDb, -12);
  assert.equal(MODES.tap.lockoutMs, 120);
});

test('nothing touches the microphone until startCapture runs, and the context comes first', async () => {
  const { rig, start } = setup();
  assert.equal(rig.media.getUserMediaCalls, 0);
  assert.deepEqual(rig.log, []);
  await start();
  assert.equal(rig.media.getUserMediaCalls, 1);
  assert.ok(
    rig.log.indexOf('ctx.new') < rig.log.indexOf('getUserMedia'),
    'context inside the gesture',
  );
});

test('AC1.3.4: the request turns echo cancellation, noise suppression and auto gain off', async () => {
  const { rig, start } = setup();
  await start();
  assert.deepEqual(rig.media.constraints, [
    { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } },
  ]);
});

test('success builds the pipeline from the stream, with a 256-sample processor, and reports the settings', async () => {
  const { rig, seen, start } = setup({
    media: { settings: { echoCancellation: true, noiseSuppression: true } },
  });
  await start();
  assert.deepEqual(rig.log, [
    'ctx.new',
    'getUserMedia',
    'createMediaStreamSource',
    'createScriptProcessor:256:1:1',
    'source.connect:node',
    'node.connect:dest',
  ]);
  assert.deepEqual(seen.starts, [
    { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
  ]);
  assert.deepEqual(seen.errors, []);
  assert.deepEqual([...rig.AudioContext.violations], []);
  assert.equal(rig.media.tracks[0].listenerCount(), 1, 'ended listener');
  assert.equal(rig.media.deviceChangeListeners(), 1, 'devicechange listener');
});

test('a second startCapture while one is running does nothing', async () => {
  const { rig, start } = setup();
  await start();
  await start();
  assert.equal(rig.media.getUserMediaCalls, 1);
  assert.equal(rig.AudioContext.instances.length, 1);
});

test('AC1.4.1, AC1.4.2: failures map to one code each, with no raw text, and release what was built', async () => {
  const cases = [
    ['NotAllowedError', 'denied'],
    ['SecurityError', 'denied'],
    ['NotFoundError', 'no-device'],
    ['OverconstrainedError', 'no-device'],
    ['AbortError', 'no-device'],
  ];
  for (const [name, code] of cases) {
    const { rig, seen, start } = setup({ media: { failWith: name } });
    await start(); // never rejects
    assert.deepEqual(seen.errors, [code], name);
    assert.ok(rig.context.closed, `${name}: context closed`);
    assert.equal(seen.starts.length, 0);
    assert.equal(seen.stops, 1);
    assert.ok(
      seen.errors.every((e) => typeof e === 'string' && e.length < 12),
      'a code, no text',
    );
    stopCapture();
  }
});

test('a missing AudioContext, a missing mediaDevices and a throwing constructor are no-device', async () => {
  const noContext = setup();
  await startCapture(noContext.options, { ...noContext.rig.deps, AudioContext: undefined });
  const throws = setup({ context: { throwOnCreate: true } });
  await throws.start();
  const noMedia = setup();
  await startCapture(noMedia.options, { ...noMedia.rig.deps, mediaDevices: undefined });
  for (const { seen } of [noContext, throws, noMedia]) assert.deepEqual(seen.errors, ['no-device']);
});

test('the default dependencies are the real globals, read when startCapture runs', async () => {
  const { options, seen } = setup();
  await startCapture(options); // jsdom-free Node: no AudioContext, no navigator.mediaDevices
  assert.deepEqual(seen.errors, ['no-device']);
});

test('a device id the browser never exposed leaves devicechange silent (ended alone applies)', async () => {
  const { rig, seen, start } = setup({ media: { settings: { deviceId: undefined } } });
  await start();
  rig.media.devices = [];
  rig.media.fireDeviceChange();
  await tick();
  assert.deepEqual(seen.errors, [], 'without a device id the devicechange check says nothing');
});

test('AC1.4.3: ended reports lost once, stops the tracks, removes listeners and closes the context', async () => {
  const { rig, seen, start } = setup();
  await start();
  const track = rig.media.tracks[0];
  track.fireEnded();
  track.fireEnded();
  assert.deepEqual(seen.errors, ['lost']);
  assert.ok(track.stopped);
  assert.equal(track.listenerCount(), 0);
  assert.equal(rig.media.deviceChangeListeners(), 0);
  assert.ok(rig.context.closed);
  assert.equal(seen.stops, 1);
  assert.deepEqual([...rig.AudioContext.violations], []);
});

test('devicechange: only the loss of the device in use reports lost', async () => {
  const unrelated = setup();
  await unrelated.start();
  unrelated.rig.media.devices = [
    { kind: 'audioinput', deviceId: 'mic-1' },
    { kind: 'audioinput', deviceId: 'usb-9' },
  ];
  unrelated.rig.media.fireDeviceChange();
  await tick();
  assert.deepEqual(unrelated.seen.errors, [], 'an unrelated device appearing');
  stopCapture();

  const gone = setup();
  await gone.start();
  gone.rig.media.devices = [{ kind: 'audioinput', deviceId: 'usb-9' }];
  gone.rig.media.fireDeviceChange();
  await tick();
  assert.deepEqual(gone.seen.errors, ['lost']);
  assert.ok(gone.rig.media.tracks[0].stopped);
});

test('devicechange: a rejected or empty enumerateDevices reports nothing', async () => {
  for (const mutate of [
    (media) => {
      media.enumerateFails = true;
    },
    (media) => {
      media.devices = [];
    },
    (media) => {
      media.devices = null;
    },
  ]) {
    const { rig, seen, start } = setup();
    await start();
    mutate(rig.media);
    rig.media.fireDeviceChange();
    await tick();
    assert.deepEqual(seen.errors, []);
    assert.equal(rig.media.tracks[0].stopped, false, 'capture keeps running');
    stopCapture();
  }
});

test('a devicechange answered after stopCapture is ignored', async () => {
  const { rig, seen, start } = setup();
  await start();
  rig.media.devices = [{ kind: 'audioinput', deviceId: 'other' }]; // our device is gone...
  rig.media.fireDeviceChange();
  stopCapture(); // ...but the person stopped first
  await tick();
  assert.deepEqual(seen.errors, []);
});

test('AC1.4.4: a suspended context is reported once; a tap resumes it, clears the message and removes the listeners', async () => {
  const { rig, seen, start } = setup({ context: { state: 'suspended', resumeFails: true } });
  await start();
  assert.deepEqual(seen.errors, ['suspended']);
  assert.equal(rig.document.count('click'), 1);
  assert.equal(rig.document.count('keydown'), 1);

  await Promise.all(rig.document.fire('click')); // resume() rejects: the listeners stay
  assert.equal(rig.document.count('click'), 1);
  assert.equal(rig.document.count('keydown'), 1);
  assert.deepEqual(seen.cleared, []);

  rig.context.resumeFails = false;
  await Promise.all(rig.document.fire('keydown'));
  assert.equal(rig.context.state, 'running');
  assert.equal(rig.document.count('click'), 0);
  assert.equal(rig.document.count('keydown'), 0);
  assert.deepEqual(seen.cleared, ['suspended']);
  assert.deepEqual(seen.errors, ['suspended'], 'reported once');
});

test('a context that is interrupted later is reported once however often the state fires', async () => {
  const { rig, seen, start } = setup();
  await start();
  assert.deepEqual(seen.errors, []);
  rig.context.setState('interrupted');
  rig.context.setState('suspended');
  assert.deepEqual(seen.errors, ['suspended']);
  assert.equal(rig.document.count('click'), 1, 'one pair of listeners, not two');
  rig.context.setState('running');
  assert.equal(rig.document.count('click'), 0);
  assert.deepEqual(seen.cleared, ['suspended']);
  rig.context.setState('running');
  assert.deepEqual(seen.cleared, ['suspended'], 'cleared once');
});

test('stopCapture removes resume listeners that are still attached', async () => {
  const { rig, start } = setup({ context: { state: 'suspended', resumeFails: true } });
  await start();
  assert.equal(rig.document.count('click'), 1);
  stopCapture();
  assert.equal(rig.document.count('click'), 0);
  assert.equal(rig.document.count('keydown'), 0);
});

test('stopCapture stops tracks, then closes the context, and a second call is a no-op', async () => {
  const { rig, seen, start } = setup();
  await start();
  const before = rig.log.length;
  stopCapture();
  const after = rig.log.length;
  assert.ok(after > before);
  assert.ok(rig.log.indexOf('track.stop') < rig.log.indexOf('ctx.close'));
  stopCapture();
  assert.equal(rig.log.length, after, 'nothing more happened');
  assert.equal(seen.stops, 1);
  assert.deepEqual([...rig.AudioContext.violations], []);
  assert.doesNotThrow(() => stopCapture());
});

test('stopCapture before anything started is harmless, and the readers give floor values', () => {
  assert.doesNotThrow(() => stopCapture());
  assert.doesNotThrow(() => setThreshold(-20));
  assert.doesNotThrow(() => setMode('tap'));
  assert.deepEqual(getLevel(), { peakDb: -100 });
  const out = new Float32Array(256).fill(1);
  getWaveform(out);
  assert.ok(out.every((x) => x === 0));
});

test('stopping while the permission prompt is open releases the stream when it arrives', async () => {
  const { rig, seen, start } = setup({ media: { hold: true } });
  const pending = start();
  await tick();
  stopCapture();
  rig.media.grant();
  await pending;
  assert.ok(rig.media.tracks[0].stopped, 'the late stream is released');
  assert.equal(seen.starts.length, 0);
  assert.deepEqual(seen.errors, []);
  assert.equal(rig.context.closed, true);
});

test('a failure after stopCapture while the prompt was open reports nothing', async () => {
  const { rig, seen, start } = setup({ media: { hold: true, failWith: 'NotAllowedError' } });
  const pending = start();
  await tick();
  stopCapture();
  rig.media.grant();
  await pending;
  assert.deepEqual(seen.errors, []);
});

test('NFR6.11, AC2.1.1: the window reaches submitShot in the same call stack as the block that completed it', async () => {
  const { rig, seen, start } = setup();
  await start();
  rig.context.currentTime = 5;
  const samples = singleShot();
  let submittedAt = -1;
  let index = 0;
  for (const block of blocks(samples, 256)) {
    const before = seen.submitted.length;
    rig.context.feed(block);
    if (seen.submitted.length > before) submittedAt = index; // already there when feed returned
    index++;
  }
  assert.equal(seen.submitted.length, 1);
  const first = Math.floor((57600 + 1920) / 256); // the block holding sample 1.2 s + 40 ms
  assert.ok(
    submittedAt >= first - 1 && submittedAt <= first + 1,
    `submitted at block ${submittedAt}`,
  );
  const [m] = seen.submitted;
  assert.equal(m.source, 'audio');
  assert.ok(m.audioWindow instanceof Float32Array);
  assert.equal(m.audioWindow.length, 2400);
  assert.equal(m.sampleRate, 48000);
  assert.ok(Math.abs(m.peakDb - -6) < 0.1);
  assert.ok(m.timestampMs < rig.clock.now() && m.timestampMs > rig.clock.now() - 100);
  assert.ok(m.contextTimeS < 5 && m.contextTimeS > 5 - 0.1);
  assert.deepEqual(seen.shots, [true]);
});

test('no submission outside CEREMONY: the shot is heard but not counted', async () => {
  const { rig, seen, start } = setup({ state: 'SETUP' });
  await start();
  play(rig, singleShot());
  assert.equal(seen.submitted.length, 0);
  assert.deepEqual(seen.shots, [false]);
  seen.state = 'PAUSED';
  play(rig, singleShot());
  assert.equal(seen.submitted.length, 0);
  seen.state = 'CEREMONY';
  play(rig, singleShot());
  assert.equal(seen.submitted.length, 1, 'the next shot in CEREMONY is counted');
});

test('the state is read when the window is complete, not when the trigger was seen', async () => {
  const { rig, seen, start } = setup();
  await start();
  const samples = singleShot();
  const trigger = Math.round(1.2 * 48000) + 48 * 5; // just after the trigger sub-block
  play(rig, samples.subarray(0, trigger));
  seen.state = 'DERIVING';
  play(rig, samples.subarray(trigger));
  assert.equal(seen.submitted.length, 0);
  assert.deepEqual(seen.shots, [false]);
});

test('without a getState option shots are submitted (the original C5 call shape)', async () => {
  const { rig, seen, options } = setup();
  delete options.getState;
  await startCapture(options, rig.deps);
  play(rig, singleShot());
  assert.equal(seen.submitted.length, 1);
});

test('an error thrown inside the audio callback stops capture and reports lost once', async () => {
  const { rig, seen, start } = setup(
    {},
    {
      submitShot() {
        throw new Error('downstream failure with a secret in it');
      },
    },
  );
  await start();
  play(rig, singleShot());
  assert.deepEqual(seen.errors, ['lost']);
  assert.ok(rig.media.tracks[0].stopped);
  assert.ok(rig.context.closed);
  rig.context.feed(new Float32Array(256)); // a block after stop is ignored
  assert.deepEqual(seen.errors, ['lost']);
});

test('a throwing onStart or onShot callback never breaks capture', async () => {
  const { rig, seen, start } = setup(
    {},
    {
      onStart() {
        throw new Error('view broke');
      },
      onShot() {
        throw new Error('view broke');
      },
    },
  );
  await start();
  play(rig, singleShot());
  assert.equal(seen.submitted.length, 1);
  assert.deepEqual(seen.errors, []);
});

test('setThreshold, setMode, getLevel and getWaveform reach the running detector', async () => {
  const { rig, start } = setup();
  await start();
  const loud = new Float32Array(256);
  loud.fill(0.5);
  rig.context.feed(loud);
  assert.ok(Math.abs(getLevel().peakDb - -6.02) < 0.01);
  const out = new Float32Array(256);
  getWaveform(out);
  assert.ok(out.some((x) => x === 0.5));
  setThreshold(-20);
  setMode('tap');
  stopCapture();
  getWaveform(out);
  assert.ok(
    out.every((x) => x === 0),
    'zeros after stop',
  );
});

test('NFR3.15, NFR2.5: capture.js imports only the detector and detector.js imports nothing', () => {
  const imports = (path) =>
    [
      ...readFileSync(new URL(path, import.meta.url), 'utf8').matchAll(
        /^\s*(?:import|export)\b[^;]*?from\s+'([^']+)'/gm,
      ),
    ].map((match) => match[1]);
  assert.deepEqual(imports('../../public/js/audio/capture.js'), ['./detector.js']);
  assert.deepEqual(imports('../../public/js/audio/detector.js'), []);
  for (const file of ['capture.js', 'detector.js']) {
    const text = readFileSync(new URL(`../../public/js/audio/${file}`, import.meta.url), 'utf8');
    assert.ok(!/crypto\//.test(text.replace(/^\/\/.*$/gm, '')), `${file} does not touch crypto/`);
    assert.ok(!/console\./.test(text), `${file} has no console call`);
  }
});
