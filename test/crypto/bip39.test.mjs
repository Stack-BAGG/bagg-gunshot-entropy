import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { WORDLIST } from '../../public/js/crypto/wordlist.js';
import {
  entropyToMnemonic,
  mnemonicToEntropy,
  mnemonicToSeed,
  validateMnemonic,
} from '../../public/js/crypto/bip39.js';

const subtle = globalThis.crypto.subtle;
const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/vectors/bip39-english.json', import.meta.url), 'utf8'),
);
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const bytes = (h) => new Uint8Array(Buffer.from(h, 'hex'));

// SHA-256 of the official bitcoin/bips bip-0039/english.txt (2048 lines, trailing newline).
const OFFICIAL_WORDLIST_SHA256 = '2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda';

test('the word list is the exact official English list', () => {
  assert.equal(WORDLIST.length, 2048);
  assert.equal(WORDLIST[0], 'abandon');
  assert.equal(WORDLIST[2047], 'zoo');
  assert.equal(new Set(WORDLIST).size, 2048);
  assert.equal(
    createHash('sha256')
      .update(WORDLIST.join('\n') + '\n')
      .digest('hex'),
    OFFICIAL_WORDLIST_SHA256,
  );
  assert.ok(Object.isFrozen(WORDLIST));
});

test('official vectors: entropy to mnemonic (12, 18 and 24 words)', async () => {
  const counts = new Set();
  for (const [entropy, mnemonic] of fixture.vectors) {
    const words = await entropyToMnemonic(bytes(entropy), { subtle });
    assert.equal(words.join(' '), mnemonic, entropy);
    counts.add(words.length);
  }
  assert.deepEqual(
    [...counts].sort((a, b) => a - b),
    [12, 18, 24],
  );
});

test('official vectors: mnemonic to seed with the passphrase TREZOR', async () => {
  for (const [, mnemonic, seed] of fixture.vectors) {
    const out = await mnemonicToSeed(mnemonic.split(' '), fixture.passphrase, { subtle });
    assert.equal(out.length, 64);
    assert.equal(hex(out), seed);
  }
});

test('official vectors: mnemonic back to entropy and validateMnemonic is true', async () => {
  for (const [entropy, mnemonic] of fixture.vectors) {
    assert.equal(hex(await mnemonicToEntropy(mnemonic, { subtle })), entropy);
    assert.equal(await validateMnemonic(mnemonic, { subtle }), true);
  }
});

test('abandon ... about with an empty passphrase gives the well-known seed', async () => {
  const words =
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'.split(
      ' ',
    );
  const seed = await mnemonicToSeed(words, '', { subtle });
  assert.equal(
    hex(seed),
    '5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc19a5ac40b389cd370d086206dec8aa6c43daea6690f20ad3d8d48b2d2ce9e38e4',
  );
});

test('a bad checksum is rejected', async () => {
  const bad =
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon';
  await assert.rejects(() => mnemonicToEntropy(bad, { subtle }), /checksum/i);
  await assert.rejects(() => mnemonicToSeed(bad.split(' '), '', { subtle }), /checksum/i);
  assert.equal(await validateMnemonic(bad, { subtle }), false);
});

test('an unknown word and a wrong word count are rejected', async () => {
  const unknown =
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandonx';
  await assert.rejects(() => mnemonicToEntropy(unknown, { subtle }), /unknown word/i);
  assert.equal(await validateMnemonic(unknown, { subtle }), false);
  const eleven =
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
  await assert.rejects(() => mnemonicToEntropy(eleven, { subtle }), /word count/i);
  assert.equal(await validateMnemonic('', { subtle }), false);
  assert.equal(await validateMnemonic(null, { subtle }), false);
});

test('entropy of the wrong length or type is rejected', async () => {
  for (const length of [0, 1, 15, 17, 33, 64]) {
    await assert.rejects(
      () => entropyToMnemonic(new Uint8Array(length), { subtle }),
      RangeError,
      `length ${length}`,
    );
  }
  await assert.rejects(() => entropyToMnemonic([0, 1, 2], { subtle }), TypeError);
  await assert.rejects(() => entropyToMnemonic('00'.repeat(16), { subtle }), TypeError);
});

test('the passphrase and the mnemonic are NFKD normalised', async () => {
  const words =
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'.split(
      ' ',
    );
  const composed = await mnemonicToSeed(words, 'é', { subtle });
  const decomposed = await mnemonicToSeed(words, 'é', { subtle });
  assert.equal(hex(composed), hex(decomposed));
  const other = await mnemonicToSeed(words, 'e', { subtle });
  assert.notEqual(hex(composed), hex(other));
});

test('the injected subtle is the one used for SHA-256 and PBKDF2', async () => {
  const calls = [];
  const spy = {
    digest: (...args) => (calls.push('digest'), subtle.digest(...args)),
    importKey: (...args) => (calls.push('importKey'), subtle.importKey(...args)),
    deriveBits: (...args) => (calls.push('deriveBits'), subtle.deriveBits(...args)),
  };
  const words = await entropyToMnemonic(new Uint8Array(16), { subtle: spy });
  await mnemonicToSeed(words, '', { subtle: spy });
  assert.ok(
    calls.includes('digest') && calls.includes('importKey') && calls.includes('deriveBits'),
  );
});

test('the module does not modify or keep the entropy array it was given', async () => {
  const entropy = bytes('7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f');
  await entropyToMnemonic(entropy, { subtle });
  assert.equal(hex(entropy), '7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f');
});
