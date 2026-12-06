// QR code encoder (contract C3). Pure, synchronous and stateless; imports nothing.
//
// Encodes printable ASCII text in byte mode at error-correction level M, versions 1 to 10, with
// the smallest version that fits and the lowest-penalty mask (BR1.1 to BR1.4), and draws it as an
// SVG string made only of attributes (BR1.5). Tables are from the QR standard (ISO/IEC 18004) and
// are checked module for module against an independent reference encoder (test/fixtures).

const MAX_LENGTH = 200;
const MAX_VERSION = 10;
const QUIET_ZONE = 4;

/**
 * Level M block structure per version (index = version): error-correction bytes per block, then
 * `[blockCount, dataBytesPerBlock]` groups.
 */
const BLOCKS = [
  null,
  { ec: 10, groups: [[1, 16]] },
  { ec: 16, groups: [[1, 28]] },
  { ec: 26, groups: [[1, 44]] },
  { ec: 18, groups: [[2, 32]] },
  { ec: 24, groups: [[2, 43]] },
  { ec: 16, groups: [[4, 27]] },
  { ec: 18, groups: [[4, 31]] },
  {
    ec: 22,
    groups: [
      [2, 38],
      [2, 39],
    ],
  },
  {
    ec: 22,
    groups: [
      [3, 36],
      [2, 37],
    ],
  },
  {
    ec: 26,
    groups: [
      [4, 43],
      [1, 44],
    ],
  },
];

/** Alignment pattern centre coordinates per version (index = version). */
const ALIGNMENT = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

/** Data bytes a version holds at level M. */
function dataBytes(version) {
  return BLOCKS[version].groups.reduce((sum, [count, size]) => sum + count * size, 0);
}

/** Bits of the character-count field: 8 up to version 9, 16 from version 10. */
const countBits = (version) => (version <= 9 ? 8 : 16);

/** Largest text length (bytes) a version holds in byte mode: 14, 26, 42, 62, 84, 106, 122, 152, 180, 213. */
function capacity(version) {
  return dataBytes(version) - Math.ceil((4 + countBits(version)) / 8);
}

// ---- GF(256) with the QR polynomial 0x11D -----------------------------------------------------

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}

/**
 * Reed-Solomon error-correction bytes for one block.
 * @param {ArrayLike<number>} data
 * @param {number} ecLength
 * @returns {Uint8Array}
 */
export function reedSolomon(data, ecLength) {
  // Generator polynomial: the product of (x - alpha^i) for i = 0 .. ecLength - 1.
  let generator = [1];
  for (let i = 0; i < ecLength; i++) {
    const next = new Array(generator.length + 1).fill(0);
    for (let j = 0; j < generator.length; j++) {
      next[j] ^= generator[j];
      next[j + 1] ^= generator[j] === 0 ? 0 : EXP[LOG[generator[j]] + i];
    }
    generator = next;
  }
  const remainder = new Uint8Array(ecLength);
  for (const byte of data) {
    const factor = byte ^ remainder[0];
    remainder.copyWithin(0, 1);
    remainder[ecLength - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLength; j++) {
        // generator[0] is the leading 1; the rest are the coefficients applied to the remainder.
        const coefficient = generator[j + 1];
        if (coefficient !== 0) remainder[j] ^= EXP[LOG[factor] + LOG[coefficient]];
      }
    }
  }
  return remainder;
}

// ---- data stream ------------------------------------------------------------------------------

/** The interleaved data and error-correction bytes for the text at the version. */
function buildCodewords(bytes, version) {
  const total = dataBytes(version);
  const bits = [];
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, countBits(version));
  for (const byte of bytes) push(byte, 8);
  const room = total * 8 - bits.length;
  push(0, Math.min(4, room));
  while (bits.length % 8 !== 0) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  }
  for (let pad = 0xec; data.length < total; pad ^= 0xec ^ 0x11) data.push(pad);

  const { ec, groups } = BLOCKS[version];
  const dataBlocks = [];
  let offset = 0;
  for (const [count, size] of groups) {
    for (let b = 0; b < count; b++) {
      dataBlocks.push(data.slice(offset, offset + size));
      offset += size;
    }
  }
  const ecBlocks = dataBlocks.map((block) => reedSolomon(block, ec));
  const out = [];
  const longest = Math.max(...dataBlocks.map((block) => block.length));
  for (let i = 0; i < longest; i++) {
    for (const block of dataBlocks) if (i < block.length) out.push(block[i]);
  }
  for (let i = 0; i < ec; i++) for (const block of ecBlocks) out.push(block[i]);
  return out;
}

