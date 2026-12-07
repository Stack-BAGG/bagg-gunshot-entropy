// Post-deploy smoke script (cicd-pipeline.md, NFR11.7).
//
// Usage: node scripts/smoke.mjs <site-url> [--marker <commit>] [--checksum <sha256-hex>]
//                                          [--headers <file>] [--tries <n>] [--delay-ms <ms>]
//
// This runs on the CI runner, not in the page, so it does not touch the zero-network rule for
// public/. It fetches the page, then checks: status 200; the Content-Security-Policy and
// Permissions-Policy headers equal the ones in public/_headers (names case-insensitive, whitespace
// normalised); and the build marker comment `<!-- build: <commit> -->` is present. With --checksum
// (SD-D5, NFR11.15) the page's #release-checksum footer element must hold exactly that value, which
// itself must be 64 lowercase hex characters. It retries up to
// 5 times, 5 seconds apart, because a new version can take a moment to appear. Exit 1 on failure.

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHECKED_HEADERS = ['content-security-policy', 'permissions-policy'];

const normalise = (value) => String(value).replace(/\s+/g, ' ').trim();
const HEX64 = /^[0-9a-f]{64}$/;
const CHECKSUM_ELEMENT = /<([a-z][a-z0-9]*)\b[^>]*\sid="release-checksum"[^>]*>([\s\S]*?)<\/\1>/;

/** Problems with the live footer checksum against the expected one; empty means it matches. */
function checksumProblems(body, checksum) {
  if (!HEX64.test(checksum)) return ['the expected checksum is not 64 lowercase hex characters'];
  const found = CHECKSUM_ELEMENT.exec(body);
  if (!found) return ['the #release-checksum element is not in the page'];
  const live = found[2].trim();
  if (!HEX64.test(live)) return ['the footer checksum is not 64 lowercase hex characters'];
  if (live !== checksum) return ['the footer checksum differs from the expected checksum'];
  return [];
}

/** Parse the `/*` block of a Cloudflare _headers file into a lower-cased Map. */
export function parseHeadersFile(text) {
  const headers = new Map();
  for (const line of text.split('\n')) {
    if (!line.startsWith(' ') && !line.startsWith('\t')) continue;
    const at = line.indexOf(':');
    if (at === -1) continue;
    headers.set(line.slice(0, at).trim().toLowerCase(), normalise(line.slice(at + 1)));
  }
  return headers;
}

/** One attempt. Returns an array of problem strings; empty means the site is as expected. */
export async function checkOnce(url, { marker, checksum, expectedHeaders, fetchImpl = fetch }) {
  let response;
  try {
    response = await fetchImpl(url, { redirect: 'follow', cache: 'no-store' });
  } catch {
    return ['the request failed'];
  }
  const problems = [];
  if (response.status !== 200) problems.push(`status ${response.status}, expected 200`);
  for (const name of CHECKED_HEADERS) {
    const expected = expectedHeaders.get(name);
    const actual = response.headers.get(name);
    if (expected === undefined) problems.push(`${name} is missing from the headers file`);
    else if (actual === null) problems.push(`${name} header is missing from the response`);
    else if (normalise(actual) !== expected)
      problems.push(`${name} header differs from public/_headers`);
  }
  const body = await response.text();
  const wanted = marker
    ? body.includes(`<!-- build: ${marker} -->`)
    : /<!-- build: [0-9a-f]{4,40} -->/.test(body);
  if (!wanted) problems.push('the build marker is not in the page');
  if (checksum !== undefined) problems.push(...checksumProblems(body, checksum));
  return problems;
}

/** Retry wrapper. Resolves { ok, attempts, problems }. */
export async function smoke(
  url,
  {
    marker,
    checksum,
    headersFile = join(ROOT, 'public', '_headers'),
    tries = 5,
    delayMs = 5000,
    fetchImpl = fetch,
    sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
  } = {},
) {
  const expectedHeaders = parseHeadersFile(readFileSync(headersFile, 'utf8'));
  let problems = [];
  for (let attempt = 1; attempt <= tries; attempt++) {
    problems = await checkOnce(url, { marker, checksum, expectedHeaders, fetchImpl });
    if (problems.length === 0) return { ok: true, attempts: attempt, problems };
    if (attempt < tries) await sleep(delayMs);
  }
  return { ok: false, attempts: tries, problems };
}

function option(argv, name) {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
}

async function main(argv) {
  const url = argv[0];
  if (!url || url.startsWith('--')) {
    process.stderr.write('smoke: a site URL is required (SITE_URL repository variable)\n');
    return 1;
  }
  const result = await smoke(url, {
    marker: option(argv, '--marker'),
    // a --checksum with no value (an unset variable) must fail, never skip the check
    checksum: argv.includes('--checksum') ? (option(argv, '--checksum') ?? '') : undefined,
    headersFile: option(argv, '--headers') ? resolve(option(argv, '--headers')) : undefined,
    tries: option(argv, '--tries') ? Number(option(argv, '--tries')) : undefined,
    delayMs: option(argv, '--delay-ms') ? Number(option(argv, '--delay-ms')) : undefined,
  });
  if (!result.ok) {
    process.stderr.write(
      `smoke FAILED after ${result.attempts} attempt(s):\n${result.problems.join('\n')}\n`,
    );
    return 1;
  }
  process.stdout.write(`smoke passed after ${result.attempts} attempt(s): ${url}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
