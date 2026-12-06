// Tray dot row (AC2.3.1, AC1.5.3, NFR6.14): one span per required shot, filled when finished.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrayView } from '../../public/js/ui/tray-view.js';
import { page } from '../helpers/page.mjs';

const dots = (p) => [...p.$('shot-dots').children];
const done = (p) => dots(p).filter((d) => d.classList.contains('dot--done')).length;

test('twelve open rings before the first shot, in an aria-hidden container', () => {
  const p = page();
  assert.equal(dots(p).length, 12);
  assert.equal(done(p), 0);
  assert.equal(p.$('shot-dots').getAttribute('aria-hidden'), 'true');
  assert.ok(dots(p).every((d) => d.tagName === 'SPAN' && d.classList.contains('dot')));
});

test('after seven of twelve shots the counter, bar and seven dots agree', async () => {
  const p = page();
  await p.shots(7);
  assert.equal(p.$('tray-heading').textContent, 'Shot 07 / 12');
  assert.equal(p.$('shot-progress').value, 7);
  assert.equal(done(p), 7);
  assert.ok(
    dots(p)
      .slice(0, 7)
      .every((d) => d.classList.contains('dot--done')),
  );
  assert.ok(
    dots(p)
      .slice(7)
      .every((d) => !d.classList.contains('dot--done')),
  );
});

test('the row is rebuilt only when the required count changes, and the nodes are kept otherwise', async () => {
  const p = page();
  const first = dots(p);
  await p.shots(2);
  assert.deepEqual(dots(p), first, 'same twelve nodes after two shots');
  // a different required count (24 words) rebuilds the row
  const fake = {
    ...p.controller,
    getProgress: () => ({ finished: 5, accepted: 5, required: 24 }),
    getShots: () => [],
    onChange() {},
    getState: () => 'CEREMONY',
  };
  createTrayView({ controller: fake, doc: p.doc, simulate() {} });
  assert.equal(dots(p).length, 24);
  assert.equal(done(p), 5);
});

test('dots--24 is set when 24 shots are required and removed again at 12 (AC2.4.1, FR1.1)', () => {
  const p = page();
  assert.equal(p.$('shot-dots').classList.contains('dots--24'), false);
  let required = 24;
  const fake = {
    ...p.controller,
    getProgress: () => ({ finished: 0, accepted: 0, required }),
    getShots: () => [],
    onChange(cb) {
      this.render = cb;
    },
    getState: () => 'CEREMONY',
  };
  createTrayView({ controller: fake, doc: p.doc, simulate() {} });
  assert.equal(dots(p).length, 24);
  assert.equal(p.$('shot-dots').classList.contains('dots--24'), true);
  required = 12;
  fake.render();
  assert.equal(dots(p).length, 12);
  assert.equal(p.$('shot-dots').classList.contains('dots--24'), false);
});

test('no dot carries a style attribute, and the shape differs between finished and pending', async () => {
  const p = page();
  await p.shots(1);
  assert.ok(dots(p).every((d) => !d.hasAttribute('style')));
  assert.notEqual(dots(p)[0].className, dots(p)[1].className, 'filled versus open ring');
});

test('Start over returns every dot to an open ring', async () => {
  const p = page();
  await p.shots(3);
  p.controller.startOver();
  assert.equal(dots(p).length, 12);
  assert.equal(done(p), 0);
});
