# Vendored third-party code

Every file below is copied **unchanged** from the published npm tarball named in its section. Nothing under `public/vendor/` is edited, linted, formatted or counted in coverage. `test/vendor-manifest.test.mjs` recomputes each SHA-256 below and fails on any difference. To update a file, re-vendor it from the pinned source, change this manifest in the same pull request, and call it out in the pull request description (`public/js/crypto/` area).

Only secp256k1 point maths and RIPEMD-160 come from this folder. SHA-256, HMAC-SHA512, PBKDF2-SHA512 and random bytes always come from Web Crypto.

## @noble/secp256k1

- Version: 3.2.0 (exact)
- Licence: MIT (copy kept next to the code)
- Source: https://registry.npmjs.org/@noble/secp256k1/-/secp256k1-3.2.0.tgz (package `@noble/secp256k1@3.2.0`, `dist.shasum` 66d1f7857a223ef1416f4de988278a39aa57e816, `dist.integrity` sha512-Z3ZAWOTxJ0EuTuZTi7Y69iK7GgrLHh8sgm45lVDhg/b3Nk1TpAiKhick2KkZisHuupeepSkyIydN/J459SdX1w==)
- Used by: `public/js/crypto/bip32.js` (public key from a private key)

| File | SHA-256 |
| --- | --- |
| `noble-secp256k1/index.js` | `ba5aadb469e9208f2da1c9878ab6bb93d2c894f84e6c7ebf9dbf9462741b9fb7` |
| `noble-secp256k1/LICENSE` | `394c2e6e5552e5dba202bee6390b9d6aa2754d657f5b9869e83b3d265a315501` |

## @noble/hashes (RIPEMD-160 and its helper modules)

- Version: 2.4.0 (exact)
- Licence: MIT (copy kept next to the code)
- Source: https://registry.npmjs.org/@noble/hashes/-/hashes-2.4.0.tgz (package `@noble/hashes@2.4.0`, `dist.shasum` e6a3e98edbed3c8659b28bb8f9b18ca02ec8ea4b, `dist.integrity` sha512-X5XaVWZIBCT7HHZGm5I7ZQXDwLG+bGXuSrMQAW+7Zvl87h1kmc1ZB1VSRJcpUfoUrGQp4Fkoxm5kZ+Ms+aW+eA==)
- Used by: `public/js/crypto/bip32.js` (`ripemd160` for HASH160)
- Helper modules (imported by `legacy.js`, vendored so no import leaves this folder): `_md.js`, `_u64.js`, `utils.js`

| File | SHA-256 |
| --- | --- |
| `noble-hashes/legacy.js` | `690553a41af2fdd1e32ff6b534ba8508e95f1861c09c2d62fe762b6b501e09be` |
| `noble-hashes/_md.js` | `60cf3010fda89e3e4d3f0e7ff1ce249e9c467f34b4fd41b6fd6101d9f69be763` |
| `noble-hashes/_u64.js` | `b09da8c07fe8187c07649494cdb7cd0bcf13df90b506a9473d19e4d5f8c2e102` |
| `noble-hashes/utils.js` | `037ad49adb78168b6b699598fd33f85f7877456b1d28b4d032e2a1a16807947c` |
| `noble-hashes/LICENSE` | `4f221aee6e072336700c408c68ab3b96a3fc09f6aebe6f48f1bd99e5ef13faec` |

## Not vendored here

The BIP-39 English word list is first-party data in `public/js/crypto/wordlist.js`; its source is the official `bip-0039/english.txt` (SHA-256 `2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda`), and `test/crypto/bip39.test.mjs` checks the module against that digest.
