// ShotSimulator (contract C2, AC2.5.1). The Simulate Shot source: it builds a Measurement with a
// synthetic transient and hands it to controller.submitShot. It never imports the controller; the
// submit function is passed in (ADR-004).
//
// Every shot gets a NEW Float32Array. The controller zeroes the window after mix, so a shared or
// cached buffer would be wiped under the next shot (R-06). The burst shape is deterministic and
// fixed: the shot's entropy comes from the timing and the CSPRNG that the pool adds, not from this
// shape (the pool known-answer vectors use injected inputs, not this).

export const SAMPLE_RATE = 48000;
export const WINDOW_SAMPLES = 2400; // 10 ms before and 40 ms after the trigger at 48 kHz
export const TRIGGER_INDEX = 480; // 10 ms at 48 kHz
const DECAY_SAMPLES = 300;
const BURST_PEAK = 0.9;
const BURST_RADIANS_PER_SAMPLE = 0.7;
const FLOOR_PEAK = 0.01;
const FLOOR_RADIANS_PER_SAMPLE = 0.3;
const SILENT_DB = -120;

/**
 * Peak level of a window in dBFS (full scale = 1.0). An all-zero window is -120.
 * @param {Float32Array} samples
 * @returns {number}
 */
export function peakDbFs(samples) {
  let peak = 0;
  for (const sample of samples) {
    const magnitude = Math.abs(sample);
    if (magnitude > peak) peak = magnitude;
  }
  return peak === 0 ? SILENT_DB : 20 * Math.log10(peak);
}

/**
 * Build one simulated Measurement (C2). `peakDb` is computed from the new buffer before returning.
 * @param {number} timestampMs performance.now() at the trigger
 * @returns {{ source: 'simulated', audioWindow: Float32Array, sampleRate: number,
 *             peakDb: number, timestampMs: number, contextTimeS: number }}
 */
export function buildSimulatedMeasurement(timestampMs) {
  const audioWindow = new Float32Array(WINDOW_SAMPLES);
  for (let n = 0; n < WINDOW_SAMPLES; n++) {
    audioWindow[n] =
      n < TRIGGER_INDEX
        ? FLOOR_PEAK * Math.sin(n * FLOOR_RADIANS_PER_SAMPLE)
        : BURST_PEAK *
          Math.exp(-(n - TRIGGER_INDEX) / DECAY_SAMPLES) *
          Math.sin(n * BURST_RADIANS_PER_SAMPLE);
  }
  return {
    source: 'simulated',
    audioWindow,
    sampleRate: SAMPLE_RATE,
    peakDb: peakDbFs(audioWindow),
    timestampMs,
    contextTimeS: 0,
  };
}

/**
 * @param {{ submitShot: (m: ReturnType<typeof buildSimulatedMeasurement>) => void,
 *           clock?: () => number }} options
 */
export function createSimulator({ submitShot, clock = () => performance.now() }) {
  return {
    /** Take one simulated shot now. */
    fire() {
      submitShot(buildSimulatedMeasurement(clock()));
    },
  };
}
