// Reproducible zip writer (SD-D6, NFR12.8, NFR12.10).
//
// Usage: node scripts/make-zip.mjs <folder> <output.zip>
//
// Zips the files under <folder> so the same tree always gives the same bytes: names in sorted
// order, one constant modification time (1980-01-01), no directory entries, one fixed file mode,
// one fixed compression setting (raw deflate, level 9), no extra fields and no machine or random
// data. The compressed bytes depend on the zlib in the Node version pinned by .nvmrc, which CI and
// the release both use. Node built-ins only.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const DOS_TIME = 0; // 00:00:00
const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
const VERSION = 20;
const UNIX_MADE_BY = (3 << 8) | VERSION;
const FLAGS = 0x0800; // names are UTF-8
const METHOD = 8; // deflate
const FILE_MODE = (0o100644 << 16) >>> 0;
const MAX_ENTRIES = 0xffff;
const MAX_BYTES = 0xffffffff;

/** Every file under `dir`, as forward-slash relative names in sorted order. */
function listFiles(dir, prefix = '') {
  const names = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) names.push(...listFiles(join(dir, entry.name), `${name}/`));
    else if (entry.isFile()) names.push(name);
  }
  return names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function u16(value) {
  const out = Buffer.alloc(2);
  out.writeUInt16LE(value);
  return out;
}

function u32(value) {
  const out = Buffer.alloc(4);
  out.writeUInt32LE(value);
  return out;
}

/**
 * @param {string} folder
 * @returns {Buffer} the zip file bytes
 */
export function makeZip(folder) {
  const root = resolve(folder);
  const names = listFiles(root);
  if (names.length === 0) throw new Error('there are no files to zip');
  if (names.length > MAX_ENTRIES) throw new Error('too many files for a plain zip');
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const name of names) {
    const data = readFileSync(join(root, name));
    const packed = deflateRawSync(data, { level: 9 });
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const common = [
      u16(VERSION),
      u16(FLAGS),
      u16(METHOD),
      u16(DOS_TIME),
      u16(DOS_DATE),
      u32(crc),
      u32(packed.length),
      u32(data.length),
      u16(nameBytes.length),
      u16(0),
    ];
    const local = Buffer.concat([u32(0x04034b50), ...common, nameBytes, packed]);
    central.push(
      Buffer.concat([
        u32(0x02014b50),
        u16(UNIX_MADE_BY),
        ...common,
        u16(0), // comment length
        u16(0), // disk number
        u16(0), // internal attributes
        u32(FILE_MODE),
        u32(offset),
        nameBytes,
      ]),
    );
    chunks.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(central);
  if (offset + directory.length > MAX_BYTES)
    throw new Error('the zip is too large for a plain zip');
  const end = Buffer.concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(names.length),
    u16(names.length),
    u32(directory.length),
    u32(offset),
    u16(0),
  ]);
  return Buffer.concat([...chunks, directory, end]);
}

function main(argv) {
  const [folder, output] = argv;
  if (!folder || !output) {
    process.stderr.write('make-zip: usage: node scripts/make-zip.mjs <folder> <output.zip>\n');
    return 1;
  }
  try {
    const bytes = makeZip(folder);
    writeFileSync(resolve(output), bytes);
    process.stdout.write(`wrote ${resolve(output)} (${bytes.length} bytes)\n`);
  } catch (error) {
    process.stderr.write(`make-zip FAILED: ${error.message}\n`);
    return 1;
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
