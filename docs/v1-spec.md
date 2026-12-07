# bagg-gunshot-entropy — v1 Specification

Status: **DRAFT — awaiting owner approval.** No application code exists yet.

## 0. Purpose and honest threat model

A browser tool that turns gunshots (or finger snaps, in test mode) into a BIP-39 mnemonic and its first BIP-84 receive address, for filmed range content and a public bounty wallet.

What the tool does and does not claim:

- The final entropy is `SHA-256` pool output that **always includes 256 fresh bits from the OS CSPRNG on every shot**. Result: it is at least as strong as `crypto.getRandomValues`. Acoustic and timing inputs add physical randomness and make the ceremony real, but they are defense-in-depth, not the sole security basis.
- Anything shown on video, or generated on an online / unaudited device, is compromised. The UI says so, permanently.
- The offline single-file build exists so users who want real funds safety can run it on an air-gapped machine.
- Residual risks documented in the README: malicious browser extensions, compromised OS, shoulder-surfing/cameras, a tampered host (mitigated by checksum + offline file + open source).

## 1. Zero-network and air-gap architecture

### 1.1 Layout

```
public/
  index.html
  _headers
  css/app.css
  js/
    main.js            UI wiring
    audio/detector.js  getUserMedia, AnalyserNode/AudioWorklet, transient detection
    audio/meter.js     waveform + dB meter canvas
    entropy/pool.js    SHA-256 rolling pool
    entropy/dice.js    pool -> 5 D6 values (rejection sampling)
    bip39/mnemonic.js  entropy <-> mnemonic, checksum, seed (PBKDF2)
    bip39/wordlist.js  2048 English words (vendored, hash pinned)
    bip32/hd.js        HMAC-SHA512 CKD (hardened + normal)
    bip84/address.js   path m/84'/0'/0'/0/0 -> bc1q
    encoding/bech32.js
    encoding/qr.js     local QR generator -> inline SVG
    ui/dice-tray.js, ui/result-card.js
  vendor/              secp256k1, ripemd160 (see 1.4), MANIFEST.md
scripts/               zero-network-scan.mjs, build-offline.mjs
test/                  node --test suites + vectors/
docs/v1-spec.md
wrangler.jsonc
```

### 1.2 Headers (`public/_headers`)

```
/*
  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'
  Permissions-Policy: microphone=(self), camera=(), geolocation=(), payment=(), usb=()
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Cross-Origin-Opener-Policy: same-origin
  Cache-Control: no-store
```

Notes:
- `manifest-src`, `worker-src`, `font-src` fall back to `default-src 'none'`. If an `AudioWorklet` module is used, it loads via `audioWorklet.addModule()` which is governed by `script-src 'self'`; if that proves problematic, use `AnalyserNode` + `requestAnimationFrame`/`ScriptProcessor`-free polling (see 3.1). Decision to be made during construction, covered by a test.
- The extra headers (`nosniff`, `no-referrer`, COOP, `no-store`) go beyond the requested set; flagged for approval.
- No inline `<script>`/`<style>`/`style=""` in `public/`. SVG QR is built with SVG attributes only (no `style=`), so `style-src 'self'` holds.

### 1.3 Offline single-file build

`npm run build:offline`:
1. Bundles all ES modules into one script (small custom concatenator in `scripts/build-offline.mjs`; no network, no npm bundler dependency).
2. Inlines CSS and JS into one HTML file: `dist/bagg-gunshot-entropy-offline.html`.
3. Because inline code is required, the file ships a `<meta http-equiv="Content-Security-Policy">` with **SHA-256 hashes** of the inline script and style instead of `'self'`: `default-src 'none'; script-src 'sha256-…'; style-src 'sha256-…'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'`.
4. Writes `dist/bagg-gunshot-entropy-offline.html.sha256` (`sha256sum`-compatible format).
5. Build is **deterministic** (no timestamps) so anyone can rebuild from a tag and compare checksums.

Offline caveat: `file://` is a "potentially trustworthy" origin in Chromium/Firefox so `crypto.subtle` and `getUserMedia` work, but the mic permission prompt may repeat each load. README documents this, and suggests `python3 -m http.server` on localhost as an alternative.

### 1.4 Vendored primitives

Web Crypto covers SHA-256, HMAC-SHA512, PBKDF2-SHA512. It does **not** cover secp256k1 or RIPEMD-160, which BIP-84 needs. Options:

