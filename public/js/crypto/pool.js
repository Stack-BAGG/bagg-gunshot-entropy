// Entropy pool (FR4, NFR2, NFR4.4). A rolling SHA-256 hash that every shot updates.
//
//   H_0 = SHA256( "bagg-gunshot-entropy/v1" || 32 random bytes )
//   H_n = SHA256( H_{n-1} || LE32(audio byte length) || audio bytes || timing bytes || 32 random bytes )
//     audio bytes  = the float32 samples, little-endian IEEE-754
//     timing bytes = t, contextTime, dt as little-endian float64 (24 bytes, in that order)
//   final = SHA256( "bagg-gunshot-entropy/v1/final" || H_N )[0:16 or 32]
//   audit = SHA256( "bagg-gunshot-entropy/v1/audit" || H_N ) as lower-case hex (a different label,
//           so it can never equal the entropy or be turned into it)
//
// The byte layout is fixed by the known-answer vectors in test/crypto/pool.test.mjs. Changing it
// needs a new vector set and a PR callout for public/js/crypto/.
//
// Every start and every mix takes 32 fresh bytes from crypto.getRandomValues inside this module, so
// no audio or timing source can skip the CSPRNG (NFR2.1). The `random` option exists for tests only
// and the production controller never passes it. The pool bytes never leave this module: callers
// get hashes derived from them (expand, finalise, getAudit). All temporaries are zeroed in finally.

const LABEL = 'bagg-gunshot-entropy/v1';
const FINAL_LABEL = `${LABEL}/final`;
const AUDIT_LABEL = `${LABEL}/audit`;
const RANDOM_BYTES = 32;
const TIMING_FIELDS = ['t', 'contextTime', 'dt'];

/**
 * Shots needed for a word count (FR3.1).
 * @param {12 | 24} wordCount
 * @returns {number}
 */
export function requiredShots(wordCount) {
  if (wordCount !== 12 && wordCount !== 24) throw new RangeError('wordCount must be 12 or 24');
  return wordCount;
}

/**
 * Entropy bytes for a word count: 16 bytes for 12 words, 32 for 24 (FR4.3).
 * @param {12 | 24} wordCount
 * @returns {number}
 */
export function entropyBytes(wordCount) {
  return requiredShots(wordCount) === 12 ? 16 : 32;
}

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Create a pool. `subtle` and `getRandomValues` are injectable for tests; production uses the
 * browser's.
 * @param {{ subtle?: SubtleCrypto, getRandomValues?: (a: Uint8Array) => Uint8Array }} [options]
 */
