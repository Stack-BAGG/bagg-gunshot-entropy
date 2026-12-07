// Crypto core facade (contract C6). One object the controller (and, through the controller, later
// Units) uses: the pool, the dice, and the mnemonic and address results. The pool bytes never leave
// the pool; views read the mnemonic and address through getMnemonic and getAddress at render time
// and keep no copy outside the DOM.
//
//   const core = createCrypto({ subtle, getRandomValues });
//   await core.start();                                   // pool H_0
//   await core.mix({ audioWindow, timing, simulated });   // adds 32 fresh random bytes itself
//   await core.deriveDice(shotIndex);                     // five D6 values for the tray
//   const entropy = await core.finalise(12);              // then buildMnemonic -> buildSeed -> buildAddress
//
// `random` is accepted by mix for tests only (FR4.4); the production controller never passes it.

import { createDice } from './dice.js';
import { entropyToMnemonic, mnemonicToSeed } from './bip39.js';
import { deriveBip84Address } from './bip32.js';
import { createPool, entropyBytes, requiredShots } from './pool.js';

export { entropyBytes, requiredShots };

/**
 * @param {{ subtle?: SubtleCrypto, getRandomValues?: (a: Uint8Array) => Uint8Array }} [options]
 */
export function createCrypto({
  subtle = globalThis.crypto.subtle,
  getRandomValues = (array) => globalThis.crypto.getRandomValues(array),
} = {}) {
  const pool = createPool({ subtle, getRandomValues });
  const dice = createDice({ pool });
  /** @type {string[] | null} */
  let words = null;
  /** @type {{ address: string, uri: string } | null} */
  let addressInfo = null;

  return {
    requiredShots,
    entropyBytes,

    /** H_0 from the label and 32 fresh random bytes. Refuses if already started. */
    start: (options) => pool.start(options),
    /** Mix one shot (audio window, timing, and 32 fresh random bytes added inside). */
    mix: (shot) => pool.mix(shot),
    /** Entropy for the word count; zeroes the pool and keeps only the audit hash. */
    finalise: (wordCount) => pool.finalise(wordCount),
    /** `{ shotCount, simulatedFlags, finalPoolSha256Hex }`; the hash is null until finalise. */
    getAudit: () => pool.getAudit(),
    getPoolState: () => pool.getState(),

    /** Derive and store the five dice for a 0-based shot, right after its mix. */
    deriveDice: (shotIndex) => dice.deriveShot(shotIndex),
    /** Five values from 1 to 6 for a derived shot (a copy). */
    getDice: (shotIndex) => dice.getDice(shotIndex),

    /** Entropy bytes to BIP-39 words. */
    buildMnemonic: (entropy) => entropyToMnemonic(entropy, { subtle }),
    /** Words to the 64-byte BIP-39 seed (empty passphrase). The caller zeroes the seed. */
    buildSeed: (mnemonicWords) => mnemonicToSeed(mnemonicWords, '', { subtle }),
    /** Seed to the first BIP-84 address at m/84'/0'/0'/0/0. */
    buildAddress: (seed) => deriveBip84Address(seed, { subtle }),

    /** Keep the result for the views. Only public data besides the words themselves. */
    storeResult(mnemonicWords, address) {
      words = [...mnemonicWords];
      addressInfo = { address, uri: `bitcoin:${address}` };
    },
    /** @returns {string[] | null} the words once the result is stored, otherwise null */
    getMnemonic: () => (words === null ? null : [...words]),
    /** @returns {{ address: string, uri: string } | null} */
    getAddress: () => (addressInfo === null ? null : { ...addressInfo }),

    /** Return the pool to "not started" and drop dice, words and address (Start over). */
    reset() {
      pool.reset();
      dice.wipe();
      words = null;
      addressInfo = null;
    },
  };
}
