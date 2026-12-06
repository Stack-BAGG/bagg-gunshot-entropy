import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createController, ERROR_MESSAGE, SOURCE_ERROR_MESSAGES } from '../public/js/controller.js';
import { makeController, runCeremony, untilState, fire, shot, tick } from './helpers.mjs';
import { trackedCount } from '../public/js/secrets.js';

const rejections = [];
process.on('unhandledRejection', (reason) => rejections.push(reason));

test('starts in SETUP and start() moves to CEREMONY at once', () => {
  const controller = makeController();
  assert.equal(controller.getState(), 'SETUP');
  controller.start();
  assert.equal(controller.getState(), 'CEREMONY');
  assert.deepEqual(controller.getProgress(), { finished: 0, accepted: 0, required: 12 });
});

test('shots are ignored in SETUP', () => {
  const controller = makeController();
  controller.submitShot(shot(0));
  assert.equal(controller.getProgress().accepted, 0);
});

test('twelve same-tick shots reach RESULT with a valid mnemonic and bc1q address', async () => {
  const controller = makeController();
  const seen = [];
  controller.onStateChange((s) => seen.push(s));
  await runCeremony(controller);
  assert.deepEqual(seen, ['CEREMONY', 'DERIVING', 'RESULT']);
  assert.equal(controller.getMnemonic().length, 12);
  assert.match(controller.getAddress().address, /^bc1q[02-9ac-hj-np-z]{38}$/);
  assert.equal(controller.getShots().length, 12);
  assert.equal(controller.allShotsSimulated(), true);
  assert.equal(controller.getDice(0).length, 5);
});

test('the serial queue gives the same result for the same inputs and CSPRNG', async () => {
  const fixed = (array) => {
    array.fill(7);
    return array;
  };
  const a = makeController({ getRandomValues: fixed });
  const b = makeController({ getRandomValues: fixed });
  a.start();
  fire(a, 12);
  await untilState(a, 'RESULT');
  b.start();
  for (let i = 0; i < 12; i++) {
    b.submitShot(shot(i));
    await tick(); // one at a time
  }
  await untilState(b, 'RESULT');
  assert.deepEqual(a.getMnemonic(), b.getMnemonic());
  assert.equal(a.getAddress().address, b.getAddress().address);
});

test('the thirteenth shot is dropped', async () => {
  const controller = makeController();
  controller.start();
  fire(controller, 13);
  assert.equal(controller.getProgress().accepted, 12);
  await untilState(controller, 'RESULT');
  assert.equal(controller.getShots().length, 12);
});

test('a 24-word choice needs 24 shots', async () => {
  const controller = makeController({ getChoices: () => ({ wordCount: 24 }) });
  await runCeremony(controller, 24);
  assert.equal(controller.getMnemonic().length, 24);
  assert.equal(controller.getWordCount(), 24);
});

test('a failing choices provider falls back to the defaults', () => {
  const controller = makeController({
    getChoices: () => {
      throw new Error('provider failed');
    },
  });
  controller.start();
  assert.equal(controller.getProgress().required, 12);
});

test('shot summaries carry the interval and the simulated flag; the first interval is 0', async () => {
  const controller = makeController();
  await runCeremony(controller);
  const shots = controller.getShots();
  assert.equal(shots[0].intervalMs, 0);
  assert.equal(shots[1].intervalMs, 250);
  assert.equal(shots[0].simulatedFlag, true);
  assert.ok(Number.isFinite(shots[0].peakDb));
});

test('the audio window is zeroed after the mix and nothing stays tracked at RESULT', async () => {
  const controller = makeController();
  controller.start();
  const measurement = shot(0);
  controller.submitShot(measurement);
  for (let i = 1; i < 12; i++) controller.submitShot(shot(i));
  await untilState(controller, 'RESULT');
  assert.ok(measurement.audioWindow.every((v) => v === 0));
  assert.equal(trackedCount(), 0);
});

