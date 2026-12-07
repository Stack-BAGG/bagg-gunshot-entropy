// PrivacyGuard (AC2.6.1, AC2.6.2, AC2.6.5, NFR3.19, NFR3.20, NFR6.15): jsdom documents, injected
// through deps; nothing patches globalThis.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { startVisibilityWatch, stopVisibilityWatch } from '../../public/js/ui/privacy-guard.js';

afterEach(() => stopVisibilityWatch());

function page() {
  const { window } = new JSDOM('<!doctype html><p>x</p>');
  const { document } = window;
  let state = 'visible';
  Object.defineProperty(document, 'visibilityState', { get: () => state });
  const calls = [];
  const set = (next) => {
    state = next;
    document.dispatchEvent(new window.Event('visibilitychange'));
  };
  const watch = () => startVisibilityWatch((hidden) => calls.push(hidden), { document, window });
  return { window, document, calls, set, watch };
}

test('hidden then visible reports true then false', () => {
  const p = page();
  p.watch();
  p.set('hidden');
  p.set('visible');
  assert.deepEqual(p.calls, [true, false]);
});

test('pagehide alone reports hidden', () => {
  const p = page();
  p.watch();
  p.window.dispatchEvent(new p.window.Event('pagehide'));
  assert.deepEqual(p.calls, [true]);
});

test('every repeated hide reports true again, so a re-blur is never skipped', () => {
  const p = page();
  p.watch();
  p.set('hidden');
  p.set('hidden');
  p.window.dispatchEvent(new p.window.Event('pagehide'));
  assert.deepEqual(p.calls, [true, true, true]);
});

test('visible is reported once per return and never without a hide', () => {
  const p = page();
  p.watch();
  p.set('visible');
  assert.deepEqual(p.calls, []);
  p.set('hidden');
  p.set('visible');
  p.set('visible');
  assert.deepEqual(p.calls, [true, false]);
});

test('a stale hidden memory cannot suppress a later hide', () => {
  const p = page();
  p.watch();
  p.set('hidden');
  p.set('visible');
  p.set('hidden');
  p.window.dispatchEvent(new p.window.Event('pagehide'));
  p.set('visible');
  assert.deepEqual(p.calls, [true, false, true, true, false]);
});

test('the callback always receives a boolean and runs inside the event dispatch', () => {
  const p = page();
  let during = null;
  startVisibilityWatch(
    (hidden) => {
      during = hidden;
    },
    { document: p.document, window: p.window },
  );
  p.set('hidden');
  assert.equal(during, true, 'set before dispatchEvent returned');
  p.set('visible');
  assert.equal(during, false);
  assert.equal(typeof during, 'boolean');
});

test('stopVisibilityWatch removes both listeners and is safe to repeat', () => {
  const p = page();
  p.watch();
  stopVisibilityWatch();
  stopVisibilityWatch();
  p.set('hidden');
  p.window.dispatchEvent(new p.window.Event('pagehide'));
  assert.deepEqual(p.calls, []);
});

test('starting again replaces the earlier watch instead of doubling it', () => {
  const p = page();
  p.watch();
  p.watch();
  p.set('hidden');
  assert.deepEqual(p.calls, [true]);
});

test('a callback that is not a function is refused', () => {
  assert.throws(() => startVisibilityWatch('nope'), TypeError);
});
