// BIP-39: entropy <-> English mnemonic, checksum validation and the PBKDF2 seed (FR7.1, FR7.2).
// SHA-256 and PBKDF2-HMAC-SHA512 come from Web Crypto only (NFR4.1). `subtle` is injected so the
// official vectors run directly under `node --test`. This module has no DOM and no global state.

import { WORDLIST } from './wordlist.js';

const ENTROPY_BYTE_LENGTHS = [16, 20, 24, 28, 32];
const PBKDF2_ROUNDS = 2048;

let indexByWord = null;
function wordIndexMap() {
  if (indexByWord === null) {
    indexByWord = new Map(WORDLIST.map((word, index) => [word, index]));
  }
  return indexByWord;
}

function defaultSubtle() {
  return globalThis.crypto.subtle;
}

async function sha256(subtle, bytes) {
  return new Uint8Array(await subtle.digest('SHA-256', bytes));
}

function bitAt(bytes, bitIndex) {
  return (bytes[bitIndex >> 3] >> (7 - (bitIndex & 7))) & 1;
}

function toWords(mnemonic) {
  if (typeof mnemonic === 'string') {
    const trimmed = mnemonic.trim();
    return trimmed === '' ? [] : trimmed.split(/\s+/);
  }
  if (Array.isArray(mnemonic) && mnemonic.every((word) => typeof word === 'string')) {
    return mnemonic;
  }
  throw new TypeError('mnemonic must be a string or an array of words');
}

/**
 * Encode entropy (16, 20, 24, 28 or 32 bytes) as BIP-39 words with the checksum appended.
 * @param {Uint8Array} entropy
 * @param {{ subtle?: SubtleCrypto }} [options]
 * @returns {Promise<string[]>}
 */
export async function entropyToMnemonic(entropy, { subtle = defaultSubtle() } = {}) {
  if (!(entropy instanceof Uint8Array)) throw new TypeError('entropy must be a Uint8Array');
  if (!ENTROPY_BYTE_LENGTHS.includes(entropy.length)) {
    throw new RangeError(`entropy must be 16, 20, 24, 28 or 32 bytes, not ${entropy.length}`);
  }
  const hash = await sha256(subtle, entropy);
  const entropyBits = entropy.length * 8;
  const totalBits = entropyBits + entropyBits / 32;
  const words = [];
  for (let start = 0; start < totalBits; start += 11) {
    let index = 0;
    for (let bit = start; bit < start + 11; bit++) {
      const value = bit < entropyBits ? bitAt(entropy, bit) : bitAt(hash, bit - entropyBits);
      index = (index << 1) | value;
    }
    words.push(WORDLIST[index]);
  }
  hash.fill(0);
  return words;
}

/**
 * Decode and check a mnemonic. Throws on a wrong word count, an unknown word or a bad checksum.
 * The caller owns (and should zero) the returned entropy.
 * @param {string | string[]} mnemonic
 * @param {{ subtle?: SubtleCrypto }} [options]
 * @returns {Promise<Uint8Array>}
 */
export async function mnemonicToEntropy(mnemonic, { subtle = defaultSubtle() } = {}) {
  const words = toWords(mnemonic);
  if (![12, 15, 18, 21, 24].includes(words.length)) {
    throw new RangeError(`invalid word count: ${words.length}`);
  }
  const map = wordIndexMap();
  const totalBits = words.length * 11;
  const entropyBits = (totalBits * 32) / 33;
  const bits = new Uint8Array(totalBits);
  words.forEach((word, wordPosition) => {
    const index = map.get(word);
    if (index === undefined) throw new Error('unknown word in mnemonic');
    for (let b = 0; b < 11; b++) bits[wordPosition * 11 + b] = (index >> (10 - b)) & 1;
  });
  const entropy = new Uint8Array(entropyBits / 8);
  for (let i = 0; i < entropyBits; i++) entropy[i >> 3] |= bits[i] << (7 - (i & 7));
  const hash = await sha256(subtle, entropy);
  let matches = true;
  for (let i = 0; i < totalBits - entropyBits; i++) {
    if (bits[entropyBits + i] !== bitAt(hash, i)) matches = false;
  }
  hash.fill(0);
  bits.fill(0);
  if (!matches) {
    entropy.fill(0);
    throw new Error('invalid mnemonic checksum');
  }
  return entropy;
}

/**
 * @param {string | string[]} mnemonic
 * @param {{ subtle?: SubtleCrypto }} [options]
 * @returns {Promise<boolean>}
 */
export async function validateMnemonic(mnemonic, options) {
  try {
    (await mnemonicToEntropy(mnemonic, options)).fill(0);
    return true;
  } catch {
    return false;
  }
}

/**
 * BIP-39 seed: PBKDF2-HMAC-SHA512 over the NFKD mnemonic, salt "mnemonic" + passphrase, 2,048
 * rounds, 64 bytes. The mnemonic is validated first, so a bad checksum never yields a seed.
 * The caller owns (and should zero) the returned seed.
 * @param {string | string[]} mnemonic
 * @param {string} [passphrase]
 * @param {{ subtle?: SubtleCrypto }} [options]
 * @returns {Promise<Uint8Array>}
 */
export async function mnemonicToSeed(mnemonic, passphrase = '', { subtle = defaultSubtle() } = {}) {
  const words = toWords(mnemonic);
  (await mnemonicToEntropy(words, { subtle })).fill(0);
  const encoder = new TextEncoder();
  const password = encoder.encode(words.join(' ').normalize('NFKD'));
  const salt = encoder.encode(('mnemonic' + passphrase).normalize('NFKD'));
  try {
    const key = await subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']);
    const bits = await subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: PBKDF2_ROUNDS, hash: 'SHA-512' },
      key,
      512,
    );
    return new Uint8Array(bits);
  } finally {
    password.fill(0);
    salt.fill(0);
  }
}
