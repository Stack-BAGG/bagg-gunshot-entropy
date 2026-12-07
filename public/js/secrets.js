// Secrets registry (security-design.md "Secret Handling Design", NFR3.3, NFR3.6). Layer 0: this
// module imports nothing, so any layer may import it.
//
// The controller calls track() on each typed array that holds secret bytes (pool-derived entropy,
// seed, audio window); wipeTracked() zeroes every buffer still tracked and forgets it. Crypto
// modules do not call this; they zero their own temporaries in finally blocks.
//
// Limit (NFR3.4): strings (mnemonic words) and BigInt values cannot be overwritten in JavaScript.
// They are dropped by the code that holds them, not tracked here.

const tracked = new Set();

/**
 * Register a typed array so wipeTracked() will zero it.
 * @template {ArrayBufferView & { fill: (v: number) => unknown }} T
 * @param {T} buffer
 * @returns {T} the same buffer
 */
export function track(buffer) {
  if (!buffer || typeof buffer.fill !== 'function' || !ArrayBuffer.isView(buffer)) {
    throw new TypeError('track() needs a typed array');
  }
  tracked.add(buffer);
  return buffer;
}

/**
 * Zero a buffer now and stop tracking it.
 * @param {ArrayBufferView & { fill: (v: number) => unknown }} buffer
 */
export function zeroAndUntrack(buffer) {
  buffer.fill(0);
  tracked.delete(buffer);
}

/** Zero every tracked buffer and forget them all. */
export function wipeTracked() {
  for (const buffer of tracked) buffer.fill(0);
  tracked.clear();
}

/** @returns {number} how many buffers are tracked (for tests and the wipe check) */
export function trackedCount() {
  return tracked.size;
}
