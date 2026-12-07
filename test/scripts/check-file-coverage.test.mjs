import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FLOORS, checkCoverage, parseLcov } from '../../scripts/check-file-coverage.mjs';

const fixture = (name) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
const SCRIPT = fileURLToPath(new URL('../../scripts/check-file-coverage.mjs', import.meta.url));
const read = (name) => readFileSync(fixture(name), 'utf8');

test('the table names the twelve gated files with their floors', () => {
  assert.deepEqual(
    { ...FLOORS },
    {
      'public/js/audio/detector.js': 95,
      'public/js/audio/capture.js': 90,
      'public/js/ui/mic-view.js': 90,
      'public/js/encoding/qr.js': 95,
      'public/js/ui/qr-view.js': 95,
      'public/js/ui/dice-view.js': 90,
      'public/js/ui/audit-view.js': 90,
      'public/js/ui/privacy-guard.js': 90,
      'public/js/ui/choices-view.js': 90,
      'scripts/stamp-footer.mjs': 90,
      'scripts/check-tag.mjs': 90,
      'scripts/make-zip.mjs': 90,
    },
  );
  assert.ok(Object.isFrozen(FLOORS), 'the table cannot be edited at run time');
});

test('parseLcov reads lines found and hit per file', () => {
  const report = parseLcov(read('lcov-pass.info'));
  assert.deepEqual(report.get('/work/repo/public/js/encoding/qr.js'), { found: 100, hit: 97 });
  assert.equal(report.size, 13);
});

test('a report at or above every floor passes, each file against its own floor', () => {
  const { ok, lines } = checkCoverage(read('lcov-pass.info'));
  assert.equal(ok, true);
  assert.equal(lines.length, 12);
  assert.match(lines[0], /^ok {3}public\/js\/audio\/detector\.js: 96\.00% .* floor 95%/);
  assert.match(lines[1], /^ok {3}public\/js\/audio\/capture\.js: 91\.00% .* floor 90%/);
  assert.match(lines[2], /^ok {3}public\/js\/ui\/mic-view\.js: 90\.00% .* floor 90%/);
  assert.match(lines[5], /^ok {3}public\/js\/ui\/dice-view\.js: 92\.00% .* floor 90%/);
  assert.match(lines[6], /^ok {3}public\/js\/ui\/audit-view\.js: 90\.00% .* floor 90%/);
  assert.match(lines[7], /^ok {3}public\/js\/ui\/privacy-guard\.js: 100\.00% .* floor 90%/);
  assert.match(lines[8], /^ok {3}public\/js\/ui\/choices-view\.js: 91\.67% .* floor 90%/);
  assert.match(lines[9], /^ok {3}scripts\/stamp-footer\.mjs: 92\.00% .* floor 90%/);
  assert.match(lines[10], /^ok {3}scripts\/check-tag\.mjs: 90\.00% .* floor 90%/);
  assert.match(lines[11], /^ok {3}scripts\/make-zip\.mjs: 100\.00% .* floor 90%/);
});

test('files below their floor fail and are named; the others still pass', () => {
  const { ok, lines } = checkCoverage(read('lcov-fail.info'));
  assert.equal(ok, false);
  assert.match(lines[0], /^ok {3}public\/js\/audio\/detector\.js: 95\.00%/); // exactly the floor
  assert.match(lines[8], /^ok {3}public\/js\/ui\/choices-view\.js: 90\.00%/); // exactly the floor
  assert.match(lines[10], /^ok {3}scripts\/check-tag\.mjs: 90\.00%/); // exactly the floor
  const failing = lines.filter((line) => line.startsWith('FAIL'));
  assert.deepEqual(
    failing.map((line) => line.split(':')[0]),
    [
      'FAIL public/js/audio/capture.js',
      'FAIL public/js/encoding/qr.js',
      'FAIL public/js/ui/dice-view.js',
      'FAIL scripts/stamp-footer.mjs',
    ],
  );
});

test('a file missing from the report fails', () => {
  const { ok, lines } = checkCoverage(read('lcov-missing.info'));
  assert.equal(ok, false);
  assert.ok(lines.includes('FAIL public/js/ui/qr-view.js: not in the coverage report'));
});

test('a file with no lines counted fails instead of dividing by zero', () => {
  const { ok } = checkCoverage('SF:/r/a.js\nLF:0\nLH:0\nend_of_record\n', { 'a.js': 95 });
  assert.equal(ok, false);
});

test('the floor of a file is read from the table passed in', () => {
  const lcov = 'SF:/r/a.js\nLF:100\nLH:80\nend_of_record\n';
  assert.equal(checkCoverage(lcov, { 'a.js': 80 }).ok, true);
  assert.equal(checkCoverage(lcov, { 'a.js': 81 }).ok, false);
});

test('the command exits 0 for a passing report and non-zero for failing, missing and unreadable', () => {
  const run = (path) => spawnSync(process.execPath, [SCRIPT, path], { encoding: 'utf8' });
  const pass = run(fixture('lcov-pass.info'));
  assert.equal(pass.status, 0);
  assert.match(pass.stdout, /coverage check passed/);
  for (const name of ['lcov-fail.info', 'lcov-missing.info']) {
    const result = run(fixture(name));
    assert.notEqual(result.status, 0, name);
    assert.match(result.stderr, /coverage check FAILED/);
  }
  const unreadable = run(fixture('does-not-exist.info'));
  assert.notEqual(unreadable.status, 0);
  assert.match(unreadable.stderr, /cannot read/);
});
