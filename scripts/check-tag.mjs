// Release tag check (SD-D3, NFR11.13).
//
// Usage: node scripts/check-tag.mjs
//
// Reads the tag only from the GITHUB_REF_NAME environment variable and accepts only
// vMAJOR.MINOR.PATCH (digits only, anchored at both ends, so a trailing newline or any extra
// character is rejected). Anything else exits non-zero with a plain message. Node built-ins only:
// the release workflow runs this before `npm ci`.

import { fileURLToPath } from 'node:url';

const RELEASE_TAG = /^v[0-9]+\.[0-9]+\.[0-9]+$/;

/** @param {unknown} name */
export function isReleaseTag(name) {
  return typeof name === 'string' && RELEASE_TAG.test(name);
}

/** @param {Record<string, string | undefined>} env */
export function checkTag(env = process.env) {
  const name = env.GITHUB_REF_NAME;
  if (name === undefined || name === '') {
    return { ok: false, message: 'GITHUB_REF_NAME is not set; there is no tag to check' };
  }
  if (!isReleaseTag(name)) {
    return {
      ok: false,
      message:
        'the tag is not of the form vMAJOR.MINOR.PATCH (for example v0.1.0); no release is made',
    };
  }
  return { ok: true, message: 'the tag is a release tag' };
}

function main() {
  const result = checkTag();
  if (!result.ok) {
    process.stderr.write(`check-tag FAILED: ${result.message}\n`);
    return 1;
  }
  process.stdout.write(`${result.message}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