| Option | Pro | Con |
|---|---|---|
| **A (recommended)** Vendor audited, minimal libs (`@noble/secp256k1`, `@noble/hashes` ripemd160) as single files with pinned version, license, and SHA-256 in `vendor/MANIFEST.md` | Audited, small, auditable diff | Third-party code in repo |
| B Hand-write secp256k1 + RIPEMD-160 | No third-party code | Higher bug risk; must pass vectors, still not audited |

**Decision requested** (see section 9).

## 2. Multi-source entropy mixer

### 2.1 Inputs per valid shot

1. **Acoustic transient buffer** — raw `Float32` PCM across the transient window: from 10 ms pre-trigger (ring buffer) to 40 ms post-trigger at the context sample rate. Serialized as little-endian IEEE-754 bytes.
2. **Arrival timing** — `t = performance.now()`, `contextTime = audioContext.currentTime` (a second clock domain; `0` for a simulated shot) and `Δt = t − t_prev` (`0` on the first shot). Serialized as three little-endian float64 values in this fixed order: `t`, `contextTime`, `Δt` (24 bytes).
3. **Hardware CSPRNG** — `crypto.getRandomValues(new Uint8Array(32))`, fresh per shot.

### 2.2 Pool update

```
H_0 = SHA256( "bagg-gunshot-entropy/v1" || crypto.getRandomValues(32 bytes) )
H_n = SHA256( H_{n-1} || LE32(pcmByteLength) || pcmBytes || t || contextTime || Δt || csprngBytes )
```

- The length prefix counts the audio **bytes** (4 per sample), not the samples. Length-prefixing the variable-width PCM field prevents ambiguous concatenation.
- Computed with `crypto.subtle.digest('SHA-256', …)`.
- Pool is held in memory only, never persisted.

### 2.3 Finalization

After the required number of shots `N` (12 or 24):

```
final = SHA256( "bagg-gunshot-entropy/v1/final" || H_N )
audit = SHA256( "bagg-gunshot-entropy/v1/audit" || H_N )   (shown as lower-case hex)
entropy = final[0 : 16]   for 12 words (128 bit)
        = final[0 : 32]   for 24 words (256 bit)
```

Then BIP-39: append checksum (`SHA256(entropy)` first `ENT/32` bits), split into 11-bit indices, map to wordlist.

### 2.4 Dice visualization (honest framing)

Each shot rolls **5 D6** (6^5 = 7776 outcomes ≈ 12.9 bits) derived from `H_n` by rejection sampling (uniform, no modulo bias): expand `H_n` with `SHA256(H_n || counter)` until 5 values in `{0..5}` are drawn from bytes `< 252`. The dice are a **visualization of that shot's pool state** and a base-6 extraction display; the mnemonic comes from section 2.3, not from reading the dice. The UI labels this so the on-camera narrative stays truthful. (Alternative: derive the mnemonic from the dice values only. Rejected: 12×12.9 = 155 bits would exceed 128 but makes security depend on the display mapping; flagged for owner decision, see section 9.)

Shots required: 12 words → 12 shots, 24 words → 24 shots (per brief). Note: this is more physical-entropy-bits-claimed than is needed; since the CSPRNG is always mixed, the shot count is ceremony + defense-in-depth, and the README says so.

## 3. Transient detector and calibration

### 3.1 Capture

```js
navigator.mediaDevices.getUserMedia({
  audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
});
```

- Feed an `AudioContext` → `MediaStreamSource` → `ScriptProcessorNode` (256-sample blocks, connected to the destination, which receives silence) and a ring buffer of the last 50 ms of `Float32` samples. `ScriptProcessorNode` was chosen over `AudioWorklet` because a worklet needs a separate module file, which would add a CSP entry on the hosted page and a second inline script in the single-file offline copy; the capture edge is one function, so it can be replaced by a worklet later.
- After granting, verify the track's `getSettings()` actually reports DSP off; show a warning chip if the browser ignored the constraints (iOS Safari sometimes does).
- Handle: permission denied, no device, `AudioContext` suspended (resume on user gesture), device change/disconnect. Stop tracks on reset/finish.

### 3.2 Trigger logic

For each 1 ms sub-block of samples (whatever the callback block size):
- `peak_dBFS = 20·log10(max|x|)`
- `slew = (peak_dBFS_now − peak_dBFS_baseline) / Δt_ms`, where baseline is an exponential moving average of the quiet-room level (tracks ambient noise).
- **Fire** when `peak_dBFS ≥ threshold` **and** `slew ≥ slewMin` (sharp dB/ms rise).
- After firing: lockout (debounce) so echoes and the report's tail don't double-count.

