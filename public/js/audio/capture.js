// AudioCapture (contract C5, functional-spec Workflows 1, 3, 4 and 5). The audio edge: asks for the
// microphone inside the caller's gesture, builds the pipeline (source, ScriptProcessorNode with
// 256-sample blocks, destination), feeds the detector, turns each finished window into a
// Measurement and hands it to `submitShot` in the same call stack.
//
// It imports only the detector. `submitShot`, `reportSourceError` and the controller's state are
// passed in, so it never sees the controller or the crypto core (ADR-004). Every failure maps to one
// of the four C2 codes, reported once; no browser error text is kept or shown, nothing is logged,
// and no audio is stored (the controller zeroes each accepted window; a shot that is not submitted
// is zeroed here). `startCapture` never rejects and `stopCapture` never throws.

import { createDetector, MODES } from './detector.js';

export { MODES };

const BLOCK = 256;
const CONSTRAINTS = {
  audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
};

/** @type {object | null} the one running (or starting) capture */
let current = null;

const quiet = (fn) => {
  try {
    fn();
  } catch {
    // teardown keeps going whatever one step does
  }
};

function report(s, code) {
  quiet(() => s.options.reportSourceError?.(code));
}

/** Stop everything this capture built. Idempotent; reports nothing itself. */
function teardown(s) {
  if (s.stopped) return;
  s.stopped = true;
  if (current === s) current = null;
  quiet(() => {
    s.node.onaudioprocess = null;
    s.node.disconnect();
  });
  quiet(() => s.source.disconnect());
  quiet(() => s.track.removeEventListener('ended', s.onEnded));
  quiet(() => s.d.mediaDevices.removeEventListener('devicechange', s.onDeviceChange));
  quiet(() => removeResume(s));
  quiet(() => s.stream.getTracks().forEach((track) => track.stop()));
  quiet(() => {
    s.ctx.onstatechange = null;
    Promise.resolve(s.ctx.close()).catch(() => {});
  });
  quiet(() => s.detector.reset());
  quiet(() => s.options.onStop?.());
}

/** The device is gone or the callback failed: stop, then report `lost` once. */
function lose(s) {
  if (s.stopped) return;
  teardown(s);
  report(s, 'lost');
}

function removeResume(s) {
  if (!s.resuming) return;
  s.resuming = false;
  s.d.document.removeEventListener('click', s.resume);
  s.d.document.removeEventListener('keydown', s.resume);
}

/** React to the context state: report a suspension once and offer a tap to resume; clear on run. */
function onState(s) {
  if (s.stopped) return;
  const state = s.ctx.state;
  if (state === 'running') {
    removeResume(s);
    if (s.suspendedReported) {
      s.suspendedReported = false;
      quiet(() => s.options.clearSourceError?.('suspended'));
    }
  } else if (state === 'suspended' || state === 'interrupted') {
    if (!s.suspendedReported) {
      s.suspendedReported = true;
      report(s, 'suspended');
    }
    if (!s.resuming) {
      s.resuming = true;
      s.d.document.addEventListener('click', s.resume);
      s.d.document.addEventListener('keydown', s.resume);
    }
  }
}

function handleShot(s, shot) {
  const { options, ctx } = s;
  const counted = (options.getState?.() ?? 'CEREMONY') === 'CEREMONY';
  if (counted) {
    const back = shot.backSamples / ctx.sampleRate;
    options.submitShot({
      source: 'audio',
      audioWindow: shot.window,
      sampleRate: ctx.sampleRate,
      peakDb: shot.peakDb,
      timestampMs: s.d.now() - back * 1000,
      contextTimeS: ctx.currentTime - back,
    });
  } else {
    shot.window.fill(0); // not submitted, so nobody else will zero it
  }
  quiet(() => options.onShot?.(counted));
}

function onBlock(s, event) {
  if (s.stopped) return;
  try {
    for (const shot of s.detector.process(event.inputBuffer.getChannelData(0))) handleShot(s, shot);
  } catch {
    lose(s); // never leave a microphone running without a working detector
  }
}

