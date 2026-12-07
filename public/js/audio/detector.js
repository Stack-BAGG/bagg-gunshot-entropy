// ShotDetector (contract C5, FR2.1 to FR2.4). A pure leaf: no imports, no DOM, no Web Audio.
//
// Samples are grouped into 1 ms sub-blocks whatever the callback size. A shot fires on a sub-block
// when its peak reaches the threshold, rose fast enough from the previous sub-block, and stands
// 12 dB above a slowly moving room baseline; then a lockout ignores echoes. The shot's window is
// 10 ms before and 40 ms after the trigger sub-block, copied into a NEW Float32Array.
//
// One pass, no allocation in the loop: the ring is created once, and only a finished shot allocates
// its window. The ring is zeroed at reset. Nothing is logged or stored outside this closure.

export const MODES = Object.freeze({
  live: Object.freeze({
    label: 'Live Range',
    thresholdRangeDb: Object.freeze([-30, -1]),
    thresholdDefaultDb: -12,
    minRiseDbPerMs: 6,
    lockoutMs: 250,
  }),
  tap: Object.freeze({
    label: 'Tap Test',
    thresholdRangeDb: Object.freeze([-50, -10]),
    thresholdDefaultDb: -36,
    minRiseDbPerMs: 2,
    lockoutMs: 120,
  }),
});

const FLOOR_DB = -100; // silence reads as this, never -Infinity
const MARGIN_DB = 12; // a shot must stand this far above the room baseline
const TAU_MS = 2000; // baseline time constant
const SLEW_DB_PER_MS = 0.003; // the baseline never rises faster than 3 dB per second
const WARMUP_MS = 500; // nothing fires while the microphone settles and the baseline is seeded
const PRE_MS = 10;
const POST_MS = 40;
const RING_MS = PRE_MS + POST_MS;
const NONE = Object.freeze([]);

const toDb = (peak) => (peak <= 1e-5 ? FLOOR_DB : 20 * Math.log10(peak));

/**
 * @param {{ sampleRate?: number, mode?: 'live' | 'tap', thresholdDb?: number }} [options]
 */
export function createDetector({ sampleRate = 48000, mode = 'live', thresholdDb } = {}) {
  const sub = Math.max(1, Math.round(sampleRate / 1000)); // samples per millisecond
  const ringLen = sub * RING_MS;
  const ring = new Float32Array(ringLen);
  const alpha = 1 - Math.exp(-1 / TAU_MS);

  let params = MODES[mode] ?? MODES.live;
  let threshold = 0;
  let pos = 0; // next ring write index (also the oldest sample)
  let subFill = 0;
  let subMax = 0;
  let prevDb = FLOOR_DB;
  let baseline = FLOOR_DB;
  let warmSum = 0;
  let warmCount = 0;
  let lockLeft = 0; // sub-blocks of lockout still to run
  let postLeft = 0; // samples still to collect after the trigger sub-block
  let levelMax = FLOOR_DB;

  const clamp = (db) => {
    const [low, high] = params.thresholdRangeDb;
    return Math.min(high, Math.max(low, db));
  };
  threshold = clamp(Number.isFinite(thresholdDb) ? thresholdDb : params.thresholdDefaultDb);

  /** Close a 1 ms sub-block: level, rise, warm-up, trigger, baseline. */
  function endSubBlock() {
    const peakDb = toDb(subMax);
    subMax = 0;
    subFill = 0;
    if (peakDb > levelMax) levelMax = peakDb;
    const rise = peakDb - prevDb;
    prevDb = peakDb;
    if (warmCount < WARMUP_MS) {
      warmSum += peakDb;
      warmCount += 1;
      if (warmCount === WARMUP_MS) baseline = warmSum / WARMUP_MS;
      return;
    }
    if (lockLeft > 0) {
      lockLeft -= 1;
      return;
    }
    if (peakDb >= threshold && rise >= params.minRiseDbPerMs && peakDb >= baseline + MARGIN_DB) {
      lockLeft = params.lockoutMs;
      postLeft = (POST_MS - 1) * sub; // the trigger sub-block is the first of the 40 ms
      return;
    }
    const next = baseline + alpha * (peakDb - baseline);
    baseline = Math.min(next, baseline + SLEW_DB_PER_MS);
  }

  /** The 50 ms in the ring, oldest first, as a new array; `back` is samples to the block's end. */
  function finishShot(back) {
    const window = new Float32Array(ringLen);
    window.set(ring.subarray(pos), 0);
    window.set(ring.subarray(0, pos), ringLen - pos);
    let peak = 0;
    for (let i = 0; i < ringLen; i++) {
      const a = window[i] < 0 ? -window[i] : window[i];
      if (a > peak) peak = a;
    }
    return { window, peakDb: toDb(peak), backSamples: back + POST_MS * sub };
  }

  return {
    /**
     * Feed mono samples (any length). Returns the shots finished inside this block: usually the
     * shared empty array.
     * @param {Float32Array} block
     * @returns {{ window: Float32Array, peakDb: number, backSamples: number }[]}
     */
    process(block) {
      let shots = NONE;
      const length = block.length;
      for (let i = 0; i < length; i++) {
        const x = block[i];
        ring[pos] = x;
        pos = pos + 1 === ringLen ? 0 : pos + 1;
        const a = x < 0 ? -x : x;
        if (a > subMax) subMax = a;
        if (postLeft > 0) {
          postLeft -= 1;
          if (postLeft === 0) {
            const shot = finishShot(length - 1 - i);
            if (shots === NONE) shots = [shot];
            else shots.push(shot);
          }
        }
        subFill += 1;
        if (subFill === sub) endSubBlock();
      }
      return shots;
    },

    setThreshold(db) {
      if (Number.isFinite(db)) threshold = clamp(db);
    },

    /** Switch parameter sets at once; the threshold is clamped into the new range. */
    setMode(next) {
      if (!MODES[next]) return;
      params = MODES[next];
      threshold = clamp(threshold);
    },

    getThreshold: () => threshold,

    /** Loudest sub-block since the previous call (so a 1 ms shot is never missed by a frame). */
    getLevel() {
      const peakDb = levelMax;
      levelMax = FLOOR_DB;
      return { peakDb };
    },

    /**
     * Fill `out` with min/max pairs over the ring (the last 50 ms), oldest first, for drawing.
     * @param {Float32Array} out
     */
    getWaveform(out) {
      const pairs = out.length >> 1;
      for (let p = 0; p < pairs; p++) {
        const from = Math.floor((p * ringLen) / pairs);
        const to = Math.floor(((p + 1) * ringLen) / pairs);
        let low = Infinity;
        let high = -Infinity;
        for (let k = from; k < to; k++) {
          const index = pos + k < ringLen ? pos + k : pos + k - ringLen;
          const x = ring[index];
          if (x < low) low = x;
          if (x > high) high = x;
        }
        out[2 * p] = low === Infinity ? 0 : low;
        out[2 * p + 1] = high === -Infinity ? 0 : high;
      }
    },

    /** Forget everything and zero the ring. The threshold and mode are kept. */
    reset() {
      ring.fill(0);
      pos = 0;
      subFill = 0;
      subMax = 0;
      prevDb = FLOOR_DB;
      baseline = FLOOR_DB;
      warmSum = 0;
      warmCount = 0;
      lockLeft = 0;
      postLeft = 0;
      levelMax = FLOOR_DB;
    },
  };
}