| Mode | Peak threshold (default) | Slew min | Lockout |
|---|---|---|---|
| Live Range (Gunshot) | −12 dBFS (slider range −30 … −1) | high (≈ 6 dB/ms) | **250 ms** |
| Dry-Fire / Tap Test | −36 dBFS (slider range −50 … −10) | lower (≈ 2 dB/ms) | 120 ms |

Defaults are starting points to be tuned against real recordings during construction.

### 3.3 Controls and fallback

- Mode selector: `Live Range (Gunshot)` / `Dry-Fire / Tap Test`.
- Sensitivity/threshold slider with live numeric dB readout; threshold line overlaid on the meter.
- Live waveform (canvas oscilloscope) + dB peak meter with peak-hold, monospace readout.
- **"Simulate Shot"** button: runs the same pipeline using a synthetic transient buffer (still mixes the CSPRNG and timing). Results from simulated shots are labeled **"SIMULATED"** in the UI and in the copied/exported summary so on-camera runs can't be mistaken for acoustic ones. Whether the final mnemonic should refuse to be called "gunshot-generated" if any shot was simulated is flagged in section 9.
- Hard limitation: very loud shots clip phone mics. Clipped full-scale samples carry less information, which is another reason the CSPRNG input is mandatory.

## 4. Camera-ready mobile UI

### 4.1 Visual system

- Palette: charcoal `#111315` background, antique gold `#C9A24D` accents, bone ivory `#F4F1EA` text; supporting dim tones derived from these. Monospace readouts (system stack: `ui-monospace, "SF Mono", Menlo, Consolas, monospace`; no web fonts).
- Banknote/tactical flavor: a double gold card border and fine hairline rules drawn in CSS (no image files, so the page policy `img-src 'self'` and the offline bundle are unchanged).
- Contrast ≥ 7:1 for primary text and dice; minimum 18 px body, dice numerals/pips ≥ 64 px. Portrait-first, readable on a phone filmed over-the-shoulder; landscape supported.
- Respects `prefers-reduced-motion` (dice roll becomes instant-snap).

### 4.2 Screens / components

1. **Setup:** word-count toggle `12 Words (128-bit — 12 Shots)` / `24 Words (256-bit — 24 Shots)`, mode selector, sensitivity slider, mic-enable button, live meter.
2. **Dice tray:** on each valid shot, 5 D6 animate (CSS 3D or 2D tumble, no JS animation library) and settle on the derived values; shot counter `07 / 12`, per-shot dB peak and Δt readout, running progress bar. Ring or dot row showing each completed shot.
3. **Result card:**
   - Mnemonic grid (numbered; 3×4 for 12 words; for 24 words two columns below 600 px and four columns of six rows from 600 px), with **Copy** and **Blur/Reveal** toggle (blurred by default; copy uses `navigator.clipboard.writeText`, local only).
   - First receive address `m/84'/0'/0'/0/0` → `bc1q...`, with Copy.
   - Inline **SVG QR** of `bitcoin:bc1q...` (generated locally by `encoding/qr.js`, error-correction level M, crisp-edges rendering, quiet zone of 4 modules).
   - Pool/audit panel (collapsible): shot count, SIMULATED flags, and the audit hash `SHA256("bagg-gunshot-entropy/v1/audit" || H_N)` (a different label from the one that produces the seed entropy, so the shown value cannot be used to compute the entropy) for the README's verification walkthrough. Never shows seed bytes.
   - **Persistent warning banner (always visible on the result card):**
     > Public camera/bounty demo warning: Any seed phrase shown on video or generated on an online device is compromised—never store personal savings on a filmed seed.
   - "Start over" button: wipes pool, mnemonic, DOM nodes, and stops mic tracks.
4. **Footer:** link to repo, build checksum, "0 network requests" note, offline-file download link (`dist` artifact is a GitHub Release asset, not served from the Worker, unless approved otherwise).

### 4.3 Privacy behaviors

No storage of any kind; `autocomplete="off"`, `spellcheck="false"` where applicable; page blurs sensitive content on `visibilitychange`/`pagehide`.

## 5. Cryptographic derivation chain

