// DiceView (AC2.3.3 to AC2.3.5, FR5.2, FR6.4, NFR6.14, NFR3.18): jsdom with the real controller,
// slots and tray.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { init, DICE_CAPTION } from '../../public/js/ui/dice-view.js';
import { untilFinished, untilState } from '../helpers.mjs';
import { page } from '../helpers/page.mjs';

const BLANKS = ['–', '–', '–', '–', '–'];
const tiles = (p) => [...p.doc.querySelectorAll('[data-slot="tray.dice"] .die')];
const values = (p) => tiles(p).map((t) => t.textContent);

/** A view over a stand-in controller, on a page that has no dice view of its own. */
function withFake(getDice, finished = 3) {
  const p = page({ views: [] });
  const fake = {
    getProgress: () => ({ finished }),
    getDice,
    registerWipe() {},
    onChange(cb) {
      cb();
    },
  };
  init({ controller: fake, slots: p.slots, deps: { document: p.doc } });
  return p;
}

test('five tiles show a dash before the first shot, with the group label and caption', () => {
  const p = page();
  assert.deepEqual(values(p), BLANKS);
  const group = p.doc.querySelector('[data-testid="dice-group"]');
  assert.equal(group.getAttribute('role'), 'group');
  assert.equal(group.getAttribute('aria-label'), 'Dice (visualisation of the pool state)');
  const caption = p.doc.querySelector('[data-testid="dice-caption"]').textContent;
  assert.equal(
    caption,
    'Dice visualise the pool state; your seed comes from the pool, not from these dice',
  );
  assert.equal(caption, DICE_CAPTION);
  assert.equal(tiles(p)[0].getAttribute('aria-label'), 'Die 1: no value yet');
});

test('after a shot settles the tiles show that shot dice, labelled for assistive technology', async () => {
  const p = page();
  await p.shots(1);
  const expected = p.controller.getDice(0);
  assert.deepEqual(values(p), expected.map(String));
  assert.ok(expected.every((v) => v >= 1 && v <= 6));
  tiles(p).forEach((tile, i) => {
    assert.equal(tile.getAttribute('aria-label'), `Die ${i + 1}: ${expected[i]}`);
  });
});

test('the tiles are correct in the same call stack as the controller change (no timer hop)', async () => {
  const p = page();
  let seen = null;
  p.controller.onChange(() => {
    // registered after the view, so the view has rendered before this runs
    if (p.controller.getProgress().finished === 1 && seen === null) seen = values(p);
  });
  p.simulate(1);
  await untilFinished(p.controller, 1);
  assert.deepEqual(seen, p.controller.getDice(0).map(String));
});

test('each settled shot replaces the values with the latest shot', async () => {
  const p = page();
  await p.shots(1);
  await p.shots(1);
  assert.deepEqual(values(p), p.controller.getDice(1).map(String));
});

test('nothing is drawn while no shot has finished: a submitted shot alone leaves the dashes', () => {
  const p = page();
  p.simulate(1); // accepted, not yet settled (the mix is asynchronous)
  assert.equal(p.controller.getProgress().finished, 0);
  assert.deepEqual(values(p), BLANKS);
});

test('a controller that returns no dice, throws, or returns the wrong count draws nothing', () => {
  assert.deepEqual(values(withFake(() => undefined)), BLANKS);
  assert.deepEqual(
    values(
      withFake(() => {
        throw new RangeError('no dice');
      }),
    ),
    BLANKS,
  );
  assert.deepEqual(values(withFake(() => [1, 2, 3])), BLANKS);
  assert.deepEqual(values(withFake(() => [1, 2, 3, 4, 5], 0)), BLANKS, 'finished is 0');
  assert.deepEqual(values(withFake(() => [6, 5, 4, 3, 2])), ['6', '5', '4', '3', '2']);
});

test('the wipe hook resets every tile and label, at Start over', async () => {
  const p = page();
  await p.shots(2);
  assert.notDeepEqual(values(p), BLANKS);
  p.controller.startOver();
  assert.deepEqual(values(p), BLANKS);
  assert.equal(tiles(p)[2].getAttribute('aria-label'), 'Die 3: no value yet');
});

test('the built markup has no style attribute or inline handler', () => {
  const p = page();
  const markup = p.doc.querySelector('[data-slot="tray.dice"]').innerHTML;
  assert.doesNotMatch(markup, /\sstyle=|\son[a-z]+=/);
});

// ---- U5: the tumble (AC2.4.1, AC2.4.2, NFR6.17) ------------------------------------------------

const rolling = (p) => tiles(p).map((t) => t.classList.contains('die--roll'));
const ALL = [true, true, true, true, true];
const NONE = [false, false, false, false, false];
const endRoll = (p) => {
  for (const tile of tiles(p)) tile.dispatchEvent(new p.dom.window.Event('animationend'));
};

test('each tile carries its delay class die--1 to die--5 and no roll class before a shot', () => {
  const p = page();
  assert.deepEqual(
    tiles(p).map((t) => t.className),
    ['die die--1', 'die die--2', 'die die--3', 'die die--4', 'die die--5'],
  );
  assert.deepEqual(rolling(p), NONE);
});

test('the roll class is added when a shot settles and removed by animationend', async () => {
  const p = page();
  await p.shots(1);
  assert.deepEqual(rolling(p), ALL);
  endRoll(p);
  assert.deepEqual(rolling(p), NONE);
  endRoll(p); // a second event with no class is harmless
  assert.deepEqual(rolling(p), NONE);
});

test('only a rising finished count rolls: not pause, resume, a message, or the move to RESULT', async () => {
  const p = page();
  await p.shots(1);
  endRoll(p);
  p.controller.pause();
  p.controller.resume();
  p.controller.reportSourceError('denied');
  assert.deepEqual(rolling(p), NONE, 'pause, resume and a message do not roll');
  p.simulate(11);
  await untilFinished(p.controller, 12);
  assert.deepEqual(rolling(p), ALL, 'the twelfth shot rolls');
  endRoll(p);
  await untilState(p.controller, 'RESULT');
  assert.deepEqual(rolling(p), NONE, 'RESULT does not roll');
});

test('the next shot rolls again; the class is removed and re-added after the values are written', async () => {
  const p = page();
  await p.shots(1);
  const reads = [];
  Object.defineProperty(tiles(p)[0], 'offsetWidth', {
    get() {
      reads.push({ rolling: this.classList.contains('die--roll'), text: this.textContent });
      return 0;
    },
  });
  await p.shots(1); // the first roll was never ended: it is restarted
  assert.deepEqual(rolling(p), ALL);
  assert.equal(reads.length, 1, 'exactly one forced style read per rolled shot');
  assert.equal(reads[0].rolling, false, 'the class was off at the moment of the read');
  assert.equal(reads[0].text, String(p.controller.getDice(1)[0]), 'the values were written first');
});

test('a second ceremony after Start over rolls from its first shot, and Start over leaves no class', async () => {
  const p = page();
  await p.shots(2);
  assert.deepEqual(rolling(p), ALL);
  p.controller.startOver();
  assert.deepEqual(rolling(p), NONE, 'the wipe removes the class');
  await p.shots(1);
  assert.deepEqual(rolling(p), ALL, 'shot 1 of the new ceremony rolls');
});

test('with reduced motion no animationend arrives: the next shot still restarts the roll cleanly', async () => {
  const p = page();
  await p.shots(1);
  await p.shots(1);
  await p.shots(1);
  assert.deepEqual(rolling(p), ALL);
  endRoll(p);
  assert.deepEqual(rolling(p), NONE);
});
