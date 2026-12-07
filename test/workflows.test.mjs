// Workflow files read as text (SD-D2 to SD-D5, NFR1.10, NFR11.12 to NFR11.15): trigger, permissions,
// pinning, no continue-on-error, gate parity between ci.yml and release.yml, deploy step order and
// the required check names. No YAML library: the files are small and regular, so the checks read
// jobs and steps by their indentation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) =>
  readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');
const ci = read('ci.yml');
const release = read('release.yml');

/** The text of one job: from its two-space key to the next job key. */
function job(text, name) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line === `  ${name}:`);
  assert.ok(start >= 0, `job ${name} exists`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^ {2}\S[^:]*:\s*$/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

/** Each step of a job as text (a step starts with six spaces and a dash). */
function steps(jobText) {
  return jobText
    .split(/^ {6}- /m)
    .slice(1)
    .map((chunk) => `- ${chunk}`);
}

/** The shell text of a step's run key: one line, a literal block or a folded block. */
function runOf(step) {
  const lines = step.split('\n');
  const at = lines.findIndex((line) => /^(- | {8})run: /.test(line));
  if (at === -1) return undefined;
  const [, indicator, rest] = lines[at].match(/run: ([|>]?)(.*)$/);
  if (indicator === '') return rest.trim();
  const body = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() !== '' && !line.startsWith('          ')) break;
    body.push(line.trim());
  }
  return (indicator === '>' ? body.join(' ') : body.join('\n')).trim();
}

const runs = (jobText) => steps(jobText).map(runOf);

