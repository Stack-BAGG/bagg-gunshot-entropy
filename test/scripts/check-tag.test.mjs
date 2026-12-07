// Release tag check (SD-D3, NFR11.13, NFR12.11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkTag, isReleaseTag } from '../../scripts/check-tag.mjs';

const SCRIPT = fileURLToPath(new URL('../../scripts/check-tag.mjs', import.meta.url));

test('release tags of three numbers pass', () => {
  for (const name of ['v0.1.0', 'v10.20.30', 'v1.2.3', 'v0.0.0', 'v123456.0.7']) {
    assert.equal(isReleaseTag(name), true, name);
  }
});

test('anything else fails, including a trailing newline, spaces and shell characters', () => {
  const bad = [
    'v1.2',
    'v1.2.3-rc1',
    'v1.2.3.4',
    '1.2.3',
    'V1.2.3',
    'v1.2.3\n',
    '\nv1.2.3',
    ' v1.2.3',
    'v1.2.3 ',
    'v1.2.3;rm -rf /',
    'v1.2.3$(id)',
    'v1.2.3`id`',
    'v1.2.3|x',
    'v1.a.3',
    'v-1.2.3',
    'v1..3',
    '',
  ];
  for (const name of bad) assert.equal(isReleaseTag(name), false, JSON.stringify(name));
  for (const value of [undefined, null, 1, {}, ['v1.2.3']]) {
    assert.equal(isReleaseTag(value), false, String(value));
  }
});

test('checkTag reads only GITHUB_REF_NAME from the environment it is given', () => {
  assert.equal(checkTag({ GITHUB_REF_NAME: 'v0.1.0', OTHER: 'x' }).ok, true);
  assert.equal(checkTag({ GITHUB_REF_NAME: 'v1.2' }).ok, false);
  assert.equal(checkTag({ TAG: 'v0.1.0', GITHUB_REF: 'refs/tags/v0.1.0' }).ok, false);
  assert.match(checkTag({}).message, /GITHUB_REF_NAME is not set/);
  assert.match(checkTag({ GITHUB_REF_NAME: '' }).message, /not set/);
});

test('the command exits 0 for a release tag and non-zero with a plain message otherwise', () => {
  const run = (env) =>
    spawnSync(process.execPath, [SCRIPT], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, ...env },
    });
  const ok = run({ GITHUB_REF_NAME: 'v0.1.0' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /release tag/);
  for (const env of [
    { GITHUB_REF_NAME: 'v1.2.3-rc1' },
    { GITHUB_REF_NAME: 'v1.2.3\n' },
    { GITHUB_REF_NAME: 'main' },
    { GITHUB_REF_NAME: '' },
    {},
  ]) {
    const bad = run(env);
    assert.equal(bad.status, 1, JSON.stringify(env));
    assert.match(bad.stderr, /check-tag FAILED/);
  }
});

test('the script uses Node built-ins only', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(SCRIPT, 'utf8');
  const imports = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.ok(imports.length > 0);
  assert.ok(
    imports.every((name) => name.startsWith('node:')),
    imports.join(','),
  );
});
