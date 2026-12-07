import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  OUTPUT_NAME,
  buildOffline,
  offlinePolicy,
  sha256Base64,
  sha256Hex,
} from '../../scripts/build-offline.mjs';
import { verifyOffline } from '../../scripts/verify-offline.mjs';
import { scan } from '../../scripts/zero-network-scan.mjs';

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'bagg-build-'));
}

test('two builds of the same tree give identical bytes and identical checksums', async () => {
  const a = tempDir();
  const b = tempDir();
  try {
    const first = await buildOffline({ outDir: a });
    const second = await buildOffline({ outDir: b });
    assert.equal(first.html, second.html);
    assert.equal(readFileSync(join(a, OUTPUT_NAME)).compare(readFileSync(join(b, OUTPUT_NAME))), 0);
    assert.equal(first.checksumLine, second.checksumLine);
  } finally {
    rmSync(a, { recursive: true, force: true });
    rmSync(b, { recursive: true, force: true });
  }
});

test('the built file verifies: hashes match their blocks, checksum matches, scan passes', async () => {
  const out = tempDir();
  try {
    const { outFile, checksumFile, html, checksumLine } = await buildOffline({ outDir: out });
    assert.deepEqual(verifyOffline(outFile), []);
    assert.equal(checksumLine, `${sha256Hex(readFileSync(outFile))}  ${OUTPUT_NAME}\n`);
    assert.equal(readFileSync(checksumFile, 'utf8'), checksumLine);
    const script = /<script type="module">([\s\S]*?)<\/script>/.exec(html)[1];
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)[1];
    assert.ok(html.includes(offlinePolicy(sha256Base64(script), sha256Base64(style))));
    assert.deepEqual(scan(outFile, { allowInline: true }), []);
    assert.ok(
      scan(outFile).some((f) => f.rule === 'inline-script'),
      'strict mode still rejects inline code',
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('the file carries no timestamp and states its sizes only in the log', async () => {
  const out = tempDir();
  try {
    const { html, sizes } = await buildOffline({ outDir: out });
    assert.ok(!/\b20\d\d-\d\d-\d\d[T ]\d\d:\d\d/.test(html));
    assert.ok(sizes.publicBytes > 0 && sizes.offlineBytes === Buffer.byteLength(html));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('verify catches a tampered script, a wrong checksum and a missing checksum file', async () => {
  const out = tempDir();
  try {
    const { outFile, checksumFile, html } = await buildOffline({ outDir: out });
    const tampered = html.replace('<script type="module">', '<script type="module">var x = 1;');
    writeFileSync(outFile, tampered);
    const problems = verifyOffline(outFile);
    assert.ok(problems.some((p) => /script-src hash does not match/.test(p)));
    assert.ok(problems.some((p) => /checksum file does not match/.test(p)));

    writeFileSync(outFile, html);
    writeFileSync(checksumFile, 'not a checksum\n');
    assert.ok(verifyOffline(outFile).some((p) => /sha256sum format/.test(p)));

    rmSync(checksumFile);
    assert.ok(verifyOffline(outFile).some((p) => /missing/.test(p)));
    assert.ok(verifyOffline(join(out, 'nope.html')).some((p) => /missing/.test(p)));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('verify fails a file whose inline script calls the network', async () => {
  const out = tempDir();
  try {
    const { outFile, checksumFile, html } = await buildOffline({ outDir: out });
    const bad = html.replace('<script type="module">', '<script type="module">fetch("./x");');
    writeFileSync(outFile, bad);
    // Keep the checksum and CSP hash honest so only the scan can object.
    const script = /<script type="module">([\s\S]*?)<\/script>/.exec(bad)[1];
    const fixed = bad.replace(
      /script-src 'sha256-[^']+'/,
      `script-src 'sha256-${sha256Base64(script)}'`,
    );
    writeFileSync(outFile, fixed);
    writeFileSync(checksumFile, `${sha256Hex(Buffer.from(fixed))}  ${OUTPUT_NAME}\n`);
    const problems = verifyOffline(outFile);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /scan: .*\[fetch\]/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('verify rejects a file with no meta policy, or with a frame-ancestors directive', async () => {
  const out = tempDir();
  try {
    const { outFile, html } = await buildOffline({ outDir: out });
    writeFileSync(outFile, html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, ''));
    assert.ok(verifyOffline(outFile).some((p) => /no meta Content-Security-Policy/.test(p)));
    writeFileSync(
      outFile,
      html.replace("base-uri 'none'", "base-uri 'none'; frame-ancestors 'none'"),
    );
    assert.ok(verifyOffline(outFile).some((p) => /frame-ancestors/.test(p)));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('the build fails when index.html lacks the expected tags', async () => {
  const root = tempDir();
  try {
    mkdirSync(join(root, 'public', 'js'), { recursive: true });
    mkdirSync(join(root, 'public', 'css'), { recursive: true });
    writeFileSync(join(root, 'public', 'js', 'main.js'), 'export const a = 1;\n');
    writeFileSync(join(root, 'public', 'css', 'app.css'), 'body{}\n');
    writeFileSync(
      join(root, 'public', 'index.html'),
      '<!doctype html><meta charset="utf-8" /><p>x</p>',
    );
    await assert.rejects(() => buildOffline({ root, outDir: join(root, 'dist') }), /exactly one/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the build fails when the stylesheet would close its own tag', async () => {
  const root = tempDir();
  try {
    mkdirSync(join(root, 'public', 'js'), { recursive: true });
    mkdirSync(join(root, 'public', 'css'), { recursive: true });
    writeFileSync(join(root, 'public', 'js', 'main.js'), 'export const a = 1;\n');
    writeFileSync(join(root, 'public', 'css', 'app.css'), 'body{} /* </style> */\n');
    writeFileSync(
      join(root, 'public', 'index.html'),
      '<!doctype html><meta charset="utf-8" /><link rel="stylesheet" href="css/app.css" /><script type="module" src="js/main.js"></script>',
    );
    await assert.rejects(
      () => buildOffline({ root, outDir: join(root, 'dist') }),
      /closing style tag/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
