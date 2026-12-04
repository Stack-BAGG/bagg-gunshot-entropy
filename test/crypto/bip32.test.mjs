import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  deriveBip84Address,
  deriveChild,
  derivePath,
  getPublicKey,
  hash160,
  masterNodeFromSeed,
  wipeNode,
} from '../../public/js/crypto/bip32.js';
import { mnemonicToSeed } from '../../public/js/crypto/bip39.js';
import { decodeSegwitAddress } from '../../public/js/crypto/bech32.js';

const subtle = globalThis.crypto.subtle;
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const bytes = (h) => new Uint8Array(Buffer.from(h, 'hex'));
const vectors = JSON.parse(
  readFileSync(new URL('../fixtures/vectors/bip32.json', import.meta.url), 'utf8'),
).vectors;

const ABOUT =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

// Test-only Base58Check decoder, so the official extended keys can be compared byte for byte.
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58check(text) {
  let n = 0n;
  for (const char of text) n = n * 58n + BigInt(ALPHABET.indexOf(char));
  const full = Buffer.from(n.toString(16).padStart(164, '0'), 'hex');
  assert.equal(full.length, 82, 'extended keys are 78 bytes plus a 4-byte checksum');
  const payload = full.subarray(0, 78);
  const check = createHash('sha256').update(createHash('sha256').update(payload).digest()).digest();
  assert.equal(full.subarray(78).toString('hex'), check.subarray(0, 4).toString('hex'), 'checksum');
  return payload;
}

function parsePath(path) {
  return path
    .split('/')
    .slice(1)
    .map((part) => (part.endsWith("'") ? Number(part.slice(0, -1)) + 0x80000000 : Number(part)));
}

test('BIP-32 vectors 1 and 2: every chain gives the official private key, chain code and public key', async () => {
  let checked = 0;
  for (const { seed, chains } of vectors) {
    const seedBytes = bytes(seed);
    for (const [path, xpub, xprv] of chains) {
      const prv = base58check(xprv);
      const pub = base58check(xpub);
      let node = await masterNodeFromSeed(seedBytes, { subtle });
      for (const index of parsePath(path)) node = await deriveChild(node, index, { subtle });
      assert.equal(hex(node.privateKey), hex(prv.subarray(46, 78)), `${path} private key`);
      assert.equal(hex(node.chainCode), hex(prv.subarray(13, 45)), `${path} chain code`);
      assert.equal(hex(getPublicKey(node)), hex(pub.subarray(45, 78)), `${path} public key`);
      checked++;
    }
  }
  assert.equal(checked, 12);
});

test('derivePath follows the same chains as step-by-step derivation', async () => {
  const { seed, chains } = vectors[0];
  for (const [path, , xprv] of chains) {
    const node = await derivePath(bytes(seed), path, { subtle });
    assert.equal(hex(node.privateKey), hex(base58check(xprv).subarray(46, 78)), path);
  }
});