test('pause and resume keep the shots; shots are dropped while paused', async () => {
  const controller = makeController();
  controller.start();
  fire(controller, 3);
  controller.pause();
  assert.equal(controller.getState(), 'PAUSED');
  controller.submitShot(shot(9));
  assert.equal(controller.getProgress().accepted, 3);
  controller.resume();
  assert.equal(controller.getState(), 'CEREMONY');
  fire(controller, 9);
  await untilState(controller, 'RESULT');
  assert.equal(controller.getShots().length, 12);
});

test('pause() at RESULT keeps the state and runs the reblur hooks', async () => {
  const controller = makeController();
  let reblurred = 0;
  controller.registerReblur('view', () => reblurred++);
  await runCeremony(controller);
  controller.pause();
  assert.equal(controller.getState(), 'RESULT');
  assert.equal(reblurred, 1);
  controller.resume(); // no effect outside PAUSED
  assert.equal(controller.getState(), 'RESULT');
});

test('startOver wipes everything and returns to SETUP; stop hooks then wipe hooks run', async () => {
  const controller = makeController();
  const order = [];
  controller.registerStop('stop-a', () => order.push('stop'));
  controller.registerWipe('wipe-a', () => order.push('wipe'));
  await runCeremony(controller);
  order.length = 0;
  const outcome = controller.startOver();
  assert.deepEqual(outcome, { ok: true, failed: [] });
  assert.deepEqual(order, ['stop', 'wipe']);
  assert.equal(controller.getState(), 'SETUP');
  assert.equal(controller.getMnemonic(), null);
  assert.equal(controller.getAddress(), null);
  assert.deepEqual(controller.getShots(), []);
  assert.equal(controller.getMessage(), null);
});

test('startOver in SETUP is a no-op', () => {
  const controller = makeController();
  assert.deepEqual(controller.startOver(), { ok: true, failed: [] });
  assert.equal(controller.getState(), 'SETUP');
});

test('hook failures are collected by name, every hook still runs, and a message shows names only', () => {
  const controller = makeController();
  let reached = false;
  controller.registerStop('mic', () => {
    throw new Error('secret-looking detail');
  });
  controller.registerWipe('dice', () => {
    throw new Error('another');
  });
  controller.registerWipe('qr', () => {
    reached = true;
  });
  controller.start();
  const outcome = controller.startOver();
  assert.equal(outcome.ok, false);
  assert.deepEqual(outcome.failed.sort(), ['dice', 'mic']);
  assert.equal(reached, true);
  assert.equal(controller.getState(), 'SETUP');
  const message = controller.getMessage();
  assert.equal(message.role, 'alert');
  assert.match(message.text, /dice/);
  assert.doesNotMatch(message.text, /secret-looking/);
});

test('Start over mid-derivation discards the result (stale session)', async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const controller = createController({ nextPaint: () => gate });
  controller.start();
  fire(controller, 12);
  await untilState(controller, 'DERIVING');
  controller.startOver();
  release();
  await tick();
  await tick();
  assert.equal(controller.getState(), 'SETUP');
  assert.equal(controller.getMnemonic(), null);
});

test('error boundary: a failing step wipes, shows only the generic message, and runs stop hooks', async () => {
  let calls = 0;
  const controller = makeController({
    getRandomValues: (array) => {
      calls += 1;
      if (calls > 3) throw new Error('mnemonic abandon leak');
      array.fill(1);
      return array;
    },
  });
  let stopped = 0;
  controller.registerStop('mic', () => stopped++);
  controller.start();
  fire(controller, 12);
  await untilState(controller, 'ERROR');
  assert.equal(stopped, 1);
  assert.equal(controller.getMnemonic(), null);
  assert.equal(controller.getMessage(), null);
  assert.equal(ERROR_MESSAGE.includes('leak'), false);
  controller.submitShot(shot(0)); // ignored in ERROR
  assert.equal(controller.getProgress().accepted, 0);
  assert.equal(controller.startOver().ok, true);
  assert.equal(controller.getState(), 'SETUP');
});

