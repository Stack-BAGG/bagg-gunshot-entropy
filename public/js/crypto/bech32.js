// Bech32 (BIP-173) and segwit address encoding (FR7.4). Pure functions with no dependencies.
// U1 uses it only to encode a witness-version-0 P2WPKH address with the mainnet prefix `bc`.
// BIP-173 (bech32, checksum constant 1) is the specification here; BIP-350 (bech32m) is not needed
// for witness version 0 and is not implemented.

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
const MAX_LENGTH = 90;

function polymod(values) {
  let chk = 1;
  for (const value of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i++) {
      if ((top >>> i) & 1) chk ^= GENERATOR[i];
    }
  }
  return chk >>> 0;
}

function hrpExpand(hrp) {
  const out = [];
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) >>> 5);
  out.push(0);
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) & 31);
  return out;
}

function checksum(hrp, data) {
  const mod = polymod([...hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ 1;
  const out = [];
  for (let i = 0; i < 6; i++) out.push((mod >>> (5 * (5 - i))) & 31);
  return out;
}

/**
 * Encode 5-bit values with a human-readable part. The result is lower case.
 * @param {string} hrp lower-case printable ASCII, at least one character
 * @param {ArrayLike<number>} data values from 0 to 31
 * @returns {string}
 */
export function bech32Encode(hrp, data) {
  if (typeof hrp !== 'string' || hrp.length === 0)
    throw new RangeError('empty human-readable part');
  for (let i = 0; i < hrp.length; i++) {
    const code = hrp.charCodeAt(i);
    if (code < 33 || code > 126 || (code >= 65 && code <= 90)) {
      throw new RangeError('human-readable part must be lower-case printable ASCII');
    }
  }
  const values = Array.from(data);
  if (values.some((v) => !Number.isInteger(v) || v < 0 || v > 31)) {
    throw new RangeError('bech32 data values must be 5-bit integers');
  }
  const all = [...values, ...checksum(hrp, values)];
  const text = `${hrp}1${all.map((v) => CHARSET[v]).join('')}`;
  if (text.length > MAX_LENGTH) throw new RangeError('bech32 string longer than 90 characters');
  return text;
}

/**
 * Decode and verify a bech32 string. Throws on any violation of BIP-173.
 * @param {string} text
 * @returns {{ hrp: string, data: number[] }} data excludes the six checksum values
 */
export function bech32Decode(text) {
  if (typeof text !== 'string') throw new TypeError('bech32 input must be a string');
  if (text.length > MAX_LENGTH) throw new Error('bech32 string longer than 90 characters');
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 33 || code > 126) throw new Error('character out of range');
  }
  const lower = text.toLowerCase();
  if (text !== lower && text !== text.toUpperCase()) throw new Error('mixed case');
  const separator = lower.lastIndexOf('1');
  if (separator < 1) throw new Error('missing separator or empty human-readable part');
  if (separator + 7 > lower.length) throw new Error('checksum too short');
  const hrp = lower.slice(0, separator);
  const data = [];
  for (const char of lower.slice(separator + 1)) {
    const value = CHARSET.indexOf(char);
    if (value === -1) throw new Error('invalid data character');
    data.push(value);
  }
  if (polymod([...hrpExpand(hrp), ...data]) !== 1) throw new Error('invalid checksum');
  return { hrp, data: data.slice(0, -6) };
}

/**
 * Regroup bits (BIP-173 reference `convertbits`).
 * @param {ArrayLike<number>} data
 * @param {number} from bits per input value
 * @param {number} to bits per output value
 * @param {boolean} pad whether to pad the final group with zero bits
 * @returns {number[]}
 */
export function convertBits(data, from, to, pad) {
  let acc = 0;
  let bits = 0;
  const out = [];
  const maxValue = (1 << to) - 1;
  for (const value of data) {
    if (!Number.isInteger(value) || value < 0 || value >> from !== 0) {
      throw new RangeError('value out of range for the input group size');
    }
    acc = (acc << from) | value;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >> bits) & maxValue);
    }
    acc &= (1 << bits) - 1;
  }
  if (pad) {
    if (bits > 0) out.push((acc << (to - bits)) & maxValue);
  } else if (bits >= from || ((acc << (to - bits)) & maxValue) !== 0) {
    throw new Error('invalid padding');
  }
  return out;
}

/**
 * Encode a segwit address (BIP-173 checksum). Version 0 programs must be 20 or 32 bytes.
 * @param {string} hrp
 * @param {number} version 0 to 16
 * @param {Uint8Array} program 2 to 40 bytes
 * @returns {string}
 */
export function encodeSegwitAddress(hrp, version, program) {
  if (!Number.isInteger(version) || version < 0 || version > 16) {
    throw new RangeError('invalid witness version');
  }
  if (program.length < 2 || program.length > 40) throw new RangeError('invalid program length');
  if (version === 0 && program.length !== 20 && program.length !== 32) {
    throw new RangeError('invalid program length for witness version 0');
  }
  return bech32Encode(hrp, [version, ...convertBits(program, 8, 5, true)]);
}

/**
 * Decode and check a segwit address for the expected human-readable part.
 * @param {string} hrp expected prefix, for example `bc`
 * @param {string} address
 * @returns {{ version: number, program: Uint8Array }}
 */
export function decodeSegwitAddress(hrp, address) {
  const decoded = bech32Decode(address);
  if (decoded.hrp !== hrp) throw new Error('invalid human-readable part');
  if (decoded.data.length < 1) throw new Error('empty data section');
  const version = decoded.data[0];
  if (version > 16) throw new Error('invalid witness version');
  const program = Uint8Array.from(convertBits(decoded.data.slice(1), 5, 8, false));
  if (program.length < 2 || program.length > 40) throw new Error('invalid program length');
  if (version === 0 && program.length !== 20 && program.length !== 32) {
    throw new Error('invalid program length for witness version 0');
  }
  return { version, program };
}

/**
 * The mainnet P2WPKH address (`bc1q...`) for a 20-byte HASH160.
 * @param {Uint8Array} hash160
 * @returns {string}
 */
export function encodeP2wpkhAddress(hash160) {
  if (!(hash160 instanceof Uint8Array)) throw new TypeError('hash160 must be a Uint8Array');
  if (hash160.length !== 20) throw new RangeError('a P2WPKH program is exactly 20 bytes');
  return encodeSegwitAddress('bc', 0, hash160);
}
