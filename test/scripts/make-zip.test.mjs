// Reproducible zip writer (SD-D6, NFR12.8, NFR12.10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { makeZip } from '../../scripts/make-zip.mjs';

const SCRIPT = fileURLToPath(new URL('../../scripts/make-zip.mjs', import.meta.url));
const PUBLIC = fileURLToPath(new URL('../../public', import.meta.url));

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'bagg-zip-'));
}

function tree(root, files) {
  for (const [name, text] of Object.entries(files)) {
    const path = join(root, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, text);
  }
}

/** A small reader: lists the central directory and inflates every entry. */
function readZip(bytes) {
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50, 'end of central directory');
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    assert.equal(bytes.readUInt32LE(at), 0x02014b50);
    const nameLength = bytes.readUInt16LE(at + 28);
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const packedSize = bytes.readUInt32LE(at + 20);
    const localNameLength = bytes.readUInt16LE(local + 26);
    const start = local + 30 + localNameLength;
    const data = inflateRawSync(bytes.subarray(start, start + packedSize));
    entries.push({
      name,
      data,
      time: bytes.readUInt16LE(at + 12),
      date: bytes.readUInt16LE(at + 14),
      mode: bytes.readUInt32LE(at + 38) >>> 16,
    });
    at += 46 + nameLength;
  }
  return entries;
}

test('two runs on the same tree give identical bytes, even with different file times', () => {
  const dir = tempDir();
  try {
    tree(dir, { 'index.html': '<p>hi</p>', 'js/a.js': 'export {};\n', 'css/app.css': 'x{}\n' });
    const first = makeZip(dir);
    utimesSync(join(dir, 'index.html'), new Date(2001, 1, 1), new Date(2001, 1, 1));
    const second = makeZip(dir);
    assert.equal(first.compare(second), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('names are sorted, there are no directory entries, and time and mode are fixed', () => {
  const dir = tempDir();
  try {
    tree(dir, { 'b.txt': 'b', 'a/z.txt': 'z', 'a/b.txt': 'ab', 'A.txt': 'A', 'c/d/e.txt': 'e' });
    const entries = readZip(makeZip(dir));
    assert.deepEqual(
      entries.map((e) => e.name),
      ['A.txt', 'a/b.txt', 'a/z.txt', 'b.txt', 'c/d/e.txt'],
    );
    assert.ok(
      entries.every((e) => !e.name.endsWith('/')),
      'no directory entries',
    );
    assert.ok(
      entries.every((e) => e.time === 0 && e.date === 0x21),
      '1980-01-01 00:00',
    );
    assert.ok(entries.every((e) => e.mode === 0o100644));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('unpacking gives the same files with the same contents', () => {
  const dir = tempDir();
  try {
    const files = { 'index.html': '<p>ü</p>', 'js/main.js': 'export const x = 1;\n', 'e.txt': '' };
    tree(dir, files);
    writeFileSync(join(dir, 'bin.dat'), Buffer.from([0, 255, 1, 254, 2, 253]));
    const entries = readZip(makeZip(dir));
    const got = Object.fromEntries(entries.map((e) => [e.name, e.data]));
    for (const [name, text] of Object.entries(files)) {
      assert.equal(got[name].toString('utf8'), text, name);
    }
    assert.deepEqual([...got['bin.dat']], [0, 255, 1, 254, 2, 253]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the real public/ zips twice to the same bytes and round-trips', () => {
  const first = makeZip(PUBLIC);
  assert.equal(first.compare(makeZip(PUBLIC)), 0);
  const entries = readZip(first);
  const index = entries.find((e) => e.name === 'index.html');
  assert.equal(index.data.compare(readFileSync(join(PUBLIC, 'index.html'))), 0);
});

test('an empty folder is refused', () => {
  const dir = tempDir();
  try {
    assert.throws(() => makeZip(dir), /no files to zip/);
    mkdirSync(join(dir, 'only-a-folder'));
    assert.throws(() => makeZip(dir), /no files to zip/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the command writes the file named by its second argument and fails without arguments', () => {
  const dir = tempDir();
  try {
    tree(join(dir, 'in'), { 'a.txt': 'a' });
    const out = join(dir, 'out.zip');
    const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
    const ok = run(join(dir, 'in'), out);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(readFileSync(out).compare(makeZip(join(dir, 'in'))), 0);
    const none = run(join(dir, 'in'));
    assert.equal(none.status, 1);
    assert.match(none.stderr, /usage/);
    const empty = run(join(dir, 'missing-folder'), out);
    assert.equal(empty.status, 1);
    assert.match(empty.stderr, /make-zip FAILED/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the system unzip, when present, accepts the archive', (t) => {
  const probe = spawnSync('unzip', ['-v'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) return t.skip('unzip is not installed');
  const dir = tempDir();
  try {
    tree(join(dir, 'in'), { 'a.txt': 'a', 'sub/b.txt': 'b' });
    writeFileSync(join(dir, 'z.zip'), makeZip(join(dir, 'in')));
    const result = spawnSync('unzip', ['-t', join(dir, 'z.zip')], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
