// Timing tripwire for the QR encoder (NFR6.6): the longest accepted text under 500 ms and the
// address URI under 200 ms, on Node. Never relaxed to make a run pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeQr } from '../public/js/encoding/qr.js';

const URI = 'bitcoin:bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';

function timeOf(text) {
  const started = performance.now();
  encodeQr(text);
  return performance.now() - started;
}

test('a 200-character text encodes in under 500 ms', () => {
  encodeQr('warm-up'); // warm the JIT once, as a second ceremony would
  const elapsed = timeOf('x'.repeat(200));
  assert.ok(elapsed < 500, `200 characters took ${elapsed.toFixed(1)} ms`);
});

test('the address URI encodes in under 200 ms', () => {
  encodeQr('warm-up');
  const elapsed = timeOf(URI);
  assert.ok(elapsed < 200, `the address URI took ${elapsed.toFixed(1)} ms`);
});