test('the release workflow is triggered only by a v* tag push', () => {
  assert.match(release, /^on:\n {2}push:\n {4}tags: \['v\*'\]( #.*)?\n/m);
  assert.doesNotMatch(release, /pull_request|workflow_dispatch|schedule|branches:/);
});

test('the top-level permission is read-only and only the release job writes', () => {
  assert.match(release, /^permissions:\n {2}contents: read\n/m);
  assert.equal(release.match(/contents: write/g).length, 1);
  assert.match(job(release, 'release'), /permissions:\n {6}contents: write/);
  assert.doesNotMatch(job(release, 'verify'), /permissions:/);
  assert.doesNotMatch(ci, /contents: write/);
  assert.match(ci, /^permissions:\n {2}contents: read\n/m);
});

test('release needs verify, has no checkout, no install and no build', () => {
  const body = job(release, 'release');
  assert.match(body, /needs: verify/);
  assert.doesNotMatch(body, /actions\/checkout/);
  assert.doesNotMatch(body, /setup-node|npm (ci|run|install)|node scripts/);
});

test('verify checks out with persist-credentials: false and full history', () => {
  const checkout = steps(job(release, 'verify')).find((s) => s.includes('actions/checkout'));
  assert.match(checkout, /persist-credentials: false/);
  assert.match(checkout, /fetch-depth: 0/);
});

test('every action in both workflows is pinned to a 40-hex SHA with a version comment', () => {
  for (const [name, text] of [
    ['ci.yml', ci],
    ['release.yml', release],
  ]) {
    const uses = [...text.matchAll(/^\s*- uses: (\S+)(.*)$/gm)];
    assert.ok(uses.length > 0, name);
    for (const [, ref, rest] of uses) {
      assert.match(ref, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, `${name}: ${ref}`);
      assert.match(rest, /^ # v\d+(\.\d+)*$/, `${name}: ${ref} has a version comment`);
    }
  }
  const release_actions = [...release.matchAll(/uses: ([\w.-]+\/[\w.-]+)@/g)].map((m) => m[1]);
  assert.deepEqual(
    [...new Set(release_actions)].sort(),
    [
      'actions/checkout',
      'actions/download-artifact',
      'actions/setup-node',
      'actions/upload-artifact',
    ],
    'no third-party release action',
  );
});

test('the same checkout and setup-node SHAs are used in both workflows', () => {
  for (const action of ['actions/checkout', 'actions/setup-node']) {
    const sha = (text) =>
      new Set([...text.matchAll(new RegExp(`${action}@([0-9a-f]{40})`, 'g'))].map((m) => m[1]));
    assert.deepEqual([...sha(release)], [...sha(ci)], action);
  }
});

test('no continue-on-error anywhere', () => {
  // comments may mention the rule; only keys count
  for (const text of [ci, release]) {
    assert.doesNotMatch(text.replace(/^\s*#.*$/gm, ''), /continue-on-error/);
  }
});

test('release.yml uses no secret and reads the tag only through an environment variable', () => {
  assert.doesNotMatch(release, /secrets\./);
  assert.match(release, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(release, /GH_REPO: \$\{\{ github\.repository \}\}/);
  assert.match(release, /TAG: \$\{\{ github\.ref_name \}\}/);
  for (const text of [release, ci]) {
    for (const body of [...text.matchAll(/^ {8}run: (?:[|>]\n((?: {10}.*\n)+)|(.*)\n)/gm)]) {
      assert.doesNotMatch(body[1] ?? body[2], /\$\{\{/, 'no expression inside a run script');
    }
  }
});

test('the release job creates the Release with --verify-tag, a title and notes, from three files', () => {
  const command = runs(job(release, 'release')).find((r) => r?.includes('gh release create'));
  assert.ok(command);
  assert.match(command, /gh release create "\$TAG" --verify-tag --title "\$TAG" --notes "/);
  assert.match(command, /assets\/bagg-gunshot-entropy-offline\.html /);
  assert.match(command, /assets\/bagg-gunshot-entropy-offline\.html\.sha256 /);
  assert.match(command, /assets\/bagg-gunshot-entropy-public\.zip$/);
});

test('the release job checks the downloaded set and the checksum before publishing', () => {
  const body = job(release, 'release');
  const order = body
    .split('\n')
    .filter((line) => /sha256sum -c|ls -1A|gh release create/.test(line));
  assert.deepEqual(
    order.map((line) => line.trim().split(' ').slice(0, 2).join(' ')),
    ['found="$(ls -1A', 'sha256sum -c', 'gh release'],
  );
  assert.match(body, /working-directory: assets/);
  assert.match(body, /exit 1/);
});

test('verify uploads exactly the three files and fails when one is missing', () => {
  const upload = steps(job(release, 'verify')).find((s) => s.includes('upload-artifact'));
  const paths = [...upload.matchAll(/^ {12}(dist\/\S+)$/gm)].map((m) => m[1]);
  assert.deepEqual(paths, [
    'dist/bagg-gunshot-entropy-offline.html',
    'dist/bagg-gunshot-entropy-offline.html.sha256',
    'dist/bagg-gunshot-entropy-public.zip',
  ]);
  assert.match(upload, /if-no-files-found: error/);
});

/** Run commands of the three gate jobs of ci.yml, minus checkout, setup and install. */
function gateCommands(text, names) {
  return names.flatMap((name) => runs(job(text, name))).filter((run) => run && run !== 'npm ci');
}

test('the verify gate commands equal the ci.yml gate commands, in the same order', () => {
  const fromCi = gateCommands(ci, ['network-scan', 'crypto-tests', 'lint-and-bundle']);
  const fromRelease = runs(job(release, 'verify'));
  const gates = fromRelease.filter((run) => fromCi.includes(run));
  assert.equal(fromCi.length, 8);
  assert.deepEqual(gates, fromCi);
  assert.deepEqual(fromCi, [
    'npm run scan:network',
    'npm run test:coverage',
    'npm run check:coverage',
    'npm run lint',
    'npm run build:offline',
    'cp dist/bagg-gunshot-entropy-offline.html "$RUNNER_TEMP/first-build.html"',
    'npm run build:offline',
    'cmp "$RUNNER_TEMP/first-build.html" dist/bagg-gunshot-entropy-offline.html',
  ]);
});

test('verify checks the tag and the ancestor before any install or build', () => {
  const all = runs(job(release, 'verify'));
  const at = (needle) => all.findIndex((run) => run?.includes(needle));
  assert.ok(at('node scripts/check-tag.mjs') >= 0);
  assert.ok(at('git merge-base --is-ancestor "$GITHUB_SHA" origin/main') > at('check-tag'));
  assert.ok(at('npm ci') > at('merge-base'));
  assert.ok(at('make-zip.mjs') > at('cmp '), 'the zip is made after the gates pass');
});

test('the deploy job runs the token check, build, copy, stamp, deploy and smoke in that order', () => {
  const list = steps(job(ci, 'deploy'));
  const index = (needle) => list.findIndex((s) => s.includes(needle));
  const order = [
    'Cloudflare token not configured',
    'npm run build:offline',
    'cp -R public "$RUNNER_TEMP/site"',
    'node scripts/stamp-footer.mjs "$RUNNER_TEMP/site" "$OFFLINE_SHA256"',
    'npx wrangler deploy',
    'node scripts/smoke.mjs',
  ];
  const positions = order.map(index);
  assert.ok(
    positions.every((p) => p >= 0),
    `all steps found: ${positions}`,
  );
  assert.deepEqual(
    positions,
    [...positions].sort((a, b) => a - b),
    'the steps are in order',
  );
  assert.equal(new Set(positions).size, order.length, 'one step each');
});

test('the deploy job reads the hash from the .sha256 file and smoke requires it', () => {
  const body = job(ci, 'deploy');
  assert.match(body, /cut -d ' ' -f 1 dist\/bagg-gunshot-entropy-offline\.html\.sha256/);
  assert.match(body, /--checksum "\$OFFLINE_SHA256"/);
  assert.match(body, /--marker "\$\(git rev-parse --short HEAD\)"/);
  assert.match(body, /environment: production/);
  assert.match(body, /if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
});

test('the stamp step is the only thing that touches the footer and works on the copy', () => {
  const stamp = steps(job(ci, 'deploy')).find((s) => s.includes('stamp-footer'));
  assert.doesNotMatch(stamp, /\bpublic\//);
  assert.match(stamp, /\$RUNNER_TEMP\/site/);
});

test('the required job names network-scan, crypto-tests and lint-and-bundle still exist', () => {
  for (const name of ['network-scan', 'crypto-tests', 'lint-and-bundle']) {
    assert.match(ci, new RegExp(`^ {2}${name}:\\n {4}name: ${name}$`, 'm'));
  }
  assert.match(ci, /needs: \[network-scan, crypto-tests, lint-and-bundle\]/);
});

test('ci.yml still runs on pull requests and pushes to main only', () => {
  assert.match(ci, /^on:\n {2}pull_request:\n {2}push:\n {4}branches: \[main\]\n/m);
});

test('the release workflow does not use the production Environment', () => {
  assert.doesNotMatch(release, /environment:/);
});