// ---- matrix -----------------------------------------------------------------------------------

/** BCH(15,5) format information for level M and a mask, with the standard XOR mask. */
function formatInfo(mask) {
  let remainder = mask << 10; // level M is the bit pair 00
  for (let i = 14; i >= 10; i--) if ((remainder >> i) & 1) remainder ^= 0x537 << (i - 10);
  return ((mask << 10) | remainder) ^ 0x5412;
}

/** BCH(18,6) version information (versions 7 and up). */
function versionInfo(version) {
  let remainder = version << 12;
  for (let i = 17; i >= 12; i--) if ((remainder >> i) & 1) remainder ^= 0x1f25 << (i - 12);
  return (version << 12) | remainder;
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** The empty symbol: function patterns placed, and a map of the modules that are not data. */
function buildFrame(version) {
  const size = 17 + 4 * version;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => {
    modules[y][x] = dark;
    reserved[y][x] = true;
  };

  // Finder patterns with their separators.
  for (const [ox, oy] of [
    [0, 0],
    [size - 7, 0],
    [0, size - 7],
  ]) {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const x = ox + dx;
        const y = oy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const inside = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6;
        const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
        set(x, y, inside && ring !== 2);
      }
    }
  }
  // Timing patterns.
  for (let i = 8; i < size - 8; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  // Alignment patterns, skipping the three that would overlap a finder pattern.
  const centres = ALIGNMENT[version];
  const last = centres.length - 1;
  for (let a = 0; a <= last; a++) {
    for (let b = 0; b <= last; b++) {
      if ((a === 0 && b === 0) || (a === 0 && b === last) || (a === last && b === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          set(centres[a] + dx, centres[b] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }
  // The areas reserved for format and version information, and the dark module's place.
  for (let i = 0; i < 8; i++) {
    reserved[8][i] = reserved[i][8] = true;
    reserved[8][size - 1 - i] = reserved[size - 1 - i][8] = true;
  }
  reserved[8][8] = true;
  reserved[size - 8][8] = true;
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      reserved[b][a] = reserved[a][b] = true;
    }
  }
  return { size, modules, reserved };
}

/** Place the codeword bits in the standard zig-zag order into the modules that are not reserved. */
function placeData(frame, codewords) {
  const { size, modules, reserved } = frame;
  let bit = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // the vertical timing column is skipped
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step;
      for (let k = 0; k < 2; k++) {
        const x = right - k;
        if (reserved[y][x]) continue;
        // Remainder bits (when a version has any) stay light.
        modules[y][x] =
          bit < totalBits ? ((codewords[bit >> 3] >> (7 - (bit & 7))) & 1) === 1 : false;
        bit += 1;
      }
    }
    upward = !upward;
  }
}

/** A copy of the symbol with the mask applied to the data modules only (format areas light). */
function applyMask(frame, mask) {
  const { size, modules, reserved } = frame;
  const out = modules.map((row) => row.slice());
  const test = MASKS[mask];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!reserved[y][x] && test(y, x)) out[y][x] = !out[y][x];
    }
  }
  return out;
}

