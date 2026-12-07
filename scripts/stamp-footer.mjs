// Footer stamper (SD-D5, NFR11.15, NFR12.9).
//
// Usage: node scripts/stamp-footer.mjs <folder> <sha256-hex>
//
// Writes the offline build's SHA-256 into the footer of <folder>/index.html: the one element with
// id="release-checksum" must hold exactly one "not set" text, which is replaced by the 64 lowercase
// hex characters. Used by the deploy job on its temporary copy of public/ only; the repository tree
// is never written (the footer keeps "not set" in the repository). It fails with a plain message on
// zero or several matches or on a value that is not 64 lowercase hex characters. Node built-ins only.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLACEHOLDER = 'not set';
const HASH = /^[0-9a-f]{64}$/;
const ID_MARK = 'id="release-checksum"';
// The id attribute must be preceded by white space, so data-testid="release-checksum" is not one.
const ID_ATTRIBUTE = /\sid="release-checksum"/g;
const ELEMENT = /<([a-z][a-z0-9]*)\b[^>]*\sid="release-checksum"[^>]*>([\s\S]*?)<\/\1>/g;

/**
 * @param {string} html the page text
 * @param {string} hash 64 lowercase hex characters
 * @returns {string} the page with the placeholder inside the checksum element replaced
 */
export function stampFooter(html, hash) {
  if (typeof hash !== 'string' || !HASH.test(hash)) {
    throw new Error('the checksum must be exactly 64 lowercase hex characters');
  }
  const marks = [...html.matchAll(ID_ATTRIBUTE)].length;
  const elements = [...html.matchAll(ELEMENT)];
  if (marks !== 1 || elements.length !== 1) {
    throw new Error(
      `index.html must hold exactly one element with ${ID_MARK} (found ${Math.max(marks, elements.length)})`,
    );
  }
  const [whole, , inner] = elements[0];
  const placeholders = inner.split(PLACEHOLDER).length - 1;
  if (placeholders !== 1) {
    throw new Error(
      `the ${ID_MARK} element must hold exactly one "${PLACEHOLDER}" text (found ${placeholders})`,
    );
  }
  // The opening tag holds no '>' (the pattern forbids it), so the text starts right after the first.
  const innerAt = elements[0].index + whole.indexOf('>') + 1;
  const stampedInner = inner.replace(PLACEHOLDER, () => hash);
  return html.slice(0, innerAt) + stampedInner + html.slice(innerAt + inner.length);
}

function main(argv) {
  const [folder, hash] = argv;
  if (!folder || hash === undefined) {
    process.stderr.write(
      'stamp-footer: usage: node scripts/stamp-footer.mjs <folder> <sha256-hex>\n',
    );
    return 1;
  }
  const file = join(resolve(folder), 'index.html');
  try {
    writeFileSync(file, stampFooter(readFileSync(file, 'utf8'), hash));
  } catch (error) {
    process.stderr.write(`stamp-footer FAILED: ${error.message}\n`);
    return 1;
  }
  process.stdout.write(`stamped ${file}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
