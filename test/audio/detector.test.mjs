// ShotDetector (FR2.1 to FR2.4, AC2.1.1 to AC2.1.8, NFR6.9, NFR6.12): driven by generated 48 kHz
// fixtures in 256-sample blocks, as the audio callback delivers them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDetector, MODES } from '../../public/js/audio/detector.js';
import {
  SAMPLE_RATE,
  amplitude,
  blocks,
  clippedShot,
  echoTrain,
  earlyShot,
  handClap,
  noiseBed,
  createRng,
  singleShot,
  slowRise,
  slowRiseThenShot,
  steadyNoise,
  twoShots,
} from '../helpers/audio-fixtures.mjs';

function run(samples, { mode = 'live', thresholdDb, size = 256 } = {}) {
  const detector = createDetector({ sampleRate: SAMPLE_RATE, mode, thresholdDb });
  const shots = [];
  for (const block of blocks(samples, size)) shots.push(...detector.process(block));
  return { detector, shots };
}

test('MODES holds the C5 parameter sets for both modes', () => {
  assert.deepEqual(MODES.live, {
    label: 'Live Range',
    thresholdRangeDb: [-30, -1],
    thresholdDefaultDb: -12,
    minRiseDbPerMs: 6,
    lockoutMs: 250,
  });
  assert.deepEqual(MODES.tap, {
    label: 'Tap Test',
    thresholdRangeDb: [-50, -10],
    thresholdDefaultDb: -36,
    minRiseDbPerMs: 2,
    lockoutMs: 120,
  });
  assert.ok(Object.isFrozen(MODES) && Object.isFrozen(MODES.live));
});

test('AC2.1.1: a -6 dBFS report with a decaying tail is exactly one shot, in both modes', () => {
  assert.equal(run(singleShot()).shots.length, 1);
  assert.equal(run(singleShot(), { mode: 'tap' }).shots.length, 1);
});

test('the shot window is 2,400 samples with the trigger 10 ms in, and a peak near -6 dBFS', () => {
  const [shot] = run(singleShot()).shots;
  assert.ok(shot.window instanceof Float32Array);
  assert.equal(shot.window.length, 2400);
  assert.ok(Math.abs(shot.window[480]) > amplitude(-6) * 0.99, 'the impulse sits at 10 ms');
  assert.ok(Math.abs(shot.peakDb - -6) < 0.1, `peakDb ${shot.peakDb}`);
  assert.ok(shot.backSamples >= 1920 && shot.backSamples < 1920 + 256, 'about 40 ms back');
});

test('every shot gets its own window array', () => {
  const { shots } = run(twoShots());
  assert.equal(shots.length, 2);
  assert.notEqual(shots[0].window, shots[1].window);
  assert.notEqual(shots[0].window.buffer, shots[1].window.buffer);
});

test('AC2.1.2: an echo train inside 250 ms is one shot', () => {
  assert.equal(run(echoTrain()).shots.length, 1);
});

test('AC2.1.3: steady noise at -40 dBFS for 10 s fires nothing, in both modes', () => {
  assert.equal(run(steadyNoise()).shots.length, 0);
  assert.equal(run(steadyNoise(), { mode: 'tap' }).shots.length, 0);
});

test('AC2.1.4: two reports 400 ms apart are two shots', () => {
  const { shots } = run(twoShots());
  assert.equal(shots.length, 2);
});

test('AC2.1.5: a slow rise from -60 to -30 dBFS fires nothing, then a -10 dBFS report is one shot', () => {
  for (const mode of ['live', 'tap']) {
    assert.equal(run(slowRise(), { mode }).shots.length, 0, `${mode}: the rise alone`);
    assert.equal(run(slowRiseThenShot(), { mode }).shots.length, 1, `${mode}: rise then report`);
  }
});

test('AC2.1.6: a clipped full-scale report is a shot at 0 dBFS', () => {
  const { shots } = run(clippedShot());
  assert.equal(shots.length, 1);
  assert.equal(shots[0].peakDb, 0);
});

test('AC2.1.7 and AC2.1.8: a -30 dBFS clap is one shot in Tap Test and none in Live Range', () => {
  assert.equal(run(handClap(), { mode: 'live' }).shots.length, 0);
  assert.equal(run(handClap(), { mode: 'tap' }).shots.length, 1);
});

test('nothing fires during the 500 ms warm-up, even for a loud report', () => {
  assert.equal(run(earlyShot()).shots.length, 0);
});

test('a lockout of 250 ms (Live Range) and 120 ms (Tap Test) ignores later reports, then lifts', () => {
  for (const [mode, gapMs, expected] of [
    ['live', 200, 1],
    ['live', 300, 2],
    ['tap', 100, 1],
    ['tap', 200, 2],
  ]) {
    const bed = noiseBed(3, createRng(9));
    const report = singleShot();
    for (const startMs of [1200, 1200 + gapMs]) {
      const start = Math.round((startMs / 1000) * SAMPLE_RATE);
      bed.set(report.subarray(1.2 * SAMPLE_RATE, 1.2 * SAMPLE_RATE + 2400), start);
    }
    const { shots } = run(bed, { mode, thresholdDb: mode === 'tap' ? -20 : -12 });
    assert.equal(shots.length, expected, `${mode} ${gapMs} ms`);
  }
});

