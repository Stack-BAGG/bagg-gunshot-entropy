// MicView (U3, contracts C5 and C7, frontend-components.md): fills the `setup.mic` slot with the
// Enable microphone button, the warning chip, a waveform and a level meter, the sensitivity slider
// and the "Shot heard (not counted)" note. It imports only the audio edge.
//
// Elements are built with createElement, textContent and setAttribute through one tiny helper:
// no markup text, no `style` attribute, no inline handler. Canvases are sized by CSS classes and
// drawn from one animation-frame loop that runs only while the microphone is on; colours come from
// the page's custom properties. No audio sample, level or waveform is kept after the microphone
// stops, and nothing is logged.

import {
  startCapture,
  stopCapture,
  setThreshold,
  setMode,
  getLevel,
  getWaveform,
  MODES,
} from '../audio/capture.js';

const SLOT = 'setup.mic';
const FLOOR_DB = -100;
const METER_MIN_DB = -60;
const HOLD_MS = 2000; // the peak marker holds this long, then falls
const FALL_DB_PER_MS = 0.05;
const HEARD_MS = 1500;
const READOUT_MS = 250; // the numeric peak is rewritten at most four times a second
const WAVE = { width: 512, height: 96, pairs: 128 };
const METER = { width: 512, height: 40 };
const CHIP_TEXT = {
  echoCancellation: 'Echo cancellation is still on',
  noiseSuppression: 'Noise suppression is still on',
  autoGainControl: 'Auto gain control is still on',
};
const STALE_CODES = ['denied', 'no-device', 'lost'];

const dbText = (value) => `${String(Math.round(value)).replace('-', '−')} dBFS`;

/**
 * @param {{
 *   controller: object, slots: object,
 *   deps?: { mediaDevices?: object, AudioContext?: Function, now?: () => number,
 *            requestFrame?: (cb: () => void) => unknown, document?: Document },
 * }} shared `deps` is for tests; the page passes none and the real globals are read at call time
 */
