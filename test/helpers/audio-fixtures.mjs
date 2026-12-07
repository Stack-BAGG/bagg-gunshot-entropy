// Generated audio fixtures for the shot detector (AC2.1.1 to AC2.1.8). Nothing is stored: every
// fixture is built in code at 48 kHz from a seeded integer generator, so each run is identical.
// Levels are the peak of the signal in dBFS. Every fixture starts with 1 second of room noise at
// -60 dBFS (longer than the detector's 500 ms warm-up).
//
// Not a test file: the test glob matches only *.test.mjs.

export const SAMPLE_RATE = 48000;
export const LEAD_IN_S = 1;

/** xorshift32: integer state, uniform floats in [0, 1). The same seed gives the same sequence. */
export function createRng(seed) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}

export const amplitude = (db) => 10 ** (db / 20);
const at = (ms) => Math.round((ms / 1000) * SAMPLE_RATE);

/**
 * Room noise for `seconds`; `gainDbAt(t)` (seconds) gives its peak level, default -60 dBFS.
 * @returns {Float32Array}
 */
export function noiseBed(seconds, rng, gainDbAt = () => -60) {
  const out = new Float32Array(Math.round(seconds * SAMPLE_RATE));
  for (let i = 0; i < out.length; i++) {
    out[i] = (rng() * 2 - 1) * amplitude(gainDbAt(i / SAMPLE_RATE));
  }
  return out;
}

/** Add `event` (samples) into `bed` starting at `startMs`; the sum is clamped to full scale. */
export function addEvent(bed, startMs, event) {
  const start = at(startMs);
  for (let i = 0; i < event.length && start + i < bed.length; i++) {
    bed[start + i] = Math.max(-1, Math.min(1, bed[start + i] + event[i]));
  }
  return bed;
}

/** A report: alternating-sign samples decaying with time constant `tauSamples`, first sample = peak. */
export function impulse(peakDb, tauSamples = 150, length = 4800) {
  const out = new Float32Array(length);
  const peak = amplitude(peakDb);
  for (let i = 0; i < length; i++)
    out[i] = (i % 2 === 0 ? 1 : -1) * peak * Math.exp(-i / tauSamples);
  return out;
}

/** Clipped: a 3x overdriven impulse limited to full scale, so the first samples sit at 0 dBFS. */
export function clippedImpulse() {
  const out = impulse(9.54, 150, 4800); // 3x full scale before clipping
  for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, out[i]));
  return out;
}

/** Hand clap: 2 ms rising edge to `peakDb`, then a 30 ms exponential decay over low-passed noise. */
export function clap(peakDb, rng) {
  const length = at(60);
  const raw = new Float32Array(length);
  let low = 0;
  for (let i = 0; i < length; i++) {
    low += 0.35 * (rng() * 2 - 1 - low); // one-pole low-pass: band-limited noise
    const t = i / SAMPLE_RATE;
    const envelope = t < 0.002 ? t / 0.002 : Math.exp(-(t - 0.002) / 0.03);
    raw[i] = low * envelope;
  }
  let max = 0;
  for (const x of raw) max = Math.max(max, Math.abs(x));
  const scale = amplitude(peakDb) / max;
  for (let i = 0; i < length; i++) raw[i] *= scale;
  return raw;
}

// ---- the fixture set ------------------------------------------------------------------------

/** One -6 dBFS report with a decaying tail (AC2.1.1). Impulse at 1.2 s. */
export function singleShot(seed = 1) {
  const rng = createRng(seed);
  return addEvent(noiseBed(3, rng), 1200, impulse(-6));
}

/** The same report with an echo train inside 250 ms (AC2.1.2). */
export function echoTrain(seed = 2) {
  const rng = createRng(seed);
  const bed = noiseBed(3, rng);
  addEvent(bed, 1200, impulse(-6));
  addEvent(bed, 1260, impulse(-12));
  addEvent(bed, 1330, impulse(-18));
  addEvent(bed, 1410, impulse(-24));
  return bed;
}

/** Steady noise at -40 dBFS for 10 s after the lead-in (AC2.1.3). */
export function steadyNoise(seed = 3) {
  const rng = createRng(seed);
  return noiseBed(LEAD_IN_S + 10, rng, (t) => (t < LEAD_IN_S ? -60 : -40));
}

/** Two reports 400 ms apart (AC2.1.4). */
export function twoShots(seed = 4) {
  const rng = createRng(seed);
  const bed = noiseBed(3, rng);
  addEvent(bed, 1200, impulse(-6));
  addEvent(bed, 1600, impulse(-6));
  return bed;
}

/** Noise rising from -60 to -30 dBFS over 10 s (AC2.1.5); returns the bed and where it ends. */
export function slowRise(seed = 5) {
  const rng = createRng(seed);
  const bed = noiseBed(LEAD_IN_S + 10 + 2, rng, (t) =>
    t < LEAD_IN_S ? -60 : Math.min(-30, -60 + 3 * (t - LEAD_IN_S)),
  );
  return bed;
}

/** The slow rise followed by a -10 dBFS report at 11.5 s: exactly one shot (AC2.1.5). */
export function slowRiseThenShot(seed = 5) {
  return addEvent(slowRise(seed), 11500, impulse(-10));
}

/** A full-scale report (AC2.1.6). */
export function clippedShot(seed = 6) {
  const rng = createRng(seed);
  return addEvent(noiseBed(3, rng), 1200, clippedImpulse());
}

/** A clap at -30 dBFS: one shot in Tap Test, none in Live Range (AC2.1.7). */
export function handClap(seed = 7) {
  const rng = createRng(seed);
  return addEvent(noiseBed(3, rng), 1200, clap(-30, rng));
}

/** A report 200 ms after the start, inside the warm-up (nothing may fire). */
export function earlyShot(seed = 8) {
  const rng = createRng(seed);
  return addEvent(noiseBed(2, rng), 200, impulse(-6));
}

/** Cut `samples` into blocks of `size` (the last one may be shorter), as the audio callback would. */
export function* blocks(samples, size = 256) {
  for (let i = 0; i < samples.length; i += size) yield samples.subarray(i, i + size);
}

/** FNV-1a over the float32 bytes, for the "same fixture, same bytes" check. */
export function checksum(samples) {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
