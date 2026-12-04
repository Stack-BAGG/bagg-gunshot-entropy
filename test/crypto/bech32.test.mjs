import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bech32Decode,
  bech32Encode,
  convertBits,
  decodeSegwitAddress,
  encodeP2wpkhAddress,
  encodeSegwitAddress,
} from '../../public/js/crypto/bech32.js';

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const bytes = (h) => new Uint8Array(Buffer.from(h, 'hex'));

// Source: BIP-173 "Test vectors" (bitcoin/bips bip-0173.mediawiki).
const VALID_BECH32 = [
  'A12UEL5L',
  'a12uel5l',
  'an83characterlonghumanreadablepartthatcontainsthenumber1andtheexcludedcharactersbio1tt5tgs',
  'abcdef1qpzry9x8gf2tvdw0s3jn54khce6mua7lmqqqxw',
  `11${'q'.repeat(82)}c8247j`,
  'split1checkupstagehandshakeupstreamerranterredcaperred2y9e3w',
  '?1ezyfcl',
];

const INVALID_BECH32 = [
  [' 1nwldj5', 'HRP character out of range'],
  ['\x7f1axkwrx', 'HRP character out of range'],
  ['\x801eym55h', 'HRP character out of range'],
  [
    'an84characterslonghumanreadablepartthatcontainsthenumber1andtheexcludedcharactersbio1569pvx',
    'overall max length exceeded',
  ],
  ['pzry9x0s0muk', 'no separator character'],
  ['1pzry9x0s0muk', 'empty HRP'],
  ['x1b4n0q5v', 'invalid data character'],
  ['li1dgmt3', 'too short checksum'],
  ['de1lg7wt\xff', 'invalid character in checksum'],
  ['A1G7SGD8', 'checksum calculated with uppercase form of HRP'],
  ['10a06t8', 'empty HRP'],
  ['1qzzfhee', 'empty HRP'],
];

const VALID_SEGWIT = [
  [
    'BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4',
    'bc',
    '0014751e76e8199196d454941c45d1b3a323f1433bd6',
  ],
  [
    'tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3q0sl5k7',
    'tb',
    '00201863143c14c5166804bd19203356da136c985678cd4d27a1b8c6329604903262',
  ],
  [
    'bc1pw508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7k7grplx',
    'bc',
    '5128751e76e8199196d454941c45d1b3a323f1433bd6751e76e8199196d454941c45d1b3a323f1433bd6',
  ],
  ['BC1SW50QA3JX3S', 'bc', '6002751e'],
  ['bc1zw508d6qejxtdg4y5r3zarvaryvg6kdaj', 'bc', '5210751e76e8199196d454941c45d1b3a323'],
  [
    'tb1qqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesrxh6hy',
    'tb',
    '0020000000c4a5cad46221b2a187905e5266362b99d5e91c6ce24d165dab93e86433',
  ],
];

const INVALID_SEGWIT = [
  ['tc1qw508d6qejxtdg4y5r3zarvary0c5xw7kg3g4ty', 'invalid human-readable part'],
  ['bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5', 'invalid checksum'],
  ['BC13W508D6QEJXTDG4Y5R3ZARVARY0C5XW7KN40WF2', 'invalid witness version'],
  ['bc1rw5uspcuh', 'invalid program length'],
  [
    'bc10w508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7kw5rljs90',
    'invalid program length',
  ],
  ['BC1QR508D6QEJXTDG4Y5R3ZARVARYV98GJ9P', 'invalid program length for version 0'],
  ['tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3q0sL5k7', 'mixed case'],
  ['bc1zw508d6qejxtdg4y5r3zarvaryvqyzf3du', 'zero padding of more than 4 bits'],
  ['tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3pjxtptv', 'non-zero padding'],
  ['bc1gmk9yu', 'empty data section'],
];

test('BIP-173: every valid bech32 string decodes and re-encodes to its lower-case form', () => {
  for (const text of VALID_BECH32) {
    const { hrp, data } = bech32Decode(text);
    assert.equal(bech32Encode(hrp, data), text.toLowerCase(), text);
  }
});

test('BIP-173: every invalid bech32 string is rejected', () => {
  for (const [text, reason] of INVALID_BECH32) {
    assert.throws(() => bech32Decode(text), Error, `${reason}: ${JSON.stringify(text)}`);
  }
});

test('BIP-173: valid segwit addresses decode to their scriptPubKey', () => {
  for (const [address, hrp, scriptPubKey] of VALID_SEGWIT) {
    const { version, program } = decodeSegwitAddress(hrp, address);
    const opcode = version === 0 ? 0 : 0x50 + version;
    assert.equal(hex([opcode, program.length, ...program]), scriptPubKey, address);
    assert.equal(encodeSegwitAddress(hrp, version, program), address.toLowerCase(), address);
  }
});

test('BIP-173: invalid segwit addresses are rejected', () => {
  for (const [address, reason] of INVALID_SEGWIT) {
    assert.throws(
      () =>
        decodeSegwitAddress(
          address.startsWith('tc') ? 'bc' : address.startsWith('tb') ? 'tb' : 'bc',
          address,
        ),
      Error,
      `${reason}: ${address}`,
    );
  }
});

test('a segwit address is rejected for the wrong network prefix', () => {
  assert.throws(
    () => decodeSegwitAddress('tb', 'BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4'),
    /human-readable part/,
  );
});

test('encodeP2wpkhAddress builds a mainnet bc1q address from a 20-byte program', () => {
  const address = encodeP2wpkhAddress(bytes('751e76e8199196d454941c45d1b3a323f1433bd6'));
  assert.equal(address, 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');
  assert.throws(() => encodeP2wpkhAddress(new Uint8Array(19)), RangeError);
  assert.throws(() => encodeP2wpkhAddress(new Uint8Array(32)), RangeError);
  assert.throws(() => encodeP2wpkhAddress([1, 2, 3]), TypeError);
});

test('encodeSegwitAddress rejects a bad version or program length', () => {
  assert.throws(() => encodeSegwitAddress('bc', 17, new Uint8Array(20)), RangeError);
  assert.throws(() => encodeSegwitAddress('bc', -1, new Uint8Array(20)), RangeError);
  assert.throws(() => encodeSegwitAddress('bc', 0, new Uint8Array(21)), RangeError);
  assert.throws(() => encodeSegwitAddress('bc', 1, new Uint8Array(1)), RangeError);
  assert.throws(() => encodeSegwitAddress('bc', 1, new Uint8Array(41)), RangeError);
});

test('convertBits regroups 8-bit bytes into 5-bit values and back', () => {
  const input = [0x75, 0x1e, 0x76, 0xe8];
  const five = convertBits(input, 8, 5, true);
  assert.deepEqual(convertBits(five, 5, 8, false), input);
  assert.throws(() => convertBits([32], 5, 8, false), RangeError);
  assert.throws(() => convertBits([1, 1], 5, 8, false), /padding/);
});

test('bech32Encode refuses an out-of-range value or an uppercase human-readable part', () => {
  assert.throws(() => bech32Encode('bc', [32]), RangeError);
  assert.throws(() => bech32Encode('BC', [1]), RangeError);
  assert.throws(() => bech32Encode('', [1]), RangeError);
});