export function init({ controller, slots, deps = {} }) {
  const slot = slots.getSlot(SLOT);
  const doc = deps.document ?? slot.ownerDocument;
  const now = deps.now ?? (() => performance.now());
  const requestFrame = deps.requestFrame ?? ((cb) => requestAnimationFrame(cb));

  function el(tag, attrs = {}, text) {
    const node = doc.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const canvas = (kind, label, size) =>
    el('canvas', {
      class: `mic-canvas mic-canvas--${kind}`,
      role: 'img',
      'aria-label': label,
      width: String(size.width),
      height: String(size.height),
    });

  // ---- elements -----------------------------------------------------------------------------
  const button = el(
    'button',
    { type: 'button', class: 'btn btn--primary', 'data-testid': 'enable-mic' },
    'Enable microphone',
  );
  const status = el(
    'p',
    { class: 'mic-status', tabindex: '-1', 'data-testid': 'mic-status' },
    'Microphone off',
  );
  const chipText = el('span');
  const chip = el('p', {
    class: 'mic-chip',
    role: 'status',
    'data-testid': 'mic-chip',
    hidden: '',
  });
  chip.append(el('span', { class: 'mic-chip__icon', 'aria-hidden': 'true' }, '!'), chipText);
  const waveCanvas = canvas('wave', 'Microphone waveform', WAVE);
  const meterCanvas = canvas('meter', 'Microphone level meter', METER);
  const level = el('p', { class: 'mic-readout', 'data-testid': 'mic-level' }, 'Peak');
  const heard = el('p', { class: 'mic-heard', role: 'status', 'data-testid': 'mic-heard' });
  const slider = el('input', {
    type: 'range',
    id: 'mic-threshold',
    class: 'mic-slider',
    step: '1',
    'data-testid': 'mic-slider',
  });
  const thresholdText = el('p', { class: 'mic-readout', 'data-testid': 'mic-threshold-text' });
  const live = el('div', { class: 'mic-live', hidden: '' });
  live.append(
    waveCanvas,
    meterCanvas,
    level,
    heard,
    el('label', { class: 'label', for: 'mic-threshold' }, 'Sensitivity'),
    slider,
    thresholdText,
  );
  const root = el('div', { class: 'mic', 'data-testid': 'mic-region' });
  root.append(button, status, chip, live);

  // ---- state --------------------------------------------------------------------------------
  let mode = 'live';
  let threshold = MODES.live.thresholdDefaultDb;
  let on = false;
  let starting = false;
  let shownDb = FLOOR_DB;
  let peakHold = FLOOR_DB;
  let holdAt = 0;
  let lastAt = 0;
  let readoutAt = 0;
  let readoutPeak = FLOOR_DB;
  let heardUntil = 0;
  let colors = null;
  let waveGraphics = null;
  let meterGraphics = null;
  const trace = new Float32Array(WAVE.pairs * 2);

  // ---- drawing ------------------------------------------------------------------------------
  function readColors() {
    const style = doc.defaultView?.getComputedStyle(doc.documentElement);
    const get = (name, fallback) => style?.getPropertyValue(name)?.trim() || fallback;
    return {
      bg: get('--bg', '#111315'),
      trace: get('--text', '#f4f1ea'),
      line: get('--accent', '#c9a24d'),
      hold: get('--alert', '#f0806f'),
    };
  }

  function drawWave() {
    const g = waveGraphics;
    if (!g) return;
    g.fillStyle = colors.bg;
    g.fillRect(0, 0, WAVE.width, WAVE.height);
    g.fillStyle = colors.trace;
    const mid = WAVE.height / 2;
    const step = WAVE.width / WAVE.pairs;
    for (let p = 0; p < WAVE.pairs; p++) {
      const low = trace[2 * p];
      const high = trace[2 * p + 1];
      g.fillRect(p * step, mid - high * mid, step, Math.max(1, (high - low) * mid));
    }
  }

  function drawMeter(levelDb) {
    const g = meterGraphics;
    if (!g) return;
    const at = (db) =>
      Math.min(METER.width, Math.max(0, ((db - METER_MIN_DB) / -METER_MIN_DB) * METER.width));
    g.fillStyle = colors.bg;
    g.fillRect(0, 0, METER.width, METER.height);
    g.fillStyle = colors.trace;
    g.fillRect(0, 10, at(levelDb), METER.height - 20);
    g.fillStyle = colors.line;
    g.fillRect(at(threshold) - 1, 0, 3, METER.height);
    g.fillStyle = colors.hold;
    g.fillRect(at(peakHold) - 1, 0, 2, METER.height);
  }

  function frame() {
    if (!on) return;
    const t = now();
    const { peakDb } = getLevel();
    if (peakDb > readoutPeak) readoutPeak = peakDb;
    if (peakDb >= peakHold) {
      peakHold = peakDb;
      holdAt = t;
    } else if (t - holdAt > HOLD_MS) {
      peakHold = Math.max(peakDb, peakHold - FALL_DB_PER_MS * (t - lastAt));
    }
    lastAt = t;
    if (t - readoutAt >= READOUT_MS) {
      level.textContent = `Peak ${dbText(readoutPeak)}`;
      readoutAt = t;
      readoutPeak = FLOOR_DB;
    }
    if (heardUntil !== 0 && t >= heardUntil) {
      heard.textContent = '';
      heardUntil = 0;
    }
    getWaveform(trace);
    shownDb = peakDb;
    drawWave();
    drawMeter(shownDb);
    requestFrame(frame);
  }

  function clearCanvases() {
    trace.fill(0);
    for (const [g, size] of [
      [waveGraphics, WAVE],
      [meterGraphics, METER],
    ]) {
      if (!g) continue;
      g.fillStyle = colors.bg;
      g.fillRect(0, 0, size.width, size.height);
    }
  }

  // ---- slider and mode ----------------------------------------------------------------------
  function syncSlider() {
    const [low, high] = MODES[mode].thresholdRangeDb;
    slider.setAttribute('min', String(low));
    slider.setAttribute('max', String(high));
    slider.value = String(threshold);
    slider.setAttribute('aria-valuetext', dbText(threshold));
    thresholdText.textContent = `Threshold ${dbText(threshold)}`;
  }

  slider.addEventListener('input', () => {
    threshold = Number(slider.value);
    setThreshold(threshold);
    syncSlider();
    drawMeter(shownDb); // the threshold line moves at once, not at the next frame
  });

  slots.onChoiceChange(() => {
    const next = slots.getChoices().mode;
    if (!MODES[next] || next === mode) return;
    mode = next;
    threshold = MODES[mode].thresholdDefaultDb;
    setMode(mode);
    setThreshold(threshold);
    syncSlider();
  });

  // ---- microphone on and off ----------------------------------------------------------------
  /** Back to the "off" look. Safe to call at any time and more than once. */
  function setOff() {
    on = false;
    status.textContent = 'Microphone off';
    button.hidden = false;
    button.disabled = false;
    live.hidden = true;
    chip.hidden = true;
    heard.textContent = '';
    heardUntil = 0;
    clearCanvases();
  }

  function onStart(settings) {
    on = true;
    status.textContent = 'Microphone on'; // first, so the person sees the change at once
    button.hidden = true;
    const items = Object.keys(CHIP_TEXT).filter((key) => settings[key]);
    chipText.textContent = items.map((key) => CHIP_TEXT[key]).join('. ');
    chip.hidden = items.length === 0;
    live.hidden = false;
    syncSlider();
    status.focus();
    for (const code of STALE_CODES) controller.clearSourceError(code);
    colors ??= readColors();
    waveGraphics = waveCanvas.getContext('2d');
    meterGraphics = meterCanvas.getContext('2d');
    shownDb = FLOOR_DB;
    peakHold = FLOOR_DB;
    readoutPeak = FLOOR_DB;
    holdAt = now();
    lastAt = holdAt;
    readoutAt = holdAt;
    requestFrame(frame);
  }

  function onShot(counted) {
    if (counted) return;
    heard.textContent = 'Shot heard (not counted)';
    heardUntil = now() + HEARD_MS;
  }

  async function enable() {
    if (starting || on) return;
    starting = true;
    button.disabled = true;
    await startCapture(
      {
        mode,
        thresholdDb: threshold,
        submitShot: (measurement) => controller.submitShot(measurement),
        reportSourceError: (code) => controller.reportSourceError(code),
        clearSourceError: (code) => controller.clearSourceError(code),
        getState: () => controller.getState(),
        onStart,
        onShot,
        onStop: setOff,
      },
      { ...deps, document: doc, now },
    );
    starting = false;
    if (!on) {
      setOff();
      button.focus();
    }
  }
  button.addEventListener('click', enable);

  /** At page open: no input device means a message now; Enable stays available. */
  async function checkInput() {
    try {
      const devices = deps.mediaDevices ?? globalThis.navigator?.mediaDevices;
      const list = devices?.enumerateDevices ? await devices.enumerateDevices() : [];
      if (!list.some((device) => device.kind === 'audioinput')) {
        controller.reportSourceError('no-device');
      }
    } catch {
      // cannot tell: say nothing
    }
  }

  // ---- wiring -------------------------------------------------------------------------------
  slot.replaceChildren(root);
  slots.claimSlot(SLOT);
  slots.setChoicesProvider('mic', () => ({ mode, thresholdDb: threshold, useMicrophone: on }));
  controller.registerStop('microphone', () => {
    stopCapture();
    setOff();
  });
  controller.registerWipe('mic', () => {
    heard.textContent = '';
    heardUntil = 0;
    clearCanvases();
  });
  syncSlider();
  checkInput();
}
