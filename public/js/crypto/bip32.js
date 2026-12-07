// BIP-32 key derivation and the BIP-84 first receive address (FR7.3, FR7.4).
// HMAC-SHA512 and SHA-256 come from Web Crypto (NFR4.1); only secp256k1 point maths and RIPEMD-160
// come from the vendored noble files. Mainnet only (`bc`). `subtle` is injected for tests.
//
// Limit (AC3.6.3, NFR3.4): key values pass through BigInt for the curve arithmetic, and BigInt
// values cannot be overwritten, so they are dropped, not zeroed. Every byte buffer is zeroed.

import { Point, getPublicKey as secp256k1PublicKey } from '../../vendor/noble-secp256k1/index.js';
import { ripemd160 } from '../../vendor/noble-hashes/legacy.js';
import { encodeP2wpkhAddress } from './bech32.js';

const HARDENED = 0x80000000;
const MIN_SEED_BYTES = 16;
const MAX_SEED_BYTES = 64;

function defaultSubtle() {
  return globalThis.crypto.subtle;
}

/** @typedef {{ privateKey: Uint8Array, chainCode: Uint8Array }} KeyNode */

async function hmacSha512(subtle, keyBytes, data) {
  const key = await subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-512' }, false, [
    'sign',
  ]);
  return new Uint8Array(await subtle.sign('HMAC', key, data));
}

function bytesToBigInt(bytes) {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  return value;
}

function bigIntToBytes32(value) {
  const out = new Uint8Array(32);
  let rest = value;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return out;
}

function nodeFromHmac(output) {
  const privateKey = output.slice(0, 32);
  const chainCode = output.slice(32, 64);
  output.fill(0);
  return { privateKey, chainCode };
}

/**
 * BIP-32 master node: HMAC-SHA512 with the key `Bitcoin seed`.
 * @param {Uint8Array} seed 16 to 64 bytes
 * @param {{ subtle?: SubtleCrypto }} [options]
 * @returns {Promise<KeyNode>}
 */
export async function masterNodeFromSeed(seed, { subtle = defaultSubtle() } = {}) {
  if (!(seed instanceof Uint8Array)) throw new TypeError('seed must be a Uint8Array');
  if (seed.length < MIN_SEED_BYTES || seed.length > MAX_SEED_BYTES) {
    throw new RangeError(`seed must be 16 to 64 bytes, not ${seed.length}`);
  }
  const keyBytes = new TextEncoder().encode('Bitcoin seed');
  const node = nodeFromHmac(await hmacSha512(subtle, keyBytes, seed));
  const k = bytesToBigInt(node.privateKey);
  if (k === 0n || k >= Point.CURVE().n) {
    wipeNode(node);
    throw new Error('invalid master key for this seed');
  }
  return node;
}

/**
 * Compressed secp256k1 public key (33 bytes) of a node.
 * @param {KeyNode} node
 * @returns {Uint8Array}
 */
export function getPublicKey(node) {
  return secp256k1PublicKey(node.privateKey, true);
}

/**
 * BIP-32 private child derivation (hardened when index is 2^31 or more).
 * @param {KeyNode} parent
 * @param {number} index 0 to 2^32 - 1
 * @param {{ subtle?: SubtleCrypto }} [options]
 * @returns {Promise<KeyNode>}
 */
export async function deriveChild(parent, index, { subtle = defaultSubtle() } = {}) {
  if (!Number.isInteger(index) || index < 0 || index > 0xffffffff) {
    throw new RangeError('child index must be an integer from 0 to 2^32 - 1');
  }
  const data = new Uint8Array(37);
  if (index >= HARDENED) {
    data.set(parent.privateKey, 1);
  } else {
    data.set(getPublicKey(parent), 0);
  }
  new DataView(data.buffer).setUint32(33, index, false);
  const output = await hmacSha512(subtle, parent.chainCode, data);
  data.fill(0);
  const child = nodeFromHmac(output);
  const n = Point.CURVE().n;
  const il = bytesToBigInt(child.privateKey);
  const sum = (il + bytesToBigInt(parent.privateKey)) % n;
  if (il >= n || sum === 0n) {
    wipeNode(child);
    throw new Error('invalid child key at this index');
  }
  child.privateKey.set(bigIntToBytes32(sum));
  return child;
}

function parsePath(path) {
  if (typeof path !== 'string' || !/^m(\/\d+'?)*$/.test(path)) {
    throw new Error("path must look like m/84'/0'/0'/0/0");
  }
  return path
    .split('/')
    .slice(1)
    .map((part) => {
      const hardened = part.endsWith("'");
      const value = Number(hardened ? part.slice(0, -1) : part);
      if (!Number.isSafeInteger(value) || value >= HARDENED) {
        throw new RangeError('path index must be below 2^31');
      }
      return hardened ? value + HARDENED : value;
    });
}

/**
 * Derive the node at a path such as m/84'/0'/0'/0/0. Intermediate nodes are zeroed.
 * The caller owns (and should wipe) the returned node.
 * @param {Uint8Array} seed
 * @param {string} path
 * @param {{ subtle?: SubtleCrypto }} [options]
 * @returns {Promise<KeyNode>}
 */
export async function derivePath(seed, path, { subtle = defaultSubtle() } = {}) {
  const indexes = parsePath(path);
  let node = await masterNodeFromSeed(seed, { subtle });
  try {
    for (const index of indexes) {
      const next = await deriveChild(node, index, { subtle });
      wipeNode(node);
      node = next;
    }
  } catch (error) {
    wipeNode(node);
    throw error;
  }
  return node;
}

/**
 * HASH160: RIPEMD-160 of SHA-256. SHA-256 is Web Crypto; RIPEMD-160 is vendored.
 * @param {Uint8Array} data
 * @param {{ subtle?: SubtleCrypto }} [options]
 * @returns {Promise<Uint8Array>} 20 bytes
 */
export async function hash160(data, { subtle = defaultSubtle() } = {}) {
  const sha = new Uint8Array(await subtle.digest('SHA-256', data));
  const out = ripemd160(sha);
  sha.fill(0);
  return out;
}

/**
 * The BIP-84 native segwit address at m/84'/0'/account'/change/index (default m/84'/0'/0'/0/0).
 * The first three levels are hardened. The node is zeroed before returning.
 * @param {Uint8Array} seed 64-byte BIP-39 seed
 * @param {{ account?: number, change?: 0 | 1, index?: number, subtle?: SubtleCrypto }} [options]
 * @returns {Promise<{ address: string, publicKey: Uint8Array, path: string }>}
 */
export async function deriveBip84Address(
  seed,
  { account = 0, change = 0, index = 0, subtle = defaultSubtle() } = {},
) {
  for (const [name, value] of [
    ['account', account],
    ['index', index],
  ]) {
    if (!Number.isInteger(value) || value < 0 || value >= HARDENED) {
      throw new RangeError(`${name} must be an integer from 0 to 2^31 - 1`);
    }
  }
  if (change !== 0 && change !== 1) throw new RangeError('change must be 0 or 1');
  const path = `m/84'/0'/${account}'/${change}/${index}`;
  const node = await derivePath(seed, path, { subtle });
  try {
    const publicKey = getPublicKey(node);
    const program = await hash160(publicKey, { subtle });
    return { address: encodeP2wpkhAddress(program), publicKey, path };
  } finally {
    wipeNode(node);
  }
}

/**
 * Zero a node's byte buffers.
 * @param {KeyNode} node
 */
export function wipeNode(node) {
  node.privateKey.fill(0);
  node.chainCode.fill(0);
}