/** After `devicechange`: report `lost` only when the device in use is certainly gone. */
async function checkDevice(s) {
  if (!s.deviceId) return;
  let devices;
  try {
    devices = await s.d.mediaDevices.enumerateDevices();
  } catch {
    return;
  }
  if (s.stopped || !Array.isArray(devices) || devices.length === 0) return;
  if (!devices.some((device) => device.deviceId === s.deviceId)) lose(s);
}

/**
 * Ask for the microphone and start detecting. Call it inside the user's gesture. A failure calls
 * `reportSourceError` once with a C2 code and never rejects.
 * @param {{
 *   mode?: 'live' | 'tap', thresholdDb?: number,
 *   submitShot: (m: object) => void, reportSourceError: (code: string) => void,
 *   getState?: () => string, clearSourceError?: (code: string) => void,
 *   onStart?: (settings: { echoCancellation: boolean, noiseSuppression: boolean, autoGainControl: boolean }) => void,
 *   onShot?: (counted: boolean) => void, onStop?: () => void,
 * }} options
 * @param {{ mediaDevices?: object, AudioContext?: Function, now?: () => number, document?: object }} [deps]
 *   real globals by default, read when this runs
 * @returns {Promise<void>}
 */
export async function startCapture(options, deps = {}) {
  if (current) return;
  const d = {
    mediaDevices: deps.mediaDevices ?? globalThis.navigator?.mediaDevices,
    AudioContext: deps.AudioContext ?? globalThis.AudioContext ?? globalThis.webkitAudioContext,
    now: deps.now ?? (() => globalThis.performance.now()),
    document: deps.document ?? globalThis.document,
  };
  const s = { options, d, stopped: false, resuming: false, suspendedReported: false };
  current = s;
  try {
    s.ctx = new d.AudioContext(); // in the gesture, before the first await
    s.detector = createDetector({
      sampleRate: s.ctx.sampleRate,
      mode: options.mode,
      thresholdDb: options.thresholdDb,
    });
    if (s.ctx.state === 'suspended') s.ctx.resume().catch(() => {});
    const stream = await d.mediaDevices.getUserMedia(CONSTRAINTS);
    if (s.stopped) {
      // stopCapture ran while the permission prompt was open: release what just arrived
      quiet(() => stream.getTracks().forEach((track) => track.stop()));
      return;
    }
    s.stream = stream;
    s.track = stream.getAudioTracks()[0];
    const settings = s.track.getSettings?.() ?? {};
    s.deviceId = settings.deviceId;
    s.source = s.ctx.createMediaStreamSource(s.stream);
    s.node = s.ctx.createScriptProcessor(BLOCK, 1, 1);
    s.node.onaudioprocess = (event) => onBlock(s, event);
    s.source.connect(s.node);
    s.node.connect(s.ctx.destination);
    s.onEnded = () => lose(s);
    s.onDeviceChange = () => checkDevice(s);
    s.resume = async () => {
      try {
        await s.ctx.resume();
        onState(s);
      } catch {
        // stays attached for the next tap
      }
    };
    s.track.addEventListener('ended', s.onEnded);
    d.mediaDevices.addEventListener('devicechange', s.onDeviceChange);
    s.ctx.onstatechange = () => onState(s);
    quiet(() =>
      options.onStart?.({
        echoCancellation: settings.echoCancellation === true,
        noiseSuppression: settings.noiseSuppression === true,
        autoGainControl: settings.autoGainControl === true,
      }),
    );
    onState(s);
  } catch (error) {
    const wasStopped = s.stopped;
    teardown(s); // releases whatever was built so far; every step tolerates a missing piece
    const name = error?.name;
    if (!wasStopped) {
      report(s, name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'no-device');
    }
  }
}

/** Stop every track and close the context. Safe to call twice; never throws. */
export function stopCapture() {
  if (current) teardown(current);
}

export function setThreshold(thresholdDb) {
  current?.detector.setThreshold(thresholdDb);
}

export function setMode(mode) {
  current?.detector.setMode(mode);
}

/** @returns {{ peakDb: number }} the loudest sub-block since the last call (-100 when off) */
export function getLevel() {
  return current ? current.detector.getLevel() : { peakDb: -100 };
}

/** Fill `out` (256 floats) with a decimated min/max trace of the last 50 ms; zeros when off. */
export function getWaveform(out) {
  if (current) current.detector.getWaveform(out);
  else out.fill(0);
}
