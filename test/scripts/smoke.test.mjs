import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseHeadersFile, smoke } from '../../scripts/smoke.mjs';

const HEADERS_FILE = fileURLToPath(new URL('../../public/_headers', import.meta.url));
const SCRIPT = fileURLToPath(new URL('../../scripts/smoke.mjs', import.meta.url));
const real = parseHeadersFile(readFileSync(HEADERS_FILE, 'utf8'));

/** Start a local server whose behaviour each test controls. Returns { url, hits, close }. */
async function serve(handler) {
  const state = { hits: 0 };
  const server = createServer((request, response) => {
    state.hits++;
    handler(state.hits, response);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/`,
    state,
    close: () => new Promise((done) => server.close(done)),
  };
}

function good(response, { marker = 'abc1234', csp, permissions } = {}) {
  response.writeHead(200, {
    'Content-Type': 'text/html',
    'content-security-policy': csp ?? real.get('content-security-policy'),
    'Permissions-Policy': permissions ?? real.get('permissions-policy'),
  });
  response.end(`<!doctype html><p>ok</p>\n<!-- build: ${marker} -->\n`);
}

function run(args) {
  return new Promise((done) => {
    execFile(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' }, (error, stdout, stderr) => {
      done({ status: error ? error.code : 0, stdout, stderr });
    });
  });
}

const fast = { delayMs: 1, sleep: async () => {} };

test('a site with the right status, headers and build marker passes on the first try', async () => {
  const site = await serve((_, response) => good(response));
  try {
    const result = await smoke(site.url, { marker: 'abc1234', ...fast });
    assert.deepEqual(result, { ok: true, attempts: 1, problems: [] });
  } finally {
    await site.close();
  }
});

test('header names are compared case-insensitively and whitespace is normalised', async () => {
  const spaced = real.get('content-security-policy').replace(/; /g, ';   ');
  const site = await serve((_, response) => good(response, { csp: `  ${spaced}  ` }));
  try {
    assert.equal((await smoke(site.url, { marker: 'abc1234', ...fast })).ok, true);
  } finally {
    await site.close();
  }
});

test('a wrong Content-Security-Policy fails after every try', async () => {
  const site = await serve((_, response) => good(response, { csp: "default-src 'self'" }));
  try {
    const result = await smoke(site.url, { marker: 'abc1234', tries: 3, ...fast });
    assert.equal(result.ok, false);
    assert.equal(result.attempts, 3);
    assert.equal(site.state.hits, 3);
    assert.ok(result.problems.some((p) => /content-security-policy header differs/.test(p)));
  } finally {
    await site.close();
  }
});

test('a missing header and a missing build marker are both reported', async () => {
  const site = await serve((_, response) => {
    response.writeHead(200, { 'content-security-policy': real.get('content-security-policy') });
    response.end('<p>no marker here</p>');
  });
  try {
    const result = await smoke(site.url, { marker: 'abc1234', tries: 1, ...fast });
    assert.ok(result.problems.some((p) => /permissions-policy header is missing/.test(p)));
    assert.ok(result.problems.some((p) => /build marker is not in the page/.test(p)));
  } finally {
    await site.close();
  }
});

test('a build marker for a different commit is not accepted', async () => {
  const site = await serve((_, response) => good(response, { marker: 'abc0000' }));
  try {
    const result = await smoke(site.url, { marker: 'def1111', tries: 1, ...fast });
    assert.equal(result.ok, false);
    const anyMarker = await smoke(site.url, { tries: 1, ...fast });
    assert.equal(anyMarker.ok, true, 'without --marker any build marker is accepted');
  } finally {
    await site.close();
  }
});

test('it retries a new version that is not live yet, then succeeds', async () => {
  const site = await serve((hits, response) => {
    if (hits < 3) {
      response.writeHead(503);
      response.end('not yet');
    } else good(response);
  });
  try {
    const slept = [];
    const result = await smoke(site.url, {
      marker: 'abc1234',
      delayMs: 5000,
      sleep: async (ms) => slept.push(ms),
    });
    assert.equal(result.ok, true);
    assert.equal(result.attempts, 3);
    assert.deepEqual(slept, [5000, 5000]);
  } finally {
    await site.close();
  }
});

test('a request that cannot connect fails with a plain message', async () => {
  const site = await serve((_, response) => good(response));
  const url = site.url;
  await site.close();
  const result = await smoke(url, { tries: 2, ...fast });
  assert.equal(result.ok, false);
  assert.deepEqual(result.problems, ['the request failed']);
});

test('the command line exits 0 on success and 1 on failure or a missing URL', async () => {
  const site = await serve((_, response) => good(response));
  try {
    const ok = await run([site.url, '--marker', 'abc1234']);
    assert.equal(ok.status, 0, ok.stderr);
    const wrong = await run([
      site.url,
      '--marker',
      'zzz9999',
      '--tries',
      '2',
      '--delay-ms',
      '1',
      '--headers',
      HEADERS_FILE,
    ]);
    assert.equal(wrong.status, 1);
    assert.match(wrong.stderr, /build marker/);
    const none = await run([]);
    assert.equal(none.status, 1);
    assert.match(none.stderr, /site URL is required/);
  } finally {
    await site.close();
  }
});
