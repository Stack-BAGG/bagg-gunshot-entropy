import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSimulatedMeasurement,
  createSimulator,
  peakDbFs,
  SAMPLE_RATE,
  WINDOW_SAMPLES,
  TRIGGER_INDEX,
} from '../../public/js/sim/simulator.js';

test('a simulated measurement has the C2 shape', () => {
  const m = buildSimulatedMeasurement(1234.5);
  assert.equal(m.source, 'simulated');
  assert.equal(m.sampleRate, SAMPLE_RATE);
  assert.equal(m.audioWindow.length, WINDOW_SAMPLES);
  assert.equal(m.timestampMs, 1234.5);
  assert.equal(m.contextTimeS, 0);
  assert.ok(m.audioWindow instanceof Float32Array);
});

test('the burst starts at the trigger and decays', () => {
  const { audioWindow } = buildSimulatedMeasurement(0);
  const before = Math.max(...audioWindow.slice(0, TRIGGER_INDEX).map(Math.abs));
  const early = Math.max(...audioWindow.slice(TRIGGER_INDEX, TRIGGER_INDEX + 100).map(Math.abs));
  const late = Math.max(...audioWindow.slice(WINDOW_SAMPLES - 100).map(Math.abs));
  assert.ok(before <= 0.0101);
  assert.ok(early > 0.5);
  assert.ok(late < early / 10);
});

test('peakDb matches the buffer and stays negative', () => {
  const m = buildSimulatedMeasurement(0);
  assert.equal(m.peakDb, peakDbFs(m.audioWindow));
  assert.ok(m.peakDb < 0 && m.peakDb > -3);
});

test('peakDbFs of silence is -120 and of full scale is 0', () => {
  assert.equal(peakDbFs(new Float32Array(10)), -120);
  assert.equal(peakDbFs(Float32Array.of(0, -1, 0.5)), 0);
});

test('every shot gets a new buffer, so zeroing one never changes the next', () => {
  const a = buildSimulatedMeasurement(0);
  const b = buildSimulatedMeasurement(1);
  assert.notEqual(a.audioWindow.buffer, b.audioWindow.buffer);
  a.audioWindow.fill(0);
  assert.ok(b.audioWindow.some((v) => v !== 0));
});

test('fire() submits one simulated measurement stamped by the clock', () => {
  const submitted = [];
  const simulator = createSimulator({ submitShot: (m) => submitted.push(m), clock: () => 42 });
  simulator.fire();
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].timestampMs, 42);
  assert.equal(submitted[0].source, 'simulated');
});

test('the default clock is performance.now', () => {
  const submitted = [];
  createSimulator({ submitShot: (m) => submitted.push(m) }).fire();
  assert.ok(Number.isFinite(submitted[0].timestampMs));
});
