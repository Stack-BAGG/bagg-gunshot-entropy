// Minimal offline bundler (C8, NFR10.2, NFR12.1, NFR12.2).
//
// Usage: node scripts/build-offline.mjs [outDir]
//
// Bundles public/js/main.js with esbuild (no minification) into ONE inline module script, inlines
// public/css/app.css as ONE style element, adds a meta Content-Security-Policy that names the
// SHA-256 of exactly the bytes inlined, and writes
//   dist/bagg-gunshot-entropy-offline.html
//   dist/bagg-gunshot-entropy-offline.html.sha256   (sha256sum format)
// The build is deterministic: sorted inputs, no timestamps, same bytes on every run.
// Size gate (NFR7.12, NFR7.13, AC4.5.3): the CLI measures raw bytes on disk, prints them and exits
// non-zero when public/ is not strictly under PUBLIC_LIMIT or the offline file is over OFFLINE_LIMIT.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';

export const OUTPUT_NAME = 'bagg-gunshot-entropy-offline.html';
/** public/ must be strictly under this many bytes (299,999 passes, 300,000 fails). */
export const PUBLIC_LIMIT = 300000;
/** The offline file may be at most this many bytes (307,200 passes, 307,201 fails). */
export const OFFLINE_LIMIT = 307200;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const LINK_TAG = /<link\s+rel="stylesheet"\s+href="css\/app\.css"\s*\/?>/g;
const SCRIPT_TAG = /<script\s+type="module"\s+src="js\/main\.js"\s*><\/script>/g;
const CHARSET_TAG = /<meta\s+charset="utf-8"\s*\/?>/i;

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function sha256Base64(text) {
  return createHash('sha256').update(text, 'utf8').digest('base64');
}

/** The policy of public/_headers, with 'self' for script and style replaced by hashes. */
export function offlinePolicy(scriptHash, styleHash) {
  return [
    "default-src 'none'",
    `script-src 'sha256-${scriptHash}'`,
    `style-src 'sha256-${styleHash}'`,
    "img-src 'self'",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

function replaceOnce(html, pattern, replacement, what) {
  const matches = html.match(pattern) ?? [];
  if (matches.length !== 1) {
    throw new Error(`public/index.html must contain exactly one ${what} (found ${matches.length})`);
  }
  return html.replace(pattern, () => replacement);
}

/**
 * The size gate as a pure function.
 * @param {{ publicBytes: number, offlineBytes: number }} sizes
 * @returns {string[]} one message per failure, naming the file, its size and the limit; empty if ok
 */
export function checkSizes({ publicBytes, offlineBytes }) {
  const failures = [];
  if (!(publicBytes < PUBLIC_LIMIT)) {
    failures.push(
      `public/ is ${publicBytes} bytes; it must be under ${PUBLIC_LIMIT} bytes (limit ${PUBLIC_LIMIT})`,
    );
  }
  if (!(offlineBytes <= OFFLINE_LIMIT)) {
    failures.push(
      `${OUTPUT_NAME} is ${offlineBytes} bytes; it must be at most ${OFFLINE_LIMIT} bytes (limit ${OFFLINE_LIMIT})`,
    );
  }
  return failures;
}

function directorySize(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : 1,
  )) {
    const path = join(dir, entry.name);
    total += entry.isDirectory() ? directorySize(path) : statSync(path).size;
  }
  return total;
}

/**
 * Build the offline file. Returns { html, checksumLine, outFile, checksumFile, sizes }.
 * Throws on any failure so the CLI exits non-zero.
 */
export async function buildOffline({ root = ROOT, outDir = join(root, 'dist') } = {}) {
  const publicDir = join(root, 'public');
  const bundle = await esbuild({
    entryPoints: [join(publicDir, 'js', 'main.js')],
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2022',
    minify: false,
    legalComments: 'none',
    charset: 'utf8',
    logLevel: 'silent',
    outdir: join(root, '.esbuild-out'),
  });
  if (bundle.outputFiles.length !== 1) {
    throw new Error('the bundle must be exactly one script');
  }
  const js = bundle.outputFiles[0].text;
  if (/<\/script/i.test(js)) throw new Error('bundled script contains a closing script tag');
  const css = readFileSync(join(publicDir, 'css', 'app.css'), 'utf8');
  if (/<\/style/i.test(css)) throw new Error('stylesheet contains a closing style tag');

  let html = readFileSync(join(publicDir, 'index.html'), 'utf8');
  html = replaceOnce(html, LINK_TAG, `<style>${css}</style>`, 'stylesheet link to css/app.css');
  html = replaceOnce(
    html,
    SCRIPT_TAG,
    `<script type="module">${js}</script>`,
    'script tag for js/main.js',
  );
  const policy = offlinePolicy(sha256Base64(js), sha256Base64(css));
  html = replaceOnce(
    html,
    CHARSET_TAG,
    `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`,
    'meta charset tag',
  );

  const bytes = Buffer.from(html, 'utf8');
  const checksumLine = `${sha256Hex(bytes)}  ${OUTPUT_NAME}\n`;
  mkdirSync(outDir, { recursive: true });
  const outFile = join(outDir, OUTPUT_NAME);
  const checksumFile = `${outFile}.sha256`;
  writeFileSync(outFile, bytes);
  writeFileSync(checksumFile, checksumLine);
  return {
    html,
    checksumLine,
    outFile,
    checksumFile,
    sizes: { publicBytes: directorySize(publicDir), offlineBytes: bytes.length },
  };
}

async function main() {
  const outDir = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, 'dist');
  const result = await buildOffline({ outDir });
  process.stdout.write(`wrote ${result.outFile}\n`);
  process.stdout.write(`wrote ${result.checksumFile}\n`);
  process.stdout.write(
    `public/ size: ${result.sizes.publicBytes} bytes (must be under ${PUBLIC_LIMIT})\n`,
  );
  process.stdout.write(
    `offline file size: ${result.sizes.offlineBytes} bytes (at most ${OFFLINE_LIMIT})\n`,
  );
  const failures = checkSizes(result.sizes);
  if (failures.length > 0) throw new Error(`size gate: ${failures.join('; ')}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`build:offline FAILED: ${error.message}\n`);
    process.exitCode = 1;
  });
}