export function createPool({
  subtle = globalThis.crypto.subtle,
  getRandomValues = (array) => globalThis.crypto.getRandomValues(array),
} = {}) {
  const encoder = new TextEncoder();
  /** @type {'idle' | 'started' | 'finalised'} */
  let state = 'idle';
  let pool = null; // Uint8Array(32) while started
  let shotCount = 0;
  let simulatedFlags = [];
  let auditHex = null;
  let epoch = 0; // bumped by reset so a late mix can tell it was discarded
  let busy = false;

  const digest = async (bytes) => new Uint8Array(await subtle.digest('SHA-256', bytes));

  function freshRandom() {
    return getRandomValues(new Uint8Array(RANDOM_BYTES));
  }

  function checkRandom(random) {
    if (!(random instanceof Uint8Array) || random.length !== RANDOM_BYTES) {
      throw new RangeError('random must be a Uint8Array of 32 bytes');
    }
  }

  function requireStarted() {
    if (state === 'idle') throw new Error('pool is not started');
    if (state === 'finalised') throw new Error('pool is already finalised');
  }

  async function labelled(label, poolBytes) {
    const labelBytes = encoder.encode(label);
    const input = new Uint8Array(labelBytes.length + poolBytes.length);
    input.set(labelBytes, 0);
    input.set(poolBytes, labelBytes.length);
    try {
      return await digest(input);
    } finally {
      input.fill(0);
    }
  }

  return {
    /** @returns {'idle' | 'started' | 'finalised'} */
    getState: () => state,

    /**
     * H_0 from the label and 32 fresh random bytes (ADR-002; added to C6 by R-12).
     * @param {{ random?: Uint8Array }} [options] `random` is for tests only
     */
    async start({ random } = {}) {
      if (state !== 'idle') throw new Error('pool already started');
      if (random !== undefined) checkRandom(random);
      const labelBytes = encoder.encode(LABEL);
      const input = new Uint8Array(labelBytes.length + RANDOM_BYTES);
      const seedBytes = random ?? freshRandom();
      try {
        input.set(labelBytes, 0);
        input.set(seedBytes, labelBytes.length);
        const first = await digest(input);
        if (state !== 'idle') {
          first.fill(0);
          throw new Error('pool already started');
        }
        pool = first;
        state = 'started';
        shotCount = 0;
        simulatedFlags = [];
        auditHex = null;
      } finally {
        input.fill(0);
        if (random === undefined) seedBytes.fill(0);
      }
    },

    /**
     * Mix one shot into the pool.
     * @param {{ audioWindow: Float32Array,
     *           timing: { t: number, contextTime: number, dt: number },
     *           random?: Uint8Array, simulated?: boolean }} shot
     */
    async mix({ audioWindow, timing, random, simulated = false }) {
      requireStarted();
      if (busy) throw new Error('a mix is already in progress');
      if (!(audioWindow instanceof Float32Array))
        throw new TypeError('audioWindow must be a Float32Array');
      if (audioWindow.length === 0) throw new RangeError('audioWindow must not be empty');
      for (const field of TIMING_FIELDS) {
        if (typeof timing?.[field] !== 'number' || !Number.isFinite(timing[field])) {
          throw new RangeError(`timing.${field} must be a finite number`);
        }
      }
      if (random !== undefined) checkRandom(random);

      busy = true;
      const myEpoch = epoch;
      const audioBytes = audioWindow.length * 4;
      const buffer = new Uint8Array(32 + 4 + audioBytes + 24 + RANDOM_BYTES);
      const randomBytes = random ?? freshRandom();
      try {
        const view = new DataView(buffer.buffer);
        let at = 0;
        buffer.set(pool, at);
        at += 32;
        view.setUint32(at, audioBytes, true);
        at += 4;
        for (let i = 0; i < audioWindow.length; i++, at += 4)
          view.setFloat32(at, audioWindow[i], true);
        for (const field of TIMING_FIELDS) {
          view.setFloat64(at, timing[field], true);
          at += 8;
        }
        buffer.set(randomBytes, at);
        const next = await digest(buffer);
        if (epoch !== myEpoch || state !== 'started') {
          next.fill(0);
          throw new Error('pool was reset while mixing');
        }
        pool.fill(0);
        pool = next;
        shotCount += 1;
        simulatedFlags.push(Boolean(simulated));
      } finally {
        buffer.fill(0);
        if (random === undefined) randomBytes.fill(0);
        busy = false;
      }
    },

    /**
     * SHA256(pool || BE32(counter)): the only way the dice get pool-derived bytes (ADR-002).
     * @param {number} counter 0 to 2^32 - 1
     * @returns {Promise<Uint8Array>} 32 bytes; the caller zeroes it when done
     */
    async expand(counter) {
      requireStarted();
      if (!Number.isInteger(counter) || counter < 0 || counter > 0xffffffff) {
        throw new RangeError('counter must be an integer from 0 to 2^32 - 1');
      }
      const input = new Uint8Array(36);
      try {
        input.set(pool, 0);
        new DataView(input.buffer).setUint32(32, counter, false);
        return await digest(input);
      } finally {
        input.fill(0);
      }
    },

    /**
     * Final entropy and audit hash. Refuses before the last shot and refuses twice. The pool
     * bytes are zeroed and dropped, keeping only the audit hash string (R-05).
     * @param {12 | 24} wordCount
     * @returns {Promise<Uint8Array>} 16 or 32 entropy bytes; the caller zeroes them
     */
    async finalise(wordCount) {
      const needed = requiredShots(wordCount);
      requireStarted();
      if (shotCount < needed) throw new Error(`need ${needed} shots, have ${shotCount}`);
      const full = await labelled(FINAL_LABEL, pool);
      const audit = await labelled(AUDIT_LABEL, pool);
      const entropy = full.slice(0, entropyBytes(wordCount));
      full.fill(0);
      auditHex = toHex(audit);
      audit.fill(0);
      pool.fill(0);
      pool = null;
      state = 'finalised';
      return entropy;
    },

    /**
     * Public audit data: never the pool, the entropy or the seed (FR8.4).
     * @returns {{ shotCount: number, simulatedFlags: boolean[], finalPoolSha256Hex: string | null }}
     */
    getAudit: () => ({
      shotCount,
      simulatedFlags: [...simulatedFlags],
      finalPoolSha256Hex: auditHex,
    }),

    /** Zero and drop everything; back to "not started" (R-12). Safe in any state. */
    reset() {
      epoch += 1;
      if (pool) pool.fill(0);
      pool = null;
      state = 'idle';
      shotCount = 0;
      simulatedFlags = [];
      auditHex = null;
    },
  };
}
