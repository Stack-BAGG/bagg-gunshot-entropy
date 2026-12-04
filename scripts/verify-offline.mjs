// Verifies dist/bagg-gunshot-entropy-offline.html (gate 3, NFR10.2, NFR12.2).
//
// Usage: node scripts/verify-offline.mjs [htmlFile]
//
// Checks: the file and its .sha256 exist; the checksum matches the file bytes; the meta CSP carries
// connect-src 'none'; both CSP hashes equal the SHA-256 of the one inline script and one inline
// style they name; and the file passes the zero-network scan (inline blocks allowed here only).

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OUTPUT_NAME, sha256Base64, sha256Hex } from './build-offline.mjs';
import { formatFindings, scan } from './zero-network-scan.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Returns an array of problem strings; empty means the file verifies. */
export function verifyOffline(htmlFile) {
  const problems = [];
  const checksumFile = `${htmlFile}.sha256`;
  if (!existsSync(htmlFile)) return [`missing ${htmlFile}`];
  if (!existsSync(checksumFile)) return [`missing ${checksumFile}`];
  const bytes = readFileSync(htmlFile);
  const html = bytes.toString('utf8');

  const line = readFileSync(checksumFile, 'utf8').trimEnd();
  const match = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line);
  if (!match) problems.push('checksum file is not in sha256sum format');
  else {
    if (match[1] !== sha256Hex(bytes)) problems.push('checksum file does not match the file');
    if (match[2] !== OUTPUT_NAME)
      problems.push(`checksum file names ${match[2]}, not ${OUTPUT_NAME}`);
  }

  const meta = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(html);
  if (!meta) return [...problems, 'no meta Content-Security-Policy'];
  const policy = meta[1];
  if (!/(^|;\s*)connect-src 'none'(;|$)/.test(policy))
    problems.push("policy lacks connect-src 'none'");
  if (/frame-ancestors/.test(policy)) problems.push('frame-ancestors is ignored in a meta tag');

  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)];
  const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)];
  if (scripts.length !== 1) problems.push(`expected one inline script, found ${scripts.length}`);
  if (styles.length !== 1) problems.push(`expected one inline style, found ${styles.length}`);
  const checks = [
    ['script-src', scripts[0]?.[1]],
    ['style-src', styles[0]?.[1]],
  ];
  for (const [directive, body] of checks) {
    const named = new RegExp(`${directive} 'sha256-([A-Za-z0-9+/=]+)'`).exec(policy);
    if (!named) problems.push(`${directive} has no sha256 hash`);
    else if (body === undefined) problems.push(`${directive} names a block that is missing`);
    else if (named[1] !== sha256Base64(body))
      problems.push(`${directive} hash does not match its block`);
  }

  for (const finding of scan(htmlFile, { allowInline: true })) {
    problems.push(`scan: ${formatFindings([finding])}`);
  }
  return problems;
}

function main() {
  const file = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, 'dist', OUTPUT_NAME);
  const problems = verifyOffline(file);
  if (problems.length > 0) {
    process.stderr.write(`verify:offline FAILED\n${problems.join('\n')}\n`);
    return 1;
  }
  process.stdout.write(`offline file verified: ${file}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