/** Write the dark module, the format information (both copies) and, from version 7, the version information. */
function addInformation(modules, version, mask) {
  const size = modules.length;
  modules[size - 8][8] = true;
  const format = formatInfo(mask);
  for (let i = 0; i < 15; i++) {
    const dark = ((format >> i) & 1) === 1;
    const [x1, y1] =
      i < 6 ? [8, i] : i === 6 ? [8, 7] : i === 7 ? [8, 8] : i === 8 ? [7, 8] : [14 - i, 8];
    const [x2, y2] = i < 8 ? [size - 1 - i, 8] : [8, size - 15 + i];
    modules[y1][x1] = dark;
    modules[y2][x2] = dark;
  }
  if (version >= 7) {
    const info = versionInfo(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((info >> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      modules[b][a] = dark;
      modules[a][b] = dark;
    }
  }
}

/** The four standard penalty rules (BR1.4). */
function penalty(modules) {
  const size = modules.length;
  let score = 0;

  // Rule 1: runs of five or more of the same colour, rows and columns.
  for (let line = 0; line < size; line++) {
    for (const horizontal of [true, false]) {
      let run = 1;
      for (let i = 1; i < size; i++) {
        const prev = horizontal ? modules[line][i - 1] : modules[i - 1][line];
        const cur = horizontal ? modules[line][i] : modules[i][line];
        if (cur === prev) {
          run += 1;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else {
          run = 1;
        }
      }
    }
  }
  // Rule 2: 2 x 2 blocks of one colour.
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const v = modules[y][x];
      if (v === modules[y][x + 1] && v === modules[y + 1][x] && v === modules[y + 1][x + 1]) {
        score += 3;
      }
    }
  }
  // Rule 3: the 1:1:3:1:1 finder-like pattern with four light modules on either side. A pattern
  // at the symbol edge needs only the light modules that exist, and after a hit the search resumes
  // past the pattern (the reference encoder's reading of the rule).
  const core = [true, false, true, true, true, false, true];
  const anyDark = (line, from, to) => {
    for (let i = Math.max(from, 0); i < Math.min(to, size); i++) if (line[i]) return true;
    return false;
  };
  const findCore = (line, from) => {
    for (let i = from; i + 7 <= size; i++)
      if (core.every((dark, k) => line[i + k] === dark)) return i;
    return -1;
  };
  const patterns = (line) => {
    let count = 0;
    let at = findCore(line, 0);
    while (at !== -1) {
      let next = at + 7;
      if (
        at === 0 ||
        at === size - 7 ||
        !anyDark(line, at - 4, at) ||
        !anyDark(line, next, next + 4)
      ) {
        count += 40;
      } else {
        next = at + 4;
      }
      at = findCore(line, next);
    }
    return count;
  };
  for (let i = 0; i < size; i++) {
    score += patterns(modules[i]);
    score += patterns(modules.map((row) => row[i]));
  }
  // Rule 4: balance of dark and light modules, in steps of 5% away from 50%.
  let dark = 0;
  for (const row of modules) for (const m of row) if (m) dark += 1;
  const percent = (dark / (size * size)) * 100;
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;
  return score;
}

/** Throws unless the text is 1 to 200 printable ASCII characters (BR1.1). */
function validate(text) {
  if (typeof text !== 'string') throw new TypeError('QR text must be a string');
  if (text.length === 0) throw new RangeError('QR text must not be empty');
  if (text.length > MAX_LENGTH) throw new RangeError(`QR text is longer than ${MAX_LENGTH}`);
  if (/[^\x20-\x7e]/.test(text)) throw new RangeError('QR text must be printable ASCII');
}

/**
 * The module matrix for the text (exposed so tests can compare it with the reference).
 * @param {string} text printable ASCII, 1 to 200 characters
 * @returns {{ version: number, size: number, mask: number, modules: boolean[][] }}
 * @throws {TypeError} the text is not a string
 * @throws {RangeError} the text is empty, over 200 characters, or not printable ASCII
 */
export function encodeMatrix(text) {
  validate(text);
  const bytes = Array.from(text, (ch) => ch.charCodeAt(0));
  let version = 1;
  while (capacity(version) < bytes.length) version += 1;
  if (version > MAX_VERSION) throw new RangeError('QR text does not fit');
  const frame = buildFrame(version);
  placeData(frame, buildCodewords(bytes, version));
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    // The score is taken before the format and version information are written, so those areas
    // (and the dark module) count as light; the lowest mask number wins a tie (BR1.4).
    const modules = applyMask(frame, mask);
    const score = penalty(modules);
    if (best === null || score < best.score) best = { mask, modules, score };
  }
  addInformation(best.modules, version, best.mask);
  return { version, size: frame.size, mask: best.mask, modules: best.modules };
}

/**
 * Encode text as a QR code and draw it as an SVG string (attributes only, BR1.5).
 * @param {string} text
 * @returns {{ svg: string }}
 * @throws {TypeError} the text is not a string
 * @throws {RangeError} the text is empty, over 200 characters, or not printable ASCII
 */
export function encodeQr(text) {
  const { size, modules } = encodeMatrix(text);
  const view = size + 2 * QUIET_ZONE;
  let path = '';
  for (let y = 0; y < size; y++) {
    let x = 0;
    while (x < size) {
      if (!modules[y][x]) {
        x += 1;
        continue;
      }
      const start = x;
      while (x < size && modules[y][x]) x += 1;
      const length = x - start;
      path += `M${start + QUIET_ZONE} ${y + QUIET_ZONE}h${length}v1h-${length}z`;
    }
  }
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${view} ${view}" role="img" ` +
    `aria-label="QR code for the address" shape-rendering="crispEdges">` +
    `<rect width="${view}" height="${view}" fill="#F4F1EA"/>` +
    `<path fill="#111315" d="${path}"/></svg>`;
  return { svg };
}
