// Per-file line-coverage check (NFR5.6, NFR11.3, NFR5.10, NFR5.11): reads the lcov report that
// `npm run test:coverage` writes and fails when a listed file is below its floor, or is missing
// from the report (so a rename cannot slip through). The table below is the one place a gated file
// and its floor are named: add a row in the same PR that adds the file. Prints plain results; no
// network, no writes.
//
// Usage: node scripts/check-file-coverage.mjs [path/to/lcov.info]   (default: coverage/lcov.info)

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Repository-relative file to its minimum line-coverage percentage. */
export const FLOORS = Object.freeze({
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
});

/**
 * Lines found and hit per source file in an lcov report.
 * @param {string} lcov
 * @returns {Map<string, { found: number, hit: number }>}
 */
export function parseLcov(lcov) {
  const files = new Map();
  let current = null;
  for (const raw of lcov.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('SF:')) {
      current = { found: 0, hit: 0 };
      files.set(line.slice(3).replaceAll('\\', '/'), current);
    } else if (current && line.startsWith('LF:')) {
      current.found = Number(line.slice(3));
    } else if (current && line.startsWith('LH:')) {
      current.hit = Number(line.slice(3));
    } else if (line === 'end_of_record') {
      current = null;
    }
  }
  return files;
}

/**
 * @param {string} lcov report text
 * @param {Readonly<Record<string, number>>} [floors] repository-relative path to minimum percentage
 * @returns {{ ok: boolean, lines: string[] }}
 */
export function checkCoverage(lcov, floors = FLOORS) {
  const report = parseLcov(lcov);
  const lines = [];
  let ok = true;
  for (const [file, floor] of Object.entries(floors)) {
    const key = [...report.keys()].find((name) => name === file || name.endsWith(`/${file}`));
    if (key === undefined) {
      ok = false;
      lines.push(`FAIL ${file}: not in the coverage report`);
      continue;
    }
    const { found, hit } = report.get(key);
    const percent = found === 0 ? 0 : (hit * 100) / found;
    const pass = found > 0 && percent >= floor;
    if (!pass) ok = false;
    lines.push(
      `${pass ? 'ok  ' : 'FAIL'} ${file}: ${percent.toFixed(2)}% (${hit}/${found} lines, floor ${floor}%)`,
    );
  }
  return { ok, lines };
}

function main(argv) {
  const path = argv[0] ?? 'coverage/lcov.info';
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    process.stderr.write(
      `coverage check FAILED: cannot read ${path} (run npm run test:coverage first)\n`,
    );
    return 1;
  }
  const { ok, lines } = checkCoverage(text);
  process.stdout.write(`${lines.join('\n')}\n`);
  if (!ok) {
    process.stderr.write('coverage check FAILED\n');
    return 1;
  }
  process.stdout.write('coverage check passed\n');
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
