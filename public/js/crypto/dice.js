// Dice deriver (FR3.2, AC2.3.2, AC2.3.3). Turns the pool state after each shot into five D6 values
// for the tray. The dice are a display of that shot's pool state; the seed comes from
// EntropyPool.finalise, never from these values.
//
// Rule (spec 2.4): take pool.expand(0), pool.expand(1), ... and use each byte below 252 as
// (byte % 6) + 1 until five values are drawn. 252 is a multiple of 6, so there is no modulo bias.
// The pool bytes never leave the pool: this module receives expanded bytes only (ADR-002).

const FACES = 6;
const ACCEPT_BELOW = 252; // 42 * 6
const DICE_PER_SHOT = 5;
const MAX_EXPANSIONS = 1000; // a fixed byte source of all 252+ must fail loudly, not loop forever

/**
 * Draw up to `wanted` values from `bytes` by rejection sampling.
 * @param {Uint8Array} bytes
 * @param {number} wanted
 * @returns {{ values: number[], used: number }} `used` is how many bytes were examined
 */
export function diceFromBytes(bytes, wanted) {
  const values = [];
  let used = 0;
  for (const byte of bytes) {
    if (values.length >= wanted) break;
    used += 1;
    if (byte < ACCEPT_BELOW) values.push((byte % FACES) + 1);
  }
  return { values, used };
}

/**
 * @param {{ pool: { expand: (counter: number) => Promise<Uint8Array> } }} options
 */
export function createDice({ pool }) {
  /** @type {Map<number, number[]>} */
  let perShot = new Map();

  function checkIndex(shotIndex) {
    if (!Number.isInteger(shotIndex) || shotIndex < 0) {
      throw new RangeError('shotIndex must be a non-negative integer');
    }
  }

  return {
    /**
     * Derive and store the five dice for a shot, right after that shot's mix. Returns the stored
     * list itself (wipe() zeroes it); use getDice for a copy.
     * @param {number} shotIndex 0-based
     * @returns {Promise<number[]>}
     */
    async deriveShot(shotIndex) {
      checkIndex(shotIndex);
      const values = [];
      try {
        for (let counter = 0; values.length < DICE_PER_SHOT; counter++) {
          if (counter >= MAX_EXPANSIONS) throw new Error('could not draw five dice values');
          const bytes = await pool.expand(counter);
          try {
            values.push(...diceFromBytes(bytes, DICE_PER_SHOT - values.length).values);
          } finally {
            bytes.fill(0);
          }
        }
      } catch (error) {
        values.fill(0);
        throw error;
      }
      perShot.set(shotIndex, values);
      return values;
    },

    /**
     * Five values from 1 to 6 for a shot that has been derived.
     * @param {number} shotIndex 0-based
     * @returns {number[]} a copy
     */
    getDice(shotIndex) {
      checkIndex(shotIndex);
      const values = perShot.get(shotIndex);
      if (!values) throw new RangeError(`no dice for shot ${shotIndex}`);
      return [...values];
    },

    /** @returns {number} shots with dice */
    count: () => perShot.size,

    /** Zero every stored list and forget it (Start over). */
    wipe() {
      for (const values of perShot.values()) values.fill(0);
      perShot = new Map();
    },
  };
}
