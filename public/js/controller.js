// CeremonyController (contracts C1 and C2, functional-spec Workflows 2, 3 and 5).
//
// Owns the page state machine (SETUP, CEREMONY, PAUSED, DERIVING, RESULT, ERROR), the serial shot
// queue, the session token, the error boundary and the hook registry. Layer 2: it imports the
// crypto core and the secrets registry, never a view. Views read state through the getters below
// and call its methods; later Units plug in through registerWipe, registerStop, onAddressReady,
// onStateChange and the shot-source functions.
//
// Hard rules kept here: no console, no storage, no network, no Math.random. Every async path is
// caught (a failure moves to ERROR; nothing is left as an unhandled rejection), and no error text
// is ever shown or stored, so no secret can reach a message.

import { createCrypto } from './crypto/index.js';
import { track, wipeTracked, zeroAndUntrack } from './secrets.js';

/** @typedef {'SETUP' | 'CEREMONY' | 'PAUSED' | 'DERIVING' | 'RESULT' | 'ERROR'} SessionState */

export const ERROR_MESSAGE =
  'Something went wrong while building your seed phrase. Start over and try again.';

/** Fixed text for each source error code (C2). Never built from a browser error string. */
export const SOURCE_ERROR_MESSAGES = Object.freeze({
  denied:
    'Microphone permission was denied. Use Simulate Shot or allow the microphone and try again.',
  'no-device': 'No microphone was found. Use Simulate Shot or connect one.',
  suspended: 'The audio system was paused by the browser. Tap the page to resume the microphone.',
  lost: 'The microphone stopped working. Use Simulate Shot or enable it again.',
});

const DEFAULT_CHOICES = Object.freeze({
  wordCount: 12,
  mode: 'live',
  thresholdDb: -12,
  useMicrophone: false,
});

/**
 * Wait for the status text to be painted: requestAnimationFrame, then setTimeout(0) (a rAF callback
 * alone runs before paint), raced by a 100 ms timer because browsers do not fire rAF in a hidden
 * tab. Whichever resolves first wins. Injected so tests supply a fake (PD3).
 * @returns {Promise<void>}
 */
export function defaultNextPaint() {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    requestAnimationFrame(() => setTimeout(finish, 0));
    setTimeout(finish, 100);
  });
}

/**
 * @param {{
 *   subtle?: SubtleCrypto,
 *   getRandomValues?: (a: Uint8Array) => Uint8Array,
 *   nextPaint?: () => Promise<void>,
 *   getChoices?: () => { wordCount: number, mode: string, thresholdDb: number, useMicrophone: boolean },
 * }} [options]
 */
