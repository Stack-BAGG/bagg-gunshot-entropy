# bagg-gunshot-entropy

An open-source, zero-network, client-side gunshot entropy dice roller. It listens for gunshots (or claps, in the Tap Test) with the Web Audio API, mixes what it hears with the hardware random number generator, and produces a BIP-39 seed phrase and a BIP-84 `bc1q...` deposit address, all in your browser. Hosted at `bang.stackbagg.com`; a single-file offline copy is published with every release.

The full design is in [docs/v1-spec.md](docs/v1-spec.md). If the code and the spec disagree, one of them is a bug.

## Threat model and warning

> **Public camera/bounty demo warning: Any seed phrase shown on video or generated on an online device is compromised: never store personal savings on a filmed seed.**

This is a ceremony and a demonstration. Treat every seed phrase it shows as public.

- **Do not keep real savings on a phrase made on camera, on screen share, or on an online device.** Anyone who sees the screen has the key.
- **The hardware random number generator is always mixed in.** Every shot adds 32 fresh bytes from `crypto.getRandomValues`, so the result is at least as strong as the browser's own generator. The gunshot audio and its timing add physical randomness and make the ceremony real, but they are defence in depth, never the only source. Firing 12 or 24 shots is part of the ceremony, not a security requirement.
- **Nothing leaves the page.** There is no network code, no analytics, no storage (no `localStorage`, `sessionStorage`, `IndexedDB` or cookies) and no logging of entropy, phrase or seed. Start over wipes the pool, the phrase and the page, and stops the microphone.
- **Not protected against:** malware or a hostile browser extension on your device, someone watching or filming the screen, a compromised browser, or a copy of this site that was changed after publication (see [Verify the offline file](#verify-the-offline-file)).
- **Dice are a display.** The five dice per shot show that shot's pool state. The phrase comes from the final pool hash, not from reading the dice.

## The mixing formula

The pool is a rolling SHA-256 hash. `||` means "followed by". Every number is little-endian.

```
H_0 = SHA256( "bagg-gunshot-entropy/v1" || 32 random bytes )
H_n = SHA256( H_{n-1} || LE32(audio byte length) || audio bytes || t || contextTime || dt || 32 random bytes )
```

- `audio bytes`: the shot's audio window as 32-bit floats (4 bytes per sample), from 10 ms before to 40 ms after the trigger.
- `t`, `contextTime`, `dt`: the page clock, the audio clock and the time since the previous shot, each a 64-bit float (24 bytes). A simulated shot uses `contextTime = 0`.
- `32 random bytes`: fresh from `crypto.getRandomValues` on every shot, inside the pool module, so no input can skip it.

After the last shot `N` (12 or 24):

```
final   = SHA256( "bagg-gunshot-entropy/v1/final" || H_N )
entropy = final[0:16] for 12 words, final[0:32] for 24 words
audit   = SHA256( "bagg-gunshot-entropy/v1/audit" || H_N )   (shown in the audit panel as hex)
```

The audit value uses a different label from the entropy, so it cannot be turned into the entropy.

### Worked example

One shot with made-up inputs. Take the random bytes `00 01 02 ... 1f` for `H_0`, a five-sample audio window, `t = 1250.5`, `contextTime = 0.25`, `dt = 0`, and the random bytes `20 21 22 ... 3f` for the shot:

```js
import { createHash } from 'node:crypto';

const sha = (...parts) => createHash('sha256').update(Buffer.concat(parts)).digest();
const bytes = (start) => Buffer.from(Array.from({ length: 32 }, (_, i) => (start + i) & 255));

const h0 = sha(Buffer.from('bagg-gunshot-entropy/v1'), bytes(0));
// ffb3d6e164244b0e563a2ab1c4e43d6a1c7923f006c45bab3735f9aa9589d132

const audio = Buffer.from(Float32Array.of(-0.4375, 0, 0.4375, -0.125, 0.3125).buffer);
const length = Buffer.alloc(4);
length.writeUInt32LE(audio.length); // 20 bytes, not 5 samples
const timing = Buffer.alloc(24);
timing.writeDoubleLE(1250.5, 0);
timing.writeDoubleLE(0.25, 8);
timing.writeDoubleLE(0, 16);

const h1 = sha(h0, length, audio, timing, bytes(32));
// ddbaba21385b39df2417f5cda186d76fc6bc80a99bb4964b8bdc8572619339dc
```

Change any one input (a sample, a timestamp, a random byte) and `H_1` changes completely. The unit test `test/crypto/pool.test.mjs` fixes these byte layouts with known-answer vectors made by an independent implementation; for this example it checks that `SHA256(H_1 || 00 00 00 00)` is `840ab14a4b96f78742477204bf0cb607069e86a0dd7846b4d4ef6d0431071df1`.

## Verify zero network

Open the page, open the browser's developer tools, choose the Network tab, reload, and run a whole ceremony with Simulate Shot. Apart from loading the page and its own script and stylesheet, **no request** appears during the ceremony: the Network tab stays at 0 new requests. In addition:

- The hosted page sends a Content-Security-Policy that blocks every connection (`connect-src 'none'`, `default-src 'none'`) and a Permissions-Policy that allows only the microphone (see `public/_headers`).
- `npm run scan:network` fails if anything under `public/` contains `fetch(`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `navigator.sendBeacon`, `importScripts`, a dynamic import of a non-relative specifier, or a remote URL used as a script, style, font, image or connect target. It also checks the offline file. The scanner has its own tests, including negative fixtures that prove it fails.
- Take the network cable out, or switch the device to flight mode after loading: the ceremony still works.

## Verify the offline file

Every release carries `bagg-gunshot-entropy-offline.html`: the whole app in one file, with its script and style inline and pinned by hash in a `<meta>` Content-Security-Policy, and `bagg-gunshot-entropy-offline.html.sha256`.

1. Check the file against its checksum: `sha256sum -c bagg-gunshot-entropy-offline.html.sha256` (on macOS: `shasum -a 256 -c bagg-gunshot-entropy-offline.html.sha256`).
2. Compare that checksum with the one in the footer of the hosted page (`Offline build sha256`) and with the `.sha256` file attached to the release.
3. Better still, rebuild it yourself: check out the tag, run `npm ci` and `npm run build:offline`, and compare `dist/bagg-gunshot-entropy-offline.html.sha256`. The build is deterministic, so the checksum is the same on every machine that uses the Node version in `.nvmrc`.
4. Open the file in a browser. It needs no server.

### The microphone and `file://`

Browsers treat a page opened from `file://` differently from a website. Depending on the browser, the microphone prompt may appear every time, may be remembered only for the tab, or may be refused outright because the page is not a secure context. If the microphone does not work from `file://`, use Simulate Shot (no microphone is needed) or serve the file from your own machine; `localhost` is a secure context in every major browser:

```bash
cd dist
python3 -m http.server 8000   # or any other static file server
# then open http://localhost:8000/bagg-gunshot-entropy-offline.html
```

Nothing is sent anywhere either way. The offline file contains no network code and its policy blocks connections.

## Audit map: BIP-39 and BIP-84

Where each step lives and what proves it. Third-party code is only secp256k1 point maths and RIPEMD-160, vendored unchanged under `public/vendor/` (versions and SHA-256 in `public/vendor/MANIFEST.md`); SHA-256, HMAC-SHA512, PBKDF2-SHA512 and random bytes always come from Web Crypto.

| Step                                                         | Code                                                        | Checked against                                                                            |
| ------------------------------------------------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Pool and finalisation (SHA-256)                              | `public/js/crypto/pool.js`                                  | Known-answer vectors in `test/crypto/pool.test.mjs`                                        |
| Dice from the pool (no modulo bias)                          | `public/js/crypto/dice.js`                                  | `test/crypto/dice.test.mjs`, chi-square check                                              |
| Entropy to a BIP-39 mnemonic (checksum, 11-bit indices)      | `public/js/crypto/bip39.js`, `public/js/crypto/wordlist.js` | Official BIP-39 vectors in `test/fixtures/vectors/bip39-english.json`                      |
| Mnemonic to a 64-byte seed (PBKDF2-HMAC-SHA512, 2048 rounds) | `public/js/crypto/bip39.js`                                 | The same official vectors                                                                  |
| Seed to master key and child keys (BIP-32)                   | `public/js/crypto/bip32.js`                                 | BIP-32 vectors in `test/fixtures/vectors/bip32.json`                                       |
| Path `m/84'/0'/0'/0/0` and the public key                    | `public/js/crypto/bip32.js`                                 | BIP-84 test vector: `abandon ... about` gives `bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu` |
| HASH160 and the Bech32 `bc1q...` address                     | `public/js/crypto/bip32.js`, `public/js/crypto/bech32.js`   | BIP-173 vectors in `test/crypto/bech32.test.mjs`                                           |
| QR code of the address                                       | `public/js/encoding/qr.js`                                  | Reference matrices from an independent encoder (`test/fixtures/FIXTURES.md`)               |

You can paste the phrase into any independent BIP-39 and BIP-84 tool on an air-gapped machine to confirm that it gives the same address. Only do that with a phrase you do not mind exposing.

## Browser support

The latest two versions of iOS Safari, Android Chrome, desktop Chrome and desktop Firefox. The manual check for each is in [docs/qa-checklist.md](docs/qa-checklist.md). It needs `getUserMedia` and the Web Audio API for the microphone, and Web Crypto for everything else; with no microphone, Simulate Shot still gives a complete ceremony (every simulated shot is labelled SIMULATED, and the audit panel says so).

## Releases and verifying a release

Releases are cut by the owner. The version is `vMAJOR.MINOR.PATCH` (the first is `v0.1.0`).

1. Merge the work to `main` through a pull request. The three required checks (`network-scan`, `crypto-tests`, `lint-and-bundle`) must pass.
2. Run the manual checklist in [docs/qa-checklist.md](docs/qa-checklist.md) on the commit to be released.
3. Create the tag **on a commit that is on `main`**, with exactly the form `vMAJOR.MINOR.PATCH` (anything else, such as `v1.2` or `v1.2.3-rc1`, stops the workflow), and push it. Never move or re-push a tag; if a release is wrong, delete the Release and tag and make a new patch tag.
4. The `release` workflow runs the same gates as a pull request, builds the offline file twice and compares them, zips `public/`, and publishes a GitHub Release with three files: `bagg-gunshot-entropy-offline.html`, its `.sha256`, and `bagg-gunshot-entropy-public.zip`.

Repository settings the owner must have in place first:

- A tag ruleset for `v*` that limits creation to the owner and blocks tag update and deletion (anyone who can push a tag can otherwise publish a Release).
- Workflow permissions that let the `release` job request `contents: write`.
- The Actions allowed-actions policy permits the pinned `actions/checkout`, `actions/setup-node`, `actions/upload-artifact` and `actions/download-artifact`.
- `release.yml` is not a required status check; the required checks stay `network-scan`, `crypto-tests` and `lint-and-bundle`. It does not use the `production` Environment.
- For the hosted site: the `production` Environment with `CLOUDFLARE_API_TOKEN`, and the `CLOUDFLARE_ACCOUNT_ID` and `SITE_URL` variables.

To verify a release: download the three files, run `sha256sum -c` on the offline file, and rebuild from the tag (see [Verify the offline file](#verify-the-offline-file)). The zip is also reproducible with `node scripts/make-zip.mjs public public.zip` under the Node version in `.nvmrc`.

The hosted site deploys from `main` after every merge; its footer shows the checksum of the offline file built from the same commit.

## Contributing

- Work on a feature branch (`feat/...`, `fix/...`, `docs/...`) and open a pull request into `main`; never push to `main`.
- Pure vanilla HTML, CSS and ES modules under `public/`. No CDNs, fonts, analytics or network calls; no inline script, `style=""` attribute or inline handler. Third-party crypto is vendored with a pinned version and SHA-256 in `public/vendor/MANIFEST.md`.
- Never use `Math.random`; never hand-roll what Web Crypto provides; never log, store or send entropy, phrase or seed.
- Run before you push: `npm ci`, `npm run lint`, `npm run scan:network`, `npm test`, `npm run test:coverage`, `npm run check:coverage` and `npm run build:offline`. All three CI jobs must pass; no gate may be weakened.
- A change under `public/js/crypto/`, to `public/_headers`, or to the CI scan needs an explicit callout in the pull request description. So does a change to the workflow files.
- Local preview: `npx wrangler dev`.

## Licence

MIT. See [LICENSE](LICENSE).