test('BIP-84: abandon ... about gives the official root, account and first receive address', async () => {
  const seed = await mnemonicToSeed(ABOUT, '', { subtle });
  const root = await masterNodeFromSeed(seed, { subtle });
  // rootpriv (zprv) and account-0 xpriv (zprv) from the BIP-84 test vectors.
  const rootPayload = base58check(
    'zprvAWgYBBk7JR8Gjrh4UJQ2uJdG1r3WNRRfURiABBE3RvMXYSrRJL62XuezvGdPvG6GFBZduosCc1YP5wixPox7zhZLfiUm8aunE96BBa4Kei5',
  );
  assert.equal(hex(root.privateKey), hex(rootPayload.subarray(46, 78)));
  const account = await derivePath(seed, "m/84'/0'/0'", { subtle });
  const accountPayload = base58check(
    'zprvAdG4iTXWBoARxkkzNpNh8r6Qag3irQB8PzEMkAFeTRXxHpbF9z4QgEvBRmfvqWvGp42t42nvgGpNgYSJA9iefm1yYNZKEm7z6qUWCroSQnE',
  );
  assert.equal(hex(account.privateKey), hex(accountPayload.subarray(46, 78)));

  const first = await deriveBip84Address(seed, { subtle });
  assert.equal(first.address, 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
  assert.equal(first.path, "m/84'/0'/0'/0/0");
  assert.equal(
    hex(first.publicKey),
    '0330d54fd0dd420a6e5f8d3624f5f3482cae350f79d5f0753bf5beef9c2d91af3c',
  );
});

test('BIP-84: the second receive and the first change address also match', async () => {
  const seed = await mnemonicToSeed(ABOUT, '', { subtle });
  const second = await deriveBip84Address(seed, { index: 1, subtle });
  assert.equal(second.address, 'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g');
  const change = await deriveBip84Address(seed, { change: 1, subtle });
  assert.equal(change.address, 'bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el');
});

test('the first three levels are hardened: a non-hardened path gives a different address', async () => {
  const seed = await mnemonicToSeed(ABOUT, '', { subtle });
  const hardened = await derivePath(seed, "m/84'/0'/0'/0/0", { subtle });
  const plain = await derivePath(seed, 'm/84/0/0/0/0', { subtle });
  assert.notEqual(hex(hardened.privateKey), hex(plain.privateKey));
  const parent = await derivePath(seed, "m/84'", { subtle });
  const viaHardened = await deriveChild(parent, 0x80000000, { subtle });
  const viaNormal = await deriveChild(parent, 0, { subtle });
  assert.notEqual(hex(viaHardened.privateKey), hex(viaNormal.privateKey));
});

test('hash160 of the BIP-84 public key equals the address witness program', async () => {
  const pub = bytes('0330d54fd0dd420a6e5f8d3624f5f3482cae350f79d5f0753bf5beef9c2d91af3c');
  const { program } = decodeSegwitAddress('bc', 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
  assert.equal(hex(await hash160(pub, { subtle })), hex(program));
});

test('a seed of the wrong length or type is rejected', async () => {
  for (const length of [0, 15, 65, 128]) {
    await assert.rejects(
      () => masterNodeFromSeed(new Uint8Array(length), { subtle }),
      RangeError,
      `${length}`,
    );
  }
  await assert.rejects(() => masterNodeFromSeed([1, 2, 3], { subtle }), TypeError);
  await assert.rejects(() => deriveBip84Address(new Uint8Array(10), { subtle }), RangeError);
});

test('bad paths and indexes are rejected', async () => {
  const seed = new Uint8Array(32).fill(7);
  for (const path of ['x/1', 'm//1', "m/1''", 'm/2147483648', 'm/-1', 'm/a', '']) {
    await assert.rejects(() => derivePath(seed, path, { subtle }), Error, path);
  }
  const node = await masterNodeFromSeed(seed, { subtle });
  await assert.rejects(() => deriveChild(node, 0x100000000, { subtle }), RangeError);
  await assert.rejects(() => deriveChild(node, -1, { subtle }), RangeError);
  await assert.rejects(() => deriveChild(node, 1.5, { subtle }), RangeError);
  await assert.rejects(() => deriveBip84Address(seed, { index: -1, subtle }), RangeError);
  await assert.rejects(() => deriveBip84Address(seed, { change: 2, subtle }), RangeError);
});

test('wipeNode zeroes the key material', async () => {
  const node = await masterNodeFromSeed(new Uint8Array(32).fill(1), { subtle });
  assert.ok(node.privateKey.some((b) => b !== 0));
  wipeNode(node);
  assert.ok(node.privateKey.every((b) => b === 0));
  assert.ok(node.chainCode.every((b) => b === 0));
});

test('derivation does not modify the seed it was given', async () => {
  const seed = bytes('000102030405060708090a0b0c0d0e0f');
  await derivePath(seed, "m/0'/1", { subtle });
  assert.equal(hex(seed), '000102030405060708090a0b0c0d0e0f');
});
