// AuditView (AC2.5.1 to AC2.5.3, AC3.5.1, AC3.5.2, AC3.6.1, NFR3.17, NFR3.18): jsdom with the real
// controller and slots; a fake audit shows that only three fields are ever copied.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { init, AUDIT_SUMMARY, AUDIT_ALL_SIMULATED } from '../../public/js/ui/audit-view.js';
import { untilState } from '../helpers.mjs';
import { page } from '../helpers/page.mjs';

const panel = (p) => p.doc.querySelector('[data-slot="result.audit"] details');
const text = (p) => panel(p).textContent;
const lines = (p) => [...panel(p).querySelectorAll('li')].map((li) => li.textContent);
const HEX = 'ab'.repeat(32);

/** The audit view over a stand-in controller whose state we set by hand. */
function withFake(audit) {
  const p = page({ views: [] });
  let state = 'CEREMONY';
  const callbacks = [];
  const hooks = {};
  const fake = {
    getState: () => state,
    getAudit: () => audit,
    registerWipe: (name, fn) => (hooks[name] = fn),
    onChange: (cb) => callbacks.push(cb),
  };
  init({ controller: fake, slots: p.slots, deps: { document: p.doc } });
  const go = (next) => {
    state = next;
    callbacks.forEach((cb) => cb());
  };
  return { p, go, hooks };
}

test('the panel is a native details, closed by default, with the fixed summary', () => {
  const p = page();
  assert.equal(panel(p).tagName, 'DETAILS');
  assert.equal(panel(p).open, false);
  assert.equal(panel(p).querySelector('summary').textContent, AUDIT_SUMMARY);
  assert.equal(AUDIT_SUMMARY, 'Audit: how the pool was built');
  assert.equal(panel(p).querySelector('.audit__body').children.length, 0, 'empty before RESULT');
});

test('after a full run it lists the shots, the counts and the labelled digest', async () => {
  const p = page();
  await p.toResult();
  assert.match(text(p), /Shots: 12/);
  assert.equal(lines(p).length, 12);
  assert.equal(lines(p)[0], 'Shot 1: SIMULATED');
  const digest = p.doc.querySelector('[data-testid="audit-digest"]').textContent;
  assert.match(digest, /^Pool digest \(audit only, not a seed\): [0-9a-f]{64}$/);
  assert.equal(digest.split(': ')[1], p.controller.getAudit().finalPoolSha256Hex);
  assert.equal(panel(p).open, false, 'still closed at RESULT');
});

test('an all-simulated run says so in its first line, words not colour', async () => {
  const p = page();
  await p.toResult();
  const first = panel(p).querySelector('.audit__body').firstElementChild;
  assert.equal(first.textContent, AUDIT_ALL_SIMULATED);
});

test('a mixed run lists real and SIMULATED by number and has no all-simulated line', () => {
  const f = withFake({
    shotCount: 3,
    simulatedFlags: [false, true, false],
    finalPoolSha256Hex: HEX,
  });
  f.go('RESULT');
  assert.deepEqual(lines(f.p), ['Shot 1: real', 'Shot 2: SIMULATED', 'Shot 3: real']);
  assert.doesNotMatch(text(f.p), /All shots were simulated/);
});

test('only shotCount, simulatedFlags and finalPoolSha256Hex are ever shown', () => {
  const f = withFake({
    shotCount: 1,
    simulatedFlags: [false],
    finalPoolSha256Hex: HEX,
    entropy: 'LEAKED-ENTROPY',
    seed: 'LEAKED-SEED',
    mnemonic: 'LEAKED abandon ability',
    poolBytes: [1, 2, 3],
  });
  f.go('RESULT');
  assert.doesNotMatch(text(f.p), /LEAKED|abandon|entropy|seed:/i);
  assert.match(text(f.p), new RegExp(HEX));
});

test('a digest that is not 64 lowercase hex characters reads "not ready"', () => {
  for (const bad of [null, undefined, 'xyz', HEX.toUpperCase(), `${HEX}00`]) {
    const f = withFake({ shotCount: 1, simulatedFlags: [false], finalPoolSha256Hex: bad });
    f.go('RESULT');
    assert.match(text(f.p), /Pool digest \(audit only, not a seed\): not ready$/);
  }
});

test('odd audit shapes never throw: a bad count and missing flags show zero shots', () => {
  const f = withFake({ shotCount: 'many', finalPoolSha256Hex: HEX });
  f.go('RESULT');
  assert.match(text(f.p), /Shots: 0/);
  assert.equal(lines(f.p).length, 0);
});

test('no mnemonic word or address appears in the panel after a full run', async () => {
  const p = page();
  await p.toResult();
  const words = p.controller.getMnemonic();
  const address = p.controller.getAddress().address;
  const shown = text(p);
  assert.ok(!shown.includes(address));
  for (const word of new Set(words)) {
    assert.ok(!new RegExp(`\\b${word}\\b`, 'i').test(shown), `word ${word} in the panel`);
  }
});

test('the wipe hook empties the panel and closes it, at Start over', async () => {
  const p = page();
  await p.toResult();
  panel(p).open = true;
  p.controller.startOver();
  assert.equal(panel(p).open, false);
  assert.equal(panel(p).querySelector('.audit__body').children.length, 0);
  assert.doesNotMatch(text(p), /Shot \d|[0-9a-f]{64}/);
});

test('a second run fills the panel again after the wipe', async () => {
  const p = page();
  await p.toResult();
  p.controller.startOver();
  p.simulate(12);
  await untilState(p.controller, 'RESULT');
  assert.equal(lines(p).length, 12);
});

test('an audit is read once at RESULT, not at every change', async () => {
  const p = page();
  await p.toResult();
  const before = p.doc.querySelector('.audit__body').firstElementChild;
  p.controller.reportSourceError('denied'); // fires onChange in RESULT
  assert.equal(p.doc.querySelector('.audit__body').firstElementChild, before, 'same node kept');
});