test('setMode switches the parameter set at once and clamps the threshold into the new range', () => {
  const detector = createDetector({ sampleRate: SAMPLE_RATE, mode: 'tap', thresholdDb: -45 });
  assert.equal(detector.getThreshold(), -45);
  detector.setMode('live');
  assert.equal(detector.getThreshold(), -30, 'raised to the Live Range floor');
  detector.setThreshold(-5);
  detector.setMode('tap');
  assert.equal(detector.getThreshold(), -10, 'lowered to the Tap Test ceiling');
  detector.setThreshold(-100);
  assert.equal(detector.getThreshold(), -50);
  detector.setMode('nonsense');
  detector.setThreshold(Number.NaN);
  assert.equal(detector.getThreshold(), -50, 'unknown mode and non-numbers are ignored');
  assert.equal(createDetector({ mode: 'bogus' }).getThreshold(), -12, 'falls back to Live Range');
});

test('moving the threshold changes what fires', () => {
  const quiet = noiseBed(3, createRng(3));
  quiet.set(
    singleShot()
      .subarray(57600, 57600 + 2400)
      .map((x) => x * 0.1),
    57600,
  ); // about -26 dBFS
  assert.equal(run(quiet, { thresholdDb: -12 }).shots.length, 0);
  assert.equal(run(quiet, { thresholdDb: -28 }).shots.length, 1);
});

test('block sizes other than 256 give the same shots and the same windows', () => {
  const reference = run(singleShot(), { size: 256 }).shots;
  for (const size of [1, 100, 128, 480, 4096]) {
    const { shots } = run(singleShot(), { size });
    assert.equal(shots.length, 1, `size ${size}`);
    assert.deepEqual(shots[0].window, reference[0].window, `size ${size}`);
  }
});

test('other sample rates size the sub-block and the window from the rate', () => {
  const detector = createDetector({ sampleRate: 44100 });
  const samples = new Float32Array(44100 * 2);
  samples.set(new Float32Array(100).fill(0.5), 44100);
  const shots = [];
  for (const block of blocks(samples, 256)) shots.push(...detector.process(block));
  assert.equal(shots.length, 1);
  assert.equal(shots[0].window.length, 44 * 50, 'sub-block 44 samples, window 50 ms');
});

test('process allocates nothing for blocks without a shot: the same empty result every time', () => {
  const detector = createDetector({ sampleRate: SAMPLE_RATE });
  const quiet = new Float32Array(256);
  const first = detector.process(quiet);
  assert.equal(first.length, 0);
  assert.equal(detector.process(quiet), first);
  assert.ok(Object.isFrozen(first));
});

test('getLevel reports the loudest sub-block since the last call, then falls to the floor', () => {
  const detector = createDetector({ sampleRate: SAMPLE_RATE });
  const block = new Float32Array(256);
  block[100] = 0.5;
  detector.process(block);
  detector.process(new Float32Array(256));
  const { peakDb } = detector.getLevel();
  assert.ok(Math.abs(peakDb - -6.02) < 0.01, `peakDb ${peakDb}`);
  assert.equal(detector.getLevel().peakDb, -100);
});

test('getWaveform fills 256 min/max points of the last 50 ms and reset zeroes the ring', () => {
  const detector = createDetector({ sampleRate: SAMPLE_RATE });
  const block = new Float32Array(256);
  block.fill(0.25, 0, 128);
  block.fill(-0.5, 128, 256);
  for (let i = 0; i < 20; i++) detector.process(block);
  const out = new Float32Array(256).fill(9);
  detector.getWaveform(out);
  assert.ok(
    out.every((x) => x >= -0.5 && x <= 0.25),
    'every point is a real sample value',
  );
  assert.ok(out.some((x) => x === -0.5) && out.some((x) => x === 0.25));
  for (let p = 0; p < 128; p++) assert.ok(out[2 * p] <= out[2 * p + 1], 'min never above max');
  detector.reset();
  detector.getWaveform(out);
  assert.ok(
    out.every((x) => x === 0),
    'the ring is zero after reset',
  );
});

test('reset forgets the warm-up and a half-collected window: no shot completes afterwards', () => {
  const detector = createDetector({ sampleRate: SAMPLE_RATE });
  const samples = singleShot();
  const first = [];
  // feed until just after the trigger (1.2 s + a few ms), then reset before the 40 ms is in
  const cut = Math.round(1.205 * SAMPLE_RATE);
  for (const block of blocks(samples.subarray(0, cut), 256)) first.push(...detector.process(block));
  assert.equal(first.length, 0);
  detector.reset();
  const rest = [];
  for (const block of blocks(samples.subarray(cut), 256)) rest.push(...detector.process(block));
  assert.equal(rest.length, 0, 'the half-collected window was dropped');
});

test('timing tripwire: 10 s of audio (1,875 blocks) is processed in under 1,000 ms', () => {
  const samples = steadyNoise();
  const detector = createDetector({ sampleRate: SAMPLE_RATE });
  const start = performance.now();
  let count = 0;
  for (const block of blocks(samples.subarray(0, 10 * SAMPLE_RATE), 256)) {
    detector.process(block);
    count++;
  }
  const elapsed = performance.now() - start;
  assert.equal(count, 1875);
  assert.ok(elapsed < 1000, `took ${elapsed.toFixed(1)} ms`);
});
