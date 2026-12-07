// Fake browser audio objects for the capture and view tests (NFR5.12). They are passed through the
// `deps` argument, so no test patches globalThis. A shared `log` records the call order, and the
// fakes enforce the real order: the graph is built from the stream getUserMedia returned, and the
// context is closed only after every track has stopped (a violation is recorded in `violations`).
//
// Not a test file: the test glob matches only *.test.mjs.

/** An Error carrying a DOMException-style name, as getUserMedia rejects with. */
export function namedError(name) {
  const error = new Error(`fake ${name}`);
  error.name = name;
  return error;
}

export function createClock(start = 1000) {
  let time = start;
  return {
    now: () => time,
    advance: (ms) => {
      time += ms;
    },
  };
}

/** requestFrame stand-in: callbacks wait until `run()`, which runs those queued at call time. */
export function createFrames() {
  let queue = [];
  return {
    requestFrame: (cb) => queue.push(cb),
    pending: () => queue.length,
    run() {
      const batch = queue;
      queue = [];
      for (const cb of batch) cb();
      return batch.length;
    },
  };
}

/** A document-like event target (click and keydown listeners) that counts what is attached. */
export function createFakeDocument() {
  const listeners = new Map();
  return {
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => listeners.get(type)?.delete(fn),
    count: (type) => listeners.get(type)?.size ?? 0,
    fire: (type) => [...(listeners.get(type) ?? [])].map((fn) => fn({ type })),
  };
}

export function createFakeTrack({ log, settings, id = 'mic-1' } = {}) {
  const listeners = new Set();
  const track = {
    stopped: false,
    kind: 'audio',
    getSettings: () => ({
      deviceId: id,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      ...settings,
    }),
    stop() {
      track.stopped = true;
      log?.push('track.stop');
    },
    addEventListener: (type, fn) => type === 'ended' && listeners.add(fn),
    removeEventListener: (type, fn) => type === 'ended' && listeners.delete(fn),
    listenerCount: () => listeners.size,
    fireEnded: () => [...listeners].forEach((fn) => fn({ type: 'ended' })),
  };
  return track;
}

/**
 * @param {{ log?: string[], failWith?: string, noTrack?: boolean, devices?: object[],
 *           enumerateFails?: boolean, settings?: object, deviceId?: string,
 *           hold?: boolean }} [options]
 *   `failWith`: the error name getUserMedia rejects with. `hold`: getUserMedia waits for `grant()`.
 */
export function createFakeMediaDevices({
  log = [],
  failWith,
  devices = [{ kind: 'audioinput', deviceId: 'mic-1' }],
  enumerateFails = false,
  settings,
  deviceId = 'mic-1',
  hold = false,
} = {}) {
  const changeListeners = new Set();
  let release;
  const media = {
    log,
    constraints: [],
    tracks: [],
    streams: [],
    devices,
    enumerateFails,
    getUserMediaCalls: 0,
    async getUserMedia(constraints) {
      media.getUserMediaCalls += 1;
      log.push('getUserMedia');
      media.constraints.push(constraints);
      if (hold) await new Promise((resolve) => (release = resolve));
      if (failWith) throw namedError(failWith);
      const track = createFakeTrack({ log, settings, id: deviceId });
      media.tracks.push(track);
      const stream = {
        getAudioTracks: () => [track],
        getTracks: () => [track],
      };
      media.streams.push(stream);
      return stream;
    },
    grant: () => release?.(),
    async enumerateDevices() {
      log.push('enumerateDevices');
      if (media.enumerateFails) throw namedError('NotAllowedError');
      return media.devices;
    },
    addEventListener: (type, fn) => type === 'devicechange' && changeListeners.add(fn),
    removeEventListener: (type, fn) => type === 'devicechange' && changeListeners.delete(fn),
    deviceChangeListeners: () => changeListeners.size,
    fireDeviceChange: () => [...changeListeners].forEach((fn) => fn({ type: 'devicechange' })),
  };
  return media;
}

/**
 * A constructor standing in for AudioContext. `Context.instances` lists what was created.
 * @param {{ log?: string[], media?: ReturnType<typeof createFakeMediaDevices>,
 *           state?: string, sampleRate?: number, resumeFails?: boolean, throwOnCreate?: boolean }} options
 */
export function createFakeAudioContext({
  log = [],
  media,
  state = 'running',
  sampleRate = 48000,
  resumeFails = false,
  throwOnCreate = false,
} = {}) {
  const violations = [];
  class FakeAudioContext {
    static instances = [];
    static violations = violations;
    constructor() {
      if (throwOnCreate) throw namedError('NotSupportedError');
      log.push('ctx.new');
      this.state = state;
      this.sampleRate = sampleRate;
      this.currentTime = 0;
      this.destination = { name: 'destination' };
      this.onstatechange = null;
      this.resumeCalls = 0;
      this.resumeFails = resumeFails; // a test may flip this between taps
      this.closed = false;
      this.processor = null;
      FakeAudioContext.instances.push(this);
    }
    createMediaStreamSource(stream) {
      if (!media?.streams.includes(stream)) violations.push('source before stream');
      log.push('createMediaStreamSource');
      return {
        connect: (node) => log.push(`source.connect:${node === this.processor ? 'node' : '?'}`),
        disconnect: () => log.push('source.disconnect'),
      };
    }
    createScriptProcessor(size, inputs, outputs) {
      log.push(`createScriptProcessor:${size}:${inputs}:${outputs}`);
      if (!media?.streams.length) violations.push('graph before stream');
      this.processor = {
        bufferSize: size,
        onaudioprocess: null,
        connect: (target) => log.push(`node.connect:${target === this.destination ? 'dest' : '?'}`),
        disconnect: () => log.push('node.disconnect'),
      };
      return this.processor;
    }
    setState(next) {
      this.state = next;
      this.onstatechange?.();
    }
    async resume() {
      this.resumeCalls += 1;
      log.push('ctx.resume');
      if (this.resumeFails) throw namedError('InvalidStateError');
      this.setState('running');
    }
    async close() {
      if (media?.tracks.some((track) => !track.stopped)) violations.push('close before stop');
      log.push('ctx.close');
      this.closed = true;
      this.state = 'closed';
    }
    /** Deliver one block to the pipeline as the browser would. */
    feed(block) {
      this.processor?.onaudioprocess?.({
        inputBuffer: { getChannelData: () => block },
        outputBuffer: { getChannelData: () => new Float32Array(block.length) },
      });
    }
  }
  return FakeAudioContext;
}

/** A complete set of fakes wired to one log, plus `deps` ready for startCapture and init. */
export function createAudioRig(options = {}) {
  const log = [];
  const media = createFakeMediaDevices({ log, ...options.media });
  const AudioContext = createFakeAudioContext({ log, media, ...options.context });
  const clock = createClock();
  const frames = createFrames();
  const document = options.document ?? createFakeDocument();
  return {
    log,
    media,
    AudioContext,
    clock,
    frames,
    document,
    get context() {
      return AudioContext.instances.at(-1);
    },
    deps: {
      mediaDevices: media,
      AudioContext,
      now: clock.now,
      requestFrame: frames.requestFrame,
      document,
    },
  };
}
