import { test } from 'node:test';
import assert from 'node:assert/strict';
import { track, trackedCount, wipeTracked, zeroAndUntrack } from '../public/js/secrets.js';

test('track returns the same buffer and counts it', () => {
  wipeTracked();
  const buffer = Uint8Array.of(1, 2, 3);
  assert.equal(track(buffer), buffer);
  assert.equal(trackedCount(), 1);
  wipeTracked();
});

test('wipeTracked zeroes every tracked typed array and forgets them', () => {
  const bytes = Uint8Array.of(9, 9, 9);
  const floats = Float32Array.of(0.5, -0.5);
  track(bytes);
  track(floats);
  wipeTracked();
  assert.deepEqual([...bytes], [0, 0, 0]);
  assert.deepEqual([...floats], [0, 0]);
  assert.equal(trackedCount(), 0);
});

test('zeroAndUntrack zeroes one buffer and leaves the others tracked', () => {
  wipeTracked();
  const a = Uint8Array.of(1, 1);
  const b = Uint8Array.of(2, 2);
  track(a);
  track(b);
  zeroAndUntrack(a);
  assert.deepEqual([...a], [0, 0]);
  assert.deepEqual([...b], [2, 2]);
  assert.equal(trackedCount(), 1);
  wipeTracked();
  assert.deepEqual([...b], [0, 0]);
});

test('tracking the same buffer twice counts once', () => {
  wipeTracked();
  const buffer = new Uint8Array(4);
  track(buffer);
  track(buffer);
  assert.equal(trackedCount(), 1);
  wipeTracked();
});

test('track refuses values that are not typed arrays', () => {
  for (const bad of [null, undefined, [1, 2], 'secret', {}, { fill() {} }]) {
    assert.throws(() => track(bad), TypeError);
  }
});

test('wipeTracked on an empty registry is harmless', () => {
  wipeTracked();
  wipeTracked();
  assert.equal(trackedCount(), 0);
});