```
entropy (16/32 B) → BIP-39 mnemonic (checksum, English wordlist)
  → seed = PBKDF2-HMAC-SHA512(NFKD(mnemonic), "mnemonic" + passphrase="", 2048, 64 B)   [Web Crypto]
  → BIP-32 master: HMAC-SHA512(key="Bitcoin seed", seed)                              [Web Crypto]
  → CKD along m/84'/0'/0'/0/0   (hardened for first three levels)                       [secp256k1 vendored]
  → compressed pubkey → HASH160 = RIPEMD160(SHA256(pubkey))                             [ripemd160 vendored]
  → bech32 (BIP-173) witness v0, hrp "bc" → bc1q...
```

- No passphrase option in v1 (keeps the on-camera flow simple); noted in README.
- Mainnet only in v1.
- **Test vectors required:** official BIP-39 `trezor/python-mnemonic` vectors (all 24 entries incl. 12/24-word), BIP-84 spec vectors (`abandon … about` → `m/84'/0'/0'/0/0` = `bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu`), BIP-173 bech32 vectors, and BIP-32 vectors for the CKD implementation. Pool tests use fixed injected PCM/timestamp/CSPRNG inputs for deterministic known-answer SHA-256 results (pool module accepts injectable sources for tests only).

## 6. Testing strategy

- `node --test` (Node's `crypto.webcrypto` provides `subtle`); browser-only modules (`audio/`, `ui/`) kept thin and logic-heavy parts (transient detector math, dice derivation, pool, derivation chain) are pure and unit-tested with synthetic signals (impulse, clipped, sustained noise, echo train → exactly one trigger per shot).
- Property/negative tests: bad checksum rejected, wrong-length entropy rejected, dice values uniform over 100k samples (chi-square sanity), pool output changes if any one of the three inputs changes.
- Zero-network scanner tests with positive and negative fixtures.
- Offline-build test: output contains no external URLs, CSP hashes match inline content, checksum file validates, build twice → identical bytes.
- Manual QA checklist (documented, not CI): iOS Safari, Android Chrome, desktop Chrome/Firefox; mic constraints honored; real tap test; Network tab shows 0 requests after load.

## 7. CI/CD and deployment

- `.github/workflows/ci.yml` on `pull_request` (and `push` to `main`): jobs `network-scan`, `crypto-tests`, `lint-and-bundle`, all required via branch protection. Workflow uses minimal `permissions: contents: read`; actions pinned by commit SHA.
- `wrangler.jsonc`:
  ```jsonc
  {
    "name": "bagg-gunshot-entropy",
    "compatibility_date": "<set at scaffold time>",
    "assets": { "directory": "./public", "not_found_handling": "404-page" }
  }
  ```
  A `public/404.html` is required for `404-page` handling.
- Deploy to `bang.stackbagg.com` from `main` only (custom domain configured in Cloudflare; no secrets in repo).
- Releases: tag → GitHub Release with `dist/bagg-gunshot-entropy-offline.html` and `.sha256`.

## 8. README.md outline (written during construction)

1. What it is / threat model and the camera-demo warning
2. Mixing formula (section 2) with a worked example using fixed inputs
3. How to verify zero-network: headers via `curl -I`, DevTools Network = 0 requests, CSP explanation, run `npm run scan:network`
4. How to verify the offline file: `shasum -a 256 -c`, rebuild from tag and compare, CSP hashes
5. How to audit BIP-39/BIP-84: file-by-file map, vectors, independent cross-check against another tool (e.g. Ian Coleman's BIP39 page offline, or `bitcoin-cli`/`bip_utils`), vendored lib manifest
6. Browser support, `file://` caveats, mic constraints
7. Contributing (feature branches/PRs per CLAUDE.md), license, security contact

## 9. Decisions needed before construction

1. **Vendored crypto libs (1.4):** vendor audited `@noble/*` (recommended) vs hand-write secp256k1/RIPEMD-160?
2. **Dice vs seed (2.4):** mnemonic derived from the final SHA-256 pool (recommended; dice are a visualization) vs mnemonic derived from dice values alone?
3. **Simulated shots (3.3):** allow simulated shots in the final mnemonic with a visible "SIMULATED" label (recommended for testing), or make a mnemonic with any simulated shot show a "not gunshot-generated" badge / refuse in Live mode?
4. **Extra headers (1.2):** OK to add `nosniff`, `no-referrer`, COOP, `no-store` beyond your list?
5. **BIP-39 passphrase:** none in v1 (recommended) — confirm.
6. **License:** MIT (decided).
7. **Offline file distribution:** GitHub Releases only (recommended), or also served from the Worker?
8. **Branding:** logo/wordmark assets for the header, or text-only "BAGG" wordmark in v1?