export function createController({
  subtle = globalThis.crypto?.subtle,
  getRandomValues = (array) => globalThis.crypto.getRandomValues(array),
  nextPaint = defaultNextPaint,
  getChoices = () => DEFAULT_CHOICES,
} = {}) {
  const core = createCrypto({ subtle, getRandomValues });

  /** @type {SessionState} */
  let state = 'SETUP';
  let session = 0; // the session token: bumped by start, Start over and the error boundary
  let wordCount = 12;
  let required = 12;
  let accepted = 0; // shots taken in, counted the moment they are accepted
  let finished = 0; // shots whose mix and dice have completed
  let previousTimestamp = 0;
  /** @type {{ shotIndex: number, source: string, peakDb: number, intervalMs: number, simulatedFlag: boolean }[]} */
  let shots = [];
  /** @type {{ role: 'status' | 'alert', text: string } | null} */
  let message = null;
  let queue = Promise.resolve();
  let addressNotified = false;

  const wipeHooks = new Map();
  const stopHooks = new Map();
  const reblurHooks = new Map();
  const addressCallbacks = [];
  const stateCallbacks = [];
  const changeCallbacks = [];

  // ---- notifications ------------------------------------------------------------------------
  // A callback that throws must not break the ceremony or leak into it, so each is isolated. The
  // thrown value is dropped on purpose: nothing may be printed, and it could hold anything.
  function callAll(callbacks, ...args) {
    for (const callback of callbacks) {
      try {
        callback(...args);
      } catch {
        // isolated: a failing view or Unit callback never changes the ceremony
      }
    }
  }

  function notifyChange() {
    callAll(changeCallbacks);
  }

  function setState(next) {
    if (state === next) return;
    state = next;
    callAll(stateCallbacks, next);
    notifyChange();
  }

  function setMessage(next) {
    message = next;
    notifyChange();
  }

  // ---- hooks --------------------------------------------------------------------------------
  function register(map, kind, name, fn) {
    if (typeof name !== 'string' || name === '')
      throw new TypeError(`${kind}: name must be a string`);
    if (typeof fn !== 'function') throw new TypeError(`${kind}: fn must be a function`);
    map.set(name, fn); // same name replaces the earlier function, keeping its place in the order
  }

  /** Run every hook in registration order; one that throws never stops the rest. Names only. */
  function runHooks(map) {
    const failed = [];
    for (const [name, fn] of map) {
      try {
        fn();
      } catch {
        failed.push(name);
      }
    }
    return failed;
  }

  /** The single wipe path: wipe hooks, tracked buffers, then the result data (security-design). */
  function wipeAll() {
    const failed = runHooks(wipeHooks);
    wipeTracked();
    core.reset();
    shots = [];
    accepted = 0;
    finished = 0;
    previousTimestamp = 0;
    addressNotified = false;
    return failed;
  }

  // ---- the error boundary and the serial queue ----------------------------------------------
  /** One boundary for every async step. Ignored when the session is stale (Start over ran). */
  function fail(token) {
    if (token !== session) return;
    session += 1;
    runHooks(stopHooks);
    wipeAll();
    message = null;
    setState('ERROR');
  }

  /** Append a step to the one promise chain, so steps run strictly one at a time. */
  function enqueue(token, step) {
    queue = queue.then(async () => {
      if (token !== session) return;
      try {
        await step();
      } catch {
        // The error object is dropped: it is never printed, stored or shown (NFR3.1, NFR3.7).
        fail(token);
      }
    });
  }

  // ---- derivation (Workflow 3) --------------------------------------------------------------
  async function derive(token) {
    setState('DERIVING');
    runHooks(stopHooks); // stop hooks only: wipe hooks run in Start over, so the result stays on screen
    await nextPaint(); // the status text paints before the work begins (NFR6.3)
    if (token !== session) return;

    const entropy = track(await core.finalise(wordCount));
    let seed = null;
    try {
      if (token !== session) return;
      const words = await core.buildMnemonic(entropy);
      if (token !== session) return;
      seed = track(await core.buildSeed(words));
      if (token !== session) return;
      const derived = await core.buildAddress(seed);
      if (token !== session) return;
      core.storeResult(words, derived.address);
    } finally {
      zeroAndUntrack(entropy);
      if (seed) zeroAndUntrack(seed);
    }
    if (token !== session) return;
    setState('RESULT');
    if (!addressNotified) {
      addressNotified = true;
      callAll(addressCallbacks, core.getAddress());
    }
  }

  async function processShot(token, shotIndex, measurement, shot, interval) {
    const window = measurement.audioWindow;
    try {
      await core.mix({
        audioWindow: window,
        timing: { t: measurement.timestampMs, contextTime: measurement.contextTimeS, dt: interval },
        simulated: shot.simulatedFlag,
      });
    } finally {
      if (window && typeof window.fill === 'function') zeroAndUntrack(window);
    }
    if (token !== session) return;
    await core.deriveDice(shotIndex);
    if (token !== session) return;
    shots.push(shot);
    finished += 1;
    notifyChange();
    if (finished === required) await derive(token);
  }

  // ---- the public object --------------------------------------------------------------------
  const controller = {
    // C1: hooks and callbacks
    registerWipe: (name, fn) => register(wipeHooks, 'registerWipe', name, fn),
    registerStop: (name, fn) => register(stopHooks, 'registerStop', name, fn),
    /** Added by this design: lets ResultView register reblur() so pause() can call it. */
    registerReblur: (name, fn) => register(reblurHooks, 'registerReblur', name, fn),
    onAddressReady(cb) {
      if (typeof cb !== 'function') throw new TypeError('onAddressReady: cb must be a function');
      addressCallbacks.push(cb);
    },
    onStateChange(cb) {
      if (typeof cb !== 'function') throw new TypeError('onStateChange: cb must be a function');
      stateCallbacks.push(cb);
    },
    /** Called after any observable change: state, a finished shot, or a message. */
    onChange(cb) {
      if (typeof cb !== 'function') throw new TypeError('onChange: cb must be a function');
      changeCallbacks.push(cb);
    },
    getState: () => state,

    /**
     * START (and the first Simulate Shot): read the setup choices once, start the pool, and move to
     * CEREMONY at once; the pool start is the first step of the serial queue. No effect unless SETUP.
     */
    start() {
      if (state !== 'SETUP') return;
      let provided = {};
      try {
        provided = getChoices();
      } catch {
        // a Unit's choice provider failed: fall back to the defaults rather than block START
      }
      const choices = { ...DEFAULT_CHOICES, ...provided };
      wordCount = choices.wordCount === 24 ? 24 : 12;
      required = core.requiredShots(wordCount);
      session += 1;
      accepted = 0;
      finished = 0;
      previousTimestamp = 0;
      shots = [];
      addressNotified = false;
      message = null;
      const token = session;
      enqueue(token, () => core.start());
      setState('CEREMONY');
    },

    /** C2. Accepted synchronously, only in CEREMONY and below the required count; else dropped. */
    submitShot(measurement) {
      if (state !== 'CEREMONY' || accepted >= required) return;
      if (measurement === null || typeof measurement !== 'object') return;
      const token = session;
      const shotIndex = accepted;
      accepted += 1;
      const simulated = measurement?.source === 'simulated';
      const interval = shotIndex === 0 ? 0 : measurement.timestampMs - previousTimestamp;
      previousTimestamp = measurement.timestampMs;
      if (measurement.audioWindow && ArrayBuffer.isView(measurement.audioWindow)) {
        track(measurement.audioWindow);
      }
      const shot = {
        shotIndex,
        source: measurement.source,
        peakDb: measurement.peakDb,
        intervalMs: interval,
        simulatedFlag: simulated,
      };
      enqueue(token, () => processShot(token, shotIndex, measurement, shot, interval));
      notifyChange(); // the accepted count changed (Simulate shot may now need disabling)
    },

    /** C2. Shows the fixed text for the code; Simulate Shot stays usable. Unknown codes are ignored. */
    reportSourceError(code) {
      const text = SOURCE_ERROR_MESSAGES[code];
      if (text === undefined) return;
      setMessage({ role: 'alert', text });
    },

    /** C2. Clears the message only when it is the one `code` produced (for example a resume). */
    clearSourceError(code) {
      const text = SOURCE_ERROR_MESSAGES[code];
      if (text === undefined || message === null || message.text !== text) return;
      setMessage(null);
    },

    /** C1. Stop hooks, then wipe hooks, then reset to SETUP. Every hook runs; names are collected. */
    startOver() {
      if (state === 'SETUP') return { ok: true, failed: [] };
      session += 1; // any queued step or running derivation now discards its result
      const failedStop = runHooks(stopHooks);
      const failedWipe = wipeAll();
      const failed = [...new Set([...failedStop, ...failedWipe])];
      message =
        failed.length > 0
          ? { role: 'alert', text: `Something did not stop or clear: ${failed.join(', ')}.` }
          : null;
      setState('SETUP');
      return { ok: failed.length === 0, failed };
    },

    /** C1. CEREMONY to PAUSED; in RESULT the state stays and the card is re-blurred. */
    pause() {
      if (state === 'CEREMONY') {
        setState('PAUSED');
      } else if (state === 'RESULT') {
        runHooks(reblurHooks);
      }
    },

    /** C1. PAUSED to CEREMONY with the shot count and pool kept. No effect otherwise. */
    resume() {
      if (state === 'PAUSED') setState('CEREMONY');
    },

    // ---- read access for views (no secrets besides what the result card shows) ---------------
    getProgress: () => ({ finished, accepted, required }),
    getWordCount: () => wordCount,
    getShots: () => shots.map((shot) => ({ ...shot })),
    getMessage: () => (message === null ? null : { ...message }),
    /** True when at least one shot finished and every finished shot was simulated (AC2.5.2). */
    allShotsSimulated: () => shots.length > 0 && shots.every((shot) => shot.simulatedFlag),
    getDice: (shotIndex) => core.getDice(shotIndex),
    getAudit: () => core.getAudit(),
    /** C6 getMnemonic: words once the result exists, otherwise null. Read at render time only. */
    getMnemonic: () => core.getMnemonic(),
    /** C6 getAddress: `{ address, uri }` once the result exists, otherwise null. */
    getAddress: () => core.getAddress(),
  };

  return controller;
}

/** The page's one controller (C1). Tests build their own with createController. */
export const controller = createController();
