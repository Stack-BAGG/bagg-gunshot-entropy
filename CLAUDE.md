# CLAUDE.md — bagg-gunshot-entropy

Open-source, zero-network, client-side Web Audio gunshot entropy dice roller that generates BIP-39 seed phrases and BIP-84 (`bc1q...`) deposit addresses. Repo: `Stack-BAGG/bagg-gunshot-entropy`. Hosted at `bang.stackbagg.com` (Cloudflare Workers Static Assets).

Full design: [docs/v1-spec.md](docs/v1-spec.md). That spec is the source of truth; if code and spec disagree, fix one in the same PR.

## Status

**Phase: Spec approval.** No application code is written until the owner approves `docs/v1-spec.md`.

## Governance

- **Never push directly to `main`.** All work goes on feature branches (`feat/...`, `fix/...`, `docs/...`) and lands via Pull Request.
- Never force-push `main`. Never merge your own PR unless the owner says so.
- Commit only when asked. Keep commits small and focused.
- Anything touching `public/js/crypto/`, `public/_headers`, or the CI scan needs an explicit callout in the PR description.

## AI-DLC workflow

This repo uses the AWS AI-DLC workflow (`awslabs/aidlc-workflows`, harness: Claude Code). Run `/aidlc` to start or resume; project state lives in `aidlc/`, runtime in `.claude/` (see `.claude/CLAUDE.md`).

- **This file wins on conflict.** The governance rules, CI gates, and hard rules for code here (no direct pushes to `main`, zero-network, CSPRNG always mixed in) override anything AI-DLC suggests or generates.
- AI-DLC work still lands on feature branches via PR. Approval gates in AI-DLC do not replace PR review.
- `.claude/settings.json` was deliberately tightened: no `Edit(/**)`, no `WebSearch` auto-allow. Edits are auto-allowed only under `aidlc/`. Re-running `aidlc config` may overwrite these; re-check the diff before committing.
- CI lint/scan jobs must exclude `.claude/` and `aidlc/`.

## CI quality gate (`.github/workflows/ci.yml`, every PR)

All three jobs must pass:

1. **Zero-network static scan** — fails if any of the following appear anywhere under `public/`:
   - `fetch(`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `navigator.sendBeacon`, `importScripts`, dynamic `import(` of a non-relative specifier
   - any `http://` or `https://` URL used as a script, stylesheet, font, image, connect, or `@import`/`url()` target
   - Allowlist (exact match only): the SVG namespace string `http://www.w3.org/2000/svg`.
   - Scanner lives in `scripts/zero-network-scan.mjs` and has its own tests (including negative fixtures proving it fails).
2. **Unit & cryptographic tests** (`node --test`) verifying:
   - BIP-39 checksum validation and official BIP-39 test vectors (entropy → mnemonic → seed)
   - Deterministic SHA-256 entropy-pool mixing against fixed known-answer vectors
   - BIP-84 `m/84'/0'/0'/0/0` → `bc1q...` derivation against the official BIP-84 test vectors
   - Bech32 and QR encoder known-answer tests
3. **Lint, syntax, and offline bundle** — HTML/CSS/JS lint, `node --check` on all modules, `npm run build:offline`, then verify `dist/bagg-gunshot-entropy-offline.html` exists, passes the same zero-network scan, and its `.sha256` file matches.

Do not weaken, skip, or `continue-on-error` any gate to get a PR green.

## Hard rules for code

- **Zero runtime dependencies from the network.** Pure vanilla HTML5/CSS3/ES modules in `public/`. No CDNs, no Google Fonts, no analytics, no service-worker caching of remote content.
- Any third-party crypto code (secp256k1, RIPEMD-160, etc.) must be **vendored** under `public/vendor/` with pinned version, license, and source SHA-256 recorded in `public/vendor/MANIFEST.md`. No `npm` runtime deps shipped to the browser unvendored.
- **Never hand-roll primitives that Web Crypto provides** (SHA-256, HMAC-SHA512, PBKDF2-SHA512, `getRandomValues`). Never use `Math.random` for anything.
- **Entropy pool always includes the hardware CSPRNG.** Never make output depend solely on audio or timing.
- Never log, persist, or transmit secrets: no `localStorage`/`sessionStorage`/`IndexedDB`/cookies, no `console.log` of entropy, mnemonic, or seed. Zero out `Uint8Array` buffers when finished where feasible.
- `style-src 'self'` and `script-src 'self'` mean: no inline `<script>`, no `style=""` attributes, no inline event handlers in `public/`. (The single-file offline bundle is the only place inline code is allowed, and it is pinned by hash — see spec.)
- Security copy is non-negotiable: the camera/bounty-demo warning banner must always be visible on the result card.

## Commands (once scaffolded)

```bash
npm test                 # node --test
npm run lint
npm run scan:network     # zero-network static scan
npm run build:offline    # dist/bagg-gunshot-entropy-offline.html + .sha256
npx wrangler dev         # local Workers Static Assets preview
```

## Deployment

`wrangler.jsonc`: Workers Static Assets, `name: bagg-gunshot-entropy`, `assets.directory: ./public`, `not_found_handling: 404-page`. `public/_headers` enforces CSP and Permissions-Policy. Deploy only from `main` after merge.

## Style

Dark tactical/banknote aesthetic matching stackbagg.com: charcoal `#111315`, antique gold `#C9A24D`, bone ivory `#F4F1EA`, monospace readouts. Mobile-first; legible when filmed on a phone from over the shoulder (large type, high contrast, min 4.5:1, ideally 7:1).