test('reportSourceError shows the fixed text; unknown codes are ignored', () => {
  const controller = makeController();
  controller.reportSourceError('denied');
  assert.deepEqual(controller.getMessage(), { role: 'alert', text: SOURCE_ERROR_MESSAGES.denied });
  controller.startOver(); // SETUP: no-op, message stays
  controller.reportSourceError('nonsense');
  assert.equal(controller.getMessage().text, SOURCE_ERROR_MESSAGES.denied);
});

test('the suspended text points at the tap-anywhere recovery, not at a hidden button', () => {
  assert.equal(
    SOURCE_ERROR_MESSAGES.suspended,
    'The audio system was paused by the browser. Tap the page to resume the microphone.',
  );
  const controller = makeController();
  controller.reportSourceError('suspended');
  assert.equal(controller.getMessage().text, SOURCE_ERROR_MESSAGES.suspended);
});

test('clearSourceError clears the message only when it is the one that code produced', () => {
  const controller = makeController();
  let changes = 0;
  controller.onChange(() => changes++);
  controller.reportSourceError('suspended');
  assert.equal(changes, 1);
  controller.clearSourceError('denied'); // a different code: the message stays
  assert.equal(controller.getMessage().text, SOURCE_ERROR_MESSAGES.suspended);
  controller.clearSourceError('nonsense'); // unknown: ignored
  assert.notEqual(controller.getMessage(), null);
  controller.clearSourceError('suspended');
  assert.equal(controller.getMessage(), null);
  assert.equal(changes, 2, 'one change notification for the clear');
  controller.clearSourceError('suspended'); // nothing to clear: no notification
  assert.equal(changes, 2);
});

test('clearSourceError leaves a different message (a Start over failure) alone', () => {
  const controller = makeController();
  controller.registerWipe('bad', () => {
    throw new Error('x');
  });
  controller.start();
  controller.startOver();
  const before = controller.getMessage();
  assert.ok(before.text.startsWith('Something did not stop or clear'));
  controller.clearSourceError('lost');
  assert.deepEqual(controller.getMessage(), before);
});

test('callbacks that throw never break the ceremony', async () => {
  const controller = makeController();
  controller.onChange(() => {
    throw new Error('view broke');
  });
  controller.onStateChange(() => {
    throw new Error('unit broke');
  });
  controller.onAddressReady(() => {
    throw new Error('qr broke');
  });
  await runCeremony(controller);
  assert.equal(controller.getState(), 'RESULT');
});

test('onAddressReady fires once with the address and URI', async () => {
  const controller = makeController();
  const received = [];
  controller.onAddressReady((a) => received.push(a));
  await runCeremony(controller);
  assert.equal(received.length, 1);
  assert.equal(received[0].uri, `bitcoin:${received[0].address}`);
});

test('registration validates its arguments', () => {
  const controller = makeController();
  assert.throws(() => controller.registerWipe('', () => {}), TypeError);
  assert.throws(() => controller.registerStop('x', null), TypeError);
  assert.throws(() => controller.onChange(1), TypeError);
  assert.throws(() => controller.onStateChange(1), TypeError);
  assert.throws(() => controller.onAddressReady(1), TypeError);
});

test('submitShot ignores null and non-object input', () => {
  const controller = makeController();
  controller.start();
  controller.submitShot(null);
  controller.submitShot('x');
  assert.equal(controller.getProgress().accepted, 0);
});

test('nothing is printed or stored while a ceremony runs', async () => {
  const printed = [];
  const originals = {};
  for (const name of ['log', 'info', 'warn', 'error', 'debug']) {
    originals[name] = console[name];
    console[name] = (...args) => printed.push(args);
  }
  try {
    const controller = makeController();
    await runCeremony(controller);
    controller.startOver();
  } finally {
    Object.assign(console, originals);
  }
  assert.deepEqual(printed, []);
  assert.equal(trackedCount(), 0);
});

test('no unhandled rejection was raised by any test above', async () => {
  await tick();
  await tick();
  assert.deepEqual(rejections, []);
});
